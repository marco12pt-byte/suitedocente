// =====================================================================
// SuiteDocente · Sesiones · Motor de impresión A4 B/N (impresion-a4-bn)
// Dos modos: 'alumnado' (Hoja de retos) y 'docente' (Guía completa)
// =====================================================================

import {
  CHALLENGE_LEVELS,
  YEAR6_REMINDER_TEXT,
  getBlockParen,
  isYear2Course,
  isYear6Course
} from './curriculum.js';
import { buildExportJson, computeSessionCompleteness } from './export-engine.js';

export function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderCirclesText(filledCount) {
  let out = '';
  for (let i = 0; i < 5; i++) {
    out += i < filledCount
      ? '<span class="ses-p-dot ses-p-dot--on" aria-hidden="true"></span>'
      : '<span class="ses-p-dot" aria-hidden="true"></span>';
  }
  return out;
}

function formatLinesHtml(text) {
  const safe = escapeHtml(String(text || '').trim());
  if (!safe) return '<span class="ses-p-muted">—</span>';
  return safe.replace(/\n/g, '<br>');
}

/**
 * Genera el HTML imprimible en A4 blanco y negro real.
 * @param {object} session
 * @param {{ mode?: 'alumnado'|'docente', typography?: 'imprenta'|'sans'|'dua' }} [options]
 */
