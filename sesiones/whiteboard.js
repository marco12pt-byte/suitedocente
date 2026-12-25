// =====================================================================
// SuiteDocente · Sesiones · Modo Pizarra Digital Web (16:9)
// - Tema claro alto contraste por defecto en proyector + botón oscuro
// - Tipografía escolar imprenta sin ligaduras por defecto en Year 2
// - Temporizador integrado por fase (iniciar / pausar / reiniciar / +1m)
// - Navegación teclado (flechas / Escape) y táctil (PDI / iPad)
// - Imágenes locales solo desde memoria RAM (Map de objectURLs)
// =====================================================================

import {
  CHALLENGE_LEVELS,
  REPASO_DEFAULT_LABEL,
  getBlockParen,
  isYear2Course
} from './curriculum.js';
import { buildExportJson } from './export-engine.js';
import { escapeHtml } from './print-engine.js';

function renderDotsHtml(filledCount, size = 'md') {
  const cls = size === 'lg' ? 'ses-wb-dot ses-wb-dot--lg' : 'ses-wb-dot';
  let html = '';
  for (let i = 0; i < 5; i++) {
    html += `<span class="${cls} ${i < filledCount ? 'is-on' : ''}" aria-hidden="true"></span>`;
  }
  return html;
}

function formatTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function buildSlidesFromSession(session) {
  const data = buildExportJson(session);
  const blockParen = getBlockParen(data.portada.asignatura);
  const slides = [];

  // 1. Portada
  slides.push({
    id: 'portada',
    kind: 'portada',
    label: 'Portada',
    minutes: 0,
    data
  });

  // 2. Ficha (OA, criterios de éxito, vocabulario)
  slides.push({
    id: 'ficha',
    kind: 'ficha',
    label: 'Ficha de sesión',
    minutes: 0,
    data
  });

  // 3..6. Fases 1..4
  for (let i = 0; i < 4; i++) {
    const f = data.fases[i];
    slides.push({
      id: `fase_${i + 1}`,
      kind: i === 3 ? 'mision' : 'fase',
      phaseNumber: i + 1,
      label: `Fase ${i + 1} · ${f.titulo}`,
      minutes: f.minutos || 0,
      phase: f,
      retos: i === 3 ? data.retos : null,
      blockParen
    });
  }

  // Sub-diapositivas directas para los 5 niveles de reto (acceso desde círculos)
  CHALLENGE_LEVELS.forEach((lvl) => {
    slides.push({
      id: `reto_${lvl.key}`,
      kind: 'reto',
      challengeMeta: lvl,
      label: `Misión · ${lvl.etiqueta}`,
      minutes: data.fases[3] ? (data.fases[3].minutos || 0) : 0,
      reto: data.retos[lvl.key]
    });
  });

  // Repaso opcional (solo si está activo)
  if (data.repasoOpcional.activo) {
    slides.push({
      id: 'repaso',
      kind: 'repaso',
      label: data.repasoOpcional.etiqueta || REPASO_DEFAULT_LABEL,
      minutes: 0,
      repaso: data.repasoOpcional
    });
  }

  // Fase 5 · Reflexiona y consolida
  slides.push({
    id: 'fase_5',
    kind: 'fase',
    phaseNumber: 5,
    label: `Fase 5 · ${data.fases[4].titulo}`,
    minutes: data.fases[4].minutos || 0,
    phase: data.fases[4],
    blockParen
  });

  return slides;
}

