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
  getAdaptedReadingNotice,
  getStudentsByGroup,
  getStudentSupportTags,
  openCoreSyncPreviewModal,
  renderSupportChipsHtml
} from '../shared/core-bridge.js';

let coreData = null;
let selectedCoreGroupId = '';

function extractGradeFromCoreGroup(group) {
  const m = `${(group && group.course) || ''} ${(group && group.name) || ''}`.match(/([1-6])\s*[º°.]?\s*(?:ep|primaria)/i);
  return m ? `${m[1]}º EP` : state.activeGrade || '3º EP';
}

function getSelectedCoreGroup() {
  if (!selectedCoreGroupId) return null;
  return getActiveGroups(coreData || {}).find((g) => g.id === selectedCoreGroupId) || null;
}

function renderStudentSupportChipsFor(inputId, containerId, groupInputId = '') {
  const box = $(containerId);
  if (!box) return;
  const code = ($(inputId)?.value || '').trim();
  const selGroup = getSelectedCoreGroup();
  const groupHint = selGroup ? selGroup.name : ($(groupInputId)?.value || state.activeGrade || '');
  const tags = code ? getStudentSupportTags(coreData, code, groupHint) : [];
  box.innerHTML = renderSupportChipsHtml(tags, { compact: true });
}

function renderDuaCopiesNotice(containerId, grade = '', groupName = '') {
  const box = $(containerId);
  if (!box) return;
  const notice = getAdaptedReadingNotice(coreData, { grade, groupName });
  if (notice.count > 0 && notice.message) {
    box.innerHTML = `<div class="sd-dua-notice"><span>📄</span><span>${escapeHtml(notice.message)}</span></div>`;
    box.classList.remove('hidden');
  } else {
    box.innerHTML = '';
    box.classList.add('hidden');
  }
}

function refreshDuaNotices() {
  const selGroup = getSelectedCoreGroup();
  const genGrade = $('gen-grade')?.value || state.activeGrade || '3º EP';
  renderDuaCopiesNotice('gen-dua-copies-notice', genGrade, selGroup ? selGroup.name : '');
  if (ui.printTextObj) {
    renderDuaCopiesNotice('ws-dua-copies-notice', ui.printTextObj.grade || genGrade, selGroup ? selGroup.name : '');
  }
}

