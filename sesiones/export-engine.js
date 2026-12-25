// =====================================================================
// SuiteDocente · Sesiones · Motor de exportación / importación JSON y PPTX
// - Exportación JSON exacta para docs/privado/rellenar_sesion.py
// - Excluye siempre _privateAi y binarios de imágenes
// - Exportación opcional .pptx genérica vía PptxGenJS (si hay conexión)
// =====================================================================

import {
  CHALLENGE_LEVELS,
  FIXED_PHASES,
  REPASO_DEFAULT_LABEL,
  getBlockParen,
  isYear2Course,
  isYear6Course,
  normalizeSubjectLabel,
  todayIso,
  uid
} from './curriculum.js';

/**
 * Sanea un fragmento para nombre de archivo en Windows conservando paréntesis.
 */
export function sanitizeWindowsFilenamePart(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
}

/**
 * Nombre sugerido: YYYY-MM-DD_Curso_Spanish (Lengua)_Unidad_Titulo.json
 */
export function buildExportFilename(session, ext = 'json') {
  const p = (session && session.portada) || {};
  const fecha = sanitizeWindowsFilenamePart(p.fecha || todayIso()) || todayIso();
  const curso = sanitizeWindowsFilenamePart(p.curso || 'Curso') || 'Curso';
  const asig = sanitizeWindowsFilenamePart(normalizeSubjectLabel(p.asignatura)) || 'Spanish (Lengua)';
  const unidad = sanitizeWindowsFilenamePart(p.unidad || 'U1') || 'U1';
  const titulo = sanitizeWindowsFilenamePart(p.titulo || 'Sesion').slice(0, 60) || 'Sesion';
  const cleanExt = String(ext || 'json').replace(/^\./, '');
  return `${fecha}_${curso}_${asig}_${unidad}_${titulo}.${cleanExt}`;
}

export function normalizeStringList(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((item) => String(item ?? '').trim())
    .filter(Boolean);
}

export function normalizeImageFilenameList(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  arr.forEach((raw) => {
    // Guardar exclusivamente nombre de archivo local (sin rutas ni data URLs)
    const str = String(raw || '').trim();
    if (!str || /^data:/i.test(str) || /^blob:/i.test(str)) return;
    const base = str.split(/[/\\]/).pop().trim();
    if (!base) return;
    const key = base.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(base);
  });
  return out;
}

/**
 * Construye exactamente el objeto JSON esperado por docs/privado/rellenar_sesion.py.
 * Nunca incluye _privateAi, claves API ni datos internos de estado.
 */
