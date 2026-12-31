import test from 'node:test';
import assert from 'node:assert/strict';
import * as module from 'node:module';
import { pathToFileURL } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';
import { vendorSkillHost } from './vendor-skill-host.js';

const require = module.createRequire(import.meta.url);
let undici, adapterEntry, credentialsEntry;
try {
  const selected = require.resolve(process.env.DSH_TEST_UNDICI ?? 'undici');
  undici = require(selected);
  adapterEntry = module.createRequire(selected).resolve('@deepseek-ai/dsh-llm-pi-ai');
  credentialsEntry = module.createRequire(adapterEntry).resolve('@deepseek-ai/dsh-credentials');
} catch (error) { if (process.env.DSH_TEST_UNDICI) throw error; }

const vendors = [
  { id: 'openai-codex', route: 'subscription-openai-codex', model: 'server-only-codex', context: 100000 },
  { id: 'kimi-coding', route: 'subscription-kimi-coding', model: 'k3.1-pro', context: 1048576 },
  { id: 'xai', route: 'subscription-xai', model: 'grok-next-server-only', context: 2000000 },
];
const codexRow = (id, context, effort = 'high') => ({ slug: id, display_name: 'Remote Codex', visibility: 'list',
  supported_in_api: true, input_modalities: ['text'], context_window: context,
  supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }], default_reasoning_level: effort });
