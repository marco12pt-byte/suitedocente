// =====================================================================
// SuiteDocente · Sesiones (Planificador y Presentador Obligatorio)
// - Aislamiento por slug 'sesiones': sesiones_datos, sesiones_config,
//   sesiones_private_ai, sesiones_corrupto_backup
// - Sincronización Firebase en sesiones_app/{userId} con _privateAi aislado
// - Lectura en solo lectura de grupos desde core_app/{userId}
// - Imágenes locales solo en memoria RAM (Map de objectURLs; nunca subidas)
// =====================================================================

import { EMBEDDED_FIREBASE_CONFIG, createFirebaseSync } from '../shared/firebase.js';
import { mountAppSwitcher } from '../shared/app-switcher.js';
import { cycleTheme, isDarkTheme, onThemeChange } from '../shared/theme.js';
import { fetchCoreDataForApp, getActiveGroups } from '../shared/core-bridge.js';
import {
  CHALLENGE_LEVELS,
  COURSE_PRESETS,
  DEFAULT_GROUP_LABELS,
  FIXED_PHASES,
  REPASO_DEFAULT_LABEL,
  SESSION_STATUSES,
  YEAR6_REMINDER_TEXT,
  buildDemoSession,
  createBlankSession,
  detectSubjectBlock,
  getBlockParen,
  getCeCatalogForSession,
  getCycleForCourse,
  isYear2Course,
  isYear6Course,
  normalizeSubjectLabel,
  uid
} from './curriculum.js';
import {
  buildExportJson,
  computeSessionCompleteness,
  downloadSessionJson,
  exportGenericPptx,
  normalizeImageFilenameList,
  parseImportedSessionJson
} from './export-engine.js';
import { buildPrintableSessionHtml, escapeHtml } from './print-engine.js';
import { createWhiteboardController } from './whiteboard.js';
import { DUA_PEDAGOGY_PROMPT_GUIDE } from './curriculum.js';

// =====================================================================
// 1. CONSTANTES DE AISLAMIENTO POR SLUG ('sesiones')
// =====================================================================
const SLUG = 'sesiones';
const SCHEMA_VERSION = 1;
const DEFAULT_AI_MODEL = 'gemini-2.5-flash';
const STORAGE_KEY_DATA = `${SLUG}_datos`;
const STORAGE_KEY_CONFIG = `${SLUG}_config`;
const STORAGE_KEY_PRIVATE_AI = `${SLUG}_private_ai`;
const STORAGE_KEY_CORRUPT = `${SLUG}_corrupto_backup`;

const DEFAULT_CONFIG = {
  darkMode: false,
  syncAiKey: true,
  firebaseConfig: null,
  lastSyncAt: null
};

const state = {
  updatedAt: null, // null en demo inicial para no sobrescribir Firestore
  activeSessionId: null,
  sessions: [],
  config: { ...DEFAULT_CONFIG },
  privateAi: { apiKey: '', model: DEFAULT_AI_MODEL }
};

const ui = {
  activeView: 'editor', // editor | impresion | biblioteca
  printMode: 'alumnado', // alumnado | docente
  printTypo: 'imprenta',
  printTypoManual: false,
  libSearch: '',
  libCourse: 'all',
  libGroup: 'all',
  libBlock: 'all',
  libStatus: 'all',
  libDate: '',
  showKeyText: false,
  aiLoading: false,
  aiAbortController: null,
  aiDraft: null,
  regenTarget: null, // { kind: 'fase', index } | { kind: 'reto', key }
  regenDraftText: ''
};

// Mapa solo en memoria RAM: filename.toLowerCase() -> { name, url }
const sessionLocalImages = new Map();
let coreData = null;
let lastRemotePrivateAi = null;
let userExplicitlyClearedAiKey = false;
let pendingConfirmAction = null;

const $ = (id) => document.getElementById(id);

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function getLocalImageUrl(filename) {
  const clean = String(filename || '').split(/[/\\]/).pop().trim().toLowerCase();
  const entry = sessionLocalImages.get(clean);
  return entry ? entry.url : null;
}

const whiteboard = createWhiteboardController({
  rootEl: $('whiteboard-overlay'),
  getLocalImageUrl
});

