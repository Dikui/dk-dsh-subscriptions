import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createSpeedHost } from '../speed-host.js';

const require = createRequire(import.meta.url);
let adapterUrl;
try { adapterUrl = pathToFileURL(createRequire(require.resolve(process.env.DSH_TEST_UNDICI ?? 'undici')).resolve('@deepseek-ai/dsh-llm-pi-ai')); }
catch (error) { if (process.env.DSH_TEST_UNDICI) throw error; }

// Real JSON medium + domain: open a persisted v1 sidecar, write, then reopen.
// Uses only synthetic scopes and an empty temp directory, no transport or credentials.
test('Speed preserves old sidecar choices and remembers each account/provider/model independently', {
  skip: !adapterUrl ? 'Set DSH_TEST_UNDICI to the desktop runtime.' : false,
}, async t => {
  const hostRequire = createRequire(adapterUrl);
  const shipped = name => import(pathToFileURL(hostRequire.resolve('@deepseek-ai/' + name)).href);
  const [{ Context }, { JsonStorageBackend }, { DomainFacility }] = await Promise.all([
    shipped('cordis'), shipped('dsh-storage-json'), shipped('dsh-storage-domain'),
  ]);
  const root = await mkdtemp(join(tmpdir(), 'dsh-synthetic-speed-'));
  const backend = new JsonStorageBackend(root), scope = new Context();
  const facility = new DomainFacility(scope.extend({ storage: { backend: { get: () => backend } } }), { backend: 'json', routes: {} });
  t.after(async () => {
    await facility.closeAll(); await backend.close(); await scope.fiber.dispose();
    await rm(root, { recursive: true, force: true });
  });
  const v1 = await backend.kv.open({ name: 'dk_subscription_speed', version: 1, tables: ['sessions'], layout: 'per-record', hasGlobal: false });
  const provider = 'subscription-xai', key = s => createHash('sha256').update(s).digest('hex');
  const legacy = `dk-dsh-subscriptions:speed-last:${provider}`;
  const choices = [{ provider, model: 'one', account: 'a', tier: 'fast' }];
  await v1.putRecord('sessions', key(legacy), { sessionId: legacy, choices });
  await v1.putRecord('sessions', key('old'), { sessionId: 'old', choices: [{ ...choices[0], tier: 'flex' }] });
  await v1.close();
  let account = 'a', selection = { provider, model: 'one' };
  const ctx = { storageDomain: facility, agents: { get: () => ({ model: { current: () => selection } }) },
    effect() {}, on() {}, connection: { fetch: { register() {} } } };
  const mount = () => createSpeedHost(ctx, { adapterUrl, isConversation: () => true,
    modelFor: async (provider, id) => ({ provider, id, speedAccount: account, persistent: { persistent_instructions: 'Synthetic' }, speed: { tiers: [
      { id: 'priority', aliases: ['fast'] }, { id: 'flex' },
    ] } }) });
  let host = await mount();
  const input = sessionId => ({ sessionId, ...selection });
  const state = id => host.state(input(id));
  const select = async (id, tier) => host.select({ ...input(id), tier, confirmed: true, viewScope: (await state(id)).viewScope });
  const first = await state('fresh');
  assert.equal(first.selected, 'priority', 'old last row supports canonical aliases');
  assert.equal((await state('old')).selected, 'flex', 'old session intent wins over old last');
  selection = { provider, model: 'two' };
  assert.equal((await state('old')).selected, 'default');
  await select('old', 'flex');
  selection = { provider, model: 'one' }; account = 'b';
  assert.equal((await state('old')).selected, 'default');
  await assert.rejects(host.select({ ...input('fresh'), tier: 'priority', confirmed: true, viewScope: first.viewScope }), { code: 'SPEED_MODEL_CHANGED' });
  await select('old', 'flex');
  account = 'a';
  await facility.closeAll(); host = await mount();
  assert.equal((await state('new-a')).selected, 'priority', 'other models and accounts do not clobber the old last');
  assert.equal((await state('old')).selected, 'flex', 'account A session row survives B edits');
  await assert.rejects(host.select({ ...input('fresh'), tier: 'priority', confirmed: true, viewScope: first.viewScope }), { code: 'SPEED_MODEL_CHANGED' });
  await select('old', 'default');
  assert.equal((await state('new-a2')).selected, 'default', 'a new tuple-specific Normal takes precedence over old last');
  selection = { provider, model: 'two' };
  assert.equal((await state('new-a2')).selected, 'flex', 'same account / different model has its own last');
  selection = { provider: 'subscription-openai-codex', model: 'two' };
  assert.equal((await state('new-a2')).selected, 'default', 'same model ID on another provider is separate');
  // small/regression — on rollback the v2 reader must not replace explicit Normal with another session's Fast.
  await select('normal', 'default');
  await select('fast', 'priority');
  await host.beginStep('normal', { ...selection, reasoningEffort: 'persistent' }, undefined, 1);
  const active = await host.captureRequest({ ...input('normal'), reasoningEffort: 'persistent' }, {
    provider: selection.provider, id: selection.model, speedAccount: account, persistent: { persistent_instructions: 'Synthetic' },
    speed: { tiers: [{ id: 'priority' }] },
  });
  assert.equal(active.tier, 'default');
  assert.ok(active.turnState);
  await facility.closeAll();
  const v2 = await backend.kv.open({ name: 'dk_subscription_speed', version: 2, compatibleVersions: [1],
    tables: ['sessions', 'recent'], layout: 'per-record', hasGlobal: false });
  try {
    const { tables } = await v2.loadAll();
    assert.deepEqual(tables.sessions[key('normal')]?.choices, [{ ...selection, account: 'a', tier: 'default' }]);
    assert.equal(tables.recent[key(JSON.stringify([selection.provider, selection.model, 'a']))]?.tier, 'priority');
  } finally { await v2.close(); }
  host = await mount();
  assert.equal((await state('normal')).persistent, undefined);
  assert.equal((await state('normal')).selected, 'default');
  await select('new-a2', 'priority');
  await facility.closeAll(); host = await mount();
  assert.equal((await state('new-a2')).selected, 'priority', 'an explicit choice survives a reload');
  assert.equal((await state('another')).selected, 'priority');
  assert.equal((await state('another')).persistent, undefined, 'Speed never carries an effort');
  account = 'b';
  assert.equal((await state('new-a2')).selected, 'default');
  selection = { provider, model: 'one' };
  assert.equal((await state('new-b')).selected, 'flex', 'account B retains its own choice');
});
