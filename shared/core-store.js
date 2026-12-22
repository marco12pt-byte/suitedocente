// =====================================================================
// SuiteDocente · Almacén compartido de alumnado anónimo y apoyos (core)
// Colección Firestore: `core_app/{userId}`
// Caché local aislada por sesión: `core_datos` (local) / `core_datos__{uid}`
// Privacidad (RGPD): solo códigos anónimos y etiquetas funcionales.
// =====================================================================

import { EMBEDDED_FIREBASE_CONFIG, createFirebaseSync } from './firebase.js';

export const CORE_SCHEMA_VERSION = 1;
export const CORE_COLLECTION = 'core_app';
export const CORE_STORAGE_KEYS = Object.freeze({
  data: 'core_datos',
  config: 'core_config',
  corruptBackup: 'core_corrupto_backup'
});

export const COURSES_EP = Object.freeze(['1º EP', '2º EP', '3º EP', '4º EP', '5º EP', '6º EP']);
export const TERMS = Object.freeze(['T1', 'T2', 'T3']);

const FIREBASE_SDK_VERSION = '10.12.5';
const READONLY_SCAN_SLUGS = Object.freeze([
  'cuadernos',
  'dictados',
  'expresion',
  'lectura',
  'diario',
  'proyectos',
  'reports'
]);

/**
 * Catálogo base de etiquetas estrictamente funcionales y pedagógicas (sin términos clínicos).
 */
export const DEFAULT_SUPPORT_TAG_CATALOG = Object.freeze([
  Object.freeze({
    id: 'apoyo_visual',
    label: 'Apoyo visual',
    color: '#2563eb',
    description: 'Esquemas, pictogramas, códigos de color y referencias visuales junto a la consigna.'
  }),
  Object.freeze({
    id: 'lectura_adaptada',
    label: 'Lectura adaptada',
    color: '#7c3aed',
    description: 'Tipografía legible, interlineado amplio, enunciados cortos o versión lectura accesible.'
  }),
  Object.freeze({
    id: 'tiempo_extra',
    label: 'Tiempo flexible',
    color: '#d97706',
    description: 'Ampliación o fraccionamiento del tiempo de tarea o prueba manteniendo el criterio.'
  }),
  Object.freeze({
    id: 'apoyo_grafomotor',
    label: 'Apoyo grafomotor',
    color: '#0d9488',
    description: 'Pauta amplia, espacio adicional de escritura o alternativa oral/teclado cuando proceda.'
  }),
  Object.freeze({
    id: 'pautas_paso_a_paso',
    label: 'Pautas paso a paso',
    color: '#0284c7',
    description: 'Secuenciación numerada en micro-pasos con lista de autocomprobación.'
  }),
  Object.freeze({
    id: 'enriquecimiento',
    label: 'Enriquecimiento',
    color: '#059669',
    description: 'Retos abiertos de profundización, extensión creativa o investigación guiada.'
  }),
  Object.freeze({
    id: 'e_adicional',
    label: 'Andamiaje adicional',
    color: '#64748b',
    description: 'Acompañamiento extra con glosario previo, banco de palabras o inicios de frase.'
  })
]);

const CLINICAL_TERMS_REGEX = /\b(dislexi\w*|tdah|tea|autis\w*|asperger|diagn[oó]stic\w*|patolog\w*|trastorn\w*|medicaci[oó]n|psiqui\w*|cl[ií]nic\w*|s[ií]ndrome|d[eé]ficit|discapacidad|hiperactiv\w*|psicopedag\w*)\b/i;

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function getStorageKeyForUid(uid = null) {
  const cleanUid = uid ? String(uid).trim() : '';
  return cleanUid ? `${CORE_STORAGE_KEYS.data}__${cleanUid}` : CORE_STORAGE_KEYS.data;
}

function safeSlugId(raw, prefix = 'item') {
  const clean = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || `${prefix}_${Date.now().toString(36)}`;
}

function inferCourseFromText(text) {
  const s = String(text || '');
  const epMatch = s.match(/([1-6])\s*[º°.]?\s*(?:ep|primaria)/i);
  if (epMatch) return `${epMatch[1]}º EP`;
  const yMatch = s.match(/\by(?:ear)?\s*([2-7])\b/i);
  if (yMatch) {
    const map = { 2: '1º EP', 3: '2º EP', 4: '3º EP', 5: '4º EP', 6: '5º EP', 7: '6º EP' };
    return map[yMatch[1]] || '';
  }
  return '';
}

function inferLabelFromText(text) {
  const yMatch = String(text || '').match(/\b(Y(?:ear)?\s*[2-7](?:[_\s-]?[A-Z])?)\b/i);
  if (!yMatch) return '';
  return yMatch[1].replace(/\s+/g, '').replace(/^year/i, 'Y').toUpperCase();
}

