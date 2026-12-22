# Capa compartida (`shared/`)

Módulos ES reutilizables (HTML/CSS/JS puro, sin paso de compilación) compartidos por las apps de `SuiteDocente`. Funcionan tanto en servidor local (`http://127.0.0.1:8765/`) como en GitHub Pages (`/suitedocente/`).

## Módulos disponibles

| Archivo | Propósito |
| --- | --- |
| `firebase.js` | Firebase Auth (Google) + Firestore aislado por `slug` (`${slug}_app/{userId}`) con carga dinámica. |
| `recortables.js` | Generador compartido de tarjetas recortables de feedback para cuadernos. |
| `apps-registry.js` | Registro único de apps (`SUITE_APPS`, `CORE_TOOL`) y resolución de rutas relativas (`getSuiteBasePath`, `resolveSuiteUrl`, `detectCurrentSlug`). |
| `core-store.js` | Almacén único de alumnado anónimo, grupos y etiquetas funcionales (`core_app/{userId}`, caché local por usuario `core_datos` / `core_datos__{uid}`), validadores RGPD, importación masiva y escaneo en solo lectura de apps existentes. |
| `core-bridge.js` | Puente reutilizable para las apps: lectura segura de `core_app` (local + nube solo lectura), chips discretos de apoyo (ocultos al imprimir), aviso de copias DUA en lectura y modal de vista previa *«Sincronizar con Alumnado único»*. |
| `cross-reader.js` | Lector cruzado de **estricto solo lectura** para leer notas normalizadas (`0–10`, `null` ≠ `0`) desde `cuadernos`, `dictados`, `expresion`, `lectura` y `proyectos` (en `medias/`) y apuntes recientes desde `diario/` (en `reports/`). |
| `app-switcher.js` + `app-switcher.css` | Barra superior discreta y táctil para saltar entre apps, volver a portada y abrir `/alumnado/`. Oculta automáticamente en `@media print`. |
| `charts-theme.js` + `charts-theme.css` | Tema semántico claro/oscuro, helpers `null`-safe (`meanOrNull`, `computeTrend`), orden de capas (`LINE_PRIMARY` > `LINE_REFERENCE` > `BAR_*`), KPIs, estados vacíos y plugin `sdReference` (`beforeDatasetsDraw`) para Chart.js 4.4.3. |

## Cómo integrarlos en una app (cuando se decida migrarla)

Usar siempre **rutas relativas** (`../shared/...`) dentro de `${slug}/app.js`:

```js
import { mountAppSwitcher } from '../shared/app-switcher.js';
import { loadCoreData, getActiveGroups, getStudentsByGroup, getSupportSummary } from '../shared/core-store.js';

// 1) Montar el selector de apps (idempotente, oculto al imprimir)
mountAppSwitcher();

// 2) Leer grupos, códigos anónimos y resumen de apoyos (solo lectura si solo se consulta)
const core = loadCoreData();
const grupos = getActiveGroups(core);
const resumen = grupos[0] ? getSupportSummary(core, grupos[0].id) : null;
```

## Compatibilidad offline (PWA / Service Worker)

Cada `${slug}/sw.js` ya debe interceptar únicamente peticiones `GET` dentro de `self.registration.scope` y de `new URL('../shared/', self.registration.scope).href`.

Al integrar la capa compartida en una app, añade estas rutas relativas a su lista `ASSETS` y sube su `CACHE_NAME`:

```js
'../shared/apps-registry.js',
'../shared/core-store.js',
'../shared/core-bridge.js',
'../shared/cross-reader.js',
'../shared/app-switcher.js',
'../shared/app-switcher.css'
```

*(Mantén también `'../shared/firebase.js'` y `'../shared/recortables.js'` en las apps que ya los usan.)*

Al ser rutas relativas (`../shared/...`), el navegador y el Service Worker las resuelven correctamente tanto en `http://127.0.0.1:8765/<app>/` como en `https://<usuario>.github.io/suitedocente/<app>/`.

## Privacidad y RGPD

- `core_app/{userId}` almacena exclusivamente **códigos anónimos** (ej. `EP3-01`), grupos y **etiquetas funcionales** (`apoyo_visual`, `lectura_adaptada`, `tiempo_extra`, `apoyo_grafomotor`, `pautas_paso_a_paso`, `enriquecimiento`, `e_adicional`).
- No incluir nunca nombres, apellidos ni términos clínicos o diagnósticos.
- `scanExistingAppsRoster()` trabaja en **estricto modo solo lectura**: nunca escribe ni modifica datos de `cuadernos_app`, `dictados_app`, `expresion_app`, `lectura_app`, `diario_app`, `proyectos_app` ni `reports_app`.
