import assert from 'node:assert/strict';
import test from 'node:test';
import { createAccountModels, createAccountQuota } from '../models.js';
import { SubscriptionError } from '../core.js';
import { accountModelSources } from '../model-sources.js';

const codexCatalog = options => createAccountModels(accountModelSources.get('openai-codex')(options));

// small/spec — account model-list request; credentials and HTTP are synthetic.
const row = (slug, extra = {}) => ({ slug, display_name: slug.toUpperCase(), visibility: 'list',
  supported_in_api: true, priority: 1, input_modalities: ['text'], context_window: 128000,
  supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }, { effort: 'max' }], default_reasoning_level: 'low', ...extra });
const baseModels = [{ id: 'static-spark', name: 'Static Spark', provider: 'openai-codex',
  api: 'openai-codex-responses', baseUrl: 'https://chatgpt.com/backend-api', input: ['text', 'image'],
  contextWindow: 100000, maxTokens: 16000, compat: { supportsToolSearch: true },
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }];
function fixture(fetchCatalog = async () => Response.json({ models: [row('account-model')] })) {
  let credential = { type: 'oauth', access: 'ACCESS-SECRET', accountId: 'ACCOUNT-SECRET', expires: Date.now() + 3600000 };
  const calls = [];
  const models = codexCatalog({ baseModels, clientVersion: '1.1.0',
    readCredential: async () => credential,
    getAuth: async () => ({ source: 'OAuth', auth: { apiKey: (credential?.access) } }),
    fetchCatalog: async (url, options) => { calls.push({ url, options }); return fetchCatalog(url, options); },
  });
  return { models, calls, setCredential: value => { credential = value; }, getCredential: () => credential };
}

test('account discovery replaces the baseline and accepts new server model ids', async () => {
  const f = fixture(async () => Response.json({ models: [
    row('later', { priority: 5 }), row('fresh-model', { display_name: 'Actual Account Name', priority: 0, input_modalities: ['text', 'image'] }),
    row('hidden', { visibility: 'hide' }), row('gpt-reserve', { visibility: 'hide' }),
    row('not-api', { supported_in_api: false }), row('no-visibility', { visibility: undefined }), row('later'),
  ] }));
  assert.deepEqual(f.models.getModels(), []);
  await f.models.ensure();
  const list = f.models.getModels();
  assert.deepEqual(list.map(model => model.id), ['fresh-model', 'later']);
  assert.equal(list[0].name, 'Actual Account Name');
  assert.equal(list[0].api, 'openai-codex-responses');
  assert.equal(list[0].maxTokens, 16384);
  assert.deepEqual(list[0].input, ['text', 'image']);
  assert.equal(list[0].thinkingLevelMap.high, 'high');
  assert.equal(list[0].thinkingLevelMap.max, 'max');
  assert.equal(list[0].thinkingLevelMap.medium, null);
  assert.equal(f.models.status().state, 'ready');
  assert.doesNotMatch(JSON.stringify({ list, state: f.models.status() }), /ACCESS-SECRET|ACCOUNT-SECRET|static-spark/);
  assert.equal(f.calls[0].options.method, 'GET');
  assert.equal(f.calls[0].options.redirect, 'error');
  assert.equal(f.calls[0].options.headers.authorization, 'Bearer ACCESS-SECRET');
  assert.equal(f.calls[0].options.headers['chatgpt-account-id'], 'ACCOUNT-SECRET');
  assert.equal(new URL(f.calls[0].url).searchParams.get('client_version'), '1.1.0');
});

test('a native send may use only a fresh, settled catalog owned by its exact grant', async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers(); let loads = 0;
  const f = fixture(async () => {
    if (++loads === 2) { started.resolve(); await release.promise; }
    return Response.json({ models: [row('synthetic-model')] });
  });
  const grant = f.getCredential();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await f.models.ensure();
  assert.equal(f.models.isAuthorizedFor(grant), true);
  assert.equal(f.models.isAuthorizedFor({ ...grant, refresh: 'replaced' }), false);
  const updating = f.models.ensure({ force: true }); await started.promise;
  assert.equal(f.models.isAuthorizedFor(grant), false);
  release.resolve(); await updating;
  assert.equal(f.models.isAuthorizedFor(grant), true);
  t.mock.timers.tick(60000);
  assert.equal(f.models.isAuthorizedFor(grant), false);
  assert.equal(loads, 2, 'a final check never starts another request');
});

