// =====================================================================
// SuiteDocente · Lector cruzado de solo lectura entre apps
// - Nunca escribe ni modifica ninguna colección de las apps de origen.
// - Distingue siempre entre "sin dato" (null, omitido) y "0" (0.00 real).
// - Preserva trazabilidad completa (app, curso/actividad, escala, fórmula).
// =====================================================================

const FIREBASE_SDK_VERSION = '10.12.5';

const CUADERNOS_LEVEL_POINTS = {
  4: { 1: 1, 2: 4, 3: 7, 4: 10 },
  5: { 1: 2, 2: 4, 3: 6, 4: 8, 5: 10 }
};

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function cleanCode(raw) {
  return String(raw || '').replace(/\s*\(ejemplo\)\s*$/i, '').trim().replace(/\s+/g, ' ');
}

function cleanCodeKey(raw) {
  return cleanCode(raw).toLowerCase();
}

function normalizeTerm(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'T1' || s.startsWith('1')) return 'T1';
  if (s === 'T2' || s.startsWith('2')) return 'T2';
  if (s === 'T3' || s.startsWith('3')) return 'T3';
  return 'T1';
}

function parseOptionalNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toIsoDate(val) {
  if (!val) return new Date().toISOString();
  if (typeof val === 'number') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  }
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function parseUpdatedAtMs(docData) {
  if (!docData || !docData.updatedAt) return 0;
  const ms = Date.parse(docData.updatedAt);
  return Number.isFinite(ms) ? ms : 0;
}

function computeProyectosRubricScore(scoresObj, rubric) {
  if (!rubric || !Array.isArray(rubric.criteria) || !rubric.criteria.length) return null;
  const numLevels = (Array.isArray(rubric.levelLabels) && rubric.levelLabels.length) || 5;
  let weightedSum = 0;
  let answeredWeight = 0;
  rubric.criteria.forEach((crit) => {
    const rawLvl = scoresObj ? scoresObj[crit.id] : null;
    const lvl = parseOptionalNumber(rawLvl);
    const w = parseOptionalNumber(crit.weight);
    if (lvl === null || lvl < 1 || w === null || w <= 0) return;
    weightedSum += (lvl / numLevels) * 10 * w;
    answeredWeight += w;
  });
  if (answeredWeight <= 0) return null;
  return round2(clamp(weightedSum / answeredWeight, 0, 10));
}

function computeProyectosMemberResult(member, evalRecord) {
  const snap = evalRecord && evalRecord.rubricSnapshot;
  if (!snap) return { productGrade: null, teamworkGrade: null, finalGrade: null, formula: '' };
  const teamProd = evalRecord.teamProductScores || {};
  const teamWork = evalRecord.teamTeamworkScores || {};
  const ind = (evalRecord.individualAdjustments && evalRecord.individualAdjustments[member.code]) || {};
  const effProd = { ...teamProd, ...(ind.productOverrides || {}) };
  const effWork = { ...teamWork, ...(ind.teamworkOverrides || {}) };

  const baseProd = computeProyectosRubricScore(effProd, snap.product);
  const baseWork = computeProyectosRubricScore(effWork, snap.teamwork);
  const prodDelta = parseOptionalNumber(ind.productDelta) || 0;
  const workDelta = parseOptionalNumber(ind.teamworkDelta) || 0;

  const productGrade = baseProd !== null ? round2(clamp(baseProd + prodDelta, 0, 10)) : null;
  const teamworkGrade = baseWork !== null ? round2(clamp(baseWork + workDelta, 0, 10)) : null;

  const pw = parseOptionalNumber(snap.productWeight) ?? 0;
  const tw = parseOptionalNumber(snap.teamworkWeight) ?? 0;
  let finalGrade = null;
  let formula = '';
  if (productGrade !== null && teamworkGrade !== null && pw + tw > 0) {
    finalGrade = round2(clamp((productGrade * pw + teamworkGrade * tw) / (pw + tw), 0, 10));
    formula = `(${productGrade}×${pw}% + ${teamworkGrade}×${tw}%) / ${pw + tw}%`;
  } else if (productGrade !== null && tw === 0) {
    finalGrade = productGrade;
    formula = `Producto 100% (${productGrade})`;
  } else if (teamworkGrade !== null && pw === 0) {
    finalGrade = teamworkGrade;
    formula = `Cooperativo 100% (${teamworkGrade})`;
  }
  return { productGrade, teamworkGrade, finalGrade, formula };
}

/**
 * Lee en **estricto solo lectura** el documento de una app de SuiteDocente
 * (`${slug}_datos` local y, si hay sesión Firebase, `${slug}_app/{uid}` con `getDoc`).
 */
