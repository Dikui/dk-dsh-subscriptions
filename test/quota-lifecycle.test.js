import assert from 'node:assert/strict';
import test from 'node:test';
import { createHttpHandler, createSubscriptions } from '../core.js';
import { createAccountModels, createAccountQuota } from '../models.js';
import { accountQuotaSources } from '../quota-sources.js';

// small/spec — status/HTTP public seam; memory credentials and synthetic external metadata.
function fixture({ suspendQuota = false } = {}) {
  const records = new Map(); const requests = [];
  const keyFor = id => `llm-pi-ai/${id}`;
  const grant = () => ({ kind: 'grant', payload: { type: 'oauth', access: 'ACCESS-SECRET', accountId: 'ACCOUNT-SECRET', expires: 3600000 } });
  const credentials = { readRecord: async key => records.get(key), async modifyRecord(key, mutate) {
    const next = await mutate(records.get(key)); if (next) records.set(key, next); return records.get(key);
  } };
  const accountModels = new Map(), accountQuotas = new Map();
  let denyQuota = false;
  const catalog = ['openai-codex', 'kimi-coding', 'xai'].map(id => {
    const models = createAccountModels({ identityForGrant: grant => grant?.access, readIdentity: async () => records.get(keyFor(id))?.payload?.access,
      loadModels: async () => [{ id: `${id}-model`, name: `${id} model` }] });
    accountModels.set(id, models);
    const source = accountQuotaSources.get(id);
    if (source) accountQuotas.set(id, createAccountQuota(source({
      readCredential: async () => records.get(keyFor(id))?.payload,
      getAuth: async () => ({ source: 'OAuth', auth: { apiKey: records.get(keyFor(id))?.payload?.access } }),
      fetchCatalog: async (url, { signal }) => { requests.push([id, url, signal]);
        if (suspendQuota) return new Promise(() => {});
        return denyQuota ? new Response('SECRET', { status: 403 }) : Response.json(id === 'openai-codex'
          ? { rate_limit: { primary_window: { used_percent: 25 } } } : { usages: { limit_5h: { used_ratio: 0.5 } } });
      },
    })));
    return { id, auth: { oauth: {} }, getModels: models.getModels };
  });
  const api = createSubscriptions({ catalog, credentials, keyFor, accountModels, accountQuotas,
    authorization: { describe: () => ({ methods: [{ id: 'oauth' }] }), begin: async ({ key }) => { records.set(key, grant()); return { status: 'authorized' }; } },
    llm: { stream: () => assert.fail('quota must not send inference') },
  });
  const post = (provider, action = 'quota') => createHttpHandler(api)(new Request('http://localhost/api/subscriptions-lite', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-subscriptions-lite': '1' }, body: JSON.stringify({ provider, action }),
  }));
  const get = (query = '') => createHttpHandler(api)(new Request(`http://localhost/api/subscriptions-lite${query}`));
  return { api, post, get, records, requests, accountQuotas, setGrant: id => records.set(keyFor(id), grant()), deny: () => { denyQuota = true; } };
}

test('status and explicit HTTP quota refresh share metadata without hiding model or auth status', async () => {
  const f = fixture();
  try {
    for (const id of ['openai-codex', 'kimi-coding', 'xai']) f.setGrant(id);
    let status = await f.api.status();
    assert.deepEqual(status.providers.map(p => p.quota.state), ['partial', 'partial', 'unsupported']);
    assert.equal(status.providers[0].quota.windows[0].usedPercent, 25);
    assert.equal(status.providers[1].quota.windows[0].usedPercent, 50);
    assert.ok(status.providers.every(p => p.configured && p.models.length === 1));
    assert.doesNotMatch(JSON.stringify(status), /SECRET/);
    await f.api.status(); assert.equal(f.requests.length, 2);
    assert.deepEqual(await (await f.post('openai-codex')).json(), { ok: true });
    assert.equal(f.requests.length, 3);
    assert.equal((await (await f.post('xai')).json()).error, 'QUOTA_UNSUPPORTED');
    f.deny();
    assert.equal((await (await f.post('kimi-coding')).json()).error, 'QUOTA_DENIED');
    status = await f.api.status();
    assert.equal(status.providers[1].quota.state, 'error');
    assert.deepEqual(status.providers[1].quota.windows, []);
    assert.equal(status.providers[1].configured, true);
    assert.equal(status.providers[1].models.length, 1);
    assert.equal(status.providers[1].modelCatalog.state, 'ready');
  } finally { f.api.dispose(); }
});

