import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fail } from './core.js';
import { codexSpeed } from './speed.js';
import { codexPersistent } from './persistent.js';

const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const positive = value => Number.isSafeInteger(value) && value > 0;
// pi-ai's level convention (getSupportedThinkingLevels): a missing level falls back to the
// default capability, null removes it, and xhigh/max exist only when explicitly mapped.
// Harness refuses a reasoning model that exposes no selectable effort and then drops the
// whole provider, so metadata without a usable declaration must keep the provider default.
const selectableEffort = map => levels.some(level => {
  const mapped = map?.[level];
  return mapped !== null && (level === 'xhigh' || level === 'max' ? mapped !== undefined : true);
});

function codexModels(value, baseline) {
  if (!Array.isArray(value?.models) || value.models.length > 1000 || !baseline.length) fail('MODEL_CATALOG_INVALID');
  const selected = new Map();
  for (const row of value.models) {
    if (row?.visibility !== 'list' || row.supported_in_api === false) continue;
    const id = row.slug;
    if (selected.has(id)) continue;
    const base = template(baseline, id, { inheritTransportHints: false });
    const efforts = Array.isArray(row.supported_reasoning_levels) ? row.supported_reasoning_levels.map(item => item?.effort) : [];
    const thinkingLevelMap = Object.fromEntries(levels.map(level => [level, null]));
    for (const effort of efforts) {
      const level = effort === 'none' ? 'off' : effort;
      if (levels.includes(level)) thinkingLevelMap[level] = effort;
    }
    const input = Array.isArray(row.input_modalities) ? row.input_modalities.filter(type => ['text', 'image'].includes(type)) : [];
    const reasoning = efforts.length > 0 && selectableEffort(thinkingLevelMap);
    const defaultEffort = efforts.includes(row.default_reasoning_level) ? canonicalEffort(row.default_reasoning_level) : undefined;
    selected.set(id, { priority: Number.isFinite(row.priority) ? row.priority : 0, model: {
      ...base, id, name: typeof row.display_name === 'string' && row.display_name.trim() ? row.display_name.slice(0, 200) : id,
      input: input.length ? [...new Set(input)] : ['text'], reasoning, thinkingLevelMap,
      speed: codexSpeed(row), persistent: codexPersistent(row),
      supportsReasoningEffortUpdates: row.supports_reasoning_effort_updates === true,
      ...(reasoning && thinkingLevelMap[defaultEffort] != null ? { defaultReasoningEffort: defaultEffort } : {}),
      contextWindow: positive(row.context_window) ? row.context_window : positive(row.max_context_window) ? row.max_context_window : base.contextWindow,
      ...(positive(row.max_context_window) ? { maxContextWindow: row.max_context_window } : {}),
    } });
  }
  return [...selected.values()].sort((a, b) => a.priority - b.priority).map(item => item.model);
}

const emptyCost = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
const effortMap = efforts => Object.fromEntries(levels.map(level => [level,
  efforts.includes(level === 'off' ? 'none' : level) ? (level === 'off' ? 'none' : level) : null]));