// =====================================================================
// 2. TOASTS, MODALES Y HELPERS
// =====================================================================
function showToast(msg, kind = 'success') {
  const container = $('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  const cls = kind === 'error'
    ? 'bg-rose-700 text-white'
    : kind === 'info'
      ? 'bg-slate-900 dark:bg-zinc-800 text-white'
      : 'bg-emerald-700 text-white';
  el.className = `toast-enter pointer-events-auto px-4 py-2.5 rounded-xl shadow-lg text-xs font-bold max-w-sm ${cls}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function openModal(id) {
  const el = $(id);
  if (!el) return;
  el.classList.remove('hidden');
  el.classList.add('flex');
}

function closeModal(id) {
  const el = $(id);
  if (!el) return;
  el.classList.add('hidden');
  el.classList.remove('flex');
}

function askConfirm(title, message, onOk) {
  $('confirm-title').textContent = title;
  $('confirm-message').textContent = message;
  pendingConfirmAction = onOk;
  openModal('modal-confirm');
}

function closeMobileSidebar() {
  $('sidebar')?.classList.add('-translate-x-full');
  $('mobile-sidebar-overlay')?.classList.add('hidden');
}

function getActiveSession() {
  return state.sessions.find((s) => s.id === state.activeSessionId) || state.sessions[0] || null;
}

// =====================================================================
// 3. PERSISTENCIA SEGURA, NORMALIZACIÓN Y _privateAi
// =====================================================================
function safeReadStorage(key, backupCorrupt = false) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      if (backupCorrupt) {
        try { window.localStorage.setItem(STORAGE_KEY_CORRUPT, raw); } catch {}
      }
      return null;
    }
  } catch {
    return null;
  }
}

function sanitizeConfigForStorage(cfg) {
  const src = cfg && typeof cfg === 'object' ? cfg : {};
  return {
    darkMode: Boolean(src.darkMode),
    syncAiKey: src.syncAiKey !== false,
    firebaseConfig: src.firebaseConfig && src.firebaseConfig.apiKey && src.firebaseConfig.projectId && src.firebaseConfig.authDomain
      ? src.firebaseConfig
      : null,
    lastSyncAt: src.lastSyncAt || null
  };
}

function stripPrivateAi(obj) {
  const copy = deepClone(obj);
  delete copy._privateAi;
  delete copy.privateAi;
  return copy;
}

function normalizeStoredSession(raw) {
  const clean = parseImportedSessionJson(raw, { forceNewId: false });
  clean.updatedAt = raw && raw.updatedAt ? String(raw.updatedAt) : null;
  return clean;
}

function loadPrivateAi() {
  const saved = safeReadStorage(STORAGE_KEY_PRIVATE_AI);
  if (saved && typeof saved === 'object') {
    state.privateAi = {
      apiKey: saved.apiKey ? String(saved.apiKey).trim() : '',
      model: (saved.model ? String(saved.model).trim() : '') || DEFAULT_AI_MODEL
    };
  } else {
    state.privateAi = { apiKey: '', model: DEFAULT_AI_MODEL };
  }
}

function savePrivateAi({ syncCloud = false } = {}) {
  try {
    window.localStorage.setItem(STORAGE_KEY_PRIVATE_AI, JSON.stringify({
      apiKey: String(state.privateAi.apiKey || '').trim(),
      model: String(state.privateAi.model || '').trim() || DEFAULT_AI_MODEL
    }));
  } catch {}
  if (syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
    cloudSync.schedulePush();
  }
}

function buildDataPayload() {
  return {
    version: SCHEMA_VERSION,
    updatedAt: state.updatedAt || null,
    activeSessionId: state.activeSessionId,
    sessions: state.sessions.map(stripPrivateAi)
  };
}

function buildSyncPayload() {
  return {
    ...buildDataPayload(),
    config: { darkMode: Boolean(state.config.darkMode) }
  };
}

function saveState({ touchUpdatedAt = true, syncCloud = true } = {}) {
  if (touchUpdatedAt) {
    state.updatedAt = new Date().toISOString();
    const active = getActiveSession();
    if (active) active.updatedAt = state.updatedAt;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY_DATA, JSON.stringify(buildDataPayload()));
    window.localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(sanitizeConfigForStorage(state.config)));
    savePrivateAi({ syncCloud: false });
    if (!cloudSync.isConnected()) setSyncStatus('local', 'Modo local aislado');
  } catch {
    if (!cloudSync.isConnected()) setSyncStatus('local', 'Sesión local (memoria)');
  }
  if (syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
    cloudSync.schedulePush();
  }
}

function loadInitialData() {
  loadPrivateAi();
  const savedData = safeReadStorage(STORAGE_KEY_DATA, true);
  const savedConfig = safeReadStorage(STORAGE_KEY_CONFIG, false);
  state.config = sanitizeConfigForStorage(savedConfig || DEFAULT_CONFIG);

  if (savedData && Array.isArray(savedData.sessions) && savedData.sessions.length) {
    state.sessions = savedData.sessions.map(normalizeStoredSession);
    state.activeSessionId = state.sessions.some((s) => s.id === savedData.activeSessionId)
      ? savedData.activeSessionId
      : state.sessions[0].id;
    state.updatedAt = savedData.updatedAt || null;
  } else {
    const demo = buildDemoSession();
    state.sessions = [demo];
    state.activeSessionId = demo.id;
    state.updatedAt = null;
  }
  saveState({ touchUpdatedAt: false, syncCloud: false });
}

function applyRemoteData(remoteData) {
  if (!remoteData || typeof remoteData !== 'object') return;
  if (Array.isArray(remoteData.sessions) && remoteData.sessions.length) {
    state.sessions = remoteData.sessions.map(normalizeStoredSession);
    state.activeSessionId = state.sessions.some((s) => s.id === remoteData.activeSessionId)
      ? remoteData.activeSessionId
      : state.sessions[0].id;
  }
  if (remoteData.config && typeof remoteData.config === 'object') {
    state.config = sanitizeConfigForStorage({
      ...state.config,
      darkMode: Boolean(remoteData.config.darkMode)
    });
  }
  state.updatedAt = remoteData.updatedAt || state.updatedAt || null;
  saveState({ touchUpdatedAt: false, syncCloud: false });
  applyTheme();
  renderAll();
  showToast('Sesiones sincronizadas desde la nube.', 'info');
}

const cloudSync = createFirebaseSync({
  slug: SLUG,
  embeddedConfig: EMBEDDED_FIREBASE_CONFIG,
  getCustomConfig: () => (state.config && state.config.firebaseConfig ? state.config.firebaseConfig : null),
  getState: buildSyncPayload,
  onRemoteState: applyRemoteData,
  onRemotePrivateAi: (remotePrivateAi) => {
    if (remotePrivateAi && remotePrivateAi.apiKey) {
      const remoteKey = String(remotePrivateAi.apiKey).trim();
      const remoteModel = String(remotePrivateAi.model || '').trim() || DEFAULT_AI_MODEL;
      lastRemotePrivateAi = { apiKey: remoteKey, model: remoteModel };
      if (state.config.syncAiKey !== false) {
        if (!state.privateAi.apiKey || state.privateAi.apiKey !== remoteKey || state.privateAi.model !== remoteModel) {
          state.privateAi = { apiKey: remoteKey, model: remoteModel };
          userExplicitlyClearedAiKey = false;
          savePrivateAi({ syncCloud: false });
          syncAiSettingsFields();
          updateSidebarApiButton();
        }
      }
    }
  },
  getPrivateAiPayload: () => {
    if (state.config.syncAiKey === false) return null;
    const localKey = String(state.privateAi.apiKey || '').trim();
    if (localKey) {
      return { apiKey: localKey, model: String(state.privateAi.model || '').trim() || DEFAULT_AI_MODEL };
    }
    if (!userExplicitlyClearedAiKey && lastRemotePrivateAi && lastRemotePrivateAi.apiKey) {
      return { apiKey: lastRemotePrivateAi.apiKey, model: lastRemotePrivateAi.model || DEFAULT_AI_MODEL };
    }
    return null;
  },
  onSynced: () => {
    try {
      const safe = sanitizeConfigForStorage(state.config);
      safe.lastSyncAt = new Date().toISOString();
      window.localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(safe));
    } catch {}
  },
  onStatusChange: (mode, label) => setSyncStatus(mode, label),
  onAuthChange: (user) => {
    renderCloudModal();
    refreshCoreGroups(user ? user.uid : null);
  },
  onPermissionDenied: () => {
    showToast('Nube reservada al titular. Continuando en modo local aislado.', 'info');
  }
});

// =====================================================================
// 4. TEMA, SYNC STATUS Y LECTURA DE GRUPOS DESDE core_app
// =====================================================================
function setSyncStatus(mode, msg) {
  const dot = $('sync-dot');
  const txt = $('sync-text');
  if (txt) txt.textContent = msg || 'Modo local aislado';
  if (dot) {
    dot.className = 'w-2 h-2 rounded-full shrink-0 ' + (
      mode === 'cloud' ? 'bg-emerald-500'
        : mode === 'syncing' ? 'bg-amber-400 animate-pulse'
          : 'bg-slate-400'
    );
  }
}

function applyTheme() {
  const dark = isDarkTheme();
  state.config.darkMode = dark;
  $('icon-moon')?.classList.toggle('hidden', dark);
  $('icon-sun')?.classList.toggle('hidden', !dark);
}

function populateCourseAndGroupDatalists() {
  const cDl = $('courses-datalist');
  if (cDl) {
    cDl.innerHTML = COURSE_PRESETS.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
  }
  const gDl = $('groups-datalist');
  if (gDl) {
    const coreGroups = coreData ? getActiveGroups(coreData).map((g) => g.name) : [];
    const merged = Array.from(new Set([...DEFAULT_GROUP_LABELS, ...coreGroups]));
    gDl.innerHTML = merged.map((g) => `<option value="${escapeHtml(g)}"></option>`).join('');
  }
}

function refreshCoreGroups(uidVal = null) {
  return fetchCoreDataForApp({ uid: uidVal })
    .then((data) => {
      coreData = data;
      populateCourseAndGroupDatalists();
      return data;
    })
    .catch(() => {
      populateCourseAndGroupDatalists();
      return null;
    });
}

// =====================================================================
// 5. RENDERIZADO PRINCIPAL
// =====================================================================
function parseCsvFilenames(text) {
  return normalizeImageFilenameList(String(text || '').split(','));
}

function renderNavigation() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const v = btn.getAttribute('data-view');
    const active = v === ui.activeView;
    btn.className = 'nav-btn w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ' + (
      active
        ? 'bg-orange-50 dark:bg-orange-500/15 text-orange-800 dark:text-orange-200 border border-orange-200/80 dark:border-orange-500/30'
        : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800/80 border border-transparent'
    );
  });

  ['editor', 'impresion', 'biblioteca'].forEach((v) => {
    $(`view-${v}`)?.classList.toggle('hidden', ui.activeView !== v);
  });

  const ses = getActiveSession();
  if (ses) {
    const p = ses.portada || {};
    const comp = computeSessionCompleteness(ses);
    $('topbar-title').textContent = p.titulo || 'Sin título';
    $('topbar-subtitle').textContent = `${p.curso || '—'} · ${p.asignatura || '—'}${p.grupo ? ` · ${p.grupo}` : ''} · ${p.unidad || ''}`;
    const b = $('nav-badge-ready');
    if (b) {
      b.textContent = `${comp.readyCount}/${comp.totalCount}`;
      b.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full tabular-nums ' + (
        comp.readyCount === comp.totalCount
          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
          : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
      );
    }
  }
  const libBadge = $('nav-badge-lib');
  if (libBadge) libBadge.textContent = String(state.sessions.length);

  const sideList = $('sidebar-sessions-list');
  if (sideList) {
    sideList.innerHTML = state.sessions.slice(0, 6).map((s) => {
      const isAct = s.id === state.activeSessionId;
      const bp = getBlockParen(s.portada.asignatura);
      return `
        <button type="button" data-sidebar-ses="${escapeHtml(s.id)}" class="w-full text-left px-3 py-2 rounded-xl border text-xs transition-colors ${isAct
          ? 'bg-orange-50/90 dark:bg-orange-500/15 border-orange-200 dark:border-orange-500/30 text-orange-900 dark:text-orange-200 font-bold'
          : 'bg-transparent border-transparent hover:bg-slate-100 dark:hover:bg-zinc-800/70 text-slate-600 dark:text-zinc-300'}">
          <div class="truncate">${escapeHtml(bp ? `${bp} ` : '')}${escapeHtml(s.portada.titulo || 'Sin título')}</div>
          <div class="text-[10px] opacity-70 truncate">${escapeHtml(s.portada.curso)} · ${escapeHtml(s.portada.unidad || '')} · ${escapeHtml(s.estado)}</div>
        </button>
      `;
    }).join('');
  }
}

function renderCompletenessBar() {
  const ses = getActiveSession();
  if (!ses) return;
  const comp = computeSessionCompleteness(ses);
  $('comp-label').textContent = `${comp.readyCount} / ${comp.totalCount} bloques listos`;
  const pill = $('comp-min-pill');
  if (pill) {
    pill.textContent = `${comp.totalMinutes} / ${comp.targetMinutes} min`;
    pill.className = 'px-2 py-0.5 rounded-full text-[11px] font-bold border tabular-nums ' + (
      comp.minutesMatch
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
        : 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40'
    );
  }
  const missing = comp.checks.filter((c) => !c.ok).map((c) => c.label);
  const missEl = $('comp-missing');
  if (missEl) {
    if (!missing.length && comp.minutesMatch) {
      missEl.textContent = '✓ Todos los bloques obligatorios y la duración están completos.';
    } else {
      const parts = [];
      if (missing.length) parts.push(`Falta: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ` (+${missing.length - 4})` : ''}`);
      if (!comp.minutesMatch) {
        parts.push(comp.minutesDiff > 0 ? `Sobran ${comp.minutesDiff} min` : `Faltan ${Math.abs(comp.minutesDiff)} min`);
      }
      missEl.textContent = parts.join(' · ');
    }
  }
  const phSum = $('phases-time-summary');
  if (phSum) {
    phSum.textContent = `Suma de fases: ${comp.totalMinutes} / ${comp.targetMinutes} min`;
  }
  const imgCnt = $('local-img-count');
  if (imgCnt) imgCnt.textContent = String(sessionLocalImages.size);
}

function renderCeSelector() {
  const ses = getActiveSession();
  if (!ses) return;
  const block = detectSubjectBlock(ses.portada.asignatura);
  const cycle = getCycleForCourse(ses.portada.curso);
  const lbl = $('ce-source-label');
  if (lbl) {
    lbl.textContent = block === 'sociales'
      ? `Sociales · ${cycle}`
      : block === 'lengua'
        ? `Lengua · ${cycle}`
        : `Otra asignatura`;
  }
  const box = $('ce-chips-container');
  if (!box) return;
  const catalog = getCeCatalogForSession(ses.portada.asignatura, ses.portada.curso);
  if (!catalog.length) {
    box.innerHTML = '<span class="text-xs text-slate-400">Asignatura libre: puedes dejar este apartado vacío.</span>';
    return;
  }
  box.innerHTML = catalog.map((c) => {
    const sel = (ses.ficha.criteriosCE || []).includes(c.code);
    return `<button type="button" data-toggle-ce="${escapeHtml(c.code)}" class="ses-ce-chip ${sel ? 'is-selected' : ''}" title="${escapeHtml(c.label)}">
      <strong>${escapeHtml(c.code)}</strong>
      <span class="hidden sm:inline font-normal opacity-80 truncate max-w-[190px]">${escapeHtml(c.label)}</span>
    </button>`;
  }).join('');
}

function renderVocabList() {
  const ses = getActiveSession();
  const wrap = $('vocab-list');
  if (!ses || !wrap) return;
  const list = Array.isArray(ses.ficha.vocabulario) && ses.ficha.vocabulario.length
    ? ses.ficha.vocabulario
    : [{ termino: '', definicion: '' }];
  wrap.innerHTML = list.map((v, i) => `
    <div class="flex flex-col sm:flex-row gap-2">
      <input type="text" data-vocab-term="${i}" value="${escapeHtml(v.termino)}" placeholder="Término" class="sm:w-1/3 px-3 py-1.5 rounded-lg border text-xs font-semibold bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
      <input type="text" data-vocab-def="${i}" value="${escapeHtml(v.definicion)}" placeholder="Definición breve clara" class="flex-1 px-3 py-1.5 rounded-lg border text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
      <button type="button" data-vocab-del="${i}" class="px-2.5 py-1.5 rounded-lg text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 self-end sm:self-center" title="Quitar término">✕</button>
    </div>
  `).join('');
}

function renderPhasesEditor() {
  const ses = getActiveSession();
  const wrap = $('phases-container');
  if (!ses || !wrap) return;
  wrap.innerHTML = FIXED_PHASES.map((def, idx) => {
    const f = ses.fases[idx] || { titulo: def.titulo, minutos: def.defaultMin, contenido: [], imagenes: [], notasDocente: '' };
    return `
      <article class="rounded-2xl border p-4 bg-white dark:bg-zinc-900 border-slate-200/80 dark:border-zinc-800 space-y-3" data-phase-idx="${idx}">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-7 h-7 rounded-lg bg-orange-100 dark:bg-orange-500/20 text-orange-800 dark:text-orange-200 font-black text-xs flex items-center justify-center shrink-0">${idx + 1}</span>
            <div class="min-w-0">
              <h3 class="text-sm font-bold truncate">${escapeHtml(def.titulo)}</h3>
              <p class="text-[11px] text-slate-500 dark:text-zinc-400 truncate">${escapeHtml(def.hint)}</p>
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <label class="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-zinc-300">
              <input type="number" min="0" max="120" step="1" data-phase-min="${idx}" value="${Number(f.minutos) || 0}" class="w-16 px-2 py-1 rounded-lg border text-xs text-center font-bold tabular-nums bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
              <span>min</span>
            </label>
            <button type="button" data-regen-phase="${idx}" class="px-2.5 py-1 rounded-lg border border-orange-200 dark:border-orange-500/30 bg-orange-50/70 dark:bg-orange-500/10 text-[11px] font-bold text-orange-800 dark:text-orange-200 hover:bg-orange-100">✨ IA</button>
          </div>
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div>
            <label class="block text-[11px] font-semibold mb-1 text-slate-500 dark:text-zinc-400">Contenido para pizarra (un punto por línea) *</label>
            <textarea rows="3" data-phase-content="${idx}" placeholder="Puntos claros que se proyectan en el aula..." class="w-full px-3 py-2 rounded-xl border text-xs sm:text-sm bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800">${escapeHtml((f.contenido || []).join('\n'))}</textarea>
          </div>
          <div class="space-y-2">
            <div>
              <label class="block text-[11px] font-semibold mb-1 text-slate-500 dark:text-zinc-400">Notas docentes privadas (NO se proyectan)</label>
              <textarea rows="2" data-phase-notes="${idx}" placeholder="Gestión del aula, apoyos, preguntas extra..." class="w-full px-3 py-1.5 rounded-xl border text-xs bg-slate-50/70 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800">${escapeHtml(f.notasDocente || '')}</textarea>
            </div>
            <div>
              <label class="block text-[11px] font-semibold mb-1 text-slate-500 dark:text-zinc-400">Imágenes locales (nombres separados por coma)</label>
              <input type="text" data-phase-imgs="${idx}" value="${escapeHtml((f.imagenes || []).join(', '))}" placeholder="ej. esquema_fase.png" class="w-full px-3 py-1.5 rounded-xl border text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
            </div>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function renderChallengesEditor() {
  const ses = getActiveSession();
  const wrap = $('challenges-container');
  if (!ses || !wrap) return;
  wrap.innerHTML = CHALLENGE_LEVELS.map((lvl) => {
    const r = (ses.retos && ses.retos[lvl.key]) || { etiqueta: lvl.etiqueta, origen: '', contenido: '', imagenes: [], notasDocente: '' };
    let dots = '';
    for (let i = 0; i < 5; i++) {
      dots += `<span class="ses-dot ${i < lvl.circles ? 'is-on' : ''}" style="--dot-color:${lvl.colorHex}" aria-hidden="true"></span>`;
    }
    return `
      <article class="rounded-2xl border p-4 bg-white dark:bg-zinc-900 border-slate-200/80 dark:border-zinc-800 space-y-3" style="border-left: 5px solid ${lvl.colorHex}" data-reto-key="${lvl.key}">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2.5">
            <span class="ses-dot-row" aria-label="Nivel ${lvl.circles} de 5">${dots}</span>
            <h3 class="text-sm font-extrabold" style="color:${lvl.colorHex}">${escapeHtml(lvl.etiqueta)}</h3>
            <span class="text-[11px] text-slate-500 dark:text-zinc-400">${escapeHtml(lvl.hint)}</span>
          </div>
          <button type="button" data-regen-reto="${lvl.key}" class="px-2.5 py-1 rounded-lg border border-orange-200 dark:border-orange-500/30 bg-orange-50/70 dark:bg-orange-500/10 text-[11px] font-bold text-orange-800 dark:text-orange-200 hover:bg-orange-100">✨ Regenerar</button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-[11px] font-semibold mb-1 text-slate-500 dark:text-zinc-400">Origen (ej. Santillana p. 47, Materiales, Combinado)</label>
            <input type="text" data-reto-origen="${lvl.key}" value="${escapeHtml(r.origen || '')}" placeholder="Material propio / Libro p. 47 / Combinado" class="w-full px-3 py-1.5 rounded-xl border text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
          </div>
          <div>
            <label class="block text-[11px] font-semibold mb-1 text-slate-500 dark:text-zinc-400">Imágenes locales (nombres separados por coma)</label>
            <input type="text" data-reto-imgs="${lvl.key}" value="${escapeHtml((r.imagenes || []).join(', '))}" placeholder="ej. reto_${lvl.key}.png" class="w-full px-3 py-1.5 rounded-xl border text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
          </div>
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div>
            <label class="block text-[11px] font-semibold mb-1 text-slate-500 dark:text-zinc-400">Consigna del reto (proyectable) *</label>
            <textarea rows="3" data-reto-content="${lvl.key}" placeholder="Enunciado claro y breve para el alumnado..." class="w-full px-3 py-2 rounded-xl border text-xs sm:text-sm bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800">${escapeHtml(r.contenido || '')}</textarea>
          </div>
          <div>
            <label class="block text-[11px] font-semibold mb-1 text-slate-500 dark:text-zinc-400">Notas docentes privadas (NO se proyectan)</label>
            <textarea rows="3" data-reto-notes="${lvl.key}" placeholder="Andamiaje, respuesta esperada, criterio..." class="w-full px-3 py-2 rounded-xl border text-xs bg-slate-50/70 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800">${escapeHtml(r.notasDocente || '')}</textarea>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function renderSlideNotesEditor() {
  const ses = getActiveSession();
  const wrap = $('slide-notes-list');
  if (!ses || !wrap) return;
  const entries = Object.entries(ses.notasPorDiapositiva || {});
  if (!entries.length) {
    wrap.innerHTML = '<p class="text-xs text-slate-400">Sin notas adicionales por diapositiva.</p>';
    return;
  }
  wrap.innerHTML = entries.map(([k, v], i) => `
    <div class="flex flex-col sm:flex-row gap-2">
      <input type="text" data-sn-key="${i}" value="${escapeHtml(k)}" placeholder="Diapositiva (ej. portada, 3, mision)" class="sm:w-1/4 px-2.5 py-1.5 rounded-lg border text-xs font-mono bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
      <input type="text" data-sn-val="${i}" value="${escapeHtml(v)}" placeholder="Nota para el orador..." class="flex-1 px-2.5 py-1.5 rounded-lg border text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
      <button type="button" data-sn-del="${i}" class="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded-lg self-end sm:self-center">✕</button>
    </div>
  `).join('');
}

function renderRepasoSection() {
  const ses = getActiveSession();
  if (!ses) return;
  const rep = ses.repasoOpcional || { activo: false, etiqueta: REPASO_DEFAULT_LABEL, contenido: '', imagenes: [] };
  $('ses-repaso-activo').checked = Boolean(rep.activo);
  $('repaso-fields').classList.toggle('hidden', !rep.activo);
  $('ses-repaso-etiqueta').value = rep.etiqueta || REPASO_DEFAULT_LABEL;
  $('ses-repaso-contenido').value = rep.contenido || '';
  $('ses-repaso-imgs').value = (rep.imagenes || []).join(', ');

  const rem = $('year6-reminder-box');
  if (rem) {
    const show = isYear6Course(ses.portada.curso);
    rem.classList.toggle('hidden', !show);
    if (show) rem.textContent = `ℹ️ Recordatorio Year 6: ${YEAR6_REMINDER_TEXT}`;
  }
}

function renderEditorView() {
  const ses = getActiveSession();
  if (!ses) return;
  const p = ses.portada;
  const estadoSel = $('ses-estado');
  if (estadoSel) {
    estadoSel.innerHTML = SESSION_STATUSES.map((st) => `<option value="${escapeHtml(st)}">${escapeHtml(st)}</option>`).join('');
    estadoSel.value = SESSION_STATUSES.includes(ses.estado) ? ses.estado : 'Borrador';
  }

  $('ses-titulo').value = p.titulo || '';
  $('ses-unidad').value = p.unidad || '';
  $('ses-fecha').value = p.fecha || '';
  $('ses-curso').value = p.curso || '';
  $('ses-grupo').value = p.grupo || '';
  $('ses-duracion').value = p.duracionMin || 60;

  const isStdSubj = p.asignatura === 'Spanish (Lengua)' || p.asignatura === 'Spanish (Sociales)';
  $('ses-asignatura').value = isStdSubj ? p.asignatura : 'Otra';
  $('ses-asignatura-otra-wrap').classList.toggle('hidden', isStdSubj);
  $('ses-asignatura-otra').value = isStdSubj ? '' : (p.asignatura || '');

  const bp = getBlockParen(p.asignatura);
  const badge = $('portada-block-badge');
  if (badge) badge.textContent = bp || p.asignatura || 'Sesión';

  $('ses-tip-familia').value = (ses.tipografia && ses.tipografia.familia) || '';
  $('ses-tip-tamano').value = (ses.tipografia && ses.tipografia.tamanoPt !== null && ses.tipografia.tamanoPt !== undefined) ? ses.tipografia.tamanoPt : '';

  $('ses-oa').value = ses.ficha.oa || '';
  $('ses-criterios').value = (ses.ficha.criteriosExito || []).join('\n');
  $('ses-ref-libro').value = ses.ficha.referenciaLibro || '';
  $('ses-ficha-imgs').value = (ses.ficha.imagenes || []).join(', ');

  renderCompletenessBar();
  renderVocabList();
  renderCeSelector();
  renderPhasesEditor();
  renderChallengesEditor();
  renderRepasoSection();
  renderSlideNotesEditor();
}

function syncPrintRoot() {
  const ses = getActiveSession();
  if (!ses) return;
  if (!ui.printTypoManual) {
    ui.printTypo = isYear2Course(ses.portada.curso) ? 'imprenta' : 'sans';
  }
  const html = buildPrintableSessionHtml(ses, { mode: ui.printMode, typography: ui.printTypo });
  const printRoot = $('print-session-root');
  if (printRoot) printRoot.innerHTML = html;
  const preview = $('print-preview-sheet');
  if (preview) preview.innerHTML = html;
}

function renderImpresionView() {
  const ses = getActiveSession();
  if (!ses) return;
  if (!ui.printTypoManual) {
    ui.printTypo = isYear2Course(ses.portada.curso) ? 'imprenta' : 'sans';
  }
  document.querySelectorAll('.pm-tab-btn').forEach((btn) => {
    const active = btn.getAttribute('data-print-mode') === ui.printMode;
    btn.className = 'pm-tab-btn px-3 py-1.5 rounded-lg text-xs font-bold transition-all ' + (
      active ? 'bg-white dark:bg-zinc-800 text-orange-700 dark:text-orange-300 shadow-sm' : 'text-slate-600 dark:text-zinc-400'
    );
  });
  const typoSel = $('print-typo-select');
  if (typoSel) typoSel.value = ui.printTypo;
  syncPrintRoot();
}

function renderLibraryView() {
  const courseSel = $('lib-filter-course');
  const groupSel = $('lib-filter-group');
  const statusSel = $('lib-filter-status');

  const courses = Array.from(new Set(state.sessions.map((s) => s.portada.curso).filter(Boolean)));
  const groups = Array.from(new Set(state.sessions.map((s) => s.portada.grupo).filter(Boolean)));

  if (courseSel) {
    courseSel.innerHTML = '<option value="all">Todos los cursos</option>' + courses.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    courseSel.value = courses.includes(ui.libCourse) ? ui.libCourse : 'all';
  }
  if (groupSel) {
    groupSel.innerHTML = '<option value="all">Todos los grupos</option>' + groups.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join('');
    groupSel.value = groups.includes(ui.libGroup) ? ui.libGroup : 'all';
  }
  if (statusSel) {
    statusSel.innerHTML = '<option value="all">Todos los estados</option>' + SESSION_STATUSES.map((st) => `<option value="${escapeHtml(st)}">${escapeHtml(st)}</option>`).join('');
    statusSel.value = SESSION_STATUSES.includes(ui.libStatus) ? ui.libStatus : 'all';
  }

  const q = ui.libSearch.trim().toLowerCase();
  const filtered = state.sessions.filter((s) => {
    const p = s.portada;
    if (ui.libCourse !== 'all' && p.curso !== ui.libCourse) return false;
    if (ui.libGroup !== 'all' && p.grupo !== ui.libGroup) return false;
    if (ui.libBlock !== 'all' && detectSubjectBlock(p.asignatura) !== ui.libBlock) return false;
    if (ui.libStatus !== 'all' && s.estado !== ui.libStatus) return false;
    if (ui.libDate && p.fecha !== ui.libDate) return false;
    if (q) {
      const hay = `${p.titulo} ${p.unidad} ${p.curso} ${p.grupo} ${p.asignatura} ${s.ficha.oa}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const grid = $('library-grid');
  if (!grid) return;
  if (!filtered.length) {
    grid.innerHTML = '<div class="md:col-span-2 rounded-2xl border border-dashed p-8 text-center text-sm text-slate-500">No hay sesiones que coincidan con los filtros actuales.</div>';
    return;
  }

  grid.innerHTML = filtered.map((s) => {
    const p = s.portada;
    const isAct = s.id === state.activeSessionId;
    const comp = computeSessionCompleteness(s);
    const bp = getBlockParen(p.asignatura);
    return `
      <article class="rounded-2xl border p-4 bg-white dark:bg-zinc-900 ${isAct ? 'border-orange-400 dark:border-orange-500/60 ring-1 ring-orange-200 dark:ring-orange-500/20' : 'border-slate-200/80 dark:border-zinc-800'} flex flex-col gap-3">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-zinc-400">
              <span>${escapeHtml(p.curso || '—')}</span>·<span>${escapeHtml(p.grupo || '—')}</span>·<span>${escapeHtml(bp || p.asignatura)}</span>·<span>${escapeHtml(p.unidad || '')}</span>
            </div>
            <h3 class="text-sm sm:text-base font-bold mt-0.5 truncate">${escapeHtml(p.titulo || 'Sin título')}</h3>
          </div>
          <span class="px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 bg-slate-50 dark:bg-zinc-800 border-slate-200 dark:border-zinc-700">${escapeHtml(s.estado)}</span>
        </div>
        <div class="text-xs text-slate-500 dark:text-zinc-400 flex flex-wrap gap-x-3 gap-y-1">
          <span>${escapeHtml(p.fecha || '—')}</span>
          <span>${comp.readyCount}/${comp.totalCount} bloques</span>
          <span>${comp.totalMinutes}/${comp.targetMinutes} min</span>
          ${s.repasoOpcional.activo ? '<span>+ Repaso opcional</span>' : ''}
        </div>
        <div class="flex flex-wrap gap-1.5 pt-2 border-t border-slate-200/70 dark:border-zinc-800/80">
          <button type="button" data-lib-open="${escapeHtml(s.id)}" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-orange-600 hover:bg-orange-700 text-white">Abrir</button>
          <button type="button" data-lib-dup="${escapeHtml(s.id)}" class="px-2.5 py-1.5 rounded-lg border text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800">Duplicar</button>
          <button type="button" data-lib-json="${escapeHtml(s.id)}" class="px-2.5 py-1.5 rounded-lg border text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800">JSON</button>
          <button type="button" data-lib-del="${escapeHtml(s.id)}" class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:underline ml-auto">Eliminar</button>
        </div>
      </article>
    `;
  }).join('');
}

function renderLocalImagesList() {
  const wrap = $('loaded-local-imgs-list');
  if (!wrap) return;
  if (!sessionLocalImages.size) {
    wrap.innerHTML = '<p class="text-slate-400">No hay imágenes cargadas en memoria todavía.</p>';
    return;
  }
  wrap.innerHTML = Array.from(sessionLocalImages.values()).map((it) => `
    <div class="flex items-center gap-2 p-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950">
      <img src="${escapeHtml(it.url)}" alt="${escapeHtml(it.name)}" class="w-10 h-10 object-cover rounded border" />
      <span class="font-mono text-[11px] truncate flex-1">${escapeHtml(it.name)}</span>
    </div>
  `).join('');
}

function renderAll() {
  renderNavigation();
  if (ui.activeView === 'editor') renderEditorView();
  else if (ui.activeView === 'impresion') renderImpresionView();
  else if (ui.activeView === 'biblioteca') renderLibraryView();
  syncPrintRoot();
  updateSidebarApiButton();
}

// =====================================================================
// 6. COPILOTO IA (GEMINI · _privateAi · AbortController 60 s)
// =====================================================================
function updateSidebarApiButton() {
  const lbl = $('sidebar-api-label');
  const hasKey = Boolean(String(state.privateAi.apiKey || '').trim());
  const model = String(state.privateAi.model || DEFAULT_AI_MODEL).replace('gemini-', '');
  if (lbl) lbl.textContent = hasKey ? `Gemini · ${model}` : 'Conectar API AI Studio';
}

function syncAiSettingsFields() {
  const keyInput = $('cfg-api-key');
  const modelSel = $('cfg-gemini-model');
  const statusEl = $('ai-key-status');
  const syncChk = $('cfg-sync-ai-key');
  const apiKey = String(state.privateAi.apiKey || '').trim();
  const model = String(state.privateAi.model || DEFAULT_AI_MODEL).trim();

  if (keyInput) {
    keyInput.value = apiKey;
    keyInput.type = ui.showKeyText ? 'text' : 'password';
  }
  if (modelSel) {
    if (!Array.from(modelSel.options).some((o) => o.value === model)) {
      const opt = document.createElement('option');
      opt.value = model;
      opt.textContent = `${model} (Guardado)`;
      modelSel.appendChild(opt);
    }
    modelSel.value = model;
  }
  if (statusEl) {
    statusEl.textContent = apiKey ? 'Clave configurada' : 'Sin clave';
    statusEl.className = apiKey ? 'text-[11px] font-semibold text-emerald-700 dark:text-emerald-400' : 'text-[11px] font-semibold text-amber-700 dark:text-amber-400';
  }
  if (syncChk) syncChk.checked = state.config.syncAiKey !== false;
}

async function callGeminiAPI({ apiKey, model, payload, externalController, timeoutMs = 60000 }) {
  const effectiveKey = String(apiKey || '').trim();
  if (!effectiveKey) throw new Error('Falta tu API Key de Google AI Studio. Configúrala en el menú lateral.');
  const effectiveModel = String(model || DEFAULT_AI_MODEL).trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(effectiveModel)}:generateContent?key=${encodeURIComponent(effectiveKey)}`;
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
      throw new Error(errData?.error?.message || `Error HTTP ${res.status}`);
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('La IA no devolvió contenido utilizable.');
    return text;
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === 'AbortError') {
      throw new Error(timedOut ? 'Tiempo de espera agotado (60 s).' : 'Petición cancelada por el usuario.');
    }
    throw err;
  }
}

async function detectAvailableGeminiModels() {
  const apiKey = String(state.privateAi.apiKey || $('cfg-api-key')?.value || '').trim();
  if (!apiKey) {
    showToast('Pega primero tu API Key para detectar modelos.', 'info');
    return;
  }
  const btn = $('btn-detect-models');
  const hint = $('gemini-model-hint');
  if (btn) { btn.disabled = true; btn.textContent = 'Detectando...'; }
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    const models = (Array.isArray(data.models) ? data.models : [])
      .filter((m) => /gemini/i.test(String(m?.name || '')) && Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name).replace(/^models\//, '').trim())
      .filter(Boolean);
    if (!models.length) throw new Error('No se encontraron modelos Gemini compatibles.');
    const sel = $('cfg-gemini-model');
    if (sel) {
      sel.innerHTML = models.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`).join('');
      const chosen = models.includes(state.privateAi.model) ? state.privateAi.model : models[0];
      sel.value = chosen;
      state.privateAi.model = chosen;
      savePrivateAi({ syncCloud: true });
      updateSidebarApiButton();
    }
    if (hint) hint.textContent = `${models.length} modelo(s) detectado(s).`;
    showToast(`${models.length} modelo(s) detectados.`);
  } catch (err) {
    if (hint) hint.textContent = err.message;
    showToast(err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Detectar disponibles'; }
  }
}

