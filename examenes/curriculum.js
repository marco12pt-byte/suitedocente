// =====================================================================
// SuiteDocente · Exámenes · Catálogo curricular LOMLOE (Decreto 61/2022)
// Referentes extraídos de docs/curriculo/lengua-ep.md y sociales-ep.md
// Privacidad RGPD: exclusivamente códigos anónimos de ejemplo (EP3-01).
// =====================================================================

export const GRADES = Object.freeze(['1º EP', '2º EP', '3º EP', '4º EP', '5º EP', '6º EP']);
export const TERMS = Object.freeze(['T1', 'T2', 'T3']);
export const DURATIONS = Object.freeze([30, 45, 60]);
export const SUBJECTS = Object.freeze(['Lengua Castellana', 'Ciencias Sociales', 'Otra']);

export const DUA_SUPPORT_TAG_IDS = Object.freeze([
  'lectura_adaptada',
  'apoyo_visual',
  'tiempo_extra',
  'apoyo_grafomotor',
  'pautas_paso_a_paso'
]);

export function getCycleForGrade(grade) {
  if (grade === '1º EP' || grade === '2º EP') return '1º Ciclo';
  if (grade === '5º EP' || grade === '6º EP') return '3º Ciclo';
  return '2º Ciclo';
}

export function isLowerPrimary(grade) {
  return grade === '1º EP' || grade === '2º EP';
}

export function getOfficialGrade(score10) {
  if (score10 === null || score10 === undefined || !Number.isFinite(Number(score10))) {
    return {
      code: '—',
      label: 'Sin dato',
      shortLabel: '—',
      cls: 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700'
    };
  }
  const n = Number(score10);
  if (n < 5) {
    return {
      code: 'IN',
      label: 'IN · Insuficiente',
      shortLabel: 'IN',
      cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30'
    };
  }
  if (n < 6) {
    return {
      code: 'SU',
      label: 'SU · Suficiente',
      shortLabel: 'SU',
      cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
    };
  }
  if (n < 7) {
    return {
      code: 'BI',
      label: 'BI · Bien',
      shortLabel: 'BI',
      cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30'
    };
  }
  if (n < 9) {
    return {
      code: 'NT',
      label: 'NT · Notable',
      shortLabel: 'NT',
      cls: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30'
    };
  }
  return {
    code: 'SB',
    label: 'SB · Sobresaliente',
    shortLabel: 'SB',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
  };
}

