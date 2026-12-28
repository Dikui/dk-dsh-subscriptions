import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexPersistent, persistentPayload } from '../persistent.js';

const INSTRUCTIONS = '## synthetic\n\nUse only synthetic instructions.';
const BUDGET_INSTRUCTIONS = '## budget\n\nCheck the result before finishing.';
const model = (overrides = {}) => ({
  slug: 'synthetic-persistent',
  supported_in_api: true,
  supported_reasoning_levels: [{ effort: 'low' }, { effort: 'persistent' }],
  model_messages: {
    persistent_instructions: INSTRUCTIONS,
    persistent_turn_budget: {
      instructions: BUDGET_INSTRUCTIONS,
      deadline_template: 'The task deadline is {{ deadline }}.',
      budget_seconds: 3600,
      refresh_interval_seconds: 900,
    },
  },
  ...overrides,
});
const config = (overrides = {}) => ({
  slug: 'synthetic-persistent',
  persistent_instructions: INSTRUCTIONS,
  persistent_turn_budget: {
    instructions: BUDGET_INSTRUCTIONS,
    deadline_template: 'The task deadline is {{ deadline }}.',
    budget_seconds: 60,
    refresh_interval_seconds: 20,
  },
  ...overrides,
});
const payload = () => ({
  model: 'synthetic-persistent',
  input: [{ role: 'user', content: 'old input' }],
  reasoning: { summary: 'auto', effort: 'high' },
  metadata: { trace: 'keep' },
});

test('codexPersistent copies only declared, sanitized catalog metadata', () => {
  const row = model();
  const result = codexPersistent(row);
  assert.deepEqual(result, {
    slug: 'synthetic-persistent',
    persistent_instructions: INSTRUCTIONS,
    persistent_turn_budget: {
      instructions: BUDGET_INSTRUCTIONS,
      deadline_template: 'The task deadline is {{ deadline }}.',
      budget_seconds: 3600,
      refresh_interval_seconds: 900,
    },
  });
  assert.notEqual(result, row);
  assert.notEqual(result.persistent_turn_budget, row.model_messages.persistent_turn_budget);

  row.model_messages.persistent_turn_budget.budget_seconds = 1;
  row.model_messages.persistent_instructions = 'mutated';
  assert.equal(result.persistent_turn_budget.budget_seconds, 3600);
  assert.equal(result.persistent_instructions, INSTRUCTIONS);
});

test('codexPersistent rejects rows without an API-visible persistent declaration or instructions', () => {
  assert.equal(codexPersistent(undefined), undefined);
  assert.equal(codexPersistent({}), undefined);
  assert.equal(codexPersistent(model({ supported_in_api: false })), undefined);
  assert.equal(codexPersistent(model({ supported_reasoning_levels: [{ effort: 'high' }] })), undefined);
  assert.equal(codexPersistent(model({ model_messages: {} })), undefined);
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: null } })), undefined);
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: '   ' } })), undefined);
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: 42 } })), undefined);
  assert.equal(codexPersistent(model({ slug: '' })), undefined);
});

test('codexPersistent rejects unsafe instruction templates and invalid budget declarations', () => {
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: 'x{{ other }}' } })), undefined);
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: 'x'.repeat(64 * 1024 + 1) } })), undefined);
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: INSTRUCTIONS, persistent_turn_budget: { instructions: BUDGET_INSTRUCTIONS, deadline_template: 'No placeholder', budget_seconds: 60 } } })), undefined);
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: INSTRUCTIONS, persistent_turn_budget: { instructions: BUDGET_INSTRUCTIONS, deadline_template: 'Deadline {{ deadline }} {{ other }}', budget_seconds: 60 } } })), undefined);
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: INSTRUCTIONS, persistent_turn_budget: { instructions: BUDGET_INSTRUCTIONS, deadline_template: 'Deadline {{ deadline }}', budget_seconds: 0 } } })), undefined);
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: INSTRUCTIONS, persistent_turn_budget: { instructions: BUDGET_INSTRUCTIONS, deadline_template: 'Deadline {{ deadline }}', budget_seconds: -1 } } })), undefined);
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: INSTRUCTIONS, persistent_turn_budget: { instructions: BUDGET_INSTRUCTIONS, deadline_template: 'Deadline {{ deadline }}', budget_seconds: 0xffffffff + 1 } } })), undefined);
  assert.equal(codexPersistent(model({ model_messages: { persistent_instructions: INSTRUCTIONS, persistent_cost_budget: { initial_budget: 1 } } })), undefined);
});

