import { createFirebaseSync, EMBEDDED_FIREBASE_CONFIG } from '../shared/firebase.js';
import { openCutoutModal } from '../shared/recortables.js';
import { renderRubricMatrixTable, renderRubricEditorMatrix } from '../shared/rubric-matrix.js';
import { mountAppSwitcher } from '../shared/app-switcher.js';
import {
  CHART_LAYERS,
  baseChartOptions,
  computeTrend,
  createBarDataset,
  createLineDataset,
  createRefLineDataset,
  formatDecimal,
  formatShortDate,
  getChartTheme,
  getOfficialBandCode,
  isValidScore,
  meanOrNull,
  renderKpiStrip,
  sdReferencePlugin,
  setChartEmptyState,
  toDateKey
} from '../shared/charts-theme.js';
import {
  fetchCoreDataForApp,
  getActiveGroups,
  getStudentsByGroup,
  getStudentSupportTags,
  openCoreSyncPreviewModal,
  renderSupportChipsHtml
} from '../shared/core-bridge.js';

let coreData = null;

function extractGradeFromCoreGroup(group) {
  const m = `${(group && group.course) || ''} ${(group && group.name) || ''}`.match(/([1-6])\s*[º°.]?\s*(?:ep|primaria)/i);
  return m ? `${m[1]}º EP` : '3º EP';
}

function findMatchingDictadosCourse(group) {
  const gName = String((group && group.name) || '').trim().toLowerCase();
  const byExact = state.courses.find((c) => c.name.toLowerCase() === gName);
  if (byExact) return byExact;
  const byLink = state.courses.find((c) => c.coreGroupId && c.coreGroupId === group.id);
  if (byLink) return byLink;
  const gCourse = extractGradeFromCoreGroup(group);
  const byContains = state.courses.find((c) => {
    const cn = c.name.toLowerCase();
    return (gName && (cn.includes(gName) || gName.includes(cn))) || (c.grade === gCourse && state.courses.filter((x) => x.grade === gCourse).length === 1);
  });
  return byContains || null;
}

function getAllKnownCodesForCourse(course) {
  const set = new Set();
  if (course && Array.isArray(course.rosterCodes)) {
    course.rosterCodes.forEach((code) => { if (code) set.add(String(code).trim()); });
  }
  getCourseEvaluations(course ? course.id : undefined).forEach((ev) => {
    if (ev && ev.studentName) set.add(String(ev.studentName).trim());
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
}

function renderEvalSupportChips() {
  const box = $('eval-student-support-chips');
  if (!box) return;
  const code = ($('eval-student-name')?.value || '').trim();
  const active = getActiveCourse();
  const tags = code ? getStudentSupportTags(coreData, code, active ? active.name : '') : [];
  box.innerHTML = renderSupportChipsHtml(tags, { compact: true });
}

function refreshCoreData(uid = null) {
  return fetchCoreDataForApp({ uid })
    .then((data) => {
      coreData = data;
      renderEvalSupportChips();
      if (ui.activeView === 'students') renderStudentsView();
      return data;
    })
    .catch(() => coreData);
}

function populateNewCourseCoreGroups() {
  const sel = $('new-course-core-group');
  if (!sel) return;
  const groups = getActiveGroups(coreData || {});
  sel.innerHTML = '<option value="">No precargar códigos</option>' +
    groups.map((g) => {
      const cnt = getStudentsByGroup(coreData, g.id, { includeInactive: false }).length;
      return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${cnt} códigos)</option>`;
    }).join('');
}

function openDictadosCoreSync() {
  openCoreSyncPreviewModal({
    appTitle: 'Dictados',
    coreData,
    showCreateGroupOption: true,
    createGroupLabel: 'Crear curso/aula nuevo si el grupo no coincide con ninguno existente',
    createGroupDefault: true,
    computePreview(selectedGroups, opts) {
      const lines = [];
      selectedGroups.forEach((g) => {
        const coreStudents = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        const match = findMatchingDictadosCourse(g);
        if (!match) {
          lines.push(opts.createMissingGroups
            ? `Nuevo curso «${g.name}»: se precargarán ${coreStudents.length} código(s).`
            : `«${g.name}»: sin curso coincidente (omitido).`);
          return;
        }
        const existing = new Set(getAllKnownCodesForCourse(match).map((x) => x.toLowerCase()));
        const toAdd = coreStudents.filter((cs) => !existing.has(cs.code.toLowerCase())).length;
        lines.push(`«${match.name}»: +${toAdd} código(s) nuevo(s) al autocompletado y listado.`);
      });
      if (!lines.length) lines.push('Sin cambios previstos.');
      return { lines };
    },
    onConfirm(selectedGroups, opts) {
      let created = 0;
      let added = 0;
      selectedGroups.forEach((g) => {
        const coreStudents = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        let target = findMatchingDictadosCourse(g);
        if (!target) {
          if (!opts.createMissingGroups) return;
          const grade = extractGradeFromCoreGroup(g);
          const cycle = getCycleForGrade(grade);
          target = {
            id: `course_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            name: g.name,
            grade,
            cycle,
            rubric: buildRubricForCourse(grade, g.name),
            rosterCodes: [],
            coreGroupId: g.id,
            createdAt: Date.now()
          };
          state.courses.push(target);
          created++;
        }
        if (!Array.isArray(target.rosterCodes)) target.rosterCodes = [];
        target.coreGroupId = target.coreGroupId || g.id;
        const known = new Set(getAllKnownCodesForCourse(target).map((x) => x.toLowerCase()));
        coreStudents.forEach((cs) => {
          if (!known.has(cs.code.toLowerCase())) {
            target.rosterCodes.push(cs.code);
            known.add(cs.code.toLowerCase());
            added++;
          }
        });
      });
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      showToast(`Sincronizado: +${added} código(s)${created ? `, +${created} curso(s)` : ''}.`);
    }
  });
}

// ============================================================================
// CONSTANTES DE AISLAMIENTO POR SLUG ('dictados')
// ============================================================================
const SLUG = 'dictados';
const SCHEMA_VERSION = 1;
const STORAGE_KEY_DATA = `${SLUG}_datos`;
const STORAGE_KEY_CONFIG = `${SLUG}_config`;
const STORAGE_KEY_PRIVATE_AI = `${SLUG}_private_ai`;
const STORAGE_KEY_CORRUPT = `${SLUG}_corrupto_backup`;
const DEFAULT_AI_MODEL = 'gemini-3.8-flash';
const DEFAULT_COURSE_ID = 'course_3ep_default';

// ============================================================================
// MARCO CURRICULAR DE EDUCACIÓN PRIMARIA: DECRETO 61/2022 (COMUNIDAD DE MADRID)
// ============================================================================
const GRADE_CATALOG = [
  {
    grade: '1º EP',
    cycle: '1º Ciclo',
    ageRange: '6-7 años',
    focus: 'Ortografía natural (fonema-grafía), linealidad, mayúscula inicial, punto y revisión acompañada.'
  },
  {
    grade: '2º EP',
    cycle: '1º Ciclo',
    ageRange: '7-8 años',
    focus: 'Ortografía natural (/k/, /z/, /g/, /r/, bl/br, mb/nv), signos básicos (¿? ¡!, coma enumerativa) y segmentación.'
  },
  {
    grade: '3º EP',
    cycle: '2º Ciclo',
    ageRange: '8-9 años',
    focus: 'Ortografía reglada básica (b/v, g/j, h, r/rr, c/qu, z/c), presentación ordenada y autocorrección guiada.'
  },
  {
    grade: '4º EP',
    cycle: '2º Ciclo',
    ageRange: '9-10 años',
    focus: 'Consolidación de ortografía reglada, signos (punto, coma, dos puntos, punto y coma) y revisión autónoma.'
  },
  {
    grade: '5º EP',
    cycle: '3º Ciclo',
    ageRange: '10-11 años',
    focus: 'Ortografía reglada y reglas generales de acentuación (agudas, llanas, esdrújulas), cohesión y puntuación variada.'
  },
  {
    grade: '6º EP',
    cycle: '3º Ciclo',
    ageRange: '11-12 años',
    focus: 'Acentuación avanzada (diptongos, hiatos, interrogativos), raya de diálogo, comillas y autocorrección autónoma.'
  }
];

const DECRETO_61_2022_BY_CYCLE = {
  '1º Ciclo': `
NORMATIVA: Decreto 61/2022 (BOCM Núm. 169, 18/07/2022) - Comunidad de Madrid.
ÁREA: Lengua Castellana y Literatura - PRIMER CICLO (1º y 2º de Educación Primaria).
COMPETENCIAS ESPECÍFICAS Y CRITERIOS DE EVALUACIÓN:
- CE 2 (2.1): Comprender el sentido de textos orales sencillos, reconociendo ideas principales y mensajes explícitos.
- CE 5 (5.1): Producir textos escritos sencillos y coherentes en distintos soportes, desde las diferentes etapas del proceso evolutivo de la escritura, ajustándose a modelos dados y movilizando, de manera acompañada, estrategias elementales de planificación, textualización y revisión.
- CE 9 (9.1): Formular conclusiones elementales sobre el funcionamiento de la lengua (concordancia y correspondencias fonema-grafía) en un proceso acompañado.
- CE 9 (9.2): Revisar y mejorar los textos propios, de manera acompañada, a partir de la reflexión metalingüística usando terminología básica.
CONTENIDOS PRESCRIPTIVOS (BLOQUES B Y D - 1º CICLO):
- Producción escrita (Bloque B): Ortografía natural y convenciones del código escrito en copias, dictados o textos autónomos (linealidad y direccionalidad de la escritura, uso de mayúsculas y signos de puntuación básicos). Cuidado en la presentación de las producciones. Estrategias elementales de revisión y autocorrección.
- Reflexión sobre la lengua (Bloque D): Correspondencias regulares fonema-grafía en ortografía fonética o natural (/k/, /z/, /g/, /r/). Grupos inseparables /bl-/ y /br-/ y grupos /m.b/ y /n.v/. Utilidad del punto y sus implicaciones ortográficas, coma en enumeraciones y signos de interrogación y exclamación.
CALIFICACIONES OFICIALES (Art. 22.2): IN (<5), SU (5-5.99), BI (6-6.99), NT (7-8.99), SB (9-10).
ATENCIÓN A LA DIVERSIDAD (Arts. 14-16): Equidad, inclusión, adaptación a ritmos y DEA.`,

  '2º Ciclo': `
NORMATIVA: Decreto 61/2022 (BOCM Núm. 169, 18/07/2022) - Comunidad de Madrid.
ÁREA: Lengua Castellana y Literatura - SEGUNDO CICLO (3º y 4º de Educación Primaria).
COMPETENCIAS ESPECÍFICAS Y CRITERIOS DE EVALUACIÓN:
- CE 2 (2.1): Comprender el sentido de textos orales y multimodales sencillos, reconociendo ideas principales y mensajes explícitos e implícitos sencillos.
- CE 5 (5.1): Producir textos escritos y multimodales sencillos, con coherencia y adecuación, iniciándose en el uso de las normas gramaticales y ortográficas más sencillas de manera acompañada, movilizando estrategias sencillas de planificación, textualización y revisión.
- CE 9 (9.1): Formular conclusiones elementales sobre el funcionamiento de la lengua (relación entre sustantivos, adjetivos y verbos y reglas ortográficas básicas) en contextos significativos.
- CE 9 (9.2): Revisar y mejorar los textos propios y ajenos a partir de la reflexión metalingüística usando terminología básica adecuada (revisión guiada y progresivamente autónoma).
CONTENIDOS PRESCRIPTIVOS (BLOQUES B Y D - 2º CICLO):
- Producción escrita (Bloque B): Convenciones del código escrito y ortografía reglada básica en copias, dictados o textos autónomos. Coherencia y cohesión textual. Presentación cuidada (limpieza, claridad, precisión y orden). Estrategias básicas de revisión y autocorrección.
- Reflexión sobre la lengua (Bloque D): Reglas ortográficas (b/v, g/j, ll/y, r/rr, h; c/qu, z/c, d/z, s/z) en palabras de uso frecuente. Signos de puntuación (punto, coma, punto y coma, dos puntos, interrogación y exclamación) como mecanismos para organizar el texto.
CALIFICACIONES OFICIALES (Art. 22.2): IN (<5), SU (5-5.99), BI (6-6.99), NT (7-8.99), SB (9-10).
ATENCIÓN A LA DIVERSIDAD (Arts. 14-16): Equidad, inclusión, adaptación a ritmos y DEA.`,

  '3º Ciclo': `
NORMATIVA: Decreto 61/2022 (BOCM Núm. 169, 18/07/2022) - Comunidad de Madrid.
ÁREA: Lengua Castellana y Literatura - TERCER CICLO (5º y 6º de Educación Primaria).
COMPETENCIAS ESPECÍFICAS Y CRITERIOS DE EVALUACIÓN:
- CE 2 (2.1): Comprender el sentido de textos orales y multimodales, reconociendo ideas principales, mensajes explícitos e implícitos y valorando su contenido y elementos formales.
- CE 5 (5.1): Producir textos escritos y multimodales de relativa complejidad, con coherencia y adecuación, progresando en el uso de las normas gramaticales y ortográficas básicas al servicio de la cohesión textual y movilizando estrategias de planificación, textualización, revisión y edición.
- CE 9 (9.1): Establecer generalizaciones sobre aspectos básicos del funcionamiento de la lengua (normas de acentuación, puntuación y concordancia) formulando hipótesis y contrastando ejemplos en contextos significativos.
- CE 9 (9.2): Revisar y mejorar los textos propios y ajenos de manera autónoma a partir de la reflexión metalingüística.
CONTENIDOS PRESCRIPTIVOS (BLOQUES B Y D - 3º CICLO):
- Producción escrita (Bloque B): Ortografía reglada en la textualización y autocorrección de textos de relativa complejidad. Coherencia, cohesión y adecuación en copias, dictados o textos autónomos. Presentación cuidada con limpieza, claridad, precisión y orden.
- Reflexión sobre la lengua (Bloque D): Acentuación (sílabas tónicas y átonas, diptongos, triptongos e hiatos; agudas, llanas, esdrújulas y sobresdrújulas; interrogativos, exclamativos y palabras compuestas). Signos de puntuación (punto y seguido, punto y aparte, punto final, coma, dos puntos, puntos suspensivos, interrogación y exclamación, raya de diálogo, guion de final de línea y comillas).
CALIFICACIONES OFICIALES (Art. 22.2): IN (<5), SU (5-5.99), BI (6-6.99), NT (7-8.99), SB (9-10).
ATENCIÓN A LA DIVERSIDAD (Arts. 14-16): Equidad, inclusión, adaptación a ritmos y DEA.`
};

const DEFAULT_LEVEL_LABELS = [
  'Inicio',
  'En proceso',
  'Adecuado',
  'Avanzado',
  'Excelente'
];

const DEFAULT_RUBRICS_BY_CYCLE = {
  '1º Ciclo': {
    title: 'Rúbrica de Dictado · 1º Ciclo EP',
    subtitle: 'Decreto 61/2022 (Comunidad de Madrid · 1º y 2º Primaria)',
    levelLabels: [...DEFAULT_LEVEL_LABELS],
    criteria: [
      {
        id: 'ortografia',
        name: 'Ortografía Natural y Reglas Iniciales',
        weight: 30,
        curriculumRef: 'CE 5.1 · CE 9.1 · Bloque D (Ortografía fonética)',
        levels: [
          'Omite, invierte o sustituye más de 6 grafías básicas; impide descifrar varias palabras.',
          'Presenta 4–6 fallos en ortografía natural (k/z/g/r, bl/br, mb/nv) o en la regla del dictado.',
          'Presenta 2–3 fallos puntuales en grupos trabajados o palabras frecuentes.',
          'Comete 1 fallo leve; aplica la ortografía natural y la regla del dictado en casi todo el texto.',
          'Escribe sin errores las correspondencias fonema-grafía y la regla trabajada.'
        ]
      },
      {
        id: 'presentacion',
        name: 'Caligrafía, Linealidad y Presentación',
        weight: 20,
        curriculumRef: 'CE 5.1 · Bloque B (Linealidad y cuidado)',
        levels: [
          'Trazo apenas legible o fuera de pauta acorde a sus posibilidades individuales; múltiples tachones sin orden.',
          'Tamaño o direccionalidad irregulares acorde a sus posibilidades individuales; requiere guía para seguir el renglón.',
          'Escritura legible acorde a sus posibilidades individuales, con salidas puntuales de la pauta o algún tachón.',
          'Letra clara, linealidad estable y hoja limpia acorde a sus posibilidades individuales.',
          'Trazo regular, espaciado uniforme y presentación cuidada acorde a sus posibilidades individuales.'
        ]
      },
      {
        id: 'autocorreccion',
        name: 'Autocorrección y Revisión',
        weight: 20,
        curriculumRef: 'CE 9.2 · CPSAA5 (Revisión acompañada)',
        levels: [
          'No relee ni corrige errores incluso con acompañamiento directo.',
          'Solo corrige cuando el docente le señala la palabra exacta.',
          'Con guía oral, detecta y corrige algunos errores evidentes.',
          'Relee el escrito y corrige la mayoría de fallos con apoyo mínimo.',
          'Relee con atención, identifica sus fallos y los corrige por iniciativa propia.'
        ]
      },
      {
        id: 'puntuacion',
        name: 'Mayúsculas y Signos Básicos',
        weight: 10,
        curriculumRef: 'CE 5.1 · CE 9.1 · Bloque D (Punto y mayúscula)',
        levels: [
          'Omite mayúscula inicial y punto final en las oraciones dictadas.',
          'Aplica mayúscula o punto de forma aislada, con olvidos reiterados.',
          'Usa mayúscula inicial y punto final; omite signos expresivos o comas de enumeración.',
          'Aplica mayúsculas, puntos y signos básicos (¿? ¡! o comas) con un olvido puntual.',
          'Coloca sin errores mayúsculas iniciales, nombres propios, puntos y signos trabajados.'
        ]
      },
      {
        id: 'segmentacion',
        name: 'Segmentación de Palabras',
        weight: 10,
        curriculumRef: 'CE 5.1 · Bloque B (Código escrito)',
        levels: [
          'Une frases en bloque o fragmenta la mayoría de palabras sin criterio.',
          'Presenta 3 o más uniones o separaciones erróneas en palabras sencillas.',
          'Separa correctamente casi todas las palabras; 1–2 fallos con artículos o nexos.',
          'Separa las palabras con espacios visibles y un único desacierto aislado.',
          'Segmentación exacta y espaciado constante en todo el dictado.'
        ]
      },
      {
        id: 'comprension',
        name: 'Comprensión Auditiva y Atención',
        weight: 10,
        curriculumRef: 'CE 2.1 · CCL2 (Escucha activa)',
        levels: [
          'Pierde el hilo con frecuencia y deja sin escribir frases enteras.',
          'Requiere repeticiones continuas; omite 3 o más palabras clave.',
          'Sigue el ritmo del dictado con distracciones puntuales (1–2 palabras omitidas).',
          'Escucha con atención y transcribe prácticamente todo al ritmo de clase.',
          'Escucha sostenida y transcripción completa y fiel del texto dictado.'
        ]
      }
    ]
  },

  '2º Ciclo': {
    title: 'Rúbrica de Dictado · 2º Ciclo EP',
    subtitle: 'Decreto 61/2022 (Comunidad de Madrid · 3º y 4º Primaria)',
    levelLabels: [...DEFAULT_LEVEL_LABELS],
    criteria: [
      {
        id: 'ortografia',
        name: 'Ortografía',
        weight: 30,
        curriculumRef: 'CE 5.1 · CE 9.1 · Bloque D (Ortografía reglada)',
        levels: [
          'Más de 6 faltas ortográficas que dificultan leer y comprender el texto.',
          '4–6 faltas en la regla principal trabajada (b/v, g/j, ll/y, h, r/rr, c/qu, z/c).',
          '2–3 errores puntuales en la regla trabajada o en vocabulario frecuente.',
          '1 error leve; aplica las reglas trabajadas en casi todas las palabras.',
          'Sin faltas ortográficas en la regla principal ni en el vocabulario del curso.'
        ]
      },
      {
        id: 'presentacion',
        name: 'Presentación y Caligrafía',
        weight: 20,
        curriculumRef: 'CE 5.1 · Bloque B (Limpieza y orden)',
        levels: [
          'Escrito apenas legible o desordenado acorde a sus posibilidades individuales; sin márgenes ni limpieza.',
          'Regularidad y márgenes inestables acorde a sus posibilidades individuales; tachones frecuentes.',
          'Escritura legible acorde a sus posibilidades individuales, con algún borrón o desajuste de margen.',
          'Letra clara, márgenes respetados y hoja ordenada acorde a sus posibilidades individuales.',
          'Presentación limpia, uniforme y fácil de revisar acorde a sus posibilidades individuales.'
        ]
      },
      {
        id: 'autocorreccion',
        name: 'Autocorrección y Revisión',
        weight: 20,
        curriculumRef: 'CE 9.2 · CPSAA5 (Revisión guiada / progresivamente autónoma)',
        levels: [
          'No revisa el texto ni corrige fallos aunque cuente con pauta o ayuda.',
          'Revisión superficial; detecta menos de la mitad de los errores señalables.',
          'Corrige varios errores evidentes, aunque mantiene fallos en la regla trabajada.',
          'Relee con criterio y corrige la mayoría de sus fallos de forma autónoma.',
          'Revisión completa y autónoma: detecta, justifica la regla y corrige sus errores.'
        ]
      },
      {
        id: 'puntuacion',
        name: 'Signos de Puntuación y Mayúsculas',
        weight: 10,
        curriculumRef: 'CE 5.1 · CE 9.1 · Bloque D (Puntuación)',
        levels: [
          'Omite mayúsculas iniciales, nombres propios y puntos esenciales.',
          'Uso escaso de puntos y comas; frecuentes olvidos de mayúscula tras punto.',
          'Coloca puntos y mayúsculas principales; omite 1–2 signos trabajados (coma, :, ¿?, ¡!).',
          'Aplica con acierto los signos y mayúsculas del dictado con un único olvido leve.',
          'Emplea con exactitud mayúsculas, puntos, comas, dos puntos y signos expresivos.'
        ]
      },
      {
        id: 'segmentacion',
        name: 'Segmentación de Palabras',
        weight: 10,
        curriculumRef: 'CE 5.1 · Bloque B (Código escrito)',
        levels: [
          'Une o fragmenta numerosas palabras impidiendo una lectura fluida.',
          '3 o más uniones/cortes incorrectos (ej. "melo" por "me lo").',
          '1–2 desaciertos aislados con artículos, pronombres o preposiciones.',
          'Segmentación correcta en todo el texto salvo un detalle aislado.',
          'Todas las palabras separadas con precisión y espaciado homogéneo.'
        ]
      },
      {
        id: 'comprension',
        name: 'Comprensión Auditiva y Atención',
        weight: 10,
        curriculumRef: 'CE 2.1 · CCL2 (Escucha activa)',
        levels: [
          'Pierde el hilo de forma reiterada y deja fragmentos sin sentido.',
          'Omite frases parciales o varias palabras consecutivas durante el dictado.',
          'Mantiene la atención general con 1–2 omisiones de palabras sueltas.',
          'Sigue el ritmo de lectura y transcribe casi todo conservando el sentido.',
          'Atención constante y transcripción fiel de la totalidad del texto.'
        ]
      }
    ]
  },

  '3º Ciclo': {
    title: 'Rúbrica de Dictado · 3º Ciclo EP',
    subtitle: 'Decreto 61/2022 (Comunidad de Madrid · 5º y 6º Primaria)',
    levelLabels: [...DEFAULT_LEVEL_LABELS],
    criteria: [
      {
        id: 'ortografia',
        name: 'Ortografía Reglada y Acentuación',
        weight: 30,
        curriculumRef: 'CE 5.1 · CE 9.1 · Bloque D (Ortografía y tildes)',
        levels: [
          'Más de 6 faltas en ortografía o acentuación que alteran la lectura del texto.',
          '4–6 faltas en tildes (agudas, llanas, esdrújulas, hiatos) o en la regla de la unidad.',
          '2–3 errores puntuales en acentuación especial o grafías trabajadas.',
          '1 error leve; aplica las normas ortográficas y de acentuación en casi todo el escrito.',
          'Corrección ortográfica y acentual exacta en todo el dictado.'
        ]
      },
      {
        id: 'presentacion',
        name: 'Presentación, Caligrafía y Párrafos',
        weight: 20,
        curriculumRef: 'CE 5.1 · Bloque B (Limpieza y orden)',
        levels: [
          'Escrito desordenado o apenas legible acorde a sus posibilidades individuales; sin párrafos ni márgenes.',
          'Distribución desigual o tachones frecuentes acorde a sus posibilidades individuales.',
          'Letra legible y orden básico acorde a sus posibilidades individuales, con descuido puntual en márgenes.',
          'Presentación cuidada, letra clara y separación correcta en párrafos acorde a sus posibilidades individuales.',
          'Página limpia, márgenes uniformes y estructura visual clara acorde a sus posibilidades individuales.'
        ]
      },
      {
        id: 'autocorreccion',
        name: 'Autocorrección y Reflexión Lingüística',
        weight: 20,
        curriculumRef: 'CE 9.2 · CPSAA5 (Revisión autónoma)',
        levels: [
          'Entrega sin revisar ni corregir errores evidentes tras la lectura final.',
          'Revisión superficial que mantiene la mayoría de las faltas iniciales.',
          'Detecta y corrige algunos errores ortográficos o de sentido al releer.',
          'Revisa con autonomía y corrige la mayoría de fallos aplicando la norma.',
          'Revisión rigurosa y autónoma: detecta, razona la norma y subsana sus errores.'
        ]
      },
      {
        id: 'puntuacion',
        name: 'Signos de Puntuación y Cohesión',
        weight: 10,
        curriculumRef: 'CE 5.1 · CE 9.1 · Bloque D (Puntuación avanzada)',
        levels: [
          'Omite signos esenciales (puntos y comas) rompiendo el sentido de las oraciones.',
          'Aplica signos básicos con fallos reiterados en diálogos, comas o signos expresivos.',
          'Aplica punto y coma, pero falla en 1–2 signos avanzados (:, ..., raya, comillas, guion).',
          'Aplica correctamente casi toda la puntuación para estructurar ideas y diálogos.',
          'Domina los signos del ciclo (punto, coma, :, ..., raya, comillas y guion de partición).'
        ]
      },
      {
        id: 'segmentacion',
        name: 'Segmentación y Corrección Léxica',
        weight: 10,
        curriculumRef: 'CE 5.1 · Bloque B (Cohesión textual)',
        levels: [
          'Frecuentes fallos al separar palabras, dividir al final de línea o usar homófonos.',
          '3 o más errores en palabras compuestas, pronombres, partición silábica u homófonos.',
          '1–2 fallos puntuales en homófonos (a ver/haber) o partición a final de renglón.',
          'Segmentación correcta y uso léxico adecuado con un desacierto aislado.',
          'Segmentación exacta, partición correcta a final de línea y uso preciso de homófonos.'
        ]
      },
      {
        id: 'comprension',
        name: 'Comprensión Auditiva y Retención',
        weight: 10,
        curriculumRef: 'CE 2.1 · CCL2 (Escucha comprensiva)',
        levels: [
          'Pierde el hilo repetidamente y omite fragmentos completos del dictado.',
          'Retiene con dificultad enunciados largos; altera palabras o el sentido de la frase.',
          'Conserva el sentido global con 1–2 omisiones o cambios léxicos aislados.',
          'Retiene frases extensas y transcribe con fidelidad casi todo el texto.',
          'Escucha comprensiva y retención exacta de enunciados complejos de principio a fin.'
        ]
      }
    ]
  }
};

