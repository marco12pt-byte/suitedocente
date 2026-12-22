
import { createFirebaseSync, EMBEDDED_FIREBASE_CONFIG } from '../shared/firebase.js';
import { openCutoutModal } from '../shared/recortables.js';
import { mountAppSwitcher } from '../shared/app-switcher.js';
import { onThemeChange } from '../shared/theme.js';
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

function inferCycleFromCoreGroup(group) {
  const txt = `${(group && group.course) || ''} ${(group && group.name) || ''}`;
  if (/[12]\s*[º°.]?\s*(?:ep|primaria)|\by(?:ear)?\s*[23]\b/i.test(txt)) return 'ciclo1';
  if (/[34]\s*[º°.]?\s*(?:ep|primaria)|\by(?:ear)?\s*[45]\b/i.test(txt)) return 'ciclo2';
  if (/[56]\s*[º°.]?\s*(?:ep|primaria)|\by(?:ear)?\s*[67]\b/i.test(txt)) return 'ciclo3';
  return 'ciclo2';
}

function findMatchingCourseForCoreGroup(group) {
  const gName = String(group && group.name || '').trim().toLowerCase();
  const gLabel = String(group && group.label || '').trim().toLowerCase();
  const byExact = appState.courses.find(c => c.name.toLowerCase() === gName);
  if (byExact) return byExact;
  const byContains = appState.courses.find(c => {
    const cName = c.name.toLowerCase();
    return (gName && (cName.includes(gName) || gName.includes(cName))) ||
      (gLabel && new RegExp(`\\b${gLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(cName));
  });
  return byContains || null;
}

function refreshCoreData(uid = null) {
  return fetchCoreDataForApp({ uid })
    .then(data => {
      coreData = data;
      if (typeof renderStudentControls === 'function' && appState) {
        renderStudentControls();
      }
      const rosterModal = document.getElementById('modalStudents');
      if (rosterModal && rosterModal.classList.contains('open')) {
        renderRosterList();
      }
      return data;
    })
    .catch(() => coreData);
}

function populateNewCourseCoreGroups() {
  const sel = document.getElementById('newCourseCoreGroup');
  if (!sel) return;
  const groups = getActiveGroups(coreData || {});
  sel.innerHTML = '<option value="">No precargar (crear curso vacío)</option>' +
    groups.map(g => {
      const cnt = getStudentsByGroup(coreData, g.id, { includeInactive: false }).length;
      return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${cnt} códigos)</option>`;
    }).join('');
}

function openCuadernosCoreSync() {
  openCoreSyncPreviewModal({
    appTitle: 'Cuadernos',
    coreData,
    showCreateGroupOption: true,
    createGroupLabel: 'Crear nueva pestaña de curso si el grupo no coincide con ninguna existente',
    createGroupDefault: true,
    showAdaptOption: true,
    adaptOptionLabel: 'Marcar medidas de acceso (adaptedAccess) para códigos con apoyos en Alumnado único (sin pisar marcas manuales previas)',
    adaptOptionDefault: true,
    computePreview(selectedGroups, opts) {
      let newGroups = 0;
      let newCodes = 0;
      let adaptUpdates = 0;
      let keptExisting = 0;
      const lines = [];
      selectedGroups.forEach(g => {
        const coreStudents = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        const match = findMatchingCourseForCoreGroup(g);
        if (!match) {
          if (opts.createMissingGroups) {
            newGroups++;
            newCodes += coreStudents.length;
            lines.push(`Nuevo curso «${g.name}»: se precargarán ${coreStudents.length} códigos.`);
          } else {
            lines.push(`«${g.name}»: sin curso coincidente (omitido al desactivar creación).`);
          }
          return;
        }
        const existingMap = new Map(match.students.map(s => [s.name.replace(/\s*\(ejemplo\)\s*$/i, '').trim().toLowerCase(), s]));
        let gNew = 0;
        let gAdapt = 0;
        coreStudents.forEach(cs => {
          const st = existingMap.get(cs.code.toLowerCase());
          if (!st) {
            gNew++;
          } else {
            keptExisting++;
            if (opts.syncAdaptedAccess && cs.supportTags.length > 0 && st.adaptedAccessManual !== true && !st.adaptedAccess) {
              gAdapt++;
            }
          }
        });
        newCodes += gNew;
        adaptUpdates += gAdapt;
        lines.push(`«${match.name}»: +${gNew} código(s) nuevo(s)${gAdapt ? `, ${gAdapt} marca(s) de acceso sugerida(s)` : ''}.`);
      });
      if (!lines.length) lines.push('Sin cambios previstos.');
      return { lines, totalNewCodes: newCodes, totalNewGroups: newGroups };
    },
    onConfirm(selectedGroups, opts) {
      let createdCourses = 0;
      let addedCodes = 0;
      let updatedAdapt = 0;
      selectedGroups.forEach(g => {
        const coreStudents = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        let target = findMatchingCourseForCoreGroup(g);
        if (!target) {
          if (!opts.createMissingGroups) return;
          const cycle = inferCycleFromCoreGroup(g);
          const lvlCount = 4;
          target = {
            id: generateId('curso'),
            name: `${g.name} · Lengua`,
            cycle,
            subject: 'lengua',
            levelCount: lvlCount,
            criteria: getCycleCriteria(cycle, lvlCount, 'lengua'),
            students: []
          };
          appState.courses.push(target);
          createdCourses++;
        }
        const existingByKey = new Map(target.students.map(s => [s.name.replace(/\s*\(ejemplo\)\s*$/i, '').trim().toLowerCase(), s]));
        coreStudents.forEach(cs => {
          const key = cs.code.toLowerCase();
          const hasSupport = Array.isArray(cs.supportTags) && cs.supportTags.length > 0;
          const existing = existingByKey.get(key);
          if (!existing) {
            const createdSt = {
              id: generateId('st'),
              name: cs.code,
              scores: {},
              obs: '',
              adaptedAccess: Boolean(opts.syncAdaptedAccess && hasSupport),
              adaptedAccessManual: false,
              updatedAt: null
            };
            target.students.push(createdSt);
            existingByKey.set(key, createdSt);
            addedCodes++;
          } else if (opts.syncAdaptedAccess && hasSupport && existing.adaptedAccessManual !== true && !existing.adaptedAccess) {
            existing.adaptedAccess = true;
            updatedAdapt++;
          }
        });
      });
      persistState();
      renderAll();
      const rosterModal = document.getElementById('modalStudents');
      if (rosterModal && rosterModal.classList.contains('open')) renderRosterList();
      showToast(
        `Sincronizado: +${addedCodes} código(s)` +
        (createdCourses ? `, +${createdCourses} curso(s)` : '') +
        (updatedAdapt ? `, ${updatedAdapt} marca(s) de acceso` : '') + '.',
        'success'
      );
    }
  });
}

// =====================================================================
// 1. CONSTANTES DE AISLAMIENTO, ESQUEMA, ESCALAS Y CONFIGURACIÓN FIREBASE
// =====================================================================
const SLUG = 'cuadernos';
const STORAGE_KEYS = {
  data: `${SLUG}_datos`,
  config: `${SLUG}_config`,
  corruptBackup: `${SLUG}_corrupto_backup`
};
const LEGACY_KEYS = [
  'rubricas_cuadernos_lomloe_v1',
  'rubricas_cuadernos_data',
  'rubricas_cuadernos_state',
  'rubricas_data',
  'rubricas_lomloe_state'
];
const CURRENT_SCHEMA_VERSION = 4;
const DEFAULT_AI_MODEL = 'gemini-3.8-flash';
const AI_TIMEOUT_MS = 60000;

// Escalas claras (N2 = Necesita apoyo / 4 pts, coherente con IN < 5 del Art. 22.2)
const LEVEL_SCALES = {
  4: {
    points: { 1: 1, 2: 4, 3: 7, 4: 10 },
    labels: { 1: 'En inicio', 2: 'Necesita apoyo', 3: 'Adecuado', 4: 'Excelente' }
  },
  5: {
    points: { 1: 2, 2: 4, 3: 6, 4: 8, 5: 10 },
    labels: { 1: 'En inicio', 2: 'Necesita apoyo', 3: 'Adecuado', 4: 'Avanzado', 5: 'Excelente' }
  }
};

function getCourseLevelCount(course) {
  return course && Number(course.levelCount) === 5 ? 5 : 4;
}

function getCourseSubject(course) {
  return course && course.subject === 'sociales' ? 'sociales' : 'lengua';
}

function getCourseScale(course) {
  return LEVEL_SCALES[getCourseLevelCount(course)];
}

function getLevelColorClass(lvl, levelCount) {
  if (levelCount === 4 && lvl === 4) return 'selected-5';
  return `selected-${lvl}`;
}

// =====================================================================
// 2. PLANTILLAS LOMLOE (DECRETO 61/2022, BOCM 169 — COMUNIDAD DE MADRID)
//    Pesos exactos: 20% + 15% + 25% + 25% + 15% = 100%
// =====================================================================
function adaptLevelsLength(levels, targetCount, fallbackLevels) {
  const clean = Array.isArray(levels) ? levels.map(x => String(x || '').trim()) : [];
  if (clean.length === targetCount) {
    return clean.map((l, i) => l || (fallbackLevels[i] || ''));
  }
  if (targetCount === 5 && clean.length === 4) {
    return [
      clean[0] || fallbackLevels[0] || '',
      clean[1] || fallbackLevels[1] || '',
      clean[2] || fallbackLevels[2] || '',
      fallbackLevels[3] || 'Supera de forma constante el nivel adecuado, con gran precisión y autonomía creciente.',
      clean[3] || fallbackLevels[4] || ''
    ];
  }
  if (targetCount === 4 && clean.length >= 5) {
    return [
      clean[0] || fallbackLevels[0] || '',
      clean[1] || fallbackLevels[1] || '',
      clean[2] || fallbackLevels[2] || '',
      clean[4] || clean[3] || fallbackLevels[3] || ''
    ];
  }
  const out = [];
  for (let i = 0; i < targetCount; i++) {
    out.push(clean[i] || fallbackLevels[i] || '');
  }
  return out;
}

function getCycleCriteria(cycle, levelCount = 4, subject = 'lengua') {
  const target = Number(levelCount) === 5 ? 5 : 4;
  const safeCycle = ['ciclo1', 'ciclo2', 'ciclo3'].includes(cycle) ? cycle : 'ciclo1';
  const safeSubject = subject === 'sociales' ? 'sociales' : 'lengua';

  if (safeSubject === 'sociales') {
    const socBase4 = {
      ciclo1: [
        {
          id: 'c1',
          title: 'Organización, protocolo (Fecha → OA → actividad) y aprovechamiento del espacio',
          ce: 'CE 1 (1.1) · Art. 5.b / CPSAA5',
          weight: 20,
          levels: [
            'Rara vez anota la fecha y el OA antes de la actividad incluso con guía. Deja grandes espacios en blanco o cambia de página sin terminar la anterior.',
            'Anota fecha u OA de manera inconstante con apoyo frecuente. A menudo deja huecos amplios o pasa de hoja sin aprovechar el espacio disponible.',
            'Sigue habitualmente la secuencia Fecha → OA → actividad con las pautas del aula y aprovecha casi siempre el espacio al cambiar de día.',
            'Aplica con autonomía creciente y constancia el protocolo Fecha → OA → actividad siguiendo las pautas del aula y aprovechando el espacio sin huecos innecesarios.'
          ]
        },
        {
          id: 'c2',
          title: 'Legibilidad, limpieza y presentación de mapas, dibujos y fichas',
          ce: 'CE 1 (1.1) · Art. 19.4',
          weight: 15,
          levels: [
            'Producciones difícilmente legibles o muy descuidadas (tachones frecuentes, fichas sin pegar o desordenadas), dificultando revisar el trabajo.',
            'Legibilidad y orden irregulares en textos, dibujos o fichas pegadas; requiere recordatorios frecuentes para mantener el cuaderno cuidado.',
            'Escritura legible y cuaderno limpio acorde a sus posibilidades individuales, con fichas bien colocadas y esquemas claros.',
            'Presentación muy cuidada, limpia y legible acorde a sus posibilidades individuales; dibujos, fichas y esquemas ordenados y fáciles de consultar.'
          ]
        },
        {
          id: 'c3',
          title: 'Realización y completitud de las actividades del OA',
          ce: 'CE 1 (1.1) · CE 1 (1.2)',
          weight: 25,
          levels: [
            'Deja la mayoría de las tareas de Ciencias Sociales sin hacer o muy incompletas, sin ajustarse al OA trabajado.',
            'Realiza parte de las actividades, pero deja apartados a medias o sin responder del todo a las consignas guiadas del OA.',
            'Completa la mayoría de las tareas propuestas siguiendo adecuadamente las instrucciones y el OA de cada sesión.',
            'Completa todas las actividades propuestas con rigor y total ajuste al OA trabajado en clase.'
          ]
        },
        {
          id: 'c4',
          title: 'Comprensión del entorno, nociones temporales y vocabulario básico',
          ce: 'CE 1 (1.2) · CE 3 (3.1)',
          weight: 25,
          levels: [
            'Dificultad importante para identificar elementos del entorno cercano, ordenar secuencias temporales básicas o usar vocabulario del tema.',
            'Reconoce algunos contenidos básicos del entorno y del tiempo, pero comete errores frecuentes en conceptos o vocabulario trabajado.',
            'Aplica correctamente las nociones básicas de entorno, paisaje, normas de convivencia y orden temporal, empleando vocabulario del 1.º ciclo.',
            'Muestra comprensión muy clara del entorno madrileño/cercano y las secuencias temporales, usando con precisión el vocabulario trabajado.'
          ]
        },
        {
          id: 'c5',
          title: 'Revisión, autocorrección guiada y seguimiento del feedback',
          ce: 'CE 1 (1.1) · CPSAA5',
          weight: 15,
          levels: [
            'No corrige sus actividades ni incorpora las indicaciones docentes tras la puesta en común.',
            'Realiza correcciones solo con recuerdo individual constante, dejando varias tareas sin revisar.',
            'Revisa y corrige habitualmente sus actividades de manera acompañada siguiendo la corrección de clase y las anotaciones docentes.',
            'Revisa con interés de manera acompañada, aplica con claridad las correcciones y muestra mejora visible en sesiones posteriores.'
          ]
        }
      ],
      ciclo2: [
        {
          id: 'c1',
          title: 'Organización, protocolo (Fecha → OA → actividad) y aprovechamiento del espacio',
          ce: 'CE 1 (1.1) · Art. 5.b / CPSAA5',
          weight: 20,
          levels: [
            'No sigue el orden Fecha → OA → actividad y desorganiza sesiones. Deja amplios huecos o pasa de página sin motivo al cambiar de día.',
            'Anota fecha y OA de manera irregular; a menudo desperdicia espacio o cambia de página dejando grandes zonas en blanco.',
            'Mantiene de forma constante la secuencia Fecha → OA → actividad y aprovecha bien el papel al separar sesiones.',
            'Organización ejemplar: aplica siempre Fecha → OA → actividad, diferencia títulos/esquemas y aprovecha el espacio de forma racional.'
          ]
        },
        {
          id: 'c2',
          title: 'Legibilidad, limpieza y presentación de mapas, esquemas y resúmenes',
          ce: 'CE 1 (1.1) · Art. 19.4',
          weight: 15,
          levels: [
            'Cuaderno desordenado, escritura difícilmente legible y mapas o esquemas descuidados con numerosos tachones.',
            'Presentación irregular en limpieza, márgenes o colocación de mapas y fichas.',
            'Cuaderno limpio y legible acorde a sus posibilidades individuales, con mapas, esquemas y respuestas bien diferenciados.',
            'Presentación impecable y ordenada acorde a sus posibilidades individuales, con mapas, esquemas y códigos visuales muy claros.'
          ]
        },
        {
          id: 'c3',
          title: 'Realización y completitud de las actividades del OA',
          ce: 'CE 1 (1.1) · CE 1 (1.2)',
          weight: 25,
          levels: [
            'Faltan numerosas tareas o están muy incompletas respecto al OA de cada sesión.',
            'Completa parcialmente las tareas; varios ejercicios quedan a medias o poco ajustados a la consigna.',
            'Completa casi todas las actividades propuestas con rigor y ajuste a los objetivos de aprendizaje.',
            'Todas las actividades están completas, bien desarrolladas y alineadas con precisión al OA de cada sesión.'
          ]
        },
        {
          id: 'c4',
          title: 'Rigor geográfico e histórico, ejes cronológicos y vocabulario específico',
          ce: 'CE 1 (1.2) · CE 3 (3.1)',
          weight: 25,
          levels: [
            'Errores reiterados en conceptos de geografía de España, cronología (Prehistoria–Edad Antigua) o vocabulario específico.',
            'Aplica parcialmente los contenidos y términos del tema, con fallos frecuentes en mapas, siglos o relaciones causa-efecto.',
            'Aplica correctamente los conceptos de geografía, historia y cronología del 2.º ciclo, usando vocabulario específico adecuado.',
            'Dominio sobresaliente de mapas, cronología, relaciones de causalidad y vocabulario específico propio del 2.º ciclo.'
          ]
        },
        {
          id: 'c5',
          title: 'Revisión, autocorrección y seguimiento del feedback',
          ce: 'CE 1 (1.1) · CPSAA5',
          weight: 15,
          levels: [
            'No realiza correcciones ni atiende las observaciones del docente en sesiones posteriores.',
            'Corrige de manera puntual o superficial, repitiendo errores ya señalados.',
            'Corrige adecuadamente sus fallos tras la puesta en común y aprovecha el feedback para mejorar su trabajo.',
            'Revisa con autonomía creciente, corrige con rigor y traslada las mejoras a nuevas actividades del cuaderno.'
          ]
        }
      ],
      ciclo3: [
        {
          id: 'c1',
          title: 'Organización, protocolo (Fecha → OA → actividad) y aprovechamiento del espacio',
          ce: 'CE 1 (1.1) · Art. 5.b / CPSAA5',
          weight: 20,
          levels: [
            'Incumple con frecuencia la secuencia Fecha → OA → actividad y desperdicia espacio con grandes huecos o cambios de página injustificados.',
            'Anota fecha y OA de forma inconstante o desordenada; en varias sesiones deja amplios espacios vacíos sin necesidad.',
            'Cumple casi siempre el protocolo Fecha → OA → actividad, estructura con claridad las sesiones y aprovecha bien el espacio.',
            'Organización sobresaliente: aplica sistemáticamente Fecha → OA → actividad, jerarquiza apartados/esquemas y aprovecha el papel con criterio.'
          ]
        },
        {
          id: 'c2',
          title: 'Legibilidad, limpieza y presentación de mapas, ejes y esquemas',
          ce: 'CE 1 (1.1) · Art. 19.4',
          weight: 15,
          levels: [
            'Escritura difícilmente legible, tachones continuos y falta de cuidado en mapas, tablas o esquemas.',
            'Presentación irregular: alterna páginas ordenadas con otras descuidadas o con mapas/esquemas poco claros.',
            'Cuaderno limpio y legible acorde a sus posibilidades individuales, con márgenes cuidados y buena diferenciación visual.',
            'Presentación madura e impecable acorde a sus posibilidades individuales, con mapas, ejes cronológicos y esquemas claros y útiles para estudiar.'
          ]
        },
        {
          id: 'c3',
          title: 'Realización, completitud y fundamentación de las actividades del OA',
          ce: 'CE 1 (1.1) · CE 1 (1.2)',
          weight: 25,
          levels: [
            'Presenta lagunas importantes de trabajo; numerosas tareas sin hacer o respuestas insuficientes respecto al OA.',
            'Realiza gran parte de las actividades, pero con respuestas breves, incompletas o poco razonadas.',
            'Completa con constancia las tareas propuestas respondiendo de forma razonada y ajustada a cada OA.',
            'Todas las actividades están completas, bien fundamentadas y reflejan comprensión profunda de cada OA.'
          ]
        },
        {
          id: 'c4',
          title: 'Rigor histórico-geográfico, causalidad y vocabulario específico',
          ce: 'CE 1 (1.2) · CE 3 (3.1)',
          weight: 25,
          levels: [
            'Errores frecuentes en contenidos de geografía de España/Europa o en relaciones cronológicas y causales (Edad Media–Actualidad).',
            'Aplica parte de los contenidos y conceptos, pero con imprecisiones frecuentes en mapas, fechas o vocabulario específico.',
            'Muestra buen dominio de contenidos geográficos, cronología, causalidad y vocabulario específico del 3.º ciclo.',
            'Rigor sobresaliente al analizar relaciones de causalidad, simultaneidad y sucesión, con manejo preciso de mapas y vocabulario histórico-geográfico.'
          ]
        },
        {
          id: 'c5',
          title: 'Revisión, autocorrección y seguimiento del feedback',
          ce: 'CE 1 (1.1) · CPSAA5',
          weight: 15,
          levels: [
            'Ignora las correcciones y anotaciones docentes; no revisa ni mejora sus respuestas.',
            'Realiza correcciones aisladas o incompletas sin evidenciar seguimiento del feedback.',
            'Corrige con regularidad errores conceptuales y formales integrando las recomendaciones del profesorado.',
            'Demuestra autonomía metacognitiva: revisa sus esquemas y respuestas, aplica correcciones precisas y muestra progreso sostenido.'
          ]
        }
      ]
    };

    const base4 = socBase4[safeCycle];
    if (target === 4) return base4;
    const advSoc = [
      'Aplica casi siempre con constancia el protocolo Fecha → OA → actividad y aprovecha muy bien las páginas con mínimo margen de mejora.',
      'Cuaderno muy legible, limpio y bien estructurado acorde a sus posibilidades individuales, con esquemas y mapas muy claros.',
      'Completa prácticamente todas las actividades con buen desarrollo y comprensión sólida del OA.',
      'Alta precisión en conceptos geográficos/históricos, cronología y vocabulario específico del ciclo, con mínimos fallos.',
      'Revisa con interés y corrige casi todos sus errores de forma clara, trasladando el feedback a nuevas tareas.'
    ];
    return base4.map((c, idx) => ({
      ...c,
      levels: [c.levels[0], c.levels[1], c.levels[2], advSoc[idx], c.levels[3]]
    }));
  }

  // LENGUA CASTELLANA Y LITERATURA (Anexo II, Decreto 61/2022, BOCM 169)
  const n4Advanced = {
    ciclo1: [
      'Aplica casi siempre el protocolo Fecha → OA → actividad siguiendo las pautas del aula y aprovecha muy bien el espacio al cambiar de día.',
      'Escritura clara, legible y bien colocada sobre la pauta acorde a sus posibilidades individuales, con gran limpieza y mínimos retoques.',
      'Realiza prácticamente todas las tareas propuestas con precisión y clara comprensión del OA de cada sesión.',
      'Aplica muy bien la ortografía natural trabajada, la separación de palabras y el uso de mayúscula inicial y punto final, con errores muy puntuales.',
      'Revisa con interés de manera acompañada y corrige casi todos sus fallos de forma limpia siguiendo las indicaciones docentes.'
    ],
    ciclo2: [
      'Anota con regularidad Fecha → OA → actividad, diferencia apartados con orden y aprovecha muy bien las páginas al cambiar de sesión.',
      'Escritura muy legible y constante acorde a sus posibilidades individuales, márgenes cuidados, buen uso de subrayados y notable limpieza.',
      'Completa todas o casi todas las tareas con buen desarrollo, siguiendo con rigor las consignas del OA.',
      'Buen dominio de la ortografía reglada básica, concordancia y signos de puntuación del 2.º ciclo, con redacción clara y coherente.',
      'Revisa y corrige con autonomía creciente sus errores, incorporando casi siempre el feedback en actividades posteriores.'
    ],
    ciclo3: [
      'Mantiene sistemáticamente la secuencia Fecha → OA → actividad, organiza bien títulos y apartados y aprovecha el espacio con criterio.',
      'Presentación muy cuidada y legible acorde a sus posibilidades individuales, con márgenes precisos y limpieza notable en todo el cuaderno.',
      'Completa con rigor y buena fundamentación las tareas propuestas, demostrando sólida comprensión de cada OA.',
      'Alta corrección ortográfica, acentuación y puntuación precisas, con buena cohesión y vocabulario adecuado al 3.º ciclo.',
      'Revisa con autonomía sus producciones, aplica las correcciones con claridad y muestra mejora continua tras el feedback.'
    ]
  };

  let base4;
  if (safeCycle === 'ciclo1') {
    base4 = [
      {
        id: 'c1',
        title: 'Organización, protocolo (Fecha → OA → actividad) y aprovechamiento del espacio',
        ce: 'CE 5 (5.1) · Art. 5.b / CPSAA5',
        weight: 20,
        levels: [
          'Rara vez escribe la fecha y el OA antes de la actividad incluso con guía. Deja grandes espacios en blanco o pasa de página innecesariamente al cambiar de día.',
          'Escribe la fecha o el OA de forma inconstante y necesita apoyo frecuente. En varias ocasiones deja huecos amplios o cambia de hoja sin terminar la página anterior.',
          'Sigue habitualmente la secuencia Fecha → OA → actividad con las pautas del aula y aprovecha casi siempre el espacio disponible al cambiar de día.',
          'Aplica con autonomía creciente y constancia el protocolo Fecha → OA → actividad siguiendo las pautas del aula, respetando el orden diario y aprovechando bien el espacio sin huecos innecesarios.'
        ]
      },
      {
        id: 'c2',
        title: 'Legibilidad, limpieza y cuidado de la presentación',
        ce: 'CE 5 (5.1) · Bloque B',
        weight: 15,
        levels: [
          'Trazo difícilmente legible sin respetar linealidad ni pauta, con abundantes tachones, borrones o páginas deterioradas que impiden leer lo escrito.',
          'Escritura parcialmente legible con irregularidades frecuentes en pauta y márgenes; presenta tachones habituales y presentación poco cuidada.',
          'Escritura legible acorde a su desarrollo y posibilidades individuales, respetando generalmente pauta y márgenes; cuaderno limpio con escasos borrones.',
          'Escritura clara, legible y cuidada sobre la pauta acorde a sus posibilidades individuales, respetando márgenes, limpieza y buen cuidado del cuaderno.'
        ]
      },
      {
        id: 'c3',
        title: 'Realización y completitud de las actividades del OA',
        ce: 'CE 4 (4.1) · CE 5 (5.1)',
        weight: 25,
        levels: [
          'Deja la mayoría de las actividades sin hacer o muy incompletas, sin ajustarse al OA trabajado en clase.',
          'Realiza parte de las actividades, pero deja ejercicios a medias o responde sin seguir del todo las consignas del OA.',
          'Completa la mayoría de las tareas propuestas siguiendo adecuadamente las instrucciones y el OA de cada sesión.',
          'Realiza todas las actividades propuestas de forma completa, precisa y totalmente alineada con el OA del día.'
        ]
      },
      {
        id: 'c4',
        title: 'Ortografía natural, segmentación y expresión escrita inicial',
        ce: 'CE 5 (5.1) · CE 9 (9.1)',
        weight: 25,
        levels: [
          'Errores frecuentes en correspondencia fonema-grafía (ortografía natural), omisiones de letras, unión/fragmentación de palabras y ausencia de mayúsculas o punto final.',
          'Escribe frases comprensibles con fallos recurrentes en segmentación, grupos básicos trabajados o uso de mayúscula inicial y punto final.',
          'Separa correctamente las palabras, aplica habitualmente la ortografía natural trabajada (/k/, /z/, /g/, /r/, bl/br, mb/nv), usa mayúscula inicial y punto final y redacta oraciones claras.',
          'Expresión escrita muy clara y coherente para 1.º ciclo, con correcta separación de palabras, dominio de la ortografía natural trabajada y uso sistemático de mayúsculas y punto final.'
        ]
      },
      {
        id: 'c5',
        title: 'Revisión, autocorrección guiada y seguimiento del feedback',
        ce: 'CE 5 (5.1) · CE 9 (9.2)',
        weight: 15,
        levels: [
          'No corrige sus errores ni atiende las indicaciones del docente tras la revisión en clase.',
          'Corrige algunos errores solo cuando se le recuerda individualmente, dejando correcciones incompletas.',
          'Revisa y corrige habitualmente sus textos de manera acompañada siguiendo la corrección colectiva y las anotaciones docentes.',
          'Revisa con interés de manera acompañada, aplica las correcciones de forma limpia y demuestra mejora visible gracias al feedback recibido.'
        ]
      }
    ];
  } else if (safeCycle === 'ciclo2') {
    base4 = [
      {
        id: 'c1',
        title: 'Organización, protocolo (Fecha → OA → actividad) y aprovechamiento del espacio',
        ce: 'CE 5 (5.1) · Art. 5.b / CPSAA5',
        weight: 20,
        levels: [
          'No respeta el orden Fecha → OA → actividad y desorganiza sesiones. Deja amplios huecos en blanco o cambia de página sin necesidad al iniciar un nuevo día.',
          'Incluye fecha y OA de manera irregular. A menudo desperdicia parte de la hoja o salta de página al cambiar de día dejando demasiado espacio en blanco.',
          'Mantiene de forma constante la estructura Fecha → OA → actividad y aprovecha bien el papel al cambiar de día, separando sesiones con orden.',
          'Estructura ejemplar: siempre anota Fecha → OA → actividad, diferencia títulos/enunciados y aprovecha el espacio de forma racional sin huecos ni saltos de página innecesarios.'
        ]
      },
      {
        id: 'c2',
        title: 'Legibilidad, limpieza y cuidado de la presentación',
        ce: 'CE 5 (5.1) · Bloque B',
        weight: 15,
        levels: [
          'Escritura poco legible, desordenada y sin márgenes. Numerosos tachones y falta general de cuidado del cuaderno.',
          'Presentación irregular con algunos borrones o falta de alineación en márgenes y subrayados.',
          'Letra legible y ordenada acorde a sus posibilidades individuales, márgenes respetados y limpieza general muy adecuada.',
          'Presentación muy clara, limpia y cuidada acorde a sus posibilidades individuales, con buen uso de márgenes, subrayado y conservación del cuaderno.'
        ]
      },
      {
        id: 'c3',
        title: 'Realización y completitud de las actividades del OA',
        ce: 'CE 4 (4.1) · CE 5 (5.1)',
        weight: 25,
        levels: [
          'Faltan numerosas tareas o están muy incompletas, sin responder a lo pedido en el OA.',
          'Completa parcialmente las actividades; en varios ejercicios faltan apartados o no se ajustan bien a la consigna.',
          'Completa casi todas las tareas propuestas con rigor y de acuerdo con los objetivos de aprendizaje.',
          'Todas las actividades están completas, bien desarrolladas y responden con total precisión al OA de cada sesión.'
        ]
      },
      {
        id: 'c4',
        title: 'Ortografía reglada básica, gramática y expresión escrita',
        ce: 'CE 5 (5.1) · CE 9 (9.1)',
        weight: 25,
        levels: [
          'Errores reiterados en reglas ortográficas trabajadas (b/v, g/j, h, c/z/qu), concordancia y puntuación básica; redacción confusa o muy escueta.',
          'Aplica parcialmente las normas de ortografía y puntuación vistas en clase; textos comprensibles pero con fallos repetidos.',
          'Aplica habitualmente las reglas ortográficas del 2.º ciclo, signos de puntuación y concordancia, redactando respuestas claras y ordenadas.',
          'Dominio sobresaliente de la ortografía trabajada en 2.º ciclo, signos de puntuación, concordancia y riqueza expresiva acorde al nivel.'
        ]
      },
      {
        id: 'c5',
        title: 'Revisión, autocorrección y seguimiento del feedback',
        ce: 'CE 5 (5.1) · CE 9 (9.2)',
        weight: 15,
        levels: [
          'No realiza autocorrecciones ni incorpora las sugerencias del docente en sesiones posteriores.',
          'Corrige de manera puntual y superficial, repitiendo con frecuencia errores ya señalados.',
          'Corrige adecuadamente sus fallos tras la revisión y tiene en cuenta el feedback para mejorar su cuaderno.',
          'Revisa de forma autónoma antes y después de la puesta en común, corrige con claridad y traslada las mejoras a nuevas tareas.'
        ]
      }
    ];
  } else {
    base4 = [
      {
        id: 'c1',
        title: 'Organización, protocolo (Fecha → OA → actividad) y aprovechamiento del espacio',
        ce: 'CE 5 (5.1) · Art. 5.b / CPSAA5',
        weight: 20,
        levels: [
          'Incumple con frecuencia la secuencia Fecha → OA → actividad. Desperdicia espacio dejando grandes huecos en blanco o cambiando de página injustificadamente al cambiar de día.',
          'Anota fecha y OA de manera inconstante o desordenada. En varias sesiones cambia de página demasiado pronto dejando amplios espacios vacíos.',
          'Cumple casi siempre el protocolo Fecha → OA → actividad, estructura con claridad cada sesión y aprovecha bien el espacio al pasar de un día a otro.',
          'Excelente organización: aplica sistemáticamente Fecha → OA → actividad, jerarquiza títulos/apartados y aprovecha el espacio con criterio sin huecos ni cambios de página innecesarios.'
        ]
      },
      {
        id: 'c2',
        title: 'Legibilidad, limpieza y cuidado de la presentación',
        ce: 'CE 5 (5.1) · Bloque B',
        weight: 15,
        levels: [
          'Escritura difícil de leer, falta de márgenes, tachones continuos y aspecto descuidado que dificulta el seguimiento del cuaderno.',
          'Presentación irregular: alterna páginas ordenadas con otras descuidadas, tachones visibles o márgenes desiguales.',
          'Cuaderno limpio y escritura legible acorde a sus posibilidades individuales, con márgenes cuidados y buena diferenciación entre enunciados y respuestas.',
          'Presentación impecable y madura acorde a sus posibilidades individuales: escritura cuidada, limpieza ejemplar, márgenes precisos y recursos visuales claros.'
        ]
      },
      {
        id: 'c3',
        title: 'Realización y completitud de las actividades del OA',
        ce: 'CE 4 (4.1) · CE 5 (5.1)',
        weight: 25,
        levels: [
          'Presenta lagunas importantes de trabajo; muchas tareas sin hacer o respuestas insuficientes que no alcanzan el OA.',
          'Realiza gran parte de las actividades, aunque con respuestas breves, incompletas o poco elaboradas respecto al OA.',
          'Completa con constancia las tareas propuestas, respondiendo de forma razonada y ajustada a cada OA.',
          'Todas las actividades están completas, bien fundamentadas y reflejan comprensión profunda y rigor en cada OA.'
        ]
      },
      {
        id: 'c4',
        title: 'Ortografía reglada, acentuación, cohesión y expresión escrita',
        ce: 'CE 5 (5.1) · CE 9 (9.1)',
        weight: 25,
        levels: [
          'Faltas frecuentes de ortografía, acentuación y puntuación que dificultan la lectura; textos poco cohesionados y vocabulario muy limitado.',
          'Aplica algunas normas ortográficas y de acentuación, pero persisten errores básicos y construcciones sintácticas mejorables.',
          'Buen uso de las reglas de ortografía, acentuación y puntuación del 3.º ciclo, con párrafos claros, conectores adecuados y vocabulario preciso.',
          'Excelente corrección ortográfica, acentuación y sintaxis, puntuación precisa, cohesión fluida y vocabulario variado y rico.'
        ]
      },
      {
        id: 'c5',
        title: 'Revisión, autocorrección y seguimiento del feedback',
        ce: 'CE 5 (5.1) · CE 9 (9.2)',
        weight: 15,
        levels: [
          'Ignora las correcciones y anotaciones docentes; no modifica ni revisa sus producciones escritas.',
          'Realiza correcciones aisladas o incompletas, sin evidenciar seguimiento del feedback en tareas posteriores.',
          'Corrige con regularidad sus errores ortográficos y de contenido, integrando las recomendaciones del profesorado.',
          'Demuestra autonomía metacognitiva: revisa sus textos, ejecuta correcciones precisas y evidencia progreso sostenido a partir del feedback.'
        ]
      }
    ];
  }

  if (target === 4) return base4;
  const advList = n4Advanced[safeCycle] || n4Advanced.ciclo3;
  return base4.map((c, idx) => ({
    ...c,
    levels: [c.levels[0], c.levels[1], c.levels[2], advList[idx] || advList[0], c.levels[3]]
  }));
}

function generateId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function createDefaultState() {
  const y2Id = 'curso_year2_default';
  const y6Id = 'curso_year6_default';
  const y7Id = 'curso_year7_default';
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    activeCourseId: y2Id,
    updatedAt: new Date().toISOString(),
    courses: [
      {
        id: y2Id,
        name: 'Year 2 (1.º Primaria) · Lengua',
        cycle: 'ciclo1',
        subject: 'lengua',
        levelCount: 4,
        criteria: getCycleCriteria('ciclo1', 4, 'lengua'),
        students: [
          { id: 'st_y2_1', name: 'Y2-01 (Ejemplo)', scores: {}, obs: '', adaptedAccess: false, updatedAt: null },
          { id: 'st_y2_2', name: 'Y2-02 (Ejemplo)', scores: {}, obs: '', adaptedAccess: false, updatedAt: null }
        ]
      },
      {
        id: y6Id,
        name: 'Year 6 (5.º Primaria) · Lengua',
        cycle: 'ciclo3',
        subject: 'lengua',
        levelCount: 4,
        criteria: getCycleCriteria('ciclo3', 4, 'lengua'),
        students: [
          { id: 'st_y6_1', name: 'Y6-01 (Ejemplo)', scores: {}, obs: '', adaptedAccess: false, updatedAt: null },
          { id: 'st_y6_2', name: 'Y6-02 (Ejemplo)', scores: {}, obs: '', adaptedAccess: false, updatedAt: null }
        ]
      },
      {
        id: y7Id,
        name: 'Year 7 (6.º Primaria) · Lengua',
        cycle: 'ciclo3',
        subject: 'lengua',
        levelCount: 4,
        criteria: getCycleCriteria('ciclo3', 4, 'lengua'),
        students: [
          { id: 'st_y7_1', name: 'Y7-01 (Ejemplo)', scores: {}, obs: '', adaptedAccess: false, updatedAt: null },
          { id: 'st_y7_2', name: 'Y7-02 (Ejemplo)', scores: {}, obs: '', adaptedAccess: false, updatedAt: null }
        ]
      }
    ]
  };
}

// =====================================================================
// 3. MIGRACIÓN IDEMPOTENTE DE DATOS Y CARGA SEGURA CON RESPALDO
// =====================================================================
function sanitizeCriteria(criteria, fallbackCycle, levelCount = 4, subject = 'lengua') {
  const target = Number(levelCount) === 5 ? 5 : 4;
  const defaults = getCycleCriteria(fallbackCycle || 'ciclo1', target, subject);
  if (!Array.isArray(criteria) || criteria.length === 0) return defaults;
  return criteria.map((c, idx) => {
    const def = defaults[idx] || defaults[0];
    const lvls = adaptLevelsLength(c && c.levels, target, def.levels);
    const weightNum = Number(c && c.weight);
    return {
      id: (c && typeof c.id === 'string' && c.id.trim()) ? c.id.trim() : `c${idx + 1}`,
      title: (c && typeof c.title === 'string' && c.title.trim()) ? c.title.trim() : def.title,
      ce: (c && typeof c.ce === 'string' && c.ce.trim()) ? c.ce.trim() : def.ce,
      weight: Number.isFinite(weightNum) && weightNum >= 0 ? weightNum : def.weight,
      levels: lvls
    };
  });
}

function sanitizeStudent(st, idx, levelCount = 4) {
  const maxLvl = Number(levelCount) === 5 ? 5 : 4;
  const cleanScores = {};
  if (st && st.scores && typeof st.scores === 'object') {
    Object.entries(st.scores).forEach(([k, v]) => {
      const num = Number(v);
      if ([1, 2, 3, 4, 5].includes(num)) {
        cleanScores[k] = Math.min(num, maxLvl);
      }
    });
  }
  return {
    id: (st && typeof st.id === 'string' && st.id) ? st.id : generateId(`st${idx}`),
    name: (st && typeof st.name === 'string' && st.name.trim()) ? st.name.trim() : `Alumnado ${idx + 1}`,
    scores: cleanScores,
    obs: (st && typeof st.obs === 'string') ? st.obs : '',
    adaptedAccess: Boolean(st && st.adaptedAccess),
    adaptedAccessManual: Boolean(st && st.adaptedAccessManual),
    updatedAt: (st && typeof st.updatedAt === 'string') ? st.updatedAt : null
  };
}

function computeCourseRubricSignature(course) {
  const lvl = Number(course && course.levelCount) === 5 ? 5 : 4;
  const crits = Array.isArray(course && course.criteria) ? course.criteria : [];
  const sigParts = crits.map(c => `${c.id}:${Number(c.weight) || 0}`).join('|');
  return `L${lvl}::${sigParts}`;
}

function sanitizeRevisions(rawRevs, courseFallback) {
  if (!Array.isArray(rawRevs)) return [];
  const seen = new Set();
  return rawRevs
    .filter(r => r && typeof r === 'object')
    .map((r, idx) => {
      const id = (typeof r.id === 'string' && r.id.trim()) ? r.id.trim() : generateId(`rev${idx}`);
      const levelCount = Number(r.levelCount) === 5 ? 5 : 4;
      const term = ['T1', 'T2', 'T3'].includes(r.term) ? r.term : 'T1';
      const dateStr = (typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date))
        ? r.date
        : toDateKey(Date.now());
      const criteriaSnapshot = Array.isArray(r.criteriaSnapshot) && r.criteriaSnapshot.length
        ? r.criteriaSnapshot.map((c, ci) => ({
            id: (c && typeof c.id === 'string' && c.id.trim()) ? c.id.trim() : `c${ci + 1}`,
            title: (c && typeof c.title === 'string' && c.title.trim()) ? c.title.trim() : `Criterio ${ci + 1}`,
            weight: Number.isFinite(Number(c && c.weight)) ? Number(c.weight) : 0
          }))
        : (Array.isArray(courseFallback && courseFallback.criteria)
            ? courseFallback.criteria.map(c => ({ id: c.id, title: c.title, weight: Number(c.weight) || 0 }))
            : []);
      const studentScores = {};
      if (r.studentScores && typeof r.studentScores === 'object') {
        Object.entries(r.studentScores).forEach(([sid, scMap]) => {
          if (!scMap || typeof scMap !== 'object') return;
          const clean = {};
          Object.entries(scMap).forEach(([cid, val]) => {
            const num = Number(val);
            if ([1, 2, 3, 4, 5].includes(num)) clean[cid] = Math.min(num, levelCount);
          });
          studentScores[sid] = clean;
        });
      }
      const rubricSignature = (typeof r.rubricSignature === 'string' && r.rubricSignature.trim())
        ? r.rubricSignature.trim()
        : `L${levelCount}::${criteriaSnapshot.map(c => `${c.id}:${c.weight}`).join('|')}`;
      return {
        id,
        label: (typeof r.label === 'string' && r.label.trim()) ? r.label.trim() : `Corte ${idx + 1}`,
        date: dateStr,
        term,
        levelCount,
        rubricSignature,
        criteriaSnapshot,
        studentScores,
        createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString()
      };
    })
    .filter(r => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt).localeCompare(String(b.createdAt)));
}

