import assert from 'node:assert/strict';
import test from 'node:test';
import { panelHarness } from './panel-harness.js';

// small/spec — user-requested per-model Speed UI. Synthetic directory/HTTP replace host; no inference.
function fixture() {
  let current = { provider: 'subscription-openai-codex', model: 'tiered-model' };
  const saved = new Map(), calls = [];
  let directoryState = { groups: [], routable: true };
  return {
    calls,
    speed: { sessionId: 'session-a', directory: { subscribe: () => () => {}, getSnapshot: () => ({ current, pending: null, ...directoryState }) }, load() {} },
    setDirectory(state) { directoryState = state; },
    setModel(provider, model) { current = { provider, model }; },
    async fetch(path, options) {
      assert.equal(path, '/api/subscriptions-lite/speed');
      assert.equal(options.method, 'POST');
      const input = JSON.parse(options.body); calls.push(input);
      const key = [input.sessionId, input.provider, input.model].join('/');
      if (input.action === 'speed-select') saved.set(key, input.tier);
      return Response.json({ sessionId: input.sessionId, provider: input.provider, model: input.model,
        selected: saved.get(key) ?? 'default', stale: false, viewScope: 'synthetic-view',
        tiers: input.model === 'tiered-model' ? [{ id: 'default', name: 'Normal' }, { id: 'priority', name: 'Fast', description: 'Increased usage' }, { id: 'ultrafast', name: 'Ultrafast', description: 'Lowest latency' }]
          : input.provider === 'subscription-xai' ? [{ id: 'default', name: 'Normal' }, { id: 'priority', name: 'Priority', description: 'Extra charges may apply. OAuth entitlement is unverified.' }]
            : [{ id: 'default', name: 'Normal' }],
      });
    },
  };
}

// small/regression — reopening a session can render Speed before the model directory is loaded.
test('Speed becomes selectable after an initially unresolved model loads', async () => {
  const server = fixture(), pending = Promise.withResolvers();
  server.setModel(undefined, undefined);
  const panel = await panelHarness({ ...server, fetch: async (path, options) => {
    await pending.promise;
    return server.fetch(path, options);
  } });
  try {
    assert.equal(panel.tree, null, 'wait for a subscription model without crashing');
    assert.equal(server.calls.length, 0, 'do not request Speed before the model is known');
    server.setModel('subscription-openai-codex', 'tiered-model'); await panel.rerender();
    assert.equal(panel.text(panel.nodes().find(node => node.props.role === 'status')), 'Loading speed…');
    pending.resolve(); await panel.flush();
    const select = panel.nodes().find(node => node.type === 'select');
    assert.ok(select, 'Speed remains available after the model directory resolves');
    assert.deepEqual(select.props.children.map(node => node.props.value), ['default', 'priority', 'ultrafast']);
    assert.equal(select.props.value, 'default');
    assert.equal(select.props.disabled, false);
  } finally { pending.resolve(); panel.dispose(); }
});

test('selecting Fast or Ultrafast saves directly without a confirmation popup', async () => {
  for (const language of ['en', 'zh']) {
    for (const tier of ['priority', 'ultrafast']) {
      const server = fixture(); let confirmations = 0;
      const panel = await panelHarness({ ...server, language, confirm: () => { confirmations++; return false; } });
      try {
        assert.equal(panel.nodes().some(node => node.type === 'label'), false, 'no visible Speed heading');
        const select = panel.nodes().find(node => node.type === 'select');
        assert.deepEqual(select.props.children.map(node => node.props.value), ['default', 'priority', 'ultrafast']);
        assert.equal(select.props.value, 'default');
        await select.props.onChange({ target: { value: tier } }); await panel.flush();
        assert.equal(confirmations, 0);
        assert.deepEqual(server.calls.filter(call => call.action === 'speed-select').map(call => call.viewScope), ['synthetic-view']);
        assert.equal(panel.nodes().find(node => node.type === 'select').props.value, tier);
      } finally { panel.dispose(); }
    }
  }
});