export function buildExportJson(session) {
  const src = session && typeof session === 'object' ? session : {};
  const p = src.portada && typeof src.portada === 'object' ? src.portada : {};
  const f = src.ficha && typeof src.ficha === 'object' ? src.ficha : {};
  const t = src.tipografia && typeof src.tipografia === 'object' ? src.tipografia : {};
  const rep = src.repasoOpcional && typeof src.repasoOpcional === 'object' ? src.repasoOpcional : {};

  const familia = String(t.familia || '').trim();
  const rawPt = t.tamanoPt;
  const parsedPt = rawPt === null || rawPt === undefined || rawPt === '' ? null : Number(rawPt);
  const tamanoPt = parsedPt !== null && Number.isFinite(parsedPt) && parsedPt > 0 ? Math.round(parsedPt * 10) / 10 : null;

  const rawFases = Array.isArray(src.fases) ? src.fases : [];
  const fases = FIXED_PHASES.map((def, idx) => {
    const item = rawFases[idx] && typeof rawFases[idx] === 'object' ? rawFases[idx] : {};
    const mins = Number(item.minutos);
    return {
      titulo: def.titulo,
      minutos: Number.isFinite(mins) && mins >= 0 ? Math.round(mins) : 0,
      contenido: normalizeStringList(item.contenido),
      imagenes: normalizeImageFilenameList(item.imagenes),
      notasDocente: String(item.notasDocente ?? '')
    };
  });

  const rawRetos = src.retos && typeof src.retos === 'object' ? src.retos : {};
  const retos = {};
  CHALLENGE_LEVELS.forEach((lvl) => {
    const item = rawRetos[lvl.key] && typeof rawRetos[lvl.key] === 'object' ? rawRetos[lvl.key] : {};
    retos[lvl.key] = {
      etiqueta: String(item.etiqueta || lvl.etiqueta).trim() || lvl.etiqueta,
      origen: String(item.origen ?? '').trim(),
      contenido: String(item.contenido ?? ''),
      imagenes: normalizeImageFilenameList(item.imagenes),
      notasDocente: String(item.notasDocente ?? '')
    };
  });

  const rawVocab = Array.isArray(f.vocabulario) ? f.vocabulario : [];
  const vocabulario = rawVocab
    .map((v) => ({
      termino: String((v && v.termino) || '').trim(),
      definicion: String((v && v.definicion) || '').trim()
    }))
    .filter((v) => v.termino || v.definicion);

  const notasPorDiapositiva = {};
  if (src.notasPorDiapositiva && typeof src.notasPorDiapositiva === 'object') {
    Object.entries(src.notasPorDiapositiva).forEach(([k, v]) => {
      const key = String(k || '').trim();
      const val = String(v ?? '').trim();
      if (key && val) notasPorDiapositiva[key] = val;
    });
  }

  return {
    esquemaVersion: 1,
    tipografia: { familia, tamanoPt },
    portada: {
      titulo: String(p.titulo ?? '').trim(),
      unidad: String(p.unidad ?? '').trim(),
      curso: String(p.curso ?? '').trim(),
      grupo: String(p.grupo ?? '').trim(),
      asignatura: String(p.asignatura || 'Spanish (Lengua)').trim() || 'Spanish (Lengua)',
      fecha: String(p.fecha || todayIso()).trim() || todayIso(),
      duracionMin: Number.isFinite(Number(p.duracionMin)) && Number(p.duracionMin) > 0
        ? Math.round(Number(p.duracionMin))
        : 60
    },
    ficha: {
      oa: String(f.oa ?? '').trim(),
      criteriosExito: normalizeStringList(f.criteriosExito),
      vocabulario,
      criteriosCE: normalizeStringList(f.criteriosCE),
      referenciaLibro: String(f.referenciaLibro ?? '').trim(),
      imagenes: normalizeImageFilenameList(f.imagenes)
    },
    fases,
    retos,
    repasoOpcional: {
      activo: Boolean(rep.activo),
      etiqueta: String(rep.etiqueta || REPASO_DEFAULT_LABEL).trim() || REPASO_DEFAULT_LABEL,
      contenido: String(rep.contenido ?? ''),
      imagenes: normalizeImageFilenameList(rep.imagenes)
    },
    notasPorDiapositiva
  };
}

export function downloadSessionJson(session) {
  const payload = buildExportJson(session);
  const jsonText = JSON.stringify(payload, null, 2);
  const filename = buildExportFilename(session, 'json');
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
  return { filename, payload };
}

/**
 * Normaliza un JSON importado (esquema externo de rellenar_sesion.py o interno).
 * Elimina cualquier campo privado `_privateAi`.
 */
export function parseImportedSessionJson(rawObj, { forceNewId = true } = {}) {
  if (!rawObj || typeof rawObj !== 'object') {
    throw new Error('El archivo JSON no contiene un objeto de sesión válido.');
  }
  const source = rawObj.session && typeof rawObj.session === 'object' ? rawObj.session : rawObj;
  const exported = buildExportJson(source);
  const nowIso = new Date().toISOString();
  const validStatuses = ['Borrador', 'Lista', 'PPTX generado', 'Subida a Drive', 'Impartida'];
  const estado = validStatuses.includes(source.estado) ? source.estado : 'Borrador';

  // Garantizar al menos una fila vacía de vocabulario editable si viene vacío
  if (!exported.ficha.vocabulario.length) {
    exported.ficha.vocabulario = [{ termino: '', definicion: '' }];
  }

  return {
    id: forceNewId || !source.id ? uid('ses') : String(source.id),
    estado,
    createdAt: source.createdAt && !forceNewId ? String(source.createdAt) : nowIso,
    updatedAt: nowIso,
    ...exported
  };
}

