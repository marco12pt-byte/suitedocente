// =====================================================================
// SuiteDocente · Registro único de aplicaciones y resolución de rutas
// Compatible con servidor local (http://127.0.0.1:8765/) y GitHub Pages
// (/suitedocente/) sin fijar el nombre del repositorio.
// =====================================================================

export const CORE_TOOL = Object.freeze({
  slug: 'alumnado',
  name: 'Alumnado y apoyos',
  shortName: 'Alumnado',
  relPath: 'alumnado/',
  iconPath: 'alumnado/icon.svg',
  emoji: '🗂️',
  collection: 'core_app',
  storageKey: 'core_datos',
  accent: '#1e3a8a',
  softBg: '#eff6ff',
  borderColor: '#bfdbfe'
});

export const SUITE_APPS = Object.freeze([
  Object.freeze({
    slug: 'cuadernos',
    name: 'Cuadernos',
    shortName: 'Cuadernos',
    relPath: 'cuadernos/',
    iconPath: 'cuadernos/icon-192.png',
    emoji: '📓',
    collection: 'cuadernos_app',
    storageKey: 'cuadernos_datos',
    accent: '#2563eb',
    softBg: '#eff6ff',
    borderColor: '#bfdbfe'
  }),
  Object.freeze({
    slug: 'reports',
    name: 'Reports',
    shortName: 'Reports',
    relPath: 'reports/',
    iconPath: 'reports/icon.svg',
    emoji: '📝',
    collection: 'reports_app',
    storageKey: 'reports_datos',
    accent: '#4d7c0f',
    softBg: '#f4f7f1',
    borderColor: '#cadbc0'
  }),
  Object.freeze({
    slug: 'dictados',
    name: 'Dictados',
    shortName: 'Dictados',
    relPath: 'dictados/',
    iconPath: 'dictados/icon.svg',
    emoji: '✍️',
    collection: 'dictados_app',
    storageKey: 'dictados_datos',
    accent: '#4f46e5',
    softBg: '#eef2ff',
    borderColor: '#c7d2fe'
  }),
  Object.freeze({
    slug: 'expresion',
    name: 'Expresión Oral y Escrita',
    shortName: 'Expresión',
    relPath: 'expresion/',
    iconPath: 'expresion/icon.svg',
    emoji: '🗣️',
    collection: 'expresion_app',
    storageKey: 'expresion_datos',
    accent: '#059669',
    softBg: '#ecfdf5',
    borderColor: '#a7f3d0'
  }),
  Object.freeze({
    slug: 'lectura',
    name: 'Lectura',
    shortName: 'Lectura',
    relPath: 'lectura/',
    iconPath: 'lectura/icon.svg',
    emoji: '📖',
    collection: 'lectura_app',
    storageKey: 'lectura_datos',
    accent: '#7c3aed',
    softBg: '#f5f3ff',
    borderColor: '#ddd6fe'
  }),
  Object.freeze({
    slug: 'diario',
    name: 'Diario de Aula',
    shortName: 'Diario',
    relPath: 'diario/',
    iconPath: 'diario/icon.svg',
    emoji: '📋',
    collection: 'diario_app',
    storageKey: 'diario_datos',
    accent: '#d97706',
    softBg: '#fffbeb',
    borderColor: '#fde68a'
  }),
  Object.freeze({
    slug: 'proyectos',
    name: 'Proyectos y Sociales',
    shortName: 'Proyectos',
    relPath: 'proyectos/',
    iconPath: 'proyectos/icon.svg',
    emoji: '🌍',
    collection: 'proyectos_app',
    storageKey: 'proyectos_datos',
    accent: '#0284c7',
    softBg: '#f0f9ff',
    borderColor: '#bae6fd'
  }),
  Object.freeze({
    slug: 'medias',
    name: 'Puente de Medias',
    shortName: 'Medias',
    relPath: 'medias/',
    iconPath: 'medias/icon.svg',
    emoji: '🧮',
    collection: 'medias_app',
    storageKey: 'medias_datos',
    accent: '#0d9488',
    softBg: '#f0fdfa',
    borderColor: '#99f6e4'
  }),
  Object.freeze({
    slug: 'examenes',
    name: 'Exámenes',
    shortName: 'Exámenes',
    relPath: 'examenes/',
    iconPath: 'examenes/favicon.svg',
    emoji: '📑',
    collection: 'examenes_app',
    storageKey: 'examenes_datos',
    accent: '#be123c',
    softBg: '#fff1f2',
    borderColor: '#fecdd3'
  }),
  Object.freeze({
    slug: 'sesiones',
    name: 'Sesiones',
    shortName: 'Sesiones',
    relPath: 'sesiones/',
    iconPath: 'sesiones/favicon.svg',
    emoji: '🎯',
    collection: 'sesiones_app',
    storageKey: 'sesiones_datos',
    accent: '#ea580c',
    softBg: '#fff7ed',
    borderColor: '#fed7aa'
  })
]);

