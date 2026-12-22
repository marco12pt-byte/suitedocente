// =====================================================================
// SuiteDocente · Gestor compartido de tema (system / light / dark)
// Persistencia única en localStorage (`suitedocente_theme`), sincronización
// entre pestañas (`storage`) y actualización en caliente de Chart.js.
// =====================================================================

export const THEME_STORAGE_KEY = 'suitedocente_theme';
const VALID_MODES = new Set(['system', 'light', 'dark']);
const CSS_ID = 'sd-theme-css';

const MODE_LABELS = Object.freeze({
  light: 'Claro',
  dark: 'Oscuro',
  system: 'Auto'
});

const MODE_DESCRIPTIONS = Object.freeze({
  light: 'Tema claro',
  dark: 'Tema oscuro',
  system: 'Tema automático (sistema)'
});

const SVG_NS = 'http://www.w3.org/2000/svg';
const listeners = new Set();
let initialized = false;
let mediaQuery = null;

function normalizeMode(raw) {
  return VALID_MODES.has(raw) ? raw : 'system';
}

function getSystemPrefersDark() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function getThemeMode() {
  try {
    return normalizeMode(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

export function getEffectiveTheme(mode = getThemeMode()) {
  const safe = normalizeMode(mode);
  if (safe === 'system') return getSystemPrefersDark() ? 'dark' : 'light';
  return safe;
}

export function isDarkTheme() {
  return getEffectiveTheme() === 'dark';
}

function ensureThemeStylesheet() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(CSS_ID)) return;
  const href = new URL('./theme.css', import.meta.url).href;
  const alreadyLoaded = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
    .some((link) => link.href === href);
  if (alreadyLoaded) return;

  const link = document.createElement('link');
  link.id = CSS_ID;
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

function updateMetaThemeColor(effective) {
  if (typeof document === 'undefined') return;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  if (!meta.dataset.lightColor) {
    meta.dataset.lightColor = meta.getAttribute('content') || '#1e3a8a';
  }
  meta.setAttribute('content', effective === 'dark' ? '#0f172a' : meta.dataset.lightColor);
}

export function getNextThemeMode(currentMode = getThemeMode()) {
  const safe = normalizeMode(currentMode);
  const sysDark = getSystemPrefersDark();
  if (safe === 'system') return sysDark ? 'light' : 'dark';
  if (sysDark) {
    return safe === 'light' ? 'dark' : 'system';
  }
  return safe === 'dark' ? 'light' : 'system';
}

function syncToggleButton(btn, mode = getThemeMode(), effective = getEffectiveTheme(mode)) {
  if (!btn) return;
  const next = getNextThemeMode(mode);
  const desc = MODE_DESCRIPTIONS[mode] || MODE_DESCRIPTIONS.system;
  const nextDesc = MODE_DESCRIPTIONS[next] || MODE_DESCRIPTIONS.system;
  const labelText = MODE_LABELS[mode] || MODE_LABELS.system;

  btn.setAttribute('data-theme-mode', mode);
  btn.setAttribute('data-effective-theme', effective);
  btn.setAttribute('aria-label', `${desc} activo (${effective === 'dark' ? 'oscuro' : 'claro'}). Cambiar a ${nextDesc.toLowerCase()}.`);
  btn.setAttribute('title', `${desc}${mode === 'system' ? ` · ahora ${effective === 'dark' ? 'oscuro' : 'claro'}` : ''} — clic para ${nextDesc.toLowerCase()}`);

  const lbl = btn.querySelector('.sd-theme-label');
  if (lbl) lbl.textContent = labelText;
}

function syncAllToggleButtons(mode, effective) {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.sd-theme-toggle').forEach((btn) => {
    syncToggleButton(btn, mode, effective);
  });
}

function notifyThemeChange(mode, effective) {
  const detail = { mode, effective, isDark: effective === 'dark' };
  listeners.forEach((cb) => {
    try {
      cb(detail);
    } catch {
      // Evitar que un listener defectuoso bloquee el resto
    }
  });
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('suitedocente:themechange', { detail }));
  }
}

