# AGENTS.md — SuiteDocente

Guía de arquitectura, convenciones y restricciones obligatorias para trabajar en `SuiteDocente`.

## 1. Arquitectura general

`SuiteDocente` es una suite personal de herramientas docentes desplegada directamente en **GitHub Pages**, sin paso de compilación ni dependencias de desarrollo.

```text
SuiteDocente/
├── index.html              # Portada-lanzador responsive (PC, iPad y móvil)
├── .gitignore
├── AGENTS.md
├── .agents/
│   └── skills/             # Agent Skills bajo demanda (rúbricas, impresión A4, cierre Git)
├── shared/
│   └── firebase.js         # Módulo ES reutilizable: Firebase Auth (Google) + Firestore
└── cuadernos/              # App activa: Rúbricas de Cuadernos LOMLOE v5
    ├── index.html          # Estructura HTML + scripts defer CDN + app.js (type="module")
    ├── styles.css          # Estilos completos, incluido @media print A4 B/N alto contraste
    ├── app.js              # Lógica JS completa (ES module)
    ├── manifest.json       # Rutas relativas (./) y scope aislado
    ├── sw.js               # Service Worker aislado (CACHE_PREFIX = 'cuadernos-')
    ├── icon-192.png
    └── icon-512.png
```

- `reports/` queda reservada para una fase futura. No crear ni modificar esa carpeta salvo petición explícita.

## 2. Reglas tecnológicas estrictas

- **HTML, CSS y JavaScript puro** únicamente. Prohibido React, Vite, npm, bundlers o pasos de build.
- Todo debe funcionar directamente en GitHub Pages usando **ES modules estándar** (`<script type="module">`).
- Librerías externas permitidas solo mediante `<script defer>` desde CDN (Chart.js, SheetJS, Mammoth en `cuadernos/index.html`) o carga dinámica (`import(...)`) en `shared/firebase.js`.
- En la portada raíz (`index.html`), enlazar siempre cada app **con barra final** (`./cuadernos/`) para aislar correctamente las rutas relativas y el scope de su PWA/Service Worker.

## 3. Estrategia de aislamiento por `slug`

Cada aplicación de la suite se identifica mediante un `slug` único en minúsculas (actualmente `'cuadernos'`):

1. **`localStorage`**:
   - `${slug}_datos` (estado principal; en Cuadernos: `cuadernos_datos`)
   - `${slug}_config` (configuración local; en Cuadernos: `cuadernos_config`)
   - `${slug}_corrupto_backup` (copia automática ante JSON corrupto; en Cuadernos: `cuadernos_corrupto_backup`)
2. **Firestore (`shared/firebase.js`)**:
   - Proyecto Firebase existente: `cuadernos-4177e` (`EMBEDDED_FIREBASE_CONFIG`).
   - Colección aislada por app: `${slug}_app` con documento `{userId}` (en Cuadernos: `cuadernos_app/{userId}`).
   - Carga **dinámica** de los módulos de `gstatic.com` (`firebase-app.js`, `firebase-auth.js`, `firebase-firestore.js`) dentro de `ensureInitialized()` para garantizar que el modo local funcione sin errores incluso sin conexión.
   - Mantener intactos: modo local aislado sin sesión, detección de `permission-denied`, sincronización privada de `_privateAi` (API Key y modelo de Gemini) y cambio de `firebaseConfig` personalizada.
   - **Reglas de Firestore (`firestore.rules`, `firebase.json`, `.firebaserc`)**: cada vez que se cree una app o colección nueva `{slug}_app`, actualizar `firestore.rules` (usando el subagente `firestore-rules-author` y la skill `firebase-security-rules-auditor`, manteniendo `isAuthorizedTeacher(userId)` por `UID` y sin correos personales en el repo público), validar la sintaxis con `npx -y firebase-tools@latest deploy --only firestore:rules --dry-run`, mostrar el diff completo al usuario antes de publicar y ejecutar `npx -y firebase-tools@latest deploy --only firestore:rules` solo tras su confirmación cuando el CLI esté autenticado.
3. **Service Worker (`${slug}/sw.js`)**:
   - `CACHE_PREFIX = '${slug}-'` (en Cuadernos: `'cuadernos-'`, `CACHE_NAME = 'cuadernos-v6'`).
   - En `activate`, purgar únicamente cachés que empiecen por `CACHE_PREFIX` y sean distintas de `CACHE_NAME`.
   - En `fetch`, interceptar solo peticiones `GET` dentro de `self.registration.scope` o de `new URL('../shared/', self.registration.scope).href`. Dejar pasar sin tocar CDNs externos, API de Gemini y Firebase Auth/Firestore.
4. **Manifiesto (`${slug}/manifest.json`)**:
   - `id`, `start_url`, `scope` y rutas de `icons` siempre relativas (`./`), nunca absolutas ni apuntando a `/Cuadernos/`.

## 4. Esquema y reglas curriculares LOMLOE v5 (`cuadernos/`)