// Referentes CE oficiales del Decreto 61/2022 (BOCM n.º 169)
export const CE_CATALOG = Object.freeze({
  'Lengua Castellana': Object.freeze({
    '1º Ciclo': Object.freeze([
      { code: '1.1', label: 'Respeto a lenguas y variedades del entorno', writtenCore: false },
      { code: '1.2', label: 'Reconocer prejuicios lingüísticos frecuentes', writtenCore: false },
      { code: '2.1', label: 'Comprender sentido de textos orales sencillos', writtenCore: false },
      { code: '3.1', label: 'Producir textos orales coherentes acompañados', writtenCore: false },
      { code: '3.2', label: 'Interacciones orales y cortesía básica', writtenCore: false },
      { code: '4.1', label: 'Comprensión global e información relevante escrita', writtenCore: true },
      { code: '4.2', label: 'Analizar contenido y estructura de textos sencillos', writtenCore: true },
      { code: '5.1', label: 'Producir textos escritos sencillos y coherentes', writtenCore: true },
      { code: '6.1', label: 'Localizar y contrastar información de fuentes', writtenCore: false },
      { code: '6.2', label: 'Compartir investigación sencilla acompañada', writtenCore: false },
      { code: '6.3', label: 'Uso crítico y seguro de tecnologías digitales', writtenCore: false },
      { code: '7.1', label: 'Lectura autónoma acorde a intereses', writtenCore: false },
      { code: '7.2', label: 'Compartir experiencia lectora escolar', writtenCore: false },
      { code: '8.1', label: 'Escuchar/leer literatura infantil y relacionarla', writtenCore: true },
      { code: '8.2', label: 'Producir textos sencillos con intención literaria', writtenCore: true },
      { code: '9.1', label: 'Concordancia y significado en la lengua', writtenCore: true },
      { code: '9.2', label: 'Revisar y mejorar textos propios con ayuda', writtenCore: true },
      { code: '10.1', label: 'Rechazar usos discriminatorios del lenguaje', writtenCore: false },
      { code: '10.2', label: 'Escucha activa, asertividad y diálogo', writtenCore: false }
    ]),
    '2º Ciclo': Object.freeze([
      { code: '1.1', label: 'Respeto a lenguas y expresiones cotidianas', writtenCore: false },
      { code: '1.2', label: 'Identificar prejuicios lingüísticos frecuentes', writtenCore: false },
      { code: '1.3', label: 'Historia del español como lengua universal', writtenCore: true },
      { code: '2.1', label: 'Comprender sentido e inferencias orales sencillas', writtenCore: false },
      { code: '3.1', label: 'Producir textos orales coherentes planificados', writtenCore: false },
      { code: '3.2', label: 'Interacciones orales espontáneas o regladas', writtenCore: false },
      { code: '4.1', label: 'Comprensión global e inferencias en textos escritos', writtenCore: true },
      { code: '4.2', label: 'Analizar contenido, estructura y fiabilidad básica', writtenCore: true },
      { code: '5.1', label: 'Producir textos escritos coherentes y reglados', writtenCore: true },
      { code: '6.1', label: 'Localizar, seleccionar y contrastar fuentes', writtenCore: false },
      { code: '6.2', label: 'Compartir resultados de investigación sencilla', writtenCore: false },
      { code: '6.3', label: 'Uso crítico, seguro y saludable digital', writtenCore: false },
      { code: '7.1', label: 'Lectura autónoma y construcción de identidad lectora', writtenCore: false },
      { code: '7.2', label: 'Participar en comunidades lectoras escolares', writtenCore: false },
      { code: '8.1', label: 'Leer y relacionar literatura infantil por temas/géneros', writtenCore: true },
      { code: '8.2', label: 'Producir textos sencillos con intención literaria', writtenCore: true },
      { code: '9.1', label: 'Relación sustantivo, adjetivo y verbo; léxico', writtenCore: true },
      { code: '9.2', label: 'Revisar y mejorar textos propios y ajenos', writtenCore: true },
      { code: '10.1', label: 'Rechazar usos discriminatorios del lenguaje', writtenCore: false },
      { code: '10.2', label: 'Escucha activa, consenso y diálogo', writtenCore: false }
    ]),
    '3º Ciclo': Object.freeze([
      { code: '1.1', label: 'Respeto a lenguas y dialectos del entorno familiar', writtenCore: false },
      { code: '1.2', label: 'Valorar el español como lengua universal y orígenes', writtenCore: true },
      { code: '1.3', label: 'Detectar prejuicios lingüísticos y aportar alternativas', writtenCore: false },
      { code: '1.4', label: 'Historia del español: latín, romances y expansión', writtenCore: true },
      { code: '2.1', label: 'Comprender mensajes explícitos/implícitos orales', writtenCore: false },
      { code: '3.1', label: 'Producción oral autónoma y fluida en contextos formales', writtenCore: false },
      { code: '3.2', label: 'Interacción oral con cooperación conversacional', writtenCore: false },
      { code: '4.1', label: 'Comprensión global, ideas e inferencias escritas', writtenCore: true },
      { code: '4.2', label: 'Analizar forma, estructura, calidad y fiabilidad', writtenCore: true },
      { code: '5.1', label: 'Producir textos escritos cohesivos y ortográficos', writtenCore: true },
      { code: '6.1', label: 'Localizar, contrastar y citar distintas fuentes', writtenCore: false },
      { code: '6.2', label: 'Compartir investigación sencilla individual o grupal', writtenCore: false },
      { code: '6.3', label: 'Uso crítico, seguro y adecuado digital', writtenCore: false },
      { code: '7.1', label: 'Lectura autónoma variada según intereses', writtenCore: false },
      { code: '7.2', label: 'Compartir lectura en comunidades escolares/sociales', writtenCore: false },
      { code: '8.1', label: 'Interpretar y relacionar textos literarios por género', writtenCore: true },
      { code: '8.2', label: 'Crear textos literarios reelaborando modelos', writtenCore: true },
      { code: '9.1', label: 'Generalizaciones gramaticales, acentuación y puntuación', writtenCore: true },
      { code: '9.2', label: 'Revisión autónoma de textos con metalenguaje básico', writtenCore: true },
      { code: '10.1', label: 'Rechazar usos discriminatorios del lenguaje', writtenCore: false },
      { code: '10.2', label: 'Escucha activa y deliberación argumentada', writtenCore: false }
    ])
  }),
  'Ciencias Sociales': Object.freeze({
    '1º Ciclo': Object.freeze([
      { code: '1.1', label: 'Características y propiedades de elementos del medio', writtenCore: true },
      { code: '1.2', label: 'Conexiones sencillas entre elementos del medio', writtenCore: true },
      { code: '1.3', label: 'Respeto ante el patrimonio natural y cultural', writtenCore: false },
      { code: '2.1', label: 'Cuidado del entorno y uso responsable del suelo/agua', writtenCore: true },
      { code: '3.1', label: 'Ordenar temporalmente hechos del entorno cercano', writtenCore: true },
      { code: '3.2', label: 'Personas, formas de vida del pasado e igualdad', writtenCore: true },
      { code: '4.1', label: 'Manifestaciones culturales diversas del entorno', writtenCore: false },
      { code: '4.2', label: 'Actitudes de igualdad, respeto y no discriminación', writtenCore: false },
      { code: '5.1', label: 'Acuerdos democráticos y responsabilidades', writtenCore: false },
      { code: '5.2', label: 'Instituciones cercanas y sus funciones', writtenCore: true },
      { code: '5.3', label: 'Normas de convivencia y movilidad segura', writtenCore: true }
    ]),
    '2º Ciclo': Object.freeze([
      { code: '1.1', label: 'Elementos del medio, geografía y herramientas', writtenCore: true },
      { code: '1.2', label: 'Conexiones y relaciones entre elementos del medio', writtenCore: true },
      { code: '1.3', label: 'Protección y valoración del patrimonio natural/cultural', writtenCore: true },
      { code: '2.1', label: 'Problemas socioambientales y acción humana', writtenCore: true },
      { code: '3.1', label: 'Hechos de Prehistoria a Edad Antigua (causalidad/orden)', writtenCore: true },
      { code: '3.2', label: 'Sociedades y formas de vida: Prehistoria y Antigüedad', writtenCore: true },
      { code: '4.1', label: 'Migraciones, diversidad y mestizaje actual', writtenCore: false },
      { code: '4.2', label: 'Igualdad y referentes históricos no discriminatorios', writtenCore: false },
      { code: '5.1', label: 'Participación y acuerdos democráticos escolares', writtenCore: false },
      { code: '5.2', label: 'Órganos de gobierno, administraciones y servicios', writtenCore: true },
      { code: '5.3', label: 'Convivencia, señales de tráfico y movilidad segura', writtenCore: true }
    ]),
    '3º Ciclo': Object.freeze([
      { code: '1.1', label: 'Analizar elementos del medio (Europa y mundo)', writtenCore: true },
      { code: '1.2', label: 'Conexiones entre diferentes elementos del medio', writtenCore: true },
      { code: '1.3', label: 'Conservación y mejora del patrimonio', writtenCore: false },
      { code: '2.1', label: 'Estilos de vida sostenibles e intervención humana', writtenCore: true },
      { code: '2.2', label: 'Evaluar propuestas frente a retos socioambientales', writtenCore: true },
      { code: '3.1', label: 'Causalidad y cronología: Edad Media a actualidad', writtenCore: true },
      { code: '3.2', label: 'Sociedades y formas de vida (Edad Media a hoy)', writtenCore: true },
      { code: '4.1', label: 'Procesos geográficos, históricos y culturales actuales', writtenCore: true },
      { code: '4.2', label: 'Promover igualdad y conductas no discriminatorias', writtenCore: false },
      { code: '5.1', label: 'Constitución, UE, derechos, deberes y paz', writtenCore: true },
      { code: '5.2', label: 'Gobierno local, autonómico, estatal y europeo', writtenCore: true }
    ])
  })
});