const AI_QUICK_PROMPTS_BY_CYCLE = {
  '1º Ciclo': [
    {
      label: 'Reglas bl/br y mb/nv',
      text: 'Este dictado trabaja los grupos bl/br y m antes de p y b. Adapta los descriptores de Ortografía y añade ejemplos sencillos para 1º Ciclo.'
    },
    {
      label: 'Simplificar a 4 niveles',
      text: 'Simplifica la rúbrica a 4 indicadores de logro claros y motivadores (Inicio, En proceso, Conseguido, Excelente) para 1º Ciclo según el Decreto 61/2022.'
    },
    {
      label: 'Adaptación DUA / Apoyo',
      text: 'Adapta los descriptores para alumnado con dificultades de lectoescritura (Art. 14-16 Decreto 61/2022), valorando el esfuerzo y la revisión acompañada.'
    }
  ],
  '2º Ciclo': [
    {
      label: 'Regla b/v + Vocabulario',
      text: 'Este dictado trabaja las reglas de b/v y los signos de interrogación y exclamación. Adapta los descriptores y añade un criterio de Vocabulario (10%) bajando Ortografía al 25% y Presentación al 15%.'
    },
    {
      label: 'Cambiar a 4 niveles',
      text: 'Simplifica la rúbrica a 4 indicadores de logro (Inicio, En proceso, Conseguido, Excelente) manteniendo los criterios actuales alineados al Decreto 61/2022.'
    },
    {
      label: 'Adaptación DUA / DEA',
      text: 'Adapta los descriptores para alumnado con dificultades específicas de aprendizaje (DEA/Dislexia) según el art. 16 del Decreto 61/2022, valorando más el proceso de revisión y comprensión.'
    }
  ],
  '3º Ciclo': [
    {
      label: 'Acentuación + Diálogo',
      text: 'Este dictado trabaja las reglas de acentuación (agudas, llanas, esdrújulas e hiatos) y la raya de diálogo. Añade un criterio específico de Acentuación (15%) reequilibrando los pesos al 100%.'
    },
    {
      label: 'Cambiar a 4 niveles',
      text: 'Reestructura la rúbrica en 4 indicadores de logro para 3º Ciclo de Primaria con lenguaje competencial del Decreto 61/2022.'
    },
    {
      label: 'Adaptación DUA / DEA',
      text: 'Adapta los criterios e indicadores para alumnado con DEA en 3º Ciclo según el Art. 16 del Decreto 61/2022, priorizando coherencia, comprensión y autocorrección.'
    }
  ]
};

// ============================================================================
// UTILIDADES GENERALES, CÁLCULO Y FORMATO
// ============================================================================
function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getCycleForGrade(grade) {
  const found = GRADE_CATALOG.find((g) => g.grade === grade);
  return found ? found.cycle : '2º Ciclo';
}

function buildRubricForCourse(grade, customName) {
  const cycle = getCycleForGrade(grade);
  const base = DEFAULT_RUBRICS_BY_CYCLE[cycle] || DEFAULT_RUBRICS_BY_CYCLE['2º Ciclo'];
  return {
    title: `Rúbrica de Dictado · ${customName || grade}`,
    subtitle: `Decreto 61/2022 · Comunidad de Madrid · ${cycle} (${grade})`,
    levelLabels: [...base.levelLabels],
    criteria: base.criteria.map((c) => ({ ...c, levels: [...c.levels] }))
  };
}

function getOfficialGrade(score) {
  if (score >= 9) {
    return {
      code: 'SB',
      label: 'Sobresaliente',
      hex: '#10b981',
      badgeLight: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      badgeDark: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
    };
  }
  if (score >= 7) {
    return {
      code: 'NT',
      label: 'Notable',
      hex: '#3b82f6',
      badgeLight: 'bg-blue-50 text-blue-700 border-blue-200',
      badgeDark: 'bg-blue-500/15 text-blue-300 border-blue-500/30'
    };
  }
  if (score >= 6) {
    return {
      code: 'BI',
      label: 'Bien',
      hex: '#06b6d4',
      badgeLight: 'bg-cyan-50 text-cyan-700 border-cyan-200',
      badgeDark: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
    };
  }
  if (score >= 5) {
    return {
      code: 'SU',
      label: 'Suficiente',
      hex: '#f59e0b',
      badgeLight: 'bg-amber-50 text-amber-700 border-amber-200',
      badgeDark: 'bg-amber-500/15 text-amber-300 border-amber-500/30'
    };
  }
  return {
    code: 'IN',
    label: 'Insuficiente',
    hex: '#f43f5e',
    badgeLight: 'bg-rose-50 text-rose-700 border-rose-200',
    badgeDark: 'bg-rose-500/15 text-rose-300 border-rose-500/30'
  };
}

function getLevelVisual(levelIdx, totalLevels, isDark) {
  const ratio = totalLevels <= 1 ? 1 : levelIdx / (totalLevels - 1);
  if (ratio <= 0.15) {
    return {
      dot: 'bg-rose-500',
      selected: isDark
        ? 'bg-rose-500/15 border-rose-500/70 ring-1 ring-rose-500/40 text-rose-100'
        : 'bg-rose-50/90 border-rose-400 ring-2 ring-rose-500/20 text-rose-950'
    };
  }
  if (ratio <= 0.38) {
    return {
      dot: 'bg-orange-500',
      selected: isDark
        ? 'bg-orange-500/15 border-orange-500/70 ring-1 ring-orange-500/40 text-orange-100'
        : 'bg-orange-50/90 border-orange-400 ring-2 ring-orange-500/20 text-orange-950'
    };
  }
  if (ratio <= 0.62) {
    return {
      dot: 'bg-amber-500',
      selected: isDark
        ? 'bg-amber-500/15 border-amber-500/70 ring-1 ring-amber-500/40 text-amber-100'
        : 'bg-amber-50/90 border-amber-400 ring-2 ring-amber-500/20 text-amber-950'
    };
  }
  if (ratio <= 0.85) {
    return {
      dot: 'bg-sky-500',
      selected: isDark
        ? 'bg-sky-500/15 border-sky-500/70 ring-1 ring-sky-500/40 text-sky-100'
        : 'bg-sky-50/90 border-sky-400 ring-2 ring-sky-500/20 text-sky-950'
    };
  }
  return {
    dot: 'bg-emerald-500',
    selected: isDark
      ? 'bg-emerald-500/15 border-emerald-500/70 ring-1 ring-emerald-500/40 text-emerald-100'
      : 'bg-emerald-50/90 border-emerald-400 ring-2 ring-emerald-500/20 text-emerald-950'
  };
}

function sanitizeDocId(text) {
  return encodeURIComponent(String(text || '').trim().toLowerCase())
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120) || 'alumno';
}

function getInitials(name) {
  const parts = String(name || '?').replace(/\(.*?\)/g, '').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return 'EP';
}

function calculateTotal(currentScores, targetRubric) {
  if (!targetRubric || !Array.isArray(targetRubric.criteria) || !targetRubric.criteria.length) return 0;
  const levelsCount = (targetRubric.levelLabels && targetRubric.levelLabels.length) || 5;
  const weightSum = targetRubric.criteria.reduce((acc, c) => acc + (Number(c.weight) || 0), 0);
  if (weightSum <= 0) return 0;

  let total = 0;
  targetRubric.criteria.forEach((crit) => {
    const level = currentScores && currentScores[crit.id];
    if (level) {
      total += (level / levelsCount) * ((Number(crit.weight) || 0) / weightSum) * 10;
    }
  });
  return total;
}

function getTotalWeight(targetRubric) {
  if (!targetRubric || !Array.isArray(targetRubric.criteria)) return 0;
  return targetRubric.criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
}

// ============================================================================
// ESTADO DEMO INICIAL (ANONIMIZADO RGPD, updatedAt = null)
// ============================================================================
function buildInitialCourse() {
  return {
    id: DEFAULT_COURSE_ID,
    name: '3º EP',
    grade: '3º EP',
    cycle: '2º Ciclo',
    rubric: buildRubricForCourse('3º EP', '3º EP'),
    createdAt: 1700000000000
  };
}

function buildDemoEvaluations(defaultCourse) {
  const now = Date.now();
  const day = 86400000;
  const snap = deepClone({
    title: defaultCourse.rubric.title,
    levelLabels: defaultCourse.rubric.levelLabels,
    criteria: defaultCourse.rubric.criteria
  });

  const makeEval = (id, studentName, taskTitle, adaptationType, scores, comment, daysAgo) => {
    const totalGrade = calculateTotal(scores, defaultCourse.rubric);
    return {
      id,
      courseId: defaultCourse.id,
      courseName: defaultCourse.name,
      grade: defaultCourse.grade,
      cycle: defaultCourse.cycle,
      studentName,
      taskTitle,
      adaptationType,
      scores,
      totalGrade,
      officialGrade: getOfficialGrade(totalGrade).code,
      teacherComment: comment,
      attachedFilesMeta: [],
      rubricSnapshot: deepClone(snap),
      date: now - daysAgo * day,
      updatedAt: now - daysAgo * day
    };
  };

  return [
    makeEval(
      'demo_eval_1',
      'EP3-01 (Ejemplo)',
      'Dictado U6 · Regla r/rr',
      'Estándar',
      { ortografia: 3, presentacion: 4, autocorreccion: 3, puntuacion: 4, segmentacion: 4, comprension: 4 },
      'Buena presentación y escucha atenta. Repasar palabras con r suave y r fuerte entre vocales.',
      12
    ),
    makeEval(
      'demo_eval_2',
      'EP3-01 (Ejemplo)',
      'Dictado U7 · Regla b/v',
      'Estándar',
      { ortografia: 4, presentacion: 4, autocorreccion: 4, puntuacion: 4, segmentacion: 5, comprension: 4 },
      'Progreso notable en ortografía y autocorrección guiada. Mantiene letra clara y ordenada.',
      3
    ),
    makeEval(
      'demo_eval_3',
      'EP3-02 (Ejemplo)',
      'Dictado U7 · Regla b/v',
      'Apoyo / DUA',
      { ortografia: 2, presentacion: 3, autocorreccion: 3, puntuacion: 3, segmentacion: 3, comprension: 3 },
      'Se esfuerza por seguir el ritmo con apoyo visual. Conviene reforzar b/v en verbos frecuentes.',
      2
    )
  ];
}

// ============================================================================
// ESTADO EN MEMORIA Y PROTECCIÓN DE _privateAi
// ============================================================================
const DEFAULT_CONFIG = {
  darkMode: false,
  syncAiKey: true,
  firebaseConfig: null,
  lastSyncAt: null
};

const state = {
  updatedAt: null, // null en datos demo para nunca pisar Firestore en un dispositivo nuevo
  courses: [],
  activeCourseId: DEFAULT_COURSE_ID,
  evaluations: [],
  templates: [],
  studentReports: {},
  config: { ...DEFAULT_CONFIG },
  privateAi: { apiKey: '', model: DEFAULT_AI_MODEL }
};

// Estado de UI efímero (no se sincroniza en la nube)
const ui = {
  activeView: 'evaluate', // evaluate | students | analytics | designer
  rubric: null,
  previousRubric: null,
  editingId: null,
  scores: {},
  searchTerm: '',
  analyticsStudent: 'all',
  analyticsRange: 'all',
  analyticsRubricSig: 'auto',
  compareStudent: null,
  itemToDelete: null,
  courseToDelete: null,
  newCourseGrade: '1º EP',
  newCourseSource: 'cycle_default',
  aiMode: 'modify_rubric', // modify_rubric | grade_student
  attachedFiles: [],
  aiLoading: false,
  aiAbortController: null,
  evoAiLoading: false,
  showKeyText: false
};

let lastRemotePrivateAi = null;
let userExplicitlyClearedAiKey = false;
let designerSaveTimer = null;

const charts = {
  classDist: null,
  classCriteria: null,
  classProgression: null,
  criteriaProgression: null,
  studentTimeline: null,
  studentRadar: null
};

// ============================================================================
// ALMACENAMIENTO LOCAL Y SANITIZACIÓN
// ============================================================================
function safeReadStorage(key, backupCorrupt = false) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (_) {
      if (backupCorrupt) {
        window.localStorage.setItem(STORAGE_KEY_CORRUPT, raw);
      }
      return null;
    }
  } catch (_) {
    return null;
  }
}

function sanitizeConfigForStorage(cfg) {
  const src = cfg && typeof cfg === 'object' ? cfg : {};
  return {
    darkMode: Boolean(src.darkMode),
    syncAiKey: src.syncAiKey !== false,
    firebaseConfig: src.firebaseConfig && src.firebaseConfig.apiKey ? src.firebaseConfig : null,
    lastSyncAt: src.lastSyncAt || null
  };
}

function sanitizeConfigForSync(cfg) {
  const src = cfg && typeof cfg === 'object' ? cfg : {};
  return {
    darkMode: Boolean(src.darkMode)
  };
}

function buildDataPayload() {
  return {
    version: SCHEMA_VERSION,
    updatedAt: state.updatedAt || null,
    activeCourseId: state.activeCourseId,
    courses: state.courses,
    evaluations: state.evaluations,
    templates: state.templates,
    studentReports: state.studentReports
  };
}

function savePrivateAi(opts = {}) {
  const syncCloud = Boolean(opts.syncCloud);
  try {
    const payload = {
      apiKey: String(state.privateAi.apiKey || '').trim(),
      model: String(state.privateAi.model || '').trim() || DEFAULT_AI_MODEL
    };
    window.localStorage.setItem(STORAGE_KEY_PRIVATE_AI, JSON.stringify(payload));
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
    state.privateAi = { apiKey: '', model: DEFAULT_AI_MODEL };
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

function normalizeLoadedState(raw) {
  const courses = Array.isArray(raw.courses) && raw.courses.length
    ? raw.courses.map((c) => ({
        id: c.id || `course_${Date.now()}`,
        name: c.name || c.grade || '3º EP',
        grade: c.grade || '3º EP',
        cycle: c.cycle || getCycleForGrade(c.grade || '3º EP'),
        rubric: c.rubric && Array.isArray(c.rubric.criteria) && c.rubric.criteria.length
          ? c.rubric
          : buildRubricForCourse(c.grade || '3º EP', c.name || c.grade || '3º EP'),
        rosterCodes: Array.isArray(c.rosterCodes) ? c.rosterCodes.map((x) => String(x || '').trim()).filter(Boolean) : [],
        coreGroupId: c.coreGroupId || null,
        createdAt: c.createdAt || Date.now()
      }))
    : [buildInitialCourse()];

  const activeCourseId = courses.some((c) => c.id === raw.activeCourseId)
    ? raw.activeCourseId
    : courses[0].id;

  const evaluations = Array.isArray(raw.evaluations)
    ? raw.evaluations.map((ev) => ({ ...ev, courseId: ev.courseId || courses[0].id }))
    : [];
  evaluations.sort((a, b) => (b.date || 0) - (a.date || 0));

  const templates = Array.isArray(raw.templates) ? raw.templates : [];
  const studentReports = raw.studentReports && typeof raw.studentReports === 'object' ? raw.studentReports : {};

  return { courses, activeCourseId, evaluations, templates, studentReports };
}

function loadInitialData() {
  loadPrivateAi();
  const savedData = safeReadStorage(STORAGE_KEY_DATA, true);
  const savedConfig = safeReadStorage(STORAGE_KEY_CONFIG, false);

  if (savedData && (Array.isArray(savedData.courses) || Array.isArray(savedData.evaluations))) {
    const norm = normalizeLoadedState(savedData);
    state.updatedAt = savedData.updatedAt || null;
    state.courses = norm.courses;
    state.activeCourseId = norm.activeCourseId;
    state.evaluations = norm.evaluations;
    state.templates = norm.templates;
    state.studentReports = norm.studentReports;
    state.config = sanitizeConfigForStorage(savedConfig || {});
  } else {
    // Dispositivo nuevo sin datos locales: dejar updatedAt = null para no sobrescribir Firestore
    const initialCourse = buildInitialCourse();
    state.updatedAt = null;
    state.courses = [initialCourse];
    state.activeCourseId = initialCourse.id;
    state.evaluations = buildDemoEvaluations(initialCourse);
    state.templates = [];
    state.studentReports = {};
    state.config = sanitizeConfigForStorage(savedConfig || DEFAULT_CONFIG);
  }

  ui.rubric = deepClone(getActiveCourse().rubric);
  // Nunca sellar updatedAt ni subir a la nube durante la carga inicial
  saveState({ touchUpdatedAt: false, syncCloud: false });
}

// ============================================================================
// FIREBASE SYNC (AISLADO POR SLUG 'dictados')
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
  state.courses = norm.courses;
  state.activeCourseId = norm.activeCourseId;
  state.evaluations = norm.evaluations;
  state.templates = norm.templates;
  state.studentReports = norm.studentReports;

  const preservedFirebaseConfig = state.config.firebaseConfig;
  const preservedSyncAiKey = state.config.syncAiKey;
  if (remoteData.config && typeof remoteData.config === 'object') {
    state.config = sanitizeConfigForStorage({
      ...state.config,
      darkMode: Boolean(remoteData.config.darkMode),
      firebaseConfig: preservedFirebaseConfig,
      syncAiKey: preservedSyncAiKey
    });
  }

  state.updatedAt = remoteData.updatedAt || state.updatedAt || null;
  ui.rubric = deepClone(getActiveCourse().rubric);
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
      return {
        apiKey: localKey,
        model: String(state.privateAi.model || '').trim() || DEFAULT_AI_MODEL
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
  onSynced: () => {
    try {
      const safe = sanitizeConfigForStorage(state.config);
      safe.lastSyncAt = new Date().toISOString();
      window.localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(safe));
    } catch (_) {}
  },
  onStatusChange: (mode, label) => setSyncStatus(mode, label),
  onAuthChange: (user) => {
    renderCloudModal();
    refreshCoreData(user ? user.uid : null);
  },
  onPermissionDenied: () => {
    showToast('Nube reservada al titular. Tu trabajo continúa seguro en modo local en este dispositivo.', 'info');
  }
});

