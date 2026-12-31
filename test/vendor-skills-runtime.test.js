import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { registerVendorSkills, kimiDatasourceInstructions, grokXSearchInstructions } from '../vendor-skills.js';
import { vendorSkillHost } from './vendor-skill-host.js';

const require = createRequire(import.meta.url);
let adapterEntry;
try {
  const selected = require.resolve(process.env.DSH_TEST_UNDICI ?? 'undici');
  adapterEntry = createRequire(selected).resolve('@deepseek-ai/dsh-llm-pi-ai');
} catch (error) { if (process.env.DSH_TEST_UNDICI) throw error; }

// small/spec — both vendor capabilities are opt-in, per-Agent and paid only on explicit execution.
// Only session/agent identities and the vendor boundary are synthetic; no credentials, network or profile.
test('vendor tools and billing instructions activate independently for each Agent', {
  skip: !adapterEntry ? 'Set DSH_TEST_UNDICI to the desktop runtime.' : false,
}, async t => {
  const host = await vendorSkillHost(createRequire(adapterEntry));
  t.after(host.close);
  if (!host.supportsOnDemand) return t.skip('host has no Agent-scoped tool inclusion; vendor entries stay disabled');
  const never = () => assert.fail('Activating tools must not touch the vendor or attachments');
  let status;
  const plugin = await host.ctx.plugin({ async apply(ctx) {
    status = await registerVendorSkills(ctx, { kimiDatasource: true, grokXSearch: true, version: 'test',
      getAuth: never, fetchTool: never, attachments: never });
  } });
  assert.deepEqual(status, { kimiDatasource: { enabled: true, reason: null }, grokXSearch: { enabled: true, reason: null } });

  const agent = host.sessionAgent('owner'), other = host.sessionAgent('other');
  const view = (who, name) => host.tools.get(name, who);
  const names = who => host.tools.getAll(who).map(tool => tool.name).sort();
  assert.equal(await host.prompt(agent), '');

  // The unscoped directory lists every registered tool; only the entries reach Agents.
  assert.deepEqual(host.tools.getAll().map(tool => tool.name).sort(), [
    'grok_x_search', 'kimi_call_data_source_tool', 'kimi_get_data_source_desc', 'open_grok_search', 'open_kimi_datasource',
  ]);
  assert.deepEqual(names(agent), ['open_grok_search', 'open_kimi_datasource']);
  assert.deepEqual(names(other), ['open_grok_search', 'open_kimi_datasource']);
  for (const business of ['kimi_get_data_source_desc', 'kimi_call_data_source_tool', 'grok_x_search']) {
    assert.equal(view(agent, business), undefined, `${business} is not admitted before activation`);
    assert.equal(view(other, business), undefined, `${business} is not admitted before activation`);
  }

  const kimi = await host.ctx.skills.get('kimi-datasource'), grok = await host.ctx.skills.get('grok-x-search');
  assert.equal(kimi.invocation.modelInvocable, false);
  assert.equal(kimi.invocation.userInvocable, true);
  assert.match(kimi.content, /open_kimi_datasource/);
  assert.match(kimi.content, /Kimi Code quota|ExtraUsage/);
  assert.equal(grok.invocation.modelInvocable, false);
  assert.equal(grok.invocation.userInvocable, true);
  assert.match(grok.content, /open_grok_search/);
  assert.match(grok.content, /X Search 费用/);
  assert.match(kimiDatasourceInstructions, /obtain the user's explicit authorization/);
  assert.match(grokXSearchInstructions, /OAuth does not guarantee subscription-only billing/);

  const exec = (who, signal = new AbortController().signal) => ({ agent: who, signal });
  const openKimi = view(agent, 'open_kimi_datasource');
  assert.ok(openKimi);

  const first = await openKimi.execute({}, exec(agent));
  assert.equal(first, 'open_kimi_datasource: enabled');
  assert.ok(view(agent, 'kimi_get_data_source_desc') !== undefined, 'business tools are visible to the activating agent');
  assert.equal(view(other, 'kimi_get_data_source_desc'), undefined, 'other agents stay isolated');
  assert.equal(view(agent, 'grok_x_search'), undefined, 'the other vendor entry stays closed');

  const repeat = await openKimi.execute({}, exec(agent));
  assert.equal(repeat, 'open_kimi_datasource: enabled', 'activation is repeatable');
  assert.equal(names(agent).length, 4, 'repeating activation adds no tool entries');
  assert.equal(await host.prompt(agent), kimiDatasourceInstructions);
  assert.equal(await host.prompt(other), '');

  const openGrok = view(other, 'open_grok_search');
  assert.ok(openGrok);
  assert.equal(await openGrok.execute({}, exec(other)), 'open_grok_search: enabled');
  assert.equal(await host.prompt(other), grokXSearchInstructions);
  assert.ok(view(other, 'grok_x_search') !== undefined);
  assert.ok(view(agent, 'kimi_get_data_source_desc') !== undefined);
  assert.equal(view(agent, 'grok_x_search'), undefined, 'agents activate independently');

  await assert.rejects(openKimi.execute({}, { signal: new AbortController().signal }), /Agent required/);

  host.ctx.emit('agent/disposed', { agent });
  assert.equal(view(agent, 'kimi_get_data_source_desc'), undefined);
  assert.ok(view(other, 'grok_x_search') !== undefined, 'other agents keep their activation');
  const reopened = host.sessionAgent('owner');
  assert.equal(view(reopened, 'kimi_get_data_source_desc'), undefined, 'a new Agent starts closed');
  assert.ok(view(reopened, 'open_kimi_datasource') !== undefined);

  await plugin.dispose();
  assert.equal(status.kimiDatasource.enabled, false);
  assert.equal(status.grokXSearch.enabled, false);
  assert.equal(host.tools.getAll().some(tool => tool.name.startsWith('open_')), false, 'unloading removes the entries');
  assert.equal(host.tools.getAll().some(tool => tool.name === 'kimi_get_data_source_desc'), false,
    'unloading removes the business tools');
});