async function runFullDraftAI() {
  if (ui.aiLoading) return;
  const ses = getActiveSession();
  if (!ses) return;
  const errBox = $('ai-error-box');
  errBox.classList.add('hidden');
  const topic = ($('ai-topic').value || ses.portada.titulo || '').trim();
  if (!topic) {
    errBox.textContent = 'Escribe un tema o título antes de generar.';
    errBox.classList.remove('hidden');
    return;
  }
  const extra = ($('ai-notes').value || '').trim();
  const incRepaso = Boolean($('ai-include-repaso').checked);

  ui.aiLoading = true;
  ui.aiAbortController = new AbortController();
  $('btn-ai-generate').disabled = true;
  $('btn-ai-generate').textContent = 'Generando...';
  $('btn-ai-cancel').classList.remove('hidden');

  const systemPrompt = `Eres docente especialista en Educación Primaria (Comunidad de Madrid, Decreto 61/2022).
${DUA_PEDAGOGY_PROMPT_GUIDE}
Devuelve exclusivamente JSON válido con:
{ "titulo": "", "oa": "", "criteriosExito": [""], "vocabulario": [{"termino":"","definicion":""}], "fases": [{"titulo":"Activamos el cerebro","minutos":5,"contenido":[""],"notasDocente":""}, ... (5 fases exactas)], "retos": { "extra_mild":{"origen":"","contenido":"","notasDocente":""}, "mild":{...}, "spicy":{...}, "hot":{...}, "super_hot":{...} }, "repasoOpcional": {"activo":false,"contenido":""} }`;

  const userPrompt = `Curso: ${ses.portada.curso} (${getCycleForCourse(ses.portada.curso)})
Asignatura: ${ses.portada.asignatura}
Duración total: ${ses.portada.duracionMin} minutos (la suma de minutos de las 5 fases debe ser ${ses.portada.duracionMin}).
Tema: ${topic}
OA actual: ${ses.ficha.oa || 'por definir'}
CE seleccionados: ${(ses.ficha.criteriosCE || []).join(', ') || 'acordes al ciclo'}
Incluir repaso opcional voluntario: ${incRepaso ? 'sí (distinto al assessment, no obligatorio)' : 'no'}
Indicaciones extra: ${extra || 'Ninguna'}`;

  try {
    const raw = await callGeminiAPI({
      apiKey: state.privateAi.apiKey,
      model: state.privateAi.model,
      payload: {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { responseMimeType: 'application/json' }
      },
      externalController: ui.aiAbortController,
      timeoutMs: 60000
    });
    const parsed = JSON.parse(raw);
    ui.aiDraft = parsed;
    const pv = $('ai-preview-box');
    pv.classList.remove('hidden');
    pv.innerHTML = `
      <strong class="text-emerald-800 dark:text-emerald-300">Borrador listo para aplicar:</strong>
      <div><strong>Título:</strong> ${escapeHtml(parsed.titulo || topic)}</div>
      <div><strong>OA:</strong> ${escapeHtml(parsed.oa || '—')}</div>
      <div><strong>Fases:</strong> ${Array.isArray(parsed.fases) ? parsed.fases.length : 0} · <strong>Retos:</strong> ${parsed.retos ? Object.keys(parsed.retos).length : 0}</div>
    `;
    $('btn-ai-apply').classList.remove('hidden');
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    ui.aiLoading = false;
    ui.aiAbortController = null;
    $('btn-ai-generate').disabled = false;
    $('btn-ai-generate').textContent = '✨ Generar borrador';
    $('btn-ai-cancel').classList.add('hidden');
  }
}

