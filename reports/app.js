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
import { readDiarioEntriesForStudent } from '../shared/cross-reader.js';
import {
  CHART_LAYERS,
  baseChartOptions,
  createBarDataset,
  createLineDataset,
  getChartTheme,
  renderKpiStrip,
  setChartEmptyState
} from '../shared/charts-theme.js';

let reportsBandsChart = null;

const CORE_TAG_PEDAGOGY_GUIDES = {
  apoyo_visual: 'visual scaffolds and graphic organisers alongside instructions',
  lectura_adaptada: 'accessible, clearly spaced text formatting and concise phrasing',
  tiempo_extra: 'flexible pacing and chunked task timing',
  apoyo_grafomotor: 'spacious writing layout or oral/keyboard response flexibility where appropriate',
  pautas_paso_a_paso: 'numbered step-by-step routines and brief check-ins to start tasks',
  enriquecimiento: 'open-ended extension prompts and deeper reasoning challenges',
  e_adicional: 'key vocabulary previews, word banks and sentence starters'
};

let coreData = null;
let diarioImportItems = [];

function extractStageFromCoreGroup(group) {
  const txt = `${(group && group.course) || ''} ${(group && group.name) || ''}`;
  if (/[12]\s*[º°.]?\s*(?:ep|primaria)|\by(?:ear)?\s*[23]\b/i.test(txt)) return 'Y2';
  if (/\by(?:ear)?\s*[789]\b/i.test(txt)) return 'Y7';
  return 'Y6';
}

function populateNewCourseCoreSelect() {
  const sel = document.getElementById('new-course-core-group');
  if (!sel) return;
  const groups = getActiveGroups(coreData || {});
  sel.innerHTML = '<option value="">Crear clase vacía</option>' +
    groups.map(function (g) {
      const cnt = getStudentsByGroup(coreData, g.id, { includeInactive: false }).length;
      return `<option value="${String(g.id).replace(/"/g, '&quot;')}">${String(g.name).replace(/</g, '&lt;')} (${cnt} códigos)</option>`;
    }).join('');
}

function renderStudentCoreSupportBar(st) {
  const bar = document.getElementById('student-core-support-bar');
  const chipsEl = document.getElementById('student-core-support-chips');
  if (!bar || !chipsEl) return;
  if (!st || !st.name) {
    bar.classList.add('hidden');
    chipsEl.innerHTML = '';
    return;
  }
  const meta = getCourseMeta(state.activeCourse);
  const tags = getStudentSupportTags(coreData, st.name, meta ? meta.label : '');
  if (!tags.length) {
    bar.classList.add('hidden');
    chipsEl.innerHTML = '';
    return;
  }
  chipsEl.innerHTML = renderSupportChipsHtml(tags, { compact: true });
  bar.classList.remove('hidden');
}

function refreshCoreData(uid = null) {
  return fetchCoreDataForApp({ uid })
    .then(function (data) {
      coreData = data;
      populateNewCourseCoreSelect();
      renderStudentCoreSupportBar(getSelectedStudent());
      return data;
    })
    .catch(function () { return coreData; });
}

function openReportsCoreSync() {
  openCoreSyncPreviewModal({
    appTitle: 'Reports',
    coreData,
    showCreateGroupOption: true,
    createGroupLabel: 'Crear pestaña de curso si no coincide con ninguna existente',
    createGroupDefault: true,
    computePreview(selectedGroups, opts) {
      const lines = [];
      selectedGroups.forEach(function (g) {
        const list = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        const matchId = state.courseOrder.find(function (cid) {
          const m = getCourseMeta(cid);
          return m && m.label.toLowerCase() === g.name.toLowerCase();
        });
        if (!matchId) {
          lines.push(opts.createMissingGroups
            ? `Nueva pestaña «${g.name}»: se precargarán ${list.length} código(s).`
            : `«${g.name}»: sin clase coincidente (omitida).`);
          return;
        }
        const existing = new Set((state.rosters[matchId] || []).map(function (s) { return String(s.name || '').trim().toLowerCase(); }));
        const toAdd = list.filter(function (cs) { return !existing.has(cs.code.toLowerCase()); }).length;
        lines.push(`«${getCourseMeta(matchId).label}»: +${toAdd} código(s) nuevo(s).`);
      });
      return { lines };
    },
    onConfirm(selectedGroups, opts) {
      let created = 0;
      let added = 0;
      selectedGroups.forEach(function (g) {
        const list = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        let targetId = state.courseOrder.find(function (cid) {
          const m = getCourseMeta(cid);
          return m && m.label.toLowerCase() === g.name.toLowerCase();
        });
        if (!targetId) {
          if (!opts.createMissingGroups) return;
          targetId = 'C_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5);
          state.customCourses[targetId] = {
            id: targetId,
            label: g.name,
            stage: extractStageFromCoreGroup(g),
            badge: g.name + ' · Spanish',
            modeText: 'Especialista de Español · Informe unificado + QA',
            isSpanishOnly: true,
            defaultLang: 'British English (UK)'
          };
          state.courseOrder.push(targetId);
          state.rosters[targetId] = [];
          state.tutorModes[targetId] = false;
          created++;
        }
        const roster = state.rosters[targetId] || (state.rosters[targetId] = []);
        const existing = new Set(roster.map(function (s) { return String(s.name || '').trim().toLowerCase(); }));
        list.forEach(function (cs) {
          if (!existing.has(cs.code.toLowerCase())) {
            roster.push(ensureStudentFields({ name: cs.code, order: roster.length + 1 }, targetId));
            existing.add(cs.code.toLowerCase());
            added++;
          }
        });
        if (!state.selectedIds[targetId] && roster[0]) state.selectedIds[targetId] = roster[0].id;
      });
      saveState();
      renderAll();
      showToast(`Sincronizado: +${added} código(s)` + (created ? `, +${created} pestaña(s)` : '') + '.', 'success');
    }
  });
}

function buildDiarioPreviewText() {
  const checked = diarioImportItems.filter(function (x) { return x.selected; });
  return checked.map(function (en) {
    const dt = new Date(en.dateIso).toLocaleDateString('es-ES');
    const tagsTxt = en.tagLabels.length ? en.tagLabels.join(', ') : '';
    const bits = [tagsTxt, en.note].filter(Boolean).join(' — ');
    return `- [${dt} · ${en.term}${en.subject ? ' · ' + en.subject : ''}] ${bits}`;
  }).join('\n');
}

async function openDiarioImportModal() {
  const st = getSelectedStudent();
  if (!st || !st.name) {
    showToast('Selecciona primero un alumno/código.', 'info');
    return;
  }
  const user = cloudSync && typeof cloudSync.getUser === 'function' ? cloudSync.getUser() : null;
  const res = await readDiarioEntriesForStudent(st.name, { uid: user ? user.uid : null, maxItems: 12 });
  const sub = document.getElementById('diario-import-subtitle');
  const listEl = document.getElementById('diario-import-list');
  const ta = document.getElementById('diario-import-preview-text');
  if (sub) sub.textContent = `Código: ${st.name} · Fuente: ${res.source === 'cloud' ? 'Firestore (solo lectura)' : res.source === 'local' ? 'Caché local (solo lectura)' : 'Sin datos'}`;

  diarioImportItems = res.entries.map(function (en) { return Object.assign({ selected: true }, en); });
  if (!diarioImportItems.length) {
    if (listEl) listEl.innerHTML = '<div class="rounded-xl border border-dashed border-slate-300 p-4 text-xs text-slate-500">No se encontraron observaciones en Diario de Aula para este código.</div>';
    if (ta) ta.value = '';
    openModal('modal-diario-import');
    return;
  }
  if (listEl) {
    listEl.innerHTML = diarioImportItems.map(function (en, idx) {
      const dt = new Date(en.dateIso).toLocaleDateString('es-ES');
      const tagsTxt = en.tagLabels.length ? en.tagLabels.join(', ') : 'Sin etiquetas';
      return `<label class="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer text-xs">
        <input type="checkbox" data-diario-idx="${idx}" checked class="mt-0.5 accent-emerald-700" />
        <span><strong>${dt} · ${en.term}</strong> (${String(tagsTxt).replace(/</g, '&lt;')})${en.note ? `<br/><span class="text-slate-600">${String(en.note).replace(/</g, '&lt;')}</span>` : ''}</span>
      </label>`;
    }).join('');
    listEl.querySelectorAll('[data-diario-idx]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        const i = Number(cb.getAttribute('data-diario-idx'));
        if (diarioImportItems[i]) diarioImportItems[i].selected = cb.checked;
        if (ta) ta.value = buildDiarioPreviewText();
      });
    });
  }
  if (ta) ta.value = buildDiarioPreviewText();
  openModal('modal-diario-import');
}

const SLUG = 'reports';
const STORAGE_KEY_DATA = `${SLUG}_datos`;
const STORAGE_KEY_CONFIG = `${SLUG}_config`;
const STORAGE_KEY_PRIVATE_AI = `${SLUG}_private_ai`;
const STORAGE_KEY_CORRUPT = `${SLUG}_corrupto_backup`;
const LEGACY_STORAGE_KEY_V9 = 'gs_report_studio_v9'; // Solo lectura para migración local

// =======================================================================
// 1. COURSE DEFINITIONS, RUBRICS & CURRICULUM CHIPS
// =======================================================================
const COURSE_META = {
  Y2: {
    id: 'Y2',
    label: 'Year 2 A · Español',
    stage: 'Y2',
    badge: 'Year 2 A · Spanish',
    modeText: 'Especialista de Español · Informe unificado + QA (puedes activar Modo Tutor arriba)',
    isSpanishOnly: true,
    defaultLang: 'British English (UK)'
  },
  Y2_B: {
    id: 'Y2_B',
    label: 'Year 2 B · Español',
    stage: 'Y2',
    badge: 'Year 2 B · Spanish',
    modeText: 'Especialista de Español · Informe unificado + QA (puedes activar Modo Tutor arriba)',
    isSpanishOnly: true,
    defaultLang: 'British English (UK)'
  },
  Y6: {
    id: 'Y6',
    label: 'Year 6 A · Español',
    stage: 'Y6',
    badge: 'Year 6 A · Spanish',
    modeText: 'Especialista de Español · Informe unificado + QA (puedes activar Modo Tutor arriba)',
    isSpanishOnly: true,
    defaultLang: 'British English (UK)'
  },
  Y7_ES: {
    id: 'Y7_ES',
    label: 'Year 7 · Español',
    stage: 'Y7',
    badge: 'Year 7 · Spanish',
    modeText: 'Especialista de Español · Informe unificado + QA (activa Modo Tutor si lo necesitas)',
    isSpanishOnly: true,
    defaultLang: 'British English (UK)'
  }
};

const CURRICULUM_CHIPS = {
  Y2: [
    { label: '+ Conciencia fonológica', text: 'Conciencia fonológica (identificación de sonidos y sílabas).' },
    { label: '+ Adquisición de lectura', text: 'Adquisición de la lectura (relación grafema-fonema y lectura de frases cortas).' },
    { label: '+ Comprensión lectora', text: 'Comprensión lectora inicial (personajes, secuencia de hechos y preguntas sencillas).' },
    { label: '+ Escritura y grafía', text: 'Escritura inicial, grafía legible y construcción de oraciones sencillas.' },
    { label: '+ Expresión oral', text: 'Expresión y comprensión oral en actividades de aula.' },
    { label: '+ Cuaderno y rutinas', text: 'Presentación del cuaderno, seguimiento de instrucciones y rutinas diarias.' },
    { label: '+ Sociales: entorno y clima', text: 'Ciencias Sociales (1.º ciclo): entorno madrileño, paisajes, agua y tiempo atmosférico.' },
    { label: '+ Sociales: tiempo e historia', text: 'Ciencias Sociales (1.º ciclo): medida y orden temporal, fuentes orales e historia local.' },
    { label: '+ Sociales: convivencia', text: 'Ciencias Sociales (1.º ciclo): normas de convivencia, diversidad, seguridad vial y cuidado del entorno.' }
  ],
  Y6: [
    { label: '+ Comprensión lectora', text: 'Comprensión lectora (ideas principales, secundarias e inferencias en distintos textos).' },
    { label: '+ Expresión escrita', text: 'Expresión escrita (organización en párrafos, conectores y adecuación al propósito).' },
    { label: '+ Ortografía y tildes', text: 'Ortografía, acentuación y revisión autónoma de textos propios.' },
    { label: '+ Gramática y vocabulario', text: 'Aplicación de gramática, categorías gramaticales y precisión léxica.' },
    { label: '+ Fluidez lectora y oral', text: 'Lectura en voz alta con entonación y expresión oral estructurada.' },
    { label: '+ Cuaderno y autonomía', text: 'Organización del cuaderno, hábitos de estudio y trabajo autónomo.' },
    { label: '+ Sociales: geografía', text: 'Ciencias Sociales (3.º ciclo): geografía física y política de España y Europa (mapas, relieve, ríos y climas).' },
    { label: '+ Sociales: historia', text: 'Ciencias Sociales (3.º ciclo): cronología y causalidad desde la Edad Media hasta la actualidad.' },
    { label: '+ Sociales: ciudadanía', text: 'Ciencias Sociales (3.º ciclo): instituciones democráticas (Constitución/UE), conciencia medioambiental y consumo responsable.' }
  ],
  Y7: [
    { label: '+ Comprensión inferencial', text: 'Comprensión lectora inferencial y justificación de respuestas con evidencias del texto.' },
    { label: '+ Expresión escrita KS3', text: 'Producción de textos estructurados con progresión temática, registro adecuado y conectores.' },
    { label: '+ Ortografía y revisión', text: 'Aplicación autónoma de reglas ortográficas, acentuación y revisión crítica de borradores.' },
    { label: '+ Exposiciones orales', text: 'Exposiciones orales estructuradas, claridad comunicativa y precisión léxica.' },
    { label: '+ Deberes y autonomía', text: 'Constancia con las tareas de casa, organización del cuaderno y hábitos de estudio.' },
    { label: '+ Pensamiento crítico', text: 'Análisis de fuentes, relación de contenidos y argumentación fundamentada.' },
    { label: '+ Sociales: mapas y TIG', text: 'Ciencias Sociales (3.º ciclo): mapas, variables demográficas, España, Europa y mundo con fuentes geográficas (TIG).' },
    { label: '+ Sociales: memoria y cambio', text: 'Ciencias Sociales (3.º ciclo): relaciones de causalidad, simultaneidad y sucesión (Edad Media a Contemporánea) y memoria democrática.' },
    { label: '+ Sociales: UE y ODS', text: 'Ciencias Sociales (3.º ciclo): valores constitucionales y de la UE, ODS y huella ecológica.' }
  ]
};

const LOMLOE_CYCLE_ANCHORS = {
  Y2: 'CURRICULUM STAGE ANCHOR (Decreto 61/2022, Comunidad de Madrid — 1.º Ciclo EP, 1.º–2.º Primaria): Lengua focuses on oral expression, early reading, sentence-level writing, natural/phonetic spelling, word spacing, capital letters, full stop and guided revision (CE 5.1, CE 9.2 accompanied); Sociales focuses on local Madrid environment, landscapes, basic time sequences and coexistence. Do NOT suggest upper-cycle targets in next_steps (e.g. full Spanish accentuation rules, multi-paragraph essays or fully autonomous editing).',
  Y6: 'CURRICULUM STAGE ANCHOR (Decreto 61/2022, Comunidad de Madrid — 3.º Ciclo EP, 5.º–6.º Primaria): Lengua covers inferential reading, structured multi-paragraph writing, full accentuation/punctuation rules, cohesion and autonomous self-review; Sociales covers Spain/Europe geography, Middle Ages to Contemporary history, Constitution/EU institutions and sustainability. Do NOT suggest early-phonics beginner targets in next_steps unless explicitly stated in teacher ILP/DEA notes.',
  Y7: 'CURRICULUM STAGE ANCHOR (Decreto 61/2022, Comunidad de Madrid — 3.º Ciclo EP, 5.º–6.º Primaria reference): Lengua covers inferential reading, cohesive structured texts, full accentuation/punctuation rules and autonomous draft review; Sociales covers Spain/Europe/world geography with TIG sources, historical causality (Middle Ages–Contemporary), democratic memory, EU values, SDGs and ecological footprint. Do NOT suggest early-phonics beginner targets in next_steps unless explicitly stated in teacher ILP/DEA notes.'
};

const LEARNING_HABITS_RUBRIC = {
  attitude: {
    'Excellent': 'Exemplary focus and resilience; never gets distracted nor gives up when faced with challenge; completes all tasks often going beyond requirements; actively seeks extension and practises until mastery; highly independent, curious and excited about learning.',
    'Good': 'Good focus; does not get distracted and clearly enjoys challenge; finishes all work to the expected level; often seeks further challenge and is developing independence; perseveres until understanding is strong; usually curious and happy to learn.',
    'Expected': 'Satisfactory focus; not often distracted and faces challenge with energy; tries hard when faced with difficulty; completes the vast majority of work set; keeps practising until new concepts are understood; developing independence and follows advice on how to improve.',
    'Working Towards': 'Developing focus; sometimes needs encouragement and one-to-one support to get started and stay focused throughout a task.',
    'Needs improvement': 'Sometimes focused; sometimes gets distracted and distracts others; needs help when facing challenge and perseveres with support; completes most work set though some gaps are visible; sometimes shows independence and willingness to follow advice.',
    'Cause for concern': 'Erratic focus; distracts others; rarely finishes work to the best of their ability according to instructions; avoids challenge and gives up easily; few signs of independence, relying heavily on textbook and teacher notes.'
  },
  languageWillingness: {
    'Excellent': 'Always uses the language of the lesson with teachers and peers; never needs reminders; highly confident in social and academic contexts and keen to develop proficiency further.',
    'Good': 'Nearly always speaks the language of the lesson and hardly ever needs reminders; communicates effectively in all but the most complex contexts and seeks opportunities to improve.',
    'Expected': 'Mostly speaks the language of the lesson but needs occasional reminders; developing confidence and communication skills, and will need more consistent practice to reach the highest grades.',
    'Working Towards': 'Needs regular encouragement and prompting to use the language of the lesson consistently in class.',
    'Needs improvement': 'Occasionally speaks the language of the lesson and needs regular reminders; this leads to some difficulty expressing more complex ideas and accessing parts of the curriculum.',
    'Cause for concern': 'Rarely speaks the language of the lesson even when constantly reminded; struggles to express ideas and sustain fluent conversation, which hinders academic progress.'
  },
  organisation: {
    'Excellent': 'Always on time, immediately ready to learn, and consistently brings the correct equipment and books.',
    'Good': 'Nearly always on time, settles and prepares for learning quickly, and usually brings the correct equipment.',
    'Expected': 'Usually on time, settles well and is ready to learn, and generally brings the required equipment and books.',
    'Working Towards': 'Needs reminders to get started promptly, organise materials and prepare for learning.',
    'Needs improvement': 'Often late to lessons, slow to prepare for learning despite prompts, and sometimes arrives without equipment despite reminders.',
    'Cause for concern': 'Usually late, requires regular prompting to get ready to learn, and regularly comes to lessons without equipment or books.'
  },
  independent: {
    'Excellent': 'Always tries to resolve own questions before asking the teacher; self-motivated, consistently meets deadlines, and always reviews and evaluates own work effectively.',
    'Good': 'Nearly always tries to resolve own questions before asking; largely self-motivated, nearly always meets deadlines, and nearly always reviews and evaluates own work.',
    'Expected': 'Mostly tries to resolve own questions before asking; generally good motivation, mostly meets deadlines, and often reviews and evaluates own work.',
    'Working Towards': 'Developing confidence to start and complete independent written tasks before seeking adult reassurance.',
    'Needs improvement': 'Occasionally tries to resolve own questions before asking; motivation is varied, occasionally misses deadlines, and is still developing review and evaluation skills.',
    'Cause for concern': 'Rarely tries to resolve own questions before asking; displays limited motivation, often misses deadlines, rarely reviews own work and does not act on feedback given.'
  }
};

const KNOWN_SECTION_HEADERS = [
  'Social and Emotional Development',
  'Social and Emotional:',
  'Social Emotional:',
  'Personal and Social Development',
  'Learning Habits and Classroom Engagement',
  'Learning Habits:',
  'English',
  'English:',
  'Mathematics',
  'Maths:',
  'Science',
  'Science:',
  'Cultura Española',
  'Cultura Española:',
  'Wider Curriculum',
  'Priority Support Targets:',
  'Academic Stretch:',
  'Organisation and Challenge:',
  'Organisation and Independence:',
  'Engagement and Organisation:',
  'Organisation and Self-Review:',
  'Spanish:',
  'Spanish'
];

function createDefaultTracker() {
  return {
    ass1: 0,
    ass2: 0,
    trabajo: 0,
    participar: 0,
    cuaderno: 0,
    lectura: 0,
    escritura: 0,
    comprension: 0
  };
}

function createDefaultSociales() {
  return {
    ass1: 0,
    ass2: 0,
    comportamiento: 0,
    cuaderno: 0,
    entender: 0,
    participar: 0
  };
}

function computeTrackerStats(tr, officialOverride) {
  const t = tr || createDefaultTracker();
  const ass1 = parseFloat(t.ass1) || 0;
  const ass2 = parseFloat(t.ass2) || 0;
  const ass1Raw = ass1 * 2;
  const ass2Raw = ass2 * 2;
  const assRaw = ass1Raw + ass2Raw;
  const assTotal = Math.round(assRaw);
  const maxAss = 40;
  const cwTotal = (parseFloat(t.trabajo) || 0) + (parseFloat(t.participar) || 0) + (parseFloat(t.cuaderno) || 0);
  const knTotal = (parseFloat(t.lectura) || 0) + (parseFloat(t.escritura) || 0) + (parseFloat(t.comprension) || 0);
  const calcTotal = Math.round(assRaw + cwTotal + knTotal);
  const total = (typeof officialOverride === 'number' && !isNaN(officialOverride)) ? officialOverride : calcTotal;
  const maxTotal = 100;
  const eq10 = total / 10;
  return { ass1Pts: Math.round(ass1Raw), ass2Pts: Math.round(ass2Raw), assTotal: assTotal, maxAss: maxAss, cwTotal: cwTotal, knTotal: knTotal, total: total, maxTotal: maxTotal, eq10: eq10, missingAss2: ass1 > 0 && ass2 === 0 };
}

function computeSocialesStats(soc, officialOverride) {
  const s = soc || createDefaultSociales();
  const ass1Raw = (parseFloat(s.ass1) || 0) * 2;
  const ass2Raw = (parseFloat(s.ass2) || 0) * 2;
  const assRaw = ass1Raw + ass2Raw;
  const assTotal = Math.round(assRaw);
  const cwTotal = Math.round(((parseFloat(s.comportamiento) || 0) * 2) + ((parseFloat(s.cuaderno) || 0) * 2));
  const knTotal = Math.round((parseFloat(s.entender) || 0) + (parseFloat(s.participar) || 0));
  const calcTotal = Math.round(assRaw + cwTotal + knTotal);
  const total = (typeof officialOverride === 'number' && !isNaN(officialOverride)) ? officialOverride : calcTotal;
  return { assTotal: assTotal, cwTotal: cwTotal, knTotal: knTotal, total: total, maxTotal: 100, eq10: total / 10 };
}

function computeAttainmentBand(pct) {
  const n = Number(pct) || 0;
  if (n <= 0) return { label: 'Sin evaluar', short: '—', color: 'bg-slate-100 text-slate-600 border-slate-200', enDesc: 'Unassessed / pending' };
  if (n >= 85) return { label: 'Mastery (85–100%)', short: 'Mastery', color: 'bg-purple-50 text-purple-800 border-purple-200', enDesc: 'Mastery (consistently high attainment)' };
  if (n >= 70) return { label: 'Secure (70–84%)', short: 'Secure', color: 'bg-sky-50 text-sky-800 border-sky-200', enDesc: 'Secure (strong, dependable attainment)' };
  if (n >= 50) return { label: 'Expected (50–69%)', short: 'Expected', color: 'bg-emerald-50 text-emerald-800 border-emerald-200', enDesc: 'Expected (meeting core age-related expectations)' };
  if (n >= 35) return { label: 'Working Towards (35–49%)', short: 'Working Towards', color: 'bg-amber-50 text-amber-800 border-amber-200', enDesc: 'Working Towards (developing core skills with targeted support)' };
  return { label: 'Below Expected (<35%)', short: 'Below Expected', color: 'bg-rose-50 text-rose-800 border-rose-200', enDesc: 'Working below expected level (requires close structured support)' };
}