const canonicalEffort = effort => effort === 'none' ? 'off' : effort;
function dataRows(value) {
  if (!Array.isArray(value?.data) || value.data.length > 1000) fail('MODEL_CATALOG_INVALID');
  return value.data;
}
function template(baseModels, id, { inheritTransportHints = true } = {}) {
  const known = baseModels.find(model => model.id === id);
  const base = known ?? baseModels[0];
  if (!base) fail('MODEL_CATALOG_INVALID');
  // Kimi/Grok use SDK endpoint compatibility hints. Codex flags (e.g. tool search)
  // vary by model and must never be borrowed from an unrelated SDK ID.
  const hints = known ?? (inheritTransportHints ? base : undefined);
  return { type: 'chat', api: base.api, baseUrl: base.baseUrl, provider: base.provider,
    // Missing output limits use a local generation policy, not another model's claimed capability.
    maxTokens: known?.maxTokens ?? 16384, contextWindow: known?.contextWindow ?? 32768,
    ...(hints?.compat ? { compat: { ...hints.compat } } : {}),
    ...(hints?.inputLimits ? { inputLimits: structuredClone(hints.inputLimits) } : {}), cost: known?.cost ?? emptyCost() };
}
function kimiModels(value, baseline) {
  if (value?.has_more === true) fail('MODEL_CATALOG_INVALID'); // Never publish an incomplete page as the full catalog.
  return dataRows(value).map(row => {
    const base = template(baseline, row?.id);
    const effort = row?.reasoning?.effort;
    const declared = row?.think_efforts?.support === true ? row.think_efforts.valid_efforts : effort?.valid;
    const onlyThinking = row?.reasoning?.type === 'only' || row?.supports_thinking_type === 'only';
    const efforts = Array.isArray(declared) ? declared.filter(item => (levels.includes(item) || item === 'none')
      && (!onlyThinking || !['none', 'off'].includes(item))) : [];
    const defaultEffort = canonicalEffort(row?.think_efforts?.default_effort ?? effort?.default);
    const thinkingLevelMap = effortMap(efforts);
    const reasoning = (row?.supports_reasoning === true || onlyThinking) && selectableEffort(thinkingLevelMap);
    return { ...base, id: row?.id, name: row?.display_name ?? row?.id,
      contextWindow: positive(row?.context_length) ? row.context_length : positive(row?.limit?.context) ? row.limit.context : base.contextWindow,
      input: row?.supports_image_in === true || row?.modalities?.input?.includes('image') ? ['text', 'image'] : ['text'],
      reasoning, thinkingLevelMap,
      // A same-ID capability upgrade must reach the wire, even when its SDK template predates efforts.
      ...(Array.isArray(declared) ? { compat: { ...base.compat, supportsReasoningEffort: efforts.length > 0 } } : {}),
      ...(reasoning && thinkingLevelMap[defaultEffort] != null ? { defaultReasoningEffort: defaultEffort } : {}),
    };
  });
}
async function grokModels(value, baseline, { query }) {
  const rows = dataRows(value);
  const language = await query('https://api.x.ai/v1/language-models');
  if (!Array.isArray(language?.models) || language.models.length > 1000) fail('MODEL_CATALOG_INVALID');
  const textModels = new Map(language.models.filter(row => Array.isArray(row?.input_modalities)
    && row.input_modalities.includes('text') && Array.isArray(row.output_modalities)
    && row.output_modalities.length === 1 && row.output_modalities[0] === 'text').map(row => [row.id, row]));
  return rows.flatMap(row => {
    const text = textModels.get(row?.id);
    // xAI documents that multi-agent models cannot accept custom function tools.
    if (!text || /multi-agent/i.test(row?.id) || text.capabilities?.function_calling === false) return [];
    const base = template(baseline, row?.id);
    const known = baseline.find(model => model.id === row?.id);
    const capabilities = row?.capabilities ?? text.capabilities;
    const efforts = Array.isArray(capabilities?.reasoning_effort) ? capabilities.reasoning_effort : undefined;
    const thinkingLevelMap = efforts ? effortMap(efforts) : known?.thinkingLevelMap ?? effortMap([]);
    const reasoning = (efforts ? efforts.some(effort => effort !== 'none') : known?.reasoning === true)
      && selectableEffort(thinkingLevelMap);
    const defaultEffort = efforts?.includes(capabilities.default_reasoning_effort)
      ? canonicalEffort(capabilities.default_reasoning_effort) : undefined;
    return [{ ...base, id: row?.id, name: row?.id,
      contextWindow: positive(row?.context_length) ? row.context_length : base.contextWindow,
      input: text.input_modalities?.includes('image') ? ['text', 'image'] : ['text'],
      reasoning, thinkingLevelMap,
      ...(reasoning && thinkingLevelMap[defaultEffort] != null ? { defaultReasoningEffort: defaultEffort } : {}),
    }];
  });
}
function fingerprint(credential) {
  if (credential?.type !== 'oauth' || typeof credential.access !== 'string' || !credential.access) return undefined;
  return createHash('sha256').update(JSON.stringify(['dk-dsh-subscriptions:catalog',
    credential.accountId, credential.subject, credential.refresh, credential.access])).digest('hex');
}

// A model response with a known error is already conclusive. Discard its body,
// but do not wait for (or reclassify) broken or indefinitely stalled cleanup.
async function discard(body, errorPrefix) {
  const cancelled = body?.cancel();
  if (errorPrefix === 'MODEL_CATALOG') cancelled?.catch(() => {});
  else await cancelled;
}

// Bound both declared and streamed bytes before parsing untrusted metadata.
export async function catalogJson(response, errorPrefix = 'MODEL_CATALOG') {
  const limit = 1024 * 1024;
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > limit) { await discard(response.body, errorPrefix); fail(`${errorPrefix}_INVALID`); }
  if (!response.body) fail(`${errorPrefix}_INVALID`);
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await discard(reader, errorPrefix); fail(`${errorPrefix}_INVALID`); }
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(`${errorPrefix}_INVALID`); }
  } finally { reader.releaseLock(); }
}

