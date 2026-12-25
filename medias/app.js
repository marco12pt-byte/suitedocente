import { createFirebaseSync, EMBEDDED_FIREBASE_CONFIG } from '../shared/firebase.js';
import { mountAppSwitcher } from '../shared/app-switcher.js';
import { cycleTheme, isDarkTheme, onThemeChange } from '../shared/theme.js';
import {
  fetchCoreDataForApp,
  getActiveGroups,
  getStudentsByGroup,
  getStudentSupportTags,
  openCoreSyncPreviewModal,
  renderSupportChipsHtml
} from '../shared/core-bridge.js';
import { extractGradesFromSuiteApp, readSuiteAppDoc } from '../shared/cross-reader.js';
import {
  CHART_LAYERS,
  baseChartOptions,
  computeTrend,
  createBarDataset,
  createLineDataset,
  createRefLineDataset,
  formatDecimal,
  getChartTheme,
  getOfficialBandCode,
  isValidScore,
  meanOrNull,
  renderKpiStrip,
  sdReferencePlugin,
  setChartEmptyState
} from '../shared/charts-theme.js';

const DIRECT_SYNC_APPS = [
  { slug: 'cuadernos', label: 'Cuadernos' },
  { slug: 'dictados', label: 'Dictados' },
  { slug: 'expresion', label: 'Expresión Oral y Escrita' },
  { slug: 'lectura', label: 'Lectura' },
  { slug: 'proyectos', label: 'Proyectos y Sociales' }
];

let coreData = null;
let directSyncScan = null; // { scannedAt, apps: [{ slug, label, source, records, skippedNullCount, scaleSummary, formulaSummary, matchedCodes, selected }] }

function extractGradeFromCoreGroup(group) {
  const m = `${(group && group.course) || ''} ${(group && group.name) || ''}`.match(/([1-6])\s*[º°.]?\s*(?:ep|primaria)/i);
  return m ? `${m[1]}º EP` : '3º EP';
}

function populateGroupCoreSelect() {
  const sel = $('grp-core-select');
  if (!sel) return;
  const groups = getActiveGroups(coreData || {});
  sel.innerHTML = '<option value="">No precargar</option>' +
    groups.map((g) => {
      const cnt = getStudentsByGroup(coreData, g.id, { includeInactive: false }).length;
      return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${cnt} códigos)</option>`;
    }).join('');
}

function refreshCoreData(uid = null) {
  return fetchCoreDataForApp({ uid })
    .then((data) => {
      coreData = data;
      populateGroupCoreSelect();
      if (ui.activeView === 'gradebook') renderGradebookView();
      return data;
    })
    .catch(() => coreData);
}

function openMediasCoreSync() {
  openCoreSyncPreviewModal({
    appTitle: 'Puente de Medias',
    coreData,
    showCreateGroupOption: true,
    createGroupLabel: 'Crear grupo nuevo si no coincide con ninguno existente',
    createGroupDefault: true,
    computePreview(selectedGroups, opts) {
      const lines = [];
      selectedGroups.forEach((g) => {
        const list = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        const match = state.groups.find((x) => x.name.toLowerCase() === g.name.toLowerCase());
        if (!match) {
          lines.push(opts.createMissingGroups
            ? `Nuevo grupo «${g.name}»: se precargarán ${list.length} código(s).`
            : `«${g.name}»: sin grupo coincidente (omitido).`);
          return;
        }
        const existing = new Set((match.codes || []).map((c) => c.toLowerCase()));
        const toAdd = list.filter((cs) => !existing.has(cs.code.toLowerCase())).length;
        lines.push(`«${match.name}»: +${toAdd} código(s) nuevo(s).`);
      });
      return { lines };
    },
    onConfirm(selectedGroups, opts) {
      let created = 0;
      let added = 0;
      selectedGroups.forEach((g) => {
        const list = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        let target = state.groups.find((x) => x.name.toLowerCase() === g.name.toLowerCase());
        if (!target) {
          if (!opts.createMissingGroups) return;
          target = { id: uid('grp'), name: g.name, grade: extractGradeFromCoreGroup(g), codes: [] };
          state.groups.push(target);
          created++;
        }
        const existing = new Set((target.codes || []).map((c) => c.toLowerCase()));
        list.forEach((cs) => {
          if (!existing.has(cs.code.toLowerCase())) {
            target.codes.push(cs.code);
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

async function runDirectSyncScan() {
  const btn = $('btn-direct-scan');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Escaneando…';
  }
  const activeGroup = getActiveGroup();
  const coreCodes = new Set();
  (coreData && Array.isArray(coreData.students) ? coreData.students : []).forEach((s) => {
    if (s.active !== false && s.code) coreCodes.add(String(s.code).trim().toLowerCase());
  });
  (activeGroup && Array.isArray(activeGroup.codes) ? activeGroup.codes : []).forEach((c) => {
    if (c) coreCodes.add(String(c).trim().toLowerCase());
  });

  const user = cloudSync && typeof cloudSync.getUser === 'function' ? cloudSync.getUser() : null;
  const uidVal = user ? user.uid : null;

  try {
    const apps = await Promise.all(
      DIRECT_SYNC_APPS.map(async (meta) => {
        const doc = await readSuiteAppDoc(meta.slug, { uid: uidVal });
        const extracted = extractGradesFromSuiteApp(meta.slug, doc.data, { sourceStorage: doc.source });
        const matchedSet = new Set();
        extracted.records.forEach((r) => {
          if (coreCodes.has(r.studentCode.toLowerCase())) matchedSet.add(r.studentCode.toLowerCase());
        });
        return {
          slug: meta.slug,
          label: meta.label,
          source: doc.source,
          records: extracted.records,
          skippedNullCount: extracted.skippedNullCount,
          scaleSummary: extracted.scaleSummary,
          formulaSummary: extracted.formulaSummary,
          matchedCodesCount: matchedSet.size,
          selected: extracted.records.length > 0
        };
      })
    );
    directSyncScan = { scannedAt: new Date().toISOString(), apps };
    renderDirectSyncPreview();
    const total = apps.reduce((acc, a) => acc + a.records.length, 0);
    showToast(`Vista previa lista: ${total} nota(s) detectadas en solo lectura.`, 'success');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Refrescar vista previa';
    }
  }
}

function renderDirectSyncPreview() {
  const box = $('direct-sync-preview');
  if (!box) return;
  if (!directSyncScan) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const activeGroup = getActiveGroup();
  const totalSelected = directSyncScan.apps
    .filter((a) => a.selected)
    .reduce((acc, a) => acc + a.records.length, 0);

  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="overflow-x-auto rounded-xl border border-slate-200 dark:border-zinc-800">
      <table class="w-full text-xs border-collapse">
        <thead>
          <tr class="bg-slate-50 dark:bg-zinc-950 text-slate-500 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
            <th class="p-2.5 text-left w-10">Inc.</th>
            <th class="p-2.5 text-left">App</th>
            <th class="p-2.5 text-left">Origen</th>
            <th class="p-2.5 text-right">Notas válidas</th>
            <th class="p-2.5 text-right">Coinc. grupo/core</th>
            <th class="p-2.5 text-left">Escala y conversión → 0–10</th>
          </tr>
        </thead>
        <tbody>
          ${directSyncScan.apps.map((a) => {
            const srcBadge = a.source === 'cloud'
              ? '<span class="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold">Nube</span>'
              : a.source === 'local'
                ? '<span class="px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 font-bold">Local</span>'
                : '<span class="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-500 font-semibold">Sin datos</span>';
            return `
              <tr class="border-b border-slate-100 dark:border-zinc-800/80 last:border-0">
                <td class="p-2.5">
                  <input type="checkbox" data-direct-app="${escapeHtml(a.slug)}" ${a.selected ? 'checked' : ''} ${a.records.length ? '' : 'disabled'} class="accent-teal-600 w-4 h-4">
                </td>
                <td class="p-2.5 font-bold">${escapeHtml(a.label)}</td>
                <td class="p-2.5">${srcBadge}</td>
                <td class="p-2.5 text-right font-mono font-bold">
                  ${a.records.length}
                  ${a.skippedNullCount ? `<div class="text-[10px] font-normal text-slate-400">(${a.skippedNullCount} null omit.)</div>` : ''}
                </td>
                <td class="p-2.5 text-right font-mono">${a.matchedCodesCount}</td>
                <td class="p-2.5">
                  <div class="font-semibold">${escapeHtml(a.scaleSummary)}</div>
                  <div class="text-[10px] text-slate-500 dark:text-zinc-400">${escapeHtml(a.formulaSummary)}</div>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <label class="inline-flex items-center gap-2 text-slate-600 dark:text-zinc-300">
        <input id="direct-sync-add-codes" type="checkbox" checked class="accent-teal-600">
        <span>Añadir automáticamente al grupo «${escapeHtml(activeGroup ? activeGroup.name : '')}» los códigos sincronizados que falten</span>
      </label>
      <button id="btn-direct-apply" type="button" class="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold shadow-sm disabled:opacity-40" ${totalSelected ? '' : 'disabled'}>
        Aplicar sincronización (${totalSelected} notas)
      </button>
    </div>
    <div class="text-[11px] text-slate-500 dark:text-zinc-400">
      Garantía: lectura estricta (0 escrituras en apps de origen), refresco idempotente por clave <code>directKey</code> sin duplicados y respeto total a <code>0,00</code> vs <code>—</code> (sin dato).
    </div>
  `;

  box.querySelectorAll('[data-direct-app]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const slug = cb.getAttribute('data-direct-app');
      const target = directSyncScan.apps.find((x) => x.slug === slug);
      if (target) target.selected = cb.checked;
      renderDirectSyncPreview();
    });
  });

  const applyBtn = $('btn-direct-apply');
  if (applyBtn) applyBtn.addEventListener('click', applyDirectSync);
}

function applyDirectSync() {
  if (!directSyncScan) return;
  const group = getActiveGroup();
  if (!group) return;
  const addMissingCodes = Boolean($('direct-sync-add-codes') && $('direct-sync-add-codes').checked);
  const selectedApps = directSyncScan.apps.filter((a) => a.selected && a.records.length > 0);
  if (!selectedApps.length) return;

  const existingByKey = new Map();
  state.evidences.forEach((ev, idx) => {
    if (ev.directKey) existingByKey.set(ev.directKey, idx);
  });
  const groupCodes = new Set((group.codes || []).map((c) => c.toLowerCase()));
  const nowIso = new Date().toISOString();
  let added = 0;
  let updated = 0;
  let addedCodes = 0;

  selectedApps.forEach((app) => {
    app.records.forEach((rec) => {
      const fullKey = `${rec.dedupKey}::${group.id}`;
      const payload = {
        id: existingByKey.has(fullKey) ? state.evidences[existingByKey.get(fullKey)].id : uid('dir'),
        groupId: group.id,
        subjectId: rec.subjectId,
        term: rec.term,
        categoryId: rec.categoryId,
        studentCode: rec.studentCode,
        score10: rec.score10,
        rawScore: typeof rec.rawScore === 'number' ? rec.rawScore : rec.score10,
        scaleLabel: rec.scaleLabel,
        sourceType: 'direct',
        sourceApp: rec.sourceApp,
        directKey: fullKey,
        importBatchId: `direct_${rec.sourceApp}_${group.id}`,
        sourceFileName: `${rec.sourceLabel} (${rec.sourceStorage === 'cloud' ? 'Firestore' : 'Local'})`,
        label: rec.activityLabel,
        note: `Sync directo · ${rec.formula}`,
        rawValuesCount: 1,
        rawValues: [rec.score10],
        importedAt: nowIso
      };
      if (existingByKey.has(fullKey)) {
        state.evidences[existingByKey.get(fullKey)] = payload;
        updated++;
      } else {
        state.evidences.push(payload);
        existingByKey.set(fullKey, state.evidences.length - 1);
        added++;
      }
      if (addMissingCodes && !groupCodes.has(rec.studentCode.toLowerCase())) {
        group.codes.push(rec.studentCode);
        groupCodes.add(rec.studentCode.toLowerCase());
        addedCodes++;
      }
    });
  });

  state.config.demoSeeded = false;
  saveState({ touchUpdatedAt: true, syncCloud: true });
  renderAll();
  showToast(
    `Sincronización directa: +${added} nueva(s), ${updated} actualizada(s)` +
    (addedCodes ? `, +${addedCodes} código(s) al grupo` : '') + '.',
    'success'
  );
  ui.activeView = 'gradebook';
  renderAll();
}

// ============================================================================
// 1. CONSTANTES DE AISLAMIENTO POR SLUG ('medias')
// ============================================================================
const SLUG = 'medias';
const SCHEMA_VERSION = 1;
const STORAGE_KEY_DATA = `${SLUG}_datos`;
const STORAGE_KEY_CONFIG = `${SLUG}_config`;
const STORAGE_KEY_CORRUPT = `${SLUG}_corrupto_backup`;
const DEFAULT_GROUP_ID = 'grp_3epa_demo';
const TERMS = ['T1', 'T2', 'T3'];
const DEFAULT_JUMP_THRESHOLD = 1.5;

const REPORTS_SLOTS_LENGUA = [
  { id: 'lectura', label: 'Lectura (Knowledge)' },
  { id: 'comprension', label: 'Comprensión (Knowledge)' },
  { id: 'escritura', label: 'Escritura (Knowledge)' },
  { id: 'trabajo', label: 'Trabajo / Dictados (CW)' },
  { id: 'cuaderno', label: 'Cuaderno (CW)' },
  { id: 'participar', label: 'Participar / Oral (CW)' },
  { id: 'ass', label: 'Assessments / Controles' },
  { id: 'other', label: 'Solo media global' }
];

const REPORTS_SLOTS_SOCIALES = [
  { id: 'entender', label: 'Entender / Contenidos' },
  { id: 'participar', label: 'Participar / Proyectos' },
  { id: 'cuaderno', label: 'Cuaderno (CW)' },
  { id: 'comportamiento', label: 'Comportam. / Coop.' },
  { id: 'ass', label: 'Assessments / Controles' },
  { id: 'other', label: 'Solo media global' }
];

const SOURCE_APP_LABELS = {
  cuadernos: 'Cuadernos',
  dictados: 'Dictados',
  expresion: 'Expresión',
  lectura: 'Lectura',
  proyectos: 'Proyectos',
  examenes: 'Exámenes',
  manual: 'Manual',
  generico: 'CSV genérico'
};

// ============================================================================
// 2. PERFILES CURRICULARES POR DEFECTO (ALINEADOS CON REPORTS)
// ============================================================================
function buildDefaultSubjects() {
  return [
    {
      id: 'lengua',
      name: 'Lengua / Spanish',
      reportsType: 'lengua',
      recalculateProportional: true,
      jumpThreshold: DEFAULT_JUMP_THRESHOLD,
      categories: [
        { id: 'lectura', name: 'Lectura', weight: 15, reportsSlot: 'lectura' },
        { id: 'comprension', name: 'Comprensión', weight: 15, reportsSlot: 'comprension' },
        { id: 'escritura', name: 'Escritura', weight: 15, reportsSlot: 'escritura' },
        { id: 'dictados', name: 'Dictados / Ortografía', weight: 10, reportsSlot: 'trabajo' },
        { id: 'cuaderno', name: 'Cuaderno', weight: 10, reportsSlot: 'cuaderno' },
        { id: 'expresion_oral', name: 'Expresión Oral', weight: 10, reportsSlot: 'participar' },
        { id: 'examenes', name: 'Exámenes / Controles', weight: 25, reportsSlot: 'ass' }
      ]
    },
    {
      id: 'sociales',
      name: 'Sociales',
      reportsType: 'sociales',
      recalculateProportional: true,
      jumpThreshold: DEFAULT_JUMP_THRESHOLD,
      categories: [
        { id: 'soc_contenidos', name: 'Comprensión de contenidos', weight: 25, reportsSlot: 'entender' },
        { id: 'soc_proyectos', name: 'Exposiciones / Proyectos', weight: 25, reportsSlot: 'participar' },
        { id: 'soc_cuaderno', name: 'Cuaderno', weight: 15, reportsSlot: 'cuaderno' },
        { id: 'soc_cooperativo', name: 'Comportamiento / Cooperativo', weight: 15, reportsSlot: 'comportamiento' },
        { id: 'soc_controles', name: 'Controles', weight: 20, reportsSlot: 'ass' }
      ]
    }
  ];
}

function getDefaultSubjectById(subjectId) {
  return buildDefaultSubjects().find((s) => s.id === subjectId) || buildDefaultSubjects()[0];
}

// ============================================================================
// 3. DATOS DEMO ANONIMIZADOS (updatedAt = null para no pisar Firestore)
// ============================================================================
function buildDemoState() {
  const now = Date.now();
  const day = 86400000;
  const iso = (daysAgo) => new Date(now - daysAgo * day).toISOString();

  const groups = [
    {
      id: DEFAULT_GROUP_ID,
      name: '3º EP · A',
      grade: '3º EP',
      codes: ['EP3-01', 'EP3-02', 'EP3-03', 'EP3-04', 'EP3-05', 'EP3-06']
    }
  ];

  const importBatches = [
    {
      id: 'batch_demo_lectura',
      sourceApp: 'lectura',
      fileName: 'Lectura_3EPA_T1_ejemplo.csv',
      label: 'Lectura T1 (ejemplo)',
      groupId: DEFAULT_GROUP_ID,
      subjectId: 'lengua',
      term: 'T1',
      categoryId: 'lectura',
      importedAt: iso(9),
      count: 6,
      scaleLabel: '0–10'
    },
    {
      id: 'batch_demo_dictados',
      sourceApp: 'dictados',
      fileName: 'Dictados_3EPA_T1_ejemplo.csv',
      label: 'Dictados T1 (ejemplo)',
      groupId: DEFAULT_GROUP_ID,
      subjectId: 'lengua',
      term: 'T1',
      categoryId: 'dictados',
      importedAt: iso(6),
      count: 5,
      scaleLabel: '0–10'
    },
    {
      id: 'batch_demo_cuadernos',
      sourceApp: 'cuadernos',
      fileName: 'Cuadernos_3EPA_T1_ejemplo.csv',
      label: 'Cuadernos T1 (ejemplo)',
      groupId: DEFAULT_GROUP_ID,
      subjectId: 'lengua',
      term: 'T1',
      categoryId: 'cuaderno',
      importedAt: iso(4),
      count: 6,
      scaleLabel: '0–10'
    },
    {
      id: 'batch_demo_proyectos',
      sourceApp: 'proyectos',
      fileName: 'Proyectos_Sociales_T1_ejemplo.csv',
      label: 'Proyectos T1 (ejemplo)',
      groupId: DEFAULT_GROUP_ID,
      subjectId: 'sociales',
      term: 'T1',
      categoryId: 'soc_proyectos',
      importedAt: iso(3),
      count: 6,
      scaleLabel: '0–10'
    }
  ];

  const ev = (id, subjectId, term, categoryId, studentCode, score10, sourceType, sourceApp, batchId, fileName, label, daysAgo, extra = {}) => ({
    id,
    groupId: DEFAULT_GROUP_ID,
    subjectId,
    term,
    categoryId,
    studentCode,
    score10: round2(score10),
    rawScore: extra.rawScore !== undefined ? extra.rawScore : round2(score10),
    scaleLabel: extra.scaleLabel || '0–10',
    sourceType,
    sourceApp,
    importBatchId: batchId || null,
    sourceFileName: fileName || '',
    label,
    note: extra.note || '',
    rawValuesCount: extra.rawValuesCount || 1,
    rawValues: extra.rawValues || [round2(score10)],
    importedAt: iso(daysAgo)
  });

  const evidences = [
    // T1 Lengua · EP3-01 (completo, perfil alto)
    ev('d_l1', 'lengua', 'T1', 'lectura', 'EP3-01', 9.0, 'csv', 'lectura', 'batch_demo_lectura', 'Lectura_3EPA_T1_ejemplo.csv', 'Fluidez T1', 9),
    ev('d_l2', 'lengua', 'T1', 'comprension', 'EP3-01', 8.5, 'csv', 'lectura', null, 'Comprension_T1_ejemplo.csv', 'Comprensión T1', 8),
    ev('d_l3', 'lengua', 'T1', 'escritura', 'EP3-01', 8.2, 'csv', 'expresion', null, 'Expresion_Escrita_T1.csv', 'Expresión escrita T1', 7),
    ev('d_l4', 'lengua', 'T1', 'dictados', 'EP3-01', 9.2, 'csv', 'dictados', 'batch_demo_dictados', 'Dictados_3EPA_T1_ejemplo.csv', 'Dictados T1 (media 2)', 6, { rawValuesCount: 2, rawValues: [9.0, 9.4] }),
    ev('d_l5', 'lengua', 'T1', 'cuaderno', 'EP3-01', 8.8, 'csv', 'cuadernos', 'batch_demo_cuadernos', 'Cuadernos_3EPA_T1_ejemplo.csv', 'Cuaderno T1', 4),
    ev('d_l6', 'lengua', 'T1', 'expresion_oral', 'EP3-01', 8.6, 'csv', 'expresion', null, 'Expresion_Oral_T1.csv', 'Exposición oral T1', 5),
    ev('d_l7', 'lengua', 'T1', 'examenes', 'EP3-01', 9.0, 'manual', 'manual', null, '', 'Control Tema 3', 2, { note: 'Excelente resolución de preguntas.' }),

    // T1 Lengua · EP3-02 (completo, perfil medio)
    ev('d_21', 'lengua', 'T1', 'lectura', 'EP3-02', 6.8, 'csv', 'lectura', 'batch_demo_lectura', 'Lectura_3EPA_T1_ejemplo.csv', 'Fluidez T1', 9),
    ev('d_22', 'lengua', 'T1', 'comprension', 'EP3-02', 6.5, 'csv', 'lectura', null, 'Comprension_T1_ejemplo.csv', 'Comprensión T1', 8),
    ev('d_23', 'lengua', 'T1', 'escritura', 'EP3-02', 6.0, 'csv', 'expresion', null, 'Expresion_Escrita_T1.csv', 'Expresión escrita T1', 7),
    ev('d_24', 'lengua', 'T1', 'dictados', 'EP3-02', 5.8, 'csv', 'dictados', 'batch_demo_dictados', 'Dictados_3EPA_T1_ejemplo.csv', 'Dictados T1', 6),
    ev('d_25', 'lengua', 'T1', 'cuaderno', 'EP3-02', 7.2, 'csv', 'cuadernos', 'batch_demo_cuadernos', 'Cuadernos_3EPA_T1_ejemplo.csv', 'Cuaderno T1', 4),
    ev('d_26', 'lengua', 'T1', 'expresion_oral', 'EP3-02', 7.5, 'csv', 'expresion', null, 'Expresion_Oral_T1.csv', 'Exposición oral T1', 5),
    ev('d_27', 'lengua', 'T1', 'examenes', 'EP3-02', 6.4, 'manual', 'manual', null, '', 'Control Tema 3', 2),

    // T1 Lengua · EP3-03 (0 explícito en dictados para distinguir de null)
    ev('d_31', 'lengua', 'T1', 'lectura', 'EP3-03', 5.5, 'csv', 'lectura', 'batch_demo_lectura', 'Lectura_3EPA_T1_ejemplo.csv', 'Fluidez T1', 9),
    ev('d_32', 'lengua', 'T1', 'comprension', 'EP3-03', 5.0, 'csv', 'lectura', null, 'Comprension_T1_ejemplo.csv', 'Comprensión T1', 8),
    ev('d_33', 'lengua', 'T1', 'escritura', 'EP3-03', 4.8, 'csv', 'expresion', null, 'Expresion_Escrita_T1.csv', 'Expresión escrita T1', 7),
    ev('d_34', 'lengua', 'T1', 'dictados', 'EP3-03', 0.0, 'csv', 'dictados', 'batch_demo_dictados', 'Dictados_3EPA_T1_ejemplo.csv', 'Dictado T1 (no presentado -> 0)', 6, { note: 'Ejemplo de cero explícito (computa como 0,00).' }),
    ev('d_35', 'lengua', 'T1', 'cuaderno', 'EP3-03', 6.0, 'csv', 'cuadernos', 'batch_demo_cuadernos', 'Cuadernos_3EPA_T1_ejemplo.csv', 'Cuaderno T1', 4),
    ev('d_36', 'lengua', 'T1', 'expresion_oral', 'EP3-03', 6.5, 'csv', 'expresion', null, 'Expresion_Oral_T1.csv', 'Exposición oral T1', 5),
    ev('d_37', 'lengua', 'T1', 'examenes', 'EP3-03', 5.2, 'manual', 'manual', null, '', 'Control Tema 3', 2),

    // T1 Lengua · EP3-04 (FALTA dictados -> null, para demostrar recálculo proporcional!)
    ev('d_41', 'lengua', 'T1', 'lectura', 'EP3-04', 8.0, 'csv', 'lectura', 'batch_demo_lectura', 'Lectura_3EPA_T1_ejemplo.csv', 'Fluidez T1', 9),
    ev('d_42', 'lengua', 'T1', 'comprension', 'EP3-04', 7.5, 'csv', 'lectura', null, 'Comprension_T1_ejemplo.csv', 'Comprensión T1', 8),
    ev('d_43', 'lengua', 'T1', 'escritura', 'EP3-04', 7.8, 'csv', 'expresion', null, 'Expresion_Escrita_T1.csv', 'Expresión escrita T1', 7),
    ev('d_45', 'lengua', 'T1', 'cuaderno', 'EP3-04', 8.5, 'csv', 'cuadernos', 'batch_demo_cuadernos', 'Cuadernos_3EPA_T1_ejemplo.csv', 'Cuaderno T1', 4),
    ev('d_46', 'lengua', 'T1', 'expresion_oral', 'EP3-04', 8.0, 'csv', 'expresion', null, 'Expresion_Oral_T1.csv', 'Exposición oral T1', 5),
    ev('d_47', 'lengua', 'T1', 'examenes', 'EP3-04', 7.2, 'manual', 'manual', null, '', 'Control Tema 3', 2),

    // T1 Lengua · EP3-05 (perfil con apoyo)
    ev('d_51', 'lengua', 'T1', 'lectura', 'EP3-05', 4.6, 'csv', 'lectura', 'batch_demo_lectura', 'Lectura_3EPA_T1_ejemplo.csv', 'Fluidez T1', 9),
    ev('d_52', 'lengua', 'T1', 'comprension', 'EP3-05', 4.2, 'csv', 'lectura', null, 'Comprension_T1_ejemplo.csv', 'Comprensión T1', 8),
    ev('d_54', 'lengua', 'T1', 'dictados', 'EP3-05', 3.8, 'csv', 'dictados', 'batch_demo_dictados', 'Dictados_3EPA_T1_ejemplo.csv', 'Dictados T1', 6),
    ev('d_55', 'lengua', 'T1', 'cuaderno', 'EP3-05', 5.5, 'csv', 'cuadernos', 'batch_demo_cuadernos', 'Cuadernos_3EPA_T1_ejemplo.csv', 'Cuaderno T1', 4),
    ev('d_57', 'lengua', 'T1', 'examenes', 'EP3-05', 4.0, 'manual', 'manual', null, '', 'Control Tema 3', 2),

    // T1 Lengua · EP3-06 (alto)
    ev('d_61', 'lengua', 'T1', 'lectura', 'EP3-06', 8.4, 'csv', 'lectura', 'batch_demo_lectura', 'Lectura_3EPA_T1_ejemplo.csv', 'Fluidez T1', 9),
    ev('d_62', 'lengua', 'T1', 'comprension', 'EP3-06', 8.0, 'csv', 'lectura', null, 'Comprension_T1_ejemplo.csv', 'Comprensión T1', 8),
    ev('d_63', 'lengua', 'T1', 'escritura', 'EP3-06', 7.9, 'csv', 'expresion', null, 'Expresion_Escrita_T1.csv', 'Expresión escrita T1', 7),
    ev('d_64', 'lengua', 'T1', 'dictados', 'EP3-06', 8.5, 'csv', 'dictados', 'batch_demo_dictados', 'Dictados_3EPA_T1_ejemplo.csv', 'Dictados T1', 6),
    ev('d_65', 'lengua', 'T1', 'cuaderno', 'EP3-06', 9.0, 'csv', 'cuadernos', 'batch_demo_cuadernos', 'Cuadernos_3EPA_T1_ejemplo.csv', 'Cuaderno T1', 4),
    ev('d_66', 'lengua', 'T1', 'expresion_oral', 'EP3-06', 8.8, 'csv', 'expresion', null, 'Expresion_Oral_T1.csv', 'Exposición oral T1', 5),
    ev('d_67', 'lengua', 'T1', 'examenes', 'EP3-06', 8.1, 'manual', 'manual', null, '', 'Control Tema 3', 2),

    // T2 Lengua (unos pocos registros para mostrar alerta de salto llamativo vs T1)
    ev('d_t2_1', 'lengua', 'T2', 'lectura', 'EP3-01', 9.2, 'manual', 'manual', null, '', 'Fluidez T2', 1),
    ev('d_t2_2', 'lengua', 'T2', 'examenes', 'EP3-02', 8.8, 'manual', 'manual', null, '', 'Control Tema 4 (gran mejora)', 1),

    // T1 Sociales
    ev('d_s11', 'sociales', 'T1', 'soc_contenidos', 'EP3-01', 8.5, 'manual', 'manual', null, '', 'Mapa físico T1', 4),
    ev('d_s12', 'sociales', 'T1', 'soc_proyectos', 'EP3-01', 9.0, 'csv', 'proyectos', 'batch_demo_proyectos', 'Proyectos_Sociales_T1_ejemplo.csv', 'Proyecto Ríos de España', 3),
    ev('d_s13', 'sociales', 'T1', 'soc_cuaderno', 'EP3-01', 8.8, 'csv', 'cuadernos', null, 'Cuadernos_Sociales_T1.csv', 'Cuaderno Sociales', 4),
    ev('d_s14', 'sociales', 'T1', 'soc_cooperativo', 'EP3-01', 9.2, 'csv', 'proyectos', 'batch_demo_proyectos', 'Proyectos_Sociales_T1_ejemplo.csv', 'Trabajo equipo', 3),
    ev('d_s15', 'sociales', 'T1', 'soc_controles', 'EP3-01', 8.2, 'manual', 'manual', null, '', 'Control U1', 2),

    ev('d_s22', 'sociales', 'T1', 'soc_proyectos', 'EP3-02', 7.4, 'csv', 'proyectos', 'batch_demo_proyectos', 'Proyectos_Sociales_T1_ejemplo.csv', 'Proyecto Ríos de España', 3),
    ev('d_s23', 'sociales', 'T1', 'soc_cuaderno', 'EP3-02', 7.0, 'csv', 'cuadernos', null, 'Cuadernos_Sociales_T1.csv', 'Cuaderno Sociales', 4),
    ev('d_s24', 'sociales', 'T1', 'soc_cooperativo', 'EP3-02', 7.8, 'csv', 'proyectos', 'batch_demo_proyectos', 'Proyectos_Sociales_T1_ejemplo.csv', 'Trabajo equipo', 3),

    ev('d_s32', 'sociales', 'T1', 'soc_proyectos', 'EP3-03', 6.5, 'csv', 'proyectos', 'batch_demo_proyectos', 'Proyectos_Sociales_T1_ejemplo.csv', 'Proyecto Ríos de España', 3),
    ev('d_s42', 'sociales', 'T1', 'soc_proyectos', 'EP3-04', 8.2, 'csv', 'proyectos', 'batch_demo_proyectos', 'Proyectos_Sociales_T1_ejemplo.csv', 'Proyecto Ríos de España', 3),
    ev('d_s52', 'sociales', 'T1', 'soc_proyectos', 'EP3-05', 5.8, 'csv', 'proyectos', 'batch_demo_proyectos', 'Proyectos_Sociales_T1_ejemplo.csv', 'Proyecto Ríos de España', 3),
    ev('d_s62', 'sociales', 'T1', 'soc_proyectos', 'EP3-06', 8.6, 'csv', 'proyectos', 'batch_demo_proyectos', 'Proyectos_Sociales_T1_ejemplo.csv', 'Proyecto Ríos de España', 3)
  ];

  return {
    version: SCHEMA_VERSION,
    updatedAt: null, // CRÍTICO: null en estado demo para no pisar Firestore
    isDemo: true,
    activeGroupId: DEFAULT_GROUP_ID,
    activeSubjectId: 'lengua',
    activeTerm: 'T1',
    subjects: buildDefaultSubjects(),
    groups,
    evidences,
    importBatches
  };
}

// ============================================================================
// 4. ESTADO GLOBAL Y UTILIDADES
// ============================================================================
const DEFAULT_CONFIG = {
  darkMode: false,
  firebaseConfig: null
};

const state = {
  updatedAt: null,
  isDemo: false,
  activeGroupId: DEFAULT_GROUP_ID,
  activeSubjectId: 'lengua',
  activeTerm: 'T1',
  subjects: buildDefaultSubjects(),
  groups: [],
  evidences: [],
  importBatches: [],
  config: { ...DEFAULT_CONFIG }
};

const ui = {
  activeView: 'gradebook', // gradebook | import | weights | analytics
  search: '',
  manualTab: 'single', // single | batch
  traceStudentCode: null,
  traceCategoryId: null,
  analyticsStudent: 'all',
  charts: { dist: null, cats: null, prog: null },
  importDraft: null // estado temporal del asistente CSV (NO se persiste)
};

let pendingConfirmAction = null;

const $ = (id) => document.getElementById(id);

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function formatNumEs(val, decimals = 2) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return Number(val).toFixed(decimals).replace('.', ',');
}

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatDateTimeEs(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeFileSlug(name) {
  return String(name || 'grupo')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'grupo';
}

function getOfficialGrade(score10) {
  if (score10 === null || score10 === undefined || Number.isNaN(score10)) {
    return { code: '—', label: 'Sin dato', badgeClass: 'bg-slate-100 text-slate-500 dark:bg-zinc-800 dark:text-zinc-400' };
  }
  if (score10 < 5) return { code: 'IN', label: 'Insuficiente', badgeClass: 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300' };
  if (score10 < 6) return { code: 'SU', label: 'Suficiente', badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300' };
  if (score10 < 7) return { code: 'BI', label: 'Bien', badgeClass: 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300' };
  if (score10 < 9) return { code: 'NT', label: 'Notable', badgeClass: 'bg-teal-100 text-teal-800 dark:bg-teal-500/20 dark:text-teal-300' };
  return { code: 'SB', label: 'Sobresaliente', badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300' };
}

function getReportsBand(pct) {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return 'Unassessed';
  if (pct >= 85) return 'Mastery (85–100%)';
  if (pct >= 70) return 'Secure (70–84%)';
  if (pct >= 50) return 'Expected (50–69%)';
  if (pct >= 35) return 'Working Towards (35–49%)';
  return 'Below Expected (<35%)';
}

function getActiveGroup() {
  return state.groups.find((g) => g.id === state.activeGroupId) || state.groups[0] || null;
}

function getActiveSubject() {
  return state.subjects.find((s) => s.id === state.activeSubjectId) || state.subjects[0];
}

function getSlotsForSubject(subject) {
  return subject && subject.reportsType === 'sociales' ? REPORTS_SLOTS_SOCIALES : REPORTS_SLOTS_LENGUA;
}

function getPreviousTerm(term) {
  if (term === 'T2') return 'T1';
  if (term === 'T3') return 'T2';
  return null;
}

function getWeightSum(subject) {
  return round2((subject?.categories || []).reduce((acc, c) => acc + (Number(c.weight) || 0), 0));
}

function showToast(message, type = 'success') {
  const container = $('toast-container');
  if (!container) return;
  const colors = {
    success: 'bg-teal-700 text-white border-teal-600',
    info: 'bg-slate-800 text-white border-slate-700',
    warn: 'bg-amber-600 text-white border-amber-500',
    error: 'bg-rose-600 text-white border-rose-500'
  };
  const el = document.createElement('div');
  el.className = `toast-enter pointer-events-auto max-w-sm px-4 py-2.5 rounded-xl border shadow-lg text-xs font-semibold ${colors[type] || colors.info}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3400);
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function openModal(id) {
  const el = $(id);
  if (!el) return;
  el.classList.remove('hidden');
  if (id !== 'modal-trace') {
    el.classList.add('flex');
  }
}

function closeModal(id) {
  const el = $(id);
  if (!el) return;
  el.classList.add('hidden');
  el.classList.remove('flex');
}

function askConfirm(title, message, onConfirm) {
  $('confirm-title').textContent = title;
  $('confirm-message').textContent = message;
  pendingConfirmAction = onConfirm;
  openModal('modal-confirm');
}

// ============================================================================
// 5. PERSISTENCIA SEGURA + FIREBASE SYNC (medias_app/{userId})
// ============================================================================
function safeReadStorage(key, backupIfCorrupt = false) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (_) {
      if (backupIfCorrupt) {
        try { window.localStorage.setItem(STORAGE_KEY_CORRUPT, raw); } catch (__) {}
      }
      return null;
    }
  } catch (_) {
    return null;
  }
}