// Idempotente: compatible con datos v1, v2, v3 y v4 sin perder evaluaciones previas
function migrarDatos(raw) {
  if (!raw || typeof raw !== 'object') return createDefaultState();
  const base = createDefaultState();

  let rawCourses = Array.isArray(raw.courses) ? raw.courses : [];
  if (rawCourses.length === 0 && Array.isArray(raw.tabs)) {
    rawCourses = raw.tabs;
  }

  const courses = rawCourses.length > 0
    ? rawCourses.map((course, idx) => {
        const cycle = ['ciclo1', 'ciclo2', 'ciclo3'].includes(course && course.cycle)
          ? course.cycle
          : 'ciclo1';
        const subject = course && course.subject === 'sociales' ? 'sociales' : 'lengua';
        const inferredLevels = Number(course && course.levelCount) === 5
          || (Array.isArray(course && course.criteria) && course.criteria[0] && Array.isArray(course.criteria[0].levels) && course.criteria[0].levels.length === 5)
          ? 5
          : 4;
        const criteria = sanitizeCriteria(course && course.criteria, cycle, inferredLevels, subject);
        const rawStudents = Array.isArray(course && course.students) ? course.students : [];
        return {
          id: (course && typeof course.id === 'string' && course.id) ? course.id : generateId(`curso${idx}`),
          name: (course && typeof course.name === 'string' && course.name.trim()) ? course.name.trim() : `Curso ${idx + 1}`,
          cycle,
          subject,
          levelCount: inferredLevels,
          criteria,
          students: rawStudents.map((s, sIdx) => sanitizeStudent(s, sIdx, inferredLevels)),
          revisions: sanitizeRevisions(course && course.revisions, { criteria, levelCount: inferredLevels })
        };
      })
    : base.courses;

  const validActiveId = courses.some(c => c.id === raw.activeCourseId)
    ? raw.activeCourseId
    : courses[0].id;

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    activeCourseId: validActiveId,
    updatedAt: (typeof raw.updatedAt === 'string' && raw.updatedAt) ? raw.updatedAt : new Date().toISOString(),
    courses
  };
}