const KNOWN_SLUGS = new Set([
  ...SUITE_APPS.map(app => app.slug),
  CORE_TOOL.slug
]);

const DEFAULT_LOCATION = () => (typeof window !== 'undefined' ? window.location : { pathname: '/' });

/**
 * Obtiene la ruta base de la suite con `/` inicial y final.
 * Ejemplos:
 *  - `http://127.0.0.1:8765/cuadernos/` -> `/`
 *  - `https://usuario.github.io/suitedocente/` -> `/suitedocente/`
 *  - `https://usuario.github.io/suitedocente/expresion/index.html` -> `/suitedocente/`
 */
export function getSuiteBasePath(locationLike = DEFAULT_LOCATION()) {
  const rawPathname = String((locationLike && locationLike.pathname) || '/');
  const clean = rawPathname.split('?')[0].split('#')[0];
  const segments = clean.split('/').filter(Boolean);

  if (segments.length > 0 && /\.html?$/i.test(segments[segments.length - 1])) {
    segments.pop();
  }
  if (segments.length > 0 && KNOWN_SLUGS.has(segments[segments.length - 1].toLowerCase())) {
    segments.pop();
  }

  return segments.length ? `/${segments.join('/')}/` : '/';
}

/**
 * Resuelve una ruta relativa respecto a la raíz de la suite.
 * Conserva la barra final cuando la ruta corresponde a una carpeta de app.
 */
export function resolveSuiteUrl(relPath = '', locationLike = DEFAULT_LOCATION()) {
  const base = getSuiteBasePath(locationLike);
  const cleaned = String(relPath || '').replace(/^\.?\//, '');
  if (!cleaned) return base;
  return `${base}${cleaned}`;
}

/**
 * Detecta el slug actual a partir de la URL.
 * Devuelve `'root'` en la portada, `'alumnado'` en el gestor único o el slug de la app.
 */
export function detectCurrentSlug(locationLike = DEFAULT_LOCATION()) {
  const rawPathname = String((locationLike && locationLike.pathname) || '/');
  const clean = rawPathname.split('?')[0].split('#')[0];
  const segments = clean.split('/').filter(Boolean);

  if (segments.length > 0 && /\.html?$/i.test(segments[segments.length - 1])) {
    segments.pop();
  }
  const last = segments.length ? segments[segments.length - 1].toLowerCase() : '';
  return KNOWN_SLUGS.has(last) ? last : 'root';
}

/**
 * Busca una entrada del registro por slug (incluyendo `CORE_TOOL`).
 */
export function getAppBySlug(slug) {
  const key = String(slug || '').toLowerCase();
  if (key === CORE_TOOL.slug) return CORE_TOOL;
  return SUITE_APPS.find(app => app.slug === key) || null;
}

/**
 * Devuelve la lista de apps con sus URLs resueltas para la ubicación actual.
 */
export function getResolvedSuiteApps(locationLike = DEFAULT_LOCATION()) {
  return SUITE_APPS.map(app => ({
    ...app,
    href: resolveSuiteUrl(app.relPath, locationLike),
    iconHref: resolveSuiteUrl(app.iconPath, locationLike)
  }));
}