async function runSingleRegenAI() {
  const ses = getActiveSession();
  const target = ui.regenTarget;
  if (!ses || !target) return;
  const errEl = $('regen-error');
  errEl.classList.add('hidden');
  const btn = $('btn-regen-run');
  btn.disabled = true;
  btn.textContent = 'Generando...';
  const hint = ($('regen-hint').value || '').trim();

  const label = target.kind === 'fase'
    ? `Fase ${target.index + 1}: ${FIXED_PHASES[target.index].titulo}`
    : `Nivel de reto: ${CHALLENGE_LEVELS.find((l) => l.key === target.key)?.etiqueta || target.key}`;

  try {
    const raw = await callGeminiAPI({
      apiKey: state.privateAi.apiKey,
      model: state.privateAi.model,
      payload: {
        systemInstruction: { parts: [{ text: `Eres docente especialista en Educación Primaria (Decreto 61/2022). ${DUA_PEDAGOGY_PROMPT_GUIDE} Responde solo con el texto listo para proyectar (frases breves, claras y directas, sin markdown innecesario).` }] },
        contents: [{ role: 'user', parts: [{ text: `Curso: ${ses.portada.curso}. Asignatura: ${ses.portada.asignatura}. Sesión: "${ses.portada.titulo}". OA: "${ses.ficha.oa}". Regenera únicamente "${label}". Indicación: ${hint || 'Propón una alternativa clara, inclusiva y motivadora.'}` }] }]
      },
      timeoutMs: 60000
    });
    ui.regenDraftText = raw.trim();
    $('regen-preview').classList.remove('hidden');
    $('regen-preview-text').value = ui.regenDraftText;
    $('btn-regen-apply').classList.remove('hidden');
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Generar propuesta';
  }
}