// Verified vendor response fields; the model data and grants are synthetic, not user/account data.
const kimiRows = () => [
  { id: 'k3.1-pro', display_name: 'K3.1 Pro', context_length: 1048576, supports_reasoning: true,
    supports_image_in: true, supports_video_in: true, supports_thinking_type: 'only',
    think_efforts: { support: true, valid_efforts: ['low', 'high', 'max'], default_effort: 'high' } },
  { id: 'k3.1-pro-highspeed', display_name: 'K3.1 Pro Highspeed 2x Usage Cost', limit: { context: 1048576 },
    modalities: { input: ['text', 'image', 'video'], output: ['text'] },
    reasoning: { type: 'only', effort: { valid: ['low', 'high', 'max'], default: 'high' } } },
];
const grokRows = () => [
  { id: 'grok-4.7', context_length: 500000 },
  { id: 'grok-next-server-only', context_length: 2000000, aliases: ['grok-unpublished-alias'],
    capabilities: { reasoning_effort: ['none', 'low', 'high'], default_reasoning_effort: 'high' },
    base_url: 'https://untrusted.invalid', api_key: 'REMOTE-PAID', headers: { authorization: 'Bearer REMOTE-PAID' } },
  { id: 'grok-imagine-image' }, { id: 'grok-imagine-video' }, { id: 'grok-4.20-multi-agent' },
  { id: 'grok-no-functions' },
];
const grokLanguageRows = () => [
  { id: 'grok-4.7', input_modalities: ['text', 'image'], output_modalities: ['text'] },
  { id: 'grok-next-server-only', input_modalities: ['text'], output_modalities: ['text'] },
  { id: 'grok-4.20-multi-agent', input_modalities: ['text'], output_modalities: ['text'] },
  { id: 'grok-no-functions', input_modalities: ['text'], output_modalities: ['text'], capabilities: { function_calling: false } },
  { id: 'grok-removed-from-models', input_modalities: ['text'], output_modalities: ['text'] },
];
const responseSse = (text = '2') => {
  const item = { id: 'msg_synthetic', type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }] };
  return [
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    { type: 'response.content_part.added', output_index: 0, content_index: 0, part: { ...item.content[0], text: '' } },
    { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: text },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { id: 'resp_synthetic', status: 'completed', output: [item],
      usage: { input_tokens: 3, output_tokens: 1, total_tokens: 4 } } },
  ].map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
};
const kimiSse = model => [
  { id: 'chat_synthetic', object: 'chat.completion.chunk', model,
    choices: [{ index: 0, delta: { role: 'assistant', content: '2' }, finish_reason: null }] },
  { id: 'chat_synthetic', object: 'chat.completion.chunk', model,
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } },
].map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n';
const optionsFor = vendor => ({ provider: vendor.route, model: vendor.model, maxTokens: 32,
  apiKey: 'SYNTHETIC-CALLER-PAID', headers: { authorization: 'Bearer SYNTHETIC-CALLER-PAID' },
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Synthetic' }] }] });

// medium/spec + regression — /tmp/dk-model-sync-spec.md: real apply(), shipped SDK and all
// three unmodified source factories. MockAgent replaces vendor HTTP only and forbids live traffic.
test('registered subscription routes use the same remote catalogs and native OAuth runtime', {
  skip: !undici || !module.registerHooks ? 'Set DSH_TEST_UNDICI and use the desktop Node runtime.' : false,
}, async t => {
  const previous = undici.getGlobalDispatcher();
  const envNames = ['HTTPS_PROXY', 'XAI_API_KEY', 'KIMI_API_KEY', 'OPENAI_API_KEY'];
  const environment = new Map(envNames.map(name => [name, process.env[name]]));
  process.env.HTTPS_PROXY = 'http://synthetic-explicit-proxy.invalid:80';
  for (const name of envNames.slice(1)) process.env[name] = 'SYNTHETIC-AMBIENT-PAID';
  const agent = new undici.MockAgent({ enableCallHistory: true });
  agent.disableNetConnect();
  undici.setGlobalDispatcher(agent);
  const hooks = module.registerHooks({ resolve(specifier, context, next) {
    if (specifier === '@deepseek-ai/dsh-llm-pi-ai') return { url: pathToFileURL(adapterEntry).href, shortCircuit: true };
    if (specifier === '@deepseek-ai/dsh-credentials') return { url: pathToFileURL(credentialsEntry).href, shortCircuit: true };
    return next(specifier, context);
  } });
  const dispose = [];
  const exec = { signal: new AbortController().signal };
  const calls = () => agent.getCallHistory().calls().map(call => [call.method, call.origin, call.path]);
  const inferenceCalls = () => calls().filter(([method, , path]) => method === 'POST' && /responses|completions|\/tools$/.test(path));
  const callerText = async (host, agent, name) => {
    const entry = (await host.nextTools(agent)).get(name);
    assert.ok(entry, name);
    const value = await entry.execute({}, { agent, signal: new AbortController().signal });
    return typeof value === 'string' ? value : JSON.stringify(value);
  };
  const disconnectKimi = count => agent.get('https://api.kimi.com').intercept({ method: 'GET', path: '/coding/v1/models' })
    .replyWithError(Object.assign(new Error('Synthetic TLS timeout'), { code: 'ETIMEDOUT' })).times(count);
  const accessFor = (id, suffix = '') => id === 'openai-codex'
    ? ['SYNTHETIC', Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'SYNTHETIC-ACCOUNT' } })).toString('base64url'), `SYNTHETIC${suffix}`].join('.')
    : `SYNTHETIC-${id}${suffix}`;
  let native, recordKeyOf;
  function metadata(id, { access = accessFor(id), context, effort = 'high', only = false, status = 200 } = {}) {
    const headers = { authorization: `Bearer ${access}` };
    if (id === 'openai-codex') {
      agent.get('https://chatgpt.com').intercept({ method: 'GET', path: /^\/backend-api\/codex\/models\?/, headers: {
        ...headers, 'chatgpt-account-id': 'SYNTHETIC-ACCOUNT', originator: 'pi',
      } }).reply(status, status === 200 ? { models: [codexRow('server-only-codex', context ?? 100000, effort)] }
        : { error: 'SYNTHETIC-UPSTREAM-SECRET' });
    } else if (id === 'kimi-coding') {
      const rows = kimiRows();
      if (context) rows[0].context_length = context;
      agent.get('https://api.kimi.com').intercept({ method: 'GET', path: '/coding/v1/models', headers })
        .reply(status, status === 200 ? { object: 'list', has_more: false, data: only ? rows.slice(0, 1) : rows }
          : { error: 'SYNTHETIC-UPSTREAM-SECRET' });
    } else {
      const rows = grokRows();
      rows[1].capabilities.default_reasoning_effort = effort;
      if (context) rows[1].context_length = context;
      agent.get('https://api.x.ai').intercept({ method: 'GET', path: '/v1/models', headers })
        .reply(status, status === 200 ? { object: 'list', data: only ? [rows[1]] : rows }
          : { error: 'SYNTHETIC-UPSTREAM-SECRET' });
      if (status === 200) agent.get('https://api.x.ai').intercept({ method: 'GET', path: '/v1/language-models', headers })
        .reply(200, { models: grokLanguageRows() });
    }
  }
  // apply() intentionally leaves the initial status warmup asynchronous. Wait for
  // its metadata requests before asserting, so a slow runtime cannot race the test.
  async function waitForWarmup(before, count, label) {
    const deadline = Date.now() + 3000;
    while (calls().length < before + count && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(calls().length, before + count, `${label}: startup metadata warmup did not settle`);
  }
  const wallTimeout = setTimeout;
  const delay = ms => new Promise(resolve => wallTimeout(resolve, ms));
  // A hanging upstream must never be part of a display read: settle or fail here.
  async function within(promise, ms, label) {
    const blocked = Symbol('blocked');
    const value = await Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(blocked), ms))]);
    assert.notEqual(value, blocked, label);
    return value;
  }
  // The opposite guarantee for real sends: they must stay pending on current validation.
  async function pending(promise, ms, label) {
    const blocked = Symbol('blocked');
    const settled = await Promise.race([promise.then(value => value, error => error), new Promise(resolve => setTimeout(() => resolve(blocked), ms))]);
    assert.equal(settled, blocked, label);
  }
  // Counter-based polling: a few subtests mock Date, so wall-clock deadlines are unusable.
  async function eventually(read, accept, label) {
    let last;
    for (let attempt = 0; attempt < 300; attempt++) {
      try { last = await read(); } catch { last = undefined; }
      if (accept(last)) return last;
      await delay(10);
    }
    assert.fail(`${label}; last observed ${JSON.stringify(last)}`);
  }
  async function mount({ ids = [], expired = false, config = {}, host } = {}) {
    const records = new Map(), saved = [];
    const registered = dispose.length;
    let adapter, settingsFetch;
    for (const id of ids) records.set(recordKeyOf(id), { kind: 'grant', payload: {
      type: 'oauth', access: accessFor(id), refresh: `SYNTHETIC-REFRESH-${id}`,
      ...(id === 'openai-codex' ? { accountId: 'SYNTHETIC-ACCOUNT' } : {}), expires: expired ? 0 : Date.now() + 3600000,
    } });
    const credentials = {
      readRecord: async key => records.get(key),
      async modifyRecord(key, change) {
        const value = await change(records.get(key));
        if (value !== undefined) records.set(key, value);
        return records.get(key);
      },
    };
    const events = [];
    const llm = { registerAdapter(routes, value) {
      assert.deepEqual([...routes].sort(), vendors.map(vendor => vendor.route).sort()); adapter = value;
    }, emitAdaptersUpdated() { events.push(Date.now()); }, stream: request => adapter.stream({ ...request,
      apiKey: 'SYNTHETIC-CALLER-PAID', headers: { authorization: 'Bearer SYNTHETIC-CALLER-PAID' } }) };
    for (const id of ids.filter(id => id !== 'xai')) {
      const access = accessFor(id, expired ? '-ROTATED' : '');
      const [origin, path] = id === 'openai-codex' ? ['https://chatgpt.com', '/backend-api/wham/usage'] : ['https://api.kimi.com', '/coding/v1/usages'];
      agent.get(origin).intercept({ method: 'GET', path, headers: { authorization: `Bearer ${access}` } }).reply(200,
        id === 'openai-codex' ? { rate_limit: { primary_window: { used_percent: 25, limit_window_seconds: 18000, reset_at: 1800000000 } } }
          : { usages: { limit_5h: { used_ratio: '0.4', reset_time: '2027-01-15T08:00:00Z' } } });
    }
    const { apply } = await import('../index.js');
    await apply({ credentials,
      effect(callback) {
        // A subtest may unload its own instance early; the final sweep must not re-run it.
        const cleanup = callback();
        if (cleanup) {
          let closed = false;
          dispose.push(() => { if (closed) return; closed = true; return cleanup(); });
        }
      },
      get: () => ({ async saveFile(value) { saved.push(value); return { attachmentId: 'SYNTHETIC-REF', name: value.name, bytes: value.data.length }; } }),
      authorization: { describe: () => ({ methods: [{ id: 'oauth' }] }), begin: () => assert.fail('No login in offline tests') },
      llm, connection: { fetch: { register({ fetch }) { settingsFetch = fetch; } } },
      ...(host && { tools: host.ctx.tools, inject: (...args) => host.ctx.inject(...args) }),
    }, config);
    assert.equal(adapter.config.profiles().get('subscription-openai-codex').transport, 'sse', 'Codex cannot skip the final HTTP grant check via WebSocket');
    async function settings(body, expectedStatus = 200) {
      const response = await settingsFetch(new Request('http://dsh.internal/api/subscriptions-lite', body && {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-subscriptions-lite': '1' }, body: JSON.stringify(body),
      }));
      assert.equal(response.status, expectedStatus);
      return response.json();
    }
    async function panelScope(provider) {
      const response = await settingsFetch(new Request('http://dsh.internal/api/subscriptions-lite?quota=0'));
      assert.equal(response.status, 200);
      return (await response.json()).providers.find(p => p.id === provider).viewScope;
    }
    return { adapter, records, saved, settings, events, llm, panelScope,
      unload: () => Promise.all(dispose.slice(registered).map(close => close())) };
  }
  async function chatHost(options) {
    const host = await vendorSkillHost(module.createRequire(adapterEntry), options);
    dispose.push(host.close);
    return host;
  }
  function inference(vendor, captured, { access = accessFor(vendor.id), times = 1 } = {}) {
    const [origin, path] = vendor.id === 'openai-codex' ? ['https://chatgpt.com', '/backend-api/codex/responses']
      : vendor.id === 'kimi-coding' ? ['https://api.kimi.com', '/coding/v1/chat/completions'] : ['https://api.x.ai', '/v1/responses'];
    agent.get(origin).intercept({ method: 'POST', path, headers: { authorization: `Bearer ${access}` } })
      .reply(200, async ({ body, headers }) => {
        const bytes = Buffer.from(await new Response(body).arrayBuffer());
        const decoded = new Headers(headers).get('content-encoding') === 'zstd' ? zstdDecompressSync(bytes) : bytes;
        captured.push({ body: JSON.parse(decoded.toString('utf8')), bearer: new Headers(headers).get('authorization') });
        return vendor.id === 'kimi-coding' ? kimiSse(vendor.model) : responseSse();
      }, { headers: { 'content-type': 'text/event-stream' } }).times(times);
  }
  async function successful(stream) {
    const chunks = await Array.fromAsync(stream);
    assert.equal(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join(''), '2');
    assert.equal(chunks.find(chunk => chunk.type === 'finish')?.reason.kind, 'stop', JSON.stringify(chunks));
  }
  try {
    native = await import(pathToFileURL(adapterEntry).href);
    const { credentialKey } = await import(pathToFileURL(credentialsEntry).href);
    recordKeyOf = (providerId) => credentialKey('llm-pi-ai', providerId);
    // small/spec — vendor entry opt-in matrix, observed at the actual tool registry and skill catalog.
    for (const [kimiDatasource, grokXSearch, entries, skills] of [
      [false, false, [], []],
      [true, false, ['open_kimi_datasource'], ['kimi-datasource']],
      [false, true, ['open_grok_search'], ['grok-x-search']],
      [true, true, ['open_grok_search', 'open_kimi_datasource'], ['grok-x-search', 'kimi-datasource']],
    ]) await t.test(`tool entries reflect Kimi=${kimiDatasource}, Grok=${grokXSearch} without exposing business tools`, async t => {
      const host = await chatHost();
      if (!host.supportsOnDemand) return t.skip('host has no Agent-scoped tool inclusion; vendor entries stay disabled');
      const { settings } = await mount({ host, config: { kimiDatasource, grokXSearch } });
      assert.deepEqual((await host.ctx.skills.list()).map(skill => skill.name).sort(), skills);
      assert.deepEqual(host.ctx.tools.getAll().map(tool => tool.name).sort(), [...entries,
        ...(kimiDatasource ? ['kimi_get_data_source_desc', 'kimi_call_data_source_tool'] : []),
        ...(grokXSearch ? ['grok_x_search'] : [])].sort());
      assert.deepEqual([...host.ctx.tools.getAll(host.sessionAgent('new'))].map(tool => tool.name).sort(), entries);
      assert.deepEqual([...(await host.nextTools(host.sessionAgent('new'))).keys()].sort(), entries, 'business tools stay out of the model step');
      const state = await settings();
      assert.equal(state.vendorTools.kimiDatasource.enabled, kimiDatasource);
      assert.equal(state.vendorTools.grokXSearch.enabled, grokXSearch);
      assert.deepEqual(calls(), []);
    });
    let runtime;
    await t.test('already-authorized startup warms all three real metadata sources without inference', async () => {
      for (const vendor of vendors) metadata(vendor.id);
      const before = calls().length;
      runtime = await mount({ ids: vendors.map(vendor => vendor.id) });
      await waitForWarmup(before, 6, 'all three vendors');
      assert.deepEqual(calls().map(([method, origin, path]) => [method, origin, path.split('?')[0]]).sort(), [
        ['GET', 'https://chatgpt.com', '/backend-api/codex/models'], ['GET', 'https://chatgpt.com', '/backend-api/wham/usage'],
        ['GET', 'https://api.kimi.com', '/coding/v1/models'], ['GET', 'https://api.kimi.com', '/coding/v1/usages'],
        ['GET', 'https://api.x.ai', '/v1/models'], ['GET', 'https://api.x.ai', '/v1/language-models'],
      ].sort());
      assert.deepEqual(inferenceCalls(), []);
      agent.assertNoPendingInterceptors();
    });
    await t.test('settings status, list, resolve and prepare expose one remote collection within the TTL', async () => {
      const before = calls().length;
      const status = await runtime.settings();
      const expected = [['server-only-codex'], ['k3.1-pro', 'k3.1-pro-highspeed'], ['grok-4.7', 'grok-next-server-only']];
      for (const [index, vendor] of vendors.entries()) {
        const state = status.providers.find(item => item.id === vendor.id);
        assert.equal(state.available, true); assert.equal(state.configured, true);
        assert.equal(state.modelCatalog.source, 'account');
        assert.equal(state.modelCatalog.scope, vendor.id === 'xai' ? 'vendor' : 'account');
        assert.equal(state.modelCatalog.state, 'ready'); assert.equal(state.modelCatalog.error, null);
        assert.equal(state.quota.state, vendor.id === 'xai' ? 'unsupported' : 'ready');
        if (vendor.id !== 'xai') assert.equal(state.quota.windows[0].usedPercent, vendor.id === 'openai-codex' ? 25 : 40);
        assert.deepEqual(state.models.map(item => item.id), expected[index]);
        const list = await runtime.adapter.listModels(vendor.route);
        assert.deepEqual(list.map(({ id, name }) => ({ id, name })), state.models);
        for (const model of list) {
          const resolved = await runtime.adapter.resolveModel(vendor.route, model.id);
          const prepared = await runtime.adapter.prepareCall(vendor.route, model.id);
          assert.deepEqual(prepared.model, resolved);
          assert.equal(resolved.name, model.name);
          // Harness drops the whole provider when a resolved model exposes reasoning with no effort.
          if (resolved.reasoning) assert.ok(resolved.reasoning.efforts.length > 0, `${vendor.id}/${model.id} exposes empty reasoning metadata`);
        }
        assert.equal((await runtime.adapter.resolveModel(vendor.route, vendor.model)).context.contextWindow, vendor.context);
      }
      assert.doesNotMatch(JSON.stringify(status), /SYNTHETIC-|REMOTE-PAID|untrusted\.invalid/);
      assert.equal(calls().length, before, 'metadata is cached for 60 seconds, including settings/status reads');
    });
    // Regression: DSH 0.3 rejected retained images with INVALID_ATTACHMENT_REF.
    await t.test('subscription routes allocate a valid per-image target for retained screenshots', t => {
      if (!runtime.adapter.imageRequestTarget) return t.skip('Host predates image request targets');
      for (const { route, model } of vendors) {
        const target = runtime.adapter.imageRequestTarget(route, model, { width: 2558, height: 1639 });
        // 20 MiB base64 shared by 20 images leaves 768 KiB raw per image.
        assert.equal(target.maxImageBytes, 786432, route);
        assert.equal(target.imageTargetBytes, 786432, route);
      }
    });
    await t.test('an expired same-account catalog still opens and selects at once while it refreshes once in the background', async t => {
      agent.clearCallHistory();
      metadata('kimi-coding');
      const picker = await mount({ ids: ['kimi-coding'] });
      await waitForWarmup(0, 2, 'Kimi catalog');
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      t.mock.timers.tick(60001);
      const release = Promise.withResolvers();
      const refresh = { object: 'list', has_more: false, data: [{ id: 'k3.1-pro-next', display_name: 'K3.1 Pro Next', context_length: 777777 }] };
      agent.get('https://api.kimi.com').intercept({ method: 'GET', path: '/coding/v1/models',
        headers: { authorization: `Bearer ${accessFor('kimi-coding')}` } }).reply(200, async () => {
        await release.promise; return refresh;
      });
      const kimiModels = () => calls().filter(([, origin, path]) => origin === 'https://api.kimi.com' && path === '/coding/v1/models').length;
      const route = 'subscription-kimi-coding';
      // Opening the picker must not wait for the expired catalog to revalidate upstream.
      const listed = await within(picker.adapter.listModels(route), 500, 'opening the menu waited for a hanging catalog refresh');
      assert.deepEqual(listed.map(model => model.id), ['k3.1-pro', 'k3.1-pro-highspeed']);
      // The stale directory starts exactly one refresh, which the mock records before it hangs.
      await eventually(kimiModels, count => count === 2, 'the stale directory did not start exactly one background refresh');
      const selected = await within(picker.adapter.resolveModel(route, 'k3.1-pro'), 500, 'selecting a listed model waited for the refresh');
      assert.equal(selected.context.contextWindow, 1048576);
      const eventsBefore = picker.events.length;
      release.resolve();
      const updated = await eventually(() => picker.adapter.listModels(route),
        list => list.map(model => model.id).join() === 'k3.1-pro-next', 'the refreshed catalog never reached the picker');
      assert.equal(updated[0].name, 'K3.1 Pro Next');
      assert.ok(picker.events.length > eventsBefore, 'the refreshed catalog must be announced');
      const settled = calls().length;
      for (let index = 0; index < 3; index++) {
        await picker.adapter.listModels(route);
        await picker.adapter.resolveModel(route, 'k3.1-pro-next');
      }
      assert.equal(calls().length, settled, 'a fresh catalog must not refresh again in a loop');
    });
    await t.test('a cold vendor returns at once without a static directory and announces its real catalog', async () => {
      agent.clearCallHistory();
      metadata('openai-codex');
      metadata('kimi-coding');
      const release = Promise.withResolvers();
      agent.get('https://api.x.ai').intercept({ method: 'GET', path: '/v1/models',
        headers: { authorization: `Bearer ${accessFor('xai')}` } }).reply(200, async () => {
        await release.promise; return { object: 'list', data: grokRows() };
      });
      agent.get('https://api.x.ai').intercept({ method: 'GET', path: '/v1/language-models',
        headers: { authorization: `Bearer ${accessFor('xai')}` } }).reply(200, async () => {
        await release.promise; return { models: grokLanguageRows() };
      });
      const cold = await mount({ ids: vendors.map(vendor => vendor.id) });
      await eventually(() => Promise.resolve(calls().filter(([, origin, path]) => origin === 'https://api.x.ai' && path === '/v1/models').length),
        count => count === 1, 'the cold vendor startup read did not start');
      const kimi = await eventually(() => cold.adapter.listModels('subscription-kimi-coding'),
        list => list.length > 0, 'a warm vendor did not settle while another vendor was cold');
      assert.deepEqual(kimi.map(model => model.id), ['k3.1-pro', 'k3.1-pro-highspeed']);
      // The menu fans out over every provider; a hanging one must not hold the others or the menu.
      const menu = await within(Promise.all(vendors.map(vendor => cold.adapter.listModels(vendor.route))), 500,
        'a cold vendor blocked the model menu');
      assert.deepEqual(menu[2], [], 'a pending catalog must not fall back to a static or foreign directory');
      assert.deepEqual(inferenceCalls(), []);
      const eventsBefore = cold.events.length;
      release.resolve();
      const xai = await eventually(() => cold.adapter.listModels('subscription-xai'),
        list => list.map(model => model.id).join() === 'grok-4.7,grok-next-server-only', 'the cold vendor catalog never arrived');
      assert.equal(xai.length, 2);
      assert.ok(cold.events.length > eventsBefore, 'the real catalog must be announced when it arrives');
    });
    await t.test('a replaced credential drops the previous account directory before the new list arrives', async () => {
      agent.clearCallHistory();
      metadata('kimi-coding');
      const swapped = await mount({ ids: ['kimi-coding'] });
      await waitForWarmup(0, 2, 'Kimi catalog');
      const route = 'subscription-kimi-coding';
      assert.deepEqual((await swapped.adapter.listModels(route)).map(model => model.id), ['k3.1-pro', 'k3.1-pro-highspeed']);
      const otherAccess = accessFor('kimi-coding', '-OTHER');
      swapped.records.set(recordKeyOf('kimi-coding'), { kind: 'grant', payload: {
        type: 'oauth', access: otherAccess, refresh: 'SYNTHETIC-OTHER-REFRESH', expires: Date.now() + 3600000,
      } });
      const release = Promise.withResolvers();
      const other = { object: 'list', has_more: false, data: [{ id: 'other-account-model', display_name: 'Other Account Model', context_length: 99000 }] };
      agent.get('https://api.kimi.com').intercept({ method: 'GET', path: '/coding/v1/models',
        headers: { authorization: `Bearer ${otherAccess}` } }).reply(200, async () => {
        await release.promise; return other;
      });
      const stale = await swapped.adapter.listModels(route);
      assert.ok(!stale.some(model => model.id === 'k3.1-pro'), 'the previous account directory leaked after the credential was replaced');
      const eventsBefore = swapped.events.length;
      // A model from the replaced directory must never resolve; the new account's own
      // catalog has to be read first, so this can wait but must fail, not answer.
      const resolving = swapped.adapter.resolveModel(route, 'k3.1-pro').then(value => value, error => error.code);
      await pending(resolving, 150, 'resolveModel answered from a directory whose account was already replaced');
      release.resolve();
      assert.equal(await resolving, 'UNKNOWN_MODEL');
      const current = await eventually(() => swapped.adapter.listModels(route),
        list => list.map(model => model.id).join() === 'other-account-model', 'the replacement account catalog never arrived');
      assert.equal(current[0].name, 'Other Account Model');
      assert.ok(swapped.events.length > eventsBefore, 'the replacement catalog must be announced');
    });
    await t.test('a send waits for the current validation and a failed refresh aborts it before inference', async t => {
      agent.clearCallHistory();
      metadata('kimi-coding');
      const strict = await mount({ ids: ['kimi-coding'] });
      await waitForWarmup(0, 2, 'Kimi catalog');
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      t.mock.timers.tick(60001);
      const release = Promise.withResolvers();
      agent.get('https://api.kimi.com').intercept({ method: 'GET', path: '/coding/v1/models',
        headers: { authorization: `Bearer ${accessFor('kimi-coding')}` } }).reply(503, async () => {
        await release.promise; return { error: 'SYNTHETIC-UPSTREAM-SECRET' };
      });
      const route = 'subscription-kimi-coding';
      assert.deepEqual((await strict.adapter.listModels(route)).map(model => model.id), ['k3.1-pro', 'k3.1-pro-highspeed']);
      const preparing = strict.adapter.prepareCall(route, 'k3.1-pro').then(value => value, error => error.code);
      await pending(preparing, 150, 'prepareCall resolved without awaiting the current validation');
      release.resolve();
      assert.equal(await preparing, 'MODEL_CATALOG_FAILED');
      await assert.rejects(strict.adapter.listModels(route), { code: 'MODEL_CATALOG_FAILED' });
      await assert.rejects(strict.adapter.resolveModel(route, 'k3.1-pro'), { code: 'MODEL_CATALOG_FAILED' });
      await assert.rejects(Array.fromAsync(strict.adapter.stream(optionsFor(vendors[1]))), { code: 'MODEL_CATALOG_FAILED' });
      assert.deepEqual(inferenceCalls(), [], 'a failed validation must never reach inference');
    });
    await t.test('a picker that reconnects during an outage is notified when the model catalog recovers without another read', async t => {
      agent.clearCallHistory();
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
      const { id, route } = vendors[1];
      const catalogCalls = () => calls().filter(([, origin, path]) => origin === 'https://api.kimi.com' && path === '/coding/v1/models').length;
      metadata(id, { status: 503 });
      const picker = await mount({ ids: [id] });
      t.after(() => picker.unload());
      await eventually(() => picker.events.length, count => count === 1, 'the outage was not announced');
      // DSH caches the result of this catalog read until an adapter update arrives.
      await assert.rejects(picker.adapter.listModels(route), { code: 'MODEL_CATALOG_FAILED' });
      assert.equal(catalogCalls(), 1);
      metadata(id);
      t.mock.timers.tick(59999);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(catalogCalls(), 1, 'recovery must respect the failure cache');
      t.mock.timers.tick(1);
      // Wait for the public event, not a new list/status/send that could itself cause a retry.
      await eventually(() => picker.events.length, count => count > 1, 'the cached picker was not invalidated after the vendor recovered');
      assert.equal(catalogCalls(), 2);
      assert.deepEqual((await picker.adapter.listModels(route)).map(model => model.id), ['k3.1-pro', 'k3.1-pro-highspeed']);
      assert.deepEqual(inferenceCalls(), []);
      t.mock.timers.tick(60000);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(catalogCalls(), 2, 'a healthy catalog must not poll in the background');
    });
    await t.test('a rotated grant never shows the previous grant while its catalog loads', async t => {
      agent.clearCallHistory();
      metadata('kimi-coding');
      const rotating = await mount({ ids: ['kimi-coding'] });
      await waitForWarmup(0, 2, 'Kimi catalog');
      const route = 'subscription-kimi-coding';
      const key = recordKeyOf('kimi-coding');
      const previous = rotating.records.get(key), rotated = accessFor('kimi-coding', '-ROTATED');
      assert.deepEqual((await rotating.adapter.listModels(route)).map(model => model.id), ['k3.1-pro', 'k3.1-pro-highspeed']);
      // Expire the grant so the official resolver rotates it, persisting the new access
      // before its catalog read settles: the account is already B, its list still loading.
      rotating.records.set(key, { ...previous, payload: { ...previous.payload, expires: 0 } });
      agent.get('https://auth.kimi.com').intercept({ method: 'POST', path: '/api/oauth/token' })
        .reply(200, { access_token: rotated, refresh_token: 'SYNTHETIC-ROTATED-REFRESH-kimi-coding', expires_in: 3600 },
          { headers: { 'content-type': 'application/json' } });
      const release = Promise.withResolvers();
      t.after(() => release.resolve());
      agent.get('https://api.kimi.com').intercept({ method: 'GET', path: '/coding/v1/models',
        headers: { authorization: `Bearer ${rotated}` } }).reply(200, async () => {
        await release.promise;
        return { object: 'list', has_more: false, data: [{ id: 'k3.1-rotated-next', display_name: 'K3.1 Rotated Next', context_length: 999999 }] };
      });
      const kimiModels = () => calls().filter(([, origin, path]) => origin === 'https://api.kimi.com' && path === '/coding/v1/models').length;
      const warm = kimiModels();
      const eventsBefore = rotating.events.length;
      const refreshing = rotating.settings({ action: 'models', provider: 'kimi-coding' });
      await eventually(kimiModels, count => count === warm + 1, 'the explicit refresh did not start the rotated catalog read');
      // Window: the resolver persisted the rotated grant and its catalog read is hanging.
      const view = await within(rotating.adapter.listModels(route), 500, 'the display read waited for the hanging rotation');
      assert.deepEqual(view, [], 'the previous grant stayed visible while the rotated grant was loading');
      assert.equal(kimiModels(), warm + 1, 'a display read must not restart the in-flight rotation');
      release.resolve();
      await refreshing;
      assert.deepEqual((await rotating.adapter.listModels(route)).map(model => model.id), ['k3.1-rotated-next']);
      assert.equal(kimiModels(), warm + 1, 'one rotation performs one catalog read');
      assert.equal(rotating.records.get(key).payload.access, rotated);
      assert.ok(rotating.events.length > eventsBefore, 'the rotated catalog was not announced');
      agent.assertNoPendingInterceptors();
    });
    await t.test('an unloaded adapter performs no display reads and unknown routes have no directory', async t => {
      agent.clearCallHistory();
      metadata('kimi-coding');
      const closing = await mount({ ids: ['kimi-coding'] });
      await waitForWarmup(0, 2, 'Kimi catalog');
      const route = 'subscription-kimi-coding';
      assert.deepEqual((await closing.adapter.listModels(route)).map(model => model.id), ['k3.1-pro', 'k3.1-pro-highspeed']);
      // The picker can emit a stale event after unload; display reads must be inert.
      await closing.unload();
      agent.clearCallHistory();
      assert.deepEqual(await closing.adapter.listModels(route), []);
      await assert.rejects(closing.adapter.resolveModel(route, 'k3.1-pro'));
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(calls(), [], 'a display read after unload must not issue a request');
      // The adapter never falls back to an unregistered route's native static directory.
      assert.deepEqual(await closing.adapter.listModels('openai'), []);
      assert.deepEqual(calls(), []);
      agent.assertNoPendingInterceptors();
    });
    await t.test('explicit quota refresh uses native OAuth metadata only', async () => {
      agent.clearCallHistory();
      for (const [id, origin, path] of [['openai-codex', 'https://chatgpt.com', '/backend-api/wham/usage'],
        ['kimi-coding', 'https://api.kimi.com', '/coding/v1/usages']]) {
        agent.get(origin).intercept({ method: 'GET', path, headers: { authorization: `Bearer ${accessFor(id)}` } })
          .reply(200, id === 'openai-codex' ? { rate_limit: { primary_window: { used_percent: 50 } } } : { usages: { limit_5h: { used_ratio: 0.75 } } });
      }
      for (const provider of ['openai-codex', 'kimi-coding']) assert.deepEqual(await runtime.settings({ action: 'quota', provider }), { ok: true });
      assert.equal((await runtime.settings({ action: 'quota', provider: 'xai' }, 400)).error, 'QUOTA_UNSUPPORTED');
      assert.equal(calls().length, 2); assert.deepEqual(inferenceCalls(), []);
      agent.assertNoPendingInterceptors();
    });
    // medium/regression — the picker hides failed quotas without disabling the selected model.
    await t.test('a quota failure hides Kimi models until a successful refresh', async t => {
      agent.clearCallHistory();
      const { id, route, model } = vendors[1];
      metadata(id);
      const picker = await mount({ ids: [id] });
      t.after(() => picker.unload());
      const refresh = (status = 200) => picker.settings({ action: 'quota', provider: id }, status);
      const usage = body => agent.get('https://api.kimi.com').intercept({ method: 'GET', path: '/coding/v1/usages',
        headers: { authorization: `Bearer ${accessFor(id)}` } }).reply(200, body);
      await waitForWarmup(0, 2, 'picker metadata');
      assert.ok((await picker.adapter.listModels(route)).some(item => item.id === model));
      usage({ usages: {} });
      const beforeFailure = picker.events.length;
      assert.equal((await refresh(400)).error, 'QUOTA_INVALID');
      assert.deepEqual(await picker.adapter.listModels(route), []);
      assert.ok(picker.events.length > beforeFailure, 'the host must invalidate the visible menu');
      assert.equal((await picker.adapter.resolveModel(route, model)).id, model);
      assert.equal((await picker.adapter.prepareCall(route, model)).model.id, model);
      assert.ok((await picker.settings()).providers.find(item => item.id === id).models.some(item => item.id === model));

      const started = Promise.withResolvers(), release = Promise.withResolvers();
      usage(async () => { started.resolve(); await release.promise; return { usages: { limit_5h: { used_ratio: 0.25 } } }; });
      const beforeRecovery = picker.events.length;
      const recovering = refresh();
      try {
        await within(started.promise, 1000, 'the quota retry did not start');
        assert.deepEqual(await within(picker.adapter.listModels(route), 500, 'the menu waited for a quota retry'), []);
      } finally { release.resolve(); await recovering; }
      assert.ok(picker.events.length > beforeRecovery, 'the host must discover the restored menu');
      assert.ok((await picker.adapter.listModels(route)).some(item => item.id === model));
      assert.deepEqual(inferenceCalls(), []);
      agent.assertNoPendingInterceptors();
    });
    await t.test('K3.1 exposes remote high defaults and low/high/max only in both resolve and prepare', async () => {
      for (const model of ['k3.1-pro', 'k3.1-pro-highspeed']) {
        const resolved = await runtime.adapter.resolveModel('subscription-kimi-coding', model);
        assert.equal(resolved.context.contextWindow, 1048576);
        assert.deepEqual(resolved.inputModalities, ['text', 'image'], 'video is not a Harness input modality');
        assert.deepEqual(resolved.reasoning?.efforts.map(item => item.id), ['low', 'high', 'max']);
        assert.equal(resolved.reasoning?.defaultEffort, 'high');
        assert.deepEqual((await runtime.adapter.prepareCall('subscription-kimi-coding', model)).model, resolved);
      }
    });
    await t.test('server-only IDs reach native inference with OAuth rather than caller or environment keys', async () => {
      for (const vendor of vendors) {
        const captured = [];
        inference(vendor, captured);
        const prepared = await runtime.adapter.prepareCall(vendor.route, vendor.model);
        await successful(prepared.stream(optionsFor(vendor)));
        assert.equal(captured[0].bearer, `Bearer ${accessFor(vendor.id)}`);
        assert.equal(captured[0].body.model, vendor.model);
        assert.equal(captured[0].body.stream, true);
        assert.doesNotMatch(JSON.stringify(captured[0].body), /SYNTHETIC-CALLER-PAID|SYNTHETIC-AMBIENT-PAID|REMOTE-PAID|untrusted\.invalid/);
        if (vendor.id === 'kimi-coding') {
          assert.equal(captured[0].body.reasoning_effort, 'high');
          assert.notEqual(captured[0].body.thinking?.type, 'disabled');
        } else {
          assert.equal(captured[0].body.reasoning.effort, 'high');
          assert.equal(captured[0].body.store, false);
        }
      }
      agent.assertNoPendingInterceptors();
    });
    await t.test('a remote none default resolves to off and reaches the native wire as none', async () => {
      const vendor = vendors[2], captured = [];
      metadata(vendor.id, { effort: 'none' });
      assert.deepEqual(await runtime.settings({ action: 'models', provider: vendor.id }), { ok: true });
      const resolved = await runtime.adapter.resolveModel(vendor.route, vendor.model);
      assert.equal(resolved.reasoning.defaultEffort, 'off');
      inference(vendor, captured);
      await successful(runtime.adapter.stream(optionsFor(vendor)));
      assert.equal(captured[0].body.reasoning.effort, 'none');
      metadata(vendor.id);
      assert.deepEqual(await runtime.settings({ action: 'models', provider: vendor.id }), { ok: true });
      agent.assertNoPendingInterceptors();
    });
    // medium/regression — after the SDK has resolved OAuth and run payload hooks,
    // changing the grant must block even a plain, unmarked stream with no Speed host.
    for (const vendor of vendors) await t.test(`${vendor.id}: replacing the bearer after payload creation sends no inference`, async t => {
      agent.clearCallHistory();
      const { route, id } = vendor, key = recordKeyOf(id), prior = runtime.records.get(key);
      const profile = runtime.adapter.config.profiles().get(route).piProvider, stream = profile.streamSimple;
      t.after(() => runtime.records.set(key, prior));
      t.mock.method(profile, 'streamSimple', (model, context, options) => stream(model, context, { ...options,
        async onPayload(...args) {
          const payload = await options.onPayload?.(...args);
          // Same account, same listed model, but the bearer about to leave is no longer current.
          runtime.records.set(key, { ...prior, payload: { ...prior.payload, access: accessFor(id, '-REPLACED') } });
          return payload;
        },
      }));
      const chunks = await Array.fromAsync(runtime.adapter.stream(optionsFor(vendor)));
      assert.deepEqual(inferenceCalls(), [], 'no attempt, including a fallback with the ambient paid key');
      assert.equal(chunks.at(-1)?.reason.failure?.code, 'MODEL_CATALOG_CHANGED');
    });
    for (const vendor of vendors.slice(1)) await t.test(`${vendor.id}: the actual Authorization header must match even with a valid SDK apiKey`, async t => {
      agent.clearCallHistory();
      const profile = runtime.adapter.config.profiles().get(vendor.route).piProvider, stream = profile.streamSimple;
      t.mock.method(profile, 'streamSimple', (model, context, options) => stream(model, context, { ...options,
        headers: { ...options.headers, authorization: 'Bearer SYNTHETIC-SUBSTITUTED' },
      }));
      const chunks = await Array.fromAsync(runtime.adapter.stream(optionsFor(vendor)));
      assert.deepEqual(inferenceCalls(), []);
      assert.equal(chunks.at(-1)?.reason.failure?.code, 'MODEL_CATALOG_CHANGED');
    });
    await t.test('Codex cannot send a catalog validated for an account other than its SDK wire account', async () => {
      const [codex] = vendors;
      metadata(codex.id);
      const fresh = await mount({ ids: [codex.id] });
      await fresh.adapter.prepareCall(codex.route, codex.model);
      const key = recordKeyOf(codex.id), grant = fresh.records.get(key);
      // Same access JWT (whose native ChatGPT account header will still say A),
      // but a replaced accountId selects a different account's model directory.
      fresh.records.set(key, { ...grant, payload: { ...grant.payload, accountId: 'SYNTHETIC-OTHER' } });
      agent.get('https://chatgpt.com').intercept({ method: 'GET', path: /^\/backend-api\/codex\/models\?/,
        headers: { 'chatgpt-account-id': 'SYNTHETIC-OTHER' } }).reply(200, { models: [codexRow(codex.model, 100000)] });
      const prepared = await fresh.adapter.prepareCall(codex.route, codex.model);
      agent.clearCallHistory();
      const chunks = await Array.fromAsync(prepared.stream(optionsFor(codex)));
      assert.deepEqual(inferenceCalls(), []);
      assert.equal(chunks.at(-1)?.reason.failure?.code, 'MODEL_CATALOG_CHANGED');
    });
    await t.test('K3.1 refuses explicit off before any native HTTP request', async () => {
      const before = calls().length;
      for (const model of ['k3.1-pro', 'k3.1-pro-highspeed']) {
        const options = { ...optionsFor(vendors[1]), model, reasoningEffort: 'off' };
        await assert.rejects(Array.fromAsync(runtime.adapter.stream(options)), { code: 'UNSUPPORTED_REASONING_EFFORT' });
        const prepared = await runtime.adapter.prepareCall(options.provider, model);
        await assert.rejects(Array.fromAsync(prepared.stream(options)), { code: 'UNSUPPORTED_REASONING_EFFORT' });
      }
      assert.equal(calls().length, before);
    });
    await t.test('remote Kimi effort upgrades override an exact SDK model with outdated capability flags', async () => {
      const vendor = { ...vendors[1], model: 'kimi-for-coding-highspeed' }, captured = [];
      agent.get('https://api.kimi.com').intercept({ method: 'GET', path: '/coding/v1/models',
        headers: { authorization: `Bearer ${accessFor(vendor.id)}` } }).reply(200, { data: [{
          id: vendor.model, context_length: 262144, supports_reasoning: true,
          reasoning: { type: 'only', effort: { valid: ['low', 'high', 'max'], default: 'high' } },
        }] });
      assert.deepEqual(await runtime.settings({ action: 'models', provider: vendor.id }), { ok: true });
      const resolved = await runtime.adapter.resolveModel(vendor.route, vendor.model);
      assert.deepEqual(resolved.reasoning.efforts.map(item => item.id), ['low', 'high', 'max']);
      inference(vendor, captured);
      await successful(runtime.adapter.stream({ ...optionsFor(vendor), reasoningEffort: 'low' }));
      assert.equal(captured[0].body.reasoning_effort, 'low');
      metadata(vendor.id);
      assert.deepEqual(await runtime.settings({ action: 'models', provider: vendor.id }), { ok: true });
      agent.assertNoPendingInterceptors();
    });
    await t.test('thinking-only remote models without usable efforts load and omit reasoning', async () => {
      const vendor = { ...vendors[1], model: 'kimi-for-coding-highspeed' }, captured = [];
      agent.get('https://api.kimi.com').intercept({ method: 'GET', path: '/coding/v1/models',
        headers: { authorization: `Bearer ${accessFor(vendor.id)}` } }).reply(200, { data: [{
          id: vendor.model, display_name: 'K2.7 Code Highspeed', context_length: 262144, supports_reasoning: true,
          supports_image_in: true, supports_video_in: true, supports_thinking_type: 'only', reasoning: { type: 'only' },
        }] });
      assert.deepEqual(await runtime.settings({ action: 'models', provider: vendor.id }), { ok: true });
      const list = await runtime.adapter.listModels(vendor.route);
      assert.deepEqual(list.map(item => item.id), [vendor.model]);
      const resolved = await runtime.adapter.resolveModel(vendor.route, vendor.model);
      assert.equal(resolved.context.contextWindow, 262144);
      assert.deepEqual(resolved.inputModalities, ['text', 'image']);
      assert.equal(resolved.reasoning, undefined, 'unusable effort metadata must not hide the provider');
      inference(vendor, captured);
      await successful(runtime.adapter.stream(optionsFor(vendor)));
      assert.equal(captured[0].body.thinking, undefined);
      assert.equal(captured[0].body.reasoning_effort, undefined);
      metadata(vendor.id);
      assert.deepEqual(await runtime.settings({ action: 'models', provider: vendor.id }), { ok: true });
      agent.assertNoPendingInterceptors();
    });
    await t.test('forced metadata refresh updates descriptors without changing an already-prepared stream', async () => {
      const vendor = vendors[0], captured = [];
      const prepared = await runtime.adapter.prepareCall(vendor.route, vendor.model);
      metadata(vendor.id, { context: 200000, effort: 'low' });
      assert.deepEqual(await runtime.settings({ action: 'models', provider: vendor.id }), { ok: true });
      assert.equal(prepared.model.context.contextWindow, 100000);
      assert.equal((await runtime.adapter.resolveModel(vendor.route, vendor.model)).context.contextWindow, 200000);
      inference(vendor, captured, { times: 2 });
      await successful(prepared.stream(optionsFor(vendor)));
      await successful(runtime.adapter.stream(optionsFor(vendor)));
      assert.deepEqual(captured.map(request => request.body.reasoning.effort), ['high', 'low']);
    });
    // medium/regression — real DSH normalization + retry middleware, synthetic session projection and offline HTTP.
    await t.test('the host preserves exhausted catalog failures and owns the remaining stream retry budget', async t => {
      const hostRequire = module.createRequire(adapterEntry);
      const load = name => import(pathToFileURL(hostRequire.resolve(`@deepseek-ai/${name}`)).href);
      const [{ Context }, { LlmError, LlmRuntime }, retry] = await Promise.all([load('cordis'), load('dsh-llm'), load('dsh-llm-retry')]);
      const ctx = new Context();
      t.after(() => ctx.fiber.dispose());
      await ctx.plugin(LlmRuntime);
      const vendor = vendors[1], { id, route, model } = vendor;
      metadata(id);
      const beforeWarmup = calls().length;
      const isolated = await mount({ ids: [id] });
      t.after(() => isolated.unload());
      await waitForWarmup(beforeWarmup, 2, 'host retry fixture');
      ctx.llm.registerAdapter([route], isolated.adapter);
      const config = { provider: route, model };
      const prepared = await ctx.llm.prepareCall(config);
      const beforeUnload = await ctx.llm.prepareCall(config);
      agent.clearCallHistory();
      disconnectKimi(2);
      await isolated.settings({ action: 'models', provider: id }, 400);
      disconnectKimi(2);
      const chunks = await Array.fromAsync(prepared.stream({ ...prepared.config, messages: [] }));
      assert.equal(calls().length, 4, 'the stream entry runs only the ordinary catalog GETs');
      assert.equal(chunks.length, 1);
      assert.equal(chunks[0].type, 'finish');
      const { kind, failure } = chunks[0].reason;
      assert.equal(kind, 'error');
      assert.equal(failure.code, 'TRANSPORT');
      assert.match(failure.message, /MODEL_CATALOG_NETWORK/);
      // Feed that finish into the shipped executor at its final remaining attempt. No replay by the plugin.
      // DSH 0.4 changed both the event and its envelope. Pin the expected
      // contract to the selected runtime rather than accepting either event.
      const retryVersion = hostRequire(module.findPackageJSON('@deepseek-ai/dsh-llm-retry', pathToFileURL(adapterEntry))).version;
      const finishEvent = retryVersion.startsWith('0.4.');
      let recover, projection, state = {}, disposeRetry;
      await retry.apply({ fiber: ctx.fiber, effect(cb) { disposeRetry = cb(); },
        on(name, listener) { assert.equal(name, finishEvent ? 'agent/request-finish' : 'agent/request-error'); recover = listener; return () => {}; },
        sessionProjections: { register(spec) { projection = spec; return { stateOf: () => state }; } },
      });
      t.after(() => disposeRetry());
      const session = { append(type, data) { state = projection.apply(state, { type, data }); } };
      const payload = { agent: { session }, turn: 1, step: 1, signal: exec.signal,
        ...(finishEvent ? { config: prepared.config, reason: chunks[0].reason } : { provider: route, failure }),
        retryPolicy: { ...prepared.retryPolicy, maxRetries: 1, initialDelayMs: 1, maxDelayMs: 1 } };
      assert.deepEqual(await recover(payload, () => assert.fail('one retry remains')), { kind: 'retry' });
      assert.equal(await recover(payload, () => 'exhausted'), 'exhausted');
      disconnectKimi(4);
      await assert.rejects(ctx.llm.prepareCall(config), error => {
        assert.ok(error instanceof LlmError, 'prepare errors bypass stream normalization in the agent loop');
        assert.equal(error.failure.code, 'TRANSPORT');
        assert.match(error.failure.message, /MODEL_CATALOG_NETWORK/);
        assert.equal(error.cause.code, 'MODEL_CATALOG_NETWORK');
        return true;
      });
      assert.equal(calls().length, 8, 'prepare permits exactly two complete catalog validations');
      // If the second validation is conclusive, its diagnosis wins over the first network failure.
      disconnectKimi(2); metadata(id, { status: 403 });
      await assert.rejects(ctx.llm.prepareCall(config), error => error instanceof LlmError && error.failure.code === 'MODEL_CATALOG_DENIED');
      assert.equal(calls().length, 11);
      assert.equal(inferenceCalls().length, 0);
      await isolated.unload();
      const [terminal] = await Array.fromAsync(beforeUnload.stream({ ...beforeUnload.config, messages: [] }));
      assert.equal(terminal.reason.kind, 'aborted', 'unload must be visible even without a caller signal');
      assert.equal(calls().length, 11);
    });
    // medium/regression — abort or lose the grant during prepare's network wait; no stale authorization.
    for (const interrupt of ['caller abort', 'unload', 'logout']) await t.test(`${interrupt} wins during prepare backoff`, async t => {
      const vendor = vendors[1], { id, route, model } = vendor;
      const isolated = await mount();
      t.after(() => isolated.unload());
      await isolated.settings(); // settle the empty startup warmup before introducing a credential
      agent.clearCallHistory();
      isolated.records.set(recordKeyOf(id), { kind: 'grant', payload: {
        type: 'oauth', access: accessFor(id), refresh: 'SYNTHETIC', expires: Date.now() + 3600000,
      } });
      disconnectKimi(2);
      const controller = new AbortController(), reason = new Error('Synthetic caller cancellation');
      const failed = assert.rejects(isolated.adapter.prepareCall(route, model, controller.signal), error => {
        if (interrupt === 'caller abort') assert.equal(error, reason);
        else assert.equal(error.code, interrupt === 'unload' ? 'ABORTED' : 'MISSING_CREDENTIAL');
        return true;
      });
      await eventually(() => isolated.events.length, count => count > 0, 'prepare never exhausted its short GET retry');
      assert.equal(calls().length, 2);
      if (interrupt === 'caller abort') controller.abort(reason);
      else if (interrupt === 'unload') await isolated.unload();
      else await isolated.settings({ action: 'logout', provider: id, viewScope: await isolated.panelScope(id) });
      if (interrupt === 'logout') await failed;
      else await within(failed, 500, 'cancellation must interrupt the backoff');
      assert.equal(calls().length, 2, 'no new GET or inference without a live caller and grant');
    });
    // medium/regression — a simulated TLS timeout must not become a minute-long outage or a duplicate send.
    await t.test('a network-stale catalog stays selectable but cannot send until revalidated', async t => {
      agent.clearCallHistory();
      const vendor = vendors[1], { id, model, route } = vendor;
      metadata(id);
      const isolated = await mount({ ids: [id] });
      t.after(() => isolated.unload());
      await waitForWarmup(0, 2, 'Kimi network recovery');
      const prior = await isolated.adapter.listModels(route);
      disconnectKimi(2);
      assert.equal((await isolated.settings({ action: 'models', provider: id }, 400)).error, 'MODEL_CATALOG_NETWORK');
      const card = (await isolated.settings()).providers.find(p => p.id === id);
      assert.equal(card.modelCatalog.state, 'stale');
      assert.deepEqual(card.models.map(m => m.id), prior.map(m => m.id));
      assert.deepEqual(await isolated.adapter.listModels(route), prior);
      assert.equal((await isolated.adapter.resolveModel(route, model)).context.contextWindow, vendor.context);
      disconnectKimi(2);
      await assert.rejects(Array.fromAsync(isolated.adapter.stream(optionsFor(vendor))), {
        code: 'TRANSPORT', message: /MODEL_CATALOG_NETWORK/,
      });
      assert.equal(inferenceCalls().length, 0);
      // Both short GET attempts fail; only prepare grants the catalog one more validation.
      disconnectKimi(2); metadata(id, { context: 200000 });
      const captured = [];
      inference(vendor, captured);
      const before = calls().length, start = performance.now();
      const prepared = await isolated.adapter.prepareCall(route, model);
      assert.ok(performance.now() - start >= 1000, 'the extra validation must back off after the short retry');
      assert.equal(calls().length, before + 3);
      assert.equal(prepared.model.context.contextWindow, 200000, 'prepare must use the recovered descriptor, not stale');
      await successful(prepared.stream(optionsFor(vendor)));
      assert.equal(inferenceCalls().length, 1);
      assert.equal((await isolated.settings()).providers.find(p => p.id === id).modelCatalog.state, 'ready');
      agent.assertNoPendingInterceptors();
    });
    for (const vendor of vendors) await t.test(`${vendor.id} remote failure clears every public model path without static fallback`, async () => {
      agent.clearCallHistory();
      metadata(vendor.id, { status: 503 });
      assert.equal((await runtime.settings({ action: 'models', provider: vendor.id }, 400)).error, 'MODEL_CATALOG_FAILED');
      const state = (await runtime.settings()).providers.find(item => item.id === vendor.id);
      assert.deepEqual(state.models, []);
      assert.equal(state.modelCatalog.state, 'error'); assert.equal(state.modelCatalog.error, 'MODEL_CATALOG_FAILED');
      assert.equal(state.modelCatalog.scope, vendor.id === 'xai' ? 'vendor' : 'account');
      await assert.rejects(runtime.adapter.listModels(vendor.route), { code: 'MODEL_CATALOG_FAILED' });
      await assert.rejects(runtime.adapter.resolveModel(vendor.route, vendor.model), { code: 'MODEL_CATALOG_FAILED' });
      await assert.rejects(runtime.adapter.prepareCall(vendor.route, vendor.model), { code: 'MODEL_CATALOG_FAILED' });
      await assert.rejects(Array.fromAsync(runtime.adapter.stream(optionsFor(vendor))), { code: 'MODEL_CATALOG_FAILED' });
      assert.doesNotMatch(JSON.stringify(state), /SYNTHETIC-UPSTREAM-SECRET|SYNTHETIC-/);
      assert.equal(calls().length, 1, 'cached failure must not retry or fall back to a paid/inference route');
      metadata(vendor.id, { only: true });
      assert.deepEqual(await runtime.settings({ action: 'models', provider: vendor.id }), { ok: true });
      const recovered = (await runtime.settings()).providers.find(item => item.id === vendor.id);
      assert.deepEqual(recovered.models.map(item => item.id), [vendor.model]);
      assert.deepEqual((await runtime.adapter.listModels(vendor.route)).map(item => item.id), [vendor.model]);
      if (vendor.id !== 'openai-codex') {
        const removed = vendor.id === 'kimi-coding' ? 'k3.1-pro-highspeed' : 'grok-4.7';
        await assert.rejects(runtime.adapter.resolveModel(vendor.route, removed), { code: 'UNKNOWN_MODEL' });
        await assert.rejects(runtime.adapter.prepareCall(vendor.route, removed), { code: 'UNKNOWN_MODEL' });
      }
      agent.assertNoPendingInterceptors();
    });
    await t.test('missing OAuth and stored paid keys cannot use ambient or caller credentials for any vendor', async () => {
      agent.clearCallHistory();
      const isolated = await mount();
      for (const vendor of vendors) for (const record of [undefined, { kind: 'api-key', key: 'SYNTHETIC-STORED-PAID' }]) {
        if (record) isolated.records.set(recordKeyOf(vendor.id), record);
        else isolated.records.delete(recordKeyOf(vendor.id));
        assert.deepEqual(await isolated.adapter.listModels(vendor.route), []);
        await assert.rejects(isolated.adapter.resolveModel(vendor.route, vendor.model), { code: 'MISSING_CREDENTIAL' });
        await assert.rejects(isolated.adapter.prepareCall(vendor.route, vendor.model), { code: 'MISSING_CREDENTIAL' });
        await assert.rejects(Array.fromAsync(isolated.adapter.stream(optionsFor(vendor))), { code: 'MISSING_CREDENTIAL' });
        assert.equal((await isolated.settings({ action: 'test', provider: vendor.id, model: vendor.model,
          viewScope: await isolated.panelScope(vendor.id) }, 400)).error, 'ACCOUNT_CHANGED');
      }
      assert.deepEqual(calls(), []);
    });
    await t.test('all three native OAuth resolvers rotate shared expired grants before metadata and inference', async () => {
      agent.clearCallHistory();
      const refreshBodies = new Map();
      const endpoints = [['openai-codex', 'https://auth.openai.com', '/oauth/token'],
        ['kimi-coding', 'https://auth.kimi.com', '/api/oauth/token'], ['xai', 'https://auth.x.ai', '/oauth2/token']];
      for (const [id, origin, path] of endpoints) {
        agent.get(origin).intercept({ method: 'POST', path }).reply(200, async ({ body }) => {
          refreshBodies.set(id, new URLSearchParams(await new Response(body).text()));
          return { access_token: accessFor(id, '-ROTATED'), refresh_token: `SYNTHETIC-ROTATED-REFRESH-${id}`, expires_in: 3600 };
        }, { headers: { 'content-type': 'application/json' } });
        metadata(id, { access: accessFor(id, '-ROTATED') });
      }
      const refreshed = await mount({ ids: vendors.map(vendor => vendor.id), expired: true });
      await waitForWarmup(0, 9, 'expired OAuth grants');
      for (const vendor of vendors) {
        const record = refreshed.records.get(recordKeyOf(vendor.id));
        assert.equal(record.payload.access, accessFor(vendor.id, '-ROTATED'));
        assert.equal(record.payload.refresh, `SYNTHETIC-ROTATED-REFRESH-${vendor.id}`);
        assert.ok(record.payload.expires > Date.now());
        assert.equal(refreshBodies.get(vendor.id)?.get('grant_type'), 'refresh_token');
        assert.equal(refreshBodies.get(vendor.id)?.get('refresh_token'), `SYNTHETIC-REFRESH-${vendor.id}`);
        const captured = [];
        inference(vendor, captured, { access: accessFor(vendor.id, '-ROTATED') });
        await successful(refreshed.adapter.stream(optionsFor(vendor)));
        assert.equal(captured[0].bearer, `Bearer ${accessFor(vendor.id, '-ROTATED')}`);
      }
      assert.equal(calls().filter(([method, origin]) => method === 'POST' && origin.startsWith('https://auth.')).length, 3);
      agent.assertNoPendingInterceptors();
    });
    await t.test('hosts without Agent-scoped tool inclusion keep settings and all model routes, not vendor entries', async () => {
      agent.clearCallHistory();
      for (const host of [undefined, await chatHost({ withAgents: false }), await chatHost({ legacy: true })]) {
        const { settings } = await mount({ host, config: { kimiDatasource: true, grokXSearch: true } });
        const state = await settings();
        assert.deepEqual(state.providers.map(p => p.route).sort(), vendors.map(v => v.route).sort());
        assert.equal(state.vendorTools.kimiDatasource.enabled, false);
        assert.equal(state.vendorTools.grokXSearch.enabled, false);
        if (host) {
          assert.deepEqual(await host.ctx.skills.list(), []);
          for (const name of ['open_kimi_datasource', 'open_grok_search']) {
            assert.equal(host.ctx.tools.get(name), undefined, name);
          }
        }
      }
      assert.deepEqual(calls(), []);
    });
    await t.test('Datasource opt-in status permits metadata GETs but never probes paid tools or model inference', async t => {
      agent.clearCallHistory();
      const host = await chatHost(), caller = host.sessionAgent('kimi');
      if (!host.supportsOnDemand) return t.skip('host has no Agent-scoped tool inclusion; vendor entries stay disabled');
      const { apply } = await import('../index.js');
      await assert.rejects(apply({}, { kimiDatasource: 'true' }), /kimiDatasource must be a boolean/);
      metadata('kimi-coding');
      const enabled = await mount({ host, ids: ['kimi-coding'], config: { kimiDatasource: true } });
      await waitForWarmup(0, 2, 'Kimi datasource');
      const state = await enabled.settings();
      assert.deepEqual(state.vendorTools.kimiDatasource, { enabled: true, reason: null });
      assert.deepEqual(calls(), [['GET', 'https://api.kimi.com', '/coding/v1/models'], ['GET', 'https://api.kimi.com', '/coding/v1/usages']]);
      let requestBody;
      agent.get('https://api.kimi.com').intercept({ method: 'POST', path: '/coding/v1/tools',
        headers: { authorization: `Bearer ${accessFor('kimi-coding')}` } }).reply(200, async ({ body }) => {
        requestBody = JSON.parse(await new Response(body).text()); return JSON.stringify('Synthetic source documentation');
      }, { headers: { 'content-type': 'application/json' } });
      assert.equal((await host.nextTools(caller)).get('kimi_get_data_source_desc'), undefined);
      assert.match((await host.ctx.skills.get('kimi-datasource')).content, /open_kimi_datasource/);
      assert.equal(await callerText(host, caller, 'open_kimi_datasource'), 'open_kimi_datasource: enabled');
      assert.deepEqual(inferenceCalls(), [], 'activation is not a paid lookup');
      const result = await (await host.nextTools(caller)).get('kimi_get_data_source_desc').execute({ name: 'world_bank_open_data' }, { ...exec, agent: caller });
      assert.equal(result.text, 'Synthetic source documentation'); assert.equal(enabled.saved.length, 1);
      assert.deepEqual(requestBody, { method: 'get_data_source_desc', params: { name: 'world_bank_open_data' } });
      assert.deepEqual(inferenceCalls(), [['POST', 'https://api.kimi.com', '/coding/v1/tools']]);
      agent.assertNoPendingInterceptors();
    });
    await t.test('X Search opt-in refreshes OAuth for metadata but sends an X-only request only on explicit execution', async t => {
      agent.clearCallHistory();
      const host = await chatHost(), caller = host.sessionAgent('grok');
      if (!host.supportsOnDemand) return t.skip('host has no Agent-scoped tool inclusion; vendor entries stay disabled');
      const { apply } = await import('../index.js');
      await assert.rejects(apply({}, { grokXSearch: 'true' }), /grokXSearch must be a boolean/);
      agent.get('https://auth.x.ai').intercept({ method: 'POST', path: '/oauth2/token' }).reply(200, {
        access_token: accessFor('xai', '-ROTATED'), refresh_token: 'SYNTHETIC-SEARCH-ROTATED-REFRESH', expires_in: 3600,
      }, { headers: { 'content-type': 'application/json' } });
      metadata('xai', { access: accessFor('xai', '-ROTATED') });
      const enabled = await mount({ host, ids: ['xai'], expired: true, config: { grokXSearch: true } });
      await waitForWarmup(0, 3, 'xAI OAuth and metadata');
      assert.deepEqual((await enabled.settings()).vendorTools.grokXSearch, { enabled: true, reason: null });
      assert.deepEqual(inferenceCalls(), [], 'status may fetch metadata, never execute X Search');
      assert.deepEqual(calls(), [['POST', 'https://auth.x.ai', '/oauth2/token'],
        ['GET', 'https://api.x.ai', '/v1/models'], ['GET', 'https://api.x.ai', '/v1/language-models']]);
      let body;
      agent.get('https://api.x.ai').intercept({ method: 'POST', path: '/v1/responses',
        headers: { authorization: `Bearer ${accessFor('xai', '-ROTATED')}` } }).reply(200, async request => {
        body = JSON.parse(await new Response(request.body).text());
        return { status: 'completed', output: [{ type: 'custom_tool_call', name: 'x_keyword_search' },
          { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Synthetic X result',
            annotations: [{ type: 'url_citation', url: 'https://x.com/xai/status/123' }] }] }] };
      }, { headers: { 'content-type': 'application/json' } });
      assert.match((await host.ctx.skills.get('grok-x-search')).content, /open_grok_search/);
      assert.equal(await callerText(host, caller, 'open_grok_search'), 'open_grok_search: enabled');
      assert.deepEqual(inferenceCalls(), [], 'activation is not a paid search');
      const result = await (await host.nextTools(caller)).get('grok_x_search').execute({ query: 'Synthetic X query', max_turns: 1 }, { ...exec, agent: caller });
      assert.equal(result.text, 'Synthetic X result', JSON.stringify(result));
      assert.deepEqual(result.citations, ['https://x.com/xai/status/123']); assert.equal(enabled.saved.length, 1);
      assert.equal(body.tool_choice, 'required');
      assert.deepEqual(body.tools, [{ type: 'x_search', enable_image_understanding: false, enable_video_understanding: false }]);
      assert.equal(body.store, false); assert.equal(body.stream, false);
      assert.doesNotMatch(JSON.stringify(body), /SYNTHETIC-AMBIENT-PAID/);
      assert.deepEqual(inferenceCalls(), [['POST', 'https://api.x.ai', '/v1/responses']]);
      agent.assertNoPendingInterceptors();
    });
    for (const status of [401, 403, 429]) await t.test(`Grok inference HTTP ${status} is sanitized without retry or paid fallback`, async () => {
      agent.clearCallHistory();
      agent.get('https://api.x.ai').intercept({ method: 'POST', path: '/v1/responses',
        headers: { authorization: `Bearer ${accessFor('xai')}` } })
        .reply(status, { error: { message: 'SYNTHETIC-SECRET SYNTHETIC-CALLER-PAID upstream diagnostic' } },
          { headers: { 'content-type': 'application/json' } });
      assert.deepEqual(await runtime.settings({ action: 'test', provider: 'xai', model: vendors[2].model, viewScope: await runtime.panelScope('xai') }, 400), {
        error: 'TEST_FAILED', message: 'The subscription operation did not complete. Check authorization and retry.',
      });
      assert.deepEqual(calls(), [['POST', 'https://api.x.ai', '/v1/responses']]);
      agent.assertNoPendingInterceptors();
    });
    // medium/regression — only the settings click binds grant A before adapter entry. B lists
    // the very same model, so rechecking the catalog alone would bill the wrong account.
    await t.test('a confirmed settings test cannot follow a replacement grant into the adapter', async t => {
      agent.clearCallHistory();
      const vendor = vendors[2], access = accessFor(vendor.id, '-B');
      metadata(vendor.id);
      const isolated = await mount({ ids: [vendor.id] });
      t.after(() => isolated.unload());
      const card = (await isolated.settings()).providers.find(p => p.id === vendor.id);
      metadata(vendor.id, { access }); // B also lists the requested model; a catalog allowlist alone is insufficient.
      const { stream } = isolated.llm;
      let switched = false;
      t.mock.method(isolated.llm, 'stream', request => {
        switched = true;
        const record = isolated.records.get(recordKeyOf(vendor.id));
        isolated.records.set(recordKeyOf(vendor.id), { ...record, payload: { ...record.payload, access, refresh: 'SYNTHETIC-B' } });
        return stream(request);
      });
      const response = await isolated.settings({ action: 'test', provider: vendor.id, model: vendor.model, viewScope: card.viewScope }, 400);
      assert.equal(switched, true, 'the account changed after the panel authorized the original grant');
      assert.equal(response.error, 'ACCOUNT_CHANGED');
      assert.deepEqual(inferenceCalls(), [], 'no inference request for either account');
      const replacement = (await isolated.settings()).providers.find(p => p.id === vendor.id);
      assert.notEqual(replacement.viewScope, card.viewScope);
      assert.ok(replacement.models.some(m => m.id === vendor.model));
    });
    // medium/regression — a Codex answer was truncated; the host's retry then lost the catalog.
    // Drive the agent loop's two attempts through the shipped adapter. MockAgent supplies every byte.
    await t.test('a truncated Codex answer can finish on the host retry after the catalog reconnects', async t => {
      const vendor = vendors[0], options = optionsFor(vendor);
      metadata(vendor.id);
      const isolated = await mount({ ids: [vendor.id] });
      try {
        const first = await isolated.adapter.prepareCall(vendor.route, vendor.model);
        const pool = agent.get('https://chatgpt.com');
        const response = { method: 'POST', path: '/backend-api/codex/responses' };
        const truncated = responseSse('partial').trimEnd().split('\n\n').slice(0, -1).join('\n\n') + '\n\n';
        pool.intercept(response).reply(200, truncated, { headers: { 'content-type': 'text/event-stream' } });
        agent.clearCallHistory();
        const interrupted = await Array.fromAsync(first.stream(options));
        assert.ok(interrupted.some(chunk => chunk.type === 'text-delta' && chunk.text === 'partial'));
        assert.equal(interrupted.at(-1)?.reason?.failure?.code, 'TRANSPORT');

        // The original answer ran longer than the catalog TTL. The next attempt's first
        // sync loses both GETs; no user action or new inference POST is needed to revalidate.
        t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 60001 });
        pool.intercept({ method: 'GET', path: /^\/backend-api\/codex\/models\?/ })
          .replyWithError(Object.assign(new Error('synthetic connection reset'), { code: 'ECONNRESET' })).times(2);
        metadata(vendor.id);
        const retry = await isolated.adapter.prepareCall(vendor.route, vendor.model);
        assert.equal(inferenceCalls().length, 1, 'catalog recovery must not replay the interrupted POST');
        inference(vendor, []);
        await successful(retry.stream(options));
        assert.equal(inferenceCalls().length, 2, 'only the host starts the second inference');
        agent.assertNoPendingInterceptors();
      } finally { await isolated.unload(); }
    });
    agent.assertNoPendingInterceptors();
  } finally {
    for (const close of dispose.reverse()) await close();
    hooks.deregister(); undici.setGlobalDispatcher(previous);
    await agent.close();
    for (const [name, value] of environment) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
