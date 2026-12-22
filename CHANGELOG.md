# Changelog

## 2.0.0

Versión con cambios incompatibles. Ver [MIGRATION.md](./MIGRATION.md).

### Corregido
- **Configuración del `.env` embebida en el paquete.** La librería leía `import.meta.env`, y Vite reemplazaba esas lecturas por los valores del `.env` de desarrollo al compilar. Las apps consumidoras heredaban el client ID, la URL de GAM y el redirect URI del desarrollador. Ahora la configuración es explícita y `check:dist` lo verifica antes de cada `npm pack`.
- **Validación de `state` evitable.** El callback no verificaba el `state` si faltaba en la URL o en el storage. Ahora es obligatorio, y una discrepancia lanza `invalid_state`.
- **Proxy de desarrollo dentro de la librería.** En el navegador, las URLs absolutas de GAM se reescribían a `/api-gam/...`, lo que rompía el canje de tokens en producción.
- **`codeChallenge` externo.** Producía un challenge que no coincidía con el verifier guardado.
- **Transacción PKCE.** Ahora expira (TTL de 10 minutos), se elimina siempre tras el callback, haya éxito o error, y ya no se copia a `localStorage`.
- **Doble canje con React StrictMode.** `handleCallback` es idempotente por `code`.
- **Cliente React recreado en cada render** cuando se pasaba `config` inline.
- **Errores de GAM con HTTP 200** (`{ error: {...} }`, `{ Code, Message }`) no se detectaban en refresh ni en userinfo.
- **Preflight CORS innecesario** en `/userinfo`, por enviar `Content-Type` en un GET.
- **Sesgo de módulo** en la generación del `code_verifier`.
- **`package.json`:**
  - los `types` no se resolvían por el orden de condiciones en `exports`;
  - las dependencias de la app demo (vite, express, tailwind, `@google/genai`…) se instalaban en las apps consumidoras;
  - la versión `1.0.03` no era semver válido.

### Agregado
- `@eleduard/gam-auth/server`: `GamServerClient`, cliente confidencial con `client_secret`. Incluye Authorization Code + PKCE + secret (sin estado en memoria), password grant, refresh y userinfo, además de `getGamServerConfigFromEnv`.
- `GamAuthError` con códigos estables (`invalid_state`, `transaction_expired`, `idp_error`, `network_error`, …).
- Protección del secret: `GamAuthClient` rechaza `clientSecret` en el navegador (salvo `dangerouslyAllowBrowserSecret`), y `GamServerClient` no se puede usar en el navegador.
- React:
  - `getAccessToken()` con renovación automática *single-flight*;
  - `isRefreshing`;
  - expiración de la sesión;
  - sincronización entre pestañas;
  - `tokenStorage` configurable;
  - `logout({ federated })`;
  - componente `<GamCallback>`.
- `returnTo` en el login, `buildLogoutUrl()`, `storageKeyPrefix`, `transactionTtlMs`, inyección de `fetch`.
- Subpaths `./react` y `./server`. React pasa a ser `peerDependency` opcional. Tipos compatibles con `moduleResolution` `bundler`, `node16` y `nodenext`.
- Tests con Vitest: PKCE (vector del RFC 7636), cliente, servidor, protección en el navegador y React.

### Eliminado
- App demo, plugin de proxy de Vite y backend de ejemplo. Los ejemplos pasan a [docs/](./docs/).
- `resolveProxyEndpoint`, `setConfig`, `getStoredPkceSession` / `savePkceSession` / `clearPkceSession` y los resultados `{ success, data }`.

## 1.0.03 y anteriores

Versiones publicadas como `@genexus/gam-auth`.