function sanitizeConfigForStorage(cfg) {
  const src = cfg && typeof cfg === 'object' ? cfg : {};
  const fb = src.firebaseConfig && src.firebaseConfig.apiKey && src.firebaseConfig.projectId && src.firebaseConfig.authDomain
    ? src.firebaseConfig
    : null;
  return {
    darkMode: Boolean(src.darkMode),
    firebaseConfig: fb
  };
}

function sanitizeConfigForSync(cfg) {
  return { darkMode: Boolean(cfg && cfg.darkMode) };
}

function normalizeSubject(s) {
  const fallback = getDefaultSubjectById(s?.id);
  const cats = Array.isArray(s?.categories) && s.categories.length
    ? s.categories.map((c) => ({
        id: String(c.id || uid('cat')),
        name: String(c.name || 'Categoría').trim() || 'Categoría',
        weight: Math.max(0, round2(Number(c.weight) || 0)),
        reportsSlot: String(c.reportsSlot || 'other')
      }))
    : fallback.categories;
  return {
    id: String(s?.id || fallback.id),
    name: String(s?.name || fallback.name),
    reportsType: s?.reportsType === 'sociales' ? 'sociales' : 'lengua',
    recalculateProportional: s?.recalculateProportional !== false,
    jumpThreshold: clamp(Number(s?.jumpThreshold) || DEFAULT_JUMP_THRESHOLD, 0.5, 5),
    categories: cats
  };
}

function normalizeLoadedState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const subjects = Array.isArray(src.subjects) && src.subjects.length
    ? src.subjects.map(normalizeSubject)
    : buildDefaultSubjects();
  const groups = Array.isArray(src.groups) && src.groups.length
    ? src.groups.map((g) => ({
        id: String(g.id || uid('grp')),
        name: String(g.name || 'Grupo').trim() || 'Grupo',
        grade: String(g.grade || '3º EP'),
        codes: Array.from(new Set((Array.isArray(g.codes) ? g.codes : []).map((c) => String(c).trim()).filter(Boolean)))
      }))
    : [{ id: DEFAULT_GROUP_ID, name: '3º EP · A', grade: '3º EP', codes: [] }];

  const evidences = Array.isArray(src.evidences)
    ? src.evidences
        .filter((e) => e && e.studentCode && e.score10 !== null && e.score10 !== undefined && !Number.isNaN(Number(e.score10)))
        .map((e) => ({
          id: String(e.id || uid('ev')),
          groupId: String(e.groupId || groups[0].id),
          subjectId: String(e.subjectId || subjects[0].id),
          term: TERMS.includes(e.term) ? e.term : 'T1',
          categoryId: String(e.categoryId || ''),
          studentCode: String(e.studentCode).trim(),
          score10: clamp(round2(Number(e.score10)), 0, 10),
          rawScore: e.rawScore !== undefined && e.rawScore !== null ? Number(e.rawScore) : Number(e.score10),
          scaleLabel: String(e.scaleLabel || '0–10'),
          sourceType: e.sourceType === 'direct' ? 'direct' : (e.sourceType === 'csv' ? 'csv' : 'manual'),
          sourceApp: String(e.sourceApp || (e.sourceType === 'csv' ? 'generico' : 'manual')),
          directKey: e.directKey ? String(e.directKey) : null,
          importBatchId: e.importBatchId || null,
          sourceFileName: String(e.sourceFileName || ''),
          label: String(e.label || ''),
          note: String(e.note || ''),
          rawValuesCount: Math.max(1, Number(e.rawValuesCount) || 1),
          rawValues: Array.isArray(e.rawValues) ? e.rawValues.map((v) => Number(v)).filter((n) => !Number.isNaN(n)) : [Number(e.score10)],
          importedAt: e.importedAt || new Date().toISOString()
        }))
    : [];

  const importBatches = Array.isArray(src.importBatches)
    ? src.importBatches.filter((b) => b && b.id)
    : [];

  return {
    isDemo: Boolean(src.isDemo),
    subjects,
    groups,
    evidences,
    importBatches,
    activeGroupId: groups.some((g) => g.id === src.activeGroupId) ? src.activeGroupId : groups[0].id,
    activeSubjectId: subjects.some((s) => s.id === src.activeSubjectId) ? src.activeSubjectId : subjects[0].id,
    activeTerm: TERMS.includes(src.activeTerm) ? src.activeTerm : 'T1'
  };
}

function buildDataPayload() {
  return {
    version: SCHEMA_VERSION,
    updatedAt: state.updatedAt || null,
    isDemo: Boolean(state.isDemo),
    activeGroupId: state.activeGroupId,
    activeSubjectId: state.activeSubjectId,
    activeTerm: state.activeTerm,
    subjects: state.subjects,
    groups: state.groups,
    evidences: state.evidences,
    importBatches: state.importBatches
  };
}

function buildSyncPayload() {
  return {
    ...buildDataPayload(),
    config: sanitizeConfigForSync(state.config)
  };
}

function setSyncStatus(mode, label) {
  const dot = $('sync-dot');
  const txt = $('sync-text');
  if (txt) txt.textContent = label || 'Modo local aislado';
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

function saveState(opts = {}) {
  const touchUpdatedAt = opts.touchUpdatedAt !== false;
  const syncCloud = opts.syncCloud !== false;

  if (touchUpdatedAt) {
    state.updatedAt = new Date().toISOString();
    state.isDemo = false;
  }

  try {
    window.localStorage.setItem(STORAGE_KEY_DATA, JSON.stringify(buildDataPayload()));
    window.localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(sanitizeConfigForStorage(state.config)));
    if (!cloudSync.isConnected()) setSyncStatus('local', 'Modo local aislado');
  } catch (_) {
    if (!cloudSync.isConnected()) setSyncStatus('local', 'Sesión local (memoria)');
  }

  if (syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
    cloudSync.schedulePush();
  }
}

