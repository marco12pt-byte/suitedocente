// =====================================================================
// SuiteDocente · Panel compacto de estado y copia de seguridad global
// Usado únicamente en la portada raíz (`index.html`).
// - Lectura estricta en solo lectura para la copia global JSON.
// - Excluye `_privateAi` por defecto (casilla opt-in desmarcada).
// - Restauración global con vista previa y confirmación por colección.
// =====================================================================

import { SUITE_APPS } from './apps-registry.js';
import {
  getActiveGroups,
  initCoreCloudSync,
  loadCoreData,
  normalizeCoreData,
  saveCoreData
} from './core-store.js';
import { fetchCoreDataForApp } from './core-bridge.js';
import { readSuiteAppDoc } from './cross-reader.js';
import { createThemeToggleButton, initTheme } from './theme.js';

const FIREBASE_SDK_VERSION = '10.12.5';
const BLIND_SPOT_DAYS_ROOT = 21;
const BACKUP_WARN_DAYS = 30;
const DAY_MS = 86400000;

const ui = {
  uid: null,
  coreData: null,
  sync: null,
  restorePayload: null,
  restoreSelection: new Set(),
  toastTimer: null
};

const $ = (id) => document.getElementById(id);

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg, kind = 'info') {
  const el = $('launcherToast');
  if (!el) return;
  el.textContent = msg;
  el.className = `launcher-toast ${kind === 'info' ? '' : kind}`.trim();
  clearTimeout(ui.toastTimer);
  ui.toastTimer = setTimeout(() => el.classList.add('hidden'), 4000);
}

function stripPrivateAi(docObj, includePrivateAi) {
  if (!docObj || typeof docObj !== 'object') return docObj;
  const copy = JSON.parse(JSON.stringify(docObj));
  if (!includePrivateAi) {
    delete copy._privateAi;
    delete copy.privateAi;
    if (copy.config && typeof copy.config === 'object') {
      delete copy.config.geminiApiKey;
      delete copy.config.apiKey;
      delete copy.config.firebaseConfig;
    }
  }
  return copy;
}

function summarizeCollectionCount(slug, data) {
  if (!data || typeof data !== 'object') return 'Vacío';
  if (slug === 'core') {
    const g = Array.isArray(data.groups) ? data.groups.length : 0;
    const s = Array.isArray(data.students) ? data.students.length : 0;
    return `${g} grupos · ${s} códigos`;
  }
  if (slug === 'cuadernos') {
    const c = Array.isArray(data.courses) ? data.courses.length : 0;
    return `${c} curso(s)`;
  }
  if (slug === 'reports') {
    const n = data.rosters && typeof data.rosters === 'object'
      ? Object.values(data.rosters).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0)
      : 0;
    return `${n} alumno(s)`;
  }
  if (slug === 'diario') {
    return `${Array.isArray(data.entries) ? data.entries.length : 0} apunte(s)`;
  }
  if (slug === 'proyectos') {
    return `${Array.isArray(data.projects) ? data.projects.length : 0} proyecto(s) · ${Array.isArray(data.evaluations) ? data.evaluations.length : 0} eval.`;
  }
  if (slug === 'medias') {
    return `${Array.isArray(data.evidences) ? data.evidences.length : 0} evidencia(s)`;
  }
  if (slug === 'examenes') {
    return `${Array.isArray(data.exams) ? data.exams.length : 0} examen(es)`;
  }
  if (slug === 'sesiones') {
    return `${Array.isArray(data.sessions) ? data.sessions.length : 0} sesión(es)`;
  }
  if (Array.isArray(data.evaluations)) {
    return `${data.evaluations.length} eval.`;
  }
  return 'Datos presentes';
}

function countDiarioBlindSpots(diarioData) {
  if (!diarioData || !Array.isArray(diarioData.groups)) return { count: null, total: 0 };
  const entries = Array.isArray(diarioData.entries) ? diarioData.entries : [];
  const lastByKey = new Map();

  entries.forEach((en) => {
    if (!en || !en.studentCode) return;
    const key = `${en.groupId || ''}__${String(en.studentCode).trim().toLowerCase()}`;
    const ts = Date.parse(en.createdAt || en.updatedAt || 0) || 0;
    if (ts > (lastByKey.get(key) || 0)) lastByKey.set(key, ts);
  });

  const now = Date.now();
  let blind = 0;
  let total = 0;
  diarioData.groups.forEach((g) => {
    const students = Array.isArray(g.students) ? g.students : [];
    students.forEach((code) => {
      total += 1;
      const lastTs = lastByKey.get(`${g.id || ''}__${String(code).trim().toLowerCase()}`) || 0;
      if (!lastTs || (now - lastTs) / DAY_MS >= BLIND_SPOT_DAYS_ROOT) {
        blind += 1;
      }
    });
  });
  return { count: blind, total };
}

