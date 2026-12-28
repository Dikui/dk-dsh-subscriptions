// Codex rust-v0.180.0: protocol/src/openai_models{,/reasoning_effort}.rs and
// core/src/context/world_state/persistent_mode.rs. Use only the authenticated
// catalog's own text; unlike the CLI we have no bundled fallback instructions.
import { isDeepStrictEqual } from 'node:util';

const placeholder = '{{ deadline }}';
const text = (value, maxBytes) => typeof value === 'string' && !!value.trim()
  && Buffer.byteLength(value) <= maxBytes && !/\{\{|\}\}/.test(value);
const seconds = value => Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff;

function validBudget(budget) {
  const template = budget?.deadline_template;
  return text(budget?.instructions, 8192) && seconds(budget.budget_seconds)
    && (budget.refresh_interval_seconds == null || budget.refresh_interval_seconds === 0 || seconds(budget.refresh_interval_seconds))
    && typeof template === 'string' && Buffer.byteLength(template) <= 8192 && template.includes(placeholder)
    && text(template.replaceAll(placeholder, 'UTC'), 8192);
}

export function codexPersistent(row) {
  if (row?.supported_in_api !== true || typeof row.slug !== 'string' || !row.slug.trim()
    || !Array.isArray(row.supported_reasoning_levels)
    || !row.supported_reasoning_levels.some(level => level?.effort === 'persistent')) return;
  const messages = row.model_messages;
  // Cost budgets require a separate usage protocol. Never silently discard one.
  if (!text(messages?.persistent_instructions, 65536) || messages.persistent_cost_budget != null) return;
  const config = { slug: row.slug, persistent_instructions: messages.persistent_instructions };
  const budget = messages.persistent_turn_budget;
  if (budget != null) {
    if (!validBudget(budget)) return;
    const { instructions, deadline_template, budget_seconds, refresh_interval_seconds } = budget;
    config.persistent_turn_budget = { instructions, deadline_template, budget_seconds,
      ...(refresh_interval_seconds ? { refresh_interval_seconds } : {}) };
  }
  return config;
}

function deadlineFor(config, state, now) {
  const budget = config.persistent_turn_budget;
  const interval = budget.refresh_interval_seconds;
  if (!isDeepStrictEqual(state.config, config) || (interval && now - state.renewedAt >= interval * 1000)) {
    state.config = config;
    state.renewedAt = now;
  }
  const deadline = new Date(state.renewedAt + budget.budget_seconds * 1000);
  const utc = deadline.toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
  return budget.deadline_template.replaceAll(placeholder, utc);
}

// The SSE adapter rebuilds full input, not Codex's incremental world-state log.
// Project one current budget before the turn's user message rather than appending
// a renewal referring to an earlier deadline absent from the supplied history.
export function persistentPayload(payload, config, turnState, now = Date.now()) {
  if (!Array.isArray(payload?.input)) throw new TypeError('payload.input must be an array');
  if (!Number.isFinite(now)) throw new RangeError('Invalid now');
  const { persistent_instructions: instructions, persistent_turn_budget: budget } = config;
  if (!text(instructions, 65536)) throw new TypeError('Invalid persistent instructions');
  const context = [{ role: 'developer', content: `<persistent_mode>\n${instructions}\n</persistent_mode>` }];
  if (budget != null) {
    if (!validBudget(budget)) throw new TypeError('Invalid persistent turn budget');
    const deadline = deadlineFor(config, turnState, now);
    context.push({ role: 'developer', content: `<developer_instructions>${budget.instructions}</developer_instructions>\n\n${deadline}` });
  }
  const input = [...payload.input];
  // pi-ai pins the initial effort when replay contains updates. Only a trailing
  // update belongs to this request; a matching historical update needs no repeat.
  const update = input.findLastIndex(item => item?.type === 'configuration_update' && item.reasoning?.effort != null);
  if (update !== -1 && input[update].reasoning.effort !== 'disabled') {
    if (update === input.length - 1) input[update] = { ...input[update], reasoning: { ...input[update].reasoning, effort: 'disabled' } };
    else input.push({ type: 'configuration_update', reasoning: { effort: 'disabled' } });
  }
  const user = input.findLastIndex(item => item?.role === 'user');
  input.splice(user === -1 ? input.length : user, 0, ...context);
  return { ...payload, input, reasoning: update === -1 ? { ...payload.reasoning, effort: 'disabled' } : payload.reasoning };
}