export function getCeCatalog(subject, grade) {
  const cycle = getCycleForGrade(grade);
  const subCatalog = CE_CATALOG[subject];
  if (!subCatalog) return [];
  return subCatalog[cycle] || [];
}

export function getCeLabel(subject, grade, code) {
  const found = getCeCatalog(subject, grade).find((c) => c.code === code);
  return found ? found.label : '';
}

export const EXERCISE_TYPES = Object.freeze({
  multiple_choice: Object.freeze({
    id: 'multiple_choice',
    label: 'Test (opción múltiple)',
    shortLabel: 'Test',
    description: 'Preguntas con 3–4 opciones y una respuesta correcta.'
  }),
  true_false: Object.freeze({
    id: 'true_false',
    label: 'Verdadero / Falso',
    shortLabel: 'V / F',
    description: 'Afirmaciones con opción de justificar cuando es falsa.'
  }),
  fill_blanks: Object.freeze({
    id: 'fill_blanks',
    label: 'Completar huecos',
    shortLabel: 'Huecos',
    description: 'Frases con ___ y banco de palabras opcional.'
  }),
  matching: Object.freeze({
    id: 'matching',
    label: 'Relacionar columnas',
    shortLabel: 'Relacionar',
    description: 'Emparejar conceptos de la columna A con la columna B.'
  }),
  short_answer: Object.freeze({
    id: 'short_answer',
    label: 'Respuesta corta',
    shortLabel: 'R. corta',
    description: 'Pregunta directa con espacio de respuesta ajustable.'
  }),
  brief_essay: Object.freeze({
    id: 'brief_essay',
    label: 'Desarrollo breve',
    shortLabel: 'Desarrollo',
    description: 'Redacción o explicación breve con pauta de corrección.'
  }),
  sequence: Object.freeze({
    id: 'sequence',
    label: 'Ordenar secuencia',
    shortLabel: 'Secuencia',
    description: 'Ordenar cronológicamente pasos, hechos o párrafos.'
  }),
  reading_comp: Object.freeze({
    id: 'reading_comp',
    label: 'Comprensión lectora',
    shortLabel: 'Lectura',
    description: 'Texto breve con preguntas literal, inferencial y crítica.'
  })
});

