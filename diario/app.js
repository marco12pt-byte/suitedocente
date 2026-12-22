import { createFirebaseSync, EMBEDDED_FIREBASE_CONFIG } from '../shared/firebase.js';
import { mountAppSwitcher } from '../shared/app-switcher.js';
import {
  CHART_LAYERS,
  baseChartOptions,
  computeTrend,
  createBarDataset,
  createLineDataset,
  createRefLineDataset,
  formatDecimal,
  formatShortDate as fmtChartDate,
  getChartTheme,
  renderKpiStrip,
  setChartEmptyState
} from '../shared/charts-theme.js';
import {
  fetchCoreDataForApp,
  getActiveGroups,
  getStudentsByGroup,
  getStudentSupportTags,
  openCoreSyncPreviewModal,
  renderSupportChipsHtml
} from '../shared/core-bridge.js';

const STORAGE_KEY_OFFLINE_QUEUE = 'diario_offline_queue';
let coreData = null;
let offlineQueue = [];

function loadOfflineQueue() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_OFFLINE_QUEUE);
    const parsed = raw ? JSON.parse(raw) : [];
    offlineQueue = Array.isArray(parsed) ? parsed.filter((x) => x && x.id && x.entry) : [];
  } catch (_) {
    offlineQueue = [];
  }
  renderOfflineQueueBar();
}

function persistOfflineQueue() {
  try {
    window.localStorage.setItem(STORAGE_KEY_OFFLINE_QUEUE, JSON.stringify(offlineQueue));
  } catch (_) {}
  renderOfflineQueueBar();
}

function enqueueOfflineEntries(entries = []) {
  const map = new Map(offlineQueue.map((item) => [item.id, item]));
  entries.forEach((entry) => {
    if (!entry || !entry.id) return;
    const prev = map.get(entry.id);
    const nextTs = Date.parse(entry.updatedAt || entry.createdAt || 0) || Date.now();
    const prevTs = prev ? (Date.parse(prev.updatedAt || 0) || 0) : 0;
    if (!prev || nextTs >= prevTs) {
      map.set(entry.id, { id: entry.id, updatedAt: entry.updatedAt || new Date().toISOString(), entry: { ...entry } });
    }
  });
  offlineQueue = Array.from(map.values());
  persistOfflineQueue();
}

function clearOfflineQueue() {
  if (!offlineQueue.length) return;
  offlineQueue = [];
  persistOfflineQueue();
}

function mergePendingQueueIntoState() {
  if (!offlineQueue.length) return false;
  let changed = false;
  const byId = new Map(state.entries.map((e) => [e.id, e]));
  offlineQueue.forEach((item) => {
    const existing = byId.get(item.id);
    const itemTs = Date.parse(item.updatedAt || item.entry.updatedAt || item.entry.createdAt || 0) || 0;
    const exTs = existing ? (Date.parse(existing.updatedAt || existing.createdAt || 0) || 0) : -1;
    if (!existing || itemTs > exTs) {
      if (existing) {
        const idx = state.entries.findIndex((e) => e.id === item.id);
        if (idx >= 0) state.entries[idx] = { ...item.entry };
      } else {
        state.entries.unshift({ ...item.entry });
      }
      changed = true;
    }
  });
  return changed;
}

function renderOfflineQueueBar() {
  const bar = $('offline-queue-bar');
  const txt = $('offline-queue-text');
  const btn = $('btn-flush-queue');
  if (!bar || !txt) return;
  const n = offlineQueue.length;
  bar.classList.toggle('hidden', n === 0);
  if (n > 0) {
    const statusHint = navigator.onLine ? (cloudSync.isConnected() ? 'listos para subir' : 'guardados en local') : 'sin conexión';
    txt.textContent = `⏳ ${n} ${n === 1 ? 'pendiente' : 'pendientes'} de sincronizar (${statusHint})`;
    if (btn) btn.disabled = !navigator.onLine;
  }
}

async function flushOfflineQueue({ manual = false } = {}) {
  if (!offlineQueue.length) {
    if (manual) showToast('No hay apuntes pendientes en la cola.', 'success');
    return;
  }
  if (!navigator.onLine) {
    if (manual) showToast('Sigues sin conexión. Los apuntes permanecen seguros en la cola local.', 'info');
    renderOfflineQueueBar();
    return;
  }
  mergePendingQueueIntoState();
  if (cloudSync.isConnected()) {
    try {
      await cloudSync.pushNow();
      clearOfflineQueue();
      if (manual) showToast('Cola sincronizada con la nube.', 'success');
    } catch (_) {
      renderOfflineQueueBar();
      if (manual) showToast('No se pudo subir aún. Se reintentará al recuperar conexión.', 'error');
    }
  } else {
    if (manual) {
      showToast('Apuntes guardados en este navegador. Inicia sesión con Google para subirlos a la nube.', 'info');
    }
    renderOfflineQueueBar();
  }
}

function getBlindSpotRows(groupId, termFilter) {
  const threshold = Number(state.config.blindSpotDays) === 21 ? 21 : 14;
  return getStudentCoverage(groupId, termFilter).filter((r) => r.count === 0 || (typeof r.daysAgo === 'number' && r.daysAgo >= threshold));
}

function extractGradeFromCoreGroup(group) {
  const m = `${(group && group.course) || ''} ${(group && group.name) || ''}`.match(/([1-6])\s*[º°.]?\s*(?:ep|primaria)/i);
  return m ? `${m[1]}º EP` : '3º EP';
}

function findMatchingDiarioGroup(group) {
  const gName = String((group && group.name) || '').trim().toLowerCase();
  return state.groups.find((g) => g.name.toLowerCase() === gName) ||
    state.groups.find((g) => g.coreGroupId && g.coreGroupId === group.id) ||
    null;
}

