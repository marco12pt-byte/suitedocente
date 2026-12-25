---
name: impresion-a4-bn
description: >-
  Estándar de impresión A4 en blanco y negro real y tarjetas recortables de
  feedback en SuiteDocente. Usar al crear, ajustar o depurar estilos
  @media print, hojas imprimibles A4 o recortables en cuadernos/, dictados/,
  shared/recortables.js, shared/theme.css, shared/rubric-matrix.css u otras
  apps de la suite. No usar para cambios exclusivos de pantalla sin impacto en
  impresión ni para lógica de datos o Firebase.
---

# Impresión A4 en blanco y negro y recortables

Procedimiento bajo demanda para garantizar salidas A4 limpias, legibles y ahorradoras de tinta en todas las apps de `SuiteDocente`.

## 1. Reglas obligatorias de `@media print` (B/N real)

- **Forzar paleta clara incluso con modo oscuro activo**:
  - Restablecer variables y `color-scheme: light !important` en `:root, :root[data-theme="dark"], html.dark, html[data-theme="dark"]` (siguiendo `shared/theme.css`, `cuadernos/styles.css` y `dictados/styles.css`).
  - Usar fondo `#ffffff !important` y texto `#000000 !important`; neutralizar clases de modo oscuro (`dark:bg-*`, `dark:text-*`, `dark:border-*`).
- **Sin bloques de color ni fondos oscuros**:
  - Limitar los sombreados a grises muy claros (`#fafafa`, `#ececec`, `#e2e2e2`) para cabeceras o celda seleccionada con borde negro (`inset 0 0 0 1.5pt #000`).
  - Usar `print-color-adjust: exact` / `-webkit-print-color-adjust: exact` solo para asegurar dichos contrastes B/N.
- **Ocultar toda la interfaz de pantalla**:
  - Navegación, `.topbar`/`#topbar`, `#sidebar`, `.tabs-bar`, botones, modales (`.modal-backdrop`), toasts, `.no-print`, selector de tema (`.sd-theme-toggle`, `#btn-toggle-dark`) y chips de apoyo (`shared/core-bridge.js`).
  - Barra compartida de `shared/app-switcher.js` (`.sd-switcher`, `.sd-switcher-popover`, `.sd-switcher-backdrop` y `--sd-switcher-h: 0px`, ya cubierto en `shared/app-switcher.css`).
- **Márgenes A4 y paginación limpia**:
  - Tablas-matriz anchas (`cuadernos/`, `dictados/`): `@page { size: A4 landscape; margin: 9mm 11mm; }`.
  - Documentos verticales y recortables: `@page { size: A4 portrait; margin: 10mm; }`.
  - Eliminar `overflow: hidden` y `max-height` en contenedores (`.table-wrap`, `.sd-rm-wrap`, `.card`) y fijar `min-width: 0 !important` en tablas.
  - Evitar cortes a mitad de elemento con `break-inside: avoid; page-break-inside: avoid;` en `tbody tr`, `.print-card` y `.cut-card`.

## 2. Patrón de tarjetas recortables (`cuadernos/` y `dictados/`)

- **Reutilizar siempre `shared/recortables.js`** (`openCutoutModal(...)`) en lugar de duplicar generadores en cada app.
- Formato estándar:
  - Hoja A4 vertical (`10mm`), 1 o 2 columnas (`cols-1` / `cols-2`).
  - Borde discontinuo (`1pt dashed #444`) con marca `✂` (`&#9986;`).
  - Puntos `●`/`○` para resumen de criterios, insignia de nota en B/N y comentario escrito o líneas para feedback manual.
  - Solo códigos anónimos del alumnado (RGPD) y compatibilidad con impresión/PDF y descarga `.doc`.

## 3. Vista previa obligatoria en navegador

Antes de dar por cerrada una tarea que afecte a impresión o recortables:

1. Abrir la vista afectada en servidor HTTP local y activar la **vista previa de impresión** (`@media print`).
2. Repetir la comprobación partiendo de **modo claro** y partiendo de **modo oscuro** activo.
3. Verificar que:
   - No aparecen barras de navegación, botones, selector de tema ni `shared/app-switcher.js`.
   - No quedan fondos oscuros ni texto de bajo contraste.
   - La tabla o las tarjetas caben íntegramente en A4 sin recortes laterales ni saltos partidos.
