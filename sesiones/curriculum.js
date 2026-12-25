// =====================================================================
// SuiteDocente · Sesiones · Catálogo curricular LOMLOE (Decreto 61/2022)
// Referentes extraídos de docs/curriculo/lengua-ep.md y sociales-ep.md
// Pautas DUA/pedagógicas genéricas de docs/inclusion/ y docs/pedagogia/
// Privacidad RGPD: exclusivamente etiquetas genéricas, sin datos reales.
// =====================================================================

export const COURSE_PRESETS = Object.freeze([
  'Year 2',
  'Year 6',
  '1º EP',
  '2º EP',
  '3º EP',
  '4º EP',
  '5º EP',
  '6º EP',
  'Year 3',
  'Year 4',
  'Year 5',
  'Year 7'
]);

export const DEFAULT_GROUP_LABELS = Object.freeze([
  'Year 2 - Grupo A',
  'Year 2 - Grupo B',
  'Year 6'
]);

export const SUBJECT_OPTIONS = Object.freeze([
  'Spanish (Lengua)',
  'Spanish (Sociales)',
  'Otra'
]);

export const SESSION_STATUSES = Object.freeze([
  'Borrador',
  'Lista',
  'PPTX generado',
  'Subida a Drive',
  'Impartida'
]);

export const FIXED_PHASES = Object.freeze([
  Object.freeze({ index: 0, titulo: 'Activamos el cerebro', defaultMin: 5, hint: 'Pregunta detonadora, repaso ágil o reto de arranque (5–10 min).' }),
  Object.freeze({ index: 1, titulo: 'Nuevo contenido', defaultMin: 15, hint: 'Explicación visual, vocabulario clave y modelado paso a paso.' }),
  Object.freeze({ index: 2, titulo: 'Práctica guiada', defaultMin: 12, hint: 'Ejemplo resuelto en gran grupo o parejas con feedback inmediato.' }),
  Object.freeze({ index: 3, titulo: 'Misión', defaultMin: 20, hint: 'Trabajo con la escalera de 5 niveles de reto (Extra Mild → Super Hot).' }),
  Object.freeze({ index: 4, titulo: 'Reflexiona y consolida', defaultMin: 8, hint: 'Pregunta metacognitiva, cierre breve de consolidación y autorregulación.' })
]);

export const CHALLENGE_LEVELS = Object.freeze([
  Object.freeze({
    key: 'extra_mild',
    etiqueta: 'Extra Mild',
    circles: 1,
    colorHex: '#15803d',
    softHex: '#dcfce7',
    hint: 'Acceso y máximo apoyo visual/andamiaje.'
  }),
  Object.freeze({
    key: 'mild',
    etiqueta: 'Mild',
    circles: 2,
    colorHex: '#a16207',
    softHex: '#fef9c3',
    hint: 'Base guiada con apoyos moderados.'
  }),
  Object.freeze({
    key: 'spicy',
    etiqueta: 'Spicy',
    circles: 3,
    colorHex: '#c2410c',
    softHex: '#ffedd5',
    hint: 'Estándar autónomo de la sesión.'
  }),
  Object.freeze({
    key: 'hot',
    etiqueta: 'Hot',
    circles: 4,
    colorHex: '#be123c',
    softHex: '#ffe4e6',
    hint: 'Profundización y transferencia.'
  }),
  Object.freeze({
    key: 'super_hot',
    etiqueta: 'Super Hot',
    circles: 5,
    colorHex: '#991b1b',
    softHex: '#fee2e2',
    hint: 'Reto máximo / ampliación creativa.'
  })
]);

export const REPASO_DEFAULT_LABEL = 'Material opcional de repaso (no obligatorio)';

export const YEAR6_REMINDER_TEXT =
  'Sin deberes obligatorios: todo el trabajo de la Misión se resuelve en clase; el repaso para casa es voluntario y sus ejercicios deben guardar coherencia pero no copiar ítems literales del assessment.';

export function uid(prefix = 'ses') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Determina el ciclo LOMLOE a partir del curso indicado (Year 2..7 o 1º–7º).
 */
