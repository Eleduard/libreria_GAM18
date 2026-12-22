# Solución de problemas

---

## 1. La app usa el client ID o la URL de GAM de otro proyecto

**Causa:** pasaba con la v1. Vite embebía el `.env` de desarrollo de la librería en `dist`.

**Solución:** usá la v2. La librería no lee variables de entorno; pasale la configuración de tu app:

```ts
new GamAuthClient({ baseUrl: import.meta.env.VITE_GAM_BASE_URL, clientId: import.meta.env.VITE_GAM_CLIENT_ID, redirectUri });
```

---

## 2. Error de CORS (`Blocked by CORS policy` / `network_error`)

**Causa:** la SPA (p. ej. `http://localhost:5173`) hace POST a `/oauth/gam/access_token` en otro origen, y el servidor de GAM (IIS/Tomcat) no devuelve `Access-Control-Allow-Origin`. La redirección a `/oauth/gam/signin` no tiene este problema, porque es una navegación y no un pedido `fetch`.

**Soluciones** (de más a menos recomendada en producción):

1. **Mismo origen con reverse proxy** (nginx, IIS ARR): publicá GAM bajo el mismo dominio de la app, por ejemplo `/gam/`. Después configurá:

   ```ts
   new GamAuthClient({
     baseUrl: '/gam/MiApp',                           // REST por el proxy (mismo origen)
     publicUrl: 'https://idp.miempresa.com/MiApp',    // navegación directa a GAM
     clientId, redirectUri,
   });
   ```

2. **Habilitar CORS en el servidor de GAM** solo para los orígenes de tus apps.

3. **Desarrollo:** proxy de Vite con target fijo:

   ```ts
   // vite.config.ts de TU app
   export default defineConfig({
     server: {
       proxy: {
         '/gam': {
           target: 'http://servidor-gam:8080', // origen de GAM (sin directorio virtual)
           changeOrigin: true,
           rewrite: (path) => path.replace(/^\/gam/, ''),
         },
       },
     },
   });
   ```

   Con `baseUrl: '/gam/MiApp'` y `publicUrl: 'http://servidor-gam:8080/MiApp'`. Reiniciá `npm run dev` después de modificar la configuración.

> No uses un proxy cuyo destino venga del cliente (por ejemplo, una cabecera `x-gam-target`): permite reenviar pedidos a cualquier servidor (SSRF).

---

## 3. `invalid_state` o `transaction_not_found` en el callback

- **`transaction_not_found`:** la transacción PKCE se guarda por defecto en `sessionStorage`, que es por pestaña. Pasa si el login se inició en otra pestaña o ventana, en modo incógnito, o si el callback se procesó dos veces con distintas instancias. Si necesitás abrir el login en otra pestaña, configurá `transactionStorage: new BrowserStorage('local')`.
- **`invalid_state`:** el `state` falta o no corresponde a un login iniciado por esta app. Puede ser un intento de CSRF o un enlace de callback reutilizado. Volvé a iniciar el login.
- **`transaction_expired`:** pasaron más de 10 minutos entre el inicio del login y el callback (ajustable con `transactionTtlMs`).

---

## 4. El canje funciona en dev pero falla en StrictMode con "code inválido"

La v2 es idempotente: `handleCallback` y `<GamCallback>` canjean el código una sola vez aunque React ejecute el efecto dos veces. Verificá que usás **una sola instancia** de `GamAuthClient`: creala a nivel de módulo o pasala con `client=` al Provider.

---

## 5. `config_error: No configures "clientSecret" en el navegador`

Es intencional: en el navegador el secret es público. Quitá `clientSecret` de la configuración del frontend. Para flujos con secret, como el password grant, usá `GamServerClient` en tu backend (ver [Node.js / backend](./node-backend.md)).

---

## 6. Al cerrar sesión y volver a entrar, GAM no pide contraseña

GAM mantiene una cookie de Single Sign-On. `logout()` limpia la sesión local; usá `logout({ federated: true })` para redirigir a `/oauth/gam/signout` y destruir también la sesión de GAM.

---

## 7. `user.user_name` es `undefined`

GAM 18 devuelve `username`. La librería lo normaliza y expone ambos, `username` y `user_name`.

---

## 8. TypeScript no encuentra los tipos de `@eleduard/gam-auth/react` o `/server`

Usá `"moduleResolution": "bundler"`, `"node16"` o `"nodenext"` en el `tsconfig.json` de tu app. Con el modo `"node"` (legacy) no se leen los `exports` de `package.json`.

---

## 9. `Calling require for "react" in an environment that doesn't expose the require function`

La librería se distribuye solo como ESM. Asegurate de importar con `import` y no con `require()`.
