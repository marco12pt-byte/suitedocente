// =====================================================================
// SuiteDocente · Puente reutilizable entre apps y el núcleo `core_app`
// - Lectura segura (local + Firestore solo lectura si hay sesión activa)
// - Chips discretos y no clínicos de apoyo (ocultos al imprimir)
// - Aviso de copias adaptadas DUA/lectura adaptada
// - Modal de vista previa obligatoria «Sincronizar con Alumnado único»
// =====================================================================

import { CORE_TOOL, resolveSuiteUrl } from './apps-registry.js';
import {
  getActiveGroups,
  getStudentsByGroup,
  loadCoreData,
  normalizeCoreData,
  normalizeStudentCode,
  saveCoreData
} from './core-store.js';

const FIREBASE_SDK_VERSION = '10.12.5';
const STYLE_ID = 'sd-core-bridge-css';

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanCodeForMatch(raw) {
  return normalizeStudentCode(String(raw || '').replace(/\s*\(ejemplo\)\s*$/i, '')).toLowerCase();
}

function normalizeMatchText(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[·•\-–—_/(),.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCourseTag(raw) {
  const m = String(raw || '').match(/([1-6])\s*[º°.]?\s*(?:ep|primaria)/i);
  if (m) return `${m[1]}ep`;
  const y = String(raw || '').match(/\by(?:ear)?\s*([2-7])\b/i);
  if (y) {
    const map = { 2: '1ep', 3: '2ep', 4: '3ep', 5: '4ep', 6: '5ep', 7: '6ep' };
    return map[y[1]] || '';
  }
  return '';
}

function groupMatchesHint(group, hint) {
  if (!group || !hint) return false;
  const h = normalizeMatchText(hint);
  if (!h) return false;
  const gName = normalizeMatchText(group.name);
  const gCourse = normalizeMatchText(group.course);
  const gLabel = normalizeMatchText(group.label);

  if (gName && (gName === h || gName.includes(h) || h.includes(gName))) return true;
  if (gLabel && h.split(' ').includes(gLabel)) return true;

  const hCourse = extractCourseTag(hint);
  const grCourse = extractCourseTag(group.course || group.name);
  if (hCourse && grCourse && hCourse === grCourse) {
    // Si ambos llevan letra de grupo (ej. A vs B), comprobar que no choquen
    const letterH = h.match(/\b([a-f])\b/i);
    const letterG = gName.match(/\b([a-f])\b/i);
    if (letterH && letterG && letterH[1] !== letterG[1]) return false;
    return true;
  }
  if (gCourse && h.includes(gCourse)) return true;
  return false;
}

export function ensureCoreBridgeStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.sd-support-chips {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  vertical-align: middle;
}
.sd-support-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid #dbe3f0;
  background: #f8fafc;
  color: #334155;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
}
.sd-support-chip--compact {
  padding: 1px 6px;
  font-size: 10px;
}
.sd-support-chip-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}
html.dark .sd-support-chip,
html[data-theme="dark"] .sd-support-chip,
body.dark .sd-support-chip,
.dark .sd-support-chip {
  background: #1e293b;
  border-color: #334155;
  color: #e2e8f0;
}

.sd-dua-notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid #c4b5fd;
  background: #f5f3ff;
  color: #4c1d95;
  font-size: 12px;
  line-height: 1.4;
  font-weight: 600;
}
html.dark .sd-dua-notice,
body.dark .sd-dua-notice,
.dark .sd-dua-notice {
  background: rgba(124, 58, 237, 0.14);
  border-color: rgba(167, 139, 250, 0.4);
  color: #ddd6fe;
}