export function getCycleForCourse(curso) {
  const s = String(curso || '').toLowerCase();
  if (/year\s*[23]\b|y[23]\b|\b[12]\s*[º°.]/.test(s)) return '1º Ciclo';
  if (/year\s*[45]\b|y[45]\b|\b[34]\s*[º°.]/.test(s)) return '2º Ciclo';
  if (/year\s*[67]\b|y[67]\b|\b[567]\s*[º°.]/.test(s)) return '3º Ciclo';
  return '1º Ciclo';
}

export function isYear2Course(curso) {
  const s = String(curso || '').toLowerCase();
  return /year\s*2\b|\by2\b|\b1\s*[º°.]|\b2\s*[º°.]/.test(s);
}

export function isYear6Course(curso) {
  const s = String(curso || '').toLowerCase();
  return /year\s*6\b|\by6\b|\b5\s*[º°.]|\b6\s*[º°.]/.test(s);
}

export function detectSubjectBlock(asignatura) {
  const s = String(asignatura || '').toLowerCase();
  if (s.includes('social')) return 'sociales';
  if (s.includes('lengua')) return 'lengua';
  return 'otra';
}

export function normalizeSubjectLabel(asignatura) {
  const raw = String(asignatura || '').trim();
  if (!raw) return 'Spanish (Lengua)';
  const block = detectSubjectBlock(raw);
  if (block === 'lengua') return 'Spanish (Lengua)';
  if (block === 'sociales') return 'Spanish (Sociales)';
  return raw;
}

export function getBlockParen(asignatura) {
  const block = detectSubjectBlock(asignatura);
  if (block === 'lengua') return '(Lengua)';
  if (block === 'sociales') return '(Sociales)';
  return '';
}