function populateNewGroupCoreSelect() {
  const sel = $('new-group-core-group');
  if (!sel) return;
  const groups = getActiveGroups(coreData || {});
  sel.innerHTML = '<option value="">Sin precargar códigos</option>' +
    groups.map((g) => {
      const cnt = getStudentsByGroup(coreData, g.id, { includeInactive: false }).length;
      return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${cnt})</option>`;
    }).join('');
}

function refreshCoreData(uid = null) {
  return fetchCoreDataForApp({ uid })
    .then((data) => {
      coreData = data;
      populateNewGroupCoreSelect();
      if (ui.activeView === 'quick') renderQuickView();
      else if (ui.activeView === 'history') renderHistoryView();
      else if (ui.activeView === 'summary') renderSummaryView();
      return data;
    })
    .catch(() => coreData);
}

function openDiarioCoreSync() {
  openCoreSyncPreviewModal({
    appTitle: 'Diario de Aula',
    coreData,
    showCreateGroupOption: true,
    createGroupLabel: 'Crear grupo nuevo si no coincide con ninguno existente',
    createGroupDefault: true,
    computePreview(selectedGroups, opts) {
      const lines = [];
      selectedGroups.forEach((g) => {
        const csList = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        const match = findMatchingDiarioGroup(g);
        if (!match) {
          lines.push(opts.createMissingGroups
            ? `Nuevo grupo «${g.name}»: se precargarán ${csList.length} código(s).`
            : `«${g.name}»: sin grupo coincidente (omitido).`);
          return;
        }
        const existing = new Set(match.students.map((c) => c.toLowerCase()));
        const toAdd = csList.filter((cs) => !existing.has(cs.code.toLowerCase())).length;
        lines.push(`«${match.name}»: +${toAdd} código(s) nuevo(s).`);
      });
      return { lines };
    },
    onConfirm(selectedGroups, opts) {
      let created = 0;
      let added = 0;
      selectedGroups.forEach((g) => {
        const csList = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        let target = findMatchingDiarioGroup(g);
        if (!target) {
          if (!opts.createMissingGroups) return;
          target = { id: uid('grp'), name: g.name, grade: extractGradeFromCoreGroup(g), students: [], coreGroupId: g.id };
          state.groups.push(target);
          created++;
        }
        const existing = new Set(target.students.map((c) => c.toLowerCase()));
        csList.forEach((cs) => {
          if (!existing.has(cs.code.toLowerCase())) {
            target.students.push(cs.code);
            existing.add(cs.code.toLowerCase());
            added++;
          }
        });
      });
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      showToast(`Sincronizado: +${added} código(s)${created ? `, +${created} grupo(s)` : ''}.`, 'success');
    }
  });
}

// ============================================================================
// CONSTANTES DE AISLAMIENTO POR SLUG ('diario')
// ============================================================================
const SLUG = 'diario';
const SCHEMA_VERSION = 1;
const STORAGE_KEY_DATA = `${SLUG}_datos`;
const STORAGE_KEY_CONFIG = `${SLUG}_config`;
const STORAGE_KEY_PRIVATE_AI = `${SLUG}_private_ai`;
const STORAGE_KEY_CORRUPT = `${SLUG}_corrupto_backup`;
const DEFAULT_AI_MODEL = 'gemini-3.8-flash';
const DEFAULT_GROUP_ID = 'grp_3epa_default';

const SUBJECTS = ['Lengua', 'Sociales', 'Tutoría', 'Otra'];
const TERMS = ['T1', 'T2', 'T3'];
const POLARITIES = {
  positive: { label: 'Logro / positivo', short: 'Logro' },
  neutral: { label: 'Neutral / observación', short: 'Neutral' },
  attention: { label: 'Atención / apoyo', short: 'Atención' }
};
const CATEGORY_COLORS = ['sky', 'indigo', 'emerald', 'teal', 'amber', 'slate'];
const COLOR_DOT_VAR = {
  sky: 'var(--cat-sky-dot)',
  indigo: 'var(--cat-indigo-dot)',
  emerald: 'var(--cat-emerald-dot)',
  teal: 'var(--cat-teal-dot)',
  amber: 'var(--cat-amber-dot)',
  slate: 'var(--cat-slate-dot)'
};

// ============================================================================
// CATÁLOGO INICIAL DE 6 CATEGORÍAS Y ETIQUETAS RÁPIDAS
// ============================================================================
function buildDefaultCatalog() {
  return [
    {
      id: 'cat_participacion',
      name: 'Participación',
      color: 'sky',
      hidden: false,
      tags: [
        { id: 'tag_part_pareja', label: 'Participa en pareja', polarity: 'positive', hidden: false },
        { id: 'tag_part_grupo', label: 'Interviene en gran grupo', polarity: 'positive', hidden: false },
        { id: 'tag_part_escucha', label: 'Escucha activa y turno', polarity: 'positive', hidden: false },
        { id: 'tag_part_duda', label: 'Cuesta intervenir en voz alta', polarity: 'attention', hidden: false },
        { id: 'tag_part_pregunta', label: 'Plantea preguntas relevantes', polarity: 'positive', hidden: false }
      ]
    },
    {
      id: 'cat_lecto',
      name: 'Lectoescritura / Hábitos',
      color: 'indigo',
      hidden: false,
      tags: [
        { id: 'tag_lecto_fluida', label: 'Lectura fluida y comprensiva', polarity: 'positive', hidden: false },
        { id: 'tag_lecto_revisa', label: 'Revisa y cuida presentación', polarity: 'positive', hidden: false },
        { id: 'tag_lecto_enunciado', label: 'Lee el enunciado con prisa', polarity: 'attention', hidden: false },
        { id: 'tag_lecto_limpieza', label: 'Mejorar orden o legibilidad', polarity: 'attention', hidden: false },
        { id: 'tag_lecto_ideas', label: 'Organiza bien las ideas', polarity: 'positive', hidden: false }
      ]
    },
    {
      id: 'cat_autonomia',
      name: 'Autonomía y error',
      color: 'emerald',
      hidden: false,
      tags: [
        { id: 'tag_auto_error', label: 'Gestiona bien el error', polarity: 'positive', hidden: false },
        { id: 'tag_auto_inicia', label: 'Inicia la tarea con autonomía', polarity: 'positive', hidden: false },
        { id: 'tag_auto_bloqueo', label: 'Se bloquea al iniciar', polarity: 'attention', hidden: false },
        { id: 'tag_auto_frustracion', label: 'Necesita calma ante el error', polarity: 'attention', hidden: false },
        { id: 'tag_auto_pide_ayuda', label: 'Pide ayuda a tiempo', polarity: 'positive', hidden: false }
      ]
    },
    {
      id: 'cat_cooperativo',
      name: 'Cooperativo / Convivencia',
      color: 'teal',
      hidden: false,
      tags: [
        { id: 'tag_coop_ayuda', label: 'Ayuda a compañeros', polarity: 'positive', hidden: false },
        { id: 'tag_coop_rol', label: 'Cumple su rol en equipo', polarity: 'positive', hidden: false },
        { id: 'tag_coop_respeta', label: 'Trato respetuoso en clase', polarity: 'positive', hidden: false },
        { id: 'tag_coop_acuerdo', label: 'Cuesta aceptar acuerdos', polarity: 'attention', hidden: false }
      ]
    },
    {
      id: 'cat_apoyos',
      name: 'Apoyos / ILP',
      color: 'amber',
      hidden: false,
      tags: [
        { id: 'tag_ilp_visual', label: 'Necesita apoyo visual', polarity: 'neutral', hidden: false },
        { id: 'tag_ilp_pasos', label: 'Funciona con pautas paso a paso', polarity: 'neutral', hidden: false },
        { id: 'tag_ilp_confirmacion', label: 'Agradece confirmación inicial', polarity: 'neutral', hidden: false },
        { id: 'tag_ilp_foco', label: 'Necesita reconducir la atención', polarity: 'attention', hidden: false },
        { id: 'tag_ilp_reto', label: 'Disfruta con retos de ampliación', polarity: 'positive', hidden: false }
      ]
    },
    {
      id: 'cat_material',
      name: 'Deberes / Material',
      color: 'slate',
      hidden: false,
      tags: [
        { id: 'tag_mat_completo', label: 'Material y agenda al día', polarity: 'positive', hidden: false },
        { id: 'tag_mat_pendiente', label: 'Material o deberes pendientes', polarity: 'attention', hidden: false },
        { id: 'tag_mat_puntual', label: 'Entrega tarea en plazo', polarity: 'positive', hidden: false },
        { id: 'tag_mat_registro', label: 'Anota tareas en la agenda', polarity: 'neutral', hidden: false }
      ]
    }
  ];
}

// ============================================================================
// DATOS DEMO ANONIMIZADOS (updatedAt = null para no pisar Firestore)
// ============================================================================
function buildInitialGroups() {
  return [
    {
      id: DEFAULT_GROUP_ID,
      name: '3º EP · A',
      grade: '3º EP',
      students: ['EP3-01', 'EP3-02', 'EP3-03', 'EP3-04', 'EP3-05', 'EP3-06', 'EP3-07', 'EP3-08']
    }
  ];
}

function buildDemoEntries() {
  const now = Date.now();
  const hour = 3600000;
  const day = 86400000;
  const iso = (ms) => new Date(ms).toISOString();

  return [
    {
      id: 'demo_1',
      batchId: 'batch_demo_1',
      groupId: DEFAULT_GROUP_ID,
      studentCode: 'EP3-01',
      term: 'T1',
      subject: 'Lengua',
      polarity: 'positive',
      tagIds: ['tag_part_pareja', 'tag_coop_ayuda'],
      note: 'Aporta ideas claras en pareja y ayuda a explicar la consigna.',
      createdAt: iso(now - 2 * hour),
      updatedAt: iso(now - 2 * hour)
    },
    {
      id: 'demo_2',
      batchId: 'batch_demo_2',
      groupId: DEFAULT_GROUP_ID,
      studentCode: 'EP3-02',
      term: 'T1',
      subject: 'Lengua',
      polarity: 'attention',
      tagIds: ['tag_auto_bloqueo', 'tag_ilp_pasos'],
      note: 'Arranca con seguridad cuando se divide la actividad en dos pasos cortos.',
      createdAt: iso(now - 4 * hour),
      updatedAt: iso(now - 4 * hour)
    },
    {
      id: 'demo_3',
      batchId: 'batch_demo_3',
      groupId: DEFAULT_GROUP_ID,
      studentCode: 'EP3-01',
      term: 'T1',
      subject: 'Sociales',
      polarity: 'positive',
      tagIds: ['tag_auto_error', 'tag_lecto_ideas'],
      note: 'Corrige su esquema del mapa tras la revisión sin desanimarse.',
      createdAt: iso(now - 1 * day - 2 * hour),
      updatedAt: iso(now - 1 * day - 2 * hour)
    },
    {
      id: 'demo_4',
      batchId: 'batch_demo_4',
      groupId: DEFAULT_GROUP_ID,
      studentCode: 'EP3-03',
      term: 'T1',
      subject: 'Tutoría',
      polarity: 'neutral',
      tagIds: ['tag_ilp_visual', 'tag_part_duda'],
      note: 'Gana confianza respondiendo primero con tarjeta visual de apoyo.',
      createdAt: iso(now - 1 * day - 5 * hour),
      updatedAt: iso(now - 1 * day - 5 * hour)
    },
    {
      id: 'demo_5',
      batchId: 'batch_demo_5',
      groupId: DEFAULT_GROUP_ID,
      studentCode: 'EP3-04',
      term: 'T1',
      subject: 'Lengua',
      polarity: 'attention',
      tagIds: ['tag_mat_pendiente', 'tag_lecto_enunciado'],
      note: 'Trae el cuaderno sin terminar y responde antes de releer la pregunta.',
      createdAt: iso(now - 3 * day),
      updatedAt: iso(now - 3 * day)
    },
    {
      id: 'demo_6',
      batchId: 'batch_demo_6',
      groupId: DEFAULT_GROUP_ID,
      studentCode: 'EP3-05',
      term: 'T1',
      subject: 'Sociales',
      polarity: 'positive',
      tagIds: ['tag_ilp_reto', 'tag_lecto_revisa'],
      note: 'Completa el ejercicio y propone un ejemplo extra bien redactado.',
      createdAt: iso(now - 5 * day),
      updatedAt: iso(now - 5 * day)
    }
  ];
}

const DEFAULT_CONFIG = {
  darkMode: false,
  syncAiKey: true,
  firebaseConfig: null,
  lastSyncAt: null,
  activeTerm: 'T1',
  blindSpotDays: 14
};

// ============================================================================
// ESTADO DE LA APLICACIÓN Y ESTADO DE UI
// ============================================================================
const state = {
  updatedAt: null, // null en datos demo para nunca pisar Firestore en dispositivo nuevo
  activeGroupId: DEFAULT_GROUP_ID,
  groups: [],
  catalog: [],
  entries: [],
  tutoringSheets: {}, // { `${groupId}__${studentCode}__${term}`: { date, nextDate, strengths, priority, agreement1, agreement2, followupNote, updatedAt } }
  config: { ...DEFAULT_CONFIG },
  privateAi: { apiKey: '', model: DEFAULT_AI_MODEL }
};

const ui = {
  activeView: 'quick', // quick | history | summary | analytics | settings
  analyticsGroupId: DEFAULT_GROUP_ID,
  analyticsTerm: 'all',
  analyticsStudent: 'all',
  quickTerm: 'T1',
  quickSelectedStudents: new Set(),
  quickSelectedTags: new Set(),
  quickCategoryFilter: 'all',
  quickSubject: '',
  quickPolarity: 'neutral',
  quickPolarityManual: false,
  rgpdDismissedFor: '',
  undoStack: [], // array de batchIds guardados en la sesión
  coverageSort: 'least', // least | code
  coverageOpen: true,
  onlyBlindSpots: false,
  filters: {
    groupId: 'all',
    term: 'all',
    studentCode: 'all',
    subject: 'all',
    categoryId: 'all',
    tagId: 'all',
    polarity: 'all',
    search: ''
  },
  summaryGroupId: DEFAULT_GROUP_ID,
  summaryStudentCode: '',
  summaryTerm: 'T1',
  summaryCheckedIds: new Set(),
  settingsGroupId: DEFAULT_GROUP_ID,
  editingEntryId: null,
  editingEntryTags: new Set(),
  aiController: null
};

let lastRemotePrivateAi = null;
let userExplicitlyClearedAiKey = false;

// ============================================================================
// UTILIDADES GENERALES
// ============================================================================
const $ = (id) => document.getElementById(id);

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function todayDateInput() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toDatetimeLocalValue(isoStr) {
  const d = isoStr ? new Date(isoStr) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function startOfLocalDay(dateObj) {
  const d = new Date(dateObj);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function getRelativeDayLabel(isoStr) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return 'Sin fecha';
  const diffDays = Math.round((startOfLocalDay(new Date()) - startOfLocalDay(d)) / 86400000);
  if (diffDays === 0) return 'Hoy';
  if (diffDays === 1) return 'Ayer';
  return d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function getDayKey(isoStr) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '0000-00-00';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatTime(isoStr) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}

function formatShortDate(isoStr) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatDateInputEs(dateStr) {
  if (!dateStr) return '—';
  const parts = String(dateStr).split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function showToast(message, type = 'info') {
  const container = $('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type === 'success' ? 'is-success' : type === 'error' ? 'is-error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

async function copyTextToClipboard(text) {
  const value = String(text || '');
  if (!value.trim()) return false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch (_) {}
  }
  const ta = document.createElement('textarea');
  ta.value = value;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (_) {}
  ta.remove();
  return ok;
}

// ============================================================================
// DETECTOR RGPD SUTIL DE POSIBLES NOMBRES PROPIOS (NO BLOQUEANTE)
// ============================================================================
const RGPD_SAFE_WORDS = new Set([
  // Asignaturas y ámbitos
  'lengua', 'castellana', 'sociales', 'naturales', 'ciencias', 'matemáticas', 'matematicas',
  'inglés', 'ingles', 'tutoría', 'tutoria', 'música', 'musica', 'plástica', 'plastica',
  'educación', 'educacion', 'física', 'fisica', 'religión', 'religion', 'valores', 'lectura',
  'escritura', 'dictado', 'dictados', 'cuaderno', 'cuadernos', 'ortografía', 'ortografia',
  'gramática', 'gramatica', 'vocabulario', 'oral', 'escrita',
  // Siglas y términos educativos
  'ilp', 'dua', 'dea', 'sen', 'eal', 'acnee', 'lomloe', 'ep', 'eso', 'tda', 'tdah',
  'tea', 't1', 't2', 't3', 'bocm', 'madrid', 'españa', 'espana', 'europa',
  'primaria', 'infantil', 'trimestre', 'curso', 'grupo', 'clase', 'aula', 'mesa', 'pizarra',
  'biblioteca', 'patio', 'agenda', 'ficha', 'libro', 'tema', 'unidad',
  // Días y meses
  'lunes', 'martes', 'miércoles', 'miercoles', 'jueves', 'viernes', 'sábado', 'sabado', 'domingo',
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre',
  'octubre', 'noviembre', 'diciembre',
  // Nombres de proyectos / referencias genéricas
  'sistema', 'solar', 'tierra', 'planeta', 'país', 'pais', 'río', 'rio', 'sierra', 'mapas',
  // Inicio frecuente de notas
  'bien', 'muy', 'buen', 'buena', 'logro', 'apoyo', 'atención', 'atencion', 'nota', 'obs', 'ok'
]);

const COMMON_ES_FIRST_NAMES = new Set([
  'maría', 'maria', 'lucía', 'lucia', 'sofía', 'sofia', 'martina', 'paula', 'julia', 'daniela',
  'valeria', 'alba', 'emma', 'carla', 'claudia', 'carmen', 'ana', 'laura', 'elena', 'irene',
  'noa', 'vega', 'olivia', 'cloe', 'chloe', 'lola', 'sara', 'marta', 'ines', 'inés', 'alma',
  'hugo', 'mateo', 'martín', 'martin', 'lucas', 'leo', 'daniel', 'alejandro', 'manuel', 'pablo',
  'álvaro', 'alvaro', 'adrián', 'adrian', 'mario', 'diego', 'david', 'javier', 'sergio', 'marcos',
  'marco', 'carlos', 'jorge', 'miguel', 'raúl', 'raul', 'antonio', 'pedro', 'juan', 'luis',
  'josé', 'jose', 'izan', 'enzo', 'gala', 'nora', 'vera', 'bruno', 'thiago', 'oliver', 'nicolás',
  'nicolas', 'samuel', 'gabriel', 'héctor', 'hector', 'iván', 'ivan', 'rubén', 'ruben', 'darío', 'dario'
]);

function detectPotentialProperNames(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const found = new Set();

  // Ignorar códigos tipo EP3-01, Y2-01, A12
  const cleaned = raw.replace(/\b[A-Za-z]{1,4}\d{1,2}[-_]?\d{1,3}\b/g, ' ');

  // 1. Dos palabras capitalizadas seguidas (Nombre Apellido)
  const pairRegex = /\b([A-ZÁÉÍÓÚÜÑ][a-záéíóúüñ]{2,})\s+([A-ZÁÉÍÓÚÜÑ][a-záéíóúüñ]{2,})\b/g;
  let match;
  while ((match = pairRegex.exec(cleaned)) !== null) {
    const w1 = match[1].toLowerCase();
    const w2 = match[2].toLowerCase();
    if (!RGPD_SAFE_WORDS.has(w1) || !RGPD_SAFE_WORDS.has(w2)) {
      if (!RGPD_SAFE_WORDS.has(w1) && !RGPD_SAFE_WORDS.has(w2)) {
        found.add(`${match[1]} ${match[2]}`);
      }
    }
  }

  // 2. Nombres comunes tras preposición relacional (con Lucía, ayuda a Mateo, etc.)
  const relRegex = /\b(?:con|para|junto a|ayuda a|juega con|habla con|de|por)\s+([A-ZÁÉÍÓÚÜÑ][a-záéíóúüñ]{2,})\b/g;
  while ((match = relRegex.exec(cleaned)) !== null) {
    const lower = match[1].toLowerCase();
    if (!RGPD_SAFE_WORDS.has(lower)) {
      found.add(match[1]);
    }
  }

  // 3. Nombre propio común español capitalizado en cualquier posición
  const wordRegex = /\b([A-ZÁÉÍÓÚÜÑ][a-záéíóúüñ]{2,})\b/g;
  while ((match = wordRegex.exec(cleaned)) !== null) {
    const w = match[1];
    const lower = w.toLowerCase();
    if (COMMON_ES_FIRST_NAMES.has(lower)) {
      found.add(w);
    }
  }

  // 4. Palabra capitalizada en mitad de frase (no tras . ! ? :)
  const midRegex = /(?:[a-záéíóúüñ0-9,;])\s+([A-ZÁÉÍÓÚÜÑ][a-záéíóúüñ]{2,})\b/g;
  while ((match = midRegex.exec(cleaned)) !== null) {
    const w = match[1];
    const lower = w.toLowerCase();
    if (!RGPD_SAFE_WORDS.has(lower) && !w.match(/^[A-ZÁÉÍÓÚÜÑ]+$/)) {
      found.add(w);
    }
  }

  return Array.from(found).slice(0, 4);
}

// ============================================================================
// PERSISTENCIA SEGURA Y NORMALIZACIÓN
// ============================================================================
function safeReadJson(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    try {
      const corrupt = window.localStorage.getItem(key);
      if (corrupt) {
        window.localStorage.setItem(STORAGE_KEY_CORRUPT, corrupt);
      }
    } catch (_) {}
    return null;
  }
}

function sanitizeConfigForStorage(cfg) {
  const src = cfg && typeof cfg === 'object' ? cfg : {};
  return {
    darkMode: Boolean(src.darkMode),
    syncAiKey: src.syncAiKey !== false,
    firebaseConfig: src.firebaseConfig && src.firebaseConfig.apiKey ? src.firebaseConfig : null,
    lastSyncAt: src.lastSyncAt || null,
    activeTerm: TERMS.includes(src.activeTerm) ? src.activeTerm : 'T1',
    blindSpotDays: Number(src.blindSpotDays) === 21 ? 21 : 14
  };
}

function sanitizeConfigForSync(cfg) {
  const safe = sanitizeConfigForStorage(cfg);
  return {
    darkMode: safe.darkMode,
    activeTerm: safe.activeTerm
  };
}

function normalizeCatalog(rawCatalog) {
  if (!Array.isArray(rawCatalog) || !rawCatalog.length) {
    return buildDefaultCatalog();
  }
  const clean = [];
  rawCatalog.forEach((cat) => {
    if (!cat || typeof cat !== 'object' || !cat.name) return;
    const tags = Array.isArray(cat.tags)
      ? cat.tags
          .filter((t) => t && typeof t === 'object' && String(t.label || '').trim())
          .map((t) => ({
            id: String(t.id || uid('tag')),
            label: String(t.label).trim(),
            polarity: POLARITIES[t.polarity] ? t.polarity : 'neutral',
            hidden: Boolean(t.hidden)
          }))
      : [];
    clean.push({
      id: String(cat.id || uid('cat')),
      name: String(cat.name).trim(),
      color: CATEGORY_COLORS.includes(cat.color) ? cat.color : 'slate',
      hidden: Boolean(cat.hidden),
      tags
    });
  });
  return clean.length ? clean : buildDefaultCatalog();
}

function normalizeGroups(rawGroups) {
  if (!Array.isArray(rawGroups) || !rawGroups.length) {
    return buildInitialGroups();
  }
  const clean = [];
  rawGroups.forEach((g) => {
    if (!g || typeof g !== 'object' || !String(g.name || '').trim()) return;
    const seen = new Set();
    const students = Array.isArray(g.students)
      ? g.students
          .map((s) => String(s || '').trim().toUpperCase())
          .filter((s) => {
            if (!s || seen.has(s)) return false;
            seen.add(s);
            return true;
          })
      : [];
    clean.push({
      id: String(g.id || uid('grp')),
      name: String(g.name).trim(),
      grade: String(g.grade || '3º EP').trim(),
      students
    });
  });
  return clean.length ? clean : buildInitialGroups();
}

function normalizeEntries(rawEntries, validGroupIds, fallbackGroupId) {
  if (!Array.isArray(rawEntries)) return [];
  const out = [];
  rawEntries.forEach((e) => {
    if (!e || typeof e !== 'object') return;
    const studentCode = String(e.studentCode || '').trim().toUpperCase();
    if (!studentCode) return;
    const groupId = validGroupIds.has(e.groupId) ? e.groupId : fallbackGroupId;
    const createdAt = e.createdAt && !Number.isNaN(Date.parse(e.createdAt))
      ? e.createdAt
      : new Date().toISOString();
    const updatedAt = e.updatedAt && !Number.isNaN(Date.parse(e.updatedAt))
      ? e.updatedAt
      : createdAt;
    out.push({
      id: String(e.id || uid('obs')),
      batchId: String(e.batchId || e.id || uid('batch')),
      groupId,
      studentCode,
      term: TERMS.includes(e.term) ? e.term : 'T1',
      subject: SUBJECTS.includes(e.subject) ? e.subject : '',
      polarity: POLARITIES[e.polarity] ? e.polarity : 'neutral',
      tagIds: Array.isArray(e.tagIds) ? Array.from(new Set(e.tagIds.map(String))) : [],
      note: String(e.note || '').trim(),
      createdAt,
      updatedAt
    });
  });
  out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return out;
}

function normalizeTutoringSheets(rawSheets) {
  if (!rawSheets || typeof rawSheets !== 'object') return {};
  const out = {};
  Object.entries(rawSheets).forEach(([k, v]) => {
    if (!v || typeof v !== 'object') return;
    out[k] = {
      date: String(v.date || todayDateInput()),
      nextDate: String(v.nextDate || ''),
      strengths: String(v.strengths || ''),
      priority: String(v.priority || ''),
      agreement1: String(v.agreement1 || ''),
      agreement2: String(v.agreement2 || ''),
      followupNote: String(v.followupNote || ''),
      updatedAt: String(v.updatedAt || '')
    };
  });
  return out;
}

function normalizeLoadedState(raw) {
  const groups = normalizeGroups(raw && raw.groups);
  const validGroupIds = new Set(groups.map((g) => g.id));
  const activeGroupId = raw && validGroupIds.has(raw.activeGroupId) ? raw.activeGroupId : groups[0].id;
  const catalog = normalizeCatalog(raw && raw.catalog);
  const entries = normalizeEntries(raw && raw.entries, validGroupIds, activeGroupId);
  const tutoringSheets = normalizeTutoringSheets(raw && raw.tutoringSheets);
  return { groups, activeGroupId, catalog, entries, tutoringSheets };
}

function buildDataPayload() {
  return {
    version: SCHEMA_VERSION,
    updatedAt: state.updatedAt || null,
    activeGroupId: state.activeGroupId,
    groups: state.groups,
    catalog: state.catalog,
    entries: state.entries,
    tutoringSheets: state.tutoringSheets
  };
}

function loadPrivateAi() {
  const saved = safeReadJson(STORAGE_KEY_PRIVATE_AI);
  if (saved && typeof saved === 'object') {
    state.privateAi = {
      apiKey: saved.apiKey ? String(saved.apiKey).trim() : '',
      model: (saved.model ? String(saved.model).trim() : '') || DEFAULT_AI_MODEL
    };
  } else {
    state.privateAi = { apiKey: '', model: DEFAULT_AI_MODEL };
  }
}

function savePrivateAi({ syncCloud = true } = {}) {
  try {
    window.localStorage.setItem(STORAGE_KEY_PRIVATE_AI, JSON.stringify({
      apiKey: String(state.privateAi.apiKey || '').trim(),
      model: String(state.privateAi.model || '').trim() || DEFAULT_AI_MODEL
    }));
  } catch (_) {}
  updateAiIndicators();
  if (syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
    cloudSync.schedulePush();
  }
}

function saveState(opts = {}) {
  const touchUpdatedAt = opts.touchUpdatedAt !== false;
  const syncCloud = opts.syncCloud !== false;

  if (touchUpdatedAt) {
    state.updatedAt = new Date().toISOString();
  }

  try {
    window.localStorage.setItem(STORAGE_KEY_DATA, JSON.stringify(buildDataPayload()));
    window.localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(sanitizeConfigForStorage(state.config)));
  } catch (_) {
    showToast('No se pudo guardar en el almacenamiento local del navegador.', 'error');
  }

  if (syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
    cloudSync.schedulePush();
  }
}

function loadInitialState() {
  loadPrivateAi();
  const savedData = safeReadJson(STORAGE_KEY_DATA);
  const savedConfig = safeReadJson(STORAGE_KEY_CONFIG);

  if (savedData && (Array.isArray(savedData.groups) || Array.isArray(savedData.entries))) {
    const norm = normalizeLoadedState(savedData);
    state.updatedAt = savedData.updatedAt || null;
    state.groups = norm.groups;
    state.activeGroupId = norm.activeGroupId;
    state.catalog = norm.catalog;
    state.entries = norm.entries;
    state.tutoringSheets = norm.tutoringSheets;
    state.config = sanitizeConfigForStorage(savedConfig || DEFAULT_CONFIG);
  } else {
    // Estado demo anonimizado en dispositivo nuevo: updatedAt = null
    state.updatedAt = null;
    state.groups = buildInitialGroups();
    state.activeGroupId = state.groups[0].id;
    state.catalog = buildDefaultCatalog();
    state.entries = buildDemoEntries();
    state.tutoringSheets = {};
    state.config = sanitizeConfigForStorage(savedConfig || DEFAULT_CONFIG);
  }

  ui.quickTerm = state.config.activeTerm || 'T1';
  ui.summaryGroupId = state.activeGroupId;
  ui.summaryTerm = state.config.activeTerm || 'T1';
  ui.settingsGroupId = state.activeGroupId;
  ui.filters.groupId = state.activeGroupId;

  const activeGroup = getGroupById(state.activeGroupId);
  ui.summaryStudentCode = activeGroup && activeGroup.students[0] ? activeGroup.students[0] : '';

  saveState({ touchUpdatedAt: false, syncCloud: false });
}

// ============================================================================
// FIREBASE SYNC (AISLADO EN 'diario_app/{userId}')
// ============================================================================
function buildSyncPayload() {
  return {
    ...buildDataPayload(),
    config: sanitizeConfigForSync(state.config)
  };
}

function applyRemoteData(remoteData) {
  if (!remoteData || typeof remoteData !== 'object') return;
  const norm = normalizeLoadedState(remoteData);
  state.groups = norm.groups;
  state.activeGroupId = norm.activeGroupId;
  state.catalog = norm.catalog;
  state.entries = norm.entries;
  mergePendingQueueIntoState();
  state.tutoringSheets = norm.tutoringSheets;

  const preservedFirebaseConfig = state.config.firebaseConfig;
  const preservedSyncAiKey = state.config.syncAiKey;
  const preservedLastSyncAt = state.config.lastSyncAt;
  if (remoteData.config && typeof remoteData.config === 'object') {
    state.config = sanitizeConfigForStorage({
      ...state.config,
      darkMode: Boolean(remoteData.config.darkMode),
      activeTerm: remoteData.config.activeTerm || state.config.activeTerm,
      firebaseConfig: preservedFirebaseConfig,
      syncAiKey: preservedSyncAiKey,
      lastSyncAt: preservedLastSyncAt
    });
  }

  state.updatedAt = remoteData.updatedAt || state.updatedAt || null;

  if (!getGroupById(ui.summaryGroupId)) ui.summaryGroupId = state.activeGroupId;
  if (!getGroupById(ui.settingsGroupId)) ui.settingsGroupId = state.activeGroupId;
  if (ui.filters.groupId !== 'all' && !getGroupById(ui.filters.groupId)) {
    ui.filters.groupId = state.activeGroupId;
  }

  saveState({ touchUpdatedAt: false, syncCloud: false });
  applyTheme();
  renderAll();
}

const cloudSync = createFirebaseSync({
  slug: SLUG,
  embeddedConfig: EMBEDDED_FIREBASE_CONFIG,
  getCustomConfig: () => (state.config && state.config.firebaseConfig ? state.config.firebaseConfig : null),
  getState: buildSyncPayload,
  onRemotePrivateAi: (remotePrivateAi) => {
    if (remotePrivateAi && remotePrivateAi.apiKey) {
      const remoteKey = String(remotePrivateAi.apiKey).trim();
      const remoteModel = String(remotePrivateAi.model || '').trim() || DEFAULT_AI_MODEL;
      if (remoteKey) {
        lastRemotePrivateAi = { apiKey: remoteKey, model: remoteModel };
        if (state.config.syncAiKey !== false) {
          if (!state.privateAi.apiKey || state.privateAi.apiKey !== remoteKey || state.privateAi.model !== remoteModel) {
            state.privateAi = { apiKey: remoteKey, model: remoteModel };
            userExplicitlyClearedAiKey = false;
            savePrivateAi({ syncCloud: false });
            syncAiModelSelects();
          }
        }
      }
    }
  },
  getPrivateAiPayload: () => {
    if (state.config.syncAiKey === false) return null;
    const localKey = String(state.privateAi.apiKey || '').trim();
    if (localKey) {
      return {
        apiKey: localKey,
        model: String(state.privateAi.model || '').trim() || DEFAULT_AI_MODEL
      };
    }
    if (!userExplicitlyClearedAiKey && lastRemotePrivateAi && lastRemotePrivateAi.apiKey) {
      return {
        apiKey: lastRemotePrivateAi.apiKey,
        model: lastRemotePrivateAi.model || DEFAULT_AI_MODEL
      };
    }
    return null;
  },
  onRemoteState: applyRemoteData,
  onSynced: () => {
    state.config.lastSyncAt = new Date().toISOString();
    try {
      window.localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(sanitizeConfigForStorage(state.config)));
    } catch (_) {}
    clearOfflineQueue();
  },
  onStatusChange: (mode, label) => {
    setSyncStatus(mode, label);
    renderOfflineQueueBar();
  },
  onAuthChange: (user) => {
    renderCloudModal();
    refreshCoreData(user ? user.uid : null);
    renderOfflineQueueBar();
    if (user && navigator.onLine && offlineQueue.length) {
      flushOfflineQueue({ manual: false });
    }
  },
  onPermissionDenied: () => {
    showToast('Nube reservada al titular. Tu trabajo continúa seguro en modo local.', 'info');
  }
});

// ============================================================================
// GETTERS Y MAPAS AUXILIARES
// ============================================================================
function getGroupById(groupId) {
  return state.groups.find((g) => g.id === groupId) || null;
}

function getActiveGroup() {
  return getGroupById(state.activeGroupId) || state.groups[0];
}

function getTagLookup() {
  const map = new Map();
  state.catalog.forEach((cat) => {
    (cat.tags || []).forEach((tag) => {
      map.set(tag.id, { ...tag, categoryId: cat.id, categoryName: cat.name, color: cat.color });
    });
  });
  return map;
}

function getSheetKey(groupId, studentCode, term) {
  return `${groupId}__${studentCode}__${term}`;
}

function getStudentCoverage(groupId, termFilter = 'all') {
  const group = getGroupById(groupId);
  if (!group) return [];
  const counts = new Map();
  const lastTs = new Map();

  group.students.forEach((code) => {
    counts.set(code, 0);
    lastTs.set(code, 0);
  });

  state.entries.forEach((e) => {
    if (e.groupId !== groupId) return;
    if (termFilter !== 'all' && e.term !== termFilter) return;
    if (!counts.has(e.studentCode)) counts.set(e.studentCode, 0);
    counts.set(e.studentCode, counts.get(e.studentCode) + 1);
    const ts = Date.parse(e.createdAt) || 0;
    if (ts > (lastTs.get(e.studentCode) || 0)) {
      lastTs.set(e.studentCode, ts);
    }
  });

  const todayMs = startOfLocalDay(new Date());
  const rows = [];
  counts.forEach((count, code) => {
    const ts = lastTs.get(code) || 0;
    const daysAgo = ts ? Math.round((todayMs - startOfLocalDay(new Date(ts))) / 86400000) : null;
    rows.push({ code, count, lastTs: ts, daysAgo });
  });

  return rows;
}

function formatDaysAgo(daysAgo) {
  if (daysAgo === null || daysAgo === undefined) return 'Sin apuntes';
  if (daysAgo <= 0) return 'Hoy';
  if (daysAgo === 1) return 'Hace 1 día';
  return `Hace ${daysAgo} días`;
}

// ============================================================================
// TEMA, ESTADO DE NUBE, NAVEGACIÓN Y MODALES
// ============================================================================
function applyTheme() {
  const isDark = Boolean(state.config.darkMode);
  document.documentElement.classList.toggle('dark', isDark);
  $('icon-moon')?.classList.toggle('hidden', isDark);
  $('icon-sun')?.classList.toggle('hidden', !isDark);
}

function setSyncStatus(mode, label) {
  const dot = $('sync-dot');
  const text = $('sync-text');
  const desc = $('settings-cloud-desc');
  if (dot) {
    dot.className = 'sync-dot';
    if (mode === 'cloud') dot.classList.add('is-cloud');
    else if (mode === 'syncing') dot.classList.add('is-syncing');
    else dot.classList.add('is-local');
  }
  if (text) text.textContent = label || 'Modo local aislado';
  if (desc) desc.textContent = label || 'Modo local aislado en este dispositivo.';
}

function switchView(view) {
  const allowed = ['quick', 'history', 'summary', 'analytics', 'settings'];
  ui.activeView = allowed.includes(view) ? view : 'quick';

  allowed.forEach((v) => {
    $(`view-${v}`)?.classList.toggle('hidden', v !== ui.activeView);
  });

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === ui.activeView);
  });

  if (ui.activeView === 'history') renderHistoryView();
  if (ui.activeView === 'summary') renderSummaryView();
  if (ui.activeView === 'analytics') renderAnalyticsView();
  if (ui.activeView === 'settings') renderSettingsView();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function openModal(id) {
  $(id)?.classList.remove('hidden');
}

function closeModal(id) {
  $(id)?.classList.add('hidden');
}

function updateNavBadges() {
  const total = state.entries.length;
  const d = $('nav-count-desktop');
  const m = $('nav-count-mobile');
  [d, m].forEach((el) => {
    if (!el) return;
    if (total > 0) {
      el.textContent = total > 99 ? '99+' : String(total);
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  });
}

function updateAiIndicators() {
  const hasKey = Boolean(String(state.privateAi.apiKey || '').trim());
  $('ai-key-dot')?.classList.toggle('hidden', !hasKey);
  const inlineStatus = $('ai-inline-status');
  const settingsDesc = $('settings-ai-desc');
  if (hasKey) {
    const model = state.privateAi.model || DEFAULT_AI_MODEL;
    if (inlineStatus) inlineStatus.innerHTML = `API conectada · modelo <code>${escapeHtml(model)}</code> (<code>_privateAi</code>).`;
    if (settingsDesc) settingsDesc.textContent = `Configurada · Modelo activo: ${model}.`;
  } else {
    if (inlineStatus) inlineStatus.innerHTML = 'API Key opcional (<code>_privateAi</code>). Sin clave, puedes copiar el bloque limpio igualmente.';
    if (settingsDesc) settingsDesc.textContent = 'Sin configurar (el Copiloto IA es opcional).';
  }
}

function ensureModelOption(select, modelId) {
  if (!select || !modelId) return;
  const exists = Array.from(select.options).some((o) => o.value === modelId);
  if (!exists) {
    const opt = document.createElement('option');
    opt.value = modelId;
    opt.textContent = modelId;
    select.appendChild(opt);
  }
}

function syncAiModelSelects() {
  const model = state.privateAi.model || DEFAULT_AI_MODEL;
  ['cfg-gemini-model', 'ai-quick-model'].forEach((id) => {
    const sel = $(id);
    if (!sel) return;
    ensureModelOption(sel, model);
    sel.value = model;
  });
}

// ============================================================================
// VISTA 1: REGISTRO RÁPIDO (< 5 SEGUNDOS)
// ============================================================================
function renderQuickView() {
  const groupSel = $('quick-group-select');
  if (groupSel) {
    groupSel.innerHTML = state.groups
      .map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${g.students.length})</option>`)
      .join('');
    groupSel.value = state.activeGroupId;
  }

  document.querySelectorAll('[data-quick-term]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.quickTerm === ui.quickTerm);
  });

  // Contador de hoy
  const todayKey = getDayKey(new Date().toISOString());
  const todayCount = state.entries.filter((e) => getDayKey(e.createdAt) === todayKey).length;
  const todayEl = $('quick-today-count');
  if (todayEl) todayEl.textContent = `Hoy: ${todayCount}`;

  // Alumnado del grupo activo
  const group = getActiveGroup();
  const grid = $('quick-students-grid');
  const emptyEl = $('quick-students-empty');
  const validCodes = new Set(group ? group.students : []);
  Array.from(ui.quickSelectedStudents).forEach((c) => {
    if (!validCodes.has(c)) ui.quickSelectedStudents.delete(c);
  });

  if (grid && emptyEl) {
    if (!group || !group.students.length) {
      grid.innerHTML = '';
      emptyEl.classList.remove('hidden');
    } else {
      emptyEl.classList.add('hidden');
      const cov = getStudentCoverage(group.id, ui.quickTerm);
      const covMap = new Map(cov.map((r) => [r.code, r]));
      const threshold = Number(state.config.blindSpotDays) === 21 ? 21 : 14;
      const blindCodes = new Set(getBlindSpotRows(group.id, ui.quickTerm).map((r) => r.code));
      const bsSummary = $('blind-spots-summary');
      const bsSelect = $('blind-spot-days');
      const bsBtn = $('btn-filter-blind-spots');
      if (bsSelect) bsSelect.value = String(threshold);
      if (bsSummary) {
        bsSummary.textContent = blindCodes.size
          ? `Puntos ciegos (≥${threshold} d): ${blindCodes.size} ${blindCodes.size === 1 ? 'código sin seguimiento' : 'códigos sin seguimiento'}`
          : `Seguimiento equilibrado (0 puntos ciegos ≥${threshold} d)`;
      }
      if (bsBtn) {
        bsBtn.textContent = ui.onlyBlindSpots ? 'Mostrar todos' : `Solo puntos ciegos (${blindCodes.size})`;
        bsBtn.classList.toggle('is-active-filter', ui.onlyBlindSpots);
      }

      const codesToRender = ui.onlyBlindSpots
        ? group.students.filter((c) => blindCodes.has(c))
        : group.students;

      grid.innerHTML = codesToRender.length
        ? codesToRender.map((code) => {
            const isSel = ui.quickSelectedStudents.has(code);
            const row = covMap.get(code);
            const count = row ? row.count : 0;
            const isBlind = blindCodes.has(code);
            const hasSupport = getStudentSupportTags(coreData, code, group.name).length > 0;
            return `
              <button type="button" class="student-btn ${isSel ? 'is-selected' : ''} ${isBlind ? 'is-blind-spot' : ''}" data-student-code="${escapeHtml(code)}" aria-pressed="${isSel}" title="${isBlind ? `Sin registro ≥${threshold} días` : ''}">
                <span class="student-code">${escapeHtml(code)}${hasSupport ? '<span class="student-support-dot no-print" title="Con apoyos funcionales"></span>' : ''}</span>
                <span class="student-count ${count === 0 ? 'is-zero' : ''}">${count}</span>
              </button>
            `;
          }).join('')
        : '<p class="empty-hint">No hay puntos ciegos con este umbral.</p>';
    }
  }

  const selSupportStrip = $('quick-selected-support-chips');
  if (selSupportStrip) {
    const selList = Array.from(ui.quickSelectedStudents);
    const items = selList
      .map((code) => {
        const tags = getStudentSupportTags(coreData, code, group ? group.name : '');
        return tags.length ? `<span class="quick-support-item"><strong>${escapeHtml(code)}:</strong> ${renderSupportChipsHtml(tags, { compact: true })}</span>` : '';
      })
      .filter(Boolean);
    selSupportStrip.innerHTML = items.join('');
    selSupportStrip.classList.toggle('hidden', items.length === 0);
  }

  const selCount = ui.quickSelectedStudents.size;
  const selBadge = $('quick-selected-badge');
  const clearStuBtn = $('btn-quick-clear-students');
  if (selBadge) {
    selBadge.textContent = `${selCount} ${selCount === 1 ? 'seleccionado' : 'seleccionados'}`;
    selBadge.classList.toggle('hidden', selCount === 0);
  }
  clearStuBtn?.classList.toggle('hidden', selCount === 0);

  // Filtro de categorías
  const visibleCats = state.catalog.filter((c) => !c.hidden);
  if (ui.quickCategoryFilter !== 'all' && !visibleCats.some((c) => c.id === ui.quickCategoryFilter)) {
    ui.quickCategoryFilter = 'all';
  }

  const catFilterEl = $('quick-cat-filter');
  if (catFilterEl) {
    const allPill = `<button type="button" class="cat-pill ${ui.quickCategoryFilter === 'all' ? 'is-active' : ''}" data-cat-filter="all">Todas</button>`;
    const catPills = visibleCats.map((cat) => `
      <button type="button" class="cat-pill ${ui.quickCategoryFilter === cat.id ? 'is-active' : ''}" data-cat-filter="${escapeHtml(cat.id)}">
        <span class="cat-dot" style="background:${COLOR_DOT_VAR[cat.color] || 'var(--cat-slate-dot)'}"></span>
        ${escapeHtml(cat.name)}
      </button>
    `).join('');
    catFilterEl.innerHTML = allPill + catPills;
  }

  // Etiquetas rápidas agrupadas por categoría
  const tagsContainer = $('quick-tags-container');
  if (tagsContainer) {
    const catsToShow = ui.quickCategoryFilter === 'all'
      ? visibleCats
      : visibleCats.filter((c) => c.id === ui.quickCategoryFilter);

    const blocks = catsToShow
      .map((cat) => {
        const visibleTags = (cat.tags || []).filter((t) => !t.hidden);
        if (!visibleTags.length) return '';
        const chips = visibleTags.map((tag) => {
          const isSel = ui.quickSelectedTags.has(tag.id);
          return `
            <button type="button" class="quick-tag-btn tone-${escapeHtml(cat.color)} ${isSel ? 'is-selected' : ''}" data-quick-tag="${escapeHtml(tag.id)}" aria-pressed="${isSel}">
              <span class="tag-check" aria-hidden="true">✓</span>
              <span>${escapeHtml(tag.label)}</span>
            </button>
          `;
        }).join('');
        return `
          <div class="tag-group-block">
            <div class="tag-group-label">
              <span class="cat-dot" style="background:${COLOR_DOT_VAR[cat.color] || 'var(--cat-slate-dot)'}"></span>
              <span>${escapeHtml(cat.name)}</span>
            </div>
            <div class="tag-chips-grid">${chips}</div>
          </div>
        `;
      })
      .filter(Boolean)
      .join('');

    tagsContainer.innerHTML = blocks || '<p class="empty-hint">No hay etiquetas visibles. Actívalas o créalas en Ajustes.</p>';
  }

  const tagCount = ui.quickSelectedTags.size;
  const tagBadge = $('quick-tags-count');
  if (tagBadge) {
    tagBadge.textContent = `${tagCount} ${tagCount === 1 ? 'marcada' : 'marcadas'}`;
    tagBadge.classList.toggle('hidden', tagCount === 0);
  }
  $('btn-quick-clear-tags')?.classList.toggle('hidden', tagCount === 0);

  // Asignatura y polaridad
  document.querySelectorAll('[data-quick-subject]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.quickSubject === ui.quickSubject);
  });
  document.querySelectorAll('[data-quick-polarity]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.quickPolarity === ui.quickPolarity);
  });

  // Barra de guardado
  const saveLabel = $('btn-save-continue-label');
  if (saveLabel) {
    saveLabel.textContent = selCount > 1 ? `Guardar y seguir (${selCount})` : 'Guardar y seguir';
  }
  const undoBtn = $('btn-undo-last');
  if (undoBtn) {
    undoBtn.disabled = ui.undoStack.length === 0;
  }

  checkQuickRgpdWarning();
}

