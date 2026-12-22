# Node.js / backend con client secret

`@eleduard/gam-auth/server` exporta `GamServerClient`, el **cliente confidencial** para Node.js 18+ (APIs, BFF, microservicios). Envía `client_id` y `client_secret` **en el body** de cada pedido de tokens, nunca en la URL, y ningún error incluye el secret ni la contraseña del usuario.

> `GamServerClient` lanza un error si se instancia en un navegador. En el frontend usá `GamAuthClient` (PKCE, sin secret).

---

## ¿Dónde va el secret?

| Componente | Recibe el secret | Qué usa |
| :--- | :--- | :--- |
| SPA (React, Vue, JS en el navegador) | **No** | `GamAuthClient` + PKCE, o llamadas a tu BFF |
| Backend / BFF (Node) | Sí, desde `process.env` | `GamServerClient` |
| Variables `VITE_*`, `NEXT_PUBLIC_*`, `REACT_APP_*` | **Nunca** | Terminan en el bundle público |

---

## Configuración

```bash
# .env del SERVIDOR (no lo sirvas ni lo embebas en el frontend)
GAM_BASE_URL=https://idp.miempresa.com/MiApp
GAM_CLIENT_ID=tu_client_id
GAM_CLIENT_SECRET=tu_client_secret
GAM_REDIRECT_URI=https://app.miempresa.com/oauth/gam/callback   # solo para el flujo con redirección
```

```ts
import { GamServerClient, getGamServerConfigFromEnv } from '@eleduard/gam-auth/server';

// Lee GAM_BASE_URL, GAM_PUBLIC_URL, GAM_CLIENT_ID, GAM_CLIENT_SECRET, GAM_REDIRECT_URI, GAM_SCOPE.
// Rechaza prefijos públicos como VITE_ o NEXT_PUBLIC_.
export const gam = new GamServerClient(getGamServerConfigFromEnv(process.env));

// Equivalente explícito:
// new GamServerClient({ baseUrl, clientId, clientSecret: process.env.GAM_CLIENT_SECRET!, redirectUri });
```

Métodos:

| Método | Flujo |
| :--- | :--- |
| `createAuthorizeUrl({ returnTo?, scope?, redirectUri? })` | Devuelve `{ url, transaction }`. Guardá `transaction` en la sesión. |
| `handleCallback(url, transaction)` | Valida `state` y vigencia, y canjea con `code_verifier` + `client_secret`. |
| `passwordGrant({ username, password, scope?, additionalParams? })` | POST a `/oauth/gam/v2.0/access_token` con `grant_type=password`. |
| `refreshToken(refreshToken)` | Renueva tokens (con secret). |
| `getUserInfo(accessToken, { version? })` | Perfil del usuario (`v1` o `v2`). |
| `buildLogoutUrl({ postLogoutRedirectUri, accessToken })` | URL de logout federado. |

En GAMHome, la aplicación debe tener habilitados los flujos correspondientes (ver [configuración de GAM](./configuracion-gam-idp.md), secciones 2 y 4).

---

## Ejemplo A: app web / BFF con Authorization Code + secret

El navegador nunca ve los tokens: quedan en la sesión del servidor y el navegador solo tiene una cookie httpOnly.

```ts
import express from 'express';
import session from 'express-session';
import { isGamAuthError, type GamTokenSet, type GamTransaction, type GamUserInfo } from '@eleduard/gam-auth/server';
import { gam } from './gam';

declare module 'express-session' {
  interface SessionData {
    gamTx?: GamTransaction;
    tokens?: GamTokenSet;
    user?: GamUserInfo;
  }
}

const app = express();
app.set('trust proxy', 1);
app.use(
  session({
    secret: process.env.SESSION_SECRET!,
    resave: false,
    saveUninitialized: false,
    // SameSite=Lax: la cookie viaja en la redirección de vuelta desde GAM
    cookie: { httpOnly: true, secure: true, sameSite: 'lax' },
  })
);

/** Solo rutas internas: evita redirecciones abiertas a sitios externos. */
const safePath = (value: unknown) =>
  typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : '/';

app.get('/auth/login', async (req, res, next) => {
  try {
    const { url, transaction } = await gam.createAuthorizeUrl({ returnTo: safePath(req.query.returnTo) });
    req.session.gamTx = transaction;
    req.session.save(() => res.redirect(url));
  } catch (err) {
    next(err);
  }
});

app.get('/oauth/gam/callback', async (req, res) => {
  const transaction = req.session.gamTx;
  delete req.session.gamTx; // el código es de un solo uso
  try {
    const { tokens, returnTo } = await gam.handleCallback(req.originalUrl, transaction);
    const user = await gam.getUserInfo(tokens.accessToken);
    req.session.regenerate((err) => {
      if (err) return res.status(500).send('Error de sesión');
      req.session.tokens = tokens;
      req.session.user = user;
      res.redirect(safePath(returnTo));
    });
  } catch (err) {
    const code = isGamAuthError(err) ? err.code : 'unknown';
    res.status(401).send(`No se pudo iniciar sesión (${code}).`);
  }
});

app.post('/auth/logout', (req, res) => {
  const accessToken = req.session.tokens?.accessToken;
  req.session.destroy(() => {
    // Logout federado opcional: destruye también la sesión SSO de GAM
    res.json({ logoutUrl: gam.buildLogoutUrl({ postLogoutRedirectUri: 'https://app.miempresa.com', accessToken }) });
  });
});
```

