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

function populateNewProjCoreGroups() {
  const sel = $('new-proj-core-group');
  if (!sel) return;
  const groups = getActiveGroups(coreData || {});
  sel.innerHTML = '<option value="">Copiar del proyecto actual</option>' +
    groups.map((g) => {
      const cnt = getStudentsByGroup(coreData, g.id, { includeInactive: false }).length;
      return `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${cnt} códigos)</option>`;
    }).join('');
}

function refreshCoreData(uid = null) {
  return fetchCoreDataForApp({ uid })
    .then((data) => {
      coreData = data;
      populateNewProjCoreGroups();
      if (ui.activeView === 'projects') renderProjectsView();
      else if (ui.activeView === 'evaluate') renderEvaluateView();
      return data;
    })
    .catch(() => coreData);
}

function openProyectosCoreSync() {
  const proj = getActiveProject();
  if (!proj) return;
  openCoreSyncPreviewModal({
    appTitle: `Proyectos (${proj.title})`,
    coreData,
    computePreview(selectedGroups) {
      const existing = new Set((proj.studentPool || []).map((c) => c.toLowerCase()));
      const lines = [];
      selectedGroups.forEach((g) => {
        const list = getStudentsByGroup(coreData, g.id, { includeInactive: false });
        const toAdd = list.filter((cs) => !existing.has(cs.code.toLowerCase())).length;
        lines.push(`«${g.name}»: +${toAdd} código(s) nuevo(s) al pool de «${proj.title}».`);
      });
      return { lines };
    },
    onConfirm(selectedGroups) {
      const existing = new Set((proj.studentPool || []).map((c) => c.toLowerCase()));
      let added = 0;
      selectedGroups.forEach((g) => {
        getStudentsByGroup(coreData, g.id, { includeInactive: false }).forEach((cs) => {
          if (!existing.has(cs.code.toLowerCase())) {
            proj.studentPool.push(cs.code);
            existing.add(cs.code.toLowerCase());
            added++;
          }
        });
      });
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      showToast(`Sincronizado: +${added} código(s) añadidos al proyecto.`);
    }
  });
}

// ============================================================================
// CONSTANTES DE AISLAMIENTO POR SLUG ('proyectos')
// ============================================================================
const SLUG = 'proyectos';
const SCHEMA_VERSION = 1;
const STORAGE_KEY_DATA = `${SLUG}_datos`;
const STORAGE_KEY_CONFIG = `${SLUG}_config`;
const STORAGE_KEY_PRIVATE_AI = `${SLUG}_private_ai`;
const STORAGE_KEY_CORRUPT = `${SLUG}_corrupto_backup`;
const DEFAULT_AI_MODEL = 'gemini-3.8-flash';
const DEFAULT_PROJECT_ID = 'proj_3ep_rios_demo';

const AREAS = ['Sociales', 'Proyecto interdisciplinar', 'Otra'];
const TERMS = ['T1', 'T2', 'T3'];
const ADAPTATIONS = ['Estándar', 'Apoyo / DUA', 'DEA', 'ACNEE'];
const REPORTS_BLOCKS = [
  { id: 'contenidos', label: 'Contenidos (Ass.)' },
  { id: 'fuentes', label: 'Fuentes / Indagación' },
  { id: 'cuaderno', label: 'Cuaderno / Presentación' },
  { id: 'exposicion', label: 'Exposición oral' },
  { id: 'participacion', label: 'Participación / Rol' },
  { id: 'comportamiento', label: 'Comportamiento / Convivencia' }
];

const GRADE_CATALOG = [
  { grade: '1º EP', cycle: '1º Ciclo', focus: 'Entorno madrileño, vida cotidiana, paisajes cercanos, medida básica del tiempo y normas de convivencia.' },
  { grade: '2º EP', cycle: '1º Ciclo', focus: 'Comunidad de Madrid, servicios y profesiones del entorno, fuentes orales familiares y movilidad segura.' },
  { grade: '3º EP', cycle: '2º Ciclo', focus: 'Geografía física y política de España, mapas, climas, Prehistoria e inicio de la indagación en fuentes.' },
  { grade: '4º EP', cycle: '2º Ciclo', focus: 'España y Comunidades Autónomas, Prehistoria y Edad Antigua (Hispania), instituciones y consumo responsable.' },
  { grade: '5º EP', cycle: '3º Ciclo', focus: 'Geografía de España y Europa (TIG), Edad Media y Moderna, diversidad cultural y ODS.' },
  { grade: '6º EP', cycle: '3º Ciclo', focus: 'Europa y el mundo, Edad Contemporánea, Constitución de 1978, instituciones de la UE y huella ecológica.' }
];

// ============================================================================
// MARCO CURRICULAR DECRETO 61/2022 (docs/curriculo/sociales-ep.md + lengua-ep.md)
// ============================================================================
const DECRETO_SOCIALES_BY_CYCLE = {
  '1º Ciclo': `
NORMATIVA: Decreto 61/2022 (BOCM n.º 169, 18/07/2022) - Comunidad de Madrid.
ÁREA: Ciencias Sociales + Exposición Oral (Lengua) - PRIMER CICLO (1º y 2º EP).
PROGRESIÓN: Entorno madrileño y vida cotidiana (Comunidad de Madrid, paisajes, agua, tiempo atmosférico, orden temporal cotidiano, historia local/familiar, servicios y seguridad vial).
CRITERIOS SOCIALES:
- CE 1 (1.1, 1.2, 1.3): Indagación pautada sobre el medio, conexiones sencillas y respeto al patrimonio natural/cultural.
- CE 2 (2.1): Estilos de vida responsables y cuidado del agua, suelo y entorno.
- CE 3 (3.1, 3.2): Ordenación temporal de hechos cercanos y formas de vida del pasado con referentes de igualdad.
- CE 4 (4.1, 4.2): Manifestaciones culturales del entorno, diversidad, respeto e igualdad.
- CE 5 (5.1, 5.2, 5.3): Acuerdos democráticos, responsabilidades individuales, instituciones cercanas y movilidad segura.
CRITERIOS EXPOSICIÓN ORAL / INDAGACIÓN (Lengua EP):
- CE 3.1 y 3.2: Textos orales coherentes con planificación acompañada, recursos no verbales elementales y escucha activa/cortesía.
- CE 6.2: Compartir resultados de investigación sencilla grupal realizada de manera acompañada.
- CE 10.2: Escucha activa, comunicación asertiva y diálogo con acompañamiento.
NO exigir reglas avanzadas de acentuación, citas bibliográficas complejas ni Edad Media/Europa.
CALIFICACIONES (Art. 22.2): IN (<5), SU (5-5.99), BI (6-6.99), NT (7-8.99), SB (9-10).`,

  '2º Ciclo': `
NORMATIVA: Decreto 61/2022 (BOCM n.º 169, 18/07/2022) - Comunidad de Madrid.
ÁREA: Ciencias Sociales + Exposición Oral (Lengua) - SEGUNDO CICLO (3º y 4º EP).
PROGRESIÓN: Conjunto de España (relieve, ríos, vertientes, climas, Comunidades Autónomas, sectores productivos) + Prehistoria y Edad Antigua (Paleolítico, Neolítico, Metales, prerromanos, Hispania romana).
CRITERIOS SOCIALES:
- CE 1 (1.1, 1.2, 1.3): Indagación con herramientas/mapas, conexiones entre elementos del medio y protección del patrimonio.
- CE 2 (2.1): Problemas sociales/medioambientales, cambios humanos en el medio y propuestas responsables.
- CE 3 (3.1, 3.2): Prehistoria hasta Edad Antigua (causalidad, simultaneidad, sucesión) y grupos sociales con igualdad.
- CE 4 (4.1, 4.2): Diversidad cultural, migraciones y referentes de igualdad.
- CE 5 (5.1, 5.2, 5.3): Responsabilidades y acuerdos democráticos escolares, administraciones/servicios públicos y seguridad vial.
CRITERIOS EXPOSICIÓN ORAL / INDAGACIÓN (Lengua EP):
- CE 3.1 y 3.2: Exposiciones coherentes planificadas con prosodia y gestos básicos; escucha activa y cortesía.
- CE 6.1 y 6.2: Localizar, seleccionar y contrastar información de fuentes (incluido digital) y compartir investigación grupal acompañada.
- CE 10.2: Escucha activa, asertividad, consenso y diálogo.
CALIFICACIONES (Art. 22.2): IN (<5), SU (5-5.99), BI (6-6.99), NT (7-8.99), SB (9-10).`,

  '3º Ciclo': `
NORMATIVA: Decreto 61/2022 (BOCM n.º 169, 18/07/2022) - Comunidad de Madrid.
ÁREA: Ciencias Sociales + Exposición Oral (Lengua) - TERCER CICLO (5º y 6º EP).
PROGRESIÓN: Entorno físico y social de Europa y el mundo (TIG, demografía, migraciones) + Edad Media, Moderna y Contemporánea + Constitución de 1978, instituciones de la UE, ODS y huella ecológica.
CRITERIOS SOCIALES (Nota: en 3º ciclo existe 2.2 y NO existe 5.3):
- CE 1 (1.1, 1.2, 1.3): Análisis del medio con herramientas/TIG, conexiones y acciones de conservación del patrimonio.
- CE 2 (2.1, 2.2): Estilos de vida consecuentes; búsqueda, contraste y evaluación de propuestas ante retos sociales y medioambientales.
- CE 3 (3.1, 3.2): Causalidad, simultaneidad y sucesión desde la Edad Media hasta la actualidad; memoria democrática e igualdad.
- CE 4 (4.1, 4.2): Procesos geográficos/históricos/culturales, empatía, diversidad y rechazo a la discriminación.
- CE 5 (5.1, 5.2): Resolución pacífica de conflictos, derechos/deberes Constitución y UE, órganos de gobierno (municipio, CCAA, Estado, UE).
CRITERIOS EXPOSICIÓN ORAL / INDAGACIÓN (Lengua EP):
- CE 3.1 y 3.2: Exposiciones autónomas, fluidas y con registro formal sencillo; cooperación conversacional y escucha activa.
- CE 6.1 y 6.2: Contraste crítico de fuentes variadas citándolas y comunicación creativa del proceso de investigación grupal.
- CE 10.2: Deliberación argumentada, escucha activa y comunicación asertiva.
CALIFICACIONES (Art. 22.2): IN (<5), SU (5-5.99), BI (6-6.99), NT (7-8.99), SB (9-10).`
};

// Escalas de 4 y 5 niveles SIEMPRE con N2 = Necesita apoyo
const DEFAULT_LABELS_5 = ['No iniciado', 'Necesita apoyo', 'Adecuado', 'Notable', 'Excelente'];
const DEFAULT_LABELS_4 = ['No iniciado', 'Necesita apoyo', 'Adecuado', 'Excelente'];

function buildDefaultRoles() {
  return [
    { id: 'role_coord', name: 'Coordinador/a', duty: 'Organiza turnos, recuerda el objetivo y anima al equipo.' },
    { id: 'role_portavoz', name: 'Portavoz', duty: 'Presenta las conclusiones del equipo y plantea dudas al docente.' },
    { id: 'role_secre', name: 'Secretario/a', duty: 'Toma notas, recoge ideas y revisa el cuaderno o mural.' },
    { id: 'role_tiempo', name: 'Control de tiempo/material', duty: 'Vigila el tiempo disponible y cuida el material común.' }
  ];
}