function runStudentQAAudit(student, courseId, roster) {
  const checks = [];
  const issues = [];
  const warnings = [];
  if (!student) return { checks: checks, issues: issues, warnings: warnings, ok: true, band: computeAttainmentBand(0) };

  const trStats = computeTrackerStats(student.tracker, student.officialLengua);
  const socStats = computeSocialesStats(student.sociales, student.officialSociales);
  const band = computeAttainmentBand(trStats.total);
  const comment = String(student.tutorComment || '').trim();
  const nextTxt = String(student.nextSteps || '').trim();
  const goalsTxt = String(student.studentGoals || '').trim();
  const combined = [comment, nextTxt, goalsTxt, student.tutorOverallComment || ''].join('\n');
  const wc = countWords(comment);

  // 1. Tracker completeness (no provisional grades / incomplete sections)
  if (trStats.total === 0) {
    issues.push('Tracker vacío (sin notas)');
    checks.push({ type: 'error', text: '⚠️ Tracker sin notas' });
  } else if (trStats.missingAss2) {
    issues.push('Falta Assessment 2 (provisional)');
    checks.push({ type: 'error', text: '⚠️ Falta Ass 2 (provisional)' });
  } else {
    checks.push({ type: 'ok', text: '✓ Tracker completo' });
  }

  // 2. Minimum 125 words
  if (!comment) {
    issues.push('Sin comentario');
    checks.push({ type: 'error', text: '⚠️ Sin comentario' });
  } else if (wc < 125) {
    issues.push('Menos de 125 palabras (' + wc + ')');
    checks.push({ type: 'warn', text: '⚠️ ' + wc + '/125 palabras mín.' });
  } else {
    checks.push({ type: 'ok', text: '✓ ' + wc + ' palabras (≥125)' });
  }

  // 3. No exaggerated conduct phrasing
  if (/\b(exemplary|faultless|impeccable|perfect behaviour|perfect behavior|model pupil|conducta ejemplar|comportamiento impecable)\b/i.test(combined)) {
    issues.push('Tono exagerado en conducta');
    checks.push({ type: 'error', text: '⚠️ Tono exagerado (ej. exemplary/impeccable)' });
  } else if (comment) {
    checks.push({ type: 'ok', text: '✓ Tono conducta neutral' });
  }

  // 3b. Natural school report voice check (flag stiff AI buzzwords)
  if (/\b(underpinned|standout|uniformly polished|delve|testament|shines brightly|tapestry|boasts|remarkable journey|commendable|synergy)\b/i.test(comment)) {
    warnings.push('Vocabulario algo robótico/IA');
    checks.push({ type: 'warn', text: '💡 Suavizar léxico artificial (estilo IA)' });
  }

  // 4. No time references
  if (/\b(throughout term|over the term|this term|first term|term 1|term 2|term 3|since last year|at the beginning of the year|over recent weeks|a lo largo del trimestre|durante el trimestre|este curso|primer trimestre)\b/i.test(combined)) {
    issues.push('Referencia temporal detectada');
    checks.push({ type: 'error', text: '⚠️ Referencia temporal (term/trimestre)' });
  } else if (comment) {
    checks.push({ type: 'ok', text: '✓ Sin referencias de tiempo' });
  }

  // 5. No placeholders, surnames or parenthetical initials
  if (/\[STUDENT|TBD|TODO|provisional|\((GU|GA|G|R|C)\)/i.test(combined)) {
    issues.push('Marcador/iniciales detectados');
    checks.push({ type: 'error', text: '⚠️ Marcador o iniciales (GU/GA/G/C)' });
  }

  // 6. No raw numeric marks inside narrative (e.g. 5/10 or 49%)
  if (/\b\d+(\.\d+)?\s*\/\s*10\b|\b\d{1,3}%/.test(comment)) {
    issues.push('Nota numérica literal en el texto');
    checks.push({ type: 'error', text: '⚠️ Evita números literales (5/10, 49%)' });
  }

  // 7. Next Steps completed (+ optional subject heading check)
  if (!nextTxt) {
    issues.push('Faltan Next Steps');
    checks.push({ type: 'error', text: '⚠️ Sin Next Steps' });
  } else {
    checks.push({ type: 'ok', text: '✓ Next Steps listos' });
    if (state.config && state.config.includeNextHeading && !/^[A-Za-zÁÉÍÓÚÑ\s]+:\s*$/m.test(nextTxt)) {
      warnings.push('Sin encabezado Spanish: en Next Steps');
      checks.push({ type: 'warn', text: 'ℹ️ Falta encabezado (ej. Spanish:)' });
    }
  }

  // 8. Anti-repetition across the same class (first 5 words)
  if (comment && Array.isArray(roster) && roster.length > 1) {
    const opener = comment.toLowerCase().replace(/^[^\w]+/, '').split(/\s+/).slice(0, 5).join(' ');
    const dup = roster.find(function (other) {
      if (other.id === student.id || !other.tutorComment) return false;
      const otherOp = other.tutorComment.toLowerCase().replace(/^[^\w]+/, '').split(/\s+/).slice(0, 5).join(' ');
      return opener.length > 12 && opener === otherOp;
    });
    if (dup) {
      warnings.push('Inicio repetido con ' + dup.name);
      checks.push({ type: 'warn', text: '⚠️ Inicio igual a ' + dup.name });
    }
  }

  // 9. Personalisation evidence indicator
  if ((student.notes && student.notes.trim()) || (student.attainment && student.attainment.trim())) {
    checks.push({ type: 'ok', text: '✓ Evidencia personal añadida' });
  } else {
    warnings.push('Sin nota personal extra');
    checks.push({ type: 'info', text: '💡 Añade 1 detalle personal arriba' });
  }

  // 10. Name integrity check (prevents wrong-student or invented-name reports)
  if (comment) {
    const expectedFirst = getReportFirstName(student.name);
    const normComment = normalizeNameForMatch(comment);
    const normExpected = normalizeNameForMatch(expectedFirst);
    if (normExpected && normExpected !== 'the student' && !new RegExp('\\b' + normExpected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(normComment)) {
      issues.push('No aparece el nombre ' + expectedFirst);
      checks.push({ type: 'error', text: '⚠️ Falta el nombre: ' + expectedFirst });
    }
    if (Array.isArray(roster) && roster.length > 1) {
      const wrongPeer = roster.find(function (other) {
        if (other.id === student.id) return false;
        const otherFirst = normalizeNameForMatch(getReportFirstName(other.name));
        if (!otherFirst || otherFirst.length < 3 || otherFirst === normExpected) return false;
        if (normExpected.indexOf(otherFirst) !== -1 || otherFirst.indexOf(normExpected) !== -1) return false;
        return new RegExp('\\b' + otherFirst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(normComment);
      });
      if (wrongPeer) {
        const wrongName = getReportFirstName(wrongPeer.name);
        issues.push('Aparece el nombre de otro alumno (' + wrongName + ')');
        checks.push({ type: 'error', text: '🚨 Nombre de otro alumno: ' + wrongName });
      }
    }
  }

  // 11. Stale draft warning if grades/notes were edited after generating
  if (student.needsRegen && comment) {
    warnings.push('Notas editadas tras generar');
    checks.push({ type: 'warn', text: '🔄 Notas cambiadas: pulsa Regenerar' });
  }

  return {
    checks: checks,
    issues: issues,
    warnings: warnings,
    ok: issues.length === 0,
    band: band,
    socTotal: socStats.total
  };
}

function buildDemoRoster(prefix) {
  const now = Date.now();
  return [
    {
      id: prefix + '-demo-1',
      order: 1,
      name: 'Alumno/a de ejemplo 1',
      pronouns: 'He/him',
      absent: 0,
      late: 0,
      profile: 'Standard',
      attitude: 'Expected',
      languageWillingness: 'Expected',
      organisation: 'Expected',
      independent: 'Expected',
      tracker: { ass1: 7, ass2: 7.5, trabajo: 7, participar: 7, cuaderno: 7, lectura: 6.5, escritura: 6.5, comprension: 7 },
      sociales: { ass1: 7, ass2: 7, comportamiento: 7, cuaderno: 7, entender: 6.5, participar: 7 },
      attainment: '',
      notes: '',
      rawTable: '',
      tableSummary: '',
      tutorOverallComment: '',
      tutorComment: '',
      nextSteps: '',
      studentGoals: '',
      status: 'Pending',
      updatedAt: now
    },
    {
      id: prefix + '-demo-2',
      order: 2,
      name: 'Alumno/a de ejemplo 2',
      pronouns: 'She/her',
      absent: 0,
      late: 0,
      profile: 'Individualized',
      attitude: 'Good',
      languageWillingness: 'Expected',
      organisation: 'Expected',
      independent: 'Expected',
      tracker: { ass1: 5.5, ass2: 6, trabajo: 6, participar: 5.5, cuaderno: 6, lectura: 5, escritura: 5.5, comprension: 6 },
      sociales: { ass1: 6, ass2: 6, comportamiento: 7, cuaderno: 6, entender: 5.5, participar: 5.5 },
      attainment: '',
      notes: '',
      rawTable: '',
      tableSummary: '',
      tutorOverallComment: '',
      tutorComment: '',
      nextSteps: '',
      studentGoals: '',
      status: 'Pending',
      updatedAt: now
    }
  ];
}

function buildInitialY2Roster() { return buildDemoRoster('y2'); }
function buildInitialY6Roster() { return buildDemoRoster('y6'); }
function buildInitialY7SpanishRoster() { return buildDemoRoster('y7es'); }

// =======================================================================
// 3. STATE, STORAGE & SHARED FIREBASE SYNC
// =======================================================================
const NEUTRAL_CONDUCT_RULE = '- Evita comentarios exagerados o tajantes sobre la conducta en el aula (PROHIBIDO usar frases como "brings exemplary classroom conduct", "exemplary behaviour", "exemplary", "faultless", "impeccable conduct" o similares). Mantén un tono más neutral, prudente y matizado al describir el comportamiento y la actitud, para evitar afirmaciones poco realistas frente a las familias o la coordinación académica. Que sea más neutral aunque tenga muy buenas notas.';

const COORDINATOR_STYLE_RULE = '- Sigue el estilo de coordinación escolar: redacta en 2 párrafos claros y naturales (Párrafo 1: fortalezas y habilidades concretas "can-do" respaldadas por el tracker; Párrafo 2: disposición en el aula, áreas de mejora y enfoque de apoyo "Our focus moving forward / We will continue supporting..."). Usa inglés británico sencillo, cálido y legible para familias (sin palabras artificiales como "underpinned", "standout", "uniformly polished", "delve" o "testament"). En Year 2 incluye un cierre breve y cercano dirigido al alumno (ej. "Well done, [Name]!").';

const DEFAULT_CUSTOM_INSTRUCTIONS = [
  '- NUNCA incluyas apellidos ni iniciales entre paréntesis en los informes; usa únicamente el nombre de pila del alumno.',
  '- NO hagas referencias temporales ni a la duración del curso o trimestre (prohibido usar "a lo largo del trimestre", "durante este trimestre", "en el primer trimestre", "ha completado el trimestre", "este curso", "throughout Term 1", "over the term", "this term", "since last year" o "over recent weeks"). Redacta en presente genérico, enfocado en cómo se dispone el alumno ante la tarea y su desempeño observable actual.',
  NEUTRAL_CONDUCT_RULE,
  COORDINATOR_STYLE_RULE,
  '- En Next Steps / Objetivos incluye SIEMPRE tanto al menos 1-2 objetivos curriculares concretos (lectura, escritura, comprensión, contenidos o hábitos de estudio) como al menos 1 objetivo socioemocional (confianza, gestión de la frustración, colaboración con compañeros, actitud ante retos o pedir ayuda con seguridad).',
  '- Pon cada objetivo en su propia línea separada (nunca varios puntos seguidos en la misma línea).',
  '- Evita mencionar notas numéricas literales (como "un 5/10" o "49%") y mantén un tono cálido, respetuoso y constructivo.',
  '- Que los comentarios sean de al menos 125 palabras (objetivo ideal: entre 135 y 160 palabras), bien desarrollados, específicos y personalizados.'
].join('\n');

const DEFAULT_CONFIG = {
  schoolName: '',
  schoolLocation: '',
  term: 'Term 1',
  coordinatorStyle: 'auto',
  y7Structure: 'leadership_sections',
  length: 'Standard',
  tone: 'Warm, caring, observant & professional (school coordinator style)',
  includeGoals: true,
  includeNextHeading: true,
  spanishOutputLang: 'British English (UK)',
  bulletCopyMode: 'html_list',
  customInstructions: DEFAULT_CUSTOM_INSTRUCTIONS,
  darkMode: false,
  syncAiKey: true,
  firebaseConfig: null
};

const DEFAULT_AI_MODEL = 'gemini-3.8-flash';

const DEFAULT_PRIVATE_AI = {
  apiKey: '',
  model: DEFAULT_AI_MODEL
};

const state = {
  updatedAt: null,
  activeCourse: 'Y2',
  courseOrder: ['Y2', 'Y2_B', 'Y6', 'Y7_ES'],
  customCourses: {},
  tutorModes: { Y2: false, Y2_B: false, Y6: false, Y7_ES: false },
  rosters: { Y2: [], Y2_B: [], Y6: [], Y7_ES: [] },
  selectedIds: { Y2: null, Y2_B: null, Y6: null, Y7_ES: null },
  filter: 'all',
  search: '',
  autoGenOnHabitChange: false,
  batchRunning: false,
  batchCancelRequested: false,
  extractingClass: false,
  generatingIds: new Set(),
  // Multi-file queues: arrays of { id, name, mimeType, base64, previewUrl, sizeKB }
  attachments: {},
  classAttachments: {},
  uploadScope: 'class',
  config: Object.assign({}, DEFAULT_CONFIG),
  privateAi: Object.assign({}, DEFAULT_PRIVATE_AI)
};

// Safeguards for _privateAi sync on new devices with an empty local API key
let lastRemotePrivateAi = null;
let userExplicitlyClearedAiKey = false;

const dom = {};

function getSchoolDisplayName() {
  const name = (state.config && state.config.schoolName ? String(state.config.schoolName).trim() : '');
  return name || 'Report Studio';
}

function getSchoolContextString() {
  const name = (state.config && state.config.schoolName ? String(state.config.schoolName).trim() : '');
  const loc = (state.config && state.config.schoolLocation ? String(state.config.schoolLocation).trim() : '');
  if (name && loc) return name + ' (' + loc + ')';
  if (name) return name;
  if (loc) return 'an international British-curriculum school (' + loc + ')';
  return 'an international British-curriculum school';
}

function getSchoolFilePrefix() {
  const name = (state.config && state.config.schoolName ? String(state.config.schoolName).trim() : '');
  const clean = name.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return clean || 'ReportStudio';
}

function sanitizeConfigForStorage(cfg) {
  const safe = Object.assign({}, DEFAULT_CONFIG, cfg || {});
  delete safe.apiKey;
  delete safe.geminiModel;
  delete safe._privateAi;
  return safe;
}

function sanitizeConfigForSyncAndExport(cfg) {
  const safe = sanitizeConfigForStorage(cfg);
  delete safe.firebaseConfig;
  return safe;
}

function updateSchoolHeader() {
  const schoolName = (state.config && state.config.schoolName ? String(state.config.schoolName).trim() : '');
  const titleText = schoolName ? (schoolName + ' · Report Studio') : 'Report Studio';
  if (dom.appTitle) dom.appTitle.textContent = titleText;
  document.title = titleText;
}

function getCourseMeta(courseId) {
  if (COURSE_META[courseId]) return COURSE_META[courseId];
  if (state.customCourses && state.customCourses[courseId]) return state.customCourses[courseId];
  return COURSE_META.Y6;
}

function isTutorModeEnabled(courseId) {
  return Boolean(state.tutorModes && state.tutorModes[courseId]);
}

function safeReadStorage(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (_) {
    try {
      const corrupt = window.localStorage.getItem(key);
      if (corrupt && key !== STORAGE_KEY_CORRUPT) {
        window.localStorage.setItem(STORAGE_KEY_CORRUPT, corrupt);
      }
    } catch (__) {}
    return null;
  }
}

function ensureStudentFields(st, courseId) {
  const s = Object.assign({
    id: (courseId || 'st').toLowerCase() + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    order: 1,
    name: 'Alumno',
    pronouns: 'They/them',
    absent: 0,
    late: 0,
    profile: 'Standard',
    attitude: 'Expected',
    languageWillingness: 'Expected',
    organisation: 'Expected',
    independent: 'Expected',
    tracker: createDefaultTracker(),
    sociales: createDefaultSociales(),
    attainment: '',
    notes: '',
    rawTable: '',
    tableSummary: '',
    tutorOverallComment: '',
    tutorComment: '',
    nextSteps: '',
    studentGoals: '',
    needsRegen: false,
    status: 'Pending',
    updatedAt: Date.now()
  }, st || {});
  s.tracker = Object.assign(createDefaultTracker(), s.tracker || {});
  s.sociales = Object.assign(createDefaultSociales(), s.sociales || {});
  return s;
}

function setSyncStatus(mode, msg) {
  if (!dom.syncText || !dom.syncDot) return;
  dom.syncText.textContent = msg || 'Modo local aislado';
  let dotCls = 'bg-slate-400';
  if (mode === 'cloud') dotCls = 'bg-emerald-500';
  else if (mode === 'syncing') dotCls = 'bg-amber-400 animate-pulse';
  else if (mode === 'ok') dotCls = 'bg-emerald-500';
  dom.syncDot.className = 'w-2 h-2 rounded-full ' + dotCls;
}

function buildSyncStatePayload() {
  return {
    version: 10,
    updatedAt: state.updatedAt || null,
    activeCourse: state.activeCourse,
    courseOrder: state.courseOrder,
    customCourses: state.customCourses,
    tutorModes: state.tutorModes,
    rosters: state.rosters,
    selectedIds: state.selectedIds,
    config: sanitizeConfigForSyncAndExport(state.config)
  };
}

function applyRemoteData(remoteData) {
  if (!remoteData || typeof remoteData !== 'object' || !remoteData.rosters) return;
  state.customCourses = remoteData.customCourses || {};
  state.tutorModes = Object.assign({ Y2: false, Y2_B: false, Y6: false, Y7_ES: false }, remoteData.tutorModes || {});
  const remoteOrder = Array.isArray(remoteData.courseOrder) && remoteData.courseOrder.length
    ? remoteData.courseOrder
    : Object.keys(remoteData.rosters);
  state.courseOrder = remoteOrder.filter(function (c) { return Boolean(COURSE_META[c] || state.customCourses[c]); });
  if (!state.courseOrder.length) state.courseOrder = ['Y2', 'Y2_B', 'Y6', 'Y7_ES'];
  state.activeCourse = state.courseOrder.indexOf(remoteData.activeCourse) !== -1 ? remoteData.activeCourse : state.courseOrder[0];
  state.rosters = Object.assign({}, remoteData.rosters);
  state.selectedIds = Object.assign({}, remoteData.selectedIds || {});

  const preservedFirebaseConfig = state.config ? state.config.firebaseConfig : null;
  const preservedSyncAiKey = state.config ? state.config.syncAiKey : true;
  if (remoteData.config && typeof remoteData.config === 'object') {
    state.config = sanitizeConfigForStorage(remoteData.config);
    state.config.firebaseConfig = preservedFirebaseConfig || null;
    state.config.syncAiKey = preservedSyncAiKey !== false;
  }

  state.courseOrder.forEach(function (cid) {
    state.rosters[cid] = (state.rosters[cid] || []).map(function (st, idx) {
      const fixed = ensureStudentFields(st, cid);
      if (!fixed.order) fixed.order = idx + 1;
      return fixed;
    });
    if (!state.selectedIds[cid] && state.rosters[cid][0]) {
      state.selectedIds[cid] = state.rosters[cid][0].id;
    }
  });

  state.updatedAt = remoteData.updatedAt || state.updatedAt || null;
  saveState({ touchUpdatedAt: false, syncCloud: false });
  applyTheme();
  updateSchoolHeader();
  renderAll();
}

const cloudSync = createFirebaseSync({
  slug: SLUG,
  embeddedConfig: EMBEDDED_FIREBASE_CONFIG,
  getCustomConfig: function () { return state.config && state.config.firebaseConfig ? state.config.firebaseConfig : null; },
  getState: buildSyncStatePayload,
  onRemotePrivateAi: function (remotePrivateAi) {
    if (remotePrivateAi && remotePrivateAi.apiKey) {
      const remoteKey = String(remotePrivateAi.apiKey).trim();
      const remoteModel = (remotePrivateAi.model ? String(remotePrivateAi.model).trim() : '') || DEFAULT_AI_MODEL;
      if (remoteKey) {
        lastRemotePrivateAi = { apiKey: remoteKey, model: remoteModel };
        if (state.config && state.config.syncAiKey !== false) {
          if (!state.privateAi.apiKey || state.privateAi.apiKey !== remoteKey || state.privateAi.model !== remoteModel) {
            state.privateAi = { apiKey: remoteKey, model: remoteModel };
            userExplicitlyClearedAiKey = false;
            savePrivateAi({ syncCloud: false });
            syncSettingsModalFields();
          }
        }
      }
    }
  },
  getPrivateAiPayload: function () {
    if (state.config && state.config.syncAiKey === false) {
      return null;
    }
    const localKey = state.privateAi && state.privateAi.apiKey ? String(state.privateAi.apiKey).trim() : '';
    if (localKey) {
      return {
        apiKey: localKey,
        model: (state.privateAi.model ? String(state.privateAi.model).trim() : '') || DEFAULT_AI_MODEL
      };
    }
    // En un dispositivo nuevo sin clave local, conservar la clave remota existente
    if (!userExplicitlyClearedAiKey && lastRemotePrivateAi && lastRemotePrivateAi.apiKey) {
      return {
        apiKey: lastRemotePrivateAi.apiKey,
        model: lastRemotePrivateAi.model || DEFAULT_AI_MODEL
      };
    }
    return null;
  },
  onRemoteState: applyRemoteData,
  onSynced: function () {
    // Timestamp de sincronización solo local (no ensucia el estado remoto)
    try {
      const safe = sanitizeConfigForStorage(state.config);
      safe.lastSyncAt = new Date().toISOString();
      window.localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(safe));
    } catch (_) {}
  },
  onStatusChange: function (mode, label) { setSyncStatus(mode, label); },
  onAuthChange: function (user) {
    renderCloudModal();
    refreshCoreData(user ? user.uid : null);
  },
  onPermissionDenied: function () {
    showToast('Nube reservada al titular. Tu trabajo continúa seguro en modo local en este dispositivo.', 'info');
  }
});

async function signInTeacherCloud() {
  try {
    const result = await cloudSync.signInWithGoogle();
    if (!result.ok) {
      showToast('Añade primero la configuración de Firebase para activar la nube.', 'info');
      return;
    }
    showToast('Sesión docente iniciada.', 'success');
  } catch (err) {
    showToast('No se pudo iniciar sesión: ' + (err.code || err.message), 'error');
  }
}

async function signOutTeacherCloud() {
  await cloudSync.signOut();
  showToast('Sesión cerrada. Sigues trabajando en modo local aislado.', 'info');
}

function renderCloudModal() {
  if (!dom.cloudStatusBanner || !dom.cloudAuthControls || !dom.firebaseConfigInput) return;
  const cfg = cloudSync.getEffectiveConfig();
  const user = cloudSync.getUser();

  dom.firebaseConfigInput.value = state.config && state.config.firebaseConfig
    ? JSON.stringify(state.config.firebaseConfig, null, 2)
    : '';
  dom.cloudAuthControls.innerHTML = '';

  if (user) {
    dom.cloudStatusBanner.className = 'p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-xs text-emerald-900 leading-relaxed';
    dom.cloudStatusBanner.innerHTML = '<strong>Sincronización activa:</strong> conectado como <strong>' + escapeHtml(user.email || user.uid) + '</strong>. Los cambios se replican en tiempo real en <code>reports_app/' + escapeHtml(user.uid) + '</code> con respaldo local inmediato.';

    const btnSync = document.createElement('button');
    btnSync.type = 'button';
    btnSync.className = 'px-3.5 py-2 rounded-lg bg-gs-700 hover:bg-gs-800 text-white text-xs font-semibold cursor-pointer transition';
    btnSync.textContent = 'Sincronizar ahora';
    btnSync.addEventListener('click', function () {
      cloudSync.pushNow().then(function () { showToast('Nube actualizada.', 'success'); });
    });

    const btnOut = document.createElement('button');
    btnOut.type = 'button';
    btnOut.className = 'px-3.5 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold cursor-pointer transition';
    btnOut.textContent = 'Cerrar sesión';
    btnOut.addEventListener('click', signOutTeacherCloud);

    dom.cloudAuthControls.append(btnSync, btnOut);
  } else if (cfg) {
    dom.cloudStatusBanner.className = 'p-3 rounded-xl border border-gs-200 bg-gs-50 text-xs text-gs-900 leading-relaxed';
    dom.cloudStatusBanner.innerHTML = '<strong>Modo local aislado:</strong> todos tus datos se guardan solo en este dispositivo (<code>reports_datos</code>) sin consultar ni escribir en la nube. Si eres el titular, inicia sesión con Google para sincronizar tus dispositivos.';

    const btnIn = document.createElement('button');
    btnIn.type = 'button';
    btnIn.className = 'px-4 py-2 rounded-lg bg-gs-700 hover:bg-gs-800 text-white text-xs font-semibold cursor-pointer transition';
    btnIn.textContent = 'Iniciar sesión docente (Google)';
    btnIn.addEventListener('click', signInTeacherCloud);

    dom.cloudAuthControls.appendChild(btnIn);
  } else {
    dom.cloudStatusBanner.className = 'p-3 rounded-xl border border-gs-200 bg-gs-50 text-xs text-gs-900 leading-relaxed';
    dom.cloudStatusBanner.innerHTML = '<strong>Modo local aislado activo:</strong> la app funciona sin nube guardando todo en <code>reports_datos</code>. Si deseas sincronización multidispositivo con tu propio proyecto Firebase, pega abajo tu <code>firebaseConfig</code>.';
  }
}

function savePrivateAi(opts) {
  const syncCloud = opts && typeof opts.syncCloud === 'boolean' ? opts.syncCloud : false;
  try {
    window.localStorage.setItem(STORAGE_KEY_PRIVATE_AI, JSON.stringify({
      apiKey: (state.privateAi && state.privateAi.apiKey ? String(state.privateAi.apiKey).trim() : ''),
      model: (state.privateAi && state.privateAi.model ? String(state.privateAi.model).trim() : '') || DEFAULT_AI_MODEL
    }));
  } catch (_) {}
  if (syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
    cloudSync.schedulePush();
  }
}

function loadPrivateAi() {
  const saved = safeReadStorage(STORAGE_KEY_PRIVATE_AI);
  if (saved && typeof saved === 'object') {
    state.privateAi = {
      apiKey: saved.apiKey ? String(saved.apiKey).trim() : '',
      model: (saved.model ? String(saved.model).trim() : '') || DEFAULT_AI_MODEL
    };
  } else {
    state.privateAi = Object.assign({}, DEFAULT_PRIVATE_AI);
  }
}

function saveState(opts) {
  const touchUpdatedAt = opts && typeof opts.touchUpdatedAt === 'boolean' ? opts.touchUpdatedAt : true;
  const syncCloud = opts && typeof opts.syncCloud === 'boolean' ? opts.syncCloud : true;

  if (touchUpdatedAt) {
    state.updatedAt = new Date().toISOString();
  }

  try {
    const dataPayload = {
      version: 10,
      updatedAt: state.updatedAt || null,
      activeCourse: state.activeCourse,
      courseOrder: state.courseOrder,
      customCourses: state.customCourses,
      tutorModes: state.tutorModes,
      rosters: state.rosters,
      selectedIds: state.selectedIds
    };
    const safeConfig = sanitizeConfigForStorage(state.config);
    window.localStorage.setItem(STORAGE_KEY_DATA, JSON.stringify(dataPayload));
    window.localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(safeConfig));
    savePrivateAi({ syncCloud: false });
    if (!cloudSync.isConnected()) {
      setSyncStatus('local', 'Modo local aislado');
    }
  } catch (_) {
    if (!cloudSync.isConnected()) {
      setSyncStatus('local', 'Sesión local (memoria)');
    }
  }

  if (syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
    cloudSync.schedulePush();
  }
}

function loadInitialData() {
  loadPrivateAi();
  const savedData = safeReadStorage(STORAGE_KEY_DATA);
  const savedConfig = safeReadStorage(STORAGE_KEY_CONFIG);

  if (savedData && savedData.rosters) {
    state.updatedAt = savedData.updatedAt || null;
    state.customCourses = savedData.customCourses || {};
    state.tutorModes = Object.assign({ Y2: false, Y2_B: false, Y6: false, Y7_ES: false }, savedData.tutorModes || {});
    const savedOrder = Array.isArray(savedData.courseOrder) && savedData.courseOrder.length ? savedData.courseOrder : ['Y2', 'Y2_B', 'Y6', 'Y7_ES'];
    state.courseOrder = savedOrder.filter(function (c) { return Boolean(COURSE_META[c] || state.customCourses[c]); });
    if (!state.courseOrder.length) state.courseOrder = ['Y2', 'Y2_B', 'Y6', 'Y7_ES'];
    state.activeCourse = state.courseOrder.indexOf(savedData.activeCourse) !== -1 ? savedData.activeCourse : state.courseOrder[0];
    state.rosters = Object.assign({}, savedData.rosters);
    state.selectedIds = Object.assign({}, savedData.selectedIds || {});
    state.config = sanitizeConfigForStorage(savedConfig || savedData.config || {});
  } else {
    // One-time read-only migration from legacy key if present in the same browser
    const legacy = safeReadStorage(LEGACY_STORAGE_KEY_V9);
    if (legacy && legacy.rosters) {
      state.updatedAt = legacy.updatedAt || new Date().toISOString();
      state.customCourses = legacy.customCourses || {};
      state.tutorModes = Object.assign({ Y2: false, Y2_B: false, Y6: false, Y7_ES: false }, legacy.tutorModes || {});
      const legacyOrder = Array.isArray(legacy.courseOrder) && legacy.courseOrder.length ? legacy.courseOrder : ['Y2', 'Y2_B', 'Y6', 'Y7_ES'];
      state.courseOrder = legacyOrder.filter(function (c) { return Boolean(COURSE_META[c] || state.customCourses[c]); });
      if (!state.courseOrder.length) state.courseOrder = ['Y2', 'Y2_B', 'Y6', 'Y7_ES'];
      state.activeCourse = state.courseOrder.indexOf(legacy.activeCourse) !== -1 ? legacy.activeCourse : state.courseOrder[0];
      state.rosters = Object.assign({}, legacy.rosters);
      state.selectedIds = Object.assign({}, legacy.selectedIds || {});
      if (legacy.config && legacy.config.apiKey && !state.privateAi.apiKey) {
        state.privateAi.apiKey = String(legacy.config.apiKey).trim();
      }
      state.config = sanitizeConfigForStorage(legacy.config || {});
    } else {
      // Estado demo en dispositivo nuevo: dejar updatedAt vacío para no pisar datos reales de la nube
      state.updatedAt = null;
      state.courseOrder = ['Y2', 'Y2_B', 'Y6', 'Y7_ES'];
      state.customCourses = {};
      state.tutorModes = { Y2: false, Y2_B: false, Y6: false, Y7_ES: false };
      state.rosters = {
        Y2: buildInitialY2Roster(),
        Y2_B: [],
        Y6: buildInitialY6Roster(),
        Y7_ES: buildInitialY7SpanishRoster()
      };
      state.activeCourse = 'Y2';
      state.selectedIds = {
        Y2: state.rosters.Y2[0] ? state.rosters.Y2[0].id : null,
        Y2_B: null,
        Y6: state.rosters.Y6[0] ? state.rosters.Y6[0].id : null,
        Y7_ES: state.rosters.Y7_ES[0] ? state.rosters.Y7_ES[0].id : null
      };
      state.config = sanitizeConfigForStorage(DEFAULT_CONFIG);
    }
  }

  // Ensure every course roster has normalised student fields and a valid selection
  state.courseOrder.forEach(function (cid) {
    state.rosters[cid] = (state.rosters[cid] || []).map(function (st, idx) {
      const fixed = ensureStudentFields(st, cid);
      if (!fixed.order) fixed.order = idx + 1;
      return fixed;
    });
    if (!state.selectedIds[cid] && state.rosters[cid][0]) {
      state.selectedIds[cid] = state.rosters[cid][0].id;
    }
  });

  // Never stamp updatedAt or trigger cloud push during initial load
  saveState({ touchUpdatedAt: false, syncCloud: false });
}

// =======================================================================
// 4. ROSTER HELPERS & NAME NORMALISATION
// =======================================================================
function getActiveRoster() {
  return state.rosters[state.activeCourse] || [];
}

function getSelectedStudent() {
  const roster = getActiveRoster();
  const sid = state.selectedIds[state.activeCourse];
  if (!roster.length) return null;
  return roster.find(function (s) { return s.id === sid; }) || roster[0];
}

function getReportFirstName(rawName) {
  const cleaned = String(rawName || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/^\d+[\.\)\-\s]+/, '')
    .trim();
  if (!cleaned) return 'The student';
  const parts = cleaned.split(/\s+/);
  if (parts.length >= 2 && /^(emma|maría|maria|ana|josé|jose|juan|luis|miguel)$/i.test(parts[0])) {
    return parts[0] + ' ' + parts[1];
  }
  return parts[0];
}