function loadInitialData() {
  const savedData = safeReadStorage(STORAGE_KEY_DATA, true);
  const savedConfig = safeReadStorage(STORAGE_KEY_CONFIG, false);
  state.config = sanitizeConfigForStorage(savedConfig || DEFAULT_CONFIG);

  if (savedData && Array.isArray(savedData.groups) && savedData.groups.length) {
    const norm = normalizeLoadedState(savedData);
    state.updatedAt = savedData.updatedAt || null;
    state.isDemo = Boolean(savedData.isDemo);
    state.subjects = norm.subjects;
    state.groups = norm.groups;
    state.evidences = norm.evidences;
    state.importBatches = norm.importBatches;
    state.activeGroupId = norm.activeGroupId;
    state.activeSubjectId = norm.activeSubjectId;
    state.activeTerm = norm.activeTerm;
  } else {
    const demo = buildDemoState();
    state.updatedAt = null; // No pisar Firestore
    state.isDemo = true;
    state.subjects = demo.subjects;
    state.groups = demo.groups;
    state.evidences = demo.evidences;
    state.importBatches = demo.importBatches;
    state.activeGroupId = demo.activeGroupId;
    state.activeSubjectId = demo.activeSubjectId;
    state.activeTerm = demo.activeTerm;
  }

  saveState({ touchUpdatedAt: false, syncCloud: false });
}

function applyRemoteData(remoteData) {
  if (!remoteData || typeof remoteData !== 'object') return;
  const norm = normalizeLoadedState(remoteData);
  state.subjects = norm.subjects;
  state.groups = norm.groups;
  state.evidences = norm.evidences;
  state.importBatches = norm.importBatches;
  state.activeGroupId = norm.activeGroupId;
  state.activeSubjectId = norm.activeSubjectId;
  state.activeTerm = norm.activeTerm;
  state.isDemo = Boolean(remoteData.isDemo);
  state.updatedAt = remoteData.updatedAt || state.updatedAt || null;

  if (remoteData.config && typeof remoteData.config === 'object') {
    state.config = sanitizeConfigForStorage({
      ...state.config,
      darkMode: Boolean(remoteData.config.darkMode)
    });
  }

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
  onRemotePrivateAi: () => {},
  getPrivateAiPayload: () => null,
  onSynced: () => {},
  onStatusChange: (mode, label) => setSyncStatus(mode, label),
  onAuthChange: (user) => {
    renderCloudModal();
    refreshCoreData(user ? user.uid : null);
  },
  onPermissionDenied: () => {
    showToast('Acceso denegado en Firestore. Revisa las reglas para medias_app/{userId}.', 'error');
  }
});

// ============================================================================
// 6. MOTOR DE CÁLCULO PONDERADO Y TRAZABILIDAD (distinción null vs 0)
// ============================================================================
function getCellEvidences(groupId, subjectId, term, categoryId, studentCode) {
  return state.evidences
    .filter((e) =>
      e.groupId === groupId &&
      e.subjectId === subjectId &&
      e.term === term &&
      e.categoryId === categoryId &&
      e.studentCode === studentCode
    )
    .sort((a, b) => Date.parse(b.importedAt || 0) - Date.parse(a.importedAt || 0));
}

function computeStudentSummary(groupId, subject, term, studentCode, includePrevTerm = true) {
  const catResults = {};
  const missingCats = [];
  const presentCats = [];
  const outlierCats = [];
  let weightedSum = 0;
  let presentWeight = 0;
  const totalWeight = getWeightSum(subject);

  subject.categories.forEach((cat) => {
    const evs = getCellEvidences(groupId, subject.id, term, cat.id, studentCode);
    if (!evs.length) {
      catResults[cat.id] = { score: null, evidences: [], count: 0 };
      if (cat.weight > 0) missingCats.push(cat);
    } else {
      const avg = evs.reduce((acc, e) => acc + Number(e.score10), 0) / evs.length;
      const cleanAvg = round2(avg);
      catResults[cat.id] = { score: cleanAvg, evidences: evs, count: evs.length };
      if (cat.weight > 0) {
        presentCats.push({ cat, score: cleanAvg });
        weightedSum += cleanAvg * cat.weight;
        presentWeight += cat.weight;
      }
    }
  });

  let weightedAvg = null;
  let formulaText = 'Sin evidencias evaluadas en este trimestre.';
  let modeNote = '';
  const denom = subject.recalculateProportional ? presentWeight : (totalWeight > 0 ? totalWeight : 100);

  if (presentCats.length > 0 && denom > 0) {
    weightedAvg = round2(weightedSum / denom);
    const numParts = presentCats.map(({ cat, score }) => `(${formatNumEs(score)} × ${cat.weight})`);
    if (subject.recalculateProportional) {
      formulaText = `[ ${numParts.join(' + ')} ] ÷ ${round2(presentWeight)} = ${formatNumEs(weightedAvg)} / 10`;
      if (missingCats.length > 0) {
        modeNote = `Recálculo proporcional activo: se excluyen sin penalizar ${missingCats.map((c) => `${c.name} (${c.weight}%)`).join(', ')}.`;
      }
    } else {
      const zeroParts = missingCats.map((c) => `(0,00 × ${c.weight})`);
      const allParts = [...numParts, ...zeroParts].join(' + ');
      formulaText = `[ ${allParts} ] ÷ ${round2(denom)} = ${formatNumEs(weightedAvg)} / 10`;
      if (missingCats.length > 0) {
        modeNote = `Sin recálculo proporcional: ${missingCats.length} categoría(s) sin dato computan como 0 sobre ${round2(denom)}%.`;
      }
    }
  }

  // Salto respecto al trimestre anterior
  let prevAvg = null;
  let prevDelta = null;
  let hasJumpAlert = false;
  if (includePrevTerm) {
    const prevTerm = getPreviousTerm(term);
    if (prevTerm && weightedAvg !== null) {
      const prevSummary = computeStudentSummary(groupId, subject, prevTerm, studentCode, false);
      if (prevSummary.weightedAvg !== null) {
        prevAvg = prevSummary.weightedAvg;
        prevDelta = round2(weightedAvg - prevAvg);
        if (Math.abs(prevDelta) >= (subject.jumpThreshold || DEFAULT_JUMP_THRESHOLD)) {
          hasJumpAlert = true;
        }
      }
    }
  }

  // Desviación llamativa en alguna categoría respecto a la propia media del alumno
  if (weightedAvg !== null) {
    presentCats.forEach(({ cat, score }) => {
      if (Math.abs(score - weightedAvg) >= 2.0) {
        outlierCats.push({ cat, score, diff: round2(score - weightedAvg) });
      }
    });
  }

  return {
    studentCode,
    catResults,
    missingCats,
    presentCats,
    presentWeight: round2(presentWeight),
    totalWeight: round2(totalWeight),
    weightedAvg,
    pct: weightedAvg !== null ? Math.round(weightedAvg * 10) : null,
    official: getOfficialGrade(weightedAvg),
    reportsBand: getReportsBand(weightedAvg !== null ? weightedAvg * 10 : null),
    formulaText,
    modeNote,
    prevAvg,
    prevDelta,
    hasJumpAlert,
    outlierCats
  };
}

function getAllCodesForGroup(group) {
  if (!group) return [];
  const set = new Set(group.codes || []);
  state.evidences.forEach((e) => {
    if (e.groupId === group.id) set.add(e.studentCode);
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
}

// ============================================================================
// 7. MOTOR DE IMPORTACIÓN CSV + DETECCIÓN DE 5 APPS + ESCUDO RGPD
// ============================================================================
function parseLocaleNumber(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s || /^(-|—|–|n\/a|na|sin\s*evaluar|sin\s*dato|\?)$/i.test(s)) return null;
  // Quitar sufijo % o "/10"
  s = s.replace(/\s*%$/, '').replace(/\s*\/\s*10$/, '').trim();
  // Manejar separador de miles/decimales
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function detectDelimiter(text) {
  const sample = String(text || '').split(/\r?\n/).filter((l) => l.trim()).slice(0, 8);
  const candidates = [';', ',', '\t'];
  let best = ';';
  let bestScore = -1;

  candidates.forEach((sep) => {
    const counts = sample.map((line) => {
      let inQ = false;
      let c = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQ && line[i + 1] === '"') i++;
          else inQ = !inQ;
        } else if (ch === sep && !inQ) {
          c++;
        }
      }
      return c;
    });
    const nonZero = counts.filter((c) => c > 0);
    if (!nonZero.length) return;
    const avg = nonZero.reduce((a, b) => a + b, 0) / counts.length;
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    const consistencyBonus = min === max ? 2 : 0;
    const score = avg + consistencyBonus;
    if (score > bestScore) {
      bestScore = score;
      best = sep;
    }
  });
  return best;
}

function parseCsvText(rawText, forcedSeparator = null) {
  let text = String(rawText || '');
  const hasBom = text.charCodeAt(0) === 0xFEFF;
  if (hasBom) text = text.slice(1);
  // También detectar UTF-8 BOM decodificado erróneamente como ï»¿
  if (text.startsWith('ï»¿')) text = text.slice(3);

  const sep = forcedSeparator || detectDelimiter(text);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === sep) {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r') {
        // esperar \n
      } else if (ch === '\n') {
        row.push(field.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);

  if (!rows.length) return { headers: [], rows: [], separator: sep, hasBom };

  const headers = rows[0].map((h, i) => h || `Columna ${i + 1}`);
  const dataRows = rows.slice(1).map((r) => {
    const padded = r.slice();
    while (padded.length < headers.length) padded.push('');
    return padded;
  });

  return { headers, rows: dataRows, separator: sep, hasBom };
}