function buildDefaultRubricForCycle(cycle, kind) {
  const is1 = cycle === '1º Ciclo';
  const is3 = cycle === '3º Ciclo';

  if (kind === 'product') {
    const scopeLabel = is1 ? 'entorno madrileño y vida cotidiana' : is3 ? 'Europa/mundo e historia desde la Edad Media' : 'España, Prehistoria y Edad Antigua';
    const ceCont = is1 ? 'Sociales CE 1.1, 1.2, 3.1' : is3 ? 'Sociales CE 1.1, 2.2, 3.1' : 'Sociales CE 1.1, 1.2, 3.1';
    const ceFuen = is1 ? 'Sociales CE 1.1 · Lengua CE 6.2' : is3 ? 'Sociales CE 1.1, 2.2 · Lengua CE 6.1' : 'Sociales CE 1.1 · Lengua CE 6.1';
    const ceCuad = is1 ? 'Lengua CE 5.1 · Sociales CE 1.3' : is3 ? 'Lengua CE 5.1, 6.2 · Sociales CE 1.3' : 'Lengua CE 5.1 · Sociales CE 1.3';
    const ceExpo = is1 ? 'Lengua CE 3.1 · Sociales CE 4.1' : is3 ? 'Lengua CE 3.1, 3.2 · Sociales CE 5.1' : 'Lengua CE 3.1 · Sociales CE 1.2';

    return {
      title: `Producto Final · ${cycle} EP`,
      levelLabels: [...DEFAULT_LABELS_5],
      criteria: [
        {
          id: 'prod_contenidos',
          name: 'Comprensión de contenidos',
          weight: 35,
          curriculumRef: ceCont,
          reportsBlock: 'contenidos',
          levels: [
            `No identifica ideas básicas sobre ${scopeLabel} ni con guía.`,
            `Reconoce 1–2 conceptos de ${scopeLabel} solo con apoyo guiado.`,
            `Explica las ideas principales de ${scopeLabel} con un ejemplo.`,
            is3 ? `Relaciona causas, consecuencias y etapas de ${scopeLabel} con datos.` : `Relaciona conceptos clave de ${scopeLabel} con ejemplos claros.`,
            is3 ? `Integra hechos, cronología y contexto de ${scopeLabel} con rigor.` : `Conecta ideas de ${scopeLabel} y aporta ejemplos propios precisos.`
          ]
        },
        {
          id: 'prod_fuentes',
          name: 'Calidad y uso de fuentes',
          weight: 20,
          curriculumRef: ceFuen,
          reportsBlock: 'fuentes',
          levels: [
            'No emplea los materiales dados ni responde a las preguntas guía.',
            'Localiza datos sueltos en una fuente sencilla solo con acompañamiento.',
            is1 ? 'Extrae datos básicos de imágenes o textos breves con guía.' : 'Selecciona datos relevantes de 2 fuentes adecuadas al tema.',
            is3 ? 'Contrasta fuentes fiables, cita procedencia y sintetiza ideas.' : 'Organiza datos de fuentes variadas y los expresa con sus palabras.',
            is3 ? 'Evalúa fiabilidad, integra mapas/gráficos (TIG) y cita con rigor.' : 'Combina mapas, imágenes y textos sin copiar de forma literal.'
          ]
        },
        {
          id: 'prod_cuaderno',
          name: 'Cuaderno y presentación',
          weight: 20,
          curriculumRef: ceCuad,
          reportsBlock: 'cuaderno',
          levels: [
            'Entrega incompleta o desordenada acorde a sus posibilidades individuales.',
            'Faltan apartados o estructura básica acorde a sus posibilidades individuales.',
            'Apartados completos y lectura clara acorde a sus posibilidades individuales.',
            'Esquemas claros, ortografía cuidada y orden acorde a sus posibilidades individuales.',
            'Soporte estructurado, limpio y revisado acorde a sus posibilidades individuales.'
          ]
        },
        {
          id: 'prod_exposicion',
          name: 'Exposición oral del producto',
          weight: 25,
          curriculumRef: ceExpo,
          reportsBlock: 'exposicion',
          levels: [
            'No expone su parte ni con apoyo visual o preguntas guía.',
            'Lee o recita con volumen bajo; requiere guía para seguir el guion.',
            'Comunica sus ideas básicas con volumen audible y apoyo visual.',
            is3 ? 'Expone con fluidez, registro formal sencillo y responde preguntas.' : 'Explica con orden, voz clara y vocabulario propio del tema.',
            is3 ? 'Oratoria segura: argumenta con datos y gestiona turnos de preguntas.' : 'Exposición clara, expresiva y precisa sin lectura literal.'
          ]
        }
      ]
    };
  }

  // Teamwork / comportamiento cooperativo
  const cePart = is1 ? 'Sociales CE 5.1 · Lengua CE 10.2' : 'Sociales CE 5.1 · Lengua CE 3.2, 10.2';
  const ceRol = 'Sociales CE 5.1 (Responsabilidad)';
  const ceResp = is1 ? 'Sociales CE 4.2 · Lengua CE 3.2' : is3 ? 'Sociales CE 4.2, 5.1 · Lengua CE 10.2' : 'Sociales CE 4.2 · Lengua CE 10.2';
  const ceConf = is1 ? 'Sociales CE 5.1 (Acuerdos)' : 'Sociales CE 5.1 (Resolución pacífica)';
  const ceComp = is1 ? 'Sociales CE 2.1, 5.1' : 'Sociales CE 1.3, 5.1';

  return {
    title: `Trabajo en Equipo y Comportamiento · ${cycle} EP`,
    levelLabels: [...DEFAULT_LABELS_5],
    criteria: [
      {
        id: 'team_participacion',
        name: 'Participación equitativa',
        weight: 25,
        curriculumRef: cePart,
        reportsBlock: 'participacion',
        levels: [
          'No interviene o acapara la tarea impidiendo participar al equipo.',
          'Requiere avisos frecuentes para sumarse o compartir la palabra.',
          'Realiza su parte y permite intervenir al resto del equipo.',
          'Aporta ideas pertinentes y da paso a otros compañeros.',
          'Promueve el reparto equilibrado e integra todas las voces del grupo.'
        ]
      },
      {
        id: 'team_rol',
        name: 'Cumplimiento del rol',
        weight: 20,
        curriculumRef: ceRol,
        reportsBlock: 'participacion',
        levels: [
          'No ejecuta las tareas propias de su rol asignado.',
          'Cumple su rol solo cuando se le recuerda cada paso.',
          'Desempeña las funciones básicas de su rol con pauta visible.',
          'Sostiene su rol con constancia y apoya al equipo cuando hace falta.',
          'Ejerce su rol con iniciativa y anticipa necesidades del grupo.'
        ]
      },
      {
        id: 'team_escucha',
        name: 'Escucha y respeto de turnos',
        weight: 20,
        curriculumRef: ceResp,
        reportsBlock: 'comportamiento',
        levels: [
          'Interrumpe de continuo o desatiende las aportaciones ajenas.',
          'Necesita recordatorios para esperar turno y escuchar al hablar.',
          'Escucha y espera su turno en la mayoría de intercambios.',
          'Valora ideas distintas, espera turno y responde con cortesía.',
          'Practica escucha activa constante y favorece un diálogo respetuoso.'
        ]
      },
      {
        id: 'team_conflictos',
        name: 'Resolución de conflictos y acuerdos',
        weight: 15,
        curriculumRef: ceConf,
        reportsBlock: 'comportamiento',
        levels: [
          'Bloquea los consensos o responde sin dialogar ante desacuerdos.',
          'Requiere mediación adulta constante para aceptar acuerdos.',
          'Acepta el consenso del equipo tras una breve orientación.',
          'Dialoga con calma, propone soluciones y cumple los acuerdos.',
          'Media de forma pacífica y transforma desacuerdos en propuestas.'
        ]
      },
      {
        id: 'team_responsabilidad',
        name: 'Responsabilidad y cuidado del material',
        weight: 20,
        curriculumRef: ceComp,
        reportsBlock: 'comportamiento',
        levels: [
          'Incumple plazos, deja material sin recoger o descuida el espacio.',
          'Necesita supervisión frecuente para gestionar tiempos o material.',
          'Cumple plazos habituales y recoge el material con aviso puntual.',
          'Gestiona el tiempo, mantiene el orden y cuida el material común.',
          'Puntual, organizado y referente en el cuidado del bien común.'
        ]
      }
    ]
  };
}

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

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, Number(val) || 0));
}

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function escapeHtml(value) {
  return String(value ?? '')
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

function todayDateInput() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateEs(msOrIso) {
  if (!msOrIso) return '—';
  const d = new Date(msOrIso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-ES');
}

function formatNumEs(val, decimals = 2) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return Number(val).toFixed(decimals).replace('.', ',');
}

function getOfficialGrade(score) {
  const s = Number(score) || 0;
  if (s >= 9) return { code: 'SB', label: 'Sobresaliente', cls: 'bg-purple-100 text-purple-800 dark:bg-purple-500/20 dark:text-purple-300' };
  if (s >= 7) return { code: 'NT', label: 'Notable', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300' };
  if (s >= 6) return { code: 'BI', label: 'Bien', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300' };
  if (s >= 5) return { code: 'SU', label: 'Suficiente', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300' };
  return { code: 'IN', label: 'Insuficiente', cls: 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300' };
}

function looksLikeRealName(text) {
  // Heurística suave para advertencia RGPD sin bloquear códigos válidos (ej. EP3-01, A12, G1-03)
  const clean = String(text || '').trim();
  if (!clean) return false;
  return /\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}\b/.test(clean);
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

async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (_) {}
  ta.remove();
  return ok;
}

function showToast(message, type = 'success') {
  const container = $('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  const palette = type === 'error'
    ? 'bg-rose-600 text-white border-rose-700'
    : type === 'info'
      ? 'bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-slate-700 dark:border-zinc-300'
      : 'bg-emerald-600 text-white border-emerald-700';
  el.className = `toast-enter pointer-events-auto max-w-sm px-4 py-2.5 rounded-xl border shadow-lg text-xs font-semibold ${palette}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3200);
}

function openModal(id) {
  const el = $(id);
  if (el) el.classList.remove('hidden');
}

function closeModal(id) {
  const el = $(id);
  if (el) el.classList.add('hidden');
}

// ============================================================================
// CÁLCULOS DE RÚBRICA, FIRMA (rubricSnapshot) Y DOBLE NOTA
// ============================================================================
function getTotalWeight(rubric) {
  if (!rubric || !Array.isArray(rubric.criteria)) return 0;
  return rubric.criteria.reduce((acc, c) => acc + (Number(c.weight) || 0), 0);
}

function computeRubricScore(scores, rubric) {
  if (!rubric || !Array.isArray(rubric.criteria) || !rubric.criteria.length) return null;
  const numLevels = Math.max(2, (rubric.levelLabels && rubric.levelLabels.length) || 5);
  let weightedSum = 0;
  let activeWeight = 0;

  rubric.criteria.forEach((c) => {
    const val = scores && scores[c.id];
    const w = Number(c.weight) || 0;
    if (val >= 1 && w > 0) {
      weightedSum += (clamp(val, 1, numLevels) / numLevels) * 10 * w;
      activeWeight += w;
    }
  });

  if (activeWeight <= 0) return null;
  return round2(weightedSum / activeWeight);
}

function computeRubricSignature(productRubric, teamworkRubric) {
  const part = (r) => {
    if (!r || !Array.isArray(r.criteria)) return 'none';
    const n = (r.levelLabels && r.levelLabels.length) || 5;
    const ids = r.criteria.map((c) => `${c.id}:${c.weight}`).join(',');
    return `L${n}[${ids}]`;
  };
  return `P:${part(productRubric)}||T:${part(teamworkRubric)}`;
}

function buildRubricSnapshot(project) {
  const product = deepClone(project.rubrics.product);
  const teamwork = deepClone(project.rubrics.teamwork);
  return {
    product,
    teamwork,
    productWeight: clamp(project.productWeight, 0, 100),
    teamworkWeight: clamp(project.teamworkWeight, 0, 100),
    signature: computeRubricSignature(product, teamwork),
    label: `${project.grade} · ${project.rubrics.product.criteria.length}P+${project.rubrics.teamwork.criteria.length}E (${project.rubrics.product.levelLabels.length}/${project.rubrics.teamwork.levelLabels.length} niv.)`
  };
}

function computeMemberResult(member, evalRecord) {
  const snap = evalRecord.rubricSnapshot;
  const teamProdScores = evalRecord.teamProductScores || {};
  const teamWorkScores = evalRecord.teamTeamworkScores || {};
  const ind = (evalRecord.individualAdjustments && evalRecord.individualAdjustments[member.code]) || {};

  const effProdScores = { ...teamProdScores, ...(ind.productOverrides || {}) };
  const effWorkScores = { ...teamWorkScores, ...(ind.teamworkOverrides || {}) };

  const baseProd = computeRubricScore(effProdScores, snap.product);
  const baseWork = computeRubricScore(effWorkScores, snap.teamwork);
  const prodDelta = Number(ind.productDelta) || 0;
  const workDelta = Number(ind.teamworkDelta) || 0;

  const productGrade = baseProd !== null ? round2(clamp(baseProd + prodDelta, 0, 10)) : null;
  const teamworkGrade = baseWork !== null ? round2(clamp(baseWork + workDelta, 0, 10)) : null;

  const pw = Number(snap.productWeight) || 0;
  const tw = Number(snap.teamworkWeight) || 0;
  let finalGrade = null;
  if (productGrade !== null && teamworkGrade !== null && pw + tw > 0) {
    finalGrade = round2(clamp((productGrade * pw + teamworkGrade * tw) / (pw + tw), 0, 10));
  } else if (productGrade !== null && tw === 0) {
    finalGrade = productGrade;
  } else if (teamworkGrade !== null && pw === 0) {
    finalGrade = teamworkGrade;
  }

  const hasOverride =
    Object.keys(ind.productOverrides || {}).length > 0 ||
    Object.keys(ind.teamworkOverrides || {}).length > 0 ||
    prodDelta !== 0 ||
    workDelta !== 0;

  return {
    code: member.code,
    roleId: member.roleId,
    adaptedAccess: member.adaptedAccess || 'Estándar',
    productGrade,
    teamworkGrade,
    finalGrade,
    prodDelta,
    workDelta,
    note: String(ind.note || '').trim(),
    hasOverride,
    effectiveProductScores: effProdScores,
    effectiveTeamworkScores: effWorkScores
  };
}

// ============================================================================
// DATOS DEMO ANONIMIZADOS (updatedAt = null para no pisar Firestore)
// ============================================================================
function buildDemoProject() {
  const grade = '3º EP';
  const cycle = getCycleForGrade(grade);
  return {
    id: DEFAULT_PROJECT_ID,
    title: 'Viaje por los paisajes y ríos de España',
    topic: 'Relieve, principales ríos de la Península Ibérica y uso responsable del agua',
    grade,
    cycle,
    area: 'Sociales',
    term: 'T1',
    productWeight: 60,
    teamworkWeight: 40,
    studentPool: ['EP3-01', 'EP3-02', 'EP3-03', 'EP3-04', 'EP3-05', 'EP3-06', 'EP3-07', 'EP3-08'],
    rolesCatalog: buildDefaultRoles(),
    guidingQuestions: [
      { id: 'q_1', level: 'Básica', text: '¿Dónde nace y desemboca el río elegido por tu equipo?' },
      { id: 'q_2', level: 'Intermedia', text: '¿Qué paisajes, montañas y Comunidades Autónomas atraviesa en su recorrido?' },
      { id: 'q_3', level: 'Reto', text: '¿Cómo influye la acción humana en ese río y qué propuestas de cuidado haríais?' }
    ],
    teams: [
      {
        id: 'team_ebro',
        name: 'Equipo Ebro',
        roleRotationCount: 0,
        members: [
          { code: 'EP3-01', roleId: 'role_coord', adaptedAccess: 'Estándar' },
          { code: 'EP3-02', roleId: 'role_portavoz', adaptedAccess: 'Estándar' },
          { code: 'EP3-03', roleId: 'role_secre', adaptedAccess: 'Apoyo / DUA' },
          { code: 'EP3-04', roleId: 'role_tiempo', adaptedAccess: 'Estándar' }
        ]
      },
      {
        id: 'team_tajo',
        name: 'Equipo Tajo',
        roleRotationCount: 0,
        members: [
          { code: 'EP3-05', roleId: 'role_coord', adaptedAccess: 'Estándar' },
          { code: 'EP3-06', roleId: 'role_portavoz', adaptedAccess: 'Estándar' },
          { code: 'EP3-07', roleId: 'role_secre', adaptedAccess: 'Estándar' },
          { code: 'EP3-08', roleId: 'role_tiempo', adaptedAccess: 'DEA' }
        ]
      }
    ],
    rubrics: {
      product: buildDefaultRubricForCycle(cycle, 'product'),
      teamwork: buildDefaultRubricForCycle(cycle, 'teamwork')
    },
    createdAt: Date.now() - 8 * 86400000
  };
}

function buildDemoEvaluations(project) {
  const snap = buildRubricSnapshot(project);
  const day = 86400000;
  const now = Date.now();

  const ev1 = {
    id: 'eval_demo_ebro',
    projectId: project.id,
    projectTitle: project.title,
    grade: project.grade,
    cycle: project.cycle,
    area: project.area,
    term: project.term,
    teamId: 'team_ebro',
    teamName: 'Equipo Ebro',
    date: now - 3 * day,
    dateStr: new Date(now - 3 * day).toISOString().slice(0, 10),
    rubricSnapshot: deepClone(snap),
    membersSnapshot: deepClone(project.teams[0].members),
    teamProductScores: { prod_contenidos: 4, prod_fuentes: 4, prod_cuaderno: 4, prod_exposicion: 3 },
    teamTeamworkScores: { team_participacion: 4, team_rol: 4, team_escucha: 4, team_conflictos: 3, team_responsabilidad: 4 },
    teamComment: 'Mapa bien estructurado con los afluentes principales. Buen trabajo de coordinación durante el montaje del mural.',
    individualAdjustments: {
      'EP3-03': {
        productOverrides: { prod_cuaderno: 5 },
        teamworkOverrides: { team_rol: 5 },
        productDelta: 0,
        teamworkDelta: 0,
        note: 'Organizó con gran claridad el cuaderno de equipo utilizando apoyos visuales.'
      }
    },
    updatedAt: now - 3 * day
  };

  const ev2 = {
    id: 'eval_demo_tajo',
    projectId: project.id,
    projectTitle: project.title,
    grade: project.grade,
    cycle: project.cycle,
    area: project.area,
    term: project.term,
    teamId: 'team_tajo',
    teamName: 'Equipo Tajo',
    date: now - 1 * day,
    dateStr: new Date(now - 1 * day).toISOString().slice(0, 10),
    rubricSnapshot: deepClone(snap),
    membersSnapshot: deepClone(project.teams[1].members),
    teamProductScores: { prod_contenidos: 4, prod_fuentes: 3, prod_cuaderno: 3, prod_exposicion: 5 },
    teamTeamworkScores: { team_participacion: 3, team_rol: 3, team_escucha: 2, team_conflictos: 2, team_responsabilidad: 3 },
    teamComment: 'Exposición oral muy clara y amena. Conviene reforzar el respeto de turnos durante el trabajo en grupo.',
    individualAdjustments: {
      'EP3-06': {
        productOverrides: {},
        teamworkOverrides: { team_escucha: 4, team_conflictos: 4 },
        productDelta: 0,
        teamworkDelta: 0,
        note: 'Mantuvo escucha activa y ayudó a retomar acuerdos cuando surgieron desacuerdos.'
      }
    },
    updatedAt: now - 1 * day
  };

  return [ev1, ev2];
}

// ============================================================================
// ESTADO DE LA APLICACIÓN
// ============================================================================
const DEFAULT_CONFIG = {
  darkMode: false,
  syncAiKey: true,
  firebaseConfig: null,
  lastSyncAt: null
};

const state = {
  updatedAt: null, // null en estado demo para no pisar Firestore
  activeProjectId: DEFAULT_PROJECT_ID,
  projects: [],
  evaluations: [],
  config: { ...DEFAULT_CONFIG },
  privateAi: { apiKey: '', model: DEFAULT_AI_MODEL }
};

const ui = {
  activeView: 'projects', // projects | evaluate | rubrics | printables | analytics
  evalTeamId: null,
  editingEvalId: null,
  evalDraft: {
    dateStr: todayDateInput(),
    teamProductScores: {},
    teamTeamworkScores: {},
    teamComment: '',
    individualAdjustments: {} // { code: { productOverrides, teamworkOverrides, productDelta, teamworkDelta, note } }
  },
  expandedIndividuals: new Set(),
  activeRubricTab: 'product', // product | teamwork
  previousRubrics: null, // { projectId, rubrics }
  filters: {
    projectId: 'all',
    term: 'all',
    teamId: 'all',
    studentCode: 'all',
    signature: null
  },
  printOpts: {
    format: 'both',
    layout: '1',
    mode: 'blank',
    teamId: 'all'
  },
  aiAbortController: null,
  aiPreview: null,
  charts: { teams: null, students: null, criteria: null, progression: null, roles: null }
};

let lastRemotePrivateAi = null;
let userExplicitlyClearedAiKey = false;
let projectSaveTimer = null;

// ============================================================================
// ALMACENAMIENTO SEGURO Y NORMALIZACIÓN
// ============================================================================
function safeReadStorage(key, backupIfCorrupt = false) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (parseErr) {
      if (backupIfCorrupt) {
        try { window.localStorage.setItem(STORAGE_KEY_CORRUPT, raw); } catch (_) {}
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
  return { darkMode: Boolean(cfg && cfg.darkMode) };
}

function buildDataPayload() {
  return {
    version: SCHEMA_VERSION,
    updatedAt: state.updatedAt || null,
    activeProjectId: state.activeProjectId,
    projects: state.projects,
    evaluations: state.evaluations
  };
}

function buildSyncPayload() {
  return {
    ...buildDataPayload(),
    config: sanitizeConfigForSync(state.config)
  };
}

function savePrivateAi(opts = {}) {
  try {
    window.localStorage.setItem(STORAGE_KEY_PRIVATE_AI, JSON.stringify({
      apiKey: String(state.privateAi.apiKey || '').trim(),
      model: String(state.privateAi.model || '').trim() || DEFAULT_AI_MODEL
    }));
  } catch (_) {}
  if (opts.syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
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
    if (!cloudSync.isConnected()) setSyncStatus('local', 'Modo local aislado');
  } catch (_) {
    if (!cloudSync.isConnected()) setSyncStatus('local', 'Sesión local (memoria)');
  }

  if (syncCloud && cloudSync.isConnected() && !cloudSync.isApplyingRemote()) {
    cloudSync.schedulePush();
  }
}

function scheduleProjectSave() {
  clearTimeout(projectSaveTimer);
  projectSaveTimer = setTimeout(() => {
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderTopbarAndSidebarMeta();
  }, 250);
}

function normalizeProject(p) {
  const grade = GRADE_CATALOG.some((g) => g.grade === p.grade) ? p.grade : '3º EP';
  const cycle = getCycleForGrade(grade);
  const pw = clamp(p.productWeight !== undefined ? p.productWeight : 60, 0, 100);
  const tw = 100 - pw;
  const rolesCatalog = Array.isArray(p.rolesCatalog) && p.rolesCatalog.length
    ? p.rolesCatalog.map((r) => ({ id: r.id || uid('role'), name: String(r.name || 'Rol'), duty: String(r.duty || '') }))
    : buildDefaultRoles();
  const fallbackProd = buildDefaultRubricForCycle(cycle, 'product');
  const fallbackTeam = buildDefaultRubricForCycle(cycle, 'teamwork');
  const productRubric = p.rubrics && p.rubrics.product && Array.isArray(p.rubrics.product.criteria) && p.rubrics.product.criteria.length
    ? p.rubrics.product : fallbackProd;
  const teamworkRubric = p.rubrics && p.rubrics.teamwork && Array.isArray(p.rubrics.teamwork.criteria) && p.rubrics.teamwork.criteria.length
    ? p.rubrics.teamwork : fallbackTeam;

  return {
    id: p.id || uid('proj'),
    title: String(p.title || 'Proyecto sin título'),
    topic: String(p.topic || ''),
    grade,
    cycle,
    area: AREAS.includes(p.area) ? p.area : 'Sociales',
    term: TERMS.includes(p.term) ? p.term : 'T1',
    productWeight: pw,
    teamworkWeight: tw,
    studentPool: Array.isArray(p.studentPool) ? Array.from(new Set(p.studentPool.map((s) => String(s).trim()).filter(Boolean))) : [],
    rolesCatalog,
    guidingQuestions: Array.isArray(p.guidingQuestions) ? p.guidingQuestions : [],
    teams: Array.isArray(p.teams) ? p.teams.map((t) => ({
      id: t.id || uid('team'),
      name: String(t.name || 'Equipo'),
      roleRotationCount: Number(t.roleRotationCount) || 0,
      members: Array.isArray(t.members) ? t.members.map((m) => ({
        code: String(m.code || '').trim(),
        roleId: m.roleId || rolesCatalog[0].id,
        adaptedAccess: ADAPTATIONS.includes(m.adaptedAccess) ? m.adaptedAccess : 'Estándar'
      })).filter((m) => m.code) : []
    })) : [],
    rubrics: { product: productRubric, teamwork: teamworkRubric },
    createdAt: p.createdAt || Date.now()
  };
}

function normalizeLoadedState(raw) {
  const projects = Array.isArray(raw.projects) && raw.projects.length
    ? raw.projects.map(normalizeProject)
    : [buildDemoProject()];
  const activeProjectId = projects.some((p) => p.id === raw.activeProjectId)
    ? raw.activeProjectId
    : projects[0].id;
  const evaluations = Array.isArray(raw.evaluations)
    ? raw.evaluations.filter((e) => e && e.rubricSnapshot && e.rubricSnapshot.product && e.rubricSnapshot.teamwork)
    : [];
  evaluations.sort((a, b) => (b.date || 0) - (a.date || 0));
  return { projects, activeProjectId, evaluations };
}

function loadInitialData() {
  loadPrivateAi();
  const savedData = safeReadStorage(STORAGE_KEY_DATA, true);
  const savedConfig = safeReadStorage(STORAGE_KEY_CONFIG, false);

  if (savedData && Array.isArray(savedData.projects) && savedData.projects.length) {
    const norm = normalizeLoadedState(savedData);
    state.updatedAt = savedData.updatedAt || null;
    state.projects = norm.projects;
    state.activeProjectId = norm.activeProjectId;
    state.evaluations = norm.evaluations;
    state.config = sanitizeConfigForStorage(savedConfig || {});
  } else {
    // Demo en dispositivo nuevo: updatedAt = null para no pisar Firestore
    const demoProj = buildDemoProject();
    state.updatedAt = null;
    state.projects = [demoProj];
    state.activeProjectId = demoProj.id;
    state.evaluations = buildDemoEvaluations(demoProj);
    state.config = sanitizeConfigForStorage(savedConfig || DEFAULT_CONFIG);
  }

  selectInitialEvalTeam();
  saveState({ touchUpdatedAt: false, syncCloud: false });
}

// ============================================================================
// FIREBASE SYNC (proyectos_app/{userId})
// ============================================================================
function applyRemoteData(remoteData) {
  if (!remoteData || typeof remoteData !== 'object') return;
  const norm = normalizeLoadedState(remoteData);
  state.projects = norm.projects;
  state.activeProjectId = norm.activeProjectId;
  state.evaluations = norm.evaluations;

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
  selectInitialEvalTeam();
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
// GETTERS Y HELPERS DE PROYECTO / EVALUACIÓN
// ============================================================================
function getActiveProject() {
  return state.projects.find((p) => p.id === state.activeProjectId) || state.projects[0];
}

function getRoleById(project, roleId) {
  return project.rolesCatalog.find((r) => r.id === roleId) || project.rolesCatalog[0] || { id: '', name: 'Sin rol', duty: '' };
}

function getTeamById(project, teamId) {
  return project.teams.find((t) => t.id === teamId) || null;
}

function getProjectEvaluations(projectId = state.activeProjectId) {
  return state.evaluations.filter((e) => e.projectId === projectId);
}

function getLatestEvalForTeam(projectId, teamId) {
  return state.evaluations
    .filter((e) => e.projectId === projectId && e.teamId === teamId)
    .sort((a, b) => (b.date || 0) - (a.date || 0))[0] || null;
}

function selectInitialEvalTeam() {
  const proj = getActiveProject();
  if (!proj || !proj.teams.length) {
    ui.evalTeamId = null;
    resetEvalDraft();
    return;
  }
  if (!ui.evalTeamId || !proj.teams.some((t) => t.id === ui.evalTeamId)) {
    ui.evalTeamId = proj.teams[0].id;
  }
  loadEvalDraftForTeam(ui.evalTeamId);
}

function resetEvalDraft() {
  ui.editingEvalId = null;
  ui.evalDraft = {
    dateStr: todayDateInput(),
    teamProductScores: {},
    teamTeamworkScores: {},
    teamComment: '',
    individualAdjustments: {}
  };
  ui.expandedIndividuals.clear();
}

function loadEvalDraftForTeam(teamId) {
  ui.evalTeamId = teamId;
  const proj = getActiveProject();
  const existing = getLatestEvalForTeam(proj.id, teamId);
  if (existing) {
    loadEvaluationIntoDraft(existing);
  } else {
    resetEvalDraft();
  }
}

function loadEvaluationIntoDraft(ev) {
  ui.editingEvalId = ev.id;
  ui.evalTeamId = ev.teamId;
  ui.evalDraft = {
    dateStr: ev.dateStr || (ev.date ? new Date(ev.date).toISOString().slice(0, 10) : todayDateInput()),
    teamProductScores: deepClone(ev.teamProductScores || {}),
    teamTeamworkScores: deepClone(ev.teamTeamworkScores || {}),
    teamComment: String(ev.teamComment || ''),
    individualAdjustments: deepClone(ev.individualAdjustments || {})
  };
  ui.expandedIndividuals.clear();
}

function getActiveEvalRubricSnapshot() {
  if (ui.editingEvalId) {
    const ev = state.evaluations.find((x) => x.id === ui.editingEvalId);
    if (ev && ev.rubricSnapshot) return ev.rubricSnapshot;
  }
  return buildRubricSnapshot(getActiveProject());
}

function ensureMemberAdj(code) {
  if (!ui.evalDraft.individualAdjustments[code]) {
    ui.evalDraft.individualAdjustments[code] = {
      productOverrides: {},
      teamworkOverrides: {},
      productDelta: 0,
      teamworkDelta: 0,
      note: ''
    };
  }
  return ui.evalDraft.individualAdjustments[code];
}

// ============================================================================
// TEMA, NAVEGACIÓN Y HEADER
// ============================================================================
function applyTheme() {
  const isDark = Boolean(state.config.darkMode);
  document.documentElement.classList.toggle('dark', isDark);
  $('icon-moon')?.classList.toggle('hidden', isDark);
  $('icon-sun')?.classList.toggle('hidden', !isDark);
}

function updateSidebarApiButton() {
  const label = $('sidebar-api-label');
  const drawerModel = $('drawer-model-label');
  const hasKey = Boolean(String(state.privateAi.apiKey || '').trim());
  const model = state.privateAi.model || DEFAULT_AI_MODEL;
  if (label) label.textContent = hasKey ? `Gemini activo · ${model.replace('gemini-', '')}` : 'Conectar API AI Studio';
  if (drawerModel) drawerModel.textContent = model;
}

function syncAiSettingsFields() {
  const keyEl = $('cfg-api-key');
  const modelEl = $('cfg-gemini-model');
  const syncEl = $('cfg-sync-ai-key');
  if (keyEl) keyEl.value = state.privateAi.apiKey || '';
  if (modelEl) {
    const wanted = state.privateAi.model || DEFAULT_AI_MODEL;
    if (!Array.from(modelEl.options).some((o) => o.value === wanted)) {
      const opt = document.createElement('option');
      opt.value = wanted;
      opt.textContent = wanted;
      modelEl.appendChild(opt);
    }
    modelEl.value = wanted;
  }
  if (syncEl) syncEl.checked = state.config.syncAiKey !== false;
}

function renderTopbarAndSidebarMeta() {
  const proj = getActiveProject();
  if (!proj) return;
  $('topbar-project-title').textContent = proj.title;
  $('topbar-meta-badge').textContent = `${proj.grade} · ${proj.cycle} · ${proj.area} · ${proj.term}`;
  $('topbar-subtitle').textContent = `Producto final ${proj.productWeight}% · Trabajo en equipo ${proj.teamworkWeight}% · ${proj.teams.length} equipos`;

  const teamsBadge = $('nav-badge-teams');
  if (teamsBadge) {
    teamsBadge.textContent = `${proj.teams.length}`;
    teamsBadge.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300';
  }
  const evalsCount = getProjectEvaluations(proj.id).length;
  const evalsBadge = $('nav-badge-evals');
  if (evalsBadge) {
    evalsBadge.textContent = `${evalsCount}`;
    evalsBadge.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300';
  }

  const canUndo = Boolean(ui.previousRubrics && ui.previousRubrics.projectId === proj.id);
  $('btn-undo-rubric').disabled = !canUndo;
  $('ai-footer-undo').disabled = !canUndo;

  // Sidebar projects list
  const listEl = $('sidebar-projects-list');
  if (listEl) {
    listEl.innerHTML = state.projects.map((p) => {
      const active = p.id === proj.id;
      return `<button type="button" data-select-project="${escapeHtml(p.id)}" class="w-full text-left px-3 py-2 rounded-xl border transition-all ${
        active
          ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-200 dark:border-sky-500/30 text-sky-900 dark:text-sky-200'
          : 'bg-transparent border-transparent hover:bg-slate-100 dark:hover:bg-zinc-800/70 text-slate-700 dark:text-zinc-300'
      }">
        <div class="text-xs font-bold truncate">${escapeHtml(p.title)}</div>
        <div class="text-[10px] text-slate-500 dark:text-zinc-400 truncate">${escapeHtml(p.grade)} · ${escapeHtml(p.term)} · ${p.teams.length} eq.</div>
      </button>`;
    }).join('');
  }

  // Nav active state
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const isActive = btn.getAttribute('data-view') === ui.activeView;
    btn.classList.toggle('bg-sky-600', isActive);
    btn.classList.toggle('text-white', isActive);
    btn.classList.toggle('shadow-sm', isActive);
    btn.classList.toggle('text-slate-700', !isActive);
    btn.classList.toggle('dark:text-zinc-300', !isActive);
    btn.classList.toggle('hover:bg-slate-100', !isActive);
    btn.classList.toggle('dark:hover:bg-zinc-800/70', !isActive);
  });

  // View visibility
  ['projects', 'evaluate', 'rubrics', 'printables', 'analytics'].forEach((v) => {
    $(`view-${v}`)?.classList.toggle('hidden', ui.activeView !== v);
  });
  $('floating-eval-bar')?.classList.toggle('hidden', ui.activeView !== 'evaluate' || !proj.teams.length);
  updateSidebarApiButton();
}

// ============================================================================
// VISTA 1: PROYECTOS Y EQUIPOS
// ============================================================================
function renderProjectsView() {
  const proj = getActiveProject();
  if (!proj) return;

  $('proj-title').value = proj.title;
  $('proj-topic').value = proj.topic;
  $('proj-grade').value = proj.grade;
  $('proj-area').value = proj.area;
  $('proj-term').value = proj.term;
  $('proj-cycle-info').textContent = `Decreto 61/2022 · ${proj.cycle}`;
  $('proj-weight-product-num').value = proj.productWeight;
  $('proj-weight-teamwork-num').value = proj.teamworkWeight;
  $('proj-weight-slider').value = proj.productWeight;

  // Pool de códigos RGPD
  $('pool-count-badge').textContent = `${proj.studentPool.length} ${proj.studentPool.length === 1 ? 'código' : 'códigos'}`;
  const assignedSet = new Set();
  proj.teams.forEach((t) => t.members.forEach((m) => assignedSet.add(m.code)));

  $('student-pool-list').innerHTML = proj.studentPool.length
    ? proj.studentPool.map((code) => {
        const assigned = assignedSet.has(code);
        return `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border ${
          assigned
            ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
            : 'bg-slate-100 dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200'
        }">
          ${escapeHtml(code)}
          ${renderSupportChipsHtml(getStudentSupportTags(coreData, code, proj.grade), { compact: true })}
          <button type="button" data-remove-pool="${escapeHtml(code)}" class="ml-0.5 text-slate-400 hover:text-rose-600 font-bold" title="Quitar código">&times;</button>
        </span>`;
      }).join('')
    : '<span class="text-xs text-slate-400">Añade códigos anónimos como EP3-01, EP3-02...</span>';

  // Roles editables
  $('roles-editor-list').innerHTML = proj.rolesCatalog.map((r, idx) => `
    <div class="flex items-start gap-2 p-2.5 rounded-xl border bg-slate-50/70 dark:bg-zinc-950/60 border-slate-200 dark:border-zinc-800">
      <div class="flex-1 grid grid-cols-1 sm:grid-cols-5 gap-2">
        <input type="text" data-role-field="name" data-role-idx="${idx}" value="${escapeHtml(r.name)}" placeholder="Nombre del rol" class="sm:col-span-2 px-2.5 py-1.5 rounded-lg border text-xs font-bold bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700" />
        <input type="text" data-role-field="duty" data-role-idx="${idx}" value="${escapeHtml(r.duty)}" placeholder="Responsabilidad" class="sm:col-span-3 px-2.5 py-1.5 rounded-lg border text-xs bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700" />
      </div>
      ${proj.rolesCatalog.length > 2 ? `<button type="button" data-remove-role="${idx}" class="p-1.5 text-slate-400 hover:text-rose-600 text-sm font-bold" title="Eliminar rol">&times;</button>` : ''}
    </div>
  `).join('');

  // Preguntas guía
  $('guiding-questions-list').innerHTML = proj.guidingQuestions.length
    ? proj.guidingQuestions.map((q, idx) => `
        <div class="flex items-center gap-2">
          <select data-q-field="level" data-q-idx="${idx}" class="px-2.5 py-2 rounded-xl border text-xs font-semibold bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 shrink-0">
            <option value="Básica" ${q.level === 'Básica' ? 'selected' : ''}>Básica</option>
            <option value="Intermedia" ${q.level === 'Intermedia' ? 'selected' : ''}>Intermedia</option>
            <option value="Reto" ${q.level === 'Reto' ? 'selected' : ''}>Reto</option>
          </select>
          <input type="text" data-q-field="text" data-q-idx="${idx}" value="${escapeHtml(q.text)}" placeholder="Escribe la pregunta guía..." class="flex-1 min-w-0 px-3 py-2 rounded-xl border text-xs sm:text-sm bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
          <button type="button" data-remove-q="${idx}" class="p-2 text-slate-400 hover:text-rose-600 font-bold">&times;</button>
        </div>
      `).join('')
    : '<p class="text-xs text-slate-400">Sin preguntas guía todavía. Añade una manualmente o genéralas con el Copiloto IA.</p>';

  // Códigos sin equipo
  const unassigned = proj.studentPool.filter((c) => !assignedSet.has(c));
  const banner = $('unassigned-codes-banner');
  if (unassigned.length) {
    banner.classList.remove('hidden');
    banner.innerHTML = `<strong>${unassigned.length} sin equipo asignado:</strong> ${unassigned.map(escapeHtml).join(', ')} — pulsa <em>Reparto aleatorio rápido</em> o añádelos manualmente a un equipo.`;
  } else {
    banner.classList.add('hidden');
  }

  // Equipos
  $('teams-grid').innerHTML = proj.teams.length
    ? proj.teams.map((team) => {
        const latestEv = getLatestEvalForTeam(proj.id, team.id);
        let badgeHtml = '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-500">Pendiente</span>';
        if (latestEv) {
          const avgFinal = team.members.length
            ? team.members.map((m) => computeMemberResult(m, latestEv).finalGrade).filter((v) => v !== null)
            : [];
          const avg = avgFinal.length ? avgFinal.reduce((a, b) => a + b, 0) / avgFinal.length : null;
          if (avg !== null) {
            const off = getOfficialGrade(avg);
            badgeHtml = `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${off.cls}">${formatNumEs(avg)} · ${off.code}</span>`;
          }
        }
        const memberOptions = unassigned.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
        const roleOpts = (selectedId) => proj.rolesCatalog.map((r) => `<option value="${escapeHtml(r.id)}" ${r.id === selectedId ? 'selected' : ''}>${escapeHtml(r.name)}</option>`).join('');
        const adaptOpts = (selected) => ADAPTATIONS.map((a) => `<option value="${escapeHtml(a)}" ${a === selected ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('');

        return `
          <article class="rounded-2xl border p-4 bg-slate-50/70 dark:bg-zinc-950/60 border-slate-200 dark:border-zinc-800 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0 flex-1">
                <input type="text" data-team-name="${escapeHtml(team.id)}" value="${escapeHtml(team.name)}" class="font-bold text-sm bg-transparent border-b border-transparent focus:border-sky-500 focus:outline-none min-w-0 flex-1" />
                ${badgeHtml}
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" data-rotate-team="${escapeHtml(team.id)}" class="px-2 py-1 rounded-lg border text-[11px] font-semibold bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 hover:bg-emerald-50 dark:hover:bg-emerald-500/10" title="Rotar roles dentro del equipo">↻ Roles</button>
                <button type="button" data-eval-team="${escapeHtml(team.id)}" class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-sky-600 text-white hover:bg-sky-700">Evaluar</button>
                <button type="button" data-delete-team="${escapeHtml(team.id)}" class="p-1 text-slate-400 hover:text-rose-600 font-bold" title="Eliminar equipo">&times;</button>
              </div>
            </div>

            <div class="space-y-1.5">
              ${team.members.length
                ? team.members.map((m, mIdx) => `
                    <div class="flex flex-wrap items-center gap-2 p-2 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800">
                      <span class="inline-flex flex-wrap items-center gap-1.5 min-w-[68px]">
                        <span class="font-mono text-xs font-bold text-slate-800 dark:text-zinc-100">${escapeHtml(m.code)}</span>
                        ${renderSupportChipsHtml(getStudentSupportTags(coreData, m.code, proj.grade), { compact: true })}
                      </span>
                      <select data-member-role="${escapeHtml(team.id)}|${mIdx}" class="flex-1 min-w-[120px] px-2 py-1 rounded-lg border text-xs bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700">
                        ${roleOpts(m.roleId)}
                      </select>
                      <select data-member-adapt="${escapeHtml(team.id)}|${mIdx}" class="px-2 py-1 rounded-lg border text-[11px] bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700">
                        ${adaptOpts(m.adaptedAccess)}
                      </select>
                      <button type="button" data-remove-member="${escapeHtml(team.id)}|${mIdx}" class="text-slate-400 hover:text-rose-600 font-bold px-1" title="Quitar del equipo">&times;</button>
                    </div>
                  `).join('')
                : '<p class="text-xs text-slate-400 py-1">Equipo vacío. Añade entre 2 y 5 códigos.</p>'}
            </div>

            <div class="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-zinc-800">
              <span class="text-[11px] text-slate-500 dark:text-zinc-400">${team.members.length}/5 miembros${team.roleRotationCount ? ` · ${team.roleRotationCount} rot.` : ''}</span>
              ${team.members.length < 5 && unassigned.length ? `
                <div class="flex items-center gap-1.5">
                  <select data-add-member-select="${escapeHtml(team.id)}" class="px-2 py-1 rounded-lg border text-[11px] bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700">
                    ${memberOptions}
                  </select>
                  <button type="button" data-add-member-btn="${escapeHtml(team.id)}" class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-800 dark:bg-zinc-200 text-white dark:text-zinc-900">+ Añadir</button>
                </div>
              ` : team.members.length >= 5 ? '<span class="text-[10px] font-semibold text-amber-600">Máximo 5 miembros</span>' : ''}
            </div>
          </article>
        `;
      }).join('')
    : '<p class="text-xs text-slate-400 col-span-full text-center py-6">No hay equipos aún. Usa "Reparto aleatorio rápido" o "+ Nuevo equipo".</p>';
}

function randomizeTeams(targetSize) {
  const proj = getActiveProject();
  if (!proj.studentPool.length) {
    showToast('Añade primero códigos de alumno al proyecto.', 'info');
    return;
  }
  const size = clamp(targetSize, 2, 5);
  const shuffled = proj.studentPool.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const groups = [];
  for (let i = 0; i < shuffled.length; i += size) {
    groups.push(shuffled.slice(i, i + size));
  }
  // Evitar grupo suelto de 1 si hay al menos 2 grupos
  if (groups.length >= 2 && groups[groups.length - 1].length === 1) {
    const solo = groups.pop()[0];
    const last = groups[groups.length - 1];
    if (last.length < 5) {
      last.push(solo);
    } else {
      const moved = last.pop();
      groups.push([moved, solo]);
    }
  }

  proj.teams = groups.map((codes, idx) => ({
    id: uid('team'),
    name: `Equipo ${idx + 1}`,
    roleRotationCount: 0,
    members: codes.map((code, mIdx) => ({
      code,
      roleId: proj.rolesCatalog[mIdx % proj.rolesCatalog.length].id,
      adaptedAccess: 'Estándar'
    }))
  }));

  saveState({ touchUpdatedAt: true, syncCloud: true });
  selectInitialEvalTeam();
  renderAll();
  showToast(`Reparto aleatorio listo: ${proj.teams.length} equipos creados.`);
}

function rotateTeamRoles(team, rolesCatalog) {
  if (!team || team.members.length < 2 || !rolesCatalog.length) return;
  const currentRoles = team.members.map((m) => m.roleId);
  const rotated = [currentRoles[currentRoles.length - 1], ...currentRoles.slice(0, -1)];
  team.members.forEach((m, i) => { m.roleId = rotated[i]; });
  team.roleRotationCount = (team.roleRotationCount || 0) + 1;
}

// ============================================================================
// VISTA 2: EVALUAR (DOBLE NOTA + AJUSTES INDIVIDUALES)
// ============================================================================
function renderEvaluateCriteriaBlock(containerId, rubric, scoresObj, scope, _accent) {
  const container = $(containerId);
  if (!container || !rubric) return;
  const totalWeight = getTotalWeight(rubric);
  const numLevels = (rubric.levelLabels && rubric.levelLabels.length) || 5;
  container.innerHTML = renderRubricMatrixTable({
    rubric,
    scores: scoresObj || {},
    showPartialScore: true,
    totalWeight: totalWeight > 0 ? totalWeight : 100,
    caption: rubric.title || 'Rúbrica de proyecto',
    headerNote: `${rubric.title || 'Rúbrica'} · Escala de ${numLevels} niveles · Ponderación: ${totalWeight}%`,
    getCellAttrs: (crit, levelVal) => `data-eval-scope="${escapeHtml(scope)}" data-eval-crit="${escapeHtml(crit.id)}" data-eval-lvl="${levelVal}"`
  });
}

function updateEvalScoresSummary() {
  const proj = getActiveProject();
  const snap = getActiveEvalRubricSnapshot();
  const prodScore = computeRubricScore(ui.evalDraft.teamProductScores, snap.product);
  const teamScore = computeRubricScore(ui.evalDraft.teamTeamworkScores, snap.teamwork);
  const pw = snap.productWeight;
  const tw = snap.teamworkWeight;
  let finalScore = null;
  if (prodScore !== null && teamScore !== null && pw + tw > 0) {
    finalScore = round2(clamp((prodScore * pw + teamScore * tw) / (pw + tw), 0, 10));
  }

  $('eval-prod-score').textContent = prodScore !== null ? `${formatNumEs(prodScore)} / 10` : '— / 10';
  $('eval-team-score').textContent = teamScore !== null ? `${formatNumEs(teamScore)} / 10` : '— / 10';
  $('eval-prod-weight-badge').textContent = `${pw}%`;
  $('eval-team-weight-badge').textContent = `${tw}%`;

  $('float-prod').textContent = prodScore !== null ? formatNumEs(prodScore) : '—';
  $('float-team').textContent = teamScore !== null ? formatNumEs(teamScore) : '—';
  $('float-final').textContent = finalScore !== null ? `${formatNumEs(finalScore)} / 10` : '—';
  const codeEl = $('float-grade-code');
  if (finalScore !== null) {
    const off = getOfficialGrade(finalScore);
    codeEl.textContent = off.code;
    codeEl.className = `ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded ${off.cls}`;
  } else {
    codeEl.textContent = '';
    codeEl.className = 'hidden';
  }
}

function renderEvaluateView() {
  const proj = getActiveProject();
  if (!proj) return;

  if (!proj.teams.length) {
    $('eval-empty-team').classList.remove('hidden');
    $('eval-workspace').classList.add('hidden');
    $('eval-team-pills').innerHTML = '';
    $('eval-snapshot-banner').classList.add('hidden');
    $('floating-eval-bar').classList.add('hidden');
    return;
  }

  $('eval-empty-team').classList.add('hidden');
  $('eval-workspace').classList.remove('hidden');
  if (!ui.evalTeamId || !getTeamById(proj, ui.evalTeamId)) {
    ui.evalTeamId = proj.teams[0].id;
    loadEvalDraftForTeam(ui.evalTeamId);
  }

  const team = getTeamById(proj, ui.evalTeamId);
  const snap = getActiveEvalRubricSnapshot();

  // Team pills
  $('eval-team-pills').innerHTML = proj.teams.map((t) => {
    const isSel = t.id === ui.evalTeamId;
    const ev = getLatestEvalForTeam(proj.id, t.id);
    const hasEv = Boolean(ev);
    return `<button type="button" data-eval-select-team="${escapeHtml(t.id)}" class="px-3.5 py-2 rounded-xl border text-xs font-bold transition-all ${
      isSel
        ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
        : hasEv
          ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
          : 'bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800'
    }">${escapeHtml(t.name)} ${hasEv ? '✓' : ''}</button>`;
  }).join('');

  $('eval-snapshot-banner').classList.toggle('hidden', !ui.editingEvalId);
  $('eval-date').value = ui.evalDraft.dateStr || todayDateInput();
  $('eval-team-comment').value = ui.evalDraft.teamComment || '';

  renderEvaluateCriteriaBlock('eval-product-criteria', snap.product, ui.evalDraft.teamProductScores, 'product', 'sky');
  renderEvaluateCriteriaBlock('eval-teamwork-criteria', snap.teamwork, ui.evalDraft.teamTeamworkScores, 'teamwork', 'emerald');

  // Ajustes individuales
  const mockEval = {
    rubricSnapshot: snap,
    teamProductScores: ui.evalDraft.teamProductScores,
    teamTeamworkScores: ui.evalDraft.teamTeamworkScores,
    individualAdjustments: ui.evalDraft.individualAdjustments
  };

  $('eval-individual-list').innerHTML = team.members.map((member) => {
    const role = getRoleById(proj, member.roleId);
    const res = computeMemberResult(member, mockEval);
    const ind = ui.evalDraft.individualAdjustments[member.code] || { productOverrides: {}, teamworkOverrides: {}, productDelta: 0, teamworkDelta: 0, note: '' };
    const expanded = ui.expandedIndividuals.has(member.code);
    const off = res.finalGrade !== null ? getOfficialGrade(res.finalGrade) : null;

    const overrideRow = (scope, crit, maxLvl) => {
      const ovMap = scope === 'product' ? (ind.productOverrides || {}) : (ind.teamworkOverrides || {});
      const ovVal = ovMap[crit.id];
      const baseVal = (scope === 'product' ? ui.evalDraft.teamProductScores[crit.id] : ui.evalDraft.teamTeamworkScores[crit.id]) || 0;
      const pills = Array.from({ length: maxLvl }, (_, i) => i + 1).map((lvl) => {
        const isActive = ovVal ? ovVal === lvl : baseVal === lvl;
        const isCustom = Boolean(ovVal && ovVal === lvl);
        return `<button type="button" data-ind-crit="${escapeHtml(member.code)}|${scope}|${escapeHtml(crit.id)}|${lvl}" class="w-6 h-6 rounded-md text-[10px] font-bold border ${
          isCustom
            ? 'bg-amber-500 text-white border-amber-600'
            : isActive
              ? 'bg-slate-800 dark:bg-zinc-200 text-white dark:text-zinc-900 border-slate-800 dark:border-zinc-200'
              : 'bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-700 text-slate-500'
        }">${lvl}</button>`;
      }).join('');
      return `<div class="flex items-center justify-between gap-2 text-xs py-1 border-b border-slate-100 dark:border-zinc-800 last:border-b-0">
        <span class="truncate text-slate-700 dark:text-zinc-300">${escapeHtml(crit.name)}</span>
        <div class="flex items-center gap-1 shrink-0">${pills}</div>
      </div>`;
    };

    return `
      <div class="rounded-xl border ${res.hasOverride ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50/30 dark:bg-amber-500/5' : 'border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-950/50'} overflow-hidden">
        <div class="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="font-mono text-xs font-extrabold px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900">${escapeHtml(member.code)}</span>
            ${renderSupportChipsHtml(getStudentSupportTags(coreData, member.code, proj.grade), { compact: true })}
            <span class="text-xs font-semibold text-slate-600 dark:text-zinc-300">${escapeHtml(role.name)}</span>
            ${member.adaptedAccess !== 'Estándar' ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300">${escapeHtml(member.adaptedAccess)}</span>` : ''}
            ${res.hasOverride ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300">Ajustado</span>' : ''}
          </div>
          <div class="flex flex-wrap items-center gap-3 text-xs">
            <span class="text-sky-700 dark:text-sky-300 font-bold tabular-nums">P: ${formatNumEs(res.productGrade)}</span>
            <span class="text-emerald-700 dark:text-emerald-300 font-bold tabular-nums">E: ${formatNumEs(res.teamworkGrade)}</span>
            <span class="font-extrabold tabular-nums">Final: ${formatNumEs(res.finalGrade)}</span>
            ${off ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${off.cls}">${off.code}</span>` : ''}
            <button type="button" data-toggle-ind="${escapeHtml(member.code)}" class="px-2.5 py-1 rounded-lg border text-[11px] font-semibold bg-white dark:bg-zinc-900 border-slate-300 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-800">
              ${expanded ? 'Ocultar ajuste' : 'Ajustar individual'}
            </button>
          </div>
        </div>
        ${expanded ? `
          <div class="px-4 pb-4 pt-2 border-t border-slate-200/80 dark:border-zinc-800 space-y-3 bg-white/70 dark:bg-zinc-900/60">
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div class="text-[11px] font-bold uppercase text-sky-700 dark:text-sky-300 mb-1.5">Sobrescribir criterios · Producto</div>
                ${snap.product.criteria.map((c) => overrideRow('product', c, snap.product.levelLabels.length)).join('')}
              </div>
              <div>
                <div class="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-300 mb-1.5">Sobrescribir criterios · Equipo</div>
                ${snap.teamwork.criteria.map((c) => overrideRow('teamwork', c, snap.teamwork.levelLabels.length)).join('')}
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Ajuste fino Producto (±2)</label>
                <input type="number" step="0.25" min="-2" max="2" data-ind-delta="${escapeHtml(member.code)}|productDelta" value="${Number(ind.productDelta) || 0}" class="w-full px-2.5 py-1.5 rounded-lg border text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-700" />
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-slate-500 mb-1">Ajuste fino Equipo (±2)</label>
                <input type="number" step="0.25" min="-2" max="2" data-ind-delta="${escapeHtml(member.code)}|teamworkDelta" value="${Number(ind.teamworkDelta) || 0}" class="w-full px-2.5 py-1.5 rounded-lg border text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-700" />
              </div>
              <button type="button" data-reset-ind="${escapeHtml(member.code)}" class="px-3 py-1.5 rounded-lg border text-xs font-semibold border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800">Restaurar nota del equipo</button>
            </div>
            <div>
              <label class="block text-[11px] font-semibold text-slate-500 mb-1">Nota observable individual (opcional)</label>
              <textarea rows="2" data-ind-note="${escapeHtml(member.code)}" placeholder="Evidencia concreta observada para este código..." class="w-full px-3 py-2 rounded-xl border text-xs bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-700">${escapeHtml(ind.note || '')}</textarea>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');

  updateEvalScoresSummary();
}

function saveCurrentEvaluation() {
  const proj = getActiveProject();
  const team = getTeamById(proj, ui.evalTeamId);
  if (!team) return;

  const snap = getActiveEvalRubricSnapshot();
  const prodScore = computeRubricScore(ui.evalDraft.teamProductScores, snap.product);
  const teamScore = computeRubricScore(ui.evalDraft.teamTeamworkScores, snap.teamwork);
  if (prodScore === null || teamScore === null) {
    showToast('Selecciona al menos un criterio en Producto final y en Trabajo en equipo.', 'info');
    return;
  }

  const dateStr = $('eval-date').value || todayDateInput();
  const dateMs = Date.parse(`${dateStr}T12:00:00`) || Date.now();

  if (ui.editingEvalId) {
    const idx = state.evaluations.findIndex((e) => e.id === ui.editingEvalId);
    if (idx !== -1) {
      state.evaluations[idx] = {
        ...state.evaluations[idx],
        date: dateMs,
        dateStr,
        teamName: team.name,
        membersSnapshot: deepClone(team.members),
        teamProductScores: deepClone(ui.evalDraft.teamProductScores),
        teamTeamworkScores: deepClone(ui.evalDraft.teamTeamworkScores),
        teamComment: ($('eval-team-comment').value || '').trim(),
        individualAdjustments: deepClone(ui.evalDraft.individualAdjustments),
        updatedAt: Date.now()
      };
    }
    showToast(`Evaluación actualizada para ${team.name} (rubricSnapshot conservado).`);
  } else {
    const newEval = {
      id: uid('eval'),
      projectId: proj.id,
      projectTitle: proj.title,
      grade: proj.grade,
      cycle: proj.cycle,
      area: proj.area,
      term: proj.term,
      teamId: team.id,
      teamName: team.name,
      date: dateMs,
      dateStr,
      rubricSnapshot: deepClone(snap),
      membersSnapshot: deepClone(team.members),
      teamProductScores: deepClone(ui.evalDraft.teamProductScores),
      teamTeamworkScores: deepClone(ui.evalDraft.teamTeamworkScores),
      teamComment: ($('eval-team-comment').value || '').trim(),
      individualAdjustments: deepClone(ui.evalDraft.individualAdjustments),
      updatedAt: Date.now()
    };
    state.evaluations.unshift(newEval);
    ui.editingEvalId = newEval.id;
    showToast(`Evaluación guardada para ${team.name}.`);
  }

  state.evaluations.sort((a, b) => (b.date || 0) - (a.date || 0));
  saveState({ touchUpdatedAt: true, syncCloud: true });
  renderAll();
}

// ============================================================================
// VISTA 3: RÚBRICAS
// ============================================================================
function renderRubricsView() {
  const proj = getActiveProject();
  if (!proj) return;
  const tab = ui.activeRubricTab;
  const rubric = proj.rubrics[tab];

  document.querySelectorAll('.rubric-tab-btn').forEach((btn) => {
    const active = btn.getAttribute('data-rubric-tab') === tab;
    btn.className = `rubric-tab-btn py-2.5 px-3 rounded-lg text-xs sm:text-sm font-bold transition-all ${
      active
        ? (tab === 'product' ? 'bg-sky-600 text-white shadow-sm' : 'bg-emerald-600 text-white shadow-sm')
        : 'text-slate-600 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-zinc-800'
    }`;
  });

  $('rubric-title-input').value = rubric.title || '';
  $('rubric-scale-select').value = String(rubric.levelLabels.length === 4 ? 4 : 5);

  const wSum = getTotalWeight(rubric);
  const statusEl = $('rubric-weight-status');
  if (wSum === 100) {
    statusEl.className = 'text-xs font-semibold px-3 py-2 rounded-xl border bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300';
    statusEl.textContent = `Suma de pesos: 100% (correcto). Criterios: ${rubric.criteria.length}.`;
  } else {
    statusEl.className = 'text-xs font-semibold px-3 py-2 rounded-xl border bg-amber-50 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-300';
    statusEl.textContent = `Suma de pesos actual: ${wSum}%. Pulsa "Equilibrar pesos 100%" para normalizar.`;
  }

  $('rubric-level-labels').innerHTML = rubric.levelLabels.map((lbl, idx) => `
    <div>
      <span class="block text-[10px] font-bold text-slate-400 mb-0.5">N${idx + 1}${idx === 1 ? ' (IN <5)' : ''}</span>
      <input type="text" data-r-label-idx="${idx}" value="${escapeHtml(lbl)}" class="w-full px-2.5 py-1.5 rounded-lg border text-xs font-semibold bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800" />
    </div>
  `).join('');

  $('rubric-criteria-editor').innerHTML = renderRubricEditorMatrix({
    rubric,
    headerLabelAttr: 'data-proj-hdr-lbl',
    getCritNameAttrs: (_c, cIdx) => `data-crit-field="name" data-crit-idx="${cIdx}"`,
    getCritWeightAttrs: (_c, cIdx) => `data-crit-field="weight" data-crit-idx="${cIdx}"`,
    getCritRefAttrs: (_c, cIdx) => `data-crit-field="curriculumRef" data-crit-idx="${cIdx}"`,
    getDescAttrs: (_c, cIdx, lIdx) => `data-crit-level="${cIdx}|${lIdx}"`,
    getExtraCritHtml: (c, cIdx) => `
      <div>
        <span class="sd-rm-ed-label">Bloque Reports</span>
        <select data-crit-field="reportsBlock" data-crit-idx="${cIdx}" class="sd-rm-input">
          ${REPORTS_BLOCKS.map((b) => `<option value="${b.id}" ${c.reportsBlock === b.id ? 'selected' : ''}>${escapeHtml(b.label)}</option>`).join('')}
        </select>
      </div>
    `,
    getRemoveButtonHtml: (_c, cIdx) => rubric.criteria.length > 1
      ? `<button type="button" data-delete-crit="${cIdx}" class="px-2 py-0.5 rounded-lg border text-xs font-bold text-rose-600 border-rose-200 dark:border-rose-500/30 hover:bg-rose-50" title="Eliminar criterio">×</button>`
      : ''
  });
}

function pushRubricUndo() {
  const proj = getActiveProject();
  ui.previousRubrics = { projectId: proj.id, rubrics: deepClone(proj.rubrics) };
}

function balanceRubricWeights(rubric) {
  const count = rubric.criteria.length;
  if (!count) return;
  const sum = getTotalWeight(rubric);
  let running = 0;
  if (sum <= 0) {
    const base = Math.floor(100 / count);
    rubric.criteria.forEach((c, i) => {
      c.weight = i === count - 1 ? 100 - running : base;
      running += c.weight;
    });
  } else {
    rubric.criteria.forEach((c, i) => {
      if (i === count - 1) c.weight = Math.max(1, 100 - running);
      else {
        const w = Math.max(1, Math.round(((Number(c.weight) || 0) / sum) * 100));
        c.weight = w;
        running += w;
      }
    });
  }
}

function resizeRubricScale(rubric, newSize) {
  const oldSize = rubric.levelLabels.length;
  if (oldSize === newSize) return;
  if (newSize === 4) {
    rubric.levelLabels = [...DEFAULT_LABELS_4];
    rubric.criteria.forEach((c) => {
      const lvls = c.levels || [];
      if (lvls.length >= 5) c.levels = [lvls[0], lvls[1], lvls[2], lvls[4]];
      else c.levels = lvls.slice(0, 4);
    });
  } else {
    rubric.levelLabels = [...DEFAULT_LABELS_5];
    rubric.criteria.forEach((c) => {
      const lvls = c.levels || [];
      if (lvls.length === 4) c.levels = [lvls[0], lvls[1], lvls[2], lvls[2], lvls[3]];
      while (c.levels.length < 5) c.levels.push('');
    });
  }
}

// ============================================================================
// VISTA 4: AUTOEVALUACIÓN / COEVALUACIÓN (DIANA SVG + COTEJO) Y RECORTABLES
// ============================================================================
const DIANA_SECTORS = [
  'Aporté ideas y trabajo',
  'Cumplí mi rol',
  'Escuché con respeto',
  'Cuidé el material',
  'Ayudé al equipo',
  'Gestioné el tiempo'
];

const CHECKLIST_ITEMS = [
  'Escuchamos las ideas de todos antes de decidir.',
  'Repartimos las tareas de forma justa.',
  'Terminamos a tiempo nuestro trabajo.',
  'Cuidamos el cuaderno, mural y material común.',
  'Resolvimos dudas o desacuerdos hablando con calma.',
  'Todos sabemos explicar lo que hemos aprendido.'
];

function buildDianaSvgHtml(small = false) {
  const size = small ? 220 : 300;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = small ? 72 : 98;
  const rings = [4, 3, 2, 1];
  const n = DIANA_SECTORS.length;

  const circles = rings.map((r) => {
    const rad = (maxR * r) / 4;
    return `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="#ffffff" stroke="#111111" stroke-width="1.4"/>`;
  }).join('');

  const spokes = [];
  const labels = [];
  for (let i = 0; i < n; i++) {
    const angle = (i * 2 * Math.PI) / n - Math.PI / 2;
    const x2 = cx + maxR * Math.cos(angle);
    const y2 = cy + maxR * Math.sin(angle);
    spokes.push(`<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#111111" stroke-width="1.2"/>`);

    const midAngle = angle + Math.PI / n;
    const lx = cx + (maxR + (small ? 18 : 24)) * Math.cos(midAngle);
    const ly = cy + (maxR + (small ? 18 : 24)) * Math.sin(midAngle);
    labels.push(`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-size="${small ? '9.5' : '10.5'}" font-weight="bold" fill="#000000">${i + 1}</text>`);
  }

  const ringNums = [1, 2, 3, 4].map((r) => {
    const ry = cy - (maxR * r) / 4 + 10;
    return `<text x="${cx + 4}" y="${ry.toFixed(1)}" font-size="8" font-weight="bold" fill="#333333">${r}</text>`;
  }).join('');

  const legend = DIANA_SECTORS.map((s, i) => `<span><strong>${i + 1}.</strong> ${escapeHtml(s)}</span>`).join(' · ');

  return `
    <div style="text-align:center;">
      <svg viewBox="0 0 ${size} ${size}" class="${small ? 'coop-diana-svg-sm' : 'coop-diana-svg'}" role="img" aria-label="Diana de autoevaluación cooperativa">
        ${circles}
        ${spokes.join('')}
        ${ringNums}
        ${labels.join('')}
      </svg>
      <div style="font-size:${small ? '8.5px' : '9.5px'}; line-height:1.35; color:#111; margin-top:4px;">${legend}</div>
      <div style="font-size:${small ? '8px' : '8.8px'}; color:#333; margin-top:2px;">(Colorea desde el centro: 1 = necesito ayuda · 2 = a veces · 3 = casi siempre · 4 = siempre)</div>
    </div>
  `;
}

function buildCoopCardHtml(proj, meta, format, compact) {
  const showDiana = format === 'both' || format === 'diana';
  const showChecklist = format === 'both' || format === 'checklist';

  const headerLine = `
    <div style="border-bottom:1.5px solid #000; padding-bottom:5px; margin-bottom:${compact ? '6px' : '10px'}; display:flex; justify-content:space-between; align-items:flex-end; gap:8px;">
      <div>
        <div style="font-size:${compact ? '12px' : '15px'}; font-weight:800; color:#000;">Autoevaluación y Coevaluación Cooperativa</div>
        <div style="font-size:${compact ? '9.5px' : '11px'}; color:#222;">${escapeHtml(proj.title)} · ${escapeHtml(proj.grade)} (${escapeHtml(proj.term)})</div>
      </div>
      <div style="font-size:${compact ? '9.5px' : '10.5px'}; text-align:right; color:#000;">
        <div><strong>Código / Equipo:</strong> ${escapeHtml(meta.label || '________________')}</div>
        <div><strong>Rol:</strong> ${escapeHtml(meta.role || '____________')} &nbsp; <strong>Fecha:</strong> ____/____/______</div>
      </div>
    </div>
  `;

  const dianaBlock = showDiana ? `
    <div style="margin-bottom:${compact ? '6px' : '10px'};">
      <div style="font-size:${compact ? '9.5px' : '11px'}; font-weight:800; text-transform:uppercase; margin-bottom:3px;">1. Diana del equipo</div>
      ${buildDianaSvgHtml(compact)}
    </div>
  ` : '';

  const checklistBlock = showChecklist ? `
    <div style="margin-bottom:${compact ? '6px' : '10px'};">
      <div style="font-size:${compact ? '9.5px' : '11px'}; font-weight:800; text-transform:uppercase; margin-bottom:3px;">${showDiana ? '2.' : '1.'} Lista de cotejo del equipo</div>
      <table class="coop-checklist-table" style="font-size:${compact ? '9.2px' : '11px'};">
        <thead>
          <tr>
            <th style="text-align:left; width:64%;">¿Cómo hemos trabajado?</th>
            <th style="width:12%;">Sí</th>
            <th style="width:12%;">A veces</th>
            <th style="width:12%;">A mejorar</th>
          </tr>
        </thead>
        <tbody>
          ${CHECKLIST_ITEMS.map((item) => `
            <tr>
              <td>${escapeHtml(item)}</td>
              <td style="text-align:center;"><span class="coop-check-box"></span></td>
              <td style="text-align:center;"><span class="coop-check-box"></span></td>
              <td style="text-align:center;"><span class="coop-check-box"></span></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  ` : '';

  const lineCount = compact ? 1 : 2;
  const linesHtml = Array.from({ length: lineCount }, () => '<div class="coop-line"></div>').join('');
  const reflection = `
    <div style="display:grid; grid-template-columns:${compact ? '1fr 1fr 1fr' : '1fr'}; gap:${compact ? '8px' : '10px'};">
      <div>
        <div style="font-size:${compact ? '9px' : '10.5px'}; font-weight:800;">Qué aporté al equipo:</div>
        ${linesHtml}
      </div>
      <div>
        <div style="font-size:${compact ? '9px' : '10.5px'}; font-weight:800;">Cómo trabajamos juntos:</div>
        ${linesHtml}
      </div>
      <div>
        <div style="font-size:${compact ? '9px' : '10.5px'}; font-weight:800;">Qué mejoraría la próxima vez:</div>
        ${linesHtml}
      </div>
    </div>
  `;

  return `<div class="${compact ? 'coop-sheet-half' : 'coop-sheet'}">${headerLine}${dianaBlock}${checklistBlock}${reflection}</div>`;
}

function getPrintableEntriesList() {
  const proj = getActiveProject();
  const mode = ui.printOpts.mode;
  const teamFilter = ui.printOpts.teamId;
  const teams = teamFilter === 'all' ? proj.teams : proj.teams.filter((t) => t.id === teamFilter);

  if (mode === 'students') {
    const out = [];
    teams.forEach((t) => t.members.forEach((m) => {
      out.push({ label: `${m.code} (${t.name})`, role: getRoleById(proj, m.roleId).name });
    }));
    if (out.length) return out;
  }
  if (mode === 'teams') {
    const out = teams.map((t) => ({
      label: `${t.name} (${t.members.map((m) => m.code).join(', ')})`,
      role: 'Equipo completo'
    }));
    if (out.length) return out;
  }
  return ui.printOpts.layout === '2'
    ? [{ label: '', role: '' }, { label: '', role: '' }]
    : [{ label: '', role: '' }];
}

function buildPrintablePagesHtml() {
  const proj = getActiveProject();
  const entries = getPrintableEntriesList();
  const perPage = ui.printOpts.layout === '2' ? 2 : 1;
  const compact = perPage === 2;
  const pages = [];
  for (let i = 0; i < entries.length; i += perPage) {
    const slice = entries.slice(i, i + perPage);
    const body = slice.map((meta) => buildCoopCardHtml(proj, meta, ui.printOpts.format, compact))
      .join('<div class="coop-cut-divider"><span>&#9986; RECORTAR</span></div>');
    pages.push(`<div class="coop-preview-page">${body}</div>`);
  }
  return pages.join('');
}

function renderPrintablesView() {
  const proj = getActiveProject();
  if (!proj) return;
  const sel = $('print-team-filter');
  const prev = ui.printOpts.teamId;
  sel.innerHTML = `<option value="all">Todos los equipos</option>` + proj.teams.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('');
  sel.value = prev === 'all' || proj.teams.some((t) => t.id === prev) ? prev : 'all';
  ui.printOpts.teamId = sel.value;

  $('print-format').value = ui.printOpts.format;
  $('print-layout').value = ui.printOpts.layout;
  $('print-mode').value = ui.printOpts.mode;

  $('coop-print-preview').innerHTML = buildPrintablePagesHtml();
}

function openCoopStandalonePrint(forWord = false) {
  const proj = getActiveProject();
  const pagesHtml = buildPrintablePagesHtml();
  const toolbar = forWord ? '' : `
    <div class="no-print" style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:10px 14px; margin-bottom:12px; border:1px solid #cbd5e1; border-radius:8px; background:#f8fafc; font-family:system-ui,sans-serif; font-size:13px;">
      <span><strong>Autoevaluación cooperativa</strong> · ${escapeHtml(proj.title)} · A4 vertical B/N.</span>
      <span style="display:flex; gap:8px;">
        <button type="button" onclick="window.print()" style="background:#0f172a; color:#fff; border:none; border-radius:6px; padding:7px 14px; font-weight:700; cursor:pointer;">Imprimir / PDF</button>
        <button type="button" onclick="window.close()" style="background:#fff; color:#0f172a; border:1px solid #cbd5e1; border-radius:6px; padding:7px 12px; font-weight:600; cursor:pointer;">Cerrar</button>
      </span>
    </div>`;

  const doc = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="es">
<head>
  <meta charset="utf-8" />
  <title>Diana y cotejo cooperativo · ${escapeHtml(proj.title)}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body { font-family: Calibri, Arial, sans-serif; color: #000; background: #fff; margin: ${forWord ? '0' : '12px auto'}; max-width: ${forWord ? 'none' : '190mm'}; }
    .coop-preview-page { page-break-after: always; break-after: page; }
    .coop-preview-page:last-child { page-break-after: auto; break-after: auto; }
    .coop-sheet { border: 1.5px solid #000; padding: 14px; break-inside: avoid; }
    .coop-sheet-half { border: 1.25px solid #000; padding: 10px 12px; break-inside: avoid; }
    .coop-cut-divider { border-top: 1.5px dashed #444; margin: 12px 0; text-align: center; line-height: 0; }
    .coop-cut-divider span { background: #fff; padding: 0 8px; font-size: 9px; font-weight: bold; }
    .coop-diana-svg { width: 290px; height: 290px; display: block; margin: 0 auto; }
    .coop-diana-svg-sm { width: 175px; height: 175px; display: block; margin: 0 auto; }
    .coop-checklist-table { width: 100%; border-collapse: collapse; }
    .coop-checklist-table th, .coop-checklist-table td { border: 1px solid #000; padding: 4px 6px; }
    .coop-checklist-table th { background: #efefef; font-weight: bold; }
    .coop-check-box { display: inline-block; width: 12px; height: 12px; border: 1.5px solid #000; }
    .coop-line { border-bottom: 1px solid #555; height: 18px; }
    @media print { .no-print { display: none !important; } body { margin: 0; max-width: none; } }
  </style>
</head>
<body>${toolbar}${pagesHtml}</body>
</html>`;

  if (forWord) {
    downloadBlob(new Blob(['\ufeff', doc], { type: 'application/msword;charset=utf-8' }), `Diana_Cotejo_Cooperativo_${proj.grade.replace(/\s+/g, '')}.doc`);
    showToast('Ficha cooperativa descargada en Word (.doc).');
    return;
  }
  const win = window.open('', '_blank', 'width=920,height=780');
  if (!win) {
    showToast('Ventana bloqueada. Usa "Descargar Word (.doc)" o permite ventanas emergentes.', 'info');
    return;
  }
  win.document.open();
  win.document.write(doc);
  win.document.close();
  win.focus();
}

function openProyectosCutouts(initialModality = 'individual') {
  const proj = getActiveProject();
  const evals = getProjectEvaluations(proj.id);
  if (!evals.length) {
    showToast('Guarda primero al menos una evaluación para generar tarjetas recortables.', 'info');
    return;
  }

  const items = [];
  evals.forEach((ev) => {
    const snap = ev.rubricSnapshot;
    const pMax = snap.product.levelLabels.length;
    const tMax = snap.teamwork.levelLabels.length;
    const dateStr = formatDateEs(ev.date);

    // Tarjeta de equipo completo
    const pScore = computeRubricScore(ev.teamProductScores, snap.product);
    const tScore = computeRubricScore(ev.teamTeamworkScores, snap.teamwork);
    const fScore = (pScore !== null && tScore !== null)
      ? round2((pScore * snap.productWeight + tScore * snap.teamworkWeight) / Math.max(1, snap.productWeight + snap.teamworkWeight))
      : null;
    const fOff = fScore !== null ? getOfficialGrade(fScore) : { code: '—', label: '' };
    const teamCriteriaItems = [
      ...snap.product.criteria.map((c) => ev.teamProductScores[c.id] ? { name: `[P] ${c.name}`, level: ev.teamProductScores[c.id], maxLevel: pMax } : null),
      ...snap.teamwork.criteria.map((c) => ev.teamTeamworkScores[c.id] ? { name: `[E] ${c.name}`, level: ev.teamTeamworkScores[c.id], maxLevel: tMax } : null)
    ].filter(Boolean);

    items.push({
      id: `${ev.id}_team`,
      studentName: `${ev.teamName} (${(ev.membersSnapshot || []).map((m) => m.code).join(', ')})`,
      taskTitle: ev.projectTitle,
      modalityLabel: 'Equipo',
      modalityKey: 'team',
      dateStr,
      timestamp: ev.date || 0,
      scoreText: fScore !== null ? `P:${formatNumEs(pScore, 1)} E:${formatNumEs(tScore, 1)} · ${formatNumEs(fScore)}/10` : '',
      gradeCode: fOff.code,
      gradeLabel: fOff.label,
      comment: ev.teamComment || '',
      criteriaItems: teamCriteriaItems
    });

    // Tarjetas individuales por código anónimo
    (ev.membersSnapshot || []).forEach((member) => {
      const res = computeMemberResult(member, ev);
      const off = res.finalGrade !== null ? getOfficialGrade(res.finalGrade) : { code: '—', label: '' };
      const indCrit = [
        ...snap.product.criteria.map((c) => res.effectiveProductScores[c.id] ? { name: `[P] ${c.name}`, level: res.effectiveProductScores[c.id], maxLevel: pMax } : null),
        ...snap.teamwork.criteria.map((c) => res.effectiveTeamworkScores[c.id] ? { name: `[E] ${c.name}`, level: res.effectiveTeamworkScores[c.id], maxLevel: tMax } : null)
      ].filter(Boolean);
      const commentParts = [];
      if (res.note) commentParts.push(res.note);
      else if (ev.teamComment) commentParts.push(ev.teamComment);

      items.push({
        id: `${ev.id}_${member.code}`,
        studentName: `${member.code} · ${ev.teamName}`,
        taskTitle: ev.projectTitle,
        modalityLabel: 'Individual',
        modalityKey: 'individual',
        dateStr,
        timestamp: ev.date || 0,
        scoreText: res.finalGrade !== null ? `P:${formatNumEs(res.productGrade, 1)} E:${formatNumEs(res.teamworkGrade, 1)} · ${formatNumEs(res.finalGrade)}/10` : '',
        gradeCode: off.code,
        gradeLabel: off.label,
        comment: commentParts.join('\n'),
        criteriaItems: indCrit
      });
    });
  });

  openCutoutModal({
    appTitle: 'Proyectos y Sociales',
    courseName: `${proj.grade} · ${proj.title}`,
    subtitle: `${proj.cycle} · Decreto 61/2022 · Doble nota (${proj.productWeight}% P / ${proj.teamworkWeight}% E)`,
    filePrefix: 'recortables_proyectos',
    supportsTaskFilter: true,
    supportsModality: true,
    modalityFieldLabel: 'Formato de tarjeta',
    modalityOptions: [
      { value: 'individual', label: 'Por alumno individual' },
      { value: 'team', label: 'Por equipo completo' },
      { value: 'all', label: 'Equipos y alumnado' }
    ],
    initialModality,
    items
  });
}

// ============================================================================
// VISTA 5: ANALÍTICA, CHART.JS Y EXPORTACIONES
// ============================================================================
function getFilteredEvaluations() {
  return state.evaluations.filter((ev) => {
    if (ui.filters.projectId !== 'all' && ev.projectId !== ui.filters.projectId) return false;
    if (ui.filters.term !== 'all' && ev.term !== ui.filters.term) return false;
    if (ui.filters.teamId !== 'all' && ev.teamId !== ui.filters.teamId) return false;
    if (ui.filters.studentCode !== 'all') {
      const hasCode = (ev.membersSnapshot || []).some((m) => m.code === ui.filters.studentCode);
      if (!hasCode) return false;
    }
    return true;
  });
}

function getFilteredMemberRows(evals) {
  const rows = [];
  evals.forEach((ev) => {
    (ev.membersSnapshot || []).forEach((m) => {
      if (ui.filters.studentCode !== 'all' && m.code !== ui.filters.studentCode) return;
      const res = computeMemberResult(m, ev);
      rows.push({ ev, member: m, res });
    });
  });
  return rows;
}

function destroyChart(key) {
  if (ui.charts[key]) {
    ui.charts[key].destroy();
    ui.charts[key] = null;
  }
}

function renderAnalyticsView() {
  // Poblar filtros
  const projSel = $('flt-project');
  projSel.innerHTML = `<option value="all">Todos los proyectos</option>` +
    state.projects.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title)} (${escapeHtml(p.grade)})</option>`).join('');
  if (ui.filters.projectId !== 'all' && !state.projects.some((p) => p.id === ui.filters.projectId)) ui.filters.projectId = 'all';
  projSel.value = ui.filters.projectId;
  $('flt-term').value = ui.filters.term;

  const teamsMap = new Map();
  const studentsSet = new Set();
  state.evaluations.forEach((ev) => {
    if (ui.filters.projectId !== 'all' && ev.projectId !== ui.filters.projectId) return;
    teamsMap.set(ev.teamId, ev.teamName);
    (ev.membersSnapshot || []).forEach((m) => studentsSet.add(m.code));
  });

  const teamSel = $('flt-team');
  teamSel.innerHTML = `<option value="all">Todos los equipos</option>` +
    Array.from(teamsMap.entries()).map(([id, name]) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join('');
  if (ui.filters.teamId !== 'all' && !teamsMap.has(ui.filters.teamId)) ui.filters.teamId = 'all';
  teamSel.value = ui.filters.teamId;

  const stuSel = $('flt-student');
  const sortedStudents = Array.from(studentsSet).sort((a, b) => a.localeCompare(b, 'es'));
  stuSel.innerHTML = `<option value="all">Todo el alumnado</option>` +
    sortedStudents.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  if (ui.filters.studentCode !== 'all' && !studentsSet.has(ui.filters.studentCode)) ui.filters.studentCode = 'all';
  stuSel.value = ui.filters.studentCode;

  const evals = getFilteredEvaluations();
  const memberRows = getFilteredMemberRows(evals);

  // KPIs compactos (respetando null vs 0)
  const theme = getChartTheme();
  const prods = memberRows.map((r) => r.res.productGrade).filter(isValidScore);
  const works = memberRows.map((r) => r.res.teamworkGrade).filter(isValidScore);
  const finals = memberRows.map((r) => r.res.finalGrade).filter(isValidScore);
  const pAvg = meanOrNull(prods, 2);
  const wAvg = meanOrNull(works, 2);
  const fAvg = meanOrNull(finals, 2);
  const gapsCount = memberRows.filter((r) => isValidScore(r.res.productGrade) && isValidScore(r.res.teamworkGrade) && Math.abs(r.res.productGrade - r.res.teamworkGrade) >= 1.5).length;

  // Cobertura respecto al pool de alumnos del proyecto activo o de los proyectos filtrados
  const targetProjects = ui.filters.project && ui.filters.project !== 'all'
    ? state.projects.filter((p) => p.id === ui.filters.project)
    : state.projects;
  const poolCodes = new Set();
  targetProjects.forEach((p) => (p.studentPool || []).forEach((c) => poolCodes.add(String(c).toUpperCase())));
  memberRows.forEach((r) => poolCodes.add(String(r.member.code || '').toUpperCase()));
  const evalCodes = new Set(memberRows.map((r) => String(r.member.code || '').toUpperCase()));
  const evalPct = poolCodes.size ? Math.round((evalCodes.size / poolCodes.size) * 100) : 0;

  // Tendencia por fecha de evaluación (solo dentro de la misma firma si hay varias)
  const sigBuckets = new Map();
  evals.forEach((ev) => {
    const sig = ev.rubricSnapshot.signature || computeRubricSignature(ev.rubricSnapshot.product, ev.rubricSnapshot.teamwork);
    const list = sigBuckets.get(sig) || [];
    list.push(ev);
    sigBuckets.set(sig, list);
  });
  const sigKeys = Array.from(sigBuckets.keys());
  const trendSig = ui.filters.signature && sigBuckets.has(ui.filters.signature) ? ui.filters.signature : (sigKeys[0] || null);
  const trendEvals = trendSig ? sigBuckets.get(trendSig) : [];
  const byDateFinal = new Map();
  trendEvals.slice().sort((a, b) => (a.date || 0) - (b.date || 0)).forEach((ev) => {
    const dk = toDateKey(ev.date);
    if (!dk) return;
    if (!byDateFinal.has(dk)) byDateFinal.set(dk, []);
    const mRows = memberRows.filter((r) => r.ev.id === ev.id && isValidScore(r.res.finalGrade));
    mRows.forEach((r) => byDateFinal.get(dk).push(r.res.finalGrade));
  });
  const trend = computeTrend(Array.from(byDateFinal.values()).map((arr) => meanOrNull(arr, 2)), { unit: 'pts', decimals: 1 });
  const fBand = getOfficialBandCode(fAvg);

  renderKpiStrip($('proyectos-kpi-strip'), [
    {
      label: 'Media Final',
      value: isValidScore(fAvg) ? formatDecimal(fAvg, 2) : '—',
      badge: fBand !== '—' ? fBand : null,
      badgeType: !isValidScore(fAvg) ? 'muted' : (fAvg >= 7 ? 'up' : (fAvg >= 5 ? 'flat' : 'down')),
      sub: `Prod: ${formatDecimal(pAvg, 2)} · Coop: ${formatDecimal(wAvg, 2)}`
    },
    {
      label: 'Alumnado evaluado',
      value: `${evalPct}%`,
      sub: `${evalCodes.size} de ${poolCodes.size} códigos`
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
      label: 'Registros / brecha ≥1,5',
      value: `${evals.length}`,
      sub: `${gapsCount} con brecha Prod. vs Equipo`
    }
  ]);

  // Tabla
  $('analytics-table-count').textContent = `${evals.length} registros`;
  $('analytics-evals-tbody').innerHTML = evals.length
    ? evals.map((ev) => {
        const snap = ev.rubricSnapshot;
        const pTeam = computeRubricScore(ev.teamProductScores, snap.product);
        const wTeam = computeRubricScore(ev.teamTeamworkScores, snap.teamwork);
        const fTeam = (pTeam !== null && wTeam !== null)
          ? round2((pTeam * snap.productWeight + wTeam * snap.teamworkWeight) / Math.max(1, snap.productWeight + snap.teamworkWeight))
          : null;
        const off = fTeam !== null ? getOfficialGrade(fTeam) : { code: '—', cls: '' };
        const codes = (ev.membersSnapshot || []).map((m) => m.code).join(', ');
        const adjCount = Object.values(ev.individualAdjustments || {}).filter((a) =>
          Object.keys(a.productOverrides || {}).length || Object.keys(a.teamworkOverrides || {}).length || a.productDelta || a.teamworkDelta || a.note
        ).length;
        return `
          <tr class="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40">
            <td class="px-4 py-3 whitespace-nowrap">${formatDateEs(ev.date)}</td>
            <td class="px-4 py-3">
              <div class="font-semibold">${escapeHtml(ev.projectTitle)}</div>
              <div class="text-[10px] text-slate-500">${escapeHtml(ev.grade)} · ${escapeHtml(ev.term)}</div>
            </td>
            <td class="px-4 py-3">
              <div class="font-bold">${escapeHtml(ev.teamName)} ${adjCount ? `<span class="ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300">${adjCount} aj.</span>` : ''}</div>
              <div class="text-[10px] font-mono text-slate-500">${escapeHtml(codes)}</div>
            </td>
            <td class="px-4 py-3 text-right font-bold text-sky-700 dark:text-sky-300 tabular-nums">${formatNumEs(pTeam)}</td>
            <td class="px-4 py-3 text-right font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">${formatNumEs(wTeam)}</td>
            <td class="px-4 py-3 text-right whitespace-nowrap">
              <span class="font-extrabold tabular-nums">${formatNumEs(fTeam)}</span>
              <span class="ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded ${off.cls}">${off.code}</span>
            </td>
            <td class="px-4 py-3 text-right whitespace-nowrap space-x-1">
              <button type="button" data-edit-eval="${escapeHtml(ev.id)}" class="px-2 py-1 rounded-lg border text-[11px] font-semibold border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800">Editar</button>
              <button type="button" data-delete-eval="${escapeHtml(ev.id)}" class="px-2 py-1 rounded-lg border text-[11px] font-semibold text-rose-600 border-rose-200 dark:border-rose-500/30 hover:bg-rose-50">Borrar</button>
            </td>
          </tr>
        `;
      }).join('')
    : '<tr><td colspan="7" class="px-4 py-8 text-center text-slate-400">No hay evaluaciones que coincidan con estos filtros.</td></tr>';

  renderActiveCharts(evals, memberRows);
}

function renderActiveCharts(evals, memberRows) {
  if (typeof window.Chart === 'undefined') return;
  const theme = getChartTheme();

  // Detectar firmas de rubricSnapshot antes de pintar progresión y criterios
  const sigMap = new Map();
  evals.forEach((ev) => {
    const sig = ev.rubricSnapshot.signature || computeRubricSignature(ev.rubricSnapshot.product, ev.rubricSnapshot.teamwork);
    const list = sigMap.get(sig) || [];
    list.push(ev);
    sigMap.set(sig, list);
  });
  const sigs = Array.from(sigMap.keys());
  const sigSel = $('flt-signature');
  const sigWarn = $('signature-warning');
  if (sigs.length > 1) {
    sigSel.classList.remove('hidden');
    sigSel.innerHTML = sigs.map((s, i) => `<option value="${escapeHtml(s)}">Estructura ${i + 1}: ${escapeHtml(sigMap.get(s)[0].rubricSnapshot.label || 'Rúbrica')} (${sigMap.get(s).length} ev.)</option>`).join('');
    if (!ui.filters.signature || !sigMap.has(ui.filters.signature)) ui.filters.signature = sigs[0];
    sigSel.value = ui.filters.signature;
    sigWarn.classList.remove('hidden');
    sigWarn.textContent = `Se han detectado ${sigs.length} estructuras de rúbrica distintas. Para no mezclar escalas incompatibles, progresión y criterios usan solo la seleccionada.`;
  } else {
    sigSel.classList.add('hidden');
    sigWarn.classList.add('hidden');
    ui.filters.signature = sigs[0] || null;
  }
  const chosenEvals = ui.filters.signature ? (sigMap.get(ui.filters.signature) || []) : [];
  const chosenIds = new Set(chosenEvals.map((e) => e.id));
  const chosenMemberRows = memberRows.filter((r) => chosenIds.has(r.ev.id));

  // 0. Progresión temporal: Producto final vs Trabajo cooperativo (sin mezclar firmas)
  const progCanvas = $('chart-progression');
  const progEmpty = $('empty-progression');
  destroyChart('progression');
  if (progCanvas) {
    const dateKeys = Array.from(new Set(chosenEvals.map((ev) => toDateKey(ev.date)).filter(Boolean))).sort();
    if (dateKeys.length < 2) {
      setChartEmptyState(progCanvas, progEmpty, {
        title: 'Se necesitan al menos 2 evaluaciones para trazar la tendencia',
        text: 'Registra evaluaciones compatibles (mismo rubricSnapshot) en al menos dos fechas distintas.'
      });
    } else {
      setChartEmptyState(progCanvas, progEmpty, null);
      const labels = dateKeys.map((dk) => formatShortDate(dk));
      const pSeries = dateKeys.map((dk) => meanOrNull(chosenMemberRows.filter((r) => toDateKey(r.ev.date) === dk).map((r) => r.res.productGrade), 2));
      const wSeries = dateKeys.map((dk) => meanOrNull(chosenMemberRows.filter((r) => toDateKey(r.ev.date) === dk).map((r) => r.res.teamworkGrade), 2));
      const datasets = [
        createLineDataset({ label: 'Producto final', data: pSeries, color: theme.prod, order: CHART_LAYERS.LINE_PRIMARY }),
        createLineDataset({ label: 'Trabajo cooperativo', data: wSeries, color: theme.coop, order: CHART_LAYERS.LINE_PRIMARY })
      ];
      if (ui.filters.student !== 'all' || ui.filters.team !== 'all') {
        const allCompatEvals = chosenEvals;
        const groupFinal = dateKeys.map((dk) => {
          const vals = [];
          allCompatEvals.filter((e) => toDateKey(e.date) === dk).forEach((ev) => {
            (ev.membersSnapshot || []).forEach((m) => {
              const res = computeMemberResult(m, ev);
              if (isValidScore(res.finalGrade)) vals.push(res.finalGrade);
            });
          });
          return meanOrNull(vals, 2);
        });
        datasets.push(createRefLineDataset({ label: 'Media final del grupo', data: groupFinal, color: theme.ref, order: CHART_LAYERS.LINE_REFERENCE }));
      }
      ui.charts.progression = new window.Chart(progCanvas.getContext('2d'), {
        type: 'line',
        data: { labels, datasets },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          scales: {
            y: { min: 0, max: 10, ticks: { color: theme.tick }, grid: { color: theme.grid } },
            x: { ticks: { color: theme.tick }, grid: { display: false } }
          },
          plugins: {
            sdReference: { lines: [{ axis: 'y', value: 5, color: theme.threshold, label: 'SU (5,0)' }] },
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

  // 1. Por equipo (agrupado por projectId::teamId, nunca solo por nombre)
  const teamAgg = new Map();
  evals.forEach((ev) => {
    const snap = ev.rubricSnapshot;
    const p = computeRubricScore(ev.teamProductScores, snap.product);
    const w = computeRubricScore(ev.teamTeamworkScores, snap.teamwork);
    const f = (isValidScore(p) && isValidScore(w))
      ? round2((p * snap.productWeight + w * snap.teamworkWeight) / Math.max(1, snap.productWeight + snap.teamworkWeight))
      : null;
    const key = `${ev.projectId || 'p'}::${ev.teamId || ev.teamName}`;
    const cur = teamAgg.get(key) || { label: ev.teamName, p: [], w: [], f: [] };
    if (isValidScore(p)) cur.p.push(p);
    if (isValidScore(w)) cur.w.push(w);
    if (isValidScore(f)) cur.f.push(f);
    teamAgg.set(key, cur);
  });
  const tEntries = Array.from(teamAgg.values());
  const teamsCanvas = $('chart-teams');
  const teamsEmpty = $('empty-teams');
  destroyChart('teams');
  if (!tEntries.length) {
    setChartEmptyState(teamsCanvas, teamsEmpty, 'No hay evaluaciones de equipos con los filtros actuales.');
  } else {
    setChartEmptyState(teamsCanvas, teamsEmpty, null);
    ui.charts.teams = new window.Chart(teamsCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: tEntries.map((t) => t.label),
        datasets: [
          createBarDataset({ label: 'Producto final', data: tEntries.map((t) => meanOrNull(t.p, 2)), backgroundColor: theme.prod, maxBarThickness: 28, order: CHART_LAYERS.BAR_PRIMARY }),
          createBarDataset({ label: 'Trabajo cooperativo', data: tEntries.map((t) => meanOrNull(t.w, 2)), backgroundColor: theme.coop, maxBarThickness: 28, order: CHART_LAYERS.BAR_SECONDARY }),
          createLineDataset({ label: 'Nota final', data: tEntries.map((t) => meanOrNull(t.f, 2)), color: theme.text, pointRadius: 4.5, order: CHART_LAYERS.LINE_PRIMARY })
        ]
      },
      plugins: [sdReferencePlugin],
      options: baseChartOptions(theme, {
        scales: {
          y: { min: 0, max: 10, ticks: { color: theme.tick }, grid: { color: theme.grid } },
          x: { ticks: { color: theme.tick }, grid: { display: false } }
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

  // 2. Por alumno (código anónimo)
  const stuAgg = new Map();
  memberRows.forEach(({ member, res }) => {
    const cur = stuAgg.get(member.code) || { p: [], w: [], f: [] };
    if (isValidScore(res.productGrade)) cur.p.push(res.productGrade);
    if (isValidScore(res.teamworkGrade)) cur.w.push(res.teamworkGrade);
    if (isValidScore(res.finalGrade)) cur.f.push(res.finalGrade);
    stuAgg.set(member.code, cur);
  });
  const sLabels = Array.from(stuAgg.keys()).sort((a, b) => a.localeCompare(b, 'es'));
  const stuCanvas = $('chart-students');
  const stuEmpty = $('empty-students');
  destroyChart('students');
  if (!sLabels.length) {
    setChartEmptyState(stuCanvas, stuEmpty, 'No hay registros por código anónimo con los filtros actuales.');
  } else {
    setChartEmptyState(stuCanvas, stuEmpty, null);
    ui.charts.students = new window.Chart(stuCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: sLabels,
        datasets: [
          createBarDataset({ label: 'Producto final', data: sLabels.map((k) => meanOrNull(stuAgg.get(k).p, 2)), backgroundColor: theme.prod, maxBarThickness: 26, order: CHART_LAYERS.BAR_PRIMARY }),
          createBarDataset({ label: 'Trabajo cooperativo', data: sLabels.map((k) => meanOrNull(stuAgg.get(k).w, 2)), backgroundColor: theme.coop, maxBarThickness: 26, order: CHART_LAYERS.BAR_SECONDARY }),
          createLineDataset({ label: 'Nota final', data: sLabels.map((k) => meanOrNull(stuAgg.get(k).f, 2)), color: theme.text, pointRadius: 4, order: CHART_LAYERS.LINE_PRIMARY })
        ]
      },
      plugins: [sdReferencePlugin],
      options: baseChartOptions(theme, {
        scales: {
          y: { min: 0, max: 10, ticks: { color: theme.tick }, grid: { color: theme.grid } },
          x: { ticks: { color: theme.tick }, grid: { display: false } }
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

  // 3. Desglose por criterios (usa effective*Scores si hay filtro de alumno y null-safe)
  const useMemberRows = ui.filters.student !== 'all' && chosenMemberRows.length > 0;
  let cItems = [];
  if (chosenEvals.length) {
    const refSnap = chosenEvals[0].rubricSnapshot;
    const pMax = refSnap.product.levelLabels.length;
    const tMax = refSnap.teamwork.levelLabels.length;
    refSnap.product.criteria.forEach((c) => {
      const vals = useMemberRows
        ? chosenMemberRows.map((r) => (r.res.effectiveProductScores && r.res.effectiveProductScores[c.id]) || null).filter((v) => v >= 1).map((v) => (v / pMax) * 10)
        : chosenEvals.map((e) => e.teamProductScores[c.id]).filter((v) => v >= 1).map((v) => (v / pMax) * 10);
      cItems.push({ label: `[P] ${c.name}`, media: meanOrNull(vals, 2), count: vals.length, color: theme.prod });
    });
    refSnap.teamwork.criteria.forEach((c) => {
      const vals = useMemberRows
        ? chosenMemberRows.map((r) => (r.res.effectiveTeamworkScores && r.res.effectiveTeamworkScores[c.id]) || null).filter((v) => v >= 1).map((v) => (v / tMax) * 10)
        : chosenEvals.map((e) => e.teamTeamworkScores[c.id]).filter((v) => v >= 1).map((v) => (v / tMax) * 10);
      cItems.push({ label: `[E] ${c.name}`, media: meanOrNull(vals, 2), count: vals.length, color: theme.coop });
    });
  }
  const critCanvas = $('chart-criteria');
  const critEmpty = $('empty-criteria');
  destroyChart('criteria');
  if (!cItems.length || !cItems.some((i) => isValidScore(i.media))) {
    setChartEmptyState(critCanvas, critEmpty, 'Sin puntuaciones por criterio para la rúbrica seleccionada.');
  } else {
    setChartEmptyState(critCanvas, critEmpty, null);
    ui.charts.criteria = new window.Chart(critCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: cItems.map((i) => i.label.length > 26 ? `${i.label.slice(0, 25)}…` : i.label),
        datasets: [createBarDataset({
          label: 'Media /10',
          data: cItems.map((i) => i.media),
          backgroundColor: cItems.map((i) => i.color),
          maxBarThickness: 22,
          order: CHART_LAYERS.BAR_PRIMARY
        })]
      },
      plugins: [sdReferencePlugin],
      options: baseChartOptions(theme, {
        indexAxis: 'y',
        scales: {
          x: { min: 0, max: 10, ticks: { color: theme.tick }, grid: { color: theme.grid } },
          y: { ticks: { color: theme.text, font: { size: 10.5 } }, grid: { display: false } }
        },
        plugins: {
          legend: { display: false },
          sdReference: { lines: [{ axis: 'x', value: 5, color: theme.threshold, label: 'SU' }] },
          tooltip: {
            callbacks: {
              title: (items) => cItems[items[0].dataIndex].label,
              label: (ctx) => {
                const it = cItems[ctx.dataIndex];
                return isValidScore(it.media) ? `${formatDecimal(it.media, 2)} / 10 (n=${it.count})` : 'Sin dato';
              }
            }
          }
        }
      })
    });
  }

  // 4. Reparto por rol cooperativo
  const roleNames = new Map();
  state.projects.forEach((p) => (p.rolesCatalog || []).forEach((r) => roleNames.set(r.id, r.name)));
  const roleAgg = new Map();
  memberRows.forEach(({ member, res }) => {
    const rId = member.roleId || 'sin_rol';
    const rName = roleNames.get(rId) || (rId === 'sin_rol' ? 'Sin rol asignado' : rId);
    const cur = roleAgg.get(rId) || { name: rName, p: [], w: [], f: [], count: 0 };
    if (isValidScore(res.productGrade)) cur.p.push(res.productGrade);
    if (isValidScore(res.teamworkGrade)) cur.w.push(res.teamworkGrade);
    if (isValidScore(res.finalGrade)) cur.f.push(res.finalGrade);
    cur.count += 1;
    roleAgg.set(rId, cur);
  });
  const roleEntries = Array.from(roleAgg.values());
  const roleCanvas = $('chart-roles');
  const roleEmpty = $('empty-roles');
  destroyChart('roles');
  if (roleCanvas) {
    if (!roleEntries.length) {
      setChartEmptyState(roleCanvas, roleEmpty, 'No hay roles cooperativos evaluados con los filtros actuales.');
    } else {
      setChartEmptyState(roleCanvas, roleEmpty, null);
      ui.charts.roles = new window.Chart(roleCanvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: roleEntries.map((r) => r.name),
          datasets: [
            createBarDataset({ label: 'Producto', data: roleEntries.map((r) => meanOrNull(r.p, 2)), backgroundColor: theme.prod, maxBarThickness: 26, order: CHART_LAYERS.BAR_PRIMARY }),
            createBarDataset({ label: 'Cooperativo', data: roleEntries.map((r) => meanOrNull(r.w, 2)), backgroundColor: theme.coop, maxBarThickness: 26, order: CHART_LAYERS.BAR_SECONDARY }),
            createLineDataset({ label: 'Nota final', data: roleEntries.map((r) => meanOrNull(r.f, 2)), color: theme.text, pointRadius: 4, order: CHART_LAYERS.LINE_PRIMARY })
          ]
        },
        plugins: [sdReferencePlugin],
        options: baseChartOptions(theme, {
          scales: {
            y: { min: 0, max: 10, ticks: { color: theme.tick }, grid: { color: theme.grid } },
            x: { ticks: { color: theme.tick, font: { size: 10.5 } }, grid: { display: false } }
          },
          plugins: {
            sdReference: { lines: [{ axis: 'y', value: 5, color: theme.threshold }] },
            tooltip: {
              callbacks: {
                title: (items) => `${roleEntries[items[0].dataIndex].name} (n=${roleEntries[items[0].dataIndex].count})`,
                label: (ctx) => isValidScore(ctx.parsed.y) ? `${ctx.dataset.label}: ${formatDecimal(ctx.parsed.y, 2)} / 10` : `${ctx.dataset.label}: Sin dato`
              }
            }
          }
        })
      });
    }
  }
}

function exportCsv() {
  const evals = getFilteredEvaluations();
  const rows = getFilteredMemberRows(evals);
  if (!rows.length) {
    showToast('No hay registros para exportar en CSV.', 'info');
    return;
  }

  const headers = [
    'Fecha', 'Proyecto', 'Curso', 'Ciclo', 'Área', 'Trimestre',
    'Equipo', 'Código Alumno', 'Rol', 'Medidas Acceso',
    'Producto Final (/10)', 'Trabajo Equipo (/10)', 'Peso Producto (%)', 'Peso Equipo (%)',
    'Nota Final (/10)', 'Calificación Art. 22.2', 'Ajuste Individual', 'Observación Equipo', 'Nota Individual'
  ];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

  const lines = [headers.map(esc).join(';')];
  rows.forEach(({ ev, member, res }) => {
    const proj = state.projects.find((p) => p.id === ev.projectId);
    const roleName = proj ? getRoleById(proj, member.roleId).name : member.roleId;
    const off = res.finalGrade !== null ? getOfficialGrade(res.finalGrade) : { code: '—', label: '' };
    lines.push([
      formatDateEs(ev.date),
      ev.projectTitle,
      ev.grade,
      ev.cycle,
      ev.area,
      ev.term,
      ev.teamName,
      member.code,
      roleName,
      member.adaptedAccess,
      res.productGrade !== null ? formatNumEs(res.productGrade) : '',
      res.teamworkGrade !== null ? formatNumEs(res.teamworkGrade) : '',
      ev.rubricSnapshot.productWeight,
      ev.rubricSnapshot.teamworkWeight,
      res.finalGrade !== null ? formatNumEs(res.finalGrade) : '',
      off.code,
      res.hasOverride ? 'Sí' : 'No',
      ev.teamComment || '',
      res.note || ''
    ].map(esc).join(';'));
  });

  const csvContent = lines.join('\r\n');
  downloadBlob(new Blob([new Uint8Array([0xef, 0xbb, 0xbf]), csvContent], { type: 'text/csv;charset=utf-8;' }), `Proyectos_Sociales_${todayDateInput()}.csv`);
  showToast('CSV descargado (UTF-8 con BOM, compatible con medias/).');
}

function buildReportsSocialesText(targetCode, includeGrades) {
  const evals = getFilteredEvaluations();
  const rows = getFilteredMemberRows(evals);
  const filteredRows = targetCode === 'all' ? rows : rows.filter((r) => r.member.code === targetCode);
  if (!filteredRows.length) return 'No hay evaluaciones filtradas para generar el resumen de Sociales.';

  const avg = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

  const formatStudentBlock = (code, sRows) => {
    const byBlock = { contenidos: [], fuentes: [], cuaderno: [], exposicion: [], participacion: [], comportamiento: [] };
    const notes = [];
    const prods = [];
    const works = [];
    const finals = [];

    sRows.forEach(({ ev, res }) => {
      if (res.productGrade !== null) prods.push(res.productGrade);
      if (res.teamworkGrade !== null) works.push(res.teamworkGrade);
      if (res.finalGrade !== null) finals.push(res.finalGrade);
      const pMax = ev.rubricSnapshot.product.levelLabels.length;
      const tMax = ev.rubricSnapshot.teamwork.levelLabels.length;
      ev.rubricSnapshot.product.criteria.forEach((c) => {
        const v = res.effectiveProductScores[c.id];
        if (v >= 1 && byBlock[c.reportsBlock]) byBlock[c.reportsBlock].push((v / pMax) * 10);
      });
      ev.rubricSnapshot.teamwork.criteria.forEach((c) => {
        const v = res.effectiveTeamworkScores[c.id];
        if (v >= 1 && byBlock[c.reportsBlock]) byBlock[c.reportsBlock].push((v / tMax) * 10);
      });
      if (res.note) notes.push(res.note);
      else if (ev.teamComment) notes.push(ev.teamComment);
    });

    const pAvg = avg(prods);
    const wAvg = avg(works);
    const fAvg = avg(finals);
    const contAvg = avg([...byBlock.contenidos, ...byBlock.fuentes]);
    const expAvg = avg(byBlock.exposicion);
    const cuadAvg = avg(byBlock.cuaderno);
    const compAvg = avg(byBlock.comportamiento);
    const partAvg = avg(byBlock.participacion);

    const lines = [];
    lines.push(`[${code}] · Sociales / Proyectos (${sRows[0].ev.grade} · ${sRows[0].ev.term})`);
    if (includeGrades) {
      lines.push(`- Orientación Reports (Sociales): Contenidos/Ass. ${formatNumEs(contAvg, 1)}/10 | Cuaderno ${formatNumEs(cuadAvg, 1)}/10 | Exposición/Entender ${formatNumEs(expAvg, 1)}/10 | Comportam. ${formatNumEs(compAvg, 1)}/10 | Participar ${formatNumEs(partAvg, 1)}/10`);
      lines.push(`- Doble nota Proyectos: Producto ${formatNumEs(pAvg)}/10 · Equipo ${formatNumEs(wAvg)}/10 · Final ${formatNumEs(fAvg)}/10 (${fAvg !== null ? getOfficialGrade(fAvg).code : '—'})`);
    }
    const levelText = (v) => v === null ? '' : v >= 8.5 ? 'sólido' : v >= 6.5 ? 'adecuado' : v >= 5 ? 'en desarrollo' : 'requiere apoyo';
    const summaryBits = [];
    if (contAvg !== null) summaryBits.push(`comprensión de contenidos y manejo de fuentes (${levelText(contAvg)})`);
    if (expAvg !== null) summaryBits.push(`exposición oral (${levelText(expAvg)})`);
    if (cuadAvg !== null) summaryBits.push(`orden y presentación del cuaderno/producto (${levelText(cuadAvg)})`);
    if (compAvg !== null || partAvg !== null) summaryBits.push(`participación cooperativa y convivencia (${levelText(avg([...byBlock.comportamiento, ...byBlock.participacion]))})`);
    if (summaryBits.length) lines.push(`- Síntesis observable: ${summaryBits.join('; ')}.`);
    if (notes.length) lines.push(`- Evidencias: ${Array.from(new Set(notes)).slice(0, 2).join(' ')}`);
    return lines.join('\n');
  };

  if (targetCode !== 'all') {
    return formatStudentBlock(targetCode, filteredRows);
  }
  const byStu = new Map();
  filteredRows.forEach((r) => {
    const arr = byStu.get(r.member.code) || [];
    arr.push(r);
    byStu.set(r.member.code, arr);
  });
  return Array.from(byStu.keys()).sort((a, b) => a.localeCompare(b, 'es'))
    .map((code) => formatStudentBlock(code, byStu.get(code)))
    .join('\n\n');
}

function openReportsModal() {
  const evals = getFilteredEvaluations();
  const codes = Array.from(new Set(getFilteredMemberRows(evals).map((r) => r.member.code))).sort((a, b) => a.localeCompare(b, 'es'));
  const sel = $('reports-student-select');
  sel.innerHTML = `<option value="all">Todo el alumnado filtrado (${codes.length})</option>` +
    codes.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  sel.value = ui.filters.studentCode !== 'all' && codes.includes(ui.filters.studentCode) ? ui.filters.studentCode : 'all';
  $('reports-summary-text').value = buildReportsSocialesText(sel.value, $('reports-include-grades').checked);
  openModal('modal-reports');
}

function exportBackupJson() {
  const payload = {
    app: 'SuiteDocente · Proyectos y Sociales',
    slug: SLUG,
    exportedAt: new Date().toISOString(),
    ...buildDataPayload(),
    config: sanitizeConfigForSync(state.config)
  };
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `proyectos_backup_${todayDateInput()}.json`);
  showToast('Backup JSON descargado (sin claves privadas).');
}

// ============================================================================
// COPILOTO IA (GEMINI, _privateAi, AbortController 60s, VISTA PREVIA)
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
  btn.disabled = true; btn.textContent = 'Detectando...';
  hint.textContent = 'Consultando los modelos habilitados para tu clave API...';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, { signal: controller.signal });
    clearTimeout(timer);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);

    const models = (Array.isArray(data.models) ? data.models : [])
      .filter((m) => /gemini/i.test(String(m?.name || '')) && Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => ({ id: String(m.name).replace(/^models\//, '').trim(), display: String(m.displayName || m.name).trim() }));
    if (!models.length) throw new Error('No se encontraron modelos Gemini compatibles.');

    const select = $('cfg-gemini-model');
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
    hint.textContent = `${models.length} modelos detectados. Elige uno y pulsa Guardar.`;
    showToast(`${models.length} modelos detectados.`);
  } catch (err) {
    clearTimeout(timer);
    hint.textContent = `No se pudieron detectar modelos: ${err.message}`;
    showToast(`Error: ${err.message}`, 'error');
  } finally {
    btn.disabled = false; btn.textContent = 'Detectar modelos';
  }
}

function setAiStatus(msg, tone = 'info') {
  const box = $('ai-status-box');
  if (!msg) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.className = 'rounded-xl border px-3.5 py-2.5 text-xs ' + (
    tone === 'error'
      ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
      : tone === 'success'
        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
        : 'bg-sky-50 dark:bg-sky-500/10 border-sky-200 dark:border-sky-500/30 text-sky-800 dark:text-sky-200'
  );
  box.textContent = msg;
}

function normalizeAiRubric(raw, fallbackKind, cycle) {
  const fallback = buildDefaultRubricForCycle(cycle, fallbackKind);
  if (!raw || !Array.isArray(raw.criteria) || !raw.criteria.length) return fallback;
  const levelLabels = Array.isArray(raw.levelLabels) && (raw.levelLabels.length === 4 || raw.levelLabels.length === 5)
    ? raw.levelLabels.map((l, i) => i === 1 ? 'Necesita apoyo' : String(l || DEFAULT_LABELS_5[i]))
    : [...DEFAULT_LABELS_5];
  const n = levelLabels.length;
  const validBlocks = new Set(REPORTS_BLOCKS.map((b) => b.id));
  const criteria = raw.criteria.slice(0, 6).map((c, idx) => {
    const lvls = Array.isArray(c.levels) ? c.levels.map((x) => String(x || '')) : [];
    while (lvls.length < n) lvls.push('');
    return {
      id: `${fallbackKind}_${idx + 1}_${Date.now().toString(36).slice(-3)}`,
      name: String(c.name || `Criterio ${idx + 1}`),
      weight: Math.max(5, Math.round(Number(c.weight) || Math.round(100 / raw.criteria.length))),
      curriculumRef: String(c.curriculumRef || 'Decreto 61/2022'),
      reportsBlock: validBlocks.has(c.reportsBlock) ? c.reportsBlock : (fallbackKind === 'product' ? 'contenidos' : 'participacion'),
      levels: lvls.slice(0, n)
    };
  });
  const rubric = { title: String(raw.title || fallback.title), levelLabels, criteria };
  balanceRubricWeights(rubric);
  return rubric;
}

function renderAiPreview() {
  const container = $('ai-preview-container');
  const body = $('ai-preview-body');
  const applyBtn = $('btn-ai-apply');
  if (!ui.aiPreview) {
    container.classList.add('hidden');
    applyBtn.disabled = true;
    return;
  }
  const p = ui.aiPreview;
  container.classList.remove('hidden');
  applyBtn.disabled = false;

  body.innerHTML = `
    <label class="block rounded-xl border p-3 bg-slate-50/70 dark:bg-zinc-950/60 border-slate-200 dark:border-zinc-800 cursor-pointer space-y-1.5">
      <div class="flex items-center gap-2 font-bold text-xs">
        <input type="checkbox" id="ai-chk-questions" checked />
        <span>1. Preguntas guía graduadas (${p.guidingQuestions.length})</span>
      </div>
      <ul class="pl-5 text-[11px] space-y-1 text-slate-600 dark:text-zinc-300 list-disc">
        ${p.guidingQuestions.map((q) => `<li><strong>[${escapeHtml(q.level)}]</strong> ${escapeHtml(q.text)}</li>`).join('')}
      </ul>
    </label>

    <label class="block rounded-xl border p-3 bg-slate-50/70 dark:bg-zinc-950/60 border-slate-200 dark:border-zinc-800 cursor-pointer space-y-1.5">
      <div class="flex items-center gap-2 font-bold text-xs">
        <input type="checkbox" id="ai-chk-roles" checked />
        <span>2. Propuesta de roles cooperativos (${p.rolesCatalog.length})</span>
      </div>
      <ul class="pl-5 text-[11px] space-y-1 text-slate-600 dark:text-zinc-300 list-disc">
        ${p.rolesCatalog.map((r) => `<li><strong>${escapeHtml(r.name)}:</strong> ${escapeHtml(r.duty)}</li>`).join('')}
      </ul>
    </label>

    <label class="block rounded-xl border p-3 bg-sky-50/50 dark:bg-sky-500/10 border-sky-200 dark:border-sky-500/30 cursor-pointer space-y-1.5">
      <div class="flex items-center gap-2 font-bold text-xs text-sky-900 dark:text-sky-200">
        <input type="checkbox" id="ai-chk-product" checked />
        <span>3. Rúbrica de Producto final (${p.productRubric.criteria.length} criterios · ${p.productRubric.levelLabels.length} niveles)</span>
      </div>
      <div class="pl-5 text-[11px] space-y-0.5 text-slate-700 dark:text-zinc-300">
        ${p.productRubric.criteria.map((c) => `<div>• <strong>${escapeHtml(c.name)}</strong> (${c.weight}%) — <em>${escapeHtml(c.curriculumRef)}</em></div>`).join('')}
      </div>
    </label>

    <label class="block rounded-xl border p-3 bg-emerald-50/50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 cursor-pointer space-y-1.5">
      <div class="flex items-center gap-2 font-bold text-xs text-emerald-900 dark:text-emerald-200">
        <input type="checkbox" id="ai-chk-teamwork" checked />
        <span>4. Rúbrica de Trabajo cooperativo (${p.teamworkRubric.criteria.length} criterios · ${p.teamworkRubric.levelLabels.length} niveles)</span>
      </div>
      <div class="pl-5 text-[11px] space-y-0.5 text-slate-700 dark:text-zinc-300">
        ${p.teamworkRubric.criteria.map((c) => `<div>• <strong>${escapeHtml(c.name)}</strong> (${c.weight}%) — <em>${escapeHtml(c.curriculumRef)}</em></div>`).join('')}
      </div>
    </label>
  `;
}

async function generateAiProjectProposal() {
  const topic = ($('ai-topic').value || '').trim();
  if (!topic) {
    setAiStatus('Escribe primero el tema del proyecto.', 'error');
    return;
  }
  const grade = $('ai-grade').value;
  const cycle = getCycleForGrade(grade);
  const teamSize = clamp($('ai-team-size').value, 2, 5);
  const extra = ($('ai-extra').value || '').trim();

  const sysPrompt = `Eres un experto en diseño de proyectos cooperativos de Ciencias Sociales en Educación Primaria (Comunidad de Madrid).
${DECRETO_SOCIALES_BY_CYCLE[cycle]}
Responde EXCLUSIVAMENTE en JSON válido en español de España, sin markdown ni explicaciones extra, con esta estructura exacta:
{
  "guidingQuestions": [
    { "level": "Básica", "text": "..." },
    { "level": "Intermedia", "text": "..." },
    { "level": "Reto", "text": "..." }
  ],
  "rolesCatalog": [
    { "name": "...", "duty": "..." }
  ],
  "productRubric": {
    "title": "...",
    "levelLabels": ["No iniciado", "Necesita apoyo", "Adecuado", "Notable", "Excelente"],
    "criteria": [
      { "name": "...", "weight": 25, "curriculumRef": "Sociales CE ...", "reportsBlock": "contenidos|fuentes|cuaderno|exposicion", "levels": ["...", "...", "...", "...", "..."] }
    ]
  },
  "teamworkRubric": {
    "title": "...",
    "levelLabels": ["No iniciado", "Necesita apoyo", "Adecuado", "Notable", "Excelente"],
    "criteria": [
      { "name": "...", "weight": 25, "curriculumRef": "Sociales CE ...", "reportsBlock": "participacion|comportamiento", "levels": ["...", "...", "...", "...", "..."] }
    ]
  }
}
Reglas estrictas:
1. Mantén N2 exactamente como "Necesita apoyo".
2. Genera exactamente ${teamSize} roles cooperativos adaptados a ${grade}.
3. Los pesos de cada rúbrica deben sumar 100.
4. Incluye entre 4 y 5 criterios en cada rúbrica (incluyendo exposición oral en producto final y respeto/conflictos/rol en trabajo en equipo).
5. Respeta rigurosamente la progresión de ${cycle} (${grade}) del Decreto 61/2022.
6. Redacta cada descriptor siguiendo el estilo compacto y clásico de Cuadernos: frases breves, directas y escaneables en 1–2 segundos, centradas en evidencias observables graduadas entre niveles (sin vaguedades como «bien», «regular», «algo» o «mucho»). En criterios de cuaderno o presentación, incluye formulaciones inclusivas («acorde a sus posibilidades individuales»).`;

  const userMsg = `Tema del proyecto: ${topic}\nCurso: ${grade} (${cycle})\nTamaño de equipo: ${teamSize} miembros\n${extra ? `Indicaciones adicionales: ${extra}` : ''}`;

  ui.aiAbortController = new AbortController();
  $('btn-ai-generate').disabled = true;
  $('btn-ai-cancel').classList.remove('hidden');
  setAiStatus(`Generando propuesta para ${grade} (${cycle})...`, 'info');

  try {
    const raw = await callGeminiAPI({
      apiKey: state.privateAi.apiKey,
      model: state.privateAi.model,
      externalController: ui.aiAbortController,
      payload: {
        systemInstruction: { parts: [{ text: sysPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userMsg }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.5 }
      }
    });
    const parsed = JSON.parse(raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim());
    const validLevels = new Set(['Básica', 'Intermedia', 'Reto']);
    const guidingQuestions = (Array.isArray(parsed.guidingQuestions) ? parsed.guidingQuestions : [])
      .map((q) => ({ id: uid('q'), level: validLevels.has(q.level) ? q.level : 'Intermedia', text: String(q.text || '').trim() }))
      .filter((q) => q.text);
    const rolesCatalog = (Array.isArray(parsed.rolesCatalog) ? parsed.rolesCatalog : [])
      .map((r) => ({ id: uid('role'), name: String(r.name || '').trim(), duty: String(r.duty || '').trim() }))
      .filter((r) => r.name);

    ui.aiPreview = {
      topic,
      guidingQuestions: guidingQuestions.length ? guidingQuestions : [{ id: uid('q'), level: 'Básica', text: `¿Qué sabemos ya sobre ${topic}?` }],
      rolesCatalog: rolesCatalog.length >= 2 ? rolesCatalog : buildDefaultRoles(),
      productRubric: normalizeAiRubric(parsed.productRubric, 'product', cycle),
      teamworkRubric: normalizeAiRubric(parsed.teamworkRubric, 'teamwork', cycle)
    };
    renderAiPreview();
    setAiStatus('Propuesta lista. Revisa la vista previa y marca los bloques que quieras aplicar.', 'success');
  } catch (err) {
    setAiStatus(err.message, 'error');
  } finally {
    ui.aiAbortController = null;
    $('btn-ai-generate').disabled = false;
    $('btn-ai-cancel').classList.add('hidden');
  }
}

// ============================================================================
// CLOUD MODAL
// ============================================================================
function renderCloudModal() {
  const body = $('cloud-modal-body');
  if (!body) return;
  const user = cloudSync.getUser();
  if (user) {
    body.innerHTML = `
      <div class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30">
        <div class="font-bold text-emerald-800 dark:text-emerald-300">Sesión conectada</div>
        <div class="text-slate-600 dark:text-zinc-300 mt-0.5">${escapeHtml(user.email || user.uid)}</div>
      </div>
      <div class="flex gap-2">
        <button id="btn-cloud-push" type="button" class="flex-1 py-2 rounded-xl bg-sky-600 text-white font-bold">Sincronizar ahora</button>
        <button id="btn-cloud-signout" type="button" class="flex-1 py-2 rounded-xl border border-slate-300 dark:border-zinc-700 font-semibold">Cerrar sesión</button>
      </div>`;
    $('btn-cloud-push').onclick = async () => { await cloudSync.pushNow(); showToast('Sincronización enviada.'); };
    $('btn-cloud-signout').onclick = async () => { await cloudSync.signOut(); showToast('Sesión cerrada. Modo local activo.', 'info'); };
  } else {
    body.innerHTML = `
      <p class="text-slate-600 dark:text-zinc-300">Actualmente trabajas en <strong>modo local aislado</strong> en este navegador (<code>proyectos_datos</code>).</p>
      <button id="btn-cloud-signin" type="button" class="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold">Conectar con Google (Firebase)</button>
      <p class="text-[11px] text-slate-500">En <code>localhost</code> es normal que Firebase bloquee la conexión por restricción de dominio HTTP.</p>`;
    $('btn-cloud-signin').onclick = async () => {
      try {
        await cloudSync.signInWithGoogle();
      } catch (err) {
        showToast(`No se pudo iniciar sesión: ${err.message}`, 'error');
      }
    };
  }
}

// ============================================================================
// RENDERIZADO GLOBAL Y EVENTOS
// ============================================================================
function renderAll() {
  renderTopbarAndSidebarMeta();
  if (ui.activeView === 'projects') renderProjectsView();
  else if (ui.activeView === 'evaluate') renderEvaluateView();
  else if (ui.activeView === 'rubrics') renderRubricsView();
  else if (ui.activeView === 'printables') renderPrintablesView();
  else if (ui.activeView === 'analytics') renderAnalyticsView();
}

function bindEvents() {
  // Sidebar móvil
  const toggleSidebar = (open) => {
    $('sidebar').classList.toggle('-translate-x-full', !open);
    $('mobile-sidebar-overlay').classList.toggle('hidden', !open);
  };
  $('btn-open-sidebar').addEventListener('click', () => toggleSidebar(true));
  $('btn-close-sidebar').addEventListener('click', () => toggleSidebar(false));
  $('mobile-sidebar-overlay').addEventListener('click', () => toggleSidebar(false));

  // Navegación
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.activeView = btn.getAttribute('data-view');
      toggleSidebar(false);
      renderAll();
    });
  });

  // Selección de proyecto en sidebar
  $('sidebar-projects-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-select-project]');
    if (!btn) return;
    state.activeProjectId = btn.getAttribute('data-select-project');
    ui.evalTeamId = null;
    saveState({ touchUpdatedAt: false, syncCloud: false });
    selectInitialEvalTeam();
    toggleSidebar(false);
    renderAll();
  });

  // Nuevo proyecto
  const openNewProj = () => {
    $('new-proj-title').value = '';
    populateNewProjCoreGroups();
    openModal('modal-new-project');
  };
  $('btn-new-project-top').addEventListener('click', openNewProj);
  $('btn-new-project-bottom').addEventListener('click', openNewProj);
  if ($('btn-sync-core')) $('btn-sync-core').addEventListener('click', openProyectosCoreSync);
  if ($('btn-sync-core-pool')) $('btn-sync-core-pool').addEventListener('click', openProyectosCoreSync);
  if ($('new-proj-core-group')) {
    $('new-proj-core-group').addEventListener('change', () => {
      const gid = $('new-proj-core-group').value;
      if (!gid) return;
      const g = getActiveGroups(coreData || {}).find((x) => x.id === gid);
      if (g) $('new-proj-grade').value = extractGradeFromCoreGroup(g);
    });
  }
  $('new-proj-wp').addEventListener('input', (e) => {
    const wp = clamp(e.target.value, 0, 100);
    $('new-proj-wt').value = 100 - wp;
  });
  $('new-proj-wt').addEventListener('input', (e) => {
    const wt = clamp(e.target.value, 0, 100);
    $('new-proj-wp').value = 100 - wt;
  });
  $('btn-confirm-new-project').addEventListener('click', () => {
    const title = ($('new-proj-title').value || '').trim() || 'Nuevo proyecto';
    const grade = $('new-proj-grade').value;
    const cycle = getCycleForGrade(grade);
    const wp = clamp($('new-proj-wp').value, 0, 100);
    const active = getActiveProject();
    const newProj = normalizeProject({
      id: uid('proj'),
      title,
      topic: '',
      grade,
      cycle,
      area: $('new-proj-area').value,
      term: $('new-proj-term').value,
      productWeight: wp,
      teamworkWeight: 100 - wp,
      studentPool: ($('new-proj-core-group')?.value)
        ? getStudentsByGroup(coreData, $('new-proj-core-group').value, { includeInactive: false }).map((cs) => cs.code)
        : (active ? active.studentPool.slice() : []),
      rolesCatalog: buildDefaultRoles(),
      guidingQuestions: [],
      teams: [],
      rubrics: {
        product: buildDefaultRubricForCycle(cycle, 'product'),
        teamwork: buildDefaultRubricForCycle(cycle, 'teamwork')
      }
    });
    state.projects.unshift(newProj);
    state.activeProjectId = newProj.id;
    ui.activeView = 'projects';
    selectInitialEvalTeam();
    saveState({ touchUpdatedAt: true, syncCloud: true });
    closeModal('modal-new-project');
    renderAll();
    showToast(`Proyecto "${title}" creado.`);
  });

  // Cerrar modales
  document.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', () => closeModal(el.getAttribute('data-close-modal')));
  });

  // Tema claro/oscuro
  $('btn-toggle-dark').addEventListener('click', () => {
    state.config.darkMode = !state.config.darkMode;
    applyTheme();
    saveState({ touchUpdatedAt: false, syncCloud: false });
    if (cloudSync.isConnected()) cloudSync.schedulePush();
    if (ui.activeView === 'analytics') renderAnalyticsView();
  });

  // Undo rúbrica
  const doUndo = () => {
    const proj = getActiveProject();
    if (!ui.previousRubrics || ui.previousRubrics.projectId !== proj.id) return;
    proj.rubrics = deepClone(ui.previousRubrics.rubrics);
    ui.previousRubrics = null;
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast('Rúbricas restauradas al estado anterior.');
  };
  $('btn-undo-rubric').addEventListener('click', doUndo);
  $('ai-footer-undo').addEventListener('click', doUndo);

  // Configuración proyecto activo
  $('proj-title').addEventListener('input', (e) => { getActiveProject().title = e.target.value; scheduleProjectSave(); });
  $('proj-topic').addEventListener('input', (e) => { getActiveProject().topic = e.target.value; scheduleProjectSave(); });
  $('proj-grade').addEventListener('change', (e) => {
    const proj = getActiveProject();
    proj.grade = e.target.value;
    proj.cycle = getCycleForGrade(proj.grade);
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
  });
  $('proj-area').addEventListener('change', (e) => { getActiveProject().area = e.target.value; saveState({ touchUpdatedAt: true, syncCloud: true }); renderTopbarAndSidebarMeta(); });
  $('proj-term').addEventListener('change', (e) => { getActiveProject().term = e.target.value; saveState({ touchUpdatedAt: true, syncCloud: true }); renderTopbarAndSidebarMeta(); });

  const syncWeights = (wp) => {
    const proj = getActiveProject();
    const clean = clamp(wp, 0, 100);
    proj.productWeight = clean;
    proj.teamworkWeight = 100 - clean;
    $('proj-weight-product-num').value = proj.productWeight;
    $('proj-weight-teamwork-num').value = proj.teamworkWeight;
    $('proj-weight-slider').value = clamp(clean, 10, 90);
    scheduleProjectSave();
  };
  $('proj-weight-slider').addEventListener('input', (e) => syncWeights(e.target.value));
  $('proj-weight-product-num').addEventListener('input', (e) => syncWeights(e.target.value));
  $('proj-weight-teamwork-num').addEventListener('input', (e) => syncWeights(100 - Number(e.target.value)));

  $('btn-duplicate-project').addEventListener('click', () => {
    const copy = deepClone(getActiveProject());
    copy.id = uid('proj');
    copy.title = `${copy.title} (copia)`;
    copy.createdAt = Date.now();
    state.projects.unshift(copy);
    state.activeProjectId = copy.id;
    selectInitialEvalTeam();
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast('Proyecto duplicado.');
  });

  $('btn-delete-project').addEventListener('click', () => {
    if (state.projects.length <= 1) {
      showToast('Debe existir al menos un proyecto.', 'info');
      return;
    }
    const proj = getActiveProject();
    if (!window.confirm(`¿Eliminar el proyecto "${proj.title}" y sus evaluaciones?`)) return;
    state.projects = state.projects.filter((p) => p.id !== proj.id);
    state.evaluations = state.evaluations.filter((e) => e.projectId !== proj.id);
    state.activeProjectId = state.projects[0].id;
    selectInitialEvalTeam();
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast('Proyecto eliminado.');
  });

  // Códigos de alumnado (RGPD)
  $('input-add-codes').addEventListener('input', (e) => {
    $('rgpd-warning').classList.toggle('hidden', !looksLikeRealName(e.target.value));
  });
  $('btn-add-codes').addEventListener('click', () => {
    const raw = $('input-add-codes').value;
    const codes = raw.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
    if (!codes.length) return;
    const proj = getActiveProject();
    let added = 0;
    codes.forEach((c) => {
      if (!proj.studentPool.includes(c)) { proj.studentPool.push(c); added++; }
    });
    $('input-add-codes').value = '';
    $('rgpd-warning').classList.add('hidden');
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderProjectsView();
    if (added) showToast(`${added} código(s) añadido(s).`);
  });
  $('student-pool-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-pool]');
    if (!btn) return;
    const code = btn.getAttribute('data-remove-pool');
    const proj = getActiveProject();
    proj.studentPool = proj.studentPool.filter((c) => c !== code);
    proj.teams.forEach((t) => { t.members = t.members.filter((m) => m.code !== code); });
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderProjectsView();
  });

  // Roles editables
  $('btn-add-role').addEventListener('click', () => {
    getActiveProject().rolesCatalog.push({ id: uid('role'), name: 'Nuevo rol', duty: 'Descripción del rol.' });
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderProjectsView();
  });
  $('roles-editor-list').addEventListener('input', (e) => {
    const field = e.target.getAttribute('data-role-field');
    if (!field) return;
    const idx = Number(e.target.getAttribute('data-role-idx'));
    getActiveProject().rolesCatalog[idx][field] = e.target.value;
    scheduleProjectSave();
  });
  $('roles-editor-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-role]');
    if (!btn) return;
    const proj = getActiveProject();
    if (proj.rolesCatalog.length <= 2) return;
    const [removed] = proj.rolesCatalog.splice(Number(btn.getAttribute('data-remove-role')), 1);
    proj.teams.forEach((t) => t.members.forEach((m) => { if (m.roleId === removed.id) m.roleId = proj.rolesCatalog[0].id; }));
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderProjectsView();
  });

  // Preguntas guía
  $('btn-add-question').addEventListener('click', () => {
    getActiveProject().guidingQuestions.push({ id: uid('q'), level: 'Intermedia', text: '' });
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderProjectsView();
  });
  $('guiding-questions-list').addEventListener('input', (e) => {
    const field = e.target.getAttribute('data-q-field');
    if (!field) return;
    getActiveProject().guidingQuestions[Number(e.target.getAttribute('data-q-idx'))][field] = e.target.value;
    scheduleProjectSave();
  });
  $('guiding-questions-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-q]');
    if (!btn) return;
    getActiveProject().guidingQuestions.splice(Number(btn.getAttribute('data-remove-q')), 1);
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderProjectsView();
  });

  // Equipos
  $('btn-randomize-teams').addEventListener('click', () => randomizeTeams($('select-team-size').value));
  $('btn-rotate-all-roles').addEventListener('click', () => {
    const proj = getActiveProject();
    proj.teams.forEach((t) => rotateTeamRoles(t, proj.rolesCatalog));
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderProjectsView();
    showToast('Roles rotados en todos los equipos.');
  });
  $('btn-add-team').addEventListener('click', () => {
    const proj = getActiveProject();
    proj.teams.push({ id: uid('team'), name: `Equipo ${proj.teams.length + 1}`, roleRotationCount: 0, members: [] });
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
  });
  $('teams-grid').addEventListener('input', (e) => {
    const teamId = e.target.getAttribute('data-team-name');
    if (!teamId) return;
    const t = getTeamById(getActiveProject(), teamId);
    if (t) { t.name = e.target.value; scheduleProjectSave(); }
  });
  $('teams-grid').addEventListener('change', (e) => {
    const proj = getActiveProject();
    const roleKey = e.target.getAttribute('data-member-role');
    if (roleKey) {
      const [tid, idx] = roleKey.split('|');
      const t = getTeamById(proj, tid);
      if (t && t.members[Number(idx)]) { t.members[Number(idx)].roleId = e.target.value; saveState({ touchUpdatedAt: true, syncCloud: true }); }
      return;
    }
    const adaptKey = e.target.getAttribute('data-member-adapt');
    if (adaptKey) {
      const [tid, idx] = adaptKey.split('|');
      const t = getTeamById(proj, tid);
      if (t && t.members[Number(idx)]) { t.members[Number(idx)].adaptedAccess = e.target.value; saveState({ touchUpdatedAt: true, syncCloud: true }); }
    }
  });
  $('teams-grid').addEventListener('click', (e) => {
    const proj = getActiveProject();
    const rotId = e.target.closest('[data-rotate-team]')?.getAttribute('data-rotate-team');
    if (rotId) { rotateTeamRoles(getTeamById(proj, rotId), proj.rolesCatalog); saveState({ touchUpdatedAt: true, syncCloud: true }); renderProjectsView(); return; }
    const evalId = e.target.closest('[data-eval-team]')?.getAttribute('data-eval-team');
    if (evalId) { ui.activeView = 'evaluate'; loadEvalDraftForTeam(evalId); renderAll(); return; }
    const delId = e.target.closest('[data-delete-team]')?.getAttribute('data-delete-team');
    if (delId) {
      proj.teams = proj.teams.filter((t) => t.id !== delId);
      if (ui.evalTeamId === delId) selectInitialEvalTeam();
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      return;
    }
    const remMem = e.target.closest('[data-remove-member]')?.getAttribute('data-remove-member');
    if (remMem) {
      const [tid, idx] = remMem.split('|');
      const t = getTeamById(proj, tid);
      if (t) { t.members.splice(Number(idx), 1); saveState({ touchUpdatedAt: true, syncCloud: true }); renderProjectsView(); }
      return;
    }
    const addBtn = e.target.closest('[data-add-member-btn]')?.getAttribute('data-add-member-btn');
    if (addBtn) {
      const t = getTeamById(proj, addBtn);
      const sel = document.querySelector(`[data-add-member-select="${addBtn}"]`);
      if (t && sel && sel.value && t.members.length < 5) {
        t.members.push({ code: sel.value, roleId: proj.rolesCatalog[t.members.length % proj.rolesCatalog.length].id, adaptedAccess: 'Estándar' });
        saveState({ touchUpdatedAt: true, syncCloud: true });
        renderProjectsView();
      }
    }
  });

  // Vista Evaluar
  $('btn-eval-go-projects').addEventListener('click', () => { ui.activeView = 'projects'; renderAll(); });
  $('eval-team-pills').addEventListener('click', (e) => {
    const tid = e.target.closest('[data-eval-select-team]')?.getAttribute('data-eval-select-team');
    if (!tid) return;
    loadEvalDraftForTeam(tid);
    renderEvaluateView();
  });
  $('btn-eval-new-mode').addEventListener('click', () => {
    resetEvalDraft();
    renderEvaluateView();
    showToast('Modo nueva evaluación activado (usará la rúbrica actual).', 'info');
  });
  $('eval-date').addEventListener('change', (e) => { ui.evalDraft.dateStr = e.target.value; });
  $('eval-team-comment').addEventListener('input', (e) => { ui.evalDraft.teamComment = e.target.value; });

  const handleEvalClick = (e) => {
    const btn = e.target.closest('[data-eval-crit]');
    if (!btn) return;
    const scope = btn.getAttribute('data-eval-scope');
    const crit = btn.getAttribute('data-eval-crit');
    const lvl = Number(btn.getAttribute('data-eval-lvl'));
    if (scope === 'product') ui.evalDraft.teamProductScores[crit] = lvl;
    else ui.evalDraft.teamTeamworkScores[crit] = lvl;
    renderEvaluateView();
  };
  $('eval-product-criteria').addEventListener('click', handleEvalClick);
  $('eval-teamwork-criteria').addEventListener('click', handleEvalClick);

  $('eval-individual-list').addEventListener('click', (e) => {
    const tog = e.target.closest('[data-toggle-ind]')?.getAttribute('data-toggle-ind');
    if (tog) {
      if (ui.expandedIndividuals.has(tog)) ui.expandedIndividuals.delete(tog);
      else ui.expandedIndividuals.add(tog);
      renderEvaluateView();
      return;
    }
    const indCrit = e.target.closest('[data-ind-crit]')?.getAttribute('data-ind-crit');
    if (indCrit) {
      const [code, scope, critId, lvlStr] = indCrit.split('|');
      const lvl = Number(lvlStr);
      const adj = ensureMemberAdj(code);
      const map = scope === 'product' ? adj.productOverrides : adj.teamworkOverrides;
      if (map[critId] === lvl) delete map[critId];
      else map[critId] = lvl;
      renderEvaluateView();
      return;
    }
    const resetCode = e.target.closest('[data-reset-ind]')?.getAttribute('data-reset-ind');
    if (resetCode) {
      delete ui.evalDraft.individualAdjustments[resetCode];
      renderEvaluateView();
      showToast(`Notas restauradas al equipo para ${resetCode}.`, 'info');
    }
  });
  $('eval-individual-list').addEventListener('input', (e) => {
    const deltaKey = e.target.getAttribute('data-ind-delta');
    if (deltaKey) {
      const [code, field] = deltaKey.split('|');
      ensureMemberAdj(code)[field] = clamp(e.target.value, -2, 2);
      renderEvaluateView();
      return;
    }
    const noteCode = e.target.getAttribute('data-ind-note');
    if (noteCode) ensureMemberAdj(noteCode).note = e.target.value;
  });

  $('btn-eval-clear').addEventListener('click', () => { resetEvalDraft(); renderEvaluateView(); });
  $('btn-eval-save').addEventListener('click', saveCurrentEvaluation);

  // Vista Rúbricas
  document.querySelectorAll('.rubric-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => { ui.activeRubricTab = btn.getAttribute('data-rubric-tab'); renderRubricsView(); });
  });
  $('rubric-title-input').addEventListener('input', (e) => { getActiveProject().rubrics[ui.activeRubricTab].title = e.target.value; scheduleProjectSave(); });
  $('rubric-scale-select').addEventListener('change', (e) => {
    pushRubricUndo();
    resizeRubricScale(getActiveProject().rubrics[ui.activeRubricTab], Number(e.target.value));
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
  });
  $('btn-rubric-balance').addEventListener('click', () => {
    pushRubricUndo();
    balanceRubricWeights(getActiveProject().rubrics[ui.activeRubricTab]);
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderRubricsView();
    showToast('Pesos equilibrados al 100%.');
  });
  $('btn-rubric-reset').addEventListener('click', () => {
    const proj = getActiveProject();
    pushRubricUndo();
    proj.rubrics[ui.activeRubricTab] = buildDefaultRubricForCycle(proj.cycle, ui.activeRubricTab);
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    showToast(`Rúbrica restaurada al Decreto 61/2022 (${proj.cycle}).`);
  });
  $('rubric-level-labels').addEventListener('input', (e) => {
    const idx = e.target.getAttribute('data-r-label-idx');
    if (idx === null) return;
    const val = e.target.value;
    getActiveProject().rubrics[ui.activeRubricTab].levelLabels[Number(idx)] = val;
    document.querySelectorAll(`[data-proj-hdr-lbl="${idx}"]`).forEach((span) => {
      span.textContent = `N${Number(idx) + 1} · ${val || `Nivel ${Number(idx) + 1}`}`;
    });
    scheduleProjectSave();
  });
  $('btn-add-criterion').addEventListener('click', () => {
    const rubric = getActiveProject().rubrics[ui.activeRubricTab];
    pushRubricUndo();
    rubric.criteria.push({
      id: uid(ui.activeRubricTab === 'product' ? 'prod' : 'team'),
      name: 'Nuevo criterio',
      weight: 10,
      curriculumRef: 'Sociales CE 1.1',
      reportsBlock: ui.activeRubricTab === 'product' ? 'contenidos' : 'participacion',
      levels: rubric.levelLabels.map(() => '')
    });
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderRubricsView();
  });
  $('rubric-criteria-editor').addEventListener('input', (e) => {
    const rubric = getActiveProject().rubrics[ui.activeRubricTab];
    const field = e.target.getAttribute('data-crit-field');
    if (field) {
      const idx = Number(e.target.getAttribute('data-crit-idx'));
      rubric.criteria[idx][field] = field === 'weight' ? clamp(e.target.value, 0, 100) : e.target.value;
      if (field === 'weight') {
        const wSum = getTotalWeight(rubric);
        const statusEl = $('rubric-weight-status');
        statusEl.textContent = wSum === 100 ? `Suma de pesos: 100% (correcto). Criterios: ${rubric.criteria.length}.` : `Suma de pesos actual: ${wSum}%. Pulsa "Equilibrar pesos 100%" para normalizar.`;
      }
      scheduleProjectSave();
      return;
    }
    const lvlKey = e.target.getAttribute('data-crit-level');
    if (lvlKey) {
      const [cIdx, lIdx] = lvlKey.split('|').map(Number);
      rubric.criteria[cIdx].levels[lIdx] = e.target.value;
      scheduleProjectSave();
    }
  });
  $('rubric-criteria-editor').addEventListener('change', (e) => {
    const field = e.target.getAttribute('data-crit-field');
    if (field === 'reportsBlock') {
      getActiveProject().rubrics[ui.activeRubricTab].criteria[Number(e.target.getAttribute('data-crit-idx'))].reportsBlock = e.target.value;
      saveState({ touchUpdatedAt: true, syncCloud: true });
    }
  });
  $('rubric-criteria-editor').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-delete-crit]');
    if (!btn) return;
    const rubric = getActiveProject().rubrics[ui.activeRubricTab];
    if (rubric.criteria.length <= 1) return;
    pushRubricUndo();
    rubric.criteria.splice(Number(btn.getAttribute('data-delete-crit')), 1);
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderRubricsView();
  });

  // Vista Imprimibles / Recortables
  $('print-format').addEventListener('change', (e) => { ui.printOpts.format = e.target.value; renderPrintablesView(); });
  $('print-layout').addEventListener('change', (e) => { ui.printOpts.layout = e.target.value; renderPrintablesView(); });
  $('print-mode').addEventListener('change', (e) => { ui.printOpts.mode = e.target.value; renderPrintablesView(); });
  $('print-team-filter').addEventListener('change', (e) => { ui.printOpts.teamId = e.target.value; renderPrintablesView(); });
  $('btn-print-coop-sheet').addEventListener('click', () => openCoopStandalonePrint(false));
  $('btn-print-coop-doc').addEventListener('click', () => openCoopStandalonePrint(true));
  $('btn-open-cutouts-individual').addEventListener('click', () => openProyectosCutouts('individual'));
  $('btn-open-cutouts-team').addEventListener('click', () => openProyectosCutouts('team'));

  // Vista Analítica y Exportación
  $('flt-project').addEventListener('change', (e) => { ui.filters.projectId = e.target.value; ui.filters.signature = null; renderAnalyticsView(); });
  $('flt-term').addEventListener('change', (e) => { ui.filters.term = e.target.value; ui.filters.signature = null; renderAnalyticsView(); });
  $('flt-team').addEventListener('change', (e) => { ui.filters.teamId = e.target.value; ui.filters.signature = null; renderAnalyticsView(); });
  $('flt-student').addEventListener('change', (e) => { ui.filters.studentCode = e.target.value; renderAnalyticsView(); });
  $('flt-signature').addEventListener('change', (e) => { ui.filters.signature = e.target.value; renderAnalyticsView(); });
  $('btn-export-csv').addEventListener('click', exportCsv);
  $('btn-analytics-cutouts').addEventListener('click', () => openProyectosCutouts('individual'));
  $('btn-export-json').addEventListener('click', exportBackupJson);
  $('btn-copy-reports-sociales').addEventListener('click', openReportsModal);
  $('reports-student-select').addEventListener('change', () => {
    $('reports-summary-text').value = buildReportsSocialesText($('reports-student-select').value, $('reports-include-grades').checked);
  });
  $('reports-include-grades').addEventListener('change', () => {
    $('reports-summary-text').value = buildReportsSocialesText($('reports-student-select').value, $('reports-include-grades').checked);
  });
  $('btn-copy-reports-modal').addEventListener('click', async () => {
    const ok = await copyTextToClipboard($('reports-summary-text').value);
    showToast(ok ? 'Resumen copiado para pegar en Reports (Sociales).' : 'No se pudo copiar automáticamente.', ok ? 'success' : 'error');
  });

  $('input-import-json').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || !Array.isArray(parsed.projects)) throw new Error('Formato de backup JSON no válido.');
        const norm = normalizeLoadedState(parsed);
        state.projects = norm.projects;
        state.activeProjectId = norm.activeProjectId;
        state.evaluations = norm.evaluations;
        if (parsed.config && typeof parsed.config.darkMode === 'boolean') { state.config.darkMode = parsed.config.darkMode; applyTheme(); }
        selectInitialEvalTeam();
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

  $('analytics-evals-tbody').addEventListener('click', (e) => {
    const editId = e.target.closest('[data-edit-eval]')?.getAttribute('data-edit-eval');
    if (editId) {
      const ev = state.evaluations.find((x) => x.id === editId);
      if (!ev) return;
      state.activeProjectId = ev.projectId;
      loadEvaluationIntoDraft(ev);
      ui.activeView = 'evaluate';
      renderAll();
      return;
    }
    const delId = e.target.closest('[data-delete-eval]')?.getAttribute('data-delete-eval');
    if (delId) {
      if (!window.confirm('¿Eliminar esta evaluación?')) return;
      state.evaluations = state.evaluations.filter((x) => x.id !== delId);
      if (ui.editingEvalId === delId) resetEvalDraft();
      saveState({ touchUpdatedAt: true, syncCloud: true });
      renderAll();
      showToast('Evaluación eliminada.');
    }
  });

  // Copiloto IA Drawer
  const openDrawer = () => {
    const proj = getActiveProject();
    $('ai-topic').value = proj.topic || proj.title || '';
    $('ai-grade').value = proj.grade;
    $('drawer-model-label').textContent = state.privateAi.model || DEFAULT_AI_MODEL;
    $('ai-drawer').classList.remove('hidden');
  };
  const closeDrawer = () => $('ai-drawer').classList.add('hidden');
  $('btn-open-ai-drawer').addEventListener('click', openDrawer);
  $('btn-close-ai-drawer').addEventListener('click', closeDrawer);
  $('ai-drawer-overlay').addEventListener('click', closeDrawer);
  $('btn-drawer-open-settings').addEventListener('click', () => { syncAiSettingsFields(); openModal('modal-ai-settings'); });
  $('btn-ai-generate').addEventListener('click', generateAiProjectProposal);
  $('btn-ai-cancel').addEventListener('click', () => { if (ui.aiAbortController) ui.aiAbortController.abort(); });
  $('btn-ai-discard').addEventListener('click', () => { ui.aiPreview = null; renderAiPreview(); setAiStatus(''); });
  $('btn-ai-apply').addEventListener('click', () => {
    if (!ui.aiPreview) return;
    const proj = getActiveProject();
    const p = ui.aiPreview;
    if ($('ai-chk-questions')?.checked) proj.guidingQuestions = deepClone(p.guidingQuestions);
    if ($('ai-chk-roles')?.checked) proj.rolesCatalog = deepClone(p.rolesCatalog);
    if ($('ai-chk-product')?.checked || $('ai-chk-teamwork')?.checked) pushRubricUndo();
    if ($('ai-chk-product')?.checked) proj.rubrics.product = deepClone(p.productRubric);
    if ($('ai-chk-teamwork')?.checked) proj.rubrics.teamwork = deepClone(p.teamworkRubric);
    if (!proj.topic) proj.topic = p.topic;
    ui.aiPreview = null;
    renderAiPreview();
    setAiStatus('');
    saveState({ touchUpdatedAt: true, syncCloud: true });
    renderAll();
    closeDrawer();
    showToast('Propuesta de IA aplicada al proyecto.');
  });

  // Ajustes IA (_privateAi)
  $('btn-open-ai-settings').addEventListener('click', () => { syncAiSettingsFields(); openModal('modal-ai-settings'); });
  $('btn-detect-models').addEventListener('click', detectAvailableGeminiModels);
  $('btn-save-ai-settings').addEventListener('click', () => {
    const newKey = ($('cfg-api-key').value || '').trim();
    const newModel = $('cfg-gemini-model').value || DEFAULT_AI_MODEL;
    state.privateAi = { apiKey: newKey, model: newModel };
    state.config.syncAiKey = $('cfg-sync-ai-key').checked;
    userExplicitlyClearedAiKey = !newKey;
    savePrivateAi({ syncCloud: true });
    saveState({ touchUpdatedAt: false, syncCloud: true });
    updateSidebarApiButton();
    closeModal('modal-ai-settings');
    showToast('Ajustes de Gemini guardados.');
  });
  $('btn-clear-api-key').addEventListener('click', () => {
    state.privateAi.apiKey = '';
    userExplicitlyClearedAiKey = true;
    $('cfg-api-key').value = '';
    savePrivateAi({ syncCloud: true });
    updateSidebarApiButton();
    showToast('Clave API borrada.', 'info');
  });

  // Firebase Modal
  $('btn-sync-status').addEventListener('click', () => {
    renderCloudModal();
    $('cfg-firebase-custom').value = state.config.firebaseConfig ? JSON.stringify(state.config.firebaseConfig, null, 2) : '';
    openModal('modal-cloud');
  });
  $('btn-save-firebase-custom').addEventListener('click', () => {
    const raw = ($('cfg-firebase-custom').value || '').trim();
    try {
      state.config.firebaseConfig = raw ? JSON.parse(raw) : null;
      saveState({ touchUpdatedAt: false, syncCloud: false });
      showToast('Configuración Firebase actualizada. Recarga la página para aplicarla.', 'info');
    } catch (_) {
      showToast('JSON de configuración Firebase no válido.', 'error');
    }
  });
}

// ============================================================================
// ARRANQUE
// ============================================================================
function init() {
  mountAppSwitcher({ currentSlug: SLUG });
  loadInitialData();
  applyTheme();
  bindEvents();
  renderAll();
  refreshCoreData(null);
  syncAiSettingsFields();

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
