// =====================================================================
// SuiteDocente · App Switcher compartido (barra superior discreta)
// Navegación táctil de un toque entre apps, portada y /alumnado/.
// Se oculta automáticamente en @media print.
// =====================================================================

import {
  CORE_TOOL,
  detectCurrentSlug,
  getResolvedSuiteApps,
  resolveSuiteUrl
} from './apps-registry.js';

const CSS_ID = 'sd-app-switcher-css';

function ensureStylesheet() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(CSS_ID)) return;
  const href = new URL('./app-switcher.css', import.meta.url).href;
  const alreadyLoaded = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
    .some(link => link.href === href);
  if (alreadyLoaded) return;

  const link = document.createElement('link');
  link.id = CSS_ID;
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

function createEl(tag, className = '', attrs = {}) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  Object.entries(attrs).forEach(([k, v]) => {
    if (v !== null && v !== undefined && v !== false) {
      el.setAttribute(k, v === true ? '' : String(v));
    }
  });
  return el;
}

/**
 * Monta la barra superior de navegación de SuiteDocente de forma idempotente.
 * @param {object} [options]
 * @param {string} [options.currentSlug] Slug activo (si se omite se detecta por URL).
 * @param {HTMLElement} [options.container] Contenedor donde insertar (por defecto al inicio de `document.body`).
 * @param {boolean} [options.showCoreButton=true] Mostrar botón rápido «Alumnado y apoyos».
 * @param {() => void} [options.onOpenCore] Callback opcional para abrir modal en lugar de navegar.
 */
