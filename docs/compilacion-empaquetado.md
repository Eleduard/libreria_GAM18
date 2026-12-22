# Compilación, empaquetado y distribución

La librería se compila a **ES Modules** con Vite (modo librería) y los tipos se generan con `tsc`.

---

## Scripts

| Script | Qué hace |
| :--- | :--- |
| `npm run typecheck` | Verifica tipos de `src/` y `test/`. |
| `npm test` | Ejecuta los tests (Vitest, con jsdom para React). |
| `npm run build` | Limpia `dist/`, compila `index`, `react` y `server` con Vite, y emite los `.d.ts` en `dist/types`. |
| `npm run check:dist` | Verifica que el build no tenga configuración de entorno embebida (ver abajo). |
| `npm pack` | Ejecuta `prepack` (`build` + `check:dist`) y genera el `.tgz`. |

## Entry points (`package.json` → `exports`)

| Subpath | Archivo | Importa React |
| :--- | :--- | :--- |
| `@eleduard/gam-auth` | `dist/index.js` | No |
| `@eleduard/gam-auth/react` | `dist/react.js` | Sí (peer dependency) |
| `@eleduard/gam-auth/server` | `dist/server.js` | No |

En cada entrada, la condición `types` va **primero**. Si va después de `import`, TypeScript no encuentra los tipos. React es una `peerDependency` opcional: un backend que solo usa `/server` no necesita tenerlo instalado.

## Por qué la librería no lee variables de entorno

En la v1, la librería leía `import.meta.env`. Al compilarla, Vite **reemplazaba** `import.meta.env` por un objeto con los valores del `.env` de desarrollo, que quedaban embebidos en `dist`. Las apps que la instalaban heredaban el client ID, la URL de GAM y el redirect URI del desarrollador.

En la v2:
- El código no accede a `import.meta.env` ni a `process.env`. La app pasa su configuración, o su objeto de entorno a `getGamConfigFromEnv(env)` / `getGamServerConfigFromEnv(env)`.
- `vite.config.ts` usa un `envPrefix` que no coincide con ninguna variable real.
- `npm run check:dist` falla si `dist/`:
  - contiene algún valor de los archivos `.env` locales,
  - usa `import.meta.env` o `process.env`,
  - contiene un objeto literal de variables `VITE_*`,
  - o si `index.js` o `server.js` importan React.

  Además se ejecuta automáticamente antes de `npm pack`.

## Generar el `.tgz`

```bash
npm install
npm test
npm pack            # build + check:dist + empaquetado
# → eleduard-gam-auth-2.0.0.tgz
```

El tarball contiene solo `dist/`, `README.md`, `CHANGELOG.md`, `MIGRATION.md` y `package.json`. Podés comprobarlo con `npm pack --dry-run`.

## Instalar en otra aplicación

```bash
npm install /ruta/a/eleduard-gam-auth-2.0.0.tgz
```

Para actualizar, subí la versión en `package.json` (semver: `2.0.1`, `2.1.0`, …) antes de `npm pack`. Si npm usa una copia en caché, desinstalá y volvé a instalar:

```bash
npm uninstall @eleduard/gam-auth
npm install /ruta/a/eleduard-gam-auth-2.0.1.tgz
```
