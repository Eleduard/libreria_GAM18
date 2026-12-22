# Flujo OAuth 2.0 con PKCE (RFC 7636)

El flujo **Authorization Code con Proof Key for Code Exchange (PKCE)** es el recomendado para aplicaciones que corren en el navegador (SPA con React, Vue o Angular) y para apps móviles.

---

## ¿Por qué PKCE y no el client secret?

En el flujo tradicional, para canjear el código de autorización la app envía su `client_secret`. En un frontend eso no es seguro: cualquiera puede ver el secret con F12, en el código o en la pestaña Network.

PKCE reemplaza ese secreto fijo por uno **dinámico, de un solo uso**, generado en cada login:

1. La librería genera un **`code_verifier`**: 32 bytes aleatorios en base64url, es decir 43 caracteres y 256 bits de entropía.
2. Calcula **`code_challenge` = BASE64URL(SHA-256(verifier))** (método `S256`).
3. Envía a GAM solo el `code_challenge`.
4. GAM autentica al usuario y redirige a la app con un `code`.
5. La app envía el `code` junto con el `code_verifier` original a `/oauth/gam/access_token`.
6. GAM verifica que SHA-256(verifier) coincida con el challenge. Quien intercepte el `code` no puede usarlo sin el verifier.

Además, el parámetro **`state`** (aleatorio, RFC 6749 §10.12) asegura que el callback corresponda a un login iniciado por esta app (protección CSRF).

---

## El flujo con `GamAuthClient`

```ts
import { GamAuthClient } from '@eleduard/gam-auth';

const client = new GamAuthClient({
  baseUrl: 'https://idp.miempresa.com/MiApp',
  clientId: 'TU_CLIENT_ID',
  redirectUri: 'https://app.miempresa.com/oauth/gam/callback',
});
```

### 1. Iniciar el login

```ts
const { url } = await client.createAuthorizeUrl({ returnTo: '/panel' });
window.location.assign(url);
```

La librería genera `code_verifier`, `code_challenge` y `state`. Guarda la **transacción** (verifier, state, redirectUri, returnTo y fecha) en `sessionStorage`, bajo la clave `gam:tx`, y arma la URL:

```text
https://idp.miempresa.com/MiApp/oauth/gam/signin
  ?response_type=code
  &client_id=TU_CLIENT_ID
  &redirect_uri=https%3A%2F%2Fapp.miempresa.com%2Foauth%2Fgam%2Fcallback
  &scope=gam_user_data%2Bgam_user_roles
  &state=...
  &code_challenge=...
  &code_challenge_method=S256
```

### 2. Procesar el callback

GAM vuelve a `redirectUri?code=...&state=...`. Para procesarlo:

```ts
const { tokens, returnTo } = await client.handleCallback(); // usa window.location.href
```

`handleCallback()` hace, en este orden:

1. Obtiene y **elimina** la transacción correspondiente al `state`. Se elimina siempre, aunque después algo falle, porque el código es de un solo uso.
2. Si GAM devolvió `error`, lanza `idp_error`.
3. Si falta `code`, lanza `missing_code`.
4. Si falta `state` o no coincide con ningún login iniciado, lanza `invalid_state`. **No hay forma de omitir esta validación.**
5. Si no hay ninguna transacción guardada (otra pestaña u otro navegador, o storage borrado), lanza `transaction_not_found`.
6. Si la transacción tiene más de 10 minutos (configurable con `transactionTtlMs`), lanza `transaction_expired`.
7. Canjea el código con el `code_verifier` y devuelve tokens normalizados (`accessToken`, `refreshToken`, `expiresAt`…).

Es **idempotente por `code`**: si se llama dos veces con la misma URL, como pasa con React StrictMode, se hace un solo canje y ambas llamadas reciben el mismo resultado.

### 3. Usar los tokens

```ts
const user = await client.getUserInfo(tokens.accessToken); // GET /oauth/gam/userinfo
// Más tarde:
const renewed = await client.refreshToken(tokens.refreshToken!);
```

---

## Opciones útiles

| Opción | Default | Uso |
| :--- | :--- | :--- |
| `publicUrl` | `baseUrl` | URL para la navegación (signin/signout), si las llamadas REST pasan por un proxy. |
| `scope` | `gam_user_data+gam_user_roles` | Scopes solicitados. |
| `transactionStorage` | `sessionStorage` | Usá `new BrowserStorage('local')` si el login se abre en otra pestaña. |
| `storageKeyPrefix` | `gam` | Aísla varias apps en el mismo origen. |
| `transactionTtlMs` | `600000` | Vida máxima de un login iniciado. |
| `endpoints` | rutas estándar de GAM | Rutas relativas o URLs absolutas personalizadas. |
| `fetch` | `globalThis.fetch` | Inyectar fetch (tests, proxies). |

---

## Parámetros de seguridad

| Parámetro | Estándar | Implementación |
| :--- | :--- | :--- |
| `code_verifier` | RFC 7636 §4.1 | 32 bytes de `crypto.getRandomValues` en base64url (43 caracteres, sin sesgo). |
| `code_challenge` | RFC 7636 §4.2 | SHA-256 en base64url (`S256`). No se usa `plain`. |
| `state` | RFC 6749 §10.12 | 32 bytes aleatorios. Validación estricta: siempre obligatorio. |