function suggestPolarityFromSelectedTags() {
  if (ui.quickPolarityManual) return;
  if (!ui.quickSelectedTags.size) {
    ui.quickPolarity = 'neutral';
    return;
  }
  const lookup = getTagLookup();
  let hasAtt = false;
  let hasPos = false;
  ui.quickSelectedTags.forEach((id) => {
    const tag = lookup.get(id);
    if (!tag) return;
    if (tag.polarity === 'attention') hasAtt = true;
    if (tag.polarity === 'positive') hasPos = true;
  });
  if (hasAtt && !hasPos) ui.quickPolarity = 'attention';
  else if (hasPos && !hasAtt) ui.quickPolarity = 'positive';
  else ui.quickPolarity = 'neutral';
}

function checkQuickRgpdWarning() {
  const note = $('quick-note')?.value || '';
  const warnEl = $('quick-rgpd-warning');
  const matchesEl = $('quick-rgpd-matches');
  if (!warnEl || !matchesEl) return;

  const matches = detectPotentialProperNames(note);
  const sig = matches.join('|');
  if (matches.length && sig !== ui.rgpdDismissedFor) {
    matchesEl.textContent = matches.join(', ');
    warnEl.classList.remove('hidden');
  } else {
    warnEl.classList.add('hidden');
  }
}

