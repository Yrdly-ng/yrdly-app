const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const sourcePath = path.resolve('src/lib/telemetry/chunk-recovery.ts');
const compiled = ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(compiledModule, compiledModule.exports);
const { installChunkLoadRecovery, isChunkLoadError } = compiledModule.exports;

function fakeWindow({ online = true, withServiceWorker = true } = {}) {
  const listeners = new Map();
  const values = new Map();
  const calls = [];
  const serviceWorker = withServiceWorker
    ? { getRegistrations: async () => [{ update: async () => { calls.push('update'); } }] }
    : undefined;
  const target = {
    navigator: { onLine: online, serviceWorker },
    sessionStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
    location: { reload: () => calls.push('reload') },
    addEventListener: (name, listener) => {
      const current = listeners.get(name) || new Set();
      current.add(listener);
      listeners.set(name, current);
    },
    removeEventListener: (name, listener) => listeners.get(name)?.delete(listener),
    dispatch: (name, event = {}) => {
      for (const listener of listeners.get(name) || []) listener(event);
    },
    listenerCount: (name) => listeners.get(name)?.size || 0,
  };
  return { target, calls };
}

async function flushPromises() {
  await new Promise((resolve) => setImmediate(resolve));
}

test('recognizes chunk and dynamic-import failures without matching ordinary network errors', () => {
  assert.equal(isChunkLoadError(new Error('Loading chunk 123 failed.')), true);
  assert.equal(isChunkLoadError('ChunkLoadError: Loading CSS chunk 42 failed.'), true);
  assert.equal(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module')), true);
  assert.equal(isChunkLoadError(new Error('Application chunk unavailable')), true);
  assert.equal(isChunkLoadError(new Error('Network request failed')), false);
});

test('refreshes the service worker and reloads once after a chunk error', async () => {
  const { target, calls } = fakeWindow();
  let reported = 0;
  const stop = installChunkLoadRecovery(target, () => { reported += 1; });

  target.dispatch('error', { error: new Error('Loading chunk 123 failed.') });
  target.dispatch('unhandledrejection', { reason: new Error('ChunkLoadError') });
  await flushPromises();

  assert.deepEqual(calls, ['update', 'reload']);
  assert.equal(reported, 1);
  stop();
});

test('waits until the browser is online before recovering', async () => {
  const { target, calls } = fakeWindow({ online: false });
  installChunkLoadRecovery(target);

  target.dispatch('error', { message: 'Loading chunk 123 failed.' });
  await flushPromises();
  assert.deepEqual(calls, []);

  target.navigator.onLine = true;
  target.dispatch('online');
  await flushPromises();
  assert.deepEqual(calls, ['update', 'reload']);
});

test('reloads even when service workers are unavailable', async () => {
  const { target, calls } = fakeWindow({ withServiceWorker: false });
  installChunkLoadRecovery(target);

  target.dispatch('error', { message: 'Failed to fetch dynamically imported module' });
  await flushPromises();
  assert.deepEqual(calls, ['reload']);
});

test('uses session storage to prevent a reload loop after remount', async () => {
  const { target, calls } = fakeWindow();
  const stopFirst = installChunkLoadRecovery(target);
  target.dispatch('error', { message: 'Loading chunk 123 failed.' });
  await flushPromises();
  stopFirst();

  const stopSecond = installChunkLoadRecovery(target);
  target.dispatch('error', { message: 'Loading chunk 456 failed.' });
  await flushPromises();

  assert.deepEqual(calls, ['update', 'reload']);
  stopSecond();
});

test('removes all listeners on cleanup', () => {
  const { target } = fakeWindow();
  const stop = installChunkLoadRecovery(target);
  assert.equal(target.listenerCount('error'), 1);
  assert.equal(target.listenerCount('unhandledrejection'), 1);
  assert.equal(target.listenerCount('online'), 1);
  stop();
  assert.equal(target.listenerCount('error'), 0);
  assert.equal(target.listenerCount('unhandledrejection'), 0);
  assert.equal(target.listenerCount('online'), 0);
});
