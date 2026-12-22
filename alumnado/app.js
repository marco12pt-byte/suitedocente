// =====================================================================
// SuiteDocente · Gestor visual de alumnado anónimo y apoyos (/alumnado/)
// HTML/CSS/JS puro (ES module). Sin nombres reales ni términos clínicos.
// =====================================================================

import { mountAppSwitcher } from '../shared/app-switcher.js';
import {
  buildCoreBackupPayload,
  deleteGroup,
  getStudentsByGroup,
  getSupportSummary,
  hasClinicalTerm,
  initCoreCloudSync,
  loadCoreData,
  looksLikePersonalName,
  mergeImportedRoster,
  normalizeCoreData,
  normalizeStudentCode,
  parseBulkCodesPreview,
  removeStudent,
  removeSupportTag,
  saveCoreData,
  scanExistingAppsRoster,
  toggleGroupActive,
  upsertGroup,
  upsertStudent,
  upsertSupportTag
} from '../shared/core-store.js';

const ui = {
  uid: null,
  data: null,
  activeGroupId: null,
  activeTab: 'roster',
  bulkPreview: null,
  scanResult: null,
  scanSelection: new Map(), // proposal.id -> { selected, code }
  scanTargetMode: 'origin', // 'origin' | 'active'
  sync: null,
  toastTimer: null
};

const $ = id => document.getElementById(id);

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg, kind = 'info') {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = `toast ${kind === 'info' ? '' : kind}`.trim();
  clearTimeout(ui.toastTimer);
  ui.toastTimer = setTimeout(() => el.classList.add('hidden'), 3600);
}

function formatDateTime(iso) {
  if (!iso) return 'sin registrar';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'sin registrar';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function getActiveGroup() {
  if (!ui.data || !ui.data.groups.length) return null;
  return ui.data.groups.find(g => g.id === ui.activeGroupId) || ui.data.groups[0];
}

function persist(nextData, { preserveTimestamp = false } = {}) {
  ui.data = saveCoreData(nextData, {
    uid: ui.uid,
    preserveTimestamp,
    syncController: ui.sync
  });
  if (!ui.data.groups.some(g => g.id === ui.activeGroupId)) {
    ui.activeGroupId = ui.data.groups[0] ? ui.data.groups[0].id : null;
  }
  renderAll();
}

// =====================================================================
// Renderizado principal
// =====================================================================

function renderHeader() {
  document.querySelectorAll('.term-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.term === ui.data.activeTerm);
  });
  const backupMeta = $('backupMeta');
  if (backupMeta) {
    backupMeta.textContent = `Última copia: ${formatDateTime(ui.data.lastGlobalBackupAt)}`;
  }
  const bulkTarget = $('bulkTargetGroup');
  const active = getActiveGroup();
  if (bulkTarget) bulkTarget.textContent = active ? active.name : '—';
}

function renderGroups() {
  const listEl = $('groupList');
  if (!listEl) return;
  const active = getActiveGroup();
  ui.activeGroupId = active ? active.id : null;

  listEl.innerHTML = ui.data.groups.map(g => {
    const count = getStudentsByGroup(ui.data, g.id, { includeInactive: false }).length;
    const isActive = active && g.id === active.id;
    const subParts = [];
    if (g.course) subParts.push(g.course);
    if (g.label) subParts.push(g.label);
    if (g.active === false) subParts.push('Archivado');
    return `
      <button type="button" class="group-item ${isActive ? 'active' : ''} ${g.active === false ? 'inactive' : ''}" data-group-id="${escapeHtml(g.id)}">
        <span>
          <div class="group-item-name">${escapeHtml(g.name)}</div>
          <div class="group-item-sub">${escapeHtml(subParts.join(' · ') || 'Grupo')}</div>
        </span>
        <span class="group-count" title="Códigos activos">${count}</span>
      </button>
    `;
  }).join('');

  listEl.querySelectorAll('.group-item').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.activeGroupId = btn.dataset.groupId;
      ui.bulkPreview = null;
      renderAll();
    });
  });

  const toggleBtn = $('btnToggleGroup');
  if (toggleBtn && active) {
    toggleBtn.textContent = active.active === false ? 'Reactivar' : 'Archivar';
  }
}