// small/regression — the Speed picker names the tier only; cost guidance lives in the README/settings.
test('non-default options show only the tier name without cost hints or tooltips', async () => {
  for (const language of ['en', 'zh']) {
    for (const [provider, model] of [['subscription-xai', 'grok-model'], ['subscription-openai-codex', 'tiered-model']]) {
      const server = fixture(); server.setModel(provider, model);
      const panel = await panelHarness({ ...server, language });
      try {
        const select = panel.nodes().find(node => node.type === 'select');
        assert.equal(select.props.value, 'default');
        assert.equal(select.props['aria-describedby'], undefined, 'the control no longer references a cost bubble');
        assert.equal(select.props.title, undefined, 'the control title no longer repeats tier descriptions');
        assert.equal(panel.nodes().some(node => node.props.role === 'tooltip'), false, 'no cost bubble is rendered');
        const names = provider === 'subscription-xai' ? ['Priority'] : ['Fast', 'Ultrafast'];
        assert.deepEqual(select.props.children.map(option => panel.text(option)), [language === 'en' ? 'Normal' : '正常', ...names],
          'each option is exactly the tier name');
        for (const option of select.props.children) {
          assert.equal(panel.text(option).includes('·'), false, 'no description is appended to the tier name');
          assert.doesNotMatch(panel.text(option), language === 'en' ? /extra charges/i : /额外费用/);
        }
        assert.equal(server.calls.some(call => call.action === 'speed-select'), false);
      } finally { panel.dispose(); }
    }
  }
});

// small/regression — reported missing Speed: default-only metadata must not remove the indicator.
test('default-only models retain a visible speed indicator without offering invented tiers', async () => {
  for (const [provider, model] of [
    ['subscription-openai-codex', 'default-codex-model'],
    ['subscription-kimi-coding', 'kimi-for-coding'],
  ]) {
    for (const language of ['en', 'zh']) {
      const server = fixture(); server.setModel(provider, model);
      const panel = await panelHarness({ ...server, language });
      try {
        const select = panel.nodes().find(node => node.type === 'select');
        assert.ok(select, 'default speed remains visible');
        assert.equal(panel.text(panel.nodes().find(node => node.props.className === 'sl-speed-value')), language === 'en' ? 'Normal' : '正常');
        assert.equal(select.props.disabled, true);
        assert.equal(select.props.children.length, 1);
        assert.equal(select.props['aria-describedby'], undefined, 'no cost warning when the model offers no paid tier');
        assert.equal(select.props.title, undefined, 'default-only models no longer explain themselves in the title');
        assert.equal(panel.nodes().some(node => node.props.role === 'tooltip'), false);
        assert.equal(select.props.value, 'default');
        assert.equal(panel.nodes().some(node => node.props.className === 'sl-speed-chevron'), false);
        assert.equal(panel.nodes().some(node => node.type === 'label'), false);
        assert.equal(server.calls.some(call => call.action === 'speed-select'), false);
      } finally { panel.dispose(); }
    }
  }
});

// small/spec — a stale saved tier is an error state, so its title and Normal recovery stay.
test('a stale saved speed keeps its error title and Normal recovery without cost hints', async () => {
  for (const language of ['en', 'zh']) {
    const server = fixture();
    const panel = await panelHarness({ ...server, language, fetch: async (path, options) => {
      const data = await (await server.fetch(path, options)).json();
      return Response.json({ ...data, stale: true });
    } });
    try {
      const select = panel.nodes().find(node => node.type === 'select');
      assert.equal(select.props.title, language === 'en' ? 'The saved speed is no longer supported. Select Normal before continuing.'
        : '已保存的速度不再受支持，请先选择正常档位再继续。');
      assert.equal(select.props['aria-describedby'], undefined);
      assert.equal(panel.nodes().some(node => node.props.role === 'tooltip'), false);
      const normal = panel.nodes().find(node => node.type === 'button' && panel.text(node) === (language === 'en' ? 'Normal' : '正常'));
      assert.ok(normal, 'stale state offers the Normal recovery action');
    } finally { panel.dispose(); }
  }
});