- **Esquema de datos**: mantener `CURRENT_SCHEMA_VERSION = 4` y la función idempotente `migrarDatos` compatible con versiones anteriores.
- **Normativa**: Decreto 61/2022, de 13 de julio (BOCM n.º 169), Comunidad de Madrid.
- **Referencias documentales (`docs/`)**:
  - `docs/curriculo/` = normativa oficial prescriptiva. Al crear o ajustar rúbricas, criterios de evaluación o prompts de IA en las apps educativas, consultar primero `docs/curriculo/lengua-ep.md` y `docs/curriculo/sociales-ep.md`, y acudir al decreto completo (`docs/curriculo/BOCM-20220718-1.md`) solo si hace falta detalle adicional.
  - `docs/inclusion/` = apoyo metodológico no normativo; consultar al diseñar adaptaciones DUA/DEA, apoyos de acceso y prompts inclusivos (ej. en `lectura`, `materiales`, `dictados`, `expresion`, `reports`).
  - `docs/pedagogia/` = dinámicas cooperativas, rutinas de pensamiento, calentamientos y técnicas de feedback; consultar al diseñar actividades o recursos didácticos (ej. en `proyectos`, `materiales`).
  - `docs/privado/` = estrictamente local e ignorado por Git (`.gitignore`) para documentos internos de centro o material con derechos de autor; **no subir nunca** contenido de esa carpeta a GitHub.
- **Áreas y criterios v5**:
  - Lengua Castellana: códigos `4.1`, `5.1`, `9.1`, `9.2`.
  - Ciencias Sociales: códigos `1.1`, `1.2`, `3.1`.
- **Escalas de evaluación**: 4 y 5 niveles, siempre con `N2 = Necesita apoyo` (coherente con `IN < 5`).
- **Calificaciones oficiales Art. 22.2**: `IN`, `SU`, `BI`, `NT`, `SB`.
- **Medidas de acceso**: marca `adaptedAccess` (Arts. 14–16).
- **Asistente IA**: conservar `AbortController` (timeout de 60 s, cancelación y soporte multifile).
- **Compartir plantilla limpia (`#rubrica=`)**: nunca incluir datos de alumnado, observaciones ni `_privateAi`/API Keys.
- **Impresión A4**: conservar `@media print` en blanco y negro de alto contraste (ver skill `impresion-a4-bn`).

## 5. Privacidad y RGPD (LO 3/2018 · Art. 26 Decreto 61/2022)

- **Nunca** escribir claves privadas (API Key de Gemini) ni credenciales en el código fuente o en commits. La API Key se introduce únicamente en la interfaz del navegador.
- **Nunca** incluir nombres reales de alumnado en el repositorio; utilizar exclusivamente códigos pseudonimizados (p. ej. `Y2-01 (Ejemplo)`).
- `_privateAi` se sincroniza únicamente dentro del documento privado de Firestore del titular autenticado y nunca se exporta ni se comparte en `#rubrica=`.

## 6. Verificación local

- Servir siempre mediante servidor HTTP local (los ES modules y Service Workers no funcionan bajo `file://`).
- En `localhost` es normal que Firebase bloquee la conexión en la nube por la restricción de dominio HTTP de la API Key. **No modificar** la configuración de Firebase por este motivo.

## 7. Sincronización entre portátil y sobremesa (Git)

- **Al empezar una sesión (antes de editar archivos)**: comprobar el estado del repositorio y ejecutar `git pull` para traer los últimos cambios subidos desde el otro ordenador, confirmando si había novedades o si ya estaba al día.
- **Si hay cambios locales sin subir antes de `git pull`**: avisar al usuario antes de tocar nada para evitar conflictos.
- **Autoauditoría previa al cierre**: al terminar cada tarea, realizar primero una autoauditoría completa (verificación funcional/visual en servidor HTTP local si aplica, 0 errores de consola o módulos, revisión de privacidad/RGPD y limpieza de scripts o servidores temporales; checklist detallado en la skill `autoauditoria-git`).
- **Commit y push automáticos**: si la autoauditoría pasa sin fallos y el árbol de trabajo contiene únicamente los cambios esperados, ejecutar automáticamente `git add`, `git commit` (con un mensaje claro en español) y `git push` sin pedir confirmación previa para dejar el repositorio sincronizado antes de cambiar de equipo.
- **Cuándo detenerse y consultar**: solo parar y preguntar al usuario antes de hacer commit/push si se detecta algún error, conflicto de Git, duda de diseño o cambios inesperados en archivos que no correspondían a la tarea.
- **Árbol de trabajo limpio**: mantener siempre el repositorio limpio, sin dejar scripts ni servidores temporales de prueba.

## 8. Agent Skills del repositorio (`.agents/skills/`)

Para ahorrar contexto en cada turno, el detalle operativo se carga bajo demanda desde estas 3 skills:

- **`rubricas-cuadernos`** (`.agents/skills/rubricas-cuadernos/SKILL.md`): estándar visual de tabla-matriz compacta, referentes `CE` limpios, lenguaje inclusivo grafomotor, consulta curricular en `docs/` y protección de `id`, `rubricSnapshot` y `migrarDatos`.
- **`impresion-a4-bn`** (`.agents/skills/impresion-a4-bn/SKILL.md`): reglas de `@media print` A4 en blanco y negro real (incluso desde modo oscuro), ocultación de controles y `shared/app-switcher.js`, tarjetas recortables y vista previa obligatoria.
- **`autoauditoria-git`** (`.agents/skills/autoauditoria-git/SKILL.md`): checklist de cierre de la sección 7 (servidor HTTP sin Node, consola/ES modules, responsive, RGPD, `CACHE_NAME` en `sw.js`, limpieza y `git add`/`commit`/`push`).
