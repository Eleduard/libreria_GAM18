# Migración de v1 (`@genexus/gam-auth`) a v2 (`@eleduard/gam-auth`)

## 1. Paquete e imports

```bash
npm uninstall @genexus/gam-auth
npm install /ruta/a/eleduard-gam-auth-2.0.0.tgz
```

| v1 | v2 |
| :--- | :--- |
| `import { GamAuthClient } from '@genexus/gam-auth'` | `import { GamAuthClient } from '@eleduard/gam-auth'` |
| `import { GamAuthProvider, useGamAuth } from '@genexus/gam-auth'` | `import { GamAuthProvider, useGamAuth } from '@eleduard/gam-auth/react'` |
| Backend con `GamAuthClient` + `clientSecret` | `import { GamServerClient } from '@eleduard/gam-auth/server'` |

## 2. Configuración explícita

La v1 leía `VITE_GAM_*` / `GAM_*` automáticamente y, por cómo compila Vite, **embebía el `.env` del desarrollador de la librería**. La v2 no lee variables de entorno:

```ts
// v2: la app pasa su configuración
new GamAuthClient({
  baseUrl: import.meta.env.VITE_GAM_BASE_URL,
  clientId: import.meta.env.VITE_GAM_CLIENT_ID,
  redirectUri: `${window.location.origin}/oauth/gam/callback`,
});
// o: new GamAuthClient(getGamConfigFromEnv(import.meta.env, { redirectUri }))
```

- `redirectUri` es obligatorio. La v1 lo deducía.
- `getGamConfigFromEnv(env, overrides?, { prefix? })` ahora **recibe** el objeto de entorno, devuelve un `GamConfig` y nunca lee el client secret.
- `VITE_GAM_CLIENT_SECRET` ya no se lee. El secret solo va en el backend.
- Se eliminó el proxy implícito `/api-gam` (`resolveProxyEndpoint`). Si usabas el proxy de Vite, configurá `baseUrl: '/tu-prefijo/MiApp'` y `server.proxy` en tu app (ver [solución de problemas](./docs/solucion-de-problemas.md#2-error-de-cors-blocked-by-cors-policy--network_error)).

## 3. Client secret

| v1 | v2 |
| :--- | :--- |
| `new GamAuthClient({ clientSecret })` funcionaba en el navegador | Lanza `config_error` en el navegador |
| Password grant hecho por la app demo desde el navegador | `GamServerClient.passwordGrant()` en el backend |

## 4. API del cliente

| v1 | v2 |
| :--- | :--- |
| `buildAuthorizeUrl(params)` → `{ url, codeVerifier, state, codeChallenge }` | `createAuthorizeUrl({ scope?, returnTo?, extraParams? })` → `{ url, state }` |
| `additionalParams` | `extraParams` (no puede pisar parámetros PKCE) |
| Validación manual de `state` + `exchangeCodeForToken({ code })` + `clearPkceSession()` | `handleCallback(url?)` → `{ tokens, returnTo }` (valida, canjea y limpia) |
| `exchangeCodeForToken(...)` → `{ success, data }` | `exchangeCode({ code, codeVerifier, redirectUri })` → `GamTokenSet` (lanza `GamAuthError`) |
| `refreshAccessToken(rt)` → `{ success, data }` | `refreshToken(rt)` → `GamTokenSet` |
| `getUserInfo(token)` → `{ success, data }` | `getUserInfo(token)` → `GamUserInfo` |
| `getStoredPkceSession` / `savePkceSession` / `clearPkceSession` | Internos; `clearTransactions()` |
| `setConfig()` | Eliminado: creá otra instancia |
| — | `buildLogoutUrl({ postLogoutRedirectUri, accessToken })` |

### Errores

La v1 devolvía `{ success: false, rawError }` en unos casos y lanzaba excepciones en otros. La v2 **siempre lanza** `GamAuthError` con `code`, `status`, `gamCode`, `endpoint` y `details`.

```ts
try {
  const { tokens } = await client.handleCallback();
} catch (err) {
  if (isGamAuthError(err)) console.log(err.code, err.message);
}
```

### Tokens

`data.access_token` → `tokens.accessToken`; `refresh_token` → `refreshToken`. Hay un nuevo campo `expiresAt` (epoch en ms). La respuesta original sigue disponible en `tokens.raw`.

## 5. React

| v1 | v2 |
| :--- | :--- |
| `persistSession={true}` | `tokenStorage="local"` (default), `"session"`, `"memory"` o un `GamStorage` |
| `config={{...}}` creaba un cliente nuevo en cada render | `client={gamClient}` (recomendado); `config` se usa una sola vez |
| `loginWithRedirect(params, openInNewTab)` | `loginWithRedirect({ returnTo, scope, extraParams })` |
| `handleRedirectCallback()` → `{ tokenResult, userResult }` | → `{ tokens, user, returnTo }`; lanza `GamAuthError` |
| `tokens.access_token` | `tokens.accessToken` |
| `error: string` | `error: GamAuthError` (`error.message`, `error.code`) |
| `refreshSession()` ponía `isLoading=true` | Usa `isRefreshing`; además existe `getAccessToken()` |
| `logout()` | `logout()` o `logout({ federated: true, returnTo })` |
| — | `<GamCallback onSuccess onError loading renderError />` |

### Claves de almacenamiento

| v1 | v2 |
| :--- | :--- |
| `gam_access_token`, `gam_refresh_token`, `gam_user_info` (localStorage) | `gam:session` (un JSON) |
| `gam_pkce_*` (session + localStorage) | `gam:tx` (sessionStorage) |

Las sesiones de v1 no se migran: los usuarios deberán iniciar sesión una vez más. Si tu código leía `localStorage.getItem('gam_access_token')` (por ejemplo, en un interceptor de Axios), reemplazalo por `await getAccessToken()` de `useGamAuth()`.
