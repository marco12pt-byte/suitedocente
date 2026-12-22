// =====================================================================
// SuiteDocente · Renderizador compartido de matriz clásica de rúbricas
// Inspirado en la tabla compacta, escaneable y B/N imprimible de Cuadernos.
// Sin dependencias externas ni alteración de IDs, pesos o fórmulas.
// =====================================================================

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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
    return `<span class="sd-rm-ce-detail">${esc(trimmed)}</span>`;
  }
  const codesHtml = codes.map((code) => `<span class="sd-rm-ce-code">${esc(code)}</span>`).join('');
  const rest = parts.slice(idx).join(' · ');
  return rest
    ? `${codesHtml}<span class="sd-rm-ce-sep" aria-hidden="true">·</span><span class="sd-rm-ce-detail">${esc(rest)}</span>`
    : codesHtml;
}

/**
 * Formatea la equivalencia numérica (sobre 10) de un nivel según la escala.
 * Coincide exactamente con la fórmula lineal (levelVal / numLevels) * 10 usada
 * en Dictados, Expresión, Lectura y Proyectos.
 */
export function formatLevelPoints(levelVal, numLevels) {
  const n = Math.max(1, Number(numLevels) || 5);
  const raw = (Number(levelVal) / n) * 10;
  const rounded = Math.round(raw * 10) / 10;
  const txt = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(1).replace('.', ',');
  return `${txt} ${rounded === 1 ? 'pt' : 'pts'}`;
}

/**
 * Devuelve la clase visual de nivel seleccionado (sd-rm-sel-1..5)
 * manteniendo la paridad semántica de Cuadernos (4 niveles mapea N4 -> verde).
 */
export function getMatrixSelectedClass(levelVal, numLevels) {
  const n = Math.max(1, Number(numLevels) || 5);
  const v = Math.min(n, Math.max(1, Number(levelVal) || 1));
  if (n === 4 && v === 4) return 'sd-rm-sel-5';
  if (n <= 5) return `sd-rm-sel-${v}`;
  const ratio = (v - 1) / (n - 1);
  if (ratio <= 0.15) return 'sd-rm-sel-1';
  if (ratio <= 0.38) return 'sd-rm-sel-2';
  if (ratio <= 0.62) return 'sd-rm-sel-3';
  if (ratio <= 0.85) return 'sd-rm-sel-4';
  return 'sd-rm-sel-5';
}

/**
 * Renderiza la tabla-matriz interactiva de evaluación (solo lectura de rúbrica).
 */
export function renderRubricMatrixTable({
  rubric,
  scores = {},
  getCellAttrs,
  showPartialScore = false,
  totalWeight = 100,
  headerNote = '',
  caption = ''
}) {
  if (!rubric || !Array.isArray(rubric.criteria) || !rubric.criteria.length) {
    return '<div class="sd-rm-card"><div class="sd-rm-note">Sin criterios definidos en esta rúbrica.</div></div>';
  }
  const labels = Array.isArray(rubric.levelLabels) && rubric.levelLabels.length
    ? rubric.levelLabels
    : ['Nivel 1', 'Nivel 2', 'Nivel 3', 'Nivel 4', 'Nivel 5'];
  const numLevels = labels.length;
  const weightBase = totalWeight > 0
    ? totalWeight
    : rubric.criteria.reduce((s, c) => s + (Number(c.weight) || 0), 0) || 100;

  const isUnevaluated = !rubric.criteria.some((c) => Number(scores && scores[c.id]) > 0);
  const tableCls = `sd-rm-table sd-rm-levels-${Math.min(7, Math.max(3, numLevels))}${isUnevaluated ? ' sd-rm-unevaluated' : ''}`;

  const theadHtml = `
    <thead>
      <tr>
        <th class="sd-rm-col-crit">Criterio · CE / Referente · Peso</th>
        ${labels.map((lbl, idx) => {
          const lvl = idx + 1;
          return `<th class="sd-rm-col-lvl">N${lvl} · ${esc(lbl || `Nivel ${lvl}`)}<span class="sd-rm-pts">${esc(formatLevelPoints(lvl, numLevels))}</span></th>`;
        }).join('')}
      </tr>
    </thead>
  `;

  const tbodyHtml = rubric.criteria.map((crit, cIdx) => {
    const selected = Number(scores && scores[crit.id]) || 0;
    const critWeight = Number(crit.weight) || 0;
    const maxPartial = (critWeight / weightBase) * 10;
    const partialGrade = selected > 0 ? (selected / numLevels) * maxPartial : 0;
    const ceText = crit.curriculumRef || '';

    const cellsHtml = labels.map((lbl, lIdx) => {
      const lvl = lIdx + 1;
      const isSel = selected === lvl;
      const selCls = isSel ? ` ${getMatrixSelectedClass(lvl, numLevels)}` : '';
      const attrs = typeof getCellAttrs === 'function' ? getCellAttrs(crit, lvl, lIdx) : '';
      const desc = (Array.isArray(crit.levels) && crit.levels[lIdx]) || '';
      return `
        <td class="sd-rm-cell${selCls}">
          <button type="button" class="sd-rm-btn" aria-pressed="${isSel ? 'true' : 'false'}" ${attrs}>
            <span class="sd-rm-print-tag" aria-hidden="true">✓</span>
            <span class="sd-rm-print-unmarked" aria-hidden="true">☐</span>
            <span class="sd-rm-check" aria-hidden="true">✓</span>
            <div class="sd-rm-desc">${esc(desc)}</div>
          </button>
        </td>
      `;
    }).join('');

    const partialHtml = showPartialScore
      ? `<span class="sd-rm-pill-score${selected > 0 ? ' is-scored' : ''}">${selected > 0 ? `${partialGrade.toFixed(2).replace('.', ',')}/${maxPartial.toFixed(1).replace('.', ',')}` : `—/${maxPartial.toFixed(1).replace('.', ',')}`}</span>`
      : (selected > 0 ? `<span class="sd-rm-pill-score is-scored">N${selected}</span>` : '');

    return `
      <tr>
        <td class="sd-rm-crit">
          <div class="sd-rm-crit-title">C${cIdx + 1}. ${esc(crit.name)}</div>
          ${ceText ? `<div class="sd-rm-crit-ref">${formatCriterionRefHtml(ceText)}</div>` : ''}
          <div class="sd-rm-badges">
            <span class="sd-rm-pill-wt">${critWeight}%</span>
            ${partialHtml}
          </div>
        </td>
        ${cellsHtml}
      </tr>
    `;
  }).join('');

  return `
    <div class="sd-rm-card">
      <div class="sd-rm-wrap">
        <table class="${tableCls}">
          ${caption ? `<caption class="sr-only">${esc(caption)}</caption>` : ''}
          ${theadHtml}
          <tbody>${tbodyHtml}</tbody>
        </table>
      </div>
      ${headerNote ? `<div class="sd-rm-note">${esc(headerNote)}</div>` : ''}
    </div>
  `;
}