function normalizeTagColor(color) {
  const s = String(color || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : '#64748b';
}

// =====================================================================
// Validadores RGPD (códigos anónimos y lenguaje funcional no clínico)
// =====================================================================

/**
 * Normaliza un código de alumnado eliminando espacios sobrantes.
 */
export function normalizeStudentCode(raw) {
  return String(raw || '').trim().replace(/\s+/g, ' ');
}

/**
 * Comprueba de forma heurística si una cadena parece un nombre propio real,
 * un correo electrónico o un texto de ejemplo en vez de un código anónimo.
 */
export function looksLikePersonalName(raw) {
  const value = normalizeStudentCode(raw);
  if (!value) {
    return { suspicious: false, reason: '' };
  }
  if (value.includes('@')) {
    return { suspicious: true, reason: 'Parece un correo electrónico' };
  }
  if (/\bejemplo\b/i.test(value)) {
    return { suspicious: true, reason: 'Etiqueta de ejemplo (conviene sustituir o descartar)' };
  }

  const hasDigits = /\d/.test(value);
  const words = value.split(/\s+/).filter(Boolean);
  const alphaOnly = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ'’-]+$/;

  if (!hasDigits && words.length >= 2 && words.every(w => alphaOnly.test(w))) {
    return { suspicious: true, reason: 'Parece nombre y apellidos (usa un código tipo EP3-01)' };
  }
  if (!hasDigits && words.length === 1 && alphaOnly.test(words[0]) && words[0].length >= 3 && !words[0].includes('-')) {
    return { suspicious: true, reason: 'Parece un nombre propio sin numeración (usa un código tipo EP3-01)' };
  }

  return { suspicious: false, reason: '' };
}

/**
 * Detecta términos clínicos o diagnósticos para evitarlos en notas y etiquetas.
 */
export function hasClinicalTerm(text) {
  const value = String(text || '').trim();
  if (!value) return { found: false, match: '' };
  const m = value.match(CLINICAL_TERMS_REGEX);
  return m ? { found: true, match: m[0] } : { found: false, match: '' };
}

// =====================================================================
// Estado inicial y normalización idempotente
// =====================================================================

export function createDefaultCoreData() {
  return {
    schemaVersion: CORE_SCHEMA_VERSION,
    updatedAt: null, // null evita sobrescribir datos reales en la nube desde un dispositivo nuevo
    activeTerm: 'T1',
    groups: [
      {
        id: 'grp_3ep_a',
        name: '3º EP · A',
        course: '3º EP',
        label: '',
        active: true
      }
    ],
    students: [
      { code: 'EP3-01', groupId: 'grp_3ep_a', active: true, supportTags: [], note: '' },
      { code: 'EP3-02', groupId: 'grp_3ep_a', active: true, supportTags: ['apoyo_visual'], note: '' }
    ],
    supportTagCatalog: deepClone(DEFAULT_SUPPORT_TAG_CATALOG),
    lastGlobalBackupAt: null
  };
}

function normalizeGroup(g, idx = 0) {
  const name = String((g && g.name) || `Grupo ${idx + 1}`).trim();
  const id = String((g && g.id) || `grp_${safeSlugId(name, 'grp')}`).trim();
  const course = String((g && g.course) || inferCourseFromText(name) || '').trim();
  const label = String((g && g.label) || '').trim().slice(0, 24);
  const active = g && typeof g.active === 'boolean' ? g.active : true;
  return { id, name, course, label, active };
}

function normalizeTag(t, idx = 0) {
  const label = String((t && t.label) || `Apoyo ${idx + 1}`).trim().slice(0, 48);
  const id = safeSlugId((t && t.id) || label, 'tag');
  const color = normalizeTagColor(t && t.color);
  const description = String((t && t.description) || '').trim().slice(0, 180);
  return { id, label, color, description };
}

function normalizeStudent(st, validGroupIds, validTagIds, fallbackGroupId) {
  const code = normalizeStudentCode(st && (st.code || st.studentCode || st.name));
  if (!code) return null;
  const rawGroupId = String((st && st.groupId) || '').trim();
  const groupId = validGroupIds.has(rawGroupId) ? rawGroupId : fallbackGroupId;
  if (!groupId) return null;
  const active = st && typeof st.active === 'boolean' ? st.active : true;
  const rawTags = Array.isArray(st && st.supportTags) ? st.supportTags : [];
  const uniqueTags = [];
  rawTags.forEach(tagId => {
    const clean = safeSlugId(tagId, 'tag');
    if (validTagIds.has(clean) && !uniqueTags.includes(clean)) {
      uniqueTags.push(clean);
    }
  });
  const note = String((st && st.note) || '').trim().slice(0, 160);
  return { code, groupId, active, supportTags: uniqueTags, note };
}

export function normalizeCoreData(raw) {
  if (!raw || typeof raw !== 'object') {
    return createDefaultCoreData();
  }

  const rawCatalog = Array.isArray(raw.supportTagCatalog) && raw.supportTagCatalog.length
    ? raw.supportTagCatalog
    : DEFAULT_SUPPORT_TAG_CATALOG;

  const seenTagIds = new Set();
  const supportTagCatalog = [];
  rawCatalog.forEach((t, idx) => {
    const norm = normalizeTag(t, idx);
    if (!seenTagIds.has(norm.id)) {
      seenTagIds.add(norm.id);
      supportTagCatalog.push(norm);
    }
  });
  if (!supportTagCatalog.length) {
    supportTagCatalog.push(...deepClone(DEFAULT_SUPPORT_TAG_CATALOG));
    supportTagCatalog.forEach(t => seenTagIds.add(t.id));
  }

  const rawGroups = Array.isArray(raw.groups) && raw.groups.length
    ? raw.groups
    : createDefaultCoreData().groups;

  const seenGroupIds = new Set();
  const groups = [];
  rawGroups.forEach((g, idx) => {
    const norm = normalizeGroup(g, idx);
    if (!seenGroupIds.has(norm.id)) {
      seenGroupIds.add(norm.id);
      groups.push(norm);
    }
  });

  const fallbackGroupId = groups[0] ? groups[0].id : null;
  const rawStudents = Array.isArray(raw.students) ? raw.students : [];
  const seenKeys = new Set();
  const students = [];
  rawStudents.forEach(st => {
    const norm = normalizeStudent(st, seenGroupIds, seenTagIds, fallbackGroupId);
    if (!norm) return;
    const dedupKey = `${norm.groupId}__${norm.code.toLowerCase()}`;
    if (!seenKeys.has(dedupKey)) {
      seenKeys.add(dedupKey);
      students.push(norm);
    }
  });

  const activeTerm = TERMS.includes(raw.activeTerm) ? raw.activeTerm : 'T1';
  const updatedAt = raw.updatedAt ? String(raw.updatedAt) : null;
  const lastGlobalBackupAt = raw.lastGlobalBackupAt ? String(raw.lastGlobalBackupAt) : null;

  return {
    schemaVersion: CORE_SCHEMA_VERSION,
    updatedAt,
    activeTerm,
    groups,
    students,
    supportTagCatalog,
    lastGlobalBackupAt
  };
}

// =====================================================================
// Lectura / escritura local segura y eventos
// =====================================================================

export function loadCoreConfig() {
  try {
    const raw = window.localStorage.getItem(CORE_STORAGE_KEYS.config);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveCoreConfig(cfg = {}) {
  try {
    window.localStorage.setItem(CORE_STORAGE_KEYS.config, JSON.stringify(cfg));
  } catch {
    // Modo degradado (p. ej. almacenamiento lleno o navegación privada restringida)
  }
}

/**
 * Carga los datos de `core_app` desde caché local (aislada por `uid` si se indica).
 * Si no existe caché aún, devuelve el estado inicial con `updatedAt: null`.
 */
export function loadCoreData({ uid = null } = {}) {
  const key = getStorageKeyForUid(uid);
  try {
    let raw = window.localStorage.getItem(key);
    // Si hay sesión nueva sin caché propia todavía, no mezclamos datos de otro uid;
    // partimos de estado limpio para que Firestore (si existe) prevalezca.
    if (!raw && uid) {
      return {
        ...createDefaultCoreData(),
        updatedAt: null
      };
    }
    if (!raw) {
      return createDefaultCoreData();
    }
    const parsed = JSON.parse(raw);
    return normalizeCoreData(parsed);
  } catch {
    try {
      const corrupt = window.localStorage.getItem(key);
      if (corrupt) {
        window.localStorage.setItem(CORE_STORAGE_KEYS.corruptBackup, corrupt);
      }
    } catch {
      // Sin acceso a localStorage
    }
    return createDefaultCoreData();
  }
}

/**
 * Guarda los datos en `localStorage` por usuario, sella `updatedAt` salvo que se
 * indique `preserveTimestamp`, programa sincronización en la nube si se pasa
 * `syncController` y emite el evento `suitedocente:core-updated`.
 */
export function saveCoreData(data, { uid = null, preserveTimestamp = false, syncController = null } = {}) {
  const normalized = normalizeCoreData(data);
  if (!preserveTimestamp) {
    normalized.updatedAt = new Date().toISOString();
  }

  const key = getStorageKeyForUid(uid);
  try {
    window.localStorage.setItem(key, JSON.stringify(normalized));
  } catch {
    // Modo degradado sin bloquear la interfaz
  }

  if (syncController && typeof syncController.schedulePush === 'function' && !syncController.isApplyingRemote()) {
    syncController.schedulePush();
  }

  try {
    window.dispatchEvent(new CustomEvent('suitedocente:core-updated', {
      detail: { uid: uid || null, updatedAt: normalized.updatedAt, data: normalized }
    }));
  } catch {
    // Entornos sin CustomEvent
  }

  return normalized;
}

// =====================================================================
// Consultas de solo lectura y resúmenes de apoyos
// =====================================================================

export function getActiveGroups(data) {
  const groups = (data && Array.isArray(data.groups)) ? data.groups : [];
  return groups.filter(g => g.active !== false);
}

export function getStudentsByGroup(data, groupId, { includeInactive = false } = {}) {
  const students = (data && Array.isArray(data.students)) ? data.students : [];
  return students
    .filter(st => st.groupId === groupId && (includeInactive || st.active !== false))
    .sort((a, b) => a.code.localeCompare(b.code, 'es', { numeric: true, sensitivity: 'base' }));
}

/**
 * Resume cuántos códigos activos del grupo llevan cada etiqueta funcional de apoyo.
 * Devuelve totales, desglose por etiqueta y frases cortas legibles.
 */
export function getSupportSummary(data, groupId) {
  const students = getStudentsByGroup(data, groupId, { includeInactive: false });
  const catalog = (data && Array.isArray(data.supportTagCatalog)) ? data.supportTagCatalog : [];
  const counts = new Map();

  let studentsWithAnySupport = 0;
  students.forEach(st => {
    const tags = Array.isArray(st.supportTags) ? st.supportTags : [];
    if (tags.length > 0) studentsWithAnySupport += 1;
    tags.forEach(tagId => {
      counts.set(tagId, (counts.get(tagId) || 0) + 1);
    });
  });

  const items = catalog
    .map(tag => {
      const count = counts.get(tag.id) || 0;
      const summaryText = tag.id === 'lectura_adaptada'
        ? `${count} ${count === 1 ? 'copia' : 'copias'} DUA / ${tag.label}`
        : `${count} con ${tag.label}`;
      return {
        ...tag,
        count,
        summaryText
      };
    })
    .filter(item => item.count > 0)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'));

  return {
    groupId,
    totalStudents: students.length,
    studentsWithAnySupport,
    items,
    allTagsWithCounts: catalog.map(tag => ({ ...tag, count: counts.get(tag.id) || 0 }))
  };
}

// =====================================================================
// Operaciones mutables (devuelven el estado normalizado actualizado)
// =====================================================================

export function upsertGroup(data, groupInput = {}) {
  const next = normalizeCoreData(data);
  const name = String(groupInput.name || '').trim();
  if (!name) return { data: next, group: null, error: 'El nombre del grupo es obligatorio.' };

  const id = groupInput.id ? String(groupInput.id).trim() : `grp_${safeSlugId(name, 'grp')}`;
  const course = String(groupInput.course !== undefined ? groupInput.course : inferCourseFromText(name)).trim();
  const label = String(groupInput.label !== undefined ? groupInput.label : '').trim().slice(0, 24);
  const active = typeof groupInput.active === 'boolean' ? groupInput.active : true;

  const existingIdx = next.groups.findIndex(g => g.id === id);
  const record = { id, name, course, label, active };

  if (existingIdx >= 0) {
    next.groups[existingIdx] = { ...next.groups[existingIdx], ...record };
  } else {
    // Evitar colisión accidental de ID con distinto nombre
    if (next.groups.some(g => g.id === id)) {
      record.id = `${id}_${Date.now().toString(36).slice(-4)}`;
    }
    next.groups.push(record);
  }

  return { data: next, group: record, error: null };
}

export function toggleGroupActive(data, groupId) {
  const next = normalizeCoreData(data);
  const target = next.groups.find(g => g.id === groupId);
  if (!target) return next;
  target.active = target.active === false;
  return next;
}

export function deleteGroup(data, groupId) {
  const next = normalizeCoreData(data);
  if (next.groups.length <= 1) {
    return { data: next, error: 'Debe quedar al menos un grupo en el listado.' };
  }
  next.groups = next.groups.filter(g => g.id !== groupId);
  next.students = next.students.filter(s => s.groupId !== groupId);
  return { data: next, error: null };
}

export function upsertStudent(data, studentInput = {}) {
  const next = normalizeCoreData(data);
  const code = normalizeStudentCode(studentInput.code);
  if (!code) return { data: next, student: null, error: 'Introduce un código anónimo válido.' };

  const groupId = String(studentInput.groupId || (next.groups[0] && next.groups[0].id) || '').trim();
  if (!next.groups.some(g => g.id === groupId)) {
    return { data: next, student: null, error: 'Selecciona un grupo válido.' };
  }

  const validTagIds = new Set(next.supportTagCatalog.map(t => t.id));
  const rawTags = Array.isArray(studentInput.supportTags) ? studentInput.supportTags : null;
  const matchCode = String(studentInput.originalCode || code).trim().toLowerCase();
  const matchGroup = String(studentInput.originalGroupId || groupId).trim();

  const existingIdx = next.students.findIndex(
    s => s.groupId === matchGroup && s.code.toLowerCase() === matchCode
  );

  const duplicateInTarget = next.students.findIndex(
    (s, idx) => idx !== existingIdx && s.groupId === groupId && s.code.toLowerCase() === code.toLowerCase()
  );
  if (duplicateInTarget >= 0) {
    return { data: next, student: null, error: `El código «${code}» ya existe en este grupo.` };
  }

  const base = existingIdx >= 0 ? next.students[existingIdx] : { code, groupId, active: true, supportTags: [], note: '' };
  const supportTags = rawTags
    ? [...new Set(rawTags.map(t => safeSlugId(t, 'tag')).filter(id => validTagIds.has(id)))]
    : base.supportTags;
  const note = studentInput.note !== undefined ? String(studentInput.note || '').trim().slice(0, 160) : base.note;
  const active = typeof studentInput.active === 'boolean' ? studentInput.active : base.active;

  const record = { code, groupId, active, supportTags, note };
  if (existingIdx >= 0) {
    next.students[existingIdx] = record;
  } else {
    next.students.push(record);
  }

  return {
    data: next,
    student: record,
    error: null,
    nameWarning: looksLikePersonalName(code),
    clinicalWarning: hasClinicalTerm(note)
  };
}

export function removeStudent(data, code, groupId) {
  const next = normalizeCoreData(data);
  const normCode = normalizeStudentCode(code).toLowerCase();
  next.students = next.students.filter(
    s => !(s.groupId === groupId && s.code.toLowerCase() === normCode)
  );
  return next;
}

export function upsertSupportTag(data, tagInput = {}) {
  const next = normalizeCoreData(data);
  const label = String(tagInput.label || '').trim().slice(0, 48);
  if (!label) return { data: next, tag: null, error: 'El nombre de la etiqueta es obligatorio.' };

  const description = String(tagInput.description || '').trim().slice(0, 180);
  const clinicalLabel = hasClinicalTerm(label);
  const clinicalDesc = hasClinicalTerm(description);
  if (clinicalLabel.found || clinicalDesc.found) {
    return {
      data: next,
      tag: null,
      error: `Evita términos clínicos («${clinicalLabel.match || clinicalDesc.match}»). Usa etiquetas funcionales y pedagógicas.`
    };
  }

  const id = safeSlugId(tagInput.id || label, 'tag');
  const color = normalizeTagColor(tagInput.color);
  const record = { id, label, color, description };
  const idx = next.supportTagCatalog.findIndex(t => t.id === id);
  if (idx >= 0) {
    next.supportTagCatalog[idx] = record;
  } else {
    next.supportTagCatalog.push(record);
  }
  return { data: next, tag: record, error: null };
}

export function removeSupportTag(data, tagId) {
  const next = normalizeCoreData(data);
  const cleanId = safeSlugId(tagId, 'tag');
  next.supportTagCatalog = next.supportTagCatalog.filter(t => t.id !== cleanId);
  next.students = next.students.map(st => ({
    ...st,
    supportTags: st.supportTags.filter(id => id !== cleanId)
  }));
  return next;
}

// =====================================================================
// Importación masiva de códigos con deduplicación y aviso RGPD
// =====================================================================

function splitBulkInput(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const tokens = [];
  lines.forEach(line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    // Ignorar posibles cabeceras CSV genéricas
    if (/^(codigo|código|code|alumno|alumna|alumnado|student|estudiante)([;,|\t]|$)/i.test(trimmed)) {
      const parts = trimmed.split(/[;,|\t]/).map(p => p.trim()).filter(Boolean);
      if (parts.length <= 2 && /^(codigo|código|code|alumno|alumna|alumnado|student|estudiante)/i.test(parts[0])) {
        return;
      }
    }
    const parts = trimmed.split(/[;,|\t]/).map(p => p.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    parts.forEach(p => {
      if (p) tokens.push(p);
    });
  });
  return tokens;
}

/**
 * Genera una vista previa sin modificar los datos para validar códigos,
 * duplicados y posibles nombres propios antes de confirmar una importación.
 */
export function parseBulkCodesPreview(data, rawText, groupId) {
  const existing = new Set(
    getStudentsByGroup(data, groupId, { includeInactive: true }).map(s => s.code.toLowerCase())
  );
  const seenInBatch = new Set();
  const rows = [];

  splitBulkInput(rawText).forEach((rawToken, idx) => {
    const code = normalizeStudentCode(rawToken);
    if (!code) return;
    const key = code.toLowerCase();
    const isDuplicateExisting = existing.has(key);
    const isDuplicateBatch = seenInBatch.has(key);
    const check = looksLikePersonalName(code);

    let status = 'new';
    if (isDuplicateExisting || isDuplicateBatch) {
      status = 'duplicate';
    } else if (check.suspicious) {
      status = 'suspicious';
    }

    seenInBatch.add(key);
    rows.push({
      id: `bulk_${idx}`,
      raw: rawToken,
      code,
      status,
      duplicateSource: isDuplicateExisting ? 'grupo' : (isDuplicateBatch ? 'lista' : ''),
      suspicious: check.suspicious,
      reason: check.reason,
      selected: status === 'new'
    });
  });

  return {
    rows,
    counts: {
      total: rows.length,
      newCount: rows.filter(r => r.status === 'new').length,
      duplicateCount: rows.filter(r => r.status === 'duplicate').length,
      suspiciousCount: rows.filter(r => r.status === 'suspicious').length
    }
  };
}

/**
 * Importa códigos en masa deduplicando y advirtiendo ante posibles nombres propios.
 */
export function bulkImportCodes(data, rawText, groupId, { defaultTags = [], skipSuspicious = true } = {}) {
  const next = normalizeCoreData(data);
  const preview = parseBulkCodesPreview(next, rawText, groupId);
  const validTagIds = new Set(next.supportTagCatalog.map(t => t.id));
  const tagsToAssign = [...new Set(defaultTags.map(t => safeSlugId(t, 'tag')).filter(id => validTagIds.has(id)))];

  const added = [];
  const duplicates = [];
  const suspiciousItems = [];
  const warnings = [];

  preview.rows.forEach(row => {
    if (row.status === 'duplicate') {
      duplicates.push(row.code);
      return;
    }
    if (row.suspicious) {
      suspiciousItems.push({ code: row.code, reason: row.reason });
      warnings.push(`«${row.code}»: ${row.reason}`);
      if (skipSuspicious) return;
    }
    next.students.push({
      code: row.code,
      groupId,
      active: true,
      supportTags: [...tagsToAssign],
      note: ''
    });
    added.push(row.code);
  });

  return { data: next, added, duplicates, suspiciousItems, warnings };
}

// =====================================================================
// Escaneo y propuesta de importación en SOLO LECTURA desde apps existentes
// =====================================================================

function pushProposal(map, { sourceApp, sourceStorage, groupName, course, label, code }) {
  const cleanCode = normalizeStudentCode(code);
  if (!cleanCode) return;
  const cleanGroup = String(groupName || course || sourceApp).trim();
  const key = `${sourceApp}__${cleanGroup.toLowerCase()}__${cleanCode.toLowerCase()}`;
  if (map.has(key)) return;
  const check = looksLikePersonalName(cleanCode);
  map.set(key, {
    id: `prop_${safeSlugId(key, 'p')}`,
    sourceApp,
    sourceStorage,
    groupName: cleanGroup,
    course: String(course || inferCourseFromText(cleanGroup) || '').trim(),
    label: String(label || inferLabelFromText(cleanGroup) || '').trim(),
    code: cleanCode,
    suspicious: check.suspicious,
    reason: check.reason
  });
}

/**
 * Extractor puro (solo lectura) adaptado a los esquemas reales de cada app.
 */
export function extractRosterFromAppData(slug, rawData, sourceStorage = 'local') {
  const out = new Map();
  if (!rawData || typeof rawData !== 'object') return [];

  if (slug === 'cuadernos') {
    const courses = Array.isArray(rawData.courses) ? rawData.courses : [];
    courses.forEach(c => {
      const groupName = c.name || 'Cuadernos';
      const course = inferCourseFromText(groupName);
      const label = inferLabelFromText(groupName);
      (Array.isArray(c.students) ? c.students : []).forEach(st => {
        pushProposal(out, {
          sourceApp: slug,
          sourceStorage,
          groupName,
          course,
          label,
          code: st && (st.code || st.name)
        });
      });
    });
  } else if (slug === 'dictados' || slug === 'expresion') {
    const courses = Array.isArray(rawData.courses) ? rawData.courses : [];
    const courseById = new Map(courses.map(c => [c.id, c]));
    (Array.isArray(rawData.evaluations) ? rawData.evaluations : []).forEach(ev => {
      const c = courseById.get(ev.courseId);
      const groupName = (c && c.name) || ev.grade || slug;
      pushProposal(out, {
        sourceApp: slug,
        sourceStorage,
        groupName,
        course: (c && c.grade) || ev.grade || inferCourseFromText(groupName),
        label: inferLabelFromText(groupName),
        code: ev.studentCode || ev.studentName
      });
    });
  } else if (slug === 'lectura') {
    (Array.isArray(rawData.evaluations) ? rawData.evaluations : []).forEach(ev => {
      const groupName = ev.group || ev.grade || 'Lectura';
      pushProposal(out, {
        sourceApp: slug,
        sourceStorage,
        groupName,
        course: ev.grade || inferCourseFromText(groupName),
        label: inferLabelFromText(groupName),
        code: ev.studentCode || ev.studentName
      });
    });
  } else if (slug === 'diario') {
    const groups = Array.isArray(rawData.groups) ? rawData.groups : [];
    const groupById = new Map(groups.map(g => [g.id, g]));
    groups.forEach(g => {
      const groupName = g.name || g.grade || 'Diario';
      (Array.isArray(g.students) ? g.students : []).forEach(code => {
        pushProposal(out, {
          sourceApp: slug,
          sourceStorage,
          groupName,
          course: g.grade || inferCourseFromText(groupName),
          label: inferLabelFromText(groupName),
          code
        });
      });
    });
    (Array.isArray(rawData.entries) ? rawData.entries : []).forEach(en => {
      const g = groupById.get(en.groupId);
      const groupName = (g && g.name) || en.grade || 'Diario';
      pushProposal(out, {
        sourceApp: slug,
        sourceStorage,
        groupName,
        course: (g && g.grade) || inferCourseFromText(groupName),
        label: inferLabelFromText(groupName),
        code: en.studentCode
      });
    });
  } else if (slug === 'proyectos') {
    const projects = Array.isArray(rawData.projects) ? rawData.projects : [];
    const projectById = new Map(projects.map(p => [p.id, p]));
    projects.forEach(p => {
      const groupName = p.group || p.grade || p.title || 'Proyectos';
      (Array.isArray(p.teams) ? p.teams : []).forEach(team => {
        (Array.isArray(team.members) ? team.members : []).forEach(m => {
          pushProposal(out, {
            sourceApp: slug,
            sourceStorage,
            groupName,
            course: p.grade || inferCourseFromText(groupName),
            label: inferLabelFromText(groupName),
            code: m && (m.code || m.studentCode)
          });
        });
      });
    });
    (Array.isArray(rawData.evaluations) ? rawData.evaluations : []).forEach(ev => {
      const p = projectById.get(ev.projectId);
      const groupName = (p && (p.group || p.grade)) || ev.grade || 'Proyectos';
      if (ev.studentCode) {
        pushProposal(out, {
          sourceApp: slug,
          sourceStorage,
          groupName,
          course: (p && p.grade) || ev.grade || inferCourseFromText(groupName),
          label: inferLabelFromText(groupName),
          code: ev.studentCode
        });
      }
      if (ev.studentScores && typeof ev.studentScores === 'object') {
        Object.keys(ev.studentScores).forEach(code => {
          pushProposal(out, {
            sourceApp: slug,
            sourceStorage,
            groupName,
            course: (p && p.grade) || ev.grade || inferCourseFromText(groupName),
            label: inferLabelFromText(groupName),
            code
          });
        });
      }
    });
  } else if (slug === 'reports') {
    const rosters = rawData.rosters && typeof rawData.rosters === 'object' ? rawData.rosters : {};
    const customCourses = rawData.customCourses && typeof rawData.customCourses === 'object' ? rawData.customCourses : {};
    Object.entries(rosters).forEach(([courseKey, list]) => {
      if (!Array.isArray(list)) return;
      const meta = customCourses[courseKey];
      const groupName = (meta && meta.label) || courseKey;
      list.forEach(st => {
        pushProposal(out, {
          sourceApp: slug,
          sourceStorage,
          groupName,
          course: inferCourseFromText(groupName) || inferCourseFromText(courseKey),
          label: inferLabelFromText(courseKey) || courseKey,
          code: st && (st.code || st.name)
        });
      });
    });
  } else if (slug === 'medias') {
    const groups = Array.isArray(rawData.groups) ? rawData.groups : [];
    const groupById = new Map(groups.map(g => [g.id, g]));
    groups.forEach(g => {
      (Array.isArray(g.codes) ? g.codes : []).forEach(code => {
        pushProposal(out, {
          sourceApp: slug,
          sourceStorage,
          groupName: g.name || g.grade || 'Medias',
          course: g.grade || inferCourseFromText(g.name),
          label: inferLabelFromText(g.name),
          code
        });
      });
    });
    (Array.isArray(rawData.entries) ? rawData.entries : []).forEach(en => {
      const g = groupById.get(en.groupId);
      pushProposal(out, {
        sourceApp: slug,
        sourceStorage,
        groupName: (g && g.name) || 'Medias',
        course: (g && g.grade) || '',
        label: '',
        code: en.studentCode
      });
    });
  }

  return Array.from(out.values());
}

/**
 * Escanea en **estricto modo solo lectura** los datos existentes en `localStorage`
 * (`${slug}_datos`) y, si hay sesión Firebase activa, también en Firestore (`${slug}_app/{uid}`).
 * Nunca escribe ni modifica ninguna colección de las otras apps.
 */
export async function scanExistingAppsRoster({ slugs = READONLY_SCAN_SLUGS, syncController = null } = {}) {
  const proposals = [];
  const sourcesChecked = [];
  const errors = [];
  const seenKey = new Set();

  const addAll = (items) => {
    items.forEach(item => {
      const k = `${item.sourceApp}__${item.groupName.toLowerCase()}__${item.code.toLowerCase()}`;
      if (!seenKey.has(k)) {
        seenKey.add(k);
        proposals.push(item);
      }
    });
  };

  // 1) Lectura local (${slug}_datos)
  slugs.forEach(slug => {
    try {
      const raw = window.localStorage.getItem(`${slug}_datos`);
      if (!raw) {
        sourcesChecked.push({ slug, storage: 'local', found: false, count: 0 });
        return;
      }
      const parsed = JSON.parse(raw);
      const found = extractRosterFromAppData(slug, parsed, 'local');
      addAll(found);
      sourcesChecked.push({ slug, storage: 'local', found: true, count: found.length });
    } catch {
      errors.push(`No se pudo leer ${slug}_datos en este navegador.`);
    }
  });

  // 2) Lectura remota opcional en Firestore (solo si el usuario tiene sesión activa)
  const user = syncController && typeof syncController.getUser === 'function' ? syncController.getUser() : null;
  if (user && user.uid) {
    try {
      const [appMod, fsMod] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`)
      ]);
      const apps = appMod.getApps();
      if (apps.length) {
        const db = fsMod.getFirestore(apps[0]);
        await Promise.all(
          slugs.map(async slug => {
            try {
              const snap = await fsMod.getDoc(fsMod.doc(db, `${slug}_app`, user.uid));
              if (!snap.exists()) {
                sourcesChecked.push({ slug, storage: 'cloud', found: false, count: 0 });
                return;
              }
              const found = extractRosterFromAppData(slug, snap.data(), 'cloud');
              addAll(found);
              sourcesChecked.push({ slug, storage: 'cloud', found: true, count: found.length });
            } catch {
              sourcesChecked.push({ slug, storage: 'cloud', found: false, count: 0 });
            }
          })
        );
      }
    } catch {
      errors.push('Lectura remota omitida (sin conexión a Firestore).');
    }
  }

  proposals.sort((a, b) =>
    a.sourceApp.localeCompare(b.sourceApp, 'es') ||
    a.groupName.localeCompare(b.groupName, 'es') ||
    a.code.localeCompare(b.code, 'es', { numeric: true })
  );

  return { proposals, sourcesChecked, errors };
}

/**
 * Fusiona de forma segura una selección de propuestas importadas sin duplicar ni borrar nada.
 * Si se indica `targetGroupId`, todos los códigos seleccionados entran en ese grupo.
 * En caso contrario, se reutiliza un grupo existente por nombre o se crea uno nuevo.
 */
export function mergeImportedRoster(data, selectedProposals = [], { targetGroupId = null } = {}) {
  const next = normalizeCoreData(data);
  const createdGroups = [];
  const addedStudents = [];
  const skippedDuplicates = [];
  const warnings = [];

  const findOrCreateGroup = (prop) => {
    if (targetGroupId && next.groups.some(g => g.id === targetGroupId)) {
      return targetGroupId;
    }
    const desiredName = String(prop.groupName || prop.course || prop.sourceApp || 'Grupo importado').trim();
    const existing = next.groups.find(g => g.name.toLowerCase() === desiredName.toLowerCase());
    if (existing) return existing.id;

    const idBase = `grp_${safeSlugId(desiredName, 'grp')}`;
    const id = next.groups.some(g => g.id === idBase) ? `${idBase}_${Date.now().toString(36).slice(-4)}` : idBase;
    const newGroup = {
      id,
      name: desiredName,
      course: String(prop.course || inferCourseFromText(desiredName) || '').trim(),
      label: String(prop.label || inferLabelFromText(desiredName) || '').trim().slice(0, 24),
      active: true
    };
    next.groups.push(newGroup);
    createdGroups.push(newGroup);
    return newGroup.id;
  };

  selectedProposals.forEach(prop => {
    const code = normalizeStudentCode(prop && prop.code);
    if (!code) return;
    const groupId = findOrCreateGroup(prop);
    const exists = next.students.some(
      s => s.groupId === groupId && s.code.toLowerCase() === code.toLowerCase()
    );
    if (exists) {
      skippedDuplicates.push({ code, groupId });
      return;
    }
    const nameCheck = looksLikePersonalName(code);
    if (nameCheck.suspicious) {
      warnings.push(`«${code}» (${prop.sourceApp || 'importado'}): ${nameCheck.reason}`);
    }
    next.students.push({
      code,
      groupId,
      active: true,
      supportTags: [],
      note: ''
    });
    addedStudents.push({ code, groupId });
  });

  return { data: next, createdGroups, addedStudents, skippedDuplicates, warnings };
}

// =====================================================================
// Backup JSON limpio y sincronización Firebase (`core_app/{userId}`)
// =====================================================================

export function buildCoreBackupPayload(data) {
  const clean = normalizeCoreData(data);
  clean.lastGlobalBackupAt = new Date().toISOString();
  return clean;
}

export function initCoreCloudSync({
  getState = () => createDefaultCoreData(),
  onRemoteState = () => {},
  onSynced = () => {},
  onStatusChange = () => {},
  onAuthChange = () => {},
  onPermissionDenied = () => {}
} = {}) {
  return createFirebaseSync({
    slug: 'core',
    embeddedConfig: EMBEDDED_FIREBASE_CONFIG,
    getCustomConfig: () => {
      const cfg = loadCoreConfig();
      return cfg && cfg.firebaseConfig ? cfg.firebaseConfig : null;
    },
    getState: () => {
      const st = getState();
      return normalizeCoreData(st);
    },
    onRemoteState: (remoteData) => {
      onRemoteState(normalizeCoreData(remoteData));
    },
    onRemotePrivateAi: () => {},
    getPrivateAiPayload: () => null,
    onSynced,
    onStatusChange,
    onAuthChange,
    onPermissionDenied
  });
}