function normalizeNameForMatch(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findMatchingStudent(roster, incomingName) {
  if (!Array.isArray(roster) || !incomingName) return null;
  const normIn = normalizeNameForMatch(incomingName);
  if (!normIn) return null;
  const inTokens = normIn.split(' ');
  const inFirst = inTokens[0];
  const inSecond = inTokens[1] || '';

  // 1. Exact fullNameHint or exact name match
  for (let i = 0; i < roster.length; i++) {
    const st = roster[i];
    const normName = normalizeNameForMatch(st.name);
    const normHint = normalizeNameForMatch(st.fullNameHint || '');
    if (normHint && (normHint === normIn || normHint.indexOf(normIn) === 0 || normIn.indexOf(normHint) === 0)) {
      return st;
    }
    if (normName === normIn) return st;
  }

  // 2. Match by first name + initial in parentheses like "Nombre (A)" vs "Nombre Apellido"
  for (let i = 0; i < roster.length; i++) {
    const st = roster[i];
    const parenMatch = String(st.name || '').match(/\(([A-Za-zÁÉÍÓÚÑ]+)\)/);
    const stFirst = normalizeNameForMatch(getReportFirstName(st.name)).split(' ')[0];
    if (parenMatch && stFirst === inFirst && inSecond) {
      const init = normalizeNameForMatch(parenMatch[1]);
      const secondAndThird = (inTokens[1] || '') + (inTokens[2] || '');
      if (inSecond.indexOf(init) === 0 || secondAndThird.indexOf(init) === 0) {
        return st;
      }
    }
  }

  // 3. Unique first-name match (only if unambiguous in roster)
  const sameFirst = roster.filter(function (st) {
    const stFirst = normalizeNameForMatch(getReportFirstName(st.name)).split(' ')[0];
    return stFirst === inFirst;
  });
  if (sameFirst.length === 1) return sameFirst[0];

  return null;
}

function isUngradedPlaceholderRow(student, courseId) {
  if (!student) return true;
  const tr = computeTrackerStats(student.tracker, student.officialLengua);
  const soc = computeSocialesStats(student.sociales, student.officialSociales);
  const hasTracker = tr.total > 0 || soc.total > 0;
  const hasTableOrNotes = Boolean((student.tableSummary && student.tableSummary.trim()) || (student.rawTable && student.rawTable.trim()));
  if (isTutorModeEnabled(courseId)) return false;
  return !hasTracker && !hasTableOrNotes;
}

function normalizeBullets(raw) {
  const str = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!str) return '';
  // Split inline bullets like "• Target 1 • Target 2" onto separate lines
  const splitInline = str.replace(/([^\n])\s*([•●▪])\s+/g, '$1\n$2 ');
  const lines = splitInline.split('\n');
  const out = [];
  lines.forEach(function (rawLine) {
    const line = rawLine.trim();
    if (!line) return;
    if (isKnownHeading(line)) {
      if (out.length) out.push('');
      out.push(line);
      return;
    }
    const clean = line.replace(/^[•\-*●▪]\s*/, '').replace(/^\d+[\.\)]\s+/, '').trim();
    if (clean) out.push('• ' + clean);
  });
  return out.join('\n').trim();
}

// =======================================================================
// 5. GEMINI API ENGINE (TEXT + MULTIMODAL VISION / PDF)
// =======================================================================
function ensureModelOption(modelId, label) {
  if (!dom.cfgGeminiModel || !modelId) return;
  const exists = Array.prototype.some.call(dom.cfgGeminiModel.options, function (opt) {
    return opt.value === modelId;
  });
  if (!exists) {
    const opt = document.createElement('option');
    opt.value = modelId;
    opt.textContent = label || modelId;
    dom.cfgGeminiModel.appendChild(opt);
  }
}

async function detectAvailableGeminiModels() {
  const apiKey = (state.privateAi && state.privateAi.apiKey ? String(state.privateAi.apiKey).trim() : '');
  if (!apiKey) {
    showToast('Pega primero tu clave API de Gemini para detectar los modelos disponibles.', 'info');
    return;
  }

  const btn = dom.btnDetectModels;
  const hint = dom.geminiModelHint;
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Detectando...';
  }
  if (hint) {
    hint.textContent = 'Consultando los modelos habilitados para tu clave API...';
  }

  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, 15000);

  try {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models?key=' + encodeURIComponent(apiKey);
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    clearTimeout(timer);

    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      const apiMsg = (data && data.error && data.error.message) ? data.error.message : ('HTTP ' + res.status);
      throw new Error(apiMsg);
    }

    const models = (Array.isArray(data.models) ? data.models : [])
      .filter(function (m) {
        const name = String(m && m.name ? m.name : '');
        const methods = Array.isArray(m && m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        return /gemini/i.test(name) && methods.indexOf('generateContent') !== -1;
      })
      .map(function (m) {
        const id = String(m.name || '').replace(/^models\//, '').trim();
        const display = String(m.displayName || id).trim();
        return { id: id, display: display };
      })
      .filter(function (m) { return Boolean(m.id); });

    if (!models.length) {
      throw new Error('Google no devolvió modelos Gemini compatibles con generateContent para esta clave.');
    }

    models.sort(function (a, b) {
      const rank = function (id) {
        if (id === 'gemini-3.8-flash') return 0;
        if (id === 'gemini-3.5-flash-lite') return 1;
        if (id === 'gemini-4-hydrogen') return 2;
        if (/flash/i.test(id)) return 3;
        if (/pro/i.test(id)) return 4;
        return 5;
      };
      const ra = rank(a.id);
      const rb = rank(b.id);
      if (ra !== rb) return ra - rb;
      return a.id.localeCompare(b.id);
    });

    if (dom.cfgGeminiModel) {
      const prevValue = (state.privateAi && state.privateAi.model ? String(state.privateAi.model).trim() : '') || dom.cfgGeminiModel.value || DEFAULT_AI_MODEL;
      const oldGroup = document.getElementById('detected-models-group');
      if (oldGroup && oldGroup.parentNode) oldGroup.parentNode.removeChild(oldGroup);

      const group = document.createElement('optgroup');
      group.id = 'detected-models-group';
      group.label = 'Disponibles en tu API Key';
      models.forEach(function (m) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.display === m.id ? m.id : (m.display + ' (' + m.id + ')');
        group.appendChild(opt);
      });
      dom.cfgGeminiModel.appendChild(group);

      const hasPrev = models.some(function (m) { return m.id === prevValue; });
      const chosen = hasPrev ? prevValue : models[0].id;
      dom.cfgGeminiModel.value = chosen;
      if (chosen !== prevValue) {
        state.privateAi.model = chosen;
        if (state.privateAi.apiKey) {
          lastRemotePrivateAi = { apiKey: state.privateAi.apiKey, model: chosen };
        }
        savePrivateAi({ syncCloud: true });
      }
    }

    if (hint) {
      hint.textContent = models.length + ' modelo(s) detectado(s) para tu clave API.';
    }
    showToast(models.length + ' modelo(s) Gemini disponibles detectados.', 'success');
  } catch (err) {
    clearTimeout(timer);
    const msg = err && err.name === 'AbortError'
      ? 'Tiempo de espera agotado (15s) al consultar modelos.'
      : (err && err.message ? err.message : 'No se pudieron consultar los modelos.');
    if (hint) {
      hint.textContent = 'No se pudo detectar la lista: ' + msg;
    }
    showToast('Error al detectar modelos: ' + msg, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Detectar disponibles';
    }
  }
}

async function callGemini(systemPrompt, userParts, responseSchema, opts) {
  const apiKey = (state.privateAi && state.privateAi.apiKey ? String(state.privateAi.apiKey).trim() : '');
  if (!apiKey) {
    throw new Error('Falta tu clave API de Gemini. Añádela en Ajustes (se guarda en privado y nunca se exporta en el JSON).');
  }
  const model = (state.privateAi && state.privateAi.model ? String(state.privateAi.model).trim() : '') || DEFAULT_AI_MODEL;
  const temperature = opts && typeof opts.temperature === 'number' ? opts.temperature : 0.45;
  const timeoutMs = opts && opts.timeoutMs ? opts.timeoutMs : 55000;
  const maxRetries = opts && typeof opts.maxRetries === 'number' ? opts.maxRetries : 2;

  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: userParts }],
    generationConfig: {
      temperature: temperature,
      responseMimeType: 'application/json'
    }
  };
  if (responseSchema) {
    payload.generationConfig.responseSchema = responseSchema;
  }

  let lastError = null;
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(apiKey);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timer);

      if (!res.ok) {
        const errData = await res.json().catch(function () { return {}; });
        const apiMsg = (errData && errData.error && errData.error.message) ? errData.error.message : ('HTTP ' + res.status);
        if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
          await new Promise(function (r) { setTimeout(r, 1500 * Math.pow(2, attempt)); });
          continue;
        }
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          lastError = new Error('Clave no válida o sin permiso: ' + apiMsg);
          break;
        }
        if (res.status === 429) {
          lastError = new Error('Límite temporal de peticiones alcanzado con ' + model + '. Espera unos segundos o cambia a Gemini 3.5 Flash-Lite en Ajustes.');
          break;
        }
        if (res.status === 404) {
          lastError = new Error('El modelo "' + model + '" no está disponible para esta clave. Pulsa "Detectar disponibles" o elige otro modelo en Ajustes.');
          break;
        }
        lastError = new Error('HTTP ' + res.status + ' (' + model + '): ' + apiMsg.slice(0, 180));
        continue;
      }

      const data = await res.json();
      const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
      if (!parts || !parts.length) {
        throw new Error('Respuesta vacía de Gemini.');
      }
      const rawText = parts
        .filter(function (p) { return !p.thought && typeof p.text === 'string'; })
        .map(function (p) { return p.text; })
        .join('')
        .trim();
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      return JSON.parse(cleaned);
    } catch (err) {
      clearTimeout(timer);
      lastError = err && err.name === 'AbortError'
        ? new Error('Tiempo de espera agotado (' + Math.round(timeoutMs / 1000) + 's). Prueba de nuevo o revisa tu clave API en Ajustes.')
        : err;
      if (attempt < maxRetries && err && err.name !== 'AbortError') {
        await new Promise(function (r) { setTimeout(r, 1000 * (attempt + 1)); });
        continue;
      }
      break;
    }
  }

  throw lastError || new Error('No se pudo conectar con la API de Gemini. Revisa tu conexión o configura tu clave en Ajustes.');
}

function getEffectiveCoordinatorStyle(courseId) {
  const pref = (state.config && state.config.coordinatorStyle) || 'auto';
  if (pref !== 'auto') return pref;
  const meta = getCourseMeta(courseId);
  return meta.stage === 'Y2' ? 'primary_warm' : 'upper_evidence';
}

function buildSystemPrompt(courseId, student) {
  const meta = getCourseMeta(courseId);
  const lang = (state.config && state.config.spanishOutputLang) || 'British English (UK)';
  const isEnglish = lang.indexOf('English') !== -1;
  const tutorMode = isTutorModeEnabled(courseId);
  const styleKey = getEffectiveCoordinatorStyle(courseId);
  const includeGoals = Boolean(state.config && state.config.includeGoals);
  const includeHeading = Boolean(state.config && state.config.includeNextHeading);
  const customRules = String((state.config && state.config.customInstructions) || '').trim();
  const firstName = getReportFirstName(student && student.name);

  const styleBlock = styleKey === 'primary_warm'
    ? [
        'PRIMARY COORDINATOR BENCHMARK (lower primary British-curriculum report style):',
        '- Write 2 cohesive, warm, parent-friendly paragraphs (total 135–160 words for the Spanish Comment).',
        '- Paragraph 1 ("Can-do" strengths & classroom voice): mirror a natural British Primary register—e.g. "demonstrates a good/sound understanding of...", "participates willingly/actively during lessons", "is developing her/his skills as a reader", "can explain her/his ideas clearly", "shows genuine interest when...".',
        '- Paragraph 2 (Honest, gentle areas for development + partnership forward): mirror supportive phrasing—e.g. "Writing/Reading, however, can sometimes feel more challenging for [Name]", "Her/His main area for development is transferring what she/he demonstrates orally into independent written work", "At times, [Name] benefits from encouragement/one-to-one support to get started and stay focused", "Our focus moving forward will be helping [Name] build greater confidence and independence...", "We will continue supporting [Name] to recognise that asking for help is a positive step".',
        '- Close Paragraph 2 with one brief, warm encouragement addressed directly to the child (e.g. "Keep up the steady effort, ' + firstName + '!" or "Well done, ' + firstName + '!").'
      ].join('\n')
    : [
        'UPPER PRIMARY / KS3 COORDINATOR BENCHMARK (upper primary & KS3 British-curriculum report style):',
        '- Write 2 clear, well-balanced, evidence-grounded paragraphs (total 135–160 words for the Spanish Comment).',
        '- Paragraph 1 (Attainment & specific "can-do" evidence): mirror clear academic register—e.g. "demonstrates a strong/sound understanding of...", "One of her/his strengths is...", "can locate relevant information and use clues in a passage to...", "can organise ideas clearly so that the reader can follow...", "approaches tasks with steady care and accuracy".',
        '- Paragraph 2 (Learning habits, honest variability & constructive next focus): mirror constructive phrasing—e.g. "responds well to familiar routines and clear first steps", "Engagement can sometimes vary, though when focused she/he is capable of producing strong work", "responds positively to feedback", "sometimes needs brief reminders to stay focused and review finished work", "With greater consistency and structured support, [Name] is well placed to consolidate further progress", "Our focus moving forward will be...".'
      ].join('\n');

  const lines = [
    'You are an experienced Spanish Specialist Teacher' + (tutorMode ? ' and Form Tutor' : '') + ' at ' + getSchoolContextString() + ', writing official school reports for ' + meta.label + '.',
    'Refer to the pupil strictly by their first name ONLY: "' + firstName + '" (NEVER include surnames, parenthetical initials, or any other student name).',
    '',
    LOMLOE_CYCLE_ANCHORS[meta.stage] || LOMLOE_CYCLE_ANCHORS.Y6,
    '',
    styleBlock,
    '',
    'NEXT STEPS BENCHMARK:',
    '- Open bullets with clear action verbs: "Continue developing...", "Practise...", "Build confidence in...", "Build independence by...", "Focus on...".',
    '',
    'CRITICAL TONE & QUALITY ASSURANCE RULES:',
    '- Ground every claim strictly in the provided tracker scores, attainment band, and teacher observations. Never contradict the tracker attainment band.',
    '- STRICT ANTI-INVENTION RULE: Adopt ONLY the tone, sentence rhythm, and 2-paragraph structure above—NEVER invent book titles, projects, experiments, clubs, competitions, or classroom anecdotes that were not explicitly provided in SPECIFIC CURRICULUM / TASK EVIDENCE or TEACHER PERSONALISED / ILP OBSERVATIONS. If no extra topic evidence is provided, refer strictly to observable skills measured in the Spanish Tracker (assessments, reading aloud, written expression, reading comprehension, notebook, classwork, and oral participation).',
    '- NEVER exaggerate classroom conduct (FORBIDDEN words/phrases: "exemplary", "brings exemplary classroom conduct", "faultless", "impeccable", "model pupil", "perfect behaviour"). Keep conduct descriptions neutral, measured, realistic and professionally defensible even for Mastery students.',
    '- NEVER include time or term-length references (FORBIDDEN: "throughout Term 1", "over the term", "this term", "first term", "since last year", "over recent weeks", "a lo largo del trimestre", "durante el trimestre", "este curso"). Write in present / timeless observable framing.',
    '- NEVER mention raw numeric marks or percentages inside the narrative prose (no "5/10", "49%", "8.5").',
    '- Avoid robotic AI buzzwords (never use "underpinned", "standout", "uniformly polished", "delve", "testament", "shines brightly", "tapestry", "boasts", "remarkable journey", "commendable", "synergy").',
    '- Write ONE unified Spanish report integrating all Lengua and Sociales evidence smoothly without separating them into separate Lengua/Sociales sub-headings.',
    '- Minimum length for spanish_comment: AT LEAST 125 words (target 135–160 words).',
    '- For next_steps: provide 3 concrete, actionable targets, each on its own separate line starting with "• " (always include 1–2 curriculum targets AND at least 1 social-emotional / learning-confidence target).' + (includeHeading ? ' Start next_steps with the heading line "Spanish:" on its own line before the bullets.' : ''),
    includeGoals
      ? '- For student_goals: write 3 short, encouraging first-person ("I...") goals, each on its own line starting with "• ".'
      : '- Return an empty string "" for student_goals.',
    tutorMode
      ? '- Since Tutor Mode is ON, ALSO write tutor_overall_comment (110–140 words) reflecting overall personal development, attendance awareness if relevant, and the 4 official learning habit descriptors.'
      : '- Return an empty string "" for tutor_overall_comment.'
  ];

  if (customRules) {
    lines.push('', 'TEACHER CUSTOM INSTRUCTIONS (follow all content rules; ignore the language these rules are written in):', customRules);
  }

  lines.push(
    '',
    'MANDATORY OUTPUT LANGUAGE LOCK (OVERRIDES EVERYTHING ABOVE):',
    isEnglish
      ? '- You MUST write ALL JSON text fields exclusively in natural, authentic BRITISH ENGLISH (UK spelling: organisation, behaviour, practise [verb], programme, focused). Even though the teacher instructions and notes may be in Spanish, the final report MUST be 100% in British English.'
      : '- You MUST write ALL JSON text fields exclusively in natural, authentic Peninsular Spanish (Español de España).'
  );

  return lines.join('\n');
}

function buildUserPrompt(courseId, student) {
  const meta = getCourseMeta(courseId);
  const firstName = getReportFirstName(student.name);
  const tr = student.tracker || createDefaultTracker();
  const soc = student.sociales || createDefaultSociales();
  const trStats = computeTrackerStats(tr, student.officialLengua);
  const socStats = computeSocialesStats(soc, student.officialSociales);
  const bandL = computeAttainmentBand(trStats.total);
  const bandS = computeAttainmentBand(socStats.total);

  const parts = [
    'GROUP: ' + meta.label + ' (Stage: ' + meta.stage + ')',
    'STUDENT FIRST NAME (USE EXACTLY THIS NAME ONLY): ' + firstName,
    'PRONOUNS: ' + (student.pronouns || 'They/them'),
    'PROFILE TYPE: ' + (student.profile || 'Standard'),
    'TARGET LENGTH PREFERENCE: ' + ((state.config && state.config.length) || 'Standard') + ' (strictly >= 125 words for spanish_comment)',
    'TONE PREFERENCE: ' + ((state.config && state.config.tone) || 'Warm, caring, observant & professional')
  ];

  if (trStats.total > 0) {
    parts.push(
      '',
      'SPANISH (LENGUA) TRACKER EVIDENCE (use to inform prose—do NOT print raw numbers):',
      '- Overall Lengua Attainment Band: ' + bandL.enDesc + ' (' + trStats.total + '/100)',
      '- Assessments (40%): Ass1=' + tr.ass1 + '/10, Ass2=' + (trStats.missingAss2 ? 'PENDING (do not claim Ass2 is completed)' : (tr.ass2 + '/10')),
      '- Class Work (30%): Work/Behaviour/Autonomy=' + tr.trabajo + '/10, Participation/Understanding=' + tr.participar + '/10, Notebook=' + tr.cuaderno + '/10',
      '- Knowledge (30%): Reading Aloud=' + tr.lectura + '/10, Written Expression=' + tr.escritura + '/10, Reading Comprehension=' + tr.comprension + '/10'
    );
  }

  if (socStats.total > 0) {
    parts.push(
      '',
      'SPANISH (SOCIALES / CONTENT) TRACKER EVIDENCE (weave naturally into the single unified Spanish comment—do NOT create a separate Sociales section):',
      '- Overall Content Attainment Band: ' + bandS.enDesc + ' (' + socStats.total + '/100)',
      '- Assessments (40%): Ass1=' + soc.ass1 + '/10, Ass2=' + soc.ass2 + '/10',
      '- Class Work (40%): Classroom Conduct/Focus=' + soc.comportamiento + '/10, Notebook=' + soc.cuaderno + '/10',
      '- Knowledge (20%): Understanding/Presentations=' + soc.entender + '/10, Participation=' + soc.participar + '/10'
    );
  }

  if (isTutorModeEnabled(courseId)) {
    parts.push(
      '',
      'TUTOR MODE HABITS & ATTENDANCE:',
      '- Days Absent: ' + (student.absent || 0) + ' | Days Late: ' + (student.late || 0),
      '- Attitude to learning: ' + student.attitude + ' (' + (LEARNING_HABITS_RUBRIC.attitude[student.attitude] || '') + ')',
      '- Willingness to speak language: ' + student.languageWillingness + ' (' + (LEARNING_HABITS_RUBRIC.languageWillingness[student.languageWillingness] || '') + ')',
      '- Organisation for learning: ' + student.organisation + ' (' + (LEARNING_HABITS_RUBRIC.organisation[student.organisation] || '') + ')',
      '- Independent learning: ' + student.independent + ' (' + (LEARNING_HABITS_RUBRIC.independent[student.independent] || '') + ')'
    );
  }

  if (student.attainment && student.attainment.trim()) {
    parts.push('', 'SPECIFIC CURRICULUM / TASK EVIDENCE:', student.attainment.trim());
  }
  if (student.notes && student.notes.trim()) {
    parts.push('', 'TEACHER PERSONALISED / ILP OBSERVATIONS (HIGH PRIORITY):', student.notes.trim());
  }
  const incPed = document.getElementById('chk-include-core-pedagogy');
  if (incPed && incPed.checked) {
    const meta = getCourseMeta(courseId);
    const supportTags = getStudentSupportTags(coreData, student.name, meta ? meta.label : '');
    const genericGuides = supportTags
      .map(function (t) { return CORE_TAG_PEDAGOGY_GUIDES[t.id]; })
      .filter(Boolean);
    if (genericGuides.length) {
      parts.push(
        '',
        'GENERIC PEDAGOGICAL ACCESS STRATEGIES (OPTIONAL, NO DIAGNOSES OR CODES):',
        '- Frame support constructively as classroom strategies: ' + genericGuides.join('; ') + '.'
      );
    }
  }
  if (student.tableSummary && student.tableSummary.trim()) {
    parts.push('', 'EXTRACTED TABLE SUMMARY:', student.tableSummary.trim());
  }
  if (student.rawTable && student.rawTable.trim()) {
    parts.push('', 'PASTED REPORT TABLE TEXT:', student.rawTable.trim().slice(0, 2000));
  }

  parts.push('', 'Return ONLY the valid JSON object matching the schema.');
  return parts.join('\n');
}

const REPORT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    spanish_comment: { type: 'STRING' },
    next_steps: { type: 'STRING' },
    student_goals: { type: 'STRING' },
    tutor_overall_comment: { type: 'STRING' }
  },
  required: ['spanish_comment', 'next_steps', 'student_goals', 'tutor_overall_comment']
};

async function generateStudentReport(student, courseId, opts) {
  if (!student) return false;
  const targetId = student.id;
  const targetCourse = courseId || state.activeCourse;
  if (state.generatingIds.has(targetId)) return false;

  state.generatingIds.add(targetId);
  renderRoster();
  renderEditor();

  try {
    const sysPrompt = buildSystemPrompt(targetCourse, student);
    const userPrompt = buildUserPrompt(targetCourse, student);
    const res = await callGemini(sysPrompt, [{ text: userPrompt }], REPORT_RESPONSE_SCHEMA, { temperature: 0.45 });

    // Always look up the exact student by ID inside targetCourse to avoid cross-writing
    const liveRoster = state.rosters[targetCourse] || [];
    const liveStudent = liveRoster.find(function (s) { return s.id === targetId; });
    if (!liveStudent) return false;

    liveStudent.tutorComment = String(res.spanish_comment || '').trim();
    liveStudent.nextSteps = normalizeBullets(res.next_steps || '');
    if (state.config && state.config.includeGoals && res.student_goals) {
      liveStudent.studentGoals = normalizeBullets(res.student_goals);
    }
    if (isTutorModeEnabled(targetCourse) && res.tutor_overall_comment) {
      liveStudent.tutorOverallComment = String(res.tutor_overall_comment || '').trim();
    }
    liveStudent.status = 'Draft AI';
    liveStudent.needsRegen = false;
    liveStudent._userEdited = true;
    liveStudent.updatedAt = Date.now();
    saveState();

    if (!opts || !opts.silent) {
      showToast('✅ Informe generado para ' + getReportFirstName(liveStudent.name), 'success');
    }
    return true;
  } catch (err) {
    if (!opts || !opts.silent) {
      showToast('❌ Error con ' + getReportFirstName(student.name) + ': ' + err.message, 'error');
    }
    throw err;
  } finally {
    state.generatingIds.delete(targetId);
    renderAll();
  }
}

async function executeBatchList(studentsToRun, courseId) {
  if (state.batchRunning || !studentsToRun.length) return;
  state.batchRunning = true;
  state.batchCancelRequested = false;

  dom.batchBanner.classList.remove('hidden');
  dom.btnBatchGenerate.disabled = true;

  let ok = 0;
  let failed = 0;
  const total = studentsToRun.length;

  for (let i = 0; i < total; i++) {
    if (state.batchCancelRequested) break;
    const st = studentsToRun[i];
    const firstName = getReportFirstName(st.name);
    dom.batchStatusLabel.textContent = 'Generando informe de ' + firstName + '...';
    dom.batchCounterLabel.textContent = (i + 1) + ' / ' + total;
    dom.batchProgressBar.style.width = Math.round(((i) / total) * 100) + '%';

    try {
      await generateStudentReport(st, courseId, { silent: true });
      ok++;
    } catch (_) {
      failed++;
    }
    dom.batchProgressBar.style.width = Math.round(((i + 1) / total) * 100) + '%';

    if (i < total - 1 && !state.batchCancelRequested) {
      await new Promise(function (r) { setTimeout(r, 450); });
    }
  }

  state.batchRunning = false;
  dom.batchBanner.classList.add('hidden');
  dom.btnBatchGenerate.disabled = false;
  renderAll();

  if (state.batchCancelRequested) {
    showToast('Lote detenido: ' + ok + ' generados.', 'info');
  } else if (failed > 0) {
    showToast('Lote terminado: ' + ok + ' OK, ' + failed + ' con error. Puedes reintentar los pendientes.', 'error');
  } else {
    showToast('⚡ ' + ok + ' informes generados correctamente.', 'success');
  }
}