function saveQuickEntry() {
  const students = Array.from(ui.quickSelectedStudents);
  if (!students.length) {
    showToast('Selecciona al menos un código de alumno.', 'error');
    return;
  }
  const tagIds = Array.from(ui.quickSelectedTags);
  const note = ($('quick-note')?.value || '').trim();
  if (!tagIds.length && !note) {
    showToast('Marca una etiqueta rápida o escribe una nota breve.', 'error');
    return;
  }

  const nowIso = new Date().toISOString();
  const batchId = uid('batch');
  const created = students.map((studentCode) => ({
    id: uid('obs'),
    batchId,
    groupId: state.activeGroupId,
    studentCode,
    term: ui.quickTerm,
    subject: ui.quickSubject,
    polarity: ui.quickPolarity,
    tagIds: [...tagIds],
    note,
    createdAt: nowIso,
    updatedAt: nowIso
  }));

  state.entries.unshift(...created);
  ui.undoStack.push(batchId);
  if (ui.undoStack.length > 20) ui.undoStack.shift();

  // Limpiar para siguiente apunte manteniendo grupo y trimestre
  ui.quickSelectedStudents.clear();
  ui.quickSelectedTags.clear();
  ui.quickPolarity = 'neutral';
  ui.quickPolarityManual = false;
  ui.rgpdDismissedFor = '';
  const noteInput = $('quick-note');
  if (noteInput) noteInput.value = '';

  saveState({ touchUpdatedAt: true, syncCloud: true });
  if (!navigator.onLine || !cloudSync.isConnected()) {
    enqueueOfflineEntries(created);
  }
  updateNavBadges();
  renderQuickView();
  if (ui.activeView === 'history') renderHistoryView();
  if (students.length === 1) {
    showToast(`Guardado en ${students[0]} (${ui.quickTerm}).`, 'success');
  } else {
    showToast(`Guardado en ${students.length} alumnos (${ui.quickTerm}).`, 'success');
  }
}

function undoLastSave() {
  if (!ui.undoStack.length) return;
  const lastBatchId = ui.undoStack.pop();
  const before = state.entries.length;
  state.entries = state.entries.filter((e) => e.batchId !== lastBatchId);
  const removed = before - state.entries.length;
  if (removed > 0) {
    saveState({ touchUpdatedAt: true, syncCloud: true });
    updateNavBadges();
    renderAll();
    showToast(`Deshecho (${removed} ${removed === 1 ? 'apunte' : 'apuntes'}).`, 'info');
  } else {
    renderQuickView();
  }
}

// ============================================================================
// VISTA 2: HISTORIAL, COBERTURA Y FILTROS
// ============================================================================
function getFilteredHistoryEntries() {
  const f = ui.filters;
  const q = String(f.search || '').trim().toLowerCase();
  const tagLookup = getTagLookup();

  return state.entries.filter((e) => {
    if (f.groupId !== 'all' && e.groupId !== f.groupId) return false;
    if (f.term !== 'all' && e.term !== f.term) return false;
    if (f.studentCode !== 'all' && e.studentCode !== f.studentCode) return false;
    if (f.subject === '__none__' && e.subject) return false;
    if (f.subject !== 'all' && f.subject !== '__none__' && e.subject !== f.subject) return false;
    if (f.polarity !== 'all' && e.polarity !== f.polarity) return false;
    if (f.tagId !== 'all' && !e.tagIds.includes(f.tagId)) return false;
    if (f.categoryId !== 'all') {
      const hasCat = e.tagIds.some((id) => tagLookup.get(id)?.categoryId === f.categoryId);
      if (!hasCat) return false;
    }
    if (q) {
      const tagLabels = e.tagIds.map((id) => tagLookup.get(id)?.label || '').join(' ');
      const haystack = `${e.studentCode} ${e.note} ${e.subject} ${e.term} ${tagLabels}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

function renderHistoryView() {
  // Selects de filtro
  const grpSel = $('filter-group');
  if (grpSel) {
    grpSel.innerHTML = `<option value="all">Todos los grupos</option>` + state.groups
      .map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`)
      .join('');
    if (ui.filters.groupId !== 'all' && !getGroupById(ui.filters.groupId)) {
      ui.filters.groupId = 'all';
    }
    grpSel.value = ui.filters.groupId;
  }

  $('filter-term').value = ui.filters.term;
  $('filter-subject').value = ui.filters.subject;
  $('filter-polarity').value = ui.filters.polarity;
  $('filter-search').value = ui.filters.search;

  // Códigos de alumnos para filtro
  const stuSel = $('filter-student');
  if (stuSel) {
    const codeSet = new Set();
    const targetGroups = ui.filters.groupId === 'all'
      ? state.groups
      : state.groups.filter((g) => g.id === ui.filters.groupId);
    targetGroups.forEach((g) => g.students.forEach((c) => codeSet.add(c)));
    state.entries.forEach((e) => {
      if (ui.filters.groupId === 'all' || e.groupId === ui.filters.groupId) codeSet.add(e.studentCode);
    });
    const sortedCodes = Array.from(codeSet).sort();
    if (ui.filters.studentCode !== 'all' && !sortedCodes.includes(ui.filters.studentCode)) {
      ui.filters.studentCode = 'all';
    }
    stuSel.innerHTML = `<option value="all">Todos</option>` + sortedCodes
      .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
      .join('');
    stuSel.value = ui.filters.studentCode;
  }

  // Categorías y etiquetas para filtro
  const catSel = $('filter-category');
  if (catSel) {
    if (ui.filters.categoryId !== 'all' && !state.catalog.some((c) => c.id === ui.filters.categoryId)) {
      ui.filters.categoryId = 'all';
    }
    catSel.innerHTML = `<option value="all">Todas</option>` + state.catalog
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
      .join('');
    catSel.value = ui.filters.categoryId;
  }

  const tagSel = $('filter-tag');
  if (tagSel) {
    const tags = [];
    state.catalog.forEach((c) => {
      if (ui.filters.categoryId !== 'all' && c.id !== ui.filters.categoryId) return;
      (c.tags || []).forEach((t) => tags.push({ id: t.id, label: `${t.label} (${c.name})` }));
    });
    if (ui.filters.tagId !== 'all' && !tags.some((t) => t.id === ui.filters.tagId)) {
      ui.filters.tagId = 'all';
    }
    tagSel.innerHTML = `<option value="all">Todas</option>` + tags
      .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.label)}</option>`)
      .join('');
    tagSel.value = ui.filters.tagId;
  }

  // Panel de cobertura por alumno
  const covGroupId = ui.filters.groupId !== 'all' ? ui.filters.groupId : state.activeGroupId;
  const covGrid = $('history-coverage-grid');
  const covSortBtn = $('btn-coverage-sort');
  const covToggleBtn = $('btn-coverage-toggle');
  if (covSortBtn) covSortBtn.textContent = ui.coverageSort === 'least' ? 'Orden: menos registrados' : 'Orden: código';
  if (covToggleBtn) covToggleBtn.textContent = ui.coverageOpen ? 'Ocultar' : 'Mostrar';
  if (covGrid) {
    covGrid.classList.toggle('hidden', !ui.coverageOpen);
    const covRows = getStudentCoverage(covGroupId, ui.filters.term);
    if (ui.coverageSort === 'least') {
      covRows.sort((a, b) => a.count - b.count || a.lastTs - b.lastTs || a.code.localeCompare(b.code));
    } else {
      covRows.sort((a, b) => a.code.localeCompare(b.code));
    }
    const threshold = Number(state.config.blindSpotDays) === 21 ? 21 : 14;
    const bsBadge = $('blind-spots-history-badge');
    const bsCount = covRows.filter((r) => r.count === 0 || (typeof r.daysAgo === 'number' && r.daysAgo >= threshold)).length;
    if (bsBadge) {
      bsBadge.textContent = bsCount ? `· ${bsCount} punto(s) ciego(s) ≥${threshold} d` : `· 0 puntos ciegos (≥${threshold} d)`;
    }
    covGrid.innerHTML = covRows.map((row) => {
      const isFiltered = ui.filters.studentCode === row.code;
      const isMissing = row.count === 0;
      const isBlind = isMissing || (typeof row.daysAgo === 'number' && row.daysAgo >= threshold);
      return `
        <button type="button" class="cov-card ${isFiltered ? 'is-filtered' : ''} ${isMissing && !isFiltered ? 'is-missing' : ''} ${isBlind && !isFiltered ? 'is-blind-spot' : ''}" data-cov-student="${escapeHtml(row.code)}">
          <div class="cov-top">
            <span class="cov-code">${escapeHtml(row.code)}</span>
            <span class="cov-count">${row.count}</span>
          </div>
          <span class="cov-last">${escapeHtml(formatDaysAgo(row.daysAgo))}</span>
        </button>
      `;
    }).join('') || '<p class="empty-hint">No hay códigos en este grupo.</p>';
  }

  // Línea temporal agrupada por fecha
  const filtered = getFilteredHistoryEntries();
  const countEl = $('history-results-count');
  if (countEl) countEl.textContent = `${filtered.length} ${filtered.length === 1 ? 'registro' : 'registros'}`;

  const timeline = $('history-timeline');
  if (!timeline) return;

  if (!filtered.length) {
    timeline.innerHTML = `
      <div class="card empty-state">
        <h3>Sin observaciones con estos filtros</h3>
        <p>Prueba a limpiar los filtros o registra un nuevo apunte rápido desde la primera pestaña.</p>
        <button type="button" class="btn btn-secondary" data-view-jump="quick">Ir a Registro rápido</button>
      </div>
    `;
    return;
  }

  const tagLookup = getTagLookup();
  const grouped = new Map();
  filtered.forEach((e) => {
    const key = getDayKey(e.createdAt);
    if (!grouped.has(key)) grouped.set(key, { label: getRelativeDayLabel(e.createdAt), items: [] });
    grouped.get(key).items.push(e);
  });

  const sections = [];
  grouped.forEach((bucket) => {
    const cards = bucket.items.map((e) => {
      const grp = getGroupById(e.groupId);
      const polMeta = POLARITIES[e.polarity] || POLARITIES.neutral;
      const tagsHtml = e.tagIds.map((id) => {
        const t = tagLookup.get(id);
        if (!t) return '';
        return `<span class="tag-badge tone-${escapeHtml(t.color)}">${escapeHtml(t.label)}</span>`;
      }).join('');
      return `
        <article class="card entry-card">
          <div class="entry-head">
            <div class="entry-meta">
              <span class="entry-student-pill">${escapeHtml(e.studentCode)}</span>
              ${renderSupportChipsHtml(getStudentSupportTags(coreData, e.studentCode, grp ? grp.name : ''), { compact: true })}
              <span class="meta-pill">${escapeHtml(e.term)}</span>
              ${e.subject ? `<span class="meta-pill">${escapeHtml(e.subject)}</span>` : ''}
              ${ui.filters.groupId === 'all' && grp ? `<span class="meta-pill">${escapeHtml(grp.name)}</span>` : ''}
              <span class="pol-pill is-${escapeHtml(e.polarity)}">${escapeHtml(polMeta.short)}</span>
              <span class="entry-time">${escapeHtml(formatTime(e.createdAt))}</span>
            </div>
            <div class="entry-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-edit-entry="${escapeHtml(e.id)}">Editar</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-delete-entry="${escapeHtml(e.id)}">Borrar</button>
            </div>
          </div>
          ${tagsHtml ? `<div class="entry-tags">${tagsHtml}</div>` : ''}
          ${e.note ? `<p class="entry-note">${escapeHtml(e.note)}</p>` : ''}
        </article>
      `;
    }).join('');
    sections.push(`
      <div class="timeline-group">
        <div class="timeline-date-head">
          <span>${escapeHtml(bucket.label)}</span>
          <span>${bucket.items.length}</span>
        </div>
        ${cards}
      </div>
    `);
  });
  timeline.innerHTML = sections.join('');
}

function openEditEntryModal(entryId) {
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) return;
  ui.editingEntryId = entry.id;
  ui.editingEntryTags = new Set(entry.tagIds);

  $('edit-entry-student').value = entry.studentCode;
  $('edit-entry-date').value = toDatetimeLocalValue(entry.createdAt);
  $('edit-entry-term').value = entry.term;
  $('edit-entry-subject').value = entry.subject || '';
  $('edit-entry-polarity').value = entry.polarity || 'neutral';
  $('edit-entry-note').value = entry.note || '';

  const tagsBox = $('edit-entry-tags');
  if (tagsBox) {
    const items = [];
    state.catalog.forEach((cat) => {
      (cat.tags || []).forEach((t) => {
        const isSel = ui.editingEntryTags.has(t.id);
        items.push(`
          <button type="button" class="quick-tag-btn tone-${escapeHtml(cat.color)} ${isSel ? 'is-selected' : ''}" style="min-height:36px;padding:4px 10px;font-size:0.78rem;" data-edit-tag="${escapeHtml(t.id)}">
            <span class="tag-check" aria-hidden="true">✓</span>
            <span>${escapeHtml(t.label)}</span>
          </button>
        `);
      });
    });
    tagsBox.innerHTML = items.join('');
  }
  checkEditRgpdWarning();
  openModal('modal-edit-entry');
}

function checkEditRgpdWarning() {
  const matches = detectPotentialProperNames($('edit-entry-note')?.value || '');
  const warn = $('edit-rgpd-warning');
  const mEl = $('edit-rgpd-matches');
  if (!warn || !mEl) return;
  if (matches.length) {
    mEl.textContent = matches.join(', ');
    warn.classList.remove('hidden');
  } else {
    warn.classList.add('hidden');
  }
}

function saveEditedEntry() {
  const entry = state.entries.find((e) => e.id === ui.editingEntryId);
  if (!entry) return;
  const note = ($('edit-entry-note').value || '').trim();
  const tagIds = Array.from(ui.editingEntryTags);
  if (!note && !tagIds.length) {
    showToast('Deja al menos una etiqueta o una nota observable.', 'error');
    return;
  }

  const dtVal = $('edit-entry-date').value;
  if (dtVal) {
    const parsed = new Date(dtVal);
    if (!Number.isNaN(parsed.getTime())) entry.createdAt = parsed.toISOString();
  }
  entry.term = TERMS.includes($('edit-entry-term').value) ? $('edit-entry-term').value : entry.term;
  entry.subject = $('edit-entry-subject').value || '';
  entry.polarity = POLARITIES[$('edit-entry-polarity').value] ? $('edit-entry-polarity').value : 'neutral';
  entry.tagIds = tagIds;
  entry.note = note;
  entry.updatedAt = new Date().toISOString();

  state.entries.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  saveState({ touchUpdatedAt: true, syncCloud: true });
  closeModal('modal-edit-entry');
  renderAll();
  showToast('Observación actualizada.', 'success');
}

function deleteEntryById(entryId) {
  const target = state.entries.find((e) => e.id === entryId);
  if (!target) return;
  if (!window.confirm(`¿Eliminar esta observación de ${target.studentCode}?`)) return;
  state.entries = state.entries.filter((e) => e.id !== entryId);
  offlineQueue = offlineQueue.filter((q) => q.id !== entryId);
  persistOfflineQueue();
  saveState({ touchUpdatedAt: true, syncCloud: true });
  updateNavBadges();
  closeModal('modal-edit-entry');
  renderAll();
  showToast('Observación eliminada.', 'info');
}

// ============================================================================
// VISTA 3: RESUMEN PARA REPORTS, COPILOTO IA Y HOJA A4
// ============================================================================
function getSummaryEntries() {
  return state.entries
    .filter((e) => {
      if (e.groupId !== ui.summaryGroupId) return false;
      if (e.studentCode !== ui.summaryStudentCode) return false;
      if (ui.summaryTerm !== 'all' && e.term !== ui.summaryTerm) return false;
      return true;
    })
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

function getSelectedSummaryEntries(allEntries) {
  return allEntries.filter((e) => ui.summaryCheckedIds.has(e.id));
}

function summarizeTagFrequencies(entries) {
  const lookup = getTagLookup();
  const counts = new Map();
  entries.forEach((e) => {
    e.tagIds.forEach((id) => {
      const meta = lookup.get(id);
      if (!meta) return;
      const prev = counts.get(id) || { id, label: meta.label, color: meta.color, polarity: meta.polarity, categoryName: meta.categoryName, count: 0 };
      prev.count += 1;
      counts.set(id, prev);
    });
  });
  return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function buildReportsIlpBlock(studentCode, entries) {
  if (!entries.length) return '';
  const freqs = summarizeTagFrequencies(entries);
  const posTags = freqs.filter((t) => t.polarity === 'positive').map((t) => t.label.toLowerCase());
  const attTags = freqs.filter((t) => t.polarity === 'attention').map((t) => t.label.toLowerCase());
  const neuTags = freqs.filter((t) => t.polarity === 'neutral').map((t) => t.label.toLowerCase());

  const parts = [];
  if (posTags.length) {
    parts.push(`Fortalezas observables en aula (${studentCode}): ${posTags.slice(0, 4).join('; ')}.`);
  }
  if (neuTags.length) {
    parts.push(`Estrategias y apoyos que favorecen su respuesta: ${neuTags.slice(0, 4).join('; ')}.`);
  }
  if (attTags.length) {
    parts.push(`Aspectos a seguir acompañando: ${attTags.slice(0, 4).join('; ')}.`);
  }

  const notes = entries
    .map((e) => String(e.note || '').trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  if (notes.length) {
    const cleanNotes = notes.slice(-5).map((n) => (/[.!?]$/.test(n) ? n : `${n}.`));
    parts.push(`Evidencias concretas: ${cleanNotes.join(' ')}`);
  }

  return parts.join(' ').trim();
}

function buildEvidenceDigestForAi(studentCode, entries) {
  const lookup = getTagLookup();
  return entries.map((e) => {
    const tags = e.tagIds.map((id) => lookup.get(id)?.label).filter(Boolean).join(', ');
    const subj = e.subject ? `[${e.subject}] ` : '';
    const pol = POLARITIES[e.polarity]?.short || 'Neutral';
    const note = e.note ? ` Nota: ${e.note}` : '';
    return `- (${pol}) ${subj}${tags || 'Observación'}.${note}`;
  }).join('\n');
}

function renderSummaryView() {
  const grpSel = $('summary-group-select');
  if (grpSel) {
    grpSel.innerHTML = state.groups.map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`).join('');
    if (!getGroupById(ui.summaryGroupId)) ui.summaryGroupId = state.activeGroupId;
    grpSel.value = ui.summaryGroupId;
  }

  const group = getGroupById(ui.summaryGroupId);
  const studentSet = new Set(group ? group.students : []);
  state.entries.forEach((e) => {
    if (e.groupId === ui.summaryGroupId) studentSet.add(e.studentCode);
  });
  const students = Array.from(studentSet).sort();

  const stuSel = $('summary-student-select');
  if (stuSel) {
    if (!students.includes(ui.summaryStudentCode)) {
      ui.summaryStudentCode = students[0] || '';
      ui.summaryCheckedIds.clear();
    }
    stuSel.innerHTML = students.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    stuSel.value = ui.summaryStudentCode;
  }

  $('summary-term-select').value = ui.summaryTerm;

  const emptyEl = $('summary-empty-state');
  const contentEl = $('summary-content');
  if (!ui.summaryStudentCode) {
    emptyEl?.classList.remove('hidden');
    contentEl?.classList.add('hidden');
    return;
  }

  emptyEl?.classList.add('hidden');
  contentEl?.classList.remove('hidden');

  const entries = getSummaryEntries();
  const validIds = new Set(entries.map((e) => e.id));
  const hadAnyValid = Array.from(ui.summaryCheckedIds).some((id) => validIds.has(id));
  if (!hadAnyValid && entries.length) {
    ui.summaryCheckedIds = new Set(entries.map((e) => e.id));
  } else {
    Array.from(ui.summaryCheckedIds).forEach((id) => {
      if (!validIds.has(id)) ui.summaryCheckedIds.delete(id);
    });
  }

  const selectedEntries = getSelectedSummaryEntries(entries);
  $('summary-entry-count').textContent = `${entries.length} ${entries.length === 1 ? 'apunte' : 'apuntes'}`;

  // Etiquetas frecuentes
  const freqEl = $('summary-tag-counts');
  if (freqEl) {
    const freqs = summarizeTagFrequencies(entries);
    freqEl.innerHTML = freqs.length
      ? freqs.map((f) => `
          <div class="freq-item">
            <span class="tag-badge tone-${escapeHtml(f.color)}">${escapeHtml(f.label)}</span>
            <span class="freq-count">×${f.count}</span>
          </div>
        `).join('')
      : '<p class="empty-hint">Sin etiquetas registradas para este alumno y periodo.</p>';
  }

  // Cronología seleccionable
  const notesEl = $('summary-notes-list');
  if (notesEl) {
    const lookup = getTagLookup();
    notesEl.innerHTML = entries.length
      ? entries.map((e) => {
          const checked = ui.summaryCheckedIds.has(e.id);
          const tagsText = e.tagIds.map((id) => lookup.get(id)?.label).filter(Boolean).join(', ');
          return `
            <label class="summary-note-row">
              <input type="checkbox" data-summary-check="${escapeHtml(e.id)}" ${checked ? 'checked' : ''} />
              <div class="summary-note-body">
                <span class="summary-note-date">${escapeHtml(formatShortDate(e.createdAt))}${e.subject ? ` · ${escapeHtml(e.subject)}` : ''} · ${escapeHtml(POLARITIES[e.polarity]?.short || '')}</span>
                ${tagsText ? `<strong>${escapeHtml(tagsText)}</strong>` : ''}
                ${e.note ? `<span>${escapeHtml(e.note)}</span>` : ''}
              </div>
            </label>
          `;
        }).join('')
      : '<p class="empty-hint">No hay apuntes en este periodo. Puedes igualmente rellenar la hoja de tutoría manualmente.</p>';
  }

  // Bloque ILP
  const ilpEl = $('reports-ilp-preview');
  if (ilpEl) {
    ilpEl.value = buildReportsIlpBlock(ui.summaryStudentCode, selectedEntries);
  }

  // Cargar campos de la hoja de tutoría
  loadTutoringSheetFields();
  syncAiModelSelects();
  updateAiIndicators();
}

