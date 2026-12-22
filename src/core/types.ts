/**
 * Tipos públicos de @eleduard/gam-auth.
 */

export interface GamEndpoints {
  /** Inicio de sesión en el IdP (navegación del usuario). Default: `/oauth/gam/signin` */
  signin?: string;
  /** Canje de código y refresh. Default: `/oauth/gam/access_token` */
  token?: string;
  /** Endpoint REST v2.0, usado por el password grant. Default: `/oauth/gam/v2.0/access_token` */
  tokenV2?: string;
  /** Información del usuario. Default: `/oauth/gam/userinfo` */
  userInfo?: string;
  /** Información del usuario REST v2.0. Default: `/oauth/gam/v2.0/userinfo` */
  userInfoV2?: string;
  /** Cierre de sesión federado (SSO). Default: `/oauth/gam/signout` */
  signout?: string;
}

/**
 * Adaptador de almacenamiento. Puede ser síncrono (Web Storage) o asíncrono
 * (Redis, base de datos, AsyncStorage, etc.).
 */
export interface GamStorage {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
}

export type GamFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Configuración común a los clientes público (navegador) y confidencial (servidor). */
export interface GamBaseConfig {
  /**
   * URL base de GAM para las llamadas REST (token, userinfo), incluido el directorio virtual.
   * Ej: `https://idp.miempresa.com/MiApp` o, detrás de un proxy, `/gam/MiApp`.
   */
  baseUrl: string;
  /**
   * URL base pública a la que se redirige el navegador (signin/signout).
   * Default: `baseUrl`. Útil cuando las llamadas REST pasan por un proxy y la navegación no.
   */
  publicUrl?: string;
  /** Client ID de la aplicación registrada en GAM. */
  clientId: string;
  /** Scopes por defecto. Default: `gam_user_data+gam_user_roles` */
  scope?: string;
  /** Rutas de GAM personalizadas (relativas a la base o absolutas). */
  endpoints?: GamEndpoints;
  /** Implementación de fetch (tests, proxies, agentes HTTP). Default: `globalThis.fetch`. */
  fetch?: GamFetch;
  /** Vida máxima de una transacción PKCE (login iniciado y no completado). Default: 10 minutos. */
  transactionTtlMs?: number;
}

/** Configuración del cliente público (navegador / SPA). Usa PKCE, sin client secret. */
export interface GamConfig extends GamBaseConfig {
  /** URI de retorno registrada en GAM (Callback URL). */
  redirectUri: string;
  /**
   * Dónde se guarda la transacción PKCE (verifier + state) durante la redirección.
   * Default: `sessionStorage` en el navegador, memoria en otros entornos.
   */
  transactionStorage?: GamStorage;
  /** Prefijo de las claves de almacenamiento (útil si hay varias apps en el mismo origen). Default: `gam` */
  storageKeyPrefix?: string;
  /**
   * Client secret. En el navegador **no es secreto** (cualquiera lo ve con F12), por eso el cliente
   * lanza un error si se configura allí. Para flujos con secret usá `GamServerClient` en el backend.
   */
  clientSecret?: string;
  /** Permite usar `clientSecret` en el navegador. Solo para pruebas locales: lo expone a cualquier usuario. */
  dangerouslyAllowBrowserSecret?: boolean;
}

/** Respuesta cruda del endpoint de tokens de GAM. */
export interface GamTokenResponse {
  access_token: string;
  token_type?: string;
  expires_in?: number | string;
  refresh_token?: string;
  scope?: string;
  user_guid?: string;
  [key: string]: unknown;
}

/** Tokens normalizados. */
export interface GamTokenSet {
  accessToken: string;
  tokenType?: string;
  refreshToken?: string;
  /** Momento de expiración del access token (epoch en milisegundos), si GAM informó `expires_in`. */
  expiresAt?: number;
  scope?: string;
  userGuid?: string;
  /** Respuesta original de GAM. */
  raw: GamTokenResponse;
}

export interface GamUserRole {
  id?: string;
  name?: string;
  [key: string]: unknown;
}

export interface GamUserInfo {
  guid?: string;
  username?: string;
  /** Alias de `username` (compatibilidad). */
  user_name?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  roles?: GamUserRole[];
  [key: string]: unknown;
}

export interface GamAuthorizeOptions {
  /** Scopes para este login (default: el de la config). */
  scope?: string;
  /** Ruta o URL de la app a la que volver tras el login; se devuelve en el callback. */
  returnTo?: string;
  /** Parámetros adicionales para `/oauth/gam/signin`. No pueden pisar los parámetros PKCE. */
  extraParams?: Record<string, string>;
}

/** Transacción PKCE en curso (entre la redirección a GAM y el callback). */
export interface GamTransaction {
  state: string;
  verifier: string;
  clientId: string;
  redirectUri: string;
  returnTo?: string;
  /** Epoch en milisegundos. */
  createdAt: number;
}

export interface GamCallbackResult {
  tokens: GamTokenSet;
  /** Valor de `returnTo` pasado al iniciar el login. */
  returnTo?: string;
}

export interface GamLogoutUrlOptions {
  /** URL a la que GAM redirige tras cerrar la sesión SSO. */
  postLogoutRedirectUri?: string;
  /** Access token de la sesión (GAM lo usa para identificarla). */
  accessToken?: string;
  state?: string;
  extraParams?: Record<string, string>;
}