function populateSidebarCoreGroups() {
  const sel = $('sidebar-core-group');
  if (!sel) return;
  const groups = getActiveGroups(coreData || {});
  const prev = selectedCoreGroupId || sel.value || '';
  sel.innerHTML = '<option value="">Sin vincular</option>' +
    groups.map((g) => {
      const cnt = getStudentsByGroup(coreData, g.id, { includeInactive: false }).length;
      return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${cnt})</option>`;
    }).join('');
  if (groups.some((g) => g.id === prev)) {
    sel.value = prev;
    selectedCoreGroupId = prev;
  } else {
    sel.value = '';
    selectedCoreGroupId = '';
  }
}

function refreshCoreData(uid = null) {
  return fetchCoreDataForApp({ uid })
    .then((data) => {
      coreData = data;
      populateSidebarCoreGroups();
      refreshDatalists();
      renderStudentSupportChipsFor('fluidez-student', 'fluidez-student-support-chips', 'fluidez-group');
      renderStudentSupportChipsFor('comp-student', 'comp-student-support-chips', 'comp-group');
      refreshDuaNotices();
      if (ui.activeView === 'historial') renderHistoryView();
      return data;
    })
    .catch(() => coreData);
}

function openLecturaCoreSync() {
  openCoreSyncPreviewModal({
    appTitle: 'Lectura',
    coreData,
    computePreview(selectedGroups) {
      const lines = [];
      const synced = Array.isArray(state.syncedGroups) ? state.syncedGroups : [];
      selectedGroups.forEach((g) => {
        const coreStudents = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        const prev = synced.find((x) => x.id === g.id || x.name.toLowerCase() === g.name.toLowerCase());
        const existing = new Set((prev && Array.isArray(prev.codes) ? prev.codes : []).map((c) => c.toLowerCase()));
        const toAdd = coreStudents.filter((cs) => !existing.has(cs.code.toLowerCase())).length;
        const notice = getAdaptedReadingNotice(coreData, { grade: g.course, groupName: g.name });
        lines.push(`«${g.name}»: +${toAdd} código(s) nuevo(s)` + (notice.count ? ` (${notice.count} con lectura adaptada/DUA)` : '') + '.');
      });
      if (!lines.length) lines.push('Sin cambios previstos.');
      return { lines };
    },
    onConfirm(selectedGroups) {
      if (!Array.isArray(state.syncedGroups)) state.syncedGroups = [];
      let addedCodes = 0;
      let addedGroups = 0;
      selectedGroups.forEach((g) => {
        const coreStudents = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        let target = state.syncedGroups.find((x) => x.id === g.id || x.name.toLowerCase() === g.name.toLowerCase());
        if (!target) {
          target = {
            id: g.id,
            name: g.name,
            grade: extractGradeFromCoreGroup(g),
            codes: []
          };
          state.syncedGroups.push(target);
          addedGroups++;
        }
        const existing = new Set(target.codes.map((c) => c.toLowerCase()));
        coreStudents.forEach((cs) => {
          if (!existing.has(cs.code.toLowerCase())) {
            target.codes.push(cs.code);
            existing.add(cs.code.toLowerCase());
            addedCodes++;
          }
        });
      });
      if (!selectedCoreGroupId && selectedGroups[0]) {
        selectedCoreGroupId = selectedGroups[0].id;
      }
      saveState({ touchUpdatedAt: true, syncCloud: true });
      populateSidebarCoreGroups();
      refreshDatalists();
      refreshDuaNotices();
      showToast(`Sincronizado: +${addedCodes} código(s)${addedGroups ? `, +${addedGroups} grupo(s)` : ''}.`);
    }
  });
}

// ============================================================================
// CONSTANTES DE AISLAMIENTO POR SLUG ('lectura')
// ============================================================================
const SLUG = 'lectura';
const SCHEMA_VERSION = 1;
const STORAGE_KEY_DATA = `${SLUG}_datos`;
const STORAGE_KEY_CONFIG = `${SLUG}_config`;
const STORAGE_KEY_PRIVATE_AI = `${SLUG}_private_ai`;
const STORAGE_KEY_CORRUPT = `${SLUG}_corrupto_backup`;
const DEFAULT_AI_MODEL = 'gemini-3.8-flash';

const GRADES = ['1º EP', '2º EP', '3º EP', '4º EP', '5º EP', '6º EP'];
const CYCLES = ['1º Ciclo', '2º Ciclo', '3º Ciclo'];

const TEXT_TYPES = {
  narrativo: 'Narrativo',
  informativo: 'Informativo',
  descriptivo: 'Descriptivo',
  instructivo: 'Instructivo',
  dialogo: 'Diálogo'
};

const LEVEL_META = {
  literal: { label: 'Literal', short: 'Lit.', color: 'emerald', desc: 'Información explícita' },
  inferencial: { label: 'Inferencial', short: 'Inf.', color: 'sky', desc: 'Deducción e implícitos' },
  critica: { label: 'Crítica / Valorativa', short: 'Crít.', color: 'violet', desc: 'Opinión y reflexión' }
};

// ============================================================================
// CURRÍCULO DECRETO 61/2022 (COMUNIDAD DE MADRID) — docs/curriculo/lengua-ep.md
// ============================================================================
const GRADE_CATALOG = [
  { grade: '1º EP', cycle: '1º Ciclo', age: '6–7 años', targetWords: 60 },
  { grade: '2º EP', cycle: '1º Ciclo', age: '7–8 años', targetWords: 90 },
  { grade: '3º EP', cycle: '2º Ciclo', age: '8–9 años', targetWords: 130 },
  { grade: '4º EP', cycle: '2º Ciclo', age: '9–10 años', targetWords: 170 },
  { grade: '5º EP', cycle: '3º Ciclo', age: '10–11 años', targetWords: 220 },
  { grade: '6º EP', cycle: '3º Ciclo', age: '11–12 años', targetWords: 260 }
];

const DEFAULT_PPM_RANGES = {
  '1º EP': { min: 35, max: 60, note: 'Inicio de decodificación fluida y lectura de frases cortas.' },
  '2º EP': { min: 60, max: 85, note: 'Consolidación del código y pausas básicas en punto y coma.' },
  '3º EP': { min: 85, max: 110, note: 'Ritmo sostenido, respeto a signos y entonación en diálogos.' },
  '4º EP': { min: 100, max: 125, note: 'Lectura expresiva fluida con comprensión global e inferencias.' },
  '5º EP': { min: 115, max: 140, note: 'Dicción clara, ritmo equilibrado y lectura autónoma.' },
  '6º EP': { min: 125, max: 155, note: 'Dominio prosódico, velocidad adecuada y lectura crítica.' }
};

const DECRETO_61_2022_LECTURA_BY_CYCLE = {
  '1º Ciclo': `NORMATIVA: Decreto 61/2022 (BOCM n.º 169, 18/07/2022) — Comunidad de Madrid.
ÁREA: Lengua Castellana y Literatura — PRIMER CICLO (1.º y 2.º EP).
COMPETENCIAS ESPECÍFICAS Y CRITERIOS CLAVE DE LECTURA:
- CE 4 (4.1): Comprender el sentido global y la información relevante de textos cercanos, escritos y multimodales, a partir de estrategias básicas antes, durante y después de la lectura.
- CE 4 (4.2): Analizar, de manera acompañada, el contenido y aspectos formales elementales de textos sencillos, valorando su contenido y estructura.
- CE 7 (7.1): Leer con autonomía textos acordes con sus gustos e intereses, desde las diferentes etapas del proceso evolutivo de la lectura.
- CE 8 (8.1): Escuchar y leer textos de la literatura infantil, estableciendo de manera acompañada relaciones elementales.
- CE 9 (9.2): Subsanar algunos problemas de comprensión lectora, de manera acompañada, usando terminología básica adecuada.
CONTENIDOS (Bloques B, C y D):
- Lectura compartida y expresiva iniciándose en punto, coma, admiración e interrogación.
- Estrategias antes, durante y después; argumento, personajes, espacio, ideas principales y elementos gráficos.
- Correspondencias fonema-grafía (/k/, /z/, /g/, /r/, bl/br, mb/nv) y vocabulario cercano (polisemia, sinonimia, antonimia).`,

  '2º Ciclo': `NORMATIVA: Decreto 61/2022 (BOCM n.º 169, 18/07/2022) — Comunidad de Madrid.
ÁREA: Lengua Castellana y Literatura — SEGUNDO CICLO (3.º y 4.º EP).
COMPETENCIAS ESPECÍFICAS Y CRITERIOS CLAVE DE LECTURA:
- CE 4 (4.1): Comprender el sentido global y la información relevante de textos sencillos, escritos y multimodales, realizando inferencias a partir de estrategias básicas antes, durante y después de la lectura.
- CE 4 (4.2): Analizar el contenido y aspectos formales y no formales elementales, valorando su contenido y estructura e iniciándose en la evaluación de su fiabilidad.
- CE 7 (7.1): Leer con autonomía o de forma acompañada textos de diversos autores ajustados a sus intereses.
- CE 8 (8.1): Escuchar y leer textos variados de la literatura infantil universal, relacionándolos por tema y género.
- CE 9 (9.2): Subsanar algunos problemas de comprensión lectora a partir de la reflexión metalingüística e interlingüística.
CONTENIDOS (Bloques B, C y D):
- Lectura expresiva e individual con fluidez, ritmo y respeto a signos (., , , ;, ..., ¡!, ¿?).
- Ideas relevantes, resumen, contexto, vocabulario e inferencias; relación ilustraciones-texto y paratextos.
- Ortografía reglada básica, familias léxicas/semánticas, prefijos y sufijos.`,

  '3º Ciclo': `NORMATIVA: Decreto 61/2022 (BOCM n.º 169, 18/07/2022) — Comunidad de Madrid.
ÁREA: Lengua Castellana y Literatura — TERCER CICLO (5.º y 6.º EP).
COMPETENCIAS ESPECÍFICAS Y CRITERIOS CLAVE DE LECTURA:
- CE 4 (4.1): Comprender el sentido global y la información relevante de textos escritos y multimodales, realizando inferencias a partir de estrategias antes, durante y después de la lectura.
- CE 4 (4.2): Analizar de manera acompañada contenido y aspectos formales, valorando estructura, calidad, fiabilidad e idoneidad según el propósito de lectura.
- CE 7 (7.1): Leer de manera autónoma textos de diversos autores ajustados a sus gustos e intereses.
- CE 8 (8.1): Leer textos literarios adecuados a su edad, interpretándolos y valorándolos de manera progresivamente autónoma.
- CE 9 (9.2): Subsanar problemas de comprensión lectora de manera autónoma mediante reflexión metalingüística.
CONTENIDOS (Bloques B, C y D):
- Activación de conocimientos previos, relectura, parafraseo, palabras clave, deducción por contexto, inferencias y valoración crítica.
- Prosodia (entonación, dicción: articulación, ritmo, volumen), lectura compartida y expresiva.
- Lenguaje figurado (símiles, metáforas, personificaciones), signos completos (raya, guion, comillas, dos puntos, puntos suspensivos).`
};

// N2 siempre = 'Necesita apoyo' (coherente con IN < 5)
const DEFAULT_LEVEL_LABELS = [
  'En inicio',
  'Necesita apoyo',
  'Adecuado',
  'Bueno',
  'Excelente'
];

const DEFAULT_RUBRICS = {
  '1º Ciclo': {
    fluidez: {
      title: 'Fluidez Lectora · 1º Ciclo EP',
      subtitle: 'Decreto 61/2022 · 1º y 2º EP · Bloque B y CE 7.1',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'decodificacion',
          name: 'Decodificación y precisión',
          weight: 25,
          curriculumRef: 'CE 7.1 · Bloque D (Grafema-fonema)',
          levels: [
            'Confunde grafías frecuentes y requiere apoyo constante para unir sílabas.',
            'Lee con silabeo marcado y 4 o más sustituciones u omisiones en el pasaje.',
            'Decodifica frases sencillas con 2–3 errores puntuales en palabras largas.',
            'Lee sílabas directas, inversas y trabadas frecuentes con un fallo aislado.',
            'Reconoce palabras de forma global y decodifica todo el texto sin errores.'
          ]
        },
        {
          id: 'ritmo',
          name: 'Ritmo y fluidez',
          weight: 25,
          curriculumRef: 'CE 7.1 · Bloque B (Lectura compartida)',
          levels: [
            'Lectura palabra a palabra con bloqueos prolongados.',
            'Ritmo lento con repeticiones frecuentes; corta las frases a mitad.',
            'Ritmo comprensible con vacilaciones aisladas en palabras nuevas.',
            'Lectura continua y fluida en casi todo el pasaje.',
            'Ritmo ágil, continuo y natural propio del 1º Ciclo.'
          ]
        },
        {
          id: 'puntuacion',
          name: 'Respeto de signos de puntuación',
          weight: 20,
          curriculumRef: 'Bloque B y D (Punto, coma, ¿?, ¡!)',
          levels: [
            'Omite pausas en puntos y no distingue preguntas ni exclamaciones.',
            'Pasa por alto la mayoría de comas y puntos; requiere señalización visual.',
            'Pausa en el punto final y reconoce algunas preguntas o exclamaciones.',
            'Respeta con constancia puntos y comas de enumeración.',
            'Aplica pausas precisas ante punto, coma, ¿? y ¡!.'
          ]
        },
        {
          id: 'entonacion',
          name: 'Entonación y expresividad',
          weight: 20,
          curriculumRef: 'Bloque B (Lectura expresiva)',
          levels: [
            'Tono plano que dificulta captar el sentido de las frases.',
            'Escasa variación tonal en diálogos, preguntas o exclamaciones.',
            'Entona frases sencillas marcando preguntas o exclamaciones evidentes.',
            'Modula la voz con claridad en diálogos, preguntas y narración.',
            'Expresividad natural que transmite la intención y emoción del texto.'
          ]
        },
        {
          id: 'volumen',
          name: 'Volumen y postura',
          weight: 10,
          curriculumRef: 'Bloque B (Producción oral y postura)',
          levels: [
            'Voz apenas audible acorde a sus posibilidades; pierde la línea con facilidad.',
            'Volumen bajo desde mitad del aula o requiere apoyo constante para seguir el renglón.',
            'Volumen audible cerca y seguimiento estable de la línea acorde a sus posibilidades.',
            'Voz clara para el grupo y postura cómoda siguiendo el texto sin perderse.',
            'Proyección vocal firme, articulación nítida y postura atenta acorde a sus posibilidades.'
          ]
        }
      ]
    },
    comprension: {
      title: 'Comprensión Lectora · 1º Ciclo EP',
      subtitle: 'Decreto 61/2022 · 1º y 2º EP · CE 4.1, CE 4.2 y CE 9.2',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'literal',
          name: 'Literal',
          weight: 35,
          curriculumRef: 'CE 4.1 · Bloque B (Información explícita)',
          levels: [
            'No localiza personajes, lugar ni hechos explícitos ni con guía.',
            'Localiza un dato aislado únicamente tras relectura acompañada.',
            'Identifica personajes, lugar y hecho principal en textos breves.',
            'Responde preguntas explícitas y ordena la secuencia de sucesos.',
            'Recupera detalles concretos y la secuencia completa con autonomía.'
          ]
        },
        {
          id: 'inferencial',
          name: 'Inferencial',
          weight: 35,
          curriculumRef: 'CE 4.1 · Bloque B (Sentido global e implícitos)',
          levels: [
            'No capta la idea global ni deduce emociones o causas evidentes.',
            'Requiere preguntas guiadas paso a paso para anticipar o relacionar hechos.',
            'Hace deducciones sencillas apoyándose en pistas del texto o imágenes.',
            'Infiere causas, emociones y palabras desconocidas por contexto.',
            'Integra varias pistas textuales para captar mensajes implícitos sencillos.'
          ]
        },
        {
          id: 'critica',
          name: 'Crítica / Valorativa',
          weight: 30,
          curriculumRef: 'CE 4.2 y CE 8.1 · Valoración acompañada',
          levels: [
            'No expresa opinión ni conecta el texto con su experiencia.',
            'Responde «sí/no» o «me gusta» sin aportar una razón.',
            'Expresa si le gustó y aporta una razón breve con ayuda.',
            'Valora decisiones de los personajes y las conecta con su vida diaria.',
            'Opina con claridad, justifica con un ejemplo y propone alternativas.'
          ]
        }
      ]
    }
  },
  '2º Ciclo': {
    fluidez: {
      title: 'Fluidez Lectora · 2º Ciclo EP',
      subtitle: 'Decreto 61/2022 · 3º y 4º EP · Bloque B y CE 7.1',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'decodificacion',
          name: 'Decodificación y precisión',
          weight: 25,
          curriculumRef: 'CE 7.1 · Bloque B (Precisión léxica)',
          levels: [
            'Errores frecuentes en sílabas complejas y pérdida habitual de la línea.',
            'Sustituciones o vacilaciones en palabras polisílabas o poco frecuentes.',
            'Precisión estable con 2–3 errores puntuales que a veces corrige.',
            'Lee con alta precisión todo tipo de palabras y autocorrige deslices.',
            'Lectura exacta y segura incluso en léxico nuevo o frases extensas.'
          ]
        },
        {
          id: 'ritmo',
          name: 'Ritmo y fluidez',
          weight: 25,
          curriculumRef: 'CE 7.1 · Bloque B (Fluidez y ritmo)',
          levels: [
            'Lectura fragmentada o muy lenta que impide seguir el hilo.',
            'Alterna tramos precipitados e imprecisos con paradas largas.',
            'Ritmo sostenido con vacilación puntual en párrafos densos.',
            'Ritmo equilibrado y continuo, cómodo para el oyente.',
            'Fluidez natural y constante adaptada a la estructura textual.'
          ]
        },
        {
          id: 'puntuacion',
          name: 'Respeto de signos de puntuación',
          weight: 20,
          curriculumRef: 'Bloque B y D (., , , ;, ..., ¡!, ¿?)',
          levels: [
            'Ignora la puntuación y lee de corrido sin pausas.',
            'Respeta solo punto y aparte o requiere recordatorio continuo.',
            'Pausa en puntos y comas principales; marca parte de ¿? y ¡!.',
            'Respeta con constancia puntos, comas, interrogaciones y exclamaciones.',
            'Aplica pausas y matices con precisión ante toda la puntuación del ciclo.'
          ]
        },
        {
          id: 'entonacion',
          name: 'Entonación y expresividad',
          weight: 20,
          curriculumRef: 'Bloque B (Lectura expresiva y prosodia)',
          levels: [
            'Tono monótono sin variación tonal en todo el texto.',
            'Entonación rígida o poco ajustada a preguntas, diálogos o exclamaciones.',
            'Entonación adecuada en narración y en preguntas evidentes.',
            'Varía el tono con expresividad en diálogos y momentos clave.',
            'Prosodia natural que refleja emociones y mantiene la atención.'
          ]
        },
        {
          id: 'volumen',
          name: 'Volumen y postura',
          weight: 10,
          curriculumRef: 'Bloque B (Dicción y postura)',
          levels: [
            'Voz apenas audible acorde a sus posibilidades; lectura difícil de seguir.',
            'Volumen bajo desde el fondo del aula o articulación poco nítida.',
            'Volumen audible y seguimiento estable acorde a sus posibilidades.',
            'Voz proyectada y clara; postura abierta con contacto visual puntual.',
            'Dicción nítida, volumen equilibrado y presencia segura acorde a sus posibilidades.'
          ]
        }
      ]
    },
    comprension: {
      title: 'Comprensión Lectora · 2º Ciclo EP',
      subtitle: 'Decreto 61/2022 · 3º y 4º EP · CE 4.1, CE 4.2 y CE 9.2',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'literal',
          name: 'Literal',
          weight: 30,
          curriculumRef: 'CE 4.1 · Bloque B (Ideas relevantes)',
          levels: [
            'No logra recuperar datos explícitos básicos del texto.',
            'Localiza únicamente datos muy evidentes o tras relectura guiada.',
            'Identifica ideas principales y responde preguntas explícitas.',
            'Recupera detalles relevantes y sintetiza el orden de los hechos.',
            'Cita con exactitud la información explícita como evidencia.'
          ]
        },
        {
          id: 'inferencial',
          name: 'Inferencial',
          weight: 40,
          curriculumRef: 'CE 4.1 · Bloque B (Inferencias y contexto)',
          levels: [
            'Se limita a lo literal; no deduce significados ni causas por contexto.',
            'Formula inferencias aisladas con errores de interpretación.',
            'Deduce relaciones causa-efecto e intenciones básicas del texto.',
            'Infiere información implícita y vocabulario desconocido con acierto.',
            'Integra múltiples pistas del texto para construir inferencias precisas.'
          ]
        },
        {
          id: 'critica',
          name: 'Crítica / Valorativa',
          weight: 30,
          curriculumRef: 'CE 4.2 · Valoración de contenido y estructura',
          levels: [
            'No emite valoración ni identifica la intención del texto.',
            'Aporta una opinión vaga sin relación con el contenido leído.',
            'Valora el contenido y señala un elemento concreto del texto.',
            'Justifica su opinión con un ejemplo o idea tomada del texto.',
            'Argumenta con claridad sobre contenido, propósito o estructura.'
          ]
        }
      ]
    }
  },
  '3º Ciclo': {
    fluidez: {
      title: 'Fluidez Lectora · 3º Ciclo EP',
      subtitle: 'Decreto 61/2022 · 5º y 6º EP · Bloque B y CE 7.1',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'decodificacion',
          name: 'Decodificación y precisión',
          weight: 25,
          curriculumRef: 'CE 7.1 · Bloque B (Precisión y léxico complejo)',
          levels: [
            'Errores frecuentes que alteran el significado de varias frases.',
            'Precisión inestable ante tecnicismos, extranjerismos o palabras largas.',
            'Precisión estable con autocorrecciones puntuales.',
            'Lectura precisa en textos de relativa complejidad y léxico variado.',
            'Exactitud lectora constante incluso en vocabulario técnico o extenso.'
          ]
        },
        {
          id: 'ritmo',
          name: 'Ritmo y fluidez',
          weight: 25,
          curriculumRef: 'CE 7.1 · Bloque B (Prosodia: ritmo)',
          levels: [
            'Ritmo muy fragmentado o apresurado que impide comprender.',
            'Interrupciones frecuentes o velocidad desigual entre párrafos.',
            'Ritmo estable y comprensible en la mayor parte del texto.',
            'Ritmo equilibrado con pausas ajustadas a la sintaxis.',
            'Control completo del ritmo lector adaptado al género y propósito.'
          ]
        },
        {
          id: 'puntuacion',
          name: 'Respeto de signos de puntuación',
          weight: 20,
          curriculumRef: 'Bloque D (Raya, comillas, dos puntos, ..., ¿?, ¡!)',
          levels: [
            'Omite pausas de signos básicos y no marca cambios de párrafo.',
            'Pausas irregulares; ignora signos secundarios (raya, comillas, :).',
            'Respeta puntuación principal e inicia marcas de inciso y diálogo.',
            'Interpreta con acierto raya, comillas, dos puntos y puntos suspensivos.',
            'Integra toda la puntuación al servicio del sentido y el énfasis.'
          ]
        },
        {
          id: 'entonacion',
          name: 'Entonación y expresividad',
          weight: 20,
          curriculumRef: 'Bloque B (Prosodia: entonación y énfasis)',
          levels: [
            'Tono neutro sin reflejar intención ni emoción textual.',
            'Entonación poco variada; no diferencia registro ni diálogos.',
            'Adecua la entonación al sentido global del pasaje.',
            'Modula voz, intención y énfasis según el género textual.',
            'Prosodia expresiva, matizada y natural en todo el texto.'
          ]
        },
        {
          id: 'volumen',
          name: 'Volumen y postura',
          weight: 10,
          curriculumRef: 'Bloque B (Dicción: articulación y volumen)',
          levels: [
            'Voz apenas audible acorde a sus posibilidades o articulación confusa.',
            'Volumen desigual en el aula o lectura insegura.',
            'Articulación clara y volumen suficiente para toda la clase.',
            'Proyección vocal firme y contacto visual puntual acorde a sus posibilidades.',
            'Dicción nítida, volumen equilibrado y presencia segura acorde a sus posibilidades.'
          ]
        }
      ]
    },
    comprension: {
      title: 'Comprensión Lectora · 3º Ciclo EP',
      subtitle: 'Decreto 61/2022 · 5º y 6º EP · CE 4.1, CE 4.2 y CE 9.2',
      levelLabels: [...DEFAULT_LEVEL_LABELS],
      criteria: [
        {
          id: 'literal',
          name: 'Literal',
          weight: 25,
          curriculumRef: 'CE 4.1 · Bloque B (Ideas clave y estructura)',
          levels: [
            'No identifica ideas principales ni datos explícitos relevantes.',
            'Confunde ideas principales con secundarias; requiere relectura guiada.',
            'Localiza datos explícitos y resume el contenido esencial.',
            'Selecciona evidencias textuales exactas y organiza ideas clave.',
            'Síntesis rigurosa de información explícita y estructura textual.'
          ]
        },
        {
          id: 'inferencial',
          name: 'Inferencial',
          weight: 40,
          curriculumRef: 'CE 4.1 · Bloque B (Implícitos y lenguaje figurado)',
          levels: [
            'No interpreta implícitos, ironías ni vocabulario por contexto.',
            'Deduce relaciones simples con fallos en inferencias complejas.',
            'Realiza inferencias coherentes sobre motivos, causas y sentido global.',
            'Interpreta lenguaje figurado básico y deduce significados con precisión.',
            'Inferencias profundas respaldadas integrando todo el texto.'
          ]
        },
        {
          id: 'critica',
          name: 'Crítica / Valorativa',
          weight: 35,
          curriculumRef: 'CE 4.2 · Calidad, fiabilidad e idoneidad',
          levels: [
            'No formula juicios ni identifica la intención del autor.',
            'Expresa opiniones sin base textual ni argumentos.',
            'Valora contenido y propósito aportando una razón pertinente.',
            'Argumenta con citas o datos y evalúa aspectos formales o fiabilidad.',
            'Reflexión crítica autónoma y matizada apoyada en criterios sólidos.'
          ]
        }
      ]
    }
  }
};

// ============================================================================
// UTILIDADES GENERALES
// ============================================================================
const $ = (id) => document.getElementById(id);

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

function countWords(text) {
  const cleaned = String(text || '')
    .replace(/[\u2014\u2013]/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned
    .split(/\s+/)
    .filter((token) => /[a-zA-ZÀ-ÿ0-9ñÑüÜ]/.test(token))
    .length;
}

function formatClock(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function getOfficialGrade(score) {
  const n = Number(score) || 0;
  if (n >= 9) return { code: 'SB', label: 'Sobresaliente', hex: '#10b981', badgeLight: 'bg-emerald-50 text-emerald-700 border-emerald-200', badgeDark: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
  if (n >= 7) return { code: 'NT', label: 'Notable', hex: '#3b82f6', badgeLight: 'bg-blue-50 text-blue-700 border-blue-200', badgeDark: 'bg-blue-500/15 text-blue-300 border-blue-500/30' };
  if (n >= 6) return { code: 'BI', label: 'Bien', hex: '#06b6d4', badgeLight: 'bg-cyan-50 text-cyan-700 border-cyan-200', badgeDark: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' };
  if (n >= 5) return { code: 'SU', label: 'Suficiente', hex: '#f59e0b', badgeLight: 'bg-amber-50 text-amber-700 border-amber-200', badgeDark: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  return { code: 'IN', label: 'Insuficiente', hex: '#f43f5e', badgeLight: 'bg-rose-50 text-rose-700 border-rose-200', badgeDark: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
}

function getLevelVisual(levelIdx, totalLevels, isDark) {
  const ratio = totalLevels <= 1 ? 1 : levelIdx / (totalLevels - 1);
  if (ratio <= 0.15) return { dot: 'bg-rose-500', selected: isDark ? 'bg-rose-500/15 border-rose-500/70 text-rose-100' : 'bg-rose-50 border-rose-400 text-rose-950' };
  if (ratio <= 0.38) return { dot: 'bg-orange-500', selected: isDark ? 'bg-orange-500/15 border-orange-500/70 text-orange-100' : 'bg-orange-50 border-orange-400 text-orange-950' };
  if (ratio <= 0.62) return { dot: 'bg-amber-500', selected: isDark ? 'bg-amber-500/15 border-amber-500/70 text-amber-100' : 'bg-amber-50 border-amber-400 text-amber-950' };
  if (ratio <= 0.85) return { dot: 'bg-sky-500', selected: isDark ? 'bg-sky-500/15 border-sky-500/70 text-sky-100' : 'bg-sky-50 border-sky-400 text-sky-950' };
  return { dot: 'bg-emerald-500', selected: isDark ? 'bg-emerald-500/15 border-emerald-500/70 text-emerald-100' : 'bg-emerald-50 border-emerald-400 text-emerald-950' };
}

function getTotalWeight(rubric) {
  if (!rubric || !Array.isArray(rubric.criteria)) return 0;
  return rubric.criteria.reduce((s, c) => s + (Number(c.weight) || 0), 0);
}

function calculateRubricScore(scores, rubric) {
  if (!rubric || !Array.isArray(rubric.criteria) || !rubric.criteria.length) return 0;
  const maxLvl = (rubric.levelLabels && rubric.levelLabels.length) || 5;
  const wSum = getTotalWeight(rubric);
  if (wSum <= 0) return 0;
  let total = 0;
  rubric.criteria.forEach((c) => {
    const val = Number(scores && scores[c.id]) || 0;
    if (val > 0) total += (val / maxLvl) * ((Number(c.weight) || 0) / wSum) * 10;
  });
  return Number(total.toFixed(2));
}

function score10ToLevel(score10, maxLvl = 5) {
  const n = Math.max(0, Math.min(10, Number(score10) || 0));
  if (n >= 9) return Math.min(maxLvl, 5);
  if (n >= 7) return Math.min(maxLvl, 4);
  if (n >= 5.5) return Math.min(maxLvl, 3);
  if (n >= 3.5) return Math.min(maxLvl, 2);
  return 1;
}

function computeFluidezMetrics({ elapsedSeconds, wordsRead, errors }) {
  const sec = Math.max(0, Number(elapsedSeconds) || 0);
  const words = Math.max(0, Number(wordsRead) || 0);
  const errs = Math.max(0, Math.min(words, Number(errors) || 0));
  const grossPpm = sec > 0 && words > 0 ? Math.round((words / sec) * 60) : 0;
  const netPpm = sec > 0 && words > 0 ? Math.round((Math.max(0, words - errs) / sec) * 60) : 0;
  const accuracyPct = words > 0 ? Number(((Math.max(0, words - errs) / words) * 100).toFixed(1)) : 0;
  let accuracyLabel = 'Sin datos';
  if (words > 0) {
    if (accuracyPct >= 95) accuracyLabel = 'Lectura independiente (≥95%)';
    else if (accuracyPct >= 90) accuracyLabel = 'Nivel instruccional (90–94%)';
    else accuracyLabel = 'Necesita apoyo (<90%)';
  }
  return { grossPpm, netPpm, accuracyPct, accuracyLabel };
}

function computeQuestionBlockScores(questions) {
  const buckets = { literal: [], inferencial: [], critica: [] };
  (Array.isArray(questions) ? questions : []).forEach((q) => {
    const lvl = buckets[q.level] ? q.level : 'literal';
    if (q.score === 0 || q.score === 0.5 || q.score === 1) {
      buckets[lvl].push(q.score);
    }
  });
  const out = {};
  ['literal', 'inferencial', 'critica'].forEach((k) => {
    const arr = buckets[k];
    out[k] = arr.length ? Number(((arr.reduce((a, b) => a + b, 0) / arr.length) * 10).toFixed(2)) : null;
  });
  return out;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showToast(message, type = 'success') {
  const container = $('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  const cls = type === 'error'
    ? 'bg-rose-600/95 text-white border-rose-500'
    : type === 'info'
      ? 'bg-violet-700/95 text-white border-violet-600'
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

async function copyToClipboard(text) {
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
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

// ============================================================================
// DATOS DEMO INICIALES (ANONIMIZADOS RGPD — updatedAt = null)
// ============================================================================
function buildDemoTexts() {
  const now = Date.now();
  const t1Standard = `El sábado por la mañana, Lucía y su hermano pequeño bajaron al patio del barrio para preparar el huerto comunitario. Llevaban una caja de madera con semillas de tomate, lechuga y menta. Antes de empezar, se pusieron los guantes y revisaron que la tierra estuviera húmeda y suelta.

Al remover el primer rincón, encontraron un pequeño caracol escondido bajo una maceta rota. En lugar de apartarlo lejos, lo trasladaron con cuidado a un arbusto cercano donde tendría sombra y hojas frescas. Después, trazaron tres surcos rectos y dejaron la distancia justa entre cada semilla para que las raíces pudieran crecer sin molestarse.

Cuando terminaron, colocaron un cartel pintado a mano que decía: «Riega despacio y observa cómo crece». Un vecino mayor se acercó desde el balcón y les sonrió agradecido: desde hacía meses nadie cuidaba aquel rincón soleado.`;

  const t1Dua = `El sábado, Lucía y su hermano bajaron al patio del barrio.
Querían preparar un huerto pequeño con semillas de tomate, lechuga y menta.
Primero se pusieron guantes y tocaron la tierra para ver si estaba húmeda.

Bajo una maceta rota vieron un caracol.
Lo llevaron con cuidado a un arbusto con sombra y hojas frescas.
Luego hicieron tres líneas en la tierra y plantaron las semillas separadas.

Al final pusieron un cartel: «Riega despacio y mira cómo crece».
Un vecino les sonrió desde su balcón porque le encantó ver el patio cuidado.`;

  const t2Standard = `¿Sabes cómo viaja una gota de agua desde la sierra hasta el grifo de tu casa? Todo comienza cuando la lluvia o el deshielo llenan los arroyos de montaña. Ese agua fría desciende rápidamente hacia ríos más grandes y se almacena en embalses, que funcionan como enormes depósitos naturales rodeados de presas.

Desde el embalse, el agua viaja por tuberías subterráneas hasta una planta potabilizadora. Allí se limpia con mucho cuidado: primero se retiran hojas y arena, después se filtra por capas muy finas y, por último, se desinfecta para que sea completamente segura para beber y cocinar.

Una vez limpia, el agua llega a los depósitos elevados de cada ciudad y pueblo. Gracias a la gravedad y a la presión de las tuberías, sale al abrir el grifo. Por eso, cerrar el grifo mientras te cepillas los dientes es un gesto sencillo que ayuda a proteger un recurso muy valioso.`;

  const t2Dua = `¿Cómo llega el agua desde la montaña hasta tu casa?
1. La lluvia y la nieve derretida llenan los arroyos y los ríos.
2. El agua se guarda en un embalse, que es un lago grande con presa.
3. Después pasa por tuberías hasta una planta donde la limpian muy bien.
4. En esa planta quitan la tierra, la filtran y eliminan microbios.
5. Por último, el agua limpia viaja hasta tu grifo.

Si cierras el grifo al lavarte los dientes, ahorras mucha agua cada día.`;

  return [
    {
      id: 'demo_text_huerto',
      title: 'El huerto del patio',
      grade: '3º EP',
      cycle: '2º Ciclo',
      textType: 'narrativo',
      difficulty: 'adecuada',
      topic: 'Cuidado del entorno y convivencia vecinal',
      standardText: t1Standard,
      duaText: t1Dua,
      duaVocabulary: [
        { term: 'Huerto comunitario', def: 'Terreno pequeño que cuidan entre varios vecinos.' },
        { term: 'Surco', def: 'Línea o canal que se abre en la tierra para sembrar.' },
        { term: 'Arbusto', def: 'Planta parecida a un árbol pequeño con varias ramas.' }
      ],
      duaHints: [
        'Fíjate en lo que hacen al principio, en el medio y al final.',
        'Subraya la palabra «caracol» para recordar qué hicieron con él.'
      ],
      questions: {
        literal: [
          { id: 'q1_l1', question: '¿Qué tres tipos de semillas llevaban en la caja de madera?', answerKey: 'Semillas de tomate, lechuga y menta.' },
          { id: 'q1_l2', question: '¿Dónde encontraron al caracol?', answerKey: 'Escondido bajo una maceta rota.' }
        ],
        inferencial: [
          { id: 'q1_i1', question: '¿Por qué trasladaron el caracol a un arbusto en lugar de dejarlo al sol?', answerKey: 'Para protegerlo y darle sombra y hojas frescas donde pudiera vivir.' },
          { id: 'q1_i2', question: '¿Cómo se sentía el vecino mayor al ver el trabajo de los hermanos?', answerKey: 'Agradecido y contento, porque el patio llevaba meses sin cuidarse.' }
        ],
        critica: [
          { id: 'q1_c1', question: '¿Crees que el cartel que pusieron es buena idea? Explica por qué.', answerKey: 'Respuesta abierta razonada (invita a cuidar y respetar el esfuerzo común).' }
        ]
      },
      createdAt: now - 15 * 86400000,
      updatedAt: now - 15 * 86400000
    },
    {
      id: 'demo_text_agua',
      title: 'El viaje de una gota de agua',
      grade: '4º EP',
      cycle: '2º Ciclo',
      textType: 'informativo',
      difficulty: 'adecuada',
      topic: 'Ciclo urbano del agua y ahorro responsable',
      standardText: t2Standard,
      duaText: t2Dua,
      duaVocabulary: [
        { term: 'Embalse', def: 'Lugar grande donde se almacena agua de un río.' },
        { term: 'Potabilizadora', def: 'Fábrica especial que limpia el agua para poder beberla.' },
        { term: 'Gravedad', def: 'Fuerza que hace que el agua baje desde zonas altas.' }
      ],
      duaHints: [
        'Lee los números en orden para seguir el viaje del agua.',
        'Busca al final qué gesto sencillo puedes hacer en casa.'
      ],
      questions: {
        literal: [
          { id: 'q2_l1', question: '¿Cómo se llaman los grandes depósitos donde se almacena el agua de los ríos?', answerKey: 'Embalses.' },
          { id: 'q2_l2', question: '¿Qué gesto de ahorro se menciona en el último párrafo?', answerKey: 'Cerrar el grifo mientras te cepillas los dientes.' }
        ],
        inferencial: [
          { id: 'q2_i1', question: '¿Por qué no se puede beber directamente el agua del embalse sin pasar por la planta?', answerKey: 'Porque lleva hojas, arena y posibles microorganismos; necesita filtrarse y desinfectarse.' },
          { id: 'q2_i2', question: '¿Por qué crees que los depósitos de las ciudades se construyen en lugares elevados?', answerKey: 'Para aprovechar la gravedad y que el agua llegue con presión a los grifos.' }
        ],
        critica: [
          { id: 'q2_c1', question: '¿Qué otras dos medidas propondrías en tu colegio para cuidar el agua?', answerKey: 'Respuesta abierta con dos propuestas concretas y viables.' }
        ]
      },
      createdAt: now - 10 * 86400000,
      updatedAt: now - 10 * 86400000
    }
  ];
}

function buildDemoEvaluations() {
  const now = Date.now();
  const day = 86400000;
  const fRubric = DEFAULT_RUBRICS['2º Ciclo'].fluidez;
  const cRubric = DEFAULT_RUBRICS['2º Ciclo'].comprension;

  const makeFluidez = (id, studentCode, group, term, textTitle, totalWords, wordsRead, sec, errors, selfCorrections, scores, comment, daysAgo) => {
    const metrics = computeFluidezMetrics({ elapsedSeconds: sec, wordsRead, errors });
    const totalGrade = calculateRubricScore(scores, fRubric);
    return {
      id,
      type: 'fluidez',
      grade: '3º EP',
      cycle: '2º Ciclo',
      group,
      term,
      studentCode,
      textTitle,
      textId: 'demo_text_huerto',
      adaptationType: 'Estándar',
      timerMode: '60',
      elapsedSeconds: sec,
      totalWords,
      wordsRead,
      errors,
      selfCorrections,
      ...metrics,
      scores,
      totalGrade,
      officialGrade: getOfficialGrade(totalGrade).code,
      teacherComment: comment,
      rubricSnapshot: deepClone(fRubric),
      date: now - daysAgo * day,
      updatedAt: now - daysAgo * day
    };
  };

  const makeComp = (id, studentCode, group, term, textTitle, readingMode, scores, contrastNote, comment, daysAgo) => {
    const totalGrade = calculateRubricScore(scores, cRubric);
    const levelScores = {
      literal: Number(((scores.literal / 5) * 10).toFixed(2)),
      inferencial: Number(((scores.inferencial / 5) * 10).toFixed(2)),
      critica: Number(((scores.critica / 5) * 10).toFixed(2))
    };
    return {
      id,
      type: 'comprension',
      grade: '3º EP',
      cycle: '2º Ciclo',
      group,
      term,
      studentCode,
      textTitle,
      textId: 'demo_text_huerto',
      adaptationType: 'Estándar',
      readingMode,
      scoringMode: 'levels',
      levelScores,
      questions: [],
      scores,
      totalGrade,
      officialGrade: getOfficialGrade(totalGrade).code,
      contrastNote,
      teacherComment: comment,
      rubricSnapshot: deepClone(cRubric),
      date: now - daysAgo * day,
      updatedAt: now - daysAgo * day
    };
  };

  return [
    makeFluidez('demo_f_1', 'EP3-01', 'A', '1º', 'El huerto del patio', 142, 96, 60, 4, 2, { decodificacion: 4, ritmo: 3, puntuacion: 3, entonacion: 4, volumen: 4 }, 'Buena expresividad; practicar pausas breves en comas.', 21),
    makeFluidez('demo_f_2', 'EP3-01', 'A', '2º', 'El viaje de una gota de agua', 155, 108, 60, 2, 1, { decodificacion: 4, ritmo: 4, puntuacion: 4, entonacion: 4, volumen: 4 }, 'Avance claro en velocidad y precisión lectora.', 5),
    makeComp('demo_c_1', 'EP3-01', 'A', '1º', 'El huerto del patio', 'voz_alta', { literal: 4, inferencial: 3, critica: 3 }, 'Lee con fluidez pero le cuesta inferir.', 'Localiza muy bien los datos explícitos; apoyar preguntas de causa.', 19),
    makeComp('demo_c_2', 'EP3-01', 'A', '2º', 'El viaje de una gota de agua', 'silenciosa', { literal: 5, inferencial: 4, critica: 4 }, 'Comprende mejor en silencio.', 'Gran salto inferencial cuando dispone de relectura silenciosa.', 3),
    makeFluidez('demo_f_3', 'EP3-02', 'A', '1º', 'El huerto del patio', 142, 82, 60, 6, 3, { decodificacion: 3, ritmo: 3, puntuacion: 2, entonacion: 3, volumen: 3 }, 'Autocorrige con frecuencia; reforzar pausas en punto y seguido.', 18),
    makeComp('demo_c_3', 'EP3-02', 'A', '1º', 'El huerto del patio', 'silenciosa', { literal: 4, inferencial: 3, critica: 4 }, 'Comprende mejor en silencio.', 'Aporta opiniones muy sensatas cuando se le da tiempo para pensar.', 17)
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
  updatedAt: null, // null en demo inicial para no pisar Firestore
  activeGrade: '3º EP',
  evaluations: [],
  texts: [],
  syncedGroups: [],
  rubrics: deepClone(DEFAULT_RUBRICS),
  ppmRanges: deepClone(DEFAULT_PPM_RANGES),
  config: { ...DEFAULT_CONFIG },
  privateAi: { apiKey: '', model: DEFAULT_AI_MODEL }
};

const ui = {
  activeView: 'fluidez', // fluidez | comprension | textos | historial | rubricas
  // Fluidez form
  editingFluidezId: null,
  fluidezSnapshotRubric: null,
  fluidezScores: {},
  fluidezTextId: null,
  fluidezPassageVariant: 'standard',
  fluidezErrors: 0,
  fluidezCorrections: 0,
  // Cronómetro
  timerMode: '60', // '60' | 'free'
  timerRunning: false,
  timerElapsedMs: 0,
  timerStartedAt: null,
  timerInterval: null,
  // Comprensión form
  editingCompId: null,
  compSnapshotRubric: null,
  compScores: {},
  compReadingMode: 'voz_alta', // voz_alta | silenciosa
  compScoringMode: 'levels',   // levels | questions
  compQuestions: [],
  compTextId: null,
  // Textos / Copiloto IA
  editingText: null, // draft object
  genLoading: false,
  genAbortController: null,
  // Historial
  histType: 'fluidez', // fluidez | comprension | all
  histGrade: 'all',
  histGroup: 'all',
  histTerm: 'all',
  histStudent: 'all',
  histSearch: '',
  // Rúbricas y PPM
  rubricTab: 'fluidez', // fluidez | comprension | ppm
  rubricCycle: '2º Ciclo',
  // Modales / impresión
  printTextObj: null,
  printVariant: 'standard', // standard | dua | teacher
  evalToDelete: null,
  textToDelete: null,
  showKeyText: false
};

let lastRemotePrivateAi = null;
let userExplicitlyClearedAiKey = false;
let rubricSaveTimer = null;

const charts = {
  fluidez: null,
  comprension: null,
  compTrend: null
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
      if (backupCorrupt) window.localStorage.setItem(STORAGE_KEY_CORRUPT, raw);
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
    activeGrade: state.activeGrade || '3º EP',
    evaluations: state.evaluations,
    texts: state.texts,
    syncedGroups: Array.isArray(state.syncedGroups) ? state.syncedGroups : [],
    rubrics: state.rubrics,
    ppmRanges: state.ppmRanges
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
  if (touchUpdatedAt) state.updatedAt = new Date().toISOString();

  try {
    window.localStorage.setItem(STORAGE_KEY_DATA, JSON.stringify(buildDataPayload()));
    window.localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(sanitizeConfigForStorage(state.config)));
    savePrivateAi({ syncCloud: false });
    if (!cloudSync.isConnected()) setSyncStatus('local', 'Modo local aislado');
  } catch (_) {
    if (!cloudSync.isConnected()) setSyncStatus('local', 'Sesión local (memoria)');
  }

  if (syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
    cloudSync.schedulePush();
  }
}

function normalizeRubrics(rawRubrics) {
  const out = deepClone(DEFAULT_RUBRICS);
  if (!rawRubrics || typeof rawRubrics !== 'object') return out;
  CYCLES.forEach((cyc) => {
    ['fluidez', 'comprension'].forEach((t) => {
      const cand = rawRubrics[cyc] && rawRubrics[cyc][t];
      if (cand && Array.isArray(cand.criteria) && cand.criteria.length && Array.isArray(cand.levelLabels) && cand.levelLabels.length >= 3) {
        out[cyc][t] = {
          title: cand.title || out[cyc][t].title,
          subtitle: cand.subtitle || out[cyc][t].subtitle,
          levelLabels: cand.levelLabels.slice(0, 7),
          criteria: cand.criteria.map((c, idx) => ({
            id: c.id || `crit_${idx}`,
            name: c.name || `Criterio ${idx + 1}`,
            weight: Number(c.weight) || 0,
            curriculumRef: c.curriculumRef || `Decreto 61/2022 · ${cyc}`,
            levels: Array.from({ length: cand.levelLabels.length }, (_, li) => (c.levels && c.levels[li]) || `Nivel ${li + 1}`)
          }))
        };
      }
    });
  });
  return out;
}

function normalizePpmRanges(rawRanges) {
  const out = deepClone(DEFAULT_PPM_RANGES);
  if (!rawRanges || typeof rawRanges !== 'object') return out;
  GRADES.forEach((g) => {
    if (rawRanges[g] && typeof rawRanges[g] === 'object') {
      out[g] = {
        min: Math.max(0, Number(rawRanges[g].min) || out[g].min),
        max: Math.max(0, Number(rawRanges[g].max) || out[g].max),
        note: String(rawRanges[g].note ?? out[g].note)
      };
    }
  });
  return out;
}

function normalizeTextQuestions(rawQ) {
  const out = { literal: [], inferencial: [], critica: [] };
  if (!rawQ || typeof rawQ !== 'object') return out;
  ['literal', 'inferencial', 'critica'].forEach((lvl) => {
    if (Array.isArray(rawQ[lvl])) {
      out[lvl] = rawQ[lvl].map((item, idx) => ({
        id: item.id || `q_${lvl}_${Date.now()}_${idx}`,
        question: String(item.question || '').trim(),
        answerKey: String(item.answerKey || '').trim()
      })).filter((q) => q.question);
    }
  });
  return out;
}

function normalizeLoadedState(raw) {
  const activeGrade = GRADES.includes(raw.activeGrade) ? raw.activeGrade : '3º EP';
  const evaluations = Array.isArray(raw.evaluations)
    ? raw.evaluations.map((ev) => ({
        ...ev,
        type: ev.type === 'comprension' ? 'comprension' : 'fluidez',
        grade: GRADES.includes(ev.grade) ? ev.grade : activeGrade,
        cycle: ev.cycle || getCycleForGrade(GRADES.includes(ev.grade) ? ev.grade : activeGrade),
        studentCode: String(ev.studentCode || ev.studentName || 'EP-00').trim()
      }))
    : [];
  evaluations.sort((a, b) => (b.date || 0) - (a.date || 0));

  const texts = Array.isArray(raw.texts)
    ? raw.texts.map((t, idx) => ({
        id: t.id || `txt_${Date.now()}_${idx}`,
        title: String(t.title || 'Texto sin título'),
        grade: GRADES.includes(t.grade) ? t.grade : activeGrade,
        cycle: t.cycle || getCycleForGrade(GRADES.includes(t.grade) ? t.grade : activeGrade),
        textType: TEXT_TYPES[t.textType] ? t.textType : 'narrativo',
        difficulty: t.difficulty || 'adecuada',
        topic: String(t.topic || ''),
        standardText: String(t.standardText || ''),
        duaText: String(t.duaText || ''),
        duaVocabulary: Array.isArray(t.duaVocabulary) ? t.duaVocabulary : [],
        duaHints: Array.isArray(t.duaHints) ? t.duaHints : [],
        questions: normalizeTextQuestions(t.questions),
        createdAt: t.createdAt || Date.now(),
        updatedAt: t.updatedAt || Date.now()
      }))
    : [];
  texts.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  return {
    activeGrade,
    evaluations,
    texts,
    syncedGroups: Array.isArray(raw.syncedGroups)
      ? raw.syncedGroups.map((g) => ({
          id: String(g.id || g.name || ''),
          name: String(g.name || 'Grupo'),
          grade: String(g.grade || activeGrade),
          codes: Array.isArray(g.codes) ? g.codes.map((c) => String(c || '').trim()).filter(Boolean) : []
        }))
      : [],
    rubrics: normalizeRubrics(raw.rubrics),
    ppmRanges: normalizePpmRanges(raw.ppmRanges)
  };
}

function loadInitialData() {
  loadPrivateAi();
  const savedData = safeReadStorage(STORAGE_KEY_DATA, true);
  const savedConfig = safeReadStorage(STORAGE_KEY_CONFIG, false);

  if (savedData && (Array.isArray(savedData.evaluations) || Array.isArray(savedData.texts))) {
    const norm = normalizeLoadedState(savedData);
    state.updatedAt = savedData.updatedAt || null;
    state.activeGrade = norm.activeGrade;
    state.evaluations = norm.evaluations;
    state.texts = norm.texts;
    state.syncedGroups = norm.syncedGroups;
    state.rubrics = norm.rubrics;
    state.ppmRanges = norm.ppmRanges;
    state.config = sanitizeConfigForStorage(savedConfig || {});
  } else {
    state.updatedAt = null;
    state.activeGrade = '3º EP';
    state.texts = buildDemoTexts();
    state.evaluations = buildDemoEvaluations();
    state.rubrics = deepClone(DEFAULT_RUBRICS);
    state.ppmRanges = deepClone(DEFAULT_PPM_RANGES);
    state.config = sanitizeConfigForStorage(savedConfig || DEFAULT_CONFIG);
  }
  ui.rubricCycle = getCycleForGrade(state.activeGrade);
  saveState({ touchUpdatedAt: false, syncCloud: false });
}

// ============================================================================
// FIREBASE SYNC (AISLADO POR SLUG 'lectura' -> lectura_app/{userId})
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
  state.activeGrade = norm.activeGrade;
  state.evaluations = norm.evaluations;
  state.texts = norm.texts;
  state.syncedGroups = norm.syncedGroups;
  state.rubrics = norm.rubrics;
  state.ppmRanges = norm.ppmRanges;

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
      return { apiKey: localKey, model: String(state.privateAi.model || '').trim() || DEFAULT_AI_MODEL };
    }
    if (!userExplicitlyClearedAiKey && lastRemotePrivateAi && lastRemotePrivateAi.apiKey) {
      return { apiKey: lastRemotePrivateAi.apiKey, model: lastRemotePrivateAi.model || DEFAULT_AI_MODEL };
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
    showToast('Nube reservada al titular. Tu trabajo continúa seguro en modo local.', 'info');
  }
});

// ============================================================================
// UI HELPERS, TEMA Y MODALES
// ============================================================================
function setSyncStatus(mode, msg) {
  const dot = $('sync-dot');
  const text = $('sync-text');
  if (!dot || !text) return;
  text.textContent = msg || 'Modo local aislado';
  let cls = 'bg-slate-400';
  if (mode === 'cloud') cls = 'bg-emerald-500';
  else if (mode === 'syncing') cls = 'bg-amber-400 animate-pulse';
  dot.className = `w-2 h-2 rounded-full shrink-0 ${cls}`;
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
  const modelSpan = $('gen-active-model');
  if (modelSpan) modelSpan.textContent = state.privateAi.model || DEFAULT_AI_MODEL;
  if (!btn || !lbl) return;
  const hasKey = Boolean(String(state.privateAi.apiKey || '').trim());
  lbl.textContent = hasKey ? 'API AI Studio Activa' : 'Conectar API AI Studio';
  btn.className = hasKey
    ? 'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
    : 'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors bg-white dark:bg-zinc-800/80 hover:bg-slate-50 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-slate-200 dark:border-zinc-700/80';
}

function populateGradeSelects() {
  const ids = ['fluidez-grade', 'comp-grade', 'gen-grade', 'ed-grade'];
  ids.forEach((id) => {
    const el = $(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = GRADES.map((g) => `<option value="${g}">${g} (${getCycleForGrade(g)})</option>`).join('');
    el.value = GRADES.includes(prev) ? prev : state.activeGrade;
  });

  ['lib-filter-grade', 'hist-filter-grade'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    const prev = el.value || 'all';
    el.innerHTML = `<option value="all">Todos los cursos</option>` + GRADES.map((g) => `<option value="${g}">${g}</option>`).join('');
    el.value = prev;
  });
}

function refreshDatalists() {
  const studentSet = new Set(state.evaluations.map((e) => e.studentCode).filter(Boolean));
  const groupSet = new Set(state.evaluations.map((e) => e.group).filter(Boolean));
  (Array.isArray(state.syncedGroups) ? state.syncedGroups : []).forEach((g) => {
    if (g.name) groupSet.add(g.name);
    (Array.isArray(g.codes) ? g.codes : []).forEach((c) => { if (c) studentSet.add(c); });
  });
  const selGroup = getSelectedCoreGroup();
  if (selGroup) {
    groupSet.add(selGroup.name);
    getStudentsByGroup(coreData, selGroup.id, { includeInactive: false }).forEach((cs) => studentSet.add(cs.code));
  }
  const students = Array.from(studentSet).sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  const groups = Array.from(groupSet).sort((a, b) => a.localeCompare(b, 'es'));
  const sEl = $('students-datalist');
  const gEl = $('groups-datalist');
  if (sEl) sEl.innerHTML = students.map((s) => `<option value="${escapeHtml(s)}"></option>`).join('');
  if (gEl) gEl.innerHTML = groups.map((g) => `<option value="${escapeHtml(g)}"></option>`).join('');
}

function styleSegmentButtons(selector, attr, activeValue, activeClass = 'bg-white dark:bg-zinc-800 text-violet-700 dark:text-white shadow-sm') {
  document.querySelectorAll(selector).forEach((btn) => {
    const active = btn.getAttribute(attr) === activeValue;
    btn.classList.remove(...'bg-white dark:bg-zinc-800 text-violet-700 text-indigo-700 dark:text-white shadow-sm text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200'.split(' '));
    const cls = active ? activeClass : 'text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200';
    cls.split(' ').forEach((c) => btn.classList.add(c));
  });
}

// ============================================================================
// RENDERIZADO: NAVEGACIÓN Y CABECERA
// ============================================================================
function renderNavAndHeader() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const active = ui.activeView === btn.getAttribute('data-view');
    btn.className = `nav-btn w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ${
      active
        ? 'bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 dark:ring-1 dark:ring-violet-500/30'
        : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70 hover:text-slate-900 dark:hover:text-zinc-100'
    }`;
  });

  ['fluidez', 'comprension', 'textos', 'historial', 'rubricas'].forEach((v) => {
    $(`view-${v}`)?.classList.toggle('hidden', ui.activeView !== v);
  });

  const bf = $('nav-badge-fluidez');
  if (bf) {
    bf.textContent = 'Editando';
    bf.className = ui.editingFluidezId ? 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300' : 'hidden';
  }
  const bc = $('nav-badge-comprension');
  if (bc) {
    bc.textContent = 'Editando';
    bc.className = ui.editingCompId ? 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300' : 'hidden';
  }
  const bt = $('nav-badge-textos');
  if (bt) {
    bt.textContent = String(state.texts.length);
    bt.className = state.texts.length ? 'text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300' : 'hidden';
  }
  const bh = $('nav-badge-historial');
  if (bh) {
    bh.textContent = String(state.evaluations.length);
    bh.className = state.evaluations.length ? 'text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300' : 'hidden';
  }

  // Selector rápido de curso en sidebar
  const sg = $('sidebar-grades-grid');
  if (sg) {
    sg.innerHTML = GRADES.map((g) => {
      const active = g === state.activeGrade;
      return `<button type="button" data-sidebar-grade="${g}" class="py-1.5 rounded-lg text-[11px] font-bold border transition-all ${
        active
          ? 'bg-violet-600 text-white border-violet-600 shadow-sm'
          : 'bg-white dark:bg-zinc-800/70 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-700 hover:border-violet-400'
      }">${g.replace(' EP', '')}º</button>`.replace('ºº', 'º');
    }).join('');
  }

  const cycle = getCycleForGrade(state.activeGrade);
  const titleMap = {
    fluidez: 'Fluidez lectora (voz alta)',
    comprension: 'Comprensión lectora',
    textos: 'Copiloto IA y Biblioteca de textos',
    historial: 'Historial, filtros y evolución',
    rubricas: 'Rúbricas y rangos PPM'
  };
  const subMap = {
    fluidez: `${state.activeGrade} · Cronómetro, PPM, precisión y rúbrica observable`,
    comprension: `${state.activeGrade} · Literal, inferencial y crítica/valorativa`,
    textos: `${state.texts.length} texto(s) en biblioteca · Generador graduado con Gemini`,
    historial: `${state.evaluations.length} registro(s) · Métricas separadas sin mezclar`,
    rubricas: `Decreto 61/2022 · Editables sin alterar registros históricos`
  };
  $('topbar-title').textContent = titleMap[ui.activeView] || 'Lectura Studio';
  $('topbar-cycle-badge').textContent = `Decreto 61/2022 · ${cycle}`;
  $('topbar-subtitle').textContent = subMap[ui.activeView] || '';

  $('floating-score-bar')?.classList.toggle('hidden', ui.activeView !== 'fluidez' && ui.activeView !== 'comprension');
  updateSidebarApiButton();
}