function formatBackupStatus(iso) {
  if (!iso) return { text: 'Sin registrar', warn: true, hint: 'Recomendado hacer una copia' };
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return { text: 'Sin registrar', warn: true, hint: 'Recomendado hacer una copia' };
  const days = Math.floor((Date.now() - ts) / DAY_MS);
  const dateStr = new Date(ts).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
  if (days > BACKUP_WARN_DAYS) {
    return { text: dateStr, warn: true, hint: `Hace ${days} días (>30 d)` };
  }
  return { text: dateStr, warn: false, hint: days === 0 ? 'Hoy' : `Hace ${days} d` };
}

async function refreshStatusPanel() {
  const coreValEl = $('statCoreValue');
  const coreSubEl = $('statCoreSub');
  const backupValEl = $('statBackupValue');
  const backupSubEl = $('statBackupSub');
  const backupCard = $('statBackupCard');
  const blindValEl = $('statBlindValue');
  const blindSubEl = $('statBlindSub');

  try {
    ui.coreData = await fetchCoreDataForApp({ uid: ui.uid });
  } catch {
    ui.coreData = loadCoreData({ uid: ui.uid });
  }

  const activeGroups = getActiveGroups(ui.coreData || {});
  const activeStudents = (ui.coreData && Array.isArray(ui.coreData.students))
    ? ui.coreData.students.filter((s) => s.active !== false).length
    : 0;

  if (coreValEl) coreValEl.textContent = `${activeGroups.length} · ${activeStudents}`;
  if (coreSubEl) coreSubEl.textContent = `${activeGroups.length === 1 ? 'grupo' : 'grupos'} · ${activeStudents} códigos activos`;

  const bk = formatBackupStatus(ui.coreData && ui.coreData.lastGlobalBackupAt);
  if (backupValEl) backupValEl.textContent = bk.text;
  if (backupSubEl) backupSubEl.textContent = bk.hint;
  if (backupCard) backupCard.classList.toggle('is-warn', bk.warn);

  try {
    const diarioDoc = await readSuiteAppDoc('diario', { uid: ui.uid });
    const bs = countDiarioBlindSpots(diarioDoc.data);
    if (bs.count === null) {
      if (blindValEl) blindValEl.textContent = '—';
      if (blindSubEl) blindSubEl.textContent = 'Sin datos en Diario aún';
    } else {
      if (blindValEl) blindValEl.textContent = String(bs.count);
      if (blindSubEl) blindSubEl.textContent = bs.count === 0
        ? `Seguimiento al día (${bs.total} cód.)`
        : `sin apunte ≥${BLIND_SPOT_DAYS_ROOT} días`;
    }
  } catch {
    if (blindValEl) blindValEl.textContent = '—';
    if (blindSubEl) blindSubEl.textContent = 'Sin lectura de Diario';
  }
}

function setAuthUi(mode, label, user) {
  const dot = $('launcherSyncDot');
  const txt = $('launcherSyncText');
  const btn = $('btnLauncherAuth');
  const hint = $('panelScopeHint');
  if (dot) dot.className = `sync-dot ${mode === 'cloud' ? 'is-cloud' : mode === 'syncing' ? 'is-syncing' : ''}`.trim();
  if (txt) txt.textContent = label;
  if (btn) btn.textContent = user ? 'Cerrar sesión' : 'Iniciar sesión Google';
  if (hint) {
    hint.textContent = user
      ? 'Sesión activa · Resumen y copias leen nube + caché local'
      : 'Modo local · Inicia sesión Google para incluir también Firestore';
  }
}