// =======================================================================
// 6. MULTIMODAL FILE UPLOAD (MULTI-IMAGE / PDF TWO-PASS EXTRACTION)
// =======================================================================
function getCurrentAttachmentBucketKey() {
  if (state.uploadScope === 'class') return 'class:' + state.activeCourse;
  const st = getSelectedStudent();
  return st ? ('student:' + st.id) : ('class:' + state.activeCourse);
}

function getCurrentAttachments() {
  const key = getCurrentAttachmentBucketKey();
  if (!Array.isArray(state.attachments[key])) state.attachments[key] = [];
  return state.attachments[key];
}

function setCurrentAttachments(list) {
  const key = getCurrentAttachmentBucketKey();
  state.attachments[key] = list;
}

function readPdfFile(file) {
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.indexOf(',') !== -1 ? dataUrl.split(',')[1] : dataUrl;
      resolve({
        id: 'att-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        name: file.name || 'documento.pdf',
        mimeType: 'application/pdf',
        base64: base64,
        previewUrl: null,
        sizeKB: Math.max(1, Math.round((file.size || 0) / 1024)),
        subjectHint: 'auto'
      });
    };
    reader.onerror = function () { reject(new Error('No se pudo leer el PDF.')); };
    reader.readAsDataURL(file);
  });
}

function compressImageFile(file) {
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function (ev) {
      const img = new Image();
      img.onload = function () {
        try {
          const maxSide = 2400;
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxSide || h > maxSide) {
            const ratio = Math.min(maxSide / w, maxSide / h);
            w = Math.round(w * ratio);
            h = Math.round(h * ratio);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const outUrl = canvas.toDataURL('image/jpeg', 0.9);
          const base64 = outUrl.split(',')[1];
          resolve({
            id: 'att-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            name: file.name || ('captura-' + new Date().toLocaleTimeString().replace(/:/g, '-') + '.jpg'),
            mimeType: 'image/jpeg',
            base64: base64,
            previewUrl: outUrl,
            sizeKB: Math.max(1, Math.round((base64.length * 3 / 4) / 1024)),
            subjectHint: 'auto'
          });
        } catch (e) {
          reject(e);
        }
      };
      img.onerror = function () { reject(new Error('No se pudo decodificar la imagen.')); };
      img.src = ev.target.result;
    };
    reader.onerror = function () { reject(new Error('No se pudo leer la imagen.')); };
    reader.readAsDataURL(file);
  });
}

async function handleIncomingFiles(fileList) {
  if (!fileList || !fileList.length) return;
  const arr = Array.prototype.slice.call(fileList);
  const current = getCurrentAttachments();
  let added = 0;

  for (let i = 0; i < arr.length; i++) {
    const f = arr[i];
    if (!f) continue;
    try {
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '')) {
        const item = await readPdfFile(f);
        current.push(item);
        added++;
      } else if ((f.type && f.type.indexOf('image/') === 0) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name || '')) {
        const item = await compressImageFile(f);
        current.push(item);
        added++;
      }
    } catch (err) {
      showToast('No se pudo cargar ' + (f.name || 'archivo') + ': ' + err.message, 'error');
    }
  }

  if (added > 0) {
    setCurrentAttachments(current);
    renderAttachmentUI();
    showToast('📸 ' + added + ' archivo(s) listo(s). Pulsa "Actualizar notas" o "Actualizar y generar".', 'info');
  }
}

function normalizeOutOfTen(val) {
  if (val === null || val === undefined || val === '') return 0;
  let n = parseFloat(String(val).replace(',', '.'));
  if (isNaN(n) || n < 0) return 0;
  if (n > 10 && n <= 20) n = n / 2;
  if (n > 10) n = 10;
  return Math.round(n * 100) / 100;
}

function hasAnyPositiveMetric(obj) {
  if (!obj || typeof obj !== 'object') return false;
  return Object.keys(obj).some(function (k) { return (parseFloat(obj[k]) || 0) > 0; });
}

function guessPronouns(name) {
  const first = normalizeNameForMatch(getReportFirstName(name)).split(' ')[0];
  const female = ['alba', 'carmen', 'carla', 'clara', 'elena', 'irene', 'laura', 'lucia', 'maria', 'marta', 'paula', 'sara', 'sofia', 'valeria'];
  const male = ['adrian', 'alejandro', 'alvaro', 'carlos', 'david', 'diego', 'hugo', 'javier', 'jorge', 'juan', 'luis', 'marcos', 'mario', 'martin', 'miguel', 'pablo', 'pedro', 'sergio', 'victor'];
  if (female.indexOf(first) !== -1) return 'She/her';
  if (male.indexOf(first) !== -1) return 'He/him';
  if (/a$/.test(first)) return 'She/her';
  return 'They/them';
}

function buildUniqueDisplayName(fullName, existingRoster) {
  const first = getReportFirstName(fullName);
  const tokens = String(fullName || '').trim().split(/\s+/);
  const collision = existingRoster.some(function (s) {
    return normalizeNameForMatch(getReportFirstName(s.name)) === normalizeNameForMatch(first);
  });
  if (!collision || tokens.length < 2) return first;
  const secondInit = tokens[1].charAt(0).toUpperCase();
  return first + ' (' + secondInit + ')';
}

const SINGLE_SUBJECT_EXTRACTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    detected_subject: { type: 'STRING' },
    rows: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          full_name: { type: 'STRING' },
          ass1: { type: 'NUMBER' },
          ass2: { type: 'NUMBER' },
          trabajo_or_comp: { type: 'NUMBER' },
          participar: { type: 'NUMBER' },
          cuaderno: { type: 'NUMBER' },
          lectura_or_entender: { type: 'NUMBER' },
          escritura: { type: 'NUMBER' },
          comprension: { type: 'NUMBER' },
          official_total: { type: 'NUMBER' }
        },
        required: ['full_name']
      }
    }
  },
  required: ['detected_subject', 'rows']
};

async function extractTrackerRowsFromFile(att, forcedSubject) {
  const isLenguaPass = forcedSubject === 'lengua';
  const isSocialesPass = forcedSubject === 'sociales';

  const sys = [
    'You are an exact OCR data extractor for "Spanish Tracker" spreadsheets at ' + getSchoolContextString() + '.',
    'CRITICAL COLUMN RULES:',
    '- For SPANISH (LENGUA) tables: look for the Knowledge (30%) columns named "Lectura", "Expresión escrita", "Comprensión lectora" (Class Work 30% has 3 columns: Trabajo/Autonomía or Comportamiento, Entender/Participar, Cuaderno). Note that each Assessment has TWO sub-columns: left = base score out of 10 (e.g. 7.5), right = weighted score out of 20 (e.g. 15). ALWAYS extract the BASE SCORE OUT OF 10!',
    '- For SPANISH (SOCIALES) tables: look for Class Work (40%) with TWO double-columns ("Comportamiento" and "Cuaderno", each showing base /10 on the left and weighted /20 on the right) and Knowledge (20%) with TWO columns ("Entender"/"Exposiciones" and "Participar"). ALWAYS extract BASE SCORES OUT OF 10!',
    isLenguaPass ? '- EXTRACT ONLY THE SPANISH (LENGUA) TABLE across all pages. If there is no Lengua table in this file, return detected_subject="none" and rows=[].' : '',
    isSocialesPass ? '- EXTRACT ONLY THE SPANISH (SOCIALES) TABLE across all pages. If there is no Sociales table in this file, return detected_subject="none" and rows=[].' : '',
    (!isLenguaPass && !isSocialesPass) ? '- First identify if this image shows "lengua" (has Lectura / Expresión escrita / Comprensión lectora) or "sociales" (has Class Work 40% + Knowledge 20%). Set detected_subject to "lengua" or "sociales".' : '',
    '- Ignore greyed-out or completely empty rows (all zeros).',
    '- Map fields cleanly: ass1 (/10), ass2 (/10), trabajo_or_comp (/10), participar (/10), cuaderno (/10), lectura_or_entender (/10), escritura (/10, Lengua only), comprension (/10, Lengua only), official_total (the rightmost TOTAL 100% column).'
  ].filter(Boolean).join('\n');

  const userParts = [
    { text: 'Extract all student rows with exact base scores out of 10 and the official TOTAL 100%.' },
    { inlineData: { mimeType: att.mimeType, data: att.base64 } }
  ];

  return await callGemini(sys, userParts, SINGLE_SUBJECT_EXTRACTION_SCHEMA, { temperature: 0.1, timeoutMs: 55000 });
}

async function extractSingleStudentTableSummary(files, student) {
  const sys = [
    'You are an assistant extracting a single pupil\'s school report table (grades and learning habits) for ' + getSchoolContextString() + '.',
    'Return JSON with "summary" (concise structured factual summary of all visible grades and learning habits for this pupil) and optional numeric Spanish Lengua/Sociales scores if present.'
  ].join('\n');

  const schema = {
    type: 'OBJECT',
    properties: {
      summary: { type: 'STRING' }
    },
    required: ['summary']
  };

  const parts = [{ text: 'Extract the grades and learning habit descriptors shown in these attached files for pupil ' + getReportFirstName(student.name) + '.' }];
  files.forEach(function (f) {
    parts.push({ inlineData: { mimeType: f.mimeType, data: f.base64 } });
  });
  return await callGemini(sys, parts, schema, { temperature: 0.1, timeoutMs: 55000 });
}

async function analyzeAttachmentsAndImport(shouldGenerate) {
  const files = getCurrentAttachments();
  if (!files.length) {
    showToast('Adjunta primero una captura o PDF.', 'info');
    return;
  }
  if (state.extractingClass) return;

  state.extractingClass = true;
  const originalBtnText = dom.btnAnalyzeAndGenerate ? dom.btnAnalyzeAndGenerate.textContent : '';
  if (dom.btnExtractOnly) dom.btnExtractOnly.disabled = true;
  if (dom.btnAnalyzeAndGenerate) {
    dom.btnAnalyzeAndGenerate.disabled = true;
    dom.btnAnalyzeAndGenerate.textContent = '⏳ Leyendo tabla(s)...';
  }

  try {
    if (state.uploadScope === 'student') {
      const st = getSelectedStudent();
      if (!st) throw new Error('Selecciona un alumno primero.');
      const res = await extractSingleStudentTableSummary(files, st);
      st.tableSummary = String(res.summary || '').trim();
      st.needsRegen = true;
      st.updatedAt = Date.now();
      setCurrentAttachments([]);
      saveState();
      renderAll();
      showToast('📥 Tabla extraída para ' + getReportFirstName(st.name), 'success');
      if (shouldGenerate) {
        await generateStudentReport(st, state.activeCourse);
      }
      return;
    }

    // WHOLE CLASS EXTRACTION (independent pass per file + two passes for PDFs)
    const courseId = state.activeCourse;
    const replaceRoster = Boolean(dom.chkReplaceRoster && dom.chkReplaceRoster.checked);
    const roster = replaceRoster ? [] : (state.rosters[courseId] || []).slice();
    let lenguaCount = 0;
    let socialesCount = 0;
    const touchedIds = new Set();

    function applyExtractedRows(subject, rows) {
      if (!Array.isArray(rows) || !rows.length) return 0;
      let count = 0;
      rows.forEach(function (r) {
        const rawName = String(r.full_name || '').trim();
        if (!rawName || rawName.length < 2) return;
        const vals = {
          ass1: normalizeOutOfTen(r.ass1),
          ass2: normalizeOutOfTen(r.ass2),
          tc: normalizeOutOfTen(r.trabajo_or_comp),
          part: normalizeOutOfTen(r.participar),
          cuad: normalizeOutOfTen(r.cuaderno),
          le: normalizeOutOfTen(r.lectura_or_entender),
          esc: normalizeOutOfTen(r.escritura),
          comp: normalizeOutOfTen(r.comprension)
        };
        const offTot = parseFloat(r.official_total);
        const hasData = hasAnyPositiveMetric(vals) || (offTot > 0);
        if (!hasData) return;

        let st = findMatchingStudent(roster, rawName);
        if (!st) {
          st = ensureStudentFields({
            order: roster.length + 1,
            name: buildUniqueDisplayName(rawName, roster),
            fullNameHint: rawName,
            pronouns: guessPronouns(rawName),
            status: 'Pending'
          }, courseId);
          roster.push(st);
        } else if (!st.fullNameHint) {
          st.fullNameHint = rawName;
        }

        if (subject === 'lengua') {
          st.tracker = {
            ass1: vals.ass1,
            ass2: vals.ass2,
            trabajo: vals.tc,
            participar: vals.part,
            cuaderno: vals.cuad,
            lectura: vals.le,
            escritura: vals.esc,
            comprension: vals.comp
          };
          if (!isNaN(offTot) && offTot > 0 && offTot <= 100) st.officialLengua = Math.round(offTot);
          else delete st.officialLengua;
        } else if (subject === 'sociales') {
          st.sociales = {
            ass1: vals.ass1,
            ass2: vals.ass2,
            comportamiento: vals.tc,
            cuaderno: vals.cuad,
            entender: vals.le,
            participar: vals.part
          };
          if (!isNaN(offTot) && offTot > 0 && offTot <= 100) st.officialSociales = Math.round(offTot);
          else delete st.officialSociales;
        }

        st.needsRegen = true;
        st.updatedAt = Date.now();
        touchedIds.add(st.id);
        count++;
      });
      return count;
    }

    for (let i = 0; i < files.length; i++) {
      const att = files[i];
      if (dom.btnAnalyzeAndGenerate) {
        dom.btnAnalyzeAndGenerate.textContent = '⏳ Leyendo archivo ' + (i + 1) + '/' + files.length + '...';
      }

      if (att.mimeType === 'application/pdf' && att.subjectHint === 'auto') {
        // Two independent passes for multi-page PDFs (Lengua + Sociales)
        const resL = await extractTrackerRowsFromFile(att, 'lengua');
        lenguaCount += applyExtractedRows('lengua', resL && resL.rows);
        const resS = await extractTrackerRowsFromFile(att, 'sociales');
        socialesCount += applyExtractedRows('sociales', resS && resS.rows);
      } else if (att.subjectHint === 'lengua' || att.subjectHint === 'sociales') {
        const resForced = await extractTrackerRowsFromFile(att, att.subjectHint);
        const c = applyExtractedRows(att.subjectHint, resForced && resForced.rows);
        if (att.subjectHint === 'lengua') lenguaCount += c;
        else socialesCount += c;
      } else {
        const resAuto = await extractTrackerRowsFromFile(att, 'auto');
        const subj = String((resAuto && resAuto.detected_subject) || '').toLowerCase().indexOf('soc') !== -1 ? 'sociales' : 'lengua';
        const c = applyExtractedRows(subj, resAuto && resAuto.rows);
        if (subj === 'lengua') lenguaCount += c;
        else socialesCount += c;
      }
    }

    if (lenguaCount === 0 && socialesCount === 0) {
      throw new Error('No se detectaron filas de notas válidas. Prueba a etiquetar cada archivo como Lengua o Sociales haciendo clic en su etiqueta.');
    }

    state.rosters[courseId] = roster;
    if (!state.selectedIds[courseId] && roster[0]) {
      state.selectedIds[courseId] = roster[0].id;
    }
    setCurrentAttachments([]);
    if (dom.chkReplaceRoster) dom.chkReplaceRoster.checked = false;
    saveState();
    renderAll();

    showToast('📥 Notas importadas — Lengua: ' + lenguaCount + ' filas | Sociales: ' + socialesCount + ' filas', 'success');

    if (shouldGenerate) {
      const toGen = roster.filter(function (s) {
        return touchedIds.has(s.id) && !isUngradedPlaceholderRow(s, courseId);
      });
      if (toGen.length) {
        await executeBatchList(toGen, courseId);
      }
    }
  } catch (err) {
    showToast('❌ ' + err.message, 'error');
  } finally {
    state.extractingClass = false;
    if (dom.btnExtractOnly) dom.btnExtractOnly.disabled = false;
    if (dom.btnAnalyzeAndGenerate) {
      dom.btnAnalyzeAndGenerate.disabled = false;
      dom.btnAnalyzeAndGenerate.textContent = originalBtnText || '🚀 Actualizar TODA la clase y generar';
    }
    renderAttachmentUI();
  }
}

// =======================================================================
// 7. UTILITIES: ESCAPE, WORD COUNT, BULK TRACKER PASTE & RICH DOCS COPY
// =======================================================================
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function countWords(str) {
  const s = String(str || '').trim();
  return s ? s.split(/\s+/).length : 0;
}

function isKnownHeading(line) {
  const t = String(line || '').trim();
  if (!t) return false;
  if (KNOWN_SECTION_HEADERS.indexOf(t) !== -1) return true;
  return /^[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑ\s&]{1,34}:$/.test(t);
}

function parseBulkPasteText(rawText, forcedType) {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
  const parsed = [];

  lines.forEach(function (line) {
    if (line.indexOf('\t') !== -1) {
      const cols = line.split('\t').map(function (c) { return c.trim(); });
      let nameIdx = 0;
      if (/^\d+$/.test(cols[0]) && cols[1] && !/^\d/.test(cols[1])) nameIdx = 1;
      const rawName = cols[nameIdx];
      if (!rawName || /^(full name|nombre|student|assessment|term|year)/i.test(rawName)) return;

      const nums = cols.slice(nameIdx + 1)
        .filter(function (v) { return v !== ''; })
        .map(function (v) { return parseFloat(v.replace(',', '.')); })
        .filter(function (n) { return !isNaN(n); });

      if (!nums.length) {
        parsed.push({ mode: 'nameOnly', name: rawName, pronouns: guessPronouns(rawName) });
        return;
      }

      // Detect Lengua (typically 14 numbers: a1,w1,a2,w2,avg,tr,pa,cu,avg,le,es,co,avg,tot) vs Sociales (typically 13 numbers)
      let subject = forcedType || 'auto';
      if (subject === 'auto') {
        subject = nums.length <= 13 ? 'sociales' : 'lengua';
      }

      if (subject === 'lengua' && nums.length >= 12) {
        parsed.push({
          mode: 'tracker',
          subject: 'lengua',
          name: rawName,
          tracker: {
            ass1: normalizeOutOfTen(nums[0]),
            ass2: normalizeOutOfTen(nums[2]),
            trabajo: normalizeOutOfTen(nums[5]),
            participar: normalizeOutOfTen(nums[6]),
            cuaderno: normalizeOutOfTen(nums[7]),
            lectura: normalizeOutOfTen(nums[9]),
            escritura: normalizeOutOfTen(nums[10]),
            comprension: normalizeOutOfTen(nums[11])
          },
          officialTotal: nums.length >= 14 ? Math.round(nums[13]) : null
        });
      } else if (subject === 'sociales' && nums.length >= 11) {
        parsed.push({
          mode: 'tracker',
          subject: 'sociales',
          name: rawName,
          sociales: {
            ass1: normalizeOutOfTen(nums[0]),
            ass2: normalizeOutOfTen(nums[2]),
            comportamiento: normalizeOutOfTen(nums[5]),
            cuaderno: normalizeOutOfTen(nums[7]),
            entender: normalizeOutOfTen(nums[10]),
            participar: normalizeOutOfTen(nums[11] !== undefined ? nums[11] : nums[10])
          },
          officialTotal: nums.length >= 13 ? Math.round(nums[13] !== undefined ? nums[13] : nums[12]) : null
        });
      } else {
        parsed.push({ mode: 'nameOnly', name: rawName, pronouns: guessPronouns(rawName) });
      }
    } else {
      // Simple list: "Name" or "Name, ella" or "Name, el"
      const parts = line.split(',');
      const rawName = parts[0].replace(/^\d+[\.\)\-\s]+/, '').trim();
      if (!rawName) return;
      let pronouns = guessPronouns(rawName);
      if (parts[1]) {
        const hint = parts[1].trim().toLowerCase();
        if (/^(ella|she|f)/.test(hint)) pronouns = 'She/her';
        else if (/^(el|él|he|m)/.test(hint)) pronouns = 'He/him';
        else if (/^(neutro|they|n)/.test(hint)) pronouns = 'They/them';
      }
      parsed.push({ mode: 'nameOnly', name: rawName, pronouns: pronouns });
    }
  });
  return parsed;
}

function formatRichHtmlFromText(text, bulletMode) {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return '';
  const mode = bulletMode || (state.config && state.config.bulletCopyMode) || 'html_list';
  const lines = raw.split('\n');
  const htmlParts = [];
  let inList = false;

  function closeList() {
    if (inList) {
      htmlParts.push('</ul>');
      inList = false;
    }
  }

  lines.forEach(function (rawLine) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      return;
    }
    if (isKnownHeading(line)) {
      closeList();
      htmlParts.push('<p style="margin:8px 0 4px 0;"><strong>' + escapeHtml(line) + '</strong></p>');
      return;
    }
    if (/^[•\-*●▪]\s+/.test(line)) {
      const clean = line.replace(/^[•\-*●▪]\s+/, '').trim();
      if (mode === 'html_list') {
        if (!inList) {
          htmlParts.push('<ul style="margin:4px 0 8px 18px;padding:0;">');
          inList = true;
        }
        htmlParts.push('<li style="margin:2px 0;">' + escapeHtml(clean) + '</li>');
      } else if (mode === 'plain_lines') {
        closeList();
        htmlParts.push('<p style="margin:2px 0;">' + escapeHtml(clean) + '</p>');
      } else {
        closeList();
        htmlParts.push('<p style="margin:2px 0;">• ' + escapeHtml(clean) + '</p>');
      }
      return;
    }
    closeList();
    htmlParts.push('<p style="margin:0 0 8px 0;">' + escapeHtml(line) + '</p>');
  });
  closeList();
  return htmlParts.join('');
}

function formatPlainForCopy(text, bulletMode) {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return '';
  const mode = bulletMode || (state.config && state.config.bulletCopyMode) || 'html_list';
  if (mode === 'plain_lines') {
    return raw.split('\n').map(function (l) {
      const t = l.trim();
      return /^[•\-*●▪]\s+/.test(t) ? t.replace(/^[•\-*●▪]\s+/, '') : t;
    }).join('\n');
  }
  return raw;
}

function copyRichTextForDocs(plainText, htmlText, label) {
  const plain = String(plainText || '').trim();
  if (!plain) {
    showToast('El recuadro está vacío.', 'info');
    return;
  }
  let copied = false;

  // Rich HTML copy via hidden contenteditable node (works inside iFrames with execCommand)
  if (htmlText) {
    try {
      const container = document.createElement('div');
      container.setAttribute('contenteditable', 'true');
      container.style.position = 'fixed';
      container.style.left = '-9999px';
      container.style.top = '0';
      container.style.opacity = '0';
      container.style.fontFamily = 'Arial, sans-serif';
      container.style.fontSize = '10.5pt';
      container.innerHTML = htmlText;
      document.body.appendChild(container);
      const range = document.createRange();
      range.selectNodeContents(container);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      copied = document.execCommand('copy');
      sel.removeAllRanges();
      document.body.removeChild(container);
    } catch (_) {
      copied = false;
    }
  }

  if (!copied) {
    try {
      const ta = document.createElement('textarea');
      ta.value = plain;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      copied = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (_) {
      copied = false;
    }
  }

  if (copied) {
    showToast('📋 Copiado: ' + (label || 'Texto listo para Google Docs'), 'success');
  } else {
    showToast('No se pudo copiar automáticamente; selecciona el texto y pulsa Ctrl+C.', 'error');
  }
}

function buildWholeClassHtmlAndPlain(courseId) {
  const meta = getCourseMeta(courseId);
  const roster = state.rosters[courseId] || [];
  const tutorMode = isTutorModeEnabled(courseId);
  const includeGoals = Boolean(state.config && state.config.includeGoals);
  const bulletMode = (state.config && state.config.bulletCopyMode) || 'html_list';
  const htmlChunks = [
    '<h2 style="font-family:Arial,sans-serif;color:#29391e;">' + escapeHtml(getSchoolDisplayName()) + ' — ' + escapeHtml(meta.label) + ' (' + escapeHtml((state.config && state.config.term) || 'Term 1') + ')</h2>'
  ];
  const plainChunks = [meta.label.toUpperCase() + ' — ' + ((state.config && state.config.term) || 'Term 1')];

  roster.forEach(function (st) {
    const firstName = getReportFirstName(st.name);
    const tr = computeTrackerStats(st.tracker, st.officialLengua);
    const soc = computeSocialesStats(st.sociales, st.officialSociales);

    htmlChunks.push(
      '<div style="border:1px solid #b3cf9e;border-radius:8px;margin:14px 0;padding:12px;font-family:Arial,sans-serif;font-size:10.5pt;page-break-inside:avoid;">' +
      '<div style="background:#b7d2a1;padding:6px 10px;font-weight:bold;color:#1e293b;margin:-12px -12px 10px -12px;">' +
      escapeHtml(st.name) + ' &nbsp;|&nbsp; Lengua: ' + tr.total + '% &nbsp;|&nbsp; Sociales: ' + soc.total + '% &nbsp;|&nbsp; ' + escapeHtml(st.status) +
      '</div>'
    );
    plainChunks.push('\n========================================\n' + st.name + ' (Lengua ' + tr.total + '% | Sociales ' + soc.total + '%)\n========================================');

    if (tutorMode && st.tutorOverallComment) {
      htmlChunks.push('<p style="font-weight:bold;margin:6px 0 4px 0;">Tutor Comment:</p>' + formatRichHtmlFromText(st.tutorOverallComment, bulletMode));
      plainChunks.push('TUTOR COMMENT:\n' + st.tutorOverallComment);
    }
    if (st.tutorComment) {
      htmlChunks.push('<p style="font-weight:bold;margin:6px 0 4px 0;">Spanish Comment (' + escapeHtml(firstName) + '):</p>' + formatRichHtmlFromText(st.tutorComment, bulletMode));
      plainChunks.push('SPANISH COMMENT:\n' + st.tutorComment);
    }
    if (st.nextSteps) {
      htmlChunks.push('<p style="font-weight:bold;margin:8px 0 4px 0;">Next Steps:</p>' + formatRichHtmlFromText(st.nextSteps, bulletMode));
      plainChunks.push('NEXT STEPS:\n' + formatPlainForCopy(st.nextSteps, bulletMode));
    }
    if (includeGoals && st.studentGoals) {
      htmlChunks.push('<p style="font-weight:bold;margin:8px 0 4px 0;">Student Goals and Comments:</p>' + formatRichHtmlFromText(st.studentGoals, bulletMode));
      plainChunks.push('STUDENT GOALS:\n' + formatPlainForCopy(st.studentGoals, bulletMode));
    }
    htmlChunks.push('</div>');
  });

  return { html: htmlChunks.join(''), plain: plainChunks.join('\n\n') };
}

// =======================================================================
// 8. UI HELPERS: TOASTS, MODALS, CONFIRMATION
// =======================================================================
function showToast(msg, type) {
  if (!dom.toastContainer) return;
  const el = document.createElement('div');
  const palette = type === 'error'
    ? 'bg-rose-600 text-white'
    : (type === 'success' ? 'bg-gs-700 text-white' : 'bg-slate-900 text-white');
  el.className = 'pointer-events-auto px-4 py-2.5 rounded-xl shadow-lg text-xs sm:text-sm font-semibold max-w-sm transition-all duration-200 ' + palette;
  el.textContent = msg;
  dom.toastContainer.appendChild(el);
  setTimeout(function () {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 220);
  }, 3400);
}

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('hidden');
  el.classList.add('flex');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('hidden');
  el.classList.remove('flex');
}

