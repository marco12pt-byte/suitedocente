// =====================================================================
// SuiteDocente · Utilidades y tema compartido para Chart.js 4.4.3
// ES module puro sin dependencias. Lee variables CSS semánticas de
// shared/charts-theme.css para adaptarse automáticamente a claro/oscuro.
// =====================================================================

const CSS_ID = 'sd-charts-theme-css';

/** Orden obligatorio de capas en Chart.js (menor = más al frente). */
export const CHART_LAYERS = Object.freeze({
  LINE_PRIMARY: 1,
  LINE_REFERENCE: 2,
  BAR_PRIMARY: 3,
  BAR_SECONDARY: 4
});

export function ensureChartsThemeStylesheet() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(CSS_ID)) return;
  const href = new URL('./charts-theme.css', import.meta.url).href;
  const exists = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
    .some((link) => link.href === href);
  if (exists) return;

  const link = document.createElement('link');
  link.id = CSS_ID;
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

// Auto-cargar hoja de estilos compartida al importar el módulo.
ensureChartsThemeStylesheet();

function readCssVar(styles, name, fallback) {
  if (!styles) return fallback;
  const v = styles.getPropertyValue(name);
  return v && v.trim() ? v.trim() : fallback;
}

/**
 * Lee los tokens semánticos actuales (:root o html.dark) para Chart.js.
 */
export function getChartTheme() {
  const isDark = typeof document !== 'undefined' && (
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    document.documentElement.classList.contains('dark')
  );
  const styles = typeof window !== 'undefined' && typeof document !== 'undefined'
    ? window.getComputedStyle(document.documentElement)
    : null;

  const surface = readCssVar(styles, '--sd-chart-surface', isDark ? '#18181b' : '#ffffff');
  const surfaceAlt = readCssVar(styles, '--sd-chart-surface-alt', isDark ? '#27272a' : '#f8fafc');
  const border = readCssVar(styles, '--sd-chart-border', isDark ? '#3f3f46' : '#dbe3f0');
  const text = readCssVar(styles, '--sd-chart-text', isDark ? '#f4f4f5' : '#0f172a');
  const muted = readCssVar(styles, '--sd-chart-muted', isDark ? '#a1a1aa' : '#64748b');
  const grid = readCssVar(styles, '--sd-chart-grid', isDark ? 'rgba(244,244,245,0.09)' : 'rgba(15,23,42,0.08)');
  const tick = readCssVar(styles, '--sd-chart-tick', isDark ? '#cbd5e1' : '#475569');

  const primary = readCssVar(styles, '--sd-chart-primary', isDark ? '#60a5fa' : '#2563eb');
  const primarySoft = readCssVar(styles, '--sd-chart-primary-soft', isDark ? 'rgba(96,165,250,0.18)' : 'rgba(37,99,235,0.14)');
  const secondary = readCssVar(styles, '--sd-chart-secondary', isDark ? '#34d399' : '#059669');
  const secondarySoft = readCssVar(styles, '--sd-chart-secondary-soft', isDark ? 'rgba(52,211,153,0.18)' : 'rgba(5,150,105,0.14)');
  const accent = readCssVar(styles, '--sd-chart-accent', isDark ? '#a78bfa' : '#7c3aed');
  const accentSoft = readCssVar(styles, '--sd-chart-accent-soft', isDark ? 'rgba(167,139,250,0.18)' : 'rgba(124,58,237,0.14)');
  const ref = readCssVar(styles, '--sd-chart-ref', isDark ? '#94a3b8' : '#64748b');
  const threshold = readCssVar(styles, '--sd-chart-threshold', isDark ? '#fbbf24' : '#d97706');
  const thresholdSoft = readCssVar(styles, '--sd-chart-threshold-soft', isDark ? 'rgba(251,191,36,0.16)' : 'rgba(217,119,6,0.12)');

  const bandColors = {
    IN: readCssVar(styles, '--sd-band-in', isDark ? '#fb7185' : '#e11d48'),
    SU: readCssVar(styles, '--sd-band-su', isDark ? '#fbbf24' : '#d97706'),
    BI: readCssVar(styles, '--sd-band-bi', isDark ? '#38bdf8' : '#0ea5e9'),
    NT: readCssVar(styles, '--sd-band-nt', isDark ? '#60a5fa' : '#2563eb'),
    SB: readCssVar(styles, '--sd-band-sb', isDark ? '#34d399' : '#059669')
  };

  const oral = readCssVar(styles, '--sd-oral', isDark ? '#2dd4bf' : '#0d9488');
  const escrita = readCssVar(styles, '--sd-escrita', isDark ? '#818cf8' : '#4f46e5');
  const prod = readCssVar(styles, '--sd-prod', isDark ? '#38bdf8' : '#0284c7');
  const coop = readCssVar(styles, '--sd-coop', isDark ? '#34d399' : '#059669');
  const ppm = readCssVar(styles, '--sd-ppm', isDark ? '#a78bfa' : '#7c3aed');
  const acc = readCssVar(styles, '--sd-acc', isDark ? '#34d399' : '#10b981');
  const pos = readCssVar(styles, '--sd-pos', isDark ? '#34d399' : '#10b981');
  const neu = readCssVar(styles, '--sd-neu', isDark ? '#a8a29e' : '#78716c');
  const att = readCssVar(styles, '--sd-att', isDark ? '#fb7185' : '#e11d48');

  const categoryPalette = isDark
    ? ['#60a5fa', '#34d399', '#a78bfa', '#fbbf24', '#38bdf8', '#fb7185', '#2dd4bf', '#94a3b8']
    : ['#2563eb', '#059669', '#7c3aed', '#d97706', '#0ea5e9', '#e11d48', '#0d9488', '#64748b'];

  return {
    isDark,
    surface,
    surfaceAlt,
    border,
    text,
    muted,
    grid,
    tick,
    primary,
    primarySoft,
    secondary,
    secondarySoft,
    accent,
    accentSoft,
    ref,
    threshold,
    thresholdSoft,
    bandColors,
    oral,
    escrita,
    prod,
    coop,
    ppm,
    acc,
    pos,
    neu,
    att,
    categoryPalette,
    fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
  };
}