// ============================================================================
// GETTERS DERIVADOS
// ============================================================================
function getActiveCourse() {
  return state.courses.find((c) => c.id === state.activeCourseId) || state.courses[0];
}

function getCourseEvaluations(courseId = state.activeCourseId) {
  const fallbackId = state.courses[0] ? state.courses[0].id : DEFAULT_COURSE_ID;
  return state.evaluations.filter((ev) => (ev.courseId || fallbackId) === courseId);
}

function getGroupedEvaluations() {
  const list = getCourseEvaluations();
  const q = ui.searchTerm.trim().toLowerCase();
  const groups = {};

  list.forEach((ev) => {
    const match = !q ||
      String(ev.studentName || '').toLowerCase().includes(q) ||
      String(ev.taskTitle || '').toLowerCase().includes(q);
    if (!match) return;
    if (!groups[ev.studentName]) groups[ev.studentName] = [];
    groups[ev.studentName].push(ev);
  });

  const sortedStudents = Object.keys(groups).sort((a, b) => a.localeCompare(b, 'es'));
  sortedStudents.forEach((st) => groups[st].sort((a, b) => (b.date || 0) - (a.date || 0)));
  return { groups, sortedStudents, allCount: list.length };
}

function getStudentHistory(studentName) {
  if (!studentName) return [];
  return getCourseEvaluations()
    .filter((ev) => ev.studentName === studentName)
    .sort((a, b) => (a.date || 0) - (b.date || 0));
}

function getDictadoRubricSignature(ev) {
  const snap = ev && ev.rubricSnapshot;
  const fallback = ui.rubric || { levelLabels: [], criteria: [] };
  const lvls = (snap && Array.isArray(snap.levelLabels) && snap.levelLabels.length)
    ? snap.levelLabels.length
    : ((fallback.levelLabels && fallback.levelLabels.length) || 5);
  const crits = (snap && Array.isArray(snap.criteria) && snap.criteria.length)
    ? snap.criteria
    : (fallback.criteria || []);
  const sig = `L${lvls}::${crits.map((c) => c.id).join('|')}`;
  const label = `${(snap && snap.title) ? snap.title.slice(0, 32) : 'Rúbrica'} (${lvls} niv.)`;
  return { sig, levelsCount: lvls, label, criteria: crits };
}

function getRangeCutoffMs(rangeKey) {
  const days = rangeKey === '30d' ? 30 : (rangeKey === '90d' ? 90 : (rangeKey === '180d' ? 180 : 0));
  if (!days) return 0;
  return Date.now() - days * 86400000;
}

function computeRadarData(history) {
  const stats = {};
  const fallbackCriteria = (ui.rubric && ui.rubric.criteria) || [];

  history.forEach((ev) => {
    const criteriaList = (ev.rubricSnapshot && ev.rubricSnapshot.criteria) || fallbackCriteria;
    const levelsCount = (ev.rubricSnapshot && ev.rubricSnapshot.levelLabels && ev.rubricSnapshot.levelLabels.length) || 5;
    criteriaList.forEach((c) => {
      const val = ev.scores && ev.scores[c.id];
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        if (!stats[c.name]) stats[c.name] = { sum: 0, count: 0 };
        stats[c.name].sum += (val / levelsCount) * 10;
        stats[c.name].count += 1;
      }
    });
  });

  return Object.entries(stats).map(([name, { sum, count }]) => ({
    criterion: name.length > 16 ? `${name.slice(0, 15)}…` : name,
    fullName: name,
    media: Number((sum / count).toFixed(2)),
    count
  }));
}

function getAnalyticsFilteredData() {
  const allCourseEvs = getCourseEvaluations();
  const cutoff = getRangeCutoffMs(ui.analyticsRange);
  const rangedEvs = cutoff ? allCourseEvs.filter((ev) => (ev.date || 0) >= cutoff) : allCourseEvs.slice();

  // Agrupar firmas de rúbrica para evitar mezclar escalas incompatibles
  const sigMap = new Map();
  rangedEvs
    .slice()
    .sort((a, b) => (a.date || 0) - (b.date || 0))
    .forEach((ev) => {
      const info = getDictadoRubricSignature(ev);
      const prev = sigMap.get(info.sig);
      sigMap.set(info.sig, {
        sig: info.sig,
        label: info.label,
        levelsCount: info.levelsCount,
        criteria: info.criteria,
        count: (prev ? prev.count : 0) + 1,
        latestDate: ev.date || 0
      });
    });
  const signatures = Array.from(sigMap.values()).sort((a, b) => b.latestDate - a.latestDate);
  let activeSig = ui.analyticsRubricSig;
  if (!signatures.some((s) => s.sig === activeSig)) {
    activeSig = signatures[0] ? signatures[0].sig : '';
  }

  const groupCompatEvs = activeSig
    ? rangedEvs.filter((ev) => getDictadoRubricSignature(ev).sig === activeSig)
    : rangedEvs.slice();
  const studentOptions = Array.from(new Set(groupCompatEvs.map((e) => e.studentName))).sort((a, b) => a.localeCompare(b, 'es'));
  const selectedStudent = ui.analyticsStudent !== 'all' && studentOptions.includes(ui.analyticsStudent)
    ? ui.analyticsStudent
    : 'all';
  const focusEvs = selectedStudent === 'all'
    ? groupCompatEvs
    : groupCompatEvs.filter((e) => e.studentName === selectedStudent);

  return {
    allCourseEvs,
    rangedEvs,
    signatures,
    activeSig,
    activeSigInfo: signatures.find((s) => s.sig === activeSig) || null,
    groupCompatEvs,
    focusEvs,
    studentOptions,
    selectedStudent
  };
}

