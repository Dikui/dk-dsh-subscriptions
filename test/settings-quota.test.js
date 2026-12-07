// small/spec — Settings → Models shows subscription quota independently of account management.
// Synthetic quota HTTP only: an inference request or a broad status read fails the fixture.
import assert from 'node:assert/strict';
import test from 'node:test';
import { panelHarness } from './panel-harness.js';

const ready = usedPercent => ({ source: 'account', state: 'ready', error: null, updatedAt: Date.UTC(2026, 11, 7), stale: false,
  windows: [{ id: 'limit_5h', usedPercent, resetsAt: Date.UTC(2026, 11, 8), windowSeconds: 18000 }] });
const failed = { source: 'account', state: 'error', error: 'QUOTA_INVALID', updatedAt: null, stale: false, windows: [] };
const missing = { source: 'account', state: 'unloaded', error: null, updatedAt: null, stale: false, windows: [] };
const unsupported = { ...missing, source: 'none', state: 'unsupported' };
const reply = value => ({ ok: true, json: async () => value });

function fixture() {
  const quotas = { 'openai-codex': ready(22), 'kimi-coding': failed, xai: unsupported, 'opencode-go': ready(44) };
  const calls = [];
  return { quotas, calls, async fetch(path, options) {
    assert.equal(path, '/api/subscriptions-lite');
    assert.equal(options.method, 'POST');
    const { action, provider } = JSON.parse(options.body);
    calls.push({ action, provider });
    assert.ok(['quota-state', 'quota'].includes(action));
    if (action === 'quota') {
      assert.notEqual(provider, 'xai');
      if (provider === 'kimi-coding') quotas[provider] = ready(60);
      return reply({ ok: true });
    }
    return reply({ provider, configured: quotas[provider] !== missing, quota: quotas[provider] });
  } };
}

const bars = panel => panel.nodes().filter(node => node.props.role === 'progressbar').map(node => node.props['aria-valuenow']);

test('Models settings shows real quota and a retryable unavailable state without invented percentages', async () => {
  for (const language of ['en', 'zh']) {
    const f = fixture();
    const panel = await panelHarness({ ...f, quota: 'settings', language });
    try {
      assert.match(panel.text(), language === 'zh' ? /订阅额度/ : /Subscription quota/);
      assert.match(panel.text(), /OpenAI · ChatGPT/);
      assert.match(panel.text(), /OpenCode Go/);
      assert.match(panel.text(), language === 'zh' ? /Kimi Code额度不可用/ : /Kimi CodeQuota unavailable/);
      assert.doesNotMatch(panel.text(), /Grok/);
      assert.deepEqual(bars(panel), [78, 56]);
      assert.match(panel.text(), language === 'zh' ? /重置:/ : /Resets:/);
      await panel.click(language === 'zh' ? '刷新额度 · 不发送推理请求' : 'Refresh quota · no inference request', null);
      assert.deepEqual(bars(panel), [78, 40, 56]);
      assert.deepEqual(f.calls.filter(call => call.action === 'quota').map(call => call.provider), ['openai-codex', 'kimi-coding', 'opencode-go']);
    } finally { panel.dispose(); }
  }
});

test('credential changes clear old percentages and supersede an in-flight Settings refresh', async () => {
  const f = fixture(), old = Promise.withResolvers(), next = Promise.withResolvers();
  let phase = 'initial';
  const panel = await panelHarness({ quota: 'settings', fetch: async (path, options) => {
    const current = phase;
    const body = JSON.parse(options.body);
    const response = await f.fetch(path, options);
    if (body.provider === 'openai-codex' && body.action === 'quota-state') {
      if (current === 'old') await old.promise;
      if (current === 'next') await next.promise;
    }
    return response;
  } });
  try {
    assert.deepEqual(bars(panel), [78, 56]);
    phase = 'old';
    const pending = panel.button('Refresh quota · no inference request', null).props.onClick();
    await panel.flush();
    phase = 'next';
    f.quotas['openai-codex'] = missing;
    panel.emitCredentialEvent('record', 'llm-pi-ai/openai-codex');
    await panel.flush();
    assert.match(panel.text(), /Loading quota/);
    assert.deepEqual(bars(panel), []);
    old.resolve(); await pending; await panel.flush();
    assert.deepEqual(bars(panel), [], 'a response for the old credential must not bring back its percentage');
    next.resolve(); await panel.flush();
    assert.doesNotMatch(panel.text(), /OpenAI · ChatGPT/);
    assert.deepEqual(bars(panel), [40, 56]);
  } finally { old.resolve(); next.resolve(); panel.dispose(); }
});

test('Models settings only prompts for an OpenCode Go key when that quota source is enabled', async () => {
  for (const enabled of [true, false]) {
    const f = fixture();
    f.quotas['opencode-go'] = enabled ? missing : { ...unsupported };
    const panel = await panelHarness({ ...f, quota: 'settings' });
    try {
      assert.equal(panel.text().includes('Configure an OpenCode Go API key reference'), enabled);
      assert.equal(panel.text().includes('OpenCode Go'), enabled);
      assert.deepEqual(bars(panel), [78]);
    } finally { panel.dispose(); }
  }
});
