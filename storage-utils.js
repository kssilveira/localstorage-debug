(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.StorageUtils = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const FORMAT_ID = 'localstorage-debug';
  const FORMAT_VERSION = 1;
  const APPROX_QUOTA_BYTES = 5 * 1024 * 1024;

  const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function sortKeys(keys) {
    return keys.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  function utf8ByteLength(str) {
    if (typeof str !== 'string') {
      return 0;
    }
    if (textEncoder) {
      return textEncoder.encode(str).length;
    }
    let bytes = 0;
    for (let i = 0; i < str.length; i += 1) {
      const code = str.charCodeAt(i);
      if (code < 0x80) {
        bytes += 1;
      } else if (code < 0x800) {
        bytes += 2;
      } else if (code >= 0xd800 && code <= 0xdbff) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i += 1;
        } else {
          bytes += 3;
        }
      } else {
        bytes += 3;
      }
    }
    return bytes;
  }

  function utf16ByteLength(str) {
    if (typeof str !== 'string') {
      return 0;
    }
    return str.length * 2;
  }

  function formatBytes(bytes) {
    const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    if (value < 1024) {
      return `${value} B`;
    }
    if (value < 1024 * 1024) {
      return `${(value / 1024).toFixed(value < 10 * 1024 ? 2 : 1)} KB`;
    }
    return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  }

  function tryParseJson(str) {
    if (typeof str !== 'string') {
      return { ok: false, error: 'Value is not a string' };
    }
    const trimmed = str.trim();
    if (trimmed === '') {
      return { ok: false, error: 'Empty string' };
    }
    try {
      return { ok: true, value: JSON.parse(str) };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  function snapshotStorage(storage) {
    const result = {};
    const keys = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key !== null) {
        keys.push(key);
      }
    }
    for (const key of sortKeys(keys)) {
      const value = storage.getItem(key);
      result[key] = value === null ? '' : String(value);
    }
    return result;
  }

  function mapTotalUtf16Bytes(dataMap) {
    let total = 0;
    for (const key of Object.keys(dataMap)) {
      total += utf16ByteLength(key) + utf16ByteLength(dataMap[key]);
    }
    return total;
  }

  function mapTotalUtf8Bytes(dataMap) {
    let total = 0;
    for (const key of Object.keys(dataMap)) {
      total += utf8ByteLength(key) + utf8ByteLength(dataMap[key]);
    }
    return total;
  }

  function buildExportPayload(dataMap, meta = {}) {
    const sortedData = {};
    const keys = sortKeys(Object.keys(dataMap || {}));
    for (const key of keys) {
      const raw = dataMap[key];
      sortedData[key] = typeof raw === 'string' ? raw : raw === undefined ? '' : String(raw);
    }
    return {
      format: FORMAT_ID,
      version: FORMAT_VERSION,
      exportedAt: meta.exportedAt || new Date().toISOString(),
      origin: meta.origin || '',
      userAgent: meta.userAgent || '',
      count: keys.length,
      data: sortedData,
    };
  }

  function parseImportText(text) {
    if (typeof text !== 'string' || text.trim() === '') {
      return { ok: false, error: 'Input is empty. Paste or select a JSON export file.' };
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      return {
        ok: false,
        error: `Invalid JSON: ${err && err.message ? err.message : String(err)}`,
      };
    }

    if (!isPlainObject(parsed)) {
      return {
        ok: false,
        error: 'Expected a JSON object containing localStorage entries (or a localstorage-debug export envelope).',
      };
    }

    const isEnvelope =
      parsed.format === FORMAT_ID &&
      parsed.version === FORMAT_VERSION &&
      isPlainObject(parsed.data);

    const rawEntries = isEnvelope ? parsed.data : parsed;
    const meta = isEnvelope
      ? {
          format: parsed.format,
          version: parsed.version,
          exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
          origin: typeof parsed.origin === 'string' ? parsed.origin : null,
          userAgent: typeof parsed.userAgent === 'string' ? parsed.userAgent : null,
          isEnvelope: true,
        }
      : {
          format: null,
          version: null,
          exportedAt: null,
          origin: null,
          userAgent: null,
          isEnvelope: false,
        };

    const data = {};
    const coercedKeys = [];
    for (const key of sortKeys(Object.keys(rawEntries))) {
      const value = rawEntries[key];
      if (typeof value === 'string') {
        data[key] = value;
      } else if (value === undefined) {
        data[key] = '';
        coercedKeys.push(key);
      } else {
        data[key] = JSON.stringify(value);
        coercedKeys.push(key);
      }
    }

    return { ok: true, data, meta, coercedKeys };
  }

  function computeImportDiff(currentMap, incomingMap, mode) {
    const validMode =
      mode === 'merge-overwrite' || mode === 'merge-keep' || mode === 'replace'
        ? mode
        : 'merge-overwrite';

    const current = isPlainObject(currentMap) ? currentMap : {};
    const incoming = isPlainObject(incomingMap) ? incomingMap : {};

    const added = [];
    const modified = [];
    const unchanged = [];
    const removed = [];
    const skippedExisting = [];

    const hasOwn = Object.prototype.hasOwnProperty;
    const resultingMap = validMode === 'replace' ? {} : Object.assign({}, current);

    for (const key of sortKeys(Object.keys(incoming))) {
      const nextVal = incoming[key];
      const exists = hasOwn.call(current, key);

      if (!exists) {
        added.push(key);
        resultingMap[key] = nextVal;
      } else if (current[key] === nextVal) {
        unchanged.push(key);
        resultingMap[key] = current[key];
      } else if (validMode === 'merge-keep') {
        skippedExisting.push(key);
        resultingMap[key] = current[key];
      } else {
        modified.push(key);
        resultingMap[key] = nextVal;
      }
    }

    if (validMode === 'replace') {
      for (const key of sortKeys(Object.keys(current))) {
        if (!hasOwn.call(incoming, key)) {
          removed.push(key);
        }
      }
    }

    const resultingKeys = Object.keys(resultingMap);
    return {
      added,
      modified,
      unchanged,
      removed,
      skippedExisting,
      resultingCount: resultingKeys.length,
      resultingUtf16Bytes: mapTotalUtf16Bytes(resultingMap),
    };
  }

  function restoreSnapshot(storage, snapshot) {
    storage.clear();
    const map = isPlainObject(snapshot) ? snapshot : {};
    for (const key of sortKeys(Object.keys(map))) {
      storage.setItem(key, String(map[key]));
    }
  }

  function applyImport(storage, incomingMap, mode) {
    const validMode =
      mode === 'merge-overwrite' || mode === 'merge-keep' || mode === 'replace'
        ? mode
        : 'merge-overwrite';
    const incoming = isPlainObject(incomingMap) ? incomingMap : {};
    const hasOwn = Object.prototype.hasOwnProperty;
    const previous = snapshotStorage(storage);

    let writtenCount = 0;
    let removedCount = 0;

    try {
      if (validMode === 'replace') {
        for (const key of Object.keys(previous)) {
          if (!hasOwn.call(incoming, key)) {
            removedCount += 1;
          }
        }
        storage.clear();
      }

      for (const key of sortKeys(Object.keys(incoming))) {
        if (validMode === 'merge-keep' && hasOwn.call(previous, key)) {
          continue;
        }
        storage.setItem(key, String(incoming[key]));
        writtenCount += 1;
      }

      return { ok: true, previous, writtenCount, removedCount };
    } catch (err) {
      let rolledBack = false;
      try {
        restoreSnapshot(storage, previous);
        rolledBack = true;
      } catch (_rollbackErr) {
        rolledBack = false;
      }
      return {
        ok: false,
        error: err && err.message ? err.message : String(err),
        rolledBack,
      };
    }
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function makeExportFilename(hostname, date) {
    const d = date instanceof Date ? date : new Date();
    const rawHost = typeof hostname === 'string' && hostname.trim() ? hostname.trim() : 'local';
    const safeHost = rawHost
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'local';
    const stamp =
      `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}` +
      `-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
    return `localstorage-${safeHost}-${stamp}.json`;
  }

  function formatPercent(part, total) {
    if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0 || part <= 0) {
      return '0.0%';
    }
    const pct = (part / total) * 100;
    if (pct < 0.01) {
      return '<0.01%';
    }
    return pct < 1 ? `${pct.toFixed(2)}%` : `${pct.toFixed(1)}%`;
  }

  return {
    FORMAT_ID,
    FORMAT_VERSION,
    APPROX_QUOTA_BYTES,
    utf8ByteLength,
    utf16ByteLength,
    formatBytes,
    formatPercent,
    tryParseJson,
    snapshotStorage,
    mapTotalUtf16Bytes,
    mapTotalUtf8Bytes,
    buildExportPayload,
    parseImportText,
    computeImportDiff,
    applyImport,
    restoreSnapshot,
    makeExportFilename,
  };
});
