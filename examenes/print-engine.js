// =====================================================================
// SuiteDocente · Exámenes · Motor de variantes (A/B/DUA) e impresión A4
// - Barajado reproducible mediante PRNG mulberry32 (sin perder respuestas)
// - Versión adaptada DUA editable sin dependencias externas
// - Salidas A4 B/N estrictamente separadas (Alumno vs Clave vs Specs)
// =====================================================================

import {
  EXERCISE_TYPES,
  RESPONSE_HEIGHTS,
  getCeLabel,
  getCycleForGrade
} from './curriculum.js';

export function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Escapa HTML y convierte únicamente **texto** en <strong>texto</strong>
 * para destacar palabras clave de forma segura (sin XSS).
 */
export function formatRichPlain(val) {
  const escaped = escapeHtml(val);
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

export function formatPtsEs(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return '0,00';
  return n.toFixed(2).replace('.', ',');
}

export function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

export function getExamTotalCents(exam) {
  const list = Array.isArray(exam?.exercises) ? exam.exercises : [];
  return list.reduce((acc, ex) => acc + Math.round((Number(ex.points) || 0) * 100), 0);
}

export function getExamTotalPoints(exam) {
  return round2(getExamTotalCents(exam) / 100);
}

// PRNG determinista mulberry32
export function mulberry32(seed) {
  let a = (Number(seed) || 123456) >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle(arr, seed) {
  const out = Array.isArray(arr) ? arr.slice() : [];
  if (out.length <= 1) return out;
  const rng = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function hashStringSeed(str, baseSeed) {
  let h = (Number(baseSeed) || 1) >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  }
  return h || 1;
}

function ensureNonIdentityShuffle(items, seed) {
  if (items.length <= 1) return items.slice();
  let shuffled = seededShuffle(items, seed);
  const same = shuffled.every((x, i) => x === items[i]);
  if (same) {
    shuffled = items.slice(1).concat(items[0]);
  }
  return shuffled;
}

function prepareExercisePresentation(ex, variantKey, seed) {
  const clone = JSON.parse(JSON.stringify(ex));
  const isModelB = variantKey === 'modelB';
  const baseSeed = isModelB ? (seed + 7919) : (seed + 101);

  if (clone.type === 'multiple_choice' && Array.isArray(clone.items)) {
    clone.items = clone.items.map((item, idx) => {
      const opts = Array.isArray(item.options) ? item.options.slice() : [];
      const indexed = opts.map((text, oi) => ({ text, originalIndex: oi }));
      const correctOrig = Math.max(0, Math.min(indexed.length - 1, Number(item.correctIndex) || 0));
      const arranged = isModelB && clone._shuffleOptions
        ? ensureNonIdentityShuffle(indexed, hashStringSeed(`${clone.id}_${idx}`, baseSeed))
        : indexed;
      const newCorrectIdx = Math.max(0, arranged.findIndex((o) => o.originalIndex === correctOrig));
      return {
        ...item,
        options: arranged.map((o) => o.text),
        correctIndex: newCorrectIdx
      };
    });
  }

  if (clone.type === 'matching' && Array.isArray(clone.pairs)) {
    const rights = clone.pairs.map((p, i) => ({
      text: p.right,
      pairIndex: i + 1 // número correcto de la columna A (1-indexed)
    }));
    clone.displayRight = ensureNonIdentityShuffle(rights, hashStringSeed(`${clone.id}_match`, baseSeed));
  }

  if (clone.type === 'sequence' && Array.isArray(clone.items)) {
    const sorted = clone.items.slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    const indexed = sorted.map((it, idx) => ({ ...it, correctPos: idx + 1 }));
    clone.displayItems = ensureNonIdentityShuffle(indexed, hashStringSeed(`${clone.id}_seq`, baseSeed));
    clone.correctOrder = sorted;
  }

  if (clone.type === 'fill_blanks' && Array.isArray(clone.wordBank)) {
    clone.displayWordBank = clone.wordBank.length > 1
      ? seededShuffle(clone.wordBank, hashStringSeed(`${clone.id}_wb`, baseSeed))
      : clone.wordBank.slice();
  }

  return clone;
}

/**
 * Construye la secuencia ordenada de ejercicios para Modelo A o Modelo B
 * preservando la coherencia de bloques, numeración y claves de respuesta.
 */
export function buildVariantExercises(exam, variant = 'modelA') {
  const exercises = Array.isArray(exam?.exercises) ? exam.exercises : [];
  const seed = Number(exam?.modelB?.seed) || 202631;
  const isModelB = variant === 'modelB';
  const shuffleQuestions = isModelB && Boolean(exam?.modelB?.shuffleQuestions !== false);
  const shuffleOptions = isModelB && Boolean(exam?.modelB?.shuffleOptions !== false);

  // Agrupar preservando el orden de aparición de cada bloque
  const blockOrder = [];
  const blockMap = new Map();
  exercises.forEach((ex, origIdx) => {
    const bName = String(ex.block || 'Bloque único').trim() || 'Bloque único';
    if (!blockMap.has(bName)) {
      blockOrder.push(bName);
      blockMap.set(bName, []);
    }
    blockMap.get(bName).push({ ex, origIdx });
  });

  const ordered = [];
  blockOrder.forEach((bName) => {
    const group = blockMap.get(bName);
    const arranged = shuffleQuestions && group.length > 1
      ? ensureNonIdentityShuffle(group, hashStringSeed(bName, seed))
      : group;
    arranged.forEach(({ ex, origIdx }) => {
      const prepared = prepareExercisePresentation(
        { ...ex, _shuffleOptions: shuffleOptions },
        variant,
        seed
      );
      delete prepared._shuffleOptions;
      ordered.push({
        ...prepared,
        displayNumber: ordered.length + 1,
        originalNumber: origIdx + 1
      });
    });
  });

  return ordered;
}

export function buildModelB(exam) {
  return {
    seed: Number(exam?.modelB?.seed) || 202631,
    exercises: buildVariantExercises(exam, 'modelB')
  };
}

// =====================================================================
// Generación offline y editable de borrador DUA (sin términos clínicos)
// =====================================================================
const ACTION_VERBS_RE = /^(Lee|Escribe|Completa|Marca|Rodea|Une|Relaciona|Ordena|Responde|Contesta|Explica|Indica|Subraya|Señala|Dibuja|Imagina|Observa|Calcula|Elige|Escoge)\b/i;

function simplifyPromptToDuaSteps(prompt) {
  const clean = String(prompt || '').trim();
  if (!clean) return '1. **Lee** con calma.\n2. **Responde** en el espacio indicado.';
  const parts = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.map((sent, i) => {
    const highlighted = sent.replace(ACTION_VERBS_RE, (m) => `**${m}**`);
    return `${i + 1}. ${highlighted}`;
  }).join('\n');
}

function defaultHintForType(ex) {
  switch (ex.type) {
    case 'multiple_choice':
      return 'Descarta primero las opciones que no encajen y elige solo una.';
    case 'true_false':
      return 'Si dudas, comprueba qué palabra hace que la frase sea falsa.';
    case 'fill_blanks':
      return 'Tacha cada palabra del banco de palabras cuando la escribas.';
    case 'matching':
      return 'Empieza por las parejas que tengas más claras.';
    case 'sequence':
      return 'Busca primero qué ocurre al principio y qué ocurre al final.';
    case 'reading_comp':
      return 'Subraya en el texto las palabras clave de cada pregunta.';
    case 'brief_essay':
      return 'Organiza tu texto en 3 pasos: principio, idea principal y cierre.';
    default:
      return 'Usa una frase clara y revisa tu respuesta al terminar.';
  }
}

export function generateDuaDraftFromExam(exam) {
  const copy = JSON.parse(JSON.stringify(exam));
  if (!copy.duaConfig) {
    copy.duaConfig = { instructions: '', supportNote: '' };
  }
  copy.duaConfig.instructions =
    '1. **Lee** cada ejercicio despacio.\n2. **Fíjate** en las palabras en negrita.\n3. **Responde** paso a paso.\n4. **Revisa** tus respuestas antes de entregar.';
  copy.duaConfig.supportNote =
    'Apoyos de acceso: pasos numerados, banco de palabras en huecos y espacio amplio para responder.';

  copy.exercises = (Array.isArray(copy.exercises) ? copy.exercises : []).map((ex) => {
    const nextDua = {
      prompt: simplifyPromptToDuaSteps(ex.prompt),
      hint: (ex.dua && ex.dua.hint) ? ex.dua.hint : defaultHintForType(ex),
      showWordBank: true
    };
    if (ex.type === 'fill_blanks') {
      ex.showWordBank = true;
      if ((!Array.isArray(ex.wordBank) || !ex.wordBank.length) && Array.isArray(ex.answers) && ex.answers.length) {
        ex.wordBank = ex.answers.slice();
      }
    }
    return { ...ex, dua: nextDua };
  });

  return copy;
}

// =====================================================================
// Renderizado de espacios de respuesta en blanco y negro real
// =====================================================================
export function renderAnswerSpaceHtml(style = 'lines', height = 'md', isDua = false) {
  const hMeta = RESPONSE_HEIGHTS.find((h) => h.id === height) || RESPONSE_HEIGHTS[1];
  const scale = isDua ? 1.25 : 1;

  if (style === 'box') {
    const mm = Math.round(hMeta.mm * scale);
    return `<div class="ex-space-box" style="height:${mm}mm;"></div>`;
  }
  if (style === 'grid') {
    const mm = Math.round(hMeta.mm * scale);
    return `<div class="ex-space-grid" style="height:${mm}mm;"></div>`;
  }
  if (style === 'double_rule') {
    const count = Math.max(2, isDua ? hMeta.rows + 1 : hMeta.rows);
    return `<div class="ex-space-double-wrap">${'<div class="ex-space-double-rule"></div>'.repeat(count)}</div>`;
  }
  // Renglón simple por defecto
  const count = Math.max(2, isDua ? hMeta.rows + 1 : hMeta.rows);
  return `<div class="ex-space-lines">${`<div class="ex-space-line${isDua ? ' ex-space-line--dua' : ''}"></div>`.repeat(count)}</div>`;
}

// =====================================================================
// Renderizado de ejercicios para cuadernillo del alumnado
// =====================================================================
const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];

function renderStudentExerciseBody(ex, isDua) {
  const style = ex.responseStyle || 'lines';
  const height = ex.responseHeight || 'md';

  switch (ex.type) {
    case 'multiple_choice': {
      const items = Array.isArray(ex.items) ? ex.items : [];
      return `
        <div class="ex-mc-list">
          ${items.map((it, i) => `
            <div class="ex-mc-item">
              <div class="ex-mc-q">${i + 1}. ${formatRichPlain(it.question)}</div>
              <ul class="ex-mc-opts">
                ${(Array.isArray(it.options) ? it.options : []).map((opt, oi) => `
                  <li><span class="ex-checkbox"></span> <strong>${LETTERS[oi] || oi + 1})</strong> ${escapeHtml(opt)}</li>
                `).join('')}
              </ul>
            </div>
          `).join('')}
        </div>
      `;
    }
    case 'true_false': {
      const items = Array.isArray(ex.items) ? ex.items : [];
      const reqJust = ex.requireJustification !== false;
      return `
        <div class="ex-tf-list">
          ${items.map((it, i) => `
            <div class="ex-tf-row">
              <div class="ex-tf-top">
                <span class="ex-tf-stmt">${i + 1}. ${formatRichPlain(it.statement)}</span>
                <span class="ex-tf-boxes">
                  <span><span class="ex-checkbox"></span> V</span>
                  <span><span class="ex-checkbox"></span> F</span>
                </span>
              </div>
              ${reqJust ? `<div class="ex-tf-just">Si es F, justifica: <span class="ex-inline-line"></span></div>` : ''}
            </div>
          `).join('')}
        </div>
      `;
    }
    case 'fill_blanks': {
      const showBank = isDua
        ? (ex.dua?.showWordBank !== false && Array.isArray(ex.displayWordBank || ex.wordBank) && (ex.displayWordBank || ex.wordBank).length > 0)
        : (ex.showWordBank !== false && Array.isArray(ex.displayWordBank || ex.wordBank) && (ex.displayWordBank || ex.wordBank).length > 0);
      const bank = (ex.displayWordBank || ex.wordBank || []).filter(Boolean);
      const textHtml = escapeHtml(ex.text || '').replace(/_{2,}/g, '<span class="ex-blank"></span>').replace(/\n/g, '<br>');
      return `
        ${showBank ? `<div class="ex-word-bank"><strong>Banco de palabras:</strong> ${bank.map((w) => `<span class="ex-wb-chip">${escapeHtml(w)}</span>`).join('')}</div>` : ''}
        <div class="ex-fill-text">${textHtml}</div>
      `;
    }
    case 'matching': {
      const pairs = Array.isArray(ex.pairs) ? ex.pairs : [];
      const rightList = Array.isArray(ex.displayRight)
        ? ex.displayRight
        : pairs.map((p, i) => ({ text: p.right, pairIndex: i + 1 }));
      return `
        <div class="ex-match-grid">
          <div class="ex-match-col">
            <div class="ex-match-head">Columna A</div>
            ${pairs.map((p, i) => `
              <div class="ex-match-row"><strong>${i + 1}.</strong> <span>${escapeHtml(p.left)}</span></div>
            `).join('')}
          </div>
          <div class="ex-match-col">
            <div class="ex-match-head">Columna B (escribe el n.º)</div>
            ${rightList.map((r) => `
              <div class="ex-match-row"><span class="ex-num-box"></span> <span>${escapeHtml(r.text)}</span></div>
            `).join('')}
          </div>
        </div>
      `;
    }
    case 'sequence': {
      const list = Array.isArray(ex.displayItems) ? ex.displayItems : (Array.isArray(ex.items) ? ex.items : []);
      return `
        <div class="ex-seq-list">
          ${list.map((it) => `
            <div class="ex-seq-row"><span class="ex-num-box"></span> <span>${escapeHtml(it.text)}</span></div>
          `).join('')}
        </div>
      `;
    }
    case 'reading_comp': {
      const subQs = Array.isArray(ex.subQuestions) ? ex.subQuestions : [];
      return `
        <div class="ex-passage-box">${escapeHtml(ex.passage || '').replace(/\n/g, '<br>')}</div>
        <div class="ex-subq-list">
          ${subQs.map((sq, i) => `
            <div class="ex-subq-item">
              <div class="ex-subq-q">${ex.displayNumber}.${i + 1}. ${formatRichPlain(sq.question)}</div>
              ${renderAnswerSpaceHtml(style, height, isDua)}
            </div>
          `).join('')}
        </div>
      `;
    }
    case 'short_answer':
    case 'brief_essay':
    default:
      return renderAnswerSpaceHtml(style, height, isDua);
  }
}

function renderStudentSheet(exam, { variant = 'modelA', typography = 'imprenta', showPointsBox = true } = {}) {
  const isModelB = variant === 'modelB';
  const isDua = variant === 'dua';
  const exercises = buildVariantExercises(exam, isModelB ? 'modelB' : 'modelA');
  const fontClass = isDua || typography === 'dua'
    ? 'ex-font-dua-large'
    : typography === 'sans'
      ? 'ex-font-sans'
      : 'ex-font-imprenta';
  const subjectLabel = exam.subject === 'Otra' ? (exam.customSubject || 'Otra área') : exam.subject;
  const instructionsText = isDua && exam.duaConfig?.instructions
    ? exam.duaConfig.instructions
    : (exam.instructions || 'Lee despacio cada ejercicio antes de responder.');
  const totalPts = getExamTotalPoints(exam);

  let currentBlock = null;
  const bodyHtml = exercises.map((ex) => {
    const bName = String(ex.block || 'Bloque único').trim() || 'Bloque único';
    let blockHeader = '';
    if (bName !== currentBlock) {
      currentBlock = bName;
      blockHeader = `<div class="ex-block-title">${escapeHtml(bName)}</div>`;
    }
    const promptText = isDua && ex.dua?.prompt ? ex.dua.prompt : ex.prompt;
    const hintHtml = isDua && ex.dua?.hint
      ? `<div class="ex-dua-hint"><strong>Pista:</strong> ${escapeHtml(ex.dua.hint)}</div>`
      : '';
    return `
      ${blockHeader}
      <article class="ex-card-print">
        <div class="ex-card-head">
          <div class="ex-card-prompt">
            <span class="ex-num-pill">${ex.displayNumber}</span>
            <span>${formatRichPlain(promptText)}</span>
          </div>
          <div class="ex-card-pts">
            ${showPointsBox ? `<span class="ex-pts-box">___ / ${formatPtsEs(ex.points)}</span>` : `<span>${formatPtsEs(ex.points)} pts</span>`}
          </div>
        </div>
        ${hintHtml}
        <div class="ex-card-body">
          ${renderStudentExerciseBody(ex, isDua)}
        </div>
      </article>
    `;
  }).join('');

  const variantBadge = isModelB
    ? '<span class="ex-model-badge">MODELO B</span>'
    : isDua
      ? '<span class="ex-model-badge ex-model-badge--soft">VERSIÓN LECTURA FACILITADA</span>'
      : '<span class="ex-model-badge">MODELO A</span>';

  return `
    <div class="ex-paper ${fontClass} ${isDua ? 'ex-paper--dua' : ''}">
      <header class="ex-paper-head">
        <div class="ex-paper-top">
          <span class="ex-paper-kicker">${escapeHtml(subjectLabel)} · ${escapeHtml(exam.course || '')} · ${escapeHtml(exam.term || 'T1')} · ${Number(exam.duration) || 45} min</span>
          ${variantBadge}
        </div>
        <h1 class="ex-paper-title">${escapeHtml(exam.title || 'Prueba escrita')}</h1>
        <div class="ex-student-fields">
          <div class="ex-field ex-field--wide"><strong>Nombre / Código:</strong> <span class="ex-field-line"></span></div>
          <div class="ex-field"><strong>Curso / Grupo:</strong> <span class="ex-field-line"></span></div>
          <div class="ex-field"><strong>Fecha:</strong> <span class="ex-field-line"></span></div>
          <div class="ex-field ex-field--score"><strong>Nota:</strong> _____ / ${formatPtsEs(totalPts)}</div>
        </div>
      </header>

      <div class="ex-instructions-box">
        <strong>Instrucciones:</strong><br>
        ${formatRichPlain(instructionsText)}
        ${isDua && exam.duaConfig?.supportNote ? `<div class="ex-support-note">${escapeHtml(exam.duaConfig.supportNote)}</div>` : ''}
      </div>

      ${bodyHtml}

      <footer class="ex-paper-footer">
        <span>${escapeHtml(exam.title || 'Prueba escrita')} · ${escapeHtml(exam.course || '')} (${isModelB ? 'Modelo B' : isDua ? 'Lectura facilitada' : 'Modelo A'})</span>
        <span>Revisa tus respuestas antes de entregar</span>
      </footer>
    </div>
  `;
}

// =====================================================================
// Renderizado del Solucionario / Clave docente (independiente)
// =====================================================================
function renderKeyExerciseDetail(ex) {
  switch (ex.type) {
    case 'multiple_choice': {
      const items = Array.isArray(ex.items) ? ex.items : [];
      return `<ul class="ex-key-list">${items.map((it, i) => {
        const ci = Math.max(0, Number(it.correctIndex) || 0);
        const optText = (Array.isArray(it.options) && it.options[ci]) || '—';
        return `<li><strong>${i + 1}.</strong> Respuesta correcta: <strong>${LETTERS[ci] || ci + 1}) ${escapeHtml(optText)}</strong></li>`;
      }).join('')}</ul>`;
    }
    case 'true_false': {
      const items = Array.isArray(ex.items) ? ex.items : [];
      return `<ul class="ex-key-list">${items.map((it, i) => `
        <li><strong>${i + 1}. ${it.isTrue ? 'VERDADERO (V)' : 'FALSO (F)'}</strong>${!it.isTrue && it.justification ? ` — <em>Justificación:</em> ${escapeHtml(it.justification)}` : ''}</li>
      `).join('')}</ul>`;
    }
    case 'fill_blanks': {
      const answers = Array.isArray(ex.answers) ? ex.answers : [];
      return `<div class="ex-key-line"><strong>Huecos en orden:</strong> ${answers.length ? answers.map((a, i) => `${i + 1}) <strong>${escapeHtml(a)}</strong>`).join(' · ') : 'Revisar manualmente.'}</div>`;
    }
    case 'matching': {
      const pairs = Array.isArray(ex.pairs) ? ex.pairs : [];
      const rightList = Array.isArray(ex.displayRight)
        ? ex.displayRight
        : pairs.map((p, i) => ({ text: p.right, pairIndex: i + 1 }));
      return `<ul class="ex-key-list">${rightList.map((r) => `
        <li><strong>${r.pairIndex}</strong> → ${escapeHtml(r.text)} <em>(con: ${escapeHtml((pairs[r.pairIndex - 1] && pairs[r.pairIndex - 1].left) || '')})</em></li>
      `).join('')}</ul>`;
    }
    case 'sequence': {
      const correct = Array.isArray(ex.correctOrder)
        ? ex.correctOrder
        : (Array.isArray(ex.items) ? ex.items.slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)) : []);
      return `<ol class="ex-key-list ex-key-ol">${correct.map((it) => `<li>${escapeHtml(it.text)}</li>`).join('')}</ol>`;
    }
    case 'reading_comp': {
      const subQs = Array.isArray(ex.subQuestions) ? ex.subQuestions : [];
      return `<ul class="ex-key-list">${subQs.map((sq, i) => `
        <li><strong>${ex.displayNumber}.${i + 1} (${escapeHtml(sq.level || 'literal')}):</strong> ${escapeHtml(sq.answerKey || 'Respuesta abierta razonada.')}</li>
      `).join('')}</ul>`;
    }
    default:
      return `<div class="ex-key-line"><strong>Respuesta modelo:</strong> ${escapeHtml(ex.answerKey || 'Respuesta abierta acorde al criterio indicado.')}</div>`;
  }
}