function buildSessionBuckets(evs) {
  const map = new Map();
  evs.forEach((ev) => {
    const dk = toDateKey(ev.date);
    const titleKey = String(ev.taskTitle || 'Dictado').trim().toLowerCase();
    const key = `${dk}::${titleKey}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        dateKey: dk,
        dateMs: ev.date || 0,
        title: ev.taskTitle || 'Dictado',
        shortLabel: `${formatShortDate(ev.date)} ${(ev.taskTitle || 'Dictado').slice(0, 10)}`,
        evs: []
      });
    }
    map.get(key).evs.push(ev);
  });
  return Array.from(map.values()).sort((a, b) => a.dateMs - b.dateMs);
}

function computeClassAnalytics(listInput) {
  const list = Array.isArray(listInput) ? listInput : getCourseEvaluations();
  const validScores = list.map((e) => e.totalGrade).filter(isValidScore);
  if (!list.length) {
    return {
      count: 0,
      avg: null,
      passRate: null,
      uniqueStudents: 0,
      distribution: [],
      criteriaAvg: [],
      weakest: null,
      strongest: null
    };
  }

  const avg = meanOrNull(validScores, 2);
  const passed = validScores.filter((v) => v >= 5).length;
  const passRate = validScores.length ? (passed / validScores.length) * 100 : null;
  const uniqueStudents = new Set(list.map((e) => e.studentName)).size;

  const theme = getChartTheme();
  const distMap = { IN: 0, SU: 0, BI: 0, NT: 0, SB: 0 };
  validScores.forEach((sc) => {
    const code = getOfficialGrade(sc).code;
    distMap[code] = (distMap[code] || 0) + 1;
  });

  const distribution = [
    { code: 'IN', label: 'Insuficiente (<5)', count: distMap.IN, fill: theme.bandColors.IN },
    { code: 'SU', label: 'Suficiente (5–5,9)', count: distMap.SU, fill: theme.bandColors.SU },
    { code: 'BI', label: 'Bien (6–6,9)', count: distMap.BI, fill: theme.bandColors.BI },
    { code: 'NT', label: 'Notable (7–8,9)', count: distMap.NT, fill: theme.bandColors.NT },
    { code: 'SB', label: 'Sobresaliente (9–10)', count: distMap.SB, fill: theme.bandColors.SB }
  ];

  const critStats = {};
  const fallbackCriteria = (ui.rubric && ui.rubric.criteria) || [];
  list.forEach((ev) => {
    const criteriaList = (ev.rubricSnapshot && ev.rubricSnapshot.criteria) || fallbackCriteria;
    const levelsCount = (ev.rubricSnapshot && ev.rubricSnapshot.levelLabels && ev.rubricSnapshot.levelLabels.length) || 5;
    criteriaList.forEach((c) => {
      const val = ev.scores && ev.scores[c.id];
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        if (!critStats[c.name]) critStats[c.name] = { sum: 0, count: 0 };
        critStats[c.name].sum += (val / levelsCount) * 10;
        critStats[c.name].count += 1;
      }
    });
  });

  const criteriaAvg = Object.entries(critStats)
    .map(([name, { sum, count }]) => ({
      name: name.length > 22 ? `${name.slice(0, 21)}…` : name,
      fullName: name,
      media: count ? Number((sum / count).toFixed(2)) : null,
      count
    }))
    .filter((c) => isValidScore(c.media))
    .sort((a, b) => a.media - b.media);

  return {
    count: list.length,
    validCount: validScores.length,
    avg,
    passRate,
    uniqueStudents,
    distribution,
    criteriaAvg,
    weakest: criteriaAvg[0] || null,
    strongest: criteriaAvg[criteriaAvg.length - 1] || null
  };
}

// ============================================================================
// UI HELPERS (TOAST, TEMA, MODALES, SIDEBAR)
// ============================================================================
const $ = (id) => document.getElementById(id);

function showToast(message, type = 'success') {
  const container = $('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  const cls = type === 'error'
    ? 'bg-rose-600/95 text-white border-rose-500'
    : type === 'info'
      ? 'bg-indigo-600/95 text-white border-indigo-500'
      : 'bg-slate-900/95 dark:bg-zinc-800/95 text-white border-slate-800 dark:border-zinc-700';
  el.className = `toast-enter pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-2xl shadow-xl border text-sm font-medium backdrop-blur-md max-w-sm ${cls}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

function setSyncStatus(mode, msg) {
  const dot = $('sync-dot');
  const text = $('sync-text');
  if (!dot || !text) return;
  text.textContent = msg || 'Modo local aislado';
  let dotCls = 'bg-slate-400';
  if (mode === 'cloud') dotCls = 'bg-emerald-500';
  else if (mode === 'syncing') dotCls = 'bg-amber-400 animate-pulse';
  dot.className = `w-2 h-2 rounded-full shrink-0 ${dotCls}`;
}

function applyTheme() {
  const dark = Boolean(state.config.darkMode);
  document.documentElement.classList.toggle('dark', dark);
  const moon = $('icon-moon');
  const sun = $('icon-sun');
  if (moon) moon.classList.toggle('hidden', dark);
  if (sun) sun.classList.toggle('hidden', !dark);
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

function openMobileSidebar(open) {
  const sidebar = $('sidebar');
  const overlay = $('mobile-sidebar-overlay');
  if (!sidebar || !overlay) return;
  sidebar.classList.toggle('-translate-x-full', !open);
  overlay.classList.toggle('hidden', !open);
}

function updateSidebarApiButton() {
  const btn = $('btn-open-ai-settings');
  const lbl = $('sidebar-api-label');
  if (!btn || !lbl) return;
  const hasKey = Boolean(String(state.privateAi.apiKey || '').trim());
  lbl.textContent = hasKey ? 'API AI Studio Activa' : 'Conectar API AI Studio';
  if (hasKey) {
    btn.className = 'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300';
  } else {
    btn.className = 'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors bg-white dark:bg-zinc-800/80 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700/80';
  }
}

// ============================================================================
// RENDERIZADO: SIDEBAR, TOPBAR Y NAVEGACIÓN
// ============================================================================
function renderNavAndHeader() {
  const activeCourse = getActiveCourse();
  const grouped = getGroupedEvaluations();
  const courseEvals = getCourseEvaluations();
  const isDark = Boolean(state.config.darkMode);

  // Botones de navegación
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const view = btn.getAttribute('data-view');
    const isActive = ui.activeView === view;
    btn.className = `nav-btn w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ${
      isActive
        ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 dark:ring-1 dark:ring-indigo-500/30'
        : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70 hover:text-slate-900 dark:hover:text-zinc-100'
    }`;
  });

  // Badges de nav
  const bEval = $('nav-badge-evaluate');
  if (bEval) {
    if (ui.editingId) {
      bEval.textContent = 'Editando';
      bEval.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300';
    } else {
      bEval.className = 'hidden';
    }
  }
  const bStu = $('nav-badge-students');
  if (bStu) {
    const totalStudents = new Set(courseEvals.map((e) => e.studentName)).size;
    if (totalStudents > 0) {
      bStu.textContent = String(totalStudents);
      bStu.className = `text-[11px] font-bold px-2 py-0.5 rounded-full ${
        ui.activeView === 'students'
          ? 'bg-indigo-100 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-200'
          : 'bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400'
      }`;
    } else {
      bStu.className = 'hidden';
    }
  }
  const bDes = $('nav-badge-designer');
  if (bDes) {
    if (state.templates.length > 0) {
      bDes.textContent = String(state.templates.length);
      bDes.className = `text-[11px] font-bold px-2 py-0.5 rounded-full ${
        ui.activeView === 'designer'
          ? 'bg-indigo-100 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-200'
          : 'bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400'
      }`;
    } else {
      bDes.className = 'hidden';
    }
  }

  // Topbar
  $('topbar-course-name').textContent = activeCourse.name;
  $('topbar-cycle-badge').textContent = `Decreto 61/2022 · ${activeCourse.cycle}`;
  const subtitleMap = {
    evaluate: ui.rubric ? ui.rubric.title : activeCourse.name,
    students: `${new Set(courseEvals.map((e) => e.studentName)).size} alumnos/as · ${courseEvals.length} dictados`,
    analytics: 'Radiografía del grupo-clase por calificaciones y criterios',
    designer: 'Personaliza criterios, pesos, niveles y guarda plantillas'
  };
  $('topbar-subtitle').textContent = subtitleMap[ui.activeView] || '';

  // Botón Deshacer
  const undoBtn = $('btn-undo-rubric');
  if (undoBtn) {
    undoBtn.classList.toggle('hidden', !ui.previousRubric);
    undoBtn.classList.toggle('sm:flex', Boolean(ui.previousRubric));
  }
  const aiFooterUndo = $('ai-footer-undo');
  const aiFooterConfig = $('ai-footer-config');
  if (aiFooterUndo && aiFooterConfig) {
    aiFooterUndo.classList.toggle('hidden', !ui.previousRubric);
    aiFooterConfig.classList.toggle('hidden', Boolean(ui.previousRubric));
  }

  // Contador de adjuntos IA
  const attCount = $('ai-attached-count');
  if (attCount) {
    attCount.textContent = String(ui.attachedFiles.length);
    attCount.classList.toggle('hidden', ui.attachedFiles.length === 0);
  }

  // Lista de cursos en sidebar
  const coursesList = $('courses-list');
  if (coursesList) {
    const fallbackId = state.courses[0] ? state.courses[0].id : DEFAULT_COURSE_ID;
    coursesList.innerHTML = state.courses.map((course) => {
      const isActive = course.id === activeCourse.id;
      const count = state.evaluations.filter((ev) => (ev.courseId || fallbackId) === course.id).length;
      const gradeNum = escapeHtml(course.grade.replace(' EP', ''));
      const rowCls = isActive
        ? 'bg-slate-900 dark:bg-zinc-800 border-slate-900 dark:border-zinc-700 text-white shadow-sm'
        : 'border-transparent text-slate-700 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-200';
      const iconCls = isActive
        ? 'bg-indigo-500 text-white'
        : 'bg-indigo-50 dark:bg-zinc-800 text-indigo-700 dark:text-indigo-400';
      const subCls = isActive ? 'text-slate-300' : 'text-slate-400 dark:text-zinc-500';
      const delBtn = state.courses.length > 1
        ? `<button type="button" data-delete-course="${escapeHtml(course.id)}" title="Eliminar ${escapeHtml(course.name)}" class="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-lg transition-all ${
            isActive ? 'text-slate-300 hover:bg-white/15 hover:text-white' : 'text-slate-400 hover:bg-rose-100 hover:text-rose-600'
          }">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
          </button>`
        : '';
      return `
        <div data-select-course="${escapeHtml(course.id)}" class="group flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl cursor-pointer transition-all border ${rowCls}">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold ${iconCls}">${gradeNum}</div>
            <div class="min-w-0">
              <div class="text-sm font-semibold truncate">${escapeHtml(course.name)}</div>
              <div class="text-[11px] truncate ${subCls}">${escapeHtml(course.cycle)} · ${count} ${count === 1 ? 'dictado' : 'dictados'}</div>
            </div>
          </div>
          ${delBtn}
        </div>
      `;
    }).join('');
  }

  // Visibilidad de vistas y barra flotante
  ['evaluate', 'students', 'analytics', 'designer'].forEach((v) => {
    const sec = $(`view-${v}`);
    if (sec) sec.classList.toggle('hidden', ui.activeView !== v);
  });
  const floatBar = $('floating-score-bar');
  if (floatBar) floatBar.classList.toggle('hidden', ui.activeView !== 'evaluate');

  // Guardar referencia del dark mode en datalist
  void isDark;
  void grouped;
  updateSidebarApiButton();
}

// ============================================================================
// RENDERIZADO: VISTA 1 · EVALUAR DICTADO
// ============================================================================
function renderEvaluateView() {
  const isDark = Boolean(state.config.darkMode);
  const rubric = ui.rubric || getActiveCourse().rubric;
  const numLevels = (rubric.levelLabels && rubric.levelLabels.length) || 5;
  const totalWeight = getTotalWeight(rubric);
  const weightBase = totalWeight > 0 ? totalWeight : 100;

  $('eval-form-mode-label').textContent = ui.editingId ? 'Editando Evaluación Guardada' : 'Nueva Evaluación';
  const warnBtn = $('btn-eval-weight-warning');
  if (warnBtn) {
    warnBtn.classList.toggle('hidden', totalWeight === 100);
    warnBtn.textContent = `Pesos: ${totalWeight}% · Ajustar a 100%`;
  }

  // Datalist de alumnos existentes + códigos sincronizados desde Alumnado único
  const dl = $('existing-students-list');
  if (dl) {
    const uniqueNames = getAllKnownCodesForCourse(getActiveCourse());
    dl.innerHTML = uniqueNames.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('');
  }
  renderEvalSupportChips();

  // Matriz clásica compacta de criterios (estilo Cuadernos)
  const listEl = $('evaluate-criteria-list');
  if (listEl) {
    listEl.innerHTML = renderRubricMatrixTable({
      rubric,
      scores: ui.scores,
      showPartialScore: true,
      totalWeight: weightBase,
      caption: rubric.title || 'Rúbrica de dictado',
      headerNote: `${rubric.title || 'Rúbrica'} · Escala de ${numLevels} niveles · Ponderación: ${totalWeight}%`,
      getCellAttrs: (crit, levelVal) => `data-score-crit="${escapeHtml(crit.id)}" data-score-level="${levelVal}"`
    });
  }

  updateFloatingScoreBar();
}

function updateFloatingScoreBar() {
  const isDark = Boolean(state.config.darkMode);
  const rubric = ui.rubric || getActiveCourse().rubric;
  const total = calculateTotal(ui.scores, rubric);
  const off = getOfficialGrade(total);
  const scoredCount = rubric.criteria.filter((c) => Boolean(ui.scores[c.id])).length;
  const allScored = rubric.criteria.length > 0 && scoredCount === rubric.criteria.length;

  const studentName = ($('eval-student-name')?.value || '').trim();
  const taskTitle = ($('eval-task-title')?.value || '').trim();
  const comment = ($('eval-teacher-comment')?.value || '').trim();
  const isFormComplete = studentName !== '' && taskTitle !== '' && allScored;

  $('live-total-score').textContent = total.toFixed(2);
  const badge = $('live-official-badge');
  badge.textContent = `${off.code} · ${off.label}`;
  badge.className = `inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border w-fit ${isDark ? off.badgeDark : off.badgeLight}`;
  $('live-scored-count').textContent = `${scoredCount}/${rubric.criteria.length} criterios marcados`;

  const clearBtn = $('btn-eval-clear');
  if (clearBtn) {
    clearBtn.classList.toggle('hidden', !(studentName || taskTitle || Object.keys(ui.scores).length > 0 || comment));
  }

  const saveBtn = $('btn-save-evaluation');
  const saveLbl = $('btn-save-eval-label');
  if (saveBtn) {
    saveBtn.disabled = !isFormComplete;
    saveBtn.className = isFormComplete
      ? 'flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-sm bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-500/25'
      : 'flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-sm bg-slate-200 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 cursor-not-allowed';
  }
  if (saveLbl) saveLbl.textContent = ui.editingId ? 'Actualizar' : 'Guardar Evaluación';
}

// ============================================================================
// RENDERIZADO: VISTA 2 · ALUMNADO
// ============================================================================
function renderStudentsView() {
  const isDark = Boolean(state.config.darkMode);
  const activeCourse = getActiveCourse();
  const { groups, sortedStudents, allCount } = getGroupedEvaluations();

  const csvBtn = $('btn-export-csv-course');
  const csvLbl = $('btn-export-csv-label');
  const cutoutsBtn = $('btn-export-cutouts');
  if (csvBtn) csvBtn.disabled = allCount === 0;
  if (cutoutsBtn) cutoutsBtn.disabled = allCount === 0;
  if (csvLbl) csvLbl.textContent = `Exportar Excel (${activeCourse.name})`;

  const csvAllBtn = $('btn-export-csv-all');
  if (csvAllBtn) {
    const showAll = state.courses.length > 1 && state.evaluations.length > allCount;
    csvAllBtn.classList.toggle('hidden', !showAll);
    csvAllBtn.classList.toggle('flex', showAll);
  }

  const container = $('students-list');
  if (!container) return;

  const evaluatedKeys = new Set(Object.keys(groups).map((n) => n.toLowerCase()));
  const searchVal = (ui.studentsSearch || '').trim().toLowerCase();
  const pendingCodes = (Array.isArray(activeCourse.rosterCodes) ? activeCourse.rosterCodes : [])
    .filter((code) => !evaluatedKeys.has(code.toLowerCase()))
    .filter((code) => !searchVal || code.toLowerCase().includes(searchVal));

  const pendingHtml = pendingCodes.length ? `
    <div class="rounded-2xl border p-4 bg-white dark:bg-zinc-900 border-blue-200/80 dark:border-blue-500/30 space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">Códigos sincronizados pendientes de evaluar (${pendingCodes.length})</span>
      </div>
      <div class="flex flex-wrap gap-2">
        ${pendingCodes.map((code) => {
          const tags = getStudentSupportTags(coreData, code, activeCourse.name);
          return `<div class="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800/70">
            <span class="text-xs font-bold">${escapeHtml(code)}</span>
            ${renderSupportChipsHtml(tags, { compact: true })}
            <button type="button" data-quick-eval-code="${escapeHtml(code)}" class="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline">Evaluar →</button>
          </div>`;
        }).join('')}
      </div>
    </div>
  ` : '';

  if (!sortedStudents.length) {
    container.innerHTML = pendingHtml + `
      <div class="rounded-2xl border border-dashed p-12 text-center space-y-3 bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800">
        <h3 class="font-bold text-base">${allCount === 0 ? `Sin dictados guardados en ${escapeHtml(activeCourse.name)}` : 'Sin resultados para tu búsqueda'}</h3>
        <p class="text-sm max-w-md mx-auto text-slate-500 dark:text-zinc-400">
          ${allCount === 0 ? 'Evalúa el primer dictado en la vista "Evaluar Dictado" para empezar a construir el historial evolutivo de tu clase.' : 'Prueba con otro código/nombre o limpia el buscador.'}
        </p>
        ${allCount === 0 ? `<button type="button" data-go-evaluate class="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white">Ir a Evaluar</button>` : ''}
      </div>
    `;
    return;
  }

  container.innerHTML = pendingHtml + sortedStudents.map((student) => {
    const list = groups[student];
    const avg = list.reduce((s, e) => s + (e.totalGrade || 0), 0) / list.length;
    const avgOff = getOfficialGrade(avg);
    const trendDiff = list.length >= 2 ? (list[0].totalGrade || 0) - (list[1].totalGrade || 0) : null;
    const trendColor = trendDiff === null ? '' : trendDiff > 0.1 ? 'text-emerald-500' : trendDiff < -0.1 ? 'text-rose-500' : 'text-slate-500 dark:text-zinc-400';

    const rowsHtml = list.map((ev) => {
      const off = getOfficialGrade(ev.totalGrade || 0);
      const dateStr = new Date(ev.date).toLocaleDateString('es-ES');
      const adaptBadge = ev.adaptationType && ev.adaptationType !== 'Estándar'
        ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300">${escapeHtml(ev.adaptationType)}</span>`
        : '';
      return `
        <div class="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-zinc-800/60 transition-colors">
          <div class="min-w-0 space-y-0.5">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-semibold text-sm">${escapeHtml(ev.taskTitle)}</span>
              <span class="text-xs text-slate-400 dark:text-zinc-500">${escapeHtml(dateStr)}</span>
              ${adaptBadge}
            </div>
            ${ev.teacherComment ? `<p class="text-xs truncate max-w-2xl text-slate-500 dark:text-zinc-400">${escapeHtml(ev.teacherComment)}</p>` : ''}
          </div>
          <div class="flex items-center justify-between sm:justify-end gap-3 shrink-0">
            <span class="px-3 py-1 rounded-full text-xs font-bold border tabular-nums ${isDark ? off.badgeDark : off.badgeLight}">
              ${(ev.totalGrade || 0).toFixed(2)} · ${off.code}
            </span>
            <div class="flex items-center gap-1">
              <button type="button" data-edit-eval="${escapeHtml(ev.id)}" title="Editar evaluación" class="p-2 rounded-lg text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/15 transition-colors">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
              </button>
              <button type="button" data-delete-eval="${escapeHtml(ev.id)}" title="Eliminar evaluación" class="p-2 rounded-lg text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition-colors">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="rounded-2xl border overflow-hidden bg-white dark:bg-zinc-900 border-slate-200/80 dark:border-zinc-800">
        <div class="px-5 py-4 border-b border-slate-200/80 dark:border-zinc-800 flex flex-wrap justify-between items-center gap-3">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white font-bold text-sm flex items-center justify-center shadow-sm">${escapeHtml(getInitials(student))}</div>
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="font-bold text-base">${escapeHtml(student)}</h3>
                ${renderSupportChipsHtml(getStudentSupportTags(coreData, student, activeCourse.name), { compact: true })}
                <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full border tabular-nums ${isDark ? avgOff.badgeDark : avgOff.badgeLight}">Media ${avg.toFixed(2)} · ${avgOff.code}</span>
                ${trendDiff !== null ? `<span class="text-xs font-semibold ${trendColor}">${trendDiff > 0 ? `+${trendDiff.toFixed(2)}` : trendDiff.toFixed(2)}</span>` : ''}
              </div>
              <p class="text-xs text-slate-500 dark:text-zinc-400">${list.length} ${list.length === 1 ? 'dictado registrado' : 'dictados registrados'}</p>
            </div>
          </div>
          <button type="button" data-open-evo="${escapeHtml(student)}" class="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition-colors">
            Gráficas y Comentarios →
          </button>
        </div>
        <div class="divide-y divide-slate-100 dark:divide-zinc-800">${rowsHtml}</div>
      </div>
    `;
  }).join('');
}

// ============================================================================
// CHART.JS PLUGIN: LÍNEA DE REFERENCIA EN 5
// ============================================================================
const referenceLinePlugin = {
  id: 'referenceLine',
  afterDatasetsDraw(chart, _args, pluginOpts) {
    if (!pluginOpts || typeof pluginOpts.value !== 'number') return;
    const { ctx, chartArea, scales } = chart;
    if (!chartArea) return;
    const axis = pluginOpts.axis || 'y';
    const scale = scales[axis];
    if (!scale) return;

    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = pluginOpts.color || '#f59e0b';

    if (axis === 'y') {
      const y = scale.getPixelForValue(pluginOpts.value);
      ctx.moveTo(chartArea.left, y);
      ctx.lineTo(chartArea.right, y);
    } else {
      const x = scale.getPixelForValue(pluginOpts.value);
      ctx.moveTo(x, chartArea.top);
      ctx.lineTo(x, chartArea.bottom);
    }
    ctx.stroke();
    ctx.restore();
  }
};

function destroyChart(key) {
  if (charts[key]) {
    charts[key].destroy();
    charts[key] = null;
  }
}

function getChartPalette() {
  const isDark = Boolean(state.config.darkMode);
  return {
    tick: isDark ? '#a1a1aa' : '#475569',
    tickStrong: isDark ? '#d4d4d8' : '#334155',
    grid: isDark ? 'rgba(63, 63, 70, 0.7)' : 'rgba(226, 232, 240, 0.9)',
    line: isDark ? '#f8fafc' : '#0f172a',
    tooltipBg: isDark ? '#18181b' : '#ffffff',
    tooltipText: isDark ? '#f4f4f5' : '#0f172a',
    tooltipBorder: isDark ? '#27272a' : '#e2e8f0'
  };
}

function populateAnalyticsFilters(data) {
  const stuSel = $('analytics-student-filter');
  const rangeSel = $('analytics-range-filter');
  const rubSel = $('analytics-rubric-filter');
  const noteEl = $('analytics-rubric-note');

  if (rangeSel && rangeSel.value !== ui.analyticsRange) rangeSel.value = ui.analyticsRange;
  if (stuSel) {
    stuSel.innerHTML = '<option value="all">Todo el grupo (media)</option>' +
      data.studentOptions.map((code) => `<option value="${escapeHtml(code)}">${escapeHtml(code)}</option>`).join('');
    stuSel.value = data.selectedStudent;
    ui.analyticsStudent = data.selectedStudent;
  }
  if (rubSel) {
    rubSel.innerHTML = data.signatures
      .map((s) => `<option value="${escapeHtml(s.sig)}">${escapeHtml(s.label)} · n=${s.count}</option>`)
      .join('');
    if (data.activeSig) rubSel.value = data.activeSig;
    rubSel.disabled = data.signatures.length <= 1;
  }
  if (noteEl) {
    if (data.signatures.length > 1) {
      noteEl.innerHTML = `<div class="sd-compat-note is-warn">Se detectan ${data.signatures.length} rúbricas/escalas distintas. Se filtran por separado para no mezclar evaluaciones incompatibles.</div>`;
    } else if (data.activeSigInfo) {
      noteEl.innerHTML = `<div class="sd-compat-note">Escala activa: ${data.activeSigInfo.levelsCount} niveles · ${data.groupCompatEvs.length} registro(s).</div>`;
    } else {
      noteEl.innerHTML = '';
    }
  }
}

// ============================================================================
// RENDERIZADO: VISTA 3 · ANALÍTICA DE AULA
// ============================================================================
function renderAnalyticsView() {
  const activeCourse = getActiveCourse();
  const data = getAnalyticsFilteredData();

  const emptyEl = $('analytics-empty');
  const contentEl = $('analytics-content');
  if (emptyEl) emptyEl.classList.toggle('hidden', data.allCourseEvs.length > 0);
  if (contentEl) contentEl.classList.toggle('hidden', data.allCourseEvs.length === 0);
  $('analytics-empty-title').textContent = `Todavía no hay datos analíticos en ${activeCourse.name}`;

  if (!data.allCourseEvs.length) {
    destroyChart('classDist');
    destroyChart('classCriteria');
    destroyChart('classProgression');
    destroyChart('criteriaProgression');
    return;
  }

  populateAnalyticsFilters(data);

  const theme = getChartTheme();
  const analytics = computeClassAnalytics(data.focusEvs);
  const groupSessions = buildSessionBuckets(data.groupCompatEvs);
  const sessionTrendValues = groupSessions.map((sess) => {
    const src = data.selectedStudent === 'all'
      ? sess.evs
      : sess.evs.filter((e) => e.studentName === data.selectedStudent);
    return meanOrNull(src.map((e) => e.totalGrade), 2);
  });
  const trend = computeTrend(sessionTrendValues, { unit: 'pts', decimals: 1 });

  const knownRoster = getAllKnownCodesForCourse(activeCourse);
  const totalCodes = new Set([...knownRoster, ...data.groupCompatEvs.map((e) => e.studentName)]).size;
  const evalCodesCount = new Set(data.groupCompatEvs.map((e) => e.studentName)).size;
  const evalPct = totalCodes ? Math.round((evalCodesCount / totalCodes) * 100) : 0;
  const pendingCodes = Math.max(0, totalCodes - evalCodesCount);

  const band = getOfficialBandCode(analytics.avg);
  renderKpiStrip($('analytics-kpi-strip'), [
    {
      label: data.selectedStudent === 'all' ? 'Media del grupo' : `Media · ${data.selectedStudent}`,
      value: isValidScore(analytics.avg) ? formatDecimal(analytics.avg, 2) : '—',
      badge: band !== '—' ? band : null,
      badgeType: !isValidScore(analytics.avg) ? 'muted' : (analytics.avg >= 7 ? 'up' : (analytics.avg >= 5 ? 'flat' : 'down')),
      sub: isValidScore(analytics.passRate) ? `${Math.round(analytics.passRate)}% aprobado (≥5,0)` : 'Sin notas válidas'
    },
    {
      label: 'Alumnado evaluado',
      value: `${evalPct}%`,
      sub: `${evalCodesCount} de ${totalCodes} códigos`
    },
    {
      label: 'Tendencia',
      value: trend.text,
      badge: trend.status === 'insufficient' ? '≥2 fechas' : null,
      badgeType: trend.status === 'up' ? 'up' : (trend.status === 'down' ? 'down' : (trend.status === 'flat' ? 'flat' : 'muted')),
      sub: trend.subtext,
      valueColor: trend.status === 'up' ? theme.secondary : (trend.status === 'down' ? theme.bandColors.IN : undefined)
    },
    {
      label: 'Registros / pendientes',
      value: `${data.focusEvs.length}`,
      sub: `${pendingCodes} código(s) sin evaluar en este filtro`
    }
  ]);

  $('kpi-class-strong').textContent = analytics.strongest ? analytics.strongest.fullName : '—';
  $('kpi-class-strong-avg').textContent = analytics.strongest ? `Media: ${formatDecimal(analytics.strongest.media, 2)} / 10 (n=${analytics.strongest.count})` : '—';
  $('kpi-class-weak').textContent = analytics.weakest ? analytics.weakest.fullName : '—';
  $('kpi-class-weak-avg').textContent = analytics.weakest ? `Media: ${formatDecimal(analytics.weakest.media, 2)} / 10 (n=${analytics.weakest.count})` : '—';

  const progDesc = $('analytics-prog-desc');
  if (progDesc) {
    progDesc.textContent = data.selectedStudent === 'all'
      ? 'Media global del grupo por dictado (línea por delante de barras de referencia).'
      : `Evolución de ${data.selectedStudent} frente a la media del grupo (línea discontinua).`;
  }

  renderAnalyticsCharts(analytics, data, groupSessions);
}

function renderAnalyticsCharts(analyticsInput, dataInput, sessionsInput) {
  if (typeof window.Chart === 'undefined') return;
  const data = dataInput || getAnalyticsFilteredData();
  const analytics = analyticsInput || computeClassAnalytics(data.focusEvs);
  const groupSessions = sessionsInput || buildSessionBuckets(data.groupCompatEvs);
  const theme = getChartTheme();

  // Gráfica 1: Progresión temporal nota global
  const progCanvas = $('chart-class-progression');
  const progEmpty = $('empty-class-progression');
  if (progCanvas) {
    destroyChart('classProgression');
    const labels = groupSessions.map((s) => s.shortLabel);
    const groupMeans = groupSessions.map((s) => meanOrNull(s.evs.map((e) => e.totalGrade), 2));
    const studentMeans = data.selectedStudent !== 'all'
      ? groupSessions.map((s) => meanOrNull(s.evs.filter((e) => e.studentName === data.selectedStudent).map((e) => e.totalGrade), 2))
      : null;
    const validCount = (studentMeans || groupMeans).filter(isValidScore).length;

    if (groupSessions.length < 2 || validCount < 2) {
      setChartEmptyState(progCanvas, progEmpty, {
        title: 'Se necesitan al menos 2 evaluaciones para trazar la tendencia',
        text: 'Guarda dictados en al menos dos fechas o sesiones compatibles con la rúbrica activa.'
      });
    } else {
      setChartEmptyState(progCanvas, progEmpty, null);
      const datasets = data.selectedStudent !== 'all'
        ? [
            createLineDataset({ label: data.selectedStudent, data: studentMeans, color: theme.primary, order: CHART_LAYERS.LINE_PRIMARY }),
            createRefLineDataset({ label: 'Media del grupo', data: groupMeans, color: theme.ref, order: CHART_LAYERS.LINE_REFERENCE })
          ]
        : [
            createBarDataset({
              label: 'Nota media (barra)',
              data: groupMeans,
              backgroundColor: theme.primarySoft,
              borderColor: theme.primary,
              borderWidth: 1,
              maxBarThickness: 32,
              order: CHART_LAYERS.BAR_PRIMARY
            }),
            createLineDataset({ label: 'Tendencia media del grupo', data: groupMeans, color: theme.primary, order: CHART_LAYERS.LINE_PRIMARY })
          ];

      charts.classProgression = new window.Chart(progCanvas, {
        type: 'bar',
        data: { labels, datasets },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          scales: {
            x: { grid: { display: false }, ticks: { color: theme.tick, font: { size: 10.5 } } },
            y: { min: 0, max: 10, ticks: { stepSize: 2, color: theme.tick }, grid: { color: theme.grid } }
          },
          plugins: {
            sdReference: { lines: [{ axis: 'y', value: 5, color: theme.threshold, label: 'SU (5,0)' }] },
            tooltip: {
              callbacks: {
                title: (items) => {
                  const s = groupSessions[items[0].dataIndex];
                  return s ? `${s.title} (${formatShortDate(s.dateMs)}) · n=${s.evs.length}` : '';
                },
                label: (ctx) => {
                  if (ctx.dataset.type === 'bar' && data.selectedStudent === 'all') return null;
                  const v = ctx.parsed.y;
                  return isValidScore(v) ? `${ctx.dataset.label}: ${formatDecimal(v, 2)} / 10 (${getOfficialBandCode(v)})` : `${ctx.dataset.label}: Sin dato`;
                }
              }
            }
          }
        })
      });
    }
  }

  // Gráfica 2: Evolución por criterio
  const critProgCanvas = $('chart-criteria-progression');
  const critProgEmpty = $('empty-criteria-progression');
  if (critProgCanvas) {
    destroyChart('criteriaProgression');
    const sigCrits = (data.activeSigInfo && data.activeSigInfo.criteria) || ((ui.rubric && ui.rubric.criteria) || []);
    const labels = groupSessions.map((s) => s.shortLabel);
    const series = sigCrits.map((c, idx) => {
      const vals = groupSessions.map((s) => {
        const src = data.selectedStudent === 'all' ? s.evs : s.evs.filter((e) => e.studentName === data.selectedStudent);
        const normVals = src.map((ev) => {
          const lvls = (ev.rubricSnapshot && ev.rubricSnapshot.levelLabels && ev.rubricSnapshot.levelLabels.length) || 5;
          const raw = ev.scores && ev.scores[c.id];
          return (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) ? (raw / lvls) * 10 : null;
        }).filter(isValidScore);
        return meanOrNull(normVals, 2);
      });
      return createLineDataset({
        label: c.name.length > 18 ? `${c.name.slice(0, 17)}…` : c.name,
        data: vals,
        color: theme.categoryPalette[idx % theme.categoryPalette.length],
        pointRadius: 3.5,
        order: CHART_LAYERS.LINE_PRIMARY
      });
    }).filter((ds) => ds.data.some(isValidScore));

    if (groupSessions.length < 2 || !series.length) {
      setChartEmptyState(critProgCanvas, critProgEmpty, {
        title: 'Se necesitan al menos 2 sesiones',
        text: 'Cuando existan ≥2 fechas compatibles, aquí verás la evolución por cada criterio.'
      });
    } else {
      setChartEmptyState(critProgCanvas, critProgEmpty, null);
      charts.criteriaProgression = new window.Chart(critProgCanvas, {
        type: 'line',
        data: { labels, datasets: series },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          scales: {
            x: { grid: { display: false }, ticks: { color: theme.tick, font: { size: 10 } } },
            y: { min: 0, max: 10, ticks: { stepSize: 2, color: theme.tick }, grid: { color: theme.grid } }
          },
          plugins: {
            sdReference: { lines: [{ axis: 'y', value: 5, color: theme.threshold }] },
            tooltip: {
              callbacks: {
                label: (ctx) => isValidScore(ctx.parsed.y)
                  ? `${ctx.dataset.label}: ${formatDecimal(ctx.parsed.y, 2)} / 10`
                  : `${ctx.dataset.label}: Sin dato`
              }
            }
          }
        })
      });
    }
  }

  // Gráfica 3: Distribución IN-SB
  const distCanvas = $('chart-class-dist');
  const distEmpty = $('empty-class-dist');
  if (distCanvas) {
    destroyChart('classDist');
    if (!analytics.validCount) {
      setChartEmptyState(distCanvas, distEmpty, 'No hay calificaciones válidas en este filtro.');
    } else {
      setChartEmptyState(distCanvas, distEmpty, null);
      charts.classDist = new window.Chart(distCanvas, {
        type: 'bar',
        data: {
          labels: analytics.distribution.map((d) => d.code),
          datasets: [createBarDataset({
            label: 'Dictados',
            data: analytics.distribution.map((d) => d.count),
            backgroundColor: analytics.distribution.map((d) => d.fill),
            borderRadius: 8,
            maxBarThickness: 42,
            order: CHART_LAYERS.BAR_PRIMARY
          })]
        },
        options: baseChartOptions(theme, {
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                title: (items) => analytics.distribution[items[0].dataIndex].label,
                label: (ctx) => {
                  const n = Number(ctx.parsed.y) || 0;
                  const pct = analytics.validCount ? Math.round((n / analytics.validCount) * 100) : 0;
                  return `${n} dictados (${pct}%)`;
                }
              }
            }
          },
          scales: {
            x: { grid: { display: false }, ticks: { color: theme.tick, font: { size: 12, weight: 'bold' } } },
            y: { beginAtZero: true, ticks: { precision: 0, color: theme.tick, font: { size: 11 } }, grid: { color: theme.grid } }
          }
        })
      });
    }
  }

  // Gráfica 4: Media por criterio horizontal
  const critCanvas = $('chart-class-criteria');
  const critEmpty = $('empty-class-criteria');
  if (critCanvas) {
    destroyChart('classCriteria');
    if (!analytics.criteriaAvg.length) {
      setChartEmptyState(critCanvas, critEmpty, 'Sin puntuaciones por criterio en este filtro.');
    } else {
      setChartEmptyState(critCanvas, critEmpty, null);
      charts.classCriteria = new window.Chart(critCanvas, {
        type: 'bar',
        data: {
          labels: analytics.criteriaAvg.map((c) => c.name),
          datasets: [createBarDataset({
            label: 'Media / 10',
            data: analytics.criteriaAvg.map((c) => c.media),
            backgroundColor: theme.escrita,
            borderRadius: 8,
            maxBarThickness: 22,
            order: CHART_LAYERS.BAR_PRIMARY
          })]
        },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          indexAxis: 'y',
          plugins: {
            legend: { display: false },
            sdReference: { lines: [{ axis: 'x', value: 5, color: theme.threshold, label: 'SU' }] },
            tooltip: {
              callbacks: {
                title: (items) => analytics.criteriaAvg[items[0].dataIndex].fullName,
                label: (ctx) => {
                  const row = analytics.criteriaAvg[ctx.dataIndex];
                  return `${formatDecimal(ctx.parsed.x, 2)} / 10 (n=${row.count})`;
                }
              }
            }
          },
          scales: {
            x: { min: 0, max: 10, ticks: { color: theme.tick, font: { size: 11 } }, grid: { color: theme.grid } },
            y: { ticks: { color: theme.text, font: { size: 11 } }, grid: { display: false } }
          }
        })
      });
    }
  }
}