// small/regression — reported Speed flicker; a delayed synthetic save replaces HTTP/storage.
test('saving Speed shows the chosen tier without transient toolbar text', async () => {
  for (const language of ['en', 'zh']) {
    const server = fixture(), pending = Promise.withResolvers();
    const panel = await panelHarness({ ...server, language, fetch: async (path, options) => {
      if (JSON.parse(options.body).action === 'speed-select') await pending.promise;
      return server.fetch(path, options);
    } });
    let savingWork;
    try {
      savingWork = panel.nodes().find(node => node.type === 'select').props.onChange({ target: { value: 'priority' } });
      await panel.flush();
      server.setDirectory({ groups: [], routable: null }); await panel.rerender(); // directory reloading
      server.setDirectory({ groups: [{ id: 'subscription-openai-codex', models: [{ id: 'tiered-model' }] }], routable: true });
      await panel.rerender();
      assert.equal(server.calls.filter(call => call.action === 'speed-state').length, 1, 'reload must not supersede this save');
      const savingSelect = panel.nodes().find(node => node.type === 'select');
      assert.equal(savingSelect.props.value, 'priority');
      assert.equal(panel.text(panel.nodes().find(node => node.props.className === 'sl-speed-value')), 'Fast',
        'the visible tier updates immediately, not only the transparent select');
      assert.equal(panel.nodes().some(node => node.props.role === 'status'), false,
        'saving must not insert visible loading/saving text that shifts the toolbar');
      assert.equal(savingSelect.props.disabled, true, 'prevent overlapping saves');
      pending.resolve(); await savingWork; await panel.flush();
      assert.equal(panel.nodes().find(node => node.type === 'select').props.value, 'priority');
      assert.equal(panel.nodes().find(node => node.type === 'select').props.disabled, false);
    } finally { pending.resolve(); await savingWork; panel.dispose(); }
  }
});

// small/regression — optimistic Speed must not claim persistence when the synthetic HTTP save fails.
test('a failed Speed save reports an error and retry restores the persisted tier', async () => {
  const server = fixture();
  const panel = await panelHarness({ ...server, fetch: async (path, options) => {
    if (JSON.parse(options.body).action === 'speed-select') return Response.json({ error: 'SAVE_FAILED' }, { status: 500 });
    return server.fetch(path, options);
  } });
  try {
    await panel.nodes().find(node => node.type === 'select').props.onChange({ target: { value: 'priority' } });
    await panel.flush();
    assert.equal(panel.nodes().some(node => node.type === 'select'), false);
    await panel.click('Speed unavailable · retry', null);
    assert.equal(panel.nodes().find(node => node.type === 'select').props.value, 'default');
  } finally { panel.dispose(); }
});

test('a same-model catalog change during save is reconciled after the old reply arrives', async () => {
  const server = fixture(), delayed = Promise.withResolvers(); let revoked = false;
  const panel = await panelHarness({ ...server, fetch: async (path, options) => {
    const response = await server.fetch(path, options);
    if (JSON.parse(options.body).action === 'speed-select') await delayed.promise;
    else if (revoked) return Response.json({ ...await response.json(), selected: 'default', tiers: [{ id: 'default', name: 'Normal' }] });
    return response;
  } });
  try {
    const save = panel.nodes().find(node => node.type === 'select').props.onChange({ target: { value: 'priority' } });
    await panel.flush(); revoked = true;
    server.setDirectory({ groups: [], routable: true }); await panel.rerender();
    assert.equal(panel.nodes().find(node => node.type === 'select').props.value, 'priority');
    delayed.resolve(); await save; await panel.flush();
    const select = panel.nodes().find(node => node.type === 'select');
    assert.equal(select.props.value, 'default'); assert.ok(select.props.disabled);
  } finally { delayed.resolve(); panel.dispose(); }
});