function normHeader(h) {
  return String(h || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function findHeaderIdx(headers, patterns) {
  const normH = headers.map(normHeader);
  for (const pat of patterns) {
    const idx = normH.findIndex((h) => pat.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

function detectSourceAppProfile(headers, rows) {
  const normH = headers.map(normHeader);
  const has = (re) => normH.some((h) => re.test(h));

  // 1. Proyectos (proyectos/app.js)
  if (has(/producto final/) && has(/trabajo equipo/) && has(/nota final/)) {
    const termIdx = findHeaderIdx(headers, [/^trimestre$/]);
    const uniqueTerm = detectUniqueTerm(rows, termIdx);
    return {
      appId: 'proyectos',
      label: 'Proyectos y Sociales',
      codeIdx: findHeaderIdx(headers, [/codigo alumno/, /codigo/]),
      scoreIdx: findHeaderIdx(headers, [/nota final/]),
      scale: '0-10',
      subjectId: 'sociales',
      categoryId: 'soc_proyectos',
      term: uniqueTerm,
      dedup: 'average',
      filterColIdx: -1,
      hint: 'Detectado formato real de Proyectos y Sociales (puedes cambiar la columna Nota a "Trabajo Equipo (/10)" si quieres importarla en Cooperativo).'
    };
  }

  // 2. Lectura (lectura/app.js)
  if (has(/codigo alumno/) && has(/nota\s*\/?\s*10/) && (has(/ppm netas/) || has(/^tipo$/))) {
    const termIdx = findHeaderIdx(headers, [/^trimestre$/]);
    const typeIdx = findHeaderIdx(headers, [/^tipo$/]);
    const uniqueTerm = detectUniqueTerm(rows, termIdx);
    return {
      appId: 'lectura',
      label: 'Lectura (Fluidez y Comprensión)',
      codeIdx: findHeaderIdx(headers, [/codigo alumno/, /codigo/]),
      scoreIdx: findHeaderIdx(headers, [/nota\s*\/?\s*10/, /nota/]),
      scale: '0-10',
      subjectId: 'lengua',
      categoryId: 'lectura',
      term: uniqueTerm,
      dedup: 'average',
      filterColIdx: typeIdx,
      hint: 'Detectado formato real de Lectura. Usa el filtro de columna "Tipo" para separar Fluidez (→ Lectura) y Comprensión.'
    };
  }

  // 3. Expresión (expresion/app.js)
  if (has(/^modalidad$/) && (has(/detalle criterios/) || has(/^actividad$/)) && has(/nota \(sobre 10\)/)) {
    const modIdx = findHeaderIdx(headers, [/^modalidad$/]);
    return {
      appId: 'expresion',
      label: 'Expresión Oral y Escrita',
      codeIdx: findHeaderIdx(headers, [/alumno\/a/, /codigo/, /alumno/]),
      scoreIdx: findHeaderIdx(headers, [/nota \(sobre 10\)/, /nota/]),
      scale: '0-10',
      subjectId: 'lengua',
      categoryId: 'expresion_oral',
      term: null,
      dedup: 'average',
      filterColIdx: modIdx,
      hint: 'Detectado formato real de Expresión. Usa el filtro de columna "Modalidad" para separar Oral y Escrita.'
    };
  }

  // 4. Dictados (dictados/app.js)
  if (has(/tarea \/ dictado/) && has(/nota \(sobre 10\)/)) {
    return {
      appId: 'dictados',
      label: 'Dictados',
      codeIdx: findHeaderIdx(headers, [/alumno\/a/, /codigo/, /alumno/]),
      scoreIdx: findHeaderIdx(headers, [/nota \(sobre 10\)/, /nota/]),
      scale: '0-10',
      subjectId: 'lengua',
      categoryId: 'dictados',
      term: null,
      dedup: 'average',
      filterColIdx: -1,
      hint: 'Detectado formato real de Dictados. Si hay varios dictados por código se calcula su media.'
    };
  }

  // 5. Cuadernos (cuadernos/app.js)
  if (has(/alumnado \/ codigo/) && has(/nota \(1-10\)/)) {
    return {
      appId: 'cuadernos',
      label: 'Cuadernos',
      codeIdx: findHeaderIdx(headers, [/alumnado \/ codigo/, /codigo/]),
      scoreIdx: findHeaderIdx(headers, [/nota \(1-10\)/, /nota/]),
      scale: '0-10',
      subjectId: state.activeSubjectId,
      categoryId: state.activeSubjectId === 'sociales' ? 'soc_cuaderno' : 'cuaderno',
      term: null,
      dedup: 'average',
      filterColIdx: -1,
      hint: 'Detectado formato real de Cuadernos.'
    };
  }

  // 5.5. Exámenes (examenes/app.js)
  if (has(/codigo alumno/) && has(/^examen$/) && has(/nota \(?\/10\)?/)) {
    const termIdx = findHeaderIdx(headers, [/^trimestre$/]);
    const uniqueTerm = detectUniqueTerm(rows, termIdx);
    const areaIdx = findHeaderIdx(headers, [/^area$/, /^asignatura$/]);
    const sampleAreas = areaIdx >= 0 ? rows.map((r) => String(r[areaIdx] || '').trim()).filter(Boolean) : [];
    const isSociales = sampleAreas.length > 0 && sampleAreas.every((a) => /^(sociales|ciencias sociales)/i.test(a));
    return {
      appId: 'examenes',
      label: 'Exámenes',
      codeIdx: findHeaderIdx(headers, [/codigo alumno/, /codigo/]),
      scoreIdx: findHeaderIdx(headers, [/nota \(?\/10\)?/, /nota/]),
      scale: '0-10',
      subjectId: isSociales ? 'sociales' : 'lengua',
      categoryId: isSociales ? 'soc_controles' : 'examenes',
      term: uniqueTerm,
      dedup: 'average',
      filterColIdx: -1,
      hint: `Detectado formato real de Exámenes (${isSociales ? 'Sociales → Controles' : 'Lengua → Exámenes / Controles'}).`
    };
  }

  // 6. Genérico
  const codeIdx = Math.max(0, findHeaderIdx(headers, [/codigo/, /^id$/, /alumno\/a/, /alumnado/, /student/, /alumno/]));
  let scoreIdx = findHeaderIdx(headers, [/nota final/, /nota/, /media/, /score/, /grade/, /puntuacion/, /puntos/, /calificacion/]);
  if (scoreIdx === -1) {
    // Elegir la primera columna mayoritariamente numérica
    scoreIdx = headers.findIndex((_, i) => {
      if (i === codeIdx) return false;
      const vals = rows.slice(0, 15).map((r) => parseLocaleNumber(r[i])).filter((n) => n !== null);
      return vals.length >= Math.max(1, Math.min(3, rows.length));
    });
  }
  const nums = scoreIdx >= 0 ? rows.map((r) => parseLocaleNumber(r[scoreIdx])).filter((n) => n !== null) : [];
  const maxVal = nums.length ? Math.max(...nums) : 10;
  let scale = '0-10';
  if (nums.length && maxVal <= 4) scale = '0-4';
  else if (nums.length && maxVal > 10 && maxVal <= 100) scale = '0-100';

  return {
    appId: 'generico',
    label: 'CSV genérico',
    codeIdx,
    scoreIdx: scoreIdx >= 0 ? scoreIdx : Math.min(1, headers.length - 1),
    scale,
    subjectId: state.activeSubjectId,
    categoryId: getActiveSubject().categories[0]?.id || '',
    term: null,
    dedup: 'average',
    filterColIdx: -1,
    hint: `Formato genérico detectado. Escala sugerida automáticamente: ${scale === '0-100' ? '0–100%' : scale}.`
  };
}

function detectUniqueTerm(rows, termIdx) {
  if (termIdx === -1) return null;
  const terms = Array.from(new Set(rows.map((r) => String(r[termIdx] || '').trim().toUpperCase()).filter((t) => TERMS.includes(t))));
  return terms.length === 1 ? terms[0] : null;
}

function looksLikeAnonymousCode(val) {
  const s = String(val || '').trim();
  if (!s) return true;
  if (/^[A-Za-z0-9]{1,5}[-_]\d{1,4}(\s*\(ejemplo\))?$/i.test(s)) return true;
  if (/^\d{1,4}[A-Za-z]?$/i.test(s)) return true;
  if (/^[A-Za-z]{1,4}\d{1,4}$/i.test(s)) return true;
  if (/\d/.test(s) && s.split(/\s+/).length <= 2 && s.length <= 16 && !/@/.test(s)) return true;
  return false;
}

function looksLikeRealNameOrPII(val, headerIsNameLike = false) {
  const s = String(val || '').trim();
  if (!s || looksLikeAnonymousCode(s)) return false;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return true; // email
  if (/^\d{8}[A-Za-z]$/.test(s)) return true; // DNI
  if (/^(\+?\d[\d\s\-]{7,}\d)$/.test(s)) return true; // teléfono
  const words = s.split(/\s+/).filter(Boolean);
  const alphaOnly = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ'´\-]+$/;
  if (words.length >= 2 && words.every((w) => alphaOnly.test(w)) && s.length >= 6) {
    return true; // Nombre y apellidos
  }
  if (headerIsNameLike && words.length === 1 && alphaOnly.test(words[0]) && words[0].length >= 3) {
    return true;
  }
  return false;
}

function inspectCsvPrivacy(headers, rows) {
  const suspiciousHeaderRe = /(nombre|apellido|full\s*name|^name$|alumno|alumna|estudiante|familia|tutor|correo|email|e-mail|dni|nie|telefono|tlf|direccion)/i;
  const nonPersonalMetaHeaderRe = /^(area|asignatura|curso|trimestre|examen|calificacion|adaptacion)/;
  const explicitPiiRe = /(^[^\s@]+@[^\s@]+\.[^\s@]+$)|(^\d{8}[A-Za-z]$)|(^(\+?\d[\d\s\-]{7,}\d)$)/;
  const columns = [];

  headers.forEach((h, idx) => {
    const nh = normHeader(h);
    const headerSusp = suspiciousHeaderRe.test(nh);
    const sampleVals = rows.map((r) => String(r[idx] || '').trim()).filter(Boolean);
    const isNonPersonalMeta = nonPersonalMetaHeaderRe.test(nh);
    const hits = isNonPersonalMeta
      ? sampleVals.filter((v) => explicitPiiRe.test(v))
      : sampleVals.filter((v) => looksLikeRealNameOrPII(v, headerSusp));
    const isCodeHeader = /codigo|alumnado \/ codigo|alumno\/a/.test(nh);
    // Si es la cabecera típica de "Alumno/a" o "Alumnado / Código" pero TODOS los valores son códigos, NO dar falso positivo
    if (isCodeHeader && hits.length === 0) return;

    if (hits.length > 0 || (headerSusp && !isCodeHeader)) {
      columns.push({
        idx,
        header: h,
        reason: hits.length > 0
          ? `${hits.length} fila(s) parecen nombres/datos personales reales`
          : 'Cabecera sospechosa de contener nombres o datos personales',
        sampleCount: hits.length
      });
    }
  });

  return columns;
}

function convertToScale10(val, scale, customMin, customMax) {
  if (scale === '0-10') {
    const outOfRange = val < 0 || val > 10;
    return { score10: clamp(round2(val), 0, 10), outOfRange, label: '0–10' };
  }
  if (scale === '0-4') {
    const outOfRange = val < 0 || val > 4;
    return { score10: clamp(round2((val / 4) * 10), 0, 10), outOfRange, label: '0–4' };
  }
  if (scale === '0-100') {
    const outOfRange = val < 0 || val > 100;
    return { score10: clamp(round2(val / 10), 0, 10), outOfRange, label: '0–100%' };
  }
  const min = Number(customMin);
  const max = Number(customMax);
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return { score10: clamp(round2(val), 0, 10), outOfRange: true, label: 'Personalizada inválida' };
  }
  const outOfRange = val < min || val > max;
  const converted = ((val - min) / (max - min)) * 10;
  return { score10: clamp(round2(converted), 0, 10), outOfRange, label: `${min}–${max}` };
}

function buildImportPreview() {
  const draft = ui.importDraft;
  if (!draft) return null;

  const { headers, rows, privacyColumns } = draft;
  const codeIdx = draft.codeIdx;
  const scoreIdx = draft.scoreIdx;
  const filterColIdx = draft.filterColIdx;
  const filterVal = draft.filterVal;
  const targetGroup = state.groups.find((g) => g.id === draft.targetGroupId) || getActiveGroup();
  const targetSubject = state.subjects.find((s) => s.id === draft.targetSubjectId) || getActiveSubject();
  const existingCodes = new Set(getAllCodesForGroup(targetGroup));

  const codeColPrivacy = privacyColumns.find((c) => c.idx === codeIdx);
  const codeColIsIgnored = draft.ignoredPrivacyCols.has(codeIdx);

  const grouped = new Map();
  const ignored = [];
  const discrepancies = [];
  const pseudoMap = new Map();
  let pseudoCounter = 1;
  const gradePrefix = (targetGroup?.grade || 'EP').replace(/º\s*EP/i, '').trim();
  const codePrefix = /^\d+$/.test(gradePrefix) ? `EP${gradePrefix}-` : 'ALU-';

  let outOfRangeCount = 0;
  let privacySkippedCount = 0;
  let filteredOutCount = 0;

  if (codeColIsIgnored) {
    discrepancies.push('La columna seleccionada como Código está marcada como ignorada por privacidad RGPD. Elige otra columna o desmarca esa opción.');
  } else {
    rows.forEach((r, rowIndex) => {
      const lineNo = rowIndex + 2;
      if (filterColIdx >= 0 && filterVal && filterVal !== '__ALL__') {
        if (String(r[filterColIdx] || '').trim() !== filterVal) {
          filteredOutCount++;
          return;
        }
      }

      let rawCode = String(r[codeIdx] || '').trim();
      if (!rawCode) {
        ignored.push({ lineNo, reason: 'Código vacío' });
        return;
      }

      // Control RGPD si la columna código contiene posibles nombres reales
      const isNameLike = looksLikeRealNameOrPII(rawCode, Boolean(codeColPrivacy));
      let mappedCode = rawCode;
      let pseudonymized = false;
      if (isNameLike) {
        if (draft.codePiiAction === 'skip') {
          privacySkippedCount++;
          ignored.push({ lineNo, reason: 'Omitida por posible nombre real (RGPD)' });
          return;
        }
        if (draft.codePiiAction === 'pseudonymize') {
          if (!pseudoMap.has(rawCode)) {
            let candidate = `${codePrefix}${String(pseudoCounter).padStart(2, '0')}`;
            while (existingCodes.has(candidate) || Array.from(pseudoMap.values()).includes(candidate)) {
              pseudoCounter++;
              candidate = `${codePrefix}${String(pseudoCounter).padStart(2, '0')}`;
            }
            pseudoMap.set(rawCode, candidate);
            pseudoCounter++;
          }
          mappedCode = pseudoMap.get(rawCode);
          pseudonymized = true;
        }
      }

      const rawNum = parseLocaleNumber(r[scoreIdx]);
      if (rawNum === null) {
        ignored.push({ lineNo, reason: `Nota vacía o no numérica (${mappedCode})` });
        return;
      }

      const conv = convertToScale10(rawNum, draft.scale, draft.scaleMin, draft.scaleMax);
      if (conv.outOfRange) outOfRangeCount++;

      const entry = grouped.get(mappedCode) || {
        studentCode: mappedCode,
        values10: [],
        rawValues: [],
        scaleLabel: conv.label,
        outOfRange: false,
        pseudonymized
      };
      entry.values10.push(conv.score10);
      entry.rawValues.push(rawNum);
      if (conv.outOfRange) entry.outOfRange = true;
      grouped.set(mappedCode, entry);
    });
  }

  const finalRows = [];
  let duplicateGroups = 0;
  let newCodesCount = 0;
  let jumpCount = 0;

  Array.from(grouped.values())
    .sort((a, b) => a.studentCode.localeCompare(b.studentCode, 'es', { numeric: true }))
    .forEach((item) => {
      let score10;
      let rawAgg;
      if (draft.dedup === 'last') {
        score10 = item.values10[item.values10.length - 1];
        rawAgg = item.rawValues[item.rawValues.length - 1];
      } else if (draft.dedup === 'max') {
        score10 = Math.max(...item.values10);
        rawAgg = Math.max(...item.rawValues);
      } else {
        score10 = round2(item.values10.reduce((a, b) => a + b, 0) / item.values10.length);
        rawAgg = round2(item.rawValues.reduce((a, b) => a + b, 0) / item.rawValues.length);
      }
      if (item.values10.length > 1) duplicateGroups++;
      const isNewCode = !existingCodes.has(item.studentCode);
      if (isNewCode) newCodesCount++;

      let jumpDelta = null;
      if (targetGroup && targetSubject && !isNewCode) {
        const cur = computeStudentSummary(targetGroup.id, targetSubject, draft.targetTerm, item.studentCode, false);
        if (cur.weightedAvg !== null) {
          const diff = round2(score10 - cur.weightedAvg);
          if (Math.abs(diff) >= 2.5) {
            jumpDelta = diff;
            jumpCount++;
          }
        }
      }

      finalRows.push({
        studentCode: item.studentCode,
        rawAgg,
        rawValues: item.rawValues,
        valuesCount: item.values10.length,
        score10,
        scaleLabel: item.scaleLabel,
        outOfRange: item.outOfRange,
        isNewCode,
        pseudonymized: item.pseudonymized,
        jumpDelta
      });
    });

  if (outOfRangeCount > 0) {
    discrepancies.push(`${outOfRangeCount} fila(s) superan el rango de la escala seleccionada y se ajustaron al intervalo 0–10.`);
  }
  if (filteredOutCount > 0) {
    discrepancies.push(`${filteredOutCount} fila(s) se omiten por el filtro de columna "${headers[filterColIdx]} = ${filterVal}".`);
  }
  if (privacySkippedCount > 0) {
    discrepancies.push(`${privacySkippedCount} fila(s) omitidas por protección RGPD.`);
  }
  if (jumpCount > 0) {
    discrepancies.push(`${jumpCount} código(s) presentan una diferencia ≥ 2,5 puntos respecto a su media actual en ${draft.targetTerm}.`);
  }
  if (draft.scale === 'custom' && Number(draft.scaleMax) <= Number(draft.scaleMin)) {
    discrepancies.push('En la escala personalizada, el valor máximo debe ser mayor que el mínimo.');
  }

  const piiBlocked = Boolean(codeColPrivacy && codeColPrivacy.sampleCount > 0 && draft.codePiiAction === 'warn');

  return {
    finalRows,
    ignored,
    discrepancies,
    duplicateGroups,
    newCodesCount,
    filteredOutCount,
    outOfRangeCount,
    privacySkippedCount,
    piiBlocked,
    canConfirm: finalRows.length > 0 && !codeColIsIgnored && !piiBlocked && !(draft.scale === 'custom' && Number(draft.scaleMax) <= Number(draft.scaleMin))
  };
}

function loadRawCsvIntoWizard(rawText, fileName = 'pegado.csv') {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    showToast('Pega o sube un CSV antes de analizar.', 'warn');
    return;
  }
  const parsed = parseCsvText(rawText, null);
  if (parsed.headers.length < 2 || !parsed.rows.length) {
    showToast('El CSV necesita al menos una fila de cabecera, 2 columnas y 1 fila de datos.', 'error');
    return;
  }

  const detected = detectSourceAppProfile(parsed.headers, parsed.rows);
  const privacyColumns = inspectCsvPrivacy(parsed.headers, parsed.rows);
  const ignoredPrivacyCols = new Set();
  privacyColumns.forEach((c) => {
    if (c.idx !== detected.codeIdx) ignoredPrivacyCols.add(c.idx);
  });

  const targetSubject = state.subjects.find((s) => s.id === detected.subjectId) || getActiveSubject();
  const validCat = targetSubject.categories.some((c) => c.id === detected.categoryId)
    ? detected.categoryId
    : (targetSubject.categories[0]?.id || '');

  const filterColIdx = detected.filterColIdx;
  let filterVal = '__ALL__';
  if (filterColIdx >= 0) {
    const vals = Array.from(new Set(parsed.rows.map((r) => String(r[filterColIdx] || '').trim()).filter(Boolean)));
    if (vals.length === 1) filterVal = vals[0];
  }

  ui.importDraft = {
    rawText,
    fileName,
    separator: parsed.separator,
    hasBom: parsed.hasBom,
    headers: parsed.headers,
    rows: parsed.rows,
    detected,
    privacyColumns,
    ignoredPrivacyCols,
    codeIdx: detected.codeIdx >= 0 ? detected.codeIdx : 0,
    scoreIdx: detected.scoreIdx >= 0 ? detected.scoreIdx : Math.min(1, parsed.headers.length - 1),
    scale: detected.scale,
    scaleMin: 0,
    scaleMax: 5,
    dedup: detected.dedup || 'average',
    filterColIdx,
    filterVal,
    targetGroupId: state.activeGroupId,
    targetSubjectId: targetSubject.id,
    targetCategoryId: validCat,
    targetTerm: detected.term || state.activeTerm,
    label: `${detected.label} · ${detected.term || state.activeTerm}`,
    addNewCodes: true,
    replaceBatch: false,
    codePiiAction: 'warn' // warn | skip | pseudonymize
  };

  $('csv-file-meta').textContent = `${fileName} · ${parsed.rows.length} filas · separador "${parsed.separator === '\t' ? 'TAB' : parsed.separator}"${parsed.hasBom ? ' · UTF-8 BOM' : ''}`;
  renderImportWizard();
}

function reparseWizardWithSeparator(sep) {
  if (!ui.importDraft) return;
  const actualSep = sep === '\\t' ? '\t' : sep;
  const parsed = parseCsvText(ui.importDraft.rawText, actualSep);
  ui.importDraft.separator = actualSep;
  ui.importDraft.headers = parsed.headers;
  ui.importDraft.rows = parsed.rows;
  ui.importDraft.detected = detectSourceAppProfile(parsed.headers, parsed.rows);
  ui.importDraft.privacyColumns = inspectCsvPrivacy(parsed.headers, parsed.rows);
  ui.importDraft.codeIdx = clamp(ui.importDraft.detected.codeIdx, 0, Math.max(0, parsed.headers.length - 1));
  ui.importDraft.scoreIdx = clamp(ui.importDraft.detected.scoreIdx, 0, Math.max(0, parsed.headers.length - 1));
  renderImportWizard();
}

function confirmImportFromWizard() {
  const draft = ui.importDraft;
  if (!draft) return;
  const preview = buildImportPreview();
  if (!preview || !preview.canConfirm) {
    showToast('Revisa las alertas antes de confirmar la importación.', 'warn');
    return;
  }

  const group = state.groups.find((g) => g.id === draft.targetGroupId);
  if (!group) return;

  const batchId = uid('batch');
  const nowIso = new Date().toISOString();

  // Reemplazar previas si el usuario lo pidió
  if (draft.replaceBatch) {
    state.evidences = state.evidences.filter((e) => !(
      e.groupId === group.id &&
      e.subjectId === draft.targetSubjectId &&
      e.term === draft.targetTerm &&
      e.categoryId === draft.targetCategoryId &&
      e.sourceType === 'csv' &&
      e.sourceApp === draft.detected.appId
    ));
  }

  const codeSet = new Set(group.codes);
  preview.finalRows.forEach((row) => {
    if (draft.addNewCodes) codeSet.add(row.studentCode);
    state.evidences.push({
      id: uid('ev'),
      groupId: group.id,
      subjectId: draft.targetSubjectId,
      term: draft.targetTerm,
      categoryId: draft.targetCategoryId,
      studentCode: row.studentCode,
      score10: row.score10,
      rawScore: row.rawAgg,
      scaleLabel: row.scaleLabel,
      sourceType: 'csv',
      sourceApp: draft.detected.appId,
      importBatchId: batchId,
      sourceFileName: draft.fileName,
      label: draft.label.trim() || `${draft.detected.label} (${draft.targetTerm})`,
      note: row.valuesCount > 1
        ? `Agrupadas ${row.valuesCount} filas del CSV (${draft.dedup === 'average' ? 'media' : draft.dedup === 'max' ? 'máxima' : 'última'}).`
        : (row.pseudonymized ? 'Código seudonimizado durante la importación (RGPD).' : ''),
      rawValuesCount: row.valuesCount,
      rawValues: row.rawValues,
      importedAt: nowIso
    });
  });

  group.codes = Array.from(codeSet).sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));

  state.importBatches.unshift({
    id: batchId,
    sourceApp: draft.detected.appId,
    fileName: draft.fileName,
    label: draft.label.trim() || draft.detected.label,
    groupId: group.id,
    subjectId: draft.targetSubjectId,
    term: draft.targetTerm,
    categoryId: draft.targetCategoryId,
    importedAt: nowIso,
    count: preview.finalRows.length,
    scaleLabel: preview.finalRows[0]?.scaleLabel || draft.scale
  });

  state.activeGroupId = group.id;
  state.activeSubjectId = draft.targetSubjectId;
  state.activeTerm = draft.targetTerm;

  ui.importDraft = null;
  $('csv-paste-area').value = '';
  $('csv-file-meta').textContent = 'Importación completada.';
  $('csv-wizard-panel').classList.add('hidden');

  saveState({ touchUpdatedAt: true, syncCloud: true });
  ui.activeView = 'gradebook';
  renderAll();
  showToast(`${preview.finalRows.length} evidencia(s) importadas con trazabilidad completa.`);
}

// ============================================================================
// 8. EXPORTACIONES (TSV, BLOQUE REPORTS, TSV TRACKER REPORTS, CSV BOM, JSON)
// ============================================================================
function buildConsolidatedTableData() {
  const group = getActiveGroup();
  const subject = getActiveSubject();
  const codes = getAllCodesForGroup(group);
  const headers = [
    'Código',
    ...subject.categories.map((c) => `${c.name} (${c.weight}%)`),
    'Media (/10)',
    'Media (%)',
    'Calificación (Art. 22.2)',
    'Banda Reports',
    'Cálculo'
  ];
  const rows = codes.map((code) => {
    const s = computeStudentSummary(group.id, subject, state.activeTerm, code);
    return [
      code,
      ...subject.categories.map((c) => s.catResults[c.id].score !== null ? formatNumEs(s.catResults[c.id].score) : ''),
      s.weightedAvg !== null ? formatNumEs(s.weightedAvg) : '',
      s.pct !== null ? String(s.pct) : '',
      s.official.code,
      s.reportsBand,
      s.missingCats.length > 0 && subject.recalculateProportional ? 'Recalculada sin huecos' : (s.weightedAvg !== null ? 'Completa / fija' : 'Sin datos')
    ];
  });
  return { headers, rows };
}

function buildCsvConsolidatedString() {
  const { headers, rows } = buildConsolidatedTableData();
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return '\uFEFF' + [headers, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
}

function buildTsvString() {
  const { headers, rows } = buildConsolidatedTableData();
  const clean = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ');
  return [headers, ...rows].map((r) => r.map(clean).join('\t')).join('\n');
}

function buildReportsBlockText(targetCode, includeFormula) {
  const group = getActiveGroup();
  const subject = getActiveSubject();
  const codes = targetCode === 'all' ? getAllCodesForGroup(group) : [targetCode];
  if (!codes.length) return 'No hay códigos en el grupo actual.';

  const levelWord = (v) => v === null ? 'sin dato' : v >= 8.5 ? 'sólido' : v >= 7 ? 'bueno' : v >= 5 ? 'en desarrollo' : 'requiere apoyo';

  return codes.map((code) => {
    const s = computeStudentSummary(group.id, subject, state.activeTerm, code);
    const lines = [`[${code}] · ${subject.name} (${group.name} · ${state.activeTerm})`];
    if (s.weightedAvg === null) {
      lines.push('- Sin evidencias evaluadas en este trimestre.');
      return lines.join('\n');
    }
    if (includeFormula) {
      const catBits = subject.categories.map((c) => {
        const val = s.catResults[c.id].score;
        return `${c.name}: ${val !== null ? `${formatNumEs(val, 2)}/10` : '—'}`;
      });
      lines.push(`- Desglose: ${catBits.join(' | ')}`);
      lines.push(`- Media ponderada: ${formatNumEs(s.weightedAvg, 2)}/10 (${s.pct}%) · Art. 22.2: ${s.official.code} · Banda Reports: ${s.reportsBand}`);
      if (s.modeNote) lines.push(`- Nota cálculo: ${s.modeNote}`);
    } else {
      lines.push(`- Banda orientativa: ${s.reportsBand} (${s.official.code})`);
    }
    const strengths = s.presentCats.filter((x) => x.score >= 7.5).map((x) => x.cat.name);
    const support = s.presentCats.filter((x) => x.score < 5.5).map((x) => x.cat.name);
    const synth = [];
    if (strengths.length) synth.push(`destaca en ${strengths.join(', ')}`);
    if (support.length) synth.push(`requiere refuerzo en ${support.join(', ')}`);
    if (synth.length) lines.push(`- Síntesis observable: ${synth.join('; ')}.`);
    else lines.push(`- Síntesis observable: evolución ${levelWord(s.weightedAvg)}.`);
    if (s.hasJumpAlert && s.prevDelta !== null) {
      lines.push(`- Alerta variación: ${s.prevDelta > 0 ? '+' : ''}${formatNumEs(s.prevDelta)} respecto al trimestre anterior.`);
    }
    return lines.join('\n');
  }).join('\n\n');
}

function getSlotAvg(summary, subject, slotId) {
  const vals = subject.categories
    .filter((c) => c.reportsSlot === slotId)
    .map((c) => summary.catResults[c.id].score)
    .filter((v) => v !== null);
  if (!vals.length) return null;
  return round2(vals.reduce((a, b) => a + b, 0) / vals.length);
}

function buildReportsTrackerTsv(targetCode) {
  const group = getActiveGroup();
  const subject = getActiveSubject();
  const codes = targetCode === 'all' ? getAllCodesForGroup(group) : [targetCode];
  const n = (v) => (v === null || v === undefined ? '' : Number(v).toFixed(2));
  const v0 = (v) => (v === null || v === undefined ? 0 : Number(v));

  return codes.map((code) => {
    const s = computeStudentSummary(group.id, subject, state.activeTerm, code);
    const ass = getSlotAvg(s, subject, 'ass');
    const cuaderno = getSlotAvg(s, subject, 'cuaderno');

    if (subject.reportsType === 'sociales') {
      // Exactamente 13 números tras el código para reports/app.js parseBulkPasteText
      const comp = getSlotAvg(s, subject, 'comportamiento');
      const ent = getSlotAvg(s, subject, 'entender');
      const part = getSlotAvg(s, subject, 'participar');
      const ass1 = v0(ass);
      const ass2 = v0(ass);
      const assTot = Math.round(ass1 * 2 + ass2 * 2);
      const compV = v0(comp);
      const cuadV = v0(cuaderno);
      const cwTot = Math.round(compV * 2 + cuadV * 2);
      const total = s.pct !== null ? s.pct : Math.round(assTot + cwTot + v0(ent) + v0(part));
      return [
        code,
        n(ass1), n(ass1 * 2), n(ass2), n(ass2 * 2), String(assTot),
        n(compV), n(compV * 2), n(cuadV), n(cuadV * 2), String(cwTot),
        n(v0(ent)), n(v0(part)), String(total)
      ].join('\t');
    }

    // Lengua: exactamente 14 números tras el código para reports/app.js parseBulkPasteText
    const trabajo = getSlotAvg(s, subject, 'trabajo');
    const participar = getSlotAvg(s, subject, 'participar');
    const lectura = getSlotAvg(s, subject, 'lectura');
    const escritura = getSlotAvg(s, subject, 'escritura');
    const comprension = getSlotAvg(s, subject, 'comprension');
    const ass1 = v0(ass);
    const ass2 = v0(ass);
    const assTot = Math.round(ass1 * 2 + ass2 * 2);
    const cwTot = Math.round(v0(trabajo) + v0(participar) + v0(cuaderno));
    const knTot = Math.round(v0(lectura) + v0(escritura) + v0(comprension));
    const total = s.pct !== null ? s.pct : (assTot + cwTot + knTot);
    return [
      code,
      n(ass1), n(ass1 * 2), n(ass2), n(ass2 * 2), String(assTot),
      n(v0(trabajo)), n(v0(participar)), n(v0(cuaderno)), String(cwTot),
      n(v0(lectura)), n(v0(escritura)), n(v0(comprension)), String(knTot),
      String(total)
    ].join('\t');
  }).join('\n');
}

function exportBackupJson() {
  const payload = {
    app: 'SuiteDocente · Puente de Medias',
    slug: SLUG,
    exportedAt: new Date().toISOString(),
    ...buildDataPayload(),
    config: sanitizeConfigForSync(state.config)
  };
  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
    `puente_medias_backup_${new Date().toISOString().slice(0, 10)}.json`
  );
  showToast('Copia JSON descargada (sin claves privadas ni nombres).');
}

// ============================================================================
// 9. RENDERIZADO DE VISTAS
// ============================================================================
function renderNavAndHeader() {
  const group = getActiveGroup();
  const subject = getActiveSubject();
  const codes = getAllCodesForGroup(group);
  const weightSum = getWeightSum(subject);

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const active = btn.getAttribute('data-view') === ui.activeView;
    btn.className = 'nav-btn w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ' + (
      active
        ? 'bg-teal-50 dark:bg-teal-500/15 text-teal-800 dark:text-teal-200 ring-1 ring-teal-200/80 dark:ring-teal-500/30'
        : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70'
    );
  });

  $('nav-badge-students').textContent = String(codes.length);
  $('nav-badge-batches').textContent = String(state.importBatches.length);
  const wBadge = $('nav-badge-weight');
  wBadge.textContent = `${weightSum}%`;
  wBadge.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full ' + (
    Math.abs(weightSum - 100) < 0.01
      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
      : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
  );

  // Sidebar groups
  $('sidebar-groups-list').innerHTML = state.groups.map((g) => {
    const isAct = g.id === group?.id;
    const count = getAllCodesForGroup(g).length;
    return `
      <button type="button" data-select-group="${escapeHtml(g.id)}" class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
        isAct
          ? 'bg-slate-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
          : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800'
      }">
        <span class="truncate">${escapeHtml(g.name)}</span>
        <span class="text-[10px] opacity-75 shrink-0">${count}</span>
      </button>
    `;
  }).join('');

  const titles = {
    gradebook: ['Cuaderno de Medias', `${group ? group.name : '—'} · ${subject.name} · ${state.activeTerm}`],
    import: ['Importar CSV', 'Detección automática de apps, escudo RGPD y vista previa obligatoria'],
    weights: ['Pesos y Perfiles', 'Ponderaciones alineadas con Reports y gestión de grupos'],
    analytics: ['Analítica y Reports', `${group ? group.name : '—'} · ${subject.name} · ${state.activeTerm}`]
  };
  const [t, sub] = titles[ui.activeView] || titles.gradebook;
  $('topbar-title').textContent = t;
  $('topbar-subtitle').textContent = sub;

  ['gradebook', 'import', 'weights', 'analytics'].forEach((v) => {
    $(`view-${v}`)?.classList.toggle('hidden', ui.activeView !== v);
  });
}