// small/regression — the catalog's missing limits must not be borrowed from a different SDK ID.
// The fixture substitutes in-memory OAuth and a synthetic vendor directory.
test('Codex uses local limits for unknown IDs and SDK limits only for an exact match', async () => {
  const f = fixture(async () => Response.json({ models: [
    row('unknown-model', { context_window: undefined }),
    row('static-spark', { context_window: undefined }),
  ] }));
  await f.models.ensure();
  assert.deepEqual(f.models.getModels().map(({ id, contextWindow, maxTokens, compat }) => [id, contextWindow, maxTokens, compat]), [
    ['unknown-model', 32768, 16384, undefined], ['static-spark', 100000, 16000, { supportsToolSearch: true }],
  ]);
});

test('catalog failure clears old names instead of falling back to static models', async () => {
  let failed = false;
  const f = fixture(async () => failed ? new Response('TOKEN-SECRET', { status: 403 }) : Response.json({ models: [row('account-model')] }));
  await f.models.ensure();
  failed = true;
  await assert.rejects(f.models.ensure({ force: true }), { code: 'MODEL_CATALOG_DENIED' });
  assert.deepEqual(f.models.getModels(), []);
  assert.equal(f.models.status().error, 'MODEL_CATALOG_DENIED');
  assert.doesNotMatch(JSON.stringify(f.models.status()), /SECRET|account-model|static-spark/);
});

test('catalog rejects invalid responses but accepts an empty selectable account list', async () => {
  for (const payload of [{ data: [] }, { models: 'wrong' }, { models: [row('bad\nidentifier')] }]) {
    const f = fixture(async () => Response.json(payload));
    await assert.rejects(f.models.ensure(), { code: 'MODEL_CATALOG_INVALID' });
    assert.deepEqual(f.models.getModels(), []);
  }
  const f = fixture(async () => Response.json({ models: [] }));
  await f.models.ensure();
  assert.equal(f.models.status().state, 'ready');
  assert.deepEqual(f.models.getModels(), []);
});

test('catalog uses the refreshed official credential and refuses non-OAuth auth', async () => {
  let credential = { type: 'oauth', access: 'OLD', accountId: 'ACCOUNT', expires: 0 };
  let calls = 0;
  const modelCatalog = codexCatalog({ baseModels, clientVersion: '1.1.0',
    readCredential: async () => credential,
    getAuth: async () => { credential = { ...credential, access: 'ROTATED', expires: Date.now() + 3600000 }; return { source: 'OAuth', auth: { apiKey: 'ROTATED' } }; },
    fetchCatalog: async (_url, options) => { calls++; assert.equal(options.headers.authorization, 'Bearer ROTATED'); return Response.json({ models: [] }); },
  });
  await modelCatalog.ensure();
  assert.equal(calls, 1);
  credential = undefined;
  await assert.rejects(modelCatalog.ensure(), { code: 'MISSING_CREDENTIAL' });
  assert.deepEqual(modelCatalog.getModels(), []);
  const unauthorized = codexCatalog({ baseModels, clientVersion: '1.1.0',
    readCredential: async () => ({ type: 'oauth', access: 'x', accountId: 'A' }),
    getAuth: async () => ({ source: 'api_key', auth: { apiKey: 'PAID' } }),
    fetchCatalog: () => assert.fail('paid auth must not query the subscription catalog'),
  });
  await assert.rejects(unauthorized.ensure(), { code: 'MODEL_CATALOG_DENIED' });
});

test('catalog invalidates account changes and ignores late responses after clearing', async () => {
  let release;
  let calls = 0;
  const f = fixture(async () => ++calls === 1 ? new Promise(resolve => { release = resolve; }) : Response.json({ models: [row('account-b-model')] }));
  const old = f.models.ensure();
  while (!release) await new Promise(resolve => setImmediate(resolve));
  f.setCredential({ ...f.getCredential(), access: 'B-SECRET', accountId: 'B-ACCOUNT' });
  await f.models.ensure();
  release(Response.json({ models: [row('account-a-model')] }));
  await assert.rejects(old, { code: 'MODEL_CATALOG_CHANGED' });
  assert.deepEqual(f.models.getModels().map(model => model.id), ['account-b-model']);
  f.models.clear();
  assert.deepEqual(f.models.getModels(), []);
  assert.equal(f.models.status().state, 'unloaded');
});

