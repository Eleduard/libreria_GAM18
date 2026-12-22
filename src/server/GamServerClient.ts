import { GamClientBase, isBrowserEnvironment, readCallbackParams } from '../core/base.js';
import { readEnvString, type GamEnvSource } from '../core/env.js';
import { GamAuthError } from '../core/errors.js';
import { timingSafeEqual } from '../core/pkce.js';
import type { GamAuthorizeOptions, GamBaseConfig, GamCallbackResult, GamTokenSet, GamTransaction } from '../core/types.js';

/** Configuración del cliente confidencial (backend). */
export interface GamServerConfig extends GamBaseConfig {
  /** Client secret de la aplicación GAM. Leelo de una variable de entorno del servidor, nunca del código. */
  clientSecret: string;
  /** Callback URL registrada en GAM (requerida para el flujo authorization code). */
  redirectUri?: string;
}

export interface GamPasswordGrantParams {
  username: string;
  password: string;
  /** Default: el scope de la configuración. */
  scope?: string;
  /**
   * Parámetros adicionales de GAM (p. ej. `authentication_type_name`, `repository`).
   * No pueden reemplazar grant_type, credenciales del cliente ni del usuario.
   */
  additionalParams?: Record<string, string>;
}

export interface GamServerAuthorizeOptions extends GamAuthorizeOptions {
  /** Redirect URI para este login (default: el de la configuración). */
  redirectUri?: string;
}

const RESERVED_PASSWORD_PARAMS = new Set(['grant_type', 'client_id', 'client_secret', 'username', 'password', 'scope']);
const PUBLIC_ENV_PREFIX = /^(VITE_|NEXT_PUBLIC_|REACT_APP_|PUBLIC_|NUXT_PUBLIC_|EXPO_PUBLIC_|GATSBY_)/;

/**
 * Cliente confidencial de GAM para Node.js (backend, BFF, microservicios).
 * Envía `client_id` + `client_secret` en el body de cada pedido de tokens.
 *
 * Flujos:
 *  - Authorization Code + PKCE + secret (`createAuthorizeUrl` / `handleCallback`), sin estado en memoria:
 *    la app guarda la transacción en su sesión o en una cookie firmada httpOnly.
 *  - Password grant (`passwordGrant`) contra `/oauth/gam/v2.0/access_token`.
 */
export class GamServerClient extends GamClientBase {
  readonly redirectUri: string | undefined;

  constructor(config: GamServerConfig) {
    if (isBrowserEnvironment()) {
      throw new GamAuthError(
        'config_error',
        'GamServerClient es solo para servidores: en el navegador el client secret queda expuesto. Usá GamAuthClient (PKCE) en el frontend.'
      );
    }
    if (typeof config?.clientSecret !== 'string' || config.clientSecret.trim() === '') {
      throw new GamAuthError('config_error', 'Falta "clientSecret": GamServerClient es un cliente confidencial.');
    }
    super(config, config.clientSecret.trim());
    this.redirectUri = config.redirectUri?.trim() || undefined;
  }

  /**
   * Inicia el login con redirección. Guardá `transaction` en la sesión del usuario (o en una cookie
   * firmada, httpOnly y Secure) y redirigí a `url`. No contiene el client secret.
   */
  async createAuthorizeUrl(options: GamServerAuthorizeOptions = {}): Promise<{ url: string; transaction: GamTransaction }> {
    const redirectUri = options.redirectUri?.trim() || this.redirectUri;
    if (!redirectUri) {
      throw new GamAuthError('config_error', 'Falta "redirectUri" (en la configuración o en las opciones).');
    }
    return this.prepareAuthorization(options, redirectUri);
  }

  /**
   * Procesa el callback con la transacción guardada al iniciar el login.
   * Valida `state` (comparación en tiempo constante) y vigencia, y canjea el código con verifier + secret.
   * Después de llamarlo, eliminá la transacción de la sesión (el código es de un solo uso).
   */
  async handleCallback(callbackUrl: string | URL, transaction: GamTransaction | null | undefined): Promise<GamCallbackResult> {
    const params = readCallbackParams(callbackUrl);
    const matching =
      transaction && params.state && timingSafeEqual(transaction.state, params.state) ? transaction : null;
    const validated = this.validateCallback(params, matching, { hadAnyTransaction: Boolean(transaction) });

    const tokens = await this.exchangeCode({
      code: validated.code,
      codeVerifier: validated.transaction.verifier,
      redirectUri: validated.transaction.redirectUri,
    });
    return { tokens, ...(validated.transaction.returnTo !== undefined ? { returnTo: validated.transaction.returnTo } : {}) };
  }

  /**
   * Resource Owner Password Credentials: autentica con usuario y contraseña.
   * Usalo solo para formularios de login propios servidos por tu backend (patrón BFF).
   * La contraseña nunca se incluye en mensajes de error.
   */
  async passwordGrant(params: GamPasswordGrantParams): Promise<GamTokenSet> {
    if (!params?.username || !params.password) {
      throw new GamAuthError('config_error', 'passwordGrant requiere "username" y "password".');
    }
    const extra = Object.fromEntries(
      Object.entries(params.additionalParams ?? {}).filter(([key]) => !RESERVED_PASSWORD_PARAMS.has(key))
    );
    return this.tokenRequest('tokenV2', {
      ...extra,
      grant_type: 'password',
      scope: params.scope?.trim() || this.scope,
      username: params.username,
      password: params.password,
    });
  }
}

/**
 * Arma la configuración del servidor desde un objeto de entorno que pasa la app (normalmente `process.env`).
 * Lee `BASE_URL`, `PUBLIC_URL`, `CLIENT_ID`, `CLIENT_SECRET`, `REDIRECT_URI` y `SCOPE`.
 * Rechaza prefijos públicos (`VITE_`, `NEXT_PUBLIC_`, ...) porque esos valores terminan en el bundle del navegador.
 *
 * @example
 * const gam = new GamServerClient(getGamServerConfigFromEnv(process.env)); // GAM_BASE_URL, GAM_CLIENT_ID, ...
 */
export function getGamServerConfigFromEnv(env: GamEnvSource, options: { prefix?: string } = {}): GamServerConfig {
  const prefix = options.prefix ?? 'GAM_';
  if (PUBLIC_ENV_PREFIX.test(prefix)) {
    throw new GamAuthError(
      'config_error',
      `El prefijo "${prefix}" es público (se embebe en el bundle del navegador). Usá uno privado, por ejemplo "GAM_".`
    );
  }
  const read = (name: string) => readEnvString(env ?? {}, `${prefix}${name}`);
  const config: GamServerConfig = {
    baseUrl: read('BASE_URL') ?? '',
    clientId: read('CLIENT_ID') ?? '',
    clientSecret: read('CLIENT_SECRET') ?? '',
  };
  const publicUrl = read('PUBLIC_URL');
  const redirectUri = read('REDIRECT_URI');
  const scope = read('SCOPE');
  if (publicUrl) config.publicUrl = publicUrl;
  if (redirectUri) config.redirectUri = redirectUri;
  if (scope) config.scope = scope;
  return config;
}