// ============================================================================
// RENDERIZADO: CRONÓMETRO Y VISTA 1 (FLUIDEZ)
// ============================================================================
function getFluidezActiveRubric() {
  if (ui.fluidezSnapshotRubric) return ui.fluidezSnapshotRubric;
  const g = $('fluidez-grade')?.value || state.activeGrade;
  const cyc = getCycleForGrade(g);
  return state.rubrics[cyc].fluidez;
}

function getTimerElapsedSeconds() {
  return Math.max(0, Number($('fluidez-elapsed-seconds')?.value) || 0);
}

function updateTimerDisplay() {
  const disp = $('timer-display');
  const badge = $('timer-status-badge');
  const hint = $('timer-mode-hint');
  const elapsedSec = Math.floor(ui.timerElapsedMs / 1000);
  if (disp) {
    if (ui.timerMode === '60') {
      const rem = Math.max(0, 60 - elapsedSec);
      disp.textContent = formatClock(rem);
    } else {
      disp.textContent = formatClock(elapsedSec);
    }
  }
  if (hint) hint.textContent = ui.timerMode === '60' ? 'Cuenta atrás 01:00' : 'Cronómetro libre';
  if (badge) {
    if (ui.timerRunning) {
      badge.textContent = 'En marcha';
      badge.className = 'text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300';
    } else if (ui.timerElapsedMs > 0) {
      badge.textContent = 'En pausa';
      badge.className = 'text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300';
    } else {
      badge.textContent = 'Listo';
      badge.className = 'text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-slate-200/80 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300';
    }
  }
  const startBtn = $('btn-timer-start');
  const pauseBtn = $('btn-timer-pause');
  if (startBtn) {
    startBtn.disabled = ui.timerRunning;
    startBtn.textContent = ui.timerElapsedMs > 0 && !ui.timerRunning ? 'Reanudar' : 'Iniciar';
  }
  if (pauseBtn) pauseBtn.disabled = !ui.timerRunning;
}

function tickTimer() {
  if (!ui.timerRunning) return;
  const now = Date.now();
  const totalMs = ui.timerElapsedMs + (now - ui.timerStartedAt);
  ui.timerStartedAt = now;
  ui.timerElapsedMs = totalMs;

  if (ui.timerMode === '60' && ui.timerElapsedMs >= 60000) {
    ui.timerElapsedMs = 60000;
    stopTimerInterval();
    ui.timerRunning = false;
    $('fluidez-elapsed-seconds').value = '60';
    showToast('¡Tiempo completado! (60 segundos). Introduce las palabras leídas.', 'info');
  } else {
    $('fluidez-elapsed-seconds').value = String(Math.floor(ui.timerElapsedMs / 1000));
  }
  updateTimerDisplay();
  updateFluidezKPIs();
}

function stopTimerInterval() {
  if (ui.timerInterval) {
    clearInterval(ui.timerInterval);
    ui.timerInterval = null;
  }
}

function startTimer() {
  if (ui.timerRunning) return;
  if (ui.timerMode === '60' && ui.timerElapsedMs >= 60000) {
    ui.timerElapsedMs = 0;
  }
  ui.timerRunning = true;
  ui.timerStartedAt = Date.now();
  stopTimerInterval();
  ui.timerInterval = setInterval(tickTimer, 200);
  updateTimerDisplay();
}

function pauseTimer() {
  if (!ui.timerRunning) return;
  tickTimer();
  stopTimerInterval();
  ui.timerRunning = false;
  updateTimerDisplay();
  updateFluidezKPIs();
}

function resetTimer() {
  stopTimerInterval();
  ui.timerRunning = false;
  ui.timerElapsedMs = 0;
  ui.timerStartedAt = null;
  if ($('fluidez-elapsed-seconds')) $('fluidez-elapsed-seconds').value = '0';
  updateTimerDisplay();
  updateFluidezKPIs();
}

function updateFluidezKPIs() {
  const grade = $('fluidez-grade')?.value || state.activeGrade;
  const elapsedSeconds = getTimerElapsedSeconds();
  const wordsRead = Math.max(0, Number($('fluidez-words-read')?.value) || 0);
  const errors = ui.fluidezErrors;
  const { grossPpm, netPpm, accuracyPct, accuracyLabel } = computeFluidezMetrics({ elapsedSeconds, wordsRead, errors });

  $('fluidez-errors-count').textContent = String(ui.fluidezErrors);
  $('fluidez-corrections-count').textContent = String(ui.fluidezCorrections);
  $('kpi-gross-ppm').textContent = String(grossPpm);
  $('kpi-net-ppm').textContent = String(netPpm);
  $('kpi-accuracy').textContent = wordsRead > 0 ? `${accuracyPct.toFixed(1).replace('.', ',')}%` : '0%';
  $('kpi-accuracy-label').textContent = accuracyLabel;

  const accEl = $('kpi-accuracy');
  if (accEl) {
    accEl.className = `text-3xl font-black tabular-nums mt-0.5 ${
      wordsRead === 0 ? 'text-slate-500 dark:text-zinc-400'
      : accuracyPct >= 95 ? 'text-emerald-600 dark:text-emerald-400'
      : accuracyPct >= 90 ? 'text-amber-600 dark:text-amber-400'
      : 'text-rose-600 dark:text-rose-400'
    }`;
  }

  const rng = state.ppmRanges[grade] || DEFAULT_PPM_RANGES['3º EP'];
  $('kpi-ppm-range').textContent = `${rng.min}–${rng.max} PPM`;
  const stEl = $('kpi-ppm-status');
  if (stEl) {
    if (netPpm === 0) {
      stEl.textContent = 'Orientativo · Editable';
      stEl.className = 'text-[10px] font-semibold text-slate-500 dark:text-zinc-400';
    } else if (netPpm < rng.min) {
      stEl.textContent = 'Por debajo del rango orientativo';
      stEl.className = 'text-[10px] font-semibold text-amber-600 dark:text-amber-400';
    } else if (netPpm <= rng.max) {
      stEl.textContent = 'Dentro del rango orientativo';
      stEl.className = 'text-[10px] font-semibold text-emerald-600 dark:text-emerald-400';
    } else {
      stEl.textContent = 'Por encima del rango orientativo';
      stEl.className = 'text-[10px] font-semibold text-sky-600 dark:text-sky-400';
    }
  }

  updateFloatingBar();
}