test('removal and session changes discard late saves, including for the same model id', async () => {
  for (const change of ['remove', 'session']) {
    const server = fixture(), release = Promise.withResolvers(); let signal;
    const panel = await panelHarness({ ...server, fetch: async (path, options) => {
      if (JSON.parse(options.body).action === 'speed-select') { signal = options.signal; await release.promise; }
      return server.fetch(path, options);
    } });
    try {
      const save = panel.nodes().find(node => node.type === 'select').props.onChange({ target: { value: 'priority' } });
      await panel.flush();
      if (change === 'remove') server.setDirectory({ groups: [], routable: false });
      else server.speed.sessionId = 'session-b';
      await panel.rerender();
      assert.ok(signal.aborted);
      release.resolve(); await save; await panel.flush();
      const select = panel.nodes().find(node => node.type === 'select');
      if (change === 'remove') assert.equal(select, undefined);
      else assert.equal(select.props.value, 'default');
    } finally { release.resolve(); panel.dispose(); }
  }
});

test('a late save response cannot replace the newly selected model’s Speed', async () => {
  const server = fixture();
  const pending = Promise.withResolvers();
  let saving = false;
  const panel = await panelHarness({ ...server, fetch: async (path, options) => {
    if (JSON.parse(options.body).action === 'speed-select') { saving = true; await pending.promise; }
    return server.fetch(path, options); // Deliberately ignore abort to test generation protection.
  } });
  try {
    const savingWork = panel.nodes().find(node => node.type === 'select').props.onChange({ target: { value: 'priority' } });
    await panel.flush(); assert.equal(saving, true);
    server.setModel('subscription-kimi-coding', 'kimi-model'); await panel.rerender();
    pending.resolve(); await savingWork; await panel.flush();
    const select = panel.nodes().find(node => node.type === 'select');
    assert.ok(select, 'keep the default speed indicator after switching to a model with no extra tiers');
    assert.equal(select.props.value, 'default');
    assert.equal(select.props.disabled, true);
    assert.equal(panel.nodes().some(node => node.type === 'button'), false);
  } finally { pending.resolve(); panel.dispose(); }
});

// Only our routes have a Speed endpoint; offered tiers on those routes still come from the host.
test('the toolbar uses resolved tiers for owned routes and ignores other subscription plugins', async () => {
  const server = fixture(), panel = await panelHarness(server);
  try {
    server.setModel('subscription-xai', 'grok-model'); await panel.rerender();
    let select = panel.nodes().find(node => node.type === 'select');
    assert.deepEqual(select.props.children.map(node => node.props.value), ['default', 'priority']);
    await select.props.onChange({ target: { value: 'priority' } }); await panel.flush();
    assert.equal(panel.nodes().find(node => node.type === 'select').props.value, 'priority');
    const count = server.calls.length;
    server.setModel('subscription-another-vendor', 'tiered-model'); await panel.rerender();
    assert.ok(panel.tree === null, 'other plugins can own subscription-prefixed routes');
    assert.equal(server.calls.length, count, 'do not send foreign routes to our speed endpoint');
    server.setModel('subscription-kimi-coding', 'kimi-for-coding'); await panel.rerender();
    select = panel.nodes().find(node => node.type === 'select');
    assert.equal(select.props.value, 'default');
    assert.equal(select.props.disabled, true);
    assert.equal(panel.nodes().some(node => node.props.className === 'sl-speed-chevron'), false);
    assert.equal(server.calls.at(-1).action, 'speed-state');
  } finally { panel.dispose(); }
});

