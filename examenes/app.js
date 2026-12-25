// =====================================================================
// SuiteDocente · Exámenes (Creador de Pruebas Escritas 1º–6º EP)
// - Almacenamiento local aislado (examenes_datos, examenes_config, examenes_private_ai)
// - Sincronización Firebase en examenes_app/{userId} con _privateAi aislado
// - Integración de solo lectura con core_app/{userId} (avisos DUA y códigos)
// - Exportación CSV compatible con medias/ (UTF-8 BOM, ';', 0 ≠ null)
// =====================================================================

import { EMBEDDED_FIREBASE_CONFIG, createFirebaseSync } from '../shared/firebase.js';
import { mountAppSwitcher } from '../shared/app-switcher.js';
import { cycleTheme, isDarkTheme, onThemeChange } from '../shared/theme.js';
import {
  fetchCoreDataForApp,
  getActiveGroups,
  getStudentSupportTags,
  getStudentsByGroup,
  openCoreSyncPreviewModal,
  renderSupportChipsHtml
} from '../shared/core-bridge.js';
import { looksLikePersonalName } from '../shared/core-store.js';
import {
  DUA_GUIDELINES_TEXT,
  DUA_SUPPORT_TAG_IDS,
  EXERCISE_TYPES,
  GRADES,
  RESPONSE_HEIGHTS,
  RESPONSE_STYLES,
  SUBJECTS,
  buildDemoExam,
  createDefaultExercise,
  getCeCatalog,
  getCycleForGrade,
  getOfficialGrade,
  isLowerPrimary,
  uid
} from './curriculum.js';
import {
  buildPrintableExamHtml,
  escapeHtml,
  formatPtsEs,
  generateDuaDraftFromExam,
  getExamTotalCents,
  getExamTotalPoints,
  round2
} from './print-engine.js';

// =====================================================================
// 1. CONSTANTES DE AISLAMIENTO POR SLUG ('examenes')
// =====================================================================
const SLUG = 'examenes';
const SCHEMA_VERSION = 1;
const DEFAULT_AI_MODEL = 'gemini-3.8-flash';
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
  activeExamId: null,
  exams: [],
  config: { ...DEFAULT_CONFIG },
  privateAi: { apiKey: '', model: DEFAULT_AI_MODEL }
};

const ui = {
  activeView: 'constructor', // constructor | variantes | correccion | biblioteca
  printView: 'modelA',       // modelA | modelB | dua | key | specs
  keyScope: 'both',          // both | modelA | modelB
  showAllCe: false,
  corrMode: 'by_exercise',   // by_exercise | direct
  libSearch: '',
  libCourse: 'all',
  libSubject: 'all',
  libTerm: 'all',
  showKeyText: false,
  aiLoading: false,
  aiAbortController: null,
  aiDraftExam: null,
  regenExerciseId: null,
  regenDraft: null,
  typographyManual: false
};

let coreData = null;
let lastRemotePrivateAi = null;
let userExplicitlyClearedAiKey = false;
let pendingConfirmAction = null;

const $ = (id) => document.getElementById(id);

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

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
  setTimeout(() => el.remove(), 3600);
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

function getActiveExam() {
  return state.exams.find((e) => e.id === state.activeExamId) || state.exams[0] || null;
}

function createBlankExam(overrides = {}) {
  const course = overrides.course || '3º EP';
  const subject = overrides.subject || 'Lengua Castellana';
  const ceSample = getCeCatalog(subject, course).filter((c) => c.writtenCore).slice(0, 3).map((c) => c.code);
  const now = new Date().toISOString();
  return {
    id: uid('exam'),
    title: overrides.title || 'Nueva prueba escrita',
    course,
    subject,
    customSubject: '',
    term: overrides.term || 'T1',
    duration: 45,
    date: now.slice(0, 10),
    instructions: 'Lee despacio cada ejercicio antes de responder. Revisa tus respuestas al terminar.',
    selectedCes: ceSample,
    linkedCoreGroupId: '',
    typography: isLowerPrimary(course) ? 'imprenta' : 'imprenta',
    showPointsBox: true,
    modelB: {
      enabled: true,
      seed: Math.floor(100000 + Math.random() * 899999),
      shuffleQuestions: true,
      shuffleOptions: true
    },
    duaConfig: {
      instructions: '',
      supportNote: ''
    },
    exercises: [
      createDefaultExercise('multiple_choice', { block: 'Bloque A', ceCode: ceSample[0] || '', points: 3.5, grade: course }),
      createDefaultExercise('fill_blanks', { block: 'Bloque A', ceCode: ceSample[1] || '', points: 3.0, grade: course }),
      createDefaultExercise('short_answer', { block: 'Bloque B', ceCode: ceSample[2] || ceSample[0] || '', points: 3.5, grade: course })
    ],
    results: [],
    createdAt: now,
    updatedAt: now
  };
}

// =====================================================================
// 3. PERSISTENCIA SEGURA, SANITIZACIÓN Y _privateAi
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

function sanitizeConfigForSync(cfg) {
  return { darkMode: Boolean(cfg && cfg.darkMode) };
}

function normalizeExercise(raw, fallbackGrade) {
  const type = EXERCISE_TYPES[raw?.type] ? raw.type : 'short_answer';
  const base = createDefaultExercise(type, { grade: fallbackGrade });
  const pointsRaw = Number(raw?.points);
  const points = Number.isFinite(pointsRaw) && pointsRaw >= 0 ? round2(pointsRaw) : 1.0;

  const out = {
    ...base,
    ...raw,
    id: String(raw?.id || base.id),
    type,
    block: String(raw?.block || 'Bloque único').trim() || 'Bloque único',
    ceCode: String(raw?.ceCode || '').trim(),
    points,
    prompt: String(raw?.prompt ?? base.prompt),
    responseStyle: RESPONSE_STYLES.some((s) => s.id === raw?.responseStyle) ? raw.responseStyle : base.responseStyle,
    responseHeight: RESPONSE_HEIGHTS.some((h) => h.id === raw?.responseHeight) ? raw.responseHeight : base.responseHeight,
    answerKey: String(raw?.answerKey ?? ''),
    correctionGuide: String(raw?.correctionGuide ?? ''),
    dua: {
      prompt: String(raw?.dua?.prompt ?? ''),
      hint: String(raw?.dua?.hint ?? ''),
      showWordBank: raw?.dua?.showWordBank !== false
    }
  };

  if (type === 'multiple_choice') {
    out.items = Array.isArray(raw?.items) && raw.items.length
      ? raw.items.map((it) => {
          const opts = Array.isArray(it?.options) && it.options.length >= 2
            ? it.options.slice(0, 4).map((o) => String(o ?? ''))
            : ['Opción A', 'Opción B', 'Opción C'];
          return {
            id: String(it?.id || uid('mc')),
            question: String(it?.question ?? ''),
            options: opts,
            correctIndex: Math.max(0, Math.min(opts.length - 1, Number(it?.correctIndex) || 0))
          };
        })
      : base.items;
  } else if (type === 'true_false') {
    out.requireJustification = raw?.requireJustification !== false;
    out.items = Array.isArray(raw?.items) && raw.items.length
      ? raw.items.map((it) => ({
          id: String(it?.id || uid('tf')),
          statement: String(it?.statement ?? ''),
          isTrue: Boolean(it?.isTrue),
          justification: String(it?.justification ?? '')
        }))
      : base.items;
  } else if (type === 'fill_blanks') {
    out.showWordBank = raw?.showWordBank !== false;
    out.wordBank = Array.isArray(raw?.wordBank) ? raw.wordBank.map((w) => String(w ?? '').trim()).filter(Boolean) : base.wordBank;
    out.text = String(raw?.text ?? base.text);
    out.answers = Array.isArray(raw?.answers) ? raw.answers.map((w) => String(w ?? '').trim()).filter(Boolean) : base.answers;
  } else if (type === 'matching') {
    out.pairs = Array.isArray(raw?.pairs) && raw.pairs.length
      ? raw.pairs.map((p) => ({
          id: String(p?.id || uid('mp')),
          left: String(p?.left ?? ''),
          right: String(p?.right ?? '')
        }))
      : base.pairs;
  } else if (type === 'sequence') {
    out.items = Array.isArray(raw?.items) && raw.items.length
      ? raw.items.map((it, idx) => ({
          id: String(it?.id || uid('sq')),
          text: String(it?.text ?? ''),
          order: Number(it?.order) || idx + 1
        }))
      : base.items;
  } else if (type === 'reading_comp') {
    out.passage = String(raw?.passage ?? base.passage);
    out.subQuestions = Array.isArray(raw?.subQuestions) && raw.subQuestions.length
      ? raw.subQuestions.map((sq) => ({
          id: String(sq?.id || uid('rq')),
          level: ['literal', 'inferencial', 'critica'].includes(sq?.level) ? sq.level : 'literal',
          question: String(sq?.question ?? ''),
          answerKey: String(sq?.answerKey ?? '')
        }))
      : base.subQuestions;
  }

  return out;
}

function normalizeResultRow(r) {
  const code = String(r?.code || '').trim();
  if (!code) return null;
  const exScores = {};
  if (r?.exerciseScores && typeof r.exerciseScores === 'object') {
    Object.entries(r.exerciseScores).forEach(([k, v]) => {
      if (v === null || v === undefined || v === '') {
        exScores[k] = null;
      } else {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 0) exScores[k] = round2(n);
      }
    });
  }
  let directScore = null;
  if (r?.directScore !== null && r?.directScore !== undefined && r?.directScore !== '') {
    const n = Number(r.directScore);
    if (Number.isFinite(n)) directScore = Math.max(0, Math.min(10, round2(n)));
  }
  return {
    code,
    groupName: String(r?.groupName || '').trim(),
    mode: r?.mode === 'direct' ? 'direct' : 'by_exercise',
    exerciseScores: exScores,
    directScore,
    adaptedAccess: Boolean(r?.adaptedAccess),
    note: String(r?.note || '').trim().slice(0, 180)
  };
}

function normalizeExam(raw) {
  const course = GRADES.includes(raw?.course) ? raw.course : '3º EP';
  const subject = SUBJECTS.includes(raw?.subject) ? raw.subject : 'Lengua Castellana';
  const exercises = Array.isArray(raw?.exercises)
    ? raw.exercises.map((ex) => normalizeExercise(ex, course))
    : [];
  const results = Array.isArray(raw?.results)
    ? raw.results.map(normalizeResultRow).filter(Boolean)
    : [];
  return {
    id: String(raw?.id || uid('exam')),
    title: String(raw?.title || 'Prueba escrita').trim() || 'Prueba escrita',
    course,
    subject,
    customSubject: String(raw?.customSubject || '').trim(),
    term: ['T1', 'T2', 'T3'].includes(raw?.term) ? raw.term : 'T1',
    duration: [30, 45, 60].includes(Number(raw?.duration)) ? Number(raw.duration) : 45,
    date: String(raw?.date || new Date().toISOString().slice(0, 10)),
    instructions: String(raw?.instructions ?? ''),
    selectedCes: Array.isArray(raw?.selectedCes) ? Array.from(new Set(raw.selectedCes.map(String))) : [],
    linkedCoreGroupId: String(raw?.linkedCoreGroupId || ''),
    typography: ['imprenta', 'sans', 'dua'].includes(raw?.typography) ? raw.typography : 'imprenta',
    showPointsBox: raw?.showPointsBox !== false,
    modelB: {
      enabled: raw?.modelB?.enabled !== false,
      seed: Number(raw?.modelB?.seed) || 202631,
      shuffleQuestions: raw?.modelB?.shuffleQuestions !== false,
      shuffleOptions: raw?.modelB?.shuffleOptions !== false
    },
    duaConfig: {
      instructions: String(raw?.duaConfig?.instructions ?? ''),
      supportNote: String(raw?.duaConfig?.supportNote ?? '')
    },
    exercises,
    results,
    createdAt: raw?.createdAt || new Date().toISOString(),
    updatedAt: raw?.updatedAt || null
  };
}

function stripPrivateAiFromExam(exam) {
  const clean = deepClone(exam);
  delete clean._privateAi;
  delete clean.privateAi;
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
    activeExamId: state.activeExamId,
    exams: state.exams.map(stripPrivateAiFromExam)
  };
}

function buildSyncPayload() {
  return {
    ...buildDataPayload(),
    config: sanitizeConfigForSync(state.config)
  };
}