/**
 * Renderiza la tabla-matriz editable (Diseñador / Editor de Rúbricas)
 * preservando exactamente los data-attributes de cada aplicación para
 * mantener la delegación de eventos sin perder el foco al escribir.
 */
export function renderRubricEditorMatrix({
  rubric,
  getCritNameAttrs,
  getCritWeightAttrs,
  getCritRefAttrs,
  getDescAttrs,
  getRemoveButtonHtml = () => '',
  getExtraCritHtml = () => '',
  headerLabelAttr = ''
}) {
  if (!rubric || !Array.isArray(rubric.criteria) || !rubric.criteria.length) {
    return '<div class="sd-rm-card"><div class="sd-rm-note">Sin criterios. Añade un criterio para empezar.</div></div>';
  }
  const labels = Array.isArray(rubric.levelLabels) && rubric.levelLabels.length
    ? rubric.levelLabels
    : ['Nivel 1', 'Nivel 2', 'Nivel 3', 'Nivel 4', 'Nivel 5'];
  const numLevels = labels.length;
  const tableCls = `sd-rm-table sd-rm-editor-table sd-rm-levels-${Math.min(7, Math.max(3, numLevels))}`;

  const theadHtml = `
    <thead>
      <tr>
        <th class="sd-rm-col-crit">Criterio · Peso · Ref. Decreto 61/2022</th>
        ${labels.map((lbl, idx) => {
          const lvl = idx + 1;
          const attr = headerLabelAttr ? ` ${headerLabelAttr}="${idx}"` : '';
          return `<th class="sd-rm-col-lvl"><span${attr}>N${lvl} · ${esc(lbl || `Nivel ${lvl}`)}</span><span class="sd-rm-pts">${esc(formatLevelPoints(lvl, numLevels))}</span></th>`;
        }).join('')}
      </tr>
    </thead>
  `;

  const tbodyHtml = rubric.criteria.map((crit, cIdx) => {
    const descCells = labels.map((_, lIdx) => {
      const attrs = typeof getDescAttrs === 'function' ? getDescAttrs(crit, cIdx, lIdx) : '';
      const val = (Array.isArray(crit.levels) && crit.levels[lIdx]) || '';
      return `
        <td class="sd-rm-ed-cell">
          <textarea rows="3" ${attrs} class="sd-rm-textarea">${esc(val)}</textarea>
        </td>
      `;
    }).join('');

    const removeBtn = typeof getRemoveButtonHtml === 'function' ? getRemoveButtonHtml(crit, cIdx) : '';
    const extraHtml = typeof getExtraCritHtml === 'function' ? getExtraCritHtml(crit, cIdx) : '';

    return `
      <tr>
        <td class="sd-rm-crit">
          <div class="sd-rm-ed-stack">
            <div class="sd-rm-ed-row">
              <span class="sd-rm-ed-label">C${cIdx + 1}</span>
              <input type="text" ${getCritNameAttrs(crit, cIdx)} value="${esc(crit.name)}" class="sd-rm-input sd-rm-input-title" placeholder="Nombre del criterio" />
            </div>
            <div class="sd-rm-ed-row">
              <span class="sd-rm-ed-label">Peso %</span>
              <input type="number" min="0" max="100" ${getCritWeightAttrs(crit, cIdx)} value="${Number(crit.weight) || 0}" class="sd-rm-input sd-rm-input-wt" />
              <div style="margin-left:auto">${removeBtn}</div>
            </div>
            <div>
              <input type="text" ${getCritRefAttrs(crit, cIdx)} value="${esc(crit.curriculumRef || '')}" class="sd-rm-input" placeholder="Ref. CE / Decreto 61/2022" />
            </div>
            ${extraHtml}
          </div>
        </td>
        ${descCells}
      </tr>
    `;
  }).join('');

  return `
    <div class="sd-rm-card">
      <div class="sd-rm-wrap">
        <table class="${tableCls}">
          ${theadHtml}
          <tbody>${tbodyHtml}</tbody>
        </table>
      </div>
    </div>
  `;
}