/** Distingue estrictamente números finitos reales (incluido el 0) de null/undefined/NaN. */
export function isValidScore(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Media aritmética de valores numéricos válidos; devuelve null si no hay ningún dato real. */
export function meanOrNull(values, decimals = 2) {
  if (!Array.isArray(values)) return null;
  const nums = values.filter(isValidScore);
  if (!nums.length) return null;
  const avg = nums.reduce((acc, n) => acc + n, 0) / nums.length;
  const factor = Math.pow(10, decimals);
  return Math.round(avg * factor) / factor;
}

/** Formatea un número en español (coma decimal) o devuelve '—' si es sin dato. */
export function formatDecimal(v, decimals = 2, fallback = '—') {
  if (!isValidScore(v)) return fallback;
  return v.toFixed(decimals).replace('.', ',');
}

/** Formatea un signo menos tipográfico y coma decimal para deltas. */
export function formatDelta(delta, { unit = 'pts', decimals = 1, flatThreshold = 0.05 } = {}) {
  if (!isValidScore(delta)) return '—';
  if (Math.abs(delta) < flatThreshold) return 'estable';
  const sign = delta > 0 ? '+' : '−';
  const absStr = Math.abs(delta).toFixed(decimals).replace('.', ',');
  return unit ? `${sign}${absStr} ${unit}` : `${sign}${absStr}`;
}

/**
 * Calcula la tendencia comparando el último valor válido frente al anterior válido.
 * Si hay menos de 2 puntos válidos, devuelve status 'insufficient'.
 */
export function computeTrend(orderedValues, { unit = 'pts', decimals = 1, flatThreshold = 0.05 } = {}) {
  const valid = Array.isArray(orderedValues) ? orderedValues.filter(isValidScore) : [];
  if (valid.length < 2) {
    return {
      status: 'insufficient',
      delta: null,
      text: '—',
      subtext: 'Se necesitan ≥2 fechas'
    };
  }
  const prev = valid[valid.length - 2];
  const last = valid[valid.length - 1];
  const delta = last - prev;
  if (Math.abs(delta) < flatThreshold) {
    return {
      status: 'flat',
      delta: 0,
      text: 'estable',
      subtext: `${formatDecimal(prev, decimals)} → ${formatDecimal(last, decimals)}`
    };
  }
  return {
    status: delta > 0 ? 'up' : 'down',
    delta,
    text: formatDelta(delta, { unit, decimals, flatThreshold }),
    subtext: `${formatDecimal(prev, decimals)} → ${formatDecimal(last, decimals)}`
  };
}

/** Escapa texto seguro para insertar en innerHTML. */
function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renderiza una banda KPI compacta de hasta 4 tarjetas con estética unificada.
 * Cada item: { label, value, badge?, badgeType?: 'up'|'down'|'flat'|'muted', sub?, valueColor? }
 */
export function renderKpiStrip(containerEl, items = []) {
  if (!containerEl) return;
  containerEl.innerHTML = items.map((item) => {
    const badgeHtml = item.badge
      ? `<span class="sd-trend-badge is-${esc(item.badgeType || 'flat')}">${esc(item.badge)}</span>`
      : '';
    const styleAttr = item.valueColor ? ` style="color:${esc(item.valueColor)}"` : '';
    return (
      `<div class="sd-kpi-card">` +
        `<div class="sd-kpi-label">${esc(item.label)}</div>` +
        `<div class="sd-kpi-value-row">` +
          `<span class="sd-kpi-value"${styleAttr}>${esc(item.value ?? '—')}</span>` +
          badgeHtml +
        `</div>` +
        (item.sub ? `<div class="sd-kpi-sub">${esc(item.sub)}</div>` : '') +
      `</div>`
    );
  }).join('');
}

/**
 * Muestra un estado vacío elegante y oculta el <canvas>, o viceversa.
 * Si `messageOrNull` es string, activa el estado vacío.
 * También admite `{ title, text }`.
 */
export function setChartEmptyState(canvasEl, emptyEl, messageOrNull) {
  if (!canvasEl && !emptyEl) return;
  const isEmpty = Boolean(messageOrNull);
  if (canvasEl) {
    canvasEl.style.display = isEmpty ? 'none' : 'block';
  }
  if (emptyEl) {
    emptyEl.style.display = isEmpty ? 'flex' : 'none';
    if (isEmpty) {
      if (typeof messageOrNull === 'object') {
        const title = messageOrNull.title ? `<strong>${esc(messageOrNull.title)}</strong>` : '';
        const text = messageOrNull.text ? `<span>${esc(messageOrNull.text)}</span>` : '';
        emptyEl.innerHTML = `${title}${text}`;
      } else {
        emptyEl.innerHTML = `<span>${esc(messageOrNull)}</span>`;
      }
    }
  }
}

/** Helper para dataset de línea principal siempre por delante de barras. */
export function createLineDataset({
  label,
  data,
  color,
  backgroundColor,
  yAxisID = 'y',
  order = CHART_LAYERS.LINE_PRIMARY,
  tension = 0.25,
  pointRadius = 4.5,
  fill = false,
  borderDash,
  pointBorderColor,
  spanGaps = false,
  extra = {}
}) {
  const theme = getChartTheme();
  const c = color || theme.primary;
  return {
    type: 'line',
    label,
    data,
    borderColor: c,
    backgroundColor: backgroundColor || c,
    borderWidth: 2.5,
    borderDash: borderDash || undefined,
    tension,
    fill,
    spanGaps,
    clip: false,
    pointRadius,
    pointHoverRadius: Math.max(pointRadius + 2.5, 6.5),
    pointBackgroundColor: c,
    pointBorderColor: pointBorderColor || theme.surface,
    pointBorderWidth: 2,
    yAxisID,
    order,
    ...extra
  };
}

/** Helper para línea discontinua de referencia (media del grupo). */
export function createRefLineDataset({
  label = 'Media del grupo',
  data,
  color,
  yAxisID = 'y',
  order = CHART_LAYERS.LINE_REFERENCE,
  borderDash = [6, 4],
  pointRadius = 3.5,
  spanGaps = false,
  extra = {}
}) {
  const theme = getChartTheme();
  const c = color || theme.ref;
  return {
    type: 'line',
    label,
    data,
    borderColor: c,
    backgroundColor: c,
    borderWidth: 2,
    borderDash,
    tension: 0.2,
    fill: false,
    spanGaps,
    clip: false,
    pointRadius,
    pointHoverRadius: Math.max(pointRadius + 2, 5.5),
    pointBackgroundColor: theme.surface,
    pointBorderColor: c,
    pointBorderWidth: 2,
    yAxisID,
    order,
    ...extra
  };
}

/** Helper para dataset de barra proporcionada detrás de las líneas. */
export function createBarDataset({
  label,
  data,
  backgroundColor,
  borderColor,
  borderWidth = 0,
  yAxisID = 'y',
  order = CHART_LAYERS.BAR_PRIMARY,
  maxBarThickness = 36,
  borderRadius = 6,
  extra = {}
}) {
  const theme = getChartTheme();
  return {
    type: 'bar',
    label,
    data,
    backgroundColor: backgroundColor || theme.primary,
    borderColor: borderColor || undefined,
    borderWidth,
    borderRadius,
    maxBarThickness,
    yAxisID,
    order,
    ...extra
  };
}

/**
 * Plugin Chart.js `sdReference` que dibuja en `beforeDatasetsDraw` (siempre
 * DETRÁS de puntos y líneas de datos) líneas y franjas de referencia.
 *
 * Opciones en `options.plugins.sdReference`:
 *   - lines: [{ axis: 'y'|'x', value, color, dash, width, label }]
 *   - bands: [{ axis: 'y'|'x', min, max, fillColor, borderColor, label }]
 */
export const sdReferencePlugin = {
  id: 'sdReference',
  beforeDatasetsDraw(chart, _args, pluginOptions) {
    if (!pluginOptions || typeof pluginOptions !== 'object') return;
    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales) return;

    const theme = getChartTheme();
    const bands = Array.isArray(pluginOptions.bands) ? pluginOptions.bands : [];
    const lines = Array.isArray(pluginOptions.lines) ? pluginOptions.lines : [];

    ctx.save();

    // 1. Franjas orientativas (ej. rango PPM del curso)
    bands.forEach((b) => {
      const axisKey = b.scaleID || b.axis || 'y';
      const scale = scales[axisKey];
      if (!scale || !isValidScore(b.min) || !isValidScore(b.max)) return;

      const isVerticalScale = scale.axis === 'y';
      if (isVerticalScale) {
        const yTop = Math.max(chartArea.top, scale.getPixelForValue(b.max));
        const yBot = Math.min(chartArea.bottom, scale.getPixelForValue(b.min));
        if (yBot <= yTop) return;
        ctx.fillStyle = b.fillColor || theme.thresholdSoft;
        ctx.fillRect(chartArea.left, yTop, chartArea.right - chartArea.left, yBot - yTop);
        if (b.borderColor) {
          ctx.strokeStyle = b.borderColor;
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(chartArea.left, yTop);
          ctx.lineTo(chartArea.right, yTop);
          ctx.moveTo(chartArea.left, yBot);
          ctx.lineTo(chartArea.right, yBot);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (b.label) {
          ctx.font = `600 10px ${theme.fontFamily}`;
          ctx.fillStyle = b.labelColor || theme.muted;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillText(b.label, chartArea.right - 6, yTop + 4);
        }
      } else {
        const xLeft = Math.max(chartArea.left, scale.getPixelForValue(b.min));
        const xRight = Math.min(chartArea.right, scale.getPixelForValue(b.max));
        if (xRight <= xLeft) return;
        ctx.fillStyle = b.fillColor || theme.thresholdSoft;
        ctx.fillRect(xLeft, chartArea.top, xRight - xLeft, chartArea.bottom - chartArea.top);
      }
    });

    // 2. Líneas de umbral (ej. aprobado 5,0)
    lines.forEach((l) => {
      const axisKey = l.scaleID || l.axis || 'y';
      const scale = scales[axisKey];
      if (!scale || !isValidScore(l.value)) return;

      const isVerticalScale = scale.axis === 'y';
      ctx.strokeStyle = l.color || theme.threshold;
      ctx.lineWidth = l.width || 1.4;
      ctx.setLineDash(l.dash || [5, 5]);
      ctx.beginPath();

      if (isVerticalScale) {
        const y = scale.getPixelForValue(l.value);
        if (y < chartArea.top - 1 || y > chartArea.bottom + 1) {
          ctx.setLineDash([]);
          return;
        }
        ctx.moveTo(chartArea.left, y);
        ctx.lineTo(chartArea.right, y);
        ctx.stroke();
        if (l.label) {
          ctx.setLineDash([]);
          ctx.font = `600 10px ${theme.fontFamily}`;
          ctx.fillStyle = l.color || theme.threshold;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText(l.label, chartArea.right - 4, y - 3);
        }
      } else {
        const x = scale.getPixelForValue(l.value);
        if (x < chartArea.left - 1 || x > chartArea.right + 1) {
          ctx.setLineDash([]);
          return;
        }
        ctx.moveTo(x, chartArea.top);
        ctx.lineTo(x, chartArea.bottom);
        ctx.stroke();
        if (l.label) {
          ctx.setLineDash([]);
          ctx.font = `600 10px ${theme.fontFamily}`;
          ctx.fillStyle = l.color || theme.threshold;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(l.label, x + 4, chartArea.top + 2);
        }
      }
      ctx.setLineDash([]);
    });

    ctx.restore();
  }
};

/**
 * Opciones base comunes para todas las gráficas Chart.js de SuiteDocente.
 */
export function baseChartOptions(theme, overrides = {}) {
  const base = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: {
      mode: 'index',
      intersect: false
    },
    layout: {
      padding: { top: 8, right: 6, bottom: 2, left: 2 }
    },
    plugins: {
      legend: {
        display: true,
        position: 'bottom',
        labels: {
          color: theme.tick,
          boxWidth: 11,
          boxHeight: 11,
          padding: 12,
          usePointStyle: true,
          font: { size: 11, family: theme.fontFamily }
        }
      },
      tooltip: {
        backgroundColor: theme.isDark ? 'rgba(24,24,27,0.96)' : 'rgba(15,23,42,0.94)',
        titleColor: '#f8fafc',
        bodyColor: '#e2e8f0',
        borderColor: theme.isDark ? '#3f3f46' : 'rgba(255,255,255,0.12)',
        borderWidth: 1,
        padding: 10,
        cornerRadius: 8
      }
    }
  };

  return deepMerge(base, overrides);
}