export const RESPONSE_STYLES = Object.freeze([
  { id: 'lines', label: 'Renglón simple' },
  { id: 'double_rule', label: 'Pauta doble (1º–2º EP)' },
  { id: 'grid', label: 'Cuadrícula suave' },
  { id: 'box', label: 'Recuadro libre' }
]);

export const RESPONSE_HEIGHTS = Object.freeze([
  { id: 'sm', label: 'Pequeño', mm: 18, rows: 2 },
  { id: 'md', label: 'Medio', mm: 30, rows: 4 },
  { id: 'lg', label: 'Grande', mm: 48, rows: 6 }
]);

export const DUA_GUIDELINES_TEXT = `Pautas DUA genéricas (Decreto 61/2022, Arts. 14–18, sin términos clínicos):
- Mantener los mismos criterios de evaluación (CE) siempre que sea una medida de acceso.
- Enunciados breves, en frases cortas, voz activa y pasos numerados.
- Destacar palabras clave y verbos de acción en **negrita**.
- Reducir densidad visual, dejar márgenes amplios e interlineado cómodo (1.6–1.8).
- Activar banco de palabras en ejercicios de huecos y pistas breves orientativas de arranque.
- Tipografía clara sin ligaduras y tamaño ampliado (+20%).
- Nunca incluir etiquetas clínicas, diagnósticos ni nombres reales de alumnado en la hoja.`;

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultExercise(type = 'short_answer', defaults = {}) {
  const safeType = EXERCISE_TYPES[type] ? type : 'short_answer';
  const base = {
    id: uid('ex'),
    type: safeType,
    block: defaults.block || 'Bloque único',
    ceCode: defaults.ceCode || '',
    points: typeof defaults.points === 'number' ? defaults.points : 1.5,
    prompt: '',
    responseStyle: defaults.responseStyle || (isLowerPrimary(defaults.grade) ? 'double_rule' : 'lines'),
    responseHeight: 'md',
    answerKey: '',
    correctionGuide: '',
    dua: {
      prompt: '',
      hint: '',
      showWordBank: true
    }
  };

  switch (safeType) {
    case 'multiple_choice':
      base.prompt = 'Lee con atención y marca la opción correcta en cada pregunta.';
      base.items = [
        {
          id: uid('mc'),
          question: 'Escribe aquí el enunciado de la pregunta 1.',
          options: ['Opción A', 'Opción B', 'Opción C'],
          correctIndex: 0
        },
        {
          id: uid('mc'),
          question: 'Escribe aquí el enunciado de la pregunta 2.',
          options: ['Opción A', 'Opción B', 'Opción C'],
          correctIndex: 1
        }
      ];
      base.correctionGuide = '0,75 pts cada acierto. No penalizar errores.';
      break;
    case 'true_false':
      base.prompt = 'Indica si cada afirmación es verdadera (V) o falsa (F). Si es falsa, explica por qué.';
      base.requireJustification = true;
      base.items = [
        {
          id: uid('tf'),
          statement: 'Escribe aquí la afirmación 1.',
          isTrue: true,
          justification: ''
        },
        {
          id: uid('tf'),
          statement: 'Escribe aquí la afirmación 2.',
          isTrue: false,
          justification: 'Explicación breve esperada.'
        }
      ];
      base.correctionGuide = '0,50 pts por V/F correcto; 0,25 pts extra por justificación coherente en las falsas.';
      break;
    case 'fill_blanks':
      base.prompt = 'Completa los huecos con la palabra adecuada en cada caso.';
      base.showWordBank = true;
      base.wordBank = ['palabra1', 'palabra2', 'palabra3'];
      base.text = 'En la oración de ejemplo escribimos ___ en el primer hueco, ___ en el segundo y ___ en el tercero.';
      base.answers = ['palabra1', 'palabra2', 'palabra3'];
      base.correctionGuide = 'Repartir los puntos por igual entre los huecos correctos.';
      break;
    case 'matching':
      base.prompt = 'Une cada elemento de la columna A con su pareja de la columna B escribiendo el número.';
      base.pairs = [
        { id: uid('mp'), left: 'Elemento A1', right: 'Pareja B1' },
        { id: uid('mp'), left: 'Elemento A2', right: 'Pareja B2' },
        { id: uid('mp'), left: 'Elemento A3', right: 'Pareja B3' }
      ];
      base.correctionGuide = 'Repartir los puntos por igual entre las parejas correctas.';
      break;
    case 'short_answer':
      base.prompt = 'Responde de forma breve y clara a la pregunta planteada.';
      base.answerKey = 'Respuesta modelo breve.';
      base.correctionGuide = 'Valorar exactitud conceptual y claridad funcional.';
      base.responseHeight = 'sm';
      break;
    case 'brief_essay':
      base.prompt = 'Explica con tus palabras el tema trabajado en clase (4–6 líneas).';
      base.answerKey = 'Ideas clave que deben aparecer en el texto.';
      base.correctionGuide = '50% contenido correcto, 30% orden y coherencia, 20% ortografía básica acorde al ciclo.';
      base.responseHeight = 'lg';
      break;
    case 'sequence':
      base.prompt = 'Ordena los siguientes pasos o hechos del 1 (primero) al último.';
      base.items = [
        { id: uid('sq'), text: 'Primer hecho o paso en orden correcto.', order: 1 },
        { id: uid('sq'), text: 'Segundo hecho o paso en orden correcto.', order: 2 },
        { id: uid('sq'), text: 'Tercer hecho o paso en orden correcto.', order: 3 },
        { id: uid('sq'), text: 'Cuarto hecho o paso en orden correcto.', order: 4 }
      ];
      base.correctionGuide = 'Otorgar puntos proporcionales a los elementos situados correctamente.';
      break;
    case 'reading_comp':
      base.prompt = 'Lee el siguiente texto con calma y responde a las preguntas.';
      base.passage = 'Escribe o pega aquí un texto breve adaptado al curso (sin copyright de editoriales).';
      base.responseHeight = 'sm';
      base.subQuestions = [
        { id: uid('rq'), level: 'literal', question: 'Pregunta literal (información explícita del texto).', answerKey: 'Dato literal.' },
        { id: uid('rq'), level: 'inferencial', question: 'Pregunta inferencial (¿por qué crees que ocurre?).', answerKey: 'Deducción lógica.' },
        { id: uid('rq'), level: 'critica', question: 'Pregunta crítica (tu opinión razonada).', answerKey: 'Respuesta abierta argumentada.' }
      ];
      base.correctionGuide = 'Repartir los puntos entre las subpreguntas literal, inferencial y crítica.';
      break;
  }

  return base;
}