function safeParseJSON(str) {
  try {
    return { ok: true, value: JSON.parse(str) };
  } catch (err) {
    return { ok: false, error: err };
  }
}

function loadConfig() {
  const defaultCfg = {
    firebaseConfig: null,
    lastSyncAt: null,
    geminiApiKey: '',
    geminiModel: DEFAULT_AI_MODEL,
    syncAiKey: true
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.config);
    if (!raw) return defaultCfg;
    const parsed = safeParseJSON(raw);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return defaultCfg;
    return { ...defaultCfg, ...parsed.value };
  } catch {
    return defaultCfg;
  }
}

function saveConfig(cfg) {
  try {
    localStorage.setItem(STORAGE_KEYS.config, JSON.stringify(cfg));
  } catch {
    // Silencioso si el almacenamiento está restringido
  }
}

function migrateLegacyStorageIfNeeded() {
  try {
    if (localStorage.getItem(STORAGE_KEYS.data) !== null) return null;
    for (const oldKey of LEGACY_KEYS) {
      const oldRaw = localStorage.getItem(oldKey);
      if (!oldRaw) continue;
      const parsed = safeParseJSON(oldRaw);
      if (!parsed.ok) continue;
      const migrated = migrarDatos(parsed.value);
      const serialized = JSON.stringify(migrated);
      localStorage.setItem(STORAGE_KEYS.data, serialized);
      if (localStorage.getItem(STORAGE_KEYS.data) === serialized) {
        localStorage.removeItem(oldKey);
        return migrated;
      }
    }
  } catch {
    // Continuar sin bloquear arranque
  }
  return null;
}

function loadInitialState() {
  const fromLegacy = migrateLegacyStorageIfNeeded();
  if (fromLegacy) return { state: fromLegacy, notice: 'Datos migrados de forma segura al nuevo formato local.' };

  try {
    const raw = localStorage.getItem(STORAGE_KEYS.data);
    if (!raw) {
      const fresh = createDefaultState();
      localStorage.setItem(STORAGE_KEYS.data, JSON.stringify(fresh));
      return { state: fresh, notice: null };
    }
    const parsed = safeParseJSON(raw);
    if (!parsed.ok) {
      try {
        localStorage.setItem(STORAGE_KEYS.corruptBackup, JSON.stringify({
          backedUpAt: new Date().toISOString(),
          raw
        }));
      } catch { /* noop */ }
      const recovered = createDefaultState();
      localStorage.setItem(STORAGE_KEYS.data, JSON.stringify(recovered));
      return {
        state: recovered,
        notice: `Se detectaron datos corruptos; se guardó copia en "${STORAGE_KEYS.corruptBackup}" y se restauró el estado inicial.`,
        warn: true
      };
    }
    const migrated = migrarDatos(parsed.value);
    localStorage.setItem(STORAGE_KEYS.data, JSON.stringify(migrated));
    return { state: migrated, notice: null };
  } catch {
    return { state: createDefaultState(), notice: null };
  }
}

// =====================================================================
// 4. ESTADO EN MEMORIA Y CÁLCULOS DE EVALUACIÓN
// =====================================================================
const boot = loadInitialState();
let appState = boot.state;
let appConfig = loadConfig();
let activeStudentId = null;
let searchTerm = '';

let chartCourses = null;
let chartCriteria = null;
let chartDistribution = null;
let chartProgression = null;
let progStudentFilter = 'active';
let progTermFilter = 'all';

const aiState = {
  files: [],
  pendingProposal: null,
  undoSnapshot: null,
  busy: false,
  abortController: null
};

function getActiveCourse() {
  return appState.courses.find(c => c.id === appState.activeCourseId) || appState.courses[0];
}

function ensureActiveStudent() {
  const course = getActiveCourse();
  if (!course || !course.students.length) {
    activeStudentId = null;
    return null;
  }
  const found = course.students.find(s => s.id === activeStudentId);
  if (found) return found;
  activeStudentId = course.students[0].id;
  return course.students[0];
}

function computeStudentScore(student, criteria, levelCount = 4) {
  if (!student || !Array.isArray(criteria) || !criteria.length) {
    return { score: null, answered: 0, total: criteria ? criteria.length : 0 };
  }
  const maxLvl = Number(levelCount) === 5 ? 5 : 4;
  const pointsMap = LEVEL_SCALES[maxLvl].points;
  let weightedSum = 0;
  let answeredWeight = 0;
  let answered = 0;
  for (const c of criteria) {
    const rawLvl = student.scores[c.id];
    if (rawLvl) {
      const lvl = Math.min(Number(rawLvl), maxLvl);
      if (pointsMap[lvl]) {
        weightedSum += pointsMap[lvl] * c.weight;
        answeredWeight += c.weight;
        answered += 1;
      }
    }
  }
  if (answered === 0 || answeredWeight === 0) {
    return { score: null, answered: 0, total: criteria.length };
  }
  return {
    score: Number((weightedSum / answeredWeight).toFixed(2)),
    answered,
    total: criteria.length
  };
}

// Calificaciones oficiales Art. 22.2 del Decreto 61/2022
function getQualitativeBand(score) {
  if (score === null || score === undefined) return { label: 'Sin evaluar', short: '—', cls: '' };
  if (score >= 9) return { label: 'Sobresaliente (SB)', short: 'SB', cls: 'grade-sob' };
  if (score >= 7) return { label: 'Notable (NT)', short: 'NT', cls: 'grade-not' };
  if (score >= 6) return { label: 'Bien (BI)', short: 'BI', cls: 'grade-bie' };
  if (score >= 5) return { label: 'Suficiente (SU)', short: 'SU', cls: 'grade-suf' };
  return { label: 'Insuficiente (IN)', short: 'IN', cls: 'grade-ins' };
}

function formatShortDate(isoStr) {
  if (!isoStr) return '—';
  try {
    return new Date(isoStr).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return '—';
  }
}

function persistState({ syncCloud = true } = {}) {
  appState.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(STORAGE_KEYS.data, JSON.stringify(appState));
  } catch {
    showToast('No se pudo escribir en localStorage (espacio lleno o modo restringido).', 'warn');
  }
  if (syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
    cloudSync.schedulePush();
  }
}

// =====================================================================
// 5. INTERFAZ Y RENDERIZADO
// =====================================================================
function showToast(msg, type = 'info') {
  const box = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type === 'success' ? 'success' : type === 'warn' ? 'warn' : ''}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