async function handleGlobalBackup() {
  const btn = $('btnGlobalBackup');
  const includePrivateAi = Boolean($('chkIncludePrivateAi') && $('chkIncludePrivateAi').checked);
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Preparando copia…';
  }

  try {
    const nowIso = new Date().toISOString();
    const dateStamp = nowIso.slice(0, 10);
    const collections = {};
    const sources = {};

    // Core (solo lectura)
    const coreSnapshot = stripPrivateAi({ ...(ui.coreData || loadCoreData({ uid: ui.uid })), lastGlobalBackupAt: nowIso }, includePrivateAi);
    collections.core = coreSnapshot;
    sources.core = ui.uid ? 'cloud/local' : 'local';

    // Las 8 apps (estricto solo lectura)
    await Promise.all(
      SUITE_APPS.map(async (app) => {
        const res = await readSuiteAppDoc(app.slug, { uid: ui.uid });
        if (res.data) {
          collections[app.slug] = stripPrivateAi(res.data, includePrivateAi);
        }
        sources[app.slug] = res.source;
      })
    );

    const backupObj = {
      format: 'suitedocente-global-backup',
      schemaVersion: 1,
      exportedAt: nowIso,
      includesPrivateAi: includePrivateAi,
      sources,
      collections
    };

    const blob = new Blob([JSON.stringify(backupObj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `suitedocente-backup-${dateStamp}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1200);

    // Actualizar `lastGlobalBackupAt` en core_app (local + nube si hay sesión)
    const nextCore = normalizeCoreData(ui.coreData || loadCoreData({ uid: ui.uid }));
    nextCore.lastGlobalBackupAt = nowIso;
    ui.coreData = saveCoreData(nextCore, { uid: ui.uid, syncController: ui.sync });
    if (ui.sync && ui.sync.isConnected()) {
      await ui.sync.pushNow().catch(() => {});
    }

    await refreshStatusPanel();
    const countCols = Object.keys(collections).length;
    showToast(
      `Copia descargada (${countCols} colecciones${includePrivateAi ? ', incluye _privateAi' : ', sin _privateAi'}).`,
      'ok'
    );
  } catch {
    showToast('No se pudo generar la copia de seguridad global.', 'err');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Copia de seguridad global (JSON)';
    }
  }
}

function getCollectionLabel(slug) {
  if (slug === 'core') return 'Alumnado único y apoyos (core_app)';
  const found = SUITE_APPS.find((a) => a.slug === slug);
  return found ? `${found.name} (${found.collection})` : slug;
}

function openRestoreModal(payload) {
  const modal = $('modalGlobalRestore');
  const listEl = $('restoreCollectionsList');
  const metaEl = $('restoreMetaInfo');
  const warnAi = $('restorePrivateAiWarn');
  if (!modal || !listEl) return;

  const cols = payload && payload.collections && typeof payload.collections === 'object' ? payload.collections : {};
  const keys = Object.keys(cols).filter((k) => k === 'core' || SUITE_APPS.some((a) => a.slug === k));
  ui.restorePayload = payload;
  ui.restoreSelection = new Set(keys);

  if (metaEl) {
    const dt = payload.exportedAt ? new Date(payload.exportedAt).toLocaleString('es-ES') : 'Fecha desconocida';
    metaEl.textContent = `Copia de: ${dt} · Colecciones detectadas: ${keys.length}`;
  }
  if (warnAi) {
    warnAi.classList.toggle('hidden', !payload.includesPrivateAi);
  }

  listEl.innerHTML = keys.length
    ? keys.map((slug) => `
        <label class="restore-row">
          <span class="restore-row-left">
            <input type="checkbox" data-restore-slug="${escapeHtml(slug)}" checked>
            <span>
              <strong>${escapeHtml(getCollectionLabel(slug))}</strong>
              <small>${escapeHtml(summarizeCollectionCount(slug, cols[slug]))}</small>
            </span>
          </span>
          <span class="restore-badge">Sobrescribir</span>
        </label>
      `).join('')
    : '<p style="font-size:0.84rem; color:#64748b;">No se encontraron colecciones válidas en este archivo JSON.</p>';

  listEl.querySelectorAll('[data-restore-slug]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const s = cb.getAttribute('data-restore-slug');
      if (cb.checked) ui.restoreSelection.add(s);
      else ui.restoreSelection.delete(s);
      const confirmBtn = $('btnConfirmGlobalRestore');
      if (confirmBtn) confirmBtn.disabled = ui.restoreSelection.size === 0;
    });
  });

  const confirmBtn = $('btnConfirmGlobalRestore');
  if (confirmBtn) confirmBtn.disabled = keys.length === 0;
  modal.classList.remove('hidden');
}

function closeRestoreModal() {
  const modal = $('modalGlobalRestore');
  if (modal) modal.classList.add('hidden');
  ui.restorePayload = null;
  ui.restoreSelection.clear();
}

async function confirmGlobalRestore() {
  if (!ui.restorePayload || !ui.restoreSelection.size) return;
  const cols = ui.restorePayload.collections || {};
  const restorePrivateAi = Boolean(
    ui.restorePayload.includesPrivateAi &&
    $('chkRestorePrivateAi') &&
    $('chkRestorePrivateAi').checked
  );
  const slugs = Array.from(ui.restoreSelection);
  const btn = $('btnConfirmGlobalRestore');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Restaurando…';
  }

  let fsApp = null;
  let fsMod = null;
  if (ui.uid) {
    try {
      const [appM, fM] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`)
      ]);
      if (appM.getApps().length) {
        fsApp = fM.getFirestore(appM.getApps()[0]);
        fsMod = fM;
      }
    } catch {
      fsApp = null;
    }
  }

  let restored = 0;
  for (const slug of slugs) {
    const raw = cols[slug];
    if (!raw || typeof raw !== 'object') continue;
    const clean = stripPrivateAi(raw, restorePrivateAi);
    clean.updatedAt = new Date().toISOString();

    if (slug === 'core') {
      ui.coreData = saveCoreData(normalizeCoreData(clean), { uid: ui.uid, syncController: ui.sync });
      if (ui.sync && ui.sync.isConnected()) {
        await ui.sync.pushNow().catch(() => {});
      }
    } else {
      try {
        window.localStorage.setItem(`${slug}_datos`, JSON.stringify(clean));
      } catch {
        // Sin espacio o bloqueado
      }
      if (fsApp && fsMod && ui.uid) {
        try {
          const ref = fsMod.doc(fsApp, `${slug}_app`, ui.uid);
          const payload = { ...clean };
          if (!restorePrivateAi) {
            const snap = await fsMod.getDoc(ref);
            if (snap.exists() && snap.data()._privateAi) {
              payload._privateAi = snap.data()._privateAi;
            }
          }
          await fsMod.setDoc(ref, payload, { merge: false });
        } catch {
          // Local ya restaurado
        }
      }
    }
    restored += 1;
  }

  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Confirmar restauración';
  }
  closeRestoreModal();
  await refreshStatusPanel();
  showToast(`Restauradas ${restored} colección(es) correctamente.`, 'ok');
}