function renderFilterOptions() {
  const sel = $('filterTag');
  if (!sel) return;
  const prev = sel.value || 'all';
  const base = [
    '<option value="all">Todas las etiquetas</option>',
    '<option value="__with__">Con algún apoyo</option>',
    '<option value="__none__">Sin apoyos asignados</option>'
  ];
  ui.data.supportTagCatalog.forEach(tag => {
    base.push(`<option value="${escapeHtml(tag.id)}">${escapeHtml(tag.label)}</option>`);
  });
  sel.innerHTML = base.join('');
  sel.value = Array.from(sel.options).some(o => o.value === prev) ? prev : 'all';
}

function renderRoster() {
  const active = getActiveGroup();
  const titleEl = $('activeGroupTitle');
  const metaEl = $('activeGroupMeta');
  const summaryEl = $('supportSummary');
  const listEl = $('studentList');

  if (!active) {
    titleEl.textContent = 'Sin grupos';
    metaEl.textContent = '';
    summaryEl.innerHTML = '<span class="muted">Crea un grupo para empezar.</span>';
    listEl.innerHTML = '';
    return;
  }

  const summary = getSupportSummary(ui.data, active.id);
  titleEl.textContent = active.name;
  metaEl.textContent = `${summary.totalStudents} ${summary.totalStudents === 1 ? 'código activo' : 'códigos activos'} · ${summary.studentsWithAnySupport} con apoyos funcionales`;

  if (summary.items.length === 0) {
    summaryEl.innerHTML = '<span class="muted">Sin etiquetas de apoyo asignadas todavía en este grupo.</span>';
  } else {
    summaryEl.innerHTML = summary.items.map(item => `
      <span class="summary-chip" title="${escapeHtml(item.description || '')}">
        <span class="summary-dot" style="background:${escapeHtml(item.color)}"></span>
        <span>${escapeHtml(item.summaryText)}</span>
      </span>
    `).join('');
  }

  const includeInactive = Boolean($('showInactiveStudents') && $('showInactiveStudents').checked);
  const query = String(($('searchStudent') && $('searchStudent').value) || '').trim().toLowerCase();
  const tagFilter = String(($('filterTag') && $('filterTag').value) || 'all');

  const students = getStudentsByGroup(ui.data, active.id, { includeInactive }).filter(st => {
    if (query) {
      const hay = `${st.code} ${st.note || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    if (tagFilter === '__with__') return st.supportTags.length > 0;
    if (tagFilter === '__none__') return st.supportTags.length === 0;
    if (tagFilter !== 'all') return st.supportTags.includes(tagFilter);
    return true;
  });

  if (!students.length) {
    listEl.innerHTML = '<div class="empty-state">No hay códigos que coincidan con el filtro actual.</div>';
    return;
  }

  listEl.innerHTML = students.map(st => {
    const nameCheck = looksLikePersonalName(st.code);
    const clinCheck = hasClinicalTerm(st.note);
    const chipsHtml = ui.data.supportTagCatalog.map(tag => {
      const selected = st.supportTags.includes(tag.id);
      const style = selected ? `style="background:${escapeHtml(tag.color)};"` : '';
      return `<button type="button" class="tag-chip ${selected ? 'selected' : ''}" ${style} data-code="${escapeHtml(st.code)}" data-tag="${escapeHtml(tag.id)}" aria-pressed="${selected}" title="${escapeHtml(tag.description || '')}">${escapeHtml(tag.label)}</button>`;
    }).join('');

    return `
      <article class="student-card ${st.active === false ? 'inactive' : ''}" data-student-code="${escapeHtml(st.code)}">
        <div class="student-row-top">
          <div class="student-code-badge">
            <span>${escapeHtml(st.code)}</span>
            ${st.active === false ? '<span class="pill-status pill-dup">Archivado</span>' : ''}
            ${nameCheck.suspicious ? `<span class="warn-tag" title="${escapeHtml(nameCheck.reason)}">⚠ Revisar RGPD</span>` : ''}
          </div>
          <div class="no-print" style="display:flex; gap:6px;">
            <button type="button" class="btn btn-sm" data-action="toggle-student" data-code="${escapeHtml(st.code)}">${st.active === false ? 'Reactivar' : 'Archivar'}</button>
            <button type="button" class="btn btn-danger btn-sm" data-action="delete-student" data-code="${escapeHtml(st.code)}">Eliminar</button>
          </div>
        </div>
        <div class="tag-chips" aria-label="Etiquetas funcionales de apoyo">${chipsHtml}</div>
        <div class="note-row">
          <input type="text" maxlength="160" value="${escapeHtml(st.note || '')}" data-action="student-note" data-code="${escapeHtml(st.code)}" placeholder="Nota breve operativa y no clínica (ej. sentar cerca de la pizarra)" aria-label="Nota para ${escapeHtml(st.code)}">
          ${clinCheck.found ? `<span class="warn-tag">⚠ Evitar término «${escapeHtml(clinCheck.match)}»</span>` : ''}
        </div>
      </article>
    `;
  }).join('');

  // Toggle chips de 1 toque
  listEl.querySelectorAll('.tag-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.code;
      const tagId = btn.dataset.tag;
      const st = ui.data.students.find(s => s.groupId === active.id && s.code === code);
      if (!st) return;
      const nextTags = st.supportTags.includes(tagId)
        ? st.supportTags.filter(t => t !== tagId)
        : [...st.supportTags, tagId];
      const res = upsertStudent(ui.data, {
        code: st.code,
        groupId: st.groupId,
        supportTags: nextTags
      });
      if (!res.error) persist(res.data);
    });
  });

  // Archivar / eliminar alumno
  listEl.querySelectorAll('[data-action="toggle-student"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const st = ui.data.students.find(s => s.groupId === active.id && s.code === btn.dataset.code);
      if (!st) return;
      const res = upsertStudent(ui.data, {
        code: st.code,
        groupId: st.groupId,
        active: st.active === false
      });
      if (!res.error) persist(res.data);
    });
  });

  listEl.querySelectorAll('[data-action="delete-student"]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!confirm(`¿Eliminar el código «${btn.dataset.code}» del grupo ${active.name}?`)) return;
      persist(removeStudent(ui.data, btn.dataset.code, active.id));
      showToast(`Código ${btn.dataset.code} eliminado.`, 'ok');
    });
  });

  // Nota breve no clínica
  listEl.querySelectorAll('[data-action="student-note"]').forEach(input => {
    let timer = null;
    input.addEventListener('change', () => {
      clearTimeout(timer);
      const val = input.value.trim();
      const check = hasClinicalTerm(val);
      if (check.found) {
        showToast(`Aviso RGPD: evita términos clínicos («${check.match}»). Usa indicaciones funcionales.`, 'warn');
      }
      const res = upsertStudent(ui.data, {
        code: input.dataset.code,
        groupId: active.id,
        note: val
      });
      if (!res.error) persist(res.data);
    });
  });
}

function renderCatalog() {
  const listEl = $('catalogList');
  if (!listEl) return;
  listEl.innerHTML = ui.data.supportTagCatalog.map(tag => `
    <div class="catalog-card">
      <div class="catalog-head">
        <span style="display:inline-flex; align-items:center; gap:7px; font-weight:700;">
          <span class="summary-dot" style="background:${escapeHtml(tag.color)}; width:11px; height:11px;"></span>
          ${escapeHtml(tag.label)}
        </span>
        <code style="font-size:0.72rem; color:#64748b;">${escapeHtml(tag.id)}</code>
      </div>
      <div class="muted" style="font-size:0.79rem;">${escapeHtml(tag.description || 'Sin descripción')}</div>
      <div style="display:flex; gap:6px; margin-top:4px;">
        <button type="button" class="btn btn-sm" data-edit-tag="${escapeHtml(tag.id)}">Editar</button>
        <button type="button" class="btn btn-danger btn-sm" data-del-tag="${escapeHtml(tag.id)}">Quitar</button>
      </div>
    </div>
  `).join('');

  listEl.querySelectorAll('[data-edit-tag]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tag = ui.data.supportTagCatalog.find(t => t.id === btn.dataset.editTag);
      if (!tag) return;
      $('tagIdInput').value = tag.id;
      $('tagLabelInput').value = tag.label;
      $('tagColorInput').value = tag.color;
      $('tagDescInput').value = tag.description || '';
      $('btnTagCancel').classList.remove('hidden');
      $('tagLabelInput').focus();
    });
  });

  listEl.querySelectorAll('[data-del-tag]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tag = ui.data.supportTagCatalog.find(t => t.id === btn.dataset.delTag);
      if (!tag) return;
      if (!confirm(`¿Quitar la etiqueta «${tag.label}» del catálogo y de los códigos asignados?`)) return;
      persist(removeSupportTag(ui.data, tag.id));
      showToast(`Etiqueta «${tag.label}» eliminada.`, 'ok');
    });
  });
}

function renderBulkPreview() {
  const area = $('bulkPreviewArea');
  if (!area) return;
  if (!ui.bulkPreview) {
    area.innerHTML = '';
    return;
  }
  const active = getActiveGroup();
  const { rows, counts } = ui.bulkPreview;
  if (!rows.length) {
    area.innerHTML = '<div class="empty-state" style="margin-top:10px;">No se detectaron códigos en el texto introducido.</div>';
    return;
  }

  area.innerHTML = `
    <div style="margin-top:12px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px;">
      <span class="muted">
        Total: <strong>${counts.total}</strong> ·
        Nuevos: <strong>${counts.newCount}</strong> ·
        Duplicados: <strong>${counts.duplicateCount}</strong> ·
        Posibles nombres propios: <strong>${counts.suspiciousCount}</strong>
      </span>
      <button id="btnConfirmBulk" type="button" class="btn btn-primary btn-sm">Confirmar importación en ${escapeHtml(active ? active.name : '')}</button>
    </div>
    ${counts.suspiciousCount > 0 ? '<div class="inline-warning" style="margin-top:8px;">Se han desmarcado automáticamente los elementos que parecen nombres propios (RGPD). Sustitúyelos por códigos anónimos si quieres importarlos.</div>' : ''}
    <div class="table-wrap">
      <table class="preview-table">
        <thead>
          <tr>
            <th style="width:42px;">Inc.</th>
            <th>Código a guardar</th>
            <th>Estado</th>
            <th>Detalle</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => {
            const pill = r.status === 'new'
              ? '<span class="pill-status pill-new">Nuevo</span>'
              : r.status === 'duplicate'
                ? '<span class="pill-status pill-dup">Duplicado</span>'
                : '<span class="pill-status pill-warn">Revisar RGPD</span>';
            return `
              <tr>
                <td><input type="checkbox" data-bulk-check="${escapeHtml(r.id)}" ${r.selected ? 'checked' : ''} ${r.status === 'duplicate' ? 'disabled' : ''}></td>
                <td><input type="text" data-bulk-code="${escapeHtml(r.id)}" value="${escapeHtml(r.code)}" ${r.status === 'duplicate' ? 'disabled' : ''} style="min-height:32px; padding:4px 8px; width:100%; max-width:220px;"></td>
                <td>${pill}</td>
                <td class="muted">${escapeHtml(r.status === 'duplicate' ? `Ya existe en ${r.duplicateSource}` : (r.reason || 'Válido como código anónimo'))}</td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;

  area.querySelectorAll('[data-bulk-check]').forEach(cb => {
    cb.addEventListener('change', () => {
      const row = ui.bulkPreview.rows.find(r => r.id === cb.dataset.bulkCheck);
      if (row) row.selected = cb.checked;
    });
  });

  area.querySelectorAll('[data-bulk-code]').forEach(inp => {
    inp.addEventListener('input', () => {
      const row = ui.bulkPreview.rows.find(r => r.id === inp.dataset.bulkCode);
      if (!row) return;
      row.code = normalizeStudentCode(inp.value);
      const check = looksLikePersonalName(row.code);
      row.suspicious = check.suspicious;
      row.reason = check.reason;
    });
  });

  const confirmBtn = $('btnConfirmBulk');
  if (confirmBtn) {
    confirmBtn.addEventListener('click', () => {
      if (!active) return;
      const selectedRows = ui.bulkPreview.rows.filter(r => r.selected && r.code);
      if (!selectedRows.length) {
        showToast('No hay códigos seleccionados para importar.', 'warn');
        return;
      }
      const proposals = selectedRows.map(r => ({
        sourceApp: 'manual',
        groupName: active.name,
        code: r.code
      }));
      const merged = mergeImportedRoster(ui.data, proposals, { targetGroupId: active.id });
      persist(merged.data);
      ui.bulkPreview = null;
      $('bulkTextInput').value = '';
      renderBulkPreview();
      showToast(
        `Importados ${merged.addedStudents.length} códigos${merged.skippedDuplicates.length ? ` (${merged.skippedDuplicates.length} duplicados omitidos)` : ''}.`,
        'ok'
      );
      switchTab('roster');
    });
  }
}

function renderScanPreview() {
  const statusEl = $('scanSourcesStatus');
  const area = $('scanPreviewArea');
  if (!statusEl || !area) return;

  if (!ui.scanResult) {
    statusEl.textContent = 'Pulsa «Buscar en mis apps» para generar una vista previa sin modificar tus datos actuales.';
    area.innerHTML = '';
    return;
  }

  const { proposals, sourcesChecked, errors } = ui.scanResult;
  const localFound = sourcesChecked.filter(s => s.storage === 'local' && s.found).map(s => `${s.slug} (${s.count})`);
  const cloudFound = sourcesChecked.filter(s => s.storage === 'cloud' && s.found).map(s => `${s.slug} (${s.count})`);
  const statusParts = [];
  if (localFound.length) statusParts.push(`Local: ${localFound.join(', ')}`);
  if (cloudFound.length) statusParts.push(`Nube: ${cloudFound.join(', ')}`);
  if (!statusParts.length) statusParts.push('No se encontraron registros guardados en las apps escaneadas.');
  if (errors.length) statusParts.push(`Avisos: ${errors.join(' ')}`);
  statusEl.textContent = statusParts.join(' · ');

  if (!proposals.length) {
    area.innerHTML = '<div class="empty-state">No hay códigos disponibles para importar desde tus apps en este dispositivo.</div>';
    return;
  }

  const active = getActiveGroup();
  const suspiciousCount = proposals.filter(p => p.suspicious).length;

  area.innerHTML = `
    <div class="toolbar" style="justify-content:space-between; margin-top:8px;">
      <label class="muted" style="display:inline-flex; align-items:center; gap:6px;">
        Destino:
        <select id="scanTargetMode">
          <option value="origin" ${ui.scanTargetMode === 'origin' ? 'selected' : ''}>Mantener grupo de origen (crea si no existe)</option>
          <option value="active" ${ui.scanTargetMode === 'active' ? 'selected' : ''}>Importar todo a «${escapeHtml(active ? active.name : 'grupo activo')}»</option>
        </select>
      </label>
      <div style="display:flex; gap:6px;">
        <button id="btnScanSelectSafe" type="button" class="btn btn-sm">Marcar seguros</button>
        <button id="btnScanImport" type="button" class="btn btn-primary btn-sm">Importar seleccionados</button>
      </div>
    </div>
    ${suspiciousCount > 0 ? `<div class="inline-warning" style="margin-bottom:8px;">RGPD: ${suspiciousCount} entradas parecen nombres propios o etiquetas de ejemplo y vienen desmarcadas por defecto.</div>` : ''}
    <div class="table-wrap">
      <table class="preview-table">
        <thead>
          <tr>
            <th style="width:42px;">Inc.</th>
            <th>App</th>
            <th>Grupo detectado</th>
            <th>Código</th>
            <th>Estado</th>
          </tr>
        </thead>
        <tbody>
          ${proposals.map(p => {
            const sel = ui.scanSelection.get(p.id) || { selected: !p.suspicious, code: p.code };
            const pill = p.suspicious
              ? `<span class="pill-status pill-warn" title="${escapeHtml(p.reason)}">Revisar RGPD</span>`
              : '<span class="pill-status pill-new">Código válido</span>';
            return `
              <tr>
                <td><input type="checkbox" data-scan-check="${escapeHtml(p.id)}" ${sel.selected ? 'checked' : ''}></td>
                <td><strong>${escapeHtml(p.sourceApp)}</strong> <span class="muted">(${escapeHtml(p.sourceStorage)})</span></td>
                <td>${escapeHtml(p.groupName)}</td>
                <td><input type="text" data-scan-code="${escapeHtml(p.id)}" value="${escapeHtml(sel.code)}" style="min-height:32px; padding:4px 8px; width:100%; max-width:200px;"></td>
                <td>${pill}</td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;

  $('scanTargetMode').addEventListener('change', e => {
    ui.scanTargetMode = e.target.value;
  });

  area.querySelectorAll('[data-scan-check]').forEach(cb => {
    cb.addEventListener('change', () => {
      const id = cb.dataset.scanCheck;
      const cur = ui.scanSelection.get(id);
      if (cur) cur.selected = cb.checked;
    });
  });

  area.querySelectorAll('[data-scan-code]').forEach(inp => {
    inp.addEventListener('input', () => {
      const id = inp.dataset.scanCode;
      const cur = ui.scanSelection.get(id);
      if (cur) cur.code = normalizeStudentCode(inp.value);
    });
  });

  $('btnScanSelectSafe').addEventListener('click', () => {
    proposals.forEach(p => {
      const cur = ui.scanSelection.get(p.id);
      if (cur) cur.selected = !looksLikePersonalName(cur.code).suspicious;
    });
    renderScanPreview();
  });

  $('btnScanImport').addEventListener('click', () => {
    const selected = proposals
      .map(p => {
        const cur = ui.scanSelection.get(p.id);
        if (!cur || !cur.selected || !cur.code) return null;
        return { ...p, code: cur.code };
      })
      .filter(Boolean);

    if (!selected.length) {
      showToast('Marca al menos una fila en la vista previa antes de importar.', 'warn');
      return;
    }

    const merged = mergeImportedRoster(ui.data, selected, {
      targetGroupId: ui.scanTargetMode === 'active' && active ? active.id : null
    });
    persist(merged.data);
    showToast(
      `Importados ${merged.addedStudents.length} códigos` +
      `${merged.createdGroups.length ? `, ${merged.createdGroups.length} grupos nuevos` : ''}` +
      `${merged.skippedDuplicates.length ? ` (${merged.skippedDuplicates.length} duplicados omitidos)` : ''}.`,
      'ok'
    );
    switchTab('roster');
  });
}

function renderAll() {
  renderHeader();
  renderGroups();
  renderFilterOptions();
  renderRoster();
  renderCatalog();
  if (ui.activeTab === 'bulk') renderBulkPreview();
  if (ui.activeTab === 'apps') renderScanPreview();
}

function switchTab(tabId) {
  ui.activeTab = tabId;
  document.querySelectorAll('.tool-tab').forEach(btn => {
    const isAct = btn.dataset.tab === tabId;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-selected', String(isAct));
  });
  document.querySelectorAll('.tab-panel').forEach(sec => {
    sec.classList.toggle('hidden', sec.id !== `tab-${tabId}`);
  });
  if (tabId === 'bulk') renderBulkPreview();
  if (tabId === 'apps') renderScanPreview();
}

// =====================================================================
// Modal de grupo y sincronización Firebase opcional
// =====================================================================

function openGroupModal(group = null) {
  $('groupModalTitle').textContent = group ? 'Editar grupo' : 'Nuevo grupo';
  $('groupIdField').value = group ? group.id : '';
  $('groupNameField').value = group ? group.name : '';
  $('groupCourseField').value = group ? (group.course || '') : '';
  $('groupLabelField').value = group ? (group.label || '') : '';
  $('groupModal').classList.remove('hidden');
  setTimeout(() => $('groupNameField').focus(), 40);
}

function closeGroupModal() {
  $('groupModal').classList.add('hidden');
}

function updateSyncUi(mode, text) {
  const dot = $('syncDot');
  const txt = $('syncText');
  if (dot) dot.className = `status-dot ${mode === 'cloud' ? 'cloud' : mode === 'syncing' ? 'syncing' : ''}`.trim();
  if (txt) txt.textContent = text;
}

function setupCloudSync() {
  ui.sync = initCoreCloudSync({
    getState: () => ui.data,
    onRemoteState: remoteData => {
      ui.data = saveCoreData(remoteData, { uid: ui.uid, preserveTimestamp: true });
      renderAll();
      showToast('Listado actualizado desde la nube.', 'ok');
    },
    onStatusChange: (mode, label) => updateSyncUi(mode, label),
    onAuthChange: user => {
      const nextUid = user ? user.uid : null;
      const btnAuth = $('btnAuth');
      if (btnAuth) btnAuth.textContent = user ? 'Cerrar sesión' : 'Iniciar sesión Google';
      if (nextUid !== ui.uid) {
        ui.uid = nextUid;
        ui.data = loadCoreData({ uid: ui.uid });
        ui.activeGroupId = ui.data.groups[0] ? ui.data.groups[0].id : null;
        renderAll();
      }
    },
    onPermissionDenied: () => {
      showToast('Cuenta no autorizada para la nube. Continuando en modo local aislado.', 'warn');
    }
  });
  // Inicialización no bloqueante (modo local sigue funcionando aunque falle red o localhost)
  ui.sync.ensureInitialized().catch(() => {
    updateSyncUi('local', 'Modo local aislado');
  });
}

// =====================================================================
// Arranque y eventos
// =====================================================================

function bindEvents() {
  document.querySelectorAll('.tool-tab').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('.term-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      persist({ ...ui.data, activeTerm: btn.dataset.term });
    });
  });

  // Botón sesión Google
  $('btnAuth').addEventListener('click', async () => {
    if (!ui.sync) return;
    if (ui.sync.getUser()) {
      await ui.sync.signOut();
      showToast('Sesión cerrada. Modo local aislado.');
      return;
    }
    try {
      const res = await ui.sync.signInWithGoogle();
      if (!res.ok) showToast('Configuración Firebase no disponible en este entorno.', 'warn');
    } catch {
      showToast('No se pudo iniciar sesión en este dominio (normal en localhost).', 'warn');
    }
  });

  // Exportar / importar JSON
  $('btnExportJson').addEventListener('click', () => {
    const payload = buildCoreBackupPayload(ui.data);
    persist(payload);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `suitedocente_core_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Copia JSON descargada y fecha registrada.', 'ok');
  });

  $('inputImportJson').addEventListener('change', async ev => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const norm = normalizeCoreData(parsed);
      persist(norm);
      if (ui.sync && ui.sync.isConnected()) ui.sync.pushNow();
      showToast(`Copia restaurada: ${norm.groups.length} grupos y ${norm.students.length} códigos.`, 'ok');
    } catch {
      showToast('El archivo JSON no es válido.', 'err');
    }
  });

  // Grupos
  $('btnNewGroup').addEventListener('click', () => openGroupModal(null));
  $('btnEditGroup').addEventListener('click', () => {
    const active = getActiveGroup();
    if (active) openGroupModal(active);
  });
  $('btnToggleGroup').addEventListener('click', () => {
    const active = getActiveGroup();
    if (!active) return;
    persist(toggleGroupActive(ui.data, active.id));
  });
  $('btnDeleteGroup').addEventListener('click', () => {
    const active = getActiveGroup();
    if (!active) return;
    if (!confirm(`¿Eliminar el grupo «${active.name}» y sus códigos en este listado compartido?`)) return;
    const res = deleteGroup(ui.data, active.id);
    if (res.error) showToast(res.error, 'warn');
    else {
      persist(res.data);
      showToast(`Grupo «${active.name}» eliminado.`, 'ok');
    }
  });

  $('btnCancelGroupModal').addEventListener('click', closeGroupModal);
  $('groupModal').addEventListener('click', ev => {
    if (ev.target === $('groupModal')) closeGroupModal();
  });
  $('groupForm').addEventListener('submit', ev => {
    ev.preventDefault();
    const res = upsertGroup(ui.data, {
      id: $('groupIdField').value || undefined,
      name: $('groupNameField').value,
      course: $('groupCourseField').value,
      label: $('groupLabelField').value
    });
    if (res.error) {
      showToast(res.error, 'warn');
      return;
    }
    ui.activeGroupId = res.group.id;
    closeGroupModal();
    persist(res.data);
    showToast(`Grupo «${res.group.name}» guardado.`, 'ok');
  });

  // Alta rápida de código con aviso RGPD en vivo
  $('quickCodeInput').addEventListener('input', () => {
    const val = $('quickCodeInput').value;
    const check = looksLikePersonalName(val);
    const warnEl = $('quickCodeWarning');
    if (check.suspicious) {
      warnEl.textContent = `⚠ Aviso RGPD: ${check.reason}.`;
      warnEl.classList.remove('hidden');
    } else {
      warnEl.classList.add('hidden');
    }
  });

  $('quickAddForm').addEventListener('submit', ev => {
    ev.preventDefault();
    const active = getActiveGroup();
    if (!active) return;
    const rawCode = $('quickCodeInput').value;
    const res = upsertStudent(ui.data, { code: rawCode, groupId: active.id });
    if (res.error) {
      showToast(res.error, 'warn');
      return;
    }
    $('quickCodeInput').value = '';
    $('quickCodeWarning').classList.add('hidden');
    persist(res.data);
    if (res.nameWarning && res.nameWarning.suspicious) {
      showToast(`Añadido con aviso RGPD: ${res.nameWarning.reason}`, 'warn');
    } else {
      showToast(`Código ${res.student.code} añadido a ${active.name}.`, 'ok');
    }
  });

  // Filtros
  $('searchStudent').addEventListener('input', renderRoster);
  $('filterTag').addEventListener('change', renderRoster);
  $('showInactiveStudents').addEventListener('change', renderRoster);
  $('btnPrintRoster').addEventListener('click', () => window.print());

  // Importación masiva
  $('btnBulkPreview').addEventListener('click', () => {
    const active = getActiveGroup();
    if (!active) return;
    ui.bulkPreview = parseBulkCodesPreview(ui.data, $('bulkTextInput').value, active.id);
    renderBulkPreview();
  });

  $('bulkFileInput').addEventListener('change', async ev => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    const text = await file.text();
    $('bulkTextInput').value = text;
    const active = getActiveGroup();
    if (active) {
      ui.bulkPreview = parseBulkCodesPreview(ui.data, text, active.id);
      renderBulkPreview();
    }
  });

  $('btnBulkClear').addEventListener('click', () => {
    $('bulkTextInput').value = '';
    ui.bulkPreview = null;
    renderBulkPreview();
  });

  // Escaneo de solo lectura en apps existentes
  $('btnScanApps').addEventListener('click', async () => {
    const btn = $('btnScanApps');
    btn.disabled = true;
    btn.textContent = 'Buscando...';
    try {
      const res = await scanExistingAppsRoster({ syncController: ui.sync });
      ui.scanResult = res;
      ui.scanSelection = new Map();
      res.proposals.forEach(p => {
        ui.scanSelection.set(p.id, { selected: !p.suspicious, code: p.code });
      });
      renderScanPreview();
      showToast(`Escaneo completado: ${res.proposals.length} registros encontrados (solo lectura).`, 'ok');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Buscar en mis apps';
    }
  });

  // Catálogo editable de etiquetas
  $('btnTagCancel').addEventListener('click', () => {
    $('tagIdInput').value = '';
    $('tagLabelInput').value = '';
    $('tagDescInput').value = '';
    $('btnTagCancel').classList.add('hidden');
  });

  $('tagForm').addEventListener('submit', ev => {
    ev.preventDefault();
    const res = upsertSupportTag(ui.data, {
      id: $('tagIdInput').value || undefined,
      label: $('tagLabelInput').value,
      color: $('tagColorInput').value,
      description: $('tagDescInput').value
    });
    if (res.error) {
      showToast(res.error, 'warn');
      return;
    }
    $('tagIdInput').value = '';
    $('tagLabelInput').value = '';
    $('tagDescInput').value = '';
    $('btnTagCancel').classList.add('hidden');
    persist(res.data);
    showToast(`Etiqueta «${res.tag.label}» guardada.`, 'ok');
  });

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && !$('groupModal').classList.contains('hidden')) {
      closeGroupModal();
    }
  });
}

function init() {
  mountAppSwitcher({ currentSlug: 'alumnado' });
  ui.data = loadCoreData({ uid: null });
  ui.activeGroupId = ui.data.groups[0] ? ui.data.groups[0].id : null;
  bindEvents();
  renderAll();
  setupCloudSync();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