function openModal(id) {
  document.getElementById(id).classList.add('open');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderTabs() {
  const wrap = document.getElementById('courseTabs');
  wrap.innerHTML = '';
  appState.courses.forEach(course => {
    const lvlCount = getCourseLevelCount(course);
    const evaluated = course.students.filter(s => computeStudentScore(s, course.criteria, lvlCount).answered > 0).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tab-btn ${course.id === appState.activeCourseId ? 'active' : ''}`;
    btn.innerHTML = `${escapeHtml(course.name)} <span class="tab-badge">${evaluated}/${course.students.length}</span>`;
    btn.addEventListener('click', () => {
      appState.activeCourseId = course.id;
      activeStudentId = course.students[0] ? course.students[0].id : null;
      searchTerm = '';
      document.getElementById('studentSearch').value = '';
      persistState();
      renderAll();
    });
    wrap.appendChild(btn);
  });
}

function getFilteredStudents(course) {
  const q = searchTerm.trim().toLowerCase();
  if (!q) return course.students;
  return course.students.filter(s => s.name.toLowerCase().includes(q));
}

function renderStudentControls() {
  const course = getActiveCourse();
  const lvlCount = getCourseLevelCount(course);
  const select = document.getElementById('studentSelect');
  const filtered = getFilteredStudents(course);
  const current = ensureActiveStudent();

  select.innerHTML = '';
  if (!filtered.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = course.students.length ? 'Sin coincidencias en búsqueda' : 'Sin alumnado (añade tu lista)';
    select.appendChild(opt);
  } else {
    filtered.forEach(st => {
      const res = computeStudentScore(st, course.criteria, lvlCount);
      const opt = document.createElement('option');
      opt.value = st.id;
      const mark = res.answered === res.total && res.total > 0
        ? '✓ '
        : res.answered > 0 ? '◐ ' : '○ ';
      const scoreTxt = res.score !== null ? ` (${res.score.toFixed(1)})` : '';
      opt.textContent = `${mark}${st.name}${scoreTxt}`;
      if (current && st.id === current.id) opt.selected = true;
      select.appendChild(opt);
    });
    if (!filtered.some(s => current && s.id === current.id)) {
      activeStudentId = filtered[0].id;
      select.value = activeStudentId;
    }
  }

  const activeSt = course.students.find(s => s.id === activeStudentId) || null;
  const scoreEl = document.getElementById('studentScoreValue');
  const tagEl = document.getElementById('studentGradeTag');
  const cntEl = document.getElementById('studentCriteriaCount');
  const obsEl = document.getElementById('studentObs');
  const adaptChk = document.getElementById('studentAdaptCheck');
  const adaptBadge = document.getElementById('studentAdaptBadge');
  const supportChipsEl = document.getElementById('studentSupportChips');

  if (!activeSt) {
    scoreEl.textContent = '—';
    tagEl.textContent = 'Sin alumno';
    tagEl.className = 'grade-tag';
    cntEl.textContent = `0 / ${course.criteria.length} criterios`;
    obsEl.value = '';
    obsEl.disabled = true;
    syncPrintObs('');
    adaptChk.checked = false;
    adaptChk.disabled = true;
    adaptBadge.classList.remove('visible');
    if (supportChipsEl) supportChipsEl.innerHTML = '';
  } else {
    const res = computeStudentScore(activeSt, course.criteria, lvlCount);
    const band = getQualitativeBand(res.score);
    scoreEl.textContent = res.score !== null ? res.score.toFixed(2).replace('.', ',') : '—';
    tagEl.textContent = band.label;
    tagEl.className = `grade-tag ${band.cls}`;
    cntEl.textContent = `${res.answered} / ${res.total} criterios`;
    obsEl.disabled = false;
    if (obsEl.value !== activeSt.obs) obsEl.value = activeSt.obs || '';
    syncPrintObs(activeSt.obs || '');
    adaptChk.disabled = false;
    adaptChk.checked = Boolean(activeSt.adaptedAccess);
    adaptBadge.classList.toggle('visible', Boolean(activeSt.adaptedAccess));
    if (supportChipsEl) {
      const supportTags = getStudentSupportTags(coreData, activeSt.name, course.name);
      supportChipsEl.innerHTML = renderSupportChipsHtml(supportTags);
    }
  }
}

function syncPrintObs(text) {
  const el = document.getElementById('printObs');
  if (!el) return;
  const cleaned = String(text || '').trim();
  if (cleaned) {
    el.innerHTML = `<div class="print-obs-text">${escapeHtml(cleaned)}</div>`;
  } else {
    el.innerHTML = '<div class="print-obs-lines"><div class="print-obs-line"></div><div class="print-obs-line"></div></div>';
  }
}

const CE_CODE_RE = /^CE\s+\d+(?:\.\d+|\s*\(\d+(?:\.\d+)?\))(?:\s*y\s*CE\s+\d+\.\d+)?$/i;

function formatCriterionRefHtml(rawRef) {
  const trimmed = String(rawRef || '').trim();
  if (!trimmed) return '';
  const parts = trimmed.split(/\s*·\s*/).filter(Boolean);
  const codes = [];
  let idx = 0;
  while (idx < parts.length && parts[idx].length <= 20 && CE_CODE_RE.test(parts[idx])) {
    codes.push(parts[idx]);
    idx++;
  }
  if (!codes.length) {
    return `<span class="crit-ce-detail">${escapeHtml(trimmed)}</span>`;
  }
  const codesHtml = codes.map(code => `<span class="crit-ce-code">${escapeHtml(code)}</span>`).join('');
  const rest = parts.slice(idx).join(' · ');
  return rest
    ? `${codesHtml}<span class="crit-ce-sep" aria-hidden="true">·</span><span class="crit-ce-detail">${escapeHtml(rest)}</span>`
    : codesHtml;
}

function renderRubricTable() {
  const course = getActiveCourse();
  const lvlCount = getCourseLevelCount(course);
  const scale = getCourseScale(course);
  const activeSt = course.students.find(s => s.id === activeStudentId) || null;
  const table = document.getElementById('rubricTable');
  const thead = document.getElementById('rubricHead');
  const tbody = document.getElementById('rubricBody');

  table.classList.toggle('levels-5', lvlCount === 5);

  const levelIndices = Array.from({ length: lvlCount }, (_, i) => i + 1);
  thead.innerHTML = `
    <tr>
      <th class="col-crit">Criterio · CE / Referente · Peso</th>
      ${levelIndices.map(lvl => {
        const pts = scale.points[lvl];
        return `<th class="col-lvl">N${lvl} · ${escapeHtml(scale.labels[lvl])} <span class="lvl-pts">${pts} ${pts === 1 ? 'pt' : 'pts'}</span></th>`;
      }).join('')}
    </tr>
  `;

  tbody.innerHTML = '';

  const totalWeight = course.criteria.reduce((acc, c) => acc + Number(c.weight || 0), 0);
  const subjLabel = getCourseSubject(course) === 'sociales' ? 'Ciencias Sociales' : 'Lengua Castellana y Literatura';
  document.getElementById('rubricHeading').textContent = `Rúbrica de cuaderno · ${course.name}`;
  document.getElementById('weightSumInfo').textContent = `${subjLabel} · Escala: ${lvlCount} niveles · Ponderación: ${totalWeight}%`;

  // Cabecera y pie de página legales para impresión A4 B/N
  const res = activeSt ? computeStudentScore(activeSt, course.criteria, lvlCount) : { score: null };
  const band = getQualitativeBand(res.score);
  const revDate = activeSt && activeSt.updatedAt
    ? formatShortDate(activeSt.updatedAt)
    : new Date().toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const gradeText = res.score !== null
    ? `${res.score.toFixed(2).replace('.', ',')} / 10 — ${band.label}`
    : 'Sin evaluar';
  const adaptLine = activeSt && activeSt.adaptedAccess
    ? '<p class="print-header-adapt">Evaluación aplicada con medidas de atención a la diversidad y acceso (Arts. 14–16, Decreto 61/2022).</p>'
    : '';

  table.classList.toggle('rubric-unevaluated', res.score === null);
  syncPrintObs(activeSt ? activeSt.obs || '' : '');

  document.getElementById('printHeader').innerHTML = `
    <div class="print-header-left">
      <h2>Rúbrica de Evaluación del Cuaderno</h2>
      <p class="print-header-course"><strong>${escapeHtml(course.name)}</strong> · ${escapeHtml(subjLabel)} · Escala de ${lvlCount} niveles</p>
      <p class="print-header-norm">Marco normativo: Decreto 61/2022, de 13 de julio (BOCM n.º 169), Comunidad de Madrid</p>
      ${adaptLine}
    </div>
    <div class="print-header-box">
      <div><span class="print-meta-label">Alumnado:</span> <span>${activeSt ? escapeHtml(activeSt.name) : '—'}</span></div>
      <div><span class="print-meta-label">Fecha:</span> <span>${revDate}</span></div>
      <div class="print-meta-grade"><span class="print-meta-label">Valoración:</span> <strong>${escapeHtml(gradeText)}</strong></div>
    </div>
  `;
  document.getElementById('printFooter').innerHTML = `
    Instrumento de evaluación continua, objetiva y formativa del bloque de cuaderno (Arts. 19.1, 19.4 y 19.8 del Decreto 61/2022). Forma parte del conjunto de instrumentos variados del área y no constituye por sí solo la calificación global. Documento individual de uso educativo y confidencial para la familia (Arts. 20.5 y 26; LO 3/2018).
  `;

  course.criteria.forEach((crit, idx) => {
    const tr = document.createElement('tr');
    const rawSelected = activeSt ? activeSt.scores[crit.id] : null;
    const selectedLvl = rawSelected ? Math.min(rawSelected, lvlCount) : null;

    const tdCrit = document.createElement('td');
    tdCrit.className = 'crit-cell';
    tdCrit.innerHTML = `
      <div class="crit-title">C${idx + 1}. ${escapeHtml(crit.title)}</div>
      ${crit.ce ? `<div class="crit-ref">${formatCriterionRefHtml(crit.ce)}</div>` : ''}
      <div class="crit-badges">
        <span class="pill-wt">${crit.weight}%</span>
      </div>
    `;
    tr.appendChild(tdCrit);

    levelIndices.forEach(lvl => {
      const td = document.createElement('td');
      const colorCls = selectedLvl === lvl ? ` ${getLevelColorClass(lvl, lvlCount)}` : '';
      td.className = 'level-cell' + (!activeSt ? ' disabled' : '') + colorCls;
      td.innerHTML = `<span class="level-print-tag" aria-hidden="true">✓</span><span class="level-print-unmarked" aria-hidden="true">☐</span><span class="level-check" aria-hidden="true">✓</span><div class="level-desc">${escapeHtml(crit.levels[lvl - 1] || '')}</div>`;
      td.addEventListener('click', () => {
        if (!activeSt) {
          showToast('Añade o selecciona primero un alumno para evaluar.', 'warn');
          return;
        }
        if (activeSt.scores[crit.id] === lvl) {
          delete activeSt.scores[crit.id];
        } else {
          activeSt.scores[crit.id] = lvl;
        }
        activeSt.updatedAt = new Date().toISOString();
        persistState();
        renderAll();
      });
      tr.appendChild(td);
    });

    tbody.appendChild(tr);
  });
}

function renderResultsTable() {
  const course = getActiveCourse();
  const lvlCount = getCourseLevelCount(course);
  const scale = getCourseScale(course);
  const thead = document.getElementById('resultsHead');
  const tbody = document.getElementById('resultsBody');

  thead.innerHTML = `
    <tr>
      <th>Alumnado / Código</th>
      ${course.criteria.map((c, i) => `<th>C${i + 1} (${c.weight}%)</th>`).join('')}
      <th>Nota</th>
      <th>Calif. (Art. 22.2)</th>
      <th>Fecha</th>
      <th>Acciones</th>
    </tr>
  `;

  tbody.innerHTML = '';
  let evaluatedCount = 0;

  if (!course.students.length) {
    tbody.innerHTML = `<tr><td colspan="${course.criteria.length + 5}" style="text-align:center; color:var(--muted); padding:14px;">No hay alumnado en esta pestaña todavía.</td></tr>`;
    document.getElementById('resultsSummaryMeta').textContent = '0 evaluados';
    return;
  }

  course.students.forEach(st => {
    const res = computeStudentScore(st, course.criteria, lvlCount);
    const band = getQualitativeBand(res.score);
    if (res.answered > 0) evaluatedCount++;

    const tr = document.createElement('tr');
    if (st.id === activeStudentId) tr.className = 'active-row';

    const adaptMark = st.adaptedAccess ? ' <span class="pill-adapt" title="Medidas de acceso Arts. 14–16">Acceso</span>' : '';
    const cellsHtml = course.criteria.map(c => {
      const raw = st.scores[c.id];
      if (!raw) return '<td style="color:var(--muted);">—</td>';
      const lvl = Math.min(raw, lvlCount);
      return `<td>N${lvl} (${scale.points[lvl]})</td>`;
    }).join('');

    tr.innerHTML = `
      <td><strong>${escapeHtml(st.name)}</strong>${adaptMark}</td>
      ${cellsHtml}
      <td><strong>${res.score !== null ? res.score.toFixed(2).replace('.', ',') : '—'}</strong></td>
      <td><span class="grade-tag ${band.cls}">${band.short}</span></td>
      <td>${formatShortDate(st.updatedAt)}</td>
      <td class="results-actions">
        <button type="button" class="btn btn-sm btn-select-row">Evaluar</button>
        <button type="button" class="btn btn-danger btn-sm btn-clear-row" title="Borrar evaluación de este alumno">Limpiar</button>
      </td>
    `;

    tr.querySelector('.btn-select-row').addEventListener('click', () => {
      activeStudentId = st.id;
      renderAll();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    tr.querySelector('.btn-clear-row').addEventListener('click', () => {
      if (!confirm(`¿Limpiar la evaluación y observaciones de "${st.name}"?`)) return;
      st.scores = {};
      st.obs = '';
      st.updatedAt = null;
      persistState();
      renderAll();
      showToast(`Evaluación de "${st.name}" limpiada.`);
    });

    tbody.appendChild(tr);
  });

  document.getElementById('resultsSummaryMeta').textContent = `${evaluatedCount} de ${course.students.length} evaluados`;
}

function getCompatibleRevisions(course, termFilter = 'all') {
  const sig = computeCourseRubricSignature(course);
  const allRevs = Array.isArray(course && course.revisions) ? course.revisions : [];
  const compatible = [];
  let incompatibleCount = 0;
  allRevs.forEach(rev => {
    if (termFilter !== 'all' && rev.term !== termFilter) return;
    if (rev.rubricSignature === sig && Number(rev.levelCount) === getCourseLevelCount(course)) {
      compatible.push(rev);
    } else {
      incompatibleCount++;
    }
  });
  compatible.sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  return { compatible, incompatibleCount, totalCount: allRevs.length };
}

function computeRevisionScore(rev, studentId) {
  const scMap = rev && rev.studentScores && rev.studentScores[studentId];
  if (!scMap || typeof scMap !== 'object') return null;
  const lvl = Number(rev.levelCount) === 5 ? 5 : 4;
  const scale = LEVEL_SCALES[lvl];
  const crits = Array.isArray(rev.criteriaSnapshot) ? rev.criteriaSnapshot : [];
  let weighted = 0;
  let wSum = 0;
  crits.forEach(c => {
    const raw = scMap[c.id];
    const w = Number(c.weight) || 0;
    if (!raw || w <= 0) return;
    const pts = scale.points[Math.min(Number(raw), lvl)];
    if (!isValidScore(pts)) return;
    weighted += pts * w;
    wSum += w;
  });
  if (wSum <= 0) return null;
  return Number((weighted / wSum).toFixed(2));
}

function computeRevisionGroupMean(rev, courseStudents) {
  const ids = Array.isArray(courseStudents) && courseStudents.length
    ? courseStudents.map(s => s.id)
    : Object.keys((rev && rev.studentScores) || {});
  const vals = ids.map(id => computeRevisionScore(rev, id)).filter(isValidScore);
  return { mean: meanOrNull(vals, 2), count: vals.length };
}

function populateProgressionControls(course, activeSt) {
  const stuSel = document.getElementById('progStudentSelect');
  const termSel = document.getElementById('progTermSelect');
  const revBadge = document.getElementById('revisionsCountBadge');
  if (revBadge) revBadge.textContent = String((course.revisions || []).length);
  if (termSel && termSel.value !== progTermFilter) termSel.value = progTermFilter;
  if (!stuSel) return;

  const opts = [
    { value: 'group', label: 'Solo media del grupo' },
    { value: 'active', label: activeSt ? `Alumno activo · ${activeSt.name}` : 'Alumno activo' },
    ...course.students.map(s => ({ value: s.id, label: s.name }))
  ];
  const validValues = new Set(opts.map(o => o.value));
  if (!validValues.has(progStudentFilter)) {
    progStudentFilter = activeSt ? 'active' : 'group';
  }
  stuSel.innerHTML = '';
  opts.forEach(o => {
    const opt = document.createElement('option');
    opt.value = o.value;
    opt.textContent = o.label;
    stuSel.appendChild(opt);
  });
  stuSel.value = progStudentFilter;
}

function renderRevisionsList() {
  const listEl = document.getElementById('revisionsList');
  if (!listEl) return;
  const course = getActiveCourse();
  const sig = computeCourseRubricSignature(course);
  const revs = Array.isArray(course.revisions) ? course.revisions.slice().reverse() : [];
  if (!revs.length) {
    listEl.innerHTML = '<div class="notice-box" style="margin:0;">Aún no hay cortes guardados en este curso. Pulsa «Guardar foto de notas actuales» al finalizar cada revisión.</div>';
    return;
  }
  listEl.innerHTML = '';
  revs.forEach(rev => {
    const isCompat = rev.rubricSignature === sig && Number(rev.levelCount) === getCourseLevelCount(course);
    const gm = computeRevisionGroupMean(rev, course.students);
    const row = document.createElement('div');
    row.className = 'revision-item';
    const meta = document.createElement('div');
    meta.className = 'revision-item-meta';
    const title = document.createElement('strong');
    title.textContent = `${rev.label} · ${rev.term} (${fmtChartDate(rev.date)})`;
    const sub = document.createElement('span');
    sub.textContent = `Escala ${rev.levelCount} niv. · Media ${formatDecimal(gm.mean, 2)}/10 · ${gm.count} eval.${isCompat ? '' : ' · Rúbrica distinta'}`;
    meta.appendChild(title);
    meta.appendChild(sub);
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger btn-sm';
    delBtn.textContent = 'Eliminar';
    delBtn.addEventListener('click', () => {
      if (!confirm(`¿Eliminar el corte "${rev.label}"?`)) return;
      course.revisions = (course.revisions || []).filter(r => r.id !== rev.id);
      persistState();
      renderRevisionsList();
      renderCharts();
      showToast('Corte eliminado.');
    });
    row.appendChild(meta);
    row.appendChild(delBtn);
    listEl.appendChild(row);
  });
}

function renderCharts() {
  const hasChart = typeof window.Chart !== 'undefined';
  ['Courses', 'Criteria', 'Distribution', 'Progression'].forEach(key => {
    const fb = document.getElementById(`fallback${key}`);
    const cv = document.getElementById(`chart${key}`);
    const em = document.getElementById(`empty${key}`);
    if (fb) fb.style.display = hasChart ? 'none' : 'block';
    if (!hasChart) {
      if (cv) cv.style.display = 'none';
      if (em) em.style.display = 'none';
    }
  });

  const theme = getChartTheme();
  const course = getActiveCourse();
  const lvlCount = getCourseLevelCount(course);
  const scale = getCourseScale(course);
  const activeSt = course.students.find(s => s.id === activeStudentId) || null;
  populateProgressionControls(course, activeSt);

  // KPI strip del curso activo (siempre visible incluso sin CDN de Chart.js)
  const studentScores = course.students.map(s => computeStudentScore(s, course.criteria, lvlCount));
  const numericScores = studentScores.map(r => r.score).filter(isValidScore);
  const evaluatedCount = studentScores.filter(r => r.answered > 0).length;
  const totalStudents = course.students.length;
  const pendingCount = Math.max(0, totalStudents - evaluatedCount);
  const evaluatedPct = totalStudents ? Math.round((evaluatedCount / totalStudents) * 100) : 0;
  const groupMean = meanOrNull(numericScores, 2);
  const bandCode = getOfficialBandCode(groupMean);

  const { compatible: compatRevs, incompatibleCount } = getCompatibleRevisions(course, progTermFilter);
  const revGroupMeans = compatRevs.map(r => computeRevisionGroupMean(r, course.students).mean);
  const trend = computeTrend(revGroupMeans, { unit: 'pts', decimals: 1 });

  renderKpiStrip(document.getElementById('cuadernosKpiStrip'), [
    {
      label: 'Media del grupo',
      value: isValidScore(groupMean) ? `${formatDecimal(groupMean, 2)}` : '—',
      badge: bandCode !== '—' ? bandCode : null,
      badgeType: !isValidScore(groupMean) ? 'muted' : (groupMean >= 7 ? 'up' : (groupMean >= 5 ? 'flat' : 'down')),
      sub: `${numericScores.length} con nota calculada (0–10)`
    },
    {
      label: 'Alumnado evaluado',
      value: `${evaluatedPct}%`,
      sub: `${evaluatedCount} de ${totalStudents} códigos`
    },
    {
      label: 'Tendencia',
      value: trend.text,
      badge: trend.status === 'insufficient' ? '≥2 cortes' : null,
      badgeType: trend.status === 'up' ? 'up' : (trend.status === 'down' ? 'down' : (trend.status === 'flat' ? 'flat' : 'muted')),
      sub: trend.subtext,
      valueColor: trend.status === 'up' ? theme.secondary : (trend.status === 'down' ? theme.bandColors.IN : undefined)
    },
    {
      label: 'Pendientes / cortes',
      value: String(pendingCount),
      sub: `${(course.revisions || []).length} cortes guardados (${lvlCount} niv.)`
    }
  ]);

  if (!hasChart) return;

  // 1. Progresión temporal por alumno y grupo
  const compatNoteEl = document.getElementById('progCompatNote');
  if (compatNoteEl) {
    if (incompatibleCount > 0) {
      compatNoteEl.innerHTML = `<div class="sd-compat-note is-warn">Se excluyen ${incompatibleCount} corte(s) con escala o rúbrica distinta para no mezclar resultados incompatibles.</div>`;
    } else if (compatRevs.length > 0) {
      compatNoteEl.innerHTML = `<div class="sd-compat-note">Escala activa: ${lvlCount} niveles · ${compatRevs.length} corte(s) compatible(s).</div>`;
    } else {
      compatNoteEl.innerHTML = `<div class="sd-compat-note">Escala activa: ${lvlCount} niveles. Guarda cortes para ver la evolución.</div>`;
    }
  }

  const progCanvas = document.getElementById('chartProgression');
  const progEmpty = document.getElementById('emptyProgression');
  const targetStudent = progStudentFilter === 'group'
    ? null
    : (progStudentFilter === 'active'
        ? activeSt
        : course.students.find(s => s.id === progStudentFilter) || null);

  const progLabels = compatRevs.map(r => `${r.label} (${fmtChartDate(r.date)})`);
  const progGroupData = compatRevs.map(r => computeRevisionGroupMean(r, course.students).mean);
  const progStudentData = targetStudent
    ? compatRevs.map(r => computeRevisionScore(r, targetStudent.id))
    : null;
  const validGroupPts = progGroupData.filter(isValidScore).length;
  const validStudentPts = progStudentData ? progStudentData.filter(isValidScore).length : 0;

  if (chartProgression) {
    chartProgression.destroy();
    chartProgression = null;
  }

  if (compatRevs.length < 2 || validGroupPts < 2) {
    setChartEmptyState(progCanvas, progEmpty, {
      title: 'Se necesitan al menos 2 evaluaciones para trazar la tendencia',
      text: 'Usa «Guardar corte» al completar cada revisión del cuaderno. Los cortes solo se comparan si comparten escala (4/5 niveles) y criterios.'
    });
  } else if (targetStudent && validStudentPts === 0) {
    setChartEmptyState(progCanvas, progEmpty, {
      title: `Sin datos registrados para ${targetStudent.name}`,
      text: 'Este código aún no tiene puntuaciones en los cortes compatibles seleccionados.'
    });
  } else {
    setChartEmptyState(progCanvas, progEmpty, null);
    const datasets = [];
    if (targetStudent) {
      datasets.push(createLineDataset({
        label: targetStudent.name,
        data: progStudentData,
        color: theme.primary,
        order: CHART_LAYERS.LINE_PRIMARY
      }));
      datasets.push(createRefLineDataset({
        label: 'Media del grupo',
        data: progGroupData,
        color: theme.ref,
        order: CHART_LAYERS.LINE_REFERENCE
      }));
    } else {
      datasets.push(createLineDataset({
        label: 'Media del grupo (0–10)',
        data: progGroupData,
        color: theme.primary,
        order: CHART_LAYERS.LINE_PRIMARY
      }));
    }
    chartProgression = new Chart(progCanvas, {
      type: 'line',
      data: { labels: progLabels, datasets },
      plugins: [sdReferencePlugin],
      options: baseChartOptions(theme, {
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: theme.tick, font: { size: 10.5 } }
          },
          y: {
            min: 0,
            max: 10,
            title: { display: true, text: 'Nota (0–10)', color: theme.muted, font: { size: 11 } },
            ticks: { color: theme.tick },
            grid: { color: theme.grid }
          }
        },
        plugins: {
          sdReference: {
            lines: [{ axis: 'y', value: 5, color: theme.threshold, label: 'SU (5,0)' }]
          },
          tooltip: {
            callbacks: {
              label(ctx) {
                const v = ctx.parsed.y;
                if (!isValidScore(v)) return `${ctx.dataset.label}: Sin dato`;
                return `${ctx.dataset.label}: ${formatDecimal(v, 2)} / 10 (${getOfficialBandCode(v)})`;
              }
            }
          }
        }
      })
    });
  }

  // 2. Comparativa entre cursos (null-safe: nunca convierte sin dato en 0)
  const coursesCanvas = document.getElementById('chartCourses');
  const coursesEmpty = document.getElementById('emptyCourses');
  const courseLabels = appState.courses.map(c => c.name);
  const courseAvgs = appState.courses.map(c => {
    const cLvls = getCourseLevelCount(c);
    const scores = c.students.map(s => computeStudentScore(s, c.criteria, cLvls).score).filter(isValidScore);
    return meanOrNull(scores, 2);
  });
  const courseCompletion = appState.courses.map(c => {
    if (!c.students.length) return null;
    const cLvls = getCourseLevelCount(c);
    const ev = c.students.filter(s => computeStudentScore(s, c.criteria, cLvls).answered > 0).length;
    return Math.round((ev / c.students.length) * 100);
  });

  if (chartCourses) {
    chartCourses.destroy();
    chartCourses = null;
  }
  if (!appState.courses.length) {
    setChartEmptyState(coursesCanvas, coursesEmpty, 'No hay cursos configurados.');
  } else {
    setChartEmptyState(coursesCanvas, coursesEmpty, null);
    chartCourses = new Chart(coursesCanvas, {
      type: 'bar',
      data: {
        labels: courseLabels,
        datasets: [
          createBarDataset({
            label: 'Nota media (0–10)',
            data: courseAvgs,
            backgroundColor: theme.primary,
            maxBarThickness: 38,
            yAxisID: 'y',
            order: CHART_LAYERS.BAR_PRIMARY
          }),
          createLineDataset({
            label: '% Evaluado',
            data: courseCompletion,
            color: theme.secondary,
            yAxisID: 'y1',
            order: CHART_LAYERS.LINE_PRIMARY,
            pointRadius: 5
          })
        ]
      },
      plugins: [sdReferencePlugin],
      options: baseChartOptions(theme, {
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: theme.tick,
              maxRotation: 25,
              minRotation: 0,
              autoSkip: false,
              padding: 4,
              font: { size: 10 },
              callback(value) {
                const lbl = this.getLabelForValue(value);
                if (typeof lbl !== 'string') return lbl;
                const isNarrow = this.chart && this.chart.width < 460;
                if (isNarrow) {
                  const parenIdx = lbl.indexOf('(');
                  if (parenIdx > 0) return lbl.slice(0, parenIdx).trim();
                  const dotIdx = lbl.indexOf('·');
                  if (dotIdx > 0) {
                    const first = lbl.slice(0, dotIdx).trim();
                    return first.length > 10 ? `${first.slice(0, 9)}…` : first;
                  }
                  return lbl.length > 10 ? `${lbl.slice(0, 9)}…` : lbl;
                }
                if (lbl.length <= 18) return lbl;
                const dotIdx = lbl.indexOf('·');
                if (dotIdx > 0) {
                  const left = lbl.slice(0, dotIdx).trim();
                  const right = lbl.slice(dotIdx + 1).trim();
                  const shortLeft = left.length > 22 ? `${left.slice(0, 21)}…` : left;
                  return [shortLeft, right];
                }
                return `${lbl.slice(0, 21)}…`;
              }
            }
          },
          y: { min: 0, max: 10, title: { display: true, text: 'Nota', color: theme.muted }, ticks: { color: theme.tick }, grid: { color: theme.grid } },
          y1: { min: 0, max: 100, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: '%', color: theme.muted }, ticks: { color: theme.tick } }
        },
        plugins: {
          sdReference: { lines: [{ axis: 'y', value: 5, color: theme.threshold }] },
          tooltip: {
            callbacks: {
              title: (items) => (items.length ? courseLabels[items[0].dataIndex] : ''),
              label(ctx) {
                const v = ctx.parsed.y;
                if (!isValidScore(v)) return `${ctx.dataset.label}: Sin dato`;
                return ctx.dataset.yAxisID === 'y1'
                  ? `${ctx.dataset.label}: ${Math.round(v)}%`
                  : `${ctx.dataset.label}: ${formatDecimal(v, 2)} / 10`;
              }
            }
          }
        }
      })
    });
  }

  // 3. Perfil por criterios (null-safe)
  const critCanvas = document.getElementById('chartCriteria');
  const critEmpty = document.getElementById('emptyCriteria');
  const critLabels = course.criteria.map((c, i) => `C${i + 1} (${c.weight}%)`);
  const classCritAvgs = course.criteria.map(c => {
    const vals = course.students
      .map(s => {
        const raw = s.scores[c.id];
        if (!raw) return null;
        return scale.points[Math.min(raw, lvlCount)] ?? null;
      })
      .filter(isValidScore);
    return meanOrNull(vals, 2);
  });
  const studentCritVals = course.criteria.map(c => {
    if (!activeSt || !activeSt.scores[c.id]) return null;
    return scale.points[Math.min(activeSt.scores[c.id], lvlCount)] ?? null;
  });
  const hasAnyCritData = classCritAvgs.some(isValidScore) || studentCritVals.some(isValidScore);

  if (chartCriteria) {
    chartCriteria.destroy();
    chartCriteria = null;
  }
  if (!hasAnyCritData) {
    setChartEmptyState(critCanvas, critEmpty, 'Evalúa al menos un criterio para comparar el perfil de clase.');
  } else {
    setChartEmptyState(critCanvas, critEmpty, null);
    chartCriteria = new Chart(critCanvas, {
      type: 'bar',
      data: {
        labels: critLabels,
        datasets: [
          createBarDataset({
            label: 'Media clase',
            data: classCritAvgs,
            backgroundColor: theme.ref,
            maxBarThickness: 28,
            order: CHART_LAYERS.BAR_SECONDARY
          }),
          createBarDataset({
            label: activeSt ? activeSt.name : 'Alumnado',
            data: studentCritVals,
            backgroundColor: theme.primary,
            maxBarThickness: 28,
            order: CHART_LAYERS.BAR_PRIMARY
          })
        ]
      },
      plugins: [sdReferencePlugin],
      options: baseChartOptions(theme, {
        scales: {
          x: { grid: { display: false }, ticks: { color: theme.tick, font: { size: 10.5 } } },
          y: { min: 0, max: 10, ticks: { color: theme.tick }, grid: { color: theme.grid } }
        },
        plugins: {
          sdReference: { lines: [{ axis: 'y', value: 5, color: theme.threshold }] },
          tooltip: {
            callbacks: {
              label(ctx) {
                const v = ctx.parsed.y;
                return isValidScore(v) ? `${ctx.dataset.label}: ${formatDecimal(v, 2)} / 10` : `${ctx.dataset.label}: Sin dato`;
              }
            }
          }
        }
      })
    });
  }

  // 4. Distribución oficial Art. 22.2
  const distCanvas = document.getElementById('chartDistribution');
  const distEmpty = document.getElementById('emptyDistribution');
  const counts = { sob: 0, not: 0, bie: 0, suf: 0, ins: 0 };
  numericScores.forEach(sc => {
    if (sc >= 9) counts.sob++;
    else if (sc >= 7) counts.not++;
    else if (sc >= 6) counts.bie++;
    else if (sc >= 5) counts.suf++;
    else counts.ins++;
  });

  if (chartDistribution) {
    chartDistribution.destroy();
    chartDistribution = null;
  }
  if (!numericScores.length) {
    setChartEmptyState(distCanvas, distEmpty, 'Aún no hay calificaciones en este curso para mostrar la distribución IN–SB.');
  } else {
    setChartEmptyState(distCanvas, distEmpty, null);
    chartDistribution = new Chart(distCanvas, {
      type: 'doughnut',
      data: {
        labels: ['SB (9–10)', 'NT (7–8,9)', 'BI (6–6,9)', 'SU (5–5,9)', 'IN (<5)'],
        datasets: [{
          data: [counts.sob, counts.not, counts.bie, counts.suf, counts.ins],
          backgroundColor: [theme.bandColors.SB, theme.bandColors.NT, theme.bandColors.BI, theme.bandColors.SU, theme.bandColors.IN],
          borderWidth: 2,
          borderColor: theme.surface
        }]
      },
      options: baseChartOptions(theme, {
        interaction: { mode: 'nearest', intersect: true },
        cutout: '58%',
        plugins: {
          legend: { labels: { boxWidth: 10, font: { size: 10.5 } } },
          tooltip: {
            callbacks: {
              label(ctx) {
                const n = Number(ctx.raw) || 0;
                const pct = numericScores.length ? Math.round((n / numericScores.length) * 100) : 0;
                return `${ctx.label}: ${n} (${pct}%)`;
              }
            }
          }
        }
      })
    });
  }
}

function renderAll() {
  renderTabs();
  renderStudentControls();
  renderRubricTable();
  renderResultsTable();
  renderCharts();
}

// =====================================================================
// 6. ASISTENTE IA INTEGRADO (GOOGLE GEMINI FLASH + MULTIFILE + TIMEOUT)
// =====================================================================
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error(`No se pudo leer "${file.name}"`));
    reader.readAsDataURL(file);
  });
}

async function prepareFileForGemini(file) {
  const lower = file.name.toLowerCase();
  const mime = file.type || '';

  if (mime === 'application/pdf' || lower.endsWith('.pdf')) {
    return { inlineData: { mimeType: 'application/pdf', data: await fileToBase64(file) } };
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/.test(lower)) {
    const safeMime = mime || (lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
    return { inlineData: { mimeType: safeMime, data: await fileToBase64(file) } };
  }

  if (lower.endsWith('.docx')) {
    if (typeof window.mammoth !== 'undefined') {
      const buf = await file.arrayBuffer();
      const res = await window.mammoth.extractRawText({ arrayBuffer: buf });
      return { text: `--- ARCHIVO WORD: ${file.name} ---\n${res.value || ''}` };
    }
    throw new Error(`Para leer "${file.name}" (.docx) se necesita conexión a Internet o guardarlo como PDF.`);
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    if (typeof window.XLSX !== 'undefined') {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const chunks = wb.SheetNames.map(sheetName => {
        const csv = XLSX.utils.sheet_to_csv(wb.Sheets[sheetName]);
        return `[Hoja: ${sheetName}]\n${csv}`;
      });
      return { text: `--- ARCHIVO EXCEL: ${file.name} ---\n${chunks.join('\n\n')}` };
    }
    throw new Error(`Para leer "${file.name}" (.xlsx) se necesita conexión a Internet o guardarlo como CSV/PDF.`);
  }

  const txt = await file.text();
  return { text: `--- ARCHIVO: ${file.name} ---\n${txt.slice(0, 60000)}` };
}

function renderAiFilesList() {
  const box = document.getElementById('aiFilesList');
  box.innerHTML = '';
  aiState.files.forEach((file, idx) => {
    const chip = document.createElement('span');
    chip.className = 'ai-file-chip';
    chip.innerHTML = `<span>${escapeHtml(file.name)} (${formatBytes(file.size)})</span>`;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.title = 'Quitar archivo';
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      aiState.files.splice(idx, 1);
      renderAiFilesList();
    });
    chip.appendChild(rm);
    box.appendChild(chip);
  });
}

function addAiFiles(fileList) {
  const incoming = Array.from(fileList || []);
  if (!incoming.length) return;
  const maxTotalBytes = 18 * 1024 * 1024;
  let currentBytes = aiState.files.reduce((sum, f) => sum + f.size, 0);
  let skipped = 0;

  incoming.forEach(file => {
    const exists = aiState.files.some(f => f.name === file.name && f.size === file.size);
    if (exists) return;
    if (currentBytes + file.size > maxTotalBytes) {
      skipped++;
      return;
    }
    aiState.files.push(file);
    currentBytes += file.size;
  });

  renderAiFilesList();
  if (skipped > 0) {
    showToast('Algunos archivos superan el límite combinado de 18 MB por consulta.', 'warn');
  }
}

function renderAiModalState() {
  const hasKey = Boolean(appConfig.geminiApiKey && appConfig.geminiApiKey.trim());
  const details = document.getElementById('aiKeyDetails');
  const summary = document.getElementById('aiKeySummary');
  const keyInput = document.getElementById('aiApiKeyInput');
  const modelSel = document.getElementById('aiModelSelect');
  const syncChk = document.getElementById('aiSyncKeyCheckbox');

  keyInput.value = appConfig.geminiApiKey || '';
  modelSel.value = appConfig.geminiModel || DEFAULT_AI_MODEL;
  syncChk.checked = appConfig.syncAiKey !== false;

  if (hasKey) {
    summary.textContent = `✓ API Key de Gemini guardada (${appConfig.geminiModel || DEFAULT_AI_MODEL}) · Haz clic para cambiar`;
    details.open = false;
  } else {
    summary.textContent = '⚠ Configura aquí tu API Key gratuita de Google AI Studio (solo la primera vez)';
    details.open = true;
  }

  const mode = document.getElementById('aiActionMode').value;
  document.getElementById('aiNewCourseNameWrap').style.display = mode === 'create_course' ? 'flex' : 'none';
  document.getElementById('btnUndoAI').style.display = aiState.undoSnapshot ? 'inline-flex' : 'none';
  renderAiFilesList();
}

function renderAiProposalPreview(proposal) {
  const box = document.getElementById('aiPreviewContainer');
  const applyBtn = document.getElementById('btnApplyAI');
  if (!proposal) {
    box.style.display = 'none';
    box.innerHTML = '';
    applyBtn.style.display = 'none';
    return;
  }

  const lvlCount = proposal.levelCount === 5 ? 5 : 4;
  const weightSum = proposal.criteria.reduce((acc, c) => acc + Number(c.weight || 0), 0);
  const targetLabel = proposal.action === 'create_course'
    ? `Se creará una nueva pestaña: "${proposal.courseName}"`
    : `Se actualizará la pestaña actual ("${getActiveCourse().name}"${proposal.courseName && proposal.courseName !== getActiveCourse().name ? ` → "${proposal.courseName}"` : ''})`;

  box.style.display = 'block';
  box.innerHTML = `
    <div class="ai-preview-box">
      <div style="font-size:0.84rem; color:#065f46;">
        <strong>Propuesta lista para revisar:</strong> ${escapeHtml(proposal.summary || 'Rúbrica generada correctamente.')}
      </div>
      <div style="font-size:0.78rem; color:#047857;">
        <strong>Destino:</strong> ${escapeHtml(targetLabel)} · <strong>Escala:</strong> ${lvlCount} niveles · <strong>Criterios:</strong> ${proposal.criteria.length} · <strong>Suma de pesos:</strong> ${weightSum}%
      </div>
      <div class="ai-preview-list">
        ${proposal.criteria.map((c, idx) => `
          <div class="ai-preview-item">
            <strong>C${idx + 1}. ${escapeHtml(c.title)}</strong>
            <span class="pill-ce" style="margin-left:5px;">${escapeHtml(c.ce)}</span>
            <span class="pill-wt" style="margin-left:3px;">${c.weight}%</span>
            <div style="margin-top:4px; color:#475569; font-size:0.75rem;">
              <strong>N1:</strong> ${escapeHtml(c.levels[0] || '')}<br>
              ${lvlCount === 5 ? `<strong>N4:</strong> ${escapeHtml(c.levels[3] || '')}<br>` : ''}
              <strong>N${lvlCount}:</strong> ${escapeHtml(c.levels[lvlCount - 1] || '')}
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
  applyBtn.style.display = 'inline-flex';
}

async function runGeminiAssistant() {
  const apiKey = (appConfig.geminiApiKey || document.getElementById('aiApiKeyInput').value || '').trim();
  if (!apiKey) {
    document.getElementById('aiKeyDetails').open = true;
    showToast('Introduce y guarda primero tu API Key gratuita de Google AI Studio.', 'warn');
    return;
  }
  const promptText = document.getElementById('aiPromptInput').value.trim();
  if (!promptText && aiState.files.length === 0) {
    showToast('Escribe una instrucción o adjunta al menos un archivo.', 'warn');
    return;
  }

  const mode = document.getElementById('aiActionMode').value;
  const customNewName = document.getElementById('aiNewCourseName').value.trim();
  const model = appConfig.geminiModel || DEFAULT_AI_MODEL;
  const activeCourse = getActiveCourse();
  const activeLevelCount = getCourseLevelCount(activeCourse);

  const runBtn = document.getElementById('btnRunAI');
  const cancelBtn = document.getElementById('btnCancelAI');

  if (aiState.abortController) aiState.abortController.abort();
  const controller = new AbortController();
  aiState.abortController = controller;
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, AI_TIMEOUT_MS);

  aiState.busy = true;
  runBtn.disabled = true;
  runBtn.textContent = '⏳ Analizando con Gemini...';
  cancelBtn.style.display = 'inline-flex';
  renderAiProposalPreview(null);

  try {
    const cleanContext = {
      activeCourse: {
        name: activeCourse.name,
        cycle: activeCourse.cycle,
        subject: getCourseSubject(activeCourse),
        levelCount: activeLevelCount,
        criteria: activeCourse.criteria
      },
      otherCoursesNames: appState.courses.map(c => c.name),
      requestedAction: mode,
      requestedNewCourseName: customNewName || null
    };

    const systemPrompt = [
      'Eres un asistente pedagógico experto en Educación Primaria en la Comunidad de Madrid (LOMLOE, Decreto 61/2022, BOCM n.º 169) especializado en rúbricas objetivas, inclusivas y formativas de cuadernos (Lengua Castellana y Ciencias Sociales).',
      'Devuelve ÚNICAMENTE un objeto JSON válido con esta estructura exacta (sin bloques markdown ni texto extra):',
      '{',
      '  "summary": "Resumen breve en español de los cambios aplicados (máx. 2 frases)",',
      '  "action": "update_current" o "create_course",',
      '  "courseName": "Nombre del curso resultante",',
      '  "cycle": "ciclo1" o "ciclo2" o "ciclo3",',
      '  "subject": "lengua" o "sociales",',
      '  "levelCount": 4 o 5,',
      '  "criteria": [',
      '    {',
      '      "id": "c1",',
      '      "title": "Título claro del criterio",',
      '      "ce": "CE 5 (5.1) · Art. 5.b / CPSAA5",',
      '      "weight": 20,',
      '      "levels": ["Descriptor N1", "Descriptor N2", "Descriptor N3", "Descriptor N4 (y N5 si levelCount es 5)"]',
      '    }',
      '  ]',
      '}',
      'Reglas obligatorias:',
      '1. La suma de los "weight" de todos los criterios debe ser exactamente 100 (enteros positivos).',
      '2. La app soporta 4 niveles (N1 En inicio 1pt, N2 Necesita apoyo 4pts, N3 Adecuado 7pts, N4 Excelente 10pts) y 5 niveles (N1 En inicio 2pts, N2 Necesita apoyo 4pts, N3 Adecuado 6pts, N4 Avanzado 8pts, N5 Excelente 10pts).',
      '3. Incluye códigos exactos de Competencias Específicas y Criterios de Evaluación del Decreto 61/2022 (en Lengua: CE 4 (4.1), CE 5 (5.1), CE 9 (9.1), CE 9 (9.2); en Sociales cuando proceda: CE 1 (1.1), CE 1 (1.2), CE 1 (1.3), CE 2 (2.1; y 2.2 en 3.º ciclo), CE 3 (3.1, 3.2), CE 5 (5.1, 5.2)).',
      '4. Respeta estrictamente la progresión del ciclo para no mezclar contenidos: en Lengua, 1.º ciclo (Year 2 / 1.º–2.º EP) mantiene el carácter acompañado (5.1 y 9.2) y se limita a ortografía natural/fonética, separación de palabras, mayúscula inicial y punto final; 2.º ciclo trabaja ortografía reglada básica (b/v, g/j, ll/y, r/rr, h, c/qu, z/c, d/z, s/z) y puntuación básica sin exigir aún reglas completas de acentuación; 3.º ciclo aborda ortografía reglada, acentuación completa (agudas, llanas, esdrújulas, diptongos e hiatos), cohesión, sintaxis y revisión autónoma (9.2). En Sociales, 1.º ciclo se centra en entorno cercano/Comunidad de Madrid, nociones temporales básicas y convivencia; 2.º ciclo en geografía de España y Prehistoria–Edad Antigua (3.1/3.2); 3.º ciclo en España, Europa y mundo, Edad Media–Actualidad (3.1/3.2), Constitución/UE (5.1/5.2) y sostenibilidad (2.1/2.2).',
      '5. En criterios de presentación/legibilidad, formula descriptores inclusivos ("acorde a sus posibilidades individuales") que no penalicen dificultades grafomotoras.',
      '6. Si el docente pide 5 niveles, fija "levelCount": 5 con 5 descriptores; si pide 4 niveles, fija "levelCount": 4 con 4 descriptores; si no menciona cambiar de escala, conserva activeCourse.levelCount.',
      '7. Si requestedAction es "update_current", conserva los "id" existentes (c1, c2...) en los criterios que se mantengan o editen para no perder notas ya puestas; asigna nuevos IDs (c6, c7...) si añades criterios.',
      '8. Si se adjuntan archivos del centro, respeta sus criterios y terminología.'
    ].join('\n');

    const parts = [
      {
        text: `CONTEXTO ACTUAL DE LA APP (sin alumnado):\n${JSON.stringify(cleanContext, null, 2)}\n\nINSTRUCCIÓN DEL DOCENTE:\n${promptText || 'Adapta o crea la rúbrica siguiendo exactamente los criterios de los archivos adjuntos.'}`
      }
    ];

    for (const file of aiState.files) {
      const part = await prepareFileForGemini(file);
      parts.push(part);
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.25,
          responseMimeType: 'application/json'
        }
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const apiMsg = (data && data.error && data.error.message) ? data.error.message : `Error HTTP ${response.status}`;
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        throw new Error(`Clave no válida o sin permiso: ${apiMsg}`);
      }
      if (response.status === 429) {
        throw new Error('Límite temporal de peticiones gratuitas alcanzado. Espera 30 segundos o cambia a Gemini 3.5 Flash-Lite.');
      }
      if (response.status === 404) {
        throw new Error(`El modelo "${model}" no está disponible para esta clave. Selecciona otro modelo en la configuración.`);
      }
      throw new Error(apiMsg);
    }

    const rawText = data
      && data.candidates
      && data.candidates[0]
      && data.candidates[0].content
      && Array.isArray(data.candidates[0].content.parts)
      ? data.candidates[0].content.parts.map(p => p.text || '').join('')
      : '';

    if (!rawText) throw new Error('Gemini no devolvió texto. Intenta concretar un poco más la instrucción.');

    const cleanedJson = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = safeParseJSON(cleanedJson);
    if (!parsed.ok || !parsed.value || !Array.isArray(parsed.value.criteria) || !parsed.value.criteria.length) {
      throw new Error('La respuesta de la IA no tenía una tabla de criterios válida. Vuelve a intentarlo.');
    }

    const cycle = ['ciclo1', 'ciclo2', 'ciclo3'].includes(parsed.value.cycle)
      ? parsed.value.cycle
      : activeCourse.cycle;
    const subject = parsed.value.subject === 'sociales'
      ? 'sociales'
      : parsed.value.subject === 'lengua'
        ? 'lengua'
        : getCourseSubject(activeCourse);
    const firstCritLen = Array.isArray(parsed.value.criteria[0].levels) ? parsed.value.criteria[0].levels.length : 0;
    const proposedLevelCount = Number(parsed.value.levelCount) === 5 || firstCritLen === 5
      ? 5
      : Number(parsed.value.levelCount) === 4 || firstCritLen === 4
        ? 4
        : activeLevelCount;
    const finalAction = parsed.value.action === 'create_course' || mode === 'create_course'
      ? 'create_course'
      : 'update_current';
    const finalName = customNewName
      || (typeof parsed.value.courseName === 'string' && parsed.value.courseName.trim() ? parsed.value.courseName.trim() : activeCourse.name);

    aiState.pendingProposal = {
      summary: typeof parsed.value.summary === 'string' ? parsed.value.summary : 'Cambios preparados por Gemini.',
      action: finalAction,
      courseName: finalName,
      cycle,
      subject,
      levelCount: proposedLevelCount,
      criteria: sanitizeCriteria(parsed.value.criteria, cycle, proposedLevelCount, subject)
    };

    renderAiProposalPreview(aiState.pendingProposal);
    showToast('Propuesta lista. Revísala y pulsa "Aplicar y guardar cambios".', 'success');
  } catch (err) {
    if (err && err.name === 'AbortError') {
      showToast(
        timedOut
          ? 'La consulta superó los 60 segundos. Prueba con Gemini 3.5 Flash-Lite o con menos archivos.'
          : 'Consulta a Gemini cancelada.',
        'warn'
      );
    } else {
      showToast(err.message || 'Error al consultar Gemini Flash.', 'warn');
    }
  } finally {
    clearTimeout(timeoutId);
    aiState.abortController = null;
    aiState.busy = false;
    runBtn.disabled = false;
    runBtn.textContent = '✨ Generar propuesta';
    cancelBtn.style.display = 'none';
  }
}

function applyAiProposal() {
  const prop = aiState.pendingProposal;
  if (!prop) return;

  aiState.undoSnapshot = JSON.parse(JSON.stringify(appState));
  const lvlCount = prop.levelCount === 5 ? 5 : 4;

  if (prop.action === 'create_course') {
    const existingNames = new Set(appState.courses.map(c => c.name.toLowerCase()));
    let name = prop.courseName || 'Nuevo curso IA';
    if (existingNames.has(name.toLowerCase())) name = `${name} (IA)`;
    const created = {
      id: generateId('curso'),
      name,
      cycle: prop.cycle,
      subject: prop.subject || 'lengua',
      levelCount: lvlCount,
      criteria: prop.criteria,
      students: []
    };
    appState.courses.push(created);
    appState.activeCourseId = created.id;
    activeStudentId = null;
    persistState();
    renderAll();
    showToast(`Nueva pestaña "${name}" (${lvlCount} niveles) creada y guardada.`, 'success');
  } else {
    const course = getActiveCourse();
    course.levelCount = lvlCount;
    course.criteria = prop.criteria;
    course.cycle = prop.cycle;
    course.subject = prop.subject || getCourseSubject(course);
    if (lvlCount === 4) {
      course.students.forEach(st => {
        Object.keys(st.scores).forEach(k => {
          if (st.scores[k] > 4) st.scores[k] = 4;
        });
      });
    }
    if (prop.courseName && prop.courseName.trim()) {
      course.name = prop.courseName.trim();
    }
    persistState();
    renderAll();
    showToast(`"${course.name}" actualizado (${lvlCount} niveles) y guardado.`, 'success');
  }

  aiState.pendingProposal = null;
  renderAiProposalPreview(null);
  renderAiModalState();
  closeModal('modalAI');
}

function undoLastAiChange() {
  if (!aiState.undoSnapshot) return;
  appState = migrarDatos(aiState.undoSnapshot);
  aiState.undoSnapshot = null;
  activeStudentId = getActiveCourse().students[0] ? getActiveCourse().students[0].id : null;
  persistState();
  renderAll();
  renderAiModalState();
  showToast('Se deshizo el último cambio aplicado por la IA.', 'success');
}

// =====================================================================
// 7. EXPORTACIONES (CSV, EXCEL, DOCS, COPIAR, BACKUP JSON)
// =====================================================================
function buildCourseExportRows(course) {
  const lvlCount = getCourseLevelCount(course);
  const scale = getCourseScale(course);
  const headers = [
    'Alumnado / Código',
    ...course.criteria.map((c, i) => `C${i + 1} (${c.weight}%)`),
    'Nota (1-10)',
    'Calificación (Art. 22.2)',
    'Medidas acceso (Arts. 14-16)',
    'Fecha revisión',
    'Observaciones'
  ];
  const rows = course.students.map(st => {
    const res = computeStudentScore(st, course.criteria, lvlCount);
    const band = getQualitativeBand(res.score);
    return [
      st.name,
      ...course.criteria.map(c => {
        const raw = st.scores[c.id];
        if (!raw) return '';
        const lvl = Math.min(raw, lvlCount);
        return `N${lvl} (${scale.points[lvl]})`;
      }),
      res.score !== null ? res.score.toFixed(2) : '',
      res.score !== null ? band.label : 'Sin evaluar',
      st.adaptedAccess ? 'Sí' : 'No',
      formatShortDate(st.updatedAt),
      st.obs || ''
    ];
  });
  return { headers, rows };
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

function safeFileSlug(name) {
  return name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'curso';
}

function exportCSV() {
  const course = getActiveCourse();
  const { headers, rows } = buildCourseExportRows(course);
  const esc = v => `"${String(v).replace(/"/g, '""')}"`;
  const csv = '\uFEFF' + [headers, ...rows].map(r => r.map(esc).join(';')).join('\r\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `cuadernos_${safeFileSlug(course.name)}.csv`);
  showToast('CSV exportado listo para Google Sheets.', 'success');
}

function exportXLSX() {
  const course = getActiveCourse();
  if (typeof window.XLSX === 'undefined') {
    showToast('Sin conexión para cargar SheetJS. Usa CSV (Sheets) mientras estés sin red.', 'warn');
    return;
  }
  const { headers, rows } = buildCourseExportRows(course);
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  XLSX.utils.book_append_sheet(wb, ws, course.name.slice(0, 31));
  XLSX.writeFile(wb, `cuadernos_${safeFileSlug(course.name)}.xlsx`);
  showToast('Archivo Excel (.xlsx) descargado.', 'success');
}

function buildDocsHtml(course) {
  const { headers, rows } = buildCourseExportRows(course);
  const lvlCount = getCourseLevelCount(course);
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${escapeHtml(course.name)}</title>
    <style>body{font-family:Arial,sans-serif;font-size:10pt;}table{border-collapse:collapse;width:100%;}th,td{border:1px solid #000;padding:6px;text-align:left;}th{background:#e5e7eb;}</style>
    </head><body>
    <h2>Evaluación de Cuadernos · ${escapeHtml(course.name)}</h2>
    <p>Decreto 61/2022, de 13 de julio (BOCM n.º 169), Comunidad de Madrid · Escala de ${lvlCount} niveles</p>
    <table><thead><tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map(cell => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>
    </body></html>`;
}

function shortenCriterionLabel(title) {
  const cleaned = String(title || '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Criterio';
  return cleaned.length > 36 ? `${cleaned.slice(0, 35).trim()}…` : cleaned;
}

function openCuadernosCutouts() {
  const course = getActiveCourse();
  if (!course || !course.students.length) {
    showToast('No hay alumnado en este curso para generar recortables.', 'warn');
    return;
  }
  const lvlCount = getCourseLevelCount(course);
  const subjLabel = getCourseSubject(course) === 'sociales' ? 'Ciencias Sociales' : 'Lengua Castellana y Literatura';

  const mapped = course.students.map(st => {
    const res = computeStudentScore(st, course.criteria, lvlCount);
    const band = getQualitativeBand(res.score);
    const criteriaItems = course.criteria.map(c => {
      const raw = st.scores[c.id];
      if (!raw) return null;
      return {
        name: shortenCriterionLabel(c.title),
        level: Math.min(raw, lvlCount),
        maxLevel: lvlCount
      };
    }).filter(Boolean);
    return {
      id: st.id,
      studentName: st.name,
      taskTitle: subjLabel,
      modalityLabel: '',
      modalityKey: '',
      dateStr: formatShortDate(st.updatedAt),
      timestamp: st.updatedAt ? Date.parse(st.updatedAt) : 0,
      scoreText: res.score !== null ? `${res.score.toFixed(2).replace('.', ',')}/10` : '',
      gradeCode: res.score !== null ? band.short : '',
      gradeLabel: res.score !== null ? band.label : 'Sin evaluar',
      comment: st.obs || '',
      criteriaItems,
      hasScore: res.answered > 0
    };
  });

  const withData = mapped.filter(it => it.hasScore || String(it.comment || '').trim());
  openCutoutModal({
    appTitle: 'Rúbricas de Cuadernos',
    courseName: course.name,
    subtitle: `${subjLabel} · Decreto 61/2022 (Comunidad de Madrid) · Escala de ${lvlCount} niveles`,
    filePrefix: 'recortables_cuadernos',
    supportsTaskFilter: false,
    supportsModality: false,
    items: withData.length ? withData : mapped
  });
}

function exportDoc() {
  const course = getActiveCourse();
  const html = buildDocsHtml(course);
  downloadBlob(new Blob([html], { type: 'application/msword;charset=utf-8' }), `cuadernos_${safeFileSlug(course.name)}.doc`);
  showToast('Documento .doc descargado para Google Docs / Word.', 'success');
}

async function copyForDocs() {
  const course = getActiveCourse();
  const { headers, rows } = buildCourseExportRows(course);
  const plain = [headers, ...rows].map(r => r.join('\t')).join('\n');
  const html = buildDocsHtml(course);
  try {
    if (navigator.clipboard && window.ClipboardItem) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' })
        })
      ]);
    } else {
      await navigator.clipboard.writeText(plain);
    }
    showToast('Tabla copiada. Pégala directamente en Google Docs o Sheets.', 'success');
  } catch {
    showToast('No se pudo acceder al portapapeles en este navegador.', 'warn');
  }
}

// =====================================================================
// 8. COMPARTIR PLANTILLA LIMPIA (#rubrica= + JSON + PRINT PDF)
// =====================================================================
function buildCleanTemplateObject(course) {
  const lvlCount = getCourseLevelCount(course);
  return {
    type: 'cuadernos_rubrica_limpia',
    templateVersion: 3,
    name: course.name,
    cycle: course.cycle,
    subject: getCourseSubject(course),
    levelCount: lvlCount,
    criteria: course.criteria.map(c => ({
      id: c.id,
      title: c.title,
      ce: c.ce,
      weight: Number(c.weight),
      levels: c.levels.slice(0, lvlCount)
    }))
  };
}

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const pad = str.length % 4 ? '='.repeat(4 - (str.length % 4)) : '';
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function encodeTemplateToHashPayload(templateObj) {
  const json = JSON.stringify(templateObj);
  if (typeof CompressionStream !== 'undefined') {
    try {
      const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
      const buf = await new Response(stream).arrayBuffer();
      return 'gz.' + bytesToBase64Url(new Uint8Array(buf));
    } catch {
      // Fallback sin compresión
    }
  }
  const bytes = new TextEncoder().encode(json);
  return 'raw.' + bytesToBase64Url(bytes);
}

async function decodeTemplateFromHashPayload(payload) {
  if (payload.startsWith('gz.')) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Tu navegador no soporta descompresión gzip. Pide el archivo .json de la plantilla.');
    }
    const bytes = base64UrlToBytes(payload.slice(3));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const text = await new Response(stream).text();
    return JSON.parse(text);
  }
  if (payload.startsWith('raw.')) {
    const bytes = base64UrlToBytes(payload.slice(4));
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  const bytes = base64UrlToBytes(payload);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function importCleanTemplateAsNewCourse(tpl, sourceLabel = 'enlace compartido') {
  if (!tpl || typeof tpl !== 'object' || !Array.isArray(tpl.criteria) || !tpl.criteria.length) {
    throw new Error('La plantilla no tiene una estructura de criterios válida.');
  }
  const cycle = ['ciclo1', 'ciclo2', 'ciclo3'].includes(tpl.cycle) ? tpl.cycle : 'ciclo1';
  const subject = tpl.subject === 'sociales' ? 'sociales' : 'lengua';
  const lvlCount = Number(tpl.levelCount) === 5
    || (tpl.criteria[0] && Array.isArray(tpl.criteria[0].levels) && tpl.criteria[0].levels.length === 5)
    ? 5
    : 4;
  const baseName = (typeof tpl.name === 'string' && tpl.name.trim()) ? tpl.name.trim() : 'Rúbrica importada';
  const existingNames = new Set(appState.courses.map(c => c.name.toLowerCase()));
  let finalName = baseName;
  if (existingNames.has(finalName.toLowerCase())) {
    finalName = `${baseName} (copia)`;
  }
  const newCourse = {
    id: generateId('curso'),
    name: finalName,
    cycle,
    subject,
    levelCount: lvlCount,
    criteria: sanitizeCriteria(tpl.criteria, cycle, lvlCount, subject),
    students: []
  };
  appState.courses.push(newCourse);
  appState.activeCourseId = newCourse.id;
  activeStudentId = null;
  persistState();
  renderAll();
  showToast(`Plantilla importada desde ${sourceLabel} como nueva pestaña: "${newCourse.name}".`, 'success');
}

async function checkIncomingHashTemplate() {
  const hash = window.location.hash || '';
  const match = hash.match(/#rubrica=([^&]+)/);
  if (!match) return;
  const payload = decodeURIComponent(match[1]);
  try {
    const tpl = await decodeTemplateFromHashPayload(payload);
    importCleanTemplateAsNewCourse(tpl, 'enlace compartido');
  } catch (err) {
    showToast(err.message || 'No se pudo leer la plantilla compartida del enlace.', 'warn');
  } finally {
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }
}

async function openShareModal() {
  const course = getActiveCourse();
  const cleanTpl = buildCleanTemplateObject(course);
  const payload = await encodeTemplateToHashPayload(cleanTpl);
  const baseUrl = window.location.origin === 'null'
    ? `${window.location.href.split('#')[0]}`
    : `${window.location.origin}${window.location.pathname}`;
  const shareUrl = `${baseUrl}#rubrica=${payload}`;

  const output = document.getElementById('shareLinkOutput');
  output.value = shareUrl;
  const meta = document.getElementById('shareLinkMeta');
  const modeLabel = payload.startsWith('gz.') ? 'comprimido con gzip' : 'sin comprimir';
  meta.textContent = `Longitud del enlace: ${shareUrl.length} caracteres (${modeLabel}). Si tu app de mensajería recorta enlaces largos, usa "Descargar plantilla (.json)".`;
  openModal('modalShare');
}

function printRubric(cleanTemplateMode = false) {
  const course = getActiveCourse();
  const lvlCount = getCourseLevelCount(course);
  const scale = getCourseScale(course);
  const scaleTxt = Array.from({ length: lvlCount }, (_, i) => {
    const n = i + 1;
    const pts = scale.points[n];
    return `N${n} ${scale.labels[n]} (${pts} ${pts === 1 ? 'pt' : 'pts'})`;
  }).join(' · ');

  if (cleanTemplateMode) {
    const subjLabel = getCourseSubject(course) === 'sociales' ? 'Ciencias Sociales' : 'Lengua Castellana y Literatura';
    document.body.classList.add('print-clean-template');
    document.getElementById('printHeader').innerHTML = `
      <div class="print-header-left">
        <h2>Plantilla Limpia de Rúbrica</h2>
        <p class="print-header-course"><strong>${escapeHtml(course.name)}</strong> · ${escapeHtml(subjLabel)} · Escala de ${lvlCount} niveles</p>
        <p class="print-header-norm">Marco normativo: Decreto 61/2022, de 13 de julio (BOCM n.º 169), Comunidad de Madrid · ${escapeHtml(scaleTxt)}</p>
      </div>
      <div class="print-header-box">
        <div><span class="print-meta-label">Alumnado:</span> <span class="print-meta-blank"></span></div>
        <div><span class="print-meta-label">Fecha:</span> <span class="print-meta-blank"></span></div>
        <div class="print-meta-grade"><span class="print-meta-label">Valoración:</span> <span class="print-meta-blank"></span></div>
      </div>
    `;
  } else {
    document.body.classList.remove('print-clean-template');
    renderRubricTable();
  }
  window.print();
  setTimeout(() => {
    document.body.classList.remove('print-clean-template');
    renderRubricTable();
  }, 300);
}

// =====================================================================
// 9. FIREBASE AUTH + FIRESTORE (MÓDULO COMPARTIDO ../shared/firebase.js)
// =====================================================================
function updateSyncIndicator(mode, label) {
  const dot = document.getElementById('syncDot');
  const txt = document.getElementById('syncText');
  dot.className = `sync-dot ${mode}`;
  txt.textContent = label;
}

const cloudSync = createFirebaseSync({
  slug: SLUG,
  embeddedConfig: EMBEDDED_FIREBASE_CONFIG,
  getCustomConfig: () => appConfig.firebaseConfig,
  getState: () => appState,
  onRemotePrivateAi: remotePrivateAi => {
    if (remotePrivateAi && remotePrivateAi.apiKey && appConfig.syncAiKey !== false) {
      if (!appConfig.geminiApiKey || appConfig.geminiApiKey !== remotePrivateAi.apiKey) {
        appConfig.geminiApiKey = remotePrivateAi.apiKey;
        if (remotePrivateAi.model) appConfig.geminiModel = remotePrivateAi.model;
        saveConfig(appConfig);
      }
    }
  },
  getPrivateAiPayload: () => {
    if (appConfig.syncAiKey !== false && appConfig.geminiApiKey) {
      return {
        apiKey: appConfig.geminiApiKey,
        model: appConfig.geminiModel || DEFAULT_AI_MODEL
      };
    }
    return null;
  },
  onRemoteState: remoteData => {
    appState = migrarDatos(remoteData);
    persistState({ syncCloud: false });
    renderAll();
  },
  onSynced: () => {
    appConfig.lastSyncAt = new Date().toISOString();
    saveConfig(appConfig);
  },
  onStatusChange: (mode, label) => updateSyncIndicator(mode, label),
  onAuthChange: (user) => {
    renderCloudModal();
    refreshCoreData(user ? user.uid : null);
  },
  onPermissionDenied: () => {
    showToast('Nube reservada al titular. Tu trabajo continúa seguro en modo local en este dispositivo.', 'warn');
  }
});

async function signInTeacherCloud() {
  try {
    const result = await cloudSync.signInWithGoogle();
    if (!result.ok) {
      showToast('Añade primero la configuración de Firebase para activar la nube.', 'warn');
      return;
    }
    showToast('Sesión docente iniciada.', 'success');
  } catch (err) {
    showToast(`No se pudo iniciar sesión: ${err.code || err.message}`, 'warn');
  }
}

async function signOutTeacherCloud() {
  await cloudSync.signOut();
  showToast('Sesión cerrada. Sigues trabajando en modo local aislado.');
}

function renderCloudModal() {
  const banner = document.getElementById('cloudStatusBanner');
  const controls = document.getElementById('cloudAuthControls');
  const cfgInput = document.getElementById('firebaseConfigInput');
  const cfg = cloudSync.getEffectiveConfig();
  const user = cloudSync.getUser();

  cfgInput.value = appConfig.firebaseConfig ? JSON.stringify(appConfig.firebaseConfig, null, 2) : '';
  controls.innerHTML = '';

  if (user) {
    banner.className = 'notice-box notice-ok';
    banner.innerHTML = `<strong>Sincronización activa:</strong> conectado como <strong>${escapeHtml(user.email || user.uid)}</strong>. Los cambios se replican en tiempo real entre ordenador, tablet y móvil con respaldo local inmediato.`;
    const btnSync = document.createElement('button');
    btnSync.type = 'button';
    btnSync.className = 'btn btn-primary';
    btnSync.textContent = 'Sincronizar ahora';
    btnSync.addEventListener('click', () => cloudSync.pushNow().then(() => showToast('Nube actualizada.', 'success')));

    const btnOut = document.createElement('button');
    btnOut.type = 'button';
    btnOut.className = 'btn btn-danger';
    btnOut.textContent = 'Cerrar sesión';
    btnOut.addEventListener('click', signOutTeacherCloud);

    controls.append(btnSync, btnOut);
  } else if (cfg) {
    banner.className = 'notice-box';
    banner.innerHTML = '<strong>Modo local aislado:</strong> todos tus datos se guardan solo en este dispositivo (<code>cuadernos_datos</code>) sin consultar ni escribir en la nube. Si eres el titular, inicia sesión con Google para sincronizar tus dispositivos.';
    const btnIn = document.createElement('button');
    btnIn.type = 'button';
    btnIn.className = 'btn btn-primary';
    btnIn.textContent = 'Iniciar sesión docente (Google)';
    btnIn.addEventListener('click', signInTeacherCloud);
    controls.appendChild(btnIn);
  } else {
    banner.className = 'notice-box';
    banner.innerHTML = '<strong>Modo local aislado activo:</strong> la app funciona sin nube guardando todo en <code>cuadernos_datos</code>. Si deseas sincronización multidispositivo con tu propio proyecto Firebase, pega abajo tu <code>firebaseConfig</code>.';
  }
}

// =====================================================================
// 10. EVENTOS DE UI Y MODALES
// =====================================================================
function renderRosterList() {
  const course = getActiveCourse();
  const list = document.getElementById('rosterList');
  document.getElementById('rosterCount').textContent = course.students.length;
  list.innerHTML = '';
  if (!course.students.length) {
    list.innerHTML = '<div style="padding:8px; color:var(--muted); font-size:0.82rem;">No hay alumnos en este curso todavía.</div>';
    return;
  }
  course.students.forEach(st => {
    const row = document.createElement('div');
    row.className = 'roster-item';
    const supportTags = getStudentSupportTags(coreData, st.name, course.name);
    row.innerHTML = `<span class="roster-item-info"><span>${escapeHtml(st.name)}</span>${renderSupportChipsHtml(supportTags)}</span>`;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn-danger btn-sm';
    del.textContent = 'Quitar';
    del.addEventListener('click', () => {
      course.students = course.students.filter(x => x.id !== st.id);
      if (activeStudentId === st.id) activeStudentId = course.students[0] ? course.students[0].id : null;
      persistState();
      renderRosterList();
      renderAll();
    });
    row.appendChild(del);
    list.appendChild(row);
  });
}

function parseBulkNames(text) {
  return text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
}

function updateEditRubricWeightSum() {
  const body = document.getElementById('editRubricBody');
  const sum = Array.from(body.querySelectorAll('.edit-weight')).reduce((acc, el) => acc + Number(el.value || 0), 0);
  const sumEl = document.getElementById('editWeightSummary');
  sumEl.textContent = `Suma de pesos: ${sum}% ${sum === 100 ? '✓' : '(se recomienda 100%)'}`;
  sumEl.style.color = sum === 100 ? '#047857' : '#b45309';
}

function readDraftCriteriaFromEditor() {
  const cards = Array.from(document.querySelectorAll('#editRubricBody .crit-edit-card'));
  return cards.map((card, idx) => {
    const levelTextareas = Array.from(card.querySelectorAll('.edit-lvl-input'));
    return {
      id: card.dataset.critId || `c${idx + 1}`,
      title: card.querySelector('.edit-title').value.trim() || `Criterio ${idx + 1}`,
      ce: card.querySelector('.edit-ce').value.trim() || 'CE 5 (5.1)',
      weight: Math.max(0, Number(card.querySelector('.edit-weight').value || 0)),
      levels: levelTextareas.map(t => t.value.trim())
    };
  });
}

function buildEditCriterionCard(c, idx, lvlCount) {
  const scale = LEVEL_SCALES[lvlCount];
  const card = document.createElement('div');
  card.className = 'crit-edit-card';
  card.dataset.critId = c.id || generateId('c');
  const levelFieldsHtml = Array.from({ length: lvlCount }, (_, i) => {
    const n = i + 1;
    const pts = scale.points[n];
    return `
      <div class="field">
        <label>N${n} · ${escapeHtml(scale.labels[n])} (${pts} ${pts === 1 ? 'pt' : 'pts'})</label>
        <textarea class="edit-lvl-input" data-lvl-index="${i}">${escapeHtml(c.levels[i] || '')}</textarea>
      </div>
    `;
  }).join('');

  card.innerHTML = `
    <div class="crit-edit-row">
      <div class="field">
        <label>C${idx + 1} · Título del criterio</label>
        <input type="text" class="input edit-title" value="${escapeHtml(c.title)}">
      </div>
      <div class="field">
        <label>CE / Criterio prescriptivo</label>
        <input type="text" class="input edit-ce" value="${escapeHtml(c.ce)}">
      </div>
      <div class="field">
        <label>Peso (%)</label>
        <input type="number" min="0" max="100" class="input edit-weight" value="${c.weight}">
      </div>
      <button type="button" class="btn btn-danger btn-sm btn-remove-crit" title="Eliminar este criterio">✕</button>
    </div>
    <div class="crit-edit-levels">${levelFieldsHtml}</div>
  `;
  card.querySelector('.edit-weight').addEventListener('input', updateEditRubricWeightSum);
  card.querySelector('.btn-remove-crit').addEventListener('click', () => {
    const allCards = document.querySelectorAll('#editRubricBody .crit-edit-card');
    if (allCards.length <= 1) {
      showToast('La rúbrica debe tener al menos un criterio.', 'warn');
      return;
    }
    card.remove();
    updateEditRubricWeightSum();
  });
  return card;
}

function renderEditRubricCards(criteriaList, lvlCount) {
  const body = document.getElementById('editRubricBody');
  body.innerHTML = '';
  criteriaList.forEach((c, idx) => body.appendChild(buildEditCriterionCard(c, idx, lvlCount)));
  updateEditRubricWeightSum();
}

function openEditRubricModal() {
  const course = getActiveCourse();
  const lvlCount = getCourseLevelCount(course);
  document.getElementById('editRubricLevels').value = String(lvlCount);
  renderEditRubricCards(course.criteria, lvlCount);
  openModal('modalEditRubric');
}

function bindEvents() {
  // Cierre de modales
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close')));
  });
  document.querySelectorAll('.modal-backdrop').forEach(bg => {
    bg.addEventListener('click', e => { if (e.target === bg) bg.classList.remove('open'); });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.open').forEach(m => m.classList.remove('open'));
    }
  });

  // Asistente IA
  document.getElementById('btnOpenAI').addEventListener('click', () => {
    renderAiModalState();
    openModal('modalAI');
  });

  document.getElementById('btnToggleAiKey').addEventListener('click', () => {
    const inp = document.getElementById('aiApiKeyInput');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  document.getElementById('btnSaveAiKey').addEventListener('click', () => {
    const key = document.getElementById('aiApiKeyInput').value.trim();
    const model = document.getElementById('aiModelSelect').value;
    const syncKey = document.getElementById('aiSyncKeyCheckbox').checked;
    if (!key) {
      showToast('Pega tu API Key de Google AI Studio antes de guardar.', 'warn');
      return;
    }
    appConfig.geminiApiKey = key;
    appConfig.geminiModel = model;
    appConfig.syncAiKey = syncKey;
    saveConfig(appConfig);
    if (cloudSync.isConnected()) cloudSync.pushNow();
    renderAiModalState();
    showToast('Configuración de Gemini Flash guardada.', 'success');
  });

  document.getElementById('btnClearAiKey').addEventListener('click', () => {
    appConfig.geminiApiKey = '';
    saveConfig(appConfig);
    if (cloudSync.isConnected()) cloudSync.pushNow();
    renderAiModalState();
    showToast('API Key eliminada.');
  });

  document.getElementById('aiActionMode').addEventListener('change', renderAiModalState);

  const dropzone = document.getElementById('aiDropzone');
  const filesInput = document.getElementById('aiFilesInput');
  dropzone.addEventListener('click', () => filesInput.click());
  dropzone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); filesInput.click(); } });
  filesInput.addEventListener('change', e => {
    addAiFiles(e.target.files);
    e.target.value = '';
  });
  ['dragenter', 'dragover'].forEach(evt => {
    dropzone.addEventListener(evt, e => { e.preventDefault(); dropzone.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach(evt => {
    dropzone.addEventListener(evt, e => { e.preventDefault(); dropzone.classList.remove('dragover'); });
  });
  dropzone.addEventListener('drop', e => {
    if (e.dataTransfer && e.dataTransfer.files) addAiFiles(e.dataTransfer.files);
  });

  document.querySelectorAll('.ai-chip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById('aiPromptInput').value = btn.getAttribute('data-prompt') || '';
      if (btn.textContent.includes('Crear nuevo curso')) {
        document.getElementById('aiActionMode').value = 'create_course';
        renderAiModalState();
      }
    });
  });

  document.getElementById('btnRunAI').addEventListener('click', runGeminiAssistant);
  document.getElementById('btnCancelAI').addEventListener('click', () => {
    if (aiState.abortController) aiState.abortController.abort();
  });
  document.getElementById('btnApplyAI').addEventListener('click', applyAiProposal);
  document.getElementById('btnUndoAI').addEventListener('click', undoLastAiChange);

  // Cursos
  const btnSyncCore = document.getElementById('btnSyncCore');
  if (btnSyncCore) btnSyncCore.addEventListener('click', openCuadernosCoreSync);
  const btnSyncCoreInModal = document.getElementById('btnSyncCoreInModal');
  if (btnSyncCoreInModal) btnSyncCoreInModal.addEventListener('click', openCuadernosCoreSync);

  document.getElementById('btnAddCourse').addEventListener('click', () => {
    document.getElementById('newCourseName').value = '';
    document.getElementById('newCourseLevels').value = String(getCourseLevelCount(getActiveCourse()));
    populateNewCourseCoreGroups();
    openModal('modalAddCourse');
    setTimeout(() => document.getElementById('newCourseName').focus(), 50);
  });

  const newCourseCoreSel = document.getElementById('newCourseCoreGroup');
  if (newCourseCoreSel) {
    newCourseCoreSel.addEventListener('change', () => {
      const gid = newCourseCoreSel.value;
      if (!gid) return;
      const g = getActiveGroups(coreData || {}).find(x => x.id === gid);
      if (!g) return;
      const nameInput = document.getElementById('newCourseName');
      if (nameInput && !nameInput.value.trim()) {
        nameInput.value = `${g.name} · Lengua`;
      }
      const cycle = inferCycleFromCoreGroup(g);
      const tplSel = document.getElementById('newCourseTemplate');
      if (tplSel) tplSel.value = `lengua:${cycle}`;
    });
  }

  document.getElementById('btnConfirmAddCourse').addEventListener('click', () => {
    const name = document.getElementById('newCourseName').value.trim();
    const tpl = document.getElementById('newCourseTemplate').value;
    const lvlCount = Number(document.getElementById('newCourseLevels').value) === 5 ? 5 : 4;
    const coreGroupId = document.getElementById('newCourseCoreGroup') ? document.getElementById('newCourseCoreGroup').value : '';
    if (!name) {
      showToast('Escribe un nombre para la pestaña.', 'warn');
      return;
    }
    const active = getActiveCourse();
    let subject = getCourseSubject(active);
    let cycle = active.cycle;
    let criteria;

    if (tpl === 'duplicate') {
      criteria = sanitizeCriteria(JSON.parse(JSON.stringify(active.criteria)), cycle, lvlCount, subject);
    } else {
      const [tplSubj, tplCycle] = tpl.split(':');
      subject = tplSubj === 'sociales' ? 'sociales' : 'lengua';
      cycle = ['ciclo1', 'ciclo2', 'ciclo3'].includes(tplCycle) ? tplCycle : 'ciclo1';
      criteria = getCycleCriteria(cycle, lvlCount, subject);
    }

    const preloadedStudents = coreGroupId
      ? getStudentsByGroup(coreData, coreGroupId, { includeInactive: false }).map(cs => ({
          id: generateId('st'),
          name: cs.code,
          scores: {},
          obs: '',
          adaptedAccess: Array.isArray(cs.supportTags) && cs.supportTags.length > 0,
          adaptedAccessManual: false,
          updatedAt: null
        }))
      : [];

    const created = { id: generateId('curso'), name, cycle, subject, levelCount: lvlCount, criteria, students: preloadedStudents };
    appState.courses.push(created);
    appState.activeCourseId = created.id;
    activeStudentId = preloadedStudents[0] ? preloadedStudents[0].id : null;
    persistState();
    renderAll();
    closeModal('modalAddCourse');
    showToast(
      `Pestaña "${name}" (${lvlCount} niveles) creada${preloadedStudents.length ? ` con ${preloadedStudents.length} códigos` : ''}.`,
      'success'
    );
  });

  document.getElementById('btnRenameCourse').addEventListener('click', () => {
    const course = getActiveCourse();
    const next = prompt('Nuevo nombre para esta pestaña:', course.name);
    if (next && next.trim()) {
      course.name = next.trim();
      persistState();
      renderAll();
    }
  });

  document.getElementById('btnDeleteCourse').addEventListener('click', () => {
    if (appState.courses.length <= 1) {
      showToast('Debe quedar al menos una pestaña activa.', 'warn');
      return;
    }
    const course = getActiveCourse();
    if (!confirm(`¿Eliminar la pestaña "${course.name}" y todas sus evaluaciones?`)) return;
    appState.courses = appState.courses.filter(c => c.id !== course.id);
    appState.activeCourseId = appState.courses[0].id;
    activeStudentId = appState.courses[0].students[0] ? appState.courses[0].students[0].id : null;
    persistState();
    renderAll();
    showToast(`Pestaña "${course.name}" eliminada.`);
  });

  // Editar rúbrica manualmente (4 o 5 niveles + actualización a textos oficiales v5)
  document.getElementById('btnEditRubric').addEventListener('click', openEditRubricModal);

  document.getElementById('editRubricLevels').addEventListener('change', e => {
    const nextCount = Number(e.target.value) === 5 ? 5 : 4;
    const course = getActiveCourse();
    const draft = readDraftCriteriaFromEditor();
    const adapted = sanitizeCriteria(draft, course.cycle, nextCount, getCourseSubject(course));
    renderEditRubricCards(adapted, nextCount);
  });

  document.getElementById('btnApplyOfficialV5').addEventListener('click', () => {
    const course = getActiveCourse();
    const lvlCount = Number(document.getElementById('editRubricLevels').value) === 5 ? 5 : 4;
    const official = getCycleCriteria(course.cycle, lvlCount, getCourseSubject(course));
    renderEditRubricCards(official, lvlCount);
    showToast('Textos actualizados al Decreto 61/2022 (v5). Pulsa "Guardar cambios" para confirmar.', 'success');
  });

  document.getElementById('btnAddCriterionManual').addEventListener('click', () => {
    const body = document.getElementById('editRubricBody');
    const lvlCount = Number(document.getElementById('editRubricLevels').value) === 5 ? 5 : 4;
    const nextIdx = body.querySelectorAll('.crit-edit-card').length;
    const emptyCrit = {
      id: generateId('c'),
      title: 'Nuevo criterio',
      ce: 'CE 5 (5.1)',
      weight: 10,
      levels: lvlCount === 5
        ? ['Nivel en inicio.', 'Nivel necesita apoyo.', 'Nivel adecuado.', 'Nivel avanzado.', 'Nivel excelente.']
        : ['Nivel en inicio.', 'Nivel necesita apoyo.', 'Nivel adecuado.', 'Nivel excelente.']
    };
    body.appendChild(buildEditCriterionCard(emptyCrit, nextIdx, lvlCount));
    updateEditRubricWeightSum();
    body.scrollTop = body.scrollHeight;
  });

  document.getElementById('btnSaveRubricEdits').addEventListener('click', () => {
    const course = getActiveCourse();
    const nextLvlCount = Number(document.getElementById('editRubricLevels').value) === 5 ? 5 : 4;
    const draft = readDraftCriteriaFromEditor();
    course.levelCount = nextLvlCount;
    course.criteria = sanitizeCriteria(draft, course.cycle, nextLvlCount, getCourseSubject(course));
    if (nextLvlCount === 4) {
      course.students.forEach(st => {
        Object.keys(st.scores).forEach(k => {
          if (st.scores[k] > 4) st.scores[k] = 4;
        });
      });
    }
    persistState();
    renderAll();
    closeModal('modalEditRubric');
    showToast(`Criterios actualizados (${nextLvlCount} niveles) y guardados.`, 'success');
  });

  // Alumnado
  document.getElementById('studentSearch').addEventListener('input', e => {
    searchTerm = e.target.value;
    renderStudentControls();
    renderRubricTable();
    renderResultsTable();
    renderCharts();
  });

  document.getElementById('studentSelect').addEventListener('change', e => {
    activeStudentId = e.target.value || null;
    renderStudentControls();
    renderRubricTable();
    renderResultsTable();
    renderCharts();
  });

  document.getElementById('btnPrevStudent').addEventListener('click', () => {
    const list = getFilteredStudents(getActiveCourse());
    if (!list.length) return;
    const idx = list.findIndex(s => s.id === activeStudentId);
    activeStudentId = list[(idx - 1 + list.length) % list.length].id;
    renderAll();
  });

  document.getElementById('btnNextStudent').addEventListener('click', () => {
    const list = getFilteredStudents(getActiveCourse());
    if (!list.length) return;
    const idx = list.findIndex(s => s.id === activeStudentId);
    activeStudentId = list[(idx + 1) % list.length].id;
    renderAll();
  });

  document.getElementById('btnClearStudentScore').addEventListener('click', () => {
    const course = getActiveCourse();
    const st = course.students.find(s => s.id === activeStudentId);
    if (!st) return;
    if (!confirm(`¿Limpiar la puntuación y observaciones de "${st.name}"?`)) return;
    st.scores = {};
    st.obs = '';
    st.updatedAt = null;
    persistState();
    renderAll();
  });

  document.getElementById('studentObs').addEventListener('input', e => {
    const course = getActiveCourse();
    const st = course.students.find(s => s.id === activeStudentId);
    if (!st) return;
    st.obs = e.target.value;
    syncPrintObs(st.obs);
    st.updatedAt = new Date().toISOString();
    persistState();
  });

  document.getElementById('studentAdaptCheck').addEventListener('change', e => {
    const course = getActiveCourse();
    const st = course.students.find(s => s.id === activeStudentId);
    if (!st) return;
    st.adaptedAccess = e.target.checked;
    st.adaptedAccessManual = true;
    persistState();
    renderStudentControls();
    renderRubricTable();
    renderResultsTable();
  });

  document.getElementById('btnManageStudents').addEventListener('click', () => {
    document.getElementById('bulkStudentsInput').value = '';
    renderRosterList();
    openModal('modalStudents');
  });

  document.getElementById('btnAppendStudents').addEventListener('click', () => {
    const course = getActiveCourse();
    const names = parseBulkNames(document.getElementById('bulkStudentsInput').value);
    if (!names.length) return;
    const existing = new Set(course.students.map(s => s.name.toLowerCase()));
    let added = 0;
    names.forEach(name => {
      if (!existing.has(name.toLowerCase())) {
        course.students.push({ id: generateId('st'), name, scores: {}, obs: '', adaptedAccess: false, updatedAt: null });
        existing.add(name.toLowerCase());
        added++;
      }
    });
    if (!activeStudentId && course.students.length) activeStudentId = course.students[0].id;
    document.getElementById('bulkStudentsInput').value = '';
    persistState();
    renderRosterList();
    renderAll();
    showToast(`${added} registro(s) añadidos.`, 'success');
  });

  document.getElementById('btnReplaceStudents').addEventListener('click', () => {
    const course = getActiveCourse();
    const names = parseBulkNames(document.getElementById('bulkStudentsInput').value);
    if (!names.length) {
      showToast('Pega al menos un código o nombre para reemplazar el listado.', 'warn');
      return;
    }
    if (!confirm(`¿Reemplazar todo el alumnado actual de "${course.name}" por estos ${names.length} registros?`)) return;
    const unique = Array.from(new Set(names));
    course.students = unique.map(name => ({ id: generateId('st'), name, scores: {}, obs: '', adaptedAccess: false, updatedAt: null }));
    activeStudentId = course.students[0] ? course.students[0].id : null;
    document.getElementById('bulkStudentsInput').value = '';
    persistState();
    renderRosterList();
    renderAll();
    showToast(`Listado reemplazado (${unique.length} registros).`, 'success');
  });

  // Exportaciones
  document.getElementById('btnExportCSV').addEventListener('click', exportCSV);
  document.getElementById('btnExportXLSX').addEventListener('click', exportXLSX);
  document.getElementById('btnExportDoc').addEventListener('click', exportDoc);
  document.getElementById('btnCopyDocs').addEventListener('click', copyForDocs);
  document.getElementById('btnExportCutouts').addEventListener('click', openCuadernosCutouts);

  document.getElementById('btnExportJSON').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(appState, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `${SLUG}_backup_${new Date().toISOString().slice(0, 10)}.json`);
    showToast('Copia de seguridad completa descargada.', 'success');
  });

  document.getElementById('btnImportJSON').addEventListener('click', () => {
    document.getElementById('fileImportJSON').click();
  });

  document.getElementById('fileImportJSON').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed && parsed.type === 'cuadernos_rubrica_limpia') {
        importCleanTemplateAsNewCourse(parsed, 'archivo JSON');
        return;
      }
      if (!confirm('¿Restaurar esta copia completa? Reemplazará tus cursos locales actuales.')) return;
      appState = migrarDatos(parsed);
      activeStudentId = getActiveCourse().students[0] ? getActiveCourse().students[0].id : null;
      persistState();
      renderAll();
      showToast('Copia JSON restaurada correctamente.', 'success');
    } catch {
      showToast('El archivo JSON seleccionado no es válido.', 'warn');
    }
  });

  // Compartir plantilla limpia
  document.getElementById('btnShareTemplate').addEventListener('click', openShareModal);
  document.getElementById('btnPrintCurrent').addEventListener('click', () => printRubric(false));
  document.getElementById('btnPrintCleanTemplate').addEventListener('click', () => {
    closeModal('modalShare');
    printRubric(true);
  });

  document.getElementById('btnCopyShareLink').addEventListener('click', async () => {
    const link = document.getElementById('shareLinkOutput').value;
    try {
      await navigator.clipboard.writeText(link);
      showToast('Enlace de plantilla limpia copiado al portapapeles.', 'success');
    } catch {
      document.getElementById('shareLinkOutput').select();
      document.execCommand('copy');
      showToast('Enlace copiado.', 'success');
    }
  });

  document.getElementById('btnDownloadCleanTemplate').addEventListener('click', () => {
    const course = getActiveCourse();
    const tpl = buildCleanTemplateObject(course);
    const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `plantilla_${safeFileSlug(course.name)}.json`);
    showToast('Plantilla limpia (.json) descargada sin datos de alumnado.', 'success');
  });

  document.getElementById('btnImportCleanTemplate').addEventListener('click', () => {
    document.getElementById('fileImportTemplate').click();
  });

  document.getElementById('fileImportTemplate').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const tpl = JSON.parse(await file.text());
      importCleanTemplateAsNewCourse(tpl, 'archivo .json');
      closeModal('modalShare');
    } catch (err) {
      showToast(err.message || 'Archivo de plantilla no válido.', 'warn');
    }
  });

  // Nube / Firebase
  document.getElementById('btnSyncStatus').addEventListener('click', () => {
    renderCloudModal();
    openModal('modalCloud');
  });

  document.getElementById('btnSaveFirebaseConfig').addEventListener('click', async () => {
    const raw = document.getElementById('firebaseConfigInput').value.trim();
    const parsed = safeParseJSON(raw);
    if (!parsed.ok || !parsed.value || !parsed.value.apiKey || !parsed.value.projectId) {
      showToast('Pega un JSON válido con apiKey, authDomain y projectId.', 'warn');
      return;
    }
    appConfig.firebaseConfig = parsed.value;
    saveConfig(appConfig);
    renderCloudModal();
    if (cloudSync.hasApp()) {
      showToast('Configuración guardada. Recargando para conectar con el nuevo proyecto...', 'success');
      setTimeout(() => window.location.reload(), 900);
    } else {
      showToast('Configuración de Firebase guardada. Ya puedes iniciar sesión.', 'success');
    }
  });

  document.getElementById('btnClearFirebaseConfig').addEventListener('click', async () => {
    await signOutTeacherCloud();
    appConfig.firebaseConfig = null;
    saveConfig(appConfig);
    renderCloudModal();
    showToast('Configuración personalizada eliminada.');
  });

  // Controles de progresión y cortes fechados
  const progStuSel = document.getElementById('progStudentSelect');
  if (progStuSel) {
    progStuSel.addEventListener('change', e => {
      progStudentFilter = e.target.value;
      renderCharts();
    });
  }
  const progTermSel = document.getElementById('progTermSelect');
  if (progTermSel) {
    progTermSel.addEventListener('change', e => {
      progTermFilter = e.target.value;
      renderCharts();
    });
  }
  const openRevsModal = () => {
    const course = getActiveCourse();
    const dateInput = document.getElementById('revDateInput');
    const labelInput = document.getElementById('revLabelInput');
    if (dateInput && !dateInput.value) dateInput.value = toDateKey(Date.now());
    if (labelInput) labelInput.value = `Corte ${(course.revisions || []).length + 1}`;
    renderRevisionsList();
    openModal('modalRevisions');
  };
  const btnSaveRev = document.getElementById('btnSaveRevision');
  if (btnSaveRev) btnSaveRev.addEventListener('click', openRevsModal);
  const btnManageRev = document.getElementById('btnManageRevisions');
  if (btnManageRev) btnManageRev.addEventListener('click', openRevsModal);
  const btnConfirmRev = document.getElementById('btnConfirmSaveRevision');
  if (btnConfirmRev) {
    btnConfirmRev.addEventListener('click', () => {
      const course = getActiveCourse();
      const lvlCount = getCourseLevelCount(course);
      const label = (document.getElementById('revLabelInput').value || '').trim() || `Corte ${(course.revisions || []).length + 1}`;
      const date = document.getElementById('revDateInput').value || toDateKey(Date.now());
      const term = document.getElementById('revTermInput').value || 'T1';
      const studentScores = {};
      let withAny = 0;
      course.students.forEach(s => {
        const sc = {};
        Object.entries(s.scores || {}).forEach(([cid, v]) => {
          const n = Number(v);
          if ([1, 2, 3, 4, 5].includes(n)) sc[cid] = Math.min(n, lvlCount);
        });
        if (Object.keys(sc).length > 0) {
          studentScores[s.id] = sc;
          withAny++;
        }
      });
      if (withAny === 0) {
        showToast('Evalúa al menos a un alumno antes de guardar un corte.', 'warn');
        return;
      }
      if (!Array.isArray(course.revisions)) course.revisions = [];
      course.revisions.push({
        id: generateId('rev'),
        label,
        date,
        term,
        levelCount: lvlCount,
        rubricSignature: computeCourseRubricSignature(course),
        criteriaSnapshot: course.criteria.map(c => ({ id: c.id, title: c.title, weight: Number(c.weight) || 0 })),
        studentScores,
        createdAt: new Date().toISOString()
      });
      course.revisions.sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt).localeCompare(String(b.createdAt)));
      persistState();
      renderRevisionsList();
      renderCharts();
      showToast(`Corte «${label}» guardado (${withAny} códigos).`, 'success');
    });
  }
}