test('full status never pairs a replacement grant with quota windows from the preceding grant', async () => {
  const id = 'kimi-coding', record = access => ({ kind: 'grant', payload: { type: 'oauth', access, expires: 1 } });
  let current = record('synthetic-A'), reads = 0;
  const quota = createAccountQuota(accountQuotaSources.get(id)({
    readCredential: async () => current.payload,
    getAuth: async () => ({ source: 'OAuth', auth: { apiKey: current.payload.access } }),
    fetchCatalog: async () => Response.json({ usages: { limit_5h: { used_ratio: current.payload.access === 'synthetic-A' ? 0.25 : 0.8 } } }),
  }));
  const api = createSubscriptions({ catalog: [{ id, auth: { oauth: {} } }], keyFor: id => id, llm: {},
    accountQuotas: new Map([[id, quota]]), authorization: { describe: () => ({ methods: [] }) },
    credentials: { readRecord: async () => {
      if (!reads++ || quota.status().windows.length === 0) return current;
      current = record('synthetic-B'); return current; // external writer just after A's quota was validated
    } },
  });
  try {
    const provider = (await api.status()).providers.find(p => p.id === id);
    assert.equal(provider.configured, true); assert.deepEqual(provider.quota.windows, []);
    const next = (await api.status()).providers.find(p => p.id === id);
    assert.equal(next.viewScope, provider.viewScope); assert.equal(next.quota.windows[0].usedPercent, 80);
  } finally { api.dispose(); }
});

test('a sidebar quota response cannot publish the previous grant after its metadata read', async () => {
  const id = 'kimi-coding';
  let grant = { type: 'oauth', access: 'SYNTHETIC-A', expires: 1 };
  const quota = createAccountQuota(accountQuotaSources.get(id)({ readCredential: async () => grant,
    getAuth: async () => ({ source: 'OAuth', auth: { apiKey: grant.access } }),
    fetchCatalog: async () => Response.json({ usages: { limit_5h: { used_ratio: grant.access.endsWith('A') ? 0.25 : 0.8 } } }),
  }));
  const wrapped = { ...quota, async ensure(options) {
    await quota.ensure(options);
    grant = { ...grant, access: 'SYNTHETIC-B' }; // another local writer after the upstream result
  } };
  const api = createSubscriptions({ catalog: [{ id, auth: { oauth: {} } }], keyFor: id => id, llm: {}, authorization: {},
    accountQuotas: new Map([[id, wrapped]]), credentials: { readRecord: async () => ({ kind: 'grant', payload: grant }) } });
  try {
    assert.deepEqual((await api.quotaState(id)).quota.windows, []);
    assert.equal((await api.quotaState(id)).quota.windows[0].usedPercent, 80);
  } finally { api.dispose(); }
});

test('a slow final credential read cannot attach newer model descriptors to an older panel scope', async () => {
  const id = 'kimi-coding', record = access => ({ kind: 'grant', payload: { type: 'oauth', access, expires: 1 } });
  const first = record('synthetic-A'); let current = first, replace = false;
  const models = createAccountModels({ identityForGrant: grant => grant?.access, readIdentity: async () => current.payload.access,
    loadModels: async () => [{ id: current.payload.access, name: 'Account catalog' }] });
  const api = createSubscriptions({ catalog: [{ id, auth: { oauth: {} }, getModels: models.getModels }],
    keyFor: id => id, llm: {}, authorization: { describe: () => ({ methods: [] }) }, accountModels: new Map([[id, models]]),
    credentials: { readRecord: async () => {
      const captured = current;
      if (replace && models.status().state === 'ready') {
        replace = false; current = record('synthetic-B'); await models.ensure();
      }
      return captured;
    } },
  });
  try {
    const scope = (await api.panelStatus()).providers[1].viewScope;
    models.clear(); replace = true;
    const staleRead = (await api.panelStatus()).providers[1];
    assert.equal(staleRead.viewScope, scope); assert.deepEqual(staleRead.models, []);
    const next = (await api.panelStatus()).providers[1];
    assert.notEqual(next.viewScope, scope); assert.deepEqual(next.models.map(m => m.id), ['synthetic-B']);
  } finally { api.dispose(); }
});