function renderKeySection(exam, variantKey, titleLabel) {
  const exercises = buildVariantExercises(exam, variantKey);
  const totalPts = getExamTotalPoints(exam);
  return `
    <section class="ex-key-section">
      <div class="ex-key-section-head">
        <h2>${escapeHtml(titleLabel)}</h2>
        <span>Total: ${formatPtsEs(totalPts)} pts</span>
      </div>
      ${exercises.map((ex) => `
        <div class="ex-card-print ex-key-card">
          <div class="ex-card-head">
            <div class="ex-card-prompt">
              <span class="ex-num-pill">${ex.displayNumber}</span>
              <strong>${escapeHtml((EXERCISE_TYPES[ex.type] && EXERCISE_TYPES[ex.type].shortLabel) || ex.type)}</strong>
              ${ex.ceCode ? `<span class="ex-ce-pill">CE ${escapeHtml(ex.ceCode)}</span>` : ''}
              ${variantKey === 'modelB' ? `<span class="ex-orig-ref">(Ej. ${ex.originalNumber} en Modelo A)</span>` : ''}
            </div>
            <div class="ex-card-pts"><strong>${formatPtsEs(ex.points)} pts</strong></div>
          </div>
          ${renderKeyExerciseDetail(ex)}
          ${ex.correctionGuide ? `<div class="ex-key-guide"><strong>Criterios de corrección parcial:</strong> ${escapeHtml(ex.correctionGuide)}</div>` : ''}
        </div>
      `).join('')}
    </section>
  `;
}

