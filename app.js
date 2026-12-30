(function () {
  'use strict';

  const U = window.StorageUtils;
  const MAX_DISPLAY_CHARS = 100000;
  const PREVIEW_CHARS = 140;

  const state = {
    snapshot: {},
    selectedKeys: new Set(),
    expandedKeys: new Set(),
    rawModeKeys: new Set(),
    fullShownKeys: new Set(),
    editingKey: null,
    searchQuery: '',
    sortMode: 'size',
    undoSnapshot: null,
    undoLabel: '',
    pendingImport: null,
    statusTimer: null,
  };

  const el = {
    originPill: document.getElementById('origin-pill'),
    undoBtn: document.getElementById('undo-btn'),
    refreshBtn: document.getElementById('refresh-btn'),
    statKeys: document.getElementById('stat-keys'),
    statUtf16: document.getElementById('stat-utf16'),
    statUtf8: document.getElementById('stat-utf8'),
    statEstimateWrap: document.getElementById('stat-estimate-wrap'),
    statEstimate: document.getElementById('stat-estimate'),
    quotaBarTrack: document.getElementById('quota-bar-track'),
    quotaBarFill: document.getElementById('quota-bar-fill'),
    quotaCaption: document.getElementById('quota-caption'),
    statusBanner: document.getElementById('status-banner'),
    selectFilteredBtn: document.getElementById('select-filtered-btn'),
    clearSelectionBtn: document.getElementById('clear-selection-btn'),
    scopeAllLabel: document.getElementById('scope-all-label'),
    scopeSelectedLabel: document.getElementById('scope-selected-label'),
    exportDownloadBtn: document.getElementById('export-download-btn'),
    exportCopyBtn: document.getElementById('export-copy-btn'),
    exportShareBtn: document.getElementById('export-share-btn'),
    dropzone: document.getElementById('dropzone'),
    importFileInput: document.getElementById('import-file-input'),
    importPaste: document.getElementById('import-paste'),
    previewPasteBtn: document.getElementById('preview-paste-btn'),
    importPreview: document.getElementById('import-preview'),
    previewMeta: document.getElementById('preview-meta'),
    previewBadges: document.getElementById('preview-badges'),
    previewSizeNote: document.getElementById('preview-size-note'),
    previewWarning: document.getElementById('preview-warning'),
    previewDiffDetails: document.getElementById('preview-diff-details'),
    previewDiffList: document.getElementById('preview-diff-list'),
    applyImportBtn: document.getElementById('apply-import-btn'),
    backupCurrentBtn: document.getElementById('backup-current-btn'),
    cancelImportBtn: document.getElementById('cancel-import-btn'),
    toggleAddBtn: document.getElementById('toggle-add-btn'),
    clearAllBtn: document.getElementById('clear-all-btn'),
    addKeyForm: document.getElementById('add-key-form'),
    addKeyInput: document.getElementById('add-key-input'),
    addValueInput: document.getElementById('add-value-input'),
    addFormatJsonBtn: document.getElementById('add-format-json-btn'),
    addJsonStatus: document.getElementById('add-json-status'),
    addCancelBtn: document.getElementById('add-cancel-btn'),
    searchInput: document.getElementById('search-input'),
    sortSelect: document.getElementById('sort-select'),
    inspectorCount: document.getElementById('inspector-count'),
    keyList: document.getElementById('key-list'),
  };

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }

  function showStatus(message, kind) {
    const type = kind || 'info';
    el.statusBanner.textContent = message;
    el.statusBanner.className = `status-banner ${type}`;
    el.statusBanner.hidden = false;
    if (state.statusTimer) {
      clearTimeout(state.statusTimer);
    }
    state.statusTimer = setTimeout(() => {
      el.statusBanner.hidden = true;
    }, 6000);
  }

  function setUndoSnapshot(snapshot, label) {
    state.undoSnapshot = snapshot;
    state.undoLabel = label || 'last change';
    el.undoBtn.hidden = false;
    el.undoBtn.textContent = `Undo (${state.undoLabel})`;
  }

  function clearUndoSnapshot() {
    state.undoSnapshot = null;
    state.undoLabel = '';
    el.undoBtn.hidden = true;
  }

  function getSelectedExportScope() {
    const checked = document.querySelector('input[name="export-scope"]:checked');
    return checked ? checked.value : 'all';
  }

  function getSelectedImportMode() {
    const checked = document.querySelector('input[name="import-mode"]:checked');
    return checked ? checked.value : 'merge-overwrite';
  }

  function loadSnapshot() {
    try {
      state.snapshot = U.snapshotStorage(window.localStorage);
    } catch (err) {
      state.snapshot = {};
      showStatus(`Unable to read localStorage: ${err && err.message ? err.message : String(err)}`, 'error');
    }

    for (const key of Array.from(state.selectedKeys)) {
      if (!Object.prototype.hasOwnProperty.call(state.snapshot, key)) {
        state.selectedKeys.delete(key);
      }
    }
    for (const key of Array.from(state.expandedKeys)) {
      if (!Object.prototype.hasOwnProperty.call(state.snapshot, key)) {
        state.expandedKeys.delete(key);
      }
    }
    if (state.editingKey !== null && !Object.prototype.hasOwnProperty.call(state.snapshot, state.editingKey)) {
      state.editingKey = null;
    }
  }

  function getFilteredSortedKeys() {
    const query = state.searchQuery.trim().toLowerCase();
    const entries = Object.keys(state.snapshot).map((key) => {
      const value = state.snapshot[key];
      const parsed = U.tryParseJson(value);
      return {
        key,
        value,
        utf16Bytes: U.utf16ByteLength(key) + U.utf16ByteLength(value),
        isJson: parsed.ok,
      };
    });

    const filtered = query
      ? entries.filter(
          (entry) =>
            entry.key.toLowerCase().includes(query) ||
            entry.value.toLowerCase().includes(query)
        )
      : entries;

    filtered.sort((a, b) => {
      if (state.sortMode === 'size') {
        if (b.utf16Bytes !== a.utf16Bytes) {
          return b.utf16Bytes - a.utf16Bytes;
        }
      } else if (state.sortMode === 'json') {
        if (a.isJson !== b.isJson) {
          return a.isJson ? -1 : 1;
        }
      }
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });

    return filtered;
  }

  function renderHeaderStats() {
    const keys = Object.keys(state.snapshot);
    const totalUtf16 = U.mapTotalUtf16Bytes(state.snapshot);
    const totalUtf8 = U.mapTotalUtf8Bytes(state.snapshot);
    const pct = Math.min(100, (totalUtf16 / U.APPROX_QUOTA_BYTES) * 100);

    el.originPill.textContent = window.location.origin;
    el.statKeys.textContent = String(keys.length);
    el.statUtf16.textContent = U.formatBytes(totalUtf16);
    el.statUtf8.textContent = U.formatBytes(totalUtf8);

    el.quotaBarTrack.setAttribute('aria-valuenow', pct.toFixed(1));
    el.quotaBarFill.style.width = `${pct.toFixed(2)}%`;
    el.quotaBarFill.className = 'quota-fill';
    if (pct >= 85) {
      el.quotaBarFill.classList.add('danger');
    } else if (pct >= 60) {
      el.quotaBarFill.classList.add('warn');
    }
    el.quotaCaption.textContent = `${U.formatBytes(totalUtf16)} / ${U.formatBytes(U.APPROX_QUOTA_BYTES)} (${pct.toFixed(1)}%)`;

    el.scopeAllLabel.textContent = `All keys (${keys.length})`;
    el.scopeSelectedLabel.textContent = `Selected keys (${state.selectedKeys.size})`;
  }

  async function updateStorageEstimate() {
    if (!navigator.storage || typeof navigator.storage.estimate !== 'function') {
      return;
    }
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number' && typeof est.quota === 'number') {
        el.statEstimate.textContent = `${U.formatBytes(est.usage)} / ${U.formatBytes(est.quota)}`;
        el.statEstimateWrap.hidden = false;
      }
    } catch (_err) {
      // Optional browser API; ignore errors quietly.
    }
  }

  function buildExportObject(scope) {
    let subset = state.snapshot;
    if (scope === 'selected') {
      subset = {};
      for (const key of state.selectedKeys) {
        if (Object.prototype.hasOwnProperty.call(state.snapshot, key)) {
          subset[key] = state.snapshot[key];
        }
      }
    }
    return U.buildExportPayload(subset, {
      origin: window.location.origin,
      userAgent: navigator.userAgent,
    });
  }

  function triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType || 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_err) {
        // Fallback below for Android browsers / restricted contexts.
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_err) {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  function handleExportDownload(forceAll) {
    const scope = forceAll ? 'all' : getSelectedExportScope();
    if (scope === 'selected' && state.selectedKeys.size === 0) {
      showStatus('Select at least one key first, or switch scope to All keys.', 'error');
      return;
    }
    const payload = buildExportObject(scope);
    const filename = U.makeExportFilename(window.location.hostname);
    triggerDownload(filename, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    showStatus(`Downloaded ${payload.count} key(s) as ${filename}`, 'success');
  }

  async function handleExportCopy() {
    const scope = getSelectedExportScope();
    if (scope === 'selected' && state.selectedKeys.size === 0) {
      showStatus('Select at least one key first, or switch scope to All keys.', 'error');
      return;
    }
    const payload = buildExportObject(scope);
    const json = JSON.stringify(payload, null, 2);
    const ok = await copyText(json);
    if (ok) {
      showStatus(`Copied ${payload.count} key(s) (${U.formatBytes(U.utf8ByteLength(json))}) to clipboard.`, 'success');
    } else {
      showStatus('Could not copy automatically. Use Download JSON instead.', 'error');
    }
  }

  async function handleExportShare() {
    const scope = getSelectedExportScope();
    if (scope === 'selected' && state.selectedKeys.size === 0) {
      showStatus('Select at least one key first, or switch scope to All keys.', 'error');
      return;
    }
    const payload = buildExportObject(scope);
    const json = JSON.stringify(payload, null, 2);
    const filename = U.makeExportFilename(window.location.hostname);

    try {
      if (typeof File === 'function' && typeof navigator.canShare === 'function') {
        const file = new File([json], filename, { type: 'application/json' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: `localStorage export (${payload.count} keys)`,
          });
          showStatus(`Shared ${filename}`, 'success');
          return;
        }
      }
      await navigator.share({
        title: `localStorage export (${payload.count} keys)`,
        text: json,
      });
      showStatus('Share completed.', 'success');
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return;
      }
      showStatus(`Share failed: ${err && err.message ? err.message : String(err)}`, 'error');
    }
  }

  function renderImportPreview() {
    if (!state.pendingImport) {
      el.importPreview.hidden = true;
      return;
    }

    const { data, meta, coercedKeys } = state.pendingImport;
    const mode = getSelectedImportMode();
    const diff = U.computeImportDiff(state.snapshot, data, mode);

    const metaParts = [];
    metaParts.push(`${Object.keys(data).length} incoming key(s)`);
    if (meta.origin) {
      metaParts.push(`from ${meta.origin}`);
    }
    if (meta.exportedAt) {
      metaParts.push(`exported ${meta.exportedAt}`);
    } else if (!meta.isEnvelope) {
      metaParts.push('raw JSON object');
    }
    el.previewMeta.textContent = metaParts.join(' · ');

    el.previewBadges.replaceChildren(
      makeEl('span', 'badge badge-added', `+${diff.added.length} added`),
      makeEl('span', 'badge badge-modified', `~${diff.modified.length} modified`),
      makeEl('span', 'badge badge-unchanged', `=${diff.unchanged.length} unchanged`),
      makeEl('span', 'badge badge-removed', `-${diff.removed.length} removed`)
    );
    if (diff.skippedExisting.length > 0) {
      el.previewBadges.appendChild(
        makeEl('span', 'badge badge-size', `${diff.skippedExisting.length} kept existing`)
      );
    }

    el.previewSizeNote.textContent =
      `Result after import: ${diff.resultingCount} key(s), ~${U.formatBytes(diff.resultingUtf16Bytes)} UTF-16.`;

    const warnings = [];
    if (coercedKeys.length > 0) {
      warnings.push(
        `${coercedKeys.length} non-string value(s) will be JSON-stringified: ${coercedKeys.slice(0, 8).join(', ')}${coercedKeys.length > 8 ? '…' : ''}.`
      );
    }
    if (diff.resultingUtf16Bytes > U.APPROX_QUOTA_BYTES) {
      warnings.push('Estimated result exceeds 5 MB and may hit browser QuotaExceededError.');
    }
    if (warnings.length > 0) {
      el.previewWarning.textContent = warnings.join(' ');
      el.previewWarning.hidden = false;
    } else {
      el.previewWarning.hidden = true;
    }

    const fragment = document.createDocumentFragment();
    const groups = [
      { keys: diff.added, label: 'Added', badgeClass: 'badge-added' },
      { keys: diff.modified, label: 'Modified', badgeClass: 'badge-modified' },
      { keys: diff.removed, label: 'Removed', badgeClass: 'badge-removed' },
      { keys: diff.skippedExisting, label: 'Kept existing', badgeClass: 'badge-size' },
    ];

    let totalShown = 0;
    for (const group of groups) {
      for (const key of group.keys) {
        totalShown += 1;
        const item = makeEl('div', 'diff-item');
        const head = makeEl('div', 'diff-item-head');
        head.appendChild(makeEl('span', `badge ${group.badgeClass}`, group.label));
        head.appendChild(makeEl('span', 'diff-item-key', key));
        item.appendChild(head);

        const curVal = state.snapshot[key];
        const nextVal = data[key];
        const parts = [];
        if (curVal !== undefined) {
          parts.push(`current: ${U.formatBytes(U.utf16ByteLength(curVal))}`);
        }
        if (nextVal !== undefined) {
          parts.push(`incoming: ${U.formatBytes(U.utf16ByteLength(nextVal))}`);
        }
        item.appendChild(makeEl('div', 'diff-item-meta', parts.join(' → ')));
        fragment.appendChild(item);
      }
    }

    if (totalShown === 0) {
      fragment.appendChild(makeEl('div', 'empty-state', 'No changes to apply with this mode.'));
    }

    el.previewDiffList.replaceChildren(fragment);
    el.importPreview.hidden = false;
  }

  function loadImportText(text, sourceLabel) {
    const parsed = U.parseImportText(text);
    if (!parsed.ok) {
      state.pendingImport = null;
      renderImportPreview();
      showStatus(parsed.error, 'error');
      return;
    }
    state.pendingImport = parsed;
    renderImportPreview();
    showStatus(`Loaded ${Object.keys(parsed.data).length} key(s) from ${sourceLabel}. Review diff before applying.`, 'info');
  }

  function handleApplyImport() {
    if (!state.pendingImport) {
      return;
    }
    const mode = getSelectedImportMode();
    const diff = U.computeImportDiff(state.snapshot, state.pendingImport.data, mode);

    if (diff.removed.length > 0 || diff.modified.length > 0) {
      const msg = [
        `Apply import using "${mode}"?`,
        `+${diff.added.length} added, ~${diff.modified.length} modified, -${diff.removed.length} removed.`,
      ].join('\n');
      if (!window.confirm(msg)) {
        return;
      }
    }

    const result = U.applyImport(window.localStorage, state.pendingImport.data, mode);
    if (!result.ok) {
      const rollbackNote = result.rolledBack ? ' Previous data was rolled back.' : ' Rollback may be incomplete.';
      showStatus(`Import failed: ${result.error}.${rollbackNote}`, 'error');
      return;
    }

    setUndoSnapshot(result.previous, 'import');
    state.pendingImport = null;
    el.importPaste.value = '';
    el.importFileInput.value = '';
    loadSnapshot();
    renderAll();
    showStatus(
      `Import applied: wrote ${result.writtenCount} key(s)${result.removedCount ? `, removed ${result.removedCount}` : ''}.`,
      'success'
    );
  }

  function updateJsonStatus(textarea, statusEl) {
    const val = textarea.value;
    if (val.trim() === '') {
      statusEl.textContent = '';
      return;
    }
    const parsed = U.tryParseJson(val);
    statusEl.textContent = parsed.ok ? 'Valid JSON' : `Plain text (${parsed.error})`;
  }

  function formatJsonInTextarea(textarea, statusEl) {
    const parsed = U.tryParseJson(textarea.value);
    if (!parsed.ok) {
      showStatus(`Cannot format as JSON: ${parsed.error}`, 'error');
      return;
    }
    textarea.value = JSON.stringify(parsed.value, null, 2);
    updateJsonStatus(textarea, statusEl);
  }

  function buildKeyRow(entry, totalUtf16Bytes) {
    const { key, value, utf16Bytes, isJson } = entry;
    const isExpanded = state.expandedKeys.has(key);
    const isEditing = state.editingKey === key;

    const item = makeEl('article', 'key-item');
    const summary = makeEl('div', 'key-summary');

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'key-check';
    checkbox.checked = state.selectedKeys.has(key);
    checkbox.setAttribute('aria-label', `Select ${key} for export`);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        state.selectedKeys.add(key);
      } else {
        state.selectedKeys.delete(key);
      }
      renderHeaderStats();
    });

    const toggle = makeEl('button', 'key-toggle');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
    const titleRow = makeEl('div', 'key-title-row');
    titleRow.appendChild(makeEl('span', 'key-name', key));
    if (isJson) {
      titleRow.appendChild(makeEl('span', 'badge badge-json', 'JSON'));
    }
    titleRow.appendChild(makeEl('span', 'badge badge-size', U.formatBytes(utf16Bytes)));
    const pctMax = makeEl('span', 'badge badge-pct', `${U.formatPercent(utf16Bytes, U.APPROX_QUOTA_BYTES)} of max`);
    pctMax.title = 'Percent of approx. 5.00 MB UTF-16 quota';
    titleRow.appendChild(pctMax);
    const pctCurrent = makeEl('span', 'badge badge-pct', `${U.formatPercent(utf16Bytes, totalUtf16Bytes)} of current`);
    pctCurrent.title = 'Percent of current localStorage total';
    titleRow.appendChild(pctCurrent);
    toggle.appendChild(titleRow);

    const previewLine = value.replace(/\s+/g, ' ').slice(0, PREVIEW_CHARS);
    toggle.appendChild(
      makeEl('span', 'key-preview', value.length > PREVIEW_CHARS ? `${previewLine}…` : previewLine || '(empty string)')
    );

    toggle.addEventListener('click', () => {
      if (state.expandedKeys.has(key)) {
        state.expandedKeys.delete(key);
        if (state.editingKey === key) {
          state.editingKey = null;
        }
      } else {
        state.expandedKeys.add(key);
      }
      renderKeyList();
    });

    const chevron = makeEl('span', 'key-chevron', isExpanded ? '▾' : '▸');
    summary.append(checkbox, toggle, chevron);
    item.appendChild(summary);

    if (!isExpanded) {
      return item;
    }

    const body = makeEl('div', 'key-body');

    if (isEditing) {
      const textarea = makeEl('textarea', 'mono-input');
      textarea.rows = 10;
      textarea.spellcheck = false;
      textarea.value = value;

      const jsonStatus = makeEl('span', 'muted');
      updateJsonStatus(textarea, jsonStatus);
      textarea.addEventListener('input', () => updateJsonStatus(textarea, jsonStatus));

      const editActions = makeEl('div', 'button-row');
      const saveBtn = makeEl('button', 'btn btn-primary btn-sm', 'Save');
      saveBtn.type = 'button';
      saveBtn.addEventListener('click', () => {
        const previous = U.snapshotStorage(window.localStorage);
        try {
          window.localStorage.setItem(key, textarea.value);
          setUndoSnapshot(previous, `edit "${key}"`);
          state.editingKey = null;
          loadSnapshot();
          renderAll();
          showStatus(`Saved "${key}".`, 'success');
        } catch (err) {
          showStatus(`Save failed: ${err && err.message ? err.message : String(err)}`, 'error');
        }
      });

      const formatBtn = makeEl('button', 'btn btn-secondary btn-sm', 'Format JSON');
      formatBtn.type = 'button';
      formatBtn.addEventListener('click', () => formatJsonInTextarea(textarea, jsonStatus));

      const cancelBtn = makeEl('button', 'btn btn-ghost btn-sm', 'Cancel');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => {
        state.editingKey = null;
        renderKeyList();
      });

      editActions.append(saveBtn, formatBtn, cancelBtn);
      body.append(textarea, jsonStatus, editActions);
    } else {
      const actionRow = makeEl('div', 'button-row');
      const useRaw = state.rawModeKeys.has(key);

      if (isJson) {
        const toggleFmtBtn = makeEl('button', 'btn btn-secondary btn-sm', useRaw ? 'Pretty JSON' : 'Raw');
        toggleFmtBtn.type = 'button';
        toggleFmtBtn.addEventListener('click', () => {
          if (state.rawModeKeys.has(key)) {
            state.rawModeKeys.delete(key);
          } else {
            state.rawModeKeys.add(key);
          }
          renderKeyList();
        });
        actionRow.appendChild(toggleFmtBtn);
      }

      const copyBtn = makeEl('button', 'btn btn-secondary btn-sm', 'Copy');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', async () => {
        const ok = await copyText(value);
        showStatus(ok ? `Copied "${key}".` : 'Copy failed.', ok ? 'success' : 'error');
      });

      const editBtn = makeEl('button', 'btn btn-secondary btn-sm', 'Edit');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => {
        state.editingKey = key;
        renderKeyList();
      });

      const dlBtn = makeEl('button', 'btn btn-secondary btn-sm', 'Download');
      dlBtn.type = 'button';
      dlBtn.addEventListener('click', () => {
        const safeKey = key.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'value';
        const ext = isJson ? 'json' : 'txt';
        const content = isJson ? JSON.stringify(U.tryParseJson(value).value, null, 2) : value;
        triggerDownload(`${safeKey}.${ext}`, content, isJson ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8');
        showStatus(`Downloaded "${key}".`, 'success');
      });

      const delBtn = makeEl('button', 'btn btn-danger btn-sm', 'Delete');
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => {
        if (!window.confirm(`Delete key "${key}"?`)) {
          return;
        }
        const previous = U.snapshotStorage(window.localStorage);
        window.localStorage.removeItem(key);
        setUndoSnapshot(previous, `delete "${key}"`);
        loadSnapshot();
        renderAll();
        showStatus(`Deleted "${key}".`, 'success');
      });

      actionRow.append(copyBtn, editBtn, dlBtn, delBtn);

      let displayValue = value;
      if (isJson && !useRaw) {
        const parsed = U.tryParseJson(value);
        if (parsed.ok) {
          displayValue = JSON.stringify(parsed.value, null, 2);
        }
      }

      const truncated = displayValue.length > MAX_DISPLAY_CHARS && !state.fullShownKeys.has(key);
      const shownText = truncated ? displayValue.slice(0, MAX_DISPLAY_CHARS) : displayValue;

      const pre = makeEl('pre', 'value-pre', shownText || '(empty string)');
      body.append(actionRow, pre);

      if (truncated) {
        const warnRow = makeEl('div', 'button-row');
        warnRow.appendChild(
          makeEl('span', 'muted', `Truncated to ${MAX_DISPLAY_CHARS.toLocaleString()} of ${displayValue.length.toLocaleString()} characters.`)
        );
        const showFullBtn = makeEl('button', 'btn btn-ghost btn-sm', 'Show full value');
        showFullBtn.type = 'button';
        showFullBtn.addEventListener('click', () => {
          state.fullShownKeys.add(key);
          renderKeyList();
        });
        warnRow.appendChild(showFullBtn);
        body.appendChild(warnRow);
      }
    }

    item.appendChild(body);
    return item;
  }

  function renderKeyList() {
    const filtered = getFilteredSortedKeys();
    const totalCount = Object.keys(state.snapshot).length;
    el.inspectorCount.textContent =
      totalCount === filtered.length
        ? `Showing ${totalCount} key(s)`
        : `Showing ${filtered.length} of ${totalCount} key(s)`;

    if (filtered.length === 0) {
      el.keyList.replaceChildren(
        makeEl('div', 'empty-state', totalCount === 0 ? 'localStorage is empty on this origin.' : 'No keys match your filter.')
      );
      return;
    }

    const totalUtf16Bytes = U.mapTotalUtf16Bytes(state.snapshot);
    const fragment = document.createDocumentFragment();
    for (const entry of filtered) {
      fragment.appendChild(buildKeyRow(entry, totalUtf16Bytes));
    }
    el.keyList.replaceChildren(fragment);
  }

  function renderAll() {
    renderHeaderStats();
    renderImportPreview();
    renderKeyList();
  }

  function bindEvents() {
    el.refreshBtn.addEventListener('click', () => {
      loadSnapshot();
      renderAll();
      updateStorageEstimate();
      showStatus('Refreshed from localStorage.', 'info');
    });

    el.undoBtn.addEventListener('click', () => {
      if (!state.undoSnapshot) {
        return;
      }
      if (!window.confirm(`Restore localStorage to before ${state.undoLabel}?`)) {
        return;
      }
      try {
        U.restoreSnapshot(window.localStorage, state.undoSnapshot);
        clearUndoSnapshot();
        loadSnapshot();
        renderAll();
        showStatus('Previous localStorage state restored.', 'success');
      } catch (err) {
        showStatus(`Undo failed: ${err && err.message ? err.message : String(err)}`, 'error');
      }
    });

    el.selectFilteredBtn.addEventListener('click', () => {
      const filtered = getFilteredSortedKeys();
      for (const entry of filtered) {
        state.selectedKeys.add(entry.key);
      }
      renderHeaderStats();
      renderKeyList();
      showStatus(`Selected ${filtered.length} filtered key(s).`, 'info');
    });

    el.clearSelectionBtn.addEventListener('click', () => {
      state.selectedKeys.clear();
      renderHeaderStats();
      renderKeyList();
    });

    el.exportDownloadBtn.addEventListener('click', () => handleExportDownload(false));
    el.exportCopyBtn.addEventListener('click', handleExportCopy);
    if (typeof navigator.share === 'function') {
      el.exportShareBtn.hidden = false;
      el.exportShareBtn.addEventListener('click', handleExportShare);
    }

    const openPicker = () => el.importFileInput.click();
    el.dropzone.addEventListener('click', openPicker);
    el.dropzone.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openPicker();
      }
    });

    el.importFileInput.addEventListener('change', async () => {
      const file = el.importFileInput.files && el.importFileInput.files[0];
      if (!file) {
        return;
      }
      const text = await file.text();
      loadImportText(text, file.name);
    });

    el.dropzone.addEventListener('dragover', (event) => {
      event.preventDefault();
      el.dropzone.classList.add('dragover');
    });
    el.dropzone.addEventListener('dragleave', () => {
      el.dropzone.classList.remove('dragover');
    });
    el.dropzone.addEventListener('drop', async (event) => {
      event.preventDefault();
      el.dropzone.classList.remove('dragover');
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (!file) {
        return;
      }
      const text = await file.text();
      loadImportText(text, file.name);
    });

    el.previewPasteBtn.addEventListener('click', () => {
      loadImportText(el.importPaste.value, 'pasted JSON');
    });

    for (const radio of document.querySelectorAll('input[name="import-mode"]')) {
      radio.addEventListener('change', renderImportPreview);
    }

    el.applyImportBtn.addEventListener('click', handleApplyImport);
    el.backupCurrentBtn.addEventListener('click', () => handleExportDownload(true));
    el.cancelImportBtn.addEventListener('click', () => {
      state.pendingImport = null;
      el.importFileInput.value = '';
      renderImportPreview();
    });

    el.toggleAddBtn.addEventListener('click', () => {
      el.addKeyForm.hidden = !el.addKeyForm.hidden;
      if (!el.addKeyForm.hidden) {
        el.addKeyInput.focus();
      }
    });

    el.addCancelBtn.addEventListener('click', () => {
      el.addKeyForm.hidden = true;
      el.addKeyForm.reset();
      el.addJsonStatus.textContent = '';
    });

    el.addValueInput.addEventListener('input', () => updateJsonStatus(el.addValueInput, el.addJsonStatus));
    el.addFormatJsonBtn.addEventListener('click', () => formatJsonInTextarea(el.addValueInput, el.addJsonStatus));

    el.addKeyForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const key = el.addKeyInput.value;
      if (!key) {
        showStatus('Key name cannot be empty.', 'error');
        return;
      }
      if (Object.prototype.hasOwnProperty.call(state.snapshot, key)) {
        if (!window.confirm(`Key "${key}" already exists. Overwrite it?`)) {
          return;
        }
      }
      const previous = U.snapshotStorage(window.localStorage);
      try {
        window.localStorage.setItem(key, el.addValueInput.value);
        setUndoSnapshot(previous, `save "${key}"`);
        el.addKeyForm.reset();
        el.addJsonStatus.textContent = '';
        el.addKeyForm.hidden = true;
        state.expandedKeys.add(key);
        loadSnapshot();
        renderAll();
        showStatus(`Saved "${key}".`, 'success');
      } catch (err) {
        showStatus(`Save failed: ${err && err.message ? err.message : String(err)}`, 'error');
      }
    });

    el.clearAllBtn.addEventListener('click', () => {
      const count = Object.keys(state.snapshot).length;
      if (count === 0) {
        showStatus('localStorage is already empty.', 'info');
        return;
      }
      if (!window.confirm(`Clear all ${count} key(s) from localStorage on ${window.location.origin}?`)) {
        return;
      }
      const previous = U.snapshotStorage(window.localStorage);
      window.localStorage.clear();
      setUndoSnapshot(previous, 'clear all');
      loadSnapshot();
      renderAll();
      showStatus(`Cleared ${count} key(s). You can undo from the header button.`, 'success');
    });

    el.searchInput.addEventListener('input', () => {
      state.searchQuery = el.searchInput.value;
      renderKeyList();
    });

    el.sortSelect.addEventListener('change', () => {
      state.sortMode = el.sortSelect.value;
      renderKeyList();
    });

    window.addEventListener('storage', () => {
      loadSnapshot();
      renderAll();
      updateStorageEstimate();
      showStatus('Updated from another tab on this origin.', 'info');
    });
  }

  function init() {
    loadSnapshot();
    bindEvents();
    renderAll();
    updateStorageEstimate();
  }

  init();
})();