export function applyDocumentTheme(mode = getThemeMode()) {
  const safe = normalizeMode(mode);
  const effective = getEffectiveTheme(safe);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('data-theme', effective);
    root.setAttribute('data-theme-mode', safe);
    root.classList.toggle('dark', effective === 'dark');
    updateMetaThemeColor(effective);
    syncAllToggleButtons(safe, effective);
  }
  return effective;
}

export function setTheme(mode, { persist = true, notify = true } = {}) {
  const safe = normalizeMode(mode);
  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, safe);
    } catch {
      // Almacenamiento bloqueado o sin cuota
    }
  }
  const effective = applyDocumentTheme(safe);
  if (notify) notifyThemeChange(safe, effective);
  return effective;
}

export function cycleTheme() {
  return setTheme(getNextThemeMode(getThemeMode()));
}

export function onThemeChange(callback) {
  if (typeof callback !== 'function') return () => {};
  listeners.add(callback);
  return () => listeners.delete(callback);
}

function createSvgIcon(className, paths) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.85');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `sd-theme-icon ${className}`);

  paths.forEach(({ tag, attrs }) => {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
    svg.appendChild(node);
  });
  return svg;
}

export function createThemeToggleButton({ variant = 'switcher', showLabel = true } = {}) {
  initTheme();

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `sd-theme-toggle sd-theme-toggle--${variant}`;

  // Sol (claro)
  btn.appendChild(createSvgIcon('sd-theme-icon--light', [
    { tag: 'circle', attrs: { cx: 12, cy: 12, r: 4 } },
    { tag: 'path', attrs: { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41' } }
  ]));

  // Luna (oscuro)
  btn.appendChild(createSvgIcon('sd-theme-icon--dark', [
    { tag: 'path', attrs: { d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' } }
  ]));

  // Monitor (automático / sistema)
  btn.appendChild(createSvgIcon('sd-theme-icon--system', [
    { tag: 'rect', attrs: { x: 2.5, y: 3.5, width: 19, height: 13, rx: 2 } },
    { tag: 'path', attrs: { d: 'M8 20.5h8M12 16.5v4' } }
  ]));

  if (showLabel) {
    const label = document.createElement('span');
    label.className = 'sd-theme-label';
    btn.appendChild(label);
  }

  syncToggleButton(btn);
  btn.addEventListener('click', () => {
    cycleTheme();
  });

  return btn;
}

export function initTheme() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  ensureThemeStylesheet();

  if (!initialized) {
    initialized = true;

    window.addEventListener('storage', (ev) => {
      if (ev.key !== THEME_STORAGE_KEY && ev.key !== null) return;
      const mode = getThemeMode();
      const effective = applyDocumentTheme(mode);
      notifyThemeChange(mode, effective);
    });

    if (window.matchMedia) {
      mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handleMediaChange = () => {
        if (getThemeMode() !== 'system') return;
        const effective = applyDocumentTheme('system');
        notifyThemeChange('system', effective);
      };
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', handleMediaChange);
      } else if (typeof mediaQuery.addListener === 'function') {
        mediaQuery.addListener(handleMediaChange);
      }
    }

    // Forzar siempre paleta clara al imprimir (evita utilidades dark:* de Tailwind en PDF/papel)
    let forcedLightForPrint = false;
    window.addEventListener('beforeprint', () => {
      if (!isDarkTheme()) return;
      forcedLightForPrint = true;
      const root = document.documentElement;
      root.setAttribute('data-theme', 'light');
      root.classList.remove('dark');
      notifyThemeChange(getThemeMode(), 'light');
    });
    window.addEventListener('afterprint', () => {
      if (!forcedLightForPrint) return;
      forcedLightForPrint = false;
      const mode = getThemeMode();
      const effective = applyDocumentTheme(mode);
      notifyThemeChange(mode, effective);
    });
  }

  applyDocumentTheme(getThemeMode());

  window.SuiteTheme = Object.freeze({
    storageKey: THEME_STORAGE_KEY,
    getThemeMode,
    getEffectiveTheme,
    isDarkTheme,
    setTheme,
    cycleTheme,
    onThemeChange,
    createThemeToggleButton,
    applyDocumentTheme
  });
}

// Auto-inicializar al importar el módulo
initTheme();