export function mountAppSwitcher(options = {}) {
  if (typeof document === 'undefined') return null;

  const existing = document.querySelector('nav.sd-switcher');
  if (existing) return existing;

  ensureStylesheet();

  const currentSlug = options.currentSlug || detectCurrentSlug();
  const showCoreButton = options.showCoreButton !== false;
  const apps = getResolvedSuiteApps();
  const rootHref = resolveSuiteUrl('');
  const coreHref = resolveSuiteUrl(CORE_TOOL.relPath);

  const nav = createEl('nav', 'sd-switcher', {
    'aria-label': 'Navegación rápida de SuiteDocente',
    'data-sd-current': currentSlug
  });
  const inner = createEl('div', 'sd-switcher-inner');
  const left = createEl('div', 'sd-switcher-left');
  const right = createEl('div', 'sd-switcher-right');

  // Enlace a portada raíz
  const brand = createEl('a', 'sd-switcher-brand', {
    href: rootHref,
    title: 'Volver a la portada de SuiteDocente',
    'aria-current': currentSlug === 'root' ? 'page' : null
  });
  brand.appendChild(createEl('span', 'sd-switcher-brand-dot', { 'aria-hidden': 'true' }));
  const brandText = createEl('span', 'sd-switcher-brand-text');
  brandText.textContent = 'SuiteDocente';
  brand.appendChild(brandText);
  const brandHomeHint = createEl('span', '', { 'aria-hidden': 'true' });
  brandHomeHint.textContent = '⌂';
  brandHomeHint.style.fontSize = '0.95rem';
  brand.appendChild(brandHomeHint);
  left.appendChild(brand);

  left.appendChild(createEl('span', 'sd-switcher-divider', { 'aria-hidden': 'true' }));

  // Enlaces directos en escritorio ancho
  const linksWrap = createEl('div', 'sd-switcher-links', { role: 'list' });
  apps.forEach(app => {
    const a = createEl('a', 'sd-switcher-link', {
      href: app.href,
      title: app.name,
      role: 'listitem',
      'aria-current': currentSlug === app.slug ? 'page' : null
    });
    const dot = createEl('span', 'sd-switcher-link-accent', { 'aria-hidden': 'true' });
    dot.style.backgroundColor = app.accent;
    a.appendChild(dot);
    const label = createEl('span');
    label.textContent = app.shortName;
    a.appendChild(label);
    linksWrap.appendChild(a);
  });
  left.appendChild(linksWrap);

  // Botón desplegable táctil para tablet / móvil
  const toggleBtn = createEl('button', 'sd-switcher-toggle', {
    type: 'button',
    'aria-expanded': 'false',
    'aria-controls': 'sd-switcher-popover',
    'aria-haspopup': 'dialog'
  });
  toggleBtn.textContent = `Apps (${apps.length}) ▾`;
  left.appendChild(toggleBtn);

  // Botón rápido «Alumnado y apoyos»
  if (showCoreButton) {
    const coreEl = typeof options.onOpenCore === 'function'
      ? createEl('button', 'sd-switcher-core', { type: 'button' })
      : createEl('a', 'sd-switcher-core', {
          href: coreHref,
          title: CORE_TOOL.name,
          'aria-current': currentSlug === CORE_TOOL.slug ? 'page' : null
        });

    const coreIcon = createEl('span', '', { 'aria-hidden': 'true' });
    coreIcon.textContent = CORE_TOOL.emoji;
    coreEl.appendChild(coreIcon);

    const textLong = createEl('span', 'sd-switcher-core-text-long');
    textLong.textContent = CORE_TOOL.name;
    coreEl.appendChild(textLong);

    const textShort = createEl('span', 'sd-switcher-core-text-short');
    textShort.textContent = CORE_TOOL.shortName;
    coreEl.appendChild(textShort);

    if (typeof options.onOpenCore === 'function') {
      coreEl.addEventListener('click', () => options.onOpenCore());
    }
    right.appendChild(coreEl);
  }

  inner.appendChild(left);
  inner.appendChild(right);
  nav.appendChild(inner);

  // Popover flotante para móvil/tablet
  const backdrop = createEl('div', 'sd-switcher-backdrop', { hidden: true });
  const popover = createEl('div', 'sd-switcher-popover', {
    id: 'sd-switcher-popover',
    role: 'dialog',
    'aria-label': 'Aplicaciones de SuiteDocente',
    hidden: true
  });

  const popHead = createEl('div', 'sd-switcher-popover-head');
  const popTitle = createEl('span');
  popTitle.textContent = 'Cambiar de aplicación';
  const popClose = createEl('button', 'sd-switcher-popover-close', {
    type: 'button',
    'aria-label': 'Cerrar selector de aplicaciones'
  });
  popClose.textContent = '✕';
  popHead.appendChild(popTitle);
  popHead.appendChild(popClose);
  popover.appendChild(popHead);

  const grid = createEl('div', 'sd-switcher-grid');
  apps.forEach(app => {
    const item = createEl('a', 'sd-switcher-item', {
      href: app.href,
      'aria-current': currentSlug === app.slug ? 'page' : null
    });
    const emojiBox = createEl('span', 'sd-switcher-item-emoji', { 'aria-hidden': 'true' });
    emojiBox.style.backgroundColor = app.softBg;
    emojiBox.style.border = `1px solid ${app.borderColor}`;
    emojiBox.textContent = app.emoji;

    const label = createEl('span', 'sd-switcher-item-label');
    label.textContent = app.shortName;

    item.appendChild(emojiBox);
    item.appendChild(label);
    grid.appendChild(item);
  });
  popover.appendChild(grid);

  const closeMenu = () => {
    popover.hidden = true;
    backdrop.hidden = true;
    toggleBtn.setAttribute('aria-expanded', 'false');
  };

  const openMenu = () => {
    popover.hidden = false;
    backdrop.hidden = false;
    toggleBtn.setAttribute('aria-expanded', 'true');
  };

  toggleBtn.addEventListener('click', () => {
    if (popover.hidden) openMenu();
    else closeMenu();
  });
  popClose.addEventListener('click', closeMenu);
  backdrop.addEventListener('click', closeMenu);

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && !popover.hidden) {
      closeMenu();
      toggleBtn.focus();
    }
  });

  if (options.container) {
    options.container.prepend(nav);
  } else {
    document.body.prepend(nav);
  }
  document.body.classList.add('sd-has-switcher');
  document.body.appendChild(backdrop);
  document.body.appendChild(popover);

  return nav;
}
