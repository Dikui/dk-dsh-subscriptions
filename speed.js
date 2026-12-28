import { fail, SubscriptionError } from './core.js';

const normal = Object.freeze({ id: 'default', name: 'Normal' });
const validId = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value);

// All capability sources use this contract: default is always available;
// non-default ids are canonical wire values, aliases are explicit and scoped.
function normalizeSpeed(capability) {
  const tiers = new Map([['default', normal]]), aliases = new Map();
  const rows = Array.isArray(capability?.tiers) ? capability.tiers : [];
  // Reject oversized declarations instead of aliasing a truncated canonical id.
  if (rows.length > 33) return { tiers: [normal] };
  const declaredIds = new Set(rows.filter(tier => validId(tier?.id)).map(tier => tier.id));
  for (const tier of rows) {
    if (tiers.size >= 33) break;
    if (!validId(tier?.id) || tiers.has(tier.id)) continue;
    tiers.set(tier.id, { id: tier.id,
      name: typeof tier.name === 'string' && tier.name.trim() ? tier.name.slice(0, 80) : tier.id,
      ...(typeof tier.description === 'string' && tier.description.trim() ? { description: tier.description.slice(0, 300) } : {}),
    });
    aliases.set(tier.id, Array.isArray(tier.aliases) ? tier.aliases.slice(0, 32) : []);
  }
  const owners = new Map();
  for (const [id, names] of aliases) {
    for (const alias of names) {
      if (!validId(alias) || alias === 'default' || declaredIds.has(alias)) continue;
      if (!owners.has(alias)) owners.set(alias, id);
      else if (owners.get(alias) !== id) owners.set(alias, null);
    }
  }
  for (const tier of tiers.values()) {
    const names = [...owners].filter(([, id]) => id === tier.id).map(([alias]) => alias);
    if (names.length) tier.aliases = names;
  }
  return { tiers: [...tiers.values()] };
}

// Catalog adapters only translate source data, never choose the resolution path.
// Never inherit a template's tiers or treat a paid catalog default as consent.
export function codexSpeed(row) {
  if (Array.isArray(row.service_tiers) && row.service_tiers.length > 33) return { tiers: [normal] };
  const tiers = Array.isArray(row.service_tiers) ? [...row.service_tiers] : [];
  if (!tiers.some(tier => tier?.id === 'priority') && Array.isArray(row.additional_speed_tiers) && row.additional_speed_tiers.includes('fast')) {
    tiers.unshift({ id: 'priority', name: 'Fast' }); // Official legacy fast -> priority mapping.
  }
  return normalizeSpeed({ tiers: tiers.map(tier => tier?.id === 'priority' ? { ...tier, aliases: ['fast'] } : tier) });
}

// Verified interface contracts are data with explicit applicability, not a
// second vendor-specific resolver. A shared API name alone proves nothing.
const requestSpeedCapabilities = [
  { appliesTo: { provider: 'subscription-xai', api: 'openai-responses', type: 'chat' },
    speed: { tiers: [{ id: 'priority', name: 'Priority', aliases: ['fast'],
      description: 'Premium scheduling; OAuth entitlement and subscription-only billing unverified. Not Grok Build Fast.' }] } },
];

export function modelSpeed(model) {
  // Even an empty/invalid explicit declaration must not enable a broader fallback.
  if (model?.speed !== undefined) return { ...normalizeSpeed(model.speed), source: 'model' };
  const request = requestSpeedCapabilities.find(({ appliesTo }) => Object.entries(appliesTo).every(([key, value]) => model?.[key] === value));
  return { ...normalizeSpeed(request?.speed), source: request ? 'request' : 'default' };
}

function canonicalTier(speed, value) {
  const exact = speed.tiers.find(tier => tier.id === value);
  return (exact ?? speed.tiers.find(tier => tier.aliases?.includes(value)))?.id;
}