function renderTeacherKeySheet(exam, keyScope = 'both') {
  const subjectLabel = exam.subject === 'Otra' ? (exam.customSubject || 'Otra área') : exam.subject;
  const sections = [];
  if (keyScope === 'modelA' || keyScope === 'both') {
    sections.push(renderKeySection(exam, 'modelA', 'Clave de respuestas · Modelo A'));
  }
  if (keyScope === 'modelB' || keyScope === 'both') {
    sections.push(renderKeySection(exam, 'modelB', 'Clave de respuestas · Modelo B (reordenado)'));
  }

  return `
    <div class="ex-paper ex-font-sans ex-paper--key">
      <header class="ex-paper-head">
        <div class="ex-paper-top">
          <span class="ex-paper-kicker">SOLUCIONARIO DOCENTE · USO EXCLUSIVO DEL PROFESORADO</span>
          <span class="ex-model-badge">CLAVE</span>
        </div>
        <h1 class="ex-paper-title">${escapeHtml(exam.title || 'Prueba escrita')}</h1>
        <div class="ex-key-meta">
          <span><strong>Curso:</strong> ${escapeHtml(exam.course || '')}</span>
          <span><strong>Área:</strong> ${escapeHtml(subjectLabel)}</span>
          <span><strong>Trimestre:</strong> ${escapeHtml(exam.term || 'T1')}</span>
          <span><strong>Semilla Modelo B:</strong> ${Number(exam?.modelB?.seed) || 202631}</span>
        </div>
      </header>

      ${sections.join('<div class="ex-page-break"></div>')}

      <footer class="ex-paper-footer">
        <span>Solucionario · ${escapeHtml(exam.title || '')}</span>
        <span>No repartir con el cuadernillo del alumnado</span>
      </footer>
    </div>
  `;
}

