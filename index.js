import { createRequire, findPackageJSON } from 'node:module';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { credentialKey } from '@deepseek-ai/dsh-credentials';
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai';
import { createHttpHandler, createSubscriptions, currentTestAccountGuard, fail, PROVIDERS, SubscriptionError, subscriptionBindings } from './core.js';
import { createAutoProxy } from './network.js';
import { createAccountModels, createAccountQuota } from './models.js';
import { accountQuotaSources, opencodeGoQuotaSource } from './quota-sources.js';
import { accountModelSources, speedAccountOf } from './model-sources.js';
import { registerVendorSkills } from './vendor-skills.js';
import { createSpeedHost } from './speed-host.js';
import { modelSpeed, withSpeedPayload } from './speed.js';
import { persistentPayload } from './persistent.js';
import packageInfo from './package.json' with { type: 'json' };

export const name = 'dk-dsh-subscriptions';
export const inject = ['authorization', 'credentials', 'llm', 'connection'];

// DSH 0.3.0 stopped re-exporting the adapter's record-key helper; the key is
// the adapter's public record scope joined with the provider id.
const RECORD_SCOPE = 'llm-pi-ai';
const recordKeyFor = (providerId) => credentialKey(RECORD_SCOPE, providerId);

function bearerFrom(headers) {
  return /^Bearer ([^\s,]+)$/i.exec((headers instanceof Headers ? headers : new Headers(headers)).get('authorization') ?? '')?.[1];
}

async function supportsGuardedTransport(piManifest) {
  // All three native streamSimple implementations use this option projection.
  // Older SDKs must not silently drop the per-request fetch or select a websocket.
  try {
    const { buildBaseOptions } = await import(new URL('./dist/api/simple-options.js', pathToFileURL(piManifest)).href);
    const hook = () => {};
    const options = buildBaseOptions({ contextWindow: 0, maxTokens: 1 }, { messages: [] },
      { transport: 'sse', fetch: hook, onPayload: hook });
    return options.fetch === hook && options.onPayload === hook && options.transport === 'sse';
  } catch { return false; }
}