.sd-core-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(15, 23, 42, 0.55);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14px;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
}
.sd-core-modal {
  width: min(560px, 100%);
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  border: 1px solid #dbe3f0;
  background: #ffffff;
  color: #0f172a;
  box-shadow: 0 22px 52px rgba(15, 23, 42, 0.28);
  overflow: hidden;
}
html.dark .sd-core-modal,
body.dark .sd-core-modal,
.dark .sd-core-modal {
  background: #0f172a;
  border-color: #334155;
  color: #f1f5f9;
}
.sd-core-modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 16px 18px;
  border-bottom: 1px solid #e2e8f0;
}
html.dark .sd-core-modal-head,
body.dark .sd-core-modal-head {
  border-color: #334155;
}
.sd-core-modal-head h3 {
  margin: 0;
  font-size: 1.02rem;
  font-weight: 800;
  color: #1e3a8a;
}
html.dark .sd-core-modal-head h3,
body.dark .sd-core-modal-head h3 {
  color: #93c5fd;
}
.sd-core-modal-head p {
  margin: 3px 0 0;
  font-size: 0.78rem;
  color: #64748b;
}
html.dark .sd-core-modal-head p,
body.dark .sd-core-modal-head p {
  color: #94a3b8;
}
.sd-core-modal-close {
  min-width: 34px;
  min-height: 34px;
  border-radius: 8px;
  border: 1px solid #dbe3f0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 1rem;
}
html.dark .sd-core-modal-close,
body.dark .sd-core-modal-close {
  border-color: #334155;
}
.sd-core-modal-body {
  padding: 16px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 0.85rem;
}
.sd-core-group-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sd-core-group-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid #dbe3f0;
  background: #f8fafc;
  cursor: pointer;
}
html.dark .sd-core-group-row,
body.dark .sd-core-group-row {
  background: #1e293b;
  border-color: #334155;
}
.sd-core-group-row input[type="checkbox"] {
  width: 17px;
  height: 17px;
  accent-color: #2563eb;
  flex-shrink: 0;
}
.sd-core-preview-box {
  padding: 11px 13px;
  border-radius: 10px;
  border: 1px solid #bfdbfe;
  background: #eff6ff;
  color: #1e3a8a;
  font-size: 0.8rem;
  line-height: 1.45;
}
html.dark .sd-core-preview-box,
body.dark .sd-core-preview-box {
  background: rgba(37, 99, 235, 0.14);
  border-color: rgba(96, 165, 250, 0.4);
  color: #dbeafe;
}
.sd-core-option-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 0.8rem;
  cursor: pointer;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
}
html.dark .sd-core-option-row,
body.dark .sd-core-option-row {
  border-color: #334155;
}
.sd-core-modal-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 13px 18px;
  border-top: 1px solid #e2e8f0;
}
html.dark .sd-core-modal-foot,
body.dark .sd-core-modal-foot {
  border-color: #334155;
}
.sd-core-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 14px;
  border-radius: 10px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #0f172a;
  font-size: 0.82rem;
  font-weight: 700;
  cursor: pointer;
  text-decoration: none;
}
html.dark .sd-core-btn,
body.dark .sd-core-btn {
  background: #1e293b;
  border-color: #475569;
  color: #f1f5f9;
}
.sd-core-btn--primary {
  background: #1e3a8a;
  border-color: #1e3a8a;
  color: #ffffff;
}
.sd-core-btn--primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.sd-core-btn--link {
  margin-right: auto;
  border-color: transparent;
  background: transparent;
  color: #2563eb;
  padding-left: 4px;
}
html.dark .sd-core-btn--link,
body.dark .sd-core-btn--link {
  color: #93c5fd;
}
@media print {
  .sd-support-chips,
  .sd-support-chip,
  .sd-dua-notice,
  .sd-core-modal-backdrop {
    display: none !important;
  }
}
`;
  document.head.appendChild(style);
}

/**
 * Carga `core_app` en modo solo lectura: primero caché local y, si hay sesión
 * Firebase activa, consulta `core_app/{uid}` con `getDoc` sin bloquear ni escribir.
 */
export async function fetchCoreDataForApp({ uid = null } = {}) {
  ensureCoreBridgeStyles();

  let data = loadCoreData({ uid });
  if (uid && !data.updatedAt) {
    // Fallback de solo lectura si el usuario aún no abrió /alumnado/ con sesión
    const localFallback = loadCoreData({ uid: null });
    if (localFallback && (localFallback.updatedAt || (localFallback.students && localFallback.students.length))) {
      data = localFallback;
    }
  }

  if (uid) {
    try {
      const [appMod, fsMod] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`)
      ]);
      const apps = appMod.getApps();
      if (apps.length) {
        const db = fsMod.getFirestore(apps[0]);
        const snap = await fsMod.getDoc(fsMod.doc(db, 'core_app', uid));
        if (snap.exists()) {
          const remote = normalizeCoreData(snap.data());
          const remoteTs = remote.updatedAt ? Date.parse(remote.updatedAt) : 0;
          const localTs = data && data.updatedAt ? Date.parse(data.updatedAt) : 0;
          if (remoteTs >= localTs) {
            data = saveCoreData(remote, { uid, preserveTimestamp: true });
          }
        }
      }
    } catch {
      // Modo local degradado: sin red o bloqueado en localhost
    }
  }

  return normalizeCoreData(data);
}