let pendingConfirmResolve = null;
function confirmDialog(title, message) {
  return new Promise(function (resolve) {
    pendingConfirmResolve = resolve;
    if (dom.confirmTitle) dom.confirmTitle.textContent = title || 'Confirmar acción';
    if (dom.confirmMessage) dom.confirmMessage.textContent = message || '';
    openModal('modal-confirm');
  });
}

function toggleMobileSidebar(forceOpen) {
  if (!dom.rosterSidebar || !dom.sidebarBackdrop) return;
  const isClosed = dom.rosterSidebar.classList.contains('-translate-x-full');
  const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : isClosed;
  if (shouldOpen) {
    dom.rosterSidebar.classList.remove('-translate-x-full');
    dom.sidebarBackdrop.classList.remove('hidden');
  } else {
    dom.rosterSidebar.classList.add('-translate-x-full');
    dom.sidebarBackdrop.classList.add('hidden');
  }
}

function styleStatusSelect(sel) {
  if (!sel) return;
  const v = sel.value;
  sel.className = 'text-xs font-semibold rounded-full px-3 py-1 border focus:outline-none cursor-pointer ' + (
    v === 'Reviewed'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : (v === 'Draft AI' ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-slate-100 text-slate-700 border-slate-200')
  );
}

function styleHabitSelect(sel) {
  if (!sel) return;
  const v = sel.value;
  let cls = 'bg-slate-50 text-slate-800 border-slate-200';
  if (v === 'Excellent') cls = 'bg-purple-50 text-purple-900 border-purple-200';
  else if (v === 'Good') cls = 'bg-sky-50 text-sky-900 border-sky-200';
  else if (v === 'Expected') cls = 'bg-emerald-50 text-emerald-900 border-emerald-200';
  else if (v === 'Working Towards' || v === 'Needs improvement') cls = 'bg-amber-50 text-amber-900 border-amber-200';
  else if (v === 'Cause for concern') cls = 'bg-rose-50 text-rose-900 border-rose-200';
  sel.className = 'habit-select w-full text-sm font-semibold rounded-lg border px-2.5 py-2 cursor-pointer ' + cls;
}

function applyTheme() {
  const isDark = isDarkTheme();
  if (state.config) state.config.darkMode = isDark;
  if (dom.darkIconMoon) dom.darkIconMoon.classList.toggle('hidden', isDark);
  if (dom.darkIconSun) dom.darkIconSun.classList.toggle('hidden', !isDark);
  if (dom.btnToggleDark) {
    dom.btnToggleDark.title = isDark ? 'Cambiar tema (oscuro activo)' : 'Cambiar tema (claro activo)';
  }
}

// =======================================================================
// 9. RENDERERS
// =======================================================================
function renderCourseTabs() {
  if (dom.courseSelect) {
    dom.courseSelect.innerHTML = '';
    state.courseOrder.forEach(function (cid) {
      const meta = getCourseMeta(cid);
      const count = (state.rosters[cid] || []).length;
      const opt = document.createElement('option');
      opt.value = cid;
      opt.textContent = meta.label + ' (' + count + ')';
      dom.courseSelect.appendChild(opt);
    });
    dom.courseSelect.value = state.activeCourse;
  }

  if (dom.btnDeleteCourseTab) {
    dom.btnDeleteCourseTab.classList.toggle('hidden', state.courseOrder.length <= 1);
  }

  const activeMeta = getCourseMeta(state.activeCourse);
  if (dom.courseBadge) dom.courseBadge.textContent = activeMeta.badge || activeMeta.label;
  if (dom.courseModeText) dom.courseModeText.textContent = activeMeta.modeText || '';
  if (dom.rosterCourseLabel) dom.rosterCourseLabel.textContent = activeMeta.label;
  if (dom.spCourseTag) dom.spCourseTag.textContent = activeMeta.label;

  const tutorOn = isTutorModeEnabled(state.activeCourse);
  if (dom.tutorModeBtnLabel) dom.tutorModeBtnLabel.textContent = tutorOn ? 'Modo Tutor: ON' : 'Modo Tutor: OFF';
  if (dom.btnToggleTutorMode) {
    dom.btnToggleTutorMode.className = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer ' + (
      tutorOn ? 'bg-indigo-600 text-white border-indigo-700 hover:bg-indigo-700' : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
    );
  }
}

function renderFilterChips() {
  const chips = document.querySelectorAll('.filter-chip');
  chips.forEach(function (ch) {
    const active = ch.getAttribute('data-filter') === state.filter;
    ch.className = 'filter-chip px-2.5 py-1 rounded-md shrink-0 cursor-pointer ' + (
      active ? 'font-semibold bg-slate-900 text-white' : 'font-medium bg-paper-100 text-slate-600 hover:bg-paper-200'
    );
  });
}

function renderClassBandChart(roster) {
  if (!dom.classBandChart) return;
  const list = Array.isArray(roster) ? roster : [];
  const graded = list.filter(function (st) {
    const tr = computeTrackerStats(st.tracker, st.officialLengua);
    return tr.total > 0;
  });

  if (!graded.length) {
    dom.classBandChart.innerHTML =
      '<div class="flex items-center justify-between text-[11px] text-slate-500">' +
        '<span class="font-semibold">Distribución de clase</span>' +
        '<span>Sin notas aún</span>' +
      '</div>';
    return;
  }

  const counts = { mastery: 0, secure: 0, expected: 0, wt: 0, below: 0 };
  let sumL = 0;
  let sumS = 0;
  let countS = 0;

  graded.forEach(function (st) {
    const l = computeTrackerStats(st.tracker, st.officialLengua).total;
    const s = computeSocialesStats(st.sociales, st.officialSociales).total;
    sumL += l;
    if (s > 0) { sumS += s; countS++; }
    if (l >= 85) counts.mastery++;
    else if (l >= 70) counts.secure++;
    else if (l >= 50) counts.expected++;
    else if (l >= 35) counts.wt++;
    else counts.below++;
  });

  const avgL = Math.round(sumL / graded.length);
  const avgS = countS ? Math.round(sumS / countS) : 0;
  const segments = [
    { key: 'mastery', count: counts.mastery, color: '#7c3aed', label: 'Mastery' },
    { key: 'secure', count: counts.secure, color: '#0284c7', label: 'Secure' },
    { key: 'expected', count: counts.expected, color: '#4a6835', label: 'Expected' },
    { key: 'wt', count: counts.wt, color: '#d97706', label: 'Working T.' },
    { key: 'below', count: counts.below, color: '#e11d48', label: 'Below' }
  ];

  const barHtml = segments.filter(function (s) { return s.count > 0; }).map(function (s) {
    const pct = Math.max(5, Math.round((s.count / graded.length) * 100));
    return '<div style="width:' + pct + '%;background:' + s.color + '" title="' + s.label + ': ' + s.count + '" class="h-full first:rounded-l-full last:rounded-r-full transition-all duration-300"></div>';
  }).join('');

  const legendHtml = segments.filter(function (s) { return s.count > 0; }).map(function (s) {
    return '<span class="inline-flex items-center gap-1 text-[10px] text-slate-600 tabular-nums">' +
      '<span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:' + s.color + '"></span>' +
      s.label + ' <strong>' + s.count + '</strong>' +
    '</span>';
  }).join('');

  dom.classBandChart.innerHTML =
    '<div class="flex items-center justify-between text-[11px]">' +
      '<span class="font-semibold text-slate-700">Media clase</span>' +
      '<span class="tabular-nums text-slate-600">Lengua <strong class="text-emerald-800">' + avgL + '%</strong>' + (countS ? (' · Soc <strong class="text-indigo-800">' + avgS + '%</strong>') : '') + '</span>' +
    '</div>' +
    '<div class="w-full h-2 rounded-full bg-paper-200 overflow-hidden flex gap-[1px]">' + barHtml + '</div>' +
    '<div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pt-0.5">' + legendHtml + '</div>';
}

function buildGaugeSvg(pct, strokeColor, label, sublabel) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const r = 24;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;
  return (
    '<div class="flex items-center gap-3">' +
      '<div class="relative w-14 h-14 shrink-0">' +
        '<svg class="w-14 h-14 -rotate-90" viewBox="0 0 60 60">' +
          '<circle cx="30" cy="30" r="' + r + '" fill="none" stroke="#e5e3db" stroke-width="5.5" class="gauge-track"></circle>' +
          '<circle cx="30" cy="30" r="' + r + '" fill="none" stroke="' + strokeColor + '" stroke-width="5.5" stroke-linecap="round" stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '" style="transition:stroke-dashoffset 0.4s ease;"></circle>' +
        '</svg>' +
        '<div class="absolute inset-0 flex items-center justify-center text-xs font-bold text-slate-900 tabular-nums">' + clamped + '%</div>' +
      '</div>' +
      '<div class="min-w-0">' +
        '<div class="text-xs font-bold text-slate-800">' + escapeHtml(label) + '</div>' +
        '<div class="text-[11px] text-slate-500 truncate">' + escapeHtml(sublabel) + '</div>' +
      '</div>' +
    '</div>'
  );
}

function renderStudentVisualProfile(st) {
  if (!dom.studentVisualProfile || !st) return;
  const tr = st.tracker || createDefaultTracker();
  const soc = st.sociales || createDefaultSociales();
  const trStats = computeTrackerStats(tr, st.officialLengua);
  const socStats = computeSocialesStats(soc, st.officialSociales);
  const bandL = computeAttainmentBand(trStats.total);
  const bandS = computeAttainmentBand(socStats.total);

  const assAvg10 = trStats.missingAss2
    ? (parseFloat(tr.ass1) || 0)
    : (((parseFloat(tr.ass1) || 0) + (parseFloat(tr.ass2) || 0)) / 2);
  const cwAvg10 = ((parseFloat(tr.trabajo) || 0) + (parseFloat(tr.participar) || 0)) / 2;

  const bars = [
    { label: 'Evaluaciones', val: Math.round(assAvg10 * 10) / 10, max: 10 },
    { label: 'Trabajo / Aula', val: Math.round(cwAvg10 * 10) / 10, max: 10 },
    { label: 'Cuaderno', val: parseFloat(tr.cuaderno) || 0, max: 10 },
    { label: 'Lectura', val: parseFloat(tr.lectura) || 0, max: 10 },
    { label: 'Escritura', val: parseFloat(tr.escritura) || 0, max: 10 },
    { label: 'Comprensión', val: parseFloat(tr.comprension) || 0, max: 10 }
  ];

  function barColor(v) {
    if (v >= 8.5) return '#6d28d9';
    if (v >= 7) return '#0284c7';
    if (v >= 5.5) return '#4a6835';
    if (v >= 4) return '#d97706';
    return '#e11d48';
  }

  const barsHtml = bars.map(function (b) {
    const pct = Math.max(0, Math.min(100, Math.round((b.val / b.max) * 100)));
    return (
      '<div class="space-y-1">' +
        '<div class="flex items-center justify-between text-[11px]">' +
          '<span class="text-slate-600 font-medium truncate">' + b.label + '</span>' +
          '<span class="font-bold text-slate-800 tabular-nums">' + b.val + '<span class="text-slate-400 font-normal">/10</span></span>' +
        '</div>' +
        '<div class="w-full h-1.5 rounded-full bg-paper-200 overflow-hidden">' +
          '<div class="skill-bar-fill h-full rounded-full" style="width:' + pct + '%;background:' + barColor(b.val) + '"></div>' +
        '</div>' +
      '</div>'
    );
  }).join('');

  dom.studentVisualProfile.innerHTML =
    '<div class="md:col-span-5 flex flex-col justify-center gap-3 md:border-r md:border-paper-200 md:pr-3">' +
      buildGaugeSvg(trStats.total, '#4a6835', 'Spanish (Lengua)', bandL.short + (trStats.missingAss2 ? ' · Falta Ass. 2' : '')) +
      buildGaugeSvg(socStats.total, '#4f46e5', 'Spanish (Sociales)', bandS.short) +
    '</div>' +
    '<div class="md:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5 content-center">' +
      barsHtml +
    '</div>';
}

function renderRoster() {
  const roster = getActiveRoster();
  const selected = getSelectedStudent();
  if (dom.rosterCount) dom.rosterCount.textContent = String(roster.length);

  let readyCount = 0;
  let qaOkCount = 0;
  let pendingBatchCount = 0;

  roster.forEach(function (st) {
    if (st.tutorComment && st.tutorComment.trim()) readyCount++;
    const qa = runStudentQAAudit(st, state.activeCourse, roster);
    if (qa.ok) qaOkCount++;
    if (!isUngradedPlaceholderRow(st, state.activeCourse) && (!st.tutorComment || st.needsRegen)) {
      pendingBatchCount++;
    }
  });

  if (dom.headerProgressText) dom.headerProgressText.textContent = readyCount + ' / ' + roster.length + ' con informe';
  if (dom.qaHeaderSummary) dom.qaHeaderSummary.textContent = 'QA: ' + qaOkCount + ' / ' + roster.length + ' OK';
  if (dom.btnOpenQaSummary) {
    const allOk = roster.length > 0 && qaOkCount === roster.length;
    dom.btnOpenQaSummary.className = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer tabular-nums ' + (
      allOk ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-900' : 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-900'
    );
  }
  if (dom.batchBtnText) {
    dom.batchBtnText.textContent = pendingBatchCount > 0
      ? ('Generar ' + pendingBatchCount + ' pendientes')
      : 'Regenerar toda la clase';
  }

  renderClassBandChart(roster);
  renderFilterChips();

  if (!dom.rosterList) return;
  dom.rosterList.innerHTML = '';

  const q = normalizeNameForMatch(state.search);
  const filtered = roster.filter(function (st) {
    if (q && normalizeNameForMatch(st.name + ' ' + (st.fullNameHint || '')).indexOf(q) === -1) return false;
    if (state.filter === 'all') return true;
    if (state.filter === 'Individualized') return st.profile === 'Individualized' || st.profile === 'ILP / SEN';
    return st.status === state.filter;
  });

  if (!filtered.length) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'text-center py-8 text-xs text-slate-400';
    emptyEl.textContent = roster.length ? 'Ningún alumno coincide con el filtro.' : 'Sin alumnos aún.';
    dom.rosterList.appendChild(emptyEl);
    return;
  }

  filtered.forEach(function (st) {
    const isSelected = selected && selected.id === st.id;
    const isGen = state.generatingIds.has(st.id);
    const tr = computeTrackerStats(st.tracker, st.officialLengua);
    const soc = computeSocialesStats(st.sociales, st.officialSociales);
    const qa = runStudentQAAudit(st, state.activeCourse, roster);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'w-full text-left px-3 py-2.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ' + (
      isSelected
        ? 'bg-gs-50 border-gs-300 shadow-xs'
        : 'bg-white border-transparent hover:bg-paper-50 hover:border-paper-200'
    );

    const dotColor = isGen
      ? 'bg-amber-400 animate-pulse'
      : (qa.ok ? 'bg-emerald-500' : (st.tutorComment ? 'bg-amber-400' : 'bg-rose-400'));

    const badgeHtml = isGen
      ? '<span class="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800">Generando</span>'
      : (st.status === 'Reviewed'
          ? '<span class="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">Revisado</span>'
          : (st.status === 'Draft AI'
              ? '<span class="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-paper-100 text-slate-700 border border-paper-200">Borrador</span>'
              : '<span class="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-500">Pendiente</span>'));

    const indivTag = (st.profile === 'Individualized' || st.profile === 'ILP / SEN')
      ? '<span class="text-[10px] font-semibold text-amber-700 ml-1">Indiv.</span>'
      : '';

    btn.innerHTML =
      '<div class="min-w-0 flex-1">' +
        '<div class="flex items-center gap-1.5">' +
          '<span class="w-2 h-2 rounded-full shrink-0 ' + dotColor + '"></span>' +
          '<span class="text-sm font-semibold text-slate-900 truncate">' + escapeHtml(st.name) + '</span>' +
          indivTag +
        '</div>' +
        '<div class="text-[11px] text-slate-500 mt-0.5 pl-3.5 truncate tabular-nums">' +
          'Lengua <strong class="text-slate-700">' + tr.total + '%</strong> · Soc <strong class="text-slate-700">' + soc.total + '%</strong>' +
          (st.needsRegen ? ' · <span class="text-amber-700 font-semibold">Editado</span>' : '') +
        '</div>' +
      '</div>' +
      '<div class="shrink-0">' + badgeHtml + '</div>';

    btn.addEventListener('click', function () {
      state.selectedIds[state.activeCourse] = st.id;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      renderRoster();
      renderEditor();
      toggleMobileSidebar(false);
    });
    dom.rosterList.appendChild(btn);
  });
}

function renderSpanishCurriculumChips() {
  if (!dom.spanishCurriculumChips) return;
  const meta = getCourseMeta(state.activeCourse);
  const chips = CURRICULUM_CHIPS[meta.stage] || CURRICULUM_CHIPS.Y6;
  dom.spanishCurriculumChips.innerHTML = '';

  chips.forEach(function (ch) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'text-[11px] px-2.5 py-1 rounded-full bg-gs-50 hover:bg-gs-100 text-gs-800 border border-gs-200 font-medium cursor-pointer transition';
    btn.textContent = ch.label;
    btn.addEventListener('click', function () {
      const st = getSelectedStudent();
      if (!st) return;
      const cur = String(st.attainment || '').trim();
      if (cur.indexOf(ch.text) === -1) {
        st.attainment = cur ? (cur + ' ' + ch.text) : ch.text;
        st.needsRegen = true;
        st.updatedAt = Date.now();
        if (dom.fieldAttainment) dom.fieldAttainment.value = st.attainment;
        saveState();
        renderQAAuditStrip();
        renderRoster();
        showToast('Contenido añadido al perfil.', 'info');
      }
    });
    dom.spanishCurriculumChips.appendChild(btn);
  });
}

function renderAttachmentUI() {
  const files = getCurrentAttachments();
  const isEmpty = getActiveRoster().length === 0;

  // Scope buttons styling
  document.querySelectorAll('.scope-btn').forEach(function (b) {
    const active = b.getAttribute('data-scope') === state.uploadScope;
    b.className = 'scope-btn px-2.5 py-1.5 rounded-lg font-semibold transition cursor-pointer ' + (
      active ? 'bg-gs-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
    );
  });

  if (dom.classImportOptions) {
    dom.classImportOptions.classList.toggle('hidden', state.uploadScope !== 'class');
  }
  if (dom.btnAnalyzeAndGenerate && !state.extractingClass) {
    dom.btnAnalyzeAndGenerate.textContent = state.uploadScope === 'class'
      ? '🚀 Actualizar TODA la clase y generar'
      : '⚡ Leer tabla y generar alumno';
  }

  // Empty-state floating bar when a tab has 0 students
  if (dom.emptyAttachedWrap) {
    if (isEmpty && files.length > 0) {
      dom.emptyAttachedWrap.classList.remove('hidden');
      dom.emptyAttachedWrap.innerHTML =
        '<div class="bg-white rounded-2xl border-2 border-gs-300 p-4 shadow-sm space-y-3">' +
          '<div class="flex flex-wrap items-center justify-between gap-2">' +
            '<span class="text-xs font-bold text-slate-800">📸 ' + files.length + ' archivo(s) listo(s) para importar a ' + escapeHtml(getCourseMeta(state.activeCourse).label) + '</span>' +
            '<div class="flex flex-wrap gap-2">' +
              '<button id="empty-btn-extract" type="button" class="px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer">📥 Solo importar notas</button>' +
              '<button id="empty-btn-extract-gen" type="button" class="px-3.5 py-1.5 rounded-xl bg-gs-600 hover:bg-gs-700 text-white text-xs font-semibold cursor-pointer">🚀 Importar y generar clase</button>' +
              '<button id="empty-btn-clear" type="button" class="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-500 hover:text-rose-600 cursor-pointer">Vaciar</button>' +
            '</div>' +
          '</div>' +
          '<div id="empty-files-thumbs" class="flex flex-wrap gap-2"></div>' +
        '</div>';

      const thumbsWrap = document.getElementById('empty-files-thumbs');
      files.forEach(function (att) {
        thumbsWrap.appendChild(createAttachmentChipNode(att));
      });

      document.getElementById('empty-btn-extract').addEventListener('click', function () { analyzeAttachmentsAndImport(false); });
      document.getElementById('empty-btn-extract-gen').addEventListener('click', function () { analyzeAttachmentsAndImport(true); });
      document.getElementById('empty-btn-clear').addEventListener('click', function () { setCurrentAttachments([]); renderAttachmentUI(); });
    } else {
      dom.emptyAttachedWrap.classList.add('hidden');
      dom.emptyAttachedWrap.innerHTML = '';
    }
  }

  if (!dom.attachedFileBar || !dom.attachedFilesList) return;
  if (!files.length) {
    dom.attachedFileBar.classList.add('hidden');
    dom.attachedFilesList.innerHTML = '';
    return;
  }

  dom.attachedFileBar.classList.remove('hidden');
  if (dom.attachedFileName) {
    dom.attachedFileName.textContent = files.length + (files.length === 1 ? ' archivo adjunto' : ' archivos adjuntos');
  }
  dom.attachedFilesList.innerHTML = '';
  files.forEach(function (att) {
    dom.attachedFilesList.appendChild(createAttachmentChipNode(att));
  });
}

function createAttachmentChipNode(att) {
  const card = document.createElement('div');
  card.className = 'inline-flex items-center gap-2 bg-white border border-slate-200 rounded-xl p-1.5 pr-2 shadow-xs max-w-xs';

  const thumb = att.previewUrl
    ? '<img src="' + att.previewUrl + '" alt="" class="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0" />'
    : '<div class="w-9 h-9 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[10px] flex items-center justify-center shrink-0">PDF</div>';

  const hintLabel = att.subjectHint === 'lengua'
    ? 'Lengua'
    : (att.subjectHint === 'sociales' ? 'Sociales' : 'Auto (L+S)');
  const hintCls = att.subjectHint === 'lengua'
    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
    : (att.subjectHint === 'sociales' ? 'bg-indigo-100 text-indigo-800 border-indigo-200' : 'bg-slate-100 text-slate-700 border-slate-200');

  card.innerHTML =
    thumb +
    '<div class="min-w-0">' +
      '<div class="text-[11px] font-semibold text-slate-800 truncate max-w-[130px]">' + escapeHtml(att.name) + '</div>' +
      '<div class="flex items-center gap-1.5 mt-0.5">' +
        '<button type="button" class="att-hint-btn text-[10px] font-bold px-1.5 py-0.5 rounded-md border cursor-pointer ' + hintCls + '">' + hintLabel + '</button>' +
        '<span class="text-[10px] text-slate-400">' + att.sizeKB + ' KB</span>' +
      '</div>' +
    '</div>' +
    '<button type="button" class="att-del-btn text-slate-400 hover:text-rose-600 text-xs font-bold px-1 cursor-pointer" title="Quitar">✕</button>';

  card.querySelector('.att-hint-btn').addEventListener('click', function () {
    const order = ['auto', 'lengua', 'sociales'];
    const next = order[(order.indexOf(att.subjectHint || 'auto') + 1) % order.length];
    att.subjectHint = next;
    renderAttachmentUI();
  });

  card.querySelector('.att-del-btn').addEventListener('click', function () {
    const remaining = getCurrentAttachments().filter(function (x) { return x.id !== att.id; });
    setCurrentAttachments(remaining);
    renderAttachmentUI();
  });

  return card;
}

function renderQAAuditStrip() {
  const st = getSelectedStudent();
  if (!st) return;
  const qa = runStudentQAAudit(st, state.activeCourse, getActiveRoster());

  if (dom.qaAttainmentBadge) {
    dom.qaAttainmentBadge.textContent = 'Banda tracker: ' + qa.band.label;
    dom.qaAttainmentBadge.className = 'text-[11px] font-bold px-2.5 py-0.5 rounded-full border ' + qa.band.color;
  }
  if (dom.qaOverallPill) {
    dom.qaOverallPill.textContent = qa.ok ? '✓ QA OK' : ('⚠️ ' + qa.issues.length + ' aviso(s) QA');
    dom.qaOverallPill.className = 'text-[11px] font-bold px-2.5 py-0.5 rounded-full border ' + (
      qa.ok ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'
    );
  }
  if (dom.qaChecksList) {
    dom.qaChecksList.innerHTML = '';
    qa.checks.forEach(function (c) {
      const span = document.createElement('span');
      const cls = c.type === 'ok'
        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
        : (c.type === 'error'
            ? 'bg-rose-50 text-rose-800 border-rose-200 font-bold'
            : (c.type === 'warn' ? 'bg-amber-50 text-amber-800 border-amber-200 font-semibold' : 'bg-slate-100 text-slate-600 border-slate-200'));
      span.className = 'px-2 py-0.5 rounded-full border ' + cls;
      span.textContent = c.text;
      dom.qaChecksList.appendChild(span);
    });
  }
}

function updateWordCounters(st) {
  if (!st) return;
  const wcTutor = countWords(st.tutorComment);
  if (dom.wcTutor) {
    dom.wcTutor.textContent = wcTutor + ' palabras';
    dom.wcTutor.className = 'text-[11px] font-semibold px-2 py-0.5 rounded-full ' + (
      wcTutor >= 125 ? 'bg-white/85 text-emerald-900' : 'bg-amber-100 text-amber-900'
    );
  }
  if (dom.wcNext) dom.wcNext.textContent = countWords(st.nextSteps) + ' palabras';
  if (dom.wcGoals) dom.wcGoals.textContent = countWords(st.studentGoals) + ' palabras';
  if (dom.wcTutorOverall) dom.wcTutorOverall.textContent = countWords(st.tutorOverallComment) + ' palabras';
}

function updateTrackerPills(st) {
  if (!st) return;
  const tr = computeTrackerStats(st.tracker, st.officialLengua);
  const soc = computeSocialesStats(st.sociales, st.officialSociales);

  if (dom.spTotalPill) dom.spTotalPill.textContent = 'Lengua: ' + tr.total + '%';
  if (dom.spSocPill) dom.spSocPill.textContent = 'Sociales: ' + soc.total + '%';
  if (dom.spAssAvg) dom.spAssAvg.textContent = tr.assTotal + ' / 40';
  if (dom.spCwAvg) dom.spCwAvg.textContent = tr.cwTotal + ' / 30';
  if (dom.spKnAvg) dom.spKnAvg.textContent = tr.knTotal + ' / 30';
  if (dom.spSocAssAvg) dom.spSocAssAvg.textContent = soc.assTotal + ' / 40';
  if (dom.spSocCwAvg) dom.spSocCwAvg.textContent = soc.cwTotal + ' / 40';
  if (dom.spSocKnAvg) dom.spSocKnAvg.textContent = soc.knTotal + ' / 20';
  renderStudentVisualProfile(st);
}

