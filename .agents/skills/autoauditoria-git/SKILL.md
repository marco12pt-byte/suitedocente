---
name: autoauditoria-git
description: >-
  Checklist de autoauditoría de cierre, privacidad RGPD, Service Worker y
  sincronización Git para SuiteDocente (sección 7 de AGENTS.md). Usar al
  terminar cualquier tarea con cambios en archivos antes de hacer git add,
  commit y push. No usar en consultas de solo lectura sin cambios en el repo.
---

# Autoauditoría de cierre y sincronización Git

Procedimiento de verificación previo al `git commit` y `git push` automáticos definido en la sección 7 de `AGENTS.md`.

## 1. Servidor HTTP local (sin Node)

- Cuando haya cambios en apps, HTML, CSS o JS, servir siempre por HTTP local (nunca `file://`):
  - `python -m http.server 8765 --bind 127.0.0.1`
  - Alternativa: `py -m http.server 8765 --bind 127.0.0.1` (o `System.Net.HttpListener` en PowerShell si no hay Python).
- En `localhost` es normal que Firebase bloquee la conexión en la nube por restricción de dominio HTTP de la API Key. **No modificar** `shared/firebase.js` por este motivo.

## 2. Consola, módulos ES y responsive

- **0 errores de consola JS** y **0 errores 404** en ES modules (`<script type="module">`) o imports relativos (`../shared/...`).
- **Responsive**: comprobar en móvil (`~390px`), tablet (`~768px`) y escritorio (`>=1280px`), en modo claro y modo oscuro, sin desbordamientos horizontales no deseados.
- Si se modificaron estilos `@media print` o tarjetas recortables, completar además la vista previa de `impresion-a4-bn`.

## 3. Revisión RGPD en el diff

Revisar `git diff` y archivos nuevos antes de preparar el commit:

- **Solo códigos anónimos** (ej. `Y2-01 (Ejemplo)`, `EP3-01`); 0 nombres o apellidos reales de alumnado y 0 diagnósticos o datos clínicos.
- **`_privateAi` aislado**: nunca exportado ni incluido en enlaces `#rubrica=`.
- **0 claves privadas / API Keys** de Gemini ni credenciales en código fuente o commits.
- **0 archivos de `docs/privado/`** rastreados o añadidos.

## 4. Service Worker (`sw.js`) y limpieza

- Si se modificó algún archivo servido por una app (incluidos módulos en `shared/` cacheados por ella), incrementar `CACHE_NAME` en su `${slug}/sw.js` conservando `CACHE_PREFIX = '${slug}-'` y comprobar que cualquier asset nuevo figura en `ASSETS`.
- No tocar ningún `sw.js` si solo se editaron `AGENTS.md`, `docs/` o `.agents/skills/`.
- Detener cualquier servidor temporal y eliminar scripts o archivos de prueba.
- Ejecutar `git status` para confirmar que solo aparecen los archivos esperados de la tarea.

## 5. Commit y push automáticos

- **Si todo pasa sin fallos** y el árbol contiene únicamente los cambios esperados:
  1. `git add <archivos>`
  2. `git commit -m "<mensaje claro en español>"`
  3. `git push`
- **Detenerse y consultar al usuario** únicamente si hay algún error sin resolver, conflicto de Git, duda de diseño o cambios inesperados en archivos ajenos a la tarea.