test('cancelling one catalog caller does not poison shared discovery', async () => {
  let release;
  const f = fixture(async (_url, { signal }) => new Promise((resolve, reject) => {
    release = resolve; signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const controller = new AbortController();
  const leaving = f.models.ensure({ signal: controller.signal });
  while (!release) await new Promise(resolve => setImmediate(resolve));
  const staying = f.models.ensure().then(() => ({ ok: true }), error => ({ error }));
  controller.abort();
  await assert.rejects(leaving, { name: 'AbortError' });
  release(Response.json({ models: [row('account-model')] }));
  assert.deepEqual(await staying, { ok: true });
  await f.models.ensure();
  assert.equal(f.calls.length, 1);
  assert.equal(f.models.status().state, 'ready');
});

// small/spec — provider-neutral discovery; these two sources are synthetic, not vendor endpoints.
test('different model sources share discovery without sharing account caches or failures', async () => {
  let failSecond = false;
  const calls = [0, 0];
  const catalogs = ['first', 'second'].map((provider, index) => createAccountModels({
    readIdentity: async () => 'same-opaque-account-id',
    loadModels: async () => {
      calls[index]++;
      if (index === 1 && failSecond) throw new Error('UPSTREAM-SECRET');
      return [{ id: `${provider}-model`, name: `${provider} model`, provider, api: `${provider}-api` }];
    },
  }));
  await Promise.all(catalogs.map(models => Promise.all([models.ensure(), models.ensure()])));
  assert.deepEqual(calls, [1, 1]);
  for (let index = 0; index < 2; index++) assert.equal(catalogs[index].getModels()[0].provider, ['first', 'second'][index]);
  failSecond = true;
  await assert.rejects(catalogs[1].ensure({ force: true }), { code: 'MODEL_CATALOG_FAILED' });
  assert.deepEqual(catalogs[1].getModels(), []);
  assert.equal(catalogs[0].getModels()[0].id, 'first-model');
  assert.doesNotMatch(JSON.stringify(catalogs.map(models => models.status())), /SECRET|same-opaque-account-id/);
  catalogs[1].clear();
  await catalogs[0].ensure();
  assert.deepEqual(calls, [1, 2]);
});

// small/regression — a cancelled generation's identity read must not clear a new account.
test('late identity results cannot replace or clear a newer account catalog', async () => {
  for (const outcome of ['reject', 'old-account', 'missing', 'new-account']) {
    const pending = Promise.withResolvers();
    let reads = 0, loads = 0;
    const catalog = createAccountModels({
      readIdentity: async () => ++reads === 1 ? pending.promise : 'new-account',
      loadModels: async () => { loads++; return [{ id: 'new-model', name: 'New Model' }]; },
    });
    const obsolete = catalog.ensure().then(() => undefined, error => error);
    catalog.clear();
    await catalog.ensure();
    const ready = catalog.status();
    if (outcome === 'reject') pending.reject(new Error('UPSTREAM-SECRET'));
    else pending.resolve(outcome === 'missing' ? undefined : outcome);
    assert.equal((await obsolete)?.code, 'MODEL_CATALOG_CHANGED', outcome);
    assert.deepEqual(catalog.getModels().map(model => model.id), ['new-model']);
    assert.deepEqual(catalog.status(), ready);
    assert.equal(loads, 1);
  }
});

// small/regression — observed credential replacement also fences obsolete failed identity reads.
test('late failed identity reads cannot clear a replacement account catalog or its discovery', async () => {
  for (const outcome of ['reject', 'missing']) for (const phase of ['loading', 'ready']) {
    let identity = 'account-a', delayNextRead = false;
    const pending = Promise.withResolvers(), started = Promise.withResolvers();
    const loading = Promise.withResolvers(), release = Promise.withResolvers();
    const catalog = createAccountModels({
      readIdentity: async () => {
        if (delayNextRead) { delayNextRead = false; started.resolve(); return pending.promise; }
        return identity;
      },
      loadModels: async ({ identity: account }) => {
        if (account === 'account-b') { loading.resolve(); await release.promise; }
        return [{ id: `${account}-model`, name: `${account} Model` }];
      },
    });
    await catalog.ensure();
    delayNextRead = true;
    const obsolete = catalog.ensure().then(() => undefined, error => error.code);
    await started.promise;
    identity = 'account-b';
    const replacement = catalog.ensure().then(() => 'ready', error => error.code);
    await loading.promise;
    if (phase === 'ready') { release.resolve(); assert.equal(await replacement, 'ready'); }
    const current = catalog.status();
    if (outcome === 'reject') pending.reject(new Error('UPSTREAM-SECRET'));
    else pending.resolve(undefined);
    assert.equal(await obsolete, 'MODEL_CATALOG_CHANGED', `${outcome} while ${phase}`);
    assert.deepEqual(catalog.status(), current);
    release.resolve();
    assert.equal(await replacement, 'ready');
    assert.deepEqual(catalog.getModels().map(model => model.id), ['account-b-model']);
  }
});

// small/spec — every source returns the same validated descriptor shape.
test('registered model sources share descriptor validation', async () => {
  for (const invalid of [null, {}, new Array(1001).fill({ id: 'x', name: 'X' }),
    [{ id: '', name: 'Empty' }], [{ id: 'bad\nname', name: 'Bad' }], [{ id: 'id', name: 5 }]]) {
    const catalog = createAccountModels({ readIdentity: async () => 'account', loadModels: async () => invalid });
    await assert.rejects(catalog.ensure(), { code: 'MODEL_CATALOG_INVALID' });
    assert.deepEqual(catalog.getModels(), []);
  }
  const catalog = createAccountModels({ readIdentity: async () => 'account', loadModels: async () => [
    { id: 'same', name: 'First' }, { id: 'same', name: 'Second' },
  ] });
  await catalog.ensure();
  assert.deepEqual(catalog.getModels(), [{ id: 'same', name: 'First' }]);
});

test('catalog caches account metadata and explicit refresh fetches it again', async () => {
  const f = fixture();
  await Promise.all([f.models.ensure(), f.models.ensure()]);
  await f.models.ensure();
  assert.equal(f.calls.length, 1);
  await f.models.ensure({ force: true });
  assert.equal(f.calls.length, 2);
});

test('a rotation persisted before its resolver returns is adopted without clearing its own flight', async () => {
  let credential = 'account-a';
  let resolves = 0, loads = 0;
  const persisted = Promise.withResolvers(), resolverGate = Promise.withResolvers();
  const catalog = createAccountModels({
    readIdentity: async () => credential,
    resolveIdentity: async () => {
      resolves++;
      if (resolves === 2) {
        credential = 'account-b'; // the official resolver persists the rotated grant
        persisted.resolve();
        await resolverGate.promise; // ...and only then returns it to this flight
      }
      return credential;
    },
    loadModels: async ({ identity }) => {
      loads++;
      return identity === 'account-a' ? [{ id: 'a-model', name: 'A Model' }] : [{ id: 'b-model', name: 'B Model' }];
    },
  });
  await catalog.ensure();
  assert.deepEqual(catalog.getModels().map(model => model.id), ['a-model']);
  const refreshing = catalog.ensure({ force: true });
  await persisted.promise;
  // Window: account B is persisted, the resolver has not returned, B's catalog is not loaded.
  // A display read must hide A's list without aborting the rotation that is adopting B.
  let view;
  try {
    view = await catalog.observe();
    assert.equal(view.current, false);
    assert.deepEqual(view.models, [], 'the previous grant stayed visible for the rotated grant');
    assert.deepEqual(catalog.getModels(), [], 'SDK descriptor lookup must not see a grant that display has invalidated');
    assert.equal(resolves, 2, 'a display read must not restart the in-flight rotation');
  } finally {
    resolverGate.resolve();
  }
  await refreshing;
  assert.deepEqual(catalog.getModels().map(model => model.id), ['b-model'], 'the rotation was aborted by its own display read');
  assert.equal(resolves, 2);
  assert.equal(loads, 2, 'one rotation performs one catalog load');
  const settled = await catalog.observe();
  assert.equal(settled.current, true);
  assert.deepEqual(settled.models.map(model => model.id), ['b-model']);
  assert.equal(loads, 2, 'a fresh display must not load again');
});

test('picker-only reads recover after a transient catalog error passes its cache TTL', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  const recovered = Promise.withResolvers();
  let loads = 0;
  const catalog = createAccountModels({ readIdentity: async () => 'account', loadModels: async () => {
    if (++loads === 1) throw new Error('offline');
    return [{ id: 'restored', name: 'Restored' }];
  }, onChange: () => { if (loads === 2) recovered.resolve(); } });
  await assert.rejects(catalog.ensure(), { code: 'MODEL_CATALOG_FAILED' });
  assert.equal((await catalog.observe()).state, 'error');
  assert.equal(loads, 1);
  t.mock.timers.tick(60001);
  const retry = await catalog.observe();
  assert.deepEqual(retry.models, []);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(loads, 2, 'a failed first load must not require opening Settings to recover');
  await recovered.promise;
  assert.equal((await catalog.observe()).models[0].id, 'restored');
});

test('model catalog recovery stops after one failure and is cancelled when the catalog is cleared', async t => {
  for (const clear of [false, true]) {
    await t.test(clear ? 'cleared catalog' : 'persistent outage', async t => {
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
      const f = fixture(async () => new Response(null, { status: 503 }));
      t.after(() => f.models.clear());
      await assert.rejects(f.models.ensure(), { code: 'MODEL_CATALOG_FAILED' });
      if (clear) f.models.clear();
      for (let minute = 0; minute < 3; minute++) {
        t.mock.timers.tick(60000);
        await new Promise(resolve => setImmediate(resolve));
      }
      assert.equal(f.calls.length, clear ? 1 : 2);
      assert.equal(f.models.status().state, clear ? 'unloaded' : 'error');
      assert.deepEqual(f.models.getModels(), []);
    });
  }
});

// small/regression — only a transport failure may retain a display, never authorization.
// A synthetic account source and clock stand in for OAuth storage and the catalog endpoint.
test('a catalog network failure retains only a previously validated display for the same grant', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  for (const warm of [true, false]) {
    let offline = !warm, loads = 0;
    const list = [{ id: 'verified', name: 'Verified' }];
    const catalog = createAccountModels({ readIdentity: async () => 'account-a', loadModels: async () => {
      loads++;
      if (offline) throw new SubscriptionError('MODEL_CATALOG_NETWORK');
      return list;
    } });
    t.after(() => catalog.clear());
    const updatedAt = warm ? Date.now() : null;
    if (warm) await catalog.ensure();
    t.mock.timers.tick(500);
    offline = true;
    await assert.rejects(catalog.ensure({ force: true }), { code: 'MODEL_CATALOG_NETWORK' });
    const expected = { source: 'account', scope: 'account', state: warm ? 'stale' : 'error', error: 'MODEL_CATALOG_NETWORK', updatedAt };
    assert.deepEqual(catalog.status(), expected);
    assert.deepEqual(catalog.getModels(), warm ? list : []);
    assert.deepEqual(await catalog.observe(), { ...expected, models: warm ? list : [], current: warm });
    await assert.rejects(catalog.ensure(), { code: 'MODEL_CATALOG_NETWORK' });
    assert.equal(loads, warm ? 2 : 1, 'passive status and display reads must not retry on every read');
  }
});

// small/regression — a failed GET may finish after the stored grant was removed or replaced.
test('a late network failure cannot retain descriptors after a credential change', async t => {
  for (const replacement of [undefined, 'account-b']) {
    let identity = 'account-a', offline = false;
    const started = Promise.withResolvers(), response = Promise.withResolvers();
    const catalog = createAccountModels({ readIdentity: async () => identity, loadModels: async () => {
      if (offline) { started.resolve(); return response.promise; }
      return [{ id: 'private-a', name: 'A only' }];
    } });
    t.after(() => catalog.clear());
    await catalog.ensure();
    offline = true;
    const refreshing = catalog.ensure({ force: true });
    await started.promise;
    identity = replacement;
    response.reject(new SubscriptionError('MODEL_CATALOG_NETWORK'));
    await assert.rejects(refreshing, { code: 'MODEL_CATALOG_CHANGED' });
    assert.deepEqual(catalog.getModels(), []);
    assert.equal(catalog.status().updatedAt, null);
    assert.deepEqual((await catalog.observe()).models, []);
  }
});

// small/regression — senders revalidate an offline catalog without launching parallel requests.
test('senders share immediate revalidation of a cached network error', async t => {
  let loads = 0;
  const gate = Promise.withResolvers();
  const catalog = createAccountModels({ readIdentity: async () => 'account', loadModels: async () => {
    switch (++loads) {
      case 1: return [{ id: 'before', name: 'Before' }];
      case 2: throw new SubscriptionError('MODEL_CATALOG_NETWORK');
      case 3: return gate.promise;
      default: throw new SubscriptionError('MODEL_CATALOG_DENIED');
    }
  } });
  t.after(() => catalog.clear());
  await catalog.ensure();
  await assert.rejects(catalog.ensure({ force: true }), { code: 'MODEL_CATALOG_NETWORK' });
  const controller = new AbortController();
  const leaving = catalog.ensure({ retryNetwork: true, signal: controller.signal }).catch(error => error);
  const staying = catalog.ensure({ retryNetwork: true }).catch(error => error);
  await new Promise(resolve => setImmediate(resolve));
  try {
    assert.equal(loads, 3, 'both senders must join a fresh catalog query');
    const updating = await catalog.observe();
    assert.deepEqual([updating.state, updating.error, updating.models[0].id], ['stale', 'MODEL_CATALOG_NETWORK', 'before']);
    controller.abort();
    assert.equal((await leaving).name, 'AbortError');
  } finally { gate.resolve([{ id: 'after', name: 'After' }]); }
  assert.equal(await staying, undefined);
  await catalog.ensure({ retryNetwork: true });
  assert.deepEqual(catalog.getModels().map(model => model.id), ['after']);
  assert.equal(loads, 3, 'fresh successes are still cached for sends');
  await assert.rejects(catalog.ensure({ force: true }), { code: 'MODEL_CATALOG_DENIED' });
  await assert.rejects(catalog.ensure({ retryNetwork: true }), { code: 'MODEL_CATALOG_DENIED' });
  assert.equal(loads, 4, 'a cached authorization denial is not a transient network error');
  assert.deepEqual(catalog.getModels(), []);
});

// small/regression — an authorized send can observe a persisted rotation before its resolver settles.
test('a sender reading a replacement grant hides a stale display during OAuth rotation', async t => {
  let identity = 'account-a', rotate = false, offline = false;
  const persisted = Promise.withResolvers(), gate = Promise.withResolvers();
  const catalog = createAccountModels({ readIdentity: async () => identity, resolveIdentity: async () => {
    if (rotate) { identity = 'account-b'; persisted.resolve(); await gate.promise; }
    return identity;
  }, loadModels: async ({ identity }) => {
    if (offline) throw new SubscriptionError('MODEL_CATALOG_NETWORK');
    return [{ id: identity, name: identity }];
  } });
  t.after(() => catalog.clear());
  await catalog.ensure();
  offline = true;
  await assert.rejects(catalog.ensure({ force: true }), { code: 'MODEL_CATALOG_NETWORK' });
  rotate = true; offline = false;
  const rotating = catalog.ensure({ retryNetwork: true });
  await persisted.promise;
  const sender = catalog.ensure({ retryNetwork: true });
  await new Promise(resolve => setImmediate(resolve));
  try { assert.deepEqual(catalog.getModels(), [], 'once the new grant was read its SDK lookup must not see the old grant'); }
  finally { gate.resolve(); await Promise.all([rotating, sender]); }
  assert.deepEqual(catalog.getModels().map(model => model.id), ['account-b']);
});

// small/regression — recover even if the host caches the failed provider and stops reading.
test('network recovery bypasses the error cache once and is cancelled by clear', async t => {
  for (const outcome of ['recover', 'offline', 'clear']) await t.test(outcome, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
    let loads = 0;
    const catalog = createAccountModels({ readIdentity: async () => 'account', loadModels: async () => {
      if (++loads === 1 || outcome !== 'recover') throw new SubscriptionError('MODEL_CATALOG_NETWORK');
      return [{ id: 'restored', name: 'Restored' }];
    } });
    t.after(() => catalog.clear());
    await assert.rejects(catalog.ensure(), { code: 'MODEL_CATALOG_NETWORK' });
    t.mock.timers.tick(2999);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(loads, 1);
    if (outcome === 'clear') catalog.clear();
    t.mock.timers.tick(1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(loads, outcome === 'clear' ? 1 : 2);
    assert.equal(catalog.status().state, { recover: 'ready', offline: 'error', clear: 'unloaded' }[outcome]);
    t.mock.timers.tick(180000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(loads, outcome === 'clear' ? 1 : 2, 'no recurrent background network polling');
  });
});

// small/regression — simulate expiry of the shared metadata budget, never wait ten real seconds.
test('only a deadline spent fetching the model catalog is a network timeout', async t => {
  for (const phase of ['http', 'credential', 'retry credential']) await t.test(phase, async t => {
    const deadline = new AbortController(), blocked = Promise.withResolvers();
    const list = [{ id: 'verified', name: 'Verified' }];
    let stall = false;
    const catalog = createAccountModels({ readIdentity: async () => 'account', loadModels: async ({ onNetworkStart, onNetworkEnd }) => {
      if (!stall) return list;
      if (phase !== 'credential') onNetworkStart();
      if (phase === 'retry credential') onNetworkEnd?.(); // Rechecking the grant before a second GET.
      blocked.resolve();
      return new Promise(() => {});
    } });
    t.after(() => catalog.clear());
    await catalog.ensure();
    const updatedAt = catalog.status().updatedAt;
    t.mock.method(AbortSignal, 'timeout', ms => { assert.equal(ms, 10000); return deadline.signal; });
    stall = true;
    const refreshing = catalog.ensure({ force: true });
    await blocked.promise;
    deadline.abort(new DOMException('expired', 'TimeoutError'));
    const http = phase === 'http';
    await assert.rejects(refreshing, { code: http ? 'MODEL_CATALOG_NETWORK' : 'MODEL_CATALOG_FAILED' });
    t.mock.restoreAll();
    assert.deepEqual(catalog.getModels(), [], 'unverified SDK reads cannot see a grant across a full deadline');
    const view = await catalog.observe();
    assert.equal(view.state, http ? 'stale' : 'error');
    assert.equal(view.updatedAt, http ? updatedAt : null);
    assert.deepEqual(view.models, http ? list : []);
    assert.deepEqual(catalog.getModels(), view.models, 'a current-grant display read can republish the verified list');
  });
});

// small/regression — display identity reads that predate a timeout are not a new verification.
test('an obsolete reader cannot republish a previous grant after a full network deadline', async t => {
  let identity = 'account-a', stall = false, delayRead = false;
  const pending = Promise.withResolvers(), blocked = Promise.withResolvers(), reading = Promise.withResolvers();
  const catalog = createAccountModels({ readIdentity: async () => {
    if (delayRead) { delayRead = false; reading.resolve(); return pending.promise; }
    return identity;
  }, loadModels: async ({ onNetworkStart }) => {
    if (!stall) return [{ id: 'only-a', name: 'Only A' }];
    onNetworkStart(); blocked.resolve(); return new Promise(() => {});
  } });
  t.after(() => catalog.clear());
  await catalog.ensure();
  const deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  stall = true;
  const refreshing = catalog.ensure({ force: true });
  await blocked.promise;
  t.mock.restoreAll(); // The independent display reader gets its own live budget.
  delayRead = true;
  const old = catalog.observe();
  await reading.promise;
  identity = undefined;
  deadline.abort(new DOMException('expired', 'TimeoutError'));
  await assert.rejects(refreshing, { code: 'MODEL_CATALOG_NETWORK' });
  pending.resolve('account-a'); // Late snapshot captured before logout and timeout.
  assert.deepEqual((await old).models, []);
  assert.deepEqual(catalog.getModels(), []);
  assert.equal((await catalog.observe()).missing, true);
  assert.equal(catalog.status().state, 'unloaded');
});

test('quota keeps its loading refresh semantics while model displays are retained', async () => {
  let loads = 0;
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  const quota = createAccountQuota({
    readIdentity: async () => 'account',
    loadModels: async () => {
      loads++;
      if (loads === 2) { started.resolve(); await gate.promise; }
      return { windows: [{ id: 'window' }] };
    },
  });
  await quota.ensure();
  assert.equal(quota.status().state, 'ready');
  assert.deepEqual(quota.status().windows, [{ id: 'window' }]);
  const refreshing = quota.ensure({ force: true });
  await started.promise;
  assert.equal(quota.status().state, 'loading', 'quota must not report a ready value while refreshing');
  assert.deepEqual(quota.status().windows, [], 'quota must not expose the previous value while refreshing');
  gate.resolve();
  await refreshing;
  assert.equal(quota.status().state, 'ready');
  assert.deepEqual(quota.status().windows, [{ id: 'window' }]);
});