// =====================================================================
// 7. CLOUD MODAL & DUPLICADO EN 1 CLIC
// =====================================================================
function renderCloudModal() {
  const banner = $('cloud-status-banner');
  const controls = $('cloud-auth-controls');
  const user = cloudSync.getUser();
  if (!banner || !controls) return;
  if (user) {
    banner.innerHTML = `<strong>Nube conectada:</strong> <code>${escapeHtml(user.email || 'Google')}</code> en <code>sesiones_app/${escapeHtml(user.uid)}</code>.`;
    controls.innerHTML = `
      <button id="btn-cloud-push" type="button" class="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white">Sincronizar ahora</button>
      <button id="btn-cloud-signout" type="button" class="px-4 py-2 rounded-xl border text-xs font-semibold">Cerrar sesión</button>
    `;
    controls.querySelector('#btn-cloud-push')?.addEventListener('click', async () => {
      await cloudSync.pushNow();
      showToast('Sincronizado con sesiones_app.');
    });
    controls.querySelector('#btn-cloud-signout')?.addEventListener('click', async () => {
      await cloudSync.signOut();
      showToast('Sesión cerrada. Modo local aislado.', 'info');
    });
  } else {
    banner.innerHTML = '<strong>Modo local aislado:</strong> tus sesiones se guardan en este navegador (<code>sesiones_datos</code>). Inicia sesión Google para sincronizar con <code>sesiones_app</code>.';
    controls.innerHTML = '<button id="btn-cloud-signin" type="button" class="px-4 py-2 rounded-xl text-xs font-bold bg-orange-600 text-white">Iniciar sesión con Google</button>';
    controls.querySelector('#btn-cloud-signin')?.addEventListener('click', async () => {
      try {
        await cloudSync.signInWithGoogle();
      } catch {
        showToast('Inicio de sesión no disponible en este dominio (normal en localhost).', 'info');
      }
    });
  }
  const cfgInput = $('firebase-config-input');
  if (cfgInput) cfgInput.value = state.config.firebaseConfig ? JSON.stringify(state.config.firebaseConfig, null, 2) : '';
}