function renderEditor() {
  const roster = getActiveRoster();
  const st = getSelectedStudent();
  const meta = getCourseMeta(state.activeCourse);
  const tutorMode = isTutorModeEnabled(state.activeCourse);

  if (!roster.length || !st) {
    if (dom.emptyState) dom.emptyState.classList.remove('hidden');
    if (dom.editorContainer) dom.editorContainer.classList.add('hidden');
    renderAttachmentUI();
    return;
  }

  if (dom.emptyState) dom.emptyState.classList.add('hidden');
  if (dom.editorContainer) dom.editorContainer.classList.remove('hidden');

  // Profile header
  if (dom.fieldName) dom.fieldName.value = st.name || '';
  renderStudentCoreSupportBar(st);
  if (dom.fieldStatus) {
    dom.fieldStatus.value = st.status || 'Pending';
    styleStatusSelect(dom.fieldStatus);
  }
  if (dom.fieldProfile) dom.fieldProfile.value = st.profile || 'Standard';
  if (dom.fieldAbsent) dom.fieldAbsent.value = st.absent || 0;
  if (dom.fieldLate) dom.fieldLate.value = st.late || 0;

  document.querySelectorAll('.pronoun-btn').forEach(function (b) {
    const active = b.getAttribute('data-pronoun') === (st.pronouns || 'They/them');
    b.className = 'pronoun-btn px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ' + (
      active ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
    );
  });

  // Show/hide Tutor Mode panels vs Spanish language toggle
  if (dom.attendanceGroup) dom.attendanceGroup.classList.toggle('hidden', !tutorMode);
  if (dom.panelY7Habits) dom.panelY7Habits.classList.toggle('hidden', !tutorMode);
  if (dom.box0TutorWrapper) dom.box0TutorWrapper.classList.toggle('hidden', !tutorMode);
  if (dom.spanishLangToggle) dom.spanishLangToggle.classList.remove('hidden');

  const curLang = (state.config && state.config.spanishOutputLang) || 'British English (UK)';
  document.querySelectorAll('.sp-lang-btn').forEach(function (b) {
    const active = b.getAttribute('data-sp-lang') === curLang;
    b.className = 'sp-lang-btn px-3 py-1 rounded-md font-semibold transition cursor-pointer ' + (
      active ? 'bg-gs-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
    );
  });

  // Generate single button state
  const isGen = state.generatingIds.has(st.id);
  const firstName = getReportFirstName(st.name);
  if (dom.btnGenerateSingle) {
    dom.btnGenerateSingle.disabled = isGen;
    dom.btnGenerateSingle.className = 'inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-white text-sm font-semibold shadow-xs transition active:scale-[0.98] disabled:opacity-50 cursor-pointer ' + (
      st.needsRegen && st.tutorComment ? 'bg-amber-600 hover:bg-amber-700' : 'bg-gs-700 hover:bg-gs-800'
    );
  }
  if (dom.singleGenText) {
    dom.singleGenText.textContent = isGen
      ? ('Generando ' + firstName + '...')
      : (st.tutorComment ? ('Regenerar para ' + firstName) : ('Generar para ' + firstName));
  }

  // Tutor habits
  if (dom.selAttitude) { dom.selAttitude.value = st.attitude || 'Expected'; styleHabitSelect(dom.selAttitude); }
  if (dom.selLanguage) { dom.selLanguage.value = st.languageWillingness || 'Expected'; styleHabitSelect(dom.selLanguage); }
  if (dom.selOrganisation) { dom.selOrganisation.value = st.organisation || 'Expected'; styleHabitSelect(dom.selOrganisation); }
  if (dom.selIndependent) { dom.selIndependent.value = st.independent || 'Expected'; styleHabitSelect(dom.selIndependent); }
  if (dom.toggleAutogen) dom.toggleAutogen.checked = Boolean(state.autoGenOnHabitChange);

  // Tracker inputs (Lengua + Sociales)
  if (dom.lblTrTrabajo) {
    dom.lblTrTrabajo.textContent = meta.stage === 'Y2' ? 'Comportam.' : (meta.stage === 'Y7' ? 'Homework' : 'Trabajo/Aut.');
  }
  const tr = st.tracker || createDefaultTracker();
  document.querySelectorAll('.tr-input').forEach(function (inp) {
    const key = inp.getAttribute('data-tr');
    inp.value = (tr[key] !== undefined && tr[key] !== null) ? tr[key] : 0;
  });
  const soc = st.sociales || createDefaultSociales();
  document.querySelectorAll('.soc-input').forEach(function (inp) {
    const key = inp.getAttribute('data-soc');
    inp.value = (soc[key] !== undefined && soc[key] !== null) ? soc[key] : 0;
  });
  updateTrackerPills(st);
  renderSpanishCurriculumChips();

  // Raw table & summary
  if (dom.fieldRawTable) dom.fieldRawTable.value = st.rawTable || '';
  if (dom.fieldTableSummary) dom.fieldTableSummary.value = st.tableSummary || '';
  if (dom.extractedSummaryBox) dom.extractedSummaryBox.classList.toggle('hidden', !(st.tableSummary && st.tableSummary.trim()));

  // Evidence & Notes
  if (dom.fieldAttainment) dom.fieldAttainment.value = st.attainment || '';
  if (dom.fieldNotes) dom.fieldNotes.value = st.notes || '';
  if (dom.notesIndicator) {
    const hasNotes = Boolean((st.notes && st.notes.trim()) || (st.attainment && st.attainment.trim()));
    dom.notesIndicator.classList.toggle('hidden', !hasNotes);
  }

  // Report Boxes
  if (dom.box1Title) dom.box1Title.textContent = 'Spanish Comment (' + firstName + '):';
  if (dom.boxTutorOverall) dom.boxTutorOverall.value = st.tutorOverallComment || '';
  if (dom.boxTutor) dom.boxTutor.value = st.tutorComment || '';
  if (dom.boxNext) dom.boxNext.value = st.nextSteps || '';
  if (dom.boxGoals) dom.boxGoals.value = st.studentGoals || '';
  if (dom.box3Wrapper) dom.box3Wrapper.classList.toggle('hidden', !(state.config && state.config.includeGoals));
  if (dom.selBulletCopyMode) dom.selBulletCopyMode.value = (state.config && state.config.bulletCopyMode) || 'html_list';

  updateWordCounters(st);
  renderQAAuditStrip();
  renderAttachmentUI();
}

function syncSettingsModalFields() {
  const cfg = state.config || DEFAULT_CONFIG;
  const priv = state.privateAi || DEFAULT_PRIVATE_AI;
  if (dom.cfgCustomInstructions) dom.cfgCustomInstructions.value = cfg.customInstructions || DEFAULT_CUSTOM_INSTRUCTIONS;
  if (dom.cfgSchoolName) dom.cfgSchoolName.value = cfg.schoolName || '';
  if (dom.cfgSchoolLocation) dom.cfgSchoolLocation.value = cfg.schoolLocation || '';
  if (dom.cfgApiKey) dom.cfgApiKey.value = priv.apiKey || '';
  if (dom.cfgGeminiModel) {
    const targetModel = priv.model || DEFAULT_AI_MODEL;
    ensureModelOption(targetModel);
    dom.cfgGeminiModel.value = targetModel;
  }
  if (dom.cfgSyncAiKey) dom.cfgSyncAiKey.checked = cfg.syncAiKey !== false;
  if (dom.apiKeyStatus) {
    dom.apiKeyStatus.textContent = priv.apiKey ? 'Clave privada activa' : 'Sin clave';
    dom.apiKeyStatus.className = 'text-[11px] font-semibold ' + (priv.apiKey ? 'text-emerald-700' : 'text-amber-700');
  }
  if (dom.cfgSpanishLang) dom.cfgSpanishLang.value = cfg.spanishOutputLang || 'British English (UK)';
  if (dom.cfgTerm) dom.cfgTerm.value = cfg.term || 'Term 1';
  if (dom.cfgBulletCopyMode) dom.cfgBulletCopyMode.value = cfg.bulletCopyMode || 'html_list';
  if (dom.cfgCoordinatorStyle) dom.cfgCoordinatorStyle.value = cfg.coordinatorStyle || 'auto';
  if (dom.cfgY7Structure) dom.cfgY7Structure.value = cfg.y7Structure || 'leadership_sections';
  if (dom.cfgLength) dom.cfgLength.value = cfg.length || 'Standard';
  if (dom.cfgTone) dom.cfgTone.value = cfg.tone || DEFAULT_CONFIG.tone;
  if (dom.cfgIncludeGoals) dom.cfgIncludeGoals.checked = Boolean(cfg.includeGoals);
  if (dom.cfgNextHeading) dom.cfgNextHeading.checked = Boolean(cfg.includeNextHeading);
}

function renderExportModal() {
  const courseId = state.activeCourse;
  const meta = getCourseMeta(courseId);
  const roster = state.rosters[courseId] || [];
  const tutorMode = isTutorModeEnabled(courseId);
  const includeGoals = Boolean(state.config && state.config.includeGoals);
  const bulletMode = (state.config && state.config.bulletCopyMode) || 'html_list';

  if (dom.exportModalTitle) dom.exportModalTitle.textContent = 'Exportar y Auditoría QA — ' + meta.label;

  let okCount = 0;
  let issueTotal = 0;
  roster.forEach(function (st) {
    const qa = runStudentQAAudit(st, courseId, roster);
    if (qa.ok) okCount++;
    else issueTotal += qa.issues.length;
  });

  if (dom.exportQaSummary) {
    const pctOk = roster.length ? Math.round((okCount / roster.length) * 100) : 0;
    dom.exportQaSummary.innerHTML =
      '<div class="flex flex-wrap items-center justify-between gap-2">' +
        '<span class="font-semibold text-slate-800 tabular-nums">Auditoría de clase: ' + okCount + ' / ' + roster.length + ' informes validados (' + pctOk + '%)</span>' +
        '<span class="' + (issueTotal === 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold') + '">' +
          (issueTotal === 0 ? 'Listo para revisión final' : (issueTotal + ' aviso(s) por revisar antes de entregar')) +
        '</span>' +
      '</div>' +
      '<div class="w-full h-1.5 rounded-full bg-paper-200 overflow-hidden">' +
        '<div class="h-full rounded-full transition-all duration-300 ' + (issueTotal === 0 ? 'bg-gs-600' : 'bg-amber-500') + '" style="width:' + pctOk + '%"></div>' +
      '</div>';
  }

  if (!dom.exportPreviewList) return;
  dom.exportPreviewList.innerHTML = '';

  if (!roster.length) {
    dom.exportPreviewList.innerHTML = '<div class="text-center py-8 text-sm text-slate-400">No hay alumnos en esta pestaña.</div>';
    return;
  }

  roster.forEach(function (st) {
    const qa = runStudentQAAudit(st, courseId, roster);
    const tr = computeTrackerStats(st.tracker, st.officialLengua);
    const soc = computeSocialesStats(st.sociales, st.officialSociales);
    const firstName = getReportFirstName(st.name);

    const card = document.createElement('div');
    card.className = 'bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-2.5';

    const issueHtml = qa.issues.length
      ? '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">⚠️ ' + escapeHtml(qa.issues.join(' · ')) + '</span>'
      : '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">✓ QA OK</span>';

    card.innerHTML =
      '<div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">' +
        '<div class="flex flex-wrap items-center gap-2">' +
          '<span class="font-bold text-slate-900">' + escapeHtml(st.name) + '</span>' +
          '<span class="text-xs text-slate-500">Lengua ' + tr.total + '% · Soc ' + soc.total + '%</span>' +
          issueHtml +
        '</div>' +
        '<div class="flex flex-wrap items-center gap-1.5">' +
          (tutorMode ? '<button type="button" class="exp-copy-tutor px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold cursor-pointer">📋 Tutor</button>' : '') +
          '<button type="button" class="exp-copy-sp px-2.5 py-1 rounded-lg bg-gs-50 hover:bg-gs-100 text-gs-800 text-xs font-semibold cursor-pointer">📋 Spanish</button>' +
          '<button type="button" class="exp-copy-ns px-2.5 py-1 rounded-lg bg-gs-50 hover:bg-gs-100 text-gs-800 text-xs font-semibold cursor-pointer">📋 Next Steps</button>' +
          (includeGoals ? '<button type="button" class="exp-copy-gl px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer">📋 Goals</button>' : '') +
        '</div>' +
      '</div>' +
      '<div class="text-xs text-slate-700 whitespace-pre-line leading-relaxed">' + escapeHtml(st.tutorComment || '(Sin comentario)') + '</div>' +
      (st.nextSteps ? '<div class="text-xs text-slate-600 bg-slate-50 rounded-xl p-2.5 whitespace-pre-line">' + escapeHtml(st.nextSteps) + '</div>' : '');

    const btnTutor = card.querySelector('.exp-copy-tutor');
    if (btnTutor) {
      btnTutor.addEventListener('click', function () {
        copyRichTextForDocs(st.tutorOverallComment, formatRichHtmlFromText(st.tutorOverallComment, bulletMode), 'Tutor Comment · ' + firstName);
      });
    }
    card.querySelector('.exp-copy-sp').addEventListener('click', function () {
      copyRichTextForDocs(st.tutorComment, formatRichHtmlFromText(st.tutorComment, bulletMode), 'Spanish Comment · ' + firstName);
    });
    card.querySelector('.exp-copy-ns').addEventListener('click', function () {
      copyRichTextForDocs(formatPlainForCopy(st.nextSteps, bulletMode), formatRichHtmlFromText(st.nextSteps, bulletMode), 'Next Steps · ' + firstName);
    });
    const btnGl = card.querySelector('.exp-copy-gl');
    if (btnGl) {
      btnGl.addEventListener('click', function () {
        copyRichTextForDocs(formatPlainForCopy(st.studentGoals, bulletMode), formatRichHtmlFromText(st.studentGoals, bulletMode), 'Student Goals · ' + firstName);
      });
    }

    dom.exportPreviewList.appendChild(card);
  });
}

function renderAnalyticsModal() {
  const courseId = state.activeCourse;
  const meta = getCourseMeta(courseId);
  const roster = (state.rosters[courseId] || []).slice();
  const sortMode = (dom.analyticsSort && dom.analyticsSort.value) || 'order';

  if (dom.analyticsModalTitle) {
    dom.analyticsModalTitle.textContent = 'Gráficos y Analítica — ' + meta.label;
  }

  const enriched = roster.map(function (st, idx) {
    const tr = computeTrackerStats(st.tracker, st.officialLengua);
    const soc = computeSocialesStats(st.sociales, st.officialSociales);
    const hasData = tr.total > 0 || soc.total > 0;
    const gap = (tr.total > 0 && soc.total > 0) ? Math.abs(tr.total - soc.total) : 0;
    return { st: st, idx: idx, l: tr.total, s: soc.total, hasData: hasData, gap: gap, band: computeAttainmentBand(tr.total) };
  });

  const graded = enriched.filter(function (x) { return x.l > 0; });
  const gradedSoc = enriched.filter(function (x) { return x.s > 0; });

  // 1. KPIs (sin mostrar 0% cuando no hay evaluados)
  if (dom.analyticsKpis) {
    const totalStudents = roster.length;
    const avgL = graded.length ? Math.round(graded.reduce(function (a, b) { return a + b.l; }, 0) / graded.length) : null;
    const avgS = gradedSoc.length ? Math.round(gradedSoc.reduce(function (a, b) { return a + b.s; }, 0) / gradedSoc.length) : null;
    const highBand = graded.filter(function (x) { return x.l >= 70; }).length;
    const highPct = graded.length ? Math.round((highBand / graded.length) * 100) : null;
    const highGapCount = enriched.filter(function (x) { return x.gap >= 12; }).length;
    const theme = getChartTheme();

    renderKpiStrip(dom.analyticsKpis, [
      {
        label: 'Media Lengua',
        value: avgL !== null ? avgL + '%' : '—',
        badge: avgL !== null ? computeAttainmentBand(avgL).short : null,
        badgeType: avgL === null ? 'muted' : (avgL >= 70 ? 'up' : (avgL >= 50 ? 'flat' : 'down')),
        sub: graded.length + ' de ' + totalStudents + ' evaluados (' + Math.max(0, totalStudents - graded.length) + ' pend.)',
        valueColor: theme.secondary
      },
      {
        label: 'Media Sociales',
        value: avgS !== null ? avgS + '%' : '—',
        badge: avgS !== null ? computeAttainmentBand(avgS).short : null,
        badgeType: avgS === null ? 'muted' : (avgS >= 70 ? 'up' : (avgS >= 50 ? 'flat' : 'down')),
        sub: gradedSoc.length + ' de ' + totalStudents + ' evaluados (' + Math.max(0, totalStudents - gradedSoc.length) + ' pend.)',
        valueColor: theme.escrita
      },
      {
        label: 'Secure / Mastery',
        value: highPct !== null ? highPct + '%' : '—',
        sub: graded.length ? highBand + ' de ' + graded.length + ' alumnos (Lengua)' : 'Sin notas de Lengua'
      },
      {
        label: 'Contrastes L / S',
        value: String(highGapCount),
        badge: highGapCount > 0 ? '≥12 pts' : null,
        badgeType: highGapCount > 0 ? 'down' : 'muted',
        sub: 'Diferencia entre Lengua y Sociales'
      }
    ]);
  }

  // 1b. Gráfica Chart.js: Distribución por bandas (Lengua vs Sociales + % acumulado)
  const bandsCanvas = document.getElementById('chart-reports-bands');
  const bandsEmpty = document.getElementById('empty-reports-bands');
  if (reportsBandsChart) {
    reportsBandsChart.destroy();
    reportsBandsChart = null;
  }
  if (bandsCanvas && typeof window.Chart !== 'undefined') {
    if (!graded.length && !gradedSoc.length) {
      setChartEmptyState(bandsCanvas, bandsEmpty, 'Importa o introduce notas de Lengua o Sociales para visualizar la distribución por bandas.');
    } else {
      setChartEmptyState(bandsCanvas, bandsEmpty, null);
      const theme = getChartTheme();
      const bandLabels = ['Below (<35%)', 'Working T. (35–49%)', 'Expected (50–69%)', 'Secure (70–84%)', 'Mastery (85–100%)'];
      const bucketOf = function (v) {
        if (v >= 85) return 4;
        if (v >= 70) return 3;
        if (v >= 50) return 2;
        if (v >= 35) return 1;
        return 0;
      };
      const lCounts = [0, 0, 0, 0, 0];
      const sCounts = [0, 0, 0, 0, 0];
      graded.forEach(function (x) { lCounts[bucketOf(x.l)]++; });
      gradedSoc.forEach(function (x) { sCounts[bucketOf(x.s)]++; });
      let running = 0;
      const cumPct = lCounts.map(function (c) {
        if (!graded.length) return null;
        running += c;
        return Math.round((running / graded.length) * 100);
      });

      reportsBandsChart = new window.Chart(bandsCanvas, {
        type: 'bar',
        data: {
          labels: bandLabels,
          datasets: [
            createBarDataset({ label: 'Lengua (n)', data: lCounts, backgroundColor: theme.secondary, maxBarThickness: 28, yAxisID: 'y', order: CHART_LAYERS.BAR_PRIMARY }),
            createBarDataset({ label: 'Sociales (n)', data: sCounts, backgroundColor: theme.escrita, maxBarThickness: 28, yAxisID: 'y', order: CHART_LAYERS.BAR_SECONDARY }),
            createLineDataset({ label: '% acumulado Lengua', data: cumPct, color: theme.text, yAxisID: 'y1', order: CHART_LAYERS.LINE_PRIMARY, pointRadius: 4.5 })
          ]
        },
        options: baseChartOptions(theme, {
          scales: {
            x: { ticks: { color: theme.tick, font: { size: 10.5 } }, grid: { display: false } },
            y: { beginAtZero: true, ticks: { stepSize: 1, precision: 0, color: theme.tick }, grid: { color: theme.grid }, title: { display: true, text: 'Alumnos', color: theme.muted } },
            y1: { min: 0, max: 100, position: 'right', ticks: { color: theme.tick }, grid: { drawOnChartArea: false }, title: { display: true, text: '% acum.', color: theme.muted } }
          },
          plugins: {
            tooltip: {
              callbacks: {
                label: function (ctx) {
                  if (ctx.dataset.yAxisID === 'y1') {
                    return ctx.parsed.y !== null ? ctx.dataset.label + ': ' + ctx.parsed.y + '%' : ctx.dataset.label + ': Sin dato';
                  }
                  const total = ctx.dataset.label.indexOf('Lengua') === 0 ? graded.length : gradedSoc.length;
                  const n = Number(ctx.parsed.y) || 0;
                  const pct = total ? Math.round((n / total) * 100) : 0;
                  return ctx.dataset.label + ': ' + n + ' (' + pct + '%)';
                }
              }
            }
          }
        })
      });
    }
  }

  // 2. Class Skill Averages (Lengua dimensions)
  if (dom.analyticsSkills) {
    if (!graded.length) {
      dom.analyticsSkills.innerHTML = '<div class="text-xs text-slate-400 py-4 text-center">Sin notas registradas en esta clase.</div>';
      if (dom.analyticsInsight) dom.analyticsInsight.textContent = 'Importa o introduce notas para ver el perfil de destrezas del grupo.';
    } else {
      const dims = [
        { label: 'Evaluaciones (Ass 1 & 2)', get: function (s) { const t = s.tracker; const m = (parseFloat(t.ass1) > 0 && !(parseFloat(t.ass2) > 0)); return m ? (parseFloat(t.ass1) || 0) : (((parseFloat(t.ass1) || 0) + (parseFloat(t.ass2) || 0)) / 2); } },
        { label: 'Trabajo / Aula', get: function (s) { return parseFloat(s.tracker.trabajo) || 0; } },
        { label: 'Participación', get: function (s) { return parseFloat(s.tracker.participar) || 0; } },
        { label: 'Cuaderno', get: function (s) { return parseFloat(s.tracker.cuaderno) || 0; } },
        { label: 'Lectura en voz alta', get: function (s) { return parseFloat(s.tracker.lectura) || 0; } },
        { label: 'Expresión escrita', get: function (s) { return parseFloat(s.tracker.escritura) || 0; } },
        { label: 'Comprensión lectora', get: function (s) { return parseFloat(s.tracker.comprension) || 0; } }
      ];

      const computedDims = dims.map(function (d) {
        const avg = graded.reduce(function (sum, item) { return sum + d.get(item.st); }, 0) / graded.length;
        return { label: d.label, avg: Math.round(avg * 10) / 10 };
      });

      dom.analyticsSkills.innerHTML = computedDims.map(function (d) {
        const pct = Math.max(0, Math.min(100, Math.round((d.avg / 10) * 100)));
        const col = d.avg >= 8 ? '#6d28d9' : (d.avg >= 7 ? '#0284c7' : (d.avg >= 5.5 ? '#4a6835' : '#d97706'));
        return (
          '<div class="space-y-1">' +
            '<div class="flex items-center justify-between text-xs">' +
              '<span class="text-slate-700 font-medium">' + d.label + '</span>' +
              '<span class="font-bold text-slate-900 tabular-nums">' + d.avg + ' <span class="text-slate-400 font-normal">/10</span></span>' +
            '</div>' +
            '<div class="w-full h-2 rounded-full bg-paper-200 overflow-hidden">' +
              '<div class="h-full rounded-full" style="width:' + pct + '%;background:' + col + '"></div>' +
            '</div>' +
          '</div>'
        );
      }).join('');

      const sortedDims = computedDims.slice().sort(function (a, b) { return b.avg - a.avg; });
      if (dom.analyticsInsight) {
        dom.analyticsInsight.innerHTML =
          '<strong class="text-slate-800">Punto fuerte del grupo:</strong> ' + sortedDims[0].label + ' (' + sortedDims[0].avg + '/10). ' +
          '<strong class="text-slate-800">Área de refuerzo prioritaria:</strong> ' + sortedDims[sortedDims.length - 1].label + ' (' + sortedDims[sortedDims.length - 1].avg + '/10).';
      }
    }
  }

  // 3. Interactive SVG Scatter Plot (Lengua X vs Sociales Y)
  if (dom.analyticsScatter) {
    const plotted = enriched.filter(function (x) { return x.l > 0 && x.s > 0; });
    if (!plotted.length) {
      dom.analyticsScatter.innerHTML = '<div class="text-xs text-slate-400 py-10 text-center">Se necesitan notas de Lengua y Sociales para dibujar el mapa comparativo.</div>';
    } else {
      const W = 480;
      const H = 260;
      const padL = 38;
      const padR = 18;
      const padT = 16;
      const padB = 30;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;
      const minVal = 20;
      const maxVal = 100;
      const xScale = function (v) { return padL + ((Math.max(minVal, Math.min(maxVal, v)) - minVal) / (maxVal - minVal)) * plotW; };
      const yScale = function (v) { return padT + plotH - ((Math.max(minVal, Math.min(maxVal, v)) - minVal) / (maxVal - minVal)) * plotH; };

      const ticks = [20, 40, 50, 70, 85, 100];
      let gridSvg = '';
      ticks.forEach(function (t) {
        const x = xScale(t);
        const y = yScale(t);
        const isBand = t === 50 || t === 70 || t === 85;
        const dash = isBand ? 'stroke-dasharray="3 3"' : '';
        gridSvg += '<line x1="' + x + '" y1="' + padT + '" x2="' + x + '" y2="' + (padT + plotH) + '" stroke="#e8e5dc" ' + dash + ' class="chart-grid" />';
        gridSvg += '<line x1="' + padL + '" y1="' + y + '" x2="' + (padL + plotW) + '" y2="' + y + '" stroke="#e8e5dc" ' + dash + ' class="chart-grid" />';
        gridSvg += '<text x="' + x + '" y="' + (H - 12) + '" text-anchor="middle" font-size="9.5" fill="#64748b" class="chart-axis-text">' + t + '%</text>';
        gridSvg += '<text x="' + (padL - 6) + '" y="' + (y + 3) + '" text-anchor="end" font-size="9.5" fill="#64748b" class="chart-axis-text">' + t + '%</text>';
      });

      // Diagonal reference line (Lengua == Sociales)
      gridSvg += '<line x1="' + xScale(20) + '" y1="' + yScale(20) + '" x2="' + xScale(100) + '" y2="' + yScale(100) + '" stroke="#cbd5e1" stroke-dasharray="4 4" stroke-width="1.2" class="chart-grid" />';
      gridSvg += '<text x="' + (padL + plotW / 2) + '" y="' + (H - 1) + '" text-anchor="middle" font-size="10" font-weight="600" fill="#475569" class="chart-axis-text">Lengua %</text>';
      gridSvg += '<text x="11" y="' + (padT + plotH / 2) + '" text-anchor="middle" font-size="10" font-weight="600" fill="#475569" transform="rotate(-90 11 ' + (padT + plotH / 2) + ')" class="chart-axis-text">Sociales %</text>';

      const dotsSvg = plotted.map(function (item) {
        const cx = xScale(item.l);
        const cy = yScale(item.s);
        const fill = item.l >= 85 ? '#7c3aed' : (item.l >= 70 ? '#0284c7' : (item.l >= 50 ? '#4a6835' : (item.l >= 35 ? '#d97706' : '#e11d48')));
        const anchor = cx > (W - 70) ? 'end' : 'start';
        const dx = cx > (W - 70) ? -8 : 8;
        return (
          '<g class="scatter-pt cursor-pointer" data-sid="' + escapeHtml(item.st.id) + '">' +
            '<title>' + escapeHtml(item.st.name) + ' — Lengua: ' + item.l + '% | Sociales: ' + item.s + '%</title>' +
            '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="5.5" fill="' + fill + '" fill-opacity="0.88" stroke="#ffffff" stroke-width="1.5"></circle>' +
            '<text x="' + (cx + dx).toFixed(1) + '" y="' + (cy + 3).toFixed(1) + '" text-anchor="' + anchor + '" font-size="9.5" font-weight="600" fill="#334155" class="chart-axis-text">' + escapeHtml(item.st.name) + '</text>' +
          '</g>'
        );
      }).join('');

      dom.analyticsScatter.innerHTML =
        '<svg viewBox="0 0 ' + W + ' ' + H + '" class="w-full h-auto max-h-[280px] select-none">' +
          gridSvg + dotsSvg +
        '</svg>';

      dom.analyticsScatter.querySelectorAll('.scatter-pt').forEach(function (g) {
        g.addEventListener('click', function () {
          const sid = g.getAttribute('data-sid');
          if (!sid) return;
          state.selectedIds[courseId] = sid;
          saveState({ touchUpdatedAt: false, syncCloud: false });
          closeModal('modal-analytics');
          renderAll();
        });
      });
    }
  }

  // 4. Full Class Comparative Bars
  if (dom.analyticsBars) {
    const sorted = enriched.slice();
    if (sortMode === 'lengua_desc') sorted.sort(function (a, b) { return b.l - a.l; });
    else if (sortMode === 'sociales_desc') sorted.sort(function (a, b) { return b.s - a.s; });
    else if (sortMode === 'gap_desc') sorted.sort(function (a, b) { return b.gap - a.gap; });

    if (!sorted.length) {
      dom.analyticsBars.innerHTML = '<div class="text-xs text-slate-400 py-6 text-center">No hay alumnos en esta clase todavía.</div>';
      return;
    }

    dom.analyticsBars.innerHTML = '';
    sorted.forEach(function (item) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'w-full text-left grid grid-cols-12 items-center gap-2 sm:gap-3 px-2.5 py-2 rounded-xl hover:bg-paper-50 border border-transparent hover:border-paper-200 transition cursor-pointer';

      const gapBadge = item.gap >= 12
        ? '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">Δ ' + item.gap + '</span>'
        : '';

      row.innerHTML =
        '<div class="col-span-4 sm:col-span-3 min-w-0 flex items-center gap-1.5">' +
          '<span class="text-xs font-semibold text-slate-800 truncate">' + escapeHtml(item.st.name) + '</span>' +
          gapBadge +
        '</div>' +
        '<div class="col-span-6 sm:col-span-7 relative space-y-1 py-0.5">' +
          '<div class="pointer-events-none absolute inset-y-0 left-[50%] w-px bg-paper-300/80"></div>' +
          '<div class="pointer-events-none absolute inset-y-0 left-[70%] w-px bg-paper-300/80"></div>' +
          '<div class="pointer-events-none absolute inset-y-0 left-[85%] w-px bg-paper-300/80"></div>' +
          '<div class="w-full h-2 rounded-full bg-paper-200 overflow-hidden relative">' +
            '<div class="h-full rounded-full bg-gs-600 transition-all duration-300" style="width:' + Math.min(100, item.l) + '%"></div>' +
          '</div>' +
          '<div class="w-full h-2 rounded-full bg-paper-200 overflow-hidden relative">' +
            '<div class="h-full rounded-full bg-indigo-500 transition-all duration-300" style="width:' + Math.min(100, item.s) + '%"></div>' +
          '</div>' +
        '</div>' +
        '<div class="col-span-2 text-right text-[11px] tabular-nums leading-tight">' +
          '<div class="font-bold text-emerald-800">' + item.l + '%</div>' +
          '<div class="font-semibold text-indigo-700">' + item.s + '%</div>' +
        '</div>';

      row.addEventListener('click', function () {
        state.selectedIds[courseId] = item.st.id;
        saveState({ touchUpdatedAt: false, syncCloud: false });
        closeModal('modal-analytics');
        renderAll();
      });
      dom.analyticsBars.appendChild(row);
    });
  }
}