export function buildPrintableSessionHtml(session, options = {}) {
  const data = buildExportJson(session);
  const mode = options.mode === 'docente' ? 'docente' : 'alumnado';
  const typo = options.typography || (isYear2Course(data.portada.curso) ? 'imprenta' : 'sans');
  const fontClass = typo === 'dua'
    ? 'ses-font-dua-large'
    : typo === 'sans'
      ? 'ses-font-sans'
      : 'ses-font-imprenta';

  const comp = computeSessionCompleteness(data);
  const blockParen = getBlockParen(data.portada.asignatura);
  const titleShow = blockParen && !data.portada.titulo.includes(blockParen)
    ? `${blockParen} ${data.portada.titulo}`
    : data.portada.titulo;

  const headerHtml = `
    <header class="ses-p-head">
      <div class="ses-p-top">
        <span class="ses-p-kicker">${escapeHtml(data.portada.asignatura)} · ${escapeHtml(data.portada.curso || '—')} ${data.portada.grupo ? `· ${escapeHtml(data.portada.grupo)}` : ''} · ${escapeHtml(data.portada.unidad || '')}</span>
        <span class="ses-p-badge">${mode === 'docente' ? 'Guía docente completa' : 'Hoja de retos · Alumnado'}</span>
      </div>
      <h1 class="ses-p-title">${escapeHtml(titleShow || 'Sesión de aula')}</h1>
      <div class="ses-p-meta">
        <span><strong>Fecha:</strong> ${escapeHtml(data.portada.fecha || '—')}</span>
        <span><strong>Duración:</strong> ${data.portada.duracionMin} min</span>
        ${mode === 'docente' ? `<span><strong>Fases:</strong> ${comp.totalMinutes} / ${comp.targetMinutes} min</span>` : ''}
        ${mode === 'docente' && data.ficha.referenciaLibro ? `<span><strong>Ref.:</strong> ${escapeHtml(data.ficha.referenciaLibro)}</span>` : ''}
      </div>
      ${mode === 'alumnado' ? `
        <div class="ses-p-student-row">
          <div class="ses-p-field"><strong>Nombre:</strong> <span class="ses-p-line"></span></div>
          <div class="ses-p-field"><strong>Fecha:</strong> <span class="ses-p-line"></span></div>
        </div>
      ` : ''}
    </header>
  `;

  const fichaHtml = `
    <section class="ses-p-box">
      <h2 class="ses-p-sec-title">Objetivo de aprendizaje y criterios de éxito</h2>
      <p class="ses-p-oa"><strong>OA:</strong> ${formatLinesHtml(data.ficha.oa)}</p>
      ${data.ficha.criteriosExito.length ? `
        <ul class="ses-p-list">
          ${data.ficha.criteriosExito.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}
        </ul>
      ` : ''}
      ${data.ficha.vocabulario.length ? `
        <div class="ses-p-vocab">
          <strong>Vocabulario clave:</strong>
          ${data.ficha.vocabulario.map((v) => `<span class="ses-p-vocab-item"><b>${escapeHtml(v.termino)}</b>${v.definicion ? `: ${escapeHtml(v.definicion)}` : ''}</span>`).join(' · ')}
        </div>
      ` : ''}
      ${mode === 'docente' && data.ficha.criteriosCE.length ? `
        <div class="ses-p-ce-row">
          <strong>Referentes CE:</strong>
          ${data.ficha.criteriosCE.map((code) => `<span class="ses-p-ce-pill">CE ${escapeHtml(code)}</span>`).join(' ')}
        </div>
      ` : ''}
      ${mode === 'docente' && data.ficha.imagenes.length ? `
        <div class="ses-p-img-refs"><strong>Imágenes locales ficha:</strong> ${escapeHtml(data.ficha.imagenes.join(', '))}</div>
      ` : ''}
    </section>
  `;

  const fasesHtml = mode === 'docente' ? `
    <section class="ses-p-section">
      <h2 class="ses-p-sec-title">Secuencia pedagógica (5 fases obligatorias)</h2>
      ${data.fases.map((f, idx) => `
        <article class="ses-p-card">
          <div class="ses-p-card-head">
            <strong>${idx + 1}. ${escapeHtml(f.titulo)}</strong>
            <span class="ses-p-min">${f.minutos} min</span>
          </div>
          ${f.contenido.length
            ? `<ul class="ses-p-list">${f.contenido.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`
            : '<p class="ses-p-muted">Sin contenido para pizarra.</p>'}
          ${f.imagenes.length ? `<div class="ses-p-img-refs"><strong>Imágenes locales:</strong> ${escapeHtml(f.imagenes.join(', '))}</div>` : ''}
          ${f.notasDocente ? `<div class="ses-p-note"><strong>Nota docente:</strong> ${formatLinesHtml(f.notasDocente)}</div>` : ''}
        </article>
      `).join('')}
    </section>
  ` : '';

  const retosHtml = `
    <section class="ses-p-section">
      <h2 class="ses-p-sec-title">Escalera de retos — Misión (Extra Mild → Super Hot)</h2>
      ${CHALLENGE_LEVELS.map((lvl) => {
        const r = data.retos[lvl.key];
        return `
          <article class="ses-p-card ses-p-challenge">
            <div class="ses-p-card-head">
              <div class="ses-p-ch-title">
                <span class="ses-p-dots" aria-label="Nivel ${lvl.circles} de 5">${renderCirclesText(lvl.circles)}</span>
                <strong>${escapeHtml(r.etiqueta || lvl.etiqueta)}</strong>
              </div>
              ${mode === 'docente' && r.origen ? `<span class="ses-p-origin">${escapeHtml(r.origen)}</span>` : `<span class="ses-p-level-num">Nivel ${lvl.circles}/5</span>`}
            </div>
            <div class="ses-p-ch-body">${formatLinesHtml(r.contenido)}</div>
            ${mode === 'docente' && r.imagenes.length ? `<div class="ses-p-img-refs"><strong>Imágenes locales:</strong> ${escapeHtml(r.imagenes.join(', '))}</div>` : ''}
            ${mode === 'docente' && r.notasDocente ? `<div class="ses-p-note"><strong>Nota docente:</strong> ${formatLinesHtml(r.notasDocente)}</div>` : ''}
            ${mode === 'alumnado' ? '<div class="ses-p-answer-lines"><div class="ses-p-ans-line"></div><div class="ses-p-ans-line"></div></div>' : ''}
          </article>
        `;
      }).join('')}
    </section>
  `;

  const repasoHtml = data.repasoOpcional.activo ? `
    <section class="ses-p-box ses-p-repaso">
      <h2 class="ses-p-sec-title">${escapeHtml(data.repasoOpcional.etiqueta || 'Material opcional de repaso (no obligatorio)')}</h2>
      <div class="ses-p-ch-body">${formatLinesHtml(data.repasoOpcional.contenido)}</div>
      ${mode === 'docente' && data.repasoOpcional.imagenes.length ? `<div class="ses-p-img-refs"><strong>Imágenes locales:</strong> ${escapeHtml(data.repasoOpcional.imagenes.join(', '))}</div>` : ''}
      ${mode === 'docente' && isYear6Course(data.portada.curso) ? `<p class="ses-p-reminder">${escapeHtml(YEAR6_REMINDER_TEXT)}</p>` : ''}
    </section>
  ` : '';

  const cierreHtml = mode === 'alumnado' && data.fases[4] && data.fases[4].contenido.length ? `
    <section class="ses-p-box">
      <h2 class="ses-p-sec-title">5. Reflexiona y consolida</h2>
      <ul class="ses-p-list">${data.fases[4].contenido.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
    </section>
  ` : '';

  const notesEntries = Object.entries(data.notasPorDiapositiva || {});
  const extraNotesHtml = mode === 'docente' && notesEntries.length ? `
    <section class="ses-p-box">
      <h2 class="ses-p-sec-title">Notas por diapositiva (orador)</h2>
      <ul class="ses-p-list">
        ${notesEntries.map(([k, v]) => `<li><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</li>`).join('')}
      </ul>
    </section>
  ` : '';

  return `
    <div class="ses-paper ${fontClass}">
      ${headerHtml}
      ${fichaHtml}
      ${fasesHtml}
      ${retosHtml}
      ${repasoHtml}
      ${cierreHtml}
      ${extraNotesHtml}
      <footer class="ses-p-foot">
        <span>SuiteDocente · Sesiones · ${mode === 'docente' ? 'Uso docente' : 'Hoja de trabajo'}</span>
        <span>${escapeHtml(data.portada.curso || '')} · ${escapeHtml(data.portada.asignatura || '')}</span>
      </footer>
    </div>
  `;
}