function loadTutoringSheetFields() {
  const key = getSheetKey(ui.summaryGroupId, ui.summaryStudentCode, ui.summaryTerm);
  const sheet = state.tutoringSheets[key] || {};
  $('sheet-date').value = sheet.date || todayDateInput();
  $('sheet-next-date').value = sheet.nextDate || '';
  $('sheet-strengths').value = sheet.strengths || '';
  $('sheet-priority').value = sheet.priority || '';
  $('sheet-agreement-1').value = sheet.agreement1 || '';
  $('sheet-agreement-2').value = sheet.agreement2 || '';
  $('sheet-followup-note').value = sheet.followupNote || '';
}

function saveTutoringSheetFields() {
  if (!ui.summaryGroupId || !ui.summaryStudentCode) return;
  const key = getSheetKey(ui.summaryGroupId, ui.summaryStudentCode, ui.summaryTerm);
  state.tutoringSheets[key] = {
    date: $('sheet-date').value || todayDateInput(),
    nextDate: $('sheet-next-date').value || '',
    strengths: $('sheet-strengths').value || '',
    priority: $('sheet-priority').value || '',
    agreement1: $('sheet-agreement-1').value || '',
    agreement2: $('sheet-agreement-2').value || '',
    followupNote: $('sheet-followup-note').value || '',
    updatedAt: new Date().toISOString()
  };
  saveState({ touchUpdatedAt: true, syncCloud: true });
}

function autofillTutoringSheet() {
  const entries = getSummaryEntries();
  const selected = getSelectedSummaryEntries(entries);
  const base = selected.length ? selected : entries;
  if (!base.length) {
    showToast('No hay apuntes de este alumno para autorrellenar.', 'info');
    return;
  }
  const freqs = summarizeTagFrequencies(base);
  const posTags = freqs.filter((t) => t.polarity === 'positive').map((t) => t.label.toLowerCase());
  const attTags = freqs.filter((t) => t.polarity === 'attention').map((t) => t.label.toLowerCase());
  const neuTags = freqs.filter((t) => t.polarity === 'neutral').map((t) => t.label.toLowerCase());

  const strengthsText = posTags.length
    ? `En el día a día del aula se observa una buena disposición en: ${posTags.slice(0, 4).join(', ')}.`
    : 'Muestra una actitud respetuosa en el aula y responde bien al acompañamiento cercano.';

  let priorityText = '';
  if (attTags.length) {
    priorityText = `Priorizamos acompañar de forma gradual: ${attTags.slice(0, 2).join(' y ')}.`;
  } else if (neuTags.length) {
    priorityText = `Consolidar el uso autónomo de las estrategias que le funcionan (${neuTags.slice(0, 2).join(', ')}).`;
  } else {
    priorityText = 'Mantener el ritmo de trabajo y fomentar pequeños retos de autonomía personal.';
  }

  let agr1 = 'Dedicar un rato tranquilo en casa a comentar una tarea o lectura del día, reforzando los avances concretos.';
  let agr2 = 'Mantener una rutina breve de organización de material y agenda al final de la tarde.';
  if (attTags.some((t) => t.includes('bloquea') || t.includes('frustración') || t.includes('error'))) {
    agr1 = 'Dividir los deberes en pasos cortos y celebrar el intento cuando corrige un error con calma.';
  } else if (attTags.some((t) => t.includes('enunciado') || t.includes('lectura'))) {
    agr1 = 'Practicar lectura compartida breve y pedir que explique la consigna con sus propias palabras antes de empezar.';
  }
  if (neuTags.some((t) => t.includes('visual') || t.includes('paso a paso'))) {
    agr2 = 'Usar una lista visual sencilla de 2–3 pasos para arrancar tareas y preparar el estuche la tarde anterior.';
  }

  $('sheet-strengths').value = strengthsText;
  $('sheet-priority').value = priorityText;
  $('sheet-agreement-1').value = agr1;
  $('sheet-agreement-2').value = agr2;
  saveTutoringSheetFields();
  showToast('Hoja autorrellenada desde evidencias. Puedes editar cada bloque.', 'success');
}

function buildTutoringSheetHtml() {
  const group = getGroupById(ui.summaryGroupId);
  const termLabel = ui.summaryTerm === 'all' ? 'Todo el curso' : `Trimestre ${ui.summaryTerm.slice(1)}`;
  const dateStr = formatDateInputEs($('sheet-date').value || todayDateInput());
  const nextDateVal = $('sheet-next-date').value;
  const strengths = ($('sheet-strengths').value || '').trim();
  const priority = ($('sheet-priority').value || '').trim();
  const ag1 = ($('sheet-agreement-1').value || '').trim();
  const ag2 = ($('sheet-agreement-2').value || '').trim();
  const followup = ($('sheet-followup-note').value || '').trim();

  return `
    <div class="tutor-sheet">
      <header class="ts-header">
        <div class="ts-kicker">SuiteDocente · Diario de Aula · Hoja de seguimiento</div>
        <h1 class="ts-title">Tutoría y acompañamiento casa–colegio</h1>
        <div class="ts-meta-strip">
          <span><strong>Código:</strong> ${escapeHtml(ui.summaryStudentCode || '—')}</span>
          <span><strong>Curso / Grupo:</strong> ${escapeHtml(group ? group.name : '—')}</span>
          <span><strong>Periodo:</strong> ${escapeHtml(termLabel)}</span>
          <span><strong>Fecha:</strong> ${escapeHtml(dateStr)}</span>
        </div>
      </header>

      <section class="ts-block">
        <h2 class="ts-block-title">1. Fortalezas observadas</h2>
        <p class="ts-block-text">${escapeHtml(strengths)}</p>
      </section>

      <section class="ts-block">
        <h2 class="ts-block-title">2. Área prioritaria</h2>
        <p class="ts-block-text ts-block-text-sm">${escapeHtml(priority)}</p>
      </section>

      <section class="ts-block">
        <h2 class="ts-block-title">3. Dos acuerdos casa–colegio</h2>
        <div class="ts-agreements">
          <div class="ts-agreement-item"><strong>Acuerdo 1:</strong> ${escapeHtml(ag1)}</div>
          <div class="ts-agreement-item"><strong>Acuerdo 2:</strong> ${escapeHtml(ag2)}</div>
        </div>
      </section>

      <section class="ts-followup">
        <h2 class="ts-followup-title">Seguimiento${nextDateVal ? ` · Próxima revisión: ${escapeHtml(formatDateInputEs(nextDateVal))}` : ''}</h2>
        <p class="ts-followup-text">${escapeHtml(followup)}</p>
      </section>

      <div class="ts-signatures">
        <div class="ts-sign-box">Docente / Tutoría</div>
        <div class="ts-sign-box">Familia / Representante legal</div>
      </div>

      <footer class="ts-footer">
        <span>Documento pseudonimizado (RGPD · LO 3/2018)</span>
        <span>Basado en observaciones cualitativas de aula</span>
      </footer>
    </div>
  `;
}

function openPrintPreview() {
  saveTutoringSheetFields();
  const html = buildTutoringSheetHtml();
  $('modal-print-preview-content').innerHTML = html;
  $('print-tutoring-root').innerHTML = html;
  openModal('modal-print-preview');
}

function printTutoringSheet() {
  saveTutoringSheetFields();
  $('print-tutoring-root').innerHTML = buildTutoringSheetHtml();
  window.print();
}