// ============================================================================
// RENDERIZADO: VISTA 4 · DISEÑADOR Y PLANTILLAS
// ============================================================================
function updateDesignerWeightUI() {
  const totalWeight = getTotalWeight(ui.rubric);
  const badge = $('designer-weight-badge');
  const balBtn = $('btn-designer-balance');
  if (badge) {
    badge.textContent = `Suma total: ${totalWeight}%`;
    badge.className = totalWeight === 100
      ? 'text-xs font-bold px-3 py-1 rounded-full border bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
      : 'text-xs font-bold px-3 py-1 rounded-full border bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/30';
  }
  if (balBtn) balBtn.classList.toggle('hidden', totalWeight === 100);
}

function renderDesignerView() {
  const activeCourse = getActiveCourse();
  const rubric = ui.rubric || activeCourse.rubric;
  const numLevels = (rubric.levelLabels && rubric.levelLabels.length) || 5;

  $('designer-heading').textContent = `Diseñador de Rúbrica · ${activeCourse.name}`;
  $('designer-reset-label').textContent = `Base ${activeCourse.cycle}`;
  $('designer-title-input').value = rubric.title || '';
  $('designer-subtitle-input').value = rubric.subtitle || '';
  $('designer-num-levels').textContent = String(numLevels);
  $('designer-levels-heading').textContent = `Nombres de los ${numLevels} Indicadores de Logro`;

  updateDesignerWeightUI();

  // Etiquetas de niveles
  const labelsEl = $('designer-level-labels');
  if (labelsEl) {
    labelsEl.innerHTML = rubric.levelLabels.map((lbl, idx) => `
      <div class="space-y-1">
        <span class="text-[10px] font-bold uppercase text-slate-400 dark:text-zinc-500">Nivel ${idx + 1}</span>
        <input type="text" data-level-label-idx="${idx}" value="${escapeHtml(lbl)}" class="w-full px-3 py-1.5 rounded-lg border text-xs font-semibold bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15" />
      </div>
    `).join('');
  }

  // Matriz clásica editable de criterios (estilo Cuadernos)
  const critList = $('designer-criteria-list');
  if (critList) {
    critList.innerHTML = renderRubricEditorMatrix({
      rubric,
      headerLabelAttr: 'data-des-lbl',
      getCritNameAttrs: (crit) => `data-crit-field="name" data-crit-id="${escapeHtml(crit.id)}"`,
      getCritWeightAttrs: (crit) => `data-crit-field="weight" data-crit-id="${escapeHtml(crit.id)}"`,
      getCritRefAttrs: (crit) => `data-crit-field="curriculumRef" data-crit-id="${escapeHtml(crit.id)}"`,
      getDescAttrs: (crit, _cIdx, lIdx) => `data-crit-desc="${escapeHtml(crit.id)}" data-level-idx="${lIdx}"`,
      getRemoveButtonHtml: (crit) => `
        <button type="button" data-remove-crit="${escapeHtml(crit.id)}" title="Eliminar criterio" class="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
        </button>
      `
    });
  }

  renderTemplatesList();
}

function renderTemplatesList() {
  $('designer-templates-count').textContent = String(state.templates.length);
  const el = $('designer-templates-list');
  if (!el) return;
  if (!state.templates.length) {
    el.innerHTML = '';
    return;
  }
  el.innerHTML = state.templates.map((tpl) => `
    <div class="p-3.5 rounded-xl border bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200/70 dark:border-zinc-800 flex items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="text-sm font-bold truncate">${escapeHtml(tpl.name)}</div>
        <div class="text-xs text-slate-500 dark:text-zinc-400">
          ${tpl.cycle ? `${escapeHtml(tpl.cycle)} · ` : ''}${tpl.rubric.criteria.length} criterios · ${tpl.rubric.levelLabels.length} niveles
        </div>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button type="button" data-load-tpl="${escapeHtml(tpl.id)}" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white">Cargar</button>
        <button type="button" data-delete-tpl="${escapeHtml(tpl.id)}" class="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg" title="Eliminar plantilla">
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
        </button>
      </div>
    </div>
  `).join('');
}

function persistRubricToActiveCourse(nextRubric, opts = {}) {
  const pushUndo = opts.pushUndo !== false;
  if (pushUndo && ui.rubric) {
    ui.previousRubric = deepClone(ui.rubric);
  }
  ui.rubric = deepClone(nextRubric);
  const active = getActiveCourse();
  const idx = state.courses.findIndex((c) => c.id === active.id);
  if (idx !== -1) {
    state.courses[idx] = { ...state.courses[idx], rubric: deepClone(nextRubric), updatedAt: Date.now() };
  }
  saveState({ touchUpdatedAt: true, syncCloud: true });
}

function scheduleDesignerSave() {
  clearTimeout(designerSaveTimer);
  designerSaveTimer = setTimeout(() => {
    const active = getActiveCourse();
    const idx = state.courses.findIndex((c) => c.id === active.id);
    if (idx !== -1 && ui.rubric) {
      state.courses[idx] = { ...state.courses[idx], rubric: deepClone(ui.rubric), updatedAt: Date.now() };
      saveState({ touchUpdatedAt: true, syncCloud: true });
    }
  }, 450);
}

// ============================================================================
// RENDERIZADO: MODAL EVOLUCIÓN DEL ALUMNO
// ============================================================================
function getCompatibleEvolutionHistory(studentName) {
  const all = getStudentHistory(studentName);
  if (!all.length) return { history: [], activeSig: '', excludedCount: 0, groupCompat: [] };
  const latestSig = getDictadoRubricSignature(all[all.length - 1]).sig;
  const history = all.filter((ev) => getDictadoRubricSignature(ev).sig === latestSig);
  const groupCompat = getCourseEvaluations().filter((ev) => getDictadoRubricSignature(ev).sig === latestSig);
  return { history, activeSig: latestSig, excludedCount: all.length - history.length, groupCompat };
}

function openEvolutionModal(studentName) {
  ui.compareStudent = studentName;
  const activeCourse = getActiveCourse();
  const { history, excludedCount } = getCompatibleEvolutionHistory(studentName);
  const isDark = Boolean(state.config.darkMode);

  $('evo-avatar').textContent = getInitials(studentName);
  $('evo-title').textContent = `Evolución de ${studentName}`;
  $('evo-subtitle').textContent = `${activeCourse.name} · ${activeCourse.cycle} · Decreto 61/2022`;

  const compatEl = $('evo-compat-note');
  if (compatEl) {
    if (excludedCount > 0) {
      compatEl.className = 'sd-compat-note is-warn';
      compatEl.textContent = `Se excluyen ${excludedCount} dictado(s) con rúbrica/escala anterior para comparar solo evaluaciones homogéneas.`;
    } else {
      compatEl.className = 'hidden';
      compatEl.textContent = '';
    }
  }

  const grades = history.map((e) => e.totalGrade).filter(isValidScore);
  if (grades.length > 0) {
    const avg = meanOrNull(grades, 2);
    const latest = grades[grades.length - 1];
    const best = Math.max(...grades);
    const trend = computeTrend(grades, { unit: 'pts', decimals: 1 });
    const avgOff = getOfficialGrade(avg);

    $('evo-kpi-avg').textContent = formatDecimal(avg, 2);
    const badge = $('evo-kpi-avg-badge');
    badge.textContent = `${avgOff.label} (${avgOff.code})`;
    badge.className = `inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${isDark ? avgOff.badgeDark : avgOff.badgeLight}`;
    $('evo-kpi-last').textContent = formatDecimal(latest, 2);
    $('evo-kpi-last-title').textContent = history[history.length - 1].taskTitle;
    $('evo-kpi-best').textContent = formatDecimal(best, 2);

    const diffEl = $('evo-kpi-diff');
    diffEl.textContent = trend.text;
    diffEl.className = `text-2xl font-black mt-0.5 tabular-nums ${trend.status === 'up' ? 'text-emerald-500' : trend.status === 'down' ? 'text-rose-500' : ''}`;
    const subEl = $('evo-kpi-diff-sub');
    if (subEl) subEl.textContent = trend.status === 'insufficient' ? 'Se necesitan ≥2 dictados' : 'Vs. dictado anterior';
  } else {
    $('evo-kpi-avg').textContent = '—';
    $('evo-kpi-last').textContent = '—';
    $('evo-kpi-best').textContent = '—';
    $('evo-kpi-diff').textContent = '—';
    $('evo-kpi-last-title').textContent = 'Sin datos';
  }

  const scopedKey = `${activeCourse.id}__${sanitizeDocId(studentName)}`;
  const legacyKey = sanitizeDocId(studentName);
  $('evo-comment-input').value =
    (state.studentReports[scopedKey] && state.studentReports[scopedKey].comment) ||
    (state.studentReports[legacyKey] && state.studentReports[legacyKey].comment) ||
    '';

  openModal('modal-evolution');
  renderEvolutionCharts();
}

function renderEvolutionCharts() {
  if (!ui.compareStudent || typeof window.Chart === 'undefined') return;
  const { history, groupCompat } = getCompatibleEvolutionHistory(ui.compareStudent);
  const theme = getChartTheme();

  // Evolución cronológica (alumno línea order 1, media grupo discontinua order 2, barras order 3)
  const timelineCanvas = $('chart-student-timeline');
  const timelineEmpty = $('empty-student-timeline');
  if (timelineCanvas) {
    destroyChart('studentTimeline');
    if (history.length < 2) {
      setChartEmptyState(timelineCanvas, timelineEmpty, {
        title: history.length === 0 ? 'Sin evaluaciones compatibles' : 'Se necesitan al menos 2 evaluaciones para trazar la tendencia',
        text: history.length === 0
          ? 'Registra un dictado para este código.'
          : `Solo hay 1 dictado (${formatDecimal(history[0].totalGrade, 2)}/10). Añade una segunda evaluación para ver la evolución.`
      });
    } else {
      setChartEmptyState(timelineCanvas, timelineEmpty, null);
      const labels = history.map((ev) => (ev.taskTitle.length > 14 ? `${ev.taskTitle.slice(0, 13)}…` : ev.taskTitle));
      const values = history.map((ev) => (isValidScore(ev.totalGrade) ? Number(ev.totalGrade.toFixed(2)) : null));
      const dates = history.map((ev) => formatShortDate(ev.date));
      const groupMeanAll = meanOrNull(groupCompat.map((e) => e.totalGrade), 2);
      const groupRefValues = history.map((ev) => {
        const dk = toDateKey(ev.date);
        const tk = String(ev.taskTitle || '').trim().toLowerCase();
        const sameSession = groupCompat.filter((g) => toDateKey(g.date) === dk && String(g.taskTitle || '').trim().toLowerCase() === tk);
        return sameSession.length >= 2 ? meanOrNull(sameSession.map((g) => g.totalGrade), 2) : groupMeanAll;
      });

      charts.studentTimeline = new window.Chart(timelineCanvas, {
        type: 'bar',
        data: {
          labels,
          datasets: [
            createBarDataset({
              label: 'Nota',
              data: values,
              backgroundColor: theme.primarySoft,
              borderColor: theme.primary,
              borderWidth: 1,
              maxBarThickness: 32,
              order: CHART_LAYERS.BAR_PRIMARY
            }),
            createRefLineDataset({
              label: 'Media del grupo',
              data: groupRefValues,
              color: theme.ref,
              order: CHART_LAYERS.LINE_REFERENCE
            }),
            createLineDataset({
              label: ui.compareStudent,
              data: values,
              color: theme.primary,
              order: CHART_LAYERS.LINE_PRIMARY
            })
          ]
        },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          plugins: {
            sdReference: { lines: [{ axis: 'y', value: 5, color: theme.threshold, label: 'SU' }] },
            tooltip: {
              callbacks: {
                title: (items) => {
                  const idx = items[0].dataIndex;
                  return `${history[idx].taskTitle} (${dates[idx]})`;
                },
                label: (ctx) => {
                  if (ctx.dataset.type === 'bar') return null;
                  const v = ctx.parsed.y;
                  return isValidScore(v) ? `${ctx.dataset.label}: ${formatDecimal(v, 2)} / 10` : `${ctx.dataset.label}: Sin dato`;
                }
              }
            }
          },
          scales: {
            x: { grid: { display: false }, ticks: { color: theme.tick, font: { size: 10.5 } } },
            y: { min: 0, max: 10, ticks: { stepSize: 2, color: theme.tick, font: { size: 11 } }, grid: { color: theme.grid } }
          }
        })
      });
    }
  }

  // Radar de criterios vs media del grupo
  const radarData = computeRadarData(history);
  const groupRadarMap = new Map(computeRadarData(groupCompat).map((r) => [r.fullName, r.media]));
  const radarWrap = $('evo-radar-wrap');
  const radarFallback = $('evo-radar-fallback');
  const radarCanvas = $('chart-student-radar');

  if (radarData.length >= 3 && radarCanvas) {
    radarWrap.classList.remove('hidden');
    radarFallback.classList.add('hidden');
    radarFallback.style.display = 'none';
    destroyChart('studentRadar');
    charts.studentRadar = new window.Chart(radarCanvas, {
      type: 'radar',
      data: {
        labels: radarData.map((r) => r.criterion),
        datasets: [
          {
            label: ui.compareStudent,
            data: radarData.map((r) => r.media),
            borderColor: theme.primary,
            backgroundColor: theme.primarySoft,
            borderWidth: 2.5,
            pointBackgroundColor: theme.primary,
            pointRadius: 3.5,
            order: CHART_LAYERS.LINE_PRIMARY
          },
          {
            label: 'Media del grupo',
            data: radarData.map((r) => groupRadarMap.get(r.fullName) ?? null),
            borderColor: theme.ref,
            backgroundColor: 'transparent',
            borderDash: [5, 4],
            borderWidth: 2,
            pointBackgroundColor: theme.surface,
            pointBorderColor: theme.ref,
            pointRadius: 3,
            order: CHART_LAYERS.LINE_REFERENCE
          }
        ]
      },
      options: baseChartOptions(theme, {
        interaction: { mode: 'index', intersect: false },
        plugins: {
          tooltip: {
            callbacks: {
              title: (items) => radarData[items[0].dataIndex].fullName,
              label: (ctx) => isValidScore(ctx.parsed.r) ? `${ctx.dataset.label}: ${formatDecimal(ctx.parsed.r, 2)} / 10` : `${ctx.dataset.label}: Sin dato`
            }
          }
        },
        scales: {
          r: {
            min: 0,
            max: 10,
            ticks: { stepSize: 2, display: false },
            grid: { color: theme.grid },
            angleLines: { color: theme.grid },
            pointLabels: { color: theme.text, font: { size: 10 } }
          }
        }
      })
    });
  } else {
    destroyChart('studentRadar');
    if (radarWrap) radarWrap.classList.add('hidden');
    if (radarFallback) {
      radarFallback.classList.remove('hidden');
      radarFallback.style.display = 'flex';
    }
  }
}

function renderActiveCharts() {
  if (ui.activeView === 'analytics') renderAnalyticsView();
  if (ui.compareStudent) renderEvolutionCharts();
}

// ============================================================================
// COPILOTO IA, MODELOS GEMINI Y MULTIMODAL (AbortController 60s + cancel)
// ============================================================================
function renderAiDrawer() {
  const activeCourse = getActiveCourse();
  $('ai-drawer-subtitle').textContent = `Google AI Studio · ${activeCourse.grade} (${activeCourse.cycle}) · Decreto 61/2022`;

  const isMod = ui.aiMode === 'modify_rubric';
  const modBtn = $('ai-mode-modify');
  const grdBtn = $('ai-mode-grade');
  const activeCls = 'py-2 px-3 rounded-lg text-xs font-bold transition-all bg-white dark:bg-zinc-800 text-indigo-700 dark:text-white shadow-sm';
  const idleCls = 'py-2 px-3 rounded-lg text-xs font-bold transition-all text-slate-500 dark:text-zinc-400';
  modBtn.className = isMod ? activeCls : idleCls;
  grdBtn.className = isMod ? idleCls : activeCls;

  $('ai-prompt-label').textContent = isMod ? 'Instrucciones para modificar la rúbrica' : 'Notas para evaluar el dictado';
  $('ai-prompt-input').placeholder = isMod
    ? 'Ej: "En el dictado U9 trabajamos la h intercalada y la coma. Añade un criterio de Vocabulario (10%), deja solo 4 indicadores de logro y reequilibra los pesos."'
    : 'Ej: "Adjunto la foto del dictado de EP3-01 y el texto original. Aplica medidas DUA (dislexia leve) y redacta un feedback positivo."';

  // Chips rápidos según ciclo
  const chipsContainer = $('ai-quick-chips');
  const prompts = AI_QUICK_PROMPTS_BY_CYCLE[activeCourse.cycle] || AI_QUICK_PROMPTS_BY_CYCLE['2º Ciclo'];
  if (isMod) {
    chipsContainer.innerHTML = prompts.map((chip, idx) => `
      <button type="button" data-ai-chip="${idx}" class="text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border transition-colors bg-white dark:bg-zinc-800/80 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700/80">+ ${escapeHtml(chip.label)}</button>
    `).join('');
  } else {
    chipsContainer.innerHTML = `
      <button type="button" data-ai-chip="grade_default" class="text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border transition-colors bg-white dark:bg-zinc-800/80 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700/80">+ Analizar dictado (${escapeHtml(activeCourse.grade)}) y redactar feedback</button>
    `;
  }

  // Archivos adjuntos
  const filesList = $('ai-files-list');
  filesList.innerHTML = ui.attachedFiles.map((f) => `
    <div class="flex items-center justify-between gap-2.5 p-2 rounded-xl border bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200/70 dark:border-zinc-800">
      <div class="flex items-center gap-2.5 min-w-0">
        ${f.previewUrl
          ? `<img src="${f.previewUrl}" alt="${escapeHtml(f.name)}" class="w-9 h-9 rounded-lg object-cover border border-slate-300 dark:border-zinc-700 shrink-0" />`
          : `<div class="w-9 h-9 rounded-lg bg-indigo-500/10 text-indigo-500 flex items-center justify-center shrink-0 text-[10px] font-bold">DOC</div>`}
        <div class="min-w-0">
          <p class="text-xs font-semibold truncate">${escapeHtml(f.name)}</p>
          <p class="text-[10px] text-slate-400 dark:text-zinc-500">${(f.size / 1024).toFixed(0)} KB</p>
        </div>
      </div>
      <button type="button" data-remove-file="${escapeHtml(f.id)}" class="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10" title="Quitar archivo">✕</button>
    </div>
  `).join('');

  // Botones de acción
  $('btn-ai-run').disabled = ui.aiLoading;
  $('btn-ai-run-label').textContent = ui.aiLoading
    ? 'Procesando...'
    : isMod ? 'Aplicar a la Rúbrica' : 'Evaluar Dictado';
  $('btn-ai-cancel').classList.toggle('hidden', !ui.aiLoading);

  const aiFooterUndo = $('ai-footer-undo');
  const aiFooterConfig = $('ai-footer-config');
  if (aiFooterUndo && aiFooterConfig) {
    aiFooterUndo.classList.toggle('hidden', !ui.previousRubric);
    aiFooterConfig.classList.toggle('hidden', Boolean(ui.previousRubric));
  }
}

function openAiDrawer(mode) {
  if (mode) ui.aiMode = mode;
  renderAiDrawer();
  const drawer = $('ai-drawer');
  drawer.classList.remove('hidden');
  drawer.classList.add('flex');
}

function closeAiDrawer() {
  const drawer = $('ai-drawer');
  drawer.classList.add('hidden');
  drawer.classList.remove('flex');
}

function readFileForGemini(file) {
  return new Promise((resolve, reject) => {
    const isText = file.type.startsWith('text/') || /\.(txt|md|csv|json)$/i.test(file.name);
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`No se pudo leer el archivo ${file.name}`));

    if (isText) {
      reader.onload = () => {
        resolve({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          mimeType: file.type || 'text/plain',
          size: file.size,
          kind: 'text',
          textContent: String(reader.result || '').slice(0, 25000)
        });
      };
      reader.readAsText(file);
    } else {
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        resolve({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          size: file.size,
          kind: file.type.startsWith('image/') ? 'image' : 'document',
          base64,
          previewUrl: file.type.startsWith('image/') ? dataUrl : null
        });
      };
      reader.readAsDataURL(file);
    }
  });
}

function buildMultimodalParts(promptText) {
  const parts = [{ text: promptText }];
  ui.attachedFiles.forEach((file) => {
    if (file.kind === 'text') {
      parts.push({ text: `\n--- CONTENIDO DEL ARCHIVO ADJUNTO (${file.name}) ---\n${file.textContent}\n--- FIN ARCHIVO ---` });
    } else if (file.base64) {
      parts.push({ text: `[Archivo adjunto: ${file.name}]` });
      parts.push({ inlineData: { mimeType: file.mimeType, data: file.base64 } });
    }
  });
  return parts;
}