/**
 * Indica si existen datos reales guardados en `core_datos` (o en sesión).
 */
export function hasSavedCoreData({ uid = null } = {}) {
  try {
    if (uid && window.localStorage.getItem(`core_datos__${uid}`) !== null) return true;
    return window.localStorage.getItem('core_datos') !== null;
  } catch {
    return false;
  }
}

/**
 * Devuelve las etiquetas funcionales de un código anónimo según `core_app`.
 * Prioriza el grupo que coincida con `groupHint` (`name`, `course`, `label`).
 */
export function getStudentSupportTags(coreData, studentCode, groupHint = '') {
  const cleanCode = cleanCodeForMatch(studentCode);
  if (!cleanCode || !coreData || !Array.isArray(coreData.students)) return [];

  const catalogById = new Map(
    (Array.isArray(coreData.supportTagCatalog) ? coreData.supportTagCatalog : []).map(t => [t.id, t])
  );
  const activeGroups = getActiveGroups(coreData);
  const matchedGroupIds = groupHint
    ? new Set(activeGroups.filter(g => groupMatchesHint(g, groupHint)).map(g => g.id))
    : new Set();

  let student = null;
  if (matchedGroupIds.size > 0) {
    student = coreData.students.find(
      s => s.active !== false && matchedGroupIds.has(s.groupId) && cleanCodeForMatch(s.code) === cleanCode
    ) || null;
  }
  if (!student) {
    student = coreData.students.find(
      s => s.active !== false && cleanCodeForMatch(s.code) === cleanCode
    ) || null;
  }
  if (!student || !Array.isArray(student.supportTags) || !student.supportTags.length) return [];

  return student.supportTags
    .map(id => catalogById.get(id))
    .filter(Boolean);
}

/**
 * Devuelve el HTML escapado de los chips discretos de apoyo (ocultos en `@media print`).
 */
export function renderSupportChipsHtml(tags, { compact = true } = {}) {
  if (!Array.isArray(tags) || !tags.length) return '';
  ensureCoreBridgeStyles();
  const cls = compact ? 'sd-support-chip sd-support-chip--compact' : 'sd-support-chip';
  return `<span class="sd-support-chips no-print" aria-label="Etiquetas funcionales de apoyo">${tags
    .map(tag => `<span class="${cls}" title="${escapeHtml(tag.description || tag.label)}"><span class="sd-support-chip-dot" style="background:${escapeHtml(tag.color || '#64748b')}"></span>${escapeHtml(tag.label)}</span>`)
    .join('')}</span>`;
}

/**
 * Cuenta cuántos códigos de un curso/grupo en `core_app` tienen `lectura_adaptada`
 * para avisar cuántas copias adaptadas/DUA preparar en `lectura/`.
 */
export function getAdaptedReadingNotice(coreData, { grade = '', groupName = '' } = {}) {
  if (!coreData || !Array.isArray(coreData.groups)) {
    return { count: 0, totalStudents: 0, matchedGroups: [], message: '' };
  }
  const activeGroups = getActiveGroups(coreData);
  const hints = [groupName, grade].filter(Boolean);
  let matchedGroups = [];

  if (hints.length) {
    matchedGroups = activeGroups.filter(g => hints.some(h => groupMatchesHint(g, h)));
    // Si hay coincidencia exacta con groupName, priorizarla para no mezclar cursos
    if (groupName) {
      const exact = matchedGroups.filter(g => normalizeMatchText(g.name) === normalizeMatchText(groupName));
      if (exact.length) matchedGroups = exact;
    }
  }
  if (!matchedGroups.length && grade) {
    const courseTag = extractCourseTag(grade);
    matchedGroups = activeGroups.filter(g => extractCourseTag(g.course || g.name) === courseTag);
  }

  let count = 0;
  let totalStudents = 0;
  const seenCodes = new Set();
  matchedGroups.forEach(g => {
    getStudentsByGroup(coreData, g.id, { includeInactive: false }).forEach(st => {
      const k = cleanCodeForMatch(st.code);
      if (seenCodes.has(k)) return;
      seenCodes.add(k);
      totalStudents += 1;
      if (Array.isArray(st.supportTags) && st.supportTags.includes('lectura_adaptada')) {
        count += 1;
      }
    });
  });

  if (count === 0) {
    return { count: 0, totalStudents, matchedGroups, message: '' };
  }
  const groupLabel = matchedGroups.length === 1
    ? matchedGroups[0].name
    : (grade || 'este grupo');
  const codeWord = count === 1 ? 'código' : 'códigos';
  const copyWord = count === 1 ? 'copia adaptada' : 'copias adaptadas';
  return {
    count,
    totalStudents,
    matchedGroups,
    message: `Este grupo (${groupLabel}) tiene ${count} ${codeWord} con lectura adaptada/DUA → preparar ${count} ${copyWord}.`
  };
}