// ============================================================================
// COPILOTO IA OPCIONAL (GEMINI + AbortController 60s + DETECCIÓN DE MODELOS)
// ============================================================================
async function callGeminiAPI({ apiKey, model, payload, externalController, timeoutMs = 60000 }) {
  const effectiveKey = String(apiKey || '').trim();
  if (!effectiveKey) throw new Error('Falta tu API Key de Google AI Studio.');
  const effectiveModel = String(model || DEFAULT_AI_MODEL).trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(effectiveModel)}:generateContent?key=${encodeURIComponent(effectiveKey)}`;
  const delays = [1000, 2000, 4000];
  let lastError = null;

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    const controller = externalController || new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const errMsg = (errData && errData.error && errData.error.message) || `Error HTTP ${res.status}`;
        if ((res.status === 429 || res.status === 503 || res.status >= 500) && attempt < delays.length) {
          lastError = new Error(errMsg);
          await new Promise((r) => setTimeout(r, delays[attempt]));
          continue;
        }
        throw new Error(errMsg);
      }
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() || '';
      if (!text) throw new Error('La respuesta de Gemini llegó vacía.');
      return text;
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') {
        throw new Error(timedOut ? 'La solicitud superó el tiempo límite (60 s).' : 'Solicitud cancelada por el usuario.');
      }
      lastError = err;
      if (attempt >= delays.length) throw lastError;
    }
  }
  throw lastError || new Error('No se pudo conectar con Gemini.');
}

async function detectGeminiModels() {
  const apiKey = ($('cfg-api-key')?.value || state.privateAi.apiKey || '').trim();
  if (!apiKey) {
    showToast('Introduce primero tu API Key para detectar modelos.', 'error');
    return;
  }
  const btn = $('btn-detect-models');
  const hint = $('gemini-model-hint');
  if (btn) btn.disabled = true;
  if (hint) hint.textContent = 'Consultando modelos disponibles…';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, {
      method: 'GET',
      signal: controller.signal
    });
    clearTimeout(timer);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);

    const models = (Array.isArray(data.models) ? data.models : [])
      .filter((m) => /gemini/i.test(String(m?.name || '')) && Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => ({
        id: String(m.name || '').replace(/^models\//, '').trim(),
        display: String(m.displayName || '').trim()
      }))
      .filter((m) => Boolean(m.id));
    if (!models.length) throw new Error('No se devolvieron modelos Gemini compatibles.');

    const rank = (id) => id === 'gemini-3.8-flash' ? 0 : id === 'gemini-3.5-flash-lite' ? 1 : id === 'gemini-4-hydrogen' ? 2 : /flash/i.test(id) ? 3 : /pro/i.test(id) ? 4 : 5;
    models.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));

    ['cfg-gemini-model', 'ai-quick-model'].forEach((selId) => {
      const sel = $(selId);
      if (!sel) return;
      sel.querySelector('optgroup[data-detected]')?.remove();
      const group = document.createElement('optgroup');
      group.label = 'Detectados en tu API Key';
      group.setAttribute('data-detected', '1');
      models.forEach((m) => {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.display ? `${m.display} (${m.id})` : m.id;
        group.appendChild(opt);
      });
      sel.appendChild(group);
    });
    if (hint) hint.textContent = `${models.length} modelos compatibles detectados.`;
    showToast(`${models.length} modelos Gemini detectados.`, 'success');
  } catch (err) {
    clearTimeout(timer);
    if (hint) hint.textContent = `No se pudieron detectar modelos: ${err.message}`;
    showToast(`Error al detectar modelos: ${err.message}`, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function generateAiDraft() {
  const apiKey = String(state.privateAi.apiKey || '').trim();
  if (!apiKey) {
    openAiSettingsModal();
    showToast('Configura tu API Key de Gemini para usar el Copiloto IA.', 'info');
    return;
  }

  const allEntries = getSummaryEntries();
  const selected = getSelectedSummaryEntries(allEntries);
  if (!selected.length) {
    showToast('Marca al menos una evidencia observable para redactar el borrador.', 'error');
    return;
  }

  const purpose = $('ai-purpose-select').value;
  const model = $('ai-quick-model').value || state.privateAi.model || DEFAULT_AI_MODEL;
  const digest = buildEvidenceDigestForAi(ui.summaryStudentCode, selected);

  const systemRule = purpose === 'family'
    ? 'Redacta en español de España un borrador breve (2 a 4 frases) para comentar en una entrevista con la familia. Tono cercano, respetuoso, constructivo y prudente. Basa cada afirmación únicamente en las evidencias proporcionadas. No inventes anécdotas, diagnósticos, notas ni porcentajes. No uses el código del alumno como nombre; habla en tercera persona neutra ("en clase", "se observa que").'
    : 'Redacta en español de España un borrador breve (2 a 4 frases) listo para pegar en "Evidencias personales y apoyos ILP" de un boletín escolar (Reports). Tono profesional, objetivo, prudente y en presente observable. REGLAS ESTRICTAS: no inventes actividades no mencionadas; no uses porcentajes ni notas numéricas; NO incluyas referencias temporales como "a lo largo del trimestre", "durante el trimestre" o "este curso"; no uses palabras exageradas ("ejemplar", "impecable") ni frases vacías de IA.';

  const prompt = `${systemRule}\n\nEVIDENCIAS OBSERVABLES REGISTRADAS:\n${digest}\n\nDevuelve únicamente el párrafo editable (sin encabezados ni viñetas).`;

  if (ui.aiController) ui.aiController.abort();
  ui.aiController = new AbortController();

  $('btn-ai-generate').disabled = true;
  $('btn-ai-generate-label').textContent = 'Generando…';
  $('btn-ai-cancel').classList.remove('hidden');

  try {
    const text = await callGeminiAPI({
      apiKey,
      model,
      payload: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.35, maxOutputTokens: 320 }
      },
      externalController: ui.aiController,
      timeoutMs: 60000
    });
    $('ai-draft-preview').value = text.trim();
    showToast('Borrador listo. Revísalo y edítalo antes de copiar.', 'success');
  } catch (err) {
    showToast(err.message || 'No se pudo generar el borrador.', 'error');
  } finally {
    ui.aiController = null;
    $('btn-ai-generate').disabled = false;
    $('btn-ai-generate-label').textContent = 'Generar borrador IA';
    $('btn-ai-cancel').classList.add('hidden');
  }
}

function openAiSettingsModal() {
  $('cfg-api-key').value = state.privateAi.apiKey || '';
  $('cfg-sync-ai-key').checked = state.config.syncAiKey !== false;
  syncAiModelSelects();
  openModal('modal-ai-settings');
}

// ============================================================================
// VISTA 4: CONFIGURACIÓN, GRUPOS, IMPORTACIÓN, CATÁLOGO, CSV/JSON
// ============================================================================
function renderSettingsView() {
  const grpList = $('settings-groups-list');
  if (!getGroupById(ui.settingsGroupId)) ui.settingsGroupId = state.activeGroupId;
  const grp = getGroupById(ui.settingsGroupId);

  if (grpList) {
    grpList.innerHTML = state.groups.map((g) => `
      <button type="button" class="group-pill-btn ${g.id === ui.settingsGroupId ? 'is-active' : ''}" data-settings-group="${escapeHtml(g.id)}">
        ${escapeHtml(g.name)} (${g.students.length})
      </button>
    `).join('');
  }

  if (grp) {
    $('edit-group-name').value = grp.name;
    const chips = $('settings-students-chips');
    if (chips) {
      chips.innerHTML = grp.students.length
        ? grp.students.map((c) => `
            <span class="code-chip">
              <span>${escapeHtml(c)}</span>
              <button type="button" data-remove-student="${escapeHtml(c)}" title="Quitar ${escapeHtml(c)}" aria-label="Quitar ${escapeHtml(c)}">×</button>
            </span>
          `).join('')
        : '<p class="empty-hint">Sin códigos todavía. Añádelos arriba o importa una lista.</p>';
    }
  }

  renderCatalogSettings();
  updateAiIndicators();
}

function renderCatalogSettings() {
  const list = $('settings-catalog-list');
  if (!list) return;

  list.innerHTML = state.catalog.map((cat, cIdx) => {
    const colorOptions = CATEGORY_COLORS.map((col) => {
      const labels = { sky: 'Azul', indigo: 'Índigo', emerald: 'Esmeralda', teal: 'Turquesa', amber: 'Ámbar', slate: 'Pizarra' };
      return `<option value="${col}" ${cat.color === col ? 'selected' : ''}>${labels[col]}</option>`;
    }).join('');

    const tagsHtml = (cat.tags || []).map((tag, tIdx) => `
      <div class="catalog-tag-row ${tag.hidden ? 'is-hidden' : ''}">
        <span class="cat-dot" style="background:${COLOR_DOT_VAR[cat.color] || 'var(--cat-slate-dot)'}"></span>
        <input type="text" class="input-text" value="${escapeHtml(tag.label)}" data-tag-rename="${escapeHtml(cat.id)}::${escapeHtml(tag.id)}" aria-label="Nombre de etiqueta" />
        <select class="input-select" data-tag-polarity="${escapeHtml(cat.id)}::${escapeHtml(tag.id)}" aria-label="Polaridad sugerida">
          <option value="positive" ${tag.polarity === 'positive' ? 'selected' : ''}>Logro</option>
          <option value="neutral" ${tag.polarity === 'neutral' ? 'selected' : ''}>Neutral</option>
          <option value="attention" ${tag.polarity === 'attention' ? 'selected' : ''}>Atención</option>
        </select>
        <button type="button" class="order-btn" data-tag-move="${escapeHtml(cat.id)}::${escapeHtml(tag.id)}::-1" ${tIdx === 0 ? 'disabled' : ''} title="Subir">↑</button>
        <button type="button" class="order-btn" data-tag-move="${escapeHtml(cat.id)}::${escapeHtml(tag.id)}::1" ${tIdx === cat.tags.length - 1 ? 'disabled' : ''} title="Bajar">↓</button>
        <button type="button" class="btn btn-ghost btn-sm" data-tag-toggle="${escapeHtml(cat.id)}::${escapeHtml(tag.id)}">${tag.hidden ? 'Mostrar' : 'Ocultar'}</button>
        <button type="button" class="btn btn-danger-outline btn-sm" data-tag-delete="${escapeHtml(cat.id)}::${escapeHtml(tag.id)}">✕</button>
      </div>
    `).join('');

    return `
      <div class="catalog-cat-card ${cat.hidden ? 'is-hidden' : ''}">
        <div class="catalog-cat-head">
          <span class="cat-dot" style="background:${COLOR_DOT_VAR[cat.color] || 'var(--cat-slate-dot)'}"></span>
          <input type="text" class="input-text" value="${escapeHtml(cat.name)}" data-cat-rename="${escapeHtml(cat.id)}" aria-label="Nombre de categoría" />
          <select class="input-select input-select-sm" data-cat-color="${escapeHtml(cat.id)}" aria-label="Color de categoría">${colorOptions}</select>
          <button type="button" class="order-btn" data-cat-move="${escapeHtml(cat.id)}::-1" ${cIdx === 0 ? 'disabled' : ''} title="Subir categoría">↑</button>
          <button type="button" class="order-btn" data-cat-move="${escapeHtml(cat.id)}::1" ${cIdx === state.catalog.length - 1 ? 'disabled' : ''} title="Bajar categoría">↓</button>
          <button type="button" class="btn btn-ghost btn-sm" data-cat-toggle="${escapeHtml(cat.id)}">${cat.hidden ? 'Mostrar' : 'Ocultar'}</button>
          <button type="button" class="btn btn-danger-outline btn-sm" data-cat-delete="${escapeHtml(cat.id)}">Eliminar</button>
        </div>
        <div class="catalog-tags-list">${tagsHtml}</div>
        <div class="catalog-add-tag-row">
          <input type="text" class="input-text" placeholder="Nueva etiqueta en ${escapeHtml(cat.name)}…" id="add-tag-input-${escapeHtml(cat.id)}" />
          <select class="input-select" id="add-tag-pol-${escapeHtml(cat.id)}" aria-label="Polaridad nueva etiqueta">
            <option value="positive">Logro</option>
            <option value="neutral" selected>Neutral</option>
            <option value="attention">Atención</option>
          </select>
          <button type="button" class="btn btn-secondary btn-sm" data-cat-add-tag="${escapeHtml(cat.id)}">+ Añadir etiqueta</button>
        </div>
      </div>
    `;
  }).join('');
}

function parseCodesFromText(text) {
  const rawTokens = String(text || '')
    .split(/[\r\n,;]+/)
    .map((t) => t.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);

  const headerSkip = new Set(['codigo', 'código', 'code', 'alumno', 'alumna', 'student', 'id', 'cod']);
  const codes = [];
  const suspicious = [];

  rawTokens.forEach((tok) => {
    // Si es una línea CSV con varias columnas (p. ej. tabulador), tomar primera columna
    const first = tok.split(/\t/)[0].trim();
    if (!first) return;
    if (headerSkip.has(first.toLowerCase())) return;
    if (/\s/.test(first) && !/^[A-Za-z0-9_-]+\s+\d+$/.test(first)) {
      suspicious.push(first);
    }
    codes.push(first.toUpperCase());
  });

  return { codes: Array.from(new Set(codes)), suspicious };
}

function importCodesIntoActiveSettingsGroup(rawText) {
  const grp = getGroupById(ui.settingsGroupId);
  if (!grp) return;
  const { codes, suspicious } = parseCodesFromText(rawText);
  const feedback = $('import-codes-feedback');
  if (!codes.length) {
    if (feedback) feedback.textContent = 'No se encontraron códigos válidos para importar.';
    return;
  }
  const existing = new Set(grp.students);
  let added = 0;
  codes.forEach((c) => {
    if (!existing.has(c)) {
      grp.students.push(c);
      existing.add(c);
      added += 1;
    }
  });
  saveState({ touchUpdatedAt: true, syncCloud: true });
  renderAll();
  const msg = `Importados ${added} códigos nuevos (${codes.length - added} ya existían).` +
    (suspicious.length ? ` Revisa por RGPD si alguno es un nombre real: ${suspicious.slice(0, 3).join(', ')}.` : '');
  if (feedback) feedback.textContent = msg;
  showToast(`Importados ${added} códigos.`, 'success');
}

function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\n\r;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function exportCsv() {
  const tagLookup = getTagLookup();
  const headers = ['Fecha', 'Hora', 'Grupo', 'Código alumno', 'Trimestre', 'Asignatura', 'Polaridad', 'Categorías', 'Etiquetas', 'Nota observable'];
  const rows = state.entries.map((e) => {
    const grp = getGroupById(e.groupId);
    const tagObjs = e.tagIds.map((id) => tagLookup.get(id)).filter(Boolean);
    const cats = Array.from(new Set(tagObjs.map((t) => t.categoryName))).join(' | ');
    const labels = tagObjs.map((t) => t.label).join(' | ');
    return [
      formatShortDate(e.createdAt),
      formatTime(e.createdAt),
      grp ? grp.name : '',
      e.studentCode,
      e.term,
      e.subject || '',
      POLARITIES[e.polarity]?.short || e.polarity,
      cats,
      labels,
      e.note || ''
    ].map(csvCell).join(';');
  });

  const csvContent = '\uFEFF' + [headers.map(csvCell).join(';'), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `diario-aula-${todayDateInput()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('CSV descargado (UTF-8 con BOM).', 'success');
}