async function callGeminiAPI({ apiKey, model, payload, externalController, timeoutMs = 60000 }) {
  const effectiveKey = String(apiKey || '').trim();
  if (!effectiveKey) {
    throw new Error('Falta tu API Key de Google AI Studio. Configúrala en el botón "Conectar API AI Studio".');
  }
  const effectiveModel = String(model || DEFAULT_AI_MODEL).trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(effectiveModel)}:generateContent?key=${encodeURIComponent(effectiveKey)}`;
  const delays = [1000, 2000, 4000];
  let lastError = null;

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    const controller = externalController || new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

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
      const text = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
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
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    clearTimeout(timer);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data && data.error && data.error.message) || `HTTP ${res.status}`);
    }

    const models = (Array.isArray(data.models) ? data.models : [])
      .filter((m) => {
        const name = String((m && m.name) || '');
        const methods = Array.isArray(m && m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        return /gemini/i.test(name) && methods.includes('generateContent');
      })
      .map((m) => {
        const id = String(m.name || '').replace(/^models\//, '').trim();
        const display = String(m.displayName || id).trim();
        return { id, display };
      })
      .filter((m) => Boolean(m.id));

    if (!models.length) {
      throw new Error('Google no devolvió modelos Gemini compatibles con generateContent.');
    }

    const rank = (id) => {
      if (id === 'gemini-3.8-flash') return 0;
      if (id === 'gemini-3.5-flash-lite') return 1;
      if (id === 'gemini-4-hydrogen') return 2;
      if (/flash/i.test(id)) return 3;
      if (/pro/i.test(id)) return 4;
      return 5;
    };
    models.sort((a, b) => {
      const ra = rank(a.id);
      const rb = rank(b.id);
      return ra !== rb ? ra - rb : a.id.localeCompare(b.id);
    });

    const select = $('cfg-gemini-model');
    if (select) {
      const prevValue = String(state.privateAi.model || select.value || DEFAULT_AI_MODEL).trim();
      const oldGroup = $('detected-models-group');
      if (oldGroup) oldGroup.remove();

      const group = document.createElement('optgroup');
      group.id = 'detected-models-group';
      group.label = 'Disponibles en tu API Key';
      models.forEach((m) => {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.display === m.id ? m.id : `${m.display} (${m.id})`;
        group.appendChild(opt);
      });
      select.appendChild(group);

      const chosen = models.some((m) => m.id === prevValue) ? prevValue : models[0].id;
      select.value = chosen;
      if (chosen !== prevValue) {
        state.privateAi.model = chosen;
        if (state.privateAi.apiKey) {
          lastRemotePrivateAi = { apiKey: state.privateAi.apiKey, model: chosen };
        }
        savePrivateAi({ syncCloud: true });
      }
    }

    if (hint) hint.textContent = `${models.length} modelo(s) detectado(s) para tu clave API.`;
    showToast(`${models.length} modelo(s) Gemini disponibles detectados.`);
  } catch (err) {
    clearTimeout(timer);
    const msg = err && err.name === 'AbortError'
      ? 'Tiempo de espera agotado (15 s) al consultar modelos.'
      : (err && err.message) || 'No se pudieron consultar los modelos.';
    if (hint) hint.textContent = `No se pudo detectar la lista: ${msg}`;
    showToast(`Error al detectar modelos: ${msg}`, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Detectar disponibles'; }
  }
}

async function runAiAssistant() {
  const promptText = ($('ai-prompt-input')?.value || '').trim();
  const errBox = $('ai-error-box');
  const resBox = $('ai-response-box');
  errBox.classList.add('hidden');
  resBox.classList.add('hidden');

  if (!promptText && ui.attachedFiles.length === 0) {
    errBox.textContent = 'Escribe una instrucción o adjunta al menos un archivo (foto del dictado, PDF o texto).';
    errBox.classList.remove('hidden');
    return;
  }

  const activeCourse = getActiveCourse();
  const rubric = ui.rubric || activeCourse.rubric;
  const numLevels = (rubric.levelLabels && rubric.levelLabels.length) || 5;
  const cycleContext = DECRETO_61_2022_BY_CYCLE[activeCourse.cycle] || DECRETO_61_2022_BY_CYCLE['2º Ciclo'];

  ui.aiLoading = true;
  ui.aiAbortController = new AbortController();
  renderAiDrawer();

  try {
    if (ui.aiMode === 'modify_rubric') {
      const systemPrompt = `Eres un experto asesor pedagógico en Educación Primaria de la Comunidad de Madrid.
Tu misión es adaptar y modificar la rúbrica interactiva del docente para el curso ${activeCourse.grade} (${activeCourse.cycle}) siguiendo sus instrucciones exactas y el marco legal vigente:
${cycleContext}

REGLAS ESTRICTAS:
1. Puedes añadir, eliminar, renombrar o ajustar criterios, sus pesos porcentuales y los indicadores de logro (niveles).
2. La suma de todos los "weight" (porcentajes enteros) DEBE ser exactamente 100.
3. Todos los criterios deben tener exactamente el mismo número de descriptores en "levels" que elementos tenga "levelLabels".
4. Incluye siempre en "curriculumRef" la referencia al Decreto 61/2022 para ${activeCourse.cycle} (incluyendo CE 9.1 cuando proceda en ortografía o puntuación).
5. Adapta el lenguaje y exigencia evolutiva para ser justo, inclusivo y adecuado a ${activeCourse.grade}. En criterios de caligrafía o presentación, usa formulaciones inclusivas ("acorde a sus posibilidades individuales") que no penalicen dificultades grafomotoras.
6. Conserva los "id" existentes (ej. ortografia, presentacion, autocorreccion, puntuacion, segmentacion, comprension) en los criterios que se mantengan o editen para no perder puntuaciones ya marcadas; asigna nuevos IDs únicamente a criterios nuevos.
7. Redacta cada descriptor siguiendo el estilo compacto y clásico de Cuadernos: frases breves, directas y escaneables en 1–2 segundos, centradas en evidencias observables claramente graduadas entre niveles (evita vaguedades como «bien», «regular», «algo» o «mucho»).
8. Devuelve estrictamente el JSON solicitado.`;

      const userText = `CURSO ACTIVO: ${activeCourse.name} (${activeCourse.grade} · ${activeCourse.cycle})
RÚBRICA ACTUAL (JSON):
${JSON.stringify(rubric, null, 2)}

INSTRUCCIÓN DEL DOCENTE:
${promptText || `Analiza los archivos adjuntos del dictado y adapta los criterios, pesos y descriptores de la rúbrica para evaluar específicamente lo trabajado en ${activeCourse.grade} según el Decreto 61/2022.`}`;

      const payload = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: buildMultimodalParts(userText) }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              explanation: { type: 'STRING' },
              rubric: {
                type: 'OBJECT',
                properties: {
                  title: { type: 'STRING' },
                  subtitle: { type: 'STRING' },
                  levelLabels: { type: 'ARRAY', items: { type: 'STRING' } },
                  criteria: {
                    type: 'ARRAY',
                    items: {
                      type: 'OBJECT',
                      properties: {
                        id: { type: 'STRING' },
                        name: { type: 'STRING' },
                        weight: { type: 'NUMBER' },
                        curriculumRef: { type: 'STRING' },
                        levels: { type: 'ARRAY', items: { type: 'STRING' } }
                      },
                      required: ['id', 'name', 'weight', 'curriculumRef', 'levels']
                    }
                  }
                },
                required: ['title', 'subtitle', 'levelLabels', 'criteria']
              }
            },
            required: ['explanation', 'rubric']
          }
        }
      };

      const rawJson = await callGeminiAPI({
        apiKey: state.privateAi.apiKey,
        model: state.privateAi.model,
        payload,
        externalController: ui.aiAbortController,
        timeoutMs: 60000
      });
      const parsed = JSON.parse(rawJson);
      if (!parsed || !parsed.rubric || !Array.isArray(parsed.rubric.criteria) || !parsed.rubric.criteria.length || !Array.isArray(parsed.rubric.levelLabels) || !parsed.rubric.levelLabels.length) {
        throw new Error('La respuesta de la IA no contiene una estructura de rúbrica válida.');
      }

      const targetLen = parsed.rubric.levelLabels.length;
      const sanitizedRubric = {
        title: parsed.rubric.title || rubric.title,
        subtitle: parsed.rubric.subtitle || rubric.subtitle,
        levelLabels: parsed.rubric.levelLabels,
        criteria: parsed.rubric.criteria.map((c, idx) => ({
          id: c.id || `crit_${Date.now()}_${idx}`,
          name: c.name || `Criterio ${idx + 1}`,
          weight: Number(c.weight) || 0,
          curriculumRef: c.curriculumRef || `Decreto 61/2022 · ${activeCourse.cycle}`,
          levels: Array.from({ length: targetLen }, (_, lIdx) => (c.levels && c.levels[lIdx]) || `Nivel ${lIdx + 1}`)
        }))
      };

      persistRubricToActiveCourse(sanitizedRubric);
      const validScores = {};
      sanitizedRubric.criteria.forEach((c) => {
        if (ui.scores[c.id]) validScores[c.id] = Math.min(ui.scores[c.id], targetLen);
      });
      ui.scores = validScores;

      resBox.textContent = parsed.explanation || 'Rúbrica actualizada correctamente.';
      resBox.classList.remove('hidden');
      $('ai-prompt-input').value = '';
      renderAll();
      showToast('Rúbrica adaptada con Gemini.');
    } else {
      const studentName = ($('eval-student-name')?.value || '').trim();
      const taskTitle = ($('eval-task-title')?.value || '').trim();
      const adaptation = $('eval-adaptation')?.value || 'Estándar';

      const systemPrompt = `Eres un maestro/a especialista en Lengua Castellana de ${activeCourse.grade} (${activeCourse.cycle}) en la Comunidad de Madrid.
Marco curricular:
${cycleContext}

Analiza los archivos adjuntos (foto del dictado realizado por el alumno, texto modelo u otras evidencias) y las notas del docente para:
1. Proponer el nivel de logro (del 1 al ${numLevels}) para CADA criterio de la rúbrica actual, siendo justo con la edad evolutiva de ${activeCourse.grade}.
2. Redactar un comentario pedagógico constructivo, motivador y preciso.
3. Respetar la equidad y el enfoque formativo del Decreto 61/2022 (Art. 14 y 19).`;

      const userText = `CURSO: ${activeCourse.name} (${activeCourse.grade} · ${activeCourse.cycle})
ALUMNO/A: ${studentName || 'No indicado'}
TAREA: ${taskTitle || 'Dictado'}
ADAPTACIÓN: ${adaptation}
RÚBRICA ACTUAL (${numLevels} niveles):
${JSON.stringify(rubric.criteria, null, 2)}

OBSERVACIONES DEL DOCENTE:
${promptText || 'Evalúa el dictado adjunto aplicando con justicia la rúbrica actual.'}`;

      const payload = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: buildMultimodalParts(userText) }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              suggestedTaskTitle: { type: 'STRING' },
              suggestedStudentName: { type: 'STRING' },
              evaluations: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    criterionId: { type: 'STRING' },
                    level: { type: 'INTEGER' },
                    reason: { type: 'STRING' }
                  },
                  required: ['criterionId', 'level', 'reason']
                }
              },
              pedagogicalComment: { type: 'STRING' },
              summaryForTeacher: { type: 'STRING' }
            },
            required: ['evaluations', 'pedagogicalComment', 'summaryForTeacher']
          }
        }
      };

      const rawJson = await callGeminiAPI({
        apiKey: state.privateAi.apiKey,
        model: state.privateAi.model,
        payload,
        externalController: ui.aiAbortController,
        timeoutMs: 60000
      });
      const parsed = JSON.parse(rawJson);

      (parsed.evaluations || []).forEach((item) => {
        if (rubric.criteria.some((c) => c.id === item.criterionId)) {
          ui.scores[item.criterionId] = Math.max(1, Math.min(numLevels, Number(item.level) || 1));
        }
      });
      if (parsed.pedagogicalComment) $('eval-teacher-comment').value = parsed.pedagogicalComment;
      if (!studentName && parsed.suggestedStudentName) $('eval-student-name').value = parsed.suggestedStudentName;
      if (!taskTitle && parsed.suggestedTaskTitle) $('eval-task-title').value = parsed.suggestedTaskTitle;

      ui.activeView = 'evaluate';
      resBox.textContent = `${parsed.summaryForTeacher}\n\nSe han pre-marcado los niveles en la rúbrica y redactado el borrador de feedback.`;
      resBox.classList.remove('hidden');
      renderAll();
      showToast('Pre-evaluación IA aplicada. Revísala antes de guardar.');
    }
  } catch (err) {
    errBox.textContent = `Error al consultar Google AI Studio: ${err.message}`;
    errBox.classList.remove('hidden');
  } finally {
    ui.aiLoading = false;
    ui.aiAbortController = null;
    renderAiDrawer();
  }
}

async function generateEvolutionAnalysis() {
  if (!ui.compareStudent || ui.evoAiLoading) return;
  const activeCourse = getActiveCourse();
  const history = getStudentHistory(ui.compareStudent);
  if (!history.length) return;

  const btn = $('btn-evo-ai');
  ui.evoAiLoading = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Analizando...'; }

  try {
    const fallbackCriteria = (ui.rubric && ui.rubric.criteria) || [];
    const historySummary = history.map((ev) => ({
      fecha: new Date(ev.date).toLocaleDateString('es-ES'),
      tarea: ev.taskTitle,
      notaSobre10: Number((ev.totalGrade || 0).toFixed(2)),
      calificacionOficial: getOfficialGrade(ev.totalGrade || 0).label,
      adaptacion: ev.adaptationType || 'Estándar',
      comentarioDocente: ev.teacherComment || 'Sin comentario',
      criterios: ((ev.rubricSnapshot && ev.rubricSnapshot.criteria) || fallbackCriteria).map((c) => ({
        criterio: c.name,
        nivelAlcanzado: `${(ev.scores && ev.scores[c.id]) || '-'}/${(ev.rubricSnapshot && ev.rubricSnapshot.levelLabels && ev.rubricSnapshot.levelLabels.length) || 5}`
      }))
    }));

    const cycleContext = DECRETO_61_2022_BY_CYCLE[activeCourse.cycle] || DECRETO_61_2022_BY_CYCLE['2º Ciclo'];
    const systemPrompt = `Eres un tutor/a de ${activeCourse.grade} (${activeCourse.cycle} de Educación Primaria) en la Comunidad de Madrid experto en evaluación formativa (Decreto 61/2022).
Marco curricular de referencia (ajusta estrictamente las fortalezas, aspectos a reforzar y propuestas a este ciclo):
${cycleContext}