function duplicateSession(source) {
  const copy = deepClone(stripPrivateAi(source));
  copy.id = uid('ses');
  copy.estado = 'Borrador';
  copy.portada.titulo = `${source.portada.titulo || 'Sesión'} (Copia)`;
  copy.createdAt = new Date().toISOString();
  copy.updatedAt = copy.createdAt;
  state.sessions.unshift(copy);
  state.activeSessionId = copy.id;
  saveState({ touchUpdatedAt: true, syncCloud: true });
  renderAll();
  showToast('Sesión duplicada en 1 clic. Cambia el grupo o la fecha si lo necesitas.');
}

// =====================================================================
// 8. EVENTOS
// =====================================================================
function bindEvents() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.activeView = btn.getAttribute('data-view');
      closeMobileSidebar();
      renderAll();
    });
  });
  $('btn-open-sidebar')?.addEventListener('click', () => {
    $('sidebar')?.classList.remove('-translate-x-full');
    $('mobile-sidebar-overlay')?.classList.remove('hidden');
  });
  $('btn-close-sidebar')?.addEventListener('click', closeMobileSidebar);
  $('mobile-sidebar-overlay')?.addEventListener('click', closeMobileSidebar);

  $('sidebar-sessions-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sidebar-ses]');
    if (!btn) return;
    state.activeSessionId = btn.getAttribute('data-sidebar-ses');
    ui.printTypoManual = false;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    closeMobileSidebar();
    renderAll();
  });

  const createNewSession = () => {
    const s = createBlankSession();
    state.sessions.unshift(s);
    state.activeSessionId = s.id;
    ui.activeView = 'editor';
    ui.printTypoManual = false;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeMobileSidebar();
    renderAll();
    showToast('Nueva sesión creada.');
  };
  $('btn-sidebar-new')?.addEventListener('click', createNewSession);
  $('btn-lib-new')?.addEventListener('click', createNewSession);

  // Topbar
  $('btn-project')?.addEventListener('click', () => {
    const ses = getActiveSession();
    if (ses) whiteboard.open(ses);
  });
  $('btn-export-json')?.addEventListener('click', () => {
    const ses = getActiveSession();
    if (!ses) return;
    const { filename } = downloadSessionJson(ses);
    showToast(`JSON exportado: ${filename}`);
  });
  $('btn-export-pptx-generic')?.addEventListener('click', async () => {
    const ses = getActiveSession();
    if (!ses) return;
    const res = await exportGenericPptx(ses);
    if (res.ok) showToast(`PPTX genérico descargado: ${res.filename}`);
    else showToast(res.message, 'info');
  });
  $('btn-duplicate-quick')?.addEventListener('click', () => {
    const ses = getActiveSession();
    if (ses) duplicateSession(ses);
  });
  $('btn-toggle-dark')?.addEventListener('click', () => {
    cycleTheme();
    applyTheme();
  });
  $('btn-sync-status')?.addEventListener('click', () => {
    renderCloudModal();
    openModal('modal-cloud');
  });

  // Imágenes locales (RAM)
  $('btn-load-local-imgs')?.addEventListener('click', () => {
    renderLocalImagesList();
    openModal('modal-local-imgs');
  });
  $('input-local-imgs')?.addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    files.forEach((file) => {
      const key = file.name.toLowerCase();
      const prev = sessionLocalImages.get(key);
      if (prev) URL.revokeObjectURL(prev.url);
      sessionLocalImages.set(key, { name: file.name, url: URL.createObjectURL(file) });
    });
    e.target.value = '';
    renderLocalImagesList();
    renderCompletenessBar();
    showToast(`${files.length} imagen(es) lista(s) para proyectar en local.`);
  });
  $('btn-clear-local-imgs')?.addEventListener('click', () => {
    sessionLocalImages.forEach((v) => URL.revokeObjectURL(v.url));
    sessionLocalImages.clear();
    renderLocalImagesList();
    renderCompletenessBar();
  });

  // Campos de Portada
  $('ses-estado')?.addEventListener('change', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.estado = e.target.value; saveState(); renderNavigation();
  });
  $('ses-titulo')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.portada.titulo = e.target.value; saveState(); renderCompletenessBar(); renderNavigation(); syncPrintRoot();
  });
  $('ses-unidad')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.portada.unidad = e.target.value; saveState(); renderNavigation(); syncPrintRoot();
  });
  $('ses-fecha')?.addEventListener('change', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.portada.fecha = e.target.value; saveState(); renderCompletenessBar(); syncPrintRoot();
  });
  $('ses-asignatura')?.addEventListener('change', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    const val = e.target.value;
    const isOther = val === 'Otra';
    $('ses-asignatura-otra-wrap').classList.toggle('hidden', !isOther);
    ses.portada.asignatura = isOther ? ($('ses-asignatura-otra').value || 'Otra') : val;
    const badge = $('portada-block-badge');
    if (badge) badge.textContent = getBlockParen(ses.portada.asignatura) || ses.portada.asignatura;
    saveState(); renderCeSelector(); renderNavigation(); syncPrintRoot();
  });
  $('ses-asignatura-otra')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.portada.asignatura = e.target.value || 'Otra';
    const badge = $('portada-block-badge');
    if (badge) badge.textContent = getBlockParen(ses.portada.asignatura) || ses.portada.asignatura;
    saveState(); renderCeSelector(); renderNavigation(); syncPrintRoot();
  });
  $('ses-curso')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.portada.curso = e.target.value;
    if (isYear6Course(ses.portada.curso) && ses.tipografia.familia === 'Andika') {
      // No forzar cambio destructivo; solo actualizar aviso y CE
    }
    saveState(); renderCeSelector(); renderRepasoSection(); renderCompletenessBar(); renderNavigation(); syncPrintRoot();
  });
  $('ses-grupo')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.portada.grupo = e.target.value; saveState(); renderNavigation(); syncPrintRoot();
  });
  $('ses-duracion')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    const n = Number(e.target.value);
    ses.portada.duracionMin = Number.isFinite(n) && n > 0 ? Math.round(n) : 60;
    saveState(); renderCompletenessBar(); syncPrintRoot();
  });
  $('ses-tip-familia')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.tipografia.familia = e.target.value.trim(); saveState();
  });
  $('ses-tip-tamano')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    const v = e.target.value.trim();
    ses.tipografia.tamanoPt = v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null);
    saveState();
  });

  // Ficha
  $('ses-oa')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.ficha.oa = e.target.value; saveState(); renderCompletenessBar(); syncPrintRoot();
  });
  $('ses-criterios')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.ficha.criteriosExito = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
    saveState(); renderCompletenessBar(); syncPrintRoot();
  });
  $('ses-ref-libro')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.ficha.referenciaLibro = e.target.value; saveState(); syncPrintRoot();
  });
  $('ses-ficha-imgs')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.ficha.imagenes = parseCsvFilenames(e.target.value); saveState(); syncPrintRoot();
  });
  $('btn-add-vocab')?.addEventListener('click', () => {
    const ses = getActiveSession(); if (!ses) return;
    ses.ficha.vocabulario.push({ termino: '', definicion: '' });
    saveState(); renderVocabList();
  });
  $('vocab-list')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    const ti = e.target.getAttribute('data-vocab-term');
    const di = e.target.getAttribute('data-vocab-def');
    if (ti !== null) ses.ficha.vocabulario[Number(ti)].termino = e.target.value;
    if (di !== null) ses.ficha.vocabulario[Number(di)].definicion = e.target.value;
    saveState(); syncPrintRoot();
  });
  $('vocab-list')?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-vocab-del]');
    const ses = getActiveSession(); if (!del || !ses) return;
    ses.ficha.vocabulario.splice(Number(del.getAttribute('data-vocab-del')), 1);
    if (!ses.ficha.vocabulario.length) ses.ficha.vocabulario.push({ termino: '', definicion: '' });
    saveState(); renderVocabList(); syncPrintRoot();
  });
  $('ce-chips-container')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-toggle-ce]');
    const ses = getActiveSession(); if (!btn || !ses) return;
    const code = btn.getAttribute('data-toggle-ce');
    const list = ses.ficha.criteriosCE || [];
    ses.ficha.criteriosCE = list.includes(code) ? list.filter((c) => c !== code) : [...list, code];
    saveState(); renderCeSelector(); syncPrintRoot();
  });

  // 5 Fases
  const phasesWrap = $('phases-container');
  phasesWrap?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    const t = e.target;
    if (t.hasAttribute('data-phase-min')) {
      const idx = Number(t.getAttribute('data-phase-min'));
      ses.fases[idx].minutos = Math.max(0, Math.round(Number(t.value) || 0));
      saveState(); renderCompletenessBar(); syncPrintRoot();
    } else if (t.hasAttribute('data-phase-content')) {
      const idx = Number(t.getAttribute('data-phase-content'));
      ses.fases[idx].contenido = t.value.split('\n').map((s) => s.trim()).filter(Boolean);
      saveState(); renderCompletenessBar(); syncPrintRoot();
    } else if (t.hasAttribute('data-phase-notes')) {
      const idx = Number(t.getAttribute('data-phase-notes'));
      ses.fases[idx].notasDocente = t.value;
      saveState(); syncPrintRoot();
    } else if (t.hasAttribute('data-phase-imgs')) {
      const idx = Number(t.getAttribute('data-phase-imgs'));
      ses.fases[idx].imagenes = parseCsvFilenames(t.value);
      saveState(); syncPrintRoot();
    }
  });
  phasesWrap?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-regen-phase]');
    if (!btn) return;
    const idx = Number(btn.getAttribute('data-regen-phase'));
    ui.regenTarget = { kind: 'fase', index: idx };
    $('regen-title').textContent = `Regenerar Fase ${idx + 1}: ${FIXED_PHASES[idx].titulo}`;
    $('regen-hint').value = '';
    $('regen-error').classList.add('hidden');
    $('regen-preview').classList.add('hidden');
    $('btn-regen-apply').classList.add('hidden');
    openModal('modal-ai-regen');
  });

  // 5 Retos
  const chalWrap = $('challenges-container');
  chalWrap?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    const t = e.target;
    if (t.hasAttribute('data-reto-origen')) ses.retos[t.getAttribute('data-reto-origen')].origen = t.value;
    else if (t.hasAttribute('data-reto-imgs')) ses.retos[t.getAttribute('data-reto-imgs')].imagenes = parseCsvFilenames(t.value);
    else if (t.hasAttribute('data-reto-content')) {
      ses.retos[t.getAttribute('data-reto-content')].contenido = t.value;
      renderCompletenessBar();
    } else if (t.hasAttribute('data-reto-notes')) ses.retos[t.getAttribute('data-reto-notes')].notasDocente = t.value;
    else return;
    saveState(); syncPrintRoot();
  });
  chalWrap?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-regen-reto]');
    if (!btn) return;
    const key = btn.getAttribute('data-regen-reto');
    const meta = CHALLENGE_LEVELS.find((l) => l.key === key);
    ui.regenTarget = { kind: 'reto', key };
    $('regen-title').textContent = `Regenerar reto: ${meta ? meta.etiqueta : key}`;
    $('regen-hint').value = '';
    $('regen-error').classList.add('hidden');
    $('regen-preview').classList.add('hidden');
    $('btn-regen-apply').classList.add('hidden');
    openModal('modal-ai-regen');
  });

  // Repaso opcional
  $('ses-repaso-activo')?.addEventListener('change', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.repasoOpcional.activo = e.target.checked;
    saveState(); renderRepasoSection(); syncPrintRoot();
  });
  $('ses-repaso-etiqueta')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.repasoOpcional.etiqueta = e.target.value; saveState(); syncPrintRoot();
  });
  $('ses-repaso-contenido')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.repasoOpcional.contenido = e.target.value; saveState(); syncPrintRoot();
  });
  $('ses-repaso-imgs')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    ses.repasoOpcional.imagenes = parseCsvFilenames(e.target.value); saveState(); syncPrintRoot();
  });

  // Notas por diapositiva
  $('btn-add-slide-note')?.addEventListener('click', () => {
    const ses = getActiveSession(); if (!ses) return;
    const k = `diapo_${Object.keys(ses.notasPorDiapositiva || {}).length + 1}`;
    ses.notasPorDiapositiva[k] = '';
    saveState(); renderSlideNotesEditor();
  });
  $('slide-notes-list')?.addEventListener('input', (e) => {
    const ses = getActiveSession(); if (!ses) return;
    const entries = Object.entries(ses.notasPorDiapositiva || {});
    const ki = e.target.getAttribute('data-sn-key');
    const vi = e.target.getAttribute('data-sn-val');
    if (ki !== null) entries[Number(ki)][0] = e.target.value;
    if (vi !== null) entries[Number(vi)][1] = e.target.value;
    const next = {};
    entries.forEach(([k, v]) => { if (k.trim()) next[k.trim()] = v; });
    ses.notasPorDiapositiva = next;
    saveState(); syncPrintRoot();
  });
  $('slide-notes-list')?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-sn-del]');
    const ses = getActiveSession(); if (!del || !ses) return;
    const entries = Object.entries(ses.notasPorDiapositiva || {});
    entries.splice(Number(del.getAttribute('data-sn-del')), 1);
    const next = {};
    entries.forEach(([k, v]) => { next[k] = v; });
    ses.notasPorDiapositiva = next;
    saveState(); renderSlideNotesEditor(); syncPrintRoot();
  });

  // Impresión A4
  document.querySelectorAll('.pm-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.printMode = btn.getAttribute('data-print-mode');
      renderImpresionView();
    });
  });
  $('print-typo-select')?.addEventListener('change', (e) => {
    ui.printTypoManual = true;
    ui.printTypo = e.target.value;
    syncPrintRoot();
  });
  $('btn-print-now')?.addEventListener('click', () => {
    syncPrintRoot();
    window.print();
  });

  // Biblioteca
  $('lib-search')?.addEventListener('input', (e) => { ui.libSearch = e.target.value; renderLibraryView(); });
  $('lib-filter-course')?.addEventListener('change', (e) => { ui.libCourse = e.target.value; renderLibraryView(); });
  $('lib-filter-group')?.addEventListener('change', (e) => { ui.libGroup = e.target.value; renderLibraryView(); });
  $('lib-filter-block')?.addEventListener('change', (e) => { ui.libBlock = e.target.value; renderLibraryView(); });
  $('lib-filter-status')?.addEventListener('change', (e) => { ui.libStatus = e.target.value; renderLibraryView(); });
  $('lib-filter-date')?.addEventListener('change', (e) => { ui.libDate = e.target.value; renderLibraryView(); });
  $('library-grid')?.addEventListener('click', (e) => {
    const openBtn = e.target.closest('[data-lib-open]');
    if (openBtn) {
      state.activeSessionId = openBtn.getAttribute('data-lib-open');
      ui.activeView = 'editor';
      ui.printTypoManual = false;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      renderAll(); return;
    }
    const dupBtn = e.target.closest('[data-lib-dup]');
    if (dupBtn) {
      const s = state.sessions.find((x) => x.id === dupBtn.getAttribute('data-lib-dup'));
      if (s) duplicateSession(s);
      return;
    }
    const jsonBtn = e.target.closest('[data-lib-json]');
    if (jsonBtn) {
      const s = state.sessions.find((x) => x.id === jsonBtn.getAttribute('data-lib-json'));
      if (s) {
        const { filename } = downloadSessionJson(s);
        showToast(`JSON exportado: ${filename}`);
      }
      return;
    }
    const delBtn = e.target.closest('[data-lib-del]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-lib-del');
      const s = state.sessions.find((x) => x.id === id);
      if (!s) return;
      askConfirm('Eliminar sesión', `¿Eliminar definitivamente «${s.portada.titulo || 'Sin título'}»?`, () => {
        state.sessions = state.sessions.filter((x) => x.id !== id);
        if (!state.sessions.length) state.sessions.push(createBlankSession());
        state.activeSessionId = state.sessions[0].id;
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderAll();
        showToast('Sesión eliminada.');
      });
    }
  });
  $('btn-lib-import')?.addEventListener('click', () => $('input-import-json')?.click());
  $('input-import-json')?.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const imported = parseImportedSessionJson(parsed, { forceNewId: true });
      state.sessions.unshift(imported);
      state.activeSessionId = imported.id;
      ui.activeView = 'editor';
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      showToast('Sesión importada correctamente.');
    } catch (err) {
      showToast(`No se pudo importar el JSON: ${err.message}`, 'error');
    }
  });

  // Copiloto IA
  $('btn-topbar-ai')?.addEventListener('click', () => {
    $('ai-error-box').classList.add('hidden');
    $('ai-preview-box').classList.add('hidden');
    $('btn-ai-apply').classList.add('hidden');
    ui.aiDraft = null;
    openModal('modal-ai-copilot');
  });
  $('btn-ai-open-cfg')?.addEventListener('click', () => {
    syncAiSettingsFields();
    openModal('modal-ai-settings');
  });
  $('btn-open-ai-settings')?.addEventListener('click', () => {
    syncAiSettingsFields();
    openModal('modal-ai-settings');
  });
  $('btn-ai-generate')?.addEventListener('click', runFullDraftAI);
  $('btn-ai-cancel')?.addEventListener('click', () => ui.aiAbortController?.abort());
  $('btn-ai-apply')?.addEventListener('click', () => {
    const ses = getActiveSession();
    const d = ui.aiDraft;
    if (!ses || !d) return;
    if (d.titulo) ses.portada.titulo = String(d.titulo).trim();
    if (d.oa) ses.ficha.oa = String(d.oa).trim();
    if (Array.isArray(d.criteriosExito)) ses.ficha.criteriosExito = d.criteriosExito.map(String).filter(Boolean);
    if (Array.isArray(d.vocabulario) && d.vocabulario.length) {
      ses.ficha.vocabulario = d.vocabulario.map((v) => ({ termino: String(v.termino || ''), definicion: String(v.definicion || '') }));
    }
    if (Array.isArray(d.fases)) {
      FIXED_PHASES.forEach((def, idx) => {
        const src = d.fases[idx];
        if (!src) return;
        ses.fases[idx].titulo = def.titulo;
        ses.fases[idx].minutos = Number.isFinite(Number(src.minutos)) ? Math.round(Number(src.minutos)) : def.defaultMin;
        ses.fases[idx].contenido = Array.isArray(src.contenido) ? src.contenido.map(String).filter(Boolean) : [String(src.contenido || '')].filter(Boolean);
        ses.fases[idx].notasDocente = String(src.notasDocente || '');
      });
    }
    if (d.retos && typeof d.retos === 'object') {
      CHALLENGE_LEVELS.forEach((lvl) => {
        const src = d.retos[lvl.key];
        if (!src) return;
        ses.retos[lvl.key].origen = String(src.origen || 'Propuesta IA');
        ses.retos[lvl.key].contenido = String(src.contenido || '');
        ses.retos[lvl.key].notasDocente = String(src.notasDocente || '');
      });
    }
    if (d.repasoOpcional && typeof d.repasoOpcional === 'object') {
      ses.repasoOpcional.activo = Boolean(d.repasoOpcional.activo);
      if (d.repasoOpcional.contenido) ses.repasoOpcional.contenido = String(d.repasoOpcional.contenido);
    }
    closeModal('modal-ai-copilot');
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast('Borrador IA aplicado. Revísalo antes de usar en clase.');
  });

  $('btn-regen-run')?.addEventListener('click', runSingleRegenAI);
  $('btn-regen-apply')?.addEventListener('click', () => {
    const ses = getActiveSession();
    const target = ui.regenTarget;
    const text = ($('regen-preview-text').value || '').trim();
    if (!ses || !target || !text) return;
    if (target.kind === 'fase') {
      ses.fases[target.index].contenido = text.split('\n').map((s) => s.trim()).filter(Boolean);
    } else {
      ses.retos[target.key].contenido = text;
    }
    closeModal('modal-ai-regen');
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast('Contenido actualizado con la propuesta IA.');
  });

  // Ajustes IA
  $('btn-toggle-key-vis')?.addEventListener('click', () => {
    ui.showKeyText = !ui.showKeyText;
    syncAiSettingsFields();
  });
  $('btn-clear-api-key')?.addEventListener('click', () => {
    state.privateAi.apiKey = '';
    userExplicitlyClearedAiKey = true;
    savePrivateAi({ syncCloud: true });
    syncAiSettingsFields();
    updateSidebarApiButton();
  });
  $('btn-detect-models')?.addEventListener('click', detectAvailableGeminiModels);
  $('btn-save-ai-settings')?.addEventListener('click', () => {
    state.privateAi.apiKey = ($('cfg-api-key').value || '').trim();
    state.privateAi.model = ($('cfg-gemini-model').value || DEFAULT_AI_MODEL).trim();
    state.config.syncAiKey = Boolean($('cfg-sync-ai-key').checked);
    if (state.privateAi.apiKey) userExplicitlyClearedAiKey = false;
    savePrivateAi({ syncCloud: true });
    saveState({ touchUpdatedAt: false, syncCloud: true });
    updateSidebarApiButton();
    closeModal('modal-ai-settings');
    showToast('Ajustes de Google AI Studio guardados.');
  });

  // Firebase config personalizada
  $('btn-save-firebase-config')?.addEventListener('click', () => {
    try {
      const cfg = JSON.parse($('firebase-config-input').value || '{}');
      if (!cfg.apiKey || !cfg.projectId || !cfg.authDomain) throw new Error('Faltan apiKey, projectId o authDomain.');
      state.config.firebaseConfig = cfg;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      showToast('Configuración Firebase guardada. Recarga para aplicar.', 'info');
    } catch (err) {
      showToast(`JSON no válido: ${err.message}`, 'error');
    }
  });
  $('btn-reset-firebase-config')?.addEventListener('click', () => {
    state.config.firebaseConfig = null;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    renderCloudModal();
    showToast('Configuración integrada restaurada. Recarga para aplicar.', 'info');
  });

  // Confirmación y cierre de modales
  $('btn-confirm-ok')?.addEventListener('click', () => {
    const fn = pendingConfirmAction;
    pendingConfirmAction = null;
    closeModal('modal-confirm');
    if (typeof fn === 'function') fn();
  });
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) closeModal(bd.id);
    });
  });

  onThemeChange(() => applyTheme());
}

// =====================================================================
// 9. INICIALIZACIÓN Y SERVICE WORKER
// =====================================================================
function init() {
  mountAppSwitcher({ currentSlug: SLUG });
  loadInitialData();
  applyTheme();
  populateCourseAndGroupDatalists();
  bindEvents();
  renderAll();
  refreshCoreGroups(null);

  cloudSync.ensureInitialized().catch(() => {
    setSyncStatus('local', 'Modo local aislado');
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