// Referentes CE oficiales del Decreto 61/2022 (BOCM n.º 169)
export const CE_CATALOG = Object.freeze({
  lengua: Object.freeze({
    '1º Ciclo': Object.freeze([
      { code: '1.1', label: 'Respeto a lenguas y variedades del entorno' },
      { code: '1.2', label: 'Reconocer prejuicios lingüísticos frecuentes' },
      { code: '2.1', label: 'Comprender sentido de textos orales sencillos' },
      { code: '3.1', label: 'Producir textos orales coherentes acompañados' },
      { code: '3.2', label: 'Interacciones orales espontáneas y cortesía' },
      { code: '4.1', label: 'Comprensión global e información relevante escrita' },
      { code: '4.2', label: 'Analizar contenido y estructura de textos sencillos' },
      { code: '5.1', label: 'Producir textos escritos sencillos y coherentes' },
      { code: '6.1', label: 'Localizar y contrastar información de fuentes' },
      { code: '6.2', label: 'Compartir investigación sencilla acompañada' },
      { code: '6.3', label: 'Uso crítico y seguro de tecnologías digitales' },
      { code: '7.1', label: 'Lectura autónoma acorde a gustos e intereses' },
      { code: '7.2', label: 'Compartir experiencia lectora escolar' },
      { code: '8.1', label: 'Escuchar/leer literatura infantil y relacionarla' },
      { code: '8.2', label: 'Producir textos sencillos con intención literaria' },
      { code: '9.1', label: 'Concordancia y significado en la lengua' },
      { code: '9.2', label: 'Revisar y mejorar textos propios con ayuda' },
      { code: '10.1', label: 'Rechazar usos discriminatorios del lenguaje' },
      { code: '10.2', label: 'Escucha activa, asertividad y diálogo' }
    ]),
    '2º Ciclo': Object.freeze([
      { code: '1.1', label: 'Respeto a lenguas y expresiones cotidianas' },
      { code: '1.2', label: 'Identificar prejuicios lingüísticos frecuentes' },
      { code: '1.3', label: 'Historia del español como lengua universal' },
      { code: '2.1', label: 'Comprender sentido e inferencias orales sencillas' },
      { code: '3.1', label: 'Producir textos orales coherentes planificados' },
      { code: '3.2', label: 'Interacciones orales espontáneas o regladas' },
      { code: '4.1', label: 'Comprensión global e inferencias en textos escritos' },
      { code: '4.2', label: 'Analizar contenido, estructura y fiabilidad básica' },
      { code: '5.1', label: 'Producir textos escritos coherentes y reglados' },
      { code: '6.1', label: 'Localizar, seleccionar y contrastar fuentes' },
      { code: '6.2', label: 'Compartir resultados de investigación sencilla' },
      { code: '6.3', label: 'Uso crítico, seguro y saludable digital' },
      { code: '7.1', label: 'Lectura autónoma e identidad lectora' },
      { code: '7.2', label: 'Participar en comunidades lectoras escolares' },
      { code: '8.1', label: 'Leer y relacionar literatura infantil por temas/géneros' },
      { code: '8.2', label: 'Producir textos sencillos con intención literaria' },
      { code: '9.1', label: 'Relación sustantivo, adjetivo y verbo; léxico' },
      { code: '9.2', label: 'Revisar y mejorar textos propios y ajenos' },
      { code: '10.1', label: 'Rechazar usos discriminatorios del lenguaje' },
      { code: '10.2', label: 'Escucha activa, consenso y diálogo' }
    ]),
    '3º Ciclo': Object.freeze([
      { code: '1.1', label: 'Respeto a lenguas y dialectos del entorno familiar' },
      { code: '1.2', label: 'Valorar el español como lengua universal y orígenes' },
      { code: '1.3', label: 'Detectar prejuicios lingüísticos y aportar alternativas' },
      { code: '1.4', label: 'Historia del español: latín, romances y expansión' },
      { code: '2.1', label: 'Comprender mensajes explícitos/implícitos orales' },
      { code: '3.1', label: 'Producción oral autónoma y fluida en contextos formales' },
      { code: '3.2', label: 'Interacción oral con cooperación conversacional' },
      { code: '4.1', label: 'Comprensión global, ideas e inferencias escritas' },
      { code: '4.2', label: 'Analizar forma, estructura, calidad y fiabilidad' },
      { code: '5.1', label: 'Producir textos escritos cohesivos y ortográficos' },
      { code: '6.1', label: 'Localizar, contrastar y citar distintas fuentes' },
      { code: '6.2', label: 'Compartir investigación sencilla individual o grupal' },
      { code: '6.3', label: 'Uso crítico, seguro y adecuado digital' },
      { code: '7.1', label: 'Lectura autónoma variada según intereses' },
      { code: '7.2', label: 'Compartir lectura en comunidades escolares/sociales' },
      { code: '8.1', label: 'Interpretar y relacionar textos literarios por género' },
      { code: '8.2', label: 'Crear textos literarios reelaborando modelos' },
      { code: '9.1', label: 'Generalizaciones gramaticales, acentuación y puntuación' },
      { code: '9.2', label: 'Revisión autónoma de textos con metalenguaje básico' },
      { code: '10.1', label: 'Rechazar usos discriminatorios del lenguaje' },
      { code: '10.2', label: 'Escucha activa y deliberación argumentada' }
    ])
  }),
  sociales: Object.freeze({
    '1º Ciclo': Object.freeze([
      { code: '1.1', label: 'Características y propiedades de elementos del medio' },
      { code: '1.2', label: 'Conexiones sencillas entre elementos del medio' },
      { code: '1.3', label: 'Respeto ante el patrimonio natural y cultural' },
      { code: '2.1', label: 'Cuidado del entorno y uso responsable de suelo y agua' },
      { code: '3.1', label: 'Ordenar temporalmente hechos del entorno cercano' },
      { code: '3.2', label: 'Personas, formas de vida del pasado e igualdad' },
      { code: '4.1', label: 'Manifestaciones culturales diversas del entorno' },
      { code: '4.2', label: 'Actitudes de igualdad, respeto y no discriminación' },
      { code: '5.1', label: 'Acuerdos democráticos y responsabilidades' },
      { code: '5.2', label: 'Instituciones cercanas y sus funciones' },
      { code: '5.3', label: 'Normas de convivencia y movilidad segura' }
    ]),
    '2º Ciclo': Object.freeze([
      { code: '1.1', label: 'Elementos del medio, geografía y herramientas' },
      { code: '1.2', label: 'Conexiones y relaciones entre elementos del medio' },
      { code: '1.3', label: 'Protección y valoración del patrimonio natural/cultural' },
      { code: '2.1', label: 'Problemas socioambientales y acción humana' },
      { code: '3.1', label: 'Hechos de Prehistoria a Edad Antigua (causalidad/orden)' },
      { code: '3.2', label: 'Sociedades y formas de vida: Prehistoria y Antigüedad' },
      { code: '4.1', label: 'Migraciones, diversidad y mestizaje actual' },
      { code: '4.2', label: 'Igualdad y referentes históricos no discriminatorios' },
      { code: '5.1', label: 'Participación y acuerdos democráticos escolares' },
      { code: '5.2', label: 'Órganos de gobierno, administraciones y servicios' },
      { code: '5.3', label: 'Convivencia, señales de tráfico y movilidad segura' }
    ]),
    '3º Ciclo': Object.freeze([
      { code: '1.1', label: 'Analizar elementos del medio (Europa y mundo)' },
      { code: '1.2', label: 'Conexiones entre diferentes elementos del medio' },
      { code: '1.3', label: 'Conservación y mejora del patrimonio' },
      { code: '2.1', label: 'Estilos de vida sostenibles e intervención humana' },
      { code: '2.2', label: 'Evaluar propuestas frente a retos socioambientales' },
      { code: '3.1', label: 'Causalidad y cronología: Edad Media a actualidad' },
      { code: '3.2', label: 'Sociedades y formas de vida (Edad Media a hoy)' },
      { code: '4.1', label: 'Procesos geográficos, históricos y culturales actuales' },
      { code: '4.2', label: 'Promover igualdad y conductas no discriminatorias' },
      { code: '5.1', label: 'Constitución, UE, derechos, deberes y paz' },
      { code: '5.2', label: 'Gobierno local, autonómico, estatal y europeo' }
    ])
  })
});

