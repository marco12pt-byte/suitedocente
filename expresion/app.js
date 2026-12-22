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

function findMatchingExpresionCourse(group) {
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

function openExpresionCoreSync() {
  openCoreSyncPreviewModal({
    appTitle: 'Expresión Oral y Escrita',
    coreData,
    showCreateGroupOption: true,
    createGroupLabel: 'Crear curso/aula nuevo (Oral + Escrita) si no coincide con ninguno existente',
    createGroupDefault: true,
    computePreview(selectedGroups, opts) {
      const lines = [];
      selectedGroups.forEach((g) => {
        const coreStudents = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        const match = findMatchingExpresionCourse(g);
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
        let target = findMatchingExpresionCourse(g);
        if (!target) {
          if (!opts.createMissingGroups) return;
          const grade = extractGradeFromCoreGroup(g);
          const cycle = getCycleForGrade(grade);
          target = {
            id: `course_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            name: g.name,
            grade,
            cycle,
            rubrics: buildCourseRubrics(grade, g.name),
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
// CONSTANTES DE AISLAMIENTO POR SLUG ('expresion')
// ============================================================================
const SLUG = 'expresion';
const SCHEMA_VERSION = 1;
const STORAGE_KEY_DATA = `${SLUG}_datos`;
const STORAGE_KEY_CONFIG = `${SLUG}_config`;
const STORAGE_KEY_PRIVATE_AI = `${SLUG}_private_ai`;
const STORAGE_KEY_CORRUPT = `${SLUG}_corrupto_backup`;
const DEFAULT_AI_MODEL = 'gemini-3.8-flash';
const DEFAULT_COURSE_ID = 'course_3ep_default';

const MODALITY_META = {
  oral: {
    id: 'oral',
    label: 'Expresión Oral',
    short: 'Oral',
    placeholderTask: 'Ej. Exposición: El Sistema Solar',
    placeholderTpl: 'Ej. Debate en clase · 3º EP',
    badgeLight: 'bg-teal-50 text-teal-700 border-teal-200',
    badgeDark: 'bg-teal-500/15 text-teal-300 border-teal-500/30'
  },
  escrita: {
    id: 'escrita',
    label: 'Expresión Escrita',
    short: 'Escrita',
    placeholderTask: 'Ej. Cuento de aventuras U5',
    placeholderTpl: 'Ej. Carta formal / Noticia · 3º EP',
    badgeLight: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    badgeDark: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
  }
};

// ============================================================================
// MARCO CURRICULAR DE EDUCACIÓN PRIMARIA: DECRETO 61/2022 (COMUNIDAD DE MADRID)
// ============================================================================
const GRADE_CATALOG = [
  {
    grade: '1º EP',
    cycle: '1º Ciclo',
    ageRange: '6-7 años',
    focus: 'Expresión oral espontánea y guiada, articulación clara; escritura de oraciones sencillas con mayúscula y punto.'
  },
  {
    grade: '2º EP',
    cycle: '1º Ciclo',
    ageRange: '7-8 años',
    focus: 'Intervenciones orales breves con orden básico; textos escritos cortos con secuencia narrativa y signos básicos.'
  },
  {
    grade: '3º EP',
    cycle: '2º Ciclo',
    ageRange: '8-9 años',
    focus: 'Exposiciones orales estructuradas con vocabulario variado; redacción en párrafos con conectores y ortografía reglada básica.'
  },
  {
    grade: '4º EP',
    cycle: '2º Ciclo',
    ageRange: '9-10 años',
    focus: 'Presentaciones con apoyo visual y dominio del tema; textos coherentes, cohesión con conectores y revisión autónoma.'
  },
  {
    grade: '5º EP',
    cycle: '3º Ciclo',
    ageRange: '10-11 años',
    focus: 'Exposición y debate con registro adecuado y fluidez; textos narrativos/expositivos con cohesión y acentuación general.'
  },
  {
    grade: '6º EP',
    cycle: '3º Ciclo',
    ageRange: '11-12 años',
    focus: 'Oratoria segura, argumentación y escucha activa; textos complejos (argumentativos, noticias) con revisión crítica autónoma.'
  }
];

const DECRETO_61_2022_BY_CYCLE = {
  '1º Ciclo': `
NORMATIVA: Decreto 61/2022 (BOCM Núm. 169, 18/07/2022) - Comunidad de Madrid.
ÁREA: Lengua Castellana y Literatura - PRIMER CICLO (1º y 2º de Educación Primaria).
COMPETENCIAS ESPECÍFICAS Y CRITERIOS:
- CE 3 (3.1): Producir textos orales y multimodales coherentes, con planificación acompañada y utilizando recursos no verbales elementales.
- CE 3 (3.2): Participar en interacciones orales espontáneas, incorporando estrategias elementales de escucha activa y de cortesía.
- CE 5 (5.1): Producir textos escritos y multimodales sencillos y coherentes ajustándose a modelos dados y movilizando, de manera acompañada, estrategias elementales de planificación, textualización y revisión.
- CE 8 (8.2): Producir, de manera acompañada, textos sencillos individuales o en grupo con intención literaria (cuentos, poemas) ajustándose a modelos dados.
- CE 9 (9.1): Formular conclusiones elementales sobre el funcionamiento de la lengua (concordancia, clases de palabras y significado) en contextos significativos de forma acompañada.
- CE 9 (9.2): Revisar y mejorar los textos propios de manera acompañada a partir de la reflexión metalingüística básica.
- CE 10 (10.1 / 10.2): Rechazar usos discriminatorios del lenguaje y movilizar, con planificación y acompañamiento, estrategias elementales de escucha activa, asertividad y diálogo.
CONTENIDOS PRESCRIPTIVOS (BLOQUES B Y D - 1º CICLO):
- Bloque B: Narración, descripción y diálogo sencillos; interacción oral con escucha activa y cortesía; planificación, textualización y revisión acompañada; cuidado en la presentación; uso de elementos no verbales básicos (postura, gestos, expresión facial, contacto visual).
- Bloque D: Ortografía natural/fonética (/k/, /z/, /g/, /r/, bl/br, mb/nv), separación de palabras, mayúscula inicial, punto, coma en enumeraciones, interrogación y exclamación; sustantivo, verbo, adjetivo y concordancia.
CALIFICACIONES OFICIALES (Art. 22.2): IN (<5), SU (5-5.99), BI (6-6.99), NT (7-8.99), SB (9-10).
ATENCIÓN A LA DIVERSIDAD (Arts. 14-16): Equidad, inclusión, medidas DUA, DEA y ACNEE.`,

  '2º Ciclo': `
NORMATIVA: Decreto 61/2022 (BOCM Núm. 169, 18/07/2022) - Comunidad de Madrid.
ÁREA: Lengua Castellana y Literatura - SEGUNDO CICLO (3º y 4º de Educación Primaria).
COMPETENCIAS ESPECÍFICAS Y CRITERIOS:
- CE 3 (3.1): Producir textos orales y multimodales coherentes, con planificación, ajustando el discurso a la situación y utilizando recursos no verbales básicos.
- CE 3 (3.2): Participar en interacciones orales espontáneas o regladas, incorporando estrategias básicas de escucha activa y de cortesía.
- CE 5 (5.1): Producir textos escritos y multimodales sencillos con coherencia y adecuación, iniciándose en las normas gramaticales y ortográficas básicas de manera acompañada y movilizando estrategias de planificación, textualización y revisión.
- CE 8 (8.2): Producir textos sencillos individuales o en grupo con intención literaria, recreando de manera personal los modelos dados.
- CE 9 (9.1): Formular conclusiones elementales sobre el funcionamiento de la lengua (sustantivos, adjetivos, verbos y reglas ortográficas básicas) mediante observación y transformación de enunciados.
- CE 9 (9.2): Revisar y mejorar los textos propios y ajenos usando terminología básica adecuada (revisión guiada y progresivamente autónoma).
- CE 10 (10.1 / 10.2): Rechazar usos discriminatorios del lenguaje y movilizar, con acompañamiento, estrategias básicas de escucha activa, asertividad, consenso y diálogo.
CONTENIDOS PRESCRIPTIVOS (BLOQUES B Y D - 2º CICLO):
- Bloque B: Narración, descripción más detallada, diálogo y exposición preparada; prosodia (pausas, pronunciación, entonación) y comunicación no verbal; párrafos, coherencia y cohesión básica; cartas, noticias, invitaciones, biografías, diarios, cuentos; revisión y autocorrección.
- Bloque D: Ortografía reglada básica (b/v, g/j, ll/y, r/rr, h, c/qu, z/c, d/z, s/z) sin exigir aún reglas completas de acentuación; punto, coma, punto y coma, dos puntos, interrogación y exclamación; determinantes, pronombres básicos, sustantivo, adjetivo y verbo.
CALIFICACIONES OFICIALES (Art. 22.2): IN (<5), SU (5-5.99), BI (6-6.99), NT (7-8.99), SB (9-10).
ATENCIÓN A LA DIVERSIDAD (Arts. 14-16): Equidad, inclusión, medidas DUA, DEA y ACNEE.`,

  '3º Ciclo': `
NORMATIVA: Decreto 61/2022 (BOCM Núm. 169, 18/07/2022) - Comunidad de Madrid.
ÁREA: Lengua Castellana y Literatura - TERCER CICLO (5º y 6º de Educación Primaria).
COMPETENCIAS ESPECÍFICAS Y CRITERIOS:
- CE 3 (3.1): Producir textos orales y multimodales de manera autónoma, coherente y fluida, en contextos formales sencillos y utilizando correctamente recursos verbales y no verbales básicos.
- CE 3 (3.2): Participar en interacciones orales espontáneas o regladas, incorporando estrategias sencillas de escucha activa, cortesía y cooperación conversacional.
- CE 5 (5.1): Producir textos escritos y multimodales de relativa complejidad, coherentes y cohesionados, aplicando normas gramaticales, ortográficas y de acentuación al servicio de la cohesión textual.
- CE 8 (8.2): Producir, de manera autónoma, textos sencillos individuales o grupales con intención literaria (cuentos, poemas, canciones, pequeñas obras teatrales) reelaborando modelos con creatividad.
- CE 9 (9.1): Establecer generalizaciones sobre aspectos básicos del funcionamiento de la lengua formulando hipótesis y contraejemplos en contextos significativos.
- CE 9 (9.2): Revisar y mejorar los textos propios y ajenos de manera autónoma a partir de la reflexión metalingüística.
- CE 10 (10.1 / 10.2): Rechazar usos discriminatorios del lenguaje y movilizar con planificación estrategias básicas para la escucha activa, la comunicación asertiva y la deliberación argumentada mediante el diálogo.
CONTENIDOS PRESCRIPTIVOS (BLOQUES B Y D - 3º CICLO):
- Bloque B: Narración, descripción, diálogo, exposición y argumentación; debates constructivos y registro adecuado; prosodia (entonación, dicción, ritmo, volumen) y comunicación no verbal; coherencia, cohesión y adecuación en diarios, cartas, correos, biografías, informes, poemas y comentarios; planificación, revisión y edición.
- Bloque D: Ortografía reglada y acentuación (tónicas/átonas, diptongos, triptongos, hiatos; agudas, llanas, esdrújulas, sobresdrújulas; interrogativos/exclamativos y compuestas); signos de puntuación (punto, coma, dos puntos, puntos suspensivos, interrogación/exclamación, raya de diálogo, guion y comillas); sintagmas sencillos, correlación temporal y voz pasiva.
CALIFICACIONES OFICIALES (Art. 22.2): IN (<5), SU (5-5.99), BI (6-6.99), NT (7-8.99), SB (9-10).
ATENCIÓN A LA DIVERSIDAD (Arts. 14-16): Equidad, inclusión, medidas DUA, DEA y ACNEE.`
};

const DEFAULT_LEVEL_LABELS = [
  'Necesita mejorar',
  'Regular',
  'Adecuado',
  'Bueno',
  'Excelente'
];

// Expresión Oral (basada en RUBRICA_GENERAL del .tsx original) + Expresión Escrita
const DEFAULT_RUBRICS_BY_CYCLE = {
  '1º Ciclo': {
    oral: {
      title: 'Expresión Oral · 1º Ciclo EP',
      subtitle: 'Decreto 61/2022 · Comunidad de Madrid · 1º y 2º Primaria',
      modality: 'oral',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'volumen',
          name: 'Volumen y Entonación',
          weight: 20,
          curriculumRef: 'CE 3.1 · Bloque B (Voz y pronunciación)',
          levels: [
            'Voz apenas audible desde la primera fila; pronunciación confusa.',
            'Volumen bajo (solo audible cerca) y tono plano en toda la intervención.',
            'Volumen audible en la mayor parte de frases; entonación básica comprensible.',
            'Voz clara desde todo el aula; marca preguntas y exclamaciones.',
            'Proyección vocal firme y nítida; entonación expresiva acorde al mensaje.'
          ]
        },
        {
          id: 'postura',
          name: 'Postura y Contacto Visual',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque B (Comunicación no verbal)',
          levels: [
            'Da la espalda al grupo o evita dirigirse a los oyentes incluso con guía.',
            'Mantiene postura cerrada y dirige la mirada al suelo casi todo el turno.',
            'Se orienta hacia la clase y mira puntualmente al grupo acorde a sus posibilidades.',
            'Postura abierta y atención sostenida hacia el grupo durante la intervención.',
            'Presencia segura acorde a sus posibilidades; acompaña sus ideas con gestos claros.'
          ]
        },
        {
          id: 'preparacion',
          name: 'Preparación y Dominio',
          weight: 20,
          curriculumRef: 'CE 3.1 · Bloque B (Planificación acompañada)',
          levels: [
            'No recuerda el tema elegido ni con preguntas de apoyo.',
            'Necesita guía constante para recordar las ideas principales.',
            'Explica las ideas básicas con alguna indicación puntual.',
            'Recuerda lo preparado y desarrolla 2–3 ideas con apoyo mínimo.',
            'Explica el tema con sus propias palabras, seguridad y detalles concretos.'
          ]
        },
        {
          id: 'estructura',
          name: 'Estructura (Inicio, Desarrollo, Cierre)',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque B (Orden de ideas)',
          levels: [
            'Emite frases sueltas sin comienzo ni cierre reconocibles.',
            'Inicia o termina de golpe, omitiendo saludo o despedida.',
            'Sigue un orden básico (tema y un detalle) con apoyo guiado.',
            'Saluda, expone 2–3 ideas ordenadas y cierra su turno.',
            'Secuencia clara de principio a fin con saludo, enlace de ideas y cierre.'
          ]
        },
        {
          id: 'vocabulario',
          name: 'Vocabulario',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque D (Léxico básico)',
          levels: [
            'Repertorio muy escaso; dificulta comprender lo que comunica.',
            'Repite de continuo las mismas palabras sencillas en varias frases.',
            'Emplea palabras cotidianas precisas para expresar sus ideas.',
            'Incorpora adjetivos o palabras nuevas trabajadas en el tema.',
            'Léxico variado y preciso que aporta claridad y detalle a su explicación.'
          ]
        },
        {
          id: 'fluidez',
          name: 'Fluidez y Ritmo',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque B (Fluidez oral)',
          levels: [
            'Bloqueos constantes que impiden enlazar enunciados breves.',
            'Pausas muy largas o ritmo precipitado que corta el mensaje.',
            'Ritmo comprensible con dudas o repeticiones propias del ciclo.',
            'Habla de forma continua con pausas que facilitan la escucha.',
            'Discurso fluido, pausas en lugar oportuno y ritmo sostenido.'
          ]
        }
      ]
    },
    escrita: {
      title: 'Expresión Escrita · 1º Ciclo EP',
      subtitle: 'Decreto 61/2022 · Comunidad de Madrid · 1º y 2º Primaria',
      modality: 'escrita',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'adecuacion',
          name: 'Adecuación y Propósito',
          weight: 15,
          curriculumRef: 'CE 5.1 · Bloque B (Propósito comunicativo)',
          levels: [
            'El texto no responde al tema ni al modelo propuesto incluso con guía.',
            'Incluye solo algún dato suelto; omite el propósito principal.',
            'Responde a la consigna con formato sencillo y comprensible.',
            'Cumple el objetivo del género trabajado (nota, cuento o descripción).',
            'Se ajusta con precisión al propósito y lector, añadiendo detalles propios.'
          ]
        },
        {
          id: 'coherencia',
          name: 'Coherencia y Orden de Ideas',
          weight: 20,
          curriculumRef: 'CE 5.1 · Bloque B (Secuencia textual)',
          levels: [
            'Oraciones inconexas sin sentido global reconocible.',
            'Ideas mezcladas; cuesta distinguir el principio del final.',
            'Secuencia comprensible siguiendo un orden básico guiado.',
            'Ideas ordenadas con inicio, desarrollo y cierre diferenciados.',
            'Texto coherente y secuenciado de principio a fin sin saltos bruscos.'
          ]
        },
        {
          id: 'cohesion',
          name: 'Cohesión y Conectores',
          weight: 15,
          curriculumRef: 'CE 5.1 · Bloque B (Enlace de oraciones)',
          levels: [
            'No enlaza las oraciones ni mantiene la referencia de quién actúa.',
            'Repite el mismo nexo ("y... y...") en casi todo el escrito.',
            'Enlaza oraciones breves con nexos básicos (y, pero, luego).',
            'Alterna conectores temporales (primero, después, al final).',
            'Conecta las ideas con variedad de nexos básicos y fluidez.'
          ]
        },
        {
          id: 'ortografia',
          name: 'Ortografía y Puntuación',
          weight: 20,
          curriculumRef: 'CE 5.1 · Bloque D (Ortografía natural y punto)',
          levels: [
            'Múltiples omisiones o sustituciones; sin mayúscula ni punto.',
            '4 o más fallos en ortografía natural u olvidos reiterados de punto.',
            'Texto comprensible; usa mayúscula inicial y punto final en casi todo.',
            '1–2 fallos leves; aplica mayúsculas, puntos y signos básicos (¿? ¡!).',
            'Ortografía natural precisa y uso correcto de los signos trabajados.'
          ]
        },
        {
          id: 'lexico',
          name: 'Léxico y Gramática',
          weight: 15,
          curriculumRef: 'CE 5.1 · Bloque D (Vocabulario y concordancia)',
          levels: [
            'Frases incompletas con fallos continuos de concordancia.',
            'Vocabulario repetitivo y varias discordancias de género o número.',
            'Oraciones sencillas completas con concordancia básica correcta.',
            'Concordancia estable e inclusión de adjetivos o léxico del tema.',
            'Vocabulario variado y oraciones claras sin errores de concordancia.'
          ]
        },
        {
          id: 'presentacion',
          name: 'Presentación y Revisión',
          weight: 15,
          curriculumRef: 'CE 9.2 · CPSAA5 (Revisión acompañada)',
          levels: [
            'Presentación apenas legible acorde a sus posibilidades individuales; no revisa ni con guía.',
            'Orden irregular acorde a sus posibilidades individuales; corrige solo un error señalado.',
            'Escritura legible acorde a sus posibilidades individuales; corrige errores evidentes con guía.',
            'Hoja limpia y espaciada acorde a sus posibilidades individuales; revisa con apoyo mínimo.',
            'Presentación cuidada acorde a sus posibilidades individuales y autocorrección eficaz.'
          ]
        }
      ]
    }
  },

  '2º Ciclo': {
    oral: {
      title: 'Presentación Oral General · 2º Ciclo EP',
      subtitle: 'Decreto 61/2022 · Comunidad de Madrid · 3º y 4º Primaria',
      modality: 'oral',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'volumen',
          name: 'Volumen y Entonación',
          weight: 20,
          curriculumRef: 'CE 3.1 · Bloque B (Voz y entonación)',
          levels: [
            'Voz apenas audible y tono plano que impide seguir la exposición.',
            'Volumen insuficiente desde el fondo; escasa variación de tono.',
            'Volumen audible en todo el turno; entonación estable con poca modulación.',
            'Voz proyectada y clara; usa la entonación para resaltar ideas clave.',
            'Dicción nítida, volumen firme y entonación expresiva adaptada al discurso.'
          ]
        },
        {
          id: 'postura',
          name: 'Postura y Contacto Visual',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque B (Comunicación no verbal)',
          levels: [
            'Da la espalda o fija la vista en el papel/suelo durante todo el turno.',
            'Contacto visual muy puntual con el grupo; postura tensa o cerrada.',
            'Alterna la mirada hacia el grupo y sus notas acorde a sus posibilidades.',
            'Postura abierta y contacto visual frecuente con distintas zonas del aula.',
            'Presencia segura acorde a sus posibilidades; gestos que apoyan cada idea.'
          ]
        },
        {
          id: 'preparacion',
          name: 'Preparación y Dominio',
          weight: 20,
          curriculumRef: 'CE 3.1 · Bloque B (Planificación y ensayo)',
          levels: [
            'Desconoce los datos básicos; se detiene sin poder continuar.',
            'Lee textualmente casi todo el guion y pierde el hilo con facilidad.',
            'Conoce las ideas principales, aunque consulta notas de forma reiterada.',
            'Explica el tema con soltura usando notas solo como apoyo puntual.',
            'Domina el tema sin leer; ejemplifica y responde preguntas con seguridad.'
          ]
        },
        {
          id: 'estructura',
          name: 'Estructura (Inicio, Desarrollo, Cierre)',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque B (Organización del discurso)',
          levels: [
            'Ideas desordenadas sin presentación del tema ni cierre.',
            'Omite una parte clave (saludo/introducción o conclusión) o mezcla bloques.',
            'Mantiene orden básico, con cierre breve o alguna transición brusca.',
            'Presenta el tema, desarrolla apartados ordenados y concluye con claridad.',
            'Estructura cohesionada: introducción clara, transiciones lógicas y cierre preciso.'
          ]
        },
        {
          id: 'vocabulario',
          name: 'Vocabulario',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque D (Precisión léxica)',
          levels: [
            'Términos imprecisos o repetitivos que dificultan captar el contenido.',
            'Léxico básico con carencias para nombrar conceptos propios del tema.',
            'Palabras cotidianas correctas y comprensibles para el mensaje.',
            'Vocabulario variado con términos específicos trabajados en clase.',
            'Léxico preciso y rico; aclara los términos técnicos para sus oyentes.'
          ]
        },
        {
          id: 'fluidez',
          name: 'Fluidez y Ritmo',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque B (Ritmo y pausas)',
          levels: [
            'Discurso entrecortado o excesivamente rápido que dificulta el seguimiento.',
            'Vacilaciones y pausas largas frecuentes al enlazar ideas.',
            'Ritmo sostenido con muletillas aisladas ("eh", "y...").',
            'Exposición fluida, ritmo equilibrado y pausas adecuadas entre ideas.',
            'Fluidez natural y constante con pausas intencionadas para enfatizar.'
          ]
        }
      ]
    },
    escrita: {
      title: 'Expresión Escrita · 2º Ciclo EP',
      subtitle: 'Decreto 61/2022 · Comunidad de Madrid · 3º y 4º Primaria',
      modality: 'escrita',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'adecuacion',
          name: 'Adecuación y Propósito',
          weight: 15,
          curriculumRef: 'CE 5.1 · Bloque B (Tipo textual y destinatario)',
          levels: [
            'El escrito no responde al tema ni al género solicitado.',
            'Omite rasgos esenciales de la consigna o del destinatario.',
            'Cumple el propósito principal con formato básico reconocible.',
            'Ajusta formato, contenido y registro al género (cuento, carta, noticia...).',
            'Adecuación completa al propósito comunicativo, género y lector.'
          ]
        },
        {
          id: 'coherencia',
          name: 'Coherencia y Estructura en Párrafos',
          weight: 20,
          curriculumRef: 'CE 5.1 · Bloque B (Organización en párrafos)',
          levels: [
            'Bloque único sin orden lógico ni progresión comprensible.',
            'Ideas incompletas o saltos bruscos; párrafos sin diferenciar.',
            'Orden lógico (inicio, desarrollo, cierre) con párrafos desiguales.',
            'Párrafos diferenciados con una idea principal en cada bloque.',
            'Párrafos equilibrados, progresión clara y coherencia global sólida.'
          ]
        },
        {
          id: 'cohesion',
          name: 'Cohesión y Conectores',
          weight: 15,
          curriculumRef: 'CE 5.1 · Bloque B (Cohesión textual)',
          levels: [
            'Oraciones yuxtapuestas sin nexos ni referentes claros.',
            'Repetición constante de palabras y uso de un único conector.',
            'Emplea conectores básicos (y, pero, porque, después) con acierto.',
            'Combina conectores variados y sustituye repeticiones innecesarias.',
            'Cohesión fluida mediante conectores temporales, causales y de orden.'
          ]
        },
        {
          id: 'ortografia',
          name: 'Ortografía y Puntuación',
          weight: 20,
          curriculumRef: 'CE 5.1 · Bloque D (Ortografía reglada básica)',
          levels: [
            'Más de 6 faltas ortográficas y ausencia de signos que impide leer.',
            '4–6 fallos en reglas trabajadas (b/v, g/j, h, r/rr) o puntos/comas.',
            '2–3 errores puntuales en ortografía reglada o mayúscula tras punto.',
            '1 error leve; aplica puntos, comas, interrogación y exclamación.',
            'Ortografía reglada y puntuación exactas conforme al 2º Ciclo.'
          ]
        },
        {
          id: 'lexico',
          name: 'Léxico y Gramática',
          weight: 15,
          curriculumRef: 'CE 5.1 · Bloque D (Vocabulario y concordancia)',
          levels: [
            'Vocabulario muy limitado y fallos continuos de concordancia verbal.',
            'Expresiones repetitivas y 3 o más discordancias de género, número o tiempo.',
            'Oraciones correctas y léxico apropiado al tema.',
            'Vocabulario variado y preciso con tiempos verbales consistentes.',
            'Riqueza léxica y variedad sintáctica claras para el 2º Ciclo.'
          ]
        },
        {
          id: 'presentacion',
          name: 'Presentación y Revisión',
          weight: 15,
          curriculumRef: 'CE 9.2 · CPSAA5 (Autocorrección y orden)',
          levels: [
            'Presentación apenas legible acorde a sus posibilidades individuales; no revisa el borrador.',
            'Tachones frecuentes o falta de márgenes acorde a sus posibilidades individuales; corrige pocos fallos.',
            'Presentación ordenada acorde a sus posibilidades individuales y revisión básica guiada.',
            'Márgenes claros, limpieza acorde a sus posibilidades individuales y corrige casi todos sus fallos.',
            'Presentación cuidada acorde a sus posibilidades individuales y revisión autónoma eficaz.'
          ]
        }
      ]
    }
  },

  '3º Ciclo': {
    oral: {
      title: 'Expresión Oral · 3º Ciclo EP',
      subtitle: 'Decreto 61/2022 · Comunidad de Madrid · 5º y 6º Primaria',
      modality: 'oral',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'volumen',
          name: 'Volumen y Entonación',
          weight: 20,
          curriculumRef: 'CE 3.1 · Bloque B (Dicción y prosodia)',
          levels: [
            'Voz apenas audible o tono monótono que impide seguir el mensaje.',
            'Volumen inestable o dicción poco nítida en gran parte del turno.',
            'Volumen adecuado y entonación correcta con escasa modulación.',
            'Voz firme y proyectada; modula el tono según la intención del discurso.',
            'Dicción nítida, énfasis estratégico y prosodia adaptada al auditorio.'
          ]
        },
        {
          id: 'postura',
          name: 'Postura y Contacto Visual',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque B (Comunicación no verbal)',
          levels: [
            'Evita orientarse al público y lee con la mirada baja todo el turno.',
            'Contacto visual escaso; dependencia constante de las notas.',
            'Combina mirada al grupo con consultas puntuales acorde a sus posibilidades.',
            'Postura abierta y reparto equilibrado de la mirada en todo el grupo.',
            'Presencia segura acorde a sus posibilidades; gestualidad que refuerza argumentos.'
          ]
        },
        {
          id: 'preparacion',
          name: 'Preparación y Dominio',
          weight: 20,
          curriculumRef: 'CE 3.1 · Bloque B (Planificación y rigor)',
          levels: [
            'Información errónea o bloqueos continuos por falta de preparación.',
            'Lectura literal casi continua sin sintetizar con sus palabras.',
            'Maneja los datos esenciales, aunque recurre con frecuencia al guion.',
            'Domina los contenidos y responde preguntas con coherencia.',
            'Exposición rigurosa sin leer: argumenta, ejemplifica y sintetiza.'
          ]
        },
        {
          id: 'estructura',
          name: 'Estructura (Inicio, Desarrollo, Cierre)',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque B (Cohesión del discurso)',
          levels: [
            'Sin estructura reconocible; salta entre ideas sin hilo conductor.',
            'Carece de introducción clara o de cierre conclusivo.',
            'Desarrollo comprensible con inicio y cierre convencionales.',
            'Apartados ordenados con transiciones explícitas y síntesis final.',
            'Apertura motivadora, progresión argumental sólida y cierre preciso.'
          ]
        },
        {
          id: 'vocabulario',
          name: 'Vocabulario',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque D (Registro y léxico específico)',
          levels: [
            'Registro inadecuado y léxico impreciso que confunde conceptos.',
            'Predominio de términos coloquiales o repetitivos en contexto formal.',
            'Vocabulario correcto y registro apropiado al 3º Ciclo.',
            'Registro formal sencillo con terminología específica del tema.',
            'Léxico variado y riguroso; define tecnicismos con claridad.'
          ]
        },
        {
          id: 'fluidez',
          name: 'Fluidez y Ritmo',
          weight: 15,
          curriculumRef: 'CE 3.1 · Bloque B (Fluidez y control del tiempo)',
          levels: [
            'Discurso entrecortado o acelerado que impide seguir el hilo.',
            'Vacilaciones y muletillas frecuentes que rompen la continuidad.',
            'Fluidez sostenida con muletilla aislada o leve desajuste temporal.',
            'Ritmo equilibrado, discurso fluido y respeto del tiempo asignado.',
            'Fluidez natural, pausas estratégicas y control exacto del tiempo.'
          ]
        }
      ]
    },
    escrita: {
      title: 'Expresión Escrita · 3º Ciclo EP',
      subtitle: 'Decreto 61/2022 · Comunidad de Madrid · 5º y 6º Primaria',
      modality: 'escrita',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'adecuacion',
          name: 'Adecuación y Propósito',
          weight: 15,
          curriculumRef: 'CE 5.1 · Bloque B (Registro, género y audiencia)',
          levels: [
            'Incumple la tipología textual y el registro solicitados.',
            'Se aparta de la finalidad o carece de rasgos propios del género.',
            'Responde a la consigna y al destinatario en un registro apropiado.',
            'Ajusta estructura, contenido y registro formal/informal al género.',
            'Propósito claro, voz propia y plena eficacia comunicativa.'
          ]
        },
        {
          id: 'coherencia',
          name: 'Coherencia y Estructura en Párrafos',
          weight: 20,
          curriculumRef: 'CE 5.1 · Bloque B (Progresión temática)',
          levels: [
            'Ideas contradictorias o sin orden; sin párrafos funcionales.',
            'Párrafos descompensados o saltos bruscos entre hechos/argumentos.',
            'Introducción, desarrollo y conclusión diferenciados.',
            'Párrafos delimitados con una idea principal clara en cada uno.',
            'Progresión temática rigurosa, ideas enlazadas y conclusión sólida.'
          ]
        },
        {
          id: 'cohesion',
          name: 'Cohesión y Conectores',
          weight: 15,
          curriculumRef: 'CE 5.1 · Bloque B (Conectores discursivos)',
          levels: [
            'Sin conectores y con repeticiones continuas que entorpecen la lectura.',
            'Nexos básicos repetitivos sin sustituciones léxicas ni pronominales.',
            'Conectores correctos y algunas sustituciones para evitar repetición.',
            'Variedad de conectores (contraste, causa, consecuencia y orden).',
            'Cohesión precisa con referencias pronominales y fluidez estilística.'
          ]
        },
        {
          id: 'ortografia',
          name: 'Ortografía y Puntuación',
          weight: 20,
          curriculumRef: 'CE 5.1 · Bloque D (Ortografía y acentuación)',
          levels: [
            'Más de 6 faltas en ortografía, tildes o puntuación esencial.',
            '4–6 fallos en reglas generales de acentuación o signos básicos.',
            '2–3 errores puntuales en hiatos, homófonos o signos menos comunes.',
            '1 fallo leve; aplica acentuación general y puntuación variada.',
            'Exactitud ortográfica, acentual y de signos (raya, comillas, dos puntos).'
          ]
        },
        {
          id: 'lexico',
          name: 'Léxico y Gramática',
          weight: 15,
          curriculumRef: 'CE 5.1 · Bloque D (Sintaxis y riqueza léxica)',
          levels: [
            'Sintaxis incorrecta y repertorio léxico muy reducido.',
            'Repeticiones frecuentes y 3 o más fallos de concordancia o tiempo verbal.',
            'Oraciones gramaticalmente correctas y léxico apropiado.',
            'Léxico preciso, variedad oracional y correlación verbal estable.',
            'Riqueza léxica y control sintáctico precisos para el 3º Ciclo.'
          ]
        },
        {
          id: 'presentacion',
          name: 'Presentación y Revisión',
          weight: 15,
          curriculumRef: 'CE 9.2 · CPSAA5 (Edición y revisión autónoma)',
          levels: [
            'Presentación descuidada acorde a sus posibilidades individuales; sin revisión previa.',
            'Orden irregular acorde a sus posibilidades individuales; revisión superficial del borrador.',
            'Escrito limpio y ordenado acorde a sus posibilidades individuales; corrige errores básicos.',
            'Estructura visual clara acorde a sus posibilidades individuales y mejora visible tras revisar.',
            'Edición impecable acorde a sus posibilidades individuales y revisión autónoma rigurosa.'
          ]
        }
      ]
    }
  }
};

const AI_QUICK_PROMPTS = {
  oral: [
    {
      label: 'Debate',
      cycles: ['2º Ciclo', '3º Ciclo'],
      text: 'Adapta la rúbrica de Expresión Oral para evaluar un DEBATE escolar (respeto de turnos, argumentación con razones, escucha activa y refutación respetuosa). Reequilibra los pesos al 100%.'
    },
    {
      label: 'Exposición con apoyo visual',
      text: 'Adapta la rúbrica para una EXPOSICIÓN ORAL con mural o diapositivas, añadiendo un criterio de "Uso de apoyos visuales" (15%) y ajustando los demás pesos para sumar 100%.'
    },
    {
      label: 'Entrevista / Podcast',
      text: 'Adapta los criterios y descriptores para evaluar una ENTREVISTA o PODCAST escolar (formulación de preguntas, escucha, naturalidad y vocalización) con pesos sumando 100%.'
    },
    {
      label: 'Teatro / Dramatización',
      text: 'Adapta esta rúbrica oral para una DRAMATIZACIÓN O TEATRO breve (expresión corporal, intención dramática, proyección de voz e interacción escénica). Pesos al 100%.'
    },
    {
      label: 'Adaptación DUA / Timidez',
      text: 'Adapta los descriptores para alumnado con apoyo DUA o timidez elevada (Arts. 14-16 Decreto 61/2022), permitiendo formato en pequeño grupo o guion de apoyo y valorando el progreso.'
    }
  ],
  escrita: [
    {
      label: 'Cuento / Narrativa',
      text: 'Adapta la rúbrica de Expresión Escrita para evaluar un CUENTO (personajes, conflicto y desenlace, diálogos, creatividad y descripción). Reequilibra los pesos al 100%.'
    },
    {
      label: 'Carta / Correo',
      text: 'Adapta la rúbrica para una CARTA o correo (lugar y fecha, saludo, cuerpo organizado, despedida y registro adecuado al destinatario). Suma exacta 100%.'
    },
    {
      label: 'Noticia escolar',
      text: 'Adapta criterios y descriptores para redactar una NOTICIA (titular atractivo, entradilla con qué/quién/cuándo/dónde, objetividad y párrafos breves). Pesos al 100%.'
    },
    {
      label: 'Texto argumentativo',
      cycles: ['3º Ciclo'],
      text: 'Adapta esta rúbrica escrita para un TEXTO ARGUMENTATIVO (tesis clara, mínimo dos argumentos con ejemplos, conectores de contraste y conclusión). Pesos al 100%.'
    },
    {
      label: 'Adaptación DEA / Dislexia',
      text: 'Adapta los descriptores para alumnado con DEA/Dislexia (Art. 16 Decreto 61/2022), priorizando ideas, coherencia y proceso de revisión por encima de penalizaciones ortográficas.'
    }
  ]
};

function getAiQuickPrompts(mod, cycle) {
  const list = AI_QUICK_PROMPTS[mod] || AI_QUICK_PROMPTS.oral;
  return list.filter((chip) => !Array.isArray(chip.cycles) || chip.cycles.includes(cycle));
}

// ============================================================================
// UTILIDADES GENERALES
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

function buildRubric(grade, modality, customName) {
  const cycle = getCycleForGrade(grade);
  const mod = modality === 'escrita' ? 'escrita' : 'oral';
  const base = (DEFAULT_RUBRICS_BY_CYCLE[cycle] && DEFAULT_RUBRICS_BY_CYCLE[cycle][mod]) || DEFAULT_RUBRICS_BY_CYCLE['2º Ciclo'][mod];
  const label = mod === 'oral' ? 'Expresión Oral' : 'Expresión Escrita';
  return {
    title: `${label} · ${customName || grade}`,
    subtitle: `Decreto 61/2022 · Comunidad de Madrid · ${cycle} (${grade})`,
    modality: mod,
    levelLabels: [...base.levelLabels],
    criteria: base.criteria.map((c) => ({ ...c, levels: [...c.levels] }))
  };
}

function buildCourseRubrics(grade, customName) {
  return {
    oral: buildRubric(grade, 'oral', customName),
    escrita: buildRubric(grade, 'escrita', customName)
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

function getTotalWeight(targetRubric) {
  if (!targetRubric || !Array.isArray(targetRubric.criteria)) return 0;
  return targetRubric.criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
}

// Con 5 niveles y suma 100 equivale exactamente a ((puntuación / 5) * peso / 100) * 10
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

// ============================================================================
// DATOS DEMO INICIALES (ANONIMIZADOS RGPD, updatedAt = null)
// ============================================================================
function buildInitialCourse() {
  return {
    id: DEFAULT_COURSE_ID,
    name: '3º EP',
    grade: '3º EP',
    cycle: '2º Ciclo',
    rubrics: buildCourseRubrics('3º EP', '3º EP'),
    createdAt: 1700000000000
  };
}

function buildDemoEvaluations(course) {
  const now = Date.now();
  const day = 86400000;

  const makeEval = (id, studentName, modality, taskTitle, adaptationType, scores, comment, daysAgo) => {
    const rubricRef = course.rubrics[modality];
    const totalGrade = calculateTotal(scores, rubricRef);
    return {
      id,
      courseId: course.id,
      courseName: course.name,
      grade: course.grade,
      cycle: course.cycle,
      modality,
      studentName,
      taskTitle,
      adaptationType,
      scores,
      totalGrade,
      officialGrade: getOfficialGrade(totalGrade).code,
      teacherComment: comment,
      attachedFilesMeta: [],
      rubricSnapshot: deepClone({
        title: rubricRef.title,
        modality,
        levelLabels: rubricRef.levelLabels,
        criteria: rubricRef.criteria
      }),
      date: now - daysAgo * day,
      updatedAt: now - daysAgo * day
    };
  };

  return [
    makeEval(
      'demo_oral_1',
      'EP3-01 (Ejemplo)',
      'oral',
      'Exposición: El Sistema Solar',
      'Estándar',
      { volumen: 4, postura: 4, preparacion: 4, estructura: 5, vocabulario: 4, fluidez: 4 },
      'Muy buena organización y tono expresivo. Mantiene contacto visual con el grupo.',
      10
    ),
    makeEval(
      'demo_esc_1',
      'EP3-01 (Ejemplo)',
      'escrita',
      'Cuento de aventuras U5',
      'Estándar',
      { adecuacion: 4, coherencia: 4, cohesion: 3, ortografia: 3, lexico: 4, presentacion: 4 },
      'Historia creativa bien estructurada en párrafos. Conviene ampliar conectores temporales y revisar tildes.',
      4
    ),
    makeEval(
      'demo_oral_2',
      'EP3-02 (Ejemplo)',
      'oral',
      'Exposición: Animales vertebrados',
      'Apoyo / DUA',
      { volumen: 3, postura: 3, preparacion: 3, estructura: 3, vocabulario: 3, fluidez: 3 },
      'Sigue bien su guion de apoyo visual. Seguir practicando proyección de voz desde el fondo.',
      7
    ),
    makeEval(
      'demo_esc_2',
      'EP3-02 (Ejemplo)',
      'escrita',
      'Carta a un amigo U5',
      'Apoyo / DUA',
      { adecuacion: 4, coherencia: 3, cohesion: 3, ortografia: 2, lexico: 3, presentacion: 3 },
      'Respeta saludo y despedida con claridad. Reforzar mayúsculas tras punto y regla b/v.',
      2
    )
  ];
}

// ============================================================================
// ESTADO EN MEMORIA Y PROTECCIÓN _privateAi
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
  templates: [], // { id, name, modality: 'oral'|'escrita', grade, cycle, rubric, updatedAt }
  studentReports: {},
  config: { ...DEFAULT_CONFIG },
  privateAi: { apiKey: '', model: DEFAULT_AI_MODEL }
};

const ui = {
  activeView: 'evaluate', // evaluate | students | analytics | designer
  evalModality: 'oral',   // oral | escrita
  designerModality: 'oral',
  studentsFilter: 'all',  // all | oral | escrita
  analyticsFilter: 'escrita', // escrita | oral (siempre separadas)
  analyticsStudent: 'all',
  analyticsRange: 'all',
  analyticsRubricSig: 'auto',
  evoFilter: 'escrita',       // escrita | oral (siempre separadas)
  activeRubric: null,     // copia en edición/evaluación actual
  editingSnapshotActive: false,
  previousRubrics: { oral: null, escrita: null },
  editingId: null,
  scores: {},
  searchTerm: '',
  compareStudent: null,
  itemToDelete: null,
  courseToDelete: null,
  newCourseGrade: '1º EP',
  newCourseSource: 'cycle_default',
  aiMode: 'modify_rubric', // modify_rubric | grade_student
  attachedFiles: [],
  aiLoading: false,
  aiAbortController: null,
  pendingAiRubric: null, // { modality, rubric, explanation }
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
  return { darkMode: Boolean(src.darkMode) };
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
    window.localStorage.setItem(STORAGE_KEY_PRIVATE_AI, JSON.stringify({
      apiKey: String(state.privateAi.apiKey || '').trim(),
      model: String(state.privateAi.model || '').trim() || DEFAULT_AI_MODEL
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
    ? raw.courses.map((c) => {
        const grade = c.grade || '3º EP';
        const name = c.name || grade;
        const cycle = c.cycle || getCycleForGrade(grade);
        const fallbackRubrics = buildCourseRubrics(grade, name);
        const oral = c.rubrics && c.rubrics.oral && Array.isArray(c.rubrics.oral.criteria) && c.rubrics.oral.criteria.length
          ? c.rubrics.oral
          : fallbackRubrics.oral;
        const escrita = c.rubrics && c.rubrics.escrita && Array.isArray(c.rubrics.escrita.criteria) && c.rubrics.escrita.criteria.length
          ? c.rubrics.escrita
          : fallbackRubrics.escrita;
        return {
          id: c.id || `course_${Date.now()}`,
          name,
          grade,
          cycle,
          rubrics: { oral, escrita },
          rosterCodes: Array.isArray(c.rosterCodes) ? c.rosterCodes.map((x) => String(x || '').trim()).filter(Boolean) : [],
          coreGroupId: c.coreGroupId || null,
          createdAt: c.createdAt || Date.now()
        };
      })
    : [buildInitialCourse()];

  const activeCourseId = courses.some((c) => c.id === raw.activeCourseId) ? raw.activeCourseId : courses[0].id;

  const evaluations = Array.isArray(raw.evaluations)
    ? raw.evaluations.map((ev) => ({
        ...ev,
        courseId: ev.courseId || courses[0].id,
        modality: ev.modality === 'escrita' ? 'escrita' : 'oral'
      }))
    : [];
  evaluations.sort((a, b) => (b.date || 0) - (a.date || 0));

  const templates = Array.isArray(raw.templates)
    ? raw.templates.map((t) => ({ ...t, modality: t.modality === 'escrita' ? 'escrita' : 'oral' }))
    : [];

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
    // Estado demo en dispositivo nuevo: updatedAt = null para no pisar Firestore
    const initialCourse = buildInitialCourse();
    state.updatedAt = null;
    state.courses = [initialCourse];
    state.activeCourseId = initialCourse.id;
    state.evaluations = buildDemoEvaluations(initialCourse);
    state.templates = [];
    state.studentReports = {};
    state.config = sanitizeConfigForStorage(savedConfig || DEFAULT_CONFIG);
  }

  ui.activeRubric = deepClone(getActiveCourse().rubrics[ui.evalModality]);
  saveState({ touchUpdatedAt: false, syncCloud: false });
}

// ============================================================================
// FIREBASE SYNC (AISLADO POR SLUG 'expresion')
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
  if (!ui.editingSnapshotActive) {
    const mod = ui.activeView === 'designer' ? ui.designerModality : ui.evalModality;
    ui.activeRubric = deepClone(getActiveCourse().rubrics[mod]);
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
// GETTERS Y ANALÍTICA (SIN MEZCLAR NI CONTAR COMO 0 ENTRE MODALIDADES)
// ============================================================================
function getActiveCourse() {
  return state.courses.find((c) => c.id === state.activeCourseId) || state.courses[0];
}

function getCourseEvaluations(courseId = state.activeCourseId, modalityFilter = 'all') {
  const fallbackId = state.courses[0] ? state.courses[0].id : DEFAULT_COURSE_ID;
  return state.evaluations.filter((ev) => {
    if ((ev.courseId || fallbackId) !== courseId) return false;
    if (modalityFilter === 'oral' || modalityFilter === 'escrita') {
      return ev.modality === modalityFilter;
    }
    return true;
  });
}

function getGroupedEvaluations(modalityFilter = ui.studentsFilter) {
  const list = getCourseEvaluations(state.activeCourseId, modalityFilter);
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
  return { groups, sortedStudents, filteredCount: list.length, totalInCourse: getCourseEvaluations().length };
}

function getStudentHistory(studentName, modalityFilter = ui.evoFilter) {
  if (!studentName) return [];
  return getCourseEvaluations(state.activeCourseId, modalityFilter)
    .filter((ev) => ev.studentName === studentName)
    .sort((a, b) => (a.date || 0) - (b.date || 0));
}

/**
 * Calcula la media de cada criterio ÚNICAMENTE con las evaluaciones que tienen
 * ese criterio puntuado (>0). Cuando modalityFilter === 'all', separa criterios
 * por modalidad y los etiqueta con [Oral] / [Escrita] para nunca mezclarlos ni
 * contaminar medias con ceros.
 */
function computeCriteriaAverages(evalList, modalityFilter) {
  const course = getActiveCourse();
  const stats = {};

  evalList.forEach((ev) => {
    const mod = ev.modality === 'escrita' ? 'escrita' : 'oral';
    const criteriaList = (ev.rubricSnapshot && Array.isArray(ev.rubricSnapshot.criteria) && ev.rubricSnapshot.criteria) ||
      (course.rubrics[mod] && course.rubrics[mod].criteria) || [];
    const levelsCount = (ev.rubricSnapshot && ev.rubricSnapshot.levelLabels && ev.rubricSnapshot.levelLabels.length) || 5;

    criteriaList.forEach((c) => {
      const val = ev.scores && ev.scores[c.id];
      if (typeof val === 'number' && val > 0) {
        const key = modalityFilter === 'all' ? `${mod}::${c.name}` : c.name;
        const prefix = modalityFilter === 'all' ? (mod === 'oral' ? '[Oral] ' : '[Escrita] ') : '';
        if (!stats[key]) {
          stats[key] = { fullName: `${prefix}${c.name}`, modality: mod, sum: 0, count: 0 };
        }
        stats[key].sum += (val / levelsCount) * 10;
        stats[key].count += 1;
      }
    });
  });

  return Object.values(stats)
    .map((entry) => ({
      name: entry.fullName.length > 26 ? `${entry.fullName.slice(0, 25)}…` : entry.fullName,
      fullName: entry.fullName,
      modality: entry.modality,
      count: entry.count,
      media: Number((entry.sum / entry.count).toFixed(2))
    }));
}

function getExpresionRubricSignature(ev) {
  const mod = ev && ev.modality === 'oral' ? 'oral' : 'escrita';
  const course = getActiveCourse();
  const snap = ev && ev.rubricSnapshot;
  const fallback = (course && course.rubrics && course.rubrics[mod]) || { levelLabels: [], criteria: [] };
  const lvls = (snap && Array.isArray(snap.levelLabels) && snap.levelLabels.length)
    ? snap.levelLabels.length
    : ((fallback.levelLabels && fallback.levelLabels.length) || 5);
  const crits = (snap && Array.isArray(snap.criteria) && snap.criteria.length)
    ? snap.criteria
    : (fallback.criteria || []);
  const sig = `${mod}::L${lvls}::${crits.map((c) => c.id).join('|')}`;
  const label = `${MODALITY_META[mod].short} · ${(snap && snap.title) ? snap.title.slice(0, 26) : 'Rúbrica'} (${lvls} niv.)`;
  return { sig, modality: mod, levelsCount: lvls, label, criteria: crits };
}

function getRangeCutoffMs(rangeKey) {
  const days = rangeKey === '30d' ? 30 : (rangeKey === '90d' ? 90 : (rangeKey === '180d' ? 180 : 0));
  if (!days) return 0;
  return Date.now() - days * 86400000;
}

function getAnalyticsFilteredData() {
  const mod = ui.analyticsFilter === 'oral' ? 'oral' : 'escrita';
  const allModEvs = getCourseEvaluations(state.activeCourseId, mod);
  const cutoff = getRangeCutoffMs(ui.analyticsRange);
  const rangedEvs = cutoff ? allModEvs.filter((ev) => (ev.date || 0) >= cutoff) : allModEvs.slice();

  const sigMap = new Map();
  rangedEvs
    .slice()
    .sort((a, b) => (a.date || 0) - (b.date || 0))
    .forEach((ev) => {
      const info = getExpresionRubricSignature(ev);
      const prev = sigMap.get(info.sig);
      sigMap.set(info.sig, {
        sig: info.sig,
        label: info.label,
        levelsCount: info.levelsCount,
        criteria: info.criteria,
        modality: info.modality,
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
    ? rangedEvs.filter((ev) => getExpresionRubricSignature(ev).sig === activeSig)
    : rangedEvs.slice();
  const studentOptions = Array.from(new Set(groupCompatEvs.map((e) => e.studentName))).sort((a, b) => a.localeCompare(b, 'es'));
  const selectedStudent = ui.analyticsStudent !== 'all' && studentOptions.includes(ui.analyticsStudent)
    ? ui.analyticsStudent
    : 'all';
  const focusEvs = selectedStudent === 'all'
    ? groupCompatEvs
    : groupCompatEvs.filter((e) => e.studentName === selectedStudent);

  return {
    modality: mod,
    allModEvs,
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
    const titleKey = String(ev.taskTitle || 'Actividad').trim().toLowerCase();
    const key = `${dk}::${titleKey}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        dateKey: dk,
        dateMs: ev.date || 0,
        title: ev.taskTitle || 'Actividad',
        shortLabel: `${formatShortDate(ev.date)} ${(ev.taskTitle || 'Act.').slice(0, 10)}`,
        evs: []
      });
    }
    map.get(key).evs.push(ev);
  });
  return Array.from(map.values()).sort((a, b) => a.dateMs - b.dateMs);
}

function computeClassAnalytics(listInput, modalityInput) {
  const mod = modalityInput === 'oral' ? 'oral' : 'escrita';
  const list = Array.isArray(listInput) ? listInput : getCourseEvaluations(state.activeCourseId, mod);
  const validScores = list.map((e) => e.totalGrade).filter(isValidScore);
  if (!list.length) {
    return { count: 0, validCount: 0, avg: null, passRate: null, uniqueStudents: 0, distribution: [], criteriaAvg: [], weakest: null, strongest: null };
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

  const criteriaAvg = computeCriteriaAverages(list, mod).sort((a, b) => a.media - b.media);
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
// UI HELPERS
// ============================================================================
const $ = (id) => document.getElementById(id);

function showToast(message, type = 'success') {
  const container = $('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  const cls = type === 'error'
    ? 'bg-rose-600/95 text-white border-rose-500'
    : type === 'info'
      ? 'bg-teal-700/95 text-white border-teal-600'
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
  $('icon-moon')?.classList.toggle('hidden', dark);
  $('icon-sun')?.classList.toggle('hidden', !dark);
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
  $('sidebar')?.classList.toggle('-translate-x-full', !open);
  $('mobile-sidebar-overlay')?.classList.toggle('hidden', !open);
}

function updateSidebarApiButton() {
  const btn = $('btn-open-ai-settings');
  const lbl = $('sidebar-api-label');
  if (!btn || !lbl) return;
  const hasKey = Boolean(String(state.privateAi.apiKey || '').trim());
  lbl.textContent = hasKey ? 'API AI Studio Activa' : 'Conectar API AI Studio';
  btn.className = hasKey
    ? 'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
    : 'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors bg-white dark:bg-zinc-800/80 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700/80';
}

function getCurrentAiModality() {
  return ui.activeView === 'designer' ? ui.designerModality : ui.evalModality;
}

function styleSegmentButtons(selector, attr, activeValue) {
  document.querySelectorAll(selector).forEach((btn) => {
    const val = btn.getAttribute(attr);
    const active = val === activeValue;
    btn.className = `${selector.slice(1)} px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
      active
        ? 'bg-white dark:bg-zinc-800 text-teal-700 dark:text-white shadow-sm'
        : 'text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200'
    }`;
  });
}

// ============================================================================
// RENDERIZADO: SIDEBAR, TOPBAR Y NAVEGACIÓN
// ============================================================================
function renderNavAndHeader() {
  const activeCourse = getActiveCourse();
  const courseEvals = getCourseEvaluations();
  const currentMod = getCurrentAiModality();

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const active = ui.activeView === btn.getAttribute('data-view');
    btn.className = `nav-btn w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ${
      active
        ? 'bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 dark:ring-1 dark:ring-teal-500/30'
        : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70 hover:text-slate-900 dark:hover:text-zinc-100'
    }`;
  });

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
          ? 'bg-teal-100 dark:bg-teal-500/25 text-teal-700 dark:text-teal-200'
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
          ? 'bg-teal-100 dark:bg-teal-500/25 text-teal-700 dark:text-teal-200'
          : 'bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400'
      }`;
    } else {
      bDes.className = 'hidden';
    }
  }

  $('topbar-course-name').textContent = activeCourse.name;
  $('topbar-cycle-badge').textContent = `Decreto 61/2022 · ${activeCourse.cycle}`;
  const subtitleMap = {
    evaluate: `${MODALITY_META[ui.evalModality].label} · ${ui.activeRubric ? ui.activeRubric.title : ''}`,
    students: `${new Set(courseEvals.map((e) => e.studentName)).size} alumnos/as · ${courseEvals.length} evaluaciones`,
    analytics: 'Radiografía del grupo-clase por modalidad y criterios',
    designer: `Editando rúbrica de ${MODALITY_META[ui.designerModality].label}`
  };
  $('topbar-subtitle').textContent = subtitleMap[ui.activeView] || '';

  const hasUndo = Boolean(ui.previousRubrics[currentMod]);
  const undoBtn = $('btn-undo-rubric');
  if (undoBtn) {
    undoBtn.classList.toggle('hidden', !hasUndo);
    undoBtn.classList.toggle('sm:flex', hasUndo);
  }

  const attCount = $('ai-attached-count');
  if (attCount) {
    attCount.textContent = String(ui.attachedFiles.length);
    attCount.classList.toggle('hidden', ui.attachedFiles.length === 0);
  }

  // Lista de cursos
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
        ? 'bg-teal-500 text-white'
        : 'bg-teal-50 dark:bg-zinc-800 text-teal-700 dark:text-teal-400';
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
              <div class="text-[11px] truncate ${subCls}">${escapeHtml(course.cycle)} · ${count} ${count === 1 ? 'eval.' : 'evals.'}</div>
            </div>
          </div>
          ${delBtn}
        </div>
      `;
    }).join('');
  }

  ['evaluate', 'students', 'analytics', 'designer'].forEach((v) => {
    $(`view-${v}`)?.classList.toggle('hidden', ui.activeView !== v);
  });
  $('floating-score-bar')?.classList.toggle('hidden', ui.activeView !== 'evaluate');
  updateSidebarApiButton();
}