Redacta un informe breve, claro y constructivo en español (apto para el cuaderno docente y tutorías con familias) sobre la evolución del alumnado en sus dictados.
Estructura en 4 bloques cortos con texto plano limpio:
1. RESUMEN DE LA EVOLUCIÓN.
2. FORTALEZAS CONSOLIDADAS.
3. ASPECTOS A REFORZAR.
4. PROPUESTAS PRÁCTICAS PARA AULA Y FAMILIA.`;

    const payload = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{
        role: 'user',
        parts: [{
          text: `Curso: ${activeCourse.name} (${activeCourse.grade} · ${activeCourse.cycle})\nAlumno/a: ${ui.compareStudent}\nHistorial cronológico:\n${JSON.stringify(historySummary, null, 2)}`
        }]
      }]
    };

    const text = await callGeminiAPI({
      apiKey: state.privateAi.apiKey,
      model: state.privateAi.model,
      payload,
      timeoutMs: 60000
    });
    const clean = text.trim();
    $('evo-comment-input').value = clean;
    saveStudentEvolutionComment(ui.compareStudent, clean);
    showToast('Informe evolutivo generado y guardado.');
  } catch (err) {
    showToast(`No se pudo generar el análisis IA: ${err.message}`, 'error');
  } finally {
    ui.evoAiLoading = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Redactar Análisis con IA'; }
  }
}

function saveStudentEvolutionComment(student, commentText) {
  const active = getActiveCourse();
  const key = `${active.id}__${sanitizeDocId(student)}`;
  state.studentReports[key] = {
    courseId: active.id,
    courseName: active.name,
    grade: active.grade,
    studentName: student,
    comment: commentText,
    updatedAt: Date.now()
  };
  saveState({ touchUpdatedAt: true, syncCloud: true });
}

// ============================================================================
// MODALES: AI SETTINGS, CLOUD/FIREBASE, AÑADIR CURSO
// ============================================================================
function syncAiSettingsFields() {
  const keyInput = $('cfg-api-key');
  const statusEl = $('ai-key-status');
  const modelSel = $('cfg-gemini-model');
  const syncChk = $('cfg-sync-ai-key');

  const apiKey = String(state.privateAi.apiKey || '').trim();
  if (keyInput && document.activeElement !== keyInput) keyInput.value = apiKey;
  if (statusEl) {
    statusEl.textContent = apiKey ? 'Clave privada activa' : 'Sin clave';
    statusEl.className = apiKey
      ? 'text-[11px] font-semibold text-emerald-700 dark:text-emerald-400'
      : 'text-[11px] font-semibold text-amber-700 dark:text-amber-400';
  }
  if (modelSel) {
    const m = state.privateAi.model || DEFAULT_AI_MODEL;
    if (!Array.from(modelSel.options).some((o) => o.value === m)) {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = m;
      modelSel.appendChild(opt);
    }
    modelSel.value = m;
  }
  if (syncChk) syncChk.checked = state.config.syncAiKey !== false;
}

function renderCloudModal() {
  const banner = $('cloud-status-banner');
  const controls = $('cloud-auth-controls');
  const cfgInput = $('firebase-config-input');
  if (!banner || !controls || !cfgInput) return;

  const cfg = cloudSync.getEffectiveConfig();
  const user = cloudSync.getUser();
  cfgInput.value = state.config.firebaseConfig ? JSON.stringify(state.config.firebaseConfig, null, 2) : '';
  controls.innerHTML = '';

  if (user) {
    banner.className = 'p-3 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed';
    banner.innerHTML = `<strong>Sincronización activa:</strong> conectado como <strong>${escapeHtml(user.email || user.uid)}</strong>. Los cambios se replican en tiempo real en <code>dictados_app/${escapeHtml(user.uid)}</code> con respaldo local inmediato.`;

    const btnSync = document.createElement('button');
    btnSync.type = 'button';
    btnSync.className = 'px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition';
    btnSync.textContent = 'Sincronizar ahora';
    btnSync.addEventListener('click', () => {
      cloudSync.pushNow().then(() => showToast('Nube actualizada.'));
    });

    const btnOut = document.createElement('button');
    btnOut.type = 'button';
    btnOut.className = 'px-3.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold transition';
    btnOut.textContent = 'Cerrar sesión';
    btnOut.addEventListener('click', async () => {
      await cloudSync.signOut();
      showToast('Sesión cerrada. Sigues trabajando en modo local aislado.', 'info');
    });
    controls.append(btnSync, btnOut);
  } else if (cfg) {
    banner.className = 'p-3 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 text-xs text-indigo-900 dark:text-indigo-200 leading-relaxed';
    banner.innerHTML = '<strong>Modo local aislado:</strong> todos tus datos se guardan solo en este dispositivo (<code>dictados_datos</code>) sin consultar ni escribir en la nube. Si eres el titular, inicia sesión con Google para sincronizar tus dispositivos.';

    const btnIn = document.createElement('button');
    btnIn.type = 'button';
    btnIn.className = 'px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition';
    btnIn.textContent = 'Iniciar sesión docente (Google)';
    btnIn.addEventListener('click', async () => {
      try {
        const res = await cloudSync.signInWithGoogle();
        if (!res.ok) {
          showToast('Añade primero una configuración de Firebase válida.', 'info');
          return;
        }
        showToast('Sesión docente iniciada.');
      } catch (err) {
        showToast(`No se pudo iniciar sesión: ${err.code || err.message}`, 'error');
      }
    });
    controls.appendChild(btnIn);
  } else {
    banner.className = 'p-3 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 text-xs text-indigo-900 dark:text-indigo-200 leading-relaxed';
    banner.innerHTML = '<strong>Modo local aislado activo:</strong> la app funciona sin nube guardando todo en <code>dictados_datos</code>. Pega abajo tu <code>firebaseConfig</code> si deseas sincronizar.';
  }
}

function renderAddCourseModal() {
  const active = getActiveCourse();
  const grid = $('new-course-cycles-grid');
  grid.innerHTML = ['1º Ciclo', '2º Ciclo', '3º Ciclo'].map((cycleLabel) => `
    <div class="p-3 rounded-xl border space-y-2 bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200/70 dark:border-zinc-800">
      <div class="text-[11px] font-bold uppercase text-indigo-600 dark:text-indigo-400">${cycleLabel}</div>
      <div class="grid grid-cols-2 gap-2">
        ${GRADE_CATALOG.filter((g) => g.cycle === cycleLabel).map((item) => {
          const sel = ui.newCourseGrade === item.grade;
          const cls = sel
            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
            : 'bg-white dark:bg-zinc-800/80 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700/80 hover:bg-slate-50';
          return `<button type="button" data-pick-grade="${item.grade}" class="py-2.5 rounded-xl text-sm font-bold border transition-all ${cls}">${item.grade}</button>`;
        }).join('')}
      </div>
    </div>
  `).join('');

  const info = GRADE_CATALOG.find((g) => g.grade === ui.newCourseGrade);
  if (info) {
    $('new-course-info').innerHTML = `<b>${escapeHtml(info.grade)} (${escapeHtml(info.cycle)} · ${escapeHtml(info.ageRange)}):</b> ${escapeHtml(info.focus)}`;
  }

  const cycle = getCycleForGrade(ui.newCourseGrade);
  $('course-src-cycle-title').textContent = `Oficial ${cycle}`;
  $('course-src-cycle-desc').textContent = `Criterios y descriptores adaptados por ley a ${ui.newCourseGrade}.`;
  $('course-src-clone-title').textContent = `Clonar rúbrica de ${active.name}`;

  const isCycle = ui.newCourseSource === 'cycle_default';
  $('btn-course-src-cycle').className = `p-3.5 rounded-xl border text-left transition-all ${
    isCycle ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400 dark:border-emerald-500/50' : 'bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200/70 dark:border-zinc-800'
  }`;
  $('btn-course-src-clone').className = `p-3.5 rounded-xl border text-left transition-all ${
    !isCycle ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-400 dark:border-indigo-500/50' : 'bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200/70 dark:border-zinc-800'
  }`;

  const suffix = ($('new-course-group')?.value || '').trim();
  $('btn-confirm-create-course').textContent = `+ Crear ${suffix ? `${ui.newCourseGrade} · ${suffix}` : ui.newCourseGrade}`;
}

// ============================================================================
// CRUD: CURSOS, EVALUACIONES Y PLANTILLAS
// ============================================================================
function selectCourse(courseId) {
  if (courseId === state.activeCourseId) {
    openMobileSidebar(false);
    return;
  }
  const target = state.courses.find((c) => c.id === courseId);
  if (!target) return;
  state.activeCourseId = courseId;
  ui.rubric = deepClone(target.rubric);
  ui.previousRubric = null;
  ui.compareStudent = null;
  clearEvaluationForm();
  saveState({ touchUpdatedAt: false, syncCloud: false });
  openMobileSidebar(false);
  renderAll();
}

function clearEvaluationForm() {
  ui.editingId = null;
  ui.scores = {};
  ui.attachedFiles = [];
  if ($('eval-student-name')) $('eval-student-name').value = '';
  if ($('eval-task-title')) $('eval-task-title').value = '';
  if ($('eval-adaptation')) $('eval-adaptation').value = 'Estándar';
  if ($('eval-teacher-comment')) $('eval-teacher-comment').value = '';
  if ($('ai-error-box')) $('ai-error-box').classList.add('hidden');
  if ($('ai-response-box')) $('ai-response-box').classList.add('hidden');
}

function saveEvaluation() {
  const activeCourse = getActiveCourse();
  const rubric = ui.rubric || activeCourse.rubric;
  const studentName = ($('eval-student-name').value || '').trim();
  const taskTitle = ($('eval-task-title').value || '').trim();
  const adaptationType = $('eval-adaptation').value || 'Estándar';
  const teacherComment = ($('eval-teacher-comment').value || '').trim();

  if (!studentName || !taskTitle || rubric.criteria.some((c) => !ui.scores[c.id])) {
    showToast('Completa alumno/a, título y marca todos los criterios.', 'error');
    return;
  }

  const totalGrade = calculateTotal(ui.scores, rubric);
  const existing = ui.editingId ? state.evaluations.find((e) => e.id === ui.editingId) : null;
  const evalObj = {
    id: ui.editingId || `eval_${Date.now()}`,
    courseId: activeCourse.id,
    courseName: activeCourse.name,
    grade: activeCourse.grade,
    cycle: activeCourse.cycle,
    studentName,
    taskTitle,
    adaptationType,
    scores: deepClone(ui.scores),
    totalGrade,
    officialGrade: getOfficialGrade(totalGrade).code,
    teacherComment,
    attachedFilesMeta: ui.attachedFiles.map((f) => ({ name: f.name, mimeType: f.mimeType })),
    rubricSnapshot: deepClone({
      title: rubric.title,
      levelLabels: rubric.levelLabels,
      criteria: rubric.criteria
    }),
    date: existing ? existing.date : Date.now(),
    updatedAt: Date.now()
  };

  state.evaluations = [evalObj, ...state.evaluations.filter((e) => e.id !== evalObj.id)]
    .sort((a, b) => (b.date || 0) - (a.date || 0));
  saveState({ touchUpdatedAt: true, syncCloud: true });

  showToast(ui.editingId ? 'Evaluación actualizada.' : 'Evaluación guardada correctamente.');
  clearEvaluationForm();
  renderAll();
}

function editEvaluation(id) {
  const ev = state.evaluations.find((e) => e.id === id);
  if (!ev) return;
  if (ev.rubricSnapshot && Array.isArray(ev.rubricSnapshot.criteria)) {
    ui.rubric = {
      title: ev.rubricSnapshot.title || getActiveCourse().rubric.title,
      subtitle: getActiveCourse().rubric.subtitle,
      levelLabels: deepClone(ev.rubricSnapshot.levelLabels || getActiveCourse().rubric.levelLabels),
      criteria: deepClone(ev.rubricSnapshot.criteria)
    };
  }
  ui.editingId = ev.id;
  ui.scores = deepClone(ev.scores || {});
  $('eval-student-name').value = ev.studentName || '';
  $('eval-task-title').value = ev.taskTitle || '';
  $('eval-adaptation').value = ev.adaptationType || 'Estándar';
  $('eval-teacher-comment').value = ev.teacherComment || '';
  ui.activeView = 'evaluate';
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(`Editando "${ev.taskTitle}" de ${ev.studentName}.`, 'info');
}

function autoBalanceWeights() {
  const rubric = deepClone(ui.rubric || getActiveCourse().rubric);
  if (!rubric.criteria.length) return;
  const sum = rubric.criteria.reduce((a, c) => a + (Number(c.weight) || 0), 0);
  if (sum <= 0) {
    const base = Math.floor(100 / rubric.criteria.length);
    rubric.criteria = rubric.criteria.map((c, idx) => ({
      ...c,
      weight: idx === 0 ? 100 - base * (rubric.criteria.length - 1) : base
    }));
  } else {
    let running = 0;
    rubric.criteria = rubric.criteria.map((c, idx) => {
      if (idx === rubric.criteria.length - 1) return { ...c, weight: Math.max(1, 100 - running) };
      const w = Math.max(1, Math.round(((Number(c.weight) || 0) / sum) * 100));
      running += w;
      return { ...c, weight: w };
    });
  }
  persistRubricToActiveCourse(rubric);
  renderAll();
  showToast('Pesos equilibrados al 100%.');
}

// ============================================================================
// EXPORTACIONES (EXCEL CSV, WORD .DOC, BACKUP JSON)
// ============================================================================
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportToCSV(exportAllCourses = false) {
  const activeCourse = getActiveCourse();
  const list = exportAllCourses ? state.evaluations : getCourseEvaluations();
  if (!list.length) return;

  const rubric = ui.rubric || activeCourse.rubric;
  const critCols = [];
  const seen = new Set();
  rubric.criteria.forEach((c) => {
    if (!seen.has(c.id)) {
      seen.add(c.id);
      critCols.push({ id: c.id, name: `${c.name} (${c.weight}%)` });
    }
  });

  const headers = [
    'Fecha', 'Curso / Aula', 'Ciclo (Decreto 61/2022)', 'Alumno/a', 'Tarea / Dictado', 'Atención / DUA',
    ...critCols.map((c) => c.name),
    'Nota (sobre 10)', 'Calificación Decreto 61/2022', 'Comentario Pedagógico'
  ];

  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  let csv = headers.map(esc).join(';') + '\n';

  list.forEach((ev) => {
    const off = getOfficialGrade(ev.totalGrade || 0);
    const maxLvl = (ev.rubricSnapshot && ev.rubricSnapshot.levelLabels && ev.rubricSnapshot.levelLabels.length) || 5;
    const row = [
      new Date(ev.date).toLocaleDateString('es-ES'),
      ev.courseName || activeCourse.name,
      ev.cycle || activeCourse.cycle,
      ev.studentName,
      ev.taskTitle,
      ev.adaptationType || 'Estándar',
      ...critCols.map((c) => (ev.scores && ev.scores[c.id] ? `${ev.scores[c.id]}/${maxLvl}` : '-')),
      (ev.totalGrade || 0).toFixed(2).replace('.', ','),
      `${off.code} - ${off.label}`,
      ev.teacherComment || ''
    ];
    csv += row.map(esc).join(';') + '\n';
  });

  const tag = exportAllCourses ? 'Toda_Primaria' : activeCourse.name.replace(/\s+/g, '_');
  downloadBlob(new Blob([new Uint8Array([0xef, 0xbb, 0xbf]), csv], { type: 'text/csv;charset=utf-8;' }), `Evaluaciones_Dictados_${tag}.csv`);
  showToast(`Excel descargado (${exportAllCourses ? 'todos los cursos' : activeCourse.name}).`);
}

function exportCurrentToWord() {
  const activeCourse = getActiveCourse();
  const rubric = ui.rubric || activeCourse.rubric;
  const studentName = ($('eval-student-name')?.value || '').trim();
  const taskTitle = ($('eval-task-title')?.value || '').trim();
  const adaptation = $('eval-adaptation')?.value || 'Estándar';
  const comment = ($('eval-teacher-comment')?.value || '').trim();
  const total = calculateTotal(ui.scores, rubric);
  const off = getOfficialGrade(total);
  const numLevels = (rubric.levelLabels && rubric.levelLabels.length) || 5;
  const weightSum = getTotalWeight(rubric) || 100;

  let html = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
    <head><meta charset='utf-8'><title>Rúbrica de Evaluación</title>
    <style>
      body { font-family: Calibri, Arial, sans-serif; color: #1e293b; }
      table { border-collapse: collapse; width: 100%; margin-top: 14px; }
      th, td { border: 1px solid #cbd5e1; padding: 7px; text-align: center; font-size: 11px; vertical-align: top; }
      th { background-color: #1e1b4b; color: #ffffff; }
      .crit { text-align: left; background-color: #eef2ff; font-weight: bold; }
      .ref { font-size: 9px; color: #4338ca; font-weight: normal; }
      .highlight { background-color: #dcfce7; font-weight: bold; border: 2px solid #16a34a; }
      .box { background: #f8fafc; border: 1px solid #cbd5e1; padding: 10px; margin-top: 14px; font-size: 12px; }
      h1 { color: #1e1b4b; margin-bottom: 4px; font-size: 20px; }
      .meta { font-size: 12px; color: #334155; margin-bottom: 6px; }
    </style></head><body>
    <h1>${escapeHtml(rubric.title)}</h1>
    <div class="meta"><b>Marco Curricular:</b> Decreto 61/2022 (Comunidad de Madrid · ${escapeHtml(activeCourse.cycle)} · ${escapeHtml(activeCourse.grade)}) &nbsp;|&nbsp; <b>Aula:</b> ${escapeHtml(activeCourse.name)}</div>
    <div class="meta"><b>Alumno/a:</b> ${escapeHtml(studentName || 'Sin especificar')} &nbsp;|&nbsp; <b>Tarea:</b> ${escapeHtml(taskTitle || 'Sin especificar')} &nbsp;|&nbsp; <b>Atención:</b> ${escapeHtml(adaptation)} &nbsp;|&nbsp; <b>Fecha:</b> ${new Date().toLocaleDateString('es-ES')}</div>
    <div class="meta"><b>Nota Total:</b> ${total.toFixed(2)} / 10 &nbsp;|&nbsp; <b>Calificación Oficial (Art. 22.2):</b> ${escapeHtml(off.label)} (${off.code})</div>
    <table><tr><th>Criterio y Decreto 61/2022</th>${rubric.levelLabels.map((l, i) => `<th>${escapeHtml(l)} (${i + 1})</th>`).join('')}<th>Nota</th></tr>`;

  rubric.criteria.forEach((crit) => {
    const sel = ui.scores[crit.id];
    const partial = sel ? ((sel / numLevels) * ((Number(crit.weight) || 0) / weightSum) * 10).toFixed(2) : '-';
    html += `<tr><td class="crit">${escapeHtml(crit.name)} (${Number(crit.weight) || 0}%)<br/><span class="ref">${escapeHtml(crit.curriculumRef || '')}</span></td>`;
    crit.levels.forEach((txt, idx) => {
      html += `<td class="${sel === idx + 1 ? 'highlight' : ''}">${escapeHtml(txt)}</td>`;
    });
    html += `<td><b>${partial}</b></td></tr>`;
  });

  html += '</table>';
  if (comment) {
    html += `<div class="box"><b>Feedback Pedagógico:</b><br/>${escapeHtml(comment).replace(/\n/g, '<br/>')}</div>`;
  }
  html += '</body></html>';

  const safeStu = (studentName || 'Plantilla').replace(/[^\w\-]+/g, '_');
  const safeTask = (taskTitle || 'Dictado').replace(/[^\w\-]+/g, '_');
  downloadBlob(new Blob([html], { type: 'application/msword' }), `Rubrica_${activeCourse.grade}_${safeStu}_${safeTask}.doc`);
  showToast('Rúbrica exportada a Word (.doc).');
}