export async function readSuiteAppDoc(slug, { uid = null } = {}) {
  let localData = null;
  try {
    const raw = window.localStorage.getItem(`${slug}_datos`);
    if (raw) localData = JSON.parse(raw);
  } catch {
    localData = null;
  }

  let cloudData = null;
  if (uid) {
    try {
      const [appMod, fsMod] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`)
      ]);
      const apps = appMod.getApps();
      if (apps.length) {
        const db = fsMod.getFirestore(apps[0]);
        const snap = await fsMod.getDoc(fsMod.doc(db, `${slug}_app`, uid));
        if (snap.exists()) cloudData = snap.data();
      }
    } catch {
      cloudData = null;
    }
  }

  if (cloudData && localData) {
    const cMs = parseUpdatedAtMs(cloudData);
    const lMs = parseUpdatedAtMs(localData);
    if (cMs >= lMs) return { slug, data: cloudData, source: 'cloud' };
    return { slug, data: localData, source: 'local' };
  }
  if (cloudData) return { slug, data: cloudData, source: 'cloud' };
  if (localData) return { slug, data: localData, source: 'local' };
  return { slug, data: null, source: 'none' };
}

/**
 * Extrae evidencias normalizadas a escala 0–10 de forma transparente.
 * Omite cualquier valor `null` ("sin dato") y conserva siempre `0` real.
 */
export function extractGradesFromSuiteApp(slug, rawData, { sourceStorage = 'local' } = {}) {
  if (!rawData || typeof rawData !== 'object') {
    return { records: [], skippedNullCount: 0, scaleSummary: 'Sin datos', formulaSummary: '' };
  }

  const records = [];
  let skippedNullCount = 0;

  if (slug === 'cuadernos') {
    const courses = Array.isArray(rawData.courses) ? rawData.courses : [];
    courses.forEach((course) => {
      const lvlCount = Number(course && course.levelCount) === 5 ? 5 : 4;
      const ptsMap = CUADERNOS_LEVEL_POINTS[lvlCount];
      const criteria = Array.isArray(course && course.criteria) ? course.criteria : [];
      const subjectId = course && course.subject === 'sociales' ? 'sociales' : 'lengua';
      const categoryId = subjectId === 'sociales' ? 'soc_cuaderno' : 'cuaderno';
      const scaleLabel = `${lvlCount} niveles → 0–10`;
      const ptsText = lvlCount === 5 ? '2/4/6/8/10' : '1/4/7/10';
      const students = Array.isArray(course && course.students) ? course.students : [];

      students.forEach((st) => {
        const code = cleanCode(st && (st.code || st.name));
        if (!code) return;
        const scores = (st && st.scores && typeof st.scores === 'object') ? st.scores : {};
        let weightedSum = 0;
        let answeredWeight = 0;
        let answeredCount = 0;

        criteria.forEach((c) => {
          const lvl = parseOptionalNumber(scores[c.id]);
          const w = parseOptionalNumber(c.weight);
          if (lvl === null || ptsMap[lvl] === undefined || w === null || w <= 0) return;
          weightedSum += ptsMap[lvl] * w;
          answeredWeight += w;
          answeredCount += 1;
        });

        if (answeredWeight <= 0) {
          skippedNullCount += 1;
          return;
        }
        const score10 = round2(clamp(weightedSum / answeredWeight, 0, 10));
        records.push({
          dedupKey: `cuadernos::${course.id || course.name}::${st.id || cleanCodeKey(code)}`,
          sourceApp: 'cuadernos',
          sourceLabel: 'Cuadernos',
          sourceStorage,
          subjectId,
          categoryId,
          term: 'T1',
          groupName: String(course.name || ''),
          studentCode: code,
          score10,
          rawScore: `${answeredCount}/${criteria.length} crit.`,
          scaleLabel,
          formula: `Σ(puntos[${ptsText}] × peso) / Σ(peso respondido)`,
          activityLabel: String(course.name || 'Cuaderno'),
          dateIso: toIsoDate(st.updatedAt || rawData.updatedAt)
        });
      });
    });
    return {
      records,
      skippedNullCount,
      scaleSummary: '4 niv (1/4/7/10) o 5 niv (2/4/6/8/10) → 0–10',
      formulaSummary: 'Media ponderada solo sobre criterios evaluados (null = omitido)'
    };
  }

  if (slug === 'dictados') {
    const courses = Array.isArray(rawData.courses) ? rawData.courses : [];
    const courseById = new Map(courses.map((c) => [c.id, c]));
    (Array.isArray(rawData.evaluations) ? rawData.evaluations : []).forEach((ev) => {
      const code = cleanCode(ev && (ev.studentCode || ev.studentName));
      if (!code) return;
      const g = parseOptionalNumber(ev && ev.totalGrade);
      if (g === null) {
        skippedNullCount += 1;
        return;
      }
      const c = courseById.get(ev.courseId);
      const score10 = round2(clamp(g, 0, 10));
      records.push({
        dedupKey: `dictados::${ev.id || `${ev.courseId}_${cleanCodeKey(code)}_${ev.date}`}`,
        sourceApp: 'dictados',
        sourceLabel: 'Dictados',
        sourceStorage,
        subjectId: 'lengua',
        categoryId: 'dictados',
        term: normalizeTerm(ev.term),
        groupName: (c && c.name) || String(ev.grade || ''),
        studentCode: code,
        score10,
        rawScore: score10,
        scaleLabel: '0–10',
        formula: 'totalGrade directo (0–10)',
        activityLabel: String(ev.taskTitle || 'Dictado'),
        dateIso: toIsoDate(ev.date)
      });
    });
    return {
      records,
      skippedNullCount,
      scaleSummary: '0–10 directo',
      formulaSummary: 'totalGrade / 10 (conserva 0,00 real; null = omitido)'
    };
  }

  if (slug === 'expresion') {
    const courses = Array.isArray(rawData.courses) ? rawData.courses : [];
    const courseById = new Map(courses.map((c) => [c.id, c]));
    (Array.isArray(rawData.evaluations) ? rawData.evaluations : []).forEach((ev) => {
      const code = cleanCode(ev && (ev.studentCode || ev.studentName));
      if (!code) return;
      const g = parseOptionalNumber(ev && ev.totalGrade);
      if (g === null) {
        skippedNullCount += 1;
        return;
      }
      const c = courseById.get(ev.courseId);
      const isEscrita = ev.modality === 'escrita';
      const score10 = round2(clamp(g, 0, 10));
      records.push({
        dedupKey: `expresion::${ev.id || `${ev.courseId}_${ev.modality}_${cleanCodeKey(code)}_${ev.date}`}`,
        sourceApp: 'expresion',
        sourceLabel: 'Expresión',
        sourceStorage,
        subjectId: 'lengua',
        categoryId: isEscrita ? 'escritura' : 'expresion_oral',
        term: normalizeTerm(ev.term),
        groupName: (c && c.name) || String(ev.grade || ''),
        studentCode: code,
        score10,
        rawScore: score10,
        scaleLabel: '0–10',
        formula: 'totalGrade directo (0–10)',
        activityLabel: `${isEscrita ? 'Escrita' : 'Oral'} · ${String(ev.taskTitle || 'Actividad')}`,
        dateIso: toIsoDate(ev.date)
      });
    });
    return {
      records,
      skippedNullCount,
      scaleSummary: '0–10 directo (Oral / Escrita)',
      formulaSummary: 'Oral → Expresión Oral; Escrita → Escritura (conserva 0,00)'
    };
  }

  if (slug === 'lectura') {
    (Array.isArray(rawData.evaluations) ? rawData.evaluations : []).forEach((ev) => {
      const code = cleanCode(ev && (ev.studentCode || ev.studentName));
      if (!code) return;
      const g = parseOptionalNumber(ev && ev.totalGrade);
      if (g === null) {
        skippedNullCount += 1;
        return;
      }
      const isComp = ev.type === 'comprension';
      const score10 = round2(clamp(g, 0, 10));
      records.push({
        dedupKey: `lectura::${ev.id || `${ev.type}_${cleanCodeKey(code)}_${ev.date}`}`,
        sourceApp: 'lectura',
        sourceLabel: 'Lectura',
        sourceStorage,
        subjectId: 'lengua',
        categoryId: isComp ? 'comprension' : 'lectura',
        term: normalizeTerm(ev.term),
        groupName: String(ev.group || ev.grade || ''),
        studentCode: code,
        score10,
        rawScore: score10,
        scaleLabel: '0–10',
        formula: 'totalGrade directo (0–10)',
        activityLabel: `${isComp ? 'Comprensión' : 'Fluidez'} · ${String(ev.textTitle || 'Lectura')}`,
        dateIso: toIsoDate(ev.date)
      });
    });
    return {
      records,
      skippedNullCount,
      scaleSummary: '0–10 directo (Fluidez / Comprensión)',
      formulaSummary: 'Fluidez → Lectura; Comprensión → Comprensión (1º/2º/3º → T1/T2/T3)'
    };
  }

  if (slug === 'proyectos') {
    const projects = Array.isArray(rawData.projects) ? rawData.projects : [];
    const projById = new Map(projects.map((p) => [p.id, p]));
    (Array.isArray(rawData.evaluations) ? rawData.evaluations : []).forEach((ev) => {
      const proj = projById.get(ev.projectId);
      const teamMembers = Array.isArray(ev.membersSnapshot)
        ? ev.membersSnapshot
        : (proj && Array.isArray(proj.teams)
            ? ((proj.teams.find((t) => t.id === ev.teamId) || {}).members || [])
            : []);
      const groupName = (proj && (proj.group || proj.grade)) || String(ev.grade || '');
      const term = normalizeTerm((proj && proj.term) || ev.term);
      const projTitle = String(ev.projectTitle || (proj && proj.title) || 'Proyecto');

      teamMembers.forEach((member) => {
        const code = cleanCode(member && member.code);
        if (!code) return;
        const res = computeProyectosMemberResult(member, ev);
        const projScore = res.finalGrade !== null ? res.finalGrade : res.productGrade;
        if (projScore !== null) {
          records.push({
            dedupKey: `proyectos::${ev.id}::${cleanCodeKey(code)}::soc_proyectos`,
            sourceApp: 'proyectos',
            sourceLabel: 'Proyectos',
            sourceStorage,
            subjectId: 'sociales',
            categoryId: 'soc_proyectos',
            term,
            groupName,
            studentCode: code,
            score10: projScore,
            rawScore: res.finalGrade !== null ? res.finalGrade : res.productGrade,
            scaleLabel: '0–10 (doble nota)',
            formula: res.formula || 'Producto/final desde rubricSnapshot',
            activityLabel: `${projTitle} (${ev.teamName || 'Equipo'})`,
            dateIso: toIsoDate(ev.date)
          });
        } else {
          skippedNullCount += 1;
        }
        if (res.teamworkGrade !== null) {
          records.push({
            dedupKey: `proyectos::${ev.id}::${cleanCodeKey(code)}::soc_cooperativo`,
            sourceApp: 'proyectos',
            sourceLabel: 'Proyectos',
            sourceStorage,
            subjectId: 'sociales',
            categoryId: 'soc_cooperativo',
            term,
            groupName,
            studentCode: code,
            score10: res.teamworkGrade,
            rawScore: res.teamworkGrade,
            scaleLabel: '0–10 (cooperativo)',
            formula: 'Nota de trabajo cooperativo desde rubricSnapshot',
            activityLabel: `Cooperativo · ${projTitle}`,
            dateIso: toIsoDate(ev.date)
          });
        }
      });
    });
    return {
      records,
      skippedNullCount,
      scaleSummary: '0–10 doble nota (producto + cooperativo)',
      formulaSummary: 'Recalculado desde rubricSnapshot + ajustes individuales (conserva 0,00)'
    };
  }

  return { records: [], skippedNullCount: 0, scaleSummary: 'No compatible', formulaSummary: '' };
}

/**
 * Lee observaciones recientes de `diario_app` / `diario_datos` en **solo lectura**
 * para un código de alumnado (usado en `reports/` con vista previa editable).
 */
export async function readDiarioEntriesForStudent(studentCode, { uid = null, maxItems = 12 } = {}) {
  const targetKey = cleanCodeKey(studentCode);
  if (!targetKey) return { source: 'none', entries: [] };

  const doc = await readSuiteAppDoc('diario', { uid });
  if (!doc.data || !Array.isArray(doc.data.entries)) {
    return { source: doc.source, entries: [] };
  }

  const tagMap = new Map();
  (Array.isArray(doc.data.catalog) ? doc.data.catalog : []).forEach((cat) => {
    (Array.isArray(cat.tags) ? cat.tags : []).forEach((t) => {
      if (t && t.id) tagMap.set(t.id, String(t.label || t.id));
    });
  });

  const filtered = doc.data.entries
    .filter((en) => en && cleanCodeKey(en.studentCode) === targetKey)
    .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))
    .slice(0, maxItems)
    .map((en) => ({
      id: String(en.id || ''),
      dateIso: toIsoDate(en.createdAt),
      term: normalizeTerm(en.term),
      subject: String(en.subject || 'general'),
      polarity: String(en.polarity || 'neutral'),
      tagLabels: (Array.isArray(en.tagIds) ? en.tagIds : []).map((id) => tagMap.get(id) || id),
      note: String(en.note || '').trim()
    }));

  return { source: doc.source, entries: filtered };
}