test('changing models never reuses another model’s Speed options or selection', async () => {
  const server = fixture(), panel = await panelHarness(server);
  try {
    await panel.nodes().find(node => node.type === 'select').props.onChange({ target: { value: 'priority' } }); await panel.flush();
    server.setModel('subscription-kimi-coding', 'kimi-model'); await panel.rerender();
    const defaultSelect = panel.nodes().find(node => node.type === 'select');
    assert.equal(defaultSelect.props.value, 'default');
    assert.equal(defaultSelect.props.children.length, 1, 'Kimi does not inherit Codex tiers');
    assert.equal(defaultSelect.props.disabled, true);
    server.setModel('subscription-openai-codex', 'tiered-model'); await panel.rerender();
    const select = panel.nodes().find(node => node.type === 'select');
    assert.equal(select.props.value, 'priority');
    server.setModel('unrelated-api-provider', 'other-model'); await panel.rerender();
    assert.equal(panel.tree, null);
  } finally { panel.dispose(); }
});

// small/spec — independent Codex Persistent switch; synthetic HTTP replaces the host.
function persistentFixture({ response = 'omit' } = {}) {
  let current = { provider: 'subscription-openai-codex', model: 'default-codex-model' };
  const saved = new Map(), calls = [];
  let directoryState = { groups: [], routable: true };
  const scope = input => [input.sessionId, input.provider, input.model].join('/');
  return {
    calls,
    speed: { sessionId: 'session-persistent', directory: { subscribe: () => () => {}, getSnapshot: () => ({ current, pending: null, ...directoryState }) }, load() {} },
    setDirectory(state) { directoryState = state; },
    setModel(provider, model) { current = { provider, model }; },
    async fetch(path, options) {
      assert.equal(path, '/api/subscriptions-lite/speed');
      const input = JSON.parse(options.body); calls.push(input);
      const key = scope(input);
      if (input.action === 'persistent-select') saved.set(key, input.enabled);
      const data = { sessionId: input.sessionId, provider: input.provider, model: input.model,
        selected: 'default', stale: false, viewScope: 'synthetic-view', tiers: [{ id: 'default', name: 'Normal' }] };
      if (response === 'boolean') data.persistent = saved.get(key) ?? false;
      return Response.json(data);
    },
  };
}

// small/spec — persistent fields missing from the reply must not invent a Persistent switch.
test('Speed hides Persistent when the host omits the optional field or returns a non-boolean', async () => {
  for (const response of ['omit', 'bad']) {
    const server = persistentFixture({ response });
    const panel = await panelHarness({ ...server, fetch: async (path, options) => {
      if (response === 'bad') return Response.json({ sessionId: 'session-persistent', provider: 'subscription-openai-codex', model: 'default-codex-model',
        selected: 'default', stale: false, viewScope: 'synthetic-view', tiers: [{ id: 'default', name: 'Normal' }], persistent: 'yes' });
      return server.fetch(path, options);
    } });
    try {
      if (response === 'bad') { assert.equal(panel.nodes().some(node => node.type === 'button'), true, 'bad shape is an error state, not a toggle'); continue; }
      assert.ok(panel.nodes().find(node => node.type === 'select'), 'Speed still renders');
      assert.equal(panel.nodes().some(node => node.props?.className === 'sl-speed-persistent'), false);
    } finally { panel.dispose(); }
  }
});