function exportEvolutionReportToWord() {
  if (!ui.compareStudent) return;
  const activeCourse = getActiveCourse();
  const history = getStudentHistory(ui.compareStudent);
  if (!history.length) return;
  const radarData = computeRadarData(history);
  const avg = history.reduce((acc, ev) => acc + (ev.totalGrade || 0), 0) / history.length;
  const avgOff = getOfficialGrade(avg);
  const comment = ($('evo-comment-input')?.value || '').trim();

  const html = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
    <head><meta charset='utf-8'><title>Informe de Evolución</title>
    <style>
      body { font-family: Calibri, Arial, sans-serif; color: #1e293b; line-height: 1.45; }
      h1 { color: #1e1b4b; font-size: 20px; border-bottom: 2px solid #4f46e5; padding-bottom: 6px; }
      h2 { color: #312e81; font-size: 15px; margin-top: 18px; }
      table { border-collapse: collapse; width: 100%; margin-top: 10px; }
      th, td { border: 1px solid #cbd5e1; padding: 7px; font-size: 12px; text-align: left; }
      th { background-color: #eef2ff; color: #1e1b4b; }
      .box { background: #f8fafc; border: 1px solid #cbd5e1; padding: 12px; margin-top: 10px; font-size: 12px; }
    </style></head><body>
    <h1>Informe de Evolución en Dictados y Escritura</h1>
    <p><b>Alumno/a:</b> ${escapeHtml(ui.compareStudent)} &nbsp;|&nbsp; <b>Curso:</b> ${escapeHtml(activeCourse.name)} (${escapeHtml(activeCourse.grade)} · ${escapeHtml(activeCourse.cycle)} · Decreto 61/2022)</p>
    <p><b>Dictados evaluados:</b> ${history.length} &nbsp;|&nbsp; <b>Nota Media:</b> ${avg.toFixed(2)} / 10 (${escapeHtml(avgOff.label)} - ${avgOff.code})</p>
    <h2>1. Registro Cronológico</h2>
    <table><tr><th>Fecha</th><th>Tarea</th><th>Atención</th><th>Nota</th><th>Calificación</th><th>Comentario</th></tr>
    ${history.map((ev) => {
      const off = getOfficialGrade(ev.totalGrade || 0);
      return `<tr><td>${new Date(ev.date).toLocaleDateString('es-ES')}</td><td><b>${escapeHtml(ev.taskTitle)}</b></td><td>${escapeHtml(ev.adaptationType || 'Estándar')}</td><td><b>${(ev.totalGrade || 0).toFixed(2)}</b></td><td>${off.code} (${escapeHtml(off.label)})</td><td>${escapeHtml(ev.teacherComment || '-')}</td></tr>`;
    }).join('')}
    </table>
    <h2>2. Media por Criterios (sobre 10)</h2>
    <table><tr><th>Criterio</th><th>Media Alcanzada</th></tr>
    ${radarData.map((r) => `<tr><td>${escapeHtml(r.fullName)}</td><td><b>${r.media.toFixed(2)} / 10</b></td></tr>`).join('')}
    </table>
    <h2>3. Valoración Evolutiva y Recomendaciones</h2>
    <div class="box">${escapeHtml(comment || 'Sin comentario evolutivo registrado.').replace(/\n/g, '<br/>')}</div>
    </body></html>`;

  const safeStu = ui.compareStudent.replace(/[^\w\-]+/g, '_');
  downloadBlob(new Blob([html], { type: 'application/msword' }), `Informe_Evolucion_${activeCourse.grade}_${safeStu}.doc`);
  showToast(`Informe de ${ui.compareStudent} exportado a Word.`);
}

function exportBackupJson() {
  // Nunca incluir apiKey, model, _privateAi ni firebaseConfig en backups JSON
  const payload = {
    app: 'SuiteDocente · Dictados',
    slug: SLUG,
    exportedAt: new Date().toISOString(),
    ...buildDataPayload(),
    config: sanitizeConfigForSync(state.config)
  };
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `dictados_backup_${dateTag}.json`);
  showToast('Backup JSON descargado (sin claves privadas).');
}

// ============================================================================
// RENDERIZADO GLOBAL Y EVENTOS
// ============================================================================
function renderAll() {
  renderNavAndHeader();
  if (ui.activeView === 'evaluate') renderEvaluateView();
  else if (ui.activeView === 'students') renderStudentsView();
  else if (ui.activeView === 'analytics') renderAnalyticsView();
  else if (ui.activeView === 'designer') renderDesignerView();
}

function bindEvents() {
  // Sidebar móvil
  $('btn-open-sidebar').addEventListener('click', () => openMobileSidebar(true));
  $('btn-close-sidebar').addEventListener('click', () => openMobileSidebar(false));
  $('mobile-sidebar-overlay').addEventListener('click', () => openMobileSidebar(false));

  // Navegación
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-view');
      if (ui.activeView === 'designer' && target !== 'designer' && ui.rubric) {
        const active = getActiveCourse();
        const idx = state.courses.findIndex((c) => c.id === active.id);
        if (idx !== -1) {
          state.courses[idx] = { ...state.courses[idx], rubric: deepClone(ui.rubric), updatedAt: Date.now() };
          saveState({ touchUpdatedAt: true, syncCloud: true });
        }
      }
      ui.activeView = target;
      openMobileSidebar(false);
      renderAll();
    });
  });

  // Cursos (delegación en #courses-list)
  $('courses-list').addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-delete-course]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.getAttribute('data-delete-course');
      const target = state.courses.find((c) => c.id === id);
      if (!target) return;
      ui.courseToDelete = target;
      $('delete-course-msg').innerHTML = `¿Seguro que quieres eliminar <b>${escapeHtml(target.name)}</b> (${escapeHtml(target.cycle)}) y su rúbrica?`;
      const count = getCourseEvaluations(id).length;
      const wrap = $('delete-course-evals-wrap');
      wrap.classList.toggle('hidden', count === 0);
      wrap.classList.toggle('flex', count > 0);
      $('delete-course-evals-check').checked = true;
      $('delete-course-evals-label').innerHTML = `Eliminar también los <b>${count} dictados evaluados</b> de este curso.`;
      openModal('modal-delete-course');
      return;
    }
    const row = e.target.closest('[data-select-course]');
    if (row) selectCourse(row.getAttribute('data-select-course'));
  });

  // Abrir modal nuevo curso
  const openAddCourse = () => {
    ui.newCourseGrade = '1º EP';
    ui.newCourseSource = 'cycle_default';
    $('new-course-group').value = '';
    populateNewCourseCoreGroups();
    renderAddCourseModal();
    openModal('modal-add-course');
  };
  $('btn-add-course-top').addEventListener('click', openAddCourse);
  $('btn-add-course-bottom').addEventListener('click', openAddCourse);
  if ($('btn-sync-core')) $('btn-sync-core').addEventListener('click', openDictadosCoreSync);
  if ($('btn-sync-core-students')) $('btn-sync-core-students').addEventListener('click', openDictadosCoreSync);
  if ($('new-course-core-group')) {
    $('new-course-core-group').addEventListener('change', () => {
      const gid = $('new-course-core-group').value;
      if (!gid) return;
      const g = getActiveGroups(coreData || {}).find((x) => x.id === gid);
      if (!g) return;
      ui.newCourseGrade = extractGradeFromCoreGroup(g);
      $('new-course-group').value = g.name.replace(new RegExp(`^${ui.newCourseGrade}\\s*[·\\-]?\\s*`, 'i'), '').trim() || g.label || g.name;
      renderAddCourseModal();
    });
  }

  $('new-course-cycles-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-grade]');
    if (!btn) return;
    ui.newCourseGrade = btn.getAttribute('data-pick-grade');
    renderAddCourseModal();
  });
  $('new-course-group').addEventListener('input', renderAddCourseModal);
  $('btn-course-src-cycle').addEventListener('click', () => { ui.newCourseSource = 'cycle_default'; renderAddCourseModal(); });
  $('btn-course-src-clone').addEventListener('click', () => { ui.newCourseSource = 'clone_current'; renderAddCourseModal(); });
  $('btn-confirm-create-course').addEventListener('click', () => {
    const grade = ui.newCourseGrade;
    const cycle = getCycleForGrade(grade);
    const suffix = ($('new-course-group').value || '').trim();
    const displayName = suffix ? `${grade} · ${suffix}` : grade;
    const initialRubric = ui.newCourseSource === 'clone_current'
      ? {
          ...deepClone(ui.rubric || getActiveCourse().rubric),
          title: `Rúbrica de Dictado · ${displayName}`,
          subtitle: `Decreto 61/2022 · Comunidad de Madrid · ${cycle} (${grade})`
        }
      : buildRubricForCourse(grade, displayName);

    const coreGroupId = $('new-course-core-group')?.value || '';
    const rosterCodes = coreGroupId
      ? getStudentsByGroup(coreData, coreGroupId, { includeInactive: false }).map((cs) => cs.code)
      : [];
    const newCourse = { id: `course_${Date.now()}`, name: displayName, grade, cycle, rubric: initialRubric, rosterCodes, coreGroupId: coreGroupId || null, createdAt: Date.now() };
    state.courses.push(newCourse);
    state.activeCourseId = newCourse.id;
    ui.rubric = deepClone(initialRubric);
    ui.previousRubric = null;
    clearEvaluationForm();
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeModal('modal-add-course');
    openMobileSidebar(false);
    renderAll();
    showToast(`Curso "${displayName}" (${cycle}) creado.`);
  });

  // Confirmar eliminar curso
  $('btn-confirm-delete-course').addEventListener('click', () => {
    if (!ui.courseToDelete || state.courses.length <= 1) {
      closeModal('modal-delete-course');
      showToast('Debe existir al menos un curso activo.', 'error');
      return;
    }
    const targetId = ui.courseToDelete.id;
    const delEvals = $('delete-course-evals-check').checked;
    if (delEvals) {
      state.evaluations = state.evaluations.filter((ev) => (ev.courseId || state.courses[0].id) !== targetId);
    }
    const name = ui.courseToDelete.name;
    state.courses = state.courses.filter((c) => c.id !== targetId);
    if (state.activeCourseId === targetId) {
      state.activeCourseId = state.courses[0].id;
      ui.rubric = deepClone(state.courses[0].rubric);
      clearEvaluationForm();
    }
    ui.courseToDelete = null;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeModal('modal-delete-course');
    renderAll();
    showToast(`Curso "${name}" eliminado.`);
  });

  // Tema claro / oscuro
  $('btn-toggle-dark').addEventListener('click', () => {
    state.config.darkMode = !state.config.darkMode;
    applyTheme();
    saveState({ touchUpdatedAt: false, syncCloud: false });
    if (cloudSync.isConnected()) cloudSync.schedulePush();
    renderAll();
    renderActiveCharts();
  });

  // Deshacer cambio de rúbrica
  const doUndoRubric = () => {
    if (!ui.previousRubric) return;
    const prev = ui.previousRubric;
    ui.previousRubric = null;
    persistRubricToActiveCourse(prev, { pushUndo: false });
    renderAll();
    renderAiDrawer();
    showToast('Cambio de rúbrica deshecho.');
  };
  $('btn-undo-rubric').addEventListener('click', doUndoRubric);
  $('ai-footer-undo').addEventListener('click', doUndoRubric);

  // Vista Evaluar
  $('btn-eval-weight-warning').addEventListener('click', autoBalanceWeights);
  $('btn-eval-photo-ai').addEventListener('click', () => openAiDrawer('grade_student'));
  $('btn-eval-edit-criteria').addEventListener('click', () => { ui.activeView = 'designer'; renderAll(); });

  $('eval-student-name').addEventListener('input', () => {
    updateFloatingScoreBar();
    renderEvalSupportChips();
  });
  $('eval-task-title').addEventListener('input', updateFloatingScoreBar);
  $('eval-teacher-comment').addEventListener('input', updateFloatingScoreBar);

  $('evaluate-criteria-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-score-crit]');
    if (!btn) return;
    const critId = btn.getAttribute('data-score-crit');
    const level = Number(btn.getAttribute('data-score-level'));
    ui.scores[critId] = level;
    renderEvaluateView();
  });

  $('btn-eval-clear').addEventListener('click', () => { clearEvaluationForm(); renderEvaluateView(); });
  $('btn-export-word-current').addEventListener('click', exportCurrentToWord);
  $('btn-save-evaluation').addEventListener('click', saveEvaluation);

  // Vista Alumnado
  $('students-search').addEventListener('input', (e) => { ui.searchTerm = e.target.value; renderStudentsView(); });
  function openDictadosCutouts() {
    const activeCourse = getActiveCourse();
    const list = getCourseEvaluations();
    if (!list.length) {
      showToast('No hay evaluaciones en este curso para generar recortables.', 'info');
      return;
    }
    const items = list.map((ev) => {
      const off = getOfficialGrade(ev.totalGrade || 0);
      const snap = (ev.rubricSnapshot && Array.isArray(ev.rubricSnapshot.criteria) && ev.rubricSnapshot) || activeCourse.rubric;
      const maxLvl = (snap.levelLabels && snap.levelLabels.length) || 5;
      const criteriaItems = snap.criteria
        .map((c) => {
          const val = ev.scores && ev.scores[c.id];
          return val ? { name: c.name, level: val, maxLevel: maxLvl } : null;
        })
        .filter(Boolean);
      return {
        id: ev.id,
        studentName: ev.studentName,
        taskTitle: ev.taskTitle || '',
        modalityLabel: '',
        modalityKey: '',
        dateStr: new Date(ev.date).toLocaleDateString('es-ES'),
        timestamp: ev.date || 0,
        scoreText: `${(ev.totalGrade || 0).toFixed(2).replace('.', ',')}/10`,
        gradeCode: off.code,
        gradeLabel: off.label,
        comment: ev.teacherComment || '',
        criteriaItems,
        hasScore: true
      };
    });
    openCutoutModal({
      appTitle: 'Rúbricas de Dictados',
      courseName: activeCourse.name,
      subtitle: `${activeCourse.cycle} · Decreto 61/2022 (Comunidad de Madrid)`,
      filePrefix: 'recortables_dictados',
      supportsTaskFilter: true,
      supportsModality: false,
      items
    });
  }

  $('btn-export-cutouts').addEventListener('click', openDictadosCutouts);
  $('btn-export-csv-course').addEventListener('click', () => exportToCSV(false));
  $('btn-export-csv-all').addEventListener('click', () => exportToCSV(true));
  $('btn-export-json').addEventListener('click', exportBackupJson);
  $('input-import-json').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || (!Array.isArray(parsed.courses) && !Array.isArray(parsed.evaluations))) {
          throw new Error('Formato de backup JSON no válido.');
        }
        const norm = normalizeLoadedState(parsed);
        state.courses = norm.courses;
        state.activeCourseId = norm.activeCourseId;
        state.evaluations = norm.evaluations;
        state.templates = norm.templates;
        state.studentReports = norm.studentReports;
        if (parsed.config && typeof parsed.config.darkMode === 'boolean') {
          state.config.darkMode = parsed.config.darkMode;
          applyTheme();
        }
        ui.rubric = deepClone(getActiveCourse().rubric);
        clearEvaluationForm();
        saveState({ touchUpdatedAt: true, syncCloud: false });
        renderAll();

        if (cloudSync.isConnected()) {
          await cloudSync.pushNow();
          showToast('Backup JSON restaurado y sincronizado en la nube.');
        } else {
          showToast('Backup JSON restaurado correctamente.');
        }
      } catch (err) {
        showToast(`Error al importar JSON: ${err.message}`, 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  $('students-list').addEventListener('click', (e) => {
    const quickEvalBtn = e.target.closest('[data-quick-eval-code]');
    if (quickEvalBtn) {
      $('eval-student-name').value = quickEvalBtn.getAttribute('data-quick-eval-code');
      ui.activeView = 'evaluate';
      renderAll();
      return;
    }
    if (e.target.closest('[data-go-evaluate]')) { ui.activeView = 'evaluate'; renderAll(); return; }
    const evoBtn = e.target.closest('[data-open-evo]');
    if (evoBtn) { openEvolutionModal(evoBtn.getAttribute('data-open-evo')); return; }
    const editBtn = e.target.closest('[data-edit-eval]');
    if (editBtn) { editEvaluation(editBtn.getAttribute('data-edit-eval')); return; }
    const delBtn = e.target.closest('[data-delete-eval]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-delete-eval');
      const ev = state.evaluations.find((x) => x.id === id);
      if (!ev) return;
      ui.itemToDelete = ev;
      $('delete-eval-msg').innerHTML = `¿Seguro que quieres borrar la evaluación de <b>${escapeHtml(ev.studentName)}</b> para "${escapeHtml(ev.taskTitle)}"?`;
      openModal('modal-delete-eval');
    }
  });

  $('btn-confirm-delete-eval').addEventListener('click', () => {
    if (!ui.itemToDelete) return;
    const id = ui.itemToDelete.id;
    state.evaluations = state.evaluations.filter((e) => e.id !== id);
    if (ui.editingId === id) clearEvaluationForm();
    ui.itemToDelete = null;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeModal('modal-delete-eval');
    renderAll();
    showToast('Evaluación eliminada.');
  });

  // Modal Evolución
  $('btn-close-evo').addEventListener('click', () => { ui.compareStudent = null; closeModal('modal-evolution'); });
  $('btn-evo-word').addEventListener('click', exportEvolutionReportToWord);
  $('btn-evo-ai').addEventListener('click', generateEvolutionAnalysis);
  $('btn-evo-save-comment').addEventListener('click', () => {
    if (!ui.compareStudent) return;
    saveStudentEvolutionComment(ui.compareStudent, ($('evo-comment-input').value || '').trim());
    showToast('Comentario evolutivo guardado.');
  });

  // Vista Diseñador (sin re-renderizar todo en input para no perder foco)
  $('designer-title-input').addEventListener('input', (e) => { ui.rubric.title = e.target.value; scheduleDesignerSave(); });
  $('designer-subtitle-input').addEventListener('input', (e) => { ui.rubric.subtitle = e.target.value; scheduleDesignerSave(); });

  $('designer-level-labels').addEventListener('input', (e) => {
    const idxStr = e.target.getAttribute('data-level-label-idx');
    if (idxStr === null) return;
    const idx = Number(idxStr);
    const val = e.target.value;
    ui.rubric.levelLabels[idx] = val;
    document.querySelectorAll(`[data-des-lbl="${idx}"]`).forEach((span) => {
      span.textContent = `N${idx + 1} · ${val || `Nivel ${idx + 1}`}`;
    });
    scheduleDesignerSave();
  });

  $('designer-criteria-list').addEventListener('input', (e) => {
    const critId = e.target.getAttribute('data-crit-id');
    const field = e.target.getAttribute('data-crit-field');
    if (critId && field) {
      const crit = ui.rubric.criteria.find((c) => c.id === critId);
      if (crit) {
        crit[field] = field === 'weight' ? Number(e.target.value) : e.target.value;
        if (field === 'weight') updateDesignerWeightUI();
        scheduleDesignerSave();
      }
      return;
    }
    const descCritId = e.target.getAttribute('data-crit-desc');
    const lIdxStr = e.target.getAttribute('data-level-idx');
    if (descCritId && lIdxStr !== null) {
      const crit = ui.rubric.criteria.find((c) => c.id === descCritId);
      if (crit) {
        crit.levels[Number(lIdxStr)] = e.target.value;
        scheduleDesignerSave();
      }
    }
  });

  $('designer-criteria-list').addEventListener('click', (e) => {
    const remBtn = e.target.closest('[data-remove-crit]');
    if (!remBtn) return;
    if (ui.rubric.criteria.length <= 1) {
      showToast('La rúbrica debe tener al menos un criterio.', 'error');
      return;
    }
    const critId = remBtn.getAttribute('data-remove-crit');
    const next = deepClone(ui.rubric);
    next.criteria = next.criteria.filter((c) => c.id !== critId);
    delete ui.scores[critId];
    persistRubricToActiveCourse(next);
    renderAll();
  });

  $('btn-designer-add-crit').addEventListener('click', () => {
    const next = deepClone(ui.rubric);
    next.criteria.push({
      id: `crit_${Date.now()}`,
      name: 'Nuevo Criterio',
      weight: 10,
      curriculumRef: `CE 5.1 · Decreto 61/2022 (${getActiveCourse().cycle})`,
      levels: next.levelLabels.map((lbl, idx) => `Descriptor para nivel ${idx + 1} (${lbl}).`)
    });
    persistRubricToActiveCourse(next);
    renderAll();
    showToast('Criterio añadido. Ajusta los pesos al 100%.');
  });

  $('btn-designer-add-level').addEventListener('click', () => {
    if (ui.rubric.levelLabels.length >= 7) {
      showToast('Máximo 7 indicadores de logro recomendados.', 'error');
      return;
    }
    const next = deepClone(ui.rubric);
    const n = next.levelLabels.length + 1;
    next.levelLabels.push(`Nivel ${n}`);
    next.criteria.forEach((c) => c.levels.push(`Indicador de logro nivel ${n}.`));
    persistRubricToActiveCourse(next);
    renderAll();
    showToast(`Añadido indicador de logro (Nivel ${n}).`);
  });

  $('btn-designer-remove-level').addEventListener('click', () => {
    if (ui.rubric.levelLabels.length <= 3) {
      showToast('Se recomiendan al menos 3 indicadores de logro.', 'error');
      return;
    }
    const next = deepClone(ui.rubric);
    const newLen = next.levelLabels.length - 1;
    next.levelLabels = next.levelLabels.slice(0, newLen);
    next.criteria.forEach((c) => { c.levels = c.levels.slice(0, newLen); });
    Object.keys(ui.scores).forEach((k) => { ui.scores[k] = Math.min(ui.scores[k], newLen); });
    persistRubricToActiveCourse(next);
    renderAll();
    showToast(`Ahora la rúbrica tiene ${newLen} indicadores.`);
  });

  $('btn-designer-balance').addEventListener('click', autoBalanceWeights);
  $('btn-designer-reset-base').addEventListener('click', () => {
    const active = getActiveCourse();
    const official = buildRubricForCourse(active.grade, active.name);
    ui.scores = {};
    persistRubricToActiveCourse(official);
    renderAll();
    showToast(`Rúbrica restablecida al modelo oficial de ${active.cycle}.`);
  });
  $('btn-designer-save-return').addEventListener('click', () => {
    persistRubricToActiveCourse(ui.rubric, { pushUndo: false });
    ui.activeView = 'evaluate';
    renderAll();
    showToast('Cambios de la rúbrica guardados.');
  });

  // Plantillas
  $('btn-save-template').addEventListener('click', () => {
    const name = ($('designer-template-name').value || '').trim() || ui.rubric.title || 'Plantilla sin título';
    const active = getActiveCourse();
    state.templates.unshift({
      id: `tpl_${Date.now()}`,
      name,
      grade: active.grade,
      cycle: active.cycle,
      rubric: deepClone(ui.rubric),
      updatedAt: Date.now()
    });
    $('designer-template-name').value = '';
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderNavAndHeader();
    renderTemplatesList();
    showToast(`Plantilla "${name}" guardada.`);
  });
  $('designer-templates-list').addEventListener('click', (e) => {
    const loadBtn = e.target.closest('[data-load-tpl]');
    if (loadBtn) {
      const tpl = state.templates.find((t) => t.id === loadBtn.getAttribute('data-load-tpl'));
      if (!tpl) return;
      ui.scores = {};
      persistRubricToActiveCourse(tpl.rubric);
      renderAll();
      showToast(`Plantilla "${tpl.name}" cargada.`);
      return;
    }
    const delBtn = e.target.closest('[data-delete-tpl]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-delete-tpl');
      state.templates = state.templates.filter((t) => t.id !== id);
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderNavAndHeader();
      renderTemplatesList();
      showToast('Plantilla eliminada.');
    }
  });

  // Copiloto IA Drawer
  $('btn-open-ai-drawer').addEventListener('click', () => openAiDrawer());
  $('btn-close-ai-drawer').addEventListener('click', closeAiDrawer);
  $('ai-drawer-backdrop').addEventListener('click', closeAiDrawer);
  $('ai-mode-modify').addEventListener('click', () => { ui.aiMode = 'modify_rubric'; $('ai-error-box').classList.add('hidden'); renderAiDrawer(); });
  $('ai-mode-grade').addEventListener('click', () => { ui.aiMode = 'grade_student'; $('ai-error-box').classList.add('hidden'); renderAiDrawer(); });
  $('ai-footer-config').addEventListener('click', () => { syncAiSettingsFields(); openModal('modal-ai-settings'); });

  $('btn-ai-upload').addEventListener('click', () => $('ai-file-input').click());
  $('ai-file-input').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      if (file.size > 12 * 1024 * 1024) {
        showToast(`"${file.name}" supera el límite de 12 MB.`, 'error');
        continue;
      }
      try {
        const parsed = await readFileForGemini(file);
        ui.attachedFiles.push(parsed);
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
    e.target.value = '';
    renderAiDrawer();
    renderNavAndHeader();
  });
  $('ai-files-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-file]');
    if (!btn) return;
    const id = btn.getAttribute('data-remove-file');
    ui.attachedFiles = ui.attachedFiles.filter((f) => f.id !== id);
    renderAiDrawer();
    renderNavAndHeader();
  });
  $('ai-quick-chips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ai-chip]');
    if (!btn) return;
    const active = getActiveCourse();
    const val = btn.getAttribute('data-ai-chip');
    if (val === 'grade_default') {
      $('ai-prompt-input').value = `Analiza el dictado adjunto de ${active.grade}, detecta las faltas concretas y sugiere la puntuación justa por criterio con un comentario motivador.`;
    } else {
      const prompts = AI_QUICK_PROMPTS_BY_CYCLE[active.cycle] || AI_QUICK_PROMPTS_BY_CYCLE['2º Ciclo'];
      const chip = prompts[Number(val)];
      if (chip) $('ai-prompt-input').value = chip.text;
    }
  });
  $('btn-ai-run').addEventListener('click', runAiAssistant);
  $('btn-ai-cancel').addEventListener('click', () => {
    if (ui.aiAbortController) ui.aiAbortController.abort();
  });

  // Filtros analíticos
  if ($('analytics-student-filter')) {
    $('analytics-student-filter').addEventListener('change', (e) => {
      ui.analyticsStudent = e.target.value;
      renderAnalyticsView();
    });
  }
  if ($('analytics-range-filter')) {
    $('analytics-range-filter').addEventListener('change', (e) => {
      ui.analyticsRange = e.target.value;
      renderAnalyticsView();
    });
  }
  if ($('analytics-rubric-filter')) {
    $('analytics-rubric-filter').addEventListener('change', (e) => {
      ui.analyticsRubricSig = e.target.value;
      renderAnalyticsView();
    });
  }

  // Modal AI Settings
  $('btn-open-ai-settings').addEventListener('click', () => { syncAiSettingsFields(); openModal('modal-ai-settings'); });
  $('btn-toggle-key-vis').addEventListener('click', () => {
    ui.showKeyText = !ui.showKeyText;
    $('cfg-api-key').type = ui.showKeyText ? 'text' : 'password';
    $('btn-toggle-key-vis').textContent = ui.showKeyText ? 'Ocultar' : 'Ver';
  });
  $('cfg-api-key').addEventListener('input', (e) => {
    const val = e.target.value.trim();
    state.privateAi.apiKey = val;
    if (val) {
      userExplicitlyClearedAiKey = false;
      lastRemotePrivateAi = { apiKey: val, model: state.privateAi.model || DEFAULT_AI_MODEL };
    } else {
      userExplicitlyClearedAiKey = true;
      lastRemotePrivateAi = null;
    }
    syncAiSettingsFields();
    updateSidebarApiButton();
    savePrivateAi({ syncCloud: true });
  });
  $('btn-clear-api-key').addEventListener('click', () => {
    state.privateAi.apiKey = '';
    userExplicitlyClearedAiKey = true;
    lastRemotePrivateAi = null;
    $('cfg-api-key').value = '';
    syncAiSettingsFields();
    updateSidebarApiButton();
    savePrivateAi({ syncCloud: false });
    if (cloudSync.isConnected()) cloudSync.pushNow();
    showToast('API Key eliminada.', 'info');
  });
  $('cfg-gemini-model').addEventListener('change', (e) => {
    state.privateAi.model = e.target.value.trim() || DEFAULT_AI_MODEL;
    if (state.privateAi.apiKey) {
      lastRemotePrivateAi = { apiKey: state.privateAi.apiKey, model: state.privateAi.model };
    }
    savePrivateAi({ syncCloud: true });
    showToast(`Modelo Gemini seleccionado: ${state.privateAi.model}`, 'info');
  });
  $('btn-detect-models').addEventListener('click', detectAvailableGeminiModels);
  $('cfg-sync-ai-key').addEventListener('change', (e) => {
    state.config.syncAiKey = Boolean(e.target.checked);
    saveState({ touchUpdatedAt: false, syncCloud: false });
    if (cloudSync.isConnected()) cloudSync.pushNow();
  });
  $('btn-save-ai-settings').addEventListener('click', () => {
    state.privateAi.apiKey = ($('cfg-api-key').value || '').trim();
    state.privateAi.model = ($('cfg-gemini-model').value || '').trim() || DEFAULT_AI_MODEL;
    savePrivateAi({ syncCloud: true });
    updateSidebarApiButton();
    closeModal('modal-ai-settings');
    showToast('Configuración de Google AI Studio guardada.');
  });

  // Modal Cloud / Firebase
  $('btn-sync-status').addEventListener('click', () => { renderCloudModal(); openModal('modal-cloud'); });
  $('btn-save-firebase-config').addEventListener('click', () => {
    const raw = ($('firebase-config-input').value || '').trim();
    if (!raw) { showToast('Pega un JSON firebaseConfig válido.', 'error'); return; }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed.apiKey || !parsed.authDomain || !parsed.projectId) {
        throw new Error('Faltan campos obligatorios (apiKey, authDomain, projectId).');
      }
      state.config.firebaseConfig = parsed;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      showToast('Configuración Firebase guardada. Recarga la página para aplicarla.', 'info');
    } catch (err) {
      showToast(`JSON inválido: ${err.message}`, 'error');
    }
  });
  $('btn-reset-firebase-config').addEventListener('click', () => {
    state.config.firebaseConfig = null;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    renderCloudModal();
    showToast('Se usará la configuración integrada. Recarga la página si tenías otra sesión.', 'info');
  });

  // Cierre genérico de modales
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });
  ['modal-evolution', 'modal-ai-settings', 'modal-cloud', 'modal-add-course', 'modal-delete-course', 'modal-delete-eval'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('click', (e) => {
      if (e.target === el) {
        if (id === 'modal-evolution') ui.compareStudent = null;
        closeModal(id);
      }
    });
  });
}

// ============================================================================
// SERVICE WORKER (AISLADO POR SLUG 'dictados')
// ============================================================================
function registerPWAUpdater() {
  if (!('serviceWorker' in navigator) || window.location.protocol === 'file:') return;

  let hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; }
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  const registerSW = () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            registration.update().catch(() => {});
          }
        });
      })
      .catch(() => {});
  };

  if (document.readyState === 'complete') registerSW();
  else window.addEventListener('load', registerSW);
}

// ============================================================================
// BOOTSTRAP
// ============================================================================
function init() {
  mountAppSwitcher({ currentSlug: SLUG });
  loadInitialData();
  applyTheme();
  bindEvents();
  renderAll();
  refreshCoreData(null);
  syncAiSettingsFields();

  // Re-intentar gráficas cuando termine el <script defer> de Chart.js
  window.addEventListener('load', renderActiveCharts);

  if (cloudSync.getEffectiveConfig()) {
    cloudSync.ensureInitialized().catch(() => {
      setSyncStatus('local', 'Modo local aislado');
    });
  }

  registerPWAUpdater();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