// One interface owns validation, durable per-session/model selection and request
// snapshots. Storage is a host sidecar, never a prompt or an experimental log event.
// The latest explicit choice is scoped to one account/provider/model. A session
// copies it (or Normal) on first observation/use rather than following later clicks.
export function createSpeedSelections({ read, write, readLast = () => undefined, writeLast = async () => {},
  readPersistent = () => [], writePersistent,
  modelFor, displayModelFor = modelFor, viewScope, sessionExists, validateSelection = () => {} }) {
  const pending = new Map(), steps = new Map();
  const matchesChoice = (choice, input, account) => choice.provider === input.provider
    && choice.model === input.model && choice.account === account;
  function check({ sessionId, provider, model }) {
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 200 || !sessionExists(sessionId)) fail('SPEED_SESSION_UNAVAILABLE');
    if (typeof provider !== 'string' || typeof model !== 'string' || !model || model.length > 200) fail('UNKNOWN_MODEL');
  }
  function choiceFor(input, account) {
    return read(input.sessionId)?.choices?.find(choice => matchesChoice(choice, input, account));
  }
  function remembered(input, account, speed) {
    const last = readLast(input.provider, input.model, account);
    return last?.model === input.model && last.account === account ? canonicalTier(speed, last.tier) ?? 'default' : 'default';
  }
  function save(input, choice) {
    const choices = (read(input.sessionId)?.choices ?? []).filter(row => !matchesChoice(row, input, choice.account));
    if (choices.length >= 1000) fail('SPEED_SELECTION_LIMIT');
    return write(input.sessionId, { choices: [...choices, choice] });
  }
  // Table reads are synchronous but read/merge/write is not atomic. Serialize
  // per-session writes (including first bindings); unrelated sessions stay local.
  function queued(sessionId, prepared, commit) {
    const previous = pending.get(sessionId);
    const operation = Promise.allSettled([previous, prepared]).then(([, result]) => {
      if (result.status === 'rejected') throw result.reason;
      return commit(result.value, !!previous);
    });
    pending.set(sessionId, operation);
    return operation.finally(() => { if (pending.get(sessionId) === operation) pending.delete(sessionId); });
  }
  function bind(input, model, signal) {
    const account = model.speedAccount;
    const existing = choiceFor(input, account);
    if (existing && !pending.has(input.sessionId)) return existing;
    return queued(input.sessionId, undefined, async () => {
      signal?.throwIfAborted();
      const saved = choiceFor(input, account);
      if (saved) return saved;
      const choice = { provider: input.provider, model: input.model, ...(account ? { account } : {}),
        tier: remembered(input, account, modelSpeed(model)), inherited: true };
      await save(input, choice);
      return choice;
    });
  }
  async function display(input, signal) {
    check(input);
    const model = await displayModelFor(input.provider, input.model, signal);
    if (!model) fail('UNKNOWN_MODEL');
    return model;
  }
  function selectedTier(choice, speed) {
    if (speed.tiers.length < 2) return 'default';
    return canonicalTier(speed, choice.tier) ?? (choice.inherited ? 'default' : undefined);
  }
  function supportsPersistent(input, model) {
    return input.provider === 'subscription-openai-codex' && !!model.speedAccount && !!model.persistent;
  }
  function stateOf(input, model, choice) {
    const speed = modelSpeed(model), tier = selectedTier(choice, speed);
    return { sessionId: input.sessionId, provider: input.provider, model: input.model,
      source: speed.source, tiers: speed.tiers, selected: tier ?? 'default', stale: tier === undefined,
      ...(supportsPersistent(input, model) ? { persistent: readPersistent(input.sessionId).some(row => matchesChoice(row, input, model.speedAccount)) } : {}),
      ...(viewScope ? { viewScope: viewScope(input, model.speedAccount) } : {}) };
  }
  async function state(input, signal) {
    const model = await display(input, signal);
    validateSelection(input);
    return stateOf(input, model, await bind(input, model, signal));
  }
  async function select(input, signal, persistentChange = false) {
    check(input);
    if (persistentChange && typeof input.enabled !== 'boolean') fail('INVALID_REQUEST');
    // Reserve the click's queue position synchronously, even if its identity read
    // is slow or fails. Later saves cannot overtake a pending write.
    return queued(input.sessionId, display(input, signal), async (model, waited) => {
      signal?.throwIfAborted();
      const account = model.speedAccount;
      if (viewScope && input.viewScope !== viewScope(input, account)) fail('SPEED_MODEL_CHANGED');
      const tier = persistentChange ? undefined : canonicalTier(modelSpeed(model), input.tier);
      if (!persistentChange) {
        if (tier === undefined) fail('UNSUPPORTED_SPEED');
        if (tier !== 'default' && input.confirmed !== true) fail('SPEED_CONFIRMATION_REQUIRED');
      }
      if (waited) {
        model = await display(input, signal);
        if (model.speedAccount !== account) fail('SPEED_MODEL_CHANGED');
        if (!persistentChange && canonicalTier(modelSpeed(model), input.tier) !== tier) fail('UNSUPPORTED_SPEED');
      }
      signal?.throwIfAborted();
      validateSelection(input);
      const existing = choiceFor(input, account);
      if (persistentChange) {
        if (!supportsPersistent(input, model) || !writePersistent) fail('UNSUPPORTED_PERSISTENT');
        // The view token comes from state(), which has already bound the speed.
        if (!existing) fail('SPEED_MODEL_CHANGED');
        const choices = readPersistent(input.sessionId).filter(row => !matchesChoice(row, input, account));
        if (input.enabled) choices.push({ provider: input.provider, model: input.model, account });
        if (choices.length > 1000) fail('SPEED_SELECTION_LIMIT');
        await writePersistent(input.sessionId, choices);
        return stateOf(input, model, existing);
      }
      // An explicit Normal is stored too, so it overrides the remembered tier.
      const choice = { provider: input.provider, model: input.model, tier, ...(account ? { account } : {}) };
      await save(input, choice);
      await writeLast(input.provider, choice);
      return stateOf(input, model, choice);
    });
  }
  function choiceAtStep(step, model, signal) {
    return step.atEntry?.find(row => matchesChoice(row, step, model.speedAccount)) ?? bind(step, model, signal);
  }
  function snapshot(step, choice, model) {
    const tier = selectedTier(choice, modelSpeed(model));
    if (tier === undefined) fail('UNSUPPORTED_SPEED');
    // A late bind can supply Speed, but cannot grant Persistent retroactively.
    const persistent = supportsPersistent(step, model) && step.modesAtEntry.some(row => matchesChoice(row, step, model.speedAccount));
    Object.assign(step, { account: choice.account, inherited: choice.inherited, tier, persistent });
    delete step.atEntry;
    delete step.modesAtEntry;
  }
  function forRequest(step, model, speed) {
    if (speed.tiers.length < 2) return undefined; // No capability: leave the wire request untouched.
    if (step.account !== model.speedAccount) return 'default';
    if (speed.tiers.some(tier => tier.id === step.tier)) return step.tier;
    if (step.inherited) return 'default';
    fail('UNSUPPORTED_SPEED'); // Never reinterpret a step's canonical id as a new alias.
  }
  return {
    state, select, selectPersistent: (input, signal) => select(input, signal, true),
    // Called at the accepted step boundary; retries keep this value even if the
    // user changes Speed while the model is working. No selection leaks to tools.
    async beginStep(sessionId, selection, signal, turn) {
      const input = { sessionId, provider: selection.provider, model: selection.model };
      // No account guess or extra catalog read. If strict lookup disconnects,
      // capture can finish binding once prepare/stream recover the real descriptor.
      // Hold the immutable local row, not an assumed account: a later click may
      // replace it while authorization is pending, but applies only to the next step.
      const previous = steps.get(sessionId);
      const continuing = Number.isSafeInteger(turn) && previous?.turn === turn
        && previous.provider === input.provider && previous.model === input.model;
      const step = { ...input, atEntry: read(sessionId)?.choices, modesAtEntry: readPersistent(sessionId),
        turn, budget: continuing ? previous.budget : {} };
      steps.set(sessionId, step);
      let descriptor;
      try { descriptor = await modelFor(input.provider, input.model, signal); }
      catch (error) {
        signal?.throwIfAborted();
        // Keep the account-bound intent, not a stale descriptor. Prepare and stream
        // must still authorize the model, and capture must still authorize the tier.
        if (error instanceof SubscriptionError && error.code === 'MODEL_CATALOG_NETWORK') return;
        throw error;
      }
      if (!descriptor) fail('UNKNOWN_MODEL');
      const choice = await choiceAtStep(step, descriptor, signal);
      signal?.throwIfAborted();
      snapshot(step, choice, descriptor);
    },
    endSession(sessionId) { steps.delete(sessionId); },
    async captureRequest(options, model) {
      const step = steps.get(options.sessionId);
      const tier = await this.capture(options, model); // Includes recovery of a disconnected pre-step.
      if (options.conversation !== true || !step?.persistent || step.provider !== options.provider
        || step.model !== model.id || step.account !== model.speedAccount) return { tier };
      if (!supportsPersistent(step, model)) fail('UNSUPPORTED_PERSISTENT');
      if (step.budget.account !== step.account) step.budget = { account: step.account, state: {} };
      return { tier, turnState: step.budget.state };
    },
    capture(options, model) {
      const { sessionId, provider } = options;
      if (!sessionId || options.conversation !== true) return undefined;
      const speed = modelSpeed(model);
      const step = steps.get(sessionId);
      const input = { sessionId, provider, model: model.id };
      if (step?.provider === provider && step.model === input.model) {
        if (step.tier !== undefined) return forRequest(step, model, speed);
        // Only a classified disconnect left this step unbound. Concurrent retries
        // share its first recovered bind, but each still validates its own account.
        step.recovery ??= Promise.resolve(choiceAtStep(step, model, options.signal))
          .then(choice => snapshot(step, choice, model)).finally(() => { delete step.recovery; });
        return step.recovery.then(() => forRequest(step, model, speed));
      }
      if (speed.tiers.length < 2) return undefined;
      // No matching accepted step: keep the existing non-mutating caller contract.
      const choice = choiceFor(input, model.speedAccount);
      if (!choice) return remembered(input, model.speedAccount, speed);
      return selectedTier(choice, speed) ?? fail('UNSUPPORTED_SPEED');
    },
  };
}

// onPayload survives pi-ai streamSimple; serviceTier alone is dropped by 1.3.0.
// The callback is request-local and preserves any pre-existing payload hook.
export function withSpeedPayload(options, tier, authorize) {
  return { ...options, onPayload: async (payload, model) => {
    const next = await options?.onPayload?.(payload, model) ?? payload;
    await authorize(); // All requests, including Normal and auxiliary calls, must still be authorized.
    if (tier === undefined) return next;
    // Codex treats explicit `default` as a client sentinel: standard requests
    // omit the wire field (official openai_models.rs/config_types.rs contract).
    if (tier === 'default') { const { service_tier, ...standard } = next; return standard; }
    return { ...next, service_tier: tier };
  } };
}
