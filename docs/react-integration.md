# Integración con React

`@eleduard/gam-auth/react` provee `GamAuthProvider`, el hook `useGamAuth()` y el componente `GamCallback`. Requiere React 18 o superior.

> El frontend **nunca** recibe el client secret: usa PKCE. Si necesitás un formulario de login propio (usuario y contraseña), hacelo contra tu backend. Ver [Node.js / backend](./node-backend.md).

---

## 1. Crear el cliente y el Provider

Creá el cliente **una sola vez**, a nivel de módulo:

```ts
// src/auth.ts
import { GamAuthClient } from '@eleduard/gam-auth';

// Variables del .env de TU app (la librería no lee variables por su cuenta)
export const gamClient = new GamAuthClient({
  baseUrl: import.meta.env.VITE_GAM_BASE_URL,
  clientId: import.meta.env.VITE_GAM_CLIENT_ID,
  redirectUri: `${window.location.origin}/oauth/gam/callback`,
});
```

También podés usar `getGamConfigFromEnv(import.meta.env, { redirectUri })`, que devuelve un `GamConfig` leyendo `VITE_GAM_BASE_URL`, `VITE_GAM_PUBLIC_URL`, `VITE_GAM_CLIENT_ID`, `VITE_GAM_REDIRECT_URI` y `VITE_GAM_SCOPE` del objeto que le pasás.

```tsx
// src/main.tsx
import { GamAuthProvider } from '@eleduard/gam-auth/react';
import { gamClient } from './auth';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GamAuthProvider client={gamClient}>
      <App />
    </GamAuthProvider>
  </StrictMode>
);
```

Props de `GamAuthProvider`:

| Prop | Default | Descripción |
| :--- | :--- | :--- |
| `client` | — | Cliente creado a nivel de módulo (recomendado). |
| `config` | — | Alternativa a `client`: se usa **una sola vez** para crear el cliente. |
| `tokenStorage` | `'local'` | Dónde guardar la sesión: `'local'`, `'session'`, `'memory'` o un `GamStorage` propio. |
| `fetchUserInfo` | `true` | Consultar `/userinfo` después del login. |
| `refreshLeewaySeconds` | `60` | Margen para renovar el token antes de que venza. |

Sobre `tokenStorage`:
- `'local'` mantiene la sesión entre pestañas y reinicios del navegador, y sincroniza login y logout entre pestañas.
- `'session'` limita la sesión a la pestaña.
- `'memory'` es lo más resistente a XSS, pero la sesión se pierde al recargar.

La sesión se guarda en una única clave, `gam:session` (el prefijo se configura con `storageKeyPrefix`).

---

## 2. Página de callback

```tsx
import { GamCallback } from '@eleduard/gam-auth/react';
import { useNavigate } from 'react-router-dom';

export function CallbackPage() {
  const navigate = useNavigate();
  return (
    <GamCallback
      onSuccess={({ returnTo }) => navigate(returnTo ?? '/', { replace: true })}
      loading={<p>Ingresando con GAM…</p>}
      renderError={(error) => <p role="alert">No se pudo iniciar sesión: {error.message}</p>}
    />
  );
}
```

`GamCallback` es seguro con StrictMode: el código se canjea una sola vez y `onSuccess` se llama una sola vez.

Si preferís hacerlo a mano:

```tsx
const { handleRedirectCallback } = useGamAuth();
useEffect(() => {
  handleRedirectCallback()
    .then(({ returnTo }) => navigate(returnTo ?? '/', { replace: true }))
    .catch(() => {}); // el error queda en useGamAuth().error
}, [handleRedirectCallback]);
```

---

## 3. `useGamAuth()`

| Propiedad | Tipo | Descripción |
| :--- | :--- | :--- |
| `isLoading` | `boolean` | Restaurando la sesión o procesando el callback. |
| `isAuthenticated` | `boolean` | Hay sesión utilizable: token vigente, o vencido pero renovable. |
| `isRefreshing` | `boolean` | Renovando el token. No bloquea la UI. |
| `user` | `GamUserInfo \| null` | `username`, `email`, `first_name`, `roles`, … |
| `tokens` | `GamTokenSet \| null` | `accessToken`, `refreshToken`, `expiresAt`, `raw`. |
| `error` | `GamAuthError \| null` | Último error, con `code`. |
| `loginWithRedirect(opts?)` | `Promise<void>` | Redirige a GAM. Opciones: `returnTo`, `scope`, `extraParams`. |
| `handleRedirectCallback(url?)` | `Promise<{ tokens, user, returnTo }>` | Procesa el retorno. Idempotente. |
| `getAccessToken()` | `Promise<string \| null>` | Token vigente; lo renueva si está por vencer. |
| `refreshSession()` | `Promise<boolean>` | Fuerza la renovación. |
| `logout(opts?)` | `Promise<void>` | Logout local; con `{ federated: true }` también cierra la sesión SSO de GAM. |
| `clearError()` | `void` | Limpia `error`. |

```tsx
function Barra() {
  const { user, isAuthenticated, isLoading, loginWithRedirect, logout } = useGamAuth();
  if (isLoading) return <span>Cargando sesión…</span>;
  if (!isAuthenticated) return <button onClick={() => loginWithRedirect()}>Ingresar con GAM</button>;
  return (
    <>
      <span>Hola, {user?.first_name || user?.username}</span>
      <button onClick={() => logout()}>Cerrar sesión</button>
    </>
  );
}
```

---

## 4. Llamar a tus APIs con el access token

Usá `getAccessToken()`: renueva el token antes de que venza, y si varias llamadas lo piden a la vez se hace un solo refresh. No leas `localStorage` directamente.

```ts
// api.ts
export function createApi(getAccessToken: () => Promise<string | null>) {
  return async function api(path: string, init: RequestInit = {}) {
    const token = await getAccessToken();
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return fetch(`/api${path}`, { ...init, headers });
  };
}

// En un componente
const { getAccessToken } = useGamAuth();
const api = useMemo(() => createApi(getAccessToken), [getAccessToken]);
```

Con Axios:

```ts
api.interceptors.request.use(async (config) => {
  const token = await getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
```

Si GAM rechaza el refresh token (vencido o revocado), la sesión se cierra, `isAuthenticated` pasa a `false` y `error.code` vale `idp_error`.

---

## 5. Cierre de sesión

```tsx
const { logout } = useGamAuth();

await logout();                                    // solo local: tokens, usuario y transacciones pendientes
await logout({ federated: true });                 // además destruye la sesión SSO de GAM
await logout({ federated: true, returnTo: 'https://app.miempresa.com/adios' });
```

Sin logout federado, GAM mantiene su cookie SSO y el próximo login entra sin pedir contraseña. La URL de signout se puede obtener con `client.buildLogoutUrl({ postLogoutRedirectUri, accessToken })`.
