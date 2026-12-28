import { createHash, createHmac, randomBytes } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';
import { createHttpHandler, fail, PROVIDERS } from './core.js';
import { createSpeedSelections } from './speed.js';

// Use the host's existing storage/validation packages, not a second installation.
export async function createSpeedHost(ctx, { adapterUrl, modelFor, displayModelFor, isConversation }) {
  const require = createRequire(adapterUrl);
  const { defineDomain, domainTable } = await import(require.resolve('@deepseek-ai/dsh-storage-domain'));
  const { z } = await import(require.resolve('zod'));
  const recentChoice = z.object({ provider: z.string().max(200), model: z.string().max(200), tier: z.string().max(64), account: z.string().max(64).optional() }).strict();
  const sessionChoice = recentChoice.extend({ inherited: z.literal(true).optional() });
  const domain = await ctx.storageDomain.open(defineDomain({ name: 'dk_subscription_speed', version: 2, compatibleVersions: [1], layout: 'per-record',
    tables: { sessions: domainTable(z.object({ sessionId: z.string().max(200), choices: z.array(sessionChoice).max(1000) }).strict()), recent: domainTable(recentChoice) },
  }));
  ctx.effect(() => () => domain.close());
  // The v2 per-record reader treats a newer stamp as missing, losing explicit Normal on rollback.
  const modeChoice = z.object({ provider: z.literal('subscription-openai-codex'), model: z.string().max(200), account: z.string().min(1).max(64) }).strict();
  const modes = await ctx.storageDomain.open(defineDomain({ name: 'dk_subscription_persistent', version: 1, layout: 'per-record',
    tables: { enabled: domainTable(z.object({ sessionId: z.string().max(200), choices: z.array(modeChoice).max(1000) }).strict()) },
  }));
  ctx.effect(() => () => modes.close());
  const enabled = modes.table('enabled');
  const table = domain.table('sessions'), recent = domain.table('recent');
  const key = id => createHash('sha256').update(id).digest('hex');
  const lastKey = (provider, model, account) => key(JSON.stringify([provider, model, account]));
  // Process-local, tuple-specific view token; never expose the durable consent key.
  const viewKey = randomBytes(32);
  const selections = createSpeedSelections({
    viewScope: ({ sessionId, provider, model }, account) => createHmac('sha256', viewKey)
      .update(JSON.stringify([sessionId, provider, model, account])).digest('base64url'),
    read(id) { const value = table.get(key(id)); return value?.sessionId === id ? value : undefined; },
    write: (id, value) => table.put(key(id), { sessionId: id, ...value }),
    readPersistent(id) { const value = enabled.get(key(id)); return value?.sessionId === id ? value.choices : []; },
    writePersistent: (id, choices) => enabled.put(key(id), { sessionId: id, choices }),
    readLast(provider, model, account) {
      const saved = recent.get(lastKey(provider, model, account));
      if (saved) return saved;
      // v1 stored just one latest tuple per provider. Leave it untouched when
      // writing a different tuple; an explicit v2 Normal still supersedes it.
      const legacyId = `dk-dsh-subscriptions:speed-last:${provider}`;
      const legacy = table.get(key(legacyId));
      return legacy?.sessionId === legacyId && legacy.choices[0]?.provider === provider ? legacy.choices[0] : undefined;
    },
    writeLast: (provider, value) => recent.put(lastKey(provider, value.model, value.account), { provider, ...value }),
    sessionExists: id => !!ctx.agents.get(id), modelFor, displayModelFor,
    validateSelection: input => route(input),
  });
  const requestContext = new AsyncLocalStorage();
  ctx.on('llm/stream', (options, next) => {
    const context = { sessionId: options.sessionId, provider: options.provider, model: options.model,
      conversation: isConversation(options) };
    const run = fn => requestContext.run(context, fn);
    const stream = run(next)[Symbol.asyncIterator]();
    return { [Symbol.asyncIterator]() { return this; },
      next: value => run(() => stream.next(value)),
      return: value => run(() => stream.return?.(value) ?? Promise.resolve({ done: true, value })),
      throw: error => run(() => stream.throw ? stream.throw(error) : Promise.reject(error)),
    };
  });
  ctx.on('agent/pre-step', async ({ agent, modelSelection, signal, turn }, next) => {
    const decision = await next();
    if (decision.kind !== 'reject' && !signal.aborted) {
      if (PROVIDERS.some(provider => provider.route === modelSelection.provider)) await selections.beginStep(agent.session.id, modelSelection, signal, turn);
      else selections.endSession(agent.session.id);
    }
    return decision;
  });
  ctx.on('agent/disposed', ({ agent }) => selections.endSession(agent.session.id));
  const route = input => {
    const current = ctx.agents.get(input.sessionId)?.model.current();
    if (!current || current.provider !== input.provider || current.model !== input.model) fail('SPEED_MODEL_CHANGED');
  };
  // Exact Connection routes are authenticated and owner-only. Reuse the same
  // Origin/JSON/custom-header guard as credential mutations, without a tool API.
  const handler = createHttpHandler({
    status: () => { fail('INVALID_REQUEST'); },
    async speedState(input, signal) { route(input); return selections.state(input, signal); },
    async speedSelect(input, signal) { route(input); return selections.select(input, signal); },
    async persistentSelect(input, signal) { route(input); return selections.selectPersistent(input, signal); },
  });
  ctx.connection.fetch.register({ path: '/api/subscriptions-lite/speed', methods: ['POST'], requestBody: 'buffered', fetch: handler });
  return { ...selections, captureRequest(options, model) {
    const context = requestContext.getStore();
    const matches = context?.sessionId === options.sessionId && context?.provider === options.provider && context?.model === options.model;
    return selections.captureRequest({ ...options, conversation: matches ? context.conversation : isConversation(options) }, model);
  } };
}