function renderAll() {
  renderCourseTabs();
  renderRoster();
  renderEditor();
}

// =======================================================================
// 10. EXPORT DOWNLOAD HELPERS
// =======================================================================
function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

function exportWordDoc() {
  const meta = getCourseMeta(state.activeCourse);
  const built = buildWholeClassHtmlAndPlain(state.activeCourse);
  const docHtml = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>' + escapeHtml(meta.label) + '</title></head><body>' + built.html + '</body></html>';
  const blob = new Blob(['\ufeff', docHtml], { type: 'application/msword;charset=utf-8' });
  const safeName = meta.label.replace(/[^a-zA-Z0-9_-]+/g, '_');
  triggerDownload(blob, getSchoolFilePrefix() + '_Reports_' + safeName + '.doc');
  showToast('📄 Documento Word descargado.', 'success');
}

function printWholeClass() {
  const meta = getCourseMeta(state.activeCourse);
  const built = buildWholeClassHtmlAndPlain(state.activeCourse);
  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) {
    showToast('Permite ventanas emergentes o usa Descargar Word (.doc).', 'info');
    return;
  }
  w.document.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>' + escapeHtml(meta.label) + '</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#1e293b;}@media print{button{display:none;}}</style></head><body>' +
    '<button onclick="window.print()" style="margin-bottom:16px;padding:8px 16px;background:#55743c;color:#fff;border:none;border-radius:8px;font-weight:bold;cursor:pointer;">🖨️ Imprimir / Guardar como PDF</button>' +
    built.html + '</body></html>');
  w.document.close();
}

