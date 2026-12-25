---
name: rubricas-cuadernos
description: >-
  Estándar visual, curricular y de integridad de datos para rúbricas en
  SuiteDocente. Usar al crear, revisar, ajustar o migrar rúbricas, criterios de
  evaluación, descriptores o tablas-matriz en cuadernos/, shared/rubric-matrix.css,
  shared/rubric-matrix.js y apps con rúbrica (dictados/, expresion/, lectura/,
  proyectos/). No usar para cambios de maquetación ajenos a rúbricas,
  sincronización Firebase ni cierre Git.
---

# Rúbricas compactas estilo Cuadernos

Guía bajo demanda para mantener consistencia visual, curricular y de datos en las tablas-matriz de evaluación de `SuiteDocente`.

## 1. Estándar visual de tabla-matriz

- **Estructura clásica y escaneable**: usar `table.rubric-table` (`cuadernos/styles.css`) o `table.sd-rm-table` (`shared/rubric-matrix.css` y `shared/rubric-matrix.js`) con `table-layout: fixed`, encabezados `sticky` y scroll horizontal táctil en móvil/tablet.
- **Filas = criterios**:
  - Título breve y claro (`.crit-title` / `.sd-rm-crit-title`).
  - Referente `CE` limpio y discreto: borde fino y fondo transparente (`.crit-ce-code` / `.sd-rm-ce-code`, `.pill-ce` / `.sd-rm-pill-ce`), **sin cajas azules envolventes** ni badges recargados.
  - Peso porcentual alineado en el pie de la celda de criterio (`.pill-wt` / `.sd-rm-pill-wt`).
- **Columnas = niveles**:
  - Escalas de **4 o 5 niveles**, siempre con `N2 = Necesita apoyo` (coherente con `IN < 5`).
  - Mostrar puntuación equivalente sobre 10 en la cabecera (`.lvl-pts` / `.sd-rm-pts`).
  - Equivalencia oficial Art. 22.2 (Decreto 61/2022): `IN`, `SU`, `BI`, `NT`, `SB`.

## 2. Redacción de descriptores

- Redactar descriptores **breves, directamente observables y progresivos** entre niveles contiguos.
- Usar **lenguaje inclusivo grafomotor**: valorar legibilidad funcional, organización del trabajo y uso autónomo de apoyos; evitar juicios estéticos rígidos sobre caligrafía o trazado, especialmente cuando existe `adaptedAccess` (Arts. 14–16).
- Mantener la misma estructura semántica en modo claro, modo oscuro (`html.dark` / `html[data-theme="dark"]`) e impresión A4 B/N.

## 3. Consulta curricular bajo demanda (sin copiar el currículo)

No duplicar literales normativos en código ni en prompts fijos; consultar solo lo necesario en cada tarea:

- **Lengua Castellana** (`cuadernos/`: CE `4.1`, `5.1`, `9.1`, `9.2`): leer `docs/curriculo/lengua-ep.md`.
- **Ciencias Sociales** (`cuadernos/`: CE `1.1`, `1.2`, `3.1`): leer `docs/curriculo/sociales-ep.md`.
- **Detalle normativo adicional**: acudir a `docs/curriculo/BOCM-20220718-1.md` únicamente si falta precisión literal.
- **Inclusión / DUA / DEA**: consultar `docs/inclusion/pautas-dua-base.md` y `docs/inclusion/README.md` al redactar apoyos de acceso o adaptaciones.
- **Nunca** leer, citar ni copiar contenido de `docs/privado/` hacia el código o commits.

## 4. Protección de IDs, históricos y migraciones

- **Conservar `id` existentes** de cursos, criterios y alumnado; no renombrar ni regenerar identificadores ya persistidos.
- **No mutar `rubricSnapshot` congelados** en evaluaciones guardadas (`dictados/app.js`, `expresion/app.js`, etc.) ni `criteriaSnapshot` / `rubricSignature` dentro de `revisions` en `cuadernos/app.js`.
- Mantener `CURRENT_SCHEMA_VERSION = 4` y la función idempotente `migrarDatos` en `cuadernos/app.js`, compatible con datos v1–v4 sin perder notas previas.
- Al compartir plantillas mediante `#rubrica=`, excluir siempre alumnado, observaciones, `_privateAi` y cualquier credencial.

## 5. Verificación rápida

1. Confirmar visualmente en pantalla que los referentes `CE` carecen de cajas azules envolventes y que las filas/columnas se escanean sin desbordamiento.
2. Comprobar que no se alteran `id`, `rubricSnapshot`, `revisions` ni `migrarDatos`.
3. Si cambia el render de impresión, validar también con la skill `impresion-a4-bn`.