function renderGradebookView() {
  const group = getActiveGroup();
  const subject = getActiveSubject();
  const allCodes = getAllCodesForGroup(group);
  const q = ui.search.trim().toLowerCase();
  const codes = q ? allCodes.filter((c) => c.toLowerCase().includes(q)) : allCodes;

  // Selectores de contexto
  $('ctx-group').innerHTML = state.groups.map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${g.grade})</option>`).join('');
  $('ctx-group').value = group?.id || '';

  $('ctx-subject').innerHTML = state.subjects.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');
  $('ctx-subject').value = subject.id;

  document.querySelectorAll('.term-btn').forEach((btn) => {
    const active = btn.getAttribute('data-term') === state.activeTerm;
    btn.className = 'term-btn px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ' + (
      active ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-600 dark:text-zinc-400 hover:bg-white dark:hover:bg-zinc-800'
    );
  });

  $('gb-toggle-recalc').checked = subject.recalculateProportional;
  $('demo-banner').classList.toggle('hidden', !state.isDemo);

  $('print-title').textContent = `Puente de Medias · ${group ? group.name : ''} · ${subject.name} (${state.activeTerm})`;
  $('print-subtitle').textContent = `Fecha: ${formatShortDate(new Date().toISOString())} · Recálculo proporcional: ${subject.recalculateProportional ? 'Sí (sin penalizar huecos)' : 'No'} · Solo códigos anónimos (RGPD)`;

  const weightSum = getWeightSum(subject);
  const warnEl = $('gb-weight-warning');
  if (Math.abs(weightSum - 100) >= 0.01) {
    warnEl.classList.remove('hidden');
    $('gb-weight-warning-text').textContent = `Los pesos de ${subject.name} suman ${formatNumEs(weightSum, 1)}% (se recomienda 100%). La media divide entre ${subject.recalculateProportional ? 'la suma de pesos evaluados' : formatNumEs(weightSum, 1)}.`;
  } else {
    warnEl.classList.add('hidden');
  }

  // Calcular resúmenes
  const summaries = allCodes.map((code) => computeStudentSummary(group.id, subject, state.activeTerm, code));
  const withAvg = summaries.filter((s) => s.weightedAvg !== null);
  const classAvg = withAvg.length ? round2(withAvg.reduce((a, b) => a + b.weightedAvg, 0) / withAvg.length) : null;
  const incompleteCount = summaries.filter((s) => s.presentCats.length > 0 && s.missingCats.length > 0).length;
  const jumpCount = summaries.filter((s) => s.hasJumpAlert).length;

  $('gb-kpis').innerHTML = `
    <div class="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200/80 dark:border-zinc-800 p-3.5 shadow-sm">
      <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Media del grupo</div>
      <div class="mt-1 flex items-baseline gap-2">
        <span class="text-2xl font-extrabold tabular-nums text-teal-700 dark:text-teal-300">${formatNumEs(classAvg)}</span>
        <span class="text-xs text-slate-400">/ 10</span>
      </div>
      <div class="text-[11px] text-slate-500 mt-0.5">${withAvg.length} de ${allCodes.length} con dato</div>
    </div>
    <div class="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200/80 dark:border-zinc-800 p-3.5 shadow-sm">
      <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Evidencias ${state.activeTerm}</div>
      <div class="mt-1 text-2xl font-extrabold tabular-nums">${state.evidences.filter((e) => e.groupId === group.id && e.subjectId === subject.id && e.term === state.activeTerm).length}</div>
      <div class="text-[11px] text-slate-500 mt-0.5">${subject.categories.length} categorías activas</div>
    </div>
    <div class="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200/80 dark:border-zinc-800 p-3.5 shadow-sm">
      <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Datos pendientes</div>
      <div class="mt-1 text-2xl font-extrabold tabular-nums ${incompleteCount ? 'text-amber-600 dark:text-amber-400' : ''}">${incompleteCount}</div>
      <div class="text-[11px] text-slate-500 mt-0.5">${subject.recalculateProportional ? 'Recalculados sin penalizar' : 'Computando huecos como 0'}</div>
    </div>
    <div class="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200/80 dark:border-zinc-800 p-3.5 shadow-sm">
      <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Alertas de salto</div>
      <div class="mt-1 text-2xl font-extrabold tabular-nums ${jumpCount ? 'text-rose-600 dark:text-rose-400' : ''}">${jumpCount}</div>
      <div class="text-[11px] text-slate-500 mt-0.5">Dif. ≥ ${formatNumEs(subject.jumpThreshold, 2)} vs trim. previo</div>
    </div>
  `;

  // Cabecera tabla
  $('gradebook-thead').innerHTML = `
    <tr class="bg-slate-50 dark:bg-zinc-950 border-b border-slate-200 dark:border-zinc-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">
      <th class="sticky-col-left bg-slate-50 dark:bg-zinc-950 text-left px-3.5 py-3 font-bold min-w-[110px] border-r border-slate-200/70 dark:border-zinc-800">Código</th>
      ${subject.categories.map((c) => `
        <th class="text-center px-2.5 py-2.5 font-bold min-w-[104px]">
          <div class="leading-tight text-slate-700 dark:text-zinc-200 normal-case tracking-normal text-xs">${escapeHtml(c.name)}</div>
          <div class="text-[10px] font-semibold text-teal-700 dark:text-teal-400 mt-0.5">${c.weight}%</div>
        </th>
      `).join('')}
      <th class="sticky-col-right bg-slate-50 dark:bg-zinc-950 text-center px-3.5 py-3 font-bold min-w-[118px] border-l border-slate-200/70 dark:border-zinc-800">Media / Art. 22.2</th>
    </tr>
  `;

  // Filas
  const filteredSummaries = summaries.filter((s) => codes.includes(s.studentCode));
  if (!filteredSummaries.length) {
    $('gradebook-tbody').innerHTML = `
      <tr>
        <td colspan="${subject.categories.length + 2}" class="px-6 py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
          No hay alumnos que mostrar. Añade códigos al grupo o importa un CSV.
        </td>
      </tr>
    `;
  } else {
    $('gradebook-tbody').innerHTML = filteredSummaries.map((s) => {
      const hasMissing = s.presentCats.length > 0 && s.missingCats.length > 0;
      return `
        <tr class="border-b border-slate-100 dark:border-zinc-800/80 hover:bg-slate-50/80 dark:hover:bg-zinc-800/40 transition-colors">
          <td class="sticky-col-left bg-white dark:bg-zinc-900 px-3.5 py-2.5 border-r border-slate-100 dark:border-zinc-800">
            <button type="button" data-trace-student="${escapeHtml(s.studentCode)}" class="text-left group w-full">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="font-mono font-bold text-xs text-slate-900 dark:text-zinc-100 group-hover:text-teal-700 dark:group-hover:text-teal-300">${escapeHtml(s.studentCode)}</span>
                ${renderSupportChipsHtml(getStudentSupportTags(coreData, s.studentCode, group ? group.name : ''), { compact: true })}
                ${hasMissing ? '<span class="w-2 h-2 rounded-full bg-amber-400 shrink-0" title="Faltan evidencias en alguna categoría"></span>' : ''}
                ${s.hasJumpAlert ? `<span class="w-2 h-2 rounded-full bg-rose-500 shrink-0" title="Salto de ${s.prevDelta > 0 ? '+' : ''}${formatNumEs(s.prevDelta)} respecto al trimestre anterior"></span>` : ''}
              </div>
              ${s.prevDelta !== null ? `<div class="text-[10px] font-semibold ${s.prevDelta >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${s.prevDelta >= 0 ? '▲' : '▼'} ${s.prevDelta > 0 ? '+' : ''}${formatNumEs(s.prevDelta)} vs prev.</div>` : ''}
            </button>
          </td>
          ${subject.categories.map((c) => {
            const cell = s.catResults[c.id];
            const isOutlier = s.outlierCats.some((o) => o.cat.id === c.id);
            if (cell.score === null) {
              return `
                <td class="px-1.5 py-2 text-center">
                  <button type="button" data-trace-student="${escapeHtml(s.studentCode)}" data-trace-cat="${escapeHtml(c.id)}" class="w-full py-1.5 px-2 rounded-lg text-xs font-medium text-slate-300 dark:text-zinc-600 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-600 transition-colors" title="Sin dato (null). Clic para añadir nota.">—</button>
                </td>
              `;
            }
            const isZero = cell.score === 0;
            const tone = isZero || cell.score < 5
              ? 'text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-500/10'
              : cell.score < 7
                ? 'text-amber-800 dark:text-amber-300 bg-amber-50/50 dark:bg-amber-500/10'
                : 'text-slate-800 dark:text-zinc-100 bg-teal-50/40 dark:bg-teal-500/10';
            const srcTag = cell.count > 1 ? `${cell.count}×` : (cell.evidences[0].sourceType === 'manual' ? 'M' : '');
            return `
              <td class="px-1.5 py-2 text-center">
                <button type="button" data-trace-student="${escapeHtml(s.studentCode)}" data-trace-cat="${escapeHtml(c.id)}" class="w-full py-1.5 px-2 rounded-lg tabular-nums text-xs font-bold ${tone} ${isOutlier ? 'ring-1 ring-amber-400/70' : ''} hover:ring-2 hover:ring-teal-500/60 transition-all" title="${cell.count} evidencia(s). Clic para desglose.">
                  <span>${formatNumEs(cell.score)}</span>
                  ${srcTag ? `<span class="ml-0.5 text-[9px] font-bold opacity-60 align-top">${srcTag}</span>` : ''}
                </button>
              </td>
            `;
          }).join('')}
          <td class="sticky-col-right bg-white dark:bg-zinc-900 px-3 py-2 text-center border-l border-slate-100 dark:border-zinc-800">
            <button type="button" data-trace-student="${escapeHtml(s.studentCode)}" class="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors" title="Clic para ver la fórmula exacta paso a paso">
              <span class="font-extrabold text-sm tabular-nums">${formatNumEs(s.weightedAvg)}</span>
              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded-md ${s.official.badgeClass}">${s.official.code}</span>
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  // Pie de medias por columna
  $('gradebook-tfoot').innerHTML = `
    <tr class="bg-slate-50/90 dark:bg-zinc-950/90 text-xs font-bold border-t border-slate-200 dark:border-zinc-800">
      <td class="sticky-col-left bg-slate-50 dark:bg-zinc-950 px-3.5 py-2.5 text-slate-600 dark:text-zinc-300 border-r border-slate-200/70 dark:border-zinc-800">Media grupo</td>
      ${subject.categories.map((c) => {
        const vals = summaries.map((s) => s.catResults[c.id].score).filter((v) => v !== null);
        const avg = vals.length ? round2(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
        return `<td class="px-2 py-2.5 text-center tabular-nums text-slate-700 dark:text-zinc-200">${formatNumEs(avg)}</td>`;
      }).join('')}
      <td class="sticky-col-right bg-slate-50 dark:bg-zinc-950 px-3 py-2.5 text-center tabular-nums text-teal-700 dark:text-teal-300 border-l border-slate-200/70 dark:border-zinc-800">${formatNumEs(classAvg)}</td>
    </tr>
  `;
}