test('Persistent is shown on a default-only model, sends explicit persistent-select requests, can be turned off, and is localized', async () => {
  for (const language of ['en', 'zh']) {
    const server = persistentFixture({ response: 'boolean' });
    const panel = await panelHarness({ ...server, language, confirm: () => { throw new Error('no confirmation'); } });
    try {
      const select = panel.nodes().find(node => node.type === 'select');
      assert.equal(select.props.disabled, true, 'no speed tiers beyond Normal');
      let toggle = panel.nodes().find(node => node.props?.className === 'sl-speed-persistent');
      assert.ok(toggle, 'Persistent remains visible without extra speed tiers');
      assert.equal(toggle.props['aria-pressed'], false);
      assert.match(toggle.props.title, language === 'en' ? /overrides the normal reasoning effort/i : /覆盖常规推理强度/);
      assert.match(toggle.props.title, language === 'en' ? /next model step/i : /下一个模型步骤/);
      assert.match(toggle.props.title, language === 'en' ? /quota/i : /额度/);
      assert.equal(panel.text(toggle), language === 'en' ? 'Persistent off' : '持续模式已关');
      await toggle.props.onClick(); await panel.flush();
      assert.deepEqual(server.calls.filter(call => call.action === 'persistent-select').map(({ action, sessionId, provider, model, viewScope, enabled }) => ({ action, sessionId, provider, model, viewScope, enabled })),
        [{ action: 'persistent-select', sessionId: 'session-persistent', provider: 'subscription-openai-codex', model: 'default-codex-model', viewScope: 'synthetic-view', enabled: true }]);
      assert.equal(server.calls.lastIndexOf(server.calls.find(call => call.action === 'persistent-select')), server.calls.length - 1, 'no follow-up traffic after the toggle');
      toggle = panel.nodes().find(node => node.props?.className === 'sl-speed-persistent');
      assert.equal(toggle.props['aria-pressed'], true);
      assert.equal(toggle.props['data-state'], 'on');
      assert.equal(panel.text(toggle), language === 'en' ? 'Persistent on' : '持续模式已开');
      assert.equal(panel.nodes().find(node => node.type === 'select').props.value, 'default', 'tier selection is untouched');
      await toggle.props.onClick(); await panel.flush();
      assert.deepEqual(server.calls.filter(call => call.action === 'persistent-select').map(call => call.enabled), [true, false]);
      assert.equal(panel.nodes().find(node => node.props?.className === 'sl-speed-persistent').props['aria-pressed'], false);
      assert.equal(server.calls.some(call => call.action === 'speed-select' || call.confirmed !== undefined), false, 'no confirmation or tier save');
    } finally { panel.dispose(); }
  }
});

test('a pending directory change disables Persistent, and an UNSUPPORTED_PERSISTENT reply reports a retryable error', async () => {
  for (const language of ['en', 'zh']) {
    const server = persistentFixture({ response: 'boolean' });
    let calls = 0;
    const panel = await panelHarness({ ...server, language, fetch: async (path, options) => {
      calls++;
      if (JSON.parse(options.body).action === 'persistent-select') return Response.json({ error: 'UNSUPPORTED_PERSISTENT' }, { status: 400 });
      return server.fetch(path, options);
    } });
    try {
      const toggleOf = () => panel.nodes().find(node => node.props?.className === 'sl-speed-persistent');
      assert.equal(toggleOf().props.disabled, false);
      server.setDirectory({ groups: [], pending: 'unrelated-model' }); await panel.rerender();
      assert.equal(toggleOf().props.disabled, true, 'busy directory locks the toggle');
      server.setDirectory({ groups: [], pending: null }); await panel.rerender();
      assert.equal(toggleOf().props.disabled, false, 'unlocked once the unrelated selection settles');
      await toggleOf().props.onClick(); await panel.flush();
      assert.equal(calls - server.calls.length, 1, 'click sends exactly one request');
      const retry = panel.nodes().find(node => node.type === 'button');
      assert.ok(retry, 'the error is shown as a retry control');
      assert.equal(panel.text(retry), language === 'en' ? 'Persistent unavailable · retry' : '持续模式不可用 · 重试');
      const statesBeforeRetry = server.calls.filter(call => call.action === 'speed-state').length, beforeRetry = calls;
      await retry.props.onClick(); await panel.flush();
      assert.equal(calls - beforeRetry, 1, 'retry sends exactly one request');
      assert.equal(server.calls.filter(call => call.action === 'speed-state').length, statesBeforeRetry + 1, 'retry reloads speed-state');
      assert.equal(server.calls.some(call => call.action === 'persistent-select'), false, 'retry never replays the rejected toggle');
      assert.equal(toggleOf().props['aria-pressed'], false, 'host state restores the switch');
    } finally { panel.dispose(); }
  }
});