/**
 * Abre un modal accesible con vista previa obligatoria antes de sincronizar grupos
 * y códigos anónimos desde `core_app` (siempre no destructivo).
 */
export function openCoreSyncPreviewModal({
  appTitle = 'esta aplicación',
  coreData = null,
  showAdaptOption = false,
  adaptOptionLabel = 'Marcar automáticamente medidas de acceso para códigos con apoyos (sin pisar marcas manuales previas)',
  adaptOptionDefault = false,
  showCreateGroupOption = false,
  createGroupLabel = 'Crear curso/grupo nuevo si no coincide con ninguno existente',
  createGroupDefault = true,
  computePreview = () => ({ lines: [], totalNewCodes: 0, totalNewGroups: 0 }),
  onConfirm = () => {}
} = {}) {
  ensureCoreBridgeStyles();

  const prevModal = document.getElementById('sd-core-sync-modal');
  if (prevModal) prevModal.remove();

  const groups = getActiveGroups(coreData || {});
  const coreUrl = resolveSuiteUrl(CORE_TOOL.relPath);
  const selectedIds = new Set(groups.map(g => g.id));

  const backdrop = document.createElement('div');
  backdrop.id = 'sd-core-sync-modal';
  backdrop.className = 'sd-core-modal-backdrop no-print';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'sd-core-sync-title');

  const groupRowsHtml = groups.length
    ? groups.map(g => {
        const count = getStudentsByGroup(coreData, g.id, { includeInactive: false }).length;
        const sub = [g.course, g.label].filter(Boolean).join(' · ');
        return `
          <label class="sd-core-group-row">
            <span style="display:flex; align-items:center; gap:10px; min-width:0;">
              <input type="checkbox" data-sd-core-group="${escapeHtml(g.id)}" checked>
              <span style="min-width:0;">
                <strong style="display:block; font-size:0.86rem;">${escapeHtml(g.name)}</strong>
                ${sub ? `<span style="font-size:0.75rem; color:#64748b;">${escapeHtml(sub)}</span>` : ''}
              </span>
            </span>
            <span style="font-size:0.76rem; font-weight:700; white-space:nowrap;">${count} ${count === 1 ? 'código' : 'códigos'}</span>
          </label>
        `;
      }).join('')
    : `<div class="sd-core-preview-box">No hay grupos activos guardados en <strong>Alumnado único</strong> todavía. Puedes gestionarlos desde <a href="${escapeHtml(coreUrl)}" style="font-weight:700; color:inherit; text-decoration:underline;">/alumnado/</a>.</div>`;

  backdrop.innerHTML = `
    <div class="sd-core-modal">
      <div class="sd-core-modal-head">
        <div>
          <h3 id="sd-core-sync-title">Sincronizar con Alumnado único</h3>
          <p>Trae grupos y códigos anónimos a ${escapeHtml(appTitle)} sin borrar alumnos ni evaluaciones existentes.</p>
        </div>
        <button type="button" class="sd-core-modal-close" data-sd-core-close aria-label="Cerrar">✕</button>
      </div>
      <div class="sd-core-modal-body">
        <div class="sd-core-group-list">${groupRowsHtml}</div>
        ${showCreateGroupOption && groups.length ? `
          <label class="sd-core-option-row">
            <input type="checkbox" id="sd-core-opt-create" ${createGroupDefault ? 'checked' : ''} style="margin-top:2px; accent-color:#2563eb;">
            <span>${escapeHtml(createGroupLabel)}</span>
          </label>
        ` : ''}
        ${showAdaptOption && groups.length ? `
          <label class="sd-core-option-row">
            <input type="checkbox" id="sd-core-opt-adapt" ${adaptOptionDefault ? 'checked' : ''} style="margin-top:2px; accent-color:#2563eb;">
            <span>${escapeHtml(adaptOptionLabel)}</span>
          </label>
        ` : ''}
        <div id="sd-core-preview-box" class="sd-core-preview-box"></div>
      </div>
      <div class="sd-core-modal-foot">
        <a href="${escapeHtml(coreUrl)}" class="sd-core-btn sd-core-btn--link">Gestionar en /alumnado/ →</a>
        <button type="button" class="sd-core-btn" data-sd-core-close>Cancelar</button>
        <button type="button" id="sd-core-confirm-btn" class="sd-core-btn sd-core-btn--primary" ${groups.length ? '' : 'disabled'}>Aplicar sincronización</button>
      </div>
    </div>
  `;

  const closeModal = () => {
    document.removeEventListener('keydown', onEsc);
    backdrop.remove();
  };
  const onEsc = (ev) => {
    if (ev.key === 'Escape') closeModal();
  };

  const getOpts = () => {
    const createEl = backdrop.querySelector('#sd-core-opt-create');
    const adaptEl = backdrop.querySelector('#sd-core-opt-adapt');
    return {
      createMissingGroups: createEl ? createEl.checked : Boolean(createGroupDefault),
      syncAdaptedAccess: adaptEl ? adaptEl.checked : Boolean(adaptOptionDefault)
    };
  };

  const updatePreview = () => {
    const box = backdrop.querySelector('#sd-core-preview-box');
    const confirmBtn = backdrop.querySelector('#sd-core-confirm-btn');
    const selectedGroups = groups.filter(g => selectedIds.has(g.id));
    if (!groups.length) {
      box.textContent = 'Sin datos de Alumnado único para sincronizar. La app sigue funcionando normalmente en modo autónomo.';
      if (confirmBtn) confirmBtn.disabled = true;
      return;
    }
    if (!selectedGroups.length) {
      box.textContent = 'Marca al menos un grupo para ver la vista previa de cambios.';
      if (confirmBtn) confirmBtn.disabled = true;
      return;
    }
    const preview = computePreview(selectedGroups, getOpts()) || { lines: [] };
    const lines = Array.isArray(preview.lines) ? preview.lines : [];
    box.innerHTML = `
      <strong>Vista previa (no destructiva):</strong>
      <ul style="margin:6px 0 0; padding-left:18px;">
        ${lines.map(l => `<li>${escapeHtml(l)}</li>`).join('')}
        <li><strong>0</strong> alumnos ni evaluaciones existentes se borrarán.</li>
      </ul>
    `;
    if (confirmBtn) confirmBtn.disabled = false;
  };

  backdrop.querySelectorAll('[data-sd-core-close]').forEach(el => el.addEventListener('click', closeModal));
  backdrop.addEventListener('click', ev => { if (ev.target === backdrop) closeModal(); });
  backdrop.querySelectorAll('[data-sd-core-group]').forEach(cb => {
    cb.addEventListener('change', () => {
      const id = cb.getAttribute('data-sd-core-group');
      if (cb.checked) selectedIds.add(id);
      else selectedIds.delete(id);
      updatePreview();
    });
  });
  const optCreate = backdrop.querySelector('#sd-core-opt-create');
  const optAdapt = backdrop.querySelector('#sd-core-opt-adapt');
  if (optCreate) optCreate.addEventListener('change', updatePreview);
  if (optAdapt) optAdapt.addEventListener('change', updatePreview);

  const confirmBtn = backdrop.querySelector('#sd-core-confirm-btn');
  if (confirmBtn) {
    confirmBtn.addEventListener('click', () => {
      const selectedGroups = groups.filter(g => selectedIds.has(g.id));
      if (!selectedGroups.length) return;
      onConfirm(selectedGroups, getOpts());
      closeModal();
    });
  }

  document.addEventListener('keydown', onEsc);
  document.body.appendChild(backdrop);
  updatePreview();
}

export { getActiveGroups, getStudentsByGroup };