export function getCeCatalogForSession(asignatura, curso) {
  const block = detectSubjectBlock(asignatura);
  if (block !== 'lengua' && block !== 'sociales') return [];
  const cycle = getCycleForCourse(curso);
  return CE_CATALOG[block][cycle] || [];
}

export function getCeLabel(asignatura, curso, code) {
  const list = getCeCatalogForSession(asignatura, curso);
  const found = list.find((c) => c.code === code);
  return found ? found.label : '';
}

export const DUA_PEDAGOGY_PROMPT_GUIDE = `Pautas DUA y diseño de sesión (Decreto 61/2022, Arts. 14–18, sin términos clínicos ni diagnósticos):
- Implicación: activar motivación con una pregunta detonadora breve, metas visibles y elección progresiva dentro de los 5 niveles de reto.
- Representación: enunciados cortos, verbos de acción claros, vocabulario clave definido, ejemplos modelo y apoyos visuales.
- Acción y expresión: ofrecer andamiajes graduales en Extra Mild y Mild (banco de palabras, inicios de frase, apoyos visuales) y transferencia/ampliación en Hot y Super Hot, manteniendo siempre el mismo Objetivo de Aprendizaje.
- Secuencia pedagógica fija en 5 fases: (1) Activamos el cerebro, (2) Nuevo contenido, (3) Práctica guiada, (4) Misión, (5) Reflexiona y consolida (con pregunta metacognitiva y autorregulación).
- Lenguaje claro, respetuoso e inclusivo; en Year 2 usar frases muy breves e imprenta escolar; nunca incluir nombres reales de alumnado ni textos con copyright de editoriales.`;

export function createEmptyRetos() {
  return {
    extra_mild: { etiqueta: 'Extra Mild', origen: '', contenido: '', imagenes: [], notasDocente: '' },
    mild: { etiqueta: 'Mild', origen: '', contenido: '', imagenes: [], notasDocente: '' },
    spicy: { etiqueta: 'Spicy', origen: '', contenido: '', imagenes: [], notasDocente: '' },
    hot: { etiqueta: 'Hot', origen: '', contenido: '', imagenes: [], notasDocente: '' },
    super_hot: { etiqueta: 'Super Hot', origen: '', contenido: '', imagenes: [], notasDocente: '' }
  };
}