test('budget is optional; missing, null, and zero refresh all remain valid', () => {
  const noBudget = model({ model_messages: { persistent_instructions: INSTRUCTIONS } });
  assert.deepEqual(codexPersistent(noBudget), { slug: 'synthetic-persistent', persistent_instructions: INSTRUCTIONS });

  const nullBudget = model({ model_messages: { persistent_instructions: INSTRUCTIONS, persistent_turn_budget: null } });
  assert.deepEqual(codexPersistent(nullBudget), { slug: 'synthetic-persistent', persistent_instructions: INSTRUCTIONS });

  const zeroRefresh = model({ model_messages: { persistent_instructions: INSTRUCTIONS, persistent_turn_budget: {
    instructions: BUDGET_INSTRUCTIONS,
    deadline_template: 'Deadline {{ deadline }}.',
    budget_seconds: 60,
    refresh_interval_seconds: 0,
  } } });
  const normalized = codexPersistent(zeroRefresh);
  assert.equal(normalized.persistent_turn_budget.budget_seconds, 60);
  assert.equal('refresh_interval_seconds' in normalized.persistent_turn_budget, false);

  const state = {};
  const first = persistentPayload(payload(), normalized, state, 1_000);
  assert.deepEqual(persistentPayload(payload(), normalized, state, 1_000_000_000), first);
});

test('Persistent places developer context before the user and preserves the original request', () => {
  const original = payload();
  original.reasoning.extra = 'keep';
  const turnState = {};
  const out = persistentPayload(original, config(), turnState, 0);

  assert.equal(original.input.length, 1);
  assert.equal(original.reasoning.effort, 'high');
  assert.deepEqual(out.metadata, { trace: 'keep' });
  assert.equal(out.model, 'synthetic-persistent');
  assert.deepEqual(out.reasoning, { summary: 'auto', effort: 'disabled', extra: 'keep' });
  assert.equal(out.input.length, 3);
  assert.deepEqual(out.input[2], { role: 'user', content: 'old input' });
  assert.equal(out.input[0].content, `<persistent_mode>\n${INSTRUCTIONS}\n</persistent_mode>`);
  assert.equal(out.input[1].content, `<developer_instructions>${BUDGET_INSTRUCTIONS}</developer_instructions>\n\nThe task deadline is 1970-01-01 00:01:00 UTC.`);
  const retry = persistentPayload({ ...payload(), reasoning: { summary: 'auto', effort: 'high', extra: 'keep' } }, config(), turnState, 0);
  assert.deepEqual(out, retry);
});

test('a pi-ai configuration update cannot override the selected effort or change prior history', () => {
  const original = payload();
  const update = effort => ({ type: 'configuration_update', reasoning: { effort, summary: 'auto' } });
  original.input.unshift(update('low'), { role: 'assistant', content: 'prior' });
  original.input.push(update('high')); // pi-ai emits the current update after the user.
  const out = persistentPayload(original, config(), {}, 0);
  assert.equal(out.reasoning.effort, 'high', 'pinned initial effort is historical');
  assert.deepEqual(out.input.filter(item => item.type === 'configuration_update'), [update('low'), update('disabled')]);
  assert.deepEqual(original.input.at(-1), update('high'));
  const historical = payload();
  historical.input.unshift(update('low'), { role: 'assistant', content: 'prior' }, update('high'));
  const replay = persistentPayload(historical, config(), {}, 0);
  assert.deepEqual(replay.input.slice(0, 3), historical.input.slice(0, 3));
  assert.deepEqual(replay.input.at(-1), { type: 'configuration_update', reasoning: { effort: 'disabled' } });
});

test('turn state reuses the deadline during a turn and renews only at the configured interval', () => {
  const state = {};
  const first = persistentPayload(payload(), config(), state, 10_000);
  assert.match(first.input[1].content, /00:01:10 UTC/);
  const second = persistentPayload(payload(), config(), state, 29_999);
  assert.deepEqual(second.input, first.input);
  const renewed = persistentPayload(payload(), config(), state, 30_000);
  assert.equal(renewed.input[1].content, `<developer_instructions>${BUDGET_INSTRUCTIONS}</developer_instructions>\n\nThe task deadline is 1970-01-01 00:01:30 UTC.`);
  assert.match(persistentPayload(payload(), config(), state, 50_000).input[1].content, /00:01:50 UTC/);
});

test('state is isolated by model and instructions and no-budget requests do not need state', () => {
  const state = {};
  const first = persistentPayload(payload(), config(), state, 0);
  const other = config({ slug: 'other-model', persistent_turn_budget: { ...config().persistent_turn_budget, budget_seconds: 10, refresh_interval_seconds: 0 } });
  const second = persistentPayload(payload(), other, state, 500);
  assert.match(first.input[1].content, /00:01:00 UTC/);
  assert.match(second.input[1].content, /00:00:10 UTC/);

  const noBudget = config({ persistent_turn_budget: null });
  const result = persistentPayload(payload(), noBudget, state, 0);
  assert.equal(result.input.length, 2);
  assert.equal(result.reasoning.effort, 'disabled');
});

test('invalid configs and timestamps are rejected before modifying state', () => {
  const state = {};
  assert.throws(() => persistentPayload(payload(), {}, state, 0), /persistent instructions|slug/);
  assert.throws(() => persistentPayload(payload(), config({ persistent_turn_budget: { ...config().persistent_turn_budget, budget_seconds: 0 } }), state, 0), /turn budget/);
  assert.throws(() => persistentPayload(payload(), config(), state, NaN), /now/);
  assert.throws(() => persistentPayload({ input: null }, config(), state, 0), /payload\.input/);
  assert.equal(Object.keys(state).length, 0);
});