## Ejemplo B: BFF para un formulario de login propio (password grant)

El frontend envía usuario y contraseña **a tu backend**, nunca a GAM con el secret.

```ts
app.post('/auth/login', express.json(), async (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Usuario y contraseña requeridos' });
  }
  try {
    const tokens = await gam.passwordGrant({ username, password });
    const user = await gam.getUserInfo(tokens.accessToken);
    req.session.regenerate((err) => {
      if (err) return res.status(500).json({ error: 'Error de sesión' });
      req.session.tokens = tokens;
      req.session.user = user;
      res.json({ user }); // no devuelvas los tokens al navegador
    });
  } catch (err) {
    if (isGamAuthError(err) && (err.code === 'idp_error' || err.status === 401)) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    }
    res.status(502).json({ error: 'No se pudo contactar a GAM' });
  }
});

app.get('/auth/me', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'No autenticado' });
  res.json({ user: req.session.user });
});
```

Del lado del frontend:

```ts
const res = await fetch('/auth/login', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username, password }),
});
```

Recomendaciones para un BFF:
- Servilo en HTTPS.
- Limitá los intentos de login (rate limiting).
- En las rutas que modifican datos, verificá el header `Origin` o usá un token CSRF, porque la autenticación es por cookie.
- Si GAM requiere parámetros extra, pasalos con `additionalParams`. Por ejemplo: `passwordGrant({ username, password, additionalParams: { authentication_type_name: 'local' } })`.

---

## Middlewares

### Sesión con renovación automática (ejemplos A y B)

```ts
import type { NextFunction, Request, Response } from 'express';

export async function requireSession(req: Request, res: Response, next: NextFunction) {
  const tokens = req.session.tokens;
  if (!tokens) return res.status(401).json({ error: 'No autenticado' });

  const expiresSoon = tokens.expiresAt !== undefined && tokens.expiresAt - Date.now() < 60_000;
  if (expiresSoon && tokens.refreshToken) {
    try {
      req.session.tokens = await gam.refreshToken(tokens.refreshToken);
    } catch {
      return req.session.destroy(() => res.status(401).json({ error: 'Sesión vencida' }));
    }
  }
  next();
}
```

### API que recibe `Authorization: Bearer` desde una SPA con PKCE

GAM no expone un endpoint de introspección estándar, así que el token se valida contra `/userinfo`. Conviene cachear el resultado unos minutos para no consultar a GAM en cada request.

```ts
import { createHash } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { GamUserInfo } from '@eleduard/gam-auth/server';

declare global {
  namespace Express {
    interface Request {
      gamUser?: GamUserInfo;
    }
  }
}

const cache = new Map<string, { user: GamUserInfo; until: number }>();
const TTL_MS = 2 * 60 * 1000;

export async function requireGamBearer(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return res.status(401).json({ error: 'Falta Authorization: Bearer <token>' });

  const key = createHash('sha256').update(token).digest('hex');
  const cached = cache.get(key);
  if (cached && cached.until > Date.now()) {
    req.gamUser = cached.user;
    return next();
  }

  try {
    const user = await gam.getUserInfo(token);
    cache.set(key, { user, until: Date.now() + TTL_MS });
    req.gamUser = user;
    next();
  } catch {
    res.status(401).json({ error: 'Token inválido o vencido' });
  }
}
```
