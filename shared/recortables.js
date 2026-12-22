// =====================================================================
// SuiteDocente · Módulo compartido de tarjetas recortables para cuadernos
// Genera un único documento A4 (B/N alto contraste, bordes discontinuos)
// listo para imprimir / guardar en PDF o descargar como Word / Docs (.doc)
// Sin dependencias externas ni modificación del @media print de cada app.
// =====================================================================

const STYLE_ID = 'sd-cutout-styles';
const MODAL_ID = 'sd-cutout-modal';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeFileSlug(name) {
  return String(name || 'curso')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'curso';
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

function injectStylesOnce() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .sd-cutout-backdrop {
      position: fixed;
      inset: 0;
      z-index: 9999;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(15, 23, 42, 0.58);
      backdrop-filter: blur(3px);
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
    }
    .sd-cutout-backdrop.open { display: flex; }

    .sd-cutout-dialog {
      width: 100%;
      max-width: 940px;
      max-height: 92vh;
      display: flex;
      flex-direction: column;
      border-radius: 18px;
      background: #ffffff;
      color: #0f172a;
      border: 1px solid #cbd5e1;
      box-shadow: 0 24px 60px rgba(15, 23, 42, 0.25);
      overflow: hidden;
    }
    html.dark .sd-cutout-dialog,
    html[data-theme="dark"] .sd-cutout-dialog {
      background: #18181b;
      color: #f4f4f5;
      border-color: #3f3f46;
    }

    .sd-cutout-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 20px;
      border-bottom: 1px solid #e2e8f0;
    }
    html.dark .sd-cutout-header { border-bottom-color: #27272a; }
    .sd-cutout-header h2 {
      margin: 0;
      font-size: 1.08rem;
      font-weight: 800;
      line-height: 1.25;
    }
    .sd-cutout-header p {
      margin: 3px 0 0;
      font-size: 0.78rem;
      color: #64748b;
    }
    html.dark .sd-cutout-header p { color: #a1a1aa; }

    .sd-cutout-close {
      border: 1px solid #e2e8f0;
      background: transparent;
      color: inherit;
      width: 34px;
      height: 34px;
      border-radius: 10px;
      font-size: 1.2rem;
      line-height: 1;
      cursor: pointer;
      flex-shrink: 0;
    }
    .sd-cutout-close:hover { background: #f1f5f9; }
    html.dark .sd-cutout-close { border-color: #3f3f46; }
    html.dark .sd-cutout-close:hover { background: #27272a; }

    .sd-cutout-controls {
      padding: 14px 20px;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    html.dark .sd-cutout-controls {
      background: #09090b;
      border-bottom-color: #27272a;
    }

    .sd-cutout-row {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: flex-end;
    }
    .sd-cutout-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 180px;
      flex: 1;
    }
    .sd-cutout-field label {
      font-size: 0.72rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: #475569;
    }
    html.dark .sd-cutout-field label { color: #a1a1aa; }
    .sd-cutout-select {
      width: 100%;
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #0f172a;
      font-size: 0.84rem;
    }
    html.dark .sd-cutout-select {
      background: #18181b;
      color: #f4f4f5;
      border-color: #3f3f46;
    }

    .sd-cutout-checks {
      display: flex;
      flex-wrap: wrap;
      gap: 10px 18px;
      align-items: center;
      font-size: 0.82rem;
    }
    .sd-cutout-checks label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      user-select: none;
    }
    .sd-cutout-checks input[type="checkbox"] {
      width: 15px;
      height: 15px;
      cursor: pointer;
    }

    .sd-cutout-meta {
      margin-left: auto;
      font-size: 0.78rem;
      font-weight: 700;
      padding: 4px 10px;
      border-radius: 999px;
      background: #e2e8f0;
      color: #1e293b;
      white-space: nowrap;
    }
    html.dark .sd-cutout-meta {
      background: #27272a;
      color: #e4e4e7;
    }

    .sd-cutout-preview-wrap {
      flex: 1;
      overflow-y: auto;
      padding: 18px 20px;
      background: #eef2f6;
    }
    html.dark .sd-cutout-preview-wrap { background: #111113; }

    .sd-cutout-sheet {
      background: #ffffff;
      color: #000000;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      padding: 14px;
      display: grid;
      gap: 10px;
    }
    .sd-cutout-sheet.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .sd-cutout-sheet.cols-1 { grid-template-columns: 1fr; }
    @media (max-width: 640px) {
      .sd-cutout-sheet.cols-2 { grid-template-columns: 1fr; }
    }

    .sd-cutout-card {
      border: 1.5px dashed #444444;
      padding: 9px 11px;
      background: #ffffff;
      color: #000000;
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: 11.5px;
      line-height: 1.32;
      break-inside: avoid;
    }
    .sd-cutout-card-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
      border-bottom: 1px solid #111111;
      padding-bottom: 4px;
    }
    .sd-cutout-card-name {
      font-weight: 800;
      font-size: 12.5px;
    }
    .sd-cutout-card-sub {
      font-size: 10px;
      color: #333333;
      margin-top: 1px;
    }
    .sd-cutout-card-score {
      font-weight: 800;
      font-size: 11px;
      border: 1px solid #111111;
      padding: 2px 6px;
      background: #efefef;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .sd-cutout-card-comment {
      white-space: pre-wrap;
      word-break: break-word;
      margin: 2px 0 0;
      padding: 4px 7px;
      border-left: 2.5px solid #222222;
      background: #f8fafc;
      font-size: 11px;
      line-height: 1.34;
    }
    .sd-cutout-lines {
      display: flex;
      flex-direction: column;
      gap: 11px;
      margin: 5px 0 3px;
    }
    .sd-cutout-line {
      border-bottom: 0.75pt solid #666666;
      height: 10px;
    }
    .sd-cutout-criteria-block {
      display: flex;
      flex-direction: column;
      gap: 3px;
      margin: 2px 0;
    }
    .sd-cutout-criteria-title {
      font-size: 8.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #444444;
    }
    .sd-cutout-criteria-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 0;
    }
    .sd-cutout-sheet.cols-1 .sd-cutout-criteria-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      column-gap: 16px;
    }
    @media (max-width: 640px) {
      .sd-cutout-sheet.cols-1 .sd-cutout-criteria-grid {
        grid-template-columns: 1fr;
      }
    }
    .sd-cutout-crit-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 2px 0;
      border-bottom: 0.75px solid #e2e8f0;
      font-size: 10px;
      line-height: 1.25;
    }
    .sd-cutout-crit-name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: #111111;
    }
    .sd-cutout-crit-dots {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .sd-dot {
      display: inline-block;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      box-sizing: border-box;
      border: 1.5px solid #111111;
      print-color-adjust: exact;
      -webkit-print-color-adjust: exact;
    }
    .sd-dot-filled { background: #111111; }
    .sd-dot-empty { background: #ffffff; }
    .sd-cutout-card-criteria {
      font-size: 9.5px;
      color: #222222;
      border-top: 0.75pt solid #999999;
      padding-top: 3px;
    }
    .sd-cutout-empty {
      grid-column: 1 / -1;
      text-align: center;
      padding: 28px 16px;
      color: #64748b;
      font-size: 0.88rem;
    }

    .sd-cutout-footer {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 13px 20px;
      border-top: 1px solid #e2e8f0;
      background: #ffffff;
    }
    html.dark .sd-cutout-footer {
      background: #18181b;
      border-top-color: #27272a;
    }
    .sd-cutout-tip {
      font-size: 0.75rem;
      color: #64748b;
    }
    html.dark .sd-cutout-tip { color: #a1a1aa; }
    .sd-cutout-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .sd-cutout-btn {
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #0f172a;
      padding: 8px 14px;
      border-radius: 10px;
      font-size: 0.82rem;
      font-weight: 700;
      cursor: pointer;
    }
    .sd-cutout-btn:hover { background: #f1f5f9; }
    .sd-cutout-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    html.dark .sd-cutout-btn {
      background: #27272a;
      color: #f4f4f5;
      border-color: #3f3f46;
    }
    html.dark .sd-cutout-btn:hover { background: #3f3f46; }
    .sd-cutout-btn-primary {
      background: #0f172a;
      color: #ffffff;
      border-color: #0f172a;
    }
    .sd-cutout-btn-primary:hover { background: #1e293b; }
    html.dark .sd-cutout-btn-primary {
      background: #f4f4f5;
      color: #09090b;
      border-color: #f4f4f5;
    }
    .sd-cutout-btn-primary:hover { opacity: 0.9; }
  `;
  document.head.appendChild(style);
}

const DEFAULT_MODALITY_OPTIONS = [
  { value: 'all', label: 'Todas (Oral y Escrita)' },
  { value: 'oral', label: 'Solo Expresión Oral' },
  { value: 'escrita', label: 'Solo Expresión Escrita' }
];

function filterItems(allItems, opts) {
  let list = allItems.slice();

  if (opts.supportsModality && opts.modality && opts.modality !== 'all') {
    list = list.filter(it => it.modalityKey === opts.modality);
  }

  if (opts.supportsTaskFilter) {
    if (opts.scope === 'latest_per_student') {
      const latestMap = new Map();
      list.forEach(it => {
        const key = String(it.studentName || '').trim().toLowerCase();
        const prev = latestMap.get(key);
        if (!prev || (it.timestamp || 0) >= (prev.timestamp || 0)) {
          latestMap.set(key, it);
        }
      });
      list = Array.from(latestMap.values());
    } else if (opts.scope && opts.scope.startsWith('task::')) {
      const targetTask = opts.scope.slice(6);
      list = list.filter(it => String(it.taskTitle || '') === targetTask);
    }
  }

  if (opts.onlyWithComment) {
    list = list.filter(it => Boolean(String(it.comment || '').trim()));
  }

  list.sort((a, b) => String(a.studentName || '').localeCompare(String(b.studentName || ''), 'es') || ((b.timestamp || 0) - (a.timestamp || 0)));
  return list;
}

let cachedDotPngs = null;

function getWordDotPngs() {
  if (cachedDotPngs) return cachedDotPngs;
  try {
    const makeDot = (filled) => {
      const canvas = document.createElement('canvas');
      canvas.width = 24;
      canvas.height = 24;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.beginPath();
      ctx.arc(12, 12, 9, 0, Math.PI * 2);
      ctx.fillStyle = filled ? '#111111' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#111111';
      ctx.stroke();
      return canvas.toDataURL('image/png');
    };
    const filledUrl = makeDot(true);
    const emptyUrl = makeDot(false);
    if (filledUrl && emptyUrl) {
      cachedDotPngs = { filledUrl, emptyUrl };
      return cachedDotPngs;
    }
  } catch (_) {}
  return null;
}

function buildDotsHtml(level, maxLevel, { forWord = false } = {}) {
  const max = Math.max(1, Math.min(7, Number(maxLevel) || 5));
  const val = Math.max(0, Math.min(max, Math.round(Number(level) || 0)));

  if (forWord) {
    const pngs = getWordDotPngs();
    if (pngs) {
      const parts = [];
      for (let i = 0; i < max; i++) {
        const isFilled = i < val;
        parts.push(`<img src="${isFilled ? pngs.filledUrl : pngs.emptyUrl}" width="9" height="9" alt="${isFilled ? '●' : '○'}" style="display:inline-block; width:9px; height:9px; vertical-align:middle; margin-left:2px;">`);
      }
      return parts.join('');
    }
    return '●'.repeat(val) + '○'.repeat(max - val);
  }

  const spans = [];
  for (let i = 0; i < max; i++) {
    spans.push(`<span class="sd-dot ${i < val ? 'sd-dot-filled' : 'sd-dot-empty'}"></span>`);
  }
  return `<span class="sd-cutout-crit-dots" aria-label="${val} de ${max}">${spans.join('')}</span>`;
}

function buildCriteriaTableForDoc(item, cols, { forWord = false } = {}) {
  const list = Array.isArray(item.criteriaItems) ? item.criteriaItems : [];
  if (!list.length) {
    return item.criteriaSummary
      ? `<div style="border-top:0.6pt solid #bbb; margin:3px 0; padding-top:3px; font-size:7.6pt; line-height:1.25; color:#222;">${escapeHtml(item.criteriaSummary)}</div>`
      : '';
  }

  const labelHtml = `<div style="font-size:6.8pt; font-weight:bold; text-transform:uppercase; letter-spacing:0.4px; color:#444; margin:2px 0 1px;">Aspectos evaluados</div>`;

  if (cols === 1 && list.length >= 2) {
    // 2 columnas internas para aprovechar el ancho en tiras anchas
    const pairs = [];
    for (let i = 0; i < list.length; i += 2) {
      pairs.push(list.slice(i, i + 2));
    }
    const rowsHtml = pairs.map((pair) => {
      const cells = pair.map((c) => `
        <td style="width:36%; border:none; border-bottom:0.5pt solid #d4d4d8; padding:2px 4px 2px 0; font-size:7.8pt; color:#111; vertical-align:middle;">${escapeHtml(c.name)}</td>
        <td style="width:14%; border:none; border-bottom:0.5pt solid #d4d4d8; padding:2px 8px 2px 2px; text-align:right; white-space:nowrap; vertical-align:middle;">${buildDotsHtml(c.level, c.maxLevel, { forWord })}</td>
      `).join('');
      const filler = pair.length === 1
        ? `<td style="width:36%; border:none;">&nbsp;</td><td style="width:14%; border:none;">&nbsp;</td>`
        : '';
      return `<tr>${cells}${filler}</tr>`;
    }).join('');
    return `${labelHtml}<table style="width:100%; border-collapse:collapse; margin-bottom:4px;">${rowsHtml}</table>`;
  }

  const rowsHtml = list.map((c) => `
    <tr>
      <td style="border:none; border-bottom:0.5pt solid #d4d4d8; padding:2px 4px 2px 0; font-size:7.8pt; color:#111; vertical-align:middle;">${escapeHtml(c.name)}</td>
      <td style="border:none; border-bottom:0.5pt solid #d4d4d8; padding:2px 0 2px 4px; text-align:right; white-space:nowrap; vertical-align:middle;">${buildDotsHtml(c.level, c.maxLevel, { forWord })}</td>
    </tr>
  `).join('');
  return `${labelHtml}<table style="width:100%; border-collapse:collapse; margin-bottom:4px;">${rowsHtml}</table>`;
}

function buildCutoutCardInnerHtml(item, opts, { forWord = false } = {}) {
  const subParts = [];
  if (item.modalityLabel) subParts.push(`[${item.modalityLabel}]`);
  if (item.taskTitle) subParts.push(item.taskTitle);
  if (item.dateStr && item.dateStr !== '—') subParts.push(item.dateStr);
  const subLine = subParts.join(' · ');

  const scoreBadge = opts.includeScore && item.scoreText
    ? `<span style="font-weight:bold; font-size:8.5pt; border:1px solid #000; padding:1px 5px; background:#ececec; white-space:nowrap;">${escapeHtml(item.scoreText)}${item.gradeCode && item.gradeCode !== '—' ? ` · ${escapeHtml(item.gradeCode)}` : ''}</span>`
    : '';

  const criteriaHtml = opts.includeCriteria ? buildCriteriaTableForDoc(item, opts.columns, { forWord }) : '';

  const commentText = String(item.comment || '').trim();
  const commentHtml = commentText
    ? `<div style="margin:4px 0 1px; padding:3px 6px; border-left:2pt solid #222; background:#f8fafc; font-size:8.6pt; line-height:1.34; white-space:pre-wrap; word-break:break-word;">${escapeHtml(commentText).replace(/\n/g, '<br>')}</div>`
    : `<div style="margin:5px 0 2px;"><div style="border-bottom:0.7pt solid #666; height:14px;">&nbsp;</div><div style="border-bottom:0.7pt solid #666; height:14px;">&nbsp;</div></div>`;

  return `
    <table style="width:100%; border-collapse:collapse; border:none; border-bottom:1pt solid #000; margin-bottom:4px;">
      <tr>
        <td style="border:none; padding:0 4px 3px 0; vertical-align:top;">
          <div style="font-weight:bold; font-size:9.6pt; color:#000;">&#9986; ${escapeHtml(item.studentName)}</div>
          ${subLine ? `<div style="font-size:7.4pt; color:#333; margin-top:1px;">${escapeHtml(subLine)}</div>` : ''}
        </td>
        <td style="border:none; padding:0 0 3px 0; text-align:right; vertical-align:top; white-space:nowrap;">${scoreBadge}</td>
      </tr>
    </table>
    ${criteriaHtml}
    ${commentHtml}
  `;
}

function buildPrintableDocumentHtml(config, items, opts, { includeToolbar = false, forWord = false } = {}) {
  const cols = opts.columns === 1 ? 1 : 2;
  const rows = [];
  for (let i = 0; i < items.length; i += cols) {
    rows.push(items.slice(i, i + cols));
  }

  const colWidth = cols === 1 ? '100%' : '50%';
  const tableRowsHtml = rows.map(row => {
    const cells = row.map(item => `
      <td style="width:${colWidth}; vertical-align:top; padding:4px; border:none;">
        <div class="cut-card" style="border:1pt dashed #444; padding:7px 9px; background:#fff; color:#000; page-break-inside:avoid; break-inside:avoid;">
          ${buildCutoutCardInnerHtml(item, opts, { forWord })}
        </div>
      </td>
    `).join('');
    const filler = cols === 2 && row.length === 1
      ? `<td style="width:50%; padding:4px; border:none;">&nbsp;</td>`
      : '';
    return `<tr style="page-break-inside:avoid; break-inside:avoid;">${cells}${filler}</tr>`;
  }).join('');

  const toolbarHtml = includeToolbar ? `
    <div class="no-print" style="display:flex; justify-content:space-between; align-items:center; gap:10px; padding:10px 14px; margin-bottom:12px; border:1px solid #cbd5e1; border-radius:8px; background:#f8fafc; font-family:system-ui,sans-serif; font-size:13px;">
      <span><strong>${items.length} tarjetas recortables</strong> · ${escapeHtml(config.courseName)} · Imprime en A4 vertical (100%).</span>
      <span style="display:flex; gap:8px;">
        <button type="button" onclick="window.print()" style="background:#0f172a; color:#fff; border:none; border-radius:6px; padding:7px 14px; font-weight:700; cursor:pointer;">Imprimir / Guardar PDF</button>
        <button type="button" onclick="window.close()" style="background:#fff; color:#0f172a; border:1px solid #cbd5e1; border-radius:6px; padding:7px 12px; font-weight:600; cursor:pointer;">Cerrar</button>
      </span>
    </div>
  ` : '';

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="es">
<head>
  <meta charset="utf-8">
  <title>Recortables · ${escapeHtml(config.courseName)}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      font-family: Calibri, Arial, sans-serif;
      color: #000000;
      background: #ffffff;
      margin: ${includeToolbar ? '12px auto' : '0'};
      max-width: ${includeToolbar ? '190mm' : 'none'};
    }
    .doc-head {
      border-bottom: 1.2pt solid #000;
      padding-bottom: 4px;
      margin-bottom: 8px;
      font-size: 8.5pt;
    }
    .doc-head strong { font-size: 10.5pt; }
    .cut-grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .cut-card { page-break-inside: avoid; break-inside: avoid; }
    .sd-cutout-crit-dots {
      display: inline-flex;
      align-items: center;
      gap: 2.5px;
      white-space: nowrap;
    }
    .sd-dot {
      display: inline-block;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      box-sizing: border-box;
      border: 1.5px solid #111111;
      print-color-adjust: exact;
      -webkit-print-color-adjust: exact;
    }
    .sd-dot-filled { background: #111111; }
    .sd-dot-empty { background: #ffffff; }
    @media print {
      body { margin: 0; max-width: none; }
      .no-print { display: none !important; }
      * { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  ${toolbarHtml}
  <div class="doc-head">
    <strong>${escapeHtml(config.appTitle)} · Tarjetas de feedback para cuaderno (${escapeHtml(config.courseName)})</strong><br>
    <span>${escapeHtml(config.subtitle || '')} · Recorta por la línea discontinua (&#9986;) y pega en el cuaderno.</span>
  </div>
  <table class="cut-grid">
    <tbody>
      ${tableRowsHtml}
    </tbody>
  </table>
</body>
</html>`;
}

let activeKeydownHandler = null;

function ensureModalDom() {
  let backdrop = document.getElementById(MODAL_ID);
  if (backdrop) return backdrop;

  backdrop = document.createElement('div');
  backdrop.id = MODAL_ID;
  backdrop.className = 'sd-cutout-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'sd-cutout-title');
  backdrop.innerHTML = `
    <div class="sd-cutout-dialog">
      <div class="sd-cutout-header">
        <div>
          <h2 id="sd-cutout-title">✂️ Recortables de feedback para cuaderno</h2>
          <p id="sd-cutout-subtitle"></p>
        </div>
        <button type="button" class="sd-cutout-close" id="sd-cutout-close" aria-label="Cerrar">&times;</button>
      </div>

      <div class="sd-cutout-controls">
        <div class="sd-cutout-row">
          <div class="sd-cutout-field" id="sd-cutout-scope-wrap">
            <label for="sd-cutout-scope">Qué evaluaciones incluir</label>
            <select id="sd-cutout-scope" class="sd-cutout-select"></select>
          </div>
          <div class="sd-cutout-field" id="sd-cutout-mod-wrap" style="max-width:220px;">
            <label for="sd-cutout-mod" id="sd-cutout-mod-label">Modalidad</label>
            <select id="sd-cutout-mod" class="sd-cutout-select"></select>
          </div>
          <div class="sd-cutout-field" style="max-width:230px;">
            <label for="sd-cutout-cols">Diseño en hoja A4</label>
            <select id="sd-cutout-cols" class="sd-cutout-select">
              <option value="2">2 columnas (tarjetas medianas)</option>
              <option value="1">1 columna (tiras anchas)</option>
            </select>
          </div>
        </div>

        <div class="sd-cutout-checks">
          <label><input type="checkbox" id="sd-cutout-only-comment"> Solo con comentario escrito</label>
          <label><input type="checkbox" id="sd-cutout-inc-score" checked> Incluir nota y calificación</label>
          <label><input type="checkbox" id="sd-cutout-inc-criteria" checked> Incluir resumen por criterios</label>
          <span class="sd-cutout-meta" id="sd-cutout-meta">0 tarjetas</span>
        </div>
      </div>

      <div class="sd-cutout-preview-wrap">
        <div class="sd-cutout-sheet cols-2" id="sd-cutout-preview"></div>
      </div>

      <div class="sd-cutout-footer">
        <span class="sd-cutout-tip">B/N alto contraste con líneas de corte (✂) para ahorrar tinta y pegar en el cuaderno.</span>
        <div class="sd-cutout-actions">
          <button type="button" class="sd-cutout-btn" id="sd-cutout-btn-close">Cerrar</button>
          <button type="button" class="sd-cutout-btn" id="sd-cutout-btn-doc">Descargar Word / Docs (.doc)</button>
          <button type="button" class="sd-cutout-btn sd-cutout-btn-primary" id="sd-cutout-btn-print">Imprimir / PDF</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);
  return backdrop;
}

export function openCutoutModal(config) {
  injectStylesOnce();
  const backdrop = ensureModalDom();

  const items = Array.isArray(config.items) ? config.items : [];
  const supportsTaskFilter = Boolean(config.supportsTaskFilter);
  const supportsModality = Boolean(config.supportsModality);

  document.getElementById('sd-cutout-title').textContent = `✂️ Recortables para cuaderno · ${config.courseName || ''}`;
  document.getElementById('sd-cutout-subtitle').textContent = `${config.appTitle || 'SuiteDocente'} · ${config.subtitle || ''}`;

  const scopeWrap = document.getElementById('sd-cutout-scope-wrap');
  const scopeSel = document.getElementById('sd-cutout-scope');
  const modWrap = document.getElementById('sd-cutout-mod-wrap');
  const modSel = document.getElementById('sd-cutout-mod');
  const colsSel = document.getElementById('sd-cutout-cols');
  const chkOnlyComment = document.getElementById('sd-cutout-only-comment');
  const chkScore = document.getElementById('sd-cutout-inc-score');
  const chkCriteria = document.getElementById('sd-cutout-inc-criteria');
  const metaEl = document.getElementById('sd-cutout-meta');
  const previewEl = document.getElementById('sd-cutout-preview');
  const btnDoc = document.getElementById('sd-cutout-btn-doc');
  const btnPrint = document.getElementById('sd-cutout-btn-print');

  scopeWrap.style.display = supportsTaskFilter ? 'flex' : 'none';
  modWrap.style.display = supportsModality ? 'flex' : 'none';

  // Poblar selector de alcance/actividades
  scopeSel.innerHTML = '';
  if (supportsTaskFilter) {
    const optLatest = document.createElement('option');
    optLatest.value = 'latest_per_student';
    optLatest.textContent = 'Última evaluación de cada alumno/a';
    scopeSel.appendChild(optLatest);

    const optAll = document.createElement('option');
    optAll.value = 'all';
    optAll.textContent = 'Todas las evaluaciones del curso';
    scopeSel.appendChild(optAll);

    const distinctTasks = Array.from(new Set(items.map(it => String(it.taskTitle || '').trim()).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b, 'es'));
    distinctTasks.forEach(task => {
      const opt = document.createElement('option');
      opt.value = `task::${task}`;
      opt.textContent = `Actividad: ${task}`;
      scopeSel.appendChild(opt);
    });
  }

  const modOptions = Array.isArray(config.modalityOptions) && config.modalityOptions.length
    ? config.modalityOptions
    : DEFAULT_MODALITY_OPTIONS;
  const modLabelEl = document.getElementById('sd-cutout-mod-label');
  if (modLabelEl) {
    modLabelEl.textContent = config.modalityFieldLabel || 'Modalidad';
  }
  modSel.innerHTML = '';
  modOptions.forEach(optData => {
    const opt = document.createElement('option');
    opt.value = optData.value;
    opt.textContent = optData.label;
    modSel.appendChild(opt);
  });

  modSel.value = supportsModality && config.initialModality && modOptions.some(o => o.value === config.initialModality)
    ? config.initialModality
    : (modOptions.some(o => o.value === 'all') ? 'all' : modOptions[0].value);
  colsSel.value = '2';
  chkOnlyComment.checked = false;
  chkScore.checked = true;
  chkCriteria.checked = true;

  function getOpts() {
    return {
      supportsTaskFilter,
      supportsModality,
      scope: supportsTaskFilter ? scopeSel.value : 'all',
      modality: supportsModality ? modSel.value : 'all',
      columns: Number(colsSel.value) === 1 ? 1 : 2,
      onlyWithComment: chkOnlyComment.checked,
      includeScore: chkScore.checked,
      includeCriteria: chkCriteria.checked
    };
  }

  function renderPreview() {
    const opts = getOpts();
    const list = filterItems(items, opts);
    const estPages = list.length ? Math.max(1, Math.ceil(list.length / (opts.columns === 1 ? 5 : 10))) : 0;
    metaEl.textContent = `${list.length} ${list.length === 1 ? 'tarjeta' : 'tarjetas'}${estPages ? ` · ~${estPages} pág. A4` : ''}`;

    previewEl.className = `sd-cutout-sheet cols-${opts.columns}`;
    btnDoc.disabled = list.length === 0;
    btnPrint.disabled = list.length === 0;

    if (!list.length) {
      previewEl.innerHTML = `<div class="sd-cutout-empty">No hay tarjetas que coincidan con los filtros seleccionados.</div>`;
      return;
    }

    previewEl.innerHTML = list.map(item => {
      const subParts = [];
      if (item.modalityLabel) subParts.push(`[${item.modalityLabel}]`);
      if (item.taskTitle) subParts.push(item.taskTitle);
      if (item.dateStr && item.dateStr !== '—') subParts.push(item.dateStr);
      const commentText = String(item.comment || '').trim();
      const scoreHtml = opts.includeScore && item.scoreText
        ? `<div class="sd-cutout-card-score">${escapeHtml(item.scoreText)}${item.gradeCode && item.gradeCode !== '—' ? ` · ${escapeHtml(item.gradeCode)}` : ''}</div>`
        : '';
      const commentHtml = commentText
        ? `<div class="sd-cutout-card-comment">${escapeHtml(commentText)}</div>`
        : `<div class="sd-cutout-lines"><div class="sd-cutout-line"></div><div class="sd-cutout-line"></div></div>`;

      let criteriaHtml = '';
      if (opts.includeCriteria) {
        const cList = Array.isArray(item.criteriaItems) ? item.criteriaItems : [];
        if (cList.length) {
          criteriaHtml = `
            <div class="sd-cutout-criteria-block">
              <div class="sd-cutout-criteria-title">Aspectos evaluados</div>
              <div class="sd-cutout-criteria-grid">
                ${cList.map((c) => `
                  <div class="sd-cutout-crit-row">
                    <span class="sd-cutout-crit-name">${escapeHtml(c.name)}</span>
                    ${buildDotsHtml(c.level, c.maxLevel, { forWord: false })}
                  </div>
                `).join('')}
              </div>
            </div>
          `;
        } else if (item.criteriaSummary) {
          criteriaHtml = `<div class="sd-cutout-card-criteria">${escapeHtml(item.criteriaSummary)}</div>`;
        }
      }

      return `
        <article class="sd-cutout-card">
          <div class="sd-cutout-card-top">
            <div>
              <div class="sd-cutout-card-name">✂ ${escapeHtml(item.studentName)}</div>
              ${subParts.length ? `<div class="sd-cutout-card-sub">${escapeHtml(subParts.join(' · '))}</div>` : ''}
            </div>
            ${scoreHtml}
          </div>
          ${criteriaHtml}
          ${commentHtml}
        </article>
      `;
    }).join('');
  }

  function close() {
    backdrop.classList.remove('open');
    if (activeKeydownHandler) {
      document.removeEventListener('keydown', activeKeydownHandler);
      activeKeydownHandler = null;
    }
  }

  // Reemplazar listeners asignando propiedades .on* para evitar duplicados al reabrir
  document.getElementById('sd-cutout-close').onclick = close;
  document.getElementById('sd-cutout-btn-close').onclick = close;
  backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

  if (activeKeydownHandler) document.removeEventListener('keydown', activeKeydownHandler);
  activeKeydownHandler = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', activeKeydownHandler);

  [scopeSel, modSel, colsSel, chkOnlyComment, chkScore, chkCriteria].forEach(el => {
    el.onchange = renderPreview;
  });

  btnDoc.onclick = () => {
    const opts = getOpts();
    const list = filterItems(items, opts);
    if (!list.length) return;
    const html = buildPrintableDocumentHtml(config, list, opts, { includeToolbar: false, forWord: true });
    const filename = `${config.filePrefix || 'recortables'}_${safeFileSlug(config.courseName)}.doc`;
    downloadBlob(new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' }), filename);
  };

  btnPrint.onclick = () => {
    const opts = getOpts();
    const list = filterItems(items, opts);
    if (!list.length) return;
    const html = buildPrintableDocumentHtml(config, list, opts, { includeToolbar: true, forWord: false });
    const win = window.open('', '_blank', 'width=900,height=780');
    if (!win) {
      alert('El navegador bloqueó la ventana de impresión. Usa "Descargar Word / Docs (.doc)" o permite ventanas emergentes.');
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
  };

  renderPreview();
  backdrop.classList.add('open');
}