test('Persistent does not report success for an unconfirmed change', async () => {
  const server = persistentFixture({ response: 'boolean' });
  const panel = await panelHarness({ ...server, fetch: async (path, options) => {
    const input = JSON.parse(options.body);
    if (input.action === 'persistent-select') return server.fetch(path, { ...options, body: JSON.stringify({ ...input, action: 'speed-state' }) });
    return server.fetch(path, options);
  } });
  try {
    await panel.nodes().find(node => node.props?.className === 'sl-speed-persistent').props.onClick();
    await panel.flush();
    await panel.click('Persistent not confirmed · reload', null);
    assert.equal(panel.nodes().find(node => node.props?.className === 'sl-speed-persistent').props['aria-pressed'], false);
  } finally { panel.dispose(); }
});

test('a pending Persistent save locks the switch and is discarded on session or model change', async () => {
  for (const change of ['session', 'model']) {
    const server = persistentFixture({ response: 'boolean' });
    const pending = Promise.withResolvers();
    let signal;
    const panel = await panelHarness({ ...server, fetch: async (path, options) => {
      const input = JSON.parse(options.body);
      if (input.action === 'persistent-select') { signal = options.signal; await pending.promise; }
      return server.fetch(path, options); // deliberately ignore abort to test generation and lifetime guards
    } });
    let save;
    try {
      save = panel.nodes().find(node => node.props?.className === 'sl-speed-persistent').props.onClick();
      await panel.flush();
      const pendingToggle = panel.nodes().find(node => node.props?.className === 'sl-speed-persistent');
      assert.equal(pendingToggle.props['aria-pressed'], true, 'optimistic state shows the explicit choice');
      assert.equal(pendingToggle.props.disabled, true, 'prevent overlapping saves');
      assert.equal(panel.nodes().some(node => node.props?.role === 'status'), false, 'saving inserts no toolbar text');
      if (change === 'model') {
        server.setModel('subscription-openai-codex', 'other-codex-model');
        await panel.rerender();
        pending.resolve(); await save; await panel.flush();
        const newToggle = panel.nodes().find(node => node.props?.className === 'sl-speed-persistent');
        assert.equal(newToggle.props['aria-pressed'], false, 'the old model enable reply cannot set the new model state');
        assert.equal(panel.nodes().find(node => node.type === 'select').props.value, 'default');
      } else {
        server.speed.sessionId = 'session-other';
        await panel.rerender();
        assert.ok(signal.aborted);
        pending.resolve(); await save; await panel.flush();
        assert.equal(panel.nodes().find(node => node.props?.className === 'sl-speed-persistent').props['aria-pressed'], false, 'old enable reply is discarded');
        const states = server.calls.filter(call => call.action === 'speed-state');
        assert.equal(states.at(-1).sessionId, 'session-other', 'only the new session is reloaded');
        assert.equal(panel.nodes().find(node => node.props?.className === 'sl-speed-persistent').props.disabled, false);
      }
    } finally { pending.resolve(); await save; panel.dispose(); }
  }
});

test('a directory revision during a Persistent save triggers one reconciliation reload', async () => {
  const server = persistentFixture({ response: 'boolean' });
  const pending = Promise.withResolvers();
  const panel = await panelHarness({ ...server, fetch: async (path, options) => {
    if (JSON.parse(options.body).action === 'persistent-select') await pending.promise;
    return server.fetch(path, options);
  } });
  let save;
  try {
    save = panel.nodes().find(node => node.props?.className === 'sl-speed-persistent').props.onClick();
    await panel.flush();
    server.setDirectory({ groups: [{ id: 'subscription-openai-codex', models: [{ id: 'default-codex-model' }] }], routable: true });
    await panel.rerender();
    assert.equal(server.calls.filter(call => call.action === 'speed-state').length, 1, 'reload does not supersede the save');
    pending.resolve(); await save; await panel.flush();
    assert.equal(server.calls.at(-1).action, 'speed-state', 'stale group snapshot is reloaded after the reply');
    assert.equal(panel.nodes().find(node => node.props?.className === 'sl-speed-persistent').props['aria-pressed'], true);
  } finally { pending.resolve(); await save; panel.dispose(); }
});