// small/spec — the composer badge needs one provider's quota, not the whole catalog.
test('narrow quota state returns only provider, connectivity and quota without inference', async () => {
  const f = fixture();
  try {
    assert.equal((await (await f.post('openai-codex', 'quota-state')).json()).configured, false);
    f.setGrant('openai-codex'); f.setGrant('kimi-coding'); f.setGrant('xai');
    const state = await (await f.post('openai-codex', 'quota-state')).json();
    assert.equal(state.provider, 'openai-codex');
    assert.equal(state.configured, true);
    assert.equal(state.quota.windows[0].usedPercent, 25);
    assert.deepEqual(Object.keys(state).sort(), ['configured', 'provider', 'quota']);
    assert.doesNotMatch(JSON.stringify(state), /SECRET|ACCOUNT/);
    assert.equal((await (await f.post('xai', 'quota-state')).json()).quota.state, 'unsupported');
    assert.equal((await (await f.post('openai-codex', 'quota-state')).json()).quota.windows[0].usedPercent, 25,
      'the 60-second cache keeps the badge read free of new metadata requests');
    assert.equal(f.requests.length, 1, 'only the configured provider queried once; the cached badge read stays free');
    assert.equal((await (await f.post('__proto__', 'quota-state')).json()).error, 'UNKNOWN_PROVIDER');
  } finally { f.api.dispose(); }
});

test('login, logout, missing OAuth and dispose invalidate only the owning quota', async () => {
  const f = fixture();
  try {
    assert.equal((await (await f.post('openai-codex')).json()).error, 'MISSING_CREDENTIAL');
    for (const id of ['openai-codex', 'kimi-coding']) f.setGrant(id);
    await f.api.status();
    const oldKimi = f.accountQuotas.get('kimi-coding').status();
    const attempt = f.api.login('openai-codex');
    assert.equal(f.accountQuotas.get('openai-codex').status().state, 'unloaded');
    await assert.rejects(f.api.refreshQuota('openai-codex'), { code: 'ALREADY_IN_FLIGHT' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((await f.api.status()).providers[0].attempt.state, 'authorized');
    assert.equal(f.accountQuotas.get('openai-codex').status().state, 'partial');
    assert.deepEqual(f.accountQuotas.get('kimi-coding').status(), oldKimi);
    await f.api.logout('openai-codex', (await f.api.panelStatus()).providers[0].viewScope);
    assert.deepEqual(f.accountQuotas.get('openai-codex').status().windows, []);
    assert.equal((await f.api.status()).providers[0].configured, false);
    f.records.set('llm-pi-ai/kimi-coding', { kind: 'api-key', key: 'PAID-SECRET' });
    const state = await f.api.status();
    assert.equal(state.providers[1].quota.state, 'unloaded');
    assert.deepEqual(state.providers[1].quota.windows, []);
    assert.ok(attempt.id);
  } finally { f.api.dispose(); }
  assert.ok([...f.accountQuotas.values()].every(quota => quota.status().state === 'unloaded'));
});

test('disposing during explicit quota credential lookup cannot start a new request', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const api = createSubscriptions({
    credentials: { readRecord: async () => { started.resolve(); return release.promise; } },
    authorization: {}, catalog: [{ id: 'kimi-coding', auth: { oauth: {} } }], keyFor: id => id, llm: {},
    accountQuotas: new Map([['kimi-coding', { clear() {}, ensure: () => assert.fail('disposed refresh must not query quota') }]]),
  });
  const refresh = api.refreshQuota('kimi-coding'); await started.promise;
  api.dispose();
  release.resolve({ kind: 'grant', payload: { type: 'oauth', access: 'SECRET', expires: 1 } });
  await assert.rejects(refresh, { code: 'UNAVAILABLE' });
});

test('disposing during status model discovery cannot start a new quota request', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const quota = createAccountQuota(accountQuotaSources.get('kimi-coding')({
    readCredential: async () => ({ type: 'oauth', access: 'SECRET' }),
    getAuth: () => assert.fail('disposed status must not resolve new auth'),
    fetchCatalog: () => assert.fail('disposed status must not query quota'),
  }));
  const models = createAccountModels({ readIdentity: async () => 'identity', loadModels: async () => {
    started.resolve(); await release.promise; return [];
  } });
  const api = createSubscriptions({ credentials: { readRecord: async () => ({ kind: 'grant', payload: { type: 'oauth', access: 'SECRET', expires: 1 } }) },
    authorization: { describe: () => ({ methods: [{ id: 'oauth' }] }) }, catalog: [{ id: 'kimi-coding', auth: { oauth: {} }, getModels: models.getModels }],
    keyFor: id => id, llm: {}, accountModels: new Map([['kimi-coding', models]]), accountQuotas: new Map([['kimi-coding', quota]]) });
  const status = api.status(); await started.promise;
  api.dispose(); release.resolve();
  assert.equal((await status).providers[1].quota.state, 'unloaded');
});