function renderTraceDrawer(studentCode, focusCatId = null) {
  const group = getActiveGroup();
  const subject = getActiveSubject();
  if (!group || !studentCode) return;

  ui.traceStudentCode = studentCode;
  ui.traceCategoryId = focusCatId;

  const s = computeStudentSummary(group.id, subject, state.activeTerm, studentCode);
  $('trace-title').textContent = `${studentCode} · ${subject.name}`;
  $('trace-subtitle').textContent = `${group.name} · ${state.activeTerm} · Banda Reports: ${s.reportsBand}`;

  const catsToShow = focusCatId
    ? [subject.categories.find((c) => c.id === focusCatId), ...subject.categories.filter((c) => c.id !== focusCatId)].filter(Boolean)
    : subject.categories;

  const formulaHtml = `
    <div class="rounded-2xl border border-teal-200/80 dark:border-teal-500/30 bg-teal-50/60 dark:bg-teal-500/10 p-4 space-y-2">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-bold uppercase tracking-wider text-teal-800 dark:text-teal-200">Media ponderada exacta</span>
        <span class="inline-flex items-center gap-1.5">
          <span class="text-xl font-extrabold tabular-nums text-teal-900 dark:text-teal-100">${formatNumEs(s.weightedAvg)}</span>
          <span class="text-xs font-bold px-2 py-0.5 rounded-md ${s.official.badgeClass}">${s.official.code}</span>
        </span>
      </div>
      <div class="font-mono text-[11px] bg-white/80 dark:bg-zinc-950/70 rounded-xl p-2.5 border border-teal-200/60 dark:border-teal-500/20 break-words leading-relaxed">
        ${escapeHtml(s.formulaText)}
      </div>
      ${s.modeNote ? `<p class="text-[11px] text-teal-900/90 dark:text-teal-200">${escapeHtml(s.modeNote)}</p>` : ''}
      ${s.hasJumpAlert && s.prevDelta !== null ? `<p class="text-[11px] font-semibold text-rose-700 dark:text-rose-300">Alerta de salto: ${s.prevDelta > 0 ? '+' : ''}${formatNumEs(s.prevDelta)} respecto a la media del trimestre anterior (${formatNumEs(s.prevAvg)}).</p>` : ''}
    </div>
  `;

  const quickAddHtml = `
    <form id="form-trace-quick-add" class="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 p-3.5 space-y-2.5">
      <div class="text-xs font-bold">Añadir evidencia manual rápida</div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <select id="trace-add-cat" class="sm:col-span-2 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold">
          ${subject.categories.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === focusCatId ? 'selected' : ''}>${escapeHtml(c.name)} (${c.weight}%)</option>`).join('')}
        </select>
        <input id="trace-add-score" type="number" step="0.05" min="0" max="10" required placeholder="Nota 0–10" class="rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-bold tabular-nums" />
      </div>
      <div class="flex gap-2">
        <input id="trace-add-label" type="text" placeholder="Concepto (ej. Examen oral, ajuste...)" class="flex-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs" />
        <button type="submit" class="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold shrink-0">Añadir</button>
      </div>
    </form>
  `;

  const breakdownHtml = catsToShow.map((cat) => {
    const res = s.catResults[cat.id];
    const isFocused = cat.id === focusCatId;
    return `
      <div class="rounded-2xl border ${isFocused ? 'border-teal-400 dark:border-teal-500/60 ring-1 ring-teal-200 dark:ring-teal-500/20' : 'border-slate-200 dark:border-zinc-800'} p-3.5 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <div>
            <span class="text-xs font-bold">${escapeHtml(cat.name)}</span>
            <span class="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-slate-500">${cat.weight}%</span>
          </div>
          <span class="text-sm font-extrabold tabular-nums ${res.score === null ? 'text-slate-400' : (res.score < 5 ? 'text-rose-600 dark:text-rose-400' : 'text-teal-700 dark:text-teal-300')}">
            ${res.score === null ? 'Sin dato (null)' : `${formatNumEs(res.score)} / 10`}
          </span>
        </div>
        ${res.evidences.length ? `
          <div class="space-y-1.5">
            ${res.evidences.map((ev) => `
              <div class="rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-100 dark:border-zinc-800 px-3 py-2 text-[11px] flex items-start justify-between gap-2">
                <div class="min-w-0 space-y-0.5">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="px-1.5 py-0.5 rounded font-bold text-[10px] ${ev.sourceType === 'csv' ? 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300' : 'bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-300'}">
                      ${escapeHtml(SOURCE_APP_LABELS[ev.sourceApp] || ev.sourceApp)}
                    </span>
                    <span class="font-semibold text-slate-700 dark:text-zinc-200 truncate">${escapeHtml(ev.label || 'Evidencia')}</span>
                  </div>
                  <div class="text-slate-500 dark:text-zinc-400">
                    ${ev.sourceFileName ? `Archivo: <code class="font-mono">${escapeHtml(ev.sourceFileName)}</code> · ` : ''}
                    ${formatDateTimeEs(ev.importedAt)}
                    ${ev.scaleLabel && ev.scaleLabel !== '0–10' ? ` · Origen: ${formatNumEs(ev.rawScore)} (${escapeHtml(ev.scaleLabel)}) → ${formatNumEs(ev.score10)}/10` : ''}
                  </div>
                  ${ev.rawValuesCount > 1 ? `<div class="text-slate-500 dark:text-zinc-400">Valores agrupados (${ev.rawValuesCount}): ${ev.rawValues.map((v) => formatNumEs(v)).join(', ')}</div>` : ''}
                  ${ev.note ? `<div class="italic text-slate-600 dark:text-zinc-300">${escapeHtml(ev.note)}</div>` : ''}
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <input type="number" step="0.05" min="0" max="10" value="${ev.score10}" data-edit-ev-score="${escapeHtml(ev.id)}" class="w-16 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1.5 py-1 text-xs font-bold text-center tabular-nums" title="Editar nota" />
                  <button type="button" data-del-ev="${escapeHtml(ev.id)}" class="p-1 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10" title="Eliminar evidencia" aria-label="Eliminar evidencia">
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                  </button>
                </div>
              </div>
            `).join('')}
          </div>
        ` : '<div class="text-[11px] text-slate-400">Sin evidencias registradas en esta categoría.</div>'}
      </div>
    `;
  }).join('');

  $('trace-body').innerHTML = formulaHtml + quickAddHtml + breakdownHtml;

  $('form-trace-quick-add')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const catId = $('trace-add-cat').value;
    const score = parseLocaleNumber($('trace-add-score').value);
    if (score === null || score < 0 || score > 10) {
      showToast('Introduce una nota válida entre 0 y 10.', 'warn');
      return;
    }
    state.evidences.push({
      id: uid('ev'),
      groupId: group.id,
      subjectId: subject.id,
      term: state.activeTerm,
      categoryId: catId,
      studentCode,
      score10: round2(score),
      rawScore: round2(score),
      scaleLabel: '0–10',
      sourceType: 'manual',
      sourceApp: 'manual',
      importBatchId: null,
      sourceFileName: '',
      label: $('trace-add-label').value.trim() || 'Nota manual',
      note: '',
      rawValuesCount: 1,
      rawValues: [round2(score)],
      importedAt: new Date().toISOString()
    });
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    renderTraceDrawer(studentCode, catId);
    showToast('Evidencia manual añadida.');
  });

  openModal('modal-trace');
}

function renderImportWizard() {
  const draft = ui.importDraft;
  const panel = $('csv-wizard-panel');
  if (!draft) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');

  // Banner app detectada
  $('csv-detected-banner').innerHTML = `
    <div>
      <strong class="text-teal-900 dark:text-teal-200">Origen detectado: ${escapeHtml(draft.detected.label)}</strong>
      <span class="text-teal-800/80 dark:text-teal-300/80 ml-1.5">${escapeHtml(draft.detected.hint)}</span>
    </div>
    <span class="px-2 py-0.5 rounded-full bg-white/80 dark:bg-zinc-900 text-teal-800 dark:text-teal-300 font-bold">${draft.rows.length} filas</span>
  `;

  // Escudo RGPD
  const pWarn = $('csv-privacy-warning');
  if (draft.privacyColumns.length > 0) {
    const codeIsSuspect = draft.privacyColumns.find((c) => c.idx === draft.codeIdx && c.sampleCount > 0);
    pWarn.classList.remove('hidden');
    pWarn.innerHTML = `
      <div class="flex items-start gap-2.5">
        <svg class="w-5 h-5 text-amber-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
        <div class="space-y-2 flex-1 text-xs text-amber-950 dark:text-amber-100">
          <div class="font-bold">Aviso de Privacidad RGPD — Posibles datos personales detectados</div>
          <p class="leading-relaxed">Las columnas no mapeadas nunca se guardan. Marca las columnas que quieras ignorar explícitamente antes de importar:</p>
          <div class="flex flex-wrap gap-2">
            ${draft.privacyColumns.map((c) => `
              <label class="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white/80 dark:bg-zinc-900 border border-amber-300 dark:border-amber-500/40 cursor-pointer">
                <input type="checkbox" data-ignore-priv-col="${c.idx}" ${draft.ignoredPrivacyCols.has(c.idx) ? 'checked' : ''} class="rounded accent-amber-600 w-3.5 h-3.5" />
                <span><strong>${escapeHtml(c.header)}</strong> <span class="text-[10px] opacity-75">(${escapeHtml(c.reason)})</span></span>
              </label>
            `).join('')}
          </div>
          ${codeIsSuspect ? `
            <div class="mt-2 pt-2 border-t border-amber-300/70 dark:border-amber-500/30 space-y-1.5">
              <div class="font-bold">La columna elegida como Código ("${escapeHtml(codeIsSuspect.header)}") contiene texto que parece nombres reales. Elige cómo proceder para cumplir RGPD:</div>
              <div class="flex flex-wrap gap-3">
                <label class="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                  <input type="radio" name="pii-code-action" value="pseudonymize" ${draft.codePiiAction === 'pseudonymize' ? 'checked' : ''} class="accent-teal-600" />
                  Seudonimizar a códigos (EP-01, EP-02…)
                </label>
                <label class="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                  <input type="radio" name="pii-code-action" value="skip" ${draft.codePiiAction === 'skip' ? 'checked' : ''} class="accent-teal-600" />
                  Omitir esas filas
                </label>
                <label class="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="radio" name="pii-code-action" value="warn" ${draft.codePiiAction === 'warn' ? 'checked' : ''} class="accent-amber-600" />
                  Mantener bloqueado hasta cambiar columna
                </label>
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  } else {
    pWarn.classList.add('hidden');
    pWarn.innerHTML = '';
  }

  // Selectores de mapeo
  $('imp-sep').value = draft.separator === '\t' ? '\\t' : draft.separator;
  const colOpts = draft.headers.map((h, i) => `<option value="${i}">${escapeHtml(h)}${draft.ignoredPrivacyCols.has(i) ? ' [Ignorada RGPD]' : ''}</option>`).join('');
  $('imp-col-code').innerHTML = colOpts;
  $('imp-col-code').value = String(draft.codeIdx);
  $('imp-col-score').innerHTML = colOpts;
  $('imp-col-score').value = String(draft.scoreIdx);
  $('imp-scale').value = draft.scale;
  $('imp-custom-scale-row').classList.toggle('hidden', draft.scale !== 'custom');
  $('imp-scale-min').value = draft.scaleMin;
  $('imp-scale-max').value = draft.scaleMax;
  $('imp-dedup').value = draft.dedup;

  // Filtro opcional (Tipo / Modalidad o cualquier columna con <=8 valores únicos)
  const filterableCols = draft.headers.map((h, i) => {
    const vals = Array.from(new Set(draft.rows.map((r) => String(r[i] || '').trim()).filter(Boolean)));
    return { idx: i, header: h, vals };
  }).filter((c) => c.vals.length >= 2 && c.vals.length <= 8 && c.idx !== draft.codeIdx && c.idx !== draft.scoreIdx);

  const filterRow = $('imp-filter-row');
  if (filterableCols.length > 0) {
    filterRow.classList.remove('hidden');
    $('imp-filter-col').innerHTML = '<option value="-1">Sin filtro (todas las filas)</option>' +
      filterableCols.map((c) => `<option value="${c.idx}">${escapeHtml(c.header)}</option>`).join('');
    $('imp-filter-col').value = filterableCols.some((c) => c.idx === draft.filterColIdx) ? String(draft.filterColIdx) : '-1';
    const selCol = filterableCols.find((c) => c.idx === Number($('imp-filter-col').value));
    if (selCol) {
      $('imp-filter-val').innerHTML = '<option value="__ALL__">Todos los valores</option>' +
        selCol.vals.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
      $('imp-filter-val').value = selCol.vals.includes(draft.filterVal) ? draft.filterVal : '__ALL__';
      $('imp-filter-val').disabled = false;
    } else {
      $('imp-filter-val').innerHTML = '<option value="__ALL__">—</option>';
      $('imp-filter-val').disabled = true;
    }
  } else {
    filterRow.classList.add('hidden');
  }

  // Destino
  $('imp-target-group').innerHTML = state.groups.map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`).join('');
  $('imp-target-group').value = draft.targetGroupId;
  $('imp-target-subject').innerHTML = state.subjects.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');
  $('imp-target-subject').value = draft.targetSubjectId;
  const sub = state.subjects.find((s) => s.id === draft.targetSubjectId) || getActiveSubject();
  $('imp-target-category').innerHTML = sub.categories.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} (${c.weight}%)</option>`).join('');
  if (!sub.categories.some((c) => c.id === draft.targetCategoryId)) {
    draft.targetCategoryId = sub.categories[0]?.id || '';
  }
  $('imp-target-category').value = draft.targetCategoryId;
  $('imp-target-term').value = draft.targetTerm;
  $('imp-label').value = draft.label;
  $('imp-add-new-codes').checked = draft.addNewCodes;
  $('imp-replace-batch').checked = draft.replaceBatch;

  renderImportPreviewTable();
}

function renderImportPreviewTable() {
  const preview = buildImportPreview();
  if (!preview) return;

  $('imp-summary-stats').innerHTML = `
    <div class="rounded-xl bg-teal-50 dark:bg-teal-500/10 border border-teal-200/70 dark:border-teal-500/30 p-2.5 text-center">
      <div class="text-lg font-extrabold tabular-nums text-teal-800 dark:text-teal-200">${preview.finalRows.length}</div>
      <div class="text-[10px] font-bold uppercase text-teal-700/80 dark:text-teal-300/80">Válidas (alumnos)</div>
    </div>
    <div class="rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 p-2.5 text-center">
      <div class="text-lg font-extrabold tabular-nums">${preview.ignored.length}</div>
      <div class="text-[10px] font-bold uppercase text-slate-500">Ignoradas</div>
    </div>
    <div class="rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 p-2.5 text-center">
      <div class="text-lg font-extrabold tabular-nums">${preview.duplicateGroups}</div>
      <div class="text-[10px] font-bold uppercase text-slate-500">Códigos agrupados</div>
    </div>
    <div class="rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 p-2.5 text-center">
      <div class="text-lg font-extrabold tabular-nums">${preview.newCodesCount}</div>
      <div class="text-[10px] font-bold uppercase text-slate-500">Códigos nuevos</div>
    </div>
    <div class="rounded-xl ${preview.discrepancies.length ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/40' : 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30'} border p-2.5 text-center">
      <div class="text-lg font-extrabold tabular-nums">${preview.discrepancies.length}</div>
      <div class="text-[10px] font-bold uppercase text-slate-600 dark:text-zinc-300">Avisos</div>
    </div>
  `;

  const discBox = $('imp-discrepancies');
  if (preview.discrepancies.length || preview.piiBlocked) {
    discBox.classList.remove('hidden');
    discBox.innerHTML = [
      ...(preview.piiBlocked ? ['<div class="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-800 dark:text-rose-200">Importación bloqueada: elige otra columna como Código o selecciona Seudonimizar/Omitir en el aviso RGPD superior.</div>'] : []),
      ...preview.discrepancies.map((d) => `<div class="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 px-3 py-1.5 text-xs text-amber-900 dark:text-amber-200">• ${escapeHtml(d)}</div>`)
    ].join('');
  } else {
    discBox.classList.add('hidden');
    discBox.innerHTML = '';
  }

  $('btn-confirm-import').disabled = !preview.canConfirm;

  const sample = preview.finalRows.slice(0, 60);
  $('imp-preview-tbody').innerHTML = sample.length ? sample.map((r) => `
    <tr>
      <td class="px-3 py-2 font-mono font-bold">
        ${escapeHtml(r.studentCode)}
        ${r.isNewCode ? '<span class="ml-1 text-[9px] px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300">NUEVO</span>' : ''}
        ${r.pseudonymized ? '<span class="ml-1 text-[9px] px-1.5 py-0.5 rounded bg-teal-100 text-teal-800">RGPD</span>' : ''}
      </td>
      <td class="px-3 py-2 text-right tabular-nums text-slate-500">${formatNumEs(r.rawAgg)}${r.scaleLabel !== '0–10' ? ` <span class="text-[10px]">(${escapeHtml(r.scaleLabel)})</span>` : ''}</td>
      <td class="px-3 py-2 text-right tabular-nums font-bold text-teal-700 dark:text-teal-300">${formatNumEs(r.score10)} / 10</td>
      <td class="px-3 py-2 text-slate-600 dark:text-zinc-300">
        ${r.valuesCount > 1 ? `Media de ${r.valuesCount} filas (${r.rawValues.map((v) => formatNumEs(v)).join(', ')})` : '1 fila'}
        ${r.outOfRange ? ' · <span class="text-amber-700 font-semibold">Ajustada a rango</span>' : ''}
        ${r.jumpDelta !== null ? ` · <span class="text-rose-600 font-semibold">Dif. ${r.jumpDelta > 0 ? '+' : ''}${formatNumEs(r.jumpDelta)} vs media</span>` : ''}
      </td>
    </tr>
  `).join('') : '<tr><td colspan="4" class="px-3 py-5 text-center text-slate-400">Sin filas válidas para importar con el mapeo actual.</td></tr>';

  const ignBox = $('imp-ignored-box');
  if (preview.ignored.length) {
    ignBox.classList.remove('hidden');
    ignBox.innerHTML = `<div class="font-bold text-slate-600 dark:text-zinc-300">Filas ignoradas (${preview.ignored.length}):</div>` +
      preview.ignored.slice(0, 10).map((x) => `<div class="text-slate-500">Línea ${x.lineNo}: ${escapeHtml(x.reason)}</div>`).join('') +
      (preview.ignored.length > 10 ? `<div class="text-slate-400">… y ${preview.ignored.length - 10} más.</div>` : '');
  } else {
    ignBox.classList.add('hidden');
  }
}

function renderImportHistory() {
  const list = $('import-history-list');
  if (!state.importBatches.length) {
    list.innerHTML = '<div class="text-xs text-slate-400">Aún no se ha importado ningún lote.</div>';
    return;
  }
  list.innerHTML = state.importBatches.map((b) => {
    const grp = state.groups.find((g) => g.id === b.groupId)?.name || 'Grupo';
    const sub = state.subjects.find((s) => s.id === b.subjectId);
    const cat = sub?.categories.find((c) => c.id === b.categoryId)?.name || b.categoryId;
    return `
      <div class="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 dark:bg-teal-500/20 dark:text-teal-300 font-bold text-[10px]">${escapeHtml(SOURCE_APP_LABELS[b.sourceApp] || b.sourceApp)}</span>
            <span class="font-bold truncate">${escapeHtml(b.label || b.fileName)}</span>
            <span class="text-slate-400">(${b.count} reg.)</span>
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(grp)} · ${escapeHtml(sub?.name || '')} · ${escapeHtml(cat)} · ${escapeHtml(b.term)} · ${formatDateTimeEs(b.importedAt)}</div>
        </div>
        <button type="button" data-undo-batch="${escapeHtml(b.id)}" class="px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10 font-semibold shrink-0">Deshacer lote</button>
      </div>
    `;
  }).join('');
}

function renderWeightsView() {
  const subject = getActiveSubject();
  const weightSum = getWeightSum(subject);
  const okSum = Math.abs(weightSum - 100) < 0.01;
  const slots = getSlotsForSubject(subject);

  $('weights-subject-tabs').innerHTML = state.subjects.map((s) => `
    <button type="button" data-w-subject="${escapeHtml(s.id)}" class="px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
      s.id === subject.id ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-600 dark:text-zinc-400 hover:bg-white dark:hover:bg-zinc-800'
    }">${escapeHtml(s.name)}</button>
  `).join('');

  $('weights-sum-card').className = 'rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 ' + (
    okSum
      ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
      : 'border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200'
  );
  $('weights-sum-card').innerHTML = `
    <div class="flex items-center gap-2.5">
      <span class="text-xl font-extrabold tabular-nums">${formatNumEs(weightSum, 1)}%</span>
      <span class="text-xs font-semibold">${okSum ? 'Correcto: los pesos suman exactamente 100%.' : `Atención: la suma actual es ${formatNumEs(weightSum, 1)}% (faltan ${formatNumEs(100 - weightSum, 1)}%).`}</span>
    </div>
    <div class="w-40 h-2.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
      <div class="h-full rounded-full ${okSum ? 'bg-emerald-500' : 'bg-amber-500'}" style="width:${Math.min(100, Math.max(0, weightSum))}%"></div>
    </div>
  `;

  $('w-recalc-toggle').checked = subject.recalculateProportional;
  $('w-jump-threshold').value = subject.jumpThreshold;

  $('weights-tbody').innerHTML = subject.categories.map((c, idx) => `
    <tr>
      <td class="py-2 pr-3">
        <input type="text" data-w-cat-name="${idx}" value="${escapeHtml(c.name)}" class="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-2.5 py-1.5 text-xs font-semibold" />
      </td>
      <td class="py-2 pr-3">
        <select data-w-cat-slot="${idx}" class="w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-2 py-1.5 text-xs font-medium">
          ${slots.map((sl) => `<option value="${sl.id}" ${sl.id === c.reportsSlot ? 'selected' : ''}>${escapeHtml(sl.label)}</option>`).join('')}
        </select>
      </td>
      <td class="py-2 pr-3 text-right">
        <input type="number" step="1" min="0" max="100" data-w-cat-weight="${idx}" value="${c.weight}" class="w-20 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-2 py-1.5 text-xs font-bold text-right tabular-nums" />
      </td>
      <td class="py-2 pr-3 hidden sm:table-cell">
        <div class="h-2 rounded-full bg-slate-100 dark:bg-zinc-800 overflow-hidden">
          <div class="h-full rounded-full bg-teal-500" style="width:${clamp(c.weight, 0, 100)}%"></div>
        </div>
      </td>
      <td class="py-2 text-right">
        <button type="button" data-w-cat-del="${idx}" class="px-2 py-1 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-xs font-semibold" ${subject.categories.length <= 1 ? 'disabled' : ''}>Quitar</button>
      </td>
    </tr>
  `).join('');

  $('groups-manage-list').innerHTML = state.groups.map((g) => `
    <div class="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950 p-3.5 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <div class="text-sm font-bold truncate">${escapeHtml(g.name)} <span class="text-xs font-medium text-slate-400">· ${escapeHtml(g.grade)}</span></div>
        <div class="text-[11px] text-slate-500 mt-0.5">${getAllCodesForGroup(g).length} códigos anónimos</div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" data-edit-group="${escapeHtml(g.id)}" class="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold">Editar</button>
        ${state.groups.length > 1 ? `<button type="button" data-del-group="${escapeHtml(g.id)}" class="px-2.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-xs font-semibold">Borrar</button>` : ''}
      </div>
    </div>
  `).join('');
}

function formatSourceAppLabel(src) {
  const map = {
    cuadernos: 'Cuadernos',
    dictados: 'Dictados',
    expresion: 'Expresión',
    lectura: 'Lectura',
    proyectos: 'Proyectos',
    manual: 'Manual',
    generico: 'CSV'
  };
  return map[src] || src || '—';
}

function renderAnalyticsView() {
  const group = getActiveGroup();
  const subject = getActiveSubject();
  const codes = getAllCodesForGroup(group);

  // Sincronizar filtros inline
  const gSel = $('an-group-select');
  const subSel = $('an-subject-select');
  const termSel = $('an-term-select');
  const stuSel = $('an-student-select');
  if (gSel) {
    gSel.innerHTML = state.groups.map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`).join('');
    gSel.value = group.id;
  }
  if (subSel) {
    subSel.innerHTML = state.subjects.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');
    subSel.value = subject.id;
  }
  if (termSel) termSel.value = state.activeTerm;
  if (ui.analyticsStudent !== 'all' && !codes.includes(ui.analyticsStudent)) {
    ui.analyticsStudent = 'all';
  }
  if (stuSel) {
    stuSel.innerHTML = `<option value="all">Todo el grupo (${codes.length})</option>` +
      codes.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    stuSel.value = ui.analyticsStudent;
  }

  const summaries = codes.map((code) => computeStudentSummary(group.id, subject, state.activeTerm, code));
  const selectedStudent = ui.analyticsStudent !== 'all' ? ui.analyticsStudent : null;
  const studentSummary = selectedStudent ? summaries.find((s) => s.code === selectedStudent) || null : null;

  $('analytics-context-label').textContent = selectedStudent
    ? `${group.name} · ${subject.name} · ${state.activeTerm} · Código ${selectedStudent} frente al grupo`
    : `${group.name} · ${subject.name} · ${state.activeTerm} (${codes.length} códigos)`;

  // Selector alumno en export Reports
  const repSel = $('rep-student');
  const prevVal = repSel.value || 'all';
  repSel.innerHTML = `<option value="all">Todo el grupo (${codes.length})</option>` +
    codes.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  repSel.value = prevVal === 'all' || codes.includes(prevVal) ? prevVal : 'all';
  updateReportsPreview();

  // Resúmenes por trimestre (T1, T2, T3) para progresión y tendencia
  const TERMS = ['T1', 'T2', 'T3'];
  const termStats = TERMS.map((t) => {
    const tSums = codes.map((code) => computeStudentSummary(group.id, subject, t, code));
    const vals = tSums.map((s) => s.weightedAvg).filter(isValidScore);
    const groupMean = meanOrNull(vals, 2);
    const stuSum = selectedStudent ? tSums.find((s) => s.code === selectedStudent) || null : null;
    const stuVal = stuSum && isValidScore(stuSum.weightedAvg) ? stuSum.weightedAvg : null;
    const evalPct = codes.length ? Math.round((vals.length / codes.length) * 100) : 0;
    return { term: t, groupMean, stuVal, evalCount: vals.length, totalCodes: codes.length, evalPct, stuSum };
  });

  const activeTermStat = termStats.find((ts) => ts.term === state.activeTerm) || termStats[0];
  const validTermVals = summaries.map((s) => s.weightedAvg).filter(isValidScore);
  const focusAvg = selectedStudent ? (studentSummary && isValidScore(studentSummary.weightedAvg) ? studentSummary.weightedAvg : null) : meanOrNull(validTermVals, 2);
  const focusBand = getOfficialBandCode(focusAvg);
  const evaluatedCount = validTermVals.length;
  const evaluatedPct = codes.length ? Math.round((evaluatedCount / codes.length) * 100) : 0;
  const pendingCount = Math.max(0, codes.length - evaluatedCount);
  const termEvs = state.evidences.filter((e) => e.groupId === group.id && e.subjectId === subject.id && e.term === state.activeTerm && (!selectedStudent || e.studentCode === selectedStudent));
  const jumpCount = summaries.filter((s) => s.hasJumpAlert).length;

  const trendSeries = termStats.map((ts) => (selectedStudent ? ts.stuVal : ts.groupMean));
  const trend = computeTrend(trendSeries, { unit: 'pts', decimals: 1 });
  const theme = getChartTheme();

  renderKpiStrip($('medias-kpi-strip'), [
    {
      label: selectedStudent ? `Media ${selectedStudent}` : 'Media ponderada global',
      value: isValidScore(focusAvg) ? formatDecimal(focusAvg, 2) : '—',
      badge: focusBand !== '—' ? focusBand : null,
      badgeType: !isValidScore(focusAvg) ? 'muted' : (focusAvg >= 7 ? 'up' : (focusAvg >= 5 ? 'flat' : 'down')),
      sub: selectedStudent && studentSummary
        ? `${studentSummary.presentWeight}% del peso cubierto (${studentSummary.missingCats.length} pend.)`
        : `${evaluatedCount} de ${codes.length} códigos con media (${state.activeTerm})`
    },
    {
      label: 'Alumnado evaluado',
      value: `${evaluatedPct}%`,
      sub: `${pendingCount} código(s) sin dato global`
    },
    {
      label: 'Tendencia T1–T3',
      value: trend.text,
      badge: trend.status === 'insufficient' ? '≥2 evals.' : null,
      badgeType: trend.status === 'up' ? 'up' : (trend.status === 'down' ? 'down' : (trend.status === 'flat' ? 'flat' : 'muted')),
      sub: trend.subtext,
      valueColor: trend.status === 'up' ? theme.secondary : (trend.status === 'down' ? theme.bandColors.IN : undefined)
    },
    {
      label: 'Evidencias / saltos',
      value: String(termEvs.length),
      badge: jumpCount > 0 ? `${jumpCount} alerta(s)` : null,
      badgeType: jumpCount > 0 ? 'down' : 'muted',
      sub: `Umbral de salto: ±${formatDecimal(Number(subject.jumpThreshold) || 1.5, 1)} pts`
    }
  ]);

  const progDesc = $('medias-prog-desc');
  if (progDesc) {
    progDesc.textContent = selectedStudent
      ? `Media ponderada de ${selectedStudent} frente a la media del grupo (línea discontinua) en T1–T3.`
      : 'Media ponderada global del grupo (línea por delante) y % alumnado evaluado (barras) en T1–T3.';
  }

  // Fuentes por categoría en el trimestre activo (para tooltips y tabla de trazabilidad)
  const catMeta = subject.categories.map((c) => {
    const vals = summaries.map((s) => s.catResults[c.id].score).filter(isValidScore);
    const groupMean = meanOrNull(vals, 2);
    const stuScore = studentSummary && isValidScore(studentSummary.catResults[c.id].score) ? studentSummary.catResults[c.id].score : null;
    const sources = Array.from(new Set(
      state.evidences
        .filter((e) => e.groupId === group.id && e.subjectId === subject.id && e.term === state.activeTerm && e.categoryId === c.id)
        .map((e) => formatSourceAppLabel(e.sourceApp))
    ));
    return { cat: c, groupMean, count: vals.length, total: codes.length, stuScore, sources };
  });

  // Tabla compacta de trazabilidad
  const traceEl = $('analytics-traceability');
  if (traceEl) {
    traceEl.innerHTML = (
      '<table class="w-full text-xs border-collapse">' +
        '<thead><tr class="border-b border-slate-200 dark:border-zinc-700 text-left text-slate-500 dark:text-zinc-400">' +
          '<th class="py-2 pr-3 font-bold">Destreza / Categoría</th>' +
          '<th class="py-2 px-2 text-right font-bold">Peso</th>' +
          '<th class="py-2 px-2 text-right font-bold">Media grupo</th>' +
          '<th class="py-2 px-2 text-right font-bold">Cobertura</th>' +
          (selectedStudent ? `<th class="py-2 px-2 text-right font-bold">${escapeHtml(selectedStudent)}</th><th class="py-2 px-2 text-right font-bold">Δ grupo</th>` : '') +
          '<th class="py-2 pl-2 font-bold">Fuentes</th>' +
        '</tr></thead><tbody>' +
        catMeta.map((m) => {
          const delta = (selectedStudent && isValidScore(m.stuScore) && isValidScore(m.groupMean)) ? m.stuScore - m.groupMean : null;
          const deltaTxt = delta === null ? '—' : `${delta > 0 ? '+' : (delta < 0 ? '−' : '')}${Math.abs(delta).toFixed(2).replace('.', ',')}`;
          const deltaCls = delta === null ? 'text-slate-400' : (delta > 0.05 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : (delta < -0.05 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-500'));
          return (
            '<tr class="border-b border-slate-100 dark:border-zinc-800/80">' +
              `<td class="py-2 pr-3 font-semibold">${escapeHtml(m.cat.name)}</td>` +
              `<td class="py-2 px-2 text-right tabular-nums">${m.cat.weight}%</td>` +
              `<td class="py-2 px-2 text-right tabular-nums">${isValidScore(m.groupMean) ? `${formatDecimal(m.groupMean, 2)} (${getOfficialBandCode(m.groupMean)})` : 'Sin dato'}</td>` +
              `<td class="py-2 px-2 text-right tabular-nums">${m.count}/${m.total}</td>` +
              (selectedStudent ? `<td class="py-2 px-2 text-right tabular-nums font-semibold">${isValidScore(m.stuScore) ? formatDecimal(m.stuScore, 2) : 'Sin dato'}</td><td class="py-2 px-2 text-right tabular-nums ${deltaCls}">${deltaTxt}</td>` : '') +
              `<td class="py-2 pl-2 text-slate-500 dark:text-zinc-400">${m.sources.length ? escapeHtml(m.sources.join(', ')) : '—'}</td>` +
            '</tr>'
          );
        }).join('') +
        '</tbody></table>'
    );
  }

  // Gráficas Chart.js
  if (typeof window.Chart === 'undefined') {
    $('chart-distribution-fallback').classList.remove('hidden');
    $('chart-categories-fallback').classList.remove('hidden');
    $('chart-distribution').classList.add('hidden');
    $('chart-categories').classList.add('hidden');
    return;
  }
  $('chart-distribution-fallback').classList.add('hidden');
  $('chart-categories-fallback').classList.add('hidden');

  // 1. Progresión global T1–T3
  const progCanvas = $('chart-progression');
  const progEmpty = $('chart-progression-empty');
  if (ui.charts.prog) { ui.charts.prog.destroy(); ui.charts.prog = null; }
  const validTermsCount = termStats.filter((ts) => isValidScore(selectedStudent ? ts.stuVal : ts.groupMean)).length;
  if (progCanvas) {
    if (validTermsCount < 2) {
      setChartEmptyState(progCanvas, progEmpty, {
        title: 'Se necesitan al menos 2 evaluaciones para trazar la tendencia',
        text: 'Importa o añade evidencias en al menos dos trimestres (T1–T3) para ver la evolución real.'
      });
    } else {
      setChartEmptyState(progCanvas, progEmpty, null);
      const labels = ['1ª Eval. (T1)', '2ª Eval. (T2)', '3ª Eval. (T3)'];
      const datasets = selectedStudent
        ? [
            createLineDataset({ label: selectedStudent, data: termStats.map((t) => t.stuVal), color: theme.primary, yAxisID: 'y', order: CHART_LAYERS.LINE_PRIMARY }),
            createRefLineDataset({ label: 'Media del grupo', data: termStats.map((t) => t.groupMean), color: theme.ref, yAxisID: 'y', order: CHART_LAYERS.LINE_REFERENCE })
          ]
        : [
            createBarDataset({ label: '% alumnado evaluado', data: termStats.map((t) => t.evalCount > 0 ? t.evalPct : null), backgroundColor: theme.secondarySoft, borderColor: theme.secondary, borderWidth: 1, maxBarThickness: 38, yAxisID: 'y1', order: CHART_LAYERS.BAR_PRIMARY }),
            createLineDataset({ label: 'Media ponderada global', data: termStats.map((t) => t.groupMean), color: theme.primary, yAxisID: 'y', order: CHART_LAYERS.LINE_PRIMARY })
          ];

      ui.charts.prog = new window.Chart(progCanvas, {
        type: 'bar',
        data: { labels, datasets },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          scales: {
            x: { ticks: { color: theme.tick, font: { weight: 'bold' } }, grid: { display: false } },
            y: { min: 0, max: 10, title: { display: true, text: 'Nota (0–10)', color: theme.muted }, ticks: { color: theme.tick }, grid: { color: theme.grid } },
            ...(selectedStudent ? {} : { y1: { min: 0, max: 100, position: 'right', title: { display: true, text: '% eval.', color: theme.muted }, ticks: { color: theme.tick }, grid: { drawOnChartArea: false } } })
          },
          plugins: {
            sdReference: { lines: [{ axis: 'y', value: 5, color: theme.threshold, label: 'SU (5,0)' }] },
            tooltip: {
              callbacks: {
                afterTitle(items) {
                  const ts = termStats[items[0].dataIndex];
                  if (!ts) return '';
                  if (selectedStudent && ts.stuSum) return `Cobertura: ${ts.stuSum.presentWeight}% · Pendientes: ${ts.stuSum.missingCats.length}`;
                  return `Evaluados: ${ts.evalCount}/${ts.totalCodes} (${ts.evalPct}%)`;
                },
                label(ctx) {
                  const v = ctx.parsed.y;
                  if (!isValidScore(v)) return `${ctx.dataset.label}: Sin dato`;
                  return ctx.dataset.yAxisID === 'y1'
                    ? `${ctx.dataset.label}: ${Math.round(v)}%`
                    : `${ctx.dataset.label}: ${formatDecimal(v, 2)} / 10 (${getOfficialBandCode(v)})`;
                }
              }
            }
          }
        })
      });
    }
  }

  // 2. Distribución Art. 22.2 (con códigos anónimos y %)
  const distCanvas = $('chart-distribution');
  const distEmpty = $('chart-distribution-empty');
  const bandOrder = ['IN', 'SU', 'BI', 'NT', 'SB'];
  const bandLabels = ['IN (<5)', 'SU (5–5,9)', 'BI (6–6,9)', 'NT (7–8,9)', 'SB (9–10)'];
  const bandCodes = { IN: [], SU: [], BI: [], NT: [], SB: [] };
  summaries.forEach((s) => {
    if (bandCodes[s.official.code]) bandCodes[s.official.code].push(s.code);
  });

  if (ui.charts.dist) { ui.charts.dist.destroy(); ui.charts.dist = null; }
  if (!evaluatedCount) {
    setChartEmptyState(distCanvas, distEmpty, 'No hay medias calculadas en este trimestre para mostrar la distribución IN–SB.');
  } else {
    setChartEmptyState(distCanvas, distEmpty, null);
    ui.charts.dist = new window.Chart(distCanvas, {
      type: 'bar',
      data: {
        labels: bandLabels,
        datasets: [createBarDataset({
          label: 'Alumnos',
          data: bandOrder.map((b) => bandCodes[b].length),
          backgroundColor: bandOrder.map((b) => theme.bandColors[b]),
          borderRadius: 8,
          maxBarThickness: 44,
          order: CHART_LAYERS.BAR_PRIMARY
        })]
      },
      options: baseChartOptions(theme, {
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label(ctx) {
                const n = Number(ctx.parsed.y) || 0;
                const pct = evaluatedCount ? Math.round((n / evaluatedCount) * 100) : 0;
                return `${n} alumno(s) (${pct}%)`;
              },
              afterLabel(ctx) {
                const b = bandOrder[ctx.dataIndex];
                const list = bandCodes[b] || [];
                if (!list.length) return '';
                const sample = list.slice(0, 6).join(', ');
                return list.length > 6 ? `${sample} (+${list.length - 6} más)` : sample;
              }
            }
          }
        },
        scales: {
          x: { ticks: { color: theme.tick, font: { weight: 'bold' } }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { stepSize: 1, precision: 0, color: theme.tick }, grid: { color: theme.grid } }
        }
      })
    });
  }

  // 3. Comparativa por categoría (null-safe: NUNCA convierte sin dato en 0)
  const catCanvas = $('chart-categories');
  const catEmpty = $('chart-categories-empty');
  if (ui.charts.cats) { ui.charts.cats.destroy(); ui.charts.cats = null; }
  const hasAnyCat = catMeta.some((m) => isValidScore(m.groupMean) || isValidScore(m.stuScore));

  if (!hasAnyCat) {
    setChartEmptyState(catCanvas, catEmpty, 'Aún no hay evidencias registradas por destreza en este trimestre.');
  } else {
    setChartEmptyState(catCanvas, catEmpty, null);
    const datasets = selectedStudent
      ? [
          createBarDataset({ label: selectedStudent, data: catMeta.map((m) => m.stuScore), backgroundColor: theme.primary, maxBarThickness: 22, order: CHART_LAYERS.BAR_PRIMARY }),
          createBarDataset({ label: 'Media del grupo', data: catMeta.map((m) => m.groupMean), backgroundColor: theme.ref, maxBarThickness: 22, order: CHART_LAYERS.BAR_SECONDARY })
        ]
      : [
          createBarDataset({ label: 'Media del grupo (/10)', data: catMeta.map((m) => m.groupMean), backgroundColor: theme.oral, maxBarThickness: 24, order: CHART_LAYERS.BAR_PRIMARY })
        ];

    ui.charts.cats = new window.Chart(catCanvas, {
      type: 'bar',
      data: {
        labels: catMeta.map((m) => `${m.cat.name} (${m.cat.weight}%)`),
        datasets
      },
      plugins: [sdReferencePlugin],
      options: baseChartOptions(theme, {
        indexAxis: 'y',
        plugins: {
          legend: { display: Boolean(selectedStudent) },
          sdReference: { lines: [{ axis: 'x', value: 5, color: theme.threshold, label: 'SU' }] },
          tooltip: {
            callbacks: {
              label(ctx) {
                const v = ctx.parsed.x;
                return isValidScore(v) ? `${ctx.dataset.label}: ${formatDecimal(v, 2)} / 10` : `${ctx.dataset.label}: Sin dato`;
              },
              afterLabel(ctx) {
                const m = catMeta[ctx.dataIndex];
                const srcTxt = m.sources.length ? m.sources.join(', ') : 'Sin fuentes';
                return `Peso: ${m.cat.weight}% · n=${m.count}/${m.total} · ${srcTxt}`;
              }
            }
          }
        },
        scales: {
          x: { min: 0, max: 10, ticks: { color: theme.tick }, grid: { color: theme.grid } },
          y: { ticks: { color: theme.text, font: { size: 10.5 } }, grid: { display: false } }
        }
      })
    });
  }
}