/**
 * Calcula la completitud de una sesión (12 bloques obligatorios) y suma de minutos.
 */
export function computeSessionCompleteness(session) {
  const s = buildExportJson(session);
  const checks = [
    { key: 'portada', label: 'Portada completa', ok: Boolean(s.portada.titulo && s.portada.curso && s.portada.asignatura && s.portada.fecha) },
    { key: 'ficha_oa', label: 'OA y criterios de éxito', ok: Boolean(s.ficha.oa && s.ficha.criteriosExito.length > 0) },
    ...s.fases.map((f, idx) => ({
      key: `fase_${idx + 1}`,
      label: `Fase ${idx + 1}: ${f.titulo}`,
      ok: Boolean(f.contenido.length > 0 && f.minutos > 0)
    })),
    ...CHALLENGE_LEVELS.map((lvl) => ({
      key: `reto_${lvl.key}`,
      label: `Reto: ${lvl.etiqueta}`,
      ok: Boolean(s.retos[lvl.key] && s.retos[lvl.key].contenido.trim().length > 0)
    }))
  ];
  const readyCount = checks.filter((c) => c.ok).length;
  const totalMinutes = s.fases.reduce((acc, f) => acc + (Number(f.minutos) || 0), 0);
  const targetMinutes = s.portada.duracionMin || 60;
  return {
    checks,
    readyCount,
    totalCount: checks.length,
    totalMinutes,
    targetMinutes,
    minutesMatch: totalMinutes === targetMinutes,
    minutesDiff: totalMinutes - targetMinutes
  };
}

/**
 * Exportación secundaria opcional .pptx genérica mediante PptxGenJS (CDN).
 * Aclara que la réplica idéntica de la plantilla oficial se genera con JSON + rellenar_sesion.py.
 */
