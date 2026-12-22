# @eleduard/gam-auth

> Autenticación OAuth 2.0 + PKCE (RFC 7636) para **GeneXus Access Manager (GAM 18)**, en el navegador, en React y en Node.js.

- **Frontend (SPA):** `clientId` + PKCE, **sin client secret**. Es el flujo que GAM recomienda para apps que corren en el navegador.
- **Backend (Node.js):** cliente confidencial con `clientId` + `clientSecret`: Authorization Code + PKCE + secret y *password grant*.
- **React:** `<GamAuthProvider>`, `useGamAuth()` y `<GamCallback>`, con persistencia, expiración y renovación de tokens.
- **Sin dependencias** en runtime (Web Crypto + Fetch nativos). React es una *peer dependency* opcional.
- **Configuración explícita:** la librería no lee variables de entorno. Cada app pasa la suya.

| Import | Entorno | Contenido |
| :--- | :--- | :--- |
| `@eleduard/gam-auth` | Navegador y Node | `GamAuthClient` (PKCE), errores, storage, helpers |
| `@eleduard/gam-auth/react` | React 18+ | `GamAuthProvider`, `useGamAuth`, `GamCallback` |
| `@eleduard/gam-auth/server` | Solo Node.js | `GamServerClient` (client secret), `getGamServerConfigFromEnv` |

---

## Instalación

```bash
npm install ./eleduard-gam-auth-2.0.0.tgz
```

Para generar el `.tgz`, ver [Compilación y empaquetado](./docs/compilacion-empaquetado.md).

---

## ¿Dónde va el client secret?

| Dónde corre el código | Credenciales | Flujo | Módulo |
| :--- | :--- | :--- | :--- |
| Navegador (React, Vue, JS) | `clientId` | Authorization Code + PKCE | `@eleduard/gam-auth` / `/react` |
| Servidor Node (API, BFF) | `clientId` + `clientSecret` | Authorization Code + PKCE + secret, password grant | `@eleduard/gam-auth/server` |

Todo lo que llega al navegador (código, variables `VITE_*`, respuestas de red) lo puede leer cualquier usuario con F12. Por eso `GamAuthClient` **lanza un error si recibe `clientSecret` en el navegador**, y `GamServerClient` no se puede instanciar en el navegador. Si tu frontend necesita un flujo con secret, por ejemplo un formulario de login propio, que llame a tu backend (ver [Node.js / backend](./docs/node-backend.md)).

---

## Inicio rápido: React

```tsx
// src/auth.ts — una única instancia para toda la app
import { GamAuthClient, getGamConfigFromEnv } from '@eleduard/gam-auth';

export const gamClient = new GamAuthClient({
  baseUrl: 'https://idp.miempresa.com/MiApp',
  clientId: 'TU_CLIENT_ID',
  redirectUri: `${window.location.origin}/oauth/gam/callback`,
  // o bien, desde las variables de TU app:
  // getGamConfigFromEnv(import.meta.env, { redirectUri: ... }) devuelve esta misma configuración
});
```

```tsx
// src/main.tsx
import { GamAuthProvider } from '@eleduard/gam-auth/react';
import { gamClient } from './auth';

createRoot(document.getElementById('root')!).render(
  <GamAuthProvider client={gamClient}>
    <App />
  </GamAuthProvider>
);
```

```tsx
// Ruta /oauth/gam/callback
import { GamCallback } from '@eleduard/gam-auth/react';

<GamCallback onSuccess={(r) => navigate(r.returnTo ?? '/', { replace: true })} loading={<p>Ingresando…</p>} />;
```

```tsx
// Cualquier componente
import { useGamAuth } from '@eleduard/gam-auth/react';

function Barra() {
  const { isAuthenticated, isLoading, user, loginWithRedirect, logout } = useGamAuth();
  if (isLoading) return null;
  return isAuthenticated ? (
    <button onClick={() => logout({ federated: true })}>Salir ({user?.username})</button>
  ) : (
    <button onClick={() => loginWithRedirect({ returnTo: location.pathname })}>Ingresar con GAM</button>
  );
}
```

Para llamar a tus APIs, usá `await getAccessToken()`. Renueva el token automáticamente si está por vencer. Más detalles en [Integración con React](./docs/react-integration.md).

## Inicio rápido: JavaScript / TypeScript sin React

```ts
import { GamAuthClient } from '@eleduard/gam-auth';

const client = new GamAuthClient({ baseUrl, clientId, redirectUri });

// 1. Login
const { url } = await client.createAuthorizeUrl({ returnTo: '/panel' });
window.location.assign(url);

// 2. En la página de callback: valida state y vigencia, y canjea el código
const { tokens, returnTo } = await client.handleCallback();
const user = await client.getUserInfo(tokens.accessToken);
```

## Inicio rápido: Node.js (client secret)

```ts
import { GamServerClient, getGamServerConfigFromEnv } from '@eleduard/gam-auth/server';

// GAM_BASE_URL, GAM_CLIENT_ID, GAM_CLIENT_SECRET, GAM_REDIRECT_URI en el entorno del servidor
const gam = new GamServerClient(getGamServerConfigFromEnv(process.env));

const tokens = await gam.passwordGrant({ username, password });
const user = await gam.getUserInfo(tokens.accessToken);
```

Ver [Node.js / backend](./docs/node-backend.md) para el flujo con redirección y los ejemplos con Express.

---

## Errores

Todas las operaciones lanzan `GamAuthError`, con un `code` estable:

```ts
import { isGamAuthError } from '@eleduard/gam-auth';

try {
  await client.handleCallback();
} catch (err) {
  if (isGamAuthError(err) && err.code === 'transaction_expired') {
    // volver a iniciar el login
  }
}
```

Códigos: `config_error`, `missing_code`, `invalid_state`, `transaction_not_found`, `transaction_expired`, `idp_error` (GAM informó un error; ver `gamCode`), `http_error`, `network_error`, `invalid_response`, `not_authenticated`.

---

## Documentación

1. [Configuración de GAM 18 como IdP](./docs/configuracion-gam-idp.md): qué habilitar en GAMHome.
2. [Flujo OAuth 2.0 + PKCE](./docs/flujo-pkce.md): cómo funciona y qué valida la librería.
3. [Integración con React](./docs/react-integration.md).
4. [Node.js / backend con client secret](./docs/node-backend.md).
5. [Compilación y empaquetado](./docs/compilacion-empaquetado.md).
6. [Solución de problemas](./docs/solucion-de-problemas.md): CORS, proxy y errores frecuentes.
7. [Migración desde v1](./MIGRATION.md) · [CHANGELOG](./CHANGELOG.md)

## Desarrollo

```bash
npm install
npm run typecheck
npm test
npm run build && npm run check:dist
```

## Licencia

MIT