function exportJsonBackup() {
  const payload = {
    app: 'SuiteDocente-DiarioDeAula',
    slug: SLUG,
    exportedAt: new Date().toISOString(),
    ...buildDataPayload(),
    config: sanitizeConfigForSync(state.config)
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `diario-aula-backup-${todayDateInput()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('Copia JSON descargada (sin API Key).', 'success');
}

async function importJsonBackup(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!parsed || (!Array.isArray(parsed.groups) && !Array.isArray(parsed.entries))) {
      throw new Error('El archivo no parece una copia válida de Diario de Aula.');
    }
    const norm = normalizeLoadedState(parsed);
    state.groups = norm.groups;
    state.activeGroupId = norm.activeGroupId;
    state.catalog = norm.catalog;
    state.entries = norm.entries;
    state.tutoringSheets = norm.tutoringSheets;
    if (parsed.config && typeof parsed.config === 'object') {
      state.config.darkMode = Boolean(parsed.config.darkMode);
      if (TERMS.includes(parsed.config.activeTerm)) {
        state.config.activeTerm = parsed.config.activeTerm;
        ui.quickTerm = parsed.config.activeTerm;
      }
      applyTheme();
    }
    ui.summaryGroupId = state.activeGroupId;
    ui.settingsGroupId = state.activeGroupId;
    ui.filters.groupId = state.activeGroupId;
    saveState({ touchUpdatedAt: true, syncCloud: false });
    if (cloudSync.isConnected()) await cloudSync.pushNow();
    renderAll();
    showToast('Copia JSON restaurada correctamente.', 'success');
  } catch (err) {
    showToast(`Error al restaurar JSON: ${err.message}`, 'error');
  }
}

// ============================================================================
// MODAL CLOUD SYNC
// ============================================================================
function renderCloudModal() {
  const user = cloudSync.getUser();
  const title = $('cloud-status-title');
  const detail = $('cloud-status-detail');
  const btnIn = $('btn-cloud-signin');
  const btnPush = $('btn-cloud-push');
  const btnOut = $('btn-cloud-signout');

  if (user) {
    if (title) title.textContent = `Conectado · ${user.email || 'Cuenta Google'}`;
    if (detail) {
      const last = state.config.lastSyncAt ? formatShortDate(state.config.lastSyncAt) + ' ' + formatTime(state.config.lastSyncAt) : 'ahora';
      detail.textContent = `Colección aislada: diario_app/{uid} · Última sincronización: ${last}.`;
    }
    btnIn?.classList.add('hidden');
    btnPush?.classList.remove('hidden');
    btnOut?.classList.remove('hidden');
  } else {
    if (title) title.textContent = 'Modo local aislado';
    if (detail) detail.textContent = 'Tus datos se guardan en este navegador. Inicia sesión con Google para sincronizar entre móvil, iPad y PC.';
    btnIn?.classList.remove('hidden');
    btnPush?.classList.add('hidden');
    btnOut?.classList.add('hidden');
  }

  const jsonBox = $('cfg-firebase-json');
  if (jsonBox) {
    jsonBox.value = state.config.firebaseConfig ? JSON.stringify(state.config.firebaseConfig, null, 2) : '';
  }
}

// ============================================================================
// RENDER GLOBAL Y EVENTOS
// ============================================================================
function renderAll() {
  updateNavBadges();
  updateAiIndicators();
  renderQuickView();
  if (ui.activeView === 'history') renderHistoryView();
  if (ui.activeView === 'summary') renderSummaryView();
  if (ui.activeView === 'settings') renderSettingsView();
}

function bindEvents() {
  // Navegación principal (escritorio y móvil)
  document.addEventListener('click', (e) => {
    const viewBtn = e.target.closest('[data-view]');
    if (viewBtn) {
      switchView(viewBtn.dataset.view);
      return;
    }
    const jumpBtn = e.target.closest('[data-view-jump]');
    if (jumpBtn) {
      switchView(jumpBtn.dataset.viewJump);
      return;
    }
    const closeBtn = e.target.closest('[data-close-modal]');
    if (closeBtn) {
      closeModal(closeBtn.dataset.closeModal);
      return;
    }
  });

  // Cerrar modal pulsando el fondo
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  // Escape para cerrar modales
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => closeModal(m.id));
    }
  });

  // Tema claro/oscuro
  $('btn-toggle-dark').addEventListener('click', () => {
    state.config.darkMode = !state.config.darkMode;
    applyTheme();
    saveState({ touchUpdatedAt: false, syncCloud: true });
    if (ui.activeView === 'analytics') renderDiarioCharts();
  });

  // Botones de cabecera: nube e IA
  $('btn-sync-status').addEventListener('click', () => {
    renderCloudModal();
    openModal('modal-cloud-sync');
  });
  $('btn-open-ai-settings').addEventListener('click', openAiSettingsModal);

  // ---- VISTA 1: REGISTRO RÁPIDO ----
  $('quick-group-select').addEventListener('change', (e) => {
    state.activeGroupId = e.target.value;
    ui.quickSelectedStudents.clear();
    ui.filters.groupId = state.activeGroupId;
    ui.summaryGroupId = state.activeGroupId;
    ui.settingsGroupId = state.activeGroupId;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderQuickView();
  });

  document.querySelectorAll('[data-quick-term]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.quickTerm = btn.dataset.quickTerm;
      state.config.activeTerm = ui.quickTerm;
      saveState({ touchUpdatedAt: false, syncCloud: true });
      renderQuickView();
    });
  });

  $('quick-students-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-student-code]');
    if (!btn) return;
    const code = btn.dataset.studentCode;
    if (ui.quickSelectedStudents.has(code)) ui.quickSelectedStudents.delete(code);
    else ui.quickSelectedStudents.add(code);
    renderQuickView();
  });

  $('btn-quick-clear-students').addEventListener('click', () => {
    ui.quickSelectedStudents.clear();
    renderQuickView();
  });

  $('quick-cat-filter').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat-filter]');
    if (!btn) return;
    ui.quickCategoryFilter = btn.dataset.catFilter;
    renderQuickView();
  });

  $('quick-tags-container').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-tag]');
    if (!btn) return;
    const id = btn.dataset.quickTag;
    if (ui.quickSelectedTags.has(id)) ui.quickSelectedTags.delete(id);
    else ui.quickSelectedTags.add(id);
    suggestPolarityFromSelectedTags();
    renderQuickView();
  });

  $('btn-quick-clear-tags').addEventListener('click', () => {
    ui.quickSelectedTags.clear();
    ui.quickPolarityManual = false;
    ui.quickPolarity = 'neutral';
    renderQuickView();
  });

  $('quick-subject-group').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-subject]');
    if (!btn) return;
    ui.quickSubject = btn.dataset.quickSubject;
    renderQuickView();
  });

  $('quick-polarity-group').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-polarity]');
    if (!btn) return;
    ui.quickPolarity = btn.dataset.quickPolarity;
    ui.quickPolarityManual = true;
    renderQuickView();
  });

  $('quick-note').addEventListener('input', checkQuickRgpdWarning);
  $('btn-dismiss-rgpd-quick').addEventListener('click', () => {
    const matches = detectPotentialProperNames($('quick-note').value);
    ui.rgpdDismissedFor = matches.join('|');
    $('quick-rgpd-warning').classList.add('hidden');
  });

  $('btn-save-continue').addEventListener('click', saveQuickEntry);
  $('btn-undo-last').addEventListener('click', undoLastSave);

  // ---- VISTA 2: HISTORIAL ----
  $('btn-coverage-sort').addEventListener('click', () => {
    ui.coverageSort = ui.coverageSort === 'least' ? 'code' : 'least';
    renderHistoryView();
  });
  $('btn-coverage-toggle').addEventListener('click', () => {
    ui.coverageOpen = !ui.coverageOpen;
    renderHistoryView();
  });
  $('history-coverage-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cov-student]');
    if (!btn) return;
    const code = btn.dataset.covStudent;
    ui.filters.studentCode = ui.filters.studentCode === code ? 'all' : code;
    renderHistoryView();
  });

  $('filter-group').addEventListener('change', (e) => { ui.filters.groupId = e.target.value; ui.filters.studentCode = 'all'; renderHistoryView(); });
  $('filter-term').addEventListener('change', (e) => { ui.filters.term = e.target.value; renderHistoryView(); });
  $('filter-student').addEventListener('change', (e) => { ui.filters.studentCode = e.target.value; renderHistoryView(); });
  $('filter-subject').addEventListener('change', (e) => { ui.filters.subject = e.target.value; renderHistoryView(); });
  $('filter-category').addEventListener('change', (e) => { ui.filters.categoryId = e.target.value; ui.filters.tagId = 'all'; renderHistoryView(); });
  $('filter-tag').addEventListener('change', (e) => { ui.filters.tagId = e.target.value; renderHistoryView(); });
  $('filter-polarity').addEventListener('change', (e) => { ui.filters.polarity = e.target.value; renderHistoryView(); });
  $('filter-search').addEventListener('input', (e) => { ui.filters.search = e.target.value; renderHistoryView(); });

  $('btn-clear-filters').addEventListener('click', () => {
    ui.filters = {
      groupId: state.activeGroupId,
      term: 'all',
      studentCode: 'all',
      subject: 'all',
      categoryId: 'all',
      tagId: 'all',
      polarity: 'all',
      search: ''
    };
    renderHistoryView();
  });

  $('history-timeline').addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit-entry]');
    if (editBtn) { openEditEntryModal(editBtn.dataset.editEntry); return; }
    const delBtn = e.target.closest('[data-delete-entry]');
    if (delBtn) { deleteEntryById(delBtn.dataset.deleteEntry); }
  });

  // Modal edición
  $('edit-entry-tags').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-edit-tag]');
    if (!btn) return;
    const id = btn.dataset.editTag;
    if (ui.editingEntryTags.has(id)) {
      ui.editingEntryTags.delete(id);
      btn.classList.remove('is-selected');
    } else {
      ui.editingEntryTags.add(id);
      btn.classList.add('is-selected');
    }
  });
  $('edit-entry-note').addEventListener('input', checkEditRgpdWarning);
  $('btn-edit-save-entry').addEventListener('click', saveEditedEntry);
  $('btn-edit-delete-entry').addEventListener('click', () => {
    if (ui.editingEntryId) deleteEntryById(ui.editingEntryId);
  });

  // ---- VISTA 3: RESUMEN, COPILOTO IA Y HOJA A4 ----
  $('summary-group-select').addEventListener('change', (e) => {
    ui.summaryGroupId = e.target.value;
    ui.summaryStudentCode = '';
    ui.summaryCheckedIds.clear();
    renderSummaryView();
  });
  $('summary-student-select').addEventListener('change', (e) => {
    ui.summaryStudentCode = e.target.value;
    ui.summaryCheckedIds.clear();
    renderSummaryView();
  });
  $('summary-term-select').addEventListener('change', (e) => {
    ui.summaryTerm = e.target.value;
    ui.summaryCheckedIds.clear();
    renderSummaryView();
  });

  const stepSummaryStudent = (delta) => {
    const sel = $('summary-student-select');
    if (!sel || !sel.options.length) return;
    const idx = Math.max(0, sel.selectedIndex);
    const next = (idx + delta + sel.options.length) % sel.options.length;
    ui.summaryStudentCode = sel.options[next].value;
    ui.summaryCheckedIds.clear();
    renderSummaryView();
  };
  $('btn-summary-prev').addEventListener('click', () => stepSummaryStudent(-1));
  $('btn-summary-next').addEventListener('click', () => stepSummaryStudent(1));

  $('summary-notes-list').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-summary-check]');
    if (!cb) return;
    const id = cb.dataset.summaryCheck;
    if (cb.checked) ui.summaryCheckedIds.add(id);
    else ui.summaryCheckedIds.delete(id);
    const entries = getSummaryEntries();
    $('reports-ilp-preview').value = buildReportsIlpBlock(ui.summaryStudentCode, getSelectedSummaryEntries(entries));
  });

  $('btn-summary-check-all').addEventListener('click', () => {
    ui.summaryCheckedIds = new Set(getSummaryEntries().map((e) => e.id));
    renderSummaryView();
  });
  $('btn-summary-check-none').addEventListener('click', () => {
    ui.summaryCheckedIds.clear();
    renderSummaryView();
  });
  $('btn-rebuild-ilp').addEventListener('click', () => {
    const entries = getSummaryEntries();
    $('reports-ilp-preview').value = buildReportsIlpBlock(ui.summaryStudentCode, getSelectedSummaryEntries(entries));
    showToast('Bloque ILP regenerado desde las evidencias marcadas.', 'info');
  });
  $('btn-copy-ilp').addEventListener('click', async () => {
    const text = ($('reports-ilp-preview').value || '').trim();
    if (!text) { showToast('No hay texto para copiar.', 'error'); return; }
    const ok = await copyTextToClipboard(text);
    showToast(ok ? 'Bloque copiado para pegar en Reports (ILP).' : 'No se pudo copiar automáticamente.', ok ? 'success' : 'error');
  });

  // Copiloto IA
  $('ai-quick-model').addEventListener('change', (e) => {
    state.privateAi.model = e.target.value || DEFAULT_AI_MODEL;
    if (state.privateAi.apiKey) lastRemotePrivateAi = { apiKey: state.privateAi.apiKey, model: state.privateAi.model };
    savePrivateAi({ syncCloud: true });
    syncAiModelSelects();
  });
  $('btn-ai-inline-cfg').addEventListener('click', openAiSettingsModal);
  $('btn-ai-generate').addEventListener('click', generateAiDraft);
  $('btn-ai-cancel').addEventListener('click', () => {
    if (ui.aiController) ui.aiController.abort();
  });
  $('btn-ai-copy').addEventListener('click', async () => {
    const text = ($('ai-draft-preview').value || '').trim();
    if (!text) { showToast('El borrador está vacío.', 'error'); return; }
    const ok = await copyTextToClipboard(text);
    showToast(ok ? 'Borrador copiado al portapapeles.' : 'No se pudo copiar.', ok ? 'success' : 'error');
  });
  $('btn-ai-to-ilp').addEventListener('click', () => {
    const text = ($('ai-draft-preview').value || '').trim();
    if (!text) { showToast('Genera o escribe un borrador primero.', 'info'); return; }
    $('reports-ilp-preview').value = text;
    showToast('Borrador pasado al bloque ILP editable.', 'success');
  });
  $('btn-ai-to-sheet').addEventListener('click', () => {
    const text = ($('ai-draft-preview').value || '').trim();
    if (!text) { showToast('Genera o escribe un borrador primero.', 'info'); return; }
    $('sheet-strengths').value = text;
    saveTutoringSheetFields();
    showToast('Borrador pasado a Fortalezas de la hoja de tutoría.', 'success');
  });

  // Hoja de tutoría
  ['sheet-date', 'sheet-next-date', 'sheet-strengths', 'sheet-priority', 'sheet-agreement-1', 'sheet-agreement-2', 'sheet-followup-note'].forEach((id) => {
    $(id).addEventListener('input', saveTutoringSheetFields);
  });
  $('btn-sheet-autofill').addEventListener('click', autofillTutoringSheet);
  $('btn-sheet-preview').addEventListener('click', openPrintPreview);
  $('btn-sheet-print').addEventListener('click', printTutoringSheet);
  $('btn-preview-print-now').addEventListener('click', () => {
    closeModal('modal-print-preview');
    printTutoringSheet();
  });

  // ---- VISTA 4: AJUSTES ----
  $('settings-groups-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-settings-group]');
    if (!btn) return;
    ui.settingsGroupId = btn.dataset.settingsGroup;
    renderSettingsView();
  });

  $('form-add-group').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = ($('new-group-name').value || '').trim();
    const grade = $('new-group-grade').value || '3º EP';
    const coreGroupId = $('new-group-core-group')?.value || '';
    if (!name) return;
    const preloaded = coreGroupId
      ? getStudentsByGroup(coreData, coreGroupId, { includeInactive: false }).map((cs) => cs.code)
      : [];
    const newGrp = { id: uid('grp'), name, grade, students: preloaded, coreGroupId: coreGroupId || null };
    state.groups.push(newGrp);
    ui.settingsGroupId = newGrp.id;
    state.activeGroupId = newGrp.id;
    $('new-group-name').value = '';
    if ($('new-group-core-group')) $('new-group-core-group').value = '';
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast(`Grupo "${name}" creado${preloaded.length ? ` con ${preloaded.length} códigos` : ''}.`, 'success');
  });

  if ($('btn-sync-core')) $('btn-sync-core').addEventListener('click', openDiarioCoreSync);
  if ($('btn-sync-core-quick')) $('btn-sync-core-quick').addEventListener('click', openDiarioCoreSync);
  if ($('new-group-core-group')) {
    $('new-group-core-group').addEventListener('change', () => {
      const gid = $('new-group-core-group').value;
      if (!gid) return;
      const g = getActiveGroups(coreData || {}).find((x) => x.id === gid);
      if (!g) return;
      if (!$('new-group-name').value.trim()) $('new-group-name').value = g.name;
      $('new-group-grade').value = extractGradeFromCoreGroup(g);
    });
  }
  if ($('blind-spot-days')) {
    $('blind-spot-days').addEventListener('change', (e) => {
      state.config.blindSpotDays = Number(e.target.value) === 21 ? 21 : 14;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      renderQuickView();
      if (ui.activeView === 'history') renderHistoryView();
    });
  }
  if ($('btn-filter-blind-spots')) {
    $('btn-filter-blind-spots').addEventListener('click', () => {
      ui.onlyBlindSpots = !ui.onlyBlindSpots;
      renderQuickView();
    });
  }
  if ($('btn-flush-queue')) {
    $('btn-flush-queue').addEventListener('click', () => flushOfflineQueue({ manual: true }));
  }
  window.addEventListener('online', () => { renderOfflineQueueBar(); flushOfflineQueue({ manual: false }); });
  window.addEventListener('offline', () => renderOfflineQueueBar());
  window.addEventListener('focus', () => { if (navigator.onLine && offlineQueue.length) flushOfflineQueue({ manual: false }); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine && offlineQueue.length) {
      flushOfflineQueue({ manual: false });
    }
  });

  $('btn-rename-group').addEventListener('click', () => {
    const grp = getGroupById(ui.settingsGroupId);
    const name = ($('edit-group-name').value || '').trim();
    if (!grp || !name) return;
    grp.name = name;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast('Nombre del grupo actualizado.', 'success');
  });

  $('btn-delete-group').addEventListener('click', () => {
    if (state.groups.length <= 1) {
      showToast('Debe existir al menos un grupo.', 'error');
      return;
    }
    const grp = getGroupById(ui.settingsGroupId);
    if (!grp) return;
    if (!window.confirm(`¿Eliminar el grupo "${grp.name}" y sus apuntes asociados?`)) return;
    state.groups = state.groups.filter((g) => g.id !== grp.id);
    state.entries = state.entries.filter((en) => en.groupId !== grp.id);
    state.activeGroupId = state.groups[0].id;
    ui.settingsGroupId = state.activeGroupId;
    ui.summaryGroupId = state.activeGroupId;
    if (ui.filters.groupId === grp.id) ui.filters.groupId = state.activeGroupId;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast('Grupo eliminado.', 'info');
  });

  const addSingleStudentCode = () => {
    const grp = getGroupById(ui.settingsGroupId);
    const input = $('new-student-code');
    const code = (input.value || '').trim().toUpperCase();
    if (!grp || !code) return;
    if (grp.students.includes(code)) {
      showToast('Ese código ya existe en el grupo.', 'info');
      return;
    }
    grp.students.push(code);
    input.value = '';
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast(`Código ${code} añadido.`, 'success');
  };
  $('btn-add-student-code').addEventListener('click', addSingleStudentCode);
  $('new-student-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addSingleStudentCode(); }
  });

  $('settings-students-chips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-student]');
    if (!btn) return;
    const grp = getGroupById(ui.settingsGroupId);
    if (!grp) return;
    const code = btn.dataset.removeStudent;
    grp.students = grp.students.filter((c) => c !== code);
    ui.quickSelectedStudents.delete(code);
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
  });

  $('btn-import-bulk-codes').addEventListener('click', () => {
    const box = $('bulk-codes-input');
    importCodesIntoActiveSettingsGroup(box.value);
    box.value = '';
  });

  $('input-import-codes-csv').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    importCodesIntoActiveSettingsGroup(text);
    e.target.value = '';
  });

  // Categorías y etiquetas
  $('form-add-category').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = ($('new-category-name').value || '').trim();
    const color = $('new-category-color').value || 'slate';
    if (!name) return;
    state.catalog.push({ id: uid('cat'), name, color, hidden: false, tags: [] });
    $('new-category-name').value = '';
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast(`Categoría "${name}" añadida.`, 'success');
  });

  $('btn-reset-catalog').addEventListener('click', () => {
    if (!window.confirm('¿Restablecer las categorías y etiquetas rápidas iniciales? Tus apuntes no se borrarán.')) return;
    state.catalog = buildDefaultCatalog();
    ui.quickSelectedTags.clear();
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast('Catálogo inicial restablecido.', 'success');
  });

  const catList = $('settings-catalog-list');
  catList.addEventListener('change', (e) => {
    const catRename = e.target.closest('[data-cat-rename]');
    if (catRename) {
      const cat = state.catalog.find((c) => c.id === catRename.dataset.catRename);
      if (cat && catRename.value.trim()) {
        cat.name = catRename.value.trim();
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderQuickView();
      }
      return;
    }
    const catColor = e.target.closest('[data-cat-color]');
    if (catColor) {
      const cat = state.catalog.find((c) => c.id === catColor.dataset.catColor);
      if (cat) {
        cat.color = catColor.value;
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderAll();
      }
      return;
    }
    const tagRename = e.target.closest('[data-tag-rename]');
    if (tagRename) {
      const [cId, tId] = tagRename.dataset.tagRename.split('::');
      const cat = state.catalog.find((c) => c.id === cId);
      const tag = cat?.tags.find((t) => t.id === tId);
      if (tag && tagRename.value.trim()) {
        tag.label = tagRename.value.trim();
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderQuickView();
      }
      return;
    }
    const tagPol = e.target.closest('[data-tag-polarity]');
    if (tagPol) {
      const [cId, tId] = tagPol.dataset.tagPolarity.split('::');
      const cat = state.catalog.find((c) => c.id === cId);
      const tag = cat?.tags.find((t) => t.id === tId);
      if (tag && POLARITIES[tagPol.value]) {
        tag.polarity = tagPol.value;
        saveState({ touchUpdatedAt: true, syncCloud: true });
      }
    }
  });

  catList.addEventListener('click', (e) => {
    const catMove = e.target.closest('[data-cat-move]');
    if (catMove) {
      const [cId, dirStr] = catMove.dataset.catMove.split('::');
      const dir = Number(dirStr);
      const idx = state.catalog.findIndex((c) => c.id === cId);
      const next = idx + dir;
      if (idx >= 0 && next >= 0 && next < state.catalog.length) {
        [state.catalog[idx], state.catalog[next]] = [state.catalog[next], state.catalog[idx]];
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderAll();
      }
      return;
    }
    const catToggle = e.target.closest('[data-cat-toggle]');
    if (catToggle) {
      const cat = state.catalog.find((c) => c.id === catToggle.dataset.catToggle);
      if (cat) {
        cat.hidden = !cat.hidden;
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderAll();
      }
      return;
    }
    const catDel = e.target.closest('[data-cat-delete]');
    if (catDel) {
      const cat = state.catalog.find((c) => c.id === catDel.dataset.catDelete);
      if (cat && window.confirm(`¿Eliminar la categoría "${cat.name}" y sus etiquetas?`)) {
        state.catalog = state.catalog.filter((c) => c.id !== cat.id);
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderAll();
      }
      return;
    }
    const addTagBtn = e.target.closest('[data-cat-add-tag]');
    if (addTagBtn) {
      const cId = addTagBtn.dataset.catAddTag;
      const cat = state.catalog.find((c) => c.id === cId);
      const inp = $(`add-tag-input-${cId}`);
      const polSel = $(`add-tag-pol-${cId}`);
      const label = (inp?.value || '').trim();
      if (!cat || !label) return;
      cat.tags.push({ id: uid('tag'), label, polarity: polSel?.value || 'neutral', hidden: false });
      inp.value = '';
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      showToast('Etiqueta añadida.', 'success');
      return;
    }
    const tagMove = e.target.closest('[data-tag-move]');
    if (tagMove) {
      const [cId, tId, dirStr] = tagMove.dataset.tagMove.split('::');
      const cat = state.catalog.find((c) => c.id === cId);
      if (!cat) return;
      const idx = cat.tags.findIndex((t) => t.id === tId);
      const next = idx + Number(dirStr);
      if (idx >= 0 && next >= 0 && next < cat.tags.length) {
        [cat.tags[idx], cat.tags[next]] = [cat.tags[next], cat.tags[idx]];
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderAll();
      }
      return;
    }
    const tagToggle = e.target.closest('[data-tag-toggle]');
    if (tagToggle) {
      const [cId, tId] = tagToggle.dataset.tagToggle.split('::');
      const cat = state.catalog.find((c) => c.id === cId);
      const tag = cat?.tags.find((t) => t.id === tId);
      if (tag) {
        tag.hidden = !tag.hidden;
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderAll();
      }
      return;
    }
    const tagDel = e.target.closest('[data-tag-delete]');
    if (tagDel) {
      const [cId, tId] = tagDel.dataset.tagDelete.split('::');
      const cat = state.catalog.find((c) => c.id === cId);
      if (!cat) return;
      cat.tags = cat.tags.filter((t) => t.id !== tId);
      ui.quickSelectedTags.delete(tId);
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
    }
  });

  // Exportar / restaurar / limpiar
  $('btn-export-csv').addEventListener('click', exportCsv);
  $('btn-export-json').addEventListener('click', exportJsonBackup);
  $('input-import-json').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) importJsonBackup(file);
    e.target.value = '';
  });
  $('btn-settings-open-cloud').addEventListener('click', () => {
    renderCloudModal();
    openModal('modal-cloud-sync');
  });
  $('btn-settings-open-ai').addEventListener('click', openAiSettingsModal);
  $('btn-clear-group-entries').addEventListener('click', () => {
    const grp = getActiveGroup();
    if (!grp) return;
    if (!window.confirm(`¿Borrar todos los apuntes de "${grp.name}"? Esta acción no borra los códigos.`)) return;
    state.entries = state.entries.filter((e) => e.groupId !== grp.id);
    ui.undoStack = [];
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast('Apuntes del grupo vaciados.', 'info');
  });

  // ---- MODAL API GEMINI ----
  $('btn-detect-models').addEventListener('click', detectGeminiModels);
  $('btn-save-ai-settings').addEventListener('click', () => {
    const keyVal = ($('cfg-api-key').value || '').trim();
    const modelVal = ($('cfg-gemini-model').value || '').trim() || DEFAULT_AI_MODEL;
    state.privateAi.apiKey = keyVal;
    state.privateAi.model = modelVal;
    state.config.syncAiKey = Boolean($('cfg-sync-ai-key').checked);
    if (keyVal) {
      userExplicitlyClearedAiKey = false;
      lastRemotePrivateAi = { apiKey: keyVal, model: modelVal };
    } else {
      userExplicitlyClearedAiKey = true;
      lastRemotePrivateAi = null;
    }
    savePrivateAi({ syncCloud: true });
    saveState({ touchUpdatedAt: false, syncCloud: false });
    if (cloudSync.isConnected()) cloudSync.pushNow();
    syncAiModelSelects();
    closeModal('modal-ai-settings');
    showToast('Configuración de Gemini guardada.', 'success');
  });
  $('btn-clear-ai-key').addEventListener('click', () => {
    $('cfg-api-key').value = '';
    state.privateAi.apiKey = '';
    userExplicitlyClearedAiKey = true;
    lastRemotePrivateAi = null;
    savePrivateAi({ syncCloud: true });
    showToast('API Key borrada de este dispositivo.', 'info');
  });

  // ---- MODAL CLOUD SYNC ----
  $('btn-cloud-signin').addEventListener('click', async () => {
    try {
      const res = await cloudSync.signInWithGoogle();
      if (!res.ok) showToast('Configuración de Firebase no disponible.', 'error');
    } catch (err) {
      showToast(`No se pudo iniciar sesión: ${err.message || err}`, 'error');
    }
  });
  $('btn-cloud-push').addEventListener('click', async () => {
    await cloudSync.pushNow();
    renderCloudModal();
    showToast('Sincronización ejecutada.', 'success');
  });
  $('btn-cloud-signout').addEventListener('click', async () => {
    await cloudSync.signOut();
    renderCloudModal();
    showToast('Sesión cerrada. Modo local aislado activo.', 'info');
  });
  $('btn-save-firebase-config').addEventListener('click', () => {
    try {
      const raw = ($('cfg-firebase-json').value || '').trim();
      const parsed = JSON.parse(raw);
      if (!parsed.apiKey || !parsed.authDomain || !parsed.projectId) {
        throw new Error('Faltan apiKey, authDomain o projectId.');
      }
      state.config.firebaseConfig = parsed;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      showToast('Configuración Firebase guardada. Recarga para aplicar.', 'info');
    } catch (err) {
      showToast(`JSON inválido: ${err.message}`, 'error');
    }
  });
  $('btn-reset-firebase-config').addEventListener('click', () => {
    state.config.firebaseConfig = null;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    renderCloudModal();
    showToast('Se usará la configuración integrada de SuiteDocente.', 'info');
  });

  // Filtros analíticos (Chart.js)
  if ($('analytics-group-select')) {
    $('analytics-group-select').addEventListener('change', (e) => {
      ui.analyticsGroupId = e.target.value;
      ui.analyticsStudent = 'all';
      renderAnalyticsView();
    });
  }
  if ($('analytics-term-select')) {
    $('analytics-term-select').addEventListener('change', (e) => {
      ui.analyticsTerm = e.target.value;
      renderAnalyticsView();
    });
  }
  if ($('analytics-student-select')) {
    $('analytics-student-select').addEventListener('change', (e) => {
      ui.analyticsStudent = e.target.value;
      renderAnalyticsView();
    });
  }
  if ($('analytics-blind-days')) {
    $('analytics-blind-days').addEventListener('change', (e) => {
      const days = Number(e.target.value) === 21 ? 21 : 14;
      state.config.blindSpotDays = days;
      saveState({ touchUpdatedAt: false, syncCloud: true });
      renderAnalyticsView();
    });
  }
}

// ============================================================================
// VISTA ANALÍTICA Y COBERTURA (Chart.js)
// ============================================================================
const diarioCharts = {
  weekly: null,
  categories: null,
  polarity: null,
  coverage: null
};

function destroyDiarioChart(key) {
  if (diarioCharts[key]) {
    diarioCharts[key].destroy();
    diarioCharts[key] = null;
  }
}

function getIsoWeekStart(dateInput) {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0=dom, 1=lun
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function getDiarioCategoryColor(colorKey, fallbackIdx = 0) {
  const styles = window.getComputedStyle(document.documentElement);
  const varName = `--cat-${colorKey || 'slate'}-dot`;
  const val = styles.getPropertyValue(varName).trim();
  if (val) return val;
  const theme = getChartTheme();
  return theme.categoryPalette[fallbackIdx % theme.categoryPalette.length];
}

function getDiarioAnalyticsContext() {
  if (!state.groups.some((g) => g.id === ui.analyticsGroupId)) {
    ui.analyticsGroupId = state.activeGroupId || (state.groups[0] && state.groups[0].id) || DEFAULT_GROUP_ID;
  }
  const group = getGroupById(ui.analyticsGroupId) || state.groups[0];
  const term = ['T1', 'T2', 'T3'].includes(ui.analyticsTerm) ? ui.analyticsTerm : 'all';
  const blindDays = Number(state.config.blindSpotDays) === 21 ? 21 : 14;
  const students = group ? group.students.slice() : [];
  if (ui.analyticsStudent !== 'all' && !students.includes(ui.analyticsStudent)) {
    ui.analyticsStudent = 'all';
  }
  const studentFilter = ui.analyticsStudent;

  const groupEntries = state.entries.filter((e) => {
    if (!group || e.groupId !== group.id) return false;
    if (term !== 'all' && e.term !== term) return false;
    return true;
  });
  const focusEntries = studentFilter === 'all'
    ? groupEntries
    : groupEntries.filter((e) => e.studentCode === studentFilter);

  const covRows = group ? getStudentCoverage(group.id, term) : [];
  const blindRows = covRows.filter((r) => r.count === 0 || (typeof r.daysAgo === 'number' && r.daysAgo >= blindDays));

  // Mapa tagId -> { label, catId, catName, color }
  const tagMap = new Map();
  state.catalog.forEach((cat) => {
    (cat.tags || []).forEach((t) => {
      tagMap.set(t.id, { label: t.label, catId: cat.id, catName: cat.name, color: cat.color });
    });
  });

  return { group, term, blindDays, students, studentFilter, groupEntries, focusEntries, covRows, blindRows, tagMap };
}

function renderAnalyticsView() {
  const ctx = getDiarioAnalyticsContext();
  const gSel = $('analytics-group-select');
  const tSel = $('analytics-term-select');
  const sSel = $('analytics-student-select');
  const bSel = $('analytics-blind-days');

  if (gSel) {
    gSel.innerHTML = state.groups.map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`).join('');
    if (ctx.group) gSel.value = ctx.group.id;
  }
  if (tSel) tSel.value = ctx.term;
  if (sSel) {
    sSel.innerHTML = '<option value="all">Todo el grupo</option>' +
      ctx.students.map((code) => `<option value="${escapeHtml(code)}">${escapeHtml(code)}</option>`).join('');
    sSel.value = ctx.studentFilter;
  }
  if (bSel) bSel.value = String(ctx.blindDays);

  // Tendencia semanal
  const weekTotalsMap = new Map();
  ctx.focusEntries.forEach((e) => {
    const wk = getIsoWeekStart(e.createdAt);
    if (!wk) return;
    const key = wk.toISOString().slice(0, 10);
    weekTotalsMap.set(key, (weekTotalsMap.get(key) || 0) + 1);
  });
  const sortedWeekKeys = Array.from(weekTotalsMap.keys()).sort();
  const weeklyTrend = computeTrend(sortedWeekKeys.map((k) => weekTotalsMap.get(k)), { unit: 'apuntes', decimals: 0, flatThreshold: 1 });

  const totalCodes = ctx.covRows.length;
  const coveredCodes = ctx.covRows.filter((r) => r.count > 0).length;
  const covPct = totalCodes ? Math.round((coveredCodes / totalCodes) * 100) : 0;
  const avgPerObserved = coveredCodes ? ctx.groupEntries.length / coveredCodes : null;
  const theme = getChartTheme();

  renderKpiStrip($('diario-kpi-strip'), [
    {
      label: ctx.studentFilter === 'all' ? 'Apuntes registrados' : `Apuntes · ${ctx.studentFilter}`,
      value: String(ctx.focusEntries.length),
      sub: avgPerObserved !== null ? `Media: ${formatDecimal(avgPerObserved, 1)} por código observado` : 'Sin apuntes aún'
    },
    {
      label: 'Cobertura del grupo',
      value: `${covPct}%`,
      sub: `${coveredCodes} de ${totalCodes} códigos con ≥1 apunte`
    },
    {
      label: 'Tendencia semanal',
      value: weeklyTrend.text,
      badge: weeklyTrend.status === 'insufficient' ? '≥2 sem.' : null,
      badgeType: weeklyTrend.status === 'up' ? 'up' : (weeklyTrend.status === 'down' ? 'down' : (weeklyTrend.status === 'flat' ? 'flat' : 'muted')),
      sub: weeklyTrend.subtext,
      valueColor: weeklyTrend.status === 'up' ? theme.secondary : (weeklyTrend.status === 'down' ? theme.bandColors.IN : undefined)
    },
    {
      label: `Puntos ciegos (≥${ctx.blindDays}d)`,
      value: String(ctx.blindRows.length),
      badge: ctx.blindRows.length > 0 ? 'revisar' : 'ok',
      badgeType: ctx.blindRows.length > 0 ? 'down' : 'up',
      sub: ctx.blindRows.length > 0 ? 'Sin apunte o muy antiguo' : 'Todo el grupo cubierto'
    }
  ]);

  const wDesc = $('diario-weekly-desc');
  if (wDesc) {
    wDesc.textContent = ctx.studentFilter === 'all'
      ? 'Barras apiladas por categoría y línea total semanal por delante.'
      : `Frecuencia semanal de ${ctx.studentFilter} frente a la media semanal por alumno del grupo.`;
  }
  const cDesc = $('diario-coverage-desc');
  if (cDesc) {
    cDesc.textContent = `Ordenado de menor a mayor cobertura. Rojo = sin apuntes · Ámbar = ≥${ctx.blindDays} días sin registro.`;
  }

  renderDiarioCharts(ctx);
}