function setupCloud() {
  ui.sync = initCoreCloudSync({
    getState: () => ui.coreData || loadCoreData({ uid: ui.uid }),
    onRemoteState: (remoteData) => {
      ui.coreData = saveCoreData(remoteData, { uid: ui.uid, preserveTimestamp: true });
      refreshStatusPanel();
    },
    onStatusChange: (mode, label) => {
      setAuthUi(mode, label, ui.sync ? ui.sync.getUser() : null);
    },
    onAuthChange: (user) => {
      const nextUid = user ? user.uid : null;
      const changed = nextUid !== ui.uid;
      ui.uid = nextUid;
      setAuthUi(user ? 'cloud' : 'local', user ? `Nube · ${user.email ? user.email.split('@')[0] : 'Conectado'}` : 'Modo local aislado', user);
      if (changed) refreshStatusPanel();
    },
    onPermissionDenied: () => {
      showToast('Cuenta no autorizada para la nube. Continuando en modo local aislado.', 'warn');
    }
  });
  ui.sync.ensureInitialized().catch(() => {
    setAuthUi('local', 'Modo local aislado', null);
  });
}

function bindEvents() {
  const authBtn = $('btnLauncherAuth');
  if (authBtn) {
    authBtn.addEventListener('click', async () => {
      if (!ui.sync) return;
      if (ui.sync.getUser()) {
        await ui.sync.signOut();
        showToast('Sesión cerrada. Modo local aislado.');
        return;
      }
      try {
        const res = await ui.sync.signInWithGoogle();
        if (!res.ok) showToast('Configuración Firebase no disponible.', 'warn');
      } catch {
        showToast('Inicio de sesión no disponible en este dominio (normal en localhost).', 'warn');
      }
    });
  }

  const backupBtn = $('btnGlobalBackup');
  if (backupBtn) backupBtn.addEventListener('click', handleGlobalBackup);

  const restoreInput = $('inputGlobalRestore');
  const restoreBtn = $('btnGlobalRestore');
  if (restoreBtn && restoreInput) {
    restoreBtn.addEventListener('click', () => restoreInput.click());
    restoreInput.addEventListener('change', async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (!parsed || typeof parsed !== 'object' || !parsed.collections || typeof parsed.collections !== 'object') {
          showToast('El archivo no es una copia global válida de SuiteDocente.', 'err');
          return;
        }
        openRestoreModal(parsed);
      } catch {
        showToast('No se pudo leer el archivo JSON seleccionado.', 'err');
      }
    });
  }

  document.querySelectorAll('[data-close-restore]').forEach((el) => {
    el.addEventListener('click', closeRestoreModal);
  });
  const modal = $('modalGlobalRestore');
  if (modal) {
    modal.addEventListener('click', (ev) => {
      if (ev.target === modal) closeRestoreModal();
    });
  }
  const confirmBtn = $('btnConfirmGlobalRestore');
  if (confirmBtn) confirmBtn.addEventListener('click', confirmGlobalRestore);

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
      closeRestoreModal();
    }
  });
}

function init() {
  initTheme();
  const themeSlot = $('launcherThemeSlot');
  if (themeSlot && !themeSlot.querySelector('.sd-theme-toggle')) {
    themeSlot.appendChild(createThemeToggleButton({ variant: 'hero', showLabel: true }));
  }
  bindEvents();
  refreshStatusPanel();
  setupCloud();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