function deepMerge(target, source) {
  const out = { ...target };
  if (!source || typeof source !== 'object') return out;
  Object.keys(source).forEach((key) => {
    const sv = source[key];
    const tv = out[key];
    if (sv && typeof sv === 'object' && !Array.isArray(sv) && tv && typeof tv === 'object' && !Array.isArray(tv)) {
      out[key] = deepMerge(tv, sv);
    } else if (sv !== undefined) {
      out[key] = sv;
    }
  });
  return out;
}

/** Devuelve la nota oficial Art. 22.2 a partir de una calificación 0-10. */
export function getOfficialBandCode(score) {
  if (!isValidScore(score)) return '—';
  if (score >= 9) return 'SB';
  if (score >= 7) return 'NT';
  if (score >= 6) return 'BI';
  if (score >= 5) return 'SU';
  return 'IN';
}

/** Helper corto para formatear fecha YYYY-MM-DD o epoch ms como dd/mm. */
export function formatShortDate(input) {
  const d = typeof input === 'number' ? new Date(input) : new Date(String(input || ''));
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
}

/** Devuelve YYYY-MM-DD local de un Date o epoch ms. */
export function toDateKey(input) {
  const d = typeof input === 'number' ? new Date(input) : (input instanceof Date ? input : new Date(String(input || '')));
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}
