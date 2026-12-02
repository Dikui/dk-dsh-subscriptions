import assert from 'node:assert/strict';
import test from 'node:test';
import { accountModelSources } from '../model-sources.js';
import { accountQuotaSources } from '../quota-sources.js';

// small/regression — transient local TLS failures during model discovery. Synthetic OAuth
// and an injected fetch replace the credential store and the vendor; no real requests.
const credential = { type: 'oauth', access: 'example' };
const emptyCatalog = () => Response.json({ data: [] });
const connectionFailure = code => new TypeError('fetch failed', { cause: Object.assign(new Error('transport'), { code }) });
function fixture(fetchCatalog, factory = accountModelSources.get('kimi-coding'), readCredential = async () => credential) {
  const calls = [];
  const source = factory({ baseModels: [], readCredential,
    fetchCatalog: (url, options) => { calls.push({ url, options }); return fetchCatalog(url, options, calls.length); } });
  return { calls, async load(signal = new AbortController().signal) {
    return source.loadModels({ identity: await source.readIdentity(signal), signal });
  } };
}

test('a temporary connect timeout retries the same catalog GET through the injected transport', async () => {
  const f = fixture(async (_url, _options, n) => {
    if (n === 1) throw connectionFailure('UND_ERR_CONNECT_TIMEOUT');
    return emptyCatalog();
  });
  assert.deepEqual(await f.load(), []);
  assert.equal(f.calls.length, 2);
  const [first, retry] = f.calls;
  assert.equal(first.url, retry.url);
  assert.equal(retry.options.method, 'GET');
  assert.equal(retry.options.redirect, 'error');
  assert.deepEqual(retry.options.headers, first.options.headers);
  assert.equal(retry.options.dispatcher, undefined);
});

test('xAI shares one retry across both catalog GETs and reports sustained connectivity failure', async () => {
  const f = fixture(async (url, _options, n) => {
    if (url.endsWith('/models') && n === 2) return emptyCatalog();
    throw connectionFailure('ECONNRESET');
  }, accountModelSources.get('xai'));
  await assert.rejects(f.load(), { code: 'MODEL_CATALOG_NETWORK', message: 'MODEL_CATALOG_NETWORK' });
  assert.deepEqual(f.calls.map(({ url }) => new URL(url).pathname), ['/v1/models', '/v1/models', '/v1/language-models']);
});

test('HTTP status wins over rejected or stalled response cleanup', { timeout: 2000 }, async () => {
  for (const [status, code] of [[401, 'DENIED'], [403, 'DENIED'], [429, 'RATE_LIMIT'], [408, 'FAILED'], [504, 'FAILED']]) {
    let cancelled = false;
    const f = fixture(async () => new Response(new ReadableStream({
      cancel() { cancelled = true; if (status === 401) return new Promise(() => {}); throw connectionFailure('ECONNRESET'); },
    }), { status }));
    await assert.rejects(f.load(), { code: `MODEL_CATALOG_${code}` });
    assert.equal(cancelled, true);
    assert.equal(f.calls.length, 1);
  }
});

test('an oversized model response stays invalid even if stream cleanup fails', async () => {
  let discarded = 0;
  for (const declared of [false, true]) {
    const f = fixture(async () => new Response(new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(1048577)); },
      cancel() { discarded++; throw connectionFailure('ECONNRESET'); },
    }), { headers: declared ? { 'content-length': '1048577' } : {} }));
    await assert.rejects(f.load(), { code: 'MODEL_CATALOG_INVALID' });
    assert.equal(f.calls.length, 1);
  }
  assert.equal(discarded, 2);
});

test('certificate errors, ambiguous fetch failures and unrelated timeouts are not connection retries', async () => {
  for (const error of [connectionFailure('CERT_HAS_EXPIRED'), connectionFailure('ERR_TLS_CERT_ALTNAME_INVALID'),
    new TypeError('fetch failed'), new DOMException('upstream timeout', 'TimeoutError'),
    new AggregateError([connectionFailure('ETIMEDOUT'), connectionFailure('DEPTH_ZERO_SELF_SIGNED_CERT')])]) {
    const f = fixture(async () => { throw error; });
    await assert.rejects(f.load(), e => e === error);
    assert.equal(f.calls.length, 1);
  }
});

test('quota requests keep their original signal and never use the model retry', async () => {
  const error = connectionFailure('ETIMEDOUT'), controller = new AbortController();
  const f = fixture(async () => { throw error; }, accountQuotaSources.get('kimi-coding'));
  await assert.rejects(f.load(controller.signal), e => e === error);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].options.signal, controller.signal);
});

test('the first stalled GET is aborted while the parent still has time for recovery', async t => {
  // Control only the network clock. This fake fetch rejects on AbortSignal just like fetch;
  // an unresolved Promise that ignores cancellation would not represent the vendor transport.
  const deadline = new AbortController(), parent = new AbortController(), started = Promise.withResolvers();
  t.mock.method(AbortSignal, 'timeout', ms => { assert.ok(ms > 0 && ms < 10000); return deadline.signal; });
  const f = fixture(async (_url, { signal }, n) => {
    if (n > 1) return emptyCatalog();
    started.resolve();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  const result = f.load(parent.signal);
  await started.promise;
  deadline.abort(new DOMException('attempt timed out', 'TimeoutError'));
  assert.deepEqual(await result, []);
  assert.equal(f.calls.length, 2);
  assert.equal(parent.signal.aborted, false);
  assert.equal(f.calls[1].options.signal.aborted, false);
});

test('cancelling the shared signal during backoff prevents another GET', async () => {
  const parent = new AbortController(), reason = new Error('flight cancelled');
  const f = fixture(async () => {
    setImmediate(() => parent.abort(reason));
    throw connectionFailure('ERR_TLS_HANDSHAKE_TIMEOUT');
  });
  await assert.rejects(f.load(parent.signal), e => e === reason);
  assert.equal(f.calls.length, 1);
});

test('credential replacement before retry prevents another request with the obsolete bearer', async () => {
  let current = credential;
  const f = fixture(async () => {
    current = { ...credential, access: 'replacement' };
    throw connectionFailure('ECONNRESET');
  }, accountModelSources.get('kimi-coding'), async () => current);
  await assert.rejects(f.load(), { code: 'MODEL_CATALOG_CHANGED' });
  assert.equal(f.calls.length, 1);
});

test('parent cancellation aborts an in-progress retry without starting a third GET', async () => {
  const parent = new AbortController(), started = Promise.withResolvers(), reason = new Error('account changed');
  const f = fixture(async (_url, { signal }, n) => {
    if (n === 1) throw connectionFailure('ECONNRESET');
    started.resolve();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  const result = f.load(parent.signal);
  await started.promise;
  parent.abort(reason);
  await assert.rejects(result, e => e === reason);
  assert.equal(f.calls.length, 2);
});