function saveState({ touchUpdatedAt = true, syncCloud = true } = {}) {
  if (touchUpdatedAt) {
    state.updatedAt = new Date().toISOString();
    const active = getActiveExam();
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

  if (savedData && Array.isArray(savedData.exams) && savedData.exams.length) {
    state.exams = savedData.exams.map(normalizeExam);
    state.activeExamId = state.exams.some((e) => e.id === savedData.activeExamId)
      ? savedData.activeExamId
      : state.exams[0].id;
    state.updatedAt = savedData.updatedAt || null;
  } else {
    const demo = buildDemoExam();
    state.exams = [demo];
    state.activeExamId = demo.id;
    state.updatedAt = null;
  }
  saveState({ touchUpdatedAt: false, syncCloud: false });
}

function applyRemoteData(remoteData) {
  if (!remoteData || typeof remoteData !== 'object') return;
  if (Array.isArray(remoteData.exams) && remoteData.exams.length) {
    state.exams = remoteData.exams.map(normalizeExam);
    state.activeExamId = state.exams.some((e) => e.id === remoteData.activeExamId)
      ? remoteData.activeExamId
      : state.exams[0].id;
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
  showToast('Datos sincronizados desde la nube.', 'info');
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
      if (remoteKey) {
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
    refreshCoreData(user ? user.uid : null);
  },
  onPermissionDenied: () => {
    showToast('Nube reservada al titular. Continuando en modo local aislado.', 'info');
  }
});

// =====================================================================
// 4. TEMA, SYNC STATUS Y NÚCLEO core_app (SOLO LECTURA)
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

function refreshCoreData(uidVal = null) {
  return fetchCoreDataForApp({ uid: uidVal })
    .then((data) => {
      coreData = data;
      populateCoreGroupSelect();
      renderGlobalDuaNotice();
      if (ui.activeView === 'correccion') renderCorrectionView();
      return data;
    })
    .catch(() => coreData);
}

function populateCoreGroupSelect() {
  const sel = $('ex-core-group');
  if (!sel) return;
  const active = getActiveExam();
  const groups = getActiveGroups(coreData || {});
  sel.innerHTML = '<option value="">Sin vincular</option>' + groups.map((g) => {
    const cnt = getStudentsByGroup(coreData, g.id, { includeInactive: false }).length;
    return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${cnt} códigos)</option>`;
  }).join('');
  sel.value = active && groups.some((g) => g.id === active.linkedCoreGroupId) ? active.linkedCoreGroupId : '';
}

function computeDuaGroupReminder(exam) {
  if (!exam || !exam.linkedCoreGroupId || !coreData) return null;
  const students = getStudentsByGroup(coreData, exam.linkedCoreGroupId, { includeInactive: false });
  const group = getActiveGroups(coreData).find((g) => g.id === exam.linkedCoreGroupId);
  if (!students.length) return null;

  let count = 0;
  let lecturaCount = 0;
  let visualCount = 0;
  let timeCount = 0;
  students.forEach((st) => {
    const tags = Array.isArray(st.supportTags) ? st.supportTags : [];
    const hasDua = tags.some((t) => DUA_SUPPORT_TAG_IDS.includes(t));
    if (hasDua) count += 1;
    if (tags.includes('lectura_adaptada')) lecturaCount += 1;
    if (tags.includes('apoyo_visual')) visualCount += 1;
    if (tags.includes('tiempo_extra')) timeCount += 1;
  });
  if (!count) return null;

  const details = [];
  if (lecturaCount) details.push(`${lecturaCount} lectura adaptada`);
  if (visualCount) details.push(`${visualCount} apoyo visual`);
  if (timeCount) details.push(`${timeCount} tiempo flexible`);
  const detailText = details.length ? ` (${details.join(' · ')})` : '';
  return `Grupo ${group ? group.name : ''}: ${count} ${count === 1 ? 'código' : 'códigos'} con apoyos${detailText} → valorar ${count} ${count === 1 ? 'copia DUA' : 'copias DUA'}.`;
}

function renderGlobalDuaNotice() {
  const box = $('global-dua-notice');
  if (!box) return;
  const exam = getActiveExam();
  const msg = computeDuaGroupReminder(exam);
  if (!msg) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.className = 'sd-dua-notice no-print flex-wrap justify-between items-center';
  box.innerHTML = `
    <span>🧩 ${escapeHtml(msg)}</span>
    <button type="button" id="btn-jump-dua" class="px-2.5 py-1 rounded-lg border border-violet-400/50 bg-white/80 dark:bg-zinc-900/60 text-[11px] font-bold hover:bg-white">Ver versión DUA →</button>
  `;
  box.querySelector('#btn-jump-dua')?.addEventListener('click', () => {
    ui.activeView = 'variantes';
    ui.printView = 'dua';
    renderAll();
  });
}

function openExamCoreSync() {
  const exam = getActiveExam();
  if (!exam) return;
  openCoreSyncPreviewModal({
    appTitle: 'Exámenes',
    coreData,
    showAdaptOption: true,
    adaptOptionLabel: 'Marcar casilla «Medida de acceso» para códigos con etiquetas DUA/apoyo (sin pisar marcas manuales)',
    adaptOptionDefault: true,
    computePreview(selectedGroups) {
      const lines = [];
      selectedGroups.forEach((g) => {
        const list = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        const existing = new Set((exam.results || []).map((r) => r.code.toLowerCase()));
        const toAdd = list.filter((st) => !existing.has(st.code.toLowerCase())).length;
        lines.push(`«${g.name}»: +${toAdd} código(s) nuevo(s) en la hoja de corrección.`);
      });
      return { lines };
    },
    onConfirm(selectedGroups, opts) {
      if (!Array.isArray(exam.results)) exam.results = [];
      const existing = new Set(exam.results.map((r) => r.code.toLowerCase()));
      let added = 0;
      selectedGroups.forEach((g) => {
        if (!exam.linkedCoreGroupId) exam.linkedCoreGroupId = g.id;
        getStudentsByGroup(coreData, g.id, { includeInactive: false }).forEach((st) => {
          if (existing.has(st.code.toLowerCase())) return;
          const hasSupport = Array.isArray(st.supportTags) && st.supportTags.some((t) => DUA_SUPPORT_TAG_IDS.includes(t));
          exam.results.push({
            code: st.code,
            groupName: g.name,
            mode: 'by_exercise',
            exerciseScores: {},
            directScore: null,
            adaptedAccess: Boolean(opts.syncAdaptedAccess && hasSupport),
            note: ''
          });
          existing.add(st.code.toLowerCase());
          added += 1;
        });
      });
      exam.results.sort((a, b) => a.code.localeCompare(b.code, 'es', { numeric: true }));
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      showToast(`Sincronizado: +${added} código(s) anónimo(s).`);
    }
  });
}

// =====================================================================
// 5. CONTROL ESTRICTO DE PUNTUACIÓN (10,00 PUNTOS EN PASOS DE 0,25)
// =====================================================================
function distributePointsEqually(exam) {
  const list = Array.isArray(exam?.exercises) ? exam.exercises : [];
  if (!list.length) return;
  const totalUnits = 40; // 10,00 / 0,25 = 40 cuartos de punto exactos
  const baseUnits = Math.floor(totalUnits / list.length);
  const remainder = totalUnits - baseUnits * list.length;
  list.forEach((ex, idx) => {
    const units = baseUnits + (idx < remainder ? 1 : 0);
    ex.points = round2(units * 0.25);
  });
}

function renderPointsStatus() {
  const exam = getActiveExam();
  if (!exam) return;
  const cents = getExamTotalCents(exam);
  const total = round2(cents / 100);
  const isExact = cents === 1000;
  const diff = round2((1000 - cents) / 100);

  const bar = $('points-control-bar');
  const numEl = $('points-total-num');
  const txtEl = $('points-status-text');
  const topPill = $('topbar-total-pill');
  const navBadge = $('nav-badge-points');

  if (numEl) numEl.textContent = formatPtsEs(total);
  if (bar) {
    bar.className = 'rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 transition-colors ' + (
      isExact
        ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
        : 'bg-amber-50/90 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200'
    );
  }
  if (txtEl) {
    txtEl.textContent = isExact
      ? '✓ Suma exacta: el examen está listo para imprimir y corregir sobre 10,0.'
      : diff > 0
        ? `⚠ Faltan ${formatPtsEs(diff)} pts para llegar a 10,00.`
        : `⚠ Sobran ${formatPtsEs(Math.abs(diff))} pts por encima de 10,00.`;
  }
  if (topPill) {
    topPill.textContent = `${formatPtsEs(total)} / 10 pts`;
    topPill.className = 'hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap shrink-0 tabular-nums ' + (
      isExact
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
        : 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40'
    );
  }
  if (navBadge) {
    navBadge.textContent = formatPtsEs(total);
    navBadge.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full tabular-nums ' + (
      isExact
        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
        : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
    );
  }
}

// =====================================================================
// 6. CÁLCULO DE NOTAS Y ESTADÍSTICAS (null ≠ 0)
// =====================================================================
function computeStudentScore10(exam, row) {
  if (!row) return null;
  if (row.mode === 'direct') {
    if (row.directScore === null || row.directScore === undefined || row.directScore === '') return null;
    const n = Number(row.directScore);
    return Number.isFinite(n) ? round2(Math.max(0, Math.min(10, n))) : null;
  }
  const exList = Array.isArray(exam?.exercises) ? exam.exercises : [];
  const scores = row.exerciseScores || {};
  let hasAny = false;
  let sum = 0;
  exList.forEach((ex) => {
    const v = scores[ex.id];
    if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) {
      hasAny = true;
      sum += Number(v);
    }
  });
  if (!hasAny) return null;
  const maxTotal = getExamTotalPoints(exam);
  if (maxTotal > 0 && Math.abs(maxTotal - 10) > 0.01) {
    return round2(Math.max(0, Math.min(10, (sum / maxTotal) * 10)));
  }
  return round2(Math.max(0, Math.min(10, sum)));
}

// =====================================================================
// 7. RENDERIZADO: NAVEGACIÓN, CABECERA Y CONSTRUCTOR
// =====================================================================
function renderNavigation() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const v = btn.getAttribute('data-view');
    const active = v === ui.activeView;
    btn.className = 'nav-btn w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ' + (
      active
        ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-800 dark:text-rose-200 border border-rose-200/80 dark:border-rose-500/30'
        : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800/80 border border-transparent'
    );
  });

  ['constructor', 'variantes', 'correccion', 'biblioteca'].forEach((v) => {
    $(`view-${v}`)?.classList.toggle('hidden', ui.activeView !== v);
  });

  const exam = getActiveExam();
  if (exam) {
    const subj = exam.subject === 'Otra' ? (exam.customSubject || 'Otra área') : exam.subject;
    $('topbar-title').textContent = exam.title || 'Sin título';
    $('topbar-subtitle').textContent = `${exam.course} · ${subj} · ${exam.term} · ${exam.duration} min`;
    const graded = (exam.results || []).filter((r) => computeStudentScore10(exam, r) !== null).length;
    const badgeG = $('nav-badge-graded');
    if (badgeG) {
      badgeG.textContent = String(graded);
      badgeG.classList.toggle('hidden', graded === 0);
      badgeG.className = `${graded === 0 ? 'hidden' : ''} text-[10px] font-bold px-2 py-0.5 rounded-full tabular-nums bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300`;
    }
  }
  const badgeLib = $('nav-badge-library');
  if (badgeLib) {
    badgeLib.textContent = String(state.exams.length);
    badgeLib.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full tabular-nums bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300';
  }

  // Lista rápida del sidebar
  const sideList = $('sidebar-exams-list');
  if (sideList) {
    sideList.innerHTML = state.exams.slice(0, 5).map((ex) => {
      const isAct = ex.id === state.activeExamId;
      return `
        <button type="button" data-sidebar-exam="${escapeHtml(ex.id)}" class="w-full text-left px-3 py-2 rounded-xl border text-xs transition-colors ${isAct
          ? 'bg-rose-50/90 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/30 text-rose-900 dark:text-rose-200 font-bold'
          : 'bg-transparent border-transparent hover:bg-slate-100 dark:hover:bg-zinc-800/70 text-slate-600 dark:text-zinc-300'}">
          <div class="truncate">${escapeHtml(ex.title)}</div>
          <div class="text-[10px] opacity-70 truncate">${escapeHtml(ex.course)} · ${escapeHtml(ex.term)} · ${formatPtsEs(getExamTotalPoints(ex))} pts</div>
        </button>
      `;
    }).join('');
  }
}

function renderCeSelector() {
  const exam = getActiveExam();
  if (!exam) return;
  const cycle = getCycleForGrade(exam.course);
  $('ce-cycle-label').textContent = cycle;
  const box = $('ce-chips-container');
  const catalog = getCeCatalog(exam.subject, exam.course);
  if (!catalog.length) {
    box.innerHTML = '<span class="text-xs text-slate-400 dark:text-zinc-500">Área personalizada: puedes escribir el referente CE directamente en cada ejercicio.</span>';
    return;
  }
  const filtered = ui.showAllCe ? catalog : catalog.filter((c) => c.writtenCore || exam.selectedCes.includes(c.code));
  box.innerHTML = filtered.map((c) => {
    const sel = exam.selectedCes.includes(c.code);
    return `<button type="button" data-toggle-ce="${escapeHtml(c.code)}" class="ex-ce-chip ${sel ? 'is-selected' : ''}" title="${escapeHtml(c.label)}">
      <strong>${escapeHtml(c.code)}</strong>
      <span class="hidden sm:inline font-normal opacity-80 truncate max-w-[200px]">${escapeHtml(c.label)}</span>
    </button>`;
  }).join('');
}

function renderAddExerciseButtons() {
  const wrap = $('add-exercise-buttons');
  if (!wrap) return;
  wrap.innerHTML = Object.values(EXERCISE_TYPES).map((t) => `
    <button type="button" data-add-ex="${escapeHtml(t.id)}" title="${escapeHtml(t.description)}" class="px-2.5 py-1.5 rounded-xl border text-xs font-semibold bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 hover:border-rose-400 hover:text-rose-700 dark:hover:text-rose-300 transition-colors">
      + ${escapeHtml(t.label)}
    </button>
  `).join('');
}

function renderExerciseBodyEditor(ex, exam) {
  const inputCls = 'w-full px-2.5 py-1.5 rounded-lg border text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800';
  switch (ex.type) {
    case 'multiple_choice': {
      const items = Array.isArray(ex.items) ? ex.items : [];
      return `
        <div class="space-y-2.5">
          ${items.map((it, qi) => `
            <div class="p-3 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 space-y-2">
              <div class="flex items-center gap-2">
                <span class="text-[11px] font-bold text-slate-500">P${qi + 1}</span>
                <input type="text" data-mc-q="${qi}" value="${escapeHtml(it.question)}" placeholder="Enunciado de la pregunta" class="${inputCls} flex-1 font-semibold" />
                <button type="button" data-mc-del="${qi}" class="text-[11px] font-semibold text-rose-600 hover:underline shrink-0">Quitar</button>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-5">
                ${(it.options || []).map((opt, oi) => `
                  <div class="flex items-center gap-1.5">
                    <input type="radio" name="mc_cor_${escapeHtml(ex.id)}_${qi}" data-mc-correct="${qi}:${oi}" ${Number(it.correctIndex) === oi ? 'checked' : ''} class="accent-emerald-600" title="Marcar como respuesta correcta" />
                    <input type="text" data-mc-opt="${qi}:${oi}" value="${escapeHtml(opt)}" class="${inputCls} flex-1" placeholder="Opción ${oi + 1}" />
                  </div>
                `).join('')}
              </div>
              <div class="flex flex-wrap items-center gap-2 pl-5 text-[11px]">
                ${(it.options || []).length < 4 ? `<button type="button" data-mc-add-opt="${qi}" class="text-rose-700 dark:text-rose-400 font-semibold hover:underline">+ 4ª opción</button>` : ''}
                ${(it.options || []).length > 3 ? `<button type="button" data-mc-rem-opt="${qi}" class="text-slate-500 font-semibold hover:underline">− Quitar 4ª opción</button>` : ''}
                <span class="text-slate-400 ml-auto">Marca el círculo de la correcta</span>
              </div>
            </div>
          `).join('')}
          <button type="button" data-mc-add-q="1" class="px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 text-xs font-semibold hover:border-rose-400">+ Añadir pregunta de test</button>
        </div>
      `;
    }
    case 'true_false': {
      const items = Array.isArray(ex.items) ? ex.items : [];
      return `
        <div class="space-y-2">
          <label class="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input type="checkbox" data-tf-just-toggle="1" ${ex.requireJustification !== false ? 'checked' : ''} class="accent-rose-700" />
            <span>Pedir «justifica si es falsa» en la hoja impresa</span>
          </label>
          ${items.map((it, qi) => `
            <div class="p-2.5 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 space-y-1.5">
              <div class="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <input type="text" data-tf-stmt="${qi}" value="${escapeHtml(it.statement)}" placeholder="Afirmación..." class="${inputCls} flex-1" />
                <select data-tf-val="${qi}" class="px-2 py-1.5 rounded-lg border text-xs font-bold bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800">
                  <option value="true" ${it.isTrue ? 'selected' : ''}>V (Verdadero)</option>
                  <option value="false" ${!it.isTrue ? 'selected' : ''}>F (Falso)</option>
                </select>
                <button type="button" data-tf-del="${qi}" class="text-[11px] font-semibold text-rose-600 hover:underline">Quitar</button>
              </div>
              ${!it.isTrue ? `<input type="text" data-tf-just="${qi}" value="${escapeHtml(it.justification || '')}" placeholder="Justificación esperada (solo para el solucionario docente)" class="${inputCls}" />` : ''}
            </div>
          `).join('')}
          <button type="button" data-tf-add="1" class="px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 text-xs font-semibold hover:border-rose-400">+ Añadir afirmación</button>
        </div>
      `;
    }
    case 'fill_blanks':
      return `
        <div class="space-y-2.5 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label class="inline-flex items-center gap-2 font-semibold cursor-pointer">
              <input type="checkbox" data-fb-show-bank="1" ${ex.showWordBank !== false ? 'checked' : ''} class="accent-rose-700" />
              <span>Mostrar banco de palabras al alumnado</span>
            </label>
            <span class="text-[11px] text-slate-400">Usa <code>___</code> para cada hueco</span>
          </div>
          <textarea data-fb-text="1" rows="3" class="${inputCls}" placeholder="Texto con huecos ___ ...">${escapeHtml(ex.text || '')}</textarea>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[11px] font-semibold text-slate-500 mb-1">Banco de palabras (separadas por comas)</label>
              <input type="text" data-fb-bank="1" value="${escapeHtml((ex.wordBank || []).join(', '))}" class="${inputCls}" placeholder="ej. lluvia, avisar, verde" />
            </div>
            <div>
              <label class="block text-[11px] font-semibold text-slate-500 mb-1">Respuestas en orden (para solucionario)</label>
              <input type="text" data-fb-answers="1" value="${escapeHtml((ex.answers || []).join(', '))}" class="${inputCls}" placeholder="ej. lluvia, avisar, verde" />
            </div>
          </div>
        </div>
      `;
    case 'matching': {
      const pairs = Array.isArray(ex.pairs) ? ex.pairs : [];
      return `
        <div class="space-y-2">
          <div class="text-[11px] text-slate-400">En la hoja impresa la columna B se desordena automáticamente y de forma distinta en Modelo A y Modelo B.</div>
          ${pairs.map((p, i) => `
            <div class="flex items-center gap-2">
              <span class="text-[11px] font-bold w-5">${i + 1}.</span>
              <input type="text" data-mp-left="${i}" value="${escapeHtml(p.left)}" placeholder="Columna A" class="${inputCls} flex-1" />
              <span class="text-slate-400">↔</span>
              <input type="text" data-mp-right="${i}" value="${escapeHtml(p.right)}" placeholder="Pareja en B" class="${inputCls} flex-1" />
              <button type="button" data-mp-del="${i}" class="text-[11px] font-semibold text-rose-600 hover:underline">Quitar</button>
            </div>
          `).join('')}
          <button type="button" data-mp-add="1" class="px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 text-xs font-semibold hover:border-rose-400">+ Añadir pareja</button>
        </div>
      `;
    }
    case 'sequence': {
      const items = Array.isArray(ex.items) ? ex.items.slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)) : [];
      return `
        <div class="space-y-2">
          <div class="text-[11px] text-slate-400">Escribe los elementos en el <strong>orden correcto</strong> (1 → último). Al imprimir se desordenan automáticamente.</div>
          ${items.map((it, i) => `
            <div class="flex items-center gap-2">
              <span class="text-[11px] font-bold w-5">${i + 1}.</span>
              <input type="text" data-sq-text="${i}" value="${escapeHtml(it.text)}" placeholder="Paso o hecho..." class="${inputCls} flex-1" />
              <button type="button" data-sq-del="${i}" class="text-[11px] font-semibold text-rose-600 hover:underline">Quitar</button>
            </div>
          `).join('')}
          <button type="button" data-sq-add="1" class="px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 text-xs font-semibold hover:border-rose-400">+ Añadir elemento</button>
        </div>
      `;
    }
    case 'reading_comp': {
      const subQs = Array.isArray(ex.subQuestions) ? ex.subQuestions : [];
      return `
        <div class="space-y-2.5 text-xs">
          <div>
            <label class="block text-[11px] font-semibold text-slate-500 mb-1">Texto breve de lectura (sin material con copyright)</label>
            <textarea data-rc-passage="1" rows="4" class="${inputCls}" placeholder="Escribe un texto breve...">${escapeHtml(ex.passage || '')}</textarea>
          </div>
          <div class="space-y-2">
            ${subQs.map((sq, i) => `
              <div class="p-2.5 rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 space-y-1.5">
                <div class="flex flex-wrap items-center gap-2">
                  <select data-rc-lvl="${i}" class="px-2 py-1 rounded-lg border text-[11px] font-bold bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800">
                    <option value="literal" ${sq.level === 'literal' ? 'selected' : ''}>Literal</option>
                    <option value="inferencial" ${sq.level === 'inferencial' ? 'selected' : ''}>Inferencial</option>
                    <option value="critica" ${sq.level === 'critica' ? 'selected' : ''}>Crítica</option>
                  </select>
                  <input type="text" data-rc-q="${i}" value="${escapeHtml(sq.question)}" placeholder="Pregunta..." class="${inputCls} flex-1 min-w-[180px]" />
                  <button type="button" data-rc-del="${i}" class="text-[11px] font-semibold text-rose-600 hover:underline">Quitar</button>
                </div>
                <input type="text" data-rc-key="${i}" value="${escapeHtml(sq.answerKey || '')}" placeholder="Clave docente (solo en solucionario)" class="${inputCls}" />
              </div>
            `).join('')}
          </div>
          <button type="button" data-rc-add="1" class="px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 text-xs font-semibold hover:border-rose-400">+ Añadir pregunta</button>
        </div>
      `;
    }
    default:
      return `
        <div class="text-xs">
          <label class="block text-[11px] font-semibold text-slate-500 mb-1">Respuesta modelo (solo solucionario docente)</label>
          <textarea data-ex-field="answerKey" rows="2" class="${inputCls}" placeholder="Ideas clave o respuesta esperada...">${escapeHtml(ex.answerKey || '')}</textarea>
        </div>
      `;
  }
}

function renderExercisesList() {
  const exam = getActiveExam();
  const listEl = $('exercises-list');
  if (!exam || !listEl) return;

  if (!exam.exercises.length) {
    listEl.innerHTML = `<div class="rounded-2xl border border-dashed border-slate-300 dark:border-zinc-700 p-8 text-center text-sm text-slate-500 dark:text-zinc-400">Este examen aún no tiene ejercicios. Añade uno desde la barra superior o usa el <strong>Copiloto IA</strong>.</div>`;
    return;
  }

  const ceOptions = Array.from(new Set([...(exam.selectedCes || []), ...getCeCatalog(exam.subject, exam.course).filter((c) => c.writtenCore).map((c) => c.code)]));

  listEl.innerHTML = exam.exercises.map((ex, idx) => {
    const tMeta = EXERCISE_TYPES[ex.type] || { label: ex.type, shortLabel: ex.type };
    const usesSpace = ['short_answer', 'brief_essay', 'reading_comp'].includes(ex.type);
    return `
      <article data-ex-card="${escapeHtml(ex.id)}" class="rounded-2xl border p-4 sm:p-5 bg-white dark:bg-zinc-900 border-slate-200/80 dark:border-zinc-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70 dark:border-zinc-800/80">
          <div class="flex flex-wrap items-center gap-2">
            <span class="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-rose-700 text-white text-xs font-extrabold tabular-nums">${idx + 1}</span>
            <span class="text-xs font-bold">${escapeHtml(tMeta.label)}</span>
            ${ex.ceCode ? `<span class="ex-ce-pill">CE ${escapeHtml(ex.ceCode)}</span>` : ''}
          </div>
          <div class="flex flex-wrap items-center gap-1">
            <button type="button" data-ex-move="up" ${idx === 0 ? 'disabled' : ''} class="px-2 py-1 rounded-lg border text-xs disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-zinc-800" title="Subir">↑</button>
            <button type="button" data-ex-move="down" ${idx === exam.exercises.length - 1 ? 'disabled' : ''} class="px-2 py-1 rounded-lg border text-xs disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-zinc-800" title="Bajar">↓</button>
            <button type="button" data-ex-dup="1" class="px-2 py-1 rounded-lg border text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-zinc-800">Duplicar</button>
            <button type="button" data-ex-regen="1" class="px-2 py-1 rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] font-bold hover:bg-rose-100">✨ Regenerar</button>
            <button type="button" data-ex-del="1" class="px-2 py-1 rounded-lg border border-transparent text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-[11px] font-semibold">Borrar</button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div class="sm:col-span-2">
            <label class="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">Bloque / sección</label>
            <input type="text" data-ex-field="block" value="${escapeHtml(ex.block)}" placeholder="Ej. Bloque A · Comprensión" class="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
          </div>
          <div>
            <label class="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">Referente CE</label>
            <select data-ex-field="ceCode" class="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800">
              <option value="">Sin CE</option>
              ${ceOptions.map((c) => `<option value="${escapeHtml(c)}" ${ex.ceCode === c ? 'selected' : ''}>CE ${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">Puntos (pasos de 0,25)</label>
            <input type="number" step="0.25" min="0" max="10" data-ex-field="points" value="${Number(ex.points)}" class="w-full px-2.5 py-1.5 rounded-lg border font-bold tabular-nums bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
          </div>
        </div>

        <div>
          <label class="block text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mb-1">Enunciado del ejercicio</label>
          <textarea data-ex-field="prompt" rows="2" class="w-full px-3 py-2 rounded-xl border text-xs sm:text-sm bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800">${escapeHtml(ex.prompt)}</textarea>
        </div>

        ${renderExerciseBodyEditor(ex, exam)}

        <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200/70 dark:border-zinc-800/80 text-xs">
          ${usesSpace ? `
            <div>
              <label class="block text-[11px] font-semibold text-slate-500 mb-1">Estilo espacio de respuesta</label>
              <select data-ex-field="responseStyle" class="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800">
                ${RESPONSE_STYLES.map((s) => `<option value="${s.id}" ${ex.responseStyle === s.id ? 'selected' : ''}>${s.label}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-semibold text-slate-500 mb-1">Altura del espacio</label>
              <select data-ex-field="responseHeight" class="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800">
                ${RESPONSE_HEIGHTS.map((h) => `<option value="${h.id}" ${ex.responseHeight === h.id ? 'selected' : ''}>${h.label}</option>`).join('')}
              </select>
            </div>
          ` : ''}
          <div class="${usesSpace ? '' : 'md:col-span-3'}">
            <label class="block text-[11px] font-semibold text-slate-500 mb-1">Criterio de corrección parcial (solucionario)</label>
            <input type="text" data-ex-field="correctionGuide" value="${escapeHtml(ex.correctionGuide || '')}" placeholder="Ej. 0,50 pts por cada acierto..." class="w-full px-2.5 py-1.5 rounded-lg border bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function renderConstructorView() {
  const exam = getActiveExam();
  if (!exam) return;

  const courseSel = $('ex-course');
  if (courseSel && !courseSel.options.length) {
    courseSel.innerHTML = GRADES.map((g) => `<option value="${g}">${g} (${getCycleForGrade(g)})</option>`).join('');
  }
  const subjSel = $('ex-subject');
  if (subjSel && !subjSel.options.length) {
    subjSel.innerHTML = SUBJECTS.map((s) => `<option value="${s}">${s}</option>`).join('');
  }

  $('ex-title').value = exam.title || '';
  $('ex-course').value = exam.course;
  $('ex-subject').value = exam.subject;
  $('ex-custom-subject').value = exam.customSubject || '';
  $('ex-custom-subject-wrap').classList.toggle('hidden', exam.subject !== 'Otra');
  $('ex-term').value = exam.term;
  $('ex-duration').value = String(exam.duration);
  $('ex-date').value = exam.date || '';
  $('ex-instructions').value = exam.instructions || '';
  populateCoreGroupSelect();
  renderCeSelector();
  renderPointsStatus();
  renderAddExerciseButtons();
  renderExercisesList();
}

// =====================================================================
// 8. RENDERIZADO: VARIANTES E IMPRESIÓN A4 B/N
// =====================================================================
function syncPrintRoot() {
  const exam = getActiveExam();
  if (!exam) return;
  const html = buildPrintableExamHtml(exam, {
    view: ui.printView,
    typography: exam.typography || 'imprenta',
    showPointsBox: exam.showPointsBox !== false,
    keyScope: ui.keyScope
  });
  const preview = $('exam-preview-sheet');
  const printRoot = $('print-exam-root');
  if (preview && ui.activeView === 'variantes') preview.innerHTML = html;
  if (printRoot) printRoot.innerHTML = html;
}

function renderVariantesView() {
  const exam = getActiveExam();
  if (!exam) return;

  document.querySelectorAll('.pv-tab-btn').forEach((btn) => {
    const v = btn.getAttribute('data-print-view');
    const act = v === ui.printView;
    btn.className = 'pv-tab-btn px-3 py-1.5 rounded-lg text-xs font-bold transition-all ' + (
      act
        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
        : 'text-slate-600 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-zinc-800'
    );
  });

  $('pv-typography').value = ui.printView === 'dua' ? 'dua' : (exam.typography || 'imprenta');
  $('pv-typography').disabled = ui.printView === 'dua' || ui.printView === 'specs';
  $('pv-show-points-box').checked = exam.showPointsBox !== false;
  $('pv-key-scope-wrap').classList.toggle('hidden', ui.printView !== 'key');
  $('pv-key-scope').value = ui.keyScope;
  $('pv-panel-modelB').classList.toggle('hidden', ui.printView !== 'modelB');
  $('pv-panel-dua').classList.toggle('hidden', ui.printView !== 'dua');

  $('mb-shuffle-q').checked = exam.modelB?.shuffleQuestions !== false;
  $('mb-shuffle-opt').checked = exam.modelB?.shuffleOptions !== false;
  $('mb-seed-label').textContent = String(exam.modelB?.seed || 202631);

  $('dua-instructions').value = exam.duaConfig?.instructions || '';
  $('dua-support-note').value = exam.duaConfig?.supportNote || '';

  const duaEditor = $('dua-exercises-editor');
  if (duaEditor) {
    duaEditor.innerHTML = exam.exercises.map((ex, i) => `
      <div class="p-2.5 rounded-lg border border-violet-200/70 dark:border-violet-500/20 space-y-1.5">
        <div class="font-bold">Ejercicio ${i + 1} (${escapeHtml(EXERCISE_TYPES[ex.type]?.shortLabel || ex.type)})</div>
        <textarea data-dua-ex-prompt="${escapeHtml(ex.id)}" rows="2" placeholder="Enunciado adaptado en pasos numerados..." class="w-full px-2 py-1.5 rounded border text-xs bg-white dark:bg-zinc-950 border-violet-200 dark:border-violet-500/30">${escapeHtml(ex.dua?.prompt || '')}</textarea>
        <input type="text" data-dua-ex-hint="${escapeHtml(ex.id)}" value="${escapeHtml(ex.dua?.hint || '')}" placeholder="Pista breve de apoyo..." class="w-full px-2 py-1.5 rounded border text-xs bg-white dark:bg-zinc-950 border-violet-200 dark:border-violet-500/30" />
      </div>
    `).join('');
  }

  syncPrintRoot();
}

// =====================================================================
// 9. RENDERIZADO: CORRECCIÓN, ESTADÍSTICAS Y CSV PARA medias/
// =====================================================================
function renderCorrectionView() {
  const exam = getActiveExam();
  if (!exam) return;
  if (!Array.isArray(exam.results)) exam.results = [];

  document.querySelectorAll('.corr-mode-btn').forEach((btn) => {
    const m = btn.getAttribute('data-corr-mode');
    const act = m === ui.corrMode;
    btn.className = 'corr-mode-btn px-3 py-1.5 rounded-lg font-bold transition-all ' + (
      act
        ? 'bg-rose-700 text-white shadow-sm'
        : 'text-slate-600 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-zinc-800'
    );
  });

  // Calcular estadísticas null-safe
  const totalStudents = exam.results.length;
  const validScores = [];
  const dist = { IN: 0, SU: 0, BI: 0, NT: 0, SB: 0 };
  exam.results.forEach((row) => {
    const sc = computeStudentScore10(exam, row);
    if (sc !== null) {
      validScores.push(sc);
      const band = getOfficialGrade(sc).code;
      if (dist[band] !== undefined) dist[band] += 1;
    }
  });
  const avg = validScores.length ? round2(validScores.reduce((a, b) => a + b, 0) / validScores.length) : null;
  const pctGraded = totalStudents > 0 ? Math.round((validScores.length / totalStudents) * 100) : 0;
  const passed = validScores.filter((s) => s >= 5).length;

  $('corr-kpis').innerHTML = `
    <div class="rounded-2xl border p-3.5 bg-white dark:bg-zinc-900 border-slate-200/80 dark:border-zinc-800">
      <div class="text-[11px] font-bold uppercase text-slate-500 dark:text-zinc-400">Media del grupo</div>
      <div class="text-2xl font-black tabular-nums mt-0.5">${avg !== null ? formatPtsEs(avg) : '—'}</div>
      <div class="text-[11px] text-slate-500 dark:text-zinc-400">${avg !== null ? escapeHtml(getOfficialGrade(avg).label) : 'Sin notas aún'}</div>
    </div>
    <div class="rounded-2xl border p-3.5 bg-white dark:bg-zinc-900 border-slate-200/80 dark:border-zinc-800">
      <div class="text-[11px] font-bold uppercase text-slate-500 dark:text-zinc-400">% Evaluado</div>
      <div class="text-2xl font-black tabular-nums mt-0.5">${pctGraded}%</div>
      <div class="text-[11px] text-slate-500 dark:text-zinc-400">${validScores.length} / ${totalStudents} códigos</div>
    </div>
    <div class="rounded-2xl border p-3.5 bg-white dark:bg-zinc-900 border-slate-200/80 dark:border-zinc-800">
      <div class="text-[11px] font-bold uppercase text-slate-500 dark:text-zinc-400">Aprobados (≥5)</div>
      <div class="text-2xl font-black tabular-nums mt-0.5">${validScores.length ? `${passed} (${Math.round((passed / validScores.length) * 100)}%)` : '—'}</div>
      <div class="text-[11px] text-slate-500 dark:text-zinc-400">Sobre alumnado evaluado</div>
    </div>
    <div class="rounded-2xl border p-3.5 bg-white dark:bg-zinc-900 border-slate-200/80 dark:border-zinc-800">
      <div class="text-[11px] font-bold uppercase text-slate-500 dark:text-zinc-400">Art. 22.2</div>
      <div class="flex flex-wrap gap-1 mt-1.5 text-[10px] font-bold">
        ${['IN', 'SU', 'BI', 'NT', 'SB'].map((k) => `<span class="px-1.5 py-0.5 rounded border border-slate-200 dark:border-zinc-700">${k}: ${dist[k]}</span>`).join('')}
      </div>
    </div>
  `;

  const table = $('corr-table');
  const isDirect = ui.corrMode === 'direct';
  const headCols = isDirect
    ? `<th class="p-2 text-center w-28">Nota (0–10)</th>`
    : exam.exercises.map((ex, i) => `<th class="p-2 text-center w-20" title="${escapeHtml(ex.prompt)}">Ej.${i + 1}<div class="text-[10px] font-normal text-slate-400">/${formatPtsEs(ex.points)}</div></th>`).join('');

  const rowsHtml = exam.results.length
    ? exam.results.map((row, ri) => {
        const effectiveScore = computeStudentScore10(exam, row);
        const grade = getOfficialGrade(effectiveScore);
        const supportTags = coreData ? getStudentSupportTags(coreData, row.code, row.groupName || exam.course) : [];
        const chipsHtml = renderSupportChipsHtml(supportTags, { compact: true });
        const cells = isDirect
          ? `<td class="p-2 text-center"><input type="number" step="0.25" min="0" max="10" data-corr-direct="${ri}" value="${row.mode === 'direct' && row.directScore !== null ? row.directScore : (effectiveScore !== null ? effectiveScore : '')}" placeholder="—" class="w-20 px-2 py-1 rounded-lg border text-center font-bold tabular-nums bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" /></td>`
          : exam.exercises.map((ex) => {
              const v = row.exerciseScores ? row.exerciseScores[ex.id] : null;
              return `<td class="p-2 text-center"><input type="number" step="0.25" min="0" max="${Number(ex.points)}" data-corr-ex="${ri}:${escapeHtml(ex.id)}" value="${v !== null && v !== undefined ? v : ''}" placeholder="—" class="w-16 px-1.5 py-1 rounded-lg border text-center tabular-nums bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" /></td>`;
            }).join('');

        return `
          <tr class="border-t border-slate-200/80 dark:border-zinc-800">
            <td class="p-2 font-bold whitespace-nowrap">
              <div>${escapeHtml(row.code)}</div>
              ${chipsHtml ? `<div class="mt-0.5">${chipsHtml}</div>` : ''}
            </td>
            ${cells}
            <td class="p-2 text-center font-black tabular-nums whitespace-nowrap">${effectiveScore !== null ? formatPtsEs(effectiveScore) : '—'}</td>
            <td class="p-2 text-center whitespace-nowrap"><span class="inline-block px-2 py-0.5 rounded-md border text-[10px] font-bold ${grade.cls}">${escapeHtml(grade.shortLabel)}</span></td>
            <td class="p-2 text-center"><input type="checkbox" data-corr-adapt="${ri}" ${row.adaptedAccess ? 'checked' : ''} class="accent-violet-700" title="Medidas de acceso Arts. 14–16" /></td>
            <td class="p-2"><input type="text" data-corr-note="${ri}" value="${escapeHtml(row.note || '')}" placeholder="Observación breve..." class="w-full min-w-[140px] px-2 py-1 rounded-lg border bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" /></td>
            <td class="p-2 text-center"><button type="button" data-corr-del="${ri}" class="text-rose-600 hover:underline font-bold" title="Quitar código">✕</button></td>
          </tr>
        `;
      }).join('')
    : `<tr><td colspan="${isDirect ? 7 : exam.exercises.length + 6}" class="p-6 text-center text-slate-400">Añade códigos anónimos o sincroniza un grupo desde <code>core_app</code> para empezar a corregir.</td></tr>`;

  table.innerHTML = `
    <thead>
      <tr class="bg-slate-50 dark:bg-zinc-950 text-slate-500 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
        <th class="p-2 text-left">Código</th>
        ${headCols}
        <th class="p-2 text-center w-20">Total /10</th>
        <th class="p-2 text-center w-16">Art.22.2</th>
        <th class="p-2 text-center w-16" title="Medidas de acceso Arts. 14–16">Acceso</th>
        <th class="p-2 text-left">Observación</th>
        <th class="p-2 w-8"></th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  `;

  // Estadísticas por ejercicio y por referente CE
  const ceMap = new Map();
  const exStatsHtml = exam.exercises.map((ex, i) => {
    const maxPts = Number(ex.points) || 0;
    const vals = exam.results
      .map((r) => (r.exerciseScores ? r.exerciseScores[ex.id] : null))
      .filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)))
      .map(Number);
    const meanPts = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    const pct = meanPts !== null && maxPts > 0 ? Math.round((meanPts / maxPts) * 100) : null;
    if (ex.ceCode) {
      if (!ceMap.has(ex.ceCode)) ceMap.set(ex.ceCode, { earned: 0, possible: 0 });
      const bucket = ceMap.get(ex.ceCode);
      vals.forEach((v) => {
        bucket.earned += v;
        bucket.possible += maxPts;
      });
    }
    const barColor = pct === null ? 'bg-slate-300' : pct < 50 ? 'bg-rose-500' : pct < 75 ? 'bg-amber-500' : 'bg-emerald-500';
    return `
      <div>
        <div class="flex justify-between gap-2 mb-1">
          <span class="font-semibold truncate">Ej. ${i + 1} · ${escapeHtml(EXERCISE_TYPES[ex.type]?.shortLabel || ex.type)} ${ex.ceCode ? `<span class="ex-ce-pill ml-1">CE ${escapeHtml(ex.ceCode)}</span>` : ''}</span>
          <span class="font-bold tabular-nums shrink-0">${pct !== null ? `${pct}%` : '—'}</span>
        </div>
        <div class="h-2 rounded-full bg-slate-100 dark:bg-zinc-800 overflow-hidden">
          <div class="h-full ${barColor}" style="width:${pct !== null ? Math.min(100, pct) : 0}%"></div>
        </div>
      </div>
    `;
  }).join('');
  $('corr-stats-exercises').innerHTML = exStatsHtml || '<p class="text-slate-400">Sin ejercicios.</p>';

  const ceStatsHtml = Array.from(ceMap.entries()).map(([code, bucket]) => {
    const pct = bucket.possible > 0 ? Math.round((bucket.earned / bucket.possible) * 100) : null;
    const warn = pct !== null && pct < 60;
    const barColor = pct === null ? 'bg-slate-300' : pct < 50 ? 'bg-rose-500' : pct < 75 ? 'bg-amber-500' : 'bg-emerald-500';
    return `
      <div>
        <div class="flex justify-between gap-2 mb-1">
          <span class="font-semibold"><span class="ex-ce-pill">CE ${escapeHtml(code)}</span> ${warn ? '<span class="text-rose-600 dark:text-rose-400 ml-1 text-[10px] font-bold">Reforzar</span>' : ''}</span>
          <span class="font-bold tabular-nums">${pct !== null ? `${pct}%` : '—'}</span>
        </div>
        <div class="h-2 rounded-full bg-slate-100 dark:bg-zinc-800 overflow-hidden">
          <div class="h-full ${barColor}" style="width:${pct !== null ? Math.min(100, pct) : 0}%"></div>
        </div>
      </div>
    `;
  }).join('');
  $('corr-stats-ce').innerHTML = ceStatsHtml || '<p class="text-slate-400">Asigna referentes CE y anota puntuaciones por ejercicio para ver qué contenidos reforzar.</p>';
}

function csvCell(val) {
  const s = String(val ?? '');
  if (/[;"\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function exportMediasCsv() {
  const exam = getActiveExam();
  if (!exam) return;
  const areaLabel = exam.subject === 'Lengua Castellana'
    ? 'Lengua'
    : exam.subject === 'Ciencias Sociales'
      ? 'Sociales'
      : (exam.customSubject || 'Otra área');
  const header = [
    'Código Alumno',
    'Grupo',
    'Curso',
    'Área',
    'Trimestre',
    'Examen',
    'Fecha',
    'Nota (/10)',
    'Calificación Art. 22.2',
    'Adaptación acceso',
    'Observaciones'
  ];
  const rows = (exam.results || []).map((row) => {
    const sc = computeStudentScore10(exam, row);
    const grade = getOfficialGrade(sc);
    return [
      row.code,
      row.groupName || exam.course,
      exam.course,
      areaLabel,
      exam.term,
      exam.title,
      exam.date || '',
      sc !== null ? formatPtsEs(sc) : '—',
      grade.code,
      row.adaptedAccess ? 'Sí (Arts. 14–16)' : 'No',
      row.note || ''
    ].map(csvCell).join(';');
  });

  const csv = '\uFEFF' + [header.map(csvCell).join(';'), ...rows].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const slugTitle = (exam.title || 'examen').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Examen_${slugTitle}_${exam.term}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
  showToast('CSV exportado (compatible con Puente de Medias).');
}

// =====================================================================
// 10. RENDERIZADO: BIBLIOTECA ("MIS EXÁMENES")
// =====================================================================
function renderLibraryView() {
  const cSel = $('lib-filter-course');
  if (cSel && cSel.options.length <= 1) {
    GRADES.forEach((g) => {
      const opt = document.createElement('option');
      opt.value = g; opt.textContent = g; cSel.appendChild(opt);
    });
  }
  const sSel = $('lib-filter-subject');
  if (sSel && sSel.options.length <= 1) {
    SUBJECTS.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = s; opt.textContent = s; sSel.appendChild(opt);
    });
  }

  const q = ui.libSearch.trim().toLowerCase();
  const filtered = state.exams.filter((ex) => {
    if (ui.libCourse !== 'all' && ex.course !== ui.libCourse) return false;
    if (ui.libSubject !== 'all' && ex.subject !== ui.libSubject) return false;
    if (ui.libTerm !== 'all' && ex.term !== ui.libTerm) return false;
    if (q && !`${ex.title} ${ex.subject} ${ex.customSubject} ${ex.course}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const grid = $('library-grid');
  if (!filtered.length) {
    grid.innerHTML = '<div class="md:col-span-2 rounded-2xl border border-dashed border-slate-300 dark:border-zinc-700 p-8 text-center text-sm text-slate-400">No hay exámenes que coincidan con el filtro.</div>';
    return;
  }

  grid.innerHTML = filtered.map((ex) => {
    const isAct = ex.id === state.activeExamId;
    const total = getExamTotalPoints(ex);
    const subj = ex.subject === 'Otra' ? (ex.customSubject || 'Otra área') : ex.subject;
    const graded = (ex.results || []).filter((r) => computeStudentScore10(ex, r) !== null).length;
    return `
      <article class="rounded-2xl border p-4 bg-white dark:bg-zinc-900 ${isAct ? 'border-rose-400 dark:border-rose-500/60 ring-1 ring-rose-200 dark:ring-rose-500/20' : 'border-slate-200/80 dark:border-zinc-800'} flex flex-col gap-3">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-zinc-400">
              <span>${escapeHtml(ex.course)}</span>·<span>${escapeHtml(subj)}</span>·<span>${escapeHtml(ex.term)}</span>
              ${isAct ? '<span class="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-500/20 text-rose-800 dark:text-rose-200 text-[10px]">Activo</span>' : ''}
            </div>
            <h3 class="text-sm sm:text-base font-bold mt-0.5 truncate">${escapeHtml(ex.title)}</h3>
          </div>
          <span class="px-2 py-0.5 rounded-lg border text-xs font-bold tabular-nums shrink-0 ${Math.round(total * 100) === 1000 ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30' : 'border-amber-200 bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'}">${formatPtsEs(total)} pts</span>
        </div>

        <div class="text-xs text-slate-500 dark:text-zinc-400 flex flex-wrap gap-x-3 gap-y-1">
          <span>${ex.exercises.length} ejercicios</span>
          <span>${ex.duration} min</span>
          <span>${graded} nota(s)</span>
          <span>${escapeHtml(ex.date || '')}</span>
        </div>

        <div class="flex flex-wrap gap-1.5 pt-2 border-t border-slate-200/70 dark:border-zinc-800/80">
          <button type="button" data-lib-open="${escapeHtml(ex.id)}" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white">Abrir</button>
          <button type="button" data-lib-dup="${escapeHtml(ex.id)}" class="px-2.5 py-1.5 rounded-lg border text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800">Duplicar plantilla</button>
          <button type="button" data-lib-export="${escapeHtml(ex.id)}" class="px-2.5 py-1.5 rounded-lg border text-xs font-semibold hover:bg-slate-50 dark:hover:bg-zinc-800">JSON</button>
          <button type="button" data-lib-del="${escapeHtml(ex.id)}" class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:underline ml-auto">Eliminar</button>
        </div>
      </article>
    `;
  }).join('');
}

// =====================================================================
// 11. COPILOTO IA (GEMINI · _privateAi · AbortController 60 s)
// =====================================================================
function updateSidebarApiButton() {
  const lbl = $('sidebar-api-label');
  const hasKey = Boolean(String(state.privateAi.apiKey || '').trim());
  const model = String(state.privateAi.model || DEFAULT_AI_MODEL).replace('gemini-', '');
  if (lbl) lbl.textContent = hasKey ? `Gemini activo · ${model}` : 'Conectar API AI Studio';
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
    statusEl.className = apiKey
      ? 'text-[11px] font-semibold text-emerald-700 dark:text-emerald-400'
      : 'text-[11px] font-semibold text-amber-700 dark:text-amber-400';
  }
  if (syncChk) syncChk.checked = state.config.syncAiKey !== false;
}

async function callGeminiAPI({ apiKey, model, payload, externalController, timeoutMs = 60000 }) {
  const effectiveKey = String(apiKey || '').trim();
  if (!effectiveKey) throw new Error('Falta tu API Key de Google AI Studio. Configúrala en "Conectar API AI Studio".');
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
        const errMsg = errData?.error?.message || `Error HTTP ${res.status}`;
        if ((res.status === 429 || res.status === 503 || res.status >= 500) && attempt < delays.length) {
          lastError = new Error(errMsg);
          await new Promise((r) => setTimeout(r, delays[attempt]));
          continue;
        }
        throw new Error(errMsg);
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
      lastError = err;
      if (attempt < delays.length && (err.name === 'TypeError' || String(err.message || '').includes('429'))) {
        await new Promise((r) => setTimeout(r, delays[attempt]));
        continue;
      }
      throw err;
    }
  }
  throw lastError || new Error('No se pudo conectar con Google AI Studio.');
}

async function detectAvailableGeminiModels() {
  const apiKey = String(state.privateAi.apiKey || $('cfg-api-key')?.value || '').trim();
  if (!apiKey) {
    showToast('Pega primero tu clave API de Gemini para detectar los modelos disponibles.', 'info');
    return;
  }
  const btn = $('btn-detect-models');
  const hint = $('gemini-model-hint');
  if (btn) { btn.disabled = true; btn.textContent = 'Detectando...'; }
  if (hint) hint.textContent = 'Consultando los modelos habilitados para tu clave API...';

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
    if (!models.length) throw new Error('Google no devolvió modelos Gemini compatibles.');

    const rank = (id) => id === 'gemini-3.8-flash' ? 0 : id === 'gemini-3.5-flash-lite' ? 1 : id === 'gemini-4-hydrogen' ? 2 : /flash/i.test(id) ? 3 : /pro/i.test(id) ? 4 : 5;
    models.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));

    const select = $('cfg-gemini-model');
    if (select) {
      const prev = String(state.privateAi.model || select.value || DEFAULT_AI_MODEL).trim();
      $('detected-models-group')?.remove();
      const group = document.createElement('optgroup');
      group.id = 'detected-models-group';
      group.label = 'Disponibles en tu API Key';
      models.forEach((m) => {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = !m.display || m.display === m.id ? m.id : `${m.display} (${m.id})`;
        group.appendChild(opt);
      });
      select.appendChild(group);
      const chosen = models.some((m) => m.id === prev) ? prev : models[0].id;
      select.value = chosen;
      state.privateAi.model = chosen;
      if (state.privateAi.apiKey) lastRemotePrivateAi = { apiKey: state.privateAi.apiKey, model: chosen };
      savePrivateAi({ syncCloud: true });
      updateSidebarApiButton();
    }
    if (hint) hint.textContent = `${models.length} modelo(s) detectado(s) para tu clave API.`;
    showToast(`${models.length} modelo(s) Gemini detectados.`);
  } catch (err) {
    clearTimeout(timer);
    const msg = err?.name === 'AbortError' ? 'Tiempo de espera agotado (15 s).' : (err?.message || 'Error consultando modelos.');
    if (hint) hint.textContent = `No se pudo detectar la lista: ${msg}`;
    showToast(`Error al detectar modelos: ${msg}`, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Detectar disponibles'; }
  }
}

function openCopilotModal() {
  const exam = getActiveExam();
  if (!exam) return;
  const grid = $('ai-types-grid');
  if (grid && !grid.children.length) {
    const defaults = new Set(['multiple_choice', 'true_false', 'fill_blanks', 'short_answer', 'brief_essay']);
    grid.innerHTML = Object.values(EXERCISE_TYPES).map((t) => `
      <label class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 cursor-pointer">
        <input type="checkbox" data-ai-type="${escapeHtml(t.id)}" ${defaults.has(t.id) ? 'checked' : ''} class="accent-rose-700" />
        <span class="truncate">${escapeHtml(t.shortLabel)}</span>
      </label>
    `).join('');
  }
  $('ai-error-box').classList.add('hidden');
  openModal('modal-ai-copilot');
}

function renderAiDraftPreview() {
  const wrap = $('ai-preview-wrap');
  const list = $('ai-preview-list');
  if (!ui.aiDraftExam) {
    wrap.classList.add('hidden');
    $('btn-ai-apply-new').classList.add('hidden');
    $('btn-ai-apply-replace').classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  $('btn-ai-apply-new').classList.remove('hidden');
  $('btn-ai-apply-replace').classList.remove('hidden');
  $('ai-preview-title').value = ui.aiDraftExam.title;
  $('ai-preview-total').textContent = `Total: ${formatPtsEs(getExamTotalPoints(ui.aiDraftExam))} / 10,00 pts`;

  list.innerHTML = ui.aiDraftExam.exercises.map((ex, i) => `
    <div class="p-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 space-y-1.5 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <strong>${i + 1}. ${escapeHtml(EXERCISE_TYPES[ex.type]?.label || ex.type)} ${ex.ceCode ? `(CE ${escapeHtml(ex.ceCode)})` : ''}</strong>
        <span class="font-bold tabular-nums">${formatPtsEs(ex.points)} pts</span>
      </div>
      <textarea data-ai-pv-prompt="${i}" rows="2" class="w-full px-2 py-1 rounded-lg border bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700">${escapeHtml(ex.prompt)}</textarea>
      <div class="text-[11px] text-slate-500 dark:text-zinc-400">Corrección: ${escapeHtml(ex.correctionGuide || 'Por definir')}</div>
    </div>
  `).join('');
}

async function generateExamDraftWithAI() {
  if (ui.aiLoading) return;
  const exam = getActiveExam();
  if (!exam) return;
  const errBox = $('ai-error-box');
  errBox.classList.add('hidden');

  const topic = ($('ai-topic').value || '').trim();
  if (!topic) {
    errBox.textContent = 'Escribe el tema o contenidos del examen antes de generar.';
    errBox.classList.remove('hidden');
    return;
  }
  const selectedTypes = Array.from(document.querySelectorAll('[data-ai-type]:checked')).map((el) => el.getAttribute('data-ai-type'));
  if (!selectedTypes.length) {
    errBox.textContent = 'Selecciona al menos un tipo de ejercicio.';
    errBox.classList.remove('hidden');
    return;
  }

  const numExercises = Number($('ai-num-exercises').value) || 5;
  const difficulty = $('ai-difficulty').value || 'adecuada';
  const includeDua = Boolean($('ai-include-dua').checked);
  const extra = ($('ai-extra-notes').value || '').trim();
  const subjLabel = exam.subject === 'Otra' ? (exam.customSubject || 'Otra área') : exam.subject;

  ui.aiLoading = true;
  ui.aiAbortController = new AbortController();
  $('btn-ai-generate').disabled = true;
  $('btn-ai-generate').textContent = 'Generando...';
  $('btn-ai-cancel').classList.remove('hidden');

  const systemPrompt = `Eres docente especialista en Educación Primaria (Comunidad de Madrid, Decreto 61/2022).
Redacta exámenes originales en español de España sin usar textos con derechos de autor ni nombres reales de alumnado.
${includeDua ? DUA_GUIDELINES_TEXT : ''}
Devuelve exclusivamente JSON válido con un array "exercises" cuya suma de "points" sea exactamente 10.0 (pasos de 0.25 o 0.5).`;

  const userPrompt = `Curso: ${exam.course} (${getCycleForGrade(exam.course)})
Asignatura: ${subjLabel}
Trimestre: ${exam.term}
Tema: ${topic}
Dificultad: ${difficulty}
Referentes CE prioritarios: ${(exam.selectedCes || []).join(', ') || 'acordes al ciclo'}
Número de ejercicios: ${numExercises}
Tipos permitidos: ${selectedTypes.join(', ')}
Indicaciones extra: ${extra || 'Ninguna'}
Estructura de cada ejercicio según "type":
- multiple_choice: items[{question, options[3], correctIndex}]
- true_false: requireJustification(bool), items[{statement, isTrue, justification}]
- fill_blanks: showWordBank(bool), wordBank[], text (con ___), answers[]
- matching: pairs[{left, right}]
- short_answer / brief_essay: answerKey
- sequence: items[{text, order}] (en orden correcto)
- reading_comp: passage, subQuestions[{level: "literal"|"inferencial"|"critica", question, answerKey}]
Incluye siempre: block, ceCode, points, prompt, correctionGuide${includeDua ? ', dua:{prompt, hint, showWordBank}' : ''}.`;

  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: { responseMimeType: 'application/json' }
  };

  try {
    const raw = await callGeminiAPI({
      apiKey: state.privateAi.apiKey,
      model: state.privateAi.model,
      payload,
      externalController: ui.aiAbortController,
      timeoutMs: 60000
    });
    const parsed = JSON.parse(raw);
    const exList = (Array.isArray(parsed.exercises) ? parsed.exercises : []).map((ex) => normalizeExercise(ex, exam.course));
    if (!exList.length) throw new Error('La IA no incluyó ejercicios válidos.');

    ui.aiDraftExam = {
      title: String(parsed.title || `Control · ${topic}`).trim(),
      instructions: String(parsed.instructions || exam.instructions).trim(),
      exercises: exList
    };
    if (getExamTotalCents(ui.aiDraftExam) !== 1000) {
      distributePointsEqually(ui.aiDraftExam);
    }
    renderAiDraftPreview();
    showToast('Borrador listo en vista previa editable.', 'info');
  } catch (err) {
    errBox.textContent = `Error al generar examen: ${err.message}`;
    errBox.classList.remove('hidden');
  } finally {
    ui.aiLoading = false;
    ui.aiAbortController = null;
    $('btn-ai-generate').disabled = false;
    $('btn-ai-generate').textContent = '✨ Generar borrador';
    $('btn-ai-cancel').classList.add('hidden');
  }
}

async function runSingleExerciseRegen() {
  const exam = getActiveExam();
  const ex = exam?.exercises.find((x) => x.id === ui.regenExerciseId);
  if (!exam || !ex) return;
  const errEl = $('regen-error');
  errEl.classList.add('hidden');
  const btn = $('btn-regen-run');
  btn.disabled = true;
  btn.textContent = 'Generando...';

  const hint = ($('regen-hint').value || '').trim();
  const payload = {
    systemInstruction: {
      parts: [{ text: `Eres docente de Educación Primaria (Decreto 61/2022). Devuelve únicamente un objeto JSON válido que sustituya al ejercicio indicado manteniendo su "type" ("${ex.type}"), su "ceCode" ("${ex.ceCode}") y sus "points" (${ex.points}). No uses nombres reales ni textos con copyright.` }]
    },
    contents: [{
      role: 'user',
      parts: [{ text: `Curso: ${exam.course}. Asignatura: ${exam.subject}. Examen: "${exam.title}". Ejercicio actual JSON: ${JSON.stringify(ex)}. Indicación docente: ${hint || 'Propón una versión alternativa equivalente.'}` }]
    }],
    generationConfig: { responseMimeType: 'application/json' }
  };

  try {
    const raw = await callGeminiAPI({
      apiKey: state.privateAi.apiKey,
      model: state.privateAi.model,
      payload,
      timeoutMs: 60000
    });
    const parsed = JSON.parse(raw);
    const norm = normalizeExercise({ ...parsed, id: ex.id, type: ex.type, points: ex.points, ceCode: ex.ceCode, block: ex.block }, exam.course);
    ui.regenDraft = norm;
    $('regen-preview').classList.remove('hidden');
    $('regen-preview-prompt').value = norm.prompt;
    $('regen-preview-summary').textContent = `Corrección: ${norm.correctionGuide || 'Por definir'}`;
    $('btn-regen-apply').classList.remove('hidden');
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Generar alternativa';
  }
}

// =====================================================================
// 12. MODAL CLOUD
// =====================================================================
function renderCloudModal() {
  const banner = $('cloud-status-banner');
  const controls = $('cloud-auth-controls');
  const user = cloudSync.getUser();
  if (!banner || !controls) return;

  if (user) {
    banner.innerHTML = `<strong>Nube conectada:</strong> sesión activa con <code>${escapeHtml(user.email || 'Google')}</code> en colección <code>examenes_app/${escapeHtml(user.uid)}</code>.`;
    controls.innerHTML = `
      <button id="btn-cloud-push" type="button" class="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white">Sincronizar ahora</button>
      <button id="btn-cloud-signout" type="button" class="px-4 py-2 rounded-xl border text-xs font-semibold">Cerrar sesión</button>
    `;
    controls.querySelector('#btn-cloud-push')?.addEventListener('click', async () => {
      await cloudSync.pushNow();
      showToast('Sincronizado con examenes_app.');
    });
    controls.querySelector('#btn-cloud-signout')?.addEventListener('click', async () => {
      await cloudSync.signOut();
      showToast('Sesión cerrada. Modo local aislado.', 'info');
    });
  } else {
    banner.innerHTML = '<strong>Modo local aislado:</strong> tus datos se guardan solo en este dispositivo (<code>examenes_datos</code>). Inicia sesión Google para sincronizar con <code>examenes_app</code>.';
    controls.innerHTML = `<button id="btn-cloud-signin" type="button" class="px-4 py-2 rounded-xl text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white">Iniciar sesión con Google</button>`;
    controls.querySelector('#btn-cloud-signin')?.addEventListener('click', async () => {
      try {
        await cloudSync.signInWithGoogle();
      } catch {
        showToast('Inicio de sesión no disponible en este dominio (normal en localhost).', 'info');
      }
    });
  }

  const cfgInput = $('firebase-config-input');
  if (cfgInput) {
    cfgInput.value = state.config.firebaseConfig ? JSON.stringify(state.config.firebaseConfig, null, 2) : '';
  }
}

// =====================================================================
// 13. EXPORTACIÓN / IMPORTACIÓN JSON INDIVIDUAL (SIN _privateAi)
// =====================================================================
function exportSingleExamJson(exam) {
  const payload = {
    format: 'suitedocente-examen',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    exam: stripPrivateAiFromExam(exam)
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `examen_${(exam.title || 'plantilla').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
  showToast('Examen exportado a JSON (sin _privateAi).');
}

function duplicateExamAsTemplate(source) {
  const copy = stripPrivateAiFromExam(source);
  copy.id = uid('exam');
  copy.title = `${source.title} (Copia)`;
  copy.results = []; // Nunca arrastrar notas previas al duplicar plantilla
  copy.modelB = {
    ...copy.modelB,
    seed: Math.floor(100000 + Math.random() * 899999)
  };
  copy.createdAt = new Date().toISOString();
  copy.updatedAt = copy.createdAt;
  state.exams.unshift(copy);
  state.activeExamId = copy.id;
  saveState({ touchUpdatedAt: true, syncCloud: true });
  renderAll();
  showToast('Plantilla duplicada sin notas previas.');
}

// =====================================================================
// 14. RENDER GLOBAL Y EVENTOS
// =====================================================================
function renderAll() {
  renderNavigation();
  renderGlobalDuaNotice();
  if (ui.activeView === 'constructor') renderConstructorView();
  else if (ui.activeView === 'variantes') renderVariantesView();
  else if (ui.activeView === 'correccion') renderCorrectionView();
  else if (ui.activeView === 'biblioteca') renderLibraryView();
  syncPrintRoot();
  updateSidebarApiButton();
}

function bindEvents() {
  // Navegación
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

  $('sidebar-exams-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sidebar-exam]');
    if (!btn) return;
    state.activeExamId = btn.getAttribute('data-sidebar-exam');
    saveState({ touchUpdatedAt: false, syncCloud: false });
    closeMobileSidebar();
    renderAll();
  });

  const createAndOpenNewExam = () => {
    const ex = createBlankExam();
    state.exams.unshift(ex);
    state.activeExamId = ex.id;
    ui.activeView = 'constructor';
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeMobileSidebar();
    renderAll();
    showToast('Nuevo examen creado.');
  };
  $('btn-sidebar-new-exam')?.addEventListener('click', createAndOpenNewExam);
  $('btn-lib-new')?.addEventListener('click', createAndOpenNewExam);

  // Topbar
  $('btn-topbar-print')?.addEventListener('click', () => {
    ui.activeView = 'variantes';
    renderAll();
  });
  $('btn-topbar-ai')?.addEventListener('click', openCopilotModal);
  $('btn-ai-draft-inline')?.addEventListener('click', openCopilotModal);
  $('btn-toggle-dark')?.addEventListener('click', () => {
    cycleTheme();
    applyTheme();
  });
  $('btn-sync-status')?.addEventListener('click', () => {
    renderCloudModal();
    openModal('modal-cloud');
  });
  $('btn-sync-core')?.addEventListener('click', openExamCoreSync);
  $('btn-corr-sync-core')?.addEventListener('click', openExamCoreSync);

  // Cabecera constructor
  $('ex-title')?.addEventListener('input', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.title = e.target.value;
    saveState();
    renderNavigation();
    syncPrintRoot();
  });
  $('ex-course')?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.course = e.target.value;
    if (isLowerPrimary(exam.course) && !ui.typographyManual) {
      exam.typography = 'imprenta';
    }
    const validCodes = new Set(getCeCatalog(exam.subject, exam.course).map((c) => c.code));
    if (validCodes.size) {
      exam.selectedCes = exam.selectedCes.filter((c) => validCodes.has(c));
    }
    saveState();
    renderConstructorView();
    renderNavigation();
    syncPrintRoot();
  });
  $('ex-subject')?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.subject = e.target.value;
    const validCodes = getCeCatalog(exam.subject, exam.course);
    if (validCodes.length) {
      exam.selectedCes = validCodes.filter((c) => c.writtenCore).slice(0, 3).map((c) => c.code);
    }
    saveState();
    renderConstructorView();
    renderNavigation();
    syncPrintRoot();
  });
  $('ex-custom-subject')?.addEventListener('input', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.customSubject = e.target.value;
    saveState();
    renderNavigation();
    syncPrintRoot();
  });
  $('ex-term')?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.term = e.target.value; saveState(); renderNavigation(); syncPrintRoot();
  });
  $('ex-duration')?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.duration = Number(e.target.value) || 45; saveState(); renderNavigation(); syncPrintRoot();
  });
  $('ex-date')?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.date = e.target.value; saveState(); syncPrintRoot();
  });
  $('ex-core-group')?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.linkedCoreGroupId = e.target.value; saveState(); renderGlobalDuaNotice();
  });
  $('ex-instructions')?.addEventListener('input', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.instructions = e.target.value; saveState(); syncPrintRoot();
  });
  $('chk-show-all-ce')?.addEventListener('change', (e) => {
    ui.showAllCe = e.target.checked; renderCeSelector();
  });
  $('ce-chips-container')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-toggle-ce]');
    const exam = getActiveExam();
    if (!btn || !exam) return;
    const code = btn.getAttribute('data-toggle-ce');
    if (exam.selectedCes.includes(code)) {
      exam.selectedCes = exam.selectedCes.filter((c) => c !== code);
    } else {
      exam.selectedCes.push(code);
    }
    saveState();
    renderCeSelector();
    renderExercisesList();
  });
  $('btn-header-duplicate')?.addEventListener('click', () => {
    const exam = getActiveExam(); if (exam) duplicateExamAsTemplate(exam);
  });
  $('btn-header-go-print')?.addEventListener('click', () => {
    ui.activeView = 'variantes'; renderAll();
  });
  $('btn-distribute-points')?.addEventListener('click', () => {
    const exam = getActiveExam(); if (!exam) return;
    distributePointsEqually(exam);
    saveState();
    renderPointsStatus();
    renderExercisesList();
    syncPrintRoot();
    showToast('Puntos repartidos equitativamente hasta sumar 10,00.');
  });

  // Añadir ejercicio
  $('add-exercise-buttons')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add-ex]');
    const exam = getActiveExam();
    if (!btn || !exam) return;
    const type = btn.getAttribute('data-add-ex');
    const lastBlock = exam.exercises.length ? exam.exercises[exam.exercises.length - 1].block : 'Bloque A';
    const ex = createDefaultExercise(type, {
      block: lastBlock,
      ceCode: exam.selectedCes[0] || '',
      points: 1.0,
      grade: exam.course
    });
    exam.exercises.push(ex);
    saveState();
    renderPointsStatus();
    renderExercisesList();
    syncPrintRoot();
    showToast(`Ejercicio añadido (${EXERCISE_TYPES[type].shortLabel}).`);
  });

  // Delegación de eventos en tarjetas de ejercicios
  const exList = $('exercises-list');
  exList?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-ex-card]');
    const exam = getActiveExam();
    if (!card || !exam) return;
    const exId = card.getAttribute('data-ex-card');
    const idx = exam.exercises.findIndex((x) => x.id === exId);
    if (idx < 0) return;
    const ex = exam.exercises[idx];

    const mv = e.target.closest('[data-ex-move]');
    if (mv) {
      const dir = mv.getAttribute('data-ex-move');
      const targetIdx = dir === 'up' ? idx - 1 : idx + 1;
      if (targetIdx >= 0 && targetIdx < exam.exercises.length) {
        const tmp = exam.exercises[idx];
        exam.exercises[idx] = exam.exercises[targetIdx];
        exam.exercises[targetIdx] = tmp;
        saveState();
        renderExercisesList();
        syncPrintRoot();
      }
      return;
    }
    if (e.target.closest('[data-ex-dup]')) {
      const clone = deepClone(ex);
      clone.id = uid('ex');
      exam.exercises.splice(idx + 1, 0, clone);
      saveState(); renderPointsStatus(); renderExercisesList(); syncPrintRoot();
      showToast('Ejercicio duplicado.');
      return;
    }
    if (e.target.closest('[data-ex-del]')) {
      askConfirm('Eliminar ejercicio', `¿Eliminar el ejercicio ${idx + 1} (${EXERCISE_TYPES[ex.type]?.shortLabel || ex.type})?`, () => {
        exam.exercises.splice(idx, 1);
        saveState(); renderPointsStatus(); renderExercisesList(); syncPrintRoot();
        showToast('Ejercicio eliminado.');
      });
      return;
    }
    if (e.target.closest('[data-ex-regen]')) {
      ui.regenExerciseId = ex.id;
      ui.regenDraft = null;
      $('regen-meta').textContent = `Ejercicio ${idx + 1} · ${EXERCISE_TYPES[ex.type]?.label || ex.type} · ${formatPtsEs(ex.points)} pts`;
      $('regen-hint').value = '';
      $('regen-error').classList.add('hidden');
      $('regen-preview').classList.add('hidden');
      $('btn-regen-apply').classList.add('hidden');
      openModal('modal-ai-regen');
      return;
    }

    // Acciones específicas por tipo
    if (e.target.closest('[data-mc-add-q]')) {
      ex.items.push({ id: uid('mc'), question: 'Nueva pregunta.', options: ['Opción A', 'Opción B', 'Opción C'], correctIndex: 0 });
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
    const mcDel = e.target.closest('[data-mc-del]');
    if (mcDel && ex.items.length > 1) {
      ex.items.splice(Number(mcDel.getAttribute('data-mc-del')), 1);
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
    const mcAddOpt = e.target.closest('[data-mc-add-opt]');
    if (mcAddOpt) {
      ex.items[Number(mcAddOpt.getAttribute('data-mc-add-opt'))].options.push('Opción D');
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
    const mcRemOpt = e.target.closest('[data-mc-rem-opt]');
    if (mcRemOpt) {
      const item = ex.items[Number(mcRemOpt.getAttribute('data-mc-rem-opt'))];
      if (item.options.length > 3) {
        item.options.pop();
        if (item.correctIndex >= item.options.length) item.correctIndex = 0;
        saveState(); renderExercisesList(); syncPrintRoot();
      }
      return;
    }
    if (e.target.closest('[data-tf-add]')) {
      ex.items.push({ id: uid('tf'), statement: 'Nueva afirmación.', isTrue: true, justification: '' });
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
    const tfDel = e.target.closest('[data-tf-del]');
    if (tfDel && ex.items.length > 1) {
      ex.items.splice(Number(tfDel.getAttribute('data-tf-del')), 1);
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
    if (e.target.closest('[data-mp-add]')) {
      ex.pairs.push({ id: uid('mp'), left: 'Nuevo A', right: 'Pareja B' });
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
    const mpDel = e.target.closest('[data-mp-del]');
    if (mpDel && ex.pairs.length > 1) {
      ex.pairs.splice(Number(mpDel.getAttribute('data-mp-del')), 1);
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
    if (e.target.closest('[data-sq-add]')) {
      ex.items.push({ id: uid('sq'), text: 'Nuevo paso.', order: ex.items.length + 1 });
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
    const sqDel = e.target.closest('[data-sq-del]');
    if (sqDel && ex.items.length > 2) {
      ex.items.splice(Number(sqDel.getAttribute('data-sq-del')), 1);
      ex.items.forEach((it, i) => { it.order = i + 1; });
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
    if (e.target.closest('[data-rc-add]')) {
      ex.subQuestions.push({ id: uid('rq'), level: 'literal', question: 'Nueva pregunta.', answerKey: '' });
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
    const rcDel = e.target.closest('[data-rc-del]');
    if (rcDel && ex.subQuestions.length > 1) {
      ex.subQuestions.splice(Number(rcDel.getAttribute('data-rc-del')), 1);
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    }
  });

  const handleExerciseFieldChange = (e) => {
    const card = e.target.closest('[data-ex-card]');
    const exam = getActiveExam();
    if (!card || !exam) return;
    const ex = exam.exercises.find((x) => x.id === card.getAttribute('data-ex-card'));
    if (!ex) return;
    const t = e.target;

    const field = t.getAttribute('data-ex-field');
    if (field) {
      if (field === 'points') {
        const val = Number(t.value);
        ex.points = Number.isFinite(val) && val >= 0 ? round2(val) : 0;
        renderPointsStatus();
      } else {
        ex[field] = t.value;
      }
      saveState(); syncPrintRoot();
      if (field === 'ceCode' && e.type === 'change') renderExercisesList();
      return;
    }
    if (t.hasAttribute('data-mc-q')) ex.items[Number(t.getAttribute('data-mc-q'))].question = t.value;
    else if (t.hasAttribute('data-mc-opt')) {
      const [qi, oi] = t.getAttribute('data-mc-opt').split(':').map(Number);
      ex.items[qi].options[oi] = t.value;
    } else if (t.hasAttribute('data-mc-correct')) {
      const [qi, oi] = t.getAttribute('data-mc-correct').split(':').map(Number);
      ex.items[qi].correctIndex = oi;
    } else if (t.hasAttribute('data-tf-just-toggle')) ex.requireJustification = t.checked;
    else if (t.hasAttribute('data-tf-stmt')) ex.items[Number(t.getAttribute('data-tf-stmt'))].statement = t.value;
    else if (t.hasAttribute('data-tf-val')) {
      ex.items[Number(t.getAttribute('data-tf-val'))].isTrue = t.value === 'true';
      saveState(); renderExercisesList(); syncPrintRoot(); return;
    } else if (t.hasAttribute('data-tf-just')) ex.items[Number(t.getAttribute('data-tf-just'))].justification = t.value;
    else if (t.hasAttribute('data-fb-show-bank')) ex.showWordBank = t.checked;
    else if (t.hasAttribute('data-fb-text')) ex.text = t.value;
    else if (t.hasAttribute('data-fb-bank')) ex.wordBank = t.value.split(',').map((s) => s.trim()).filter(Boolean);
    else if (t.hasAttribute('data-fb-answers')) ex.answers = t.value.split(',').map((s) => s.trim()).filter(Boolean);
    else if (t.hasAttribute('data-mp-left')) ex.pairs[Number(t.getAttribute('data-mp-left'))].left = t.value;
    else if (t.hasAttribute('data-mp-right')) ex.pairs[Number(t.getAttribute('data-mp-right'))].right = t.value;
    else if (t.hasAttribute('data-sq-text')) ex.items[Number(t.getAttribute('data-sq-text'))].text = t.value;
    else if (t.hasAttribute('data-rc-passage')) ex.passage = t.value;
    else if (t.hasAttribute('data-rc-lvl')) ex.subQuestions[Number(t.getAttribute('data-rc-lvl'))].level = t.value;
    else if (t.hasAttribute('data-rc-q')) ex.subQuestions[Number(t.getAttribute('data-rc-q'))].question = t.value;
    else if (t.hasAttribute('data-rc-key')) ex.subQuestions[Number(t.getAttribute('data-rc-key'))].answerKey = t.value;
    else return;

    saveState(); syncPrintRoot();
  };
  exList?.addEventListener('input', handleExerciseFieldChange);
  exList?.addEventListener('change', handleExerciseFieldChange);

  // Variantes e impresión A4
  document.querySelectorAll('.pv-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.printView = btn.getAttribute('data-print-view');
      renderVariantesView();
    });
  });
  $('pv-typography')?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    ui.typographyManual = true;
    exam.typography = e.target.value;
    saveState(); syncPrintRoot();
  });
  $('pv-show-points-box')?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.showPointsBox = e.target.checked;
    saveState(); syncPrintRoot();
  });
  $('pv-key-scope')?.addEventListener('change', (e) => {
    ui.keyScope = e.target.value;
    syncPrintRoot();
  });
  $('mb-shuffle-q')?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.modelB.shuffleQuestions = e.target.checked;
    saveState(); syncPrintRoot();
  });
  $('mb-shuffle-opt')?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.modelB.shuffleOptions = e.target.checked;
    saveState(); syncPrintRoot();
  });
  $('btn-mb-reseed')?.addEventListener('click', () => {
    const exam = getActiveExam(); if (!exam) return;
    exam.modelB.seed = Math.floor(100000 + Math.random() * 899999);
    $('mb-seed-label').textContent = String(exam.modelB.seed);
    saveState(); syncPrintRoot();
    showToast(`Modelo B rebarajado (semilla ${exam.modelB.seed}).`, 'info');
  });
  $('btn-dua-autogenerate')?.addEventListener('click', () => {
    const exam = getActiveExam(); if (!exam) return;
    const idx = state.exams.findIndex((x) => x.id === exam.id);
    if (idx < 0) return;
    state.exams[idx] = generateDuaDraftFromExam(exam);
    saveState(); renderVariantesView();
    showToast('Borrador DUA actualizado (100% editable).');
  });
  $('dua-instructions')?.addEventListener('input', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.duaConfig.instructions = e.target.value; saveState(); syncPrintRoot();
  });
  $('dua-support-note')?.addEventListener('input', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    exam.duaConfig.supportNote = e.target.value; saveState(); syncPrintRoot();
  });
  $('dua-exercises-editor')?.addEventListener('input', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    const pid = e.target.getAttribute('data-dua-ex-prompt');
    const hid = e.target.getAttribute('data-dua-ex-hint');
    const ex = exam.exercises.find((x) => x.id === (pid || hid));
    if (!ex) return;
    if (!ex.dua) ex.dua = { prompt: '', hint: '', showWordBank: true };
    if (pid) ex.dua.prompt = e.target.value;
    if (hid) ex.dua.hint = e.target.value;
    saveState(); syncPrintRoot();
  });
  $('btn-print-now')?.addEventListener('click', () => {
    syncPrintRoot();
    window.print();
  });

  // Corrección y notas
  document.querySelectorAll('.corr-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.corrMode = btn.getAttribute('data-corr-mode');
      renderCorrectionView();
    });
  });
  $('corr-add-code')?.addEventListener('input', (e) => {
    const check = looksLikePersonalName(e.target.value);
    const warn = $('corr-rgpd-warn');
    if (check.suspicious) {
      warn.textContent = `⚠ RGPD: ${check.reason}`;
      warn.classList.remove('hidden');
    } else {
      warn.classList.add('hidden');
    }
  });
  $('btn-corr-add-code')?.addEventListener('click', () => {
    const exam = getActiveExam();
    const input = $('corr-add-code');
    const code = String(input.value || '').trim();
    if (!exam || !code) return;
    if (exam.results.some((r) => r.code.toLowerCase() === code.toLowerCase())) {
      showToast(`El código «${code}» ya está en la lista.`, 'info');
      return;
    }
    exam.results.push({
      code,
      groupName: exam.course,
      mode: ui.corrMode,
      exerciseScores: {},
      directScore: null,
      adaptedAccess: false,
      note: ''
    });
    exam.results.sort((a, b) => a.code.localeCompare(b.code, 'es', { numeric: true }));
    input.value = '';
    $('corr-rgpd-warn').classList.add('hidden');
    saveState(); renderCorrectionView(); renderNavigation();
    showToast(`Código ${code} añadido.`);
  });
  const corrTable = $('corr-table');
  corrTable?.addEventListener('change', (e) => {
    const exam = getActiveExam(); if (!exam) return;
    const t = e.target;
    if (t.hasAttribute('data-corr-ex')) {
      const [ri, exId] = t.getAttribute('data-corr-ex').split(':');
      const row = exam.results[Number(ri)];
      if (!row) return;
      row.mode = 'by_exercise';
      if (!row.exerciseScores) row.exerciseScores = {};
      if (t.value === '') {
        row.exerciseScores[exId] = null;
      } else {
        const ex = exam.exercises.find((x) => x.id === exId);
        const max = ex ? Number(ex.points) : 10;
        const n = Number(t.value);
        row.exerciseScores[exId] = Number.isFinite(n) ? Math.max(0, Math.min(max, round2(n))) : null;
      }
      saveState(); renderCorrectionView(); renderNavigation();
    } else if (t.hasAttribute('data-corr-direct')) {
      const row = exam.results[Number(t.getAttribute('data-corr-direct'))];
      if (!row) return;
      row.mode = 'direct';
      if (t.value === '') {
        row.directScore = null;
      } else {
        const n = Number(t.value);
        row.directScore = Number.isFinite(n) ? Math.max(0, Math.min(10, round2(n))) : null;
      }
      saveState(); renderCorrectionView(); renderNavigation();
    } else if (t.hasAttribute('data-corr-adapt')) {
      const row = exam.results[Number(t.getAttribute('data-corr-adapt'))];
      if (!row) return;
      row.adaptedAccess = t.checked;
      saveState();
    } else if (t.hasAttribute('data-corr-note')) {
      const row = exam.results[Number(t.getAttribute('data-corr-note'))];
      if (!row) return;
      row.note = t.value.slice(0, 180);
      saveState();
    }
  });
  corrTable?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-corr-del]');
    const exam = getActiveExam();
    if (!del || !exam) return;
    const ri = Number(del.getAttribute('data-corr-del'));
    const row = exam.results[ri];
    if (!row) return;
    askConfirm('Quitar código', `¿Quitar el código ${row.code} y su nota de este examen?`, () => {
      exam.results.splice(ri, 1);
      saveState(); renderCorrectionView(); renderNavigation();
    });
  });
  $('btn-export-medias-csv')?.addEventListener('click', exportMediasCsv);

  // Biblioteca
  $('lib-search')?.addEventListener('input', (e) => { ui.libSearch = e.target.value; renderLibraryView(); });
  $('lib-filter-course')?.addEventListener('change', (e) => { ui.libCourse = e.target.value; renderLibraryView(); });
  $('lib-filter-subject')?.addEventListener('change', (e) => { ui.libSubject = e.target.value; renderLibraryView(); });
  $('lib-filter-term')?.addEventListener('change', (e) => { ui.libTerm = e.target.value; renderLibraryView(); });
  $('library-grid')?.addEventListener('click', (e) => {
    const openBtn = e.target.closest('[data-lib-open]');
    if (openBtn) {
      state.activeExamId = openBtn.getAttribute('data-lib-open');
      ui.activeView = 'constructor';
      saveState({ touchUpdatedAt: false, syncCloud: false });
      renderAll(); return;
    }
    const dupBtn = e.target.closest('[data-lib-dup]');
    if (dupBtn) {
      const ex = state.exams.find((x) => x.id === dupBtn.getAttribute('data-lib-dup'));
      if (ex) duplicateExamAsTemplate(ex);
      return;
    }
    const expBtn = e.target.closest('[data-lib-export]');
    if (expBtn) {
      const ex = state.exams.find((x) => x.id === expBtn.getAttribute('data-lib-export'));
      if (ex) exportSingleExamJson(ex);
      return;
    }
    const delBtn = e.target.closest('[data-lib-del]');
    if (delBtn) {
      if (state.exams.length <= 1) {
        showToast('Debe quedar al menos un examen en la biblioteca.', 'info');
        return;
      }
      const id = delBtn.getAttribute('data-lib-del');
      const ex = state.exams.find((x) => x.id === id);
      if (!ex) return;
      askConfirm('Eliminar examen', `¿Seguro que quieres eliminar «${ex.title}»?`, () => {
        state.exams = state.exams.filter((x) => x.id !== id);
        if (state.activeExamId === id) state.activeExamId = state.exams[0]?.id || null;
        saveState(); renderAll();
        showToast('Examen eliminado.');
      });
    }
  });
  $('btn-lib-import-json')?.addEventListener('click', () => $('input-import-exam-json').click());
  $('input-import-exam-json')?.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const rawExam = parsed.exam || parsed;
      if (!rawExam || !Array.isArray(rawExam.exercises)) throw new Error('El JSON no contiene un examen válido.');
      const imported = normalizeExam(stripPrivateAiFromExam(rawExam));
      imported.id = uid('exam');
      imported.createdAt = new Date().toISOString();
      imported.updatedAt = imported.createdAt;
      state.exams.unshift(imported);
      state.activeExamId = imported.id;
      saveState(); renderAll();
      showToast(`Examen «${imported.title}» importado.`);
    } catch (err) {
      showToast(`Error al importar JSON: ${err.message}`, 'error');
    }
  });

  // Modales IA
  $('btn-open-ai-settings')?.addEventListener('click', () => { syncAiSettingsFields(); openModal('modal-ai-settings'); });
  $('btn-ai-open-cfg-from-copilot')?.addEventListener('click', () => { syncAiSettingsFields(); openModal('modal-ai-settings'); });
  $('btn-toggle-key-vis')?.addEventListener('click', () => {
    ui.showKeyText = !ui.showKeyText;
    $('cfg-api-key').type = ui.showKeyText ? 'text' : 'password';
    $('btn-toggle-key-vis').textContent = ui.showKeyText ? 'Ocultar' : 'Ver';
  });
  $('btn-clear-api-key')?.addEventListener('click', () => {
    state.privateAi.apiKey = '';
    userExplicitlyClearedAiKey = true;
    lastRemotePrivateAi = null;
    savePrivateAi({ syncCloud: true });
    syncAiSettingsFields();
    updateSidebarApiButton();
    showToast('API Key eliminada de este dispositivo.', 'info');
  });
  $('btn-detect-models')?.addEventListener('click', detectAvailableGeminiModels);
  $('btn-save-ai-settings')?.addEventListener('click', () => {
    const k = ($('cfg-api-key').value || '').trim();
    const m = ($('cfg-gemini-model').value || '').trim() || DEFAULT_AI_MODEL;
    state.privateAi = { apiKey: k, model: m };
    state.config.syncAiKey = Boolean($('cfg-sync-ai-key').checked);
    userExplicitlyClearedAiKey = !k;
    if (k) lastRemotePrivateAi = { apiKey: k, model: m };
    saveState({ touchUpdatedAt: false, syncCloud: true });
    updateSidebarApiButton();
    closeModal('modal-ai-settings');
    showToast('Configuración IA guardada.');
  });
  $('btn-ai-generate')?.addEventListener('click', generateExamDraftWithAI);
  $('btn-ai-cancel')?.addEventListener('click', () => ui.aiAbortController?.abort());
  $('ai-preview-title')?.addEventListener('input', (e) => {
    if (ui.aiDraftExam) ui.aiDraftExam.title = e.target.value;
  });
  $('ai-preview-list')?.addEventListener('input', (e) => {
    const idx = e.target.getAttribute('data-ai-pv-prompt');
    if (idx !== null && ui.aiDraftExam?.exercises[Number(idx)]) {
      ui.aiDraftExam.exercises[Number(idx)].prompt = e.target.value;
    }
  });
  $('btn-ai-apply-replace')?.addEventListener('click', () => {
    const exam = getActiveExam();
    if (!exam || !ui.aiDraftExam) return;
    exam.title = ui.aiDraftExam.title;
    exam.instructions = ui.aiDraftExam.instructions;
    exam.exercises = deepClone(ui.aiDraftExam.exercises);
    saveState();
    closeModal('modal-ai-copilot');
    ui.activeView = 'constructor';
    renderAll();
    showToast('Borrador IA aplicado al examen actual.');
  });
  $('btn-ai-apply-new')?.addEventListener('click', () => {
    const base = getActiveExam();
    if (!base || !ui.aiDraftExam) return;
    const created = createBlankExam({ course: base.course, subject: base.subject, term: base.term, title: ui.aiDraftExam.title });
    created.instructions = ui.aiDraftExam.instructions;
    created.exercises = deepClone(ui.aiDraftExam.exercises);
    state.exams.unshift(created);
    state.activeExamId = created.id;
    saveState();
    closeModal('modal-ai-copilot');
    ui.activeView = 'constructor';
    renderAll();
    showToast('Examen nuevo creado desde el borrador IA.');
  });
  $('btn-regen-run')?.addEventListener('click', runSingleExerciseRegen);
  $('btn-regen-apply')?.addEventListener('click', () => {
    const exam = getActiveExam();
    const idx = exam?.exercises.findIndex((x) => x.id === ui.regenExerciseId) ?? -1;
    if (!exam || idx < 0 || !ui.regenDraft) return;
    ui.regenDraft.prompt = $('regen-preview-prompt').value;
    exam.exercises[idx] = deepClone(ui.regenDraft);
    saveState();
    closeModal('modal-ai-regen');
    renderConstructorView();
    syncPrintRoot();
    showToast('Ejercicio actualizado con la propuesta IA.');
  });

  // Firebase config personalizada
  $('btn-save-firebase-config')?.addEventListener('click', () => {
    try {
      const parsed = JSON.parse($('firebase-config-input').value || '{}');
      if (!parsed.apiKey || !parsed.projectId || !parsed.authDomain) throw new Error('Faltan campos apiKey, projectId o authDomain.');
      state.config.firebaseConfig = parsed;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      showToast('Configuración Firebase personalizada guardada. Recarga la página.');
    } catch (err) {
      showToast(`Configuración no válida: ${err.message}`, 'error');
    }
  });
  $('btn-reset-firebase-config')?.addEventListener('click', () => {
    state.config.firebaseConfig = null;
    $('firebase-config-input').value = '';
    saveState({ touchUpdatedAt: false, syncCloud: false });
    showToast('Se usará la configuración integrada de SuiteDocente. Recarga la página.', 'info');
  });

  // Confirmaciones y cierre de modales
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
    bd.addEventListener('click', (e) => { if (e.target === bd) closeModal(bd.id); });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((bd) => closeModal(bd.id));
    }
  });
}

// =====================================================================
// 15. INICIALIZACIÓN
// =====================================================================
function init() {
  mountAppSwitcher({ currentSlug: SLUG });
  applyTheme();
  onThemeChange(() => applyTheme());
  loadInitialData();
  bindEvents();
  renderAll();
  refreshCoreData(null);

  cloudSync.ensureInitialized().catch(() => {
    setSyncStatus('local', 'Modo local aislado');
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