export async function apply(ctx, { kimiDatasource = false, grokXSearch = false, opencodeGoQuota = false,
  opencodeApiKeyRef = 'OPENCODE_GO_API_KEY' } = {}) {
  if (typeof kimiDatasource !== 'boolean') throw new TypeError('kimiDatasource must be a boolean.');
  if (typeof grokXSearch !== 'boolean') throw new TypeError('grokXSearch must be a boolean.');
  if (typeof opencodeGoQuota !== 'boolean') throw new TypeError('opencodeGoQuota must be a boolean.');
  if (typeof opencodeApiKeyRef !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(opencodeApiKeyRef)) {
    throw new TypeError('opencodeApiKeyRef must be an environment variable name.');
  }
  // Resolve the exact pi-ai version shipped with the official adapter, not a
  // second transport/auth installation or a package copied into this bundle.
  const require = createRequire(import.meta.url);
  const adapterUrl = pathToFileURL(require.resolve('@deepseek-ai/dsh-llm-pi-ai'));
  const piManifest = findPackageJSON('@earendil-works/pi-ai', adapterUrl);
  if (!piManifest) throw new Error('The official adapter’s pi-ai installation is unavailable.');
  const { builtinProviders } = await import(new URL('./dist/providers/all.js', pathToFileURL(piManifest)).href);
  const { createModels } = await import(new URL('./dist/models.js', pathToFileURL(piManifest)).href);
  const { default: piPackage } = await import(pathToFileURL(piManifest).href, { with: { type: 'json' } });
  const { isAgentLoopRequest, LlmError } = await import(createRequire(adapterUrl).resolve('@deepseek-ai/dsh-llm'));
  const canGuardTransport = await supportsGuardedTransport(piManifest);
  const catalog = builtinProviders();
  let speedSelections;
  const network = await createAutoProxy(() => createRequire(adapterUrl)('undici'));
  const lifetime = new AbortController();
  let api;
  ctx.effect(() => () => {
    lifetime.abort();
    api?.dispose();
    return network.dispose();
  });
  const bindings = subscriptionBindings(ctx.credentials, catalog, recordKeyFor);
  // Codex WebSockets (including reused sockets) have no request-owned send hook.
  // Pin official HTTPS SSE so every turn reaches the same guarded fetch boundary.
  const codex = bindings.profiles().get('subscription-openai-codex');
  if (codex) codex.transport = 'sse';
  const accountModels = new Map(), accountQuotas = new Map();
  const quotaVisibilityChanged = () => {
    if (!lifetime.signal.aborted) ctx.llm.emitAdaptersUpdated();
  };
  const readOpencodeKey = async signal => {
    if (!opencodeGoQuota) return undefined;
    signal?.throwIfAborted();
    try {
      const resolved = await ctx.credentials.resolve(opencodeApiKeyRef);
      return typeof resolved?.value === 'string' && resolved.value ? resolved.value : undefined;
    } catch { return undefined; }
  };
  if (opencodeGoQuota) {
    accountQuotas.set('opencode-go', createAccountQuota(opencodeGoQuotaSource({
      readKey: readOpencodeKey,
      fetchCatalog: (url, options) => network.run(() => fetch(url, options)),
    })));
  }
  const authModels = createModels(bindings.auth);
  for (const profile of bindings.profiles().values()) authModels.setProvider(profile.piProvider);
  for (const provider of PROVIDERS) {
    const source = accountModelSources.get(provider.id);
    if (!bindings.profiles().has(provider.route)) continue;
    const native = catalog.find(item => item.id === provider.id);
    const quotaSource = accountQuotaSources.get(provider.id);
    if (quotaSource) accountQuotas.set(provider.id, createAccountQuota({ ...quotaSource({
      readCredential: signal => bindings.auth.credentials.read(provider.route, { signal }),
      getAuth: signal => network.run(() => authModels.getAuth(provider.route, { signal })),
      fetchCatalog: (url, options) => network.run(() => fetch(url, options)),
    }), onFailureVisibilityChange: quotaVisibilityChanged }));
    if (!source) {
      accountModels.set(provider.id, null);
      native.getModels = native.getAllModels = () => [];
      continue;
    }
    const models = createAccountModels({ ...source({ baseModels: native.getModels(), clientVersion: piPackage.version,
      readCredential: signal => bindings.auth.credentials.read(provider.route, { signal }),
      getAuth: signal => network.run(() => authModels.getAuth(provider.route, { signal })),
      fetchCatalog: (url, options) => network.run(() => fetch(url, options)),
    }), onChange: () => ctx.llm.emitAdaptersUpdated() });
    accountModels.set(provider.id, models);
    // One registered source feeds settings, resolution and streams for this vendor.
    native.getModels = models.getModels;
    native.getAllModels = models.getModels;
  }
  const modelsForRoute = route => accountModels.get(PROVIDERS.find(provider => provider.route === route)?.id);
  const callSignal = signal => signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
  const catalogDisconnect = error => error instanceof SubscriptionError && error.code === 'MODEL_CATALOG_NETWORK';
  async function ensureAccountModels(provider, signal) {
    const models = modelsForRoute(provider);
    if (!models) fail('MODEL_CATALOG_UNAVAILABLE');
    await models.ensure({ retryNetwork: true, signal });
  }
  // The agent prepares outside request-error recovery. Only that boundary gets another
  // validation; at stream entry DSH owns retry policy, budget and the next attempt.
  async function validateCallCatalog(provider, signal, preparing = false) {
    try {
      try { await ensureAccountModels(provider, signal); }
      catch (error) {
        if (!preparing || !catalogDisconnect(error) || signal.aborted) throw error;
        await delay(1000, undefined, { signal });
        await ensureAccountModels(provider, signal);
      }
      signal.throwIfAborted();
    } catch (error) {
      if (lifetime.signal.aborted && signal.reason === lifetime.signal.reason) {
        throw new LlmError('Subscription adapter unloaded', 'ABORTED', { cause: signal.reason });
      }
      signal.throwIfAborted();
      if (catalogDisconnect(error)) {
        // All preparation and send boundaries retain the host's transport retry classification.
        throw new LlmError('MODEL_CATALOG_NETWORK: network connection to the model catalog failed', 'TRANSPORT', { cause: error });
      }
      // Only LlmError keeps its classification at turn/end when prepare fails.
      if (preparing && error instanceof SubscriptionError) throw LlmError.fromFailure({ code: error.code, message: error.message }, { cause: error });
      throw error;
    }
  }
  class SubscriptionAdapter extends PiAiAdapter {
    modelInfo(snapshot, provider, model) {
      const info = super.modelInfo(snapshot, provider, model);
      const descriptor = this.modelOf(snapshot, provider, model);
      const defaultEffort = descriptor.defaultReasoningEffort;
      let reasoning = info.reasoning;
      if (reasoning && !reasoning.defaultEffort && reasoning.efforts.some(effort => effort.id === defaultEffort)) {
        reasoning = { ...reasoning, defaultEffort };
      }
      if (provider === 'subscription-openai-codex' && descriptor.persistent) {
        const effort = { id: 'persistent', name: 'Persistent', description: 'For long tasks. May use more subscription quota.' };
        reasoning = { ...reasoning, efforts: [...(reasoning?.efforts ?? []), effort] };
      }
      return reasoning ? { ...info, reasoning } : info;
    }
    async *streamWithSnapshot(options, snapshot) {
      if (!canGuardTransport) fail('MODEL_TRANSPORT_UNAVAILABLE');
      const signal = callSignal(options.signal);
      const { provider, model: id } = options;
      const expected = currentTestAccountGuard();
      const readGrant = signal => bindings.auth.credentials.read(provider, { signal });
      if (expected) {
        const grant = await readGrant(signal);
        expected(provider, grant, grant?.access); // A panel test cannot silently start under a replacement grant.
      }
      await validateCallCatalog(provider, signal);
      const models = modelsForRoute(provider);
      const activeModel = () => models.getModels().find(model => model.id === id);
      const live = activeModel();
      if (!live) fail('UNKNOWN_MODEL');
      const descriptor = this.modelOf(snapshot, provider, id);
      if (!live.speedAccount || descriptor.speedAccount !== live.speedAccount) fail('MODEL_CATALOG_CHANGED');
      const { tier, turnState } = await speedSelections?.captureRequest(options, { ...live, provider }) ?? {};
      const persistent = provider === 'subscription-openai-codex' && options.reasoningEffort === 'persistent';
      if (persistent && (!descriptor.persistent || !live.persistent || !speedSelections)) fail('UNSUPPORTED_PERSISTENT');
      const changed = tier === undefined ? 'MODEL_CATALOG_CHANGED' : 'SPEED_MODEL_CHANGED';
      let guardFailure;
      const profile = this.profileOf(snapshot, provider).piProvider;
      const requestModels = createModels(bindings.auth);
      requestModels.setProvider({ ...profile, getModels: () => [descriptor], getAllModels: () => [descriptor],
        streamSimple(model, context, nativeOptions) {
          const requestSignal = nativeOptions.signal ?? signal;
          const sdkBearer = nativeOptions.apiKey ?? bearerFrom(nativeOptions.headers);
          const checkGrant = (grant, bearer) => {
            expected?.(provider, grant, bearer);
            if (!bearer || grant?.access !== bearer || speedAccountOf(grant) !== live.speedAccount) fail(changed);
          };
          async function authorize(bearer, send, wireHeaders) {
            try {
              // Reject a replaced bearer before catalog IO, then join current validation.
              checkGrant(await readGrant(requestSignal), bearer);
              await validateCallCatalog(provider, requestSignal);
              const grant = await readGrant(requestSignal);
              requestSignal.throwIfAborted();
              checkGrant(grant, bearer);
              // Codex chooses the inference account from the JWT, whereas its
              // catalog GET uses the stored accountId. Both must refer to this grant.
              if (wireHeaders && provider === 'subscription-openai-codex' && wireHeaders.get('chatgpt-account-id') !== grant.accountId) fail(changed);
              const current = activeModel();
              if (!models.isAuthorizedFor(grant) || current?.speedAccount !== live.speedAccount) fail(changed);
              if (tier !== undefined && !modelSpeed({ ...current, provider }).tiers.some(item => item.id === tier)) fail('UNSUPPORTED_SPEED');
              if (turnState && !isDeepStrictEqual(current.persistent, live.persistent)) fail('UNSUPPORTED_PERSISTENT');
            } catch (error) {
              // OpenAI clients replace local fetch failures with generic connection errors.
              // Keep our classifications; never expose a storage exception or SDK secret.
              if (error instanceof SubscriptionError || error instanceof LlmError) guardFailure = { code: error.code, message: error.message };
              else if (!requestSignal.aborted) guardFailure = { code: 'MODEL_CATALOG_FAILED', message: 'MODEL_CATALOG_FAILED' };
              throw error;
            }
            // No intervening await between the durable grant read/check and invoking the transport.
            return send?.();
          }
          const downstream = nativeOptions.fetch ?? globalThis.fetch;
          const guarded = withSpeedPayload(nativeOptions, tier, () => authorize(sdkBearer));
          if (turnState) {
            // pi-ai captures providerThinkingLevel before onPayload. Map a request-local
            // level through its native resolver without changing the user's model or effort.
            model = { ...model, reasoning: true, thinkingLevelMap: { ...model.thinkingLevelMap, off: 'disabled' } };
            guarded.reasoning = 'off';
            const prepare = guarded.onPayload;
            guarded.onPayload = async (...args) => persistentPayload(await prepare(...args), live.persistent, turnState);
          }
          guarded.fetch = (input, init) => {
            // Snapshot the SDK's fully merged wire headers; do not substitute a good
            // key for a bad Authorization header, nor re-read mutable caller headers.
            const headers = new Headers(init?.headers ?? input?.headers);
            return authorize(bearerFrom(headers), () => downstream(input, { ...init, headers }), headers);
          };
          return profile.streamSimple(model, context, guarded);
        },
      });
      // Keep the DSH selection intact. pi-ai only accepts its own levels; the
      // conversation override above maps to disabled, auxiliary calls use normal defaults.
      const requestOptions = { ...options, signal };
      if (persistent) delete requestOptions.reasoningEffort;
      if (requestOptions.reasoningEffort == null && descriptor.defaultReasoningEffort) {
        requestOptions.reasoningEffort = descriptor.defaultReasoningEffort;
      }
      // Codex Responses rejects temperature, including the zero sent by DSH Auto review.
      if (provider === 'subscription-openai-codex') delete requestOptions.temperature;
      const stream = super.streamWithSnapshot(requestOptions, { ...snapshot, models: requestModels });
      for await (const chunk of network.wrap(stream)) {
        if (chunk.type === 'finish' && chunk.reason.kind === 'error' && guardFailure) {
          yield { ...chunk, reason: { ...chunk.reason, failure: guardFailure } };
        } else if (provider === 'subscription-openai-codex' && chunk.type === 'finish'
          && chunk.replayState?.response?.kind === 'pi-ai' && chunk.replayState.response.provider === 'openai-codex') {
          // DSH validates the saved provider against the session route. subscriptionBindings
          // restores the native identity only at the SDK boundary on the next request.
          const { replayState } = chunk;
          yield { ...chunk, replayState: { ...replayState, response: { ...replayState.response, provider } } };
        } else yield chunk;
      }
    }
    async listModels(provider) {
      if (lifetime.signal.aborted) return [];
      // Only this plugin's own routes are answered here; never a native static directory.
      const entry = PROVIDERS.find(item => item.route === provider);
      if (!entry) return [];
      const models = accountModels.get(entry.id);
      const quota = accountQuotas.get(entry.id);
      // A supported route without a configured model source fails closed.
      if (!models) fail('MODEL_CATALOG_UNAVAILABLE');
      // The picker and the settings list are display reads: they answer from the display
      // validated for the current grant (or nothing) and never wait for an upstream refresh.
      // A cold read starts one background load that is announced through emitAdaptersUpdated.
      // Quota gates discovery only, never resolution or a saved model's requests.
      const view = await models.observe({ isHidden: quota?.failedForIdentity });
      if (view.failure) fail(view.failure);
      if (view.hidden || view.missing) return [];
      if (view.state === 'error' && view.error) fail(view.error);
      // Project the validated display directly. Reading the credential again here could
      // observe a newer grant while these descriptors still belong to the previous one.
      return view.models.map(model => ({ provider, id: model.id, name: model.name,
        inputModalities: [...(model.input ?? [])] }));
    }
    async resolveModel(provider, model, signal) {
      signal = callSignal(signal);
      signal.throwIfAborted();
      const models = modelsForRoute(provider);
      // A supported route without a configured model source must not resolve the SDK's
      // static directory; unknown routes keep the native adapter's own answer.
      if (!models && PROVIDERS.some(item => item.route === provider)) fail('MODEL_CATALOG_UNAVAILABLE');
      if (models) {
        // Selecting a model also stays display-first; only prepareCall/stream authorize it.
        const view = await models.observe({ signal });
        if (view.failure) fail(view.failure);
        if (view.missing) fail('MISSING_CREDENTIAL');
        if (view.state === 'error' && view.error) fail(view.error);
        // A remembered id may only resolve from a collection validated for the current
        // grant (the adapter's baseline contract). A ready collection answers instantly,
        // even while it refreshes; anything else waits for that grant's own catalog.
        if (!view.current) await ensureAccountModels(provider, signal);
      }
      return super.resolveModel(provider, model, signal);
    }
    async prepareCall(provider, model, signal) {
      signal = callSignal(signal);
      await validateCallCatalog(provider, signal, true);
      if (!modelsForRoute(provider)) return super.prepareCall(provider, model, signal);
      const snapshot = this.current();
      const descriptor = this.modelOf(snapshot, provider, model);
      // Keep the descriptor validated by the caller, even if metadata refreshes before streaming.
      const frozen = createModels(bindings.auth);
      frozen.setProvider({ ...this.profileOf(snapshot, provider).piProvider,
        getModels: () => [descriptor], getAllModels: () => [descriptor] });
      const captured = { ...snapshot, models: frozen };
      return { model: this.modelInfo(captured, provider, model), stream: options => this.streamWithSnapshot(options, captured) };
    }
  }
  const adapter = new SubscriptionAdapter({ ...bindings, resolveAttachments: () => ctx.get('attachments') });
  await ctx.inject?.(['agents', 'storageDomain'], async scope => {
    const selections = await createSpeedHost(scope, { adapterUrl, isConversation: isAgentLoopRequest,
      modelFor: async (provider, model, signal) => {
        await ensureAccountModels(provider, callSignal(signal));
        return adapter.modelOf(adapter.current(), provider, model);
      },
      displayModelFor: async (provider, model, signal) => {
        const models = modelsForRoute(provider);
        if (!models) fail('MODEL_CATALOG_UNAVAILABLE');
        signal = callSignal(signal);
        const view = await models.observe({ signal });
        if (view.failure || view.missing || (!view.current && view.error)) fail(view.failure ?? view.error ?? 'MISSING_CREDENTIAL');
        if (!view.current) await models.ensure({ signal });
        const descriptor = (view.current ? view.models : models.getModels()).find(item => item.id === model);
        if (!descriptor) fail('UNKNOWN_MODEL');
        return { ...descriptor, provider };
      },
    });
    scope.effect(() => {
      speedSelections = selections;
      return () => { if (speedSelections === selections) speedSelections = undefined; };
    });
  });
  const routes = [...bindings.profiles().keys()];
  if (routes.length) ctx.llm.registerAdapter(routes, adapter);
  const vendorTools = await registerVendorSkills(ctx, { kimiDatasource, grokXSearch, adapterUrl,
    version: packageInfo.version, signal: lifetime.signal,
    getAuth: (route, signal) => network.run(() => authModels.getAuth(route, { signal })),
    fetchTool: (url, options) => network.run(() => fetch(url, options)),
    attachments: () => ctx.get('attachments'),
  });
  api = createSubscriptions({ authorization: {
    describe: key => ctx.authorization.describe(key),
    begin: request => network.run(() => ctx.authorization.begin(request)),
  }, credentials: ctx.credentials, llm: ctx.llm, catalog, keyFor: recordKeyFor, accountModels, accountQuotas,
    readQuotaKey: (id, signal) => id === 'opencode-go' ? readOpencodeKey(signal) : undefined,
    vendorTools });
  // Startup warmup is a single lifetime-owned metadata operation, not a timer.
  // Deliberately not awaited: a slow catalog endpoint would otherwise delay the
  // whole plugin load, and the picker refreshes when the catalog arrives.
  void api.status(lifetime.signal).catch(() => {});
  ctx.connection.fetch.register({ path: '/api/subscriptions-lite', methods: ['GET', 'POST'],
    requestBody: 'buffered', fetch: createHttpHandler(api) });
}