export async function exportGenericPptx(session) {
  const PptxGenJS = typeof window !== 'undefined' ? window.PptxGenJS : null;
  if (!PptxGenJS) {
    return {
      ok: false,
      reason: 'offline',
      message: 'PptxGenJS no está disponible (¿sin conexión?). Usa «Exportar JSON (plantilla .pptx)» y el script local rellenar_sesion.py.'
    };
  }

  const data = buildExportJson(session);
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  pptx.title = data.portada.titulo || 'Sesión SuiteDocente';

  const defaultFont = data.tipografia.familia || (isYear2Course(data.portada.curso) ? 'Verdana' : 'Calibri');
  const blockParen = getBlockParen(data.portada.asignatura);
  const accent = 'EA580C';
  const dark = '0F172A';
  const muted = '475569';

  const addSlideNotes = (slide, text) => {
    const clean = String(text || '').trim();
    if (clean && typeof slide.addNotes === 'function') {
      slide.addNotes(clean);
    }
  };

  // 1. Portada
  {
    const s = pptx.addSlide();
    s.background = { color: 'FFF7ED' };
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 10, h: 0.25, fill: { color: accent } });
    s.addText(`${data.portada.asignatura}  ${blockParen ? `·  ${blockParen}` : ''}`.trim(), {
      x: 0.7, y: 1.0, w: 8.6, h: 0.5, fontFace: defaultFont, fontSize: 18, bold: true, color: accent
    });
    s.addText(data.portada.titulo || 'Sesión de aula', {
      x: 0.7, y: 1.65, w: 8.6, h: 1.5, fontFace: defaultFont, fontSize: 36, bold: true, color: dark
    });
    s.addText([
      data.portada.unidad ? `Unidad: ${data.portada.unidad}` : '',
      data.portada.curso ? `Curso: ${data.portada.curso}` : '',
      data.portada.grupo ? `Grupo: ${data.portada.grupo}` : '',
      data.portada.fecha ? `Fecha: ${data.portada.fecha}` : '',
      `${data.portada.duracionMin} min`
    ].filter(Boolean).join('   ·   '), {
      x: 0.7, y: 3.6, w: 8.6, h: 0.6, fontFace: defaultFont, fontSize: 14, color: muted
    });
    s.addText('Borrador genérico · Para réplica fiel de la plantilla oficial usar JSON + rellenar_sesion.py', {
      x: 0.7, y: 5.05, w: 8.6, h: 0.35, fontFace: defaultFont, fontSize: 9, italic: true, color: '94A3B8'
    });
    addSlideNotes(s, [data.notasPorDiapositiva.portada, data.ficha.referenciaLibro ? `Ref. libro: ${data.ficha.referenciaLibro}` : ''].filter(Boolean).join('\n'));
  }

  // 2. Ficha de sesión
  {
    const s = pptx.addSlide();
    s.addText('Ficha de la sesión', { x: 0.6, y: 0.35, w: 8.8, h: 0.55, fontFace: defaultFont, fontSize: 24, bold: true, color: accent });
    s.addText(`Objetivo de aprendizaje: ${data.ficha.oa || '—'}`, {
      x: 0.6, y: 1.0, w: 8.8, h: 0.9, fontFace: defaultFont, fontSize: 16, bold: true, color: dark
    });
    const critLines = data.ficha.criteriosExito.length
      ? data.ficha.criteriosExito.map((c) => `• ${c}`).join('\n')
      : '—';
    s.addText('Criterios de éxito\n' + critLines, {
      x: 0.6, y: 2.0, w: 4.3, h: 2.9, fontFace: defaultFont, fontSize: 13, color: dark, valign: 'top'
    });
    const vocLines = data.ficha.vocabulario.length
      ? data.ficha.vocabulario.map((v) => `• ${v.termino}: ${v.definicion}`).join('\n')
      : '—';
    s.addText('Vocabulario clave\n' + vocLines, {
      x: 5.1, y: 2.0, w: 4.3, h: 2.9, fontFace: defaultFont, fontSize: 13, color: dark, valign: 'top'
    });
    addSlideNotes(s, [
      data.ficha.criteriosCE.length ? `CE: ${data.ficha.criteriosCE.join(', ')}` : '',
      data.ficha.referenciaLibro ? `Ref. libro: ${data.ficha.referenciaLibro}` : '',
      data.ficha.imagenes.length ? `Imágenes locales: ${data.ficha.imagenes.join(', ')}` : '',
      data.notasPorDiapositiva.ficha || ''
    ].filter(Boolean).join('\n'));
  }

  // 3..6. Fases 1..4
  for (let i = 0; i < 4; i++) {
    const f = data.fases[i];
    const s = pptx.addSlide();
    s.addText(`Fase ${i + 1} · ${f.titulo}`, { x: 0.6, y: 0.35, w: 7.4, h: 0.55, fontFace: defaultFont, fontSize: 24, bold: true, color: accent });
    s.addText(`${f.minutos} min`, { x: 8.1, y: 0.38, w: 1.3, h: 0.45, fontFace: defaultFont, fontSize: 16, bold: true, color: dark, align: 'right' });
    const body = f.contenido.length ? f.contenido.map((l) => `• ${l}`).join('\n\n') : 'Sin contenido cargado.';
    s.addText(body, { x: 0.7, y: 1.2, w: 8.6, h: 3.6, fontFace: defaultFont, fontSize: data.tipografia.tamanoPt || 17, color: dark, valign: 'top' });
    if (f.imagenes.length) {
      s.addText(`Imágenes locales: ${f.imagenes.join(' · ')}`, { x: 0.7, y: 4.95, w: 8.6, h: 0.35, fontFace: defaultFont, fontSize: 10, italic: true, color: muted });
    }
    addSlideNotes(s, [f.notasDocente, data.notasPorDiapositiva[`fase_${i + 1}`] || ''].filter(Boolean).join('\n'));
  }

  // Retos 1..5 (Extra Mild -> Super Hot)
  CHALLENGE_LEVELS.forEach((lvl) => {
    const r = data.retos[lvl.key];
    const s = pptx.addSlide();
    s.addText(`Misión · ${r.etiqueta}`, { x: 0.6, y: 0.35, w: 5.5, h: 0.55, fontFace: defaultFont, fontSize: 24, bold: true, color: lvl.colorHex.replace('#', '') });
    for (let c = 0; c < 5; c++) {
      s.addShape(pptx.ShapeType.ellipse, {
        x: 6.9 + c * 0.48, y: 0.46, w: 0.32, h: 0.32,
        fill: { color: c < lvl.circles ? lvl.colorHex.replace('#', '') : 'E2E8F0' },
        line: { color: lvl.colorHex.replace('#', ''), width: 1.2 }
      });
    }
    if (r.origen) {
      s.addText(`Origen: ${r.origen}`, { x: 0.6, y: 0.98, w: 8.8, h: 0.35, fontFace: defaultFont, fontSize: 12, italic: true, color: muted });
    }
    s.addText(r.contenido || '—', {
      x: 0.7, y: 1.45, w: 8.6, h: 3.35, fontFace: defaultFont, fontSize: data.tipografia.tamanoPt || 17, color: dark, valign: 'top'
    });
    if (r.imagenes.length) {
      s.addText(`Imágenes locales: ${r.imagenes.join(' · ')}`, { x: 0.7, y: 4.95, w: 8.6, h: 0.35, fontFace: defaultFont, fontSize: 10, italic: true, color: muted });
    }
    addSlideNotes(s, [r.notasDocente, data.notasPorDiapositiva[lvl.key] || ''].filter(Boolean).join('\n'));
  });

  // Repaso opcional (solo si activo)
  if (data.repasoOpcional.activo) {
    const s = pptx.addSlide();
    s.addText(data.repasoOpcional.etiqueta || REPASO_DEFAULT_LABEL, { x: 0.6, y: 0.35, w: 8.8, h: 0.55, fontFace: defaultFont, fontSize: 22, bold: true, color: accent });
    s.addText(data.repasoOpcional.contenido || '—', { x: 0.7, y: 1.2, w: 8.6, h: 3.5, fontFace: defaultFont, fontSize: 16, color: dark, valign: 'top' });
    addSlideNotes(s, [
      isYear6Course(data.portada.curso) ? 'Recordatorio Year 6: sin deberes obligatorios; repaso voluntario distinto al assessment.' : '',
      data.notasPorDiapositiva.repaso || ''
    ].filter(Boolean).join('\n'));
  }

  // Fase 5 · Reflexiona y consolida
  {
    const f5 = data.fases[4];
    const s = pptx.addSlide();
    s.addText(`Fase 5 · ${f5.titulo}`, { x: 0.6, y: 0.35, w: 7.4, h: 0.55, fontFace: defaultFont, fontSize: 24, bold: true, color: accent });
    s.addText(`${f5.minutos} min`, { x: 8.1, y: 0.38, w: 1.3, h: 0.45, fontFace: defaultFont, fontSize: 16, bold: true, color: dark, align: 'right' });
    s.addText(f5.contenido.length ? f5.contenido.map((l) => `• ${l}`).join('\n\n') : 'Sin cierre definido.', {
      x: 0.7, y: 1.2, w: 8.6, h: 3.6, fontFace: defaultFont, fontSize: data.tipografia.tamanoPt || 18, color: dark, valign: 'top'
    });
    addSlideNotes(s, [f5.notasDocente, data.notasPorDiapositiva.fase_5 || ''].filter(Boolean).join('\n'));
  }

  const filename = buildExportFilename(session, 'pptx');
  await pptx.writeFile({ fileName: filename });
  return { ok: true, filename };
}