// ============================================================================
// RENDERIZADO: VISTA 1 · EVALUAR (ORAL / ESCRITA)
// ============================================================================
function renderEvaluateView() {
  const isDark = Boolean(state.config.darkMode);
  const mod = ui.evalModality;
  const rubric = ui.activeRubric || getActiveCourse().rubrics[mod];
  const numLevels = (rubric.levelLabels && rubric.levelLabels.length) || 5;
  const totalWeight = getTotalWeight(rubric);
  const weightBase = totalWeight > 0 ? totalWeight : 100;

  // Estilo pestañas Oral / Escrita
  document.querySelectorAll('.eval-modality-tab').forEach((btn) => {
    const m = btn.getAttribute('data-eval-modality');
    const active = m === mod;
    const activeStyle = m === 'oral'
      ? 'bg-teal-600 text-white shadow-sm'
      : 'bg-indigo-600 text-white shadow-sm';
    btn.className = `eval-modality-tab flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-bold transition-all ${
      active ? activeStyle : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70'
    }`;
  });

  $('eval-form-mode-label').textContent = ui.editingId
    ? `Editando Evaluación · ${MODALITY_META[mod].label}`
    : `Nueva Evaluación · ${MODALITY_META[mod].label}`;
  $('eval-task-title').placeholder = MODALITY_META[mod].placeholderTask;
  $('eval-snapshot-banner').classList.toggle('hidden', !ui.editingSnapshotActive);

  const warnBtn = $('btn-eval-weight-warning');
  if (warnBtn) {
    warnBtn.classList.toggle('hidden', totalWeight === 100);
    warnBtn.textContent = `Pesos: ${totalWeight}% · Ajustar a 100%`;
  }

  const dl = $('existing-students-list');
  if (dl) {
    const uniqueNames = getAllKnownCodesForCourse(getActiveCourse());
    dl.innerHTML = uniqueNames.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('');
  }
  renderEvalSupportChips();

  const listEl = $('evaluate-criteria-list');
  if (listEl) {
    listEl.innerHTML = renderRubricMatrixTable({
      rubric,
      scores: ui.scores,
      showPartialScore: true,
      totalWeight: weightBase,
      caption: rubric.title || `Rúbrica de ${MODALITY_META[mod].label}`,
      headerNote: `${rubric.title || MODALITY_META[mod].label} · Escala de ${numLevels} niveles · Ponderación: ${totalWeight}%`,
      getCellAttrs: (crit, levelVal) => `data-score-crit="${escapeHtml(crit.id)}" data-score-level="${levelVal}"`
    });
  }

  updateFloatingScoreBar();
}