export function createEmptyFases() {
  return FIXED_PHASES.map((p) => ({
    titulo: p.titulo,
    minutos: p.defaultMin,
    contenido: [],
    imagenes: [],
    notasDocente: ''
  }));
}

export function createBlankSession(overrides = {}) {
  const curso = String(overrides.curso || 'Year 2').trim();
  const asignatura = normalizeSubjectLabel(overrides.asignatura || 'Spanish (Lengua)');
  const nowIso = new Date().toISOString();
  return {
    id: uid('ses'),
    estado: 'Borrador',
    createdAt: nowIso,
    updatedAt: nowIso,
    esquemaVersion: 1,
    tipografia: {
      familia: isYear2Course(curso) ? 'Andika' : '',
      tamanoPt: isYear2Course(curso) ? 16 : null
    },
    portada: {
      titulo: overrides.titulo || 'Nueva sesión',
      unidad: overrides.unidad || 'U1',
      curso,
      grupo: overrides.grupo || (isYear6Course(curso) ? 'Year 6' : 'Year 2 - Grupo A'),
      asignatura,
      fecha: overrides.fecha || todayIso(),
      duracionMin: Number(overrides.duracionMin) || 60
    },
    ficha: {
      oa: '',
      criteriosExito: [],
      vocabulario: [{ termino: '', definicion: '' }],
      criteriosCE: [],
      referenciaLibro: '',
      imagenes: []
    },
    fases: createEmptyFases(),
    retos: createEmptyRetos(),
    repasoOpcional: {
      activo: false,
      etiqueta: REPASO_DEFAULT_LABEL,
      contenido: '',
      imagenes: []
    },
    notasPorDiapositiva: {}
  };
}

/**
 * Sesión de demostración completa (genérica, sin nombres reales ni copyright)
 * con updatedAt: null para no sobrescribir datos reales en Firestore.
 */
