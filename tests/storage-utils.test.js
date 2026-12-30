'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('../storage-utils.js');

function createMockStorage(initial = {}, quotaLimitChars = Infinity) {
  const map = new Map(Object.entries(initial));
  const usedChars = () => {
    let total = 0;
    for (const [k, v] of map.entries()) {
      total += k.length + v.length;
    }
    return total;
  };

  return {
    get length() {
      return map.size;
    },
    key(i) {
      return Array.from(map.keys())[i] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      const next = String(v);
      const prev = map.has(k) ? k.length + map.get(k).length : 0;
      if (usedChars() - prev + k.length + next.length > quotaLimitChars) {
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(k, next);
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
}

test('buildExportPayload sorts keys and wraps in envelope', () => {
  const payload = U.buildExportPayload(
    { z: 'last', a: 'first' },
    { origin: 'https://example.github.io', userAgent: 'TestAgent', exportedAt: '2026-01-01T00:00:00.000Z' }
  );
  assert.equal(payload.format, U.FORMAT_ID);
  assert.equal(payload.version, U.FORMAT_VERSION);
  assert.equal(payload.origin, 'https://example.github.io');
  assert.equal(payload.userAgent, 'TestAgent');
  assert.equal(payload.exportedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(payload.count, 2);
  assert.deepEqual(Object.keys(payload.data), ['a', 'z']);
  assert.deepEqual(payload.data, { a: 'first', z: 'last' });
});

test('parseImportText accepts envelope format', () => {
  const raw = JSON.stringify({
    format: U.FORMAT_ID,
    version: U.FORMAT_VERSION,
    origin: 'https://kssilveira.github.io',
    exportedAt: '2026-05-01T10:00:00.000Z',
    data: { beta: '2', alpha: '1' },
  });
  const res = U.parseImportText(raw);
  assert.equal(res.ok, true);
  assert.equal(res.meta.isEnvelope, true);
  assert.equal(res.meta.origin, 'https://kssilveira.github.io');
  assert.equal(res.meta.exportedAt, '2026-05-01T10:00:00.000Z');
  assert.deepEqual(res.data, { alpha: '1', beta: '2' });
  assert.deepEqual(res.coercedKeys, []);
});

test('parseImportText treats raw flat JSON as data', () => {
  const raw = JSON.stringify({ foo: 'bar', baz: '{"nested":true}' });
  const res = U.parseImportText(raw);
  assert.equal(res.ok, true);
  assert.equal(res.meta.isEnvelope, false);
  assert.deepEqual(res.data, { baz: '{"nested":true}', foo: 'bar' });
  assert.deepEqual(res.coercedKeys, []);
});

test('parseImportText treats object with version and data but no format as raw', () => {
  const raw = JSON.stringify({ version: 1, data: { x: 1 } });
  const res = U.parseImportText(raw);
  assert.equal(res.ok, true);
  assert.equal(res.meta.isEnvelope, false);
  assert.deepEqual(res.data, { data: '{"x":1}', version: '1' });
  assert.deepEqual(res.coercedKeys, ['data', 'version']);
});

test('parseImportText coerces non-string values and tracks coercedKeys', () => {
  const raw = JSON.stringify({ count: 42, enabled: true, obj: { a: 1 }, empty: null, str: 'ok' });
  const res = U.parseImportText(raw);
  assert.equal(res.ok, true);
  assert.deepEqual(res.data, {
    count: '42',
    empty: 'null',
    enabled: 'true',
    obj: '{"a":1}',
    str: 'ok',
  });
  assert.deepEqual(res.coercedKeys, ['count', 'empty', 'enabled', 'obj']);
});

test('parseImportText rejects invalid inputs', () => {
  for (const input of ['', '   ', '{bad json', 'null', '[1,2,3]', '"hello"', '123']) {
    const res = U.parseImportText(input);
    assert.equal(res.ok, false, `Expected failure for input: ${input}`);
    assert.equal(typeof res.error, 'string');
  }
});

test('computeImportDiff handles all three modes', () => {
  const current = { keep: 'same', change: 'old', onlyOld: 'bye' };
  const incoming = { keep: 'same', change: 'new', added: 'hi' };

  const overwrite = U.computeImportDiff(current, incoming, 'merge-overwrite');
  assert.deepEqual(overwrite.added, ['added']);
  assert.deepEqual(overwrite.modified, ['change']);
  assert.deepEqual(overwrite.unchanged, ['keep']);
  assert.deepEqual(overwrite.removed, []);
  assert.deepEqual(overwrite.skippedExisting, []);
  assert.equal(overwrite.resultingCount, 4);

  const keep = U.computeImportDiff(current, incoming, 'merge-keep');
  assert.deepEqual(keep.added, ['added']);
  assert.deepEqual(keep.modified, []);
  assert.deepEqual(keep.unchanged, ['keep']);
  assert.deepEqual(keep.removed, []);
  assert.deepEqual(keep.skippedExisting, ['change']);
  assert.equal(keep.resultingCount, 4);

  const replace = U.computeImportDiff(current, incoming, 'replace');
  assert.deepEqual(replace.added, ['added']);
  assert.deepEqual(replace.modified, ['change']);
  assert.deepEqual(replace.unchanged, ['keep']);
  assert.deepEqual(replace.removed, ['onlyOld']);
  assert.deepEqual(replace.skippedExisting, []);
  assert.equal(replace.resultingCount, 3);
});

test('applyImport supports all three modes and restoreSnapshot', () => {
  const s1 = createMockStorage({ a: '1', b: '2' });
  const r1 = U.applyImport(s1, { b: '20', c: '3' }, 'merge-overwrite');
  assert.equal(r1.ok, true);
  assert.equal(r1.writtenCount, 2);
  assert.equal(r1.removedCount, 0);
  assert.deepEqual(U.snapshotStorage(s1), { a: '1', b: '20', c: '3' });

  U.restoreSnapshot(s1, r1.previous);
  assert.deepEqual(U.snapshotStorage(s1), { a: '1', b: '2' });

  const r2 = U.applyImport(s1, { b: '20', c: '3' }, 'merge-keep');
  assert.equal(r2.ok, true);
  assert.equal(r2.writtenCount, 1);
  assert.deepEqual(U.snapshotStorage(s1), { a: '1', b: '2', c: '3' });

  const r3 = U.applyImport(s1, { z: '9' }, 'replace');
  assert.equal(r3.ok, true);
  assert.equal(r3.writtenCount, 1);
  assert.equal(r3.removedCount, 3);
  assert.deepEqual(U.snapshotStorage(s1), { z: '9' });
});

test('applyImport rolls back on QuotaExceededError', () => {
  const storage = createMockStorage({ a: '1', b: '2' }, 10);
  const res = U.applyImport(storage, { a: '1', big: '123456789012345' }, 'replace');
  assert.equal(res.ok, false);
  assert.equal(res.rolledBack, true);
  assert.match(res.error, /Quota exceeded/);
  assert.deepEqual(U.snapshotStorage(storage), { a: '1', b: '2' });
});

test('byte helpers, formatBytes, tryParseJson, and makeExportFilename', () => {
  assert.equal(U.utf8ByteLength('abc'), 3);
  assert.equal(U.utf8ByteLength('é'), 2);
  assert.equal(U.utf16ByteLength('abc'), 6);
  assert.equal(U.formatBytes(0), '0 B');
  assert.equal(U.formatBytes(512), '512 B');
  assert.equal(U.formatBytes(2048), '2.00 KB');
  assert.equal(U.formatBytes(2 * 1024 * 1024), '2.00 MB');

  assert.equal(U.formatPercent(0, 100), '0.0%');
  assert.equal(U.formatPercent(50, 0), '0.0%');
  assert.equal(U.formatPercent(1, 100000), '<0.01%');
  assert.equal(U.formatPercent(25, 10000), '0.25%');
  assert.equal(U.formatPercent(2692, 10000), '26.9%');
  assert.equal(U.formatPercent(100, 100), '100.0%');

  assert.deepEqual(U.tryParseJson('{"ok":true}'), { ok: true, value: { ok: true } });
  assert.equal(U.tryParseJson('   ').ok, false);
  assert.equal(U.tryParseJson('not json').ok, false);

  const date = new Date(2026, 11, 30, 18, 5, 9);
  assert.equal(
    U.makeExportFilename('kssilveira.github.io', date),
    'localstorage-kssilveira.github.io-20261230-180509.json'
  );
  assert.equal(
    U.makeExportFilename('LOCAL HOST:8080', date),
    'localstorage-local-host-8080-20261230-180509.json'
  );
});