function renderDiarioCharts(ctxInput) {
  if (typeof window.Chart === 'undefined') return;
  const ctx = ctxInput || getDiarioAnalyticsContext();
  const theme = getChartTheme();

  // 1. Frecuencia semanal por categoría + línea de tendencia por delante
  const wCanvas = $('chart-diario-weekly');
  const wEmpty = $('empty-diario-weekly');
  destroyDiarioChart('weekly');
  if (wCanvas) {
    const weekSet = new Set();
    ctx.groupEntries.forEach((e) => {
      const wk = getIsoWeekStart(e.createdAt);
      if (wk) weekSet.add(wk.toISOString().slice(0, 10));
    });
    const weekKeys = Array.from(weekSet).sort();
    const activeWeekKeys = ctx.studentFilter === 'all'
      ? weekKeys
      : Array.from(new Set(ctx.focusEntries.map((e) => { const wk = getIsoWeekStart(e.createdAt); return wk ? wk.toISOString().slice(0, 10) : ''; }).filter(Boolean))).sort();

    if (activeWeekKeys.length < 2) {
      setChartEmptyState(wCanvas, wEmpty, {
        title: 'Se necesitan registros en al menos 2 semanas',
        text: 'Cuando tengas apuntes en dos o más semanas distintas aquí verás la evolución semanal por categoría.'
      });
    } else {
      setChartEmptyState(wCanvas, wEmpty, null);
      const useKeys = ctx.studentFilter === 'all' ? weekKeys : weekKeys.filter((k) => k >= activeWeekKeys[0] && k <= activeWeekKeys[activeWeekKeys.length - 1]);
      const labels = useKeys.map((k) => `Sem. ${fmtChartDate(k)}`);
      const catCounts = new Map();
      const catMeta = new Map(state.catalog.map((c, idx) => [c.id, { name: c.name, color: getDiarioCategoryColor(c.color, idx) }]));

      const focusTotals = useKeys.map((wkKey) => {
        const list = ctx.focusEntries.filter((e) => {
          const wk = getIsoWeekStart(e.createdAt);
          return wk && wk.toISOString().slice(0, 10) === wkKey;
        });
        list.forEach((e) => {
          const usedCats = new Set();
          (e.tagIds || []).forEach((tid) => {
            const t = ctx.tagMap.get(tid);
            if (t) usedCats.add(t.catId);
          });
          if (!usedCats.size) usedCats.add('__sin_cat__');
          usedCats.forEach((cid) => {
            if (!catCounts.has(cid)) catCounts.set(cid, new Map());
            catCounts.get(cid).set(wkKey, (catCounts.get(cid).get(wkKey) || 0) + 1);
          });
        });
        return list.length;
      });

      const barDatasets = Array.from(catCounts.entries()).map(([cid, wkMap], idx) => {
        const meta = catMeta.get(cid) || { name: 'Sin etiqueta', color: theme.neu };
        return createBarDataset({
          label: meta.name,
          data: useKeys.map((k) => wkMap.get(k) || 0),
          backgroundColor: meta.color,
          maxBarThickness: 34,
          order: CHART_LAYERS.BAR_PRIMARY,
          extra: { stack: 'cats' }
        });
      });

      const datasets = [...barDatasets, createLineDataset({
        label: ctx.studentFilter === 'all' ? 'Total semanal' : `Total ${ctx.studentFilter}`,
        data: focusTotals,
        color: theme.text,
        order: CHART_LAYERS.LINE_PRIMARY
      })];

      if (ctx.studentFilter !== 'all' && ctx.students.length > 0) {
        const groupAvgPerStudent = useKeys.map((wkKey) => {
          const n = ctx.groupEntries.filter((e) => {
            const wk = getIsoWeekStart(e.createdAt);
            return wk && wk.toISOString().slice(0, 10) === wkKey;
          }).length;
          return Number((n / ctx.students.length).toFixed(2));
        });
        datasets.push(createRefLineDataset({
          label: 'Media grupo / alumno',
          data: groupAvgPerStudent,
          color: theme.ref,
          order: CHART_LAYERS.LINE_REFERENCE
        }));
      }

      diarioCharts.weekly = new window.Chart(wCanvas, {
        type: 'bar',
        data: { labels, datasets },
        options: baseChartOptions(theme, {
          scales: {
            x: { stacked: true, grid: { display: false }, ticks: { color: theme.tick, font: { size: 10.5 } } },
            y: { stacked: true, beginAtZero: true, ticks: { precision: 0, color: theme.tick }, grid: { color: theme.grid } }
          }
        })
      });
    }
  }

  // 2. Balance de polaridad (doughnut)
  const pCanvas = $('chart-diario-polarity');
  const pEmpty = $('empty-diario-polarity');
  destroyDiarioChart('polarity');
  if (pCanvas) {
    if (!ctx.focusEntries.length) {
      setChartEmptyState(pCanvas, pEmpty, 'No hay apuntes con los filtros actuales para calcular el balance.');
    } else {
      setChartEmptyState(pCanvas, pEmpty, null);
      const counts = { positive: 0, neutral: 0, attention: 0 };
      ctx.focusEntries.forEach((e) => {
        if (e.polarity === 'positive') counts.positive++;
        else if (e.polarity === 'attention') counts.attention++;
        else counts.neutral++;
      });
      diarioCharts.polarity = new window.Chart(pCanvas, {
        type: 'doughnut',
        data: {
          labels: ['Logro / positivo', 'Observación neutra', 'Atención / apoyo'],
          datasets: [{
            data: [counts.positive, counts.neutral, counts.attention],
            backgroundColor: [theme.pos, theme.neu, theme.att],
            borderWidth: 2,
            borderColor: theme.surface
          }]
        },
        options: baseChartOptions(theme, {
          interaction: { mode: 'nearest', intersect: true },
          cutout: '58%',
          plugins: {
            tooltip: {
              callbacks: {
                label(tctx) {
                  const n = Number(tctx.raw) || 0;
                  const pct = ctx.focusEntries.length ? Math.round((n / ctx.focusEntries.length) * 100) : 0;
                  return `${tctx.label}: ${n} (${pct}%)`;
                }
              }
            }
          }
        })
      });
    }
  }

  // 3. Frecuencia de etiquetas por categoría
  const cCanvas = $('chart-diario-categories');
  const cEmpty = $('empty-diario-categories');
  destroyDiarioChart('categories');
  if (cCanvas) {
    const byCat = new Map();
    ctx.focusEntries.forEach((e) => {
      (e.tagIds || []).forEach((tid) => {
        const t = ctx.tagMap.get(tid);
        if (!t) return;
        if (!byCat.has(t.catId)) byCat.set(t.catId, { name: t.catName, color: t.color, total: 0, tags: new Map() });
        const bucket = byCat.get(t.catId);
        bucket.total++;
        bucket.tags.set(t.label, (bucket.tags.get(t.label) || 0) + 1);
      });
    });
    const rows = Array.from(byCat.values()).sort((a, b) => b.total - a.total);
    if (!rows.length) {
      setChartEmptyState(cCanvas, cEmpty, 'Aún no hay etiquetas registradas en este filtro.');
    } else {
      setChartEmptyState(cCanvas, cEmpty, null);
      diarioCharts.categories = new window.Chart(cCanvas, {
        type: 'bar',
        data: {
          labels: rows.map((r) => r.name),
          datasets: [createBarDataset({
            label: 'Etiquetas usadas',
            data: rows.map((r) => r.total),
            backgroundColor: rows.map((r, i) => getDiarioCategoryColor(r.color, i)),
            maxBarThickness: 24,
            order: CHART_LAYERS.BAR_PRIMARY
          })]
        },
        options: baseChartOptions(theme, {
          indexAxis: 'y',
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                afterLabel(tctx) {
                  const row = rows[tctx.dataIndex];
                  const top = Array.from(row.tags.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3);
                  return top.map(([lbl, cnt]) => `• ${lbl}: ${cnt}`);
                }
              }
            }
          },
          scales: {
            x: { beginAtZero: true, ticks: { precision: 0, color: theme.tick }, grid: { color: theme.grid } },
            y: { ticks: { color: theme.text, font: { size: 11 } }, grid: { display: false } }
          }
        })
      });
    }
  }

  // 4. Cobertura del grupo · puntos ciegos
  const covCanvas = $('chart-diario-coverage');
  const covEmpty = $('empty-diario-coverage');
  const covBox = $('diario-coverage-box');
  destroyDiarioChart('coverage');
  if (covCanvas) {
    const rows = ctx.covRows.slice().sort((a, b) => a.count - b.count || (b.daysAgo || 9999) - (a.daysAgo || 9999) || a.code.localeCompare(b.code, 'es'));
    if (!rows.length) {
      setChartEmptyState(covCanvas, covEmpty, 'Añade códigos anónimos al grupo para ver la cobertura.');
    } else {
      setChartEmptyState(covCanvas, covEmpty, null);
      if (covBox) covBox.style.height = `${Math.max(256, rows.length * 26 + 48)}px`;
      const colors = rows.map((r) => {
        if (r.count === 0) return theme.att;
        if (typeof r.daysAgo === 'number' && r.daysAgo >= ctx.blindDays) return theme.threshold;
        return theme.pos;
      });
      diarioCharts.coverage = new window.Chart(covCanvas, {
        type: 'bar',
        data: {
          labels: rows.map((r) => r.code),
          datasets: [createBarDataset({
            label: 'Apuntes',
            data: rows.map((r) => r.count),
            backgroundColor: colors,
            maxBarThickness: 20,
            order: CHART_LAYERS.BAR_PRIMARY
          })]
        },
        options: baseChartOptions(theme, {
          indexAxis: 'y',
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label(tctx) {
                  const r = rows[tctx.dataIndex];
                  const age = formatDaysAgo(r.daysAgo);
                  return `${r.count} apunte(s) · ${age}`;
                }
              }
            }
          },
          scales: {
            x: { beginAtZero: true, ticks: { precision: 0, color: theme.tick }, grid: { color: theme.grid } },
            y: { ticks: { color: theme.text, font: { size: 10.5 } }, grid: { display: false } }
          }
        })
      });
    }
  }
}

// ============================================================================
// ARRANQUE Y SERVICE WORKER
// ============================================================================
function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
}

function init() {
  mountAppSwitcher({ currentSlug: SLUG });
  loadInitialState();
  loadOfflineQueue();
  applyTheme();
  bindEvents();
  syncAiModelSelects();
  renderAll();
  refreshCoreData(null);
  setSyncStatus('local', 'Modo local aislado');
  registerServiceWorker();
  window.addEventListener('load', () => {
    if (ui.activeView === 'analytics') renderDiarioCharts();
  });
}

init();