// Only classified connection failures can replay an authenticated GET. Do not match
// upstream message text (not even "fetch failed"), TLS certificate errors or HTTP status.
const transientCodes = new Set(['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'EAI_AGAIN',
  'ENETUNREACH', 'EHOSTUNREACH', 'ERR_TLS_HANDSHAKE_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);
function temporaryConnection(error, depth = 0) {
  if (!error || depth > 8 || error.name === 'AbortError') return false;
  if (error.code != null && !transientCodes.has(error.code)) return false;
  // Multiple IP addresses can produce an AggregateError. An unknown or permanent
  // failure on any path is not evidence that this was just a temporary disconnect.
  if (error instanceof AggregateError) return error.errors.length > 0 && error.errors.every(e => temporaryConnection(e, depth + 1));
  return error.cause ? temporaryConnection(error.cause, depth + 1) : transientCodes.has(error.code);
}

// One retry per catalog load, including xAI's two GETs. The second attempt may
// use all remaining time; neither a retry nor a new URL restarts the shared clock.
function modelTransport(signal = AbortSignal.timeout(10000), beforeRetry) {
  let retried = false;
  return async request => {
    for (;;) {
      signal.throwIfAborted();
      const timeout = !retried && AbortSignal.timeout(4000);
      const attempt = timeout ? AbortSignal.any([signal, timeout]) : signal;
      try {
        return await request(attempt);
      } catch (error) {
        signal.throwIfAborted();
        const expired = timeout && timeout.aborted && (error === timeout.reason || error?.name === 'AbortError');
        if (!expired && !temporaryConnection(error)) throw error;
        if (retried) fail('MODEL_CATALOG_NETWORK');
        retried = true;
        try { await delay(150, undefined, { signal }); } catch (cancel) { signal.throwIfAborted(); throw cancel; }
        signal.throwIfAborted();
        await beforeRetry(signal);
      }
    }
  };
}

// One auth/HTTP boundary for all vendors. Raw identity reads stay local; the
// shared catalog flight owns official OAuth refresh as well as metadata HTTP.
export function remoteSource({ endpoint, normalize, scope = 'account', headers = () => ({}), errorPrefix = 'MODEL_CATALOG' }) {
  return ({ baseModels, clientVersion, readCredential, getAuth, fetchCatalog }) => ({
    scope, identityForGrant: fingerprint,
    async readIdentity(signal) { return fingerprint(await readCredential(signal)); },
    async resolveIdentity(signal) {
      if (!fingerprint(await readCredential(signal))) return undefined;
      const resolved = await getAuth(signal); // Official resolver safely persists rotation.
      if (resolved?.source !== 'OAuth') fail(`${errorPrefix}_DENIED`);
      const credential = await readCredential(signal);
      if (!fingerprint(credential)) return undefined;
      const bearer = resolved.auth?.apiKey ?? new Headers(resolved.auth?.headers).get('authorization')?.replace(/^Bearer\s+/i, '');
      if (credential.access !== bearer) fail(`${errorPrefix}_CHANGED`);
      return fingerprint(credential);
    },
    async loadModels({ identity, signal, onNetworkStart, onNetworkEnd }) {
      const credential = await readCredential(signal);
      if (fingerprint(credential) !== identity) fail(`${errorPrefix}_CHANGED`);
      const models = errorPrefix === 'MODEL_CATALOG';
      const run = models ? modelTransport(signal, async budget => {
        onNetworkEnd?.();
        if (fingerprint(await readCredential(budget)) !== identity) fail('MODEL_CATALOG_CHANGED');
      }) : request => request(signal);
      async function query(url) {
        const requestHeaders = { authorization: `Bearer ${credential.access}`, accept: 'application/json', ...headers(credential) };
        return run(async attempt => {
          if (models) onNetworkStart?.();
          const response = await fetchCatalog(url, { method: 'GET', redirect: 'error', signal: attempt, headers: requestHeaders });
          if (!response.ok) {
            await discard(response.body, errorPrefix);
            fail([401, 403].includes(response.status) ? `${errorPrefix}_DENIED`
              : response.status === 429 ? `${errorPrefix}_RATE_LIMIT` : `${errorPrefix}_FAILED`);
          }
          const value = await catalogJson(response, errorPrefix);
          if (models) { attempt.throwIfAborted(); onNetworkEnd?.(); }
          return value;
        });
      }
      return normalize(await query(endpoint(clientVersion)), baseModels, { credential, query });
    },
  });
}
// Bind consent to the credential that supplied these descriptors, not a later
// credential read that may already belong to another account.
export function speedAccountOf(credential) {
  const identity = [credential?.accountId, credential?.subject, credential?.refresh, credential?.access]
    .find(value => typeof value === 'string' && value.length);
  return identity && createHash('sha256').update(`dk-dsh-subscriptions:speed:${identity}`).digest('hex');
}
function scopedCatalog(normalize) {
  return async (payload, baseline, context) => {
    const speedAccount = speedAccountOf(context.credential);
    return (await normalize(payload, baseline, context)).map(model => ({ ...model, speedAccount }));
  };
}
const openAICodexModels = remoteSource({
  endpoint: version => `https://chatgpt.com/backend-api/codex/models?client_version=${encodeURIComponent(version)}`,
  headers: credential => {
    if (typeof credential.accountId !== 'string' || !credential.accountId) fail('MODEL_CATALOG_DENIED');
    return { 'chatgpt-account-id': credential.accountId, originator: 'pi' };
  },
  normalize: scopedCatalog(codexModels),
});
const kimiCodingModels = remoteSource({ endpoint: () => 'https://api.kimi.com/coding/v1/models', normalize: scopedCatalog(kimiModels) });

// Verified remote catalogs only; SDK lists supply transport templates, never names.
const xaiModels = remoteSource({ endpoint: () => 'https://api.x.ai/v1/models', normalize: scopedCatalog(grokModels), scope: 'vendor' });
export const accountModelSources = new Map([['openai-codex', openAICodexModels], ['kimi-coding', kimiCodingModels], ['xai', xaiModels]]);