// small/spec — the settings panel must never wait on quota metadata; only the explicit sidebar read does.
test('narrow panel status omits quota and leaves a suspended quota source untouched', async () => {
  const f = fixture({ suspendQuota: true });
  try {
    for (const id of ['openai-codex', 'kimi-coding', 'xai']) f.setGrant(id);
    const response = await f.get('?quota=0');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.providers.map(provider => provider.id), ['openai-codex', 'kimi-coding', 'xai']);
    assert.ok(body.providers.every(provider => !('quota' in provider)), 'the narrow payload must not carry quota or an old snapshot');
    assert.ok(body.providers.every(provider => provider.configured && provider.models.length === 1), 'auth, attempt and catalog stay complete');
    assert.ok(body.providers.every(provider => provider.modelCatalog.state === 'ready'));
    assert.equal(f.requests.length, 0, 'a narrow read must not call the quota source');
  } finally { f.api.dispose(); }
});

test('the parameterless status request still carries quota', async () => {
  const f = fixture();
  try {
    for (const id of ['openai-codex', 'kimi-coding', 'xai']) f.setGrant(id);
    const body = await (await f.get()).json();
    assert.equal(body.providers[0].quota.state, 'partial');
    assert.equal(body.providers[1].quota.windows[0].usedPercent, 50);
    assert.equal(body.providers[2].quota.state, 'unsupported');
    assert.equal(f.requests.length, 2);
  } finally { f.api.dispose(); }
});

// small/spec — one credential read must feed both configured and quota validity; a stale cache cannot answer for a signed-out account.
test('narrow quota state reads connectivity once and clears an old snapshot', async () => {
  let reads = 0, ensures = 0, cleared = 0;
  const quota = {
    state: 'ready', windows: [{ id: 'primary', usedPercent: 25, windowSeconds: null, resetsAt: null }],
    clear() { cleared++; this.state = 'unloaded'; this.windows = []; },
    ensure() { ensures++; return Promise.resolve(); },
    status() { return { source: 'account', scope: 'account', state: this.state, error: null,
      updatedAt: this.state === 'ready' ? 1 : null, stale: false, windows: this.windows }; },
  };
  const api = createSubscriptions({
    credentials: { readRecord: async () => { reads++; return reads === 1 ? undefined
      : { kind: 'grant', payload: { type: 'oauth', access: 'SECRET', expires: 1 } }; } },
    authorization: {}, catalog: [{ id: 'kimi-coding', auth: { oauth: {} } }], keyFor: id => id, llm: {},
    accountQuotas: new Map([['kimi-coding', quota]]),
  });
  try {
    const value = await api.quotaState('kimi-coding');
    assert.equal(reads, 1);
    assert.equal(ensures, 0);
    assert.equal(value.configured, false);
    assert.equal(value.quota.state, 'unloaded');
    assert.deepEqual(value.quota.windows, []);
    assert.ok(cleared >= 1);
  } finally { api.dispose(); }
});

// small/spec — a sidebar read that finishes while unloading must not start a quota request.
test('disposing during narrow quota credential lookup cannot query quota', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let ensures = 0;
  const quota = { clear() {}, ensure() { ensures++; return Promise.resolve(); },
    status: () => ({ source: 'account', scope: 'account', state: 'unloaded', error: null, updatedAt: null, stale: false, windows: [] }) };
  const api = createSubscriptions({
    credentials: { readRecord: async () => { started.resolve(); return release.promise; } },
    authorization: {}, catalog: [{ id: 'kimi-coding', auth: { oauth: {} } }], keyFor: id => id, llm: {},
    accountQuotas: new Map([['kimi-coding', quota]]),
  });
  try {
    const pending = api.quotaState('kimi-coding');
    await started.promise;
    api.dispose();
    release.resolve({ kind: 'grant', payload: { type: 'oauth', access: 'SECRET', expires: 1 } });
    const value = await pending;
    assert.equal(ensures, 0);
    assert.equal(value.configured, true);
    assert.equal(value.quota.state, 'unloaded');
  } finally { api.dispose(); }
});