function exportCsv() {
  const courseId = state.activeCourse;
  const meta = getCourseMeta(courseId);
  const roster = state.rosters[courseId] || [];
  const headers = ['Name', 'Pronouns', 'Profile', 'Lengua_%', 'Sociales_%', 'Status', 'Tutor_Overall_Comment', 'Spanish_Comment', 'Next_Steps', 'Student_Goals'];
  const csvCell = function (v) { return '"' + String(v === undefined || v === null ? '' : v).replace(/"/g, '""') + '"'; };
  const rows = [headers.join(',')];
  roster.forEach(function (st) {
    const tr = computeTrackerStats(st.tracker, st.officialLengua);
    const soc = computeSocialesStats(st.sociales, st.officialSociales);
    rows.push([
      st.name, st.pronouns, st.profile, tr.total, soc.total, st.status,
      st.tutorOverallComment || '', st.tutorComment || '', st.nextSteps || '', st.studentGoals || ''
    ].map(csvCell).join(','));
  });
  const blob = new Blob(['\ufeff' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
  const safeName = meta.label.replace(/[^a-zA-Z0-9_-]+/g, '_');
  triggerDownload(blob, getSchoolFilePrefix() + '_Reports_' + safeName + '.csv');
  showToast('📊 Archivo CSV descargado.', 'success');
}

function exportBackupJson() {
  // Nunca incluir privateAi, apiKey, geminiModel ni firebaseConfig
  const safeConfig = sanitizeConfigForSyncAndExport(state.config);
  const payload = {
    version: 10,
    exportedAt: new Date().toISOString(),
    activeCourse: state.activeCourse,
    courseOrder: state.courseOrder,
    customCourses: state.customCourses,
    tutorModes: state.tutorModes,
    rosters: state.rosters,
    selectedIds: state.selectedIds,
    config: safeConfig
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  triggerDownload(blob, getSchoolFilePrefix() + '_Backup_' + new Date().toISOString().slice(0, 10) + '.json');
  showToast('💾 Backup JSON guardado (sin clave API).', 'success');
}

// =======================================================================
// 11. DOM BINDING & EVENTS
// =======================================================================
function bindDomRefs() {
  const ids = {
    appTitle: 'app-title',
    btnToggleSidebar: 'btn-toggle-sidebar',
    courseBadge: 'course-badge',
    btnSyncStatus: 'btn-sync-status',
    syncDot: 'sync-dot',
    syncText: 'sync-text',
    headerProgressText: 'header-progress-text',
    btnBatchGenerate: 'btn-batch-generate',
    batchBtnText: 'batch-btn-text',
    btnOpenExport: 'btn-open-export',
    btnOpenInstructions: 'btn-open-instructions',
    btnOpenSettings: 'btn-open-settings',
    btnToggleDark: 'btn-toggle-dark',
    darkIconMoon: 'dark-icon-moon',
    darkIconSun: 'dark-icon-sun',
    courseSelect: 'course-select',
    btnAddCourseTab: 'btn-add-course-tab',
    btnDeleteCourseTab: 'btn-delete-course-tab',
    btnOpenAnalytics: 'btn-open-analytics',
    btnToggleTutorMode: 'btn-toggle-tutor-mode',
    tutorModeBtnLabel: 'tutor-mode-btn-label',
    btnOpenQaSummary: 'btn-open-qa-summary',
    qaHeaderSummary: 'qa-header-summary',
    courseModeText: 'course-mode-text',
    batchBanner: 'batch-banner',
    batchStatusLabel: 'batch-status-label',
    batchCounterLabel: 'batch-counter-label',
    batchProgressBar: 'batch-progress-bar',
    btnCancelBatch: 'btn-cancel-batch',
    sidebarBackdrop: 'sidebar-backdrop',
    rosterSidebar: 'roster-sidebar',
    rosterCourseLabel: 'roster-course-label',
    rosterCount: 'roster-count',
    classBandChart: 'class-band-chart',
    btnBulkAdd: 'btn-bulk-add',
    btnAddStudent: 'btn-add-student',
    rosterSearch: 'roster-search',
    rosterList: 'roster-list',
    emptyState: 'empty-state',
    inputEmptyFile: 'input-empty-file',
    btnEmptyBulk: 'btn-empty-bulk',
    btnEmptyAdd: 'btn-empty-add',
    emptyAttachedWrap: 'empty-attached-wrap',
    editorContainer: 'editor-container',
    fieldName: 'field-name',
    fieldStatus: 'field-status',
    fieldProfile: 'field-profile',
    attendanceGroup: 'attendance-group',
    fieldAbsent: 'field-absent',
    fieldLate: 'field-late',
    spanishLangToggle: 'spanish-lang-toggle',
    btnGenerateSingle: 'btn-generate-single',
    singleGenText: 'single-gen-text',
    btnDeleteStudent: 'btn-delete-student',
    tableDropzone: 'table-dropzone',
    inputTableFile: 'input-table-file',
    btnTogglePasteTable: 'btn-toggle-paste-table',
    attachedFileBar: 'attached-file-bar',
    attachedFileName: 'attached-file-name',
    btnExtractOnly: 'btn-extract-only',
    btnAnalyzeAndGenerate: 'btn-analyze-and-generate',
    btnRemoveFile: 'btn-remove-file',
    attachedFilesList: 'attached-files-list',
    classImportOptions: 'class-import-options',
    chkReplaceRoster: 'chk-replace-roster',
    rawTablePanel: 'raw-table-panel',
    btnClearRawTable: 'btn-clear-raw-table',
    fieldRawTable: 'field-raw-table',
    extractedSummaryBox: 'extracted-summary-box',
    btnClearExtracted: 'btn-clear-extracted',
    fieldTableSummary: 'field-table-summary',
    panelY7Habits: 'panel-y7-habits',
    toggleAutogen: 'toggle-autogen',
    selAttitude: 'sel-attitude',
    selLanguage: 'sel-language',
    selOrganisation: 'sel-organisation',
    selIndependent: 'sel-independent',
    spCourseTag: 'sp-course-tag',
    spTotalPill: 'sp-total-pill',
    spSocPill: 'sp-soc-pill',
    studentVisualProfile: 'student-visual-profile',
    btnOpenTrackerPaste: 'btn-open-tracker-paste',
    spAssAvg: 'sp-ass-avg',
    spCwAvg: 'sp-cw-avg',
    spKnAvg: 'sp-kn-avg',
    lblTrTrabajo: 'lbl-tr-trabajo',
    spSocAssAvg: 'sp-soc-ass-avg',
    spSocCwAvg: 'sp-soc-cw-avg',
    spSocKnAvg: 'sp-soc-kn-avg',
    spanishCurriculumChips: 'spanish-curriculum-chips',
    notesIndicator: 'notes-indicator',
    fieldAttainment: 'field-attainment',
    fieldNotes: 'field-notes',
    qaAttainmentBadge: 'qa-attainment-badge',
    qaOverallPill: 'qa-overall-pill',
    btnPrevStudent: 'btn-prev-student',
    btnCopyAllThree: 'btn-copy-all-three',
    btnMarkReviewedNext: 'btn-mark-reviewed-next',
    qaChecksList: 'qa-checks-list',
    box0TutorWrapper: 'box0-tutor-wrapper',
    wcTutorOverall: 'wc-tutor-overall',
    boxTutorOverall: 'box-tutor-overall',
    box1Title: 'box1-title',
    wcTutor: 'wc-tutor',
    boxTutor: 'box-tutor',
    wcNext: 'wc-next',
    selBulletCopyMode: 'sel-bullet-copy-mode',
    boxNext: 'box-next',
    box3Wrapper: 'box3-wrapper',
    wcGoals: 'wc-goals',
    boxGoals: 'box-goals',
    cfgCustomInstructions: 'cfg-custom-instructions',
    btnResetInstructions: 'btn-reset-instructions',
    cfgSchoolName: 'cfg-school-name',
    cfgSchoolLocation: 'cfg-school-location',
    cfgApiKey: 'cfg-api-key',
    btnClearApiKey: 'btn-clear-api-key',
    cfgGeminiModel: 'cfg-gemini-model',
    btnDetectModels: 'btn-detect-models',
    geminiModelHint: 'gemini-model-hint',
    cfgSyncAiKey: 'cfg-sync-ai-key',
    apiKeyStatus: 'api-key-status',
    cfgSpanishLang: 'cfg-spanish-lang',
    cfgTerm: 'cfg-term',
    cfgBulletCopyMode: 'cfg-bullet-copy-mode',
    cfgCoordinatorStyle: 'cfg-coordinator-style',
    cfgY7Structure: 'cfg-y7-structure',
    cfgLength: 'cfg-length',
    cfgTone: 'cfg-tone',
    cfgIncludeGoals: 'cfg-include-goals',
    cfgNextHeading: 'cfg-next-heading',
    btnResetDefaults: 'btn-reset-defaults',
    exportModalTitle: 'export-modal-title',
    btnCopyWholeClass: 'btn-copy-whole-class',
    btnExportWord: 'btn-export-word',
    btnPrintClass: 'btn-print-class',
    btnExportCsv: 'btn-export-csv',
    btnExportJson: 'btn-export-json',
    inputImportJson: 'input-import-json',
    exportQaSummary: 'export-qa-summary',
    exportPreviewList: 'export-preview-list',
    analyticsModalTitle: 'analytics-modal-title',
    analyticsSort: 'analytics-sort',
    analyticsKpis: 'analytics-kpis',
    analyticsSkills: 'analytics-skills',
    analyticsInsight: 'analytics-insight',
    analyticsScatter: 'analytics-scatter',
    analyticsBars: 'analytics-bars',
    cloudStatusBanner: 'cloud-status-banner',
    cloudAuthControls: 'cloud-auth-controls',
    firebaseConfigInput: 'firebase-config-input',
    btnSaveFirebaseConfig: 'btn-save-firebase-config',
    btnClearFirebaseConfig: 'btn-clear-firebase-config',
    addModalCourse: 'add-modal-course',
    formAddStudent: 'form-add-student',
    newStudentName: 'new-student-name',
    newStudentPronouns: 'new-student-pronouns',
    newStudentProfile: 'new-student-profile',
    formAddCourse: 'form-add-course',
    newCourseName: 'new-course-name',
    newCourseStage: 'new-course-stage',
    newCourseTutorMode: 'new-course-tutor-mode',
    bulkModalCourse: 'bulk-modal-course',
    formBulkAdd: 'form-bulk-add',
    bulkTrackerType: 'bulk-tracker-type',
    bulkNamesInput: 'bulk-names-input',
    confirmTitle: 'confirm-title',
    confirmMessage: 'confirm-message',
    confirmCancel: 'confirm-cancel',
    confirmOk: 'confirm-ok',
    toastContainer: 'toast-container'
  };
  Object.keys(ids).forEach(function (k) {
    dom[k] = document.getElementById(ids[k]);
  });
}

function bindEvents() {
  // Mobile sidebar
  if (dom.btnToggleSidebar) dom.btnToggleSidebar.addEventListener('click', function () { toggleMobileSidebar(); });
  if (dom.sidebarBackdrop) dom.sidebarBackdrop.addEventListener('click', function () { toggleMobileSidebar(false); });

  // Cloud / Firebase modal
  if (dom.btnSyncStatus) {
    dom.btnSyncStatus.addEventListener('click', function () {
      renderCloudModal();
      openModal('modal-cloud');
    });
  }
  if (dom.btnSaveFirebaseConfig) {
    dom.btnSaveFirebaseConfig.addEventListener('click', function () {
      const raw = String(dom.firebaseConfigInput ? dom.firebaseConfigInput.value : '').trim();
      let parsed = null;
      try {
        parsed = JSON.parse(raw);
      } catch (_) {
        parsed = null;
      }
      if (!parsed || !parsed.apiKey || !parsed.projectId || !parsed.authDomain) {
        showToast('Pega un JSON válido con apiKey, authDomain y projectId.', 'error');
        return;
      }
      state.config.firebaseConfig = parsed;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      renderCloudModal();
      if (cloudSync.hasApp()) {
        showToast('Configuración guardada. Recargando para conectar con el nuevo proyecto...', 'success');
        setTimeout(function () { window.location.reload(); }, 900);
      } else {
        showToast('Configuración de Firebase guardada. Ya puedes iniciar sesión.', 'success');
      }
    });
  }
  if (dom.btnClearFirebaseConfig) {
    dom.btnClearFirebaseConfig.addEventListener('click', async function () {
      await signOutTeacherCloud();
      state.config.firebaseConfig = null;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      renderCloudModal();
      showToast('Configuración personalizada eliminada.', 'info');
    });
  }

  // Top bar modals & Tutor Mode
  if (dom.btnOpenSettings) {
    dom.btnOpenSettings.addEventListener('click', function () { syncSettingsModalFields(); openModal('modal-settings'); });
  }
  if (dom.btnToggleDark) {
    dom.btnToggleDark.addEventListener('click', function () {
      cycleTheme();
    });
  }
  if (dom.courseSelect) {
    dom.courseSelect.addEventListener('change', function () {
      const cid = dom.courseSelect.value;
      if (!cid || state.activeCourse === cid) return;
      state.activeCourse = cid;
      state.filter = 'all';
      state.search = '';
      if (dom.rosterSearch) dom.rosterSearch.value = '';
      saveState({ touchUpdatedAt: false, syncCloud: false });
      renderAll();
    });
  }
  if (dom.btnDeleteCourseTab) {
    dom.btnDeleteCourseTab.addEventListener('click', async function () {
      if (state.courseOrder.length <= 1) return;
      const cid = state.activeCourse;
      const meta = getCourseMeta(cid);
      const count = (state.rosters[cid] || []).length;
      const ok = await confirmDialog('Eliminar clase', '¿Seguro que quieres eliminar "' + meta.label + '" y sus ' + count + ' alumnos? (Puedes guardar un Backup JSON antes.)');
      if (!ok) return;
      state.courseOrder = state.courseOrder.filter(function (c) { return c !== cid; });
      delete state.rosters[cid];
      delete state.customCourses[cid];
      delete state.selectedIds[cid];
      delete state.tutorModes[cid];
      state.activeCourse = state.courseOrder[0];
      state.filter = 'all';
      state.search = '';
      if (dom.rosterSearch) dom.rosterSearch.value = '';
      saveState();
      renderAll();
      showToast('Clase eliminada.', 'info');
    });
  }
  if (dom.btnOpenInstructions) {
    dom.btnOpenInstructions.addEventListener('click', function () {
      syncSettingsModalFields();
      openModal('modal-settings');
      setTimeout(function () { if (dom.cfgCustomInstructions) dom.cfgCustomInstructions.focus(); }, 60);
    });
  }
  if (dom.btnOpenExport) {
    dom.btnOpenExport.addEventListener('click', function () { renderExportModal(); openModal('modal-export'); });
  }
  if (dom.btnOpenQaSummary) {
    dom.btnOpenQaSummary.addEventListener('click', function () { renderExportModal(); openModal('modal-export'); });
  }
  if (dom.btnOpenAnalytics) {
    dom.btnOpenAnalytics.addEventListener('click', function () { renderAnalyticsModal(); openModal('modal-analytics'); });
  }
  if (dom.classBandChart) {
    dom.classBandChart.addEventListener('click', function () { renderAnalyticsModal(); openModal('modal-analytics'); });
  }
  if (dom.analyticsSort) {
    dom.analyticsSort.addEventListener('change', function () { renderAnalyticsModal(); });
  }
  if (dom.btnToggleTutorMode) {
    dom.btnToggleTutorMode.addEventListener('click', function () {
      const next = !isTutorModeEnabled(state.activeCourse);
      state.tutorModes[state.activeCourse] = next;
      saveState();
      renderAll();
      showToast(next ? '🎓 Modo Tutor activado en esta pestaña.' : 'Modo Tutor desactivado (solo Español).', 'info');
    });
  }

  // Close modal buttons & backdrop click & Escape key
  const allModalIds = ['modal-settings', 'modal-export', 'modal-analytics', 'modal-cloud', 'modal-add-student', 'modal-add-course', 'modal-bulk-add', 'modal-confirm'];
  document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
    btn.addEventListener('click', function () { closeModal(btn.getAttribute('data-close-modal')); });
  });
  allModalIds.forEach(function (mid) {
    const el = document.getElementById(mid);
    if (!el) return;
    el.addEventListener('click', function (ev) {
      if (ev.target === el) {
        if (mid === 'modal-confirm' && pendingConfirmResolve) {
          const fn = pendingConfirmResolve; pendingConfirmResolve = null; fn(false);
        }
        closeModal(mid);
      }
    });
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') {
      allModalIds.forEach(function (mid) {
        const el = document.getElementById(mid);
        if (el && !el.classList.contains('hidden')) {
          if (mid === 'modal-confirm' && pendingConfirmResolve) {
            const fn = pendingConfirmResolve; pendingConfirmResolve = null; fn(false);
          }
          closeModal(mid);
        }
      });
    }
  });

  // Confirm modal buttons
  if (dom.confirmCancel) {
    dom.confirmCancel.addEventListener('click', function () {
      closeModal('modal-confirm');
      if (pendingConfirmResolve) { const fn = pendingConfirmResolve; pendingConfirmResolve = null; fn(false); }
    });
  }
  if (dom.confirmOk) {
    dom.confirmOk.addEventListener('click', function () {
      closeModal('modal-confirm');
      if (pendingConfirmResolve) { const fn = pendingConfirmResolve; pendingConfirmResolve = null; fn(true); }
    });
  }

  // Batch generation & cancel
  if (dom.btnBatchGenerate) {
    dom.btnBatchGenerate.addEventListener('click', async function () {
      const roster = getActiveRoster();
      const gradable = roster.filter(function (s) { return !isUngradedPlaceholderRow(s, state.activeCourse); });
      if (!gradable.length) {
        showToast('No hay alumnos con notas para generar en esta pestaña.', 'info');
        return;
      }
      const pending = gradable.filter(function (s) { return !s.tutorComment || s.needsRegen; });
      const targetList = pending.length ? pending : gradable;
      const namesPreview = targetList.slice(0, 8).map(function (s) { return getReportFirstName(s.name); }).join(', ') + (targetList.length > 8 ? '…' : '');
      const ok = await confirmDialog(
        pending.length ? ('Generar ' + targetList.length + ' informes pendientes') : ('Regenerar toda la clase (' + targetList.length + ')'),
        'Se generarán los informes de: ' + namesPreview + '. ¿Continuar?'
      );
      if (!ok) return;
      executeBatchList(targetList, state.activeCourse);
    });
  }
  if (dom.btnCancelBatch) {
    dom.btnCancelBatch.addEventListener('click', function () {
      state.batchCancelRequested = true;
      showToast('Deteniendo lote tras el alumno en curso...', 'info');
    });
  }

  // Add new course tab
  if (dom.btnAddCourseTab) {
    dom.btnAddCourseTab.addEventListener('click', function () {
      if (dom.newCourseName) dom.newCourseName.value = '';
      if (dom.newCourseTutorMode) dom.newCourseTutorMode.checked = false;
      populateNewCourseCoreSelect();
      openModal('modal-add-course');
      setTimeout(function () { if (dom.newCourseName) dom.newCourseName.focus(); }, 60);
    });
  }
  const btnSyncCore = document.getElementById('btn-sync-core');
  if (btnSyncCore) btnSyncCore.addEventListener('click', openReportsCoreSync);
  const newCourseCoreSel = document.getElementById('new-course-core-group');
  if (newCourseCoreSel) {
    newCourseCoreSel.addEventListener('change', function () {
      const gid = newCourseCoreSel.value;
      if (!gid) return;
      const g = getActiveGroups(coreData || {}).find(function (x) { return x.id === gid; });
      if (!g) return;
      if (dom.newCourseName && !dom.newCourseName.value.trim()) dom.newCourseName.value = g.name;
      if (dom.newCourseStage) dom.newCourseStage.value = extractStageFromCoreGroup(g);
    });
  }
  const btnImportDiario = document.getElementById('btn-import-diario-obs');
  if (btnImportDiario) btnImportDiario.addEventListener('click', openDiarioImportModal);
  const btnConfirmDiario = document.getElementById('btn-confirm-diario-import');
  if (btnConfirmDiario) {
    btnConfirmDiario.addEventListener('click', function () {
      const st = getSelectedStudent();
      const ta = document.getElementById('diario-import-preview-text');
      const text = ta ? ta.value.trim() : '';
      if (!st || !text) {
        closeModal('modal-diario-import');
        return;
      }
      st.notes = st.notes && st.notes.trim() ? st.notes.trim() + '\n' + text : text;
      st.updatedAt = Date.now();
      saveState();
      if (dom.fieldNotes) dom.fieldNotes.value = st.notes;
      closeModal('modal-diario-import');
      showToast('Observaciones pegadas en ILP para revisión docente.', 'success');
    });
  }
  if (dom.formAddCourse) {
    dom.formAddCourse.addEventListener('submit', function (ev) {
      ev.preventDefault();
      const rawName = String(dom.newCourseName.value || '').trim();
      if (!rawName) return;
      const stage = dom.newCourseStage.value || 'Y6';
      const tutorOn = Boolean(dom.newCourseTutorMode && dom.newCourseTutorMode.checked);
      const cid = 'C_' + Date.now();
      state.customCourses[cid] = {
        id: cid,
        label: rawName,
        stage: stage,
        badge: rawName + ' · Spanish',
        modeText: 'Especialista de Español · Informe unificado + QA',
        isSpanishOnly: true,
        defaultLang: 'British English (UK)'
      };
      state.courseOrder.push(cid);
      const coreGid = document.getElementById('new-course-core-group') ? document.getElementById('new-course-core-group').value : '';
      const preloaded = coreGid
        ? getStudentsByGroup(coreData, coreGid, { includeInactive: false }).map(function (cs, idx) {
            return ensureStudentFields({ name: cs.code, order: idx + 1 }, cid);
          })
        : [];
      state.rosters[cid] = preloaded;
      state.selectedIds[cid] = preloaded[0] ? preloaded[0].id : null;
      state.tutorModes[cid] = tutorOn;
      state.activeCourse = cid;
      saveState();
      closeModal('modal-add-course');
      renderAll();
      showToast('Pestaña "' + rawName + '" creada.', 'success');
    });
  }

  // Add single student
  function openAddStudentModal() {
    if (dom.addModalCourse) dom.addModalCourse.textContent = getCourseMeta(state.activeCourse).label;
    if (dom.newStudentName) dom.newStudentName.value = '';
    openModal('modal-add-student');
    setTimeout(function () { if (dom.newStudentName) dom.newStudentName.focus(); }, 60);
  }
  if (dom.btnAddStudent) dom.btnAddStudent.addEventListener('click', openAddStudentModal);
  if (dom.btnEmptyAdd) dom.btnEmptyAdd.addEventListener('click', openAddStudentModal);

  if (dom.formAddStudent) {
    dom.formAddStudent.addEventListener('submit', function (ev) {
      ev.preventDefault();
      const name = String(dom.newStudentName.value || '').trim();
      if (!name) return;
      const roster = getActiveRoster();
      const st = ensureStudentFields({
        order: roster.length + 1,
        name: name,
        pronouns: dom.newStudentPronouns.value || 'She/her',
        profile: dom.newStudentProfile.value || 'Standard'
      }, state.activeCourse);
      roster.push(st);
      state.rosters[state.activeCourse] = roster;
      state.selectedIds[state.activeCourse] = st.id;
      saveState();
      closeModal('modal-add-student');
      renderAll();
      showToast('Alumno "' + name + '" añadido.', 'success');
    });
  }

  // Bulk add / paste tracker rows
  function openBulkModal() {
    if (dom.bulkModalCourse) dom.bulkModalCourse.textContent = getCourseMeta(state.activeCourse).label;
    if (dom.bulkNamesInput) dom.bulkNamesInput.value = '';
    openModal('modal-bulk-add');
    setTimeout(function () { if (dom.bulkNamesInput) dom.bulkNamesInput.focus(); }, 60);
  }
  if (dom.btnBulkAdd) dom.btnBulkAdd.addEventListener('click', openBulkModal);
  if (dom.btnEmptyBulk) dom.btnEmptyBulk.addEventListener('click', openBulkModal);
  if (dom.btnOpenTrackerPaste) dom.btnOpenTrackerPaste.addEventListener('click', openBulkModal);

  if (dom.formBulkAdd) {
    dom.formBulkAdd.addEventListener('submit', function (ev) {
      ev.preventDefault();
      const raw = String(dom.bulkNamesInput.value || '').trim();
      if (!raw) return;
      const forced = dom.bulkTrackerType ? dom.bulkTrackerType.value : 'auto';
      const rows = parseBulkPasteText(raw, forced);
      if (!rows.length) {
        showToast('No se detectaron alumnos en el texto pegado.', 'error');
        return;
      }
      const courseId = state.activeCourse;
      const roster = (state.rosters[courseId] || []).slice();
      let updated = 0;

      rows.forEach(function (item) {
        let st = findMatchingStudent(roster, item.name);
        if (!st) {
          st = ensureStudentFields({
            order: roster.length + 1,
            name: buildUniqueDisplayName(item.name, roster),
            fullNameHint: item.name,
            pronouns: item.pronouns || guessPronouns(item.name)
          }, courseId);
          roster.push(st);
        }
        if (item.mode === 'tracker') {
          if (item.subject === 'lengua' && item.tracker) {
            st.tracker = item.tracker;
            if (item.officialTotal) st.officialLengua = item.officialTotal;
          } else if (item.subject === 'sociales' && item.sociales) {
            st.sociales = item.sociales;
            if (item.officialTotal) st.officialSociales = item.officialTotal;
          }
          st.needsRegen = true;
        }
        st.updatedAt = Date.now();
        updated++;
      });

      state.rosters[courseId] = roster;
      if (!state.selectedIds[courseId] && roster[0]) state.selectedIds[courseId] = roster[0].id;
      saveState();
      closeModal('modal-bulk-add');
      renderAll();
      showToast('📋 ' + updated + ' alumno(s) importado(s) / actualizado(s).', 'success');
    });
  }

  // Roster search & filter chips
  if (dom.rosterSearch) {
    dom.rosterSearch.addEventListener('input', function () {
      state.search = dom.rosterSearch.value;
      renderRoster();
    });
  }
  document.querySelectorAll('.filter-chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      state.filter = chip.getAttribute('data-filter');
      renderRoster();
    });
  });

  // Student profile fields
  if (dom.fieldName) {
    dom.fieldName.addEventListener('input', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.name = dom.fieldName.value;
      st.updatedAt = Date.now();
      if (dom.box1Title) dom.box1Title.textContent = 'Spanish Comment (' + getReportFirstName(st.name) + '):';
      saveState();
      renderRoster();
      renderQAAuditStrip();
    });
  }
  if (dom.fieldStatus) {
    dom.fieldStatus.addEventListener('change', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.status = dom.fieldStatus.value;
      st.updatedAt = Date.now();
      styleStatusSelect(dom.fieldStatus);
      saveState();
      renderRoster();
    });
  }
  if (dom.fieldProfile) {
    dom.fieldProfile.addEventListener('change', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.profile = dom.fieldProfile.value;
      st.needsRegen = true;
      st.updatedAt = Date.now();
      saveState();
      renderRoster();
      renderEditor();
    });
  }
  if (dom.fieldAbsent) {
    dom.fieldAbsent.addEventListener('input', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.absent = Math.max(0, parseInt(dom.fieldAbsent.value, 10) || 0);
      saveState();
    });
  }
  if (dom.fieldLate) {
    dom.fieldLate.addEventListener('input', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.late = Math.max(0, parseInt(dom.fieldLate.value, 10) || 0);
      saveState();
    });
  }
  document.querySelectorAll('.pronoun-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.pronouns = btn.getAttribute('data-pronoun');
      st.needsRegen = true;
      st.updatedAt = Date.now();
      saveState();
      renderEditor();
      renderRoster();
    });
  });
  document.querySelectorAll('.sp-lang-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.config.spanishOutputLang = btn.getAttribute('data-sp-lang');
      saveState();
      renderEditor();
      showToast('Idioma del informe: ' + (state.config.spanishOutputLang.indexOf('English') !== -1 ? 'English' : 'Español'), 'info');
    });
  });

  // Generate single & delete student
  if (dom.btnGenerateSingle) {
    dom.btnGenerateSingle.addEventListener('click', function () {
      const st = getSelectedStudent();
      if (st) generateStudentReport(st, state.activeCourse);
    });
  }
  if (dom.btnDeleteStudent) {
    dom.btnDeleteStudent.addEventListener('click', async function () {
      const st = getSelectedStudent();
      if (!st) return;
      const ok = await confirmDialog('Eliminar alumno', '¿Seguro que quieres eliminar a "' + st.name + '" de esta pestaña?');
      if (!ok) return;
      const roster = getActiveRoster().filter(function (s) { return s.id !== st.id; });
      state.rosters[state.activeCourse] = roster;
      state.selectedIds[state.activeCourse] = roster[0] ? roster[0].id : null;
      saveState();
      renderAll();
      showToast('Alumno eliminado.', 'info');
    });
  }

  // Multimodal file dropzone, paste & scope
  document.querySelectorAll('.scope-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.uploadScope = btn.getAttribute('data-scope');
      renderAttachmentUI();
    });
  });
  if (dom.inputTableFile) {
    dom.inputTableFile.addEventListener('change', function () {
      handleIncomingFiles(dom.inputTableFile.files);
      dom.inputTableFile.value = '';
    });
  }
  if (dom.inputEmptyFile) {
    dom.inputEmptyFile.addEventListener('change', function () {
      state.uploadScope = 'class';
      handleIncomingFiles(dom.inputEmptyFile.files);
      dom.inputEmptyFile.value = '';
    });
  }
  if (dom.btnExtractOnly) dom.btnExtractOnly.addEventListener('click', function () { analyzeAttachmentsAndImport(false); });
  if (dom.btnAnalyzeAndGenerate) dom.btnAnalyzeAndGenerate.addEventListener('click', function () { analyzeAttachmentsAndImport(true); });
  if (dom.btnRemoveFile) {
    dom.btnRemoveFile.addEventListener('click', function () {
      setCurrentAttachments([]);
      renderAttachmentUI();
    });
  }
  if (dom.tableDropzone) {
    dom.tableDropzone.addEventListener('dragover', function (ev) { ev.preventDefault(); dom.tableDropzone.classList.add('dropzone-active'); });
    dom.tableDropzone.addEventListener('dragleave', function () { dom.tableDropzone.classList.remove('dropzone-active'); });
    dom.tableDropzone.addEventListener('drop', function (ev) {
      ev.preventDefault();
      dom.tableDropzone.classList.remove('dropzone-active');
      if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) {
        handleIncomingFiles(ev.dataTransfer.files);
      }
    });
  }
  document.addEventListener('paste', function (ev) {
    const items = ev.clipboardData && ev.clipboardData.items;
    if (!items) return;
    const files = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].kind === 'file') {
        const f = items[i].getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) {
      ev.preventDefault();
      handleIncomingFiles(files);
    }
  });

  // Raw table paste & extracted summary
  if (dom.btnTogglePasteTable) {
    dom.btnTogglePasteTable.addEventListener('click', function () {
      if (dom.rawTablePanel) dom.rawTablePanel.classList.toggle('hidden');
    });
  }
  if (dom.fieldRawTable) {
    dom.fieldRawTable.addEventListener('input', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.rawTable = dom.fieldRawTable.value;
      st.needsRegen = true;
      saveState();
    });
  }
  if (dom.btnClearRawTable) {
    dom.btnClearRawTable.addEventListener('click', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.rawTable = '';
      if (dom.fieldRawTable) dom.fieldRawTable.value = '';
      saveState();
    });
  }
  if (dom.fieldTableSummary) {
    dom.fieldTableSummary.addEventListener('input', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.tableSummary = dom.fieldTableSummary.value;
      st.needsRegen = true;
      saveState();
    });
  }
  if (dom.btnClearExtracted) {
    dom.btnClearExtracted.addEventListener('click', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.tableSummary = '';
      saveState();
      renderEditor();
    });
  }

  // Tutor habits & autogen toggle
  if (dom.toggleAutogen) {
    dom.toggleAutogen.addEventListener('change', function () {
      state.autoGenOnHabitChange = dom.toggleAutogen.checked;
    });
  }
  document.querySelectorAll('.habit-select').forEach(function (sel) {
    sel.addEventListener('change', function () {
      const st = getSelectedStudent();
      if (!st) return;
      const key = sel.getAttribute('data-habit');
      st[key] = sel.value;
      st.needsRegen = true;
      st.updatedAt = Date.now();
      styleHabitSelect(sel);
      saveState();
      renderRoster();
      renderQAAuditStrip();
      if (state.autoGenOnHabitChange) {
        generateStudentReport(st, state.activeCourse);
      }
    });
  });

  // Spanish Tracker numeric inputs (Lengua & Sociales)
  document.querySelectorAll('.tr-input').forEach(function (inp) {
    inp.addEventListener('input', function () {
      const st = getSelectedStudent();
      if (!st) return;
      const key = inp.getAttribute('data-tr');
      const val = parseFloat(inp.value);
      st.tracker[key] = isNaN(val) ? 0 : Math.max(0, Math.min(10, val));
      delete st.officialLengua;
      st.needsRegen = true;
      st.updatedAt = Date.now();
      saveState();
      updateTrackerPills(st);
      renderQAAuditStrip();
      renderRoster();
    });
  });
  document.querySelectorAll('.soc-input').forEach(function (inp) {
    inp.addEventListener('input', function () {
      const st = getSelectedStudent();
      if (!st) return;
      const key = inp.getAttribute('data-soc');
      const val = parseFloat(inp.value);
      st.sociales[key] = isNaN(val) ? 0 : Math.max(0, Math.min(10, val));
      delete st.officialSociales;
      st.needsRegen = true;
      st.updatedAt = Date.now();
      saveState();
      updateTrackerPills(st);
      renderQAAuditStrip();
      renderRoster();
    });
  });

  // ILP chips & attainment / notes textareas
  document.querySelectorAll('.ilp-chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      const st = getSelectedStudent();
      if (!st) return;
      const text = chip.getAttribute('data-note');
      const cur = String(st.notes || '').trim();
      if (cur.indexOf(text) === -1) {
        st.notes = cur ? (cur + ' ' + text) : text;
        st.needsRegen = true;
        st.updatedAt = Date.now();
        if (dom.fieldNotes) dom.fieldNotes.value = st.notes;
        saveState();
        renderEditor();
        renderRoster();
      }
    });
  });
  if (dom.fieldAttainment) {
    dom.fieldAttainment.addEventListener('input', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.attainment = dom.fieldAttainment.value;
      st.needsRegen = true;
      saveState();
      renderQAAuditStrip();
    });
  }
  if (dom.fieldNotes) {
    dom.fieldNotes.addEventListener('input', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st.notes = dom.fieldNotes.value;
      st.needsRegen = true;
      saveState();
      if (dom.notesIndicator) {
        dom.notesIndicator.classList.toggle('hidden', !((st.notes && st.notes.trim()) || (st.attainment && st.attainment.trim())));
      }
      renderQAAuditStrip();
    });
  }

  // Report boxes live editing
  function bindBoxTextarea(el, prop) {
    if (!el) return;
    el.addEventListener('input', function () {
      const st = getSelectedStudent();
      if (!st) return;
      st[prop] = el.value;
      st._userEdited = true;
      st.updatedAt = Date.now();
      if (!st.tutorComment.trim() && !st.nextSteps.trim()) {
        st.status = 'Pending';
        if (dom.fieldStatus) { dom.fieldStatus.value = 'Pending'; styleStatusSelect(dom.fieldStatus); }
      }
      saveState();
      updateWordCounters(st);
      renderQAAuditStrip();
      renderRoster();
    });
  }
  bindBoxTextarea(dom.boxTutorOverall, 'tutorOverallComment');
  bindBoxTextarea(dom.boxTutor, 'tutorComment');
  bindBoxTextarea(dom.boxNext, 'nextSteps');
  bindBoxTextarea(dom.boxGoals, 'studentGoals');

  // Bullet copy mode selector
  if (dom.selBulletCopyMode) {
    dom.selBulletCopyMode.addEventListener('change', function () {
      state.config.bulletCopyMode = dom.selBulletCopyMode.value;
      saveState();
    });
  }

  // Copy & clear buttons on boxes
  document.querySelectorAll('.copy-box-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const st = getSelectedStudent();
      if (!st) return;
      const field = btn.getAttribute('data-copy');
      const firstName = getReportFirstName(st.name);
      const labelMap = {
        tutorOverallComment: 'Tutor Comment · ' + firstName,
        tutorComment: 'Spanish Comment · ' + firstName,
        nextSteps: 'Next Steps · ' + firstName,
        studentGoals: 'Student Goals · ' + firstName
      };
      const raw = field === 'nextSteps' ? normalizeBullets(st[field]) : String(st[field] || '');
      const mode = (state.config && state.config.bulletCopyMode) || 'html_list';
      copyRichTextForDocs(formatPlainForCopy(raw, mode), formatRichHtmlFromText(raw, mode), labelMap[field] || firstName);
    });
  });
  document.querySelectorAll('.clear-box-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const st = getSelectedStudent();
      if (!st) return;
      const field = btn.getAttribute('data-clear');
      st[field] = '';
      if (!st.tutorComment.trim() && !st.nextSteps.trim()) st.status = 'Pending';
      st.updatedAt = Date.now();
      saveState();
      renderEditor();
      renderRoster();
    });
  });

  // Navigation, copy all 3 & mark reviewed
  if (dom.btnPrevStudent) {
    dom.btnPrevStudent.addEventListener('click', function () {
      const roster = getActiveRoster();
      const st = getSelectedStudent();
      if (!roster.length || !st) return;
      const idx = roster.findIndex(function (s) { return s.id === st.id; });
      const prev = roster[(idx - 1 + roster.length) % roster.length];
      state.selectedIds[state.activeCourse] = prev.id;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      renderRoster();
      renderEditor();
    });
  }
  if (dom.btnCopyAllThree) {
    dom.btnCopyAllThree.addEventListener('click', function () {
      const st = getSelectedStudent();
      if (!st) return;
      const mode = (state.config && state.config.bulletCopyMode) || 'html_list';
      const firstName = getReportFirstName(st.name);
      const partsPlain = [];
      const partsHtml = [];
      if (isTutorModeEnabled(state.activeCourse) && st.tutorOverallComment) {
        partsPlain.push('Tutor Comment:\n' + st.tutorOverallComment);
        partsHtml.push('<p><strong>Tutor Comment:</strong></p>' + formatRichHtmlFromText(st.tutorOverallComment, mode));
      }
      if (st.tutorComment) {
        partsPlain.push('Spanish Comment:\n' + st.tutorComment);
        partsHtml.push('<p><strong>Spanish Comment:</strong></p>' + formatRichHtmlFromText(st.tutorComment, mode));
      }
      if (st.nextSteps) {
        partsPlain.push('Next Steps:\n' + formatPlainForCopy(st.nextSteps, mode));
        partsHtml.push('<p><strong>Next Steps:</strong></p>' + formatRichHtmlFromText(st.nextSteps, mode));
      }
      if (state.config && state.config.includeGoals && st.studentGoals) {
        partsPlain.push('Student Goals and Comments:\n' + formatPlainForCopy(st.studentGoals, mode));
        partsHtml.push('<p><strong>Student Goals and Comments:</strong></p>' + formatRichHtmlFromText(st.studentGoals, mode));
      }
      copyRichTextForDocs(partsPlain.join('\n\n'), partsHtml.join(''), 'Informe completo · ' + firstName);
    });
  }
  if (dom.btnMarkReviewedNext) {
    dom.btnMarkReviewedNext.addEventListener('click', function () {
      const roster = getActiveRoster();
      const st = getSelectedStudent();
      if (!roster.length || !st) return;
      st.status = 'Reviewed';
      st.needsRegen = false;
      st.updatedAt = Date.now();
      const idx = roster.findIndex(function (s) { return s.id === st.id; });
      const next = roster[(idx + 1) % roster.length];
      state.selectedIds[state.activeCourse] = next.id;
      saveState();
      renderRoster();
      renderEditor();
      showToast('✅ ' + getReportFirstName(st.name) + ' marcado como Revisado.', 'success');
    });
  }

  // Settings modal controls
  if (dom.cfgCustomInstructions) {
    dom.cfgCustomInstructions.addEventListener('input', function () {
      state.config.customInstructions = dom.cfgCustomInstructions.value;
      saveState();
    });
  }
  if (dom.btnResetInstructions) {
    dom.btnResetInstructions.addEventListener('click', function () {
      state.config.customInstructions = DEFAULT_CUSTOM_INSTRUCTIONS;
      if (dom.cfgCustomInstructions) dom.cfgCustomInstructions.value = DEFAULT_CUSTOM_INSTRUCTIONS;
      saveState();
      showToast('Reglas base restauradas.', 'info');
    });
  }
  if (dom.cfgSchoolName) {
    dom.cfgSchoolName.addEventListener('input', function () {
      state.config.schoolName = dom.cfgSchoolName.value;
      updateSchoolHeader();
      saveState();
    });
  }
  if (dom.cfgSchoolLocation) {
    dom.cfgSchoolLocation.addEventListener('input', function () {
      state.config.schoolLocation = dom.cfgSchoolLocation.value;
      saveState();
    });
  }
  if (dom.cfgApiKey) {
    dom.cfgApiKey.addEventListener('input', function () {
      const val = dom.cfgApiKey.value.trim();
      state.privateAi.apiKey = val;
      if (val) {
        userExplicitlyClearedAiKey = false;
        lastRemotePrivateAi = { apiKey: val, model: state.privateAi.model || DEFAULT_AI_MODEL };
      } else {
        userExplicitlyClearedAiKey = true;
        lastRemotePrivateAi = null;
      }
      if (dom.apiKeyStatus) {
        dom.apiKeyStatus.textContent = val ? 'Clave privada activa' : 'Sin clave';
        dom.apiKeyStatus.className = 'text-[11px] font-semibold ' + (val ? 'text-emerald-700' : 'text-amber-700');
      }
      savePrivateAi({ syncCloud: true });
    });
  }
  if (dom.btnClearApiKey) {
    dom.btnClearApiKey.addEventListener('click', function () {
      state.privateAi.apiKey = '';
      userExplicitlyClearedAiKey = true;
      lastRemotePrivateAi = null;
      if (dom.cfgApiKey) dom.cfgApiKey.value = '';
      if (dom.apiKeyStatus) {
        dom.apiKeyStatus.textContent = 'Sin clave';
        dom.apiKeyStatus.className = 'text-[11px] font-semibold text-amber-700';
      }
      savePrivateAi({ syncCloud: false });
      if (cloudSync.isConnected()) cloudSync.pushNow();
      showToast('API Key eliminada.', 'info');
    });
  }
  if (dom.cfgGeminiModel) {
    dom.cfgGeminiModel.addEventListener('change', function () {
      state.privateAi.model = dom.cfgGeminiModel.value.trim() || DEFAULT_AI_MODEL;
      if (state.privateAi.apiKey) {
        lastRemotePrivateAi = { apiKey: state.privateAi.apiKey, model: state.privateAi.model };
      }
      savePrivateAi({ syncCloud: true });
      showToast('Modelo Gemini seleccionado: ' + state.privateAi.model, 'info');
    });
  }
  if (dom.btnDetectModels) {
    dom.btnDetectModels.addEventListener('click', detectAvailableGeminiModels);
  }
  if (dom.cfgSyncAiKey) {
    dom.cfgSyncAiKey.addEventListener('change', function () {
      state.config.syncAiKey = Boolean(dom.cfgSyncAiKey.checked);
      saveState({ touchUpdatedAt: false, syncCloud: false });
      if (cloudSync.isConnected()) cloudSync.pushNow();
    });
  }
  const cfgSelectBindings = [
    [dom.cfgSpanishLang, 'spanishOutputLang'],
    [dom.cfgTerm, 'term'],
    [dom.cfgBulletCopyMode, 'bulletCopyMode'],
    [dom.cfgCoordinatorStyle, 'coordinatorStyle'],
    [dom.cfgY7Structure, 'y7Structure'],
    [dom.cfgLength, 'length'],
    [dom.cfgTone, 'tone']
  ];
  cfgSelectBindings.forEach(function (pair) {
    if (!pair[0]) return;
    pair[0].addEventListener('change', function () {
      state.config[pair[1]] = pair[0].value;
      saveState();
      renderEditor();
    });
  });
  if (dom.cfgIncludeGoals) {
    dom.cfgIncludeGoals.addEventListener('change', function () {
      state.config.includeGoals = dom.cfgIncludeGoals.checked;
      saveState();
      renderEditor();
    });
  }
  if (dom.cfgNextHeading) {
    dom.cfgNextHeading.addEventListener('change', function () {
      state.config.includeNextHeading = dom.cfgNextHeading.checked;
      saveState();
      renderQAAuditStrip();
    });
  }
  if (dom.btnResetDefaults) {
    dom.btnResetDefaults.addEventListener('click', async function () {
      const ok = await confirmDialog('Restaurar cursos de ejemplo', 'Esto restaurará las 4 pestañas iniciales con alumnos ficticios de ejemplo (tu clave API privada no se borrará). ¿Continuar?');
      if (!ok) return;
      try {
        window.localStorage.removeItem(STORAGE_KEY_DATA);
        window.localStorage.removeItem(STORAGE_KEY_CONFIG);
      } catch (_) {}
      const preservedFirebaseConfig = state.config ? state.config.firebaseConfig : null;
      const preservedSyncAiKey = state.config ? state.config.syncAiKey : true;
      state.courseOrder = ['Y2', 'Y2_B', 'Y6', 'Y7_ES'];
      state.customCourses = {};
      state.tutorModes = { Y2: false, Y2_B: false, Y6: false, Y7_ES: false };
      state.rosters = {
        Y2: buildInitialY2Roster(),
        Y2_B: [],
        Y6: buildInitialY6Roster(),
        Y7_ES: buildInitialY7SpanishRoster()
      };
      state.activeCourse = 'Y2';
      state.selectedIds = {
        Y2: state.rosters.Y2[0].id,
        Y2_B: null,
        Y6: state.rosters.Y6[0].id,
        Y7_ES: state.rosters.Y7_ES[0].id
      };
      state.config = sanitizeConfigForStorage(DEFAULT_CONFIG);
      state.config.firebaseConfig = preservedFirebaseConfig || null;
      state.config.syncAiKey = preservedSyncAiKey !== false;
      applyTheme();
      updateSchoolHeader();
      // Restauración manual explícita: actualiza updatedAt y sincroniza si hay sesión
      saveState({ touchUpdatedAt: true, syncCloud: true });
      syncSettingsModalFields();
      closeModal('modal-settings');
      renderAll();
      showToast('Cursos de ejemplo restaurados.', 'success');
    });
  }

  // Export modal actions
  if (dom.btnCopyWholeClass) {
    dom.btnCopyWholeClass.addEventListener('click', function () {
      const built = buildWholeClassHtmlAndPlain(state.activeCourse);
      copyRichTextForDocs(built.plain, built.html, 'TODA la clase · ' + getCourseMeta(state.activeCourse).label);
    });
  }
  if (dom.btnExportWord) dom.btnExportWord.addEventListener('click', exportWordDoc);
  if (dom.btnPrintClass) dom.btnPrintClass.addEventListener('click', printWholeClass);
  if (dom.btnExportCsv) dom.btnExportCsv.addEventListener('click', exportCsv);
  if (dom.btnExportJson) dom.btnExportJson.addEventListener('click', exportBackupJson);
  if (dom.inputImportJson) {
    dom.inputImportJson.addEventListener('change', function () {
      const f = dom.inputImportJson.files && dom.inputImportJson.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = async function () {
        try {
          const parsed = JSON.parse(String(reader.result || '{}'));
          if (!parsed || !parsed.rosters) throw new Error('Formato de backup no válido.');
          const preservedFirebaseConfig = state.config ? state.config.firebaseConfig : null;
          const preservedSyncAiKey = state.config ? state.config.syncAiKey : true;

          state.courseOrder = Array.isArray(parsed.courseOrder) && parsed.courseOrder.length
            ? parsed.courseOrder
            : Object.keys(parsed.rosters);
          state.customCourses = parsed.customCourses || {};
          state.tutorModes = Object.assign({ Y2: false, Y2_B: false, Y6: false, Y7_ES: false }, parsed.tutorModes || {});
          state.rosters = {};
          state.courseOrder.forEach(function (cid) {
            state.rosters[cid] = (parsed.rosters[cid] || []).map(function (st, idx) {
              const fixed = ensureStudentFields(st, cid);
              if (!fixed.order) fixed.order = idx + 1;
              return fixed;
            });
          });
          state.selectedIds = Object.assign({}, parsed.selectedIds || {});
          state.activeCourse = state.courseOrder.indexOf(parsed.activeCourse) !== -1
            ? parsed.activeCourse
            : state.courseOrder[0];

          const importedConfig = Object.assign({}, parsed.config || {});
          if (importedConfig.apiKey && !state.privateAi.apiKey) {
            state.privateAi.apiKey = String(importedConfig.apiKey).trim();
            userExplicitlyClearedAiKey = false;
            savePrivateAi({ syncCloud: false });
          }
          state.config = sanitizeConfigForStorage(importedConfig);
          state.config.firebaseConfig = preservedFirebaseConfig || null;
          state.config.syncAiKey = preservedSyncAiKey !== false;

          applyTheme();
          updateSchoolHeader();
          // Importación manual explícita: fijar updatedAt y subir inmediatamente si hay sesión
          saveState({ touchUpdatedAt: true, syncCloud: false });
          closeModal('modal-export');
          renderAll();

          if (cloudSync.isConnected()) {
            await cloudSync.pushNow();
            showToast('📂 Backup JSON restaurado y sincronizado en la nube.', 'success');
          } else {
            showToast('📂 Backup JSON restaurado correctamente.', 'success');
          }
        } catch (err) {
          showToast('❌ Error al importar JSON: ' + err.message, 'error');
        }
      };
      reader.readAsText(f);
      dom.inputImportJson.value = '';
    });
  }
}

// =======================================================================
// 12. SERVICE WORKER (AISLADO POR SLUG 'reports')
// =======================================================================
function registerPWAUpdater() {
  if (!('serviceWorker' in navigator) || window.location.protocol === 'file:') return;

  let hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!hadController) {
      hadController = true;
      return;
    }
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  const registerSW = function () {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then(function (registration) {
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible') {
            registration.update().catch(function () {});
          }
        });
      })
      .catch(function () {});
  };

  if (document.readyState === 'complete') {
    registerSW();
  } else {
    window.addEventListener('load', registerSW);
  }
}

// =======================================================================
// 13. BOOTSTRAP
// =======================================================================
function init() {
  try {
    mountAppSwitcher({ currentSlug: SLUG });
    bindDomRefs();
    loadInitialData();
    applyTheme();
    onThemeChange(function () {
      applyTheme();
      const anModal = document.getElementById('modal-analytics');
      if (anModal && !anModal.classList.contains('hidden')) renderAnalyticsModal();
    });
    updateSchoolHeader();
    bindEvents();
    renderAll();
    refreshCoreData(null);

    if (cloudSync.getEffectiveConfig()) {
      cloudSync.ensureInitialized().catch(function () {
        setSyncStatus('local', 'Modo local aislado');
      });
    }

    registerPWAUpdater();
  } catch (err) {
    console.error('Init error:', err);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