function renderFluidezPassagePanel() {
  const panel = $('fluidez-passage-panel');
  if (!panel) return;
  const txt = state.texts.find((t) => t.id === ui.fluidezTextId);
  if (!txt) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  const bodyText = ui.fluidezPassageVariant === 'dua' && txt.duaText ? txt.duaText : txt.standardText;
  const wc = countWords(bodyText);
  $('fluidez-passage-summary').textContent = `Texto: ${txt.title} (${ui.fluidezPassageVariant === 'dua' ? 'DUA/DEA' : 'Estándar'})`;
  $('fluidez-passage-words').textContent = `${wc} palabras`;
  $('fluidez-passage-body').textContent = bodyText;
  styleSegmentButtons('.fluidez-variant-btn', 'data-passage-variant', ui.fluidezPassageVariant, 'bg-violet-600 text-white shadow-sm');
}

function populateLibrarySelects() {
  const opts = state.texts.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.title)} (${escapeHtml(t.grade)} · ${countWords(t.standardText)} pal.)</option>`).join('');
  const fs = $('fluidez-library-select');
  const cs = $('comp-library-select');
  if (fs) fs.innerHTML = `<option value="">Cargar texto de Biblioteca...</option>${opts}`;
  if (cs) cs.innerHTML = `<option value="">Cargar preguntas de Biblioteca...</option>${opts}`;
}

function renderRubricScoringCards(containerId, rubric, scoresObj, dataAttrPrefix) {
  const container = $(containerId);
  if (!container || !rubric) return;
  const totalWeight = getTotalWeight(rubric);
  const numLevels = (rubric.levelLabels && rubric.levelLabels.length) || 5;
  container.innerHTML = renderRubricMatrixTable({
    rubric,
    scores: scoresObj || {},
    showPartialScore: true,
    totalWeight: totalWeight > 0 ? totalWeight : 100,
    caption: rubric.title || 'Rúbrica de lectura',
    headerNote: `${rubric.title || 'Rúbrica'} · Escala de ${numLevels} niveles · Ponderación: ${totalWeight}%`,
    getCellAttrs: (crit, levelVal) => `data-${dataAttrPrefix}-crit="${escapeHtml(crit.id)}" data-${dataAttrPrefix}-level="${levelVal}"`
  });
}

function renderFluidezView() {
  populateLibrarySelects();
  $('fluidez-snapshot-banner')?.classList.toggle('hidden', !ui.fluidezSnapshotRubric);
  $('fluidez-mode-label').textContent = ui.editingFluidezId ? 'Editando Registro · Fluidez en voz alta' : 'Nueva Evaluación · Fluidez en voz alta';
  styleSegmentButtons('.timer-mode-btn', 'data-timer-mode', ui.timerMode);
  updateTimerDisplay();
  renderFluidezPassagePanel();
  renderRubricScoringCards('fluidez-criteria-list', getFluidezActiveRubric(), ui.fluidezScores, 'fluidez');
  updateFluidezKPIs();
}

// ============================================================================
// RENDERIZADO: VISTA 2 (COMPRENSIÓN)
// ============================================================================
function getCompActiveRubric() {
  if (ui.compSnapshotRubric) return ui.compSnapshotRubric;
  const g = $('comp-grade')?.value || state.activeGrade;
  const cyc = getCycleForGrade(g);
  return state.rubrics[cyc].comprension;
}

function computeCurrentCompMetrics() {
  const rubric = getCompActiveRubric();
  const maxLvl = (rubric.levelLabels && rubric.levelLabels.length) || 5;
  const wMap = { literal: 30, inferencial: 40, critica: 30 };
  rubric.criteria.forEach((c) => {
    if (wMap[c.id] !== undefined) wMap[c.id] = Number(c.weight) || 0;
  });

  if (ui.compScoringMode === 'questions') {
    const block10 = computeQuestionBlockScores(ui.compQuestions);
    const derivedScores = {};
    let weightedSum = 0;
    let totalW = 0;
    ['literal', 'inferencial', 'critica'].forEach((k) => {
      if (block10[k] !== null) {
        derivedScores[k] = score10ToLevel(block10[k], maxLvl);
        weightedSum += block10[k] * wMap[k];
        totalW += wMap[k];
      }
    });
    const totalGrade = totalW > 0 ? Number((weightedSum / totalW).toFixed(2)) : 0;
    return { levelScores: block10, scores: derivedScores, totalGrade, scoredCount: Object.values(block10).filter((v) => v !== null).length };
  }

  const levelScores = { literal: null, inferencial: null, critica: null };
  ['literal', 'inferencial', 'critica'].forEach((k) => {
    const v = Number(ui.compScores[k]) || 0;
    if (v > 0) levelScores[k] = Number(((v / maxLvl) * 10).toFixed(2));
  });
  const totalGrade = calculateRubricScore(ui.compScores, rubric);
  const scoredCount = rubric.criteria.filter((c) => Number(ui.compScores[c.id]) > 0).length;
  return { levelScores, scores: deepClone(ui.compScores), totalGrade, scoredCount };
}

function renderCompQuestionsList() {
  const listEl = $('comp-questions-list');
  if (!listEl) return;
  if (!ui.compQuestions.length) {
    listEl.innerHTML = `<div class="rounded-xl border border-dashed p-6 text-center text-xs text-slate-500 dark:text-zinc-400 border-slate-300 dark:border-zinc-700">No hay preguntas todavía. Pulsa <b>+ Añadir pregunta</b> o carga un texto desde la Biblioteca.</div>`;
    return;
  }

  listEl.innerHTML = ui.compQuestions.map((q, idx) => {
    const meta = LEVEL_META[q.level] || LEVEL_META.literal;
    return `
      <div class="rounded-xl border p-3.5 bg-slate-50/70 dark:bg-zinc-950/60 border-slate-200/80 dark:border-zinc-800 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-1 min-w-[200px]">
            <select data-cq-idx="${idx}" data-cq-field="level" class="px-2.5 py-1 rounded-lg border text-[11px] font-bold bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700">
              <option value="literal" ${q.level === 'literal' ? 'selected' : ''}>Literal</option>
              <option value="inferencial" ${q.level === 'inferencial' ? 'selected' : ''}>Inferencial</option>
              <option value="critica" ${q.level === 'critica' ? 'selected' : ''}>Crítica / Valorativa</option>
            </select>
            <input data-cq-idx="${idx}" data-cq-field="question" type="text" value="${escapeHtml(q.question)}" placeholder="Escribe la pregunta..." class="flex-1 px-2.5 py-1 rounded-lg border text-xs bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700" />
          </div>
          <button type="button" data-cq-remove="${idx}" class="text-xs font-semibold text-rose-600 hover:underline">Quitar</button>
        </div>
        ${q.answerKey ? `<div class="text-[11px] text-slate-500 dark:text-zinc-400"><b>Clave docente:</b> ${escapeHtml(q.answerKey)}</div>` : ''}
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mr-1">${meta.short} · Puntuación:</span>
          ${[
            { v: 0, label: '0 · No' },
            { v: 0.5, label: '0,5 · Parcial' },
            { v: 1, label: '1 · Lograda' }
          ].map((opt) => {
            const active = q.score === opt.v;
            const cls = active
              ? (opt.v === 1 ? 'bg-emerald-600 text-white border-emerald-600' : opt.v === 0.5 ? 'bg-amber-500 text-white border-amber-500' : 'bg-rose-600 text-white border-rose-600')
              : 'bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-700 hover:border-indigo-400';
            return `<button type="button" data-cq-score="${idx}" data-cq-val="${opt.v}" class="px-3 py-1 rounded-lg border text-xs font-bold transition-all ${cls}">${opt.label}</button>`;
          }).join('')}
        </div>
      </div>
    `;
  }).join('');
}

function updateCompKPIs() {
  const { levelScores } = computeCurrentCompMetrics();
  const fmt = (v) => (v === null || v === undefined ? '—' : `${Number(v).toFixed(1).replace('.', ',')}/10`);
  $('comp-kpi-literal').textContent = fmt(levelScores.literal);
  $('comp-kpi-inferencial').textContent = fmt(levelScores.inferencial);
  $('comp-kpi-critica').textContent = fmt(levelScores.critica);
  updateFloatingBar();
}

function renderCompView() {
  populateLibrarySelects();
  $('comp-snapshot-banner')?.classList.toggle('hidden', !ui.compSnapshotRubric);
  $('comp-mode-label').textContent = ui.editingCompId ? 'Editando Registro · Comprensión lectora' : 'Nueva Evaluación · Comprensión lectora';
  styleSegmentButtons('.reading-mode-btn', 'data-reading-mode', ui.compReadingMode, 'bg-white dark:bg-zinc-800 text-indigo-700 dark:text-white shadow-sm');
  styleSegmentButtons('.scoring-mode-btn', 'data-scoring-mode', ui.compScoringMode, 'bg-white dark:bg-zinc-800 text-indigo-700 dark:text-white shadow-sm');

  $('comp-levels-panel')?.classList.toggle('hidden', ui.compScoringMode !== 'levels');
  $('comp-questions-panel')?.classList.toggle('hidden', ui.compScoringMode !== 'questions');

  if (ui.compScoringMode === 'levels') {
    renderRubricScoringCards('comp-levels-panel', getCompActiveRubric(), ui.compScores, 'comp');
  } else {
    renderCompQuestionsList();
  }
  updateCompKPIs();
}

function updateFloatingBar() {
  const barScore = $('live-total-score');
  const badge = $('live-official-badge');
  const prog = $('live-progress-text');
  const saveLbl = $('btn-eval-save-label');
  if (!barScore || !badge || !prog || !saveLbl) return;

  const isDark = Boolean(state.config.darkMode);
  let score = 0;
  let progressText = '';

  if (ui.activeView === 'fluidez') {
    const rubric = getFluidezActiveRubric();
    score = calculateRubricScore(ui.fluidezScores, rubric);
    const done = rubric.criteria.filter((c) => Number(ui.fluidezScores[c.id]) > 0).length;
    progressText = `${done}/${rubric.criteria.length} criterios marcados`;
    saveLbl.textContent = ui.editingFluidezId ? 'Actualizar Fluidez' : 'Guardar Fluidez';
  } else if (ui.activeView === 'comprension') {
    const rubric = getCompActiveRubric();
    const res = computeCurrentCompMetrics();
    score = res.totalGrade;
    if (ui.compScoringMode === 'questions') {
      const answered = ui.compQuestions.filter((q) => q.score === 0 || q.score === 0.5 || q.score === 1).length;
      progressText = `${answered}/${ui.compQuestions.length} preguntas puntuadas`;
    } else {
      progressText = `${res.scoredCount}/${rubric.criteria.length} niveles marcados`;
    }
    saveLbl.textContent = ui.editingCompId ? 'Actualizar Comprensión' : 'Guardar Comprensión';
  }

  const off = getOfficialGrade(score);
  barScore.textContent = score.toFixed(2);
  badge.textContent = `${off.code} · ${off.label}`;
  badge.className = `inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border w-fit ${isDark ? off.badgeDark : off.badgeLight}`;
  prog.textContent = progressText;
}

// ============================================================================
// CRUD: GUARDAR, EDITAR Y LIMPIAR EVALUACIONES
// ============================================================================
function clearFluidezForm() {
  resetTimer();
  ui.editingFluidezId = null;
  ui.fluidezSnapshotRubric = null;
  ui.fluidezScores = {};
  ui.fluidezErrors = 0;
  ui.fluidezCorrections = 0;
  ui.fluidezTextId = null;
  if ($('fluidez-student')) $('fluidez-student').value = '';
  if ($('fluidez-text-title')) $('fluidez-text-title').value = '';
  if ($('fluidez-words-read')) $('fluidez-words-read').value = '0';
  if ($('fluidez-comment')) $('fluidez-comment').value = '';
  if ($('fluidez-adaptation')) $('fluidez-adaptation').value = 'Estándar';
  if ($('fluidez-library-select')) $('fluidez-library-select').value = '';
  if ($('fluidez-grade')) $('fluidez-grade').value = state.activeGrade;
  renderFluidezView();
}

function saveFluidezEvaluation() {
  pauseTimer();
  const grade = $('fluidez-grade').value || state.activeGrade;
  const group = ($('fluidez-group').value || '').trim().toUpperCase();
  const term = $('fluidez-term').value || '1º';
  const studentCode = ($('fluidez-student').value || '').trim();
  const textTitle = ($('fluidez-text-title').value || '').trim();
  const adaptationType = $('fluidez-adaptation').value || 'Estándar';
  const teacherComment = ($('fluidez-comment').value || '').trim();

  if (!studentCode || !textTitle) {
    showToast('Indica al menos el código de alumno/a (ej. EP3-01) y el título del texto.', 'error');
    return;
  }

  const rubric = getFluidezActiveRubric();
  const elapsedSeconds = getTimerElapsedSeconds();
  const totalWords = Math.max(0, Number($('fluidez-total-words').value) || 0);
  const wordsRead = Math.max(0, Number($('fluidez-words-read').value) || 0);
  const metrics = computeFluidezMetrics({ elapsedSeconds, wordsRead, errors: ui.fluidezErrors });
  const totalGrade = calculateRubricScore(ui.fluidezScores, rubric);

  if (rubric.criteria.some((c) => !ui.fluidezScores[c.id]) && wordsRead === 0) {
    showToast('Registra las palabras leídas o marca los indicadores observables de la rúbrica.', 'error');
    return;
  }

  const existing = ui.editingFluidezId ? state.evaluations.find((e) => e.id === ui.editingFluidezId) : null;
  const evalObj = {
    id: ui.editingFluidezId || `fl_${Date.now()}`,
    type: 'fluidez',
    grade,
    cycle: getCycleForGrade(grade),
    group,
    term,
    studentCode,
    textTitle,
    textId: ui.fluidezTextId || null,
    adaptationType,
    timerMode: ui.timerMode,
    elapsedSeconds,
    totalWords,
    wordsRead,
    errors: ui.fluidezErrors,
    selfCorrections: ui.fluidezCorrections,
    ...metrics,
    scores: deepClone(ui.fluidezScores),
    totalGrade,
    officialGrade: getOfficialGrade(totalGrade).code,
    teacherComment,
    rubricSnapshot: deepClone(rubric),
    date: existing ? existing.date : Date.now(),
    updatedAt: Date.now()
  };

  state.evaluations = [evalObj, ...state.evaluations.filter((e) => e.id !== evalObj.id)]
    .sort((a, b) => (b.date || 0) - (a.date || 0));
  saveState({ touchUpdatedAt: true, syncCloud: true });
  refreshDatalists();
  showToast(ui.editingFluidezId ? `Fluidez de ${studentCode} actualizada.` : `Fluidez de ${studentCode} guardada.`);
  clearFluidezForm();
  renderAll();
}

function clearCompForm() {
  ui.editingCompId = null;
  ui.compSnapshotRubric = null;
  ui.compScores = {};
  ui.compQuestions = [];
  ui.compTextId = null;
  if ($('comp-student')) $('comp-student').value = '';
  if ($('comp-text-title')) $('comp-text-title').value = '';
  if ($('comp-contrast-note')) $('comp-contrast-note').value = '';
  if ($('comp-comment')) $('comp-comment').value = '';
  if ($('comp-adaptation')) $('comp-adaptation').value = 'Estándar';
  if ($('comp-library-select')) $('comp-library-select').value = '';
  if ($('comp-grade')) $('comp-grade').value = state.activeGrade;
  renderCompView();
}

function saveCompEvaluation() {
  const grade = $('comp-grade').value || state.activeGrade;
  const group = ($('comp-group').value || '').trim().toUpperCase();
  const term = $('comp-term').value || '1º';
  const studentCode = ($('comp-student').value || '').trim();
  const textTitle = ($('comp-text-title').value || '').trim();
  const adaptationType = $('comp-adaptation').value || 'Estándar';
  const contrastNote = ($('comp-contrast-note').value || '').trim();
  const teacherComment = ($('comp-comment').value || '').trim();

  if (!studentCode || !textTitle) {
    showToast('Indica el código de alumno/a (ej. EP3-01) y el título del texto.', 'error');
    return;
  }

  const rubric = getCompActiveRubric();
  const res = computeCurrentCompMetrics();
  if (res.scoredCount === 0) {
    showToast(ui.compScoringMode === 'questions' ? 'Puntúa al menos una pregunta.' : 'Marca al menos un nivel de comprensión.', 'error');
    return;
  }

  const existing = ui.editingCompId ? state.evaluations.find((e) => e.id === ui.editingCompId) : null;
  const evalObj = {
    id: ui.editingCompId || `co_${Date.now()}`,
    type: 'comprension',
    grade,
    cycle: getCycleForGrade(grade),
    group,
    term,
    studentCode,
    textTitle,
    textId: ui.compTextId || null,
    adaptationType,
    readingMode: ui.compReadingMode,
    scoringMode: ui.compScoringMode,
    levelScores: res.levelScores,
    questions: ui.compScoringMode === 'questions' ? deepClone(ui.compQuestions) : [],
    scores: res.scores,
    totalGrade: res.totalGrade,
    officialGrade: getOfficialGrade(res.totalGrade).code,
    contrastNote,
    teacherComment,
    rubricSnapshot: deepClone(rubric),
    date: existing ? existing.date : Date.now(),
    updatedAt: Date.now()
  };

  state.evaluations = [evalObj, ...state.evaluations.filter((e) => e.id !== evalObj.id)]
    .sort((a, b) => (b.date || 0) - (a.date || 0));
  saveState({ touchUpdatedAt: true, syncCloud: true });
  refreshDatalists();
  showToast(ui.editingCompId ? `Comprensión de ${studentCode} actualizada.` : `Comprensión de ${studentCode} guardada.`);
  clearCompForm();
  renderAll();
}

function editEvaluation(id) {
  const ev = state.evaluations.find((e) => e.id === id);
  if (!ev) return;

  if (ev.type === 'comprension') {
    ui.editingCompId = ev.id;
    ui.compSnapshotRubric = ev.rubricSnapshot ? deepClone(ev.rubricSnapshot) : null;
    ui.compReadingMode = ev.readingMode === 'silenciosa' ? 'silenciosa' : 'voz_alta';
    ui.compScoringMode = ev.scoringMode === 'questions' && Array.isArray(ev.questions) && ev.questions.length ? 'questions' : 'levels';
    ui.compScores = deepClone(ev.scores || {});
    ui.compQuestions = deepClone(ev.questions || []);
    ui.compTextId = ev.textId || null;
    $('comp-grade').value = ev.grade || state.activeGrade;
    $('comp-group').value = ev.group || '';
    $('comp-term').value = ev.term || '1º';
    $('comp-student').value = ev.studentCode || '';
    $('comp-text-title').value = ev.textTitle || '';
    $('comp-adaptation').value = ev.adaptationType || 'Estándar';
    $('comp-contrast-note').value = ev.contrastNote || '';
    $('comp-comment').value = ev.teacherComment || '';
    ui.activeView = 'comprension';
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(`Editando Comprensión de ${ev.studentCode} con su rúbrica original.`, 'info');
  } else {
    resetTimer();
    ui.editingFluidezId = ev.id;
    ui.fluidezSnapshotRubric = ev.rubricSnapshot ? deepClone(ev.rubricSnapshot) : null;
    ui.fluidezScores = deepClone(ev.scores || {});
    ui.fluidezErrors = Number(ev.errors) || 0;
    ui.fluidezCorrections = Number(ev.selfCorrections) || 0;
    ui.fluidezTextId = ev.textId || null;
    ui.timerMode = ev.timerMode === 'free' ? 'free' : '60';
    ui.timerElapsedMs = (Number(ev.elapsedSeconds) || 0) * 1000;
    $('fluidez-grade').value = ev.grade || state.activeGrade;
    $('fluidez-group').value = ev.group || '';
    $('fluidez-term').value = ev.term || '1º';
    $('fluidez-student').value = ev.studentCode || '';
    $('fluidez-text-title').value = ev.textTitle || '';
    $('fluidez-adaptation').value = ev.adaptationType || 'Estándar';
    $('fluidez-elapsed-seconds').value = String(Number(ev.elapsedSeconds) || 0);
    $('fluidez-total-words').value = String(Number(ev.totalWords) || 0);
    $('fluidez-words-read').value = String(Number(ev.wordsRead) || 0);
    $('fluidez-comment').value = ev.teacherComment || '';
    ui.activeView = 'fluidez';
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(`Editando Fluidez de ${ev.studentCode} con su rúbrica original.`, 'info');
  }
}

// ============================================================================
// CARGAR TEXTO EN FLUIDEZ / COMPRENSIÓN
// ============================================================================
function sendTextToFluidez(textObj) {
  if (!textObj) return;
  resetTimer();
  ui.fluidezTextId = textObj.id;
  ui.fluidezPassageVariant = 'standard';
  if ($('fluidez-grade')) $('fluidez-grade').value = textObj.grade || state.activeGrade;
  if ($('fluidez-text-title')) $('fluidez-text-title').value = textObj.title || '';
  const wc = countWords(textObj.standardText);
  if ($('fluidez-total-words')) $('fluidez-total-words').value = String(wc);
  if ($('fluidez-library-select')) $('fluidez-library-select').value = state.texts.some((t) => t.id === textObj.id) ? textObj.id : '';
  const panel = $('fluidez-passage-panel');
  if (panel) panel.open = true;
  ui.activeView = 'fluidez';
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(`Texto "${textObj.title}" (${wc} palabras) enviado al cronómetro.`, 'info');
}

function sendTextToComprension(textObj) {
  if (!textObj) return;
  ui.compTextId = textObj.id;
  if ($('comp-grade')) $('comp-grade').value = textObj.grade || state.activeGrade;
  if ($('comp-text-title')) $('comp-text-title').value = textObj.title || '';
  if ($('comp-library-select')) $('comp-library-select').value = state.texts.some((t) => t.id === textObj.id) ? textObj.id : '';

  const flat = [];
  ['literal', 'inferencial', 'critica'].forEach((lvl) => {
    (textObj.questions && Array.isArray(textObj.questions[lvl]) ? textObj.questions[lvl] : []).forEach((q, idx) => {
      flat.push({
        id: q.id || `q_${lvl}_${idx}`,
        level: lvl,
        question: q.question,
        answerKey: q.answerKey || '',
        score: null
      });
    });
  });
  ui.compQuestions = flat;
  if (flat.length) ui.compScoringMode = 'questions';
  ui.activeView = 'comprension';
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(`Texto "${textObj.title}" cargado en Comprensión (${flat.length} preguntas).`, 'info');
}

// ============================================================================
// VISTA 3: COPILOTO IA / GENERADOR DE TEXTOS Y BIBLIOTECA
// ============================================================================
function createBlankTextDraft() {
  const grade = $('gen-grade')?.value || state.activeGrade;
  return {
    id: null,
    title: '',
    grade,
    cycle: getCycleForGrade(grade),
    textType: $('gen-type')?.value || 'narrativo',
    difficulty: $('gen-difficulty')?.value || 'adecuada',
    topic: ($('gen-topic')?.value || '').trim(),
    standardText: '',
    duaText: '',
    duaVocabulary: [],
    duaHints: [],
    questions: {
      literal: [{ id: `q_lit_${Date.now()}`, question: '', answerKey: '' }],
      inferencial: [{ id: `q_inf_${Date.now()}`, question: '', answerKey: '' }],
      critica: [{ id: `q_cri_${Date.now()}`, question: '', answerKey: '' }]
    }
  };
}

function updateEditorWordStats() {
  const grade = $('ed-grade')?.value || state.activeGrade;
  const rng = state.ppmRanges[grade] || DEFAULT_PPM_RANGES['3º EP'];
  const stdWords = countWords($('ed-standard-text')?.value || '');
  const duaWords = countWords($('ed-dua-text')?.value || '');
  const estMin = rng.min > 0 && stdWords > 0 ? Math.max(10, Math.round((stdWords / rng.max) * 60)) : 0;
  const estMax = rng.min > 0 && stdWords > 0 ? Math.max(15, Math.round((stdWords / rng.min) * 60)) : 0;
  if ($('ed-standard-stats')) {
    $('ed-standard-stats').textContent = `${stdWords} palabras${stdWords > 0 ? ` · ~${formatClock(estMin)}–${formatClock(estMax)} orient.` : ''}`;
  }
  if ($('ed-dua-stats')) {
    $('ed-dua-stats').textContent = `${duaWords} palabras`;
  }
}

function renderEditorQuestions() {
  const cont = $('ed-questions-container');
  if (!cont || !ui.editingText) return;
  const qObj = ui.editingText.questions || { literal: [], inferencial: [], critica: [] };
  cont.innerHTML = ['literal', 'inferencial', 'critica'].map((lvl) => {
    const meta = LEVEL_META[lvl];
    const items = Array.isArray(qObj[lvl]) ? qObj[lvl] : [];
    return `
      <div class="rounded-xl border p-3.5 bg-slate-50/60 dark:bg-zinc-950/60 border-slate-200/80 dark:border-zinc-800 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold text-slate-700 dark:text-zinc-200">${meta.label} <span class="font-normal text-slate-500">(${meta.desc})</span></span>
          <button type="button" data-ed-add-q="${lvl}" class="text-[11px] font-bold text-violet-600 dark:text-violet-400 hover:underline">+ Añadir</button>
        </div>
        ${items.length ? items.map((q, idx) => `
          <div class="grid grid-cols-1 md:grid-cols-12 gap-2 items-start">
            <input data-ed-q-lvl="${lvl}" data-ed-q-idx="${idx}" data-ed-q-field="question" type="text" value="${escapeHtml(q.question)}" placeholder="Pregunta ${meta.short.toLowerCase()}..." class="md:col-span-6 px-3 py-1.5 rounded-lg border text-xs bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700" />
            <input data-ed-q-lvl="${lvl}" data-ed-q-idx="${idx}" data-ed-q-field="answerKey" type="text" value="${escapeHtml(q.answerKey)}" placeholder="Clave de corrección docente..." class="md:col-span-5 px-3 py-1.5 rounded-lg border text-xs bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700" />
            <button type="button" data-ed-rem-q="${lvl}" data-ed-rem-idx="${idx}" class="md:col-span-1 py-1.5 text-xs font-semibold text-rose-600 hover:underline">Quitar</button>
          </div>
        `).join('') : `<div class="text-[11px] text-slate-400">Sin preguntas en este nivel.</div>`}
      </div>
    `;
  }).join('');
}

function openTextInEditor(textObj, isNewPreview = false) {
  ui.editingText = deepClone(textObj);
  if (!ui.editingText.questions) ui.editingText.questions = { literal: [], inferencial: [], critica: [] };
  $('text-editor-panel')?.classList.remove('hidden');
  $('text-editor-banner').innerHTML = isNewPreview
    ? '<strong>Vista previa obligatoria:</strong> revisa y edita la propuesta generada por IA antes de guardarla en la biblioteca o usarla con el alumnado.'
    : '<strong>Editando texto de la biblioteca:</strong> guarda tus cambios para reutilizarlos en otros grupos.';
  $('ed-title').value = ui.editingText.title || '';
  $('ed-grade').value = GRADES.includes(ui.editingText.grade) ? ui.editingText.grade : state.activeGrade;
  $('ed-type').value = TEXT_TYPES[ui.editingText.textType] ? ui.editingText.textType : 'narrativo';
  $('ed-standard-text').value = ui.editingText.standardText || '';
  $('ed-dua-text').value = ui.editingText.duaText || '';
  $('ed-dua-vocab').value = (ui.editingText.duaVocabulary || []).map((v) => `${v.term}: ${v.def}`).join('\n');
  $('ed-dua-hints').value = (ui.editingText.duaHints || []).join('\n');
  renderEditorQuestions();
  updateEditorWordStats();
  $('text-editor-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function readEditorToTextObject() {
  if (!ui.editingText) return null;
  const vocabLines = ($('ed-dua-vocab').value || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const duaVocabulary = vocabLines.map((line) => {
    const idx = line.indexOf(':');
    return idx > 0
      ? { term: line.slice(0, idx).trim(), def: line.slice(idx + 1).trim() }
      : { term: line, def: '' };
  });
  const duaHints = ($('ed-dua-hints').value || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const grade = $('ed-grade').value || state.activeGrade;
  return {
    ...deepClone(ui.editingText),
    title: ($('ed-title').value || '').trim() || 'Texto sin título',
    grade,
    cycle: getCycleForGrade(grade),
    textType: $('ed-type').value || 'narrativo',
    standardText: ($('ed-standard-text').value || '').trim(),
    duaText: ($('ed-dua-text').value || '').trim(),
    duaVocabulary,
    duaHints,
    questions: normalizeTextQuestions(ui.editingText.questions),
    updatedAt: Date.now()
  };
}

function saveEditorTextToLibrary() {
  const obj = readEditorToTextObject();
  if (!obj) return;
  if (!obj.standardText) {
    showToast('El texto graduado no puede estar vacío.', 'error');
    return;
  }
  if (!obj.id) {
    obj.id = `txt_${Date.now()}`;
    obj.createdAt = Date.now();
  }
  ui.editingText = deepClone(obj);
  state.texts = [obj, ...state.texts.filter((t) => t.id !== obj.id)].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  saveState({ touchUpdatedAt: true, syncCloud: true });
  renderLibrary();
  renderNavAndHeader();
  populateLibrarySelects();
  showToast(`Texto "${obj.title}" guardado en la biblioteca.`);
}

function renderLibrary() {
  const cont = $('library-list');
  const cnt = $('library-count');
  if (!cont) return;
  const q = ($('lib-search')?.value || '').trim().toLowerCase();
  const fg = $('lib-filter-grade')?.value || 'all';
  const ft = $('lib-filter-type')?.value || 'all';

  const list = state.texts.filter((t) => {
    if (fg !== 'all' && t.grade !== fg) return false;
    if (ft !== 'all' && t.textType !== ft) return false;
    if (q && !(`${t.title} ${t.topic} ${t.standardText}`).toLowerCase().includes(q)) return false;
    return true;
  });

  if (cnt) cnt.textContent = String(state.texts.length);

  if (!list.length) {
    cont.innerHTML = `<div class="md:col-span-2 rounded-xl border border-dashed p-8 text-center text-xs text-slate-500 dark:text-zinc-400 border-slate-300 dark:border-zinc-700">No hay textos que coincidan con el filtro. Genera uno con IA o crea uno manual.</div>`;
    return;
  }

  cont.innerHTML = list.map((t) => {
    const wc = countWords(t.standardText);
    const qTotal = (t.questions?.literal?.length || 0) + (t.questions?.inferencial?.length || 0) + (t.questions?.critica?.length || 0);
    return `
      <article class="rounded-2xl border p-4 bg-slate-50/70 dark:bg-zinc-950/60 border-slate-200/80 dark:border-zinc-800 flex flex-col gap-3">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h4 class="font-bold text-sm truncate">${escapeHtml(t.title)}</h4>
            <p class="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">${escapeHtml(t.grade)} · ${escapeHtml(TEXT_TYPES[t.textType] || t.textType)} · ${wc} palabras · ${qTotal} preg.</p>
          </div>
          ${t.duaText ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300 shrink-0">DUA/DEA</span>` : ''}
        </div>
        <p class="text-xs text-slate-600 dark:text-zinc-300 line-clamp-3 leading-relaxed">${escapeHtml(t.standardText.slice(0, 190))}${t.standardText.length > 190 ? '…' : ''}</p>
        <div class="flex flex-wrap gap-1.5 pt-1 mt-auto">
          <button type="button" data-lib-fluidez="${escapeHtml(t.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-violet-600 hover:bg-violet-700 text-white">Al cronómetro</button>
          <button type="button" data-lib-comp="${escapeHtml(t.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-600 hover:bg-indigo-700 text-white">Comprensión</button>
          <button type="button" data-lib-print="${escapeHtml(t.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700">Imprimir A4</button>
          <button type="button" data-lib-edit="${escapeHtml(t.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700">Editar</button>
          <button type="button" data-lib-del="${escapeHtml(t.id)}" class="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-rose-600 hover:underline ml-auto">Eliminar</button>
        </div>
      </article>
    `;
  }).join('');
}

function renderTextosView() {
  renderLibrary();
  updateEditorWordStats();
}

// ============================================================================
// LLAMADAS A GEMINI (CON AbortController 60 s + DETECCIÓN DE MODELOS)
// ============================================================================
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
      if (chosen !== prev) {
        state.privateAi.model = chosen;
        if (state.privateAi.apiKey) lastRemotePrivateAi = { apiKey: state.privateAi.apiKey, model: chosen };
        savePrivateAi({ syncCloud: true });
        updateSidebarApiButton();
      }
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

async function generateTextWithAI() {
  if (ui.genLoading) return;
  const errBox = $('gen-error-box');
  errBox.classList.add('hidden');

  const grade = $('gen-grade').value || state.activeGrade;
  const cycle = getCycleForGrade(grade);
  const textType = $('gen-type').value || 'narrativo';
  const wordTarget = Math.max(40, Math.min(600, Number($('gen-words').value) || 140));
  const difficulty = $('gen-difficulty').value || 'adecuada';
  const topic = ($('gen-topic').value || '').trim();
  const extraNotes = ($('gen-notes').value || '').trim();

  if (!topic) {
    errBox.textContent = 'Escribe una temática motivadora para generar el texto.';
    errBox.classList.remove('hidden');
    return;
  }

  ui.genLoading = true;
  ui.genAbortController = new AbortController();
  $('btn-gen-run').disabled = true;
  $('btn-gen-run-label').textContent = 'Generando...';
  $('btn-gen-cancel').classList.remove('hidden');

  const cycleContext = DECRETO_61_2022_LECTURA_BY_CYCLE[cycle] || DECRETO_61_2022_LECTURA_BY_CYCLE['2º Ciclo'];
  const systemPrompt = `Eres un especialista en didáctica de la lectura en Educación Primaria (Comunidad de Madrid).
Alineación curricular obligatoria:
${cycleContext}

REGLAS ESTRICTAS:
1. Escribe en español de España claro, natural e inclusivo. No incluyas nombres ni datos personales reales de alumnado.
2. Ajusta sintaxis, vocabulario y riqueza textual exactamente a ${grade} (${cycle}), tipología ${TEXT_TYPES[textType]}, dificultad "${difficulty}" y extensión aproximada de ${wordTarget} palabras.
3. Incluye una versión adaptada DUA/DEA con frases más cortas, párrafos claros, vocabulario de apoyo (3-4 términos sencillos) y 2-3 pistas de lectura.
4. Genera preguntas de comprensión con clave de corrección docente separadas en: literal (2-3), inferencial (2) y crítica/valorativa (1-2).
5. Devuelve únicamente el JSON pedido.`;

  const userPrompt = `Curso: ${grade} (${cycle})
Temática: ${topic}
Tipología: ${TEXT_TYPES[textType]}
Extensión aproximada (texto estándar): ${wordTarget} palabras
Dificultad: ${difficulty}
Indicaciones adicionales: ${extraNotes || 'Ninguna.'}`;

  const qItemSchema = {
    type: 'OBJECT',
    properties: {
      question: { type: 'STRING' },
      answerKey: { type: 'STRING' }
    },
    required: ['question', 'answerKey']
  };

  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          standardText: { type: 'STRING' },
          duaText: { type: 'STRING' },
          duaVocabulary: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: { term: { type: 'STRING' }, def: { type: 'STRING' } },
              required: ['term', 'def']
            }
          },
          duaHints: { type: 'ARRAY', items: { type: 'STRING' } },
          questions: {
            type: 'OBJECT',
            properties: {
              literal: { type: 'ARRAY', items: qItemSchema },
              inferencial: { type: 'ARRAY', items: qItemSchema },
              critica: { type: 'ARRAY', items: qItemSchema }
            },
            required: ['literal', 'inferencial', 'critica']
          }
        },
        required: ['title', 'standardText', 'duaText', 'duaVocabulary', 'duaHints', 'questions']
      }
    }
  };

  try {
    const raw = await callGeminiAPI({
      apiKey: state.privateAi.apiKey,
      model: state.privateAi.model,
      payload,
      externalController: ui.genAbortController,
      timeoutMs: 60000
    });
    const parsed = JSON.parse(raw);
    const draft = {
      id: null,
      title: String(parsed.title || topic).trim(),
      grade,
      cycle,
      textType,
      difficulty,
      topic,
      standardText: String(parsed.standardText || '').trim(),
      duaText: String(parsed.duaText || '').trim(),
      duaVocabulary: Array.isArray(parsed.duaVocabulary) ? parsed.duaVocabulary : [],
      duaHints: Array.isArray(parsed.duaHints) ? parsed.duaHints : [],
      questions: normalizeTextQuestions(parsed.questions)
    };
    openTextInEditor(draft, true);
    showToast('Propuesta IA lista en vista previa. Revísala y edítala antes de guardar.', 'info');
  } catch (err) {
    errBox.textContent = `Error al generar texto con Google AI Studio: ${err.message}`;
    errBox.classList.remove('hidden');
  } finally {
    ui.genLoading = false;
    ui.genAbortController = null;
    $('btn-gen-run').disabled = false;
    $('btn-gen-run-label').textContent = 'Generar texto con IA';
    $('btn-gen-cancel').classList.add('hidden');
  }
}

// ============================================================================
// IMPRESIÓN A4 B/N (ESTÁNDAR / DUA-DEA / CORRECCIÓN DOCENTE)
// ============================================================================
function buildWorksheetHtml(textObj, variant = 'standard') {
  const safeVariant = ['standard', 'dua', 'teacher'].includes(variant) ? variant : 'standard';
  const isDua = safeVariant === 'dua';
  const isTeacher = safeVariant === 'teacher';
  const bodyText = isDua && textObj.duaText ? textObj.duaText : textObj.standardText;
  const wc = countWords(bodyText);
  const typeLabel = TEXT_TYPES[textObj.textType] || textObj.textType || 'Texto';
  const variantTitle = isDua ? 'Ficha adaptada DUA / DEA' : isTeacher ? 'Hoja de corrección docente' : 'Ficha de lectura y comprensión';
  const qObj = normalizeTextQuestions(textObj.questions);

  const renderSection = (lvlKey) => {
    const meta = LEVEL_META[lvlKey];
    const items = qObj[lvlKey] || [];
    if (!items.length) return '';
    return `
      <div class="ws-section-title">${escapeHtml(meta.label)} (${escapeHtml(meta.desc)})</div>
      ${items.map((q, idx) => `
        <div class="ws-question">
          <div class="ws-q-text">
            ${isTeacher ? `<span class="ws-q-tag">${escapeHtml(meta.short)}</span>` : ''}${idx + 1}. ${escapeHtml(q.question)}
          </div>
          ${isTeacher
            ? `<div class="ws-key-box"><strong>Clave docente:</strong> ${escapeHtml(q.answerKey || 'Respuesta abierta razonada.')}</div>`
            : `<div class="ws-answer-line"></div><div class="ws-answer-line"></div>${isDua ? '<div class="ws-answer-line"></div>' : ''}`
          }
        </div>
      `).join('')}
    `;
  };

  const duaSupportHtml = isDua && ((textObj.duaVocabulary && textObj.duaVocabulary.length) || (textObj.duaHints && textObj.duaHints.length))
    ? `
      <div class="ws-support-box">
        <h4>Apoyos para comprender mejor</h4>
        ${textObj.duaVocabulary && textObj.duaVocabulary.length ? `
          <div><strong>Vocabulario de apoyo:</strong></div>
          <ul class="ws-vocab-list">
            ${textObj.duaVocabulary.map((v) => `<li><strong>${escapeHtml(v.term)}:</strong> ${escapeHtml(v.def)}</li>`).join('')}
          </ul>
        ` : ''}
        ${textObj.duaHints && textObj.duaHints.length ? `
          <div style="margin-top:6px;"><strong>Pistas de lectura:</strong></div>
          <ul class="ws-hints-list">
            ${textObj.duaHints.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
          </ul>
        ` : ''}
      </div>
    ` : '';

  const teacherHeaderExtra = isTeacher
    ? `<span><strong>Palabras:</strong> ${wc}</span><span><strong>Tipología:</strong> ${escapeHtml(typeLabel)}</span><span><strong>Marco:</strong> Decreto 61/2022 (${escapeHtml(textObj.cycle || getCycleForGrade(textObj.grade))})</span>`
    : `<span><strong>Código alumno/a:</strong> _____________</span><span><strong>Grupo:</strong> _______</span><span><strong>Fecha:</strong> ____ / ____ / ______</span>`;

  return `
    <div class="ws-sheet ws-${safeVariant}">
      <div class="ws-header">
        <div class="ws-kicker">SuiteDocente · Lectura · ${escapeHtml(variantTitle)} · ${escapeHtml(textObj.grade || '')}</div>
        <div class="ws-title">${escapeHtml(textObj.title || 'Texto de lectura')}</div>
        <div class="ws-meta-grid">${teacherHeaderExtra}</div>
      </div>

      ${duaSupportHtml}

      <div class="ws-text-box">${escapeHtml(bodyText)}</div>

      ${renderSection('literal')}
      ${renderSection('inferencial')}
      ${renderSection('critica')}

      <div class="ws-footer">
        <span>Lectura Studio · ${escapeHtml(textObj.grade || '')} (${escapeHtml(typeLabel)} · ${wc} palabras)</span>
        <span>Decreto 61/2022 (Comunidad de Madrid) · RGPD: usar solo código anónimo</span>
      </div>
    </div>
  `;
}

function openWorksheetModal(textObj, initialVariant = 'standard') {
  if (!textObj) return;
  ui.printTextObj = deepClone(textObj);
  ui.printVariant = initialVariant;
  renderWorksheetPreview();
  refreshDuaNotices();
  openModal('modal-print-worksheet');
}

function renderWorksheetPreview() {
  if (!ui.printTextObj) return;
  styleSegmentButtons('.ws-variant-btn', 'data-ws-variant', ui.printVariant, 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm');
  const html = buildWorksheetHtml(ui.printTextObj, ui.printVariant);
  $('ws-preview-container').innerHTML = html;
  $('print-worksheet-root').innerHTML = html;
}

// ============================================================================
// VISTA 4: HISTORIAL, FILTROS, GRÁFICAS Y EXPORTACIÓN
// ============================================================================
function getFilteredEvaluations(overrideType = null) {
  const typeTarget = overrideType !== null ? overrideType : ui.histType;
  const q = ui.histSearch.trim().toLowerCase();
  return state.evaluations.filter((ev) => {
    if (typeTarget === 'fluidez' && ev.type !== 'fluidez') return false;
    if (typeTarget === 'comprension' && ev.type !== 'comprension') return false;
    if (ui.histGrade !== 'all' && ev.grade !== ui.histGrade) return false;
    if (ui.histGroup !== 'all' && (ev.group || '') !== ui.histGroup) return false;
    if (ui.histTerm !== 'all' && (ev.term || '') !== ui.histTerm) return false;
    if (ui.histStudent !== 'all' && ev.studentCode !== ui.histStudent) return false;
    if (q && !(`${ev.studentCode} ${ev.textTitle} ${ev.teacherComment || ''} ${ev.contrastNote || ''}`).toLowerCase().includes(q)) return false;
    return true;
  });
}

function populateHistoryFilterSelects() {
  const groupSet = new Set(state.evaluations.map((e) => e.group).filter(Boolean));
  (Array.isArray(state.syncedGroups) ? state.syncedGroups : []).forEach((g) => { if (g.name) groupSet.add(g.name); });
  const groups = Array.from(groupSet).sort((a, b) => a.localeCompare(b, 'es'));
  const students = Array.from(new Set(state.evaluations.map((e) => e.studentCode).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es'));

  const gSel = $('hist-filter-group');
  if (gSel) {
    gSel.innerHTML = `<option value="all">Todos los grupos</option>` + groups.map((g) => `<option value="${escapeHtml(g)}">Grupo ${escapeHtml(g)}</option>`).join('');
    gSel.value = groups.includes(ui.histGroup) ? ui.histGroup : 'all';
    ui.histGroup = gSel.value;
  }

  const sSel = $('hist-filter-student');
  if (sSel) {
    sSel.innerHTML = `<option value="all">Todo alumnado</option>` + students.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    sSel.value = students.includes(ui.histStudent) ? ui.histStudent : 'all';
    ui.histStudent = sSel.value;
  }
}

function isTimedFluidez(e) {
  return Boolean(e && Number(e.wordsRead) > 0 && Number(e.elapsedSeconds) > 0);
}

function getFluidezNetPpm(e) {
  return isTimedFluidez(e) && isValidScore(Number(e.netPpm)) ? Number(e.netPpm) : null;
}

function getFluidezAccuracy(e) {
  return isTimedFluidez(e) && isValidScore(Number(e.accuracyPct)) ? Number(e.accuracyPct) : null;
}

function getKnownLecturaCodes() {
  const groups = Array.isArray(state.syncedGroups) ? state.syncedGroups : [];
  const filteredGroups = groups.filter((g) => {
    if (ui.histGrade !== 'all' && g.grade !== ui.histGrade) return false;
    if (ui.histGroup !== 'all') {
      const gn = String(g.name || '').toUpperCase();
      if (!gn.includes(ui.histGroup)) return false;
    }
    return true;
  });
  const set = new Set();
  filteredGroups.forEach((g) => (g.codes || []).forEach((c) => set.add(String(c).toUpperCase())));
  return set;
}

function getLecturaGroupBase(type) {
  return state.evaluations.filter((e) => {
    if (e.type !== type) return false;
    if (ui.histGrade !== 'all' && e.grade !== ui.histGrade) return false;
    if (ui.histGroup !== 'all' && (e.group || '') !== ui.histGroup) return false;
    if (ui.histTerm !== 'all' && (e.term || '') !== ui.histTerm) return false;
    return true;
  });
}

function renderHistoryKPIs(fluidezList, compList) {
  const box = $('hist-kpis');
  if (!box) return;
  const theme = getChartTheme();
  const knownCodes = getKnownLecturaCodes();

  if (ui.histType === 'comprension') {
    const groupBase = getLecturaGroupBase('comprension');
    const gradeVals = compList.map((e) => (isValidScore(e.totalGrade) ? e.totalGrade : null)).filter(isValidScore);
    const meanGrade = meanOrNull(gradeVals, 2);
    const allCodes = new Set([...knownCodes, ...groupBase.map((e) => String(e.studentCode || '').toUpperCase())]);
    const evalCodes = new Set(groupBase.map((e) => String(e.studentCode || '').toUpperCase()));
    const pct = allCodes.size ? Math.round((evalCodes.size / allCodes.size) * 100) : 0;

    const byDate = new Map();
    compList.slice().sort((a, b) => (a.date || 0) - (b.date || 0)).forEach((e) => {
      const dk = toDateKey(e.date);
      if (!dk) return;
      if (!byDate.has(dk)) byDate.set(dk, []);
      if (isValidScore(e.totalGrade)) byDate.get(dk).push(e.totalGrade);
    });
    const trend = computeTrend(Array.from(byDate.values()).map((arr) => meanOrNull(arr, 2)), { unit: 'pts', decimals: 1 });
    const band = getOfficialBandCode(meanGrade);

    renderKpiStrip(box, [
      {
        label: 'Media Comprensión',
        value: isValidScore(meanGrade) ? formatDecimal(meanGrade, 2) : '—',
        badge: band !== '—' ? band : null,
        badgeType: !isValidScore(meanGrade) ? 'muted' : (meanGrade >= 7 ? 'up' : (meanGrade >= 5 ? 'flat' : 'down')),
        sub: `${gradeVals.length} eval. sobre 10`,
        valueColor: theme.escrita
      },
      {
        label: 'Alumnado evaluado',
        value: `${pct}%`,
        sub: `${evalCodes.size} de ${allCodes.size} códigos`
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
        value: `${compList.length}`,
        sub: `${Math.max(0, allCodes.size - evalCodes.size)} código(s) sin comprensión`
      }
    ]);
  } else {
    const groupBase = getLecturaGroupBase('fluidez');
    const netVals = fluidezList.map(getFluidezNetPpm).filter(isValidScore);
    const accVals = fluidezList.map(getFluidezAccuracy).filter(isValidScore);
    const netAvg = meanOrNull(netVals, 0);
    const accAvg = meanOrNull(accVals, 1);

    const allCodes = new Set([...knownCodes, ...groupBase.map((e) => String(e.studentCode || '').toUpperCase())]);
    const evalCodes = new Set(groupBase.map((e) => String(e.studentCode || '').toUpperCase()));
    const pct = allCodes.size ? Math.round((evalCodes.size / allCodes.size) * 100) : 0;

    const byDate = new Map();
    fluidezList.slice().sort((a, b) => (a.date || 0) - (b.date || 0)).forEach((e) => {
      const dk = toDateKey(e.date);
      const np = getFluidezNetPpm(e);
      if (!dk || !isValidScore(np)) return;
      if (!byDate.has(dk)) byDate.set(dk, []);
      byDate.get(dk).push(np);
    });
    const trend = computeTrend(Array.from(byDate.values()).map((arr) => meanOrNull(arr, 1)), { unit: 'PPM', decimals: 0, flatThreshold: 1 });

    renderKpiStrip(box, [
      {
        label: 'PPM netas medias',
        value: isValidScore(netAvg) ? `${Math.round(netAvg)}` : '—',
        sub: isValidScore(accAvg) ? `Precisión media: ${formatDecimal(accAvg, 1)}%` : 'Sin lecturas cronometradas',
        valueColor: theme.ppm
      },
      {
        label: 'Alumnado evaluado',
        value: `${pct}%`,
        sub: `${evalCodes.size} de ${allCodes.size} códigos (fluidez)`
      },
      {
        label: 'Tendencia PPM',
        value: trend.text,
        badge: trend.status === 'insufficient' ? '≥2 fechas' : null,
        badgeType: trend.status === 'up' ? 'up' : (trend.status === 'down' ? 'down' : (trend.status === 'flat' ? 'flat' : 'muted')),
        sub: trend.subtext,
        valueColor: trend.status === 'up' ? theme.secondary : (trend.status === 'down' ? theme.bandColors.IN : undefined)
      },
      {
        label: 'Registros / pendientes',
        value: `${ui.histType === 'all' ? fluidezList.length + compList.length : fluidezList.length}`,
        sub: ui.histType === 'all'
          ? `${fluidezList.length} fluidez · ${compList.length} comp.`
          : `${Math.max(0, allCodes.size - evalCodes.size)} código(s) pendientes`
      }
    ]);
  }
}

function renderHistoryCharts(fluidezList, compList) {
  if (typeof window.Chart === 'undefined') return;
  const theme = getChartTheme();

  // Gráfica 1: Fluidez (PPM netas + % precisión en doble eje ordenado + franja orientativa del curso)
  const fCanvas = $('chart-fluidez');
  const fEmpty = $('chart-fluidez-empty');
  const fRangeNote = $('fluidez-range-note');
  const fDesc = $('fluidez-chart-desc');
  if (charts.fluidez) { charts.fluidez.destroy(); charts.fluidez = null; }

  const timedFluidez = fluidezList.filter(isTimedFluidez).sort((a, b) => (a.date || 0) - (b.date || 0));
  const uniqueGrades = Array.from(new Set(timedFluidez.map((e) => e.grade).filter(Boolean)));
  const singleGrade = ui.histGrade !== 'all' ? ui.histGrade : (uniqueGrades.length === 1 ? uniqueGrades[0] : null);
  const ppmBand = singleGrade && state.ppmRanges && state.ppmRanges[singleGrade] ? state.ppmRanges[singleGrade] : null;

  if (fRangeNote) {
    if (ppmBand) {
      fRangeNote.textContent = `Rango ${singleGrade}: ${ppmBand.min}–${ppmBand.max} PPM`;
    } else if (uniqueGrades.length > 1) {
      fRangeNote.textContent = 'Filtra por curso para ver el rango orientativo';
    } else {
      fRangeNote.textContent = '';
    }
  }
  if (fDesc) {
    fDesc.textContent = ui.histStudent !== 'all'
      ? `PPM netas y precisión de ${ui.histStudent} frente a la media del grupo (discontinua).`
      : 'Media por fecha del grupo (sin unir alumnos distintos como una sola línea).';
  }

  const groupFluidezByDate = new Map();
  getLecturaGroupBase('fluidez').filter(isTimedFluidez).forEach((e) => {
    const dk = toDateKey(e.date);
    if (!dk) return;
    if (!groupFluidezByDate.has(dk)) groupFluidezByDate.set(dk, []);
    groupFluidezByDate.get(dk).push(e);
  });

  if (ui.histStudent !== 'all') {
    const dateKeys = Array.from(new Set(timedFluidez.map((e) => toDateKey(e.date)).filter(Boolean))).sort();
    if (dateKeys.length < 2) {
      setChartEmptyState(fCanvas, fEmpty, {
        title: timedFluidez.length === 0 ? 'Sin lecturas cronometradas de Fluidez' : 'Se necesitan al menos 2 evaluaciones para trazar la tendencia',
        text: timedFluidez.length === 0
          ? 'Registra una lectura con tiempo y palabras leídas (sin convertir «sin dato» en 0).'
          : `Solo hay 1 fecha cronometrada para ${ui.histStudent}. Añade una segunda sesión.`
      });
    } else {
      setChartEmptyState(fCanvas, fEmpty, null);
      const labels = dateKeys.map((dk) => formatShortDate(dk));
      const studentPpm = dateKeys.map((dk) => meanOrNull(timedFluidez.filter((e) => toDateKey(e.date) === dk).map(getFluidezNetPpm), 1));
      const studentAcc = dateKeys.map((dk) => meanOrNull(timedFluidez.filter((e) => toDateKey(e.date) === dk).map(getFluidezAccuracy), 1));
      const groupPpm = dateKeys.map((dk) => meanOrNull((groupFluidezByDate.get(dk) || []).map(getFluidezNetPpm), 1));
      const minAcc = Math.min(50, ...studentAcc.filter(isValidScore).map((v) => Math.max(0, Math.floor(v / 10) * 10 - 10)));

      charts.fluidez = new window.Chart(fCanvas, {
        type: 'line',
        data: {
          labels,
          datasets: [
            createLineDataset({ label: `${ui.histStudent} · PPM netas`, data: studentPpm, color: theme.ppm, yAxisID: 'y', order: CHART_LAYERS.LINE_PRIMARY }),
            createRefLineDataset({ label: 'Media grupo (PPM)', data: groupPpm, color: theme.ref, yAxisID: 'y', order: CHART_LAYERS.LINE_REFERENCE }),
            createLineDataset({ label: '% Precisión', data: studentAcc, color: theme.acc, yAxisID: 'y1', order: CHART_LAYERS.LINE_REFERENCE, pointRadius: 4 })
          ]
        },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          plugins: {
            sdReference: ppmBand
              ? { bands: [{ scaleID: 'y', min: ppmBand.min, max: ppmBand.max, label: `Orientativo ${ppmBand.min}–${ppmBand.max} PPM`, fillColor: theme.thresholdSoft, borderColor: theme.threshold }] }
              : {},
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const v = ctx.parsed.y;
                  if (!isValidScore(v)) return `${ctx.dataset.label}: Sin dato`;
                  return ctx.dataset.yAxisID === 'y1' ? `${ctx.dataset.label}: ${formatDecimal(v, 1)}%` : `${ctx.dataset.label}: ${formatDecimal(v, 0)} PPM`;
                }
              }
            }
          },
          scales: {
            x: { ticks: { color: theme.tick, font: { size: 10.5 } }, grid: { display: false } },
            y: { position: 'left', beginAtZero: true, title: { display: true, text: 'PPM netas', color: theme.muted }, ticks: { color: theme.tick }, grid: { color: theme.grid } },
            y1: { position: 'right', min: minAcc, max: 100, title: { display: true, text: '% Precisión', color: theme.acc }, ticks: { color: theme.acc }, grid: { drawOnChartArea: false } }
          }
        })
      });
    }
  } else {
    const dateKeys = Array.from(new Set(timedFluidez.map((e) => toDateKey(e.date)).filter(Boolean))).sort();
    if (dateKeys.length < 2) {
      setChartEmptyState(fCanvas, fEmpty, {
        title: timedFluidez.length === 0 ? 'Sin lecturas cronometradas de Fluidez' : 'Se necesitan al menos 2 fechas para trazar la tendencia',
        text: 'Las lecturas cronometradas se agrupan por fecha para calcular la evolución real del grupo.'
      });
    } else {
      setChartEmptyState(fCanvas, fEmpty, null);
      const labels = dateKeys.map((dk) => formatShortDate(dk));
      const groupPpm = dateKeys.map((dk) => meanOrNull(timedFluidez.filter((e) => toDateKey(e.date) === dk).map(getFluidezNetPpm), 1));
      const groupAcc = dateKeys.map((dk) => meanOrNull(timedFluidez.filter((e) => toDateKey(e.date) === dk).map(getFluidezAccuracy), 1));
      const counts = dateKeys.map((dk) => timedFluidez.filter((e) => toDateKey(e.date) === dk).length);
      const minAcc = Math.min(50, ...groupAcc.filter(isValidScore).map((v) => Math.max(0, Math.floor(v / 10) * 10 - 10)));

      charts.fluidez = new window.Chart(fCanvas, {
        type: 'line',
        data: {
          labels,
          datasets: [
            createLineDataset({ label: 'PPM netas (media grupo)', data: groupPpm, color: theme.ppm, yAxisID: 'y', order: CHART_LAYERS.LINE_PRIMARY }),
            createLineDataset({ label: '% Precisión (media grupo)', data: groupAcc, color: theme.acc, yAxisID: 'y1', order: CHART_LAYERS.LINE_REFERENCE, borderDash: [5, 4], pointRadius: 4 })
          ]
        },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          plugins: {
            sdReference: ppmBand
              ? { bands: [{ scaleID: 'y', min: ppmBand.min, max: ppmBand.max, label: `Orientativo ${ppmBand.min}–${ppmBand.max} PPM`, fillColor: theme.thresholdSoft, borderColor: theme.threshold }] }
              : {},
            tooltip: {
              callbacks: {
                title: (items) => `${labels[items[0].dataIndex]} · n=${counts[items[0].dataIndex]} lectura(s)`,
                label: (ctx) => {
                  const v = ctx.parsed.y;
                  if (!isValidScore(v)) return `${ctx.dataset.label}: Sin dato`;
                  return ctx.dataset.yAxisID === 'y1' ? `${ctx.dataset.label}: ${formatDecimal(v, 1)}%` : `${ctx.dataset.label}: ${formatDecimal(v, 0)} PPM`;
                }
              }
            }
          },
          scales: {
            x: { ticks: { color: theme.tick, font: { size: 10.5 } }, grid: { display: false } },
            y: { position: 'left', beginAtZero: true, title: { display: true, text: 'PPM netas', color: theme.muted }, ticks: { color: theme.tick }, grid: { color: theme.grid } },
            y1: { position: 'right', min: minAcc, max: 100, title: { display: true, text: '% Precisión', color: theme.acc }, ticks: { color: theme.acc }, grid: { drawOnChartArea: false } }
          }
        })
      });
    }
  }

  // Gráfica 2: Comprensión (perfil Literal / Inferencial / Crítica, null-safe)
  const cCanvas = $('chart-comprension');
  const cEmpty = $('chart-comp-empty');
  const modSum = $('comp-modality-summary');
  if (charts.comprension) { charts.comprension.destroy(); charts.comprension = null; }
  const groupCompBase = getLecturaGroupBase('comprension');

  if (!compList.length) {
    setChartEmptyState(cCanvas, cEmpty, 'Sin registros de Comprensión con los filtros actuales.');
    if (modSum) modSum.textContent = '';
  } else {
    const meanOf = (list, key) => meanOrNull(list.map((e) => e.levelScores?.[key]), 2);
    const focusDims = [meanOf(compList, 'literal'), meanOf(compList, 'inferencial'), meanOf(compList, 'critica')];
    const groupDims = [meanOf(groupCompBase, 'literal'), meanOf(groupCompBase, 'inferencial'), meanOf(groupCompBase, 'critica')];

    const voz = compList.filter((e) => e.readingMode !== 'silenciosa');
    const sil = compList.filter((e) => e.readingMode === 'silenciosa');
    if (modSum) {
      const m = (arr) => formatDecimal(meanOrNull(arr.map((e) => e.totalGrade), 1), 1);
      modSum.innerHTML = `Voz alta: <b>${m(voz)}</b> (n=${voz.length})<br>Silenciosa: <b>${m(sil)}</b> (n=${sil.length})`;
    }

    if (!focusDims.some(isValidScore)) {
      setChartEmptyState(cCanvas, cEmpty, 'Las evaluaciones de Comprensión aún no tienen puntuaciones por dimensión.');
    } else {
      setChartEmptyState(cCanvas, cEmpty, null);
      const datasets = ui.histStudent !== 'all'
        ? [
            createBarDataset({ label: ui.histStudent, data: focusDims, backgroundColor: [theme.acc, theme.prod, theme.ppm], maxBarThickness: 34, order: CHART_LAYERS.BAR_PRIMARY }),
            createBarDataset({ label: 'Media del grupo', data: groupDims, backgroundColor: theme.ref, maxBarThickness: 34, order: CHART_LAYERS.BAR_SECONDARY })
          ]
        : [
            createBarDataset({ label: 'Media del grupo (/10)', data: focusDims, backgroundColor: [theme.acc, theme.prod, theme.ppm], maxBarThickness: 42, order: CHART_LAYERS.BAR_PRIMARY })
          ];

      charts.comprension = new window.Chart(cCanvas, {
        type: 'bar',
        data: {
          labels: ['Literal', 'Inferencial', 'Crítica / Valorativa'],
          datasets
        },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          plugins: {
            legend: { display: ui.histStudent !== 'all' },
            sdReference: { lines: [{ axis: 'y', value: 5, color: theme.threshold, label: 'SU (5,0)' }] },
            tooltip: {
              callbacks: {
                label: (ctx) => isValidScore(ctx.parsed.y) ? `${ctx.dataset.label}: ${formatDecimal(ctx.parsed.y, 2)} / 10` : `${ctx.dataset.label}: Sin dato`
              }
            }
          },
          scales: {
            x: { ticks: { color: theme.text, font: { weight: 'bold' } }, grid: { display: false } },
            y: { beginAtZero: true, max: 10, ticks: { color: theme.tick }, grid: { color: theme.grid } }
          }
        })
      });
    }
  }

  // Gráfica 3: Progresión temporal de Comprensión (Literal, Inferencial, Crítica)
  const ctCanvas = $('chart-comprension-trend');
  const ctEmpty = $('chart-comp-trend-empty');
  if (charts.compTrend) { charts.compTrend.destroy(); charts.compTrend = null; }
  if (ctCanvas) {
    const dateKeys = Array.from(new Set(compList.map((e) => toDateKey(e.date)).filter(Boolean))).sort();
    if (dateKeys.length < 2) {
      setChartEmptyState(ctCanvas, ctEmpty, {
        title: 'Se necesitan al menos 2 evaluaciones para trazar la tendencia',
        text: 'Registra evaluaciones de Comprensión en al menos dos fechas para comparar Literal, Inferencial y Crítica.'
      });
    } else {
      const labels = dateKeys.map((dk) => formatShortDate(dk));
      const litSeries = dateKeys.map((dk) => meanOrNull(compList.filter((e) => toDateKey(e.date) === dk).map((e) => e.levelScores?.literal), 2));
      const infSeries = dateKeys.map((dk) => meanOrNull(compList.filter((e) => toDateKey(e.date) === dk).map((e) => e.levelScores?.inferencial), 2));
      const criSeries = dateKeys.map((dk) => meanOrNull(compList.filter((e) => toDateKey(e.date) === dk).map((e) => e.levelScores?.critica), 2));
      const datasets = [
        createLineDataset({ label: 'Literal', data: litSeries, color: theme.acc, order: CHART_LAYERS.LINE_PRIMARY }),
        createLineDataset({ label: 'Inferencial', data: infSeries, color: theme.prod, order: CHART_LAYERS.LINE_PRIMARY }),
        createLineDataset({ label: 'Crítica', data: criSeries, color: theme.ppm, order: CHART_LAYERS.LINE_PRIMARY })
      ];
      if (ui.histStudent !== 'all') {
        const groupGlobal = dateKeys.map((dk) => meanOrNull(groupCompBase.filter((e) => toDateKey(e.date) === dk).map((e) => e.totalGrade), 2));
        datasets.push(createRefLineDataset({ label: 'Media global grupo', data: groupGlobal, color: theme.ref, order: CHART_LAYERS.LINE_REFERENCE }));
      }
      setChartEmptyState(ctCanvas, ctEmpty, null);
      charts.compTrend = new window.Chart(ctCanvas, {
        type: 'line',
        data: { labels, datasets },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          scales: {
            x: { ticks: { color: theme.tick, font: { size: 10.5 } }, grid: { display: false } },
            y: { min: 0, max: 10, ticks: { stepSize: 2, color: theme.tick }, grid: { color: theme.grid } }
          },
          plugins: {
            sdReference: { lines: [{ axis: 'y', value: 5, color: theme.threshold, label: 'SU' }] },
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
}

function buildReportsSummaryText(studentCode = null) {
  const fAll = getFilteredEvaluations('fluidez').filter((e) => !studentCode || e.studentCode === studentCode);
  const cAll = getFilteredEvaluations('comprension').filter((e) => !studentCode || e.studentCode === studentCode);
  const students = studentCode ? [studentCode] : Array.from(new Set([...fAll, ...cAll].map((e) => e.studentCode))).sort((a, b) => a.localeCompare(b, 'es'));
  if (!students.length) return '';

  const blocks = students.map((code) => {
    const fList = fAll.filter((e) => e.studentCode === code);
    const cList = cAll.filter((e) => e.studentCode === code);
    const lines = [`=== ALUMNO/A: ${code} ===`];

    if (fList.length) {
      const fAvg = fList.reduce((s, e) => s + (e.totalGrade || 0), 0) / fList.length;
      const ppmAvg = Math.round(fList.reduce((s, e) => s + (Number(e.netPpm) || 0), 0) / fList.length);
      const grossAvg = Math.round(fList.reduce((s, e) => s + (Number(e.grossPpm) || 0), 0) / fList.length);
      const accAvg = (fList.reduce((s, e) => s + (Number(e.accuracyPct) || 0), 0) / fList.length).toFixed(1);
      const off = getOfficialGrade(fAvg);
      const latest = fList[0];
      lines.push(`LECTURA (Fluidez en voz alta): ${fAvg.toFixed(2)}/10 (${off.code} - ${off.label}) | n=${fList.length}`);
      lines.push(`- Velocidad media: ${ppmAvg} PPM netas (${grossAvg} PPM brutas) | Precisión media: ${accAvg}%`);
      if (latest.teacherComment) lines.push(`- Última obs. (${latest.textTitle}): ${latest.teacherComment}`);
    } else {
      lines.push('LECTURA (Fluidez en voz alta): Sin registros en el filtro actual.');
    }

    if (cList.length) {
      const cAvg = cList.reduce((s, e) => s + (e.totalGrade || 0), 0) / cList.length;
      const off = getOfficialGrade(cAvg);
      const lvlAvg = (k) => {
        const vals = cList.map((e) => e.levelScores?.[k]).filter((v) => typeof v === 'number');
        return vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : '—';
      };
      const latest = cList[0];
      const modTxt = latest.readingMode === 'silenciosa' ? 'Silenciosa' : 'Voz alta';
      lines.push(`COMPRENSIÓN LECTORA: ${cAvg.toFixed(2)}/10 (${off.code} - ${off.label}) | n=${cList.length}`);
      lines.push(`- Perfil medio: Literal ${lvlAvg('literal')}/10 | Inferencial ${lvlAvg('inferencial')}/10 | Crítica ${lvlAvg('critica')}/10`);
      lines.push(`- Última modalidad: ${modTxt}${latest.contrastNote ? ` | Contraste: ${latest.contrastNote}` : ''}`);
      if (latest.teacherComment) lines.push(`- Última obs. (${latest.textTitle}): ${latest.teacherComment}`);
    } else {
      lines.push('COMPRENSIÓN LECTORA: Sin registros en el filtro actual.');
    }
    return lines.join('\n');
  });

  return blocks.join('\n\n');
}

function renderHistoryView() {
  populateHistoryFilterSelects();
  styleSegmentButtons('.hist-type-btn', 'data-hist-type', ui.histType);

  const fluidezList = getFilteredEvaluations('fluidez');
  const compList = getFilteredEvaluations('comprension');
  const displayList = getFilteredEvaluations(ui.histType);

  renderHistoryKPIs(fluidezList, compList);
  renderHistoryCharts(fluidezList, compList);

  const listEl = $('hist-list');
  if (!listEl) return;
  if (!displayList.length) {
    listEl.innerHTML = `<div class="rounded-2xl border border-dashed p-10 text-center text-sm text-slate-500 dark:text-zinc-400 border-slate-300 dark:border-zinc-800 bg-white dark:bg-zinc-900">No hay evaluaciones que coincidan con los filtros seleccionados.</div>`;
    return;
  }

  const groups = {};
  displayList.forEach((ev) => {
    if (!groups[ev.studentCode]) groups[ev.studentCode] = [];
    groups[ev.studentCode].push(ev);
  });
  const sortedCodes = Object.keys(groups).sort((a, b) => a.localeCompare(b, 'es'));

  listEl.innerHTML = sortedCodes.map((code) => {
    const items = groups[code].sort((a, b) => (b.date || 0) - (a.date || 0));
    const fItems = state.evaluations.filter((e) => e.studentCode === code && e.type === 'fluidez');
    const cItems = state.evaluations.filter((e) => e.studentCode === code && e.type === 'comprension');
    const fSummary = fItems.length ? `${(fItems.reduce((s, e) => s + (e.totalGrade || 0), 0) / fItems.length).toFixed(2)}/10 · ${Math.round(fItems.reduce((s, e) => s + (Number(e.netPpm) || 0), 0) / fItems.length)} PPM` : '—';
    const cSummary = cItems.length ? `${(cItems.reduce((s, e) => s + (e.totalGrade || 0), 0) / cItems.length).toFixed(2)}/10` : '—';

    return `
      <div class="rounded-2xl border bg-white dark:bg-zinc-900 border-slate-200/80 dark:border-zinc-800 overflow-hidden">
        <div class="px-4 sm:px-5 py-3.5 bg-slate-50/80 dark:bg-zinc-950/60 border-b border-slate-200/80 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-3">
            <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white font-black text-xs flex items-center justify-center">${escapeHtml(code.slice(0, 4))}</div>
            <div>
              <div class="font-bold text-sm flex flex-wrap items-center gap-2">
                <span>${escapeHtml(code)}</span>
                ${renderSupportChipsHtml(getStudentSupportTags(coreData, code, items[0] ? (items[0].group || items[0].grade) : ''), { compact: true })}
              </div>
              <div class="text-[11px] text-slate-500 dark:text-zinc-400">Fluidez: <b>${fSummary}</b> · Comprensión: <b>${cSummary}</b></div>
            </div>
          </div>
          <button type="button" data-copy-student-reports="${escapeHtml(code)}" class="px-3 py-1.5 rounded-lg text-[11px] font-bold border bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 hover:border-indigo-400 text-indigo-700 dark:text-indigo-300">
            Copiar para Reports
          </button>
        </div>

        <div class="divide-y divide-slate-100 dark:divide-zinc-800">
          ${items.map((ev) => {
            const off = getOfficialGrade(ev.totalGrade || 0);
            const isComp = ev.type === 'comprension';
            const badge = isComp
              ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300">Comprensión · ${ev.readingMode === 'silenciosa' ? 'Silenciosa' : 'Voz alta'}</span>`
              : `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300">Fluidez · Voz alta</span>`;
            const detail = isComp
              ? `Lit: ${ev.levelScores?.literal ?? '—'} · Inf: ${ev.levelScores?.inferencial ?? '—'} · Crít: ${ev.levelScores?.critica ?? '—'}`
              : `${ev.netPpm || 0} PPM netas (${ev.grossPpm || 0} brutas) · ${(Number(ev.accuracyPct) || 0).toFixed(1)}% prec. · ${ev.errors || 0} err. · ${ev.selfCorrections || 0} rect.`;
            return `
              <div class="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="min-w-0 space-y-1">
                  <div class="flex flex-wrap items-center gap-2">
                    ${badge}
                    <span class="font-bold text-sm truncate">${escapeHtml(ev.textTitle)}</span>
                    <span class="text-[11px] text-slate-500">${escapeHtml(ev.grade)}${ev.group ? ` ${escapeHtml(ev.group)}` : ''} · ${escapeHtml(ev.term || '1º')} T · ${new Date(ev.date).toLocaleDateString('es-ES')}</span>
                  </div>
                  <div class="text-xs font-medium text-slate-600 dark:text-zinc-300">${detail}</div>
                  ${ev.contrastNote ? `<div class="text-xs text-indigo-700 dark:text-indigo-300"><b>Contraste:</b> ${escapeHtml(ev.contrastNote)}</div>` : ''}
                  ${ev.teacherComment ? `<div class="text-xs text-slate-500 dark:text-zinc-400">${escapeHtml(ev.teacherComment)}</div>` : ''}
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-sm font-black tabular-nums px-2.5 py-1 rounded-lg border ${state.config.darkMode ? off.badgeDark : off.badgeLight}">${(ev.totalGrade || 0).toFixed(2)} · ${off.code}</span>
                  <button type="button" data-edit-eval="${escapeHtml(ev.id)}" class="px-2.5 py-1.5 rounded-lg border text-xs font-semibold bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 hover:bg-slate-50">Editar</button>
                  <button type="button" data-del-eval="${escapeHtml(ev.id)}" class="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:underline">Borrar</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }).join('');
}

function openLecturaCutouts() {
  const list = getFilteredEvaluations('all');
  if (!list.length) {
    showToast('No hay evaluaciones filtradas para generar recortables.', 'info');
    return;
  }
  const items = list.map((ev) => {
    const isComp = ev.type === 'comprension';
    const off = getOfficialGrade(ev.totalGrade || 0);
    const snap = ev.rubricSnapshot || state.rubrics[ev.cycle || '2º Ciclo'][isComp ? 'comprension' : 'fluidez'];
    const maxLvl = (snap.levelLabels && snap.levelLabels.length) || 5;
    const criteriaItems = (snap.criteria || []).map((c) => {
      const val = ev.scores && ev.scores[c.id];
      return val ? { name: c.name, level: val, maxLevel: maxLvl } : null;
    }).filter(Boolean);

    const extraLine = isComp
      ? `Modalidad: ${ev.readingMode === 'silenciosa' ? 'Silenciosa' : 'Voz alta'}${ev.contrastNote ? ` · ${ev.contrastNote}` : ''}`
      : `${ev.netPpm || 0} PPM netas · ${(Number(ev.accuracyPct) || 0).toFixed(1)}% precisión`;

    return {
      id: ev.id,
      studentName: ev.studentCode,
      taskTitle: ev.textTitle || '',
      modalityLabel: isComp ? 'Comprensión' : 'Fluidez',
      modalityKey: isComp ? 'comprension' : 'fluidez',
      dateStr: new Date(ev.date).toLocaleDateString('es-ES'),
      timestamp: ev.date || 0,
      scoreText: `${(ev.totalGrade || 0).toFixed(2).replace('.', ',')}/10`,
      gradeCode: off.code,
      gradeLabel: off.label,
      comment: [extraLine, ev.teacherComment || ''].filter(Boolean).join('\n'),
      criteriaItems,
      hasScore: true
    };
  });

  openCutoutModal({
    appTitle: 'Lectura (Fluidez y Comprensión)',
    courseName: ui.histGrade === 'all' ? 'Primaria (1º–6º EP)' : ui.histGrade,
    subtitle: 'Decreto 61/2022 (Comunidad de Madrid)',
    filePrefix: 'recortables_lectura',
    supportsTaskFilter: true,
    supportsModality: true,
    modalityFieldLabel: 'Tipo de registro',
    modalityOptions: [
      { value: 'all', label: 'Todos (Fluidez y Comprensión)' },
      { value: 'fluidez', label: 'Solo Fluidez (voz alta)' },
      { value: 'comprension', label: 'Solo Comprensión' }
    ],
    initialModality: ui.histType,
    items
  });
}

function exportToCSV() {
  const list = getFilteredEvaluations('all');
  if (!list.length) {
    showToast('No hay registros para exportar.', 'info');
    return;
  }
  const headers = [
    'Fecha', 'Tipo', 'Curso', 'Ciclo', 'Grupo', 'Trimestre', 'Código Alumno',
    'Texto', 'Adaptación', 'Nota /10', 'Calif. Art. 22.2',
    'Segundos', 'Palabras leídas', 'Errores', 'Rectificaciones', 'PPM brutas', 'PPM netas', '% Precisión',
    'Modalidad Lectura', 'Literal /10', 'Inferencial /10', 'Crítica /10',
    'Contraste rápido', 'Observaciones'
  ];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  let csv = headers.map(esc).join(';') + '\n';
  list.forEach((ev) => {
    const isComp = ev.type === 'comprension';
    const row = [
      new Date(ev.date).toLocaleDateString('es-ES'),
      isComp ? 'Comprensión' : 'Fluidez',
      ev.grade, ev.cycle, ev.group || '', ev.term || '', ev.studentCode,
      ev.textTitle, ev.adaptationType || 'Estándar',
      (ev.totalGrade || 0).toFixed(2).replace('.', ','),
      ev.officialGrade || getOfficialGrade(ev.totalGrade || 0).code,
      isComp ? '' : ev.elapsedSeconds ?? '',
      isComp ? '' : ev.wordsRead ?? '',
      isComp ? '' : ev.errors ?? '',
      isComp ? '' : ev.selfCorrections ?? '',
      isComp ? '' : ev.grossPpm ?? '',
      isComp ? '' : ev.netPpm ?? '',
      isComp ? '' : (Number(ev.accuracyPct) || 0).toFixed(1).replace('.', ','),
      isComp ? (ev.readingMode === 'silenciosa' ? 'Silenciosa' : 'Voz alta') : 'Voz alta',
      isComp && ev.levelScores?.literal != null ? String(ev.levelScores.literal).replace('.', ',') : '',
      isComp && ev.levelScores?.inferencial != null ? String(ev.levelScores.inferencial).replace('.', ',') : '',
      isComp && ev.levelScores?.critica != null ? String(ev.levelScores.critica).replace('.', ',') : '',
      ev.contrastNote || '',
      ev.teacherComment || ''
    ];
    csv += row.map(esc).join(';') + '\n';
  });
  downloadBlob(new Blob([new Uint8Array([0xef, 0xbb, 0xbf]), csv], { type: 'text/csv;charset=utf-8;' }), `Lectura_SuiteDocente_${new Date().toISOString().slice(0, 10)}.csv`);
  showToast('CSV exportado (UTF-8 con BOM, compatible con Excel).');
}

function exportBackupJson() {
  const payload = {
    app: 'SuiteDocente · Lectura (Fluidez y Comprensión)',
    slug: SLUG,
    exportedAt: new Date().toISOString(),
    ...buildDataPayload(),
    config: sanitizeConfigForSync(state.config)
  };
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `lectura_backup_${new Date().toISOString().slice(0, 10)}.json`);
  showToast('Backup JSON descargado (sin claves privadas).');
}

// ============================================================================
// VISTA 5: RÚBRICAS EDITABLES Y RANGOS PPM ORIENTATIVOS
// ============================================================================
function scheduleRubricSave() {
  clearTimeout(rubricSaveTimer);
  rubricSaveTimer = setTimeout(() => {
    saveState({ touchUpdatedAt: true, syncCloud: true });
  }, 450);
}

function renderRubricasView() {
  styleSegmentButtons('.rubric-tab-btn', 'data-rubric-tab', ui.rubricTab);
  styleSegmentButtons('.rubric-cycle-btn', 'data-rubric-cycle', ui.rubricCycle);

  const isPpm = ui.rubricTab === 'ppm';
  $('rubric-cycle-picker').classList.toggle('hidden', isPpm);
  $('rubric-editor-wrap').classList.toggle('hidden', isPpm);
  $('ppm-editor-wrap').classList.toggle('hidden', !isPpm);

  if (isPpm) {
    $('ppm-ranges-tbody').innerHTML = GRADES.map((g) => {
      const r = state.ppmRanges[g] || DEFAULT_PPM_RANGES[g];
      return `
        <tr class="border-b border-slate-100 dark:border-zinc-800">
          <td class="py-2.5 pr-3 font-bold">${g}</td>
          <td class="py-2.5 pr-3 text-xs text-slate-500">${getCycleForGrade(g)}</td>
          <td class="py-2.5 pr-3"><input data-ppm-grade="${g}" data-ppm-field="min" type="number" min="0" max="400" value="${r.min}" class="w-24 px-2.5 py-1.5 rounded-lg border text-sm font-bold tabular-nums bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-700" /></td>
          <td class="py-2.5 pr-3"><input data-ppm-grade="${g}" data-ppm-field="max" type="number" min="0" max="400" value="${r.max}" class="w-24 px-2.5 py-1.5 rounded-lg border text-sm font-bold tabular-nums bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-700" /></td>
          <td class="py-2.5"><input data-ppm-grade="${g}" data-ppm-field="note" type="text" value="${escapeHtml(r.note)}" class="w-full min-w-[320px] px-2.5 py-1.5 rounded-lg border text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-700" /></td>
        </tr>
      `;
    }).join('');
    return;
  }

  const rubric = state.rubrics[ui.rubricCycle][ui.rubricTab];
  $('rubric-editor-title').textContent = rubric.title;
  const sum = getTotalWeight(rubric);
  const wBadge = $('rubric-weight-badge');
  wBadge.textContent = `Suma: ${sum}%`;
  wBadge.className = `text-xs font-bold px-3 py-1 rounded-full border ${sum === 100 ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 text-emerald-700 dark:text-emerald-300' : 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 text-amber-700 dark:text-amber-300'}`;
  $('btn-rubric-balance').classList.toggle('hidden', sum === 100);

  $('rubric-level-labels').innerHTML = rubric.levelLabels.map((lbl, idx) => `
    <div>
      <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">Nivel ${idx + 1}</label>
      <input data-rub-lbl="${idx}" type="text" value="${escapeHtml(lbl)}" class="w-full px-2.5 py-1.5 rounded-lg border text-xs font-semibold bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700" />
    </div>
  `).join('');

  $('rubric-criteria-editor').innerHTML = renderRubricEditorMatrix({
    rubric,
    headerLabelAttr: 'data-rub-hdr-lbl',
    getCritNameAttrs: (c) => `data-rub-crit="${escapeHtml(c.id)}" data-rub-field="name"`,
    getCritWeightAttrs: (c) => `data-rub-crit="${escapeHtml(c.id)}" data-rub-field="weight"`,
    getCritRefAttrs: (c) => `data-rub-crit="${escapeHtml(c.id)}" data-rub-field="curriculumRef"`,
    getDescAttrs: (c, _cIdx, lIdx) => `data-rub-desc="${escapeHtml(c.id)}" data-rub-lvl="${lIdx}"`
  });
}

// ============================================================================
// MODALES: AI SETTINGS Y CLOUD/FIREBASE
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
    statusEl.className = apiKey ? 'text-[11px] font-semibold text-emerald-700 dark:text-emerald-400' : 'text-[11px] font-semibold text-amber-700 dark:text-amber-400';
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
    banner.innerHTML = `<strong>Sincronización activa:</strong> conectado como <strong>${escapeHtml(user.email || user.uid)}</strong>. Los cambios se replican en <code>lectura_app/${escapeHtml(user.uid)}</code> con respaldo local inmediato.`;
    const btnSync = document.createElement('button');
    btnSync.type = 'button';
    btnSync.className = 'px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold';
    btnSync.textContent = 'Sincronizar ahora';
    btnSync.onclick = () => cloudSync.pushNow().then(() => showToast('Nube actualizada.'));
    const btnOut = document.createElement('button');
    btnOut.type = 'button';
    btnOut.className = 'px-3.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200 text-rose-700 dark:text-rose-300 text-xs font-semibold';
    btnOut.textContent = 'Cerrar sesión';
    btnOut.onclick = async () => { await cloudSync.signOut(); showToast('Sesión cerrada. Sigues en modo local aislado.', 'info'); };
    controls.append(btnSync, btnOut);
  } else if (cfg) {
    banner.className = 'p-3 rounded-xl border border-violet-200 dark:border-violet-500/30 bg-violet-50 dark:bg-violet-500/10 text-xs text-violet-900 dark:text-violet-200 leading-relaxed';
    banner.innerHTML = '<strong>Modo local aislado:</strong> tus datos se guardan solo en este dispositivo (<code>lectura_datos</code>). Inicia sesión con Google para sincronizar.';
    const btnIn = document.createElement('button');
    btnIn.type = 'button';
    btnIn.className = 'px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold';
    btnIn.textContent = 'Iniciar sesión docente (Google)';
    btnIn.onclick = async () => {
      try {
        const res = await cloudSync.signInWithGoogle();
        if (!res.ok) { showToast('Configura primero Firebase.', 'info'); return; }
        showToast('Sesión docente iniciada.');
      } catch (err) {
        showToast(`No se pudo iniciar sesión: ${err.code || err.message}`, 'error');
      }
    };
    controls.appendChild(btnIn);
  }
}

// ============================================================================
// RENDER GLOBAL Y EVENTOS
// ============================================================================
function renderAll() {
  renderNavAndHeader();
  refreshDatalists();
  if (ui.activeView === 'fluidez') renderFluidezView();
  else if (ui.activeView === 'comprension') renderCompView();
  else if (ui.activeView === 'textos') renderTextosView();
  else if (ui.activeView === 'historial') renderHistoryView();
  else if (ui.activeView === 'rubricas') renderRubricasView();
}

function bindEvents() {
  $('btn-open-sidebar').onclick = () => openMobileSidebar(true);
  $('btn-close-sidebar').onclick = () => openMobileSidebar(false);
  $('mobile-sidebar-overlay').onclick = () => openMobileSidebar(false);

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.activeView = btn.getAttribute('data-view');
      openMobileSidebar(false);
      renderAll();
    });
  });

  $('sidebar-grades-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sidebar-grade]');
    if (!btn) return;
    state.activeGrade = btn.getAttribute('data-sidebar-grade');
    ui.rubricCycle = getCycleForGrade(state.activeGrade);
    if (!ui.editingFluidezId && $('fluidez-grade')) $('fluidez-grade').value = state.activeGrade;
    if (!ui.editingCompId && $('comp-grade')) $('comp-grade').value = state.activeGrade;
    if ($('gen-grade')) {
      $('gen-grade').value = state.activeGrade;
      const meta = GRADE_CATALOG.find((g) => g.grade === state.activeGrade);
      if (meta && $('gen-words')) $('gen-words').value = String(meta.targetWords);
    }
    saveState({ touchUpdatedAt: false, syncCloud: false });
    openMobileSidebar(false);
    renderAll();
  });

  $('btn-topbar-cutouts').onclick = openLecturaCutouts;
  $('btn-topbar-generator').onclick = () => { ui.activeView = 'textos'; renderAll(); };
  $('btn-toggle-dark').onclick = () => {
    state.config.darkMode = !state.config.darkMode;
    applyTheme();
    saveState({ touchUpdatedAt: false, syncCloud: false });
    if (cloudSync.isConnected()) cloudSync.schedulePush();
    renderAll();
  };

  // Fluidez events
  $('fluidez-grade').addEventListener('change', () => {
    ui.fluidezSnapshotRubric = null;
    renderFluidezView();
  });
  $('fluidez-library-select').addEventListener('change', (e) => {
    const t = state.texts.find((x) => x.id === e.target.value);
    if (t) sendTextToFluidez(t);
  });
  $('btn-fluidez-edit-rubric').onclick = () => {
    ui.rubricTab = 'fluidez';
    ui.rubricCycle = getCycleForGrade($('fluidez-grade').value || state.activeGrade);
    ui.activeView = 'rubricas';
    renderAll();
  };
  $('btn-jump-ppm-ranges').onclick = () => {
    ui.rubricTab = 'ppm';
    ui.activeView = 'rubricas';
    renderAll();
  };
  $('btn-fluidez-print-passage').onclick = () => {
    const t = state.texts.find((x) => x.id === ui.fluidezTextId);
    if (t) openWorksheetModal(t, ui.fluidezPassageVariant);
  };
  document.querySelectorAll('.fluidez-variant-btn').forEach((b) => {
    b.addEventListener('click', () => {
      ui.fluidezPassageVariant = b.getAttribute('data-passage-variant');
      renderFluidezPassagePanel();
    });
  });

  document.querySelectorAll('.timer-mode-btn').forEach((b) => {
    b.addEventListener('click', () => {
      ui.timerMode = b.getAttribute('data-timer-mode');
      resetTimer();
      styleSegmentButtons('.timer-mode-btn', 'data-timer-mode', ui.timerMode);
    });
  });
  $('btn-timer-start').onclick = startTimer;
  $('btn-timer-pause').onclick = pauseTimer;
  $('btn-timer-reset').onclick = resetTimer;
  $('fluidez-elapsed-seconds').addEventListener('input', (e) => {
    const s = Math.max(0, Number(e.target.value) || 0);
    ui.timerElapsedMs = s * 1000;
    updateTimerDisplay();
    updateFluidezKPIs();
  });
  $('fluidez-words-read').addEventListener('input', updateFluidezKPIs);
  $('fluidez-total-words').addEventListener('input', updateFluidezKPIs);
  $('btn-fluidez-copy-total').onclick = () => {
    $('fluidez-words-read').value = $('fluidez-total-words').value;
    updateFluidezKPIs();
  };
  document.querySelectorAll('.counter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.getAttribute('data-counter');
      const d = Number(btn.getAttribute('data-delta')) || 0;
      if (k === 'errors') ui.fluidezErrors = Math.max(0, ui.fluidezErrors + d);
      if (k === 'selfCorrections') ui.fluidezCorrections = Math.max(0, ui.fluidezCorrections + d);
      updateFluidezKPIs();
    });
  });
  $('fluidez-criteria-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-fluidez-crit]');
    if (!btn) return;
    ui.fluidezScores[btn.getAttribute('data-fluidez-crit')] = Number(btn.getAttribute('data-fluidez-level'));
    renderRubricScoringCards('fluidez-criteria-list', getFluidezActiveRubric(), ui.fluidezScores, 'fluidez');
    updateFloatingBar();
  });

  // Comprensión events
  $('comp-grade').addEventListener('change', () => {
    ui.compSnapshotRubric = null;
    renderCompView();
  });
  $('comp-library-select').addEventListener('change', (e) => {
    const t = state.texts.find((x) => x.id === e.target.value);
    if (t) sendTextToComprension(t);
  });
  $('btn-comp-edit-rubric').onclick = () => {
    ui.rubricTab = 'comprension';
    ui.rubricCycle = getCycleForGrade($('comp-grade').value || state.activeGrade);
    ui.activeView = 'rubricas';
    renderAll();
  };
  document.querySelectorAll('.reading-mode-btn').forEach((b) => {
    b.addEventListener('click', () => {
      ui.compReadingMode = b.getAttribute('data-reading-mode');
      styleSegmentButtons('.reading-mode-btn', 'data-reading-mode', ui.compReadingMode, 'bg-white dark:bg-zinc-800 text-indigo-700 dark:text-white shadow-sm');
    });
  });
  document.querySelectorAll('.scoring-mode-btn').forEach((b) => {
    b.addEventListener('click', () => {
      ui.compScoringMode = b.getAttribute('data-scoring-mode');
      renderCompView();
    });
  });
  $('comp-levels-panel').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-comp-crit]');
    if (!btn) return;
    ui.compScores[btn.getAttribute('data-comp-crit')] = Number(btn.getAttribute('data-comp-level'));
    renderCompView();
  });
  $('btn-comp-add-question').onclick = () => {
    ui.compQuestions.push({ id: `cq_${Date.now()}`, level: 'literal', question: '', answerKey: '', score: null });
    renderCompQuestionsList();
    updateCompKPIs();
  };
  $('comp-questions-list').addEventListener('click', (e) => {
    const sc = e.target.closest('[data-cq-score]');
    if (sc) {
      const idx = Number(sc.getAttribute('data-cq-score'));
      if (ui.compQuestions[idx]) ui.compQuestions[idx].score = Number(sc.getAttribute('data-cq-val'));
      renderCompQuestionsList();
      updateCompKPIs();
      return;
    }
    const rm = e.target.closest('[data-cq-remove]');
    if (rm) {
      ui.compQuestions.splice(Number(rm.getAttribute('data-cq-remove')), 1);
      renderCompQuestionsList();
      updateCompKPIs();
    }
  });
  $('comp-questions-list').addEventListener('input', (e) => {
    const idxStr = e.target.getAttribute('data-cq-idx');
    const field = e.target.getAttribute('data-cq-field');
    if (idxStr !== null && field && ui.compQuestions[Number(idxStr)]) {
      ui.compQuestions[Number(idxStr)][field] = e.target.value;
      if (field === 'level') updateCompKPIs();
    }
  });

  // Chips de observaciones rápidas
  document.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-quick-note]');
    if (chip) {
      const targetId = chip.getAttribute('data-quick-note') === 'contrast' ? 'comp-contrast-note' : 'fluidez-comment';
      const el = $(targetId);
      const note = chip.getAttribute('data-note') || '';
      if (el) el.value = el.value.trim() ? `${el.value.trim()} ${note}` : note;
      return;
    }
    const tChip = e.target.closest('[data-topic-chip]');
    if (tChip && $('gen-topic')) {
      $('gen-topic').value = tChip.getAttribute('data-topic-chip') || '';
    }
  });

  // Barra flotante guardar / limpiar
  $('btn-eval-clear').onclick = () => {
    if (ui.activeView === 'fluidez') clearFluidezForm();
    else if (ui.activeView === 'comprension') clearCompForm();
  };
  $('btn-eval-save').onclick = () => {
    if (ui.activeView === 'fluidez') saveFluidezEvaluation();
    else if (ui.activeView === 'comprension') saveCompEvaluation();
  };

  // Vista Textos / Copiloto IA
  $('gen-grade').addEventListener('change', (e) => {
    const meta = GRADE_CATALOG.find((g) => g.grade === e.target.value);
    if (meta && $('gen-words')) $('gen-words').value = String(meta.targetWords);
    refreshDuaNotices();
  });

  if ($('btn-sync-core')) $('btn-sync-core').addEventListener('click', openLecturaCoreSync);
  if ($('sidebar-core-group')) {
    $('sidebar-core-group').addEventListener('change', (e) => {
      selectedCoreGroupId = e.target.value || '';
      const g = getSelectedCoreGroup();
      if (g) {
        const grade = extractGradeFromCoreGroup(g);
        state.activeGrade = grade;
        if ($('fluidez-grade')) $('fluidez-grade').value = grade;
        if ($('comp-grade')) $('comp-grade').value = grade;
        if ($('gen-grade')) {
          $('gen-grade').value = grade;
          const meta = GRADE_CATALOG.find((x) => x.grade === grade);
          if (meta && $('gen-words')) $('gen-words').value = String(meta.targetWords);
        }
        if ($('fluidez-group')) $('fluidez-group').value = g.name;
        if ($('comp-group')) $('comp-group').value = g.name;
      }
      refreshDatalists();
      renderStudentSupportChipsFor('fluidez-student', 'fluidez-student-support-chips', 'fluidez-group');
      renderStudentSupportChipsFor('comp-student', 'comp-student-support-chips', 'comp-group');
      refreshDuaNotices();
    });
  }
  if ($('fluidez-student')) {
    $('fluidez-student').addEventListener('input', () => renderStudentSupportChipsFor('fluidez-student', 'fluidez-student-support-chips', 'fluidez-group'));
    $('fluidez-student').addEventListener('change', () => renderStudentSupportChipsFor('fluidez-student', 'fluidez-student-support-chips', 'fluidez-group'));
  }
  if ($('comp-student')) {
    $('comp-student').addEventListener('input', () => renderStudentSupportChipsFor('comp-student', 'comp-student-support-chips', 'comp-group'));
    $('comp-student').addEventListener('change', () => renderStudentSupportChipsFor('comp-student', 'comp-student-support-chips', 'comp-group'));
  }
  $('btn-gen-open-ai-cfg').onclick = () => { syncAiSettingsFields(); openModal('modal-ai-settings'); };
  $('btn-gen-run').onclick = generateTextWithAI;
  $('btn-gen-cancel').onclick = () => { if (ui.genAbortController) ui.genAbortController.abort(); };
  $('btn-text-new-manual').onclick = () => openTextInEditor(createBlankTextDraft(), false);
  $('btn-editor-discard').onclick = () => { ui.editingText = null; $('text-editor-panel').classList.add('hidden'); };
  $('ed-standard-text').addEventListener('input', updateEditorWordStats);
  $('ed-dua-text').addEventListener('input', updateEditorWordStats);
  $('ed-grade').addEventListener('change', updateEditorWordStats);

  $('ed-questions-container').addEventListener('click', (e) => {
    const addBtn = e.target.closest('[data-ed-add-q]');
    if (addBtn && ui.editingText) {
      const lvl = addBtn.getAttribute('data-ed-add-q');
      ui.editingText.questions[lvl].push({ id: `q_${lvl}_${Date.now()}`, question: '', answerKey: '' });
      renderEditorQuestions();
      return;
    }
    const remBtn = e.target.closest('[data-ed-rem-q]');
    if (remBtn && ui.editingText) {
      const lvl = remBtn.getAttribute('data-ed-rem-q');
      ui.editingText.questions[lvl].splice(Number(remBtn.getAttribute('data-ed-rem-idx')), 1);
      renderEditorQuestions();
    }
  });
  $('ed-questions-container').addEventListener('input', (e) => {
    const lvl = e.target.getAttribute('data-ed-q-lvl');
    const idx = e.target.getAttribute('data-ed-q-idx');
    const field = e.target.getAttribute('data-ed-q-field');
    if (lvl && idx !== null && field && ui.editingText?.questions?.[lvl]?.[Number(idx)]) {
      ui.editingText.questions[lvl][Number(idx)][field] = e.target.value;
    }
  });

  $('btn-ed-save').onclick = saveEditorTextToLibrary;
  $('btn-ed-send-fluidez').onclick = () => { const obj = readEditorToTextObject(); if (obj) sendTextToFluidez(obj); };
  $('btn-ed-send-comp').onclick = () => { const obj = readEditorToTextObject(); if (obj) sendTextToComprension(obj); };
  $('btn-ed-print').onclick = () => { const obj = readEditorToTextObject(); if (obj) openWorksheetModal(obj, 'standard'); };

  $('lib-search').addEventListener('input', renderLibrary);
  $('lib-filter-grade').addEventListener('change', renderLibrary);
  $('lib-filter-type').addEventListener('change', renderLibrary);
  $('library-list').addEventListener('click', (e) => {
    const f = e.target.closest('[data-lib-fluidez]');
    if (f) { const t = state.texts.find((x) => x.id === f.getAttribute('data-lib-fluidez')); if (t) sendTextToFluidez(t); return; }
    const c = e.target.closest('[data-lib-comp]');
    if (c) { const t = state.texts.find((x) => x.id === c.getAttribute('data-lib-comp')); if (t) sendTextToComprension(t); return; }
    const p = e.target.closest('[data-lib-print]');
    if (p) { const t = state.texts.find((x) => x.id === p.getAttribute('data-lib-print')); if (t) openWorksheetModal(t, 'standard'); return; }
    const ed = e.target.closest('[data-lib-edit]');
    if (ed) { const t = state.texts.find((x) => x.id === ed.getAttribute('data-lib-edit')); if (t) openTextInEditor(t, false); return; }
    const del = e.target.closest('[data-lib-del]');
    if (del) {
      const t = state.texts.find((x) => x.id === del.getAttribute('data-lib-del'));
      if (!t) return;
      ui.textToDelete = t;
      $('delete-text-msg').innerHTML = `¿Seguro que quieres eliminar el texto <b>${escapeHtml(t.title)}</b> de tu biblioteca?`;
      openModal('modal-delete-text');
    }
  });
  $('btn-confirm-delete-text').onclick = () => {
    if (!ui.textToDelete) return;
    state.texts = state.texts.filter((t) => t.id !== ui.textToDelete.id);
    if (ui.editingText && ui.editingText.id === ui.textToDelete.id) {
      ui.editingText = null;
      $('text-editor-panel').classList.add('hidden');
    }
    ui.textToDelete = null;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeModal('modal-delete-text');
    renderAll();
    showToast('Texto eliminado de la biblioteca.');
  };

  // Modal Ficha A4 B/N
  document.querySelectorAll('.ws-variant-btn').forEach((b) => {
    b.addEventListener('click', () => {
      ui.printVariant = b.getAttribute('data-ws-variant');
      renderWorksheetPreview();
    });
  });
  $('btn-ws-print-now').onclick = () => {
    if (!ui.printTextObj) return;
    $('print-worksheet-root').innerHTML = buildWorksheetHtml(ui.printTextObj, ui.printVariant);
    document.body.classList.add('printing-worksheet');
    const cleanup = () => document.body.classList.remove('printing-worksheet');
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
    setTimeout(cleanup, 1500);
  };

  // Historial events
  document.querySelectorAll('.hist-type-btn').forEach((b) => {
    b.addEventListener('click', () => {
      ui.histType = b.getAttribute('data-hist-type');
      renderHistoryView();
    });
  });
  $('hist-filter-grade').addEventListener('change', (e) => { ui.histGrade = e.target.value; renderHistoryView(); });
  $('hist-filter-group').addEventListener('change', (e) => { ui.histGroup = e.target.value; renderHistoryView(); });
  $('hist-filter-term').addEventListener('change', (e) => { ui.histTerm = e.target.value; renderHistoryView(); });
  $('hist-filter-student').addEventListener('change', (e) => { ui.histStudent = e.target.value; renderHistoryView(); });
  $('hist-search').addEventListener('input', (e) => { ui.histSearch = e.target.value; renderHistoryView(); });

  $('btn-hist-cutouts').onclick = openLecturaCutouts;
  $('btn-hist-csv').onclick = exportToCSV;
  $('btn-hist-json').onclick = exportBackupJson;
  $('btn-hist-reports').onclick = async () => {
    const txt = buildReportsSummaryText(ui.histStudent !== 'all' ? ui.histStudent : null);
    if (!txt) { showToast('No hay registros para copiar.', 'info'); return; }
    const ok = await copyToClipboard(txt);
    showToast(ok ? 'Resumen copiado (secciones Lectura y Comprensión).' : 'No se pudo copiar al portapapeles.', ok ? 'success' : 'error');
  };
  $('input-import-json').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || (!Array.isArray(parsed.evaluations) && !Array.isArray(parsed.texts))) {
          throw new Error('Formato de backup JSON no válido.');
        }
        const norm = normalizeLoadedState(parsed);
        state.activeGrade = norm.activeGrade;
        state.evaluations = norm.evaluations;
        state.texts = norm.texts;
        state.rubrics = norm.rubrics;
        state.ppmRanges = norm.ppmRanges;
        if (parsed.config && typeof parsed.config.darkMode === 'boolean') {
          state.config.darkMode = parsed.config.darkMode;
          applyTheme();
        }
        saveState({ touchUpdatedAt: true, syncCloud: false });
        renderAll();
        if (cloudSync.isConnected()) await cloudSync.pushNow();
        showToast('Backup JSON restaurado correctamente.');
      } catch (err) {
        showToast(`Error al importar JSON: ${err.message}`, 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  $('hist-list').addEventListener('click', async (e) => {
    const cp = e.target.closest('[data-copy-student-reports]');
    if (cp) {
      const code = cp.getAttribute('data-copy-student-reports');
      const txt = buildReportsSummaryText(code);
      const ok = await copyToClipboard(txt);
      showToast(ok ? `Resumen de ${code} copiado para Reports.` : 'No se pudo copiar.', ok ? 'success' : 'error');
      return;
    }
    const ed = e.target.closest('[data-edit-eval]');
    if (ed) { editEvaluation(ed.getAttribute('data-edit-eval')); return; }
    const dl = e.target.closest('[data-del-eval]');
    if (dl) {
      const ev = state.evaluations.find((x) => x.id === dl.getAttribute('data-del-eval'));
      if (!ev) return;
      ui.evalToDelete = ev;
      $('delete-eval-msg').innerHTML = `¿Seguro que quieres borrar el registro de <b>${escapeHtml(ev.studentCode)}</b> ("${escapeHtml(ev.textTitle)}")?`;
      openModal('modal-delete-eval');
    }
  });
  $('btn-confirm-delete-eval').onclick = () => {
    if (!ui.evalToDelete) return;
    const id = ui.evalToDelete.id;
    state.evaluations = state.evaluations.filter((e) => e.id !== id);
    if (ui.editingFluidezId === id) clearFluidezForm();
    if (ui.editingCompId === id) clearCompForm();
    ui.evalToDelete = null;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeModal('modal-delete-eval');
    renderAll();
    showToast('Registro eliminado.');
  };

  // Rúbricas y PPM editor
  document.querySelectorAll('.rubric-tab-btn').forEach((b) => {
    b.addEventListener('click', () => { ui.rubricTab = b.getAttribute('data-rubric-tab'); renderRubricasView(); });
  });
  document.querySelectorAll('.rubric-cycle-btn').forEach((b) => {
    b.addEventListener('click', () => { ui.rubricCycle = b.getAttribute('data-rubric-cycle'); renderRubricasView(); });
  });
  $('rubric-level-labels').addEventListener('input', (e) => {
    const idx = e.target.getAttribute('data-rub-lbl');
    if (idx === null || ui.rubricTab === 'ppm') return;
    const val = e.target.value;
    state.rubrics[ui.rubricCycle][ui.rubricTab].levelLabels[Number(idx)] = val;
    document.querySelectorAll(`[data-rub-hdr-lbl="${idx}"]`).forEach((span) => {
      span.textContent = `N${Number(idx) + 1} · ${val || `Nivel ${Number(idx) + 1}`}`;
    });
    scheduleRubricSave();
  });
  $('rubric-criteria-editor').addEventListener('input', (e) => {
    if (ui.rubricTab === 'ppm') return;
    const rubric = state.rubrics[ui.rubricCycle][ui.rubricTab];
    const cid = e.target.getAttribute('data-rub-crit');
    const field = e.target.getAttribute('data-rub-field');
    if (cid && field) {
      const c = rubric.criteria.find((x) => x.id === cid);
      if (c) {
        c[field] = field === 'weight' ? Number(e.target.value) : e.target.value;
        if (field === 'weight') {
          const sum = getTotalWeight(rubric);
          $('rubric-weight-badge').textContent = `Suma: ${sum}%`;
          $('btn-rubric-balance').classList.toggle('hidden', sum === 100);
        }
        scheduleRubricSave();
      }
      return;
    }
    const dcid = e.target.getAttribute('data-rub-desc');
    const dlvl = e.target.getAttribute('data-rub-lvl');
    if (dcid && dlvl !== null) {
      const c = rubric.criteria.find((x) => x.id === dcid);
      if (c) { c.levels[Number(dlvl)] = e.target.value; scheduleRubricSave(); }
    }
  });
  $('btn-rubric-balance').onclick = () => {
    const rubric = state.rubrics[ui.rubricCycle][ui.rubricTab];
    const sum = getTotalWeight(rubric);
    if (sum <= 0) {
      const base = Math.floor(100 / rubric.criteria.length);
      rubric.criteria.forEach((c, i) => { c.weight = i === 0 ? 100 - base * (rubric.criteria.length - 1) : base; });
    } else {
      let run = 0;
      rubric.criteria.forEach((c, i) => {
        if (i === rubric.criteria.length - 1) c.weight = Math.max(1, 100 - run);
        else { c.weight = Math.max(1, Math.round(((Number(c.weight) || 0) / sum) * 100)); run += c.weight; }
      });
    }
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderRubricasView();
    showToast('Pesos equilibrados al 100%.');
  };
  $('btn-rubric-reset').onclick = () => {
    state.rubrics[ui.rubricCycle][ui.rubricTab] = deepClone(DEFAULT_RUBRICS[ui.rubricCycle][ui.rubricTab]);
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderRubricasView();
    showToast('Rúbrica restablecida al modelo oficial del Decreto 61/2022.');
  };
  $('ppm-ranges-tbody').addEventListener('input', (e) => {
    const g = e.target.getAttribute('data-ppm-grade');
    const f = e.target.getAttribute('data-ppm-field');
    if (g && f && state.ppmRanges[g]) {
      state.ppmRanges[g][f] = f === 'note' ? e.target.value : Math.max(0, Number(e.target.value) || 0);
      scheduleRubricSave();
    }
  });
  $('btn-ppm-reset').onclick = () => {
    state.ppmRanges = deepClone(DEFAULT_PPM_RANGES);
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderRubricasView();
    showToast('Rangos orientativos restablecidos.');
  };

  // Modal AI Settings
  $('btn-open-ai-settings').onclick = () => { syncAiSettingsFields(); openModal('modal-ai-settings'); };
  $('btn-toggle-key-vis').onclick = () => {
    ui.showKeyText = !ui.showKeyText;
    $('cfg-api-key').type = ui.showKeyText ? 'text' : 'password';
    $('btn-toggle-key-vis').textContent = ui.showKeyText ? 'Ocultar' : 'Ver';
  };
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
  $('btn-clear-api-key').onclick = () => {
    state.privateAi.apiKey = '';
    userExplicitlyClearedAiKey = true;
    lastRemotePrivateAi = null;
    $('cfg-api-key').value = '';
    syncAiSettingsFields();
    updateSidebarApiButton();
    savePrivateAi({ syncCloud: false });
    if (cloudSync.isConnected()) cloudSync.pushNow();
    showToast('API Key eliminada.', 'info');
  };
  $('cfg-gemini-model').addEventListener('change', (e) => {
    state.privateAi.model = e.target.value.trim() || DEFAULT_AI_MODEL;
    if (state.privateAi.apiKey) lastRemotePrivateAi = { apiKey: state.privateAi.apiKey, model: state.privateAi.model };
    savePrivateAi({ syncCloud: true });
    updateSidebarApiButton();
    showToast(`Modelo Gemini seleccionado: ${state.privateAi.model}`, 'info');
  });
  $('btn-detect-models').onclick = detectAvailableGeminiModels;
  $('cfg-sync-ai-key').addEventListener('change', (e) => {
    state.config.syncAiKey = Boolean(e.target.checked);
    saveState({ touchUpdatedAt: false, syncCloud: false });
    if (cloudSync.isConnected()) cloudSync.pushNow();
  });
  $('btn-save-ai-settings').onclick = () => {
    state.privateAi.apiKey = ($('cfg-api-key').value || '').trim();
    state.privateAi.model = ($('cfg-gemini-model').value || '').trim() || DEFAULT_AI_MODEL;
    savePrivateAi({ syncCloud: true });
    updateSidebarApiButton();
    closeModal('modal-ai-settings');
    showToast('Configuración de Google AI Studio guardada.');
  };

  // Modal Cloud / Firebase
  $('btn-sync-status').onclick = () => { renderCloudModal(); openModal('modal-cloud'); };
  $('btn-save-firebase-config').onclick = () => {
    const raw = ($('firebase-config-input').value || '').trim();
    if (!raw) { showToast('Pega un JSON firebaseConfig válido.', 'error'); return; }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed.apiKey || !parsed.authDomain || !parsed.projectId) throw new Error('Faltan apiKey, authDomain o projectId.');
      state.config.firebaseConfig = parsed;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      showToast('Configuración Firebase guardada. Recarga para aplicar.', 'info');
    } catch (err) {
      showToast(`JSON inválido: ${err.message}`, 'error');
    }
  };
  $('btn-reset-firebase-config').onclick = () => {
    state.config.firebaseConfig = null;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    renderCloudModal();
    showToast('Se usará la configuración integrada.', 'info');
  };

  // Cierre genérico de modales
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });
  ['modal-ai-settings', 'modal-cloud', 'modal-print-worksheet', 'modal-delete-eval', 'modal-delete-text'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('click', (e) => { if (e.target === el) closeModal(id); });
  });
}

// ============================================================================
// SERVICE WORKER (AISLADO POR SLUG 'lectura')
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

  const reg = () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((r) => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') r.update().catch(() => {});
        });
      })
      .catch(() => {});
  };
  if (document.readyState === 'complete') reg();
  else window.addEventListener('load', reg);
}

// ============================================================================
// BOOTSTRAP
// ============================================================================
function init() {
  mountAppSwitcher({ currentSlug: SLUG });
  loadInitialData();
  populateGradeSelects();
  applyTheme();
  bindEvents();
  renderAll();
  refreshCoreData(null);
  syncAiSettingsFields();

  window.addEventListener('load', () => {
    if (ui.activeView === 'historial') renderHistoryCharts(getFilteredEvaluations('fluidez'), getFilteredEvaluations('comprension'));
  });

  if (cloudSync.getEffectiveConfig()) {
    cloudSync.ensureInitialized().catch(() => setSyncStatus('local', 'Modo local aislado'));
  }

  registerPWAUpdater();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