function updateReportsPreview() {
  const mode = $('rep-mode').value;
  const student = $('rep-student').value || 'all';
  const includeFormula = $('rep-include-formula').checked;
  $('rep-output').value = mode === 'tracker_tsv'
    ? buildReportsTrackerTsv(student)
    : buildReportsBlockText(student, includeFormula);
}

function renderCloudModal() {
  const user = cloudSync.getUser();
  const box = $('cloud-status-box');
  if (user) {
    box.innerHTML = `<strong>Conectado:</strong> ${escapeHtml(user.email || user.uid)}<br>Colección aislada: <code>medias_app/${escapeHtml(user.uid)}</code>`;
    $('btn-cloud-signin').classList.add('hidden');
    $('btn-cloud-signout').classList.remove('hidden');
  } else {
    box.innerHTML = '<strong>Modo local aislado.</strong> Los datos se guardan solo en este dispositivo. Inicia sesión con Google para sincronizarlos en Firestore (<code>medias_app/{userId}</code>).';
    $('btn-cloud-signin').classList.remove('hidden');
    $('btn-cloud-signout').classList.add('hidden');
  }
  $('firebase-config-input').value = state.config.firebaseConfig ? JSON.stringify(state.config.firebaseConfig, null, 2) : '';
}

function openManualModal(defaultTab = 'single', preCatId = null) {
  const group = getActiveGroup();
  const subject = getActiveSubject();
  const codes = getAllCodesForGroup(group);

  ui.manualTab = defaultTab;
  $('man-category').innerHTML = subject.categories.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} (${c.weight}%)</option>`).join('');
  if (preCatId && subject.categories.some((c) => c.id === preCatId)) $('man-category').value = preCatId;
  $('man-student').innerHTML = codes.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  $('man-label').value = '';
  $('man-score').value = '';
  $('man-note').value = '';

  $('man-batch-rows').innerHTML = codes.map((c) => `
    <div class="px-3 py-2 flex items-center justify-between gap-3">
      <span class="font-mono text-xs font-bold">${escapeHtml(c)}</span>
      <input type="number" step="0.05" min="0" max="10" data-batch-code="${escapeHtml(c)}" placeholder="—" class="w-24 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-2.5 py-1 text-xs font-bold text-right tabular-nums" />
    </div>
  `).join('');

  syncManualModalTabs();
  openModal('modal-manual');
}

function syncManualModalTabs() {
  const isSingle = ui.manualTab === 'single';
  document.querySelectorAll('.manual-tab-btn').forEach((b) => {
    const active = b.getAttribute('data-manual-tab') === ui.manualTab;
    b.className = 'manual-tab-btn px-3 py-1.5 rounded-lg text-xs font-bold ' + (
      active ? 'bg-teal-600 text-white' : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
    );
  });
  $('man-single-fields').classList.toggle('hidden', !isSingle);
  $('man-batch-fields').classList.toggle('hidden', isSingle);
  $('man-score').required = isSingle;
}

function openGroupModal(groupId = null) {
  const g = groupId ? state.groups.find((x) => x.id === groupId) : null;
  $('modal-group-title').textContent = g ? 'Editar grupo' : 'Nuevo grupo';
  $('grp-id').value = g ? g.id : '';
  $('grp-name').value = g ? g.name : '';
  $('grp-grade').value = g ? g.grade : '3º EP';
  $('grp-codes').value = g ? getAllCodesForGroup(g).join('\n') : '';
  $('grp-privacy-warn').classList.add('hidden');
  openModal('modal-group');
}

function renderAll() {
  renderNavAndHeader();
  if (ui.activeView === 'gradebook') renderGradebookView();
  else if (ui.activeView === 'import') {
    renderImportHistory();
    if (ui.importDraft) renderImportWizard();
  } else if (ui.activeView === 'weights') renderWeightsView();
  else if (ui.activeView === 'analytics') renderAnalyticsView();
}

// ============================================================================
// 10. EVENTOS
// ============================================================================
function bindEvents() {
  // Sidebar móvil
  $('btn-open-sidebar')?.addEventListener('click', () => {
    $('sidebar').classList.remove('-translate-x-full');
    $('mobile-sidebar-overlay').classList.remove('hidden');
  });
  const closeMobileSidebar = () => {
    $('sidebar').classList.add('-translate-x-full');
    $('mobile-sidebar-overlay').classList.add('hidden');
  };
  $('btn-close-sidebar')?.addEventListener('click', closeMobileSidebar);
  $('mobile-sidebar-overlay')?.addEventListener('click', closeMobileSidebar);

  // Navegación
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.activeView = btn.getAttribute('data-view');
      closeMobileSidebar();
      renderAll();
    });
  });
  document.querySelectorAll('[data-go-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.activeView = btn.getAttribute('data-go-view');
      renderAll();
    });
  });
  $('sidebar-groups-list').addEventListener('click', (e) => {
    const id = e.target.closest('[data-select-group]')?.getAttribute('data-select-group');
    if (!id) return;
    state.activeGroupId = id;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    closeMobileSidebar();
    renderAll();
  });

  // Topbar rápidos
  $('btn-quick-import').addEventListener('click', () => { ui.activeView = 'import'; renderAll(); });
  $('btn-quick-manual').addEventListener('click', () => openManualModal('single'));
  $('btn-quick-reports').addEventListener('click', () => { ui.activeView = 'analytics'; renderAll(); });
  $('btn-new-group-top').addEventListener('click', () => openGroupModal(null));
  $('btn-w-new-group').addEventListener('click', () => openGroupModal(null));

  // Tema y nube
  $('btn-toggle-dark').addEventListener('click', () => {
    cycleTheme();
  });
  $('btn-sync-status').addEventListener('click', () => { renderCloudModal(); openModal('modal-cloud'); });
  $('btn-cloud-signin').addEventListener('click', async () => {
    try {
      const res = await cloudSync.signInWithGoogle();
      if (!res.ok) showToast('Configura Firebase primero.', 'warn');
    } catch (err) {
      showToast(`No se pudo iniciar sesión: ${err.message || err}`, 'error');
    }
  });
  $('btn-cloud-signout').addEventListener('click', async () => {
    await cloudSync.signOut();
    showToast('Sesión desconectada. Modo local aislado.', 'info');
  });
  $('btn-save-fb-config').addEventListener('click', () => {
    try {
      const parsed = JSON.parse($('firebase-config-input').value.trim());
      if (!parsed.apiKey || !parsed.projectId || !parsed.authDomain) throw new Error();
      state.config.firebaseConfig = parsed;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      renderCloudModal();
      showToast('Configuración Firebase guardada. Recargando...', 'success');
      setTimeout(() => window.location.reload(), 800);
    } catch (_) {
      showToast('JSON inválido: requiere apiKey, authDomain y projectId.', 'error');
    }
  });
  $('btn-clear-fb-config').addEventListener('click', async () => {
    await cloudSync.signOut();
    state.config.firebaseConfig = null;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    renderCloudModal();
    showToast('Configuración personalizada eliminada.', 'info');
  });

  // Cerrar modales y sidebar móvil con clic o Escape
  document.addEventListener('click', (e) => {
    const closeId = e.target.closest('[data-close-modal]')?.getAttribute('data-close-modal');
    if (closeId) closeModal(closeId);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('modal-confirm').classList.contains('hidden')) { pendingConfirmAction = null; closeModal('modal-confirm'); return; }
    for (const mid of ['modal-trace', 'modal-manual', 'modal-group', 'modal-cloud']) {
      if (!$(mid).classList.contains('hidden')) { closeModal(mid); return; }
    }
    closeMobileSidebar();
  });
  $('confirm-cancel').addEventListener('click', () => { pendingConfirmAction = null; closeModal('modal-confirm'); });
  $('confirm-ok').addEventListener('click', () => {
    const fn = pendingConfirmAction;
    pendingConfirmAction = null;
    closeModal('modal-confirm');
    if (fn) fn();
  });

  // Contexto Cuaderno
  $('ctx-group').addEventListener('change', (e) => {
    state.activeGroupId = e.target.value;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    renderAll();
  });
  $('ctx-subject').addEventListener('change', (e) => {
    state.activeSubjectId = e.target.value;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    renderAll();
  });
  $('ctx-term-group').addEventListener('click', (e) => {
    const term = e.target.closest('[data-term]')?.getAttribute('data-term');
    if (!term) return;
    state.activeTerm = term;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    renderAll();
  });
  $('gb-search').addEventListener('input', (e) => {
    ui.search = e.target.value;
    renderGradebookView();
  });
  $('gb-toggle-recalc').addEventListener('change', (e) => {
    getActiveSubject().recalculateProportional = e.target.checked;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderGradebookView();
  });
  $('btn-gb-print').addEventListener('click', () => window.print());
  $('btn-clear-demo').addEventListener('click', () => {
    askConfirm('Vaciar datos de ejemplo', 'Se eliminarán las evidencias de ejemplo para empezar con tus propios CSV y notas reales. Se conservarán los perfiles de pesos.', () => {
      state.evidences = [];
      state.importBatches = [];
      state.isDemo = false;
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      showToast('Ejemplos vaciados. Listo para tus datos reales.');
    });
  });

  // Clic en celda / alumno → Drawer trazabilidad
  $('gradebook-tbody').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-trace-student]');
    if (!btn) return;
    renderTraceDrawer(btn.getAttribute('data-trace-student'), btn.getAttribute('data-trace-cat'));
  });

  // Edición/borrado dentro del drawer de trazabilidad
  $('trace-body').addEventListener('change', (e) => {
    const evId = e.target.getAttribute('data-edit-ev-score');
    if (!evId) return;
    const ev = state.evidences.find((x) => x.id === evId);
    const val = parseLocaleNumber(e.target.value);
    if (!ev || val === null || val < 0 || val > 10) {
      showToast('Introduce una nota entre 0 y 10.', 'warn');
      return;
    }
    ev.score10 = round2(val);
    ev.note = ev.note ? `${ev.note} (Editada manualmente)` : 'Editada manualmente.';
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    renderTraceDrawer(ui.traceStudentCode, ui.traceCategoryId);
    showToast('Nota actualizada.');
  });
  $('trace-body').addEventListener('click', (e) => {
    const delId = e.target.closest('[data-del-ev]')?.getAttribute('data-del-ev');
    if (!delId) return;
    askConfirm('Eliminar evidencia', '¿Seguro que deseas eliminar esta evidencia? La media se recalculará automáticamente.', () => {
      state.evidences = state.evidences.filter((x) => x.id !== delId);
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      renderTraceDrawer(ui.traceStudentCode, ui.traceCategoryId);
      showToast('Evidencia eliminada.');
    });
  });

  // Botones pie cuaderno
  $('btn-gb-add-manual-batch').addEventListener('click', () => openManualModal('batch'));
  $('btn-gb-manage-group').addEventListener('click', () => openGroupModal(state.activeGroupId));
  if ($('btn-sync-core')) $('btn-sync-core').addEventListener('click', openMediasCoreSync);
  if ($('btn-direct-sync-open')) {
    $('btn-direct-sync-open').addEventListener('click', () => {
      ui.activeView = 'import';
      renderAll();
      runDirectSyncScan();
    });
  }
  if ($('btn-direct-scan')) $('btn-direct-scan').addEventListener('click', runDirectSyncScan);
  if ($('grp-core-select')) {
    $('grp-core-select').addEventListener('change', () => {
      const gid = $('grp-core-select').value;
      if (!gid) return;
      const g = getActiveGroups(coreData || {}).find((x) => x.id === gid);
      if (!g) return;
      if (!$('grp-name').value.trim()) $('grp-name').value = g.name;
      $('grp-grade').value = extractGradeFromCoreGroup(g);
      const codes = getStudentsByGroup(coreData, gid, { includeInactive: false }).map((cs) => cs.code);
      $('grp-codes').value = codes.join('\n');
    });
  }
  $('btn-gb-copy-tsv').addEventListener('click', async () => {
    const ok = await copyTextToClipboard(buildTsvString());
    showToast(ok ? 'Tabla TSV copiada (lista para pegar en Excel/Sheets).' : 'No se pudo copiar.', ok ? 'success' : 'error');
  });
  $('btn-gb-download-csv').addEventListener('click', () => {
    const group = getActiveGroup();
    const subject = getActiveSubject();
    downloadBlob(
      new Blob([buildCsvConsolidatedString()], { type: 'text/csv;charset=utf-8;' }),
      `Medias_${safeFileSlug(group.name)}_${safeFileSlug(subject.name)}_${state.activeTerm}.csv`
    );
    showToast('CSV consolidado descargado (UTF-8 con BOM).');
  });

  // Modal nota manual
  document.querySelectorAll('.manual-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.manualTab = btn.getAttribute('data-manual-tab');
      syncManualModalTabs();
    });
  });
  $('form-manual').addEventListener('submit', (e) => {
    e.preventDefault();
    const group = getActiveGroup();
    const subject = getActiveSubject();
    const categoryId = $('man-category').value;
    const label = $('man-label').value.trim() || 'Nota manual';
    const nowIso = new Date().toISOString();

    if (ui.manualTab === 'single') {
      const code = $('man-student').value;
      const score = parseLocaleNumber($('man-score').value);
      if (!code || score === null || score < 0 || score > 10) {
        showToast('Revisa el alumno y la nota (0–10).', 'warn');
        return;
      }
      state.evidences.push({
        id: uid('ev'),
        groupId: group.id,
        subjectId: subject.id,
        term: state.activeTerm,
        categoryId,
        studentCode: code,
        score10: round2(score),
        rawScore: round2(score),
        scaleLabel: '0–10',
        sourceType: 'manual',
        sourceApp: 'manual',
        importBatchId: null,
        sourceFileName: '',
        label,
        note: $('man-note').value.trim(),
        rawValuesCount: 1,
        rawValues: [round2(score)],
        importedAt: nowIso
      });
      showToast(`Nota manual guardada para ${code}.`);
    } else {
      let added = 0;
      document.querySelectorAll('[data-batch-code]').forEach((input) => {
        const raw = input.value.trim();
        if (raw === '') return; // null: sin dato
        const score = parseLocaleNumber(raw);
        if (score === null || score < 0 || score > 10) return;
        state.evidences.push({
          id: uid('ev'),
          groupId: group.id,
          subjectId: subject.id,
          term: state.activeTerm,
          categoryId,
          studentCode: input.getAttribute('data-batch-code'),
          score10: round2(score),
          rawScore: round2(score),
          scaleLabel: '0–10',
          sourceType: 'manual',
          sourceApp: 'manual',
          importBatchId: null,
          sourceFileName: '',
          label,
          note: '',
          rawValuesCount: 1,
          rawValues: [round2(score)],
          importedAt: nowIso
        });
        added++;
      });
      if (!added) {
        showToast('No has introducido ninguna nota numérica.', 'warn');
        return;
      }
      showToast(`${added} nota(s) manuales guardadas.`);
    }
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeModal('modal-manual');
    renderAll();
  });

  // Modal grupo
  $('grp-codes').addEventListener('input', (e) => {
    const items = e.target.value.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
    const bad = items.filter((v) => looksLikeRealNameOrPII(v, true));
    const warn = $('grp-privacy-warn');
    if (bad.length) {
      warn.classList.remove('hidden');
      warn.textContent = `Aviso RGPD: ${bad.length} entrada(s) parecen nombres reales. Usa códigos anónimos (ej. EP3-01).`;
    } else {
      warn.classList.add('hidden');
    }
  });
  $('form-group').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = $('grp-id').value;
    const name = $('grp-name').value.trim();
    const grade = $('grp-grade').value;
    const codes = Array.from(new Set($('grp-codes').value.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)));
    if (!name) return;
    if (id) {
      const g = state.groups.find((x) => x.id === id);
      if (g) { g.name = name; g.grade = grade; g.codes = codes; }
      showToast('Grupo actualizado.');
    } else {
      const newGrp = { id: uid('grp'), name, grade, codes };
      state.groups.push(newGrp);
      state.activeGroupId = newGrp.id;
      showToast(`Grupo "${name}" creado.`);
    }
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeModal('modal-group');
    renderAll();
  });

  // Importador CSV
  const handleFile = async (file) => {
    if (!file) return;
    const text = await file.text();
    $('csv-paste-area').value = text;
    loadRawCsvIntoWizard(text, file.name);
  };
  $('csv-file-input').addEventListener('change', (e) => {
    handleFile(e.target.files?.[0]);
    e.target.value = '';
  });
  const dz = $('csv-dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('border-teal-500'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('border-teal-500'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('border-teal-500');
    handleFile(e.dataTransfer?.files?.[0]);
  });
  $('btn-parse-csv').addEventListener('click', () => loadRawCsvIntoWizard($('csv-paste-area').value, 'csv_pegado.csv'));
  $('btn-clear-csv').addEventListener('click', () => {
    ui.importDraft = null;
    $('csv-paste-area').value = '';
    $('csv-file-meta').textContent = 'Ningún archivo cargado todavía.';
    $('csv-wizard-panel').classList.add('hidden');
  });
  $('btn-load-sample-csv').addEventListener('click', () => {
    const sample = [
      '\uFEFFFecha;Tipo;Curso;Ciclo;Grupo;Trimestre;Código Alumno;Nombre completo;Texto;Adaptación;Nota /10;Calif. Art. 22.2',
      '10/11/2026;Comprensión;3º EP;2º ciclo;3º EP · A;T1;EP3-01;Nombre Ficticio Uno;El bosque;Estándar;9,00;SB',
      '10/11/2026;Comprensión;3º EP;2º ciclo;3º EP · A;T1;EP3-04;Nombre Ficticio Dos;El bosque;Estándar;8,00;NT',
      '15/11/2026;Comprensión;3º EP;2º ciclo;3º EP · A;T1;EP3-04;Nombre Ficticio Dos;Ríos ibéricos;Estándar;9,00;SB',
      '15/11/2026;Comprensión;3º EP;2º ciclo;3º EP · A;T1;EP3-05;Nombre Ficticio Tres;Ríos ibéricos;Apoyo;5,50;SU',
      '15/11/2026;Fluidez;3º EP;2º ciclo;3º EP · A;T1;EP3-02;Nombre Ficticio Cuatro;Lectura voz alta;Estándar;7,25;NT',
      '15/11/2026;Comprensión;3º EP;2º ciclo;3º EP · A;T1;EP3-07;Nombre Ficticio Cinco;Ríos ibéricos;Estándar;8,00;NT',
      '15/11/2026;Comprensión;3º EP;2º ciclo;3º EP · A;T1;EP3-08;Nombre Ficticio Seis;Ríos ibéricos;Estándar;;Sin evaluar'
    ].join('\r\n');
    $('csv-paste-area').value = sample;
    loadRawCsvIntoWizard(sample, 'Lectura_sintetico_prueba.csv');
    showToast('CSV sintético cargado en memoria (incluye columna sospechosa RGPD y duplicado EP3-04).', 'info');
  });

  // Controles del wizard CSV
  $('imp-sep').addEventListener('change', (e) => reparseWizardWithSeparator(e.target.value));
  $('imp-col-code').addEventListener('change', (e) => {
    if (!ui.importDraft) return;
    ui.importDraft.codeIdx = Number(e.target.value);
    renderImportWizard();
  });
  $('imp-col-score').addEventListener('change', (e) => {
    if (!ui.importDraft) return;
    ui.importDraft.scoreIdx = Number(e.target.value);
    renderImportPreviewTable();
  });
  $('imp-scale').addEventListener('change', (e) => {
    if (!ui.importDraft) return;
    ui.importDraft.scale = e.target.value;
    $('imp-custom-scale-row').classList.toggle('hidden', e.target.value !== 'custom');
    renderImportPreviewTable();
  });
  $('imp-scale-min').addEventListener('input', (e) => { if (ui.importDraft) { ui.importDraft.scaleMin = Number(e.target.value); renderImportPreviewTable(); } });
  $('imp-scale-max').addEventListener('input', (e) => { if (ui.importDraft) { ui.importDraft.scaleMax = Number(e.target.value); renderImportPreviewTable(); } });
  $('imp-dedup').addEventListener('change', (e) => { if (ui.importDraft) { ui.importDraft.dedup = e.target.value; renderImportPreviewTable(); } });
  $('imp-filter-col').addEventListener('change', (e) => {
    if (!ui.importDraft) return;
    ui.importDraft.filterColIdx = Number(e.target.value);
    ui.importDraft.filterVal = '__ALL__';
    renderImportWizard();
  });
  $('imp-filter-val').addEventListener('change', (e) => {
    if (!ui.importDraft) return;
    ui.importDraft.filterVal = e.target.value;
    // Sugerir categoría en Lectura/Expresión según filtro
    const v = e.target.value.toLowerCase();
    if (ui.importDraft.detected.appId === 'lectura') {
      if (v.includes('compren')) ui.importDraft.targetCategoryId = 'comprension';
      else if (v.includes('fluidez')) ui.importDraft.targetCategoryId = 'lectura';
      $('imp-target-category').value = ui.importDraft.targetCategoryId;
    } else if (ui.importDraft.detected.appId === 'expresion') {
      if (v.includes('escrit')) ui.importDraft.targetCategoryId = 'escritura';
      else if (v.includes('oral')) ui.importDraft.targetCategoryId = 'expresion_oral';
      $('imp-target-category').value = ui.importDraft.targetCategoryId;
    }
    renderImportPreviewTable();
  });
  $('imp-target-group').addEventListener('change', (e) => { if (ui.importDraft) { ui.importDraft.targetGroupId = e.target.value; renderImportPreviewTable(); } });
  $('imp-target-subject').addEventListener('change', (e) => {
    if (!ui.importDraft) return;
    ui.importDraft.targetSubjectId = e.target.value;
    renderImportWizard();
  });
  $('imp-target-category').addEventListener('change', (e) => { if (ui.importDraft) ui.importDraft.targetCategoryId = e.target.value; });
  $('imp-target-term').addEventListener('change', (e) => { if (ui.importDraft) { ui.importDraft.targetTerm = e.target.value; renderImportPreviewTable(); } });
  $('imp-label').addEventListener('input', (e) => { if (ui.importDraft) ui.importDraft.label = e.target.value; });
  $('imp-add-new-codes').addEventListener('change', (e) => { if (ui.importDraft) ui.importDraft.addNewCodes = e.target.checked; });
  $('imp-replace-batch').addEventListener('change', (e) => { if (ui.importDraft) ui.importDraft.replaceBatch = e.target.checked; });

  $('csv-privacy-warning').addEventListener('change', (e) => {
    if (!ui.importDraft) return;
    const privIdx = e.target.getAttribute('data-ignore-priv-col');
    if (privIdx !== null) {
      const idx = Number(privIdx);
      if (e.target.checked) ui.importDraft.ignoredPrivacyCols.add(idx);
      else ui.importDraft.ignoredPrivacyCols.delete(idx);
      renderImportWizard();
      return;
    }
    if (e.target.name === 'pii-code-action') {
      ui.importDraft.codePiiAction = e.target.value;
      renderImportPreviewTable();
    }
  });

  $('btn-cancel-import').addEventListener('click', () => {
    ui.importDraft = null;
    $('csv-wizard-panel').classList.add('hidden');
  });
  $('btn-confirm-import').addEventListener('click', confirmImportFromWizard);

  $('import-history-list').addEventListener('click', (e) => {
    const batchId = e.target.closest('[data-undo-batch]')?.getAttribute('data-undo-batch');
    if (!batchId) return;
    askConfirm('Deshacer lote importado', 'Se eliminarán todas las evidencias creadas por este lote CSV.', () => {
      state.evidences = state.evidences.filter((ev) => ev.importBatchId !== batchId);
      state.importBatches = state.importBatches.filter((b) => b.id !== batchId);
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      showToast('Lote CSV deshecho correctamente.');
    });
  });

  // Pesos y Perfiles
  $('weights-subject-tabs').addEventListener('click', (e) => {
    const sid = e.target.closest('[data-w-subject]')?.getAttribute('data-w-subject');
    if (!sid) return;
    state.activeSubjectId = sid;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    renderAll();
  });
  $('w-recalc-toggle').addEventListener('change', (e) => {
    getActiveSubject().recalculateProportional = e.target.checked;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderWeightsView();
  });
  $('w-jump-threshold').addEventListener('change', (e) => {
    getActiveSubject().jumpThreshold = clamp(Number(e.target.value) || DEFAULT_JUMP_THRESHOLD, 0.5, 5);
    saveState({ touchUpdatedAt: true, syncCloud: true });
  });
  $('weights-tbody').addEventListener('input', (e) => {
    const sub = getActiveSubject();
    const ni = e.target.getAttribute('data-w-cat-name');
    if (ni !== null) { sub.categories[Number(ni)].name = e.target.value; saveState({ touchUpdatedAt: true, syncCloud: true }); return; }
    const wi = e.target.getAttribute('data-w-cat-weight');
    if (wi !== null) {
      sub.categories[Number(wi)].weight = Math.max(0, round2(Number(e.target.value) || 0));
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderNavAndHeader();
      const sum = getWeightSum(sub);
      const okSum = Math.abs(sum - 100) < 0.01;
      $('weights-sum-card').className = 'rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 ' + (
        okSum ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
              : 'border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200'
      );
      $('weights-sum-card').querySelector('span').textContent = `${formatNumEs(sum, 1)}%`;
    }
  });
  $('weights-tbody').addEventListener('change', (e) => {
    const sub = getActiveSubject();
    const si = e.target.getAttribute('data-w-cat-slot');
    if (si !== null) {
      sub.categories[Number(si)].reportsSlot = e.target.value;
      saveState({ touchUpdatedAt: true, syncCloud: true });
      return;
    }
    if (e.target.getAttribute('data-w-cat-weight') !== null) renderWeightsView();
  });
  $('weights-tbody').addEventListener('click', (e) => {
    const di = e.target.closest('[data-w-cat-del]')?.getAttribute('data-w-cat-del');
    if (di === null || di === undefined) return;
    const sub = getActiveSubject();
    if (sub.categories.length <= 1) return;
    sub.categories.splice(Number(di), 1);
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
  });
  $('btn-w-add-cat').addEventListener('click', () => {
    getActiveSubject().categories.push({ id: uid('cat'), name: 'Nueva evidencia', weight: 0, reportsSlot: 'other' });
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
  });
  $('btn-w-balance').addEventListener('click', () => {
    const cats = getActiveSubject().categories;
    const base = Math.floor(100 / cats.length);
    let rem = 100 - base * cats.length;
    cats.forEach((c) => {
      c.weight = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
    });
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast('Pesos equilibrados al 100%.');
  });
  $('btn-w-reset').addEventListener('click', () => {
    const cur = getActiveSubject();
    askConfirm('Restaurar perfil por defecto', `Se restaurarán las categorías y ponderaciones originales de ${cur.name} alineadas con Reports.`, () => {
      const def = getDefaultSubjectById(cur.id);
      const idx = state.subjects.findIndex((s) => s.id === cur.id);
      if (idx !== -1) state.subjects[idx] = def;
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      showToast('Perfil restaurado.');
    });
  });

  $('groups-manage-list').addEventListener('click', (e) => {
    const editId = e.target.closest('[data-edit-group]')?.getAttribute('data-edit-group');
    if (editId) { openGroupModal(editId); return; }
    const delId = e.target.closest('[data-del-group]')?.getAttribute('data-del-group');
    if (delId) {
      askConfirm('Eliminar grupo', 'Se eliminará este grupo y sus evidencias asociadas.', () => {
        state.groups = state.groups.filter((g) => g.id !== delId);
        state.evidences = state.evidences.filter((ev) => ev.groupId !== delId);
        state.importBatches = state.importBatches.filter((b) => b.groupId !== delId);
        if (state.activeGroupId === delId) state.activeGroupId = state.groups[0].id;
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderAll();
        showToast('Grupo eliminado.');
      });
    }
  });

  // Analítica y Exportación
  $('rep-mode').addEventListener('change', updateReportsPreview);
  $('rep-student').addEventListener('change', updateReportsPreview);
  $('rep-include-formula').addEventListener('change', updateReportsPreview);
  $('btn-copy-reports-output').addEventListener('click', async () => {
    const ok = await copyTextToClipboard($('rep-output').value);
    showToast(ok ? 'Bloque copiado para pegar en Reports.' : 'No se pudo copiar.', ok ? 'success' : 'error');
  });
  $('btn-an-copy-tsv').addEventListener('click', async () => {
    const ok = await copyTextToClipboard(buildTsvString());
    showToast(ok ? 'Tabla TSV copiada para Excel/Sheets.' : 'No se pudo copiar.', ok ? 'success' : 'error');
  });
  if ($('an-group-select')) {
    $('an-group-select').addEventListener('change', (e) => {
      state.activeGroupId = e.target.value;
      ui.analyticsStudent = 'all';
      saveState({ touchUpdatedAt: false });
      renderAll();
    });
  }
  if ($('an-subject-select')) {
    $('an-subject-select').addEventListener('change', (e) => {
      state.activeSubjectId = e.target.value;
      saveState({ touchUpdatedAt: false });
      renderAll();
    });
  }
  if ($('an-term-select')) {
    $('an-term-select').addEventListener('change', (e) => {
      state.activeTerm = e.target.value;
      saveState({ touchUpdatedAt: false });
      renderAll();
    });
  }
  if ($('an-student-select')) {
    $('an-student-select').addEventListener('change', (e) => {
      ui.analyticsStudent = e.target.value;
      renderAnalyticsView();
    });
  }
  $('btn-an-download-csv').addEventListener('click', () => {
    const group = getActiveGroup();
    const subject = getActiveSubject();
    downloadBlob(
      new Blob([buildCsvConsolidatedString()], { type: 'text/csv;charset=utf-8;' }),
      `Medias_${safeFileSlug(group.name)}_${safeFileSlug(subject.name)}_${state.activeTerm}.csv`
    );
    showToast('CSV consolidado descargado (UTF-8 con BOM).');
  });
  $('btn-export-json').addEventListener('click', exportBackupJson);
  $('input-import-json').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || !Array.isArray(parsed.groups)) throw new Error('JSON no válido.');
        const norm = normalizeLoadedState(parsed);
        state.subjects = norm.subjects;
        state.groups = norm.groups;
        state.evidences = norm.evidences;
        state.importBatches = norm.importBatches;
        state.activeGroupId = norm.activeGroupId;
        state.activeSubjectId = norm.activeSubjectId;
        state.activeTerm = norm.activeTerm;
        state.isDemo = false;
        if (parsed.config && typeof parsed.config.darkMode === 'boolean') {
          state.config.darkMode = parsed.config.darkMode;
          applyTheme();
        }
        saveState({ touchUpdatedAt: true, syncCloud: false });
        renderAll();
        if (cloudSync.isConnected()) await cloudSync.pushNow();
        showToast('Backup JSON restaurado correctamente.');
      } catch (err) {
        showToast(`Error al restaurar JSON: ${err.message}`, 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });
}

// ============================================================================
// 11. INICIALIZACIÓN
// ============================================================================
function init() {
  mountAppSwitcher({ currentSlug: SLUG });
  loadInitialData();
  applyTheme();
  onThemeChange(() => {
    applyTheme();
    if (ui.activeView === 'analytics') renderAnalyticsView();
  });
  bindEvents();
  refreshCoreData(null);
  renderAll();

  if (cloudSync.getEffectiveConfig()) {
    cloudSync.ensureInitialized().catch(() => {
      setSyncStatus('local', 'Modo local aislado');
    });
  }

  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