// =====================================================================
// Renderizado de la Tabla de Especificaciones (referentes CE limpios)
// =====================================================================
function renderSpecsSheet(exam) {
  const subjectLabel = exam.subject === 'Otra' ? (exam.customSubject || 'Otra área') : exam.subject;
  const cycle = getCycleForGrade(exam.course);
  const exercises = Array.isArray(exam.exercises) ? exam.exercises : [];
  const totalPts = getExamTotalPoints(exam);

  // Agrupación por CE
  const byCe = new Map();
  exercises.forEach((ex, i) => {
    const code = ex.ceCode || 'Sin CE';
    if (!byCe.has(code)) {
      byCe.set(code, { code, count: 0, points: 0, nums: [] });
    }
    const row = byCe.get(code);
    row.count += 1;
    row.points = round2(row.points + (Number(ex.points) || 0));
    row.nums.push(i + 1);
  });

  const rowsHtml = exercises.map((ex, i) => {
    const tMeta = EXERCISE_TYPES[ex.type] || { shortLabel: ex.type };
    const pct = totalPts > 0 ? Math.round(((Number(ex.points) || 0) / totalPts) * 100) : 0;
    const ceDesc = ex.ceCode ? getCeLabel(exam.subject, exam.course, ex.ceCode) : '';
    return `
      <tr>
        <td class="ex-td-num">${i + 1}</td>
        <td>${escapeHtml(ex.block || 'Bloque único')}</td>
        <td>
          <strong>${escapeHtml((ex.prompt || '').slice(0, 95))}${(ex.prompt || '').length > 95 ? '…' : ''}</strong>
          ${ceDesc ? `<div class="ex-ce-desc">${escapeHtml(ceDesc)}</div>` : ''}
        </td>
        <td class="ex-td-ce">${ex.ceCode ? `<span class="ex-ce-pill">CE ${escapeHtml(ex.ceCode)}</span>` : '—'}</td>
        <td>${escapeHtml(tMeta.shortLabel)}</td>
        <td class="ex-td-pts">${formatPtsEs(ex.points)}</td>
        <td class="ex-td-pts">${pct}%</td>
      </tr>
    `;
  }).join('');

  const ceRowsHtml = Array.from(byCe.values()).map((r) => {
    const pct = totalPts > 0 ? Math.round((r.points / totalPts) * 100) : 0;
    const ceDesc = r.code !== 'Sin CE' ? getCeLabel(exam.subject, exam.course, r.code) : 'Sin referente asignado';
    return `
      <tr>
        <td class="ex-td-ce">${r.code !== 'Sin CE' ? `<span class="ex-ce-pill">CE ${escapeHtml(r.code)}</span>` : 'Sin CE'}</td>
        <td>${escapeHtml(ceDesc || r.code)}</td>
        <td class="ex-td-num">${r.nums.join(', ')}</td>
        <td class="ex-td-pts">${formatPtsEs(r.points)}</td>
        <td class="ex-td-pts">${pct}%</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="ex-paper ex-font-sans">
      <header class="ex-paper-head">
        <div class="ex-paper-top">
          <span class="ex-paper-kicker">Decreto 61/2022 · ${escapeHtml(cycle)} · ${escapeHtml(subjectLabel)}</span>
          <span class="ex-model-badge ex-model-badge--soft">ESPECIFICACIONES</span>
        </div>
        <h1 class="ex-paper-title">Tabla de especificaciones · ${escapeHtml(exam.title || 'Prueba escrita')}</h1>
        <div class="ex-key-meta">
          <span><strong>Curso:</strong> ${escapeHtml(exam.course || '')}</span>
          <span><strong>Trimestre:</strong> ${escapeHtml(exam.term || 'T1')}</span>
          <span><strong>Duración:</strong> ${Number(exam.duration) || 45} min</span>
          <span><strong>Puntuación total:</strong> ${formatPtsEs(totalPts)} / 10,00 pts</span>
        </div>
      </header>

      <h2 class="ex-specs-sub">1. Detalle por ejercicio</h2>
      <table class="ex-specs-table">
        <thead>
          <tr>
            <th style="width:32px;">#</th>
            <th style="width:120px;">Bloque</th>
            <th>Ejercicio</th>
            <th style="width:76px;">CE</th>
            <th style="width:82px;">Tipo</th>
            <th style="width:62px;">Puntos</th>
            <th style="width:52px;">Peso</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="5" style="text-align:right; font-weight:700;">Total de la prueba</td>
            <td class="ex-td-pts" style="font-weight:800;">${formatPtsEs(totalPts)}</td>
            <td class="ex-td-pts" style="font-weight:800;">${totalPts > 0 ? '100%' : '0%'}</td>
          </tr>
        </tfoot>
      </table>

      <h2 class="ex-specs-sub">2. Resumen por referente curricular (CE)</h2>
      <table class="ex-specs-table">
        <thead>
          <tr>
            <th style="width:78px;">Referente</th>
            <th>Descripción breve (Decreto 61/2022)</th>
            <th style="width:92px;">Ejercicios</th>
            <th style="width:68px;">Puntos</th>
            <th style="width:58px;">Peso</th>
          </tr>
        </thead>
        <tbody>
          ${ceRowsHtml}
        </tbody>
      </table>

      <footer class="ex-paper-footer">
        <span>Tabla de especificaciones · ${escapeHtml(exam.course || '')} · ${escapeHtml(subjectLabel)}</span>
        <span>${formatPtsEs(totalPts)} / 10,00 pts</span>
      </footer>
    </div>
  `;
}

export function buildPrintableExamHtml(exam, options = {}) {
  if (!exam) return '';
  const view = options.view || 'modelA';
  const typography = options.typography || exam.typography || 'imprenta';
  const showPointsBox = options.showPointsBox !== undefined ? options.showPointsBox : (exam.showPointsBox !== false);
  const keyScope = options.keyScope || 'both';

  if (view === 'key') return renderTeacherKeySheet(exam, keyScope);
  if (view === 'specs') return renderSpecsSheet(exam);
  if (view === 'modelB') return renderStudentSheet(exam, { variant: 'modelB', typography, showPointsBox });
  if (view === 'dua') return renderStudentSheet(exam, { variant: 'dua', typography: 'dua', showPointsBox });
  return renderStudentSheet(exam, { variant: 'modelA', typography, showPointsBox });
}