export function buildDemoSession() {
  const nowIso = new Date().toISOString();
  return {
    id: 'ses_demo_y2_lengua_u1',
    estado: 'Lista',
    createdAt: nowIso,
    updatedAt: null,
    esquemaVersion: 1,
    tipografia: {
      familia: 'Andika',
      tamanoPt: 16
    },
    portada: {
      titulo: 'Describimos nuestro lugar favorito',
      unidad: 'U1',
      curso: 'Year 2',
      grupo: 'Year 2 - Grupo A',
      asignatura: 'Spanish (Lengua)',
      fecha: todayIso(),
      duracionMin: 60
    },
    ficha: {
      oa: 'Escribir frases cortas y claras para describir un lugar usando sustantivos y adjetivos.',
      criteriosExito: [
        'Nombro un lugar cercano (parque, aula, plaza).',
        'Uso al menos dos adjetivos para explicar cómo es.',
        'Empiezo con mayúscula y pongo punto al final.'
      ],
      vocabulario: [
        { termino: 'Sustantivo', definicion: 'Palabra que nombra una persona, animal, cosa o lugar.' },
        { termino: 'Adjetivo', definicion: 'Palabra que dice cómo es o cómo está algo.' },
        { termino: 'Descripción', definicion: 'Texto corto que explica cómo es un lugar.' }
      ],
      criteriosCE: ['5.1', '9.1', '9.2'],
      referenciaLibro: 'Cuaderno propio · Ej. de aula (sin texto editorial)',
      imagenes: []
    },
    fases: [
      {
        titulo: 'Activamos el cerebro',
        minutos: 5,
        contenido: [
          'Observa la pregunta: «¿Qué palabras dicen cómo es el patio del cole?»',
          'En parejas, pensad 2 palabras en 1 minuto (ej.: grande, alegre, soleado).'
        ],
        imagenes: [],
        notasDocente: 'Recoger 4–5 adjetivos en la pizarra sin corregir todavía ortografía; celebrar la participación oral.'
      },
      {
        titulo: 'Nuevo contenido',
        minutos: 15,
        contenido: [
          'El sustantivo nombra el lugar: «el parque», «la biblioteca».',
          'El adjetivo dice cómo es: «tranquilo», «luminoso», «verde».',
          'Modelo: «El parque es grande y tranquilo.»'
        ],
        imagenes: [],
        notasDocente: 'Subrayar sustantivo y adjetivo con dos colores claros. Leer en voz alta marcando mayúscula inicial y punto final.'
      },
      {
        titulo: 'Práctica guiada',
        minutos: 12,
        contenido: [
          'Completamos juntos: «Mi aula es ______ y ______.»',
          'Comprobamos en pareja: ¿tiene sentido?, ¿empieza con mayúscula?, ¿termina con punto?'
        ],
        imagenes: [],
        notasDocente: 'Pedir dos voluntarios para leer su frase. Apoyar oralmente a quien necesite banco de palabras.'
      },
      {
        titulo: 'Misión',
        minutos: 20,
        contenido: [
          'Elige tu punto de partida en la escalera de retos (Extra Mild → Super Hot).',
          'Empieza por el nivel que te suponga un reto justo y avanza si terminas.'
        ],
        imagenes: [],
        notasDocente: 'Circular por mesas ofreciendo andamiaje visual y lectura en voz alta de la consigna en Extra Mild.'
      },
      {
        titulo: 'Reflexiona y consolida',
        minutos: 8,
        contenido: [
          '¿Qué adjetivo nuevo has usado hoy en tu descripción?',
          'Semáforo personal: ¿puedo explicar cómo es un lugar con una frase completa?'
        ],
        imagenes: [],
        notasDocente: 'Cierre breve con dedos arriba/al lado para autorregulación y recogida de cuadernos.'
      }
    ],
    retos: {
      extra_mild: {
        etiqueta: 'Extra Mild',
        origen: 'Material propio (apoyo visual)',
        contenido: 'Completa la frase con una palabra del recuadro:\n[grande · bonito · alegre]\n\nEl parque es ______ y ______.\nDespués haz un dibujo sencillo del lugar.',
        imagenes: [],
        notasDocente: 'Máximo apoyo visual; se acepta lectura guiada y dictado oral previo si es necesario.'
      },
      mild: {
        etiqueta: 'Mild',
        origen: 'Material propio',
        contenido: 'Elige un lugar del cole (patio, aula o biblioteca) y escribe 1 frase usando 2 adjetivos.\nInicio sugerido: «Mi ______ es ______ y ______.»',
        imagenes: [],
        notasDocente: 'Recordar mayúscula inicial y punto final con señal visual en el margen.'
      },
      spicy: {
        etiqueta: 'Spicy',
        origen: 'Combinado',
        contenido: 'Escribe 2 frases sobre tu lugar favorito. Incluye:\n- 1 sustantivo de lugar.\n- 3 adjetivos distintos.\nSubraya los adjetivos.',
        imagenes: [],
        notasDocente: 'Nivel estándar autónomo de la sesión.'
      },
      hot: {
        etiqueta: 'Hot',
        origen: 'Material propio',
        contenido: 'Describe tu lugar favorito en 3 frases: qué hay allí, cómo se siente estar allí y por qué te gusta. Revisa mayúsculas y puntos.',
        imagenes: [],
        notasDocente: 'Fomentar variedad de adjetivos (evitar repetir solo «bueno» o «bonito»).'
      },
      super_hot: {
        etiqueta: 'Super Hot',
        origen: 'Ampliación creativa',
        contenido: 'Inventa un lugar mágico y descríbelo en 4 frases usando al menos 2 parejas de adjetivos opuestos (antónimos) o muy expresivos. Añade un título.',
        imagenes: [],
        notasDocente: 'Reto abierto de profundización y transferencia creativa.'
      }
    },
    repasoOpcional: {
      activo: false,
      etiqueta: REPASO_DEFAULT_LABEL,
      contenido: 'Observa tu habitación o tu calle y piensa 3 adjetivos para contarlos mañana en clase.',
      imagenes: []
    },
    notasPorDiapositiva: {
      portada: 'Saludo inicial y presentación visual del objetivo de la sesión.',
      mision: 'Recordar que todos los retos trabajan el mismo OA con distinto nivel de apoyo.'
    }
  };
}