test('aborting during narrow quota credential lookup cannot query quota either', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let ensures = 0;
  const quota = { clear() {}, ensure() { ensures++; return Promise.resolve(); },
    status: () => ({ source: 'account', scope: 'account', state: 'unloaded', error: null, updatedAt: null, stale: false, windows: [] }) };
  const api = createSubscriptions({
    credentials: { readRecord: async () => { started.resolve(); return release.promise; } },
    authorization: {}, catalog: [{ id: 'kimi-coding', auth: { oauth: {} } }], keyFor: id => id, llm: {},
    accountQuotas: new Map([['kimi-coding', quota]]),
  });
  try {
    const controller = new AbortController();
    const pending = api.quotaState('kimi-coding', controller.signal);
    await started.promise;
    controller.abort();
    release.resolve({ kind: 'grant', payload: { type: 'oauth', access: 'SECRET', expires: 1 } });
    await assert.rejects(pending, error => error.code === 'CANCELLED');
    assert.equal(ensures, 0);
  } finally { api.dispose(); }
});

// small/spec — one cancelled narrow reader must not clear the flight another reader shares.
test('a cancelled narrow reader leaves the shared quota flight to the other reader', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let upstream = 0;
  const quota = createAccountQuota({
    identityForGrant: grant => grant?.access === 'SECRET' ? 'IDENTITY' : undefined,
    readIdentity: async () => 'IDENTITY', resolveIdentity: async () => 'IDENTITY',
    loadModels: async () => { upstream++; started.resolve(); return release.promise; },
  });
  const api = createSubscriptions({
    credentials: { readRecord: async () => ({ kind: 'grant', payload: { type: 'oauth', access: 'SECRET', expires: 1 } }) },
    authorization: {}, keyFor: id => id, llm: {}, catalog: [{ id: 'kimi-coding', auth: { oauth: {} }, getModels: () => [] }],
    accountQuotas: new Map([['kimi-coding', quota]]),
  });
  try {
    const controller = new AbortController();
    const first = api.quotaState('kimi-coding', controller.signal);
    const second = api.quotaState('kimi-coding');
    await started.promise;
    controller.abort();
    await assert.rejects(first, error => error.code === 'CANCELLED');
    release.resolve({ windows: [{ id: 'limit_5h', usedPercent: 10, resetsAt: null, windowSeconds: 18000 }] });
    const value = await second;
    assert.equal(upstream, 1, 'both readers shared one upstream query');
    assert.equal(value.quota.state, 'ready');
    assert.equal(value.quota.windows[0].usedPercent, 10);
  } finally { api.dispose(); }
});

// small/spec — narrow status respects a logout that lands while the model catalog is still loading.
test('narrow status reads the credential again after the model barrier', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const record = { kind: 'grant', payload: { type: 'oauth', access: 'SECRET', expires: 1 } };
  const records = new Map([['kimi-coding', record]]);
  const models = { ensure: async () => { started.resolve(); await release.promise; }, clear() {},
    snapshotFor: () => ({ source: 'account', state: 'unloaded', error: null, updatedAt: null, models: [] }) };
  const api = createSubscriptions({
    credentials: { readRecord: async key => records.get(key) },
    authorization: { describe: () => ({ methods: [] }) }, keyFor: id => id, llm: {}, catalog: [{ id: 'kimi-coding', auth: { oauth: {} }, getModels: () => [] }],
    accountModels: new Map([['kimi-coding', models]]),
    accountQuotas: new Map([['kimi-coding', { clear() {}, ensure: () => assert.fail('narrow status must not read quota') }]]),
  });
  try {
    const pending = createHttpHandler(api)(new Request('http://localhost/api/subscriptions-lite?quota=0'));
    await started.promise;
    records.delete('kimi-coding');
    release.resolve();
    const body = await (await pending).json();
    const provider = body.providers.find(item => item.id === 'kimi-coding');
    assert.equal(provider.configured, false);
    assert.ok(!('quota' in provider));
  } finally { api.dispose(); }
});