export function buildDemoExam() {
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  return {
    id: 'ex_demo_lengua_3ep_t1',
    title: 'Control U3 · Comprensión, gramática y expresión',
    course: '3º EP',
    subject: 'Lengua Castellana',
    customSubject: '',
    term: 'T1',
    duration: 45,
    date: today,
    instructions: 'Lee despacio cada ejercicio antes de responder. Revisa tus respuestas al terminar y cuida que tu letra se entienda bien.',
    selectedCes: ['4.1', '5.1', '9.1', '9.2'],
    linkedCoreGroupId: '',
    typography: 'imprenta',
    showPointsBox: true,
    modelB: {
      enabled: true,
      seed: 202631,
      shuffleQuestions: true,
      shuffleOptions: true
    },
    duaConfig: {
      instructions: '1. **Lee** cada ejercicio con calma.\n2. **Subraya** las palabras importantes.\n3. **Responde** en el espacio indicado.\n4. **Revisa** antes de entregar.',
      supportNote: 'Puedes usar el banco de palabras y releer el texto las veces que necesites.'
    },
    exercises: [
      {
        id: 'ex_demo_1',
        type: 'reading_comp',
        block: 'Bloque A · Comprensión lectora',
        ceCode: '4.1',
        points: 2.5,
        prompt: 'Lee con atención el relato breve y contesta a las tres preguntas.',
        passage: 'Cada sábado por la mañana, Leo y su hermana Nora ayudaban a cuidar el pequeño huerto de la azotea. Aquel día descubrieron que una paloma había hecho su nido junto a la maceta de tomates. En lugar de molestarla, colocaron un cartel de cartón para avisar a los vecinos de que caminaran despacio. Tres semanas después, escucharon los primeros píos suaves entre las hojas.',
        responseStyle: 'lines',
        responseHeight: 'sm',
        answerKey: '',
        correctionGuide: 'Literal: 0,75 pts · Inferencial: 0,75 pts · Crítica: 1,00 pt.',
        dua: {
          prompt: '1. **Lee** el texto dos veces.\n2. **Responde** a cada pregunta en su línea.',
          hint: 'Busca primero quiénes aparecen en el huerto y qué pusieron para avisar.',
          showWordBank: true
        },
        subQuestions: [
          {
            id: 'rq_demo_1',
            level: 'literal',
            question: '¿Qué descubrieron Leo y Nora junto a la maceta de tomates?',
            answerKey: 'Descubrieron un nido de paloma.'
          },
          {
            id: 'rq_demo_2',
            level: 'inferencial',
            question: '¿Por qué colocaron un cartel pidiendo a los vecinos que caminaran despacio?',
            answerKey: 'Para proteger el nido y no asustar ni molestar a la paloma y a sus polluelos.'
          },
          {
            id: 'rq_demo_3',
            level: 'critica',
            question: '¿Qué te parece la idea de Leo y Nora? ¿Qué habrías hecho tú?',
            answerKey: 'Respuesta abierta coherente que valore el cuidado respetuoso de los animales.'
          }
        ]
      },
      {
        id: 'ex_demo_2',
        type: 'multiple_choice',
        block: 'Bloque B · Reflexión sobre la lengua',
        ceCode: '9.1',
        points: 2.0,
        prompt: 'Marca con una X la opción correcta en cada pregunta.',
        responseStyle: 'lines',
        responseHeight: 'sm',
        answerKey: '',
        correctionGuide: '1,00 pt cada pregunta correcta. No restan los fallos.',
        dua: {
          prompt: '1. **Lee** las tres opciones.\n2. **Rodea** o marca con una **X** la correcta.',
          hint: 'Recuerda: el adjetivo dice cómo es el sustantivo.',
          showWordBank: true
        },
        items: [
          {
            id: 'mc_demo_1',
            question: 'En «El pequeño huerto de la azotea», la palabra «pequeño» es un...',
            options: ['adjetivo calificativo.', 'verbo en pasado.', 'sustantivo propio.'],
            correctIndex: 0
          },
          {
            id: 'mc_demo_2',
            question: '¿Qué pareja de palabras son sinónimos?',
            options: ['despacio / lento', 'pequeño / enorme', 'subir / bajar'],
            correctIndex: 0
          }
        ]
      },
      {
        id: 'ex_demo_3',
        type: 'fill_blanks',
        block: 'Bloque B · Reflexión sobre la lengua',
        ceCode: '9.2',
        points: 1.5,
        prompt: 'Completa las oraciones usando las palabras con b o v adecuadas.',
        showWordBank: true,
        wordBank: ['avisar', 'buen', 'lluvia', 'verde'],
        text: 'Antes de la ___ de otoño, Nora salió a ___ a los vecinos. Llevaron un paraguas ___ y tuvieron un ___ día.',
        answers: ['lluvia', 'avisar', 'verde', 'buen'],
        responseStyle: 'lines',
        responseHeight: 'sm',
        answerKey: '',
        correctionGuide: '0,375 pts por hueco correcto (1,50 pts en total).',
        dua: {
          prompt: '1. **Mira** el banco de palabras.\n2. **Escribe** cada palabra en el hueco que tenga sentido.',
          hint: 'Tacha cada palabra del recuadro cuando la hayas usado.',
          showWordBank: true
        }
      },
      {
        id: 'ex_demo_4',
        type: 'matching',
        block: 'Bloque B · Reflexión sobre la lengua',
        ceCode: '9.1',
        points: 1.5,
        prompt: 'Relaciona cada palabra de la columna A con su clase gramatical en la columna B.',
        responseStyle: 'lines',
        responseHeight: 'sm',
        answerKey: '',
        correctionGuide: '0,50 pts por cada pareja correcta.',
        dua: {
          prompt: '1. **Lee** la columna A.\n2. **Escribe** el número correcto junto a la columna B.',
          hint: 'Un verbo indica una acción (qué hace alguien).',
          showWordBank: true
        },
        pairs: [
          { id: 'mp_demo_1', left: 'maceta', right: 'sustantivo común' },
          { id: 'mp_demo_2', left: 'ayudaban', right: 'verbo (acción)' },
          { id: 'mp_demo_3', left: 'suaves', right: 'adjetivo calificativo' }
        ]
      },
      {
        id: 'ex_demo_5',
        type: 'brief_essay',
        block: 'Bloque C · Expresión escrita',
        ceCode: '5.1',
        points: 2.5,
        prompt: 'Imagina que encuentras un nido o un animal curioso en el patio del cole. Cuenta en 4 o 5 frases qué viste, cómo te sentiste y qué hiciste para cuidarlo.',
        responseStyle: 'lines',
        responseHeight: 'md',
        answerKey: 'Se espera un breve texto narrativo con inicio, desarrollo y cierre, mayúsculas, punto final y concordancia.',
        correctionGuide: 'Coherencia e ideas (1,0 pt) · Mayúsculas y puntuación (0,75 pts) · Ortografía básica del ciclo (0,75 pts).',
        dua: {
          prompt: '1. **Escribe** 3 o 4 frases cortas.\n2. Usa estas **ideas guía**: primero vi..., después..., al final...\n3. **Revisa** mayúsculas y punto final.',
          hint: 'Inicios de frase: «Un día en el patio vi...», «Yo sentí...», «Para cuidarlo decidí...».',
          showWordBank: true
        }
      }
    ],
    // Resultados de ejemplo exclusivamente con códigos anónimos (RGPD)
    results: [
      {
        code: 'EP3-01',
        groupName: '3º EP · A',
        mode: 'by_exercise',
        exerciseScores: {
          ex_demo_1: 2.25,
          ex_demo_2: 2.0,
          ex_demo_3: 1.5,
          ex_demo_4: 1.5,
          ex_demo_5: 2.0
        },
        directScore: null,
        adaptedAccess: false,
        note: 'Excelente comprensión e inferencia.'
      },
      {
        code: 'EP3-02',
        groupName: '3º EP · A',
        mode: 'by_exercise',
        exerciseScores: {
          ex_demo_1: 2.0,
          ex_demo_2: 1.0,
          ex_demo_3: 1.0,
          ex_demo_4: 1.0,
          ex_demo_5: 1.5
        },
        directScore: null,
        adaptedAccess: true,
        note: 'Versión con banco de palabras y lectura guiada.'
      },
      {
        code: 'EP3-03',
        groupName: '3º EP · A',
        mode: 'by_exercise',
        exerciseScores: {
          ex_demo_1: 1.25,
          ex_demo_2: 1.0,
          ex_demo_3: 0.5,
          ex_demo_4: 0.5,
          ex_demo_5: 1.0
        },
        directScore: null,
        adaptedAccess: false,
        note: 'Reforzar ortografía b/v y clases de palabras.'
      },
      {
        code: 'EP3-04',
        groupName: '3º EP · A',
        mode: 'by_exercise',
        exerciseScores: {},
        directScore: null,
        adaptedAccess: false,
        note: 'Pendiente de realización.'
      }
    ],
    createdAt: nowIso,
    updatedAt: null // null en demo para no sobrescribir Firestore al abrir en un equipo nuevo
  };
}