// =====================================================================
// 11. REGISTRO DE SERVICE WORKER Y ACTUALIZACIONES AUTOMÁTICAS
// =====================================================================
function registerPWAUpdater() {
  if (!('serviceWorker' in navigator) || window.location.protocol === 'file:') return;

  let hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  const registerSW = () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then(registration => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            registration.update().catch(() => {});
          }
        });
      })
      .catch(() => {});
  };

  if (document.readyState === 'complete') {
    registerSW();
  } else {
    window.addEventListener('load', registerSW);
  }
}

// =====================================================================
// 12. ARRANQUE
// =====================================================================
mountAppSwitcher({ currentSlug: SLUG });
onThemeChange(() => {
  renderCharts();
});
bindEvents();
renderAll();
refreshCoreData(null);
if (boot.notice) showToast(boot.notice, boot.warn ? 'warn' : 'success');

checkIncomingHashTemplate();
window.addEventListener('hashchange', checkIncomingHashTemplate);

if (document.readyState === 'complete') {
  renderCharts();
} else {
  window.addEventListener('load', () => renderCharts());
}

if (cloudSync.getEffectiveConfig()) {
  cloudSync.ensureInitialized().catch(() => {
    updateSyncIndicator('local', 'Modo local aislado');
  });
}

registerPWAUpdater();