export function createWhiteboardController({ rootEl, getLocalImageUrl }) {
  const state = {
    open: false,
    session: null,
    slides: [],
    index: 0,
    darkMode: false, // Claro alto contraste por defecto en proyector
    typography: 'imprenta', // imprenta | sans | dua
    timerTotalSec: 0,
    timerRemainSec: 0,
    timerRunning: false,
    timerInterval: null,
    lastPhaseId: null
  };

  function clearTimerInterval() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  function resetTimerForCurrentSlide({ force = false } = {}) {
    const slide = state.slides[state.index];
    if (!slide) return;
    const isRetoSub = slide.kind === 'reto';
    const phaseKey = isRetoSub ? 'fase_4' : slide.id;
    if (!force && state.lastPhaseId === phaseKey) return;
    state.lastPhaseId = phaseKey;
    clearTimerInterval();
    state.timerRunning = false;
    const mins = Number(slide.minutes) || 0;
    state.timerTotalSec = mins * 60;
    state.timerRemainSec = mins * 60;
  }

  function renderGalleryHtml(filenames = []) {
    if (!Array.isArray(filenames) || !filenames.length) return '';
    const cards = filenames.map((name) => {
      const url = typeof getLocalImageUrl === 'function' ? getLocalImageUrl(name) : null;
      if (url) {
        return `
          <figure class="ses-wb-img-card">
            <img src="${escapeHtml(url)}" alt="${escapeHtml(name)}" />
            <figcaption>${escapeHtml(name)}</figcaption>
          </figure>
        `;
      }
      return `
        <div class="ses-wb-img-placeholder">
          <span>🖼️</span>
          <span>${escapeHtml(name)}</span>
          <small>Selecciona la imagen local para proyectarla</small>
        </div>
      `;
    });
    const colsClass = cards.length === 1 ? 'is-one' : cards.length === 2 ? 'is-two' : 'is-grid';
    return `<div class="ses-wb-gallery ${colsClass}">${cards.join('')}</div>`;
  }

  function renderSlideContent(slide) {
    if (!slide) return '';
    const data = buildExportJson(state.session);
    const blockParen = getBlockParen(data.portada.asignatura);

    if (slide.kind === 'portada') {
      const p = slide.data.portada;
      return `
        <div class="ses-wb-cover">
          <div class="ses-wb-cover-badges">
            <span class="ses-wb-subj-pill">${escapeHtml(p.asignatura)}</span>
            ${blockParen ? `<span class="ses-wb-block-pill">${escapeHtml(blockParen)}</span>` : ''}
            ${p.unidad ? `<span class="ses-wb-meta-pill">${escapeHtml(p.unidad)}</span>` : ''}
          </div>
          <h1 class="ses-wb-cover-title">${escapeHtml(p.titulo || 'Sesión de aula')}</h1>
          <div class="ses-wb-cover-meta">
            ${p.curso ? `<span><strong>Curso:</strong> ${escapeHtml(p.curso)}</span>` : ''}
            ${p.grupo ? `<span><strong>Grupo:</strong> ${escapeHtml(p.grupo)}</span>` : ''}
            ${p.fecha ? `<span><strong>Fecha:</strong> ${escapeHtml(p.fecha)}</span>` : ''}
            <span><strong>Duración:</strong> ${p.duracionMin} min</span>
          </div>
        </div>
      `;
    }

    if (slide.kind === 'ficha') {
      const f = slide.data.ficha;
      return `
        <div class="ses-wb-slide-head">
          <span class="ses-wb-kicker">Ficha de la sesión ${blockParen ? `· ${escapeHtml(blockParen)}` : ''}</span>
          <h2>Objetivo y vocabulario clave</h2>
        </div>
        <div class="ses-wb-oa-banner">
          <span class="ses-wb-oa-tag">OA</span>
          <p>${escapeHtml(f.oa || 'Define el objetivo de aprendizaje en el editor.')}</p>
        </div>
        <div class="ses-wb-two-col ${f.imagenes.length ? 'has-img' : ''}">
          <div class="ses-wb-panel">
            <h3>Criterios de éxito</h3>
            ${f.criteriosExito.length
              ? `<ul class="ses-wb-list">${f.criteriosExito.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>`
              : '<p class="ses-wb-empty">—</p>'}
          </div>
          <div class="ses-wb-panel">
            <h3>Vocabulario clave</h3>
            ${f.vocabulario.length
              ? `<dl class="ses-wb-vocab">${f.vocabulario.map((v) => `<div><dt>${escapeHtml(v.termino)}</dt><dd>${escapeHtml(v.definicion)}</dd></div>`).join('')}</dl>`
              : '<p class="ses-wb-empty">—</p>'}
          </div>
        </div>
        ${renderGalleryHtml(f.imagenes)}
      `;
    }

    if (slide.kind === 'fase') {
      const f = slide.phase;
      return `
        <div class="ses-wb-slide-head">
          <span class="ses-wb-kicker">Fase ${slide.phaseNumber} de 5 ${blockParen ? `· ${escapeHtml(blockParen)}` : ''}</span>
          <h2>${escapeHtml(f.titulo)}</h2>
        </div>
        <div class="ses-wb-phase-body ${f.imagenes.length ? 'has-img' : ''}">
          <div class="ses-wb-panel ses-wb-panel--main">
            ${f.contenido.length
              ? `<ul class="ses-wb-bullets">${f.contenido.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`
              : '<p class="ses-wb-empty">Sin contenido para pizarra en esta fase.</p>'}
          </div>
          ${renderGalleryHtml(f.imagenes)}
        </div>
      `;
    }

    if (slide.kind === 'mision') {
      const f = slide.phase;
      const missionIdx = state.slides.findIndex((s) => s.id === 'fase_4');
      return `
        <div class="ses-wb-slide-head">
          <span class="ses-wb-kicker">Fase 4 de 5 · Escalera de retos ${blockParen ? `· ${escapeHtml(blockParen)}` : ''}</span>
          <h2>${escapeHtml(f.titulo)}</h2>
        </div>
        ${f.contenido.length
          ? `<div class="ses-wb-mission-intro">${f.contenido.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}</div>`
          : ''}
        <div class="ses-wb-ladder" role="group" aria-label="Acceso directo a los 5 niveles de reto">
          ${CHALLENGE_LEVELS.map((lvl, idx) => {
            const targetSlideIdx = missionIdx + 1 + idx;
            const r = slide.retos[lvl.key] || {};
            return `
              <button type="button" class="ses-wb-rung" data-wb-jump="${targetSlideIdx}" style="--rung-color:${lvl.colorHex}; --rung-soft:${lvl.softHex}">
                <div class="ses-wb-rung-dots">${renderDotsHtml(lvl.circles, 'md')}</div>
                <strong class="ses-wb-rung-title">${escapeHtml(r.etiqueta || lvl.etiqueta)}</strong>
                <span class="ses-wb-rung-hint">${escapeHtml(lvl.hint)}</span>
                <span class="ses-wb-rung-cta">Abrir reto →</span>
              </button>
            `;
          }).join('')}
        </div>
        ${renderGalleryHtml(f.imagenes)}
      `;
    }

    if (slide.kind === 'reto') {
      const lvl = slide.challengeMeta;
      const r = slide.reto || {};
      const missionIdx = state.slides.findIndex((s) => s.id === 'fase_4');
      return `
        <div class="ses-wb-slide-head ses-wb-slide-head--reto" style="--rung-color:${lvl.colorHex}; --rung-soft:${lvl.softHex}">
          <div class="ses-wb-reto-top">
            <button type="button" class="ses-wb-back-ladder" data-wb-jump="${missionIdx}">← Escalera de retos</button>
            <div class="ses-wb-quick-dots">
              ${CHALLENGE_LEVELS.map((other, idx) => {
                const target = missionIdx + 1 + idx;
                return `<button type="button" class="ses-wb-qchip ${other.key === lvl.key ? 'is-active' : ''}" data-wb-jump="${target}" style="--rung-color:${other.colorHex}; --rung-soft:${other.softHex}">${escapeHtml(other.etiqueta)}</button>`;
              }).join('')}
            </div>
          </div>
          <div class="ses-wb-reto-heading">
            <h2>${escapeHtml(r.etiqueta || lvl.etiqueta)}</h2>
            <div class="ses-wb-rung-dots">${renderDotsHtml(lvl.circles, 'lg')}</div>
          </div>
        </div>
        <div class="ses-wb-phase-body ${r.imagenes && r.imagenes.length ? 'has-img' : ''}">
          <div class="ses-wb-panel ses-wb-panel--main ses-wb-reto-content">
            ${escapeHtml(r.contenido || 'Sin enunciado definido para este nivel.').replace(/\n/g, '<br>')}
          </div>
          ${renderGalleryHtml(r.imagenes)}
        </div>
      `;
    }

    if (slide.kind === 'repaso') {
      const rep = slide.repaso;
      return `
        <div class="ses-wb-slide-head">
          <span class="ses-wb-kicker">Voluntario · No obligatorio</span>
          <h2>${escapeHtml(rep.etiqueta || REPASO_DEFAULT_LABEL)}</h2>
        </div>
        <div class="ses-wb-phase-body ${rep.imagenes && rep.imagenes.length ? 'has-img' : ''}">
          <div class="ses-wb-panel ses-wb-panel--main ses-wb-reto-content">
            ${escapeHtml(rep.contenido || '—').replace(/\n/g, '<br>')}
          </div>
          ${renderGalleryHtml(rep.imagenes)}
        </div>
      `;
    }

    return '';
  }

  function updateTimerDisplay() {
    if (!rootEl) return;
    const clock = rootEl.querySelector('#wb-timer-clock');
    const toggleBtn = rootEl.querySelector('#wb-timer-toggle');
    const wrap = rootEl.querySelector('#wb-timer-wrap');
    if (clock) clock.textContent = formatTimer(state.timerRemainSec);
    if (toggleBtn) toggleBtn.textContent = state.timerRunning ? 'Pausar' : 'Iniciar';
    if (wrap) {
      wrap.classList.toggle('is-warn', state.timerTotalSec > 0 && state.timerRemainSec > 0 && state.timerRemainSec <= 60);
      wrap.classList.toggle('is-done', state.timerTotalSec > 0 && state.timerRemainSec === 0);
    }
  }

  function toggleTimer() {
    if (state.timerTotalSec <= 0) {
      state.timerTotalSec = 300;
      state.timerRemainSec = 300;
    }
    if (state.timerRunning) {
      clearTimerInterval();
      state.timerRunning = false;
      updateTimerDisplay();
      return;
    }
    state.timerRunning = true;
    clearTimerInterval();
    state.timerInterval = setInterval(() => {
      if (state.timerRemainSec > 0) {
        state.timerRemainSec -= 1;
      }
      if (state.timerRemainSec <= 0) {
        state.timerRemainSec = 0;
        state.timerRunning = false;
        clearTimerInterval();
      }
      updateTimerDisplay();
    }, 1000);
    updateTimerDisplay();
  }

  function render() {
    if (!rootEl || !state.open) return;
    const slide = state.slides[state.index];
    const total = state.slides.length;
    const pct = total > 1 ? ((state.index) / (total - 1)) * 100 : 100;
    const fontCls = state.typography === 'dua'
      ? 'ses-font-dua-large'
      : state.typography === 'sans'
        ? 'ses-font-sans'
        : 'ses-font-imprenta';

    rootEl.className = `ses-wb-overlay ${state.darkMode ? 'is-dark' : 'is-light'} ${fontCls}`;
    rootEl.innerHTML = `
      <div class="ses-wb-frame">
        <div class="ses-wb-topbar">
          <div class="ses-wb-top-left">
            <button type="button" id="wb-btn-close" class="ses-wb-ctrl" aria-label="Salir de la pizarra">✕ Salir</button>
            <span class="ses-wb-slide-label">${escapeHtml(slide ? slide.label : '')}</span>
          </div>

          <div class="ses-wb-top-center" id="wb-timer-wrap" aria-label="Temporizador de fase">
            <span id="wb-timer-clock" class="ses-wb-clock">${formatTimer(state.timerRemainSec)}</span>
            <button type="button" id="wb-timer-toggle" class="ses-wb-ctrl ses-wb-ctrl--sm">${state.timerRunning ? 'Pausar' : 'Iniciar'}</button>
            <button type="button" id="wb-timer-add" class="ses-wb-ctrl ses-wb-ctrl--sm" title="Añadir 1 minuto">+1m</button>
            <button type="button" id="wb-timer-reset" class="ses-wb-ctrl ses-wb-ctrl--sm" title="Reiniciar temporizador">↺</button>
          </div>

          <div class="ses-wb-top-right">
            <select id="wb-typo-select" class="ses-wb-ctrl ses-wb-ctrl--sm" aria-label="Tipografía escolar">
              <option value="imprenta" ${state.typography === 'imprenta' ? 'selected' : ''}>Imprenta</option>
              <option value="sans" ${state.typography === 'sans' ? 'selected' : ''}>Sans</option>
              <option value="dua" ${state.typography === 'dua' ? 'selected' : ''}>DUA +20%</option>
            </select>
            <button type="button" id="wb-btn-theme" class="ses-wb-ctrl ses-wb-ctrl--sm" title="Alternar claro/oscuro proyector">${state.darkMode ? '☀ Claro' : '☾ Oscuro'}</button>
            <button type="button" id="wb-btn-fullscreen" class="ses-wb-ctrl ses-wb-ctrl--sm" title="Pantalla completa">⛶</button>
          </div>
        </div>

        <div class="ses-wb-canvas-wrap">
          <div class="ses-wb-stage">
            <div class="ses-wb-slide-body">
              ${renderSlideContent(slide)}
            </div>
          </div>
        </div>

        <div class="ses-wb-bottombar">
          <button type="button" id="wb-btn-prev" class="ses-wb-nav-btn" ${state.index === 0 ? 'disabled' : ''}>← Anterior</button>
          <div class="ses-wb-progress-wrap">
            <div class="ses-wb-progress-bar"><span style="width:${pct.toFixed(1)}%"></span></div>
            <span class="ses-wb-counter">${state.index + 1} / ${total}</span>
          </div>
          <button type="button" id="wb-btn-next" class="ses-wb-nav-btn ses-wb-nav-btn--primary" ${state.index >= total - 1 ? 'disabled' : ''}>Siguiente →</button>
        </div>
      </div>
    `;

    rootEl.querySelector('#wb-btn-close')?.addEventListener('click', close);
    rootEl.querySelector('#wb-btn-prev')?.addEventListener('click', () => go(state.index - 1));
    rootEl.querySelector('#wb-btn-next')?.addEventListener('click', () => go(state.index + 1));
    rootEl.querySelector('#wb-timer-toggle')?.addEventListener('click', toggleTimer);
    rootEl.querySelector('#wb-timer-add')?.addEventListener('click', () => {
      state.timerTotalSec += 60;
      state.timerRemainSec += 60;
      updateTimerDisplay();
    });
    rootEl.querySelector('#wb-timer-reset')?.addEventListener('click', () => resetTimerForCurrentSlide({ force: true }) || updateTimerDisplay());
    rootEl.querySelector('#wb-btn-theme')?.addEventListener('click', () => {
      state.darkMode = !state.darkMode;
      render();
    });
    rootEl.querySelector('#wb-typo-select')?.addEventListener('change', (e) => {
      state.typography = e.target.value;
      render();
    });
    rootEl.querySelector('#wb-btn-fullscreen')?.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        rootEl.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
    rootEl.querySelectorAll('[data-wb-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-wb-jump'));
        if (Number.isFinite(idx)) go(idx);
      });
    });

    updateTimerDisplay();
  }

  function go(nextIdx) {
    if (nextIdx < 0 || nextIdx >= state.slides.length) return;
    state.index = nextIdx;
    resetTimerForCurrentSlide({ force: false });
    render();
  }

  function onKeyDown(ev) {
    if (!state.open) return;
    if (ev.target && /INPUT|TEXTAREA|SELECT/.test(ev.target.tagName)) return;
    if (ev.key === 'ArrowRight' || ev.key === 'PageDown') {
      ev.preventDefault();
      go(state.index + 1);
    } else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') {
      ev.preventDefault();
      go(state.index - 1);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      close();
    }
  }

  function open(session) {
    if (!rootEl || !session) return;
    state.session = session;
    state.slides = buildSlidesFromSession(session);
    state.index = 0;
    state.darkMode = false; // Siempre arranca en claro alto contraste para proyector
    state.typography = isYear2Course(session.portada && session.portada.curso) ? 'imprenta' : 'sans';
    state.lastPhaseId = null;
    state.open = true;
    resetTimerForCurrentSlide({ force: true });
    document.body.classList.add('ses-wb-open');
    rootEl.classList.remove('hidden');
    document.addEventListener('keydown', onKeyDown);
    render();
  }

  function close() {
    state.open = false;
    clearTimerInterval();
    state.timerRunning = false;
    document.body.classList.remove('ses-wb-open');
    document.removeEventListener('keydown', onKeyDown);
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    if (rootEl) {
      rootEl.classList.add('hidden');
      rootEl.innerHTML = '';
    }
  }

  return { open, close, go, isOpen: () => state.open };
}