function updateFloatingScoreBar() {
  const isDark = Boolean(state.config.darkMode);
  const rubric = ui.activeRubric || getActiveCourse().rubrics[ui.evalModality];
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

  $('btn-eval-clear')?.classList.toggle('hidden', !(studentName || taskTitle || Object.keys(ui.scores).length > 0 || comment));

  const saveBtn = $('btn-save-evaluation');
  const saveLbl = $('btn-save-eval-label');
  if (saveBtn) {
    saveBtn.disabled = !isFormComplete;
    saveBtn.className = isFormComplete
      ? 'flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-sm bg-teal-600 hover:bg-teal-700 text-white shadow-teal-500/25'
      : 'flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-sm bg-slate-200 dark:bg-zinc-800 text-slate-400 dark:text-zinc-500 cursor-not-allowed';
  }
  if (saveLbl) saveLbl.textContent = ui.editingId ? 'Actualizar Evaluación' : 'Guardar Evaluación';
}

// ============================================================================
// RENDERIZADO: VISTA 2 · ALUMNADO / HISTÓRICO
// ============================================================================
function renderStudentsView() {
  const isDark = Boolean(state.config.darkMode);
  const activeCourse = getActiveCourse();
  styleSegmentButtons('.students-filter-btn', 'data-students-filter', ui.studentsFilter);

  const { groups, sortedStudents, filteredCount, totalInCourse } = getGroupedEvaluations(ui.studentsFilter);

  const csvBtn = $('btn-export-csv-course');
  const csvLbl = $('btn-export-csv-label');
  const cutoutsBtn = $('btn-export-cutouts');
  if (csvBtn) csvBtn.disabled = totalInCourse === 0;
  if (cutoutsBtn) cutoutsBtn.disabled = totalInCourse === 0;
  if (csvLbl) csvLbl.textContent = `Exportar Excel (${activeCourse.name})`;

  const csvAllBtn = $('btn-export-csv-all');
  if (csvAllBtn) {
    const showAll = state.courses.length > 1 && state.evaluations.length > totalInCourse;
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
            <button type="button" data-quick-eval-code="${escapeHtml(code)}" class="text-[11px] font-bold text-teal-600 dark:text-teal-400 hover:underline">Evaluar →</button>
          </div>`;
        }).join('')}
      </div>
    </div>
  ` : '';

  if (!sortedStudents.length) {
    container.innerHTML = pendingHtml + `
      <div class="rounded-2xl border border-dashed p-12 text-center space-y-3 bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-800">
        <h3 class="font-bold text-base">${filteredCount === 0 ? `Sin evaluaciones para este filtro en ${escapeHtml(activeCourse.name)}` : 'Sin resultados para tu búsqueda'}</h3>
        <p class="text-sm max-w-md mx-auto text-slate-500 dark:text-zinc-400">
          Prueba cambiando el filtro de modalidad (Todas / Oral / Escrita) o registra una nueva evaluación.
        </p>
        <button type="button" data-go-evaluate class="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-teal-600 hover:bg-teal-700 text-white">Ir a Evaluar</button>
      </div>
    `;
    return;
  }

  container.innerHTML = pendingHtml + sortedStudents.map((student) => {
    const list = groups[student];
    const avg = list.reduce((s, e) => s + (e.totalGrade || 0), 0) / list.length;
    const avgOff = getOfficialGrade(avg);
    const oralCount = list.filter((e) => e.modality === 'oral').length;
    const escCount = list.filter((e) => e.modality === 'escrita').length;

    const rowsHtml = list.map((ev) => {
      const off = getOfficialGrade(ev.totalGrade || 0);
      const dateStr = new Date(ev.date).toLocaleDateString('es-ES');
      const mMeta = MODALITY_META[ev.modality === 'escrita' ? 'escrita' : 'oral'];
      const adaptBadge = ev.adaptationType && ev.adaptationType !== 'Estándar'
        ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300">${escapeHtml(ev.adaptationType)}</span>`
        : '';
      return `
        <div class="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-zinc-800/60 transition-colors">
          <div class="min-w-0 space-y-0.5">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${isDark ? mMeta.badgeDark : mMeta.badgeLight}">${mMeta.short}</span>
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
              <button type="button" data-word-eval="${escapeHtml(ev.id)}" title="Exportar a Word (.doc)" class="p-2 rounded-lg text-teal-600 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-500/15 transition-colors">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
              </button>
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
            <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-500 to-emerald-600 text-white font-bold text-sm flex items-center justify-center shadow-sm">${escapeHtml(getInitials(student))}</div>
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="font-bold text-base">${escapeHtml(student)}</h3>
                ${renderSupportChipsHtml(getStudentSupportTags(coreData, student, activeCourse.name), { compact: true })}
                <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full border tabular-nums ${isDark ? avgOff.badgeDark : avgOff.badgeLight}">Media ${avg.toFixed(2)} · ${avgOff.code}</span>
              </div>
              <p class="text-xs text-slate-500 dark:text-zinc-400">${oralCount} oral · ${escCount} escrita</p>
            </div>
          </div>
          <button type="button" data-open-evo="${escapeHtml(student)}" class="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white shadow-sm transition-colors">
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
      noteEl.innerHTML = `<div class="sd-compat-note is-warn">Se detectan ${data.signatures.length} rúbricas/escalas de ${MODALITY_META[data.modality].label}. Se filtran por separado.</div>`;
    } else if (data.activeSigInfo) {
      noteEl.innerHTML = `<div class="sd-compat-note">Modalidad ${MODALITY_META[data.modality].short} · ${data.activeSigInfo.levelsCount} niveles · ${data.groupCompatEvs.length} registro(s).</div>`;
    } else {
      noteEl.innerHTML = '';
    }
  }
}

// ============================================================================
// RENDERIZADO: VISTA 3 · ANALÍTICA DE AULA (ORAL VS ESCRITA SEPARADAS)
// ============================================================================
function renderAnalyticsView() {
  if (ui.analyticsFilter !== 'oral' && ui.analyticsFilter !== 'escrita') {
    const hasEscrita = getCourseEvaluations(state.activeCourseId, 'escrita').length > 0;
    const hasOral = getCourseEvaluations(state.activeCourseId, 'oral').length > 0;
    ui.analyticsFilter = hasEscrita || !hasOral ? 'escrita' : 'oral';
  }
  styleSegmentButtons('.analytics-filter-btn', 'data-analytics-filter', ui.analyticsFilter);
  const activeCourse = getActiveCourse();
  const data = getAnalyticsFilteredData();

  $('analytics-empty')?.classList.toggle('hidden', data.allModEvs.length > 0);
  $('analytics-content')?.classList.toggle('hidden', data.allModEvs.length === 0);
  const modLabel = MODALITY_META[data.modality].label;
  $('analytics-empty-title').textContent = `Todavía no hay datos analíticos de ${modLabel} en ${activeCourse.name}`;

  if (!data.allModEvs.length) {
    destroyChart('classDist');
    destroyChart('classCriteria');
    destroyChart('classProgression');
    destroyChart('criteriaProgression');
    return;
  }

  populateAnalyticsFilters(data);

  const theme = getChartTheme();
  const modColor = data.modality === 'oral' ? theme.oral : theme.escrita;
  const analytics = computeClassAnalytics(data.focusEvs, data.modality);
  const groupSessions = buildSessionBuckets(data.groupCompatEvs);
  const sessionTrendValues = groupSessions.map((sess) => {
    const src = data.selectedStudent === 'all'
      ? sess.evs
      : sess.evs.filter((e) => e.studentName === data.selectedStudent);
    return meanOrNull(src.map((e) => e.totalGrade), 2);
  });
  const trend = computeTrend(sessionTrendValues, { unit: 'pts', decimals: 1 });

  const knownRoster = typeof getAllKnownCodesForCourse === 'function' ? getAllKnownCodesForCourse(activeCourse) : (activeCourse.rosterCodes || []);
  const totalCodes = new Set([...knownRoster, ...data.groupCompatEvs.map((e) => e.studentName)]).size;
  const evalCodesCount = new Set(data.groupCompatEvs.map((e) => e.studentName)).size;
  const evalPct = totalCodes ? Math.round((evalCodesCount / totalCodes) * 100) : 0;
  const pendingCodes = Math.max(0, totalCodes - evalCodesCount);

  const band = getOfficialBandCode(analytics.avg);
  renderKpiStrip($('analytics-kpi-strip'), [
    {
      label: data.selectedStudent === 'all' ? `Media ${MODALITY_META[data.modality].short}` : `${data.selectedStudent} · ${MODALITY_META[data.modality].short}`,
      value: isValidScore(analytics.avg) ? formatDecimal(analytics.avg, 2) : '—',
      badge: band !== '—' ? band : null,
      badgeType: !isValidScore(analytics.avg) ? 'muted' : (analytics.avg >= 7 ? 'up' : (analytics.avg >= 5 ? 'flat' : 'down')),
      sub: isValidScore(analytics.passRate) ? `${Math.round(analytics.passRate)}% aprobado (≥5,0)` : 'Sin notas válidas',
      valueColor: modColor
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
      sub: `${pendingCodes} código(s) sin evaluar en ${MODALITY_META[data.modality].short}`
    }
  ]);

  $('kpi-class-strong').textContent = analytics.strongest ? analytics.strongest.fullName : '—';
  $('kpi-class-strong-avg').textContent = analytics.strongest ? `Media: ${formatDecimal(analytics.strongest.media, 2)} / 10 (n=${analytics.strongest.count})` : '—';
  $('kpi-class-weak').textContent = analytics.weakest ? analytics.weakest.fullName : '—';
  $('kpi-class-weak-avg').textContent = analytics.weakest ? `Media: ${formatDecimal(analytics.weakest.media, 2)} / 10 (n=${analytics.weakest.count})` : '—';

  const progDesc = $('analytics-prog-desc');
  if (progDesc) {
    progDesc.textContent = data.selectedStudent === 'all'
      ? `Media global de ${modLabel} por sesión (línea por delante de barras).`
      : `Evolución de ${data.selectedStudent} en ${modLabel} frente a la media del grupo.`;
  }

  renderAnalyticsCharts(analytics, data, groupSessions);
}

function renderAnalyticsCharts(analyticsInput, dataInput, sessionsInput) {
  if (typeof window.Chart === 'undefined') return;
  const data = dataInput || getAnalyticsFilteredData();
  const analytics = analyticsInput || computeClassAnalytics(data.focusEvs, data.modality);
  const groupSessions = sessionsInput || buildSessionBuckets(data.groupCompatEvs);
  const theme = getChartTheme();
  const modColor = data.modality === 'oral' ? theme.oral : theme.escrita;
  const modSoft = data.modality === 'oral' ? 'rgba(13,148,136,0.16)' : 'rgba(79,70,229,0.16)';

  // Gráfica 1: Progresión temporal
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
        text: `Registra actividades de ${MODALITY_META[data.modality].label} en al menos dos fechas con la misma rúbrica.`
      });
    } else {
      setChartEmptyState(progCanvas, progEmpty, null);
      const datasets = data.selectedStudent !== 'all'
        ? [
            createLineDataset({ label: `${data.selectedStudent} (${MODALITY_META[data.modality].short})`, data: studentMeans, color: modColor, order: CHART_LAYERS.LINE_PRIMARY }),
            createRefLineDataset({ label: `Media grupo (${MODALITY_META[data.modality].short})`, data: groupMeans, color: theme.ref, order: CHART_LAYERS.LINE_REFERENCE })
          ]
        : [
            createBarDataset({ label: 'Media sesión (barra)', data: groupMeans, backgroundColor: modSoft, borderColor: modColor, borderWidth: 1, maxBarThickness: 32, order: CHART_LAYERS.BAR_PRIMARY }),
            createLineDataset({ label: `Tendencia grupo (${MODALITY_META[data.modality].short})`, data: groupMeans, color: modColor, order: CHART_LAYERS.LINE_PRIMARY })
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
    const sigCrits = (data.activeSigInfo && data.activeSigInfo.criteria) || [];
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
        text: `Añade una segunda evaluación de ${MODALITY_META[data.modality].label} para ver la tendencia por destreza.`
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
                label: (ctx) => isValidScore(ctx.parsed.y) ? `${ctx.dataset.label}: ${formatDecimal(ctx.parsed.y, 2)} / 10` : `${ctx.dataset.label}: Sin dato`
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
            label: 'Evaluaciones',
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
                  return `${n} evaluaciones (${pct}%)`;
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

  // Gráfica 4: Media por criterio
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
            label: MODALITY_META[data.modality].label,
            data: analytics.criteriaAvg.map((c) => c.media),
            backgroundColor: modColor,
            borderRadius: 8,
            maxBarThickness: 22,
            order: CHART_LAYERS.BAR_PRIMARY
          })]
        },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          indexAxis: 'y',
          plugins: {
            legend: { display: true },
            sdReference: { lines: [{ axis: 'x', value: 5, color: theme.threshold, label: 'SU' }] },
            tooltip: {
              callbacks: {
                title: (items) => analytics.criteriaAvg[items[0].dataIndex].fullName,
                label: (ctx) => `${formatDecimal(ctx.parsed.x, 2)} / 10 (n=${analytics.criteriaAvg[ctx.dataIndex].count})`
              }
            }
          },
          scales: {
            x: { min: 0, max: 10, ticks: { color: theme.tick, font: { size: 11 } }, grid: { color: theme.grid } },
            y: { ticks: { color: theme.text, font: { size: 10.5 } }, grid: { display: false } }
          }
        })
      });
    }
  }
}

// ============================================================================
// RENDERIZADO: VISTA 4 · DISEÑADOR Y PLANTILLAS SEPARADAS POR MODALIDAD
// ============================================================================
function updateDesignerWeightUI() {
  const totalWeight = getTotalWeight(ui.activeRubric);
  const badge = $('designer-weight-badge');
  const balBtn = $('btn-designer-balance');
  if (badge) {
    badge.textContent = `Suma total: ${totalWeight}%`;
    badge.className = totalWeight === 100
      ? 'text-xs font-bold px-3 py-1 rounded-full border bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
      : 'text-xs font-bold px-3 py-1 rounded-full border bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/30';
  }
  balBtn?.classList.toggle('hidden', totalWeight === 100);
}

function renderDesignerView() {
  const activeCourse = getActiveCourse();
  const mod = ui.designerModality;
  const rubric = ui.activeRubric || activeCourse.rubrics[mod];
  const numLevels = (rubric.levelLabels && rubric.levelLabels.length) || 5;

  document.querySelectorAll('.designer-modality-tab').forEach((btn) => {
    const m = btn.getAttribute('data-designer-modality');
    const active = m === mod;
    const activeStyle = m === 'oral' ? 'bg-teal-600 text-white shadow-sm' : 'bg-indigo-600 text-white shadow-sm';
    btn.className = `designer-modality-tab flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-bold transition-all ${
      active ? activeStyle : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70'
    }`;
  });

  $('designer-heading').textContent = `Diseñador · ${MODALITY_META[mod].label} (${activeCourse.name})`;
  $('designer-reset-label').textContent = `Base ${activeCourse.cycle} (${MODALITY_META[mod].short})`;
  $('designer-title-input').value = rubric.title || '';
  $('designer-subtitle-input').value = rubric.subtitle || '';
  $('designer-num-levels').textContent = String(numLevels);
  $('designer-levels-heading').textContent = `Nombres de los ${numLevels} Indicadores de Logro`;
  $('designer-template-name').placeholder = MODALITY_META[mod].placeholderTpl;

  updateDesignerWeightUI();

  const labelsEl = $('designer-level-labels');
  if (labelsEl) {
    labelsEl.innerHTML = rubric.levelLabels.map((lbl, idx) => `
      <div class="space-y-1">
        <span class="text-[10px] font-bold uppercase text-slate-400 dark:text-zinc-500">Nivel ${idx + 1}</span>
        <input type="text" data-level-label-idx="${idx}" value="${escapeHtml(lbl)}" class="w-full px-3 py-1.5 rounded-lg border text-xs font-semibold bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/15" />
      </div>
    `).join('');
  }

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
  const mod = ui.designerModality;
  const otherMod = mod === 'oral' ? 'escrita' : 'oral';
  const filtered = state.templates.filter((t) => t.modality === mod);
  const otherCount = state.templates.filter((t) => t.modality === otherMod).length;

  $('designer-templates-modality-label').textContent = MODALITY_META[mod].label;
  $('designer-templates-count').textContent = String(filtered.length);
  $('designer-templates-other-count').textContent = `${MODALITY_META[otherMod].short}: ${otherCount} guardada(s)`;

  const el = $('designer-templates-list');
  if (!el) return;
  if (!filtered.length) {
    el.innerHTML = `<div class="col-span-full text-xs text-slate-500 dark:text-zinc-400 italic py-2">Aún no hay plantillas guardadas para ${MODALITY_META[mod].label}.</div>`;
    return;
  }
  el.innerHTML = filtered.map((tpl) => `
    <div class="p-3.5 rounded-xl border bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200/70 dark:border-zinc-800 flex items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="text-sm font-bold truncate">${escapeHtml(tpl.name)}</div>
        <div class="text-xs text-slate-500 dark:text-zinc-400">
          ${tpl.cycle ? `${escapeHtml(tpl.cycle)} · ` : ''}${tpl.rubric.criteria.length} criterios · ${tpl.rubric.levelLabels.length} niveles
        </div>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button type="button" data-load-tpl="${escapeHtml(tpl.id)}" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white">Cargar</button>
        <button type="button" data-delete-tpl="${escapeHtml(tpl.id)}" class="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg" title="Eliminar plantilla">
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
        </button>
      </div>
    </div>
  `).join('');
}

function persistRubricToCourse(modality, nextRubric, opts = {}) {
  const pushUndo = opts.pushUndo !== false;
  const active = getActiveCourse();
  if (pushUndo && active.rubrics[modality]) {
    ui.previousRubrics[modality] = deepClone(active.rubrics[modality]);
  }
  const clean = deepClone({ ...nextRubric, modality });
  const idx = state.courses.findIndex((c) => c.id === active.id);
  if (idx !== -1) {
    state.courses[idx] = {
      ...state.courses[idx],
      rubrics: { ...state.courses[idx].rubrics, [modality]: clean },
      updatedAt: Date.now()
    };
  }
  if (!ui.editingSnapshotActive && ((ui.activeView === 'designer' && ui.designerModality === modality) || (ui.activeView !== 'designer' && ui.evalModality === modality))) {
    ui.activeRubric = deepClone(clean);
  }
  saveState({ touchUpdatedAt: true, syncCloud: true });
}

function scheduleDesignerSave() {
  clearTimeout(designerSaveTimer);
  designerSaveTimer = setTimeout(() => {
    const active = getActiveCourse();
    const mod = ui.designerModality;
    const idx = state.courses.findIndex((c) => c.id === active.id);
    if (idx !== -1 && ui.activeRubric) {
      state.courses[idx] = {
        ...state.courses[idx],
        rubrics: { ...state.courses[idx].rubrics, [mod]: deepClone({ ...ui.activeRubric, modality: mod }) },
        updatedAt: Date.now()
      };
      saveState({ touchUpdatedAt: true, syncCloud: true });
    }
  }, 450);
}

// ============================================================================
// MODAL DE EVOLUCIÓN DEL ALUMNO
// ============================================================================
function getCompatibleEvolutionHistory(studentName, modality) {
  const mod = modality === 'oral' ? 'oral' : 'escrita';
  const all = getStudentHistory(studentName, mod);
  if (!all.length) return { history: [], groupCompat: [], excludedCount: 0, modality: mod };
  const latestSig = getExpresionRubricSignature(all[all.length - 1]).sig;
  const history = all.filter((ev) => getExpresionRubricSignature(ev).sig === latestSig);
  const groupCompat = getCourseEvaluations(state.activeCourseId, mod).filter((ev) => getExpresionRubricSignature(ev).sig === latestSig);
  return { history, groupCompat, excludedCount: all.length - history.length, modality: mod };
}

function openEvolutionModal(studentName) {
  ui.compareStudent = studentName;
  const hasEscrita = getStudentHistory(studentName, 'escrita').length > 0;
  const hasOral = getStudentHistory(studentName, 'oral').length > 0;
  ui.evoFilter = hasEscrita || !hasOral ? 'escrita' : 'oral';
  const activeCourse = getActiveCourse();
  $('evo-avatar').textContent = getInitials(studentName);
  $('evo-title').textContent = `Evolución de ${studentName}`;
  $('evo-subtitle').textContent = `${activeCourse.name} · ${activeCourse.cycle} · Decreto 61/2022`;

  const scopedKey = `${activeCourse.id}__${sanitizeDocId(studentName)}`;
  const legacyKey = sanitizeDocId(studentName);
  $('evo-comment-input').value =
    (state.studentReports[scopedKey] && state.studentReports[scopedKey].comment) ||
    (state.studentReports[legacyKey] && state.studentReports[legacyKey].comment) ||
    '';

  openModal('modal-evolution');
  renderEvolutionContent();
}

function renderEvolutionContent() {
  if (!ui.compareStudent) return;
  if (ui.evoFilter !== 'oral' && ui.evoFilter !== 'escrita') ui.evoFilter = 'escrita';
  styleSegmentButtons('.evo-filter-btn', 'data-evo-filter', ui.evoFilter);
  const isDark = Boolean(state.config.darkMode);
  const { history, groupCompat, excludedCount, modality } = getCompatibleEvolutionHistory(ui.compareStudent, ui.evoFilter);

  $('evo-empty-msg')?.classList.toggle('hidden', history.length > 0);
  $('evo-body')?.classList.toggle('hidden', history.length === 0);
  $('evo-radar-hint').textContent = `Media por criterios (${MODALITY_META[modality].label}) frente al grupo`;

  const compatEl = $('evo-compat-note');
  if (compatEl) {
    if (excludedCount > 0) {
      compatEl.className = 'sd-compat-note is-warn';
      compatEl.textContent = `Se excluyen ${excludedCount} evaluación(es) de ${MODALITY_META[modality].short} con rúbrica anterior para mantener homogeneidad.`;
    } else {
      compatEl.className = 'hidden';
      compatEl.textContent = '';
    }
  }

  if (!history.length) {
    destroyChart('studentTimeline');
    destroyChart('studentRadar');
    return;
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
    if (subEl) subEl.textContent = trend.status === 'insufficient' ? 'Se necesitan ≥2 evals.' : 'Vs. evaluación anterior';
  }

  renderEvolutionCharts(history, groupCompat, modality);
}

function renderEvolutionCharts(historyInput, groupInput, modalityInput) {
  if (!ui.compareStudent || typeof window.Chart === 'undefined') return;
  const ctx = historyInput
    ? { history: historyInput, groupCompat: groupInput || [], modality: modalityInput || ui.evoFilter }
    : getCompatibleEvolutionHistory(ui.compareStudent, ui.evoFilter);
  const { history, groupCompat, modality } = ctx;
  if (!history.length) return;

  const theme = getChartTheme();
  const modColor = modality === 'oral' ? theme.oral : theme.escrita;
  const modSoft = modality === 'oral' ? 'rgba(13,148,136,0.18)' : 'rgba(79,70,229,0.18)';

  const timelineCanvas = $('chart-student-timeline');
  const timelineEmpty = $('empty-student-timeline');
  if (timelineCanvas) {
    destroyChart('studentTimeline');
    if (history.length < 2) {
      setChartEmptyState(timelineCanvas, timelineEmpty, {
        title: 'Se necesitan al menos 2 evaluaciones para trazar la tendencia',
        text: `Solo hay 1 registro de ${MODALITY_META[modality].label} (${formatDecimal(history[0].totalGrade, 2)}/10).`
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
        const same = groupCompat.filter((g) => toDateKey(g.date) === dk && String(g.taskTitle || '').trim().toLowerCase() === tk);
        return same.length >= 2 ? meanOrNull(same.map((g) => g.totalGrade), 2) : groupMeanAll;
      });

      charts.studentTimeline = new window.Chart(timelineCanvas, {
        type: 'bar',
        data: {
          labels,
          datasets: [
            createBarDataset({ label: 'Nota', data: values, backgroundColor: modSoft, borderColor: modColor, borderWidth: 1, maxBarThickness: 32, order: CHART_LAYERS.BAR_PRIMARY }),
            createRefLineDataset({ label: `Media grupo (${MODALITY_META[modality].short})`, data: groupRefValues, color: theme.ref, order: CHART_LAYERS.LINE_REFERENCE }),
            createLineDataset({ label: ui.compareStudent, data: values, color: modColor, order: CHART_LAYERS.LINE_PRIMARY })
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
                  return `[${MODALITY_META[modality].short}] ${history[idx].taskTitle} (${dates[idx]})`;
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

  const radarData = computeCriteriaAverages(history, modality);
  const groupRadarMap = new Map(computeCriteriaAverages(groupCompat, modality).map((r) => [r.fullName, r.media]));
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
        labels: radarData.map((r) => (r.fullName.length > 18 ? `${r.fullName.slice(0, 17)}…` : r.fullName)),
        datasets: [
          {
            label: ui.compareStudent,
            data: radarData.map((r) => r.media),
            borderColor: modColor,
            backgroundColor: modSoft,
            borderWidth: 2.5,
            pointBackgroundColor: modColor,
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
            pointLabels: { color: theme.text, font: { size: 9.5 } }
          }
        }
      })
    });
  } else {
    destroyChart('studentRadar');
    radarWrap?.classList.add('hidden');
    if (radarFallback) {
      radarFallback.classList.remove('hidden');
      radarFallback.style.display = 'flex';
    }
  }
}

function renderActiveCharts() {
  if (ui.activeView === 'analytics') renderAnalyticsView();
  if (ui.compareStudent) renderEvolutionContent();
}

// ============================================================================
// COPILOTO IA (VISTA PREVIA / CONFIRMACIÓN + AbortController 60s)
// ============================================================================
function renderAiDrawer() {
  const activeCourse = getActiveCourse();
  const mod = getCurrentAiModality();
  const modLabel = MODALITY_META[mod].label;

  $('ai-drawer-subtitle').textContent = `${modLabel} · ${activeCourse.grade} (${activeCourse.cycle}) · Decreto 61/2022`;

  const isMod = ui.aiMode === 'modify_rubric';
  const activeCls = 'py-2 px-3 rounded-lg text-xs font-bold transition-all bg-white dark:bg-zinc-800 text-teal-700 dark:text-white shadow-sm';
  const idleCls = 'py-2 px-3 rounded-lg text-xs font-bold transition-all text-slate-500 dark:text-zinc-400';
  $('ai-mode-modify').className = isMod ? activeCls : idleCls;
  $('ai-mode-grade').className = isMod ? idleCls : activeCls;

  $('ai-prompt-label').textContent = isMod
    ? `Instrucciones para adaptar la rúbrica de ${modLabel}`
    : `Notas o evidencias para evaluar (${modLabel})`;
  $('ai-prompt-input').placeholder = isMod
    ? (mod === 'oral'
        ? 'Ej: "Adapta la rúbrica para un debate sobre energías renovables en 4º EP con 4 niveles y pesos al 100%."'
        : 'Ej: "Adapta la rúbrica para evaluar una noticia escolar en 5º EP destacando titular, entradilla y ortografía."')
    : 'Ej: "Adjunto foto del borrador / guion de EP3-01. Sugiere niveles por criterio y un feedback formativo constructivo."';

  // Chips rápidos diferenciados por modalidad
  const chipsContainer = $('ai-quick-chips');
  if (isMod) {
    const chips = getAiQuickPrompts(mod, activeCourse.cycle);
    chipsContainer.innerHTML = chips.map((chip, idx) => `
      <button type="button" data-ai-chip="${idx}" class="text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border transition-colors bg-white dark:bg-zinc-800/80 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700/80">+ ${escapeHtml(chip.label)}</button>
    `).join('');
  } else {
    chipsContainer.innerHTML = `
      <button type="button" data-ai-chip="feedback_default" class="text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border transition-colors bg-white dark:bg-zinc-800/80 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700/80">+ Evaluar y redactar feedback formativo (${escapeHtml(modLabel)})</button>
    `;
  }

  // Archivos adjuntos
  $('ai-files-list').innerHTML = ui.attachedFiles.map((f) => `
    <div class="flex items-center justify-between gap-2.5 p-2 rounded-xl border bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200/70 dark:border-zinc-800">
      <div class="flex items-center gap-2.5 min-w-0">
        ${f.previewUrl
          ? `<img src="${f.previewUrl}" alt="${escapeHtml(f.name)}" class="w-9 h-9 rounded-lg object-cover border border-slate-300 dark:border-zinc-700 shrink-0" />`
          : `<div class="w-9 h-9 rounded-lg bg-teal-500/10 text-teal-600 flex items-center justify-center shrink-0 text-[10px] font-bold">DOC</div>`}
        <div class="min-w-0">
          <p class="text-xs font-semibold truncate">${escapeHtml(f.name)}</p>
          <p class="text-[10px] text-slate-400 dark:text-zinc-500">${(f.size / 1024).toFixed(0)} KB</p>
        </div>
      </div>
      <button type="button" data-remove-file="${escapeHtml(f.id)}" class="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10" title="Quitar archivo">✕</button>
    </div>
  `).join('');

  // Vista previa pendiente de confirmación
  const prevBox = $('ai-preview-box');
  if (ui.pendingAiRubric && isMod) {
    const prop = ui.pendingAiRubric;
    const sumW = getTotalWeight(prop.rubric);
    $('ai-preview-title').textContent = prop.rubric.title;
    $('ai-preview-meta').textContent = `${MODALITY_META[prop.modality].label} · ${prop.rubric.criteria.length} criterios · ${prop.rubric.levelLabels.length} niveles · Suma pesos: ${sumW}%`;
    $('ai-preview-explanation').textContent = prop.explanation || '';
    $('ai-preview-criteria').innerHTML = prop.rubric.criteria.map((c) => `
      <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/80 dark:bg-zinc-900/70 border border-amber-200/70 dark:border-zinc-700 text-xs">
        <span class="font-semibold truncate">${escapeHtml(c.name)}</span>
        <span class="font-bold text-teal-700 dark:text-teal-300 shrink-0">${Number(c.weight) || 0}%</span>
      </div>
    `).join('');
    prevBox.classList.remove('hidden');
  } else {
    prevBox.classList.add('hidden');
  }

  $('btn-ai-run').disabled = ui.aiLoading;
  $('btn-ai-run-label').textContent = ui.aiLoading
    ? 'Procesando...'
    : isMod ? 'Generar propuesta' : 'Evaluar y redactar';
  $('btn-ai-cancel').classList.toggle('hidden', !ui.aiLoading);

  const hasUndo = Boolean(ui.previousRubrics[mod]);
  $('ai-footer-undo')?.classList.toggle('hidden', !hasUndo);
  $('ai-footer-config')?.classList.toggle('hidden', hasUndo);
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
      reader.onload = () => resolve({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        mimeType: file.type || 'text/plain',
        size: file.size,
        kind: 'text',
        textContent: String(reader.result || '').slice(0, 25000)
      });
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
    throw new Error('Falta tu API Key de Google AI Studio. Configúrala en "Conectar API AI Studio".');
  }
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
      .map((m) => {
        const id = String(m.name || '').replace(/^models\//, '').trim();
        return { id, display: String(m.displayName || id).trim() };
      })
      .filter((m) => Boolean(m.id));

    if (!models.length) throw new Error('Google no devolvió modelos Gemini compatibles con generateContent.');

    const rank = (id) => {
      if (id === 'gemini-3.8-flash') return 0;
      if (id === 'gemini-3.5-flash-lite') return 1;
      if (id === 'gemini-4-hydrogen') return 2;
      if (/flash/i.test(id)) return 3;
      if (/pro/i.test(id)) return 4;
      return 5;
    };
    models.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));

    const select = $('cfg-gemini-model');
    if (select) {
      const prevValue = String(state.privateAi.model || select.value || DEFAULT_AI_MODEL).trim();
      $('detected-models-group')?.remove();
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
        if (state.privateAi.apiKey) lastRemotePrivateAi = { apiKey: state.privateAi.apiKey, model: chosen };
        savePrivateAi({ syncCloud: true });
      }
    }

    if (hint) hint.textContent = `${models.length} modelo(s) detectado(s) para tu clave API.`;
    showToast(`${models.length} modelo(s) Gemini disponibles detectados.`);
  } catch (err) {
    clearTimeout(timer);
    const msg = err?.name === 'AbortError' ? 'Tiempo de espera agotado (15 s).' : (err?.message || 'Error consultando modelos.');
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
    errBox.textContent = 'Escribe una instrucción o adjunta al menos un archivo.';
    errBox.classList.remove('hidden');
    return;
  }

  const activeCourse = getActiveCourse();
  const mod = getCurrentAiModality();
  const modLabel = MODALITY_META[mod].label;
  const rubric = ui.activeRubric || activeCourse.rubrics[mod];
  const numLevels = (rubric.levelLabels && rubric.levelLabels.length) || 5;
  const cycleContext = DECRETO_61_2022_BY_CYCLE[activeCourse.cycle] || DECRETO_61_2022_BY_CYCLE['2º Ciclo'];

  ui.aiLoading = true;
  ui.aiAbortController = new AbortController();
  if (ui.aiMode === 'modify_rubric') ui.pendingAiRubric = null;
  renderAiDrawer();

  try {
    if (ui.aiMode === 'modify_rubric') {
      const systemPrompt = `Eres un asesor pedagógico experto en Educación Primaria (Comunidad de Madrid).
Adapta una rúbrica de **${modLabel}** para ${activeCourse.grade} (${activeCourse.cycle}) conforme al marco legal:
${cycleContext}

REGLAS ESTRICTAS:
1. Mantén el enfoque específico de ${modLabel} (${mod === 'oral' ? 'debate, exposición, entrevista, teatro, podcast...' : 'cuento, carta, noticia, texto argumentativo, descripción...'}).
2. La suma de todos los "weight" (enteros) DEBE ser exactamente 100.
3. Todos los criterios deben tener exactamente el mismo número de descriptores en "levels" que elementos tenga "levelLabels" (entre 3 y 7).
4. Incluye siempre en "curriculumRef" la referencia exacta al Decreto 61/2022 para ${activeCourse.cycle} (recuerda: comunicación no verbal en producción oral es CE 3.1; interacción/escucha/turnos es CE 3.2).
5. Conserva los "id" existentes en los criterios que se mantengan o editen para no perder puntuaciones ya marcadas; asigna nuevos IDs únicamente a criterios nuevos.
6. En criterios de presentación o caligrafía, usa formulaciones inclusivas ("acorde a sus posibilidades individuales") que no penalicen dificultades grafomotoras.
7. Redacta cada descriptor siguiendo el estilo compacto y clásico de Cuadernos: frases breves, directas y escaneables en 1–2 segundos, centradas en evidencias observables claramente graduadas entre niveles (evita vaguedades como «bien», «regular», «algo» o «mucho»).
8. Devuelve estrictamente el JSON solicitado.`;

      const userText = `MODALIDAD: ${modLabel}\nCURSO: ${activeCourse.name} (${activeCourse.grade} · ${activeCourse.cycle})\nRÚBRICA ACTUAL:\n${JSON.stringify(rubric, null, 2)}\n\nINSTRUCCIÓN DEL DOCENTE:\n${promptText || `Adapta la rúbrica de ${modLabel} basándote en los archivos adjuntos.`}`;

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
      if (!parsed?.rubric?.criteria?.length || !parsed?.rubric?.levelLabels?.length) {
        throw new Error('La respuesta no contiene una estructura de rúbrica válida.');
      }

      const targetLen = parsed.rubric.levelLabels.length;
      const sanitized = {
        title: parsed.rubric.title || rubric.title,
        subtitle: parsed.rubric.subtitle || rubric.subtitle,
        modality: mod,
        levelLabels: parsed.rubric.levelLabels,
        criteria: parsed.rubric.criteria.map((c, idx) => ({
          id: c.id || `crit_${Date.now()}_${idx}`,
          name: c.name || `Criterio ${idx + 1}`,
          weight: Number(c.weight) || 0,
          curriculumRef: c.curriculumRef || `Decreto 61/2022 · ${activeCourse.cycle}`,
          levels: Array.from({ length: targetLen }, (_, lIdx) => (c.levels && c.levels[lIdx]) || `Nivel ${lIdx + 1}`)
        }))
      };

      // Guardar propuesta en vista previa (NO sobrescribir hasta confirmar)
      ui.pendingAiRubric = { modality: mod, rubric: sanitized, explanation: parsed.explanation || 'Propuesta generada.' };
      showToast('Revisa la vista previa antes de aplicar los cambios.', 'info');
    } else {
      const studentName = ($('eval-student-name')?.value || '').trim();
      const taskTitle = ($('eval-task-title')?.value || '').trim();
      const adaptation = $('eval-adaptation')?.value || 'Estándar';

      const systemPrompt = `Eres un docente especialista en Lengua Castellana de ${activeCourse.grade} (${activeCourse.cycle}) en la Comunidad de Madrid.
Marco curricular:
${cycleContext}

Evalúa la evidencia adjunta (texto, foto de redacción/guion o notas del docente) para la modalidad **${modLabel}**:
1. Sugiere el nivel de logro (1 a ${numLevels}) para CADA criterio de la rúbrica actual.
2. Redacta un feedback formativo constructivo, concreto y motivador para el alumno/a.
3. Respeta el enfoque inclusivo del Decreto 61/2022 (Arts. 14–16).`;

      const userText = `MODALIDAD: ${modLabel}\nCURSO: ${activeCourse.name}\nALUMNO/A: ${studentName || 'No indicado'}\nACTIVIDAD: ${taskTitle || 'Sin título'}\nADAPTACIÓN: ${adaptation}\nRÚBRICA ACTUAL (${numLevels} niveles):\n${JSON.stringify(rubric.criteria, null, 2)}\n\nOBSERVACIONES DEL DOCENTE:\n${promptText || 'Evalúa el archivo adjunto con esta rúbrica.'}`;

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
      resBox.textContent = `${parsed.summaryForTeacher}\n\nSe han pre-marcado los niveles y redactado el borrador de feedback formativo.`;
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
  const history = getStudentHistory(ui.compareStudent, ui.evoFilter);
  if (!history.length) return;

  const btn = $('btn-evo-ai');
  ui.evoAiLoading = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Analizando...'; }

  try {
    const summary = history.map((ev) => {
      const evMod = ev.modality === 'escrita' ? 'escrita' : 'oral';
      const fallbackCriteria = (activeCourse.rubrics && activeCourse.rubrics[evMod] && activeCourse.rubrics[evMod].criteria) || [];
      const snapCriteria = (ev.rubricSnapshot && Array.isArray(ev.rubricSnapshot.criteria) && ev.rubricSnapshot.criteria) || fallbackCriteria;
      const maxLvl = (ev.rubricSnapshot && ev.rubricSnapshot.levelLabels && ev.rubricSnapshot.levelLabels.length) || 5;
      return {
        modalidad: MODALITY_META[evMod].label,
        fecha: new Date(ev.date).toLocaleDateString('es-ES'),
        actividad: ev.taskTitle,
        notaSobre10: Number((ev.totalGrade || 0).toFixed(2)),
        calificacion: getOfficialGrade(ev.totalGrade || 0).label,
        adaptacion: ev.adaptationType || 'Estándar',
        observaciones: ev.teacherComment || 'Sin observaciones',
        criterios: snapCriteria.map((c) => ({
          criterio: c.name,
          nivelAlcanzado: `${(ev.scores && ev.scores[c.id]) || '-'}/${maxLvl}`
        }))
      };
    });

    const cycleContext = DECRETO_61_2022_BY_CYCLE[activeCourse.cycle] || DECRETO_61_2022_BY_CYCLE['2º Ciclo'];
    const systemPrompt = `Eres un tutor/a de ${activeCourse.grade} (${activeCourse.cycle}, Decreto 61/2022, Comunidad de Madrid).
Marco curricular de referencia (ajusta estrictamente las fortalezas, aspectos a reforzar y propuestas a este ciclo):
${cycleContext}

Redacta una valoración evolutiva breve, clara y constructiva en español sobre el desempeño del alumno/a en Expresión Oral y/o Escrita.
Estructura en 4 bloques cortos con texto plano limpio:
1. RESUMEN DE LA EVOLUCIÓN.
2. FORTALEZAS CONSOLIDADAS.
3. ASPECTOS A REFORZAR.
4. PROPUESTAS PRÁCTICAS PARA AULA Y FAMILIA.`;

    const payload = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: `Curso: ${activeCourse.name}\nAlumno/a: ${ui.compareStudent}\nFiltro: ${ui.evoFilter}\nHistorial:\n${JSON.stringify(summary, null, 2)}` }] }]
    };

    const text = await callGeminiAPI({ apiKey: state.privateAi.apiKey, model: state.privateAi.model, payload, timeoutMs: 60000 });
    const clean = text.trim();
    $('evo-comment-input').value = clean;
    saveStudentEvolutionComment(ui.compareStudent, clean);
    showToast('Análisis evolutivo generado y guardado.');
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
    banner.innerHTML = `<strong>Sincronización activa:</strong> conectado como <strong>${escapeHtml(user.email || user.uid)}</strong>. Los cambios se replican en tiempo real en <code>expresion_app/${escapeHtml(user.uid)}</code> con respaldo local inmediato.`;

    const btnSync = document.createElement('button');
    btnSync.type = 'button';
    btnSync.className = 'px-3.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition';
    btnSync.textContent = 'Sincronizar ahora';
    btnSync.addEventListener('click', () => cloudSync.pushNow().then(() => showToast('Nube actualizada.')));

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
    banner.className = 'p-3 rounded-xl border border-teal-200 dark:border-teal-500/30 bg-teal-50 dark:bg-teal-500/10 text-xs text-teal-900 dark:text-teal-200 leading-relaxed';
    banner.innerHTML = '<strong>Modo local aislado:</strong> todos tus datos se guardan solo en este dispositivo (<code>expresion_datos</code>) sin consultar ni escribir en la nube. Si eres el titular, inicia sesión con Google para sincronizar tus dispositivos.';

    const btnIn = document.createElement('button');
    btnIn.type = 'button';
    btnIn.className = 'px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition';
    btnIn.textContent = 'Iniciar sesión docente (Google)';
    btnIn.addEventListener('click', async () => {
      try {
        const res = await cloudSync.signInWithGoogle();
        if (!res.ok) { showToast('Añade primero una configuración de Firebase válida.', 'info'); return; }
        showToast('Sesión docente iniciada.');
      } catch (err) {
        showToast(`No se pudo iniciar sesión: ${err.code || err.message}`, 'error');
      }
    });
    controls.appendChild(btnIn);
  } else {
    banner.className = 'p-3 rounded-xl border border-teal-200 dark:border-teal-500/30 bg-teal-50 dark:bg-teal-500/10 text-xs text-teal-900 dark:text-teal-200 leading-relaxed';
    banner.innerHTML = '<strong>Modo local aislado activo:</strong> la app funciona sin nube guardando todo en <code>expresion_datos</code>.';
  }
}

function renderAddCourseModal() {
  const active = getActiveCourse();
  $('new-course-cycles-grid').innerHTML = ['1º Ciclo', '2º Ciclo', '3º Ciclo'].map((cycleLabel) => `
    <div class="p-3 rounded-xl border space-y-2 bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200/70 dark:border-zinc-800">
      <div class="text-[11px] font-bold uppercase text-teal-600 dark:text-teal-400">${cycleLabel}</div>
      <div class="grid grid-cols-2 gap-2">
        ${GRADE_CATALOG.filter((g) => g.cycle === cycleLabel).map((item) => {
          const sel = ui.newCourseGrade === item.grade;
          const cls = sel
            ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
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
  $('course-src-cycle-desc').textContent = `Rúbricas Oral y Escrita adaptadas por ley a ${ui.newCourseGrade}.`;
  $('course-src-clone-title').textContent = `Clonar rúbricas de ${active.name}`;

  const isCycle = ui.newCourseSource === 'cycle_default';
  $('btn-course-src-cycle').className = `p-3.5 rounded-xl border text-left transition-all ${
    isCycle ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400 dark:border-emerald-500/50' : 'bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200/70 dark:border-zinc-800'
  }`;
  $('btn-course-src-clone').className = `p-3.5 rounded-xl border text-left transition-all ${
    !isCycle ? 'bg-teal-50 dark:bg-teal-500/15 border-teal-400 dark:border-teal-500/50' : 'bg-slate-50/80 dark:bg-zinc-950/60 border-slate-200/70 dark:border-zinc-800'
  }`;

  const suffix = ($('new-course-group')?.value || '').trim();
  $('btn-confirm-create-course').textContent = `+ Crear ${suffix ? `${ui.newCourseGrade} · ${suffix}` : ui.newCourseGrade}`;
}

// ============================================================================
// CRUD: CURSOS, EVALUACIONES Y EXPORTACIONES (CON rubricSnapshot)
// ============================================================================
function selectCourse(courseId) {
  if (courseId === state.activeCourseId) { openMobileSidebar(false); return; }
  const target = state.courses.find((c) => c.id === courseId);
  if (!target) return;
  state.activeCourseId = courseId;
  ui.previousRubrics = { oral: null, escrita: null };
  ui.compareStudent = null;
  clearEvaluationForm();
  const mod = ui.activeView === 'designer' ? ui.designerModality : ui.evalModality;
  ui.activeRubric = deepClone(target.rubrics[mod]);
  saveState({ touchUpdatedAt: false, syncCloud: false });
  openMobileSidebar(false);
  renderAll();
}

function clearEvaluationForm() {
  ui.editingId = null;
  ui.editingSnapshotActive = false;
  ui.scores = {};
  ui.attachedFiles = [];
  if ($('eval-student-name')) $('eval-student-name').value = '';
  if ($('eval-task-title')) $('eval-task-title').value = '';
  if ($('eval-adaptation')) $('eval-adaptation').value = 'Estándar';
  if ($('eval-teacher-comment')) $('eval-teacher-comment').value = '';
  $('ai-error-box')?.classList.add('hidden');
  $('ai-response-box')?.classList.add('hidden');
  ui.activeRubric = deepClone(getActiveCourse().rubrics[ui.evalModality]);
}

function saveEvaluation() {
  const activeCourse = getActiveCourse();
  const mod = ui.evalModality;
  const rubric = ui.activeRubric || activeCourse.rubrics[mod];
  const studentName = ($('eval-student-name').value || '').trim();
  const taskTitle = ($('eval-task-title').value || '').trim();
  const adaptationType = $('eval-adaptation').value || 'Estándar';
  const teacherComment = ($('eval-teacher-comment').value || '').trim();

  if (!studentName || !taskTitle || rubric.criteria.some((c) => !ui.scores[c.id])) {
    showToast('Completa alumno/a, actividad y selecciona todos los criterios.', 'error');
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
    modality: mod,
    studentName,
    taskTitle,
    adaptationType,
    scores: deepClone(ui.scores),
    totalGrade,
    officialGrade: getOfficialGrade(totalGrade).code,
    teacherComment,
    attachedFilesMeta: ui.attachedFiles.map((f) => ({ name: f.name, mimeType: f.mimeType })),
    // Instantánea inmutable de la rúbrica y niveles usados en ese momento
    rubricSnapshot: deepClone({
      title: rubric.title,
      modality: mod,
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
  const mod = ev.modality === 'escrita' ? 'escrita' : 'oral';
  ui.evalModality = mod;
  ui.editingId = ev.id;
  if (ev.rubricSnapshot && Array.isArray(ev.rubricSnapshot.criteria) && ev.rubricSnapshot.criteria.length) {
    ui.activeRubric = deepClone({
      title: ev.rubricSnapshot.title || getActiveCourse().rubrics[mod].title,
      subtitle: getActiveCourse().rubrics[mod].subtitle,
      modality: mod,
      levelLabels: ev.rubricSnapshot.levelLabels || DEFAULT_LEVEL_LABELS,
      criteria: ev.rubricSnapshot.criteria
    });
    ui.editingSnapshotActive = true;
  } else {
    ui.activeRubric = deepClone(getActiveCourse().rubrics[mod]);
    ui.editingSnapshotActive = false;
  }
  ui.scores = deepClone(ev.scores || {});
  $('eval-student-name').value = ev.studentName || '';
  $('eval-task-title').value = ev.taskTitle || '';
  $('eval-adaptation').value = ev.adaptationType || 'Estándar';
  $('eval-teacher-comment').value = ev.teacherComment || '';
  ui.activeView = 'evaluate';
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(`Editando "${ev.taskTitle}" (${MODALITY_META[mod].short}) con su rúbrica original.`, 'info');
}

function autoBalanceWeights() {
  const mod = ui.activeView === 'designer' ? ui.designerModality : ui.evalModality;
  const rubric = deepClone(ui.activeRubric || getActiveCourse().rubrics[mod]);
  if (!rubric.criteria.length) return;
  const sum = rubric.criteria.reduce((a, c) => a + (Number(c.weight) || 0), 0);
  if (sum <= 0) {
    const base = Math.floor(100 / rubric.criteria.length);
    rubric.criteria = rubric.criteria.map((c, idx) => ({ ...c, weight: idx === 0 ? 100 - base * (rubric.criteria.length - 1) : base }));
  } else {
    let running = 0;
    rubric.criteria = rubric.criteria.map((c, idx) => {
      if (idx === rubric.criteria.length - 1) return { ...c, weight: Math.max(1, 100 - running) };
      const w = Math.max(1, Math.round(((Number(c.weight) || 0) / sum) * 100));
      running += w;
      return { ...c, weight: w };
    });
  }
  if (ui.editingSnapshotActive && ui.activeView === 'evaluate') {
    ui.activeRubric = rubric;
  } else {
    persistRubricToCourse(mod, rubric);
  }
  renderAll();
  showToast('Pesos equilibrados al 100%.');
}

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

function buildRubricWordHtml({ title, courseName, grade, cycle, modality, studentName, taskTitle, adaptation, dateStr, total, scores, rubric, comment }) {
  const off = getOfficialGrade(total);
  const numLevels = (rubric.levelLabels && rubric.levelLabels.length) || 5;
  const weightSum = getTotalWeight(rubric) || 100;
  const accent = modality === 'escrita' ? '#312e81' : '#115e59';

  let html = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
    <head><meta charset='utf-8'><title>Evaluación - ${escapeHtml(studentName || 'Plantilla')}</title>
    <style>
      body { font-family: Calibri, Arial, sans-serif; color: #1e293b; }
      table { border-collapse: collapse; width: 100%; margin-top: 14px; }
      th, td { border: 1px solid #cbd5e1; padding: 7px; text-align: center; font-size: 11px; vertical-align: top; }
      th { background-color: ${accent}; color: #ffffff; }
      .crit { text-align: left; background-color: #f1f5f9; font-weight: bold; }
      .ref { font-size: 9px; color: ${accent}; font-weight: normal; }
      .highlight { background-color: #dcfce7; font-weight: bold; border: 2px solid #16a34a; }
      .box { background: #f8fafc; border: 1px solid #cbd5e1; padding: 10px; margin-top: 14px; font-size: 12px; }
      h1 { color: ${accent}; margin-bottom: 4px; font-size: 20px; }
      .meta { font-size: 12px; color: #334155; margin-bottom: 6px; }
    </style></head><body>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta"><b>Modalidad:</b> ${escapeHtml(MODALITY_META[modality].label)} &nbsp;|&nbsp; <b>Marco:</b> Decreto 61/2022 (${escapeHtml(cycle)} · ${escapeHtml(grade)}) &nbsp;|&nbsp; <b>Aula:</b> ${escapeHtml(courseName)}</div>
    <div class="meta"><b>Alumno/a:</b> ${escapeHtml(studentName || 'Sin especificar')} &nbsp;|&nbsp; <b>Actividad:</b> ${escapeHtml(taskTitle || 'Sin especificar')} &nbsp;|&nbsp; <b>Atención:</b> ${escapeHtml(adaptation)} &nbsp;|&nbsp; <b>Fecha:</b> ${escapeHtml(dateStr)}</div>
    <div class="meta"><b>Nota Total:</b> ${total.toFixed(2)} / 10 &nbsp;|&nbsp; <b>Calificación Oficial (Art. 22.2):</b> ${escapeHtml(off.label)} (${off.code})</div>
    <table><tr><th>Criterio y Decreto 61/2022</th>${rubric.levelLabels.map((l, i) => `<th>${escapeHtml(l)} (${i + 1})</th>`).join('')}<th>Nota</th></tr>`;

  rubric.criteria.forEach((crit) => {
    const sel = scores && scores[crit.id];
    const partial = sel ? ((sel / numLevels) * ((Number(crit.weight) || 0) / weightSum) * 10).toFixed(2) : '-';
    html += `<tr><td class="crit">${escapeHtml(crit.name)} (${Number(crit.weight) || 0}%)<br/><span class="ref">${escapeHtml(crit.curriculumRef || '')}</span></td>`;
    crit.levels.forEach((txt, idx) => {
      html += `<td class="${sel === idx + 1 ? 'highlight' : ''}">${escapeHtml(txt)}</td>`;
    });
    html += `<td><b>${partial}</b></td></tr>`;
  });

  html += '</table>';
  if (comment) html += `<div class="box"><b>Observaciones Formativas:</b><br/>${escapeHtml(comment).replace(/\n/g, '<br/>')}</div>`;
  html += '</body></html>';
  return html;
}

function exportCurrentToWord() {
  const active = getActiveCourse();
  const mod = ui.evalModality;
  const rubric = ui.activeRubric || active.rubrics[mod];
  const studentName = ($('eval-student-name')?.value || '').trim();
  const taskTitle = ($('eval-task-title')?.value || '').trim();
  const total = calculateTotal(ui.scores, rubric);
  const html = buildRubricWordHtml({
    title: rubric.title,
    courseName: active.name,
    grade: active.grade,
    cycle: active.cycle,
    modality: mod,
    studentName,
    taskTitle,
    adaptation: $('eval-adaptation')?.value || 'Estándar',
    dateStr: new Date().toLocaleDateString('es-ES'),
    total,
    scores: ui.scores,
    rubric,
    comment: ($('eval-teacher-comment')?.value || '').trim()
  });
  const safeStu = (studentName || 'Plantilla').replace(/[^\w\-]+/g, '_');
  const safeTask = (taskTitle || mod).replace(/[^\w\-]+/g, '_');
  downloadBlob(new Blob(['\ufeff', html], { type: 'application/msword' }), `Rubrica_${mod}_${active.grade}_${safeStu}_${safeTask}.doc`);
  showToast('Rúbrica exportada a Word (.doc).');
}

function exportEvaluationToWord(id) {
  const ev = state.evaluations.find((e) => e.id === id);
  if (!ev) return;
  const mod = ev.modality === 'escrita' ? 'escrita' : 'oral';
  const rubric = (ev.rubricSnapshot && Array.isArray(ev.rubricSnapshot.criteria) && ev.rubricSnapshot) || getActiveCourse().rubrics[mod];
  const html = buildRubricWordHtml({
    title: rubric.title || MODALITY_META[mod].label,
    courseName: ev.courseName || getActiveCourse().name,
    grade: ev.grade || getActiveCourse().grade,
    cycle: ev.cycle || getActiveCourse().cycle,
    modality: mod,
    studentName: ev.studentName,
    taskTitle: ev.taskTitle,
    adaptation: ev.adaptationType || 'Estándar',
    dateStr: new Date(ev.date).toLocaleDateString('es-ES'),
    total: ev.totalGrade || 0,
    scores: ev.scores || {},
    rubric,
    comment: ev.teacherComment || ''
  });
  const safeStu = ev.studentName.replace(/[^\w\-]+/g, '_');
  const safeTask = ev.taskTitle.replace(/[^\w\-]+/g, '_');
  downloadBlob(new Blob(['\ufeff', html], { type: 'application/msword' }), `Evaluacion_${mod}_${safeStu}_${safeTask}.doc`);
  showToast(`Evaluación de ${ev.studentName} exportada a Word.`);
}

function exportEvolutionReportToWord() {
  if (!ui.compareStudent) return;
  const active = getActiveCourse();
  const history = getStudentHistory(ui.compareStudent, ui.evoFilter);
  if (!history.length) return;
  const criteriaData = computeCriteriaAverages(history, ui.evoFilter);
  const avg = history.reduce((acc, ev) => acc + (ev.totalGrade || 0), 0) / history.length;
  const avgOff = getOfficialGrade(avg);
  const comment = ($('evo-comment-input')?.value || '').trim();

  const html = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
    <head><meta charset='utf-8'><title>Informe de Evolución</title>
    <style>
      body { font-family: Calibri, Arial, sans-serif; color: #1e293b; line-height: 1.45; }
      h1 { color: #115e59; font-size: 20px; border-bottom: 2px solid #0d9488; padding-bottom: 6px; }
      h2 { color: #0f766e; font-size: 15px; margin-top: 18px; }
      table { border-collapse: collapse; width: 100%; margin-top: 10px; }
      th, td { border: 1px solid #cbd5e1; padding: 7px; font-size: 12px; text-align: left; }
      th { background-color: #f0fdfa; color: #115e59; }
      .box { background: #f8fafc; border: 1px solid #cbd5e1; padding: 12px; margin-top: 10px; font-size: 12px; }
    </style></head><body>
    <h1>Informe de Evolución · Expresión Oral y Escrita</h1>
    <p><b>Alumno/a:</b> ${escapeHtml(ui.compareStudent)} &nbsp;|&nbsp; <b>Curso:</b> ${escapeHtml(active.name)} (${escapeHtml(active.cycle)} · Decreto 61/2022) &nbsp;|&nbsp; <b>Filtro:</b> ${ui.evoFilter === 'all' ? 'Oral y Escrita' : MODALITY_META[ui.evoFilter].label}</p>
    <p><b>Evaluaciones:</b> ${history.length} &nbsp;|&nbsp; <b>Nota Media:</b> ${avg.toFixed(2)} / 10 (${escapeHtml(avgOff.label)} - ${avgOff.code})</p>
    <h2>1. Registro Cronológico</h2>
    <table><tr><th>Fecha</th><th>Modalidad</th><th>Actividad</th><th>Atención</th><th>Nota</th><th>Calif.</th><th>Observaciones</th></tr>
    ${history.map((ev) => {
      const off = getOfficialGrade(ev.totalGrade || 0);
      return `<tr><td>${new Date(ev.date).toLocaleDateString('es-ES')}</td><td>${MODALITY_META[ev.modality === 'escrita' ? 'escrita' : 'oral'].short}</td><td><b>${escapeHtml(ev.taskTitle)}</b></td><td>${escapeHtml(ev.adaptationType || 'Estándar')}</td><td><b>${(ev.totalGrade || 0).toFixed(2)}</b></td><td>${off.code}</td><td>${escapeHtml(ev.teacherComment || '-')}</td></tr>`;
    }).join('')}
    </table>
    <h2>2. Media por Criterios (sobre 10)</h2>
    <table><tr><th>Criterio</th><th>Evaluaciones (n)</th><th>Media Alcanzada</th></tr>
    ${criteriaData.map((r) => `<tr><td>${escapeHtml(r.fullName)}</td><td>${r.count}</td><td><b>${r.media.toFixed(2)} / 10</b></td></tr>`).join('')}
    </table>
    <h2>3. Valoración Evolutiva y Recomendaciones</h2>
    <div class="box">${escapeHtml(comment || 'Sin comentario evolutivo registrado.').replace(/\n/g, '<br/>')}</div>
    </body></html>`;

  const safeStu = ui.compareStudent.replace(/[^\w\-]+/g, '_');
  downloadBlob(new Blob(['\ufeff', html], { type: 'application/msword' }), `Informe_Evolucion_Expresion_${active.grade}_${safeStu}.doc`);
  showToast(`Informe de ${ui.compareStudent} exportado a Word.`);
}

function exportToCSV(exportAllCourses = false) {
  const active = getActiveCourse();
  const list = exportAllCourses ? state.evaluations : getCourseEvaluations();
  if (!list.length) return;

  const headers = [
    'Fecha', 'Curso / Aula', 'Ciclo (Decreto 61/2022)', 'Modalidad', 'Alumno/a',
    'Actividad', 'Atención / DUA', 'Nota (sobre 10)', 'Calificación Art. 22.2',
    'Detalle Criterios (snapshot)', 'Observaciones Formativas'
  ];

  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  let csv = headers.map(esc).join(';') + '\n';

  list.forEach((ev) => {
    const mod = ev.modality === 'escrita' ? 'escrita' : 'oral';
    const off = getOfficialGrade(ev.totalGrade || 0);
    const snap = (ev.rubricSnapshot && Array.isArray(ev.rubricSnapshot.criteria) && ev.rubricSnapshot) || active.rubrics[mod];
    const maxLvl = (snap.levelLabels && snap.levelLabels.length) || 5;
    const critDetail = snap.criteria
      .map((c) => `${c.name} (${c.weight}%): ${ev.scores && ev.scores[c.id] ? `${ev.scores[c.id]}/${maxLvl}` : '-'}`)
      .join(' | ');

    const row = [
      new Date(ev.date).toLocaleDateString('es-ES'),
      ev.courseName || active.name,
      ev.cycle || active.cycle,
      MODALITY_META[mod].label,
      ev.studentName,
      ev.taskTitle,
      ev.adaptationType || 'Estándar',
      (ev.totalGrade || 0).toFixed(2).replace('.', ','),
      `${off.code} - ${off.label}`,
      critDetail,
      ev.teacherComment || ''
    ];
    csv += row.map(esc).join(';') + '\n';
  });

  const tag = exportAllCourses ? 'Toda_Primaria' : active.name.replace(/\s+/g, '_');
  downloadBlob(new Blob([new Uint8Array([0xef, 0xbb, 0xbf]), csv], { type: 'text/csv;charset=utf-8;' }), `Evaluaciones_Expresion_${tag}.csv`);
  showToast(`Excel descargado (${exportAllCourses ? 'todos los cursos' : active.name}).`);
}

function exportBackupJson() {
  const payload = {
    app: 'SuiteDocente · Expresión Oral y Escrita',
    slug: SLUG,
    exportedAt: new Date().toISOString(),
    ...buildDataPayload(),
    config: sanitizeConfigForSync(state.config)
  };
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `expresion_backup_${dateTag}.json`);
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

function switchEvalModality(mod) {
  if (mod === ui.evalModality && !ui.editingSnapshotActive) return;
  ui.evalModality = mod;
  clearEvaluationForm();
  renderAll();
}

function switchDesignerModality(mod) {
  if (mod === ui.designerModality) return;
  clearTimeout(designerSaveTimer);
  const active = getActiveCourse();
  const idx = state.courses.findIndex((c) => c.id === active.id);
  if (idx !== -1 && ui.activeRubric && !ui.editingSnapshotActive) {
    state.courses[idx].rubrics[ui.designerModality] = deepClone({ ...ui.activeRubric, modality: ui.designerModality });
  }
  ui.designerModality = mod;
  ui.editingSnapshotActive = false;
  ui.activeRubric = deepClone(getActiveCourse().rubrics[mod]);
  ui.pendingAiRubric = null;
  renderAll();
}

function bindEvents() {
  $('btn-open-sidebar').addEventListener('click', () => openMobileSidebar(true));
  $('btn-close-sidebar').addEventListener('click', () => openMobileSidebar(false));
  $('mobile-sidebar-overlay').addEventListener('click', () => openMobileSidebar(false));

  // Navegación entre vistas
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-view');
      if (ui.activeView === 'designer' && target !== 'designer' && ui.activeRubric) {
        const active = getActiveCourse();
        const idx = state.courses.findIndex((c) => c.id === active.id);
        if (idx !== -1) {
          state.courses[idx].rubrics[ui.designerModality] = deepClone({ ...ui.activeRubric, modality: ui.designerModality });
          saveState({ touchUpdatedAt: true, syncCloud: true });
        }
      }
      ui.activeView = target;
      ui.pendingAiRubric = null;
      if (target === 'designer') {
        ui.designerModality = ui.evalModality;
        ui.editingSnapshotActive = false;
        ui.activeRubric = deepClone(getActiveCourse().rubrics[ui.designerModality]);
      } else if (target === 'evaluate' && !ui.editingSnapshotActive) {
        ui.activeRubric = deepClone(getActiveCourse().rubrics[ui.evalModality]);
      }
      openMobileSidebar(false);
      renderAll();
    });
  });

  // Pestañas Oral / Escrita en Evaluar y Diseñador
  document.querySelectorAll('.eval-modality-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchEvalModality(btn.getAttribute('data-eval-modality')));
  });
  document.querySelectorAll('.designer-modality-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchDesignerModality(btn.getAttribute('data-designer-modality')));
  });

  // Filtros Todas / Oral / Escrita
  document.querySelectorAll('.students-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => { ui.studentsFilter = btn.getAttribute('data-students-filter'); renderStudentsView(); });
  });
  document.querySelectorAll('.analytics-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.analyticsFilter = btn.getAttribute('data-analytics-filter');
      ui.analyticsRubricSig = 'auto';
      renderAnalyticsView();
    });
  });
  document.querySelectorAll('.evo-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => { ui.evoFilter = btn.getAttribute('data-evo-filter'); renderEvolutionContent(); });
  });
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

  // Cursos
  $('courses-list').addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-delete-course]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.getAttribute('data-delete-course');
      const target = state.courses.find((c) => c.id === id);
      if (!target) return;
      ui.courseToDelete = target;
      $('delete-course-msg').innerHTML = `¿Seguro que quieres eliminar <b>${escapeHtml(target.name)}</b> (${escapeHtml(target.cycle)}) y sus rúbricas Oral/Escrita?`;
      const count = getCourseEvaluations(id).length;
      const wrap = $('delete-course-evals-wrap');
      wrap.classList.toggle('hidden', count === 0);
      wrap.classList.toggle('flex', count > 0);
      $('delete-course-evals-check').checked = true;
      $('delete-course-evals-label').innerHTML = `Eliminar también las <b>${count} evaluaciones</b> de este curso.`;
      openModal('modal-delete-course');
      return;
    }
    const row = e.target.closest('[data-select-course]');
    if (row) selectCourse(row.getAttribute('data-select-course'));
  });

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
  if ($('btn-sync-core')) $('btn-sync-core').addEventListener('click', openExpresionCoreSync);
  if ($('btn-sync-core-students')) $('btn-sync-core-students').addEventListener('click', openExpresionCoreSync);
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
    const rubrics = ui.newCourseSource === 'clone_current'
      ? {
          oral: { ...deepClone(getActiveCourse().rubrics.oral), title: `Expresión Oral · ${displayName}`, subtitle: `Decreto 61/2022 · ${cycle} (${grade})` },
          escrita: { ...deepClone(getActiveCourse().rubrics.escrita), title: `Expresión Escrita · ${displayName}`, subtitle: `Decreto 61/2022 · ${cycle} (${grade})` }
        }
      : buildCourseRubrics(grade, displayName);

    const coreGroupId = $('new-course-core-group')?.value || '';
    const rosterCodes = coreGroupId
      ? getStudentsByGroup(coreData, coreGroupId, { includeInactive: false }).map((cs) => cs.code)
      : [];
    const newCourse = { id: `course_${Date.now()}`, name: displayName, grade, cycle, rubrics, rosterCodes, coreGroupId: coreGroupId || null, createdAt: Date.now() };
    state.courses.push(newCourse);
    state.activeCourseId = newCourse.id;
    ui.previousRubrics = { oral: null, escrita: null };
    clearEvaluationForm();
    const mod = ui.activeView === 'designer' ? ui.designerModality : ui.evalModality;
    ui.activeRubric = deepClone(newCourse.rubrics[mod]);
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeModal('modal-add-course');
    openMobileSidebar(false);
    renderAll();
    showToast(`Curso "${displayName}" (${cycle}) creado.`);
  });

  $('btn-confirm-delete-course').addEventListener('click', () => {
    if (!ui.courseToDelete || state.courses.length <= 1) {
      closeModal('modal-delete-course');
      showToast('Debe existir al menos un curso activo.', 'error');
      return;
    }
    const targetId = ui.courseToDelete.id;
    if ($('delete-course-evals-check').checked) {
      state.evaluations = state.evaluations.filter((ev) => (ev.courseId || state.courses[0].id) !== targetId);
    }
    const name = ui.courseToDelete.name;
    state.courses = state.courses.filter((c) => c.id !== targetId);
    if (state.activeCourseId === targetId) {
      state.activeCourseId = state.courses[0].id;
      clearEvaluationForm();
      const mod = ui.activeView === 'designer' ? ui.designerModality : ui.evalModality;
      ui.activeRubric = deepClone(state.courses[0].rubrics[mod]);
    }
    ui.courseToDelete = null;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeModal('modal-delete-course');
    renderAll();
    showToast(`Curso "${name}" eliminado.`);
  });

  // Tema claro/oscuro
  $('btn-toggle-dark').addEventListener('click', () => {
    state.config.darkMode = !state.config.darkMode;
    applyTheme();
    saveState({ touchUpdatedAt: false, syncCloud: false });
    if (cloudSync.isConnected()) cloudSync.schedulePush();
    renderAll();
    renderActiveCharts();
  });

  // Deshacer rúbrica
  const doUndo = () => {
    const mod = getCurrentAiModality();
    if (!ui.previousRubrics[mod]) return;
    const prev = ui.previousRubrics[mod];
    ui.previousRubrics[mod] = null;
    persistRubricToCourse(mod, prev, { pushUndo: false });
    renderAll();
    renderAiDrawer();
    showToast(`Cambio de rúbrica (${MODALITY_META[mod].short}) deshecho.`);
  };
  $('btn-undo-rubric').addEventListener('click', doUndo);
  $('ai-footer-undo').addEventListener('click', doUndo);

  // Vista Evaluar
  $('btn-eval-weight-warning').addEventListener('click', autoBalanceWeights);
  $('btn-eval-ai-feedback').addEventListener('click', () => openAiDrawer('grade_student'));
  $('btn-eval-edit-criteria').addEventListener('click', () => {
    ui.designerModality = ui.evalModality;
    ui.editingSnapshotActive = false;
    ui.activeRubric = deepClone(getActiveCourse().rubrics[ui.designerModality]);
    ui.activeView = 'designer';
    renderAll();
  });
  $('eval-student-name').addEventListener('input', () => {
    updateFloatingScoreBar();
    renderEvalSupportChips();
  });
  $('eval-task-title').addEventListener('input', updateFloatingScoreBar);
  $('eval-teacher-comment').addEventListener('input', updateFloatingScoreBar);
  $('evaluate-criteria-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-score-crit]');
    if (!btn) return;
    ui.scores[btn.getAttribute('data-score-crit')] = Number(btn.getAttribute('data-score-level'));
    renderEvaluateView();
  });
  $('btn-eval-clear').addEventListener('click', () => { clearEvaluationForm(); renderEvaluateView(); });
  $('btn-export-word-current').addEventListener('click', exportCurrentToWord);
  $('btn-save-evaluation').addEventListener('click', saveEvaluation);

  // Vista Alumnado
  $('students-search').addEventListener('input', (e) => { ui.searchTerm = e.target.value; renderStudentsView(); });
  function openExpresionCutouts() {
    const activeCourse = getActiveCourse();
    const list = getCourseEvaluations(state.activeCourseId, 'all');
    if (!list.length) {
      showToast('No hay evaluaciones en este curso para generar recortables.', 'info');
      return;
    }
    const items = list.map((ev) => {
      const mod = ev.modality === 'escrita' ? 'escrita' : 'oral';
      const off = getOfficialGrade(ev.totalGrade || 0);
      const snap = (ev.rubricSnapshot && Array.isArray(ev.rubricSnapshot.criteria) && ev.rubricSnapshot) || activeCourse.rubrics[mod];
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
        modalityLabel: MODALITY_META[mod].short,
        modalityKey: mod,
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
      appTitle: 'Expresión Oral y Escrita',
      courseName: activeCourse.name,
      subtitle: `${activeCourse.cycle} · Decreto 61/2022 (Comunidad de Madrid)`,
      filePrefix: 'recortables_expresion',
      supportsTaskFilter: true,
      supportsModality: true,
      initialModality: ui.studentsFilter,
      items
    });
  }

  $('btn-export-cutouts').addEventListener('click', openExpresionCutouts);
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
    const wordBtn = e.target.closest('[data-word-eval]');
    if (wordBtn) { exportEvaluationToWord(wordBtn.getAttribute('data-word-eval')); return; }
    const editBtn = e.target.closest('[data-edit-eval]');
    if (editBtn) { editEvaluation(editBtn.getAttribute('data-edit-eval')); return; }
    const delBtn = e.target.closest('[data-delete-eval]');
    if (delBtn) {
      const ev = state.evaluations.find((x) => x.id === delBtn.getAttribute('data-delete-eval'));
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

  // Diseñador manual (sin perder foco al escribir)
  $('designer-title-input').addEventListener('input', (e) => { ui.activeRubric.title = e.target.value; scheduleDesignerSave(); });
  $('designer-subtitle-input').addEventListener('input', (e) => { ui.activeRubric.subtitle = e.target.value; scheduleDesignerSave(); });
  $('designer-level-labels').addEventListener('input', (e) => {
    const idxStr = e.target.getAttribute('data-level-label-idx');
    if (idxStr === null) return;
    const idx = Number(idxStr);
    ui.activeRubric.levelLabels[idx] = e.target.value;
    document.querySelectorAll(`[data-des-lbl="${idx}"]`).forEach((span) => {
      span.textContent = `N${idx + 1} · ${e.target.value || `Nivel ${idx + 1}`}`;
    });
    scheduleDesignerSave();
  });
  $('designer-criteria-list').addEventListener('input', (e) => {
    const critId = e.target.getAttribute('data-crit-id');
    const field = e.target.getAttribute('data-crit-field');
    if (critId && field) {
      const crit = ui.activeRubric.criteria.find((c) => c.id === critId);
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
      const crit = ui.activeRubric.criteria.find((c) => c.id === descCritId);
      if (crit) { crit.levels[Number(lIdxStr)] = e.target.value; scheduleDesignerSave(); }
    }
  });
  $('designer-criteria-list').addEventListener('click', (e) => {
    const remBtn = e.target.closest('[data-remove-crit]');
    if (!remBtn) return;
    if (ui.activeRubric.criteria.length <= 1) { showToast('La rúbrica debe tener al menos un criterio.', 'error'); return; }
    const next = deepClone(ui.activeRubric);
    next.criteria = next.criteria.filter((c) => c.id !== remBtn.getAttribute('data-remove-crit'));
    persistRubricToCourse(ui.designerModality, next);
    renderAll();
  });
  $('btn-designer-add-crit').addEventListener('click', () => {
    const next = deepClone(ui.activeRubric);
    next.criteria.push({
      id: `crit_${Date.now()}`,
      name: 'Nuevo Criterio',
      weight: 10,
      curriculumRef: `Decreto 61/2022 · ${getActiveCourse().cycle}`,
      levels: next.levelLabels.map((lbl, idx) => `Descriptor para nivel ${idx + 1} (${lbl}).`)
    });
    persistRubricToCourse(ui.designerModality, next);
    renderAll();
    showToast('Criterio añadido. Ajusta los pesos al 100%.');
  });
  $('btn-designer-add-level').addEventListener('click', () => {
    if (ui.activeRubric.levelLabels.length >= 7) { showToast('Máximo 7 indicadores de logro.', 'error'); return; }
    const next = deepClone(ui.activeRubric);
    const n = next.levelLabels.length + 1;
    next.levelLabels.push(`Nivel ${n}`);
    next.criteria.forEach((c) => c.levels.push(`Indicador de logro nivel ${n}.`));
    persistRubricToCourse(ui.designerModality, next);
    renderAll();
  });
  $('btn-designer-remove-level').addEventListener('click', () => {
    if (ui.activeRubric.levelLabels.length <= 3) { showToast('Mínimo 3 indicadores de logro.', 'error'); return; }
    const next = deepClone(ui.activeRubric);
    const newLen = next.levelLabels.length - 1;
    next.levelLabels = next.levelLabels.slice(0, newLen);
    next.criteria.forEach((c) => { c.levels = c.levels.slice(0, newLen); });
    persistRubricToCourse(ui.designerModality, next);
    renderAll();
  });
  $('btn-designer-balance').addEventListener('click', autoBalanceWeights);
  $('btn-designer-reset-base').addEventListener('click', () => {
    const active = getActiveCourse();
    const mod = ui.designerModality;
    const official = buildRubric(active.grade, mod, active.name);
    persistRubricToCourse(mod, official);
    renderAll();
    showToast(`Rúbrica restablecida al modelo oficial de ${active.cycle} (${MODALITY_META[mod].short}).`);
  });
  $('btn-designer-save-return').addEventListener('click', () => {
    const mod = ui.designerModality;
    persistRubricToCourse(mod, ui.activeRubric, { pushUndo: false });
    ui.evalModality = mod;
    ui.editingSnapshotActive = false;
    ui.activeRubric = deepClone(getActiveCourse().rubrics[mod]);
    ui.activeView = 'evaluate';
    renderAll();
    showToast('Rúbrica guardada.');
  });

  // Plantillas separadas por modalidad
  $('btn-save-template').addEventListener('click', () => {
    const mod = ui.designerModality;
    const name = ($('designer-template-name').value || '').trim() || ui.activeRubric.title || 'Plantilla sin título';
    const active = getActiveCourse();
    state.templates.unshift({
      id: `tpl_${Date.now()}`,
      name,
      modality: mod,
      grade: active.grade,
      cycle: active.cycle,
      rubric: deepClone({ ...ui.activeRubric, modality: mod }),
      updatedAt: Date.now()
    });
    $('designer-template-name').value = '';
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderNavAndHeader();
    renderTemplatesList();
    showToast(`Plantilla "${name}" guardada en ${MODALITY_META[mod].short}.`);
  });
  $('designer-templates-list').addEventListener('click', (e) => {
    const loadBtn = e.target.closest('[data-load-tpl]');
    if (loadBtn) {
      const tpl = state.templates.find((t) => t.id === loadBtn.getAttribute('data-load-tpl'));
      if (!tpl) return;
      persistRubricToCourse(ui.designerModality, tpl.rubric);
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

  // Copiloto IA Drawer + Vista previa/confirmación
  $('btn-open-ai-drawer').addEventListener('click', () => openAiDrawer());
  $('btn-close-ai-drawer').addEventListener('click', closeAiDrawer);
  $('ai-drawer-backdrop').addEventListener('click', closeAiDrawer);
  $('ai-mode-modify').addEventListener('click', () => { ui.aiMode = 'modify_rubric'; $('ai-error-box').classList.add('hidden'); renderAiDrawer(); });
  $('ai-mode-grade').addEventListener('click', () => { ui.aiMode = 'grade_student'; $('ai-error-box').classList.add('hidden'); renderAiDrawer(); });
  $('ai-footer-config').addEventListener('click', () => { syncAiSettingsFields(); openModal('modal-ai-settings'); });
  $('btn-ai-upload').addEventListener('click', () => $('ai-file-input').click());
  $('ai-file-input').addEventListener('change', async (e) => {
    for (const file of Array.from(e.target.files || [])) {
      if (file.size > 12 * 1024 * 1024) { showToast(`"${file.name}" supera el límite de 12 MB.`, 'error'); continue; }
      try { ui.attachedFiles.push(await readFileForGemini(file)); } catch (err) { showToast(err.message, 'error'); }
    }
    e.target.value = '';
    renderAiDrawer();
    renderNavAndHeader();
  });
  $('ai-files-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-file]');
    if (!btn) return;
    ui.attachedFiles = ui.attachedFiles.filter((f) => f.id !== btn.getAttribute('data-remove-file'));
    renderAiDrawer();
    renderNavAndHeader();
  });
  $('ai-quick-chips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ai-chip]');
    if (!btn) return;
    const mod = getCurrentAiModality();
    const val = btn.getAttribute('data-ai-chip');
    if (val === 'feedback_default') {
      $('ai-prompt-input').value = `Analiza la evidencia adjunta (${MODALITY_META[mod].label}, ${getActiveCourse().grade}), sugiere los niveles por criterio y redacta un feedback formativo constructivo.`;
    } else {
      const chip = getAiQuickPrompts(mod, getActiveCourse().cycle)[Number(val)];
      if (chip) $('ai-prompt-input').value = chip.text;
    }
  });
  $('btn-ai-run').addEventListener('click', runAiAssistant);
  $('btn-ai-cancel').addEventListener('click', () => { if (ui.aiAbortController) ui.aiAbortController.abort(); });
  $('btn-ai-discard-preview').addEventListener('click', () => { ui.pendingAiRubric = null; renderAiDrawer(); });
  $('btn-ai-apply-preview').addEventListener('click', () => {
    if (!ui.pendingAiRubric) return;
    const { modality, rubric } = ui.pendingAiRubric;
    ui.pendingAiRubric = null;
    ui.editingSnapshotActive = false;
    persistRubricToCourse(modality, rubric);
    if (ui.activeView === 'evaluate' && ui.evalModality === modality) {
      const valid = {};
      rubric.criteria.forEach((c) => { if (ui.scores[c.id]) valid[c.id] = Math.min(ui.scores[c.id], rubric.levelLabels.length); });
      ui.scores = valid;
    }
    $('ai-prompt-input').value = '';
    renderAll();
    renderAiDrawer();
    showToast(`Rúbrica de ${MODALITY_META[modality].label} actualizada.`);
  });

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
    if (state.privateAi.apiKey) lastRemotePrivateAi = { apiKey: state.privateAi.apiKey, model: state.privateAi.model };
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
    showToast('Se usará la configuración integrada.', 'info');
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
// SERVICE WORKER (AISLADO POR SLUG 'expresion')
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
      .then((reg) => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      })
      .catch(() => {});
  };

  if (document.readyState === 'complete') registerSW();
  else window.addEventListener('load', registerSW);
}

// ============================================================================
// BOOTSTRAP (compatible con document.readyState === 'complete')
// ============================================================================
function init() {
  mountAppSwitcher({ currentSlug: SLUG });
  loadInitialData();
  applyTheme();
  bindEvents();
  renderAll();
  refreshCoreData(null);
  syncAiSettingsFields();

  window.addEventListener('load', renderActiveCharts);

  if (cloudSync.getEffectiveConfig()) {
    cloudSync.ensureInitialized().catch(() => setSyncStatus('local', 'Modo local aislado'));
  }

  registerPWAUpdater();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
