import { GamAuthError } from './errors.js';
import { requestJson } from './http.js';
import { generateCodeChallenge, generateCodeVerifier, generateState } from './pkce.js';
import type {
  GamAuthorizeOptions,
  GamBaseConfig,
  GamEndpoints,
  GamFetch,
  GamLogoutUrlOptions,
  GamTokenResponse,
  GamTokenSet,
  GamTransaction,
  GamUserInfo,
} from './types.js';

export const DEFAULT_SCOPE = 'gam_user_data+gam_user_roles';
export const DEFAULT_TRANSACTION_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_ENDPOINTS: Readonly<Required<GamEndpoints>> = Object.freeze({
  signin: '/oauth/gam/signin',
  token: '/oauth/gam/access_token',
  tokenV2: '/oauth/gam/v2.0/access_token',
  userInfo: '/oauth/gam/userinfo',
  userInfoV2: '/oauth/gam/v2.0/userinfo',
  signout: '/oauth/gam/signout',
});

/** Parámetros de `/signin` que la librería controla y `extraParams` no puede pisar. */
const RESERVED_AUTHORIZE_PARAMS = new Set([
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
]);

export function isBrowserEnvironment(): boolean {
  return typeof window !== 'undefined' && typeof window.document !== 'undefined';
}

function trimTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

/** Une base + ruta. Si la ruta ya es absoluta (http/https) se usa tal cual. */
export function joinUrl(base: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${trimTrailingSlashes(base)}/${path.replace(/^\/+/, '')}`;
}

function withQuery(url: string, params: URLSearchParams): string {
  const query = params.toString();
  if (!query) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${query}`;
}

/** Convierte la respuesta de GAM en un `GamTokenSet`. */
export function toTokenSet(raw: Record<string, unknown>, now = Date.now()): GamTokenSet {
  const accessToken = raw.access_token;
  if (typeof accessToken !== 'string' || accessToken === '') {
    throw new GamAuthError('invalid_response', 'La respuesta de GAM no incluye access_token.', { details: raw });
  }
  const expiresIn = Number(raw.expires_in);
  const str = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined);

  return {
    accessToken,
    tokenType: str(raw.token_type),
    refreshToken: str(raw.refresh_token),
    expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? now + expiresIn * 1000 : undefined,
    scope: str(raw.scope),
    userGuid: str(raw.user_guid),
    raw: raw as GamTokenResponse,
  };
}

/** Normaliza el perfil: GAM 18 devuelve `username`; se expone también como `user_name`. */
export function normalizeUserInfo(raw: Record<string, unknown>): GamUserInfo {
  const candidate = [raw.username, raw.user_name, raw.user].find(
    (value): value is string => typeof value === 'string' && value !== ''
  );
  const user: GamUserInfo = { ...raw };
  if (candidate !== undefined) {
    user.username = candidate;
    user.user_name = candidate;
  }
  return user;
}

export interface CallbackParams {
  code: string | null;
  state: string | null;
  error: string | null;
  errorDescription: string | null;
}

export function readCallbackParams(callbackUrl: string | URL): CallbackParams {
  const url = new URL(String(callbackUrl), 'http://localhost');
  const params = url.searchParams;
  return {
    code: params.get('code'),
    state: params.get('state'),
    error: params.get('error'),
    errorDescription: params.get('error_description'),
  };
}

/**
 * Lógica compartida por el cliente público (`GamAuthClient`) y el confidencial (`GamServerClient`).
 */
export abstract class GamClientBase {
  protected readonly baseUrl: string;
  protected readonly publicUrl: string;
  protected readonly clientId: string;
  protected readonly scope: string;
  protected readonly endpoints: Readonly<Required<GamEndpoints>>;
  protected readonly transactionTtlMs: number;
  protected readonly fetchFn: GamFetch | undefined;
  readonly #clientSecret: string | undefined;

  protected constructor(config: GamBaseConfig, clientSecret: string | undefined) {
    if (!config || typeof config !== 'object') {
      throw new GamAuthError('config_error', 'Se requiere un objeto de configuración.');
    }
    if (typeof config.baseUrl !== 'string' || config.baseUrl.trim() === '') {
      throw new GamAuthError('config_error', 'Falta "baseUrl": la URL de GAM con el directorio virtual (ej: https://idp.miempresa.com/MiApp).');
    }
    if (typeof config.clientId !== 'string' || config.clientId.trim() === '') {
      throw new GamAuthError('config_error', 'Falta "clientId": el Client ID de la aplicación registrada en GAM.');
    }
    if (config.transactionTtlMs !== undefined && !(config.transactionTtlMs > 0)) {
      throw new GamAuthError('config_error', '"transactionTtlMs" debe ser un número positivo.');
    }

    this.baseUrl = trimTrailingSlashes(config.baseUrl.trim());
    this.publicUrl = trimTrailingSlashes((config.publicUrl ?? '').trim()) || this.baseUrl;
    this.clientId = config.clientId.trim();
    this.scope = config.scope?.trim() || DEFAULT_SCOPE;
    this.endpoints = Object.freeze({ ...DEFAULT_ENDPOINTS, ...stripUndefined(config.endpoints) });
    this.transactionTtlMs = config.transactionTtlMs ?? DEFAULT_TRANSACTION_TTL_MS;
    this.fetchFn = config.fetch;
    this.#clientSecret = clientSecret || undefined;
  }

  /** Configuración efectiva (sin el client secret). */
  getConfig() {
    return {
      baseUrl: this.baseUrl,
      publicUrl: this.publicUrl,
      clientId: this.clientId,
      scope: this.scope,
      endpoints: this.endpoints,
      transactionTtlMs: this.transactionTtlMs,
      hasClientSecret: this.#clientSecret !== undefined,
    };
  }

  protected restUrl(endpoint: keyof GamEndpoints): string {
    return joinUrl(this.baseUrl, this.endpoints[endpoint]);
  }

  protected publicEndpointUrl(endpoint: keyof GamEndpoints): string {
    return joinUrl(this.publicUrl, this.endpoints[endpoint]);
  }

  /** Genera verifier/state/challenge y arma la URL de `/oauth/gam/signin`. */
  protected async prepareAuthorization(
    options: GamAuthorizeOptions,
    redirectUri: string
  ): Promise<{ url: string; transaction: GamTransaction }> {
    const transaction: GamTransaction = {
      state: generateState(),
      verifier: generateCodeVerifier(),
      clientId: this.clientId,
      redirectUri,
      createdAt: Date.now(),
      ...(options.returnTo !== undefined ? { returnTo: options.returnTo } : {}),
    };
    const challenge = await generateCodeChallenge(transaction.verifier);

    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(options.extraParams ?? {})) {
      if (!RESERVED_AUTHORIZE_PARAMS.has(key)) params.set(key, value);
    }
    params.set('response_type', 'code');
    params.set('client_id', this.clientId);
    params.set('redirect_uri', redirectUri);
    params.set('scope', options.scope?.trim() || this.scope);
    params.set('state', transaction.state);
    params.set('code_challenge', challenge);
    params.set('code_challenge_method', 'S256');

    return { url: withQuery(this.publicEndpointUrl('signin'), params), transaction };
  }

  /**
   * Valida los parámetros del callback contra la transacción encontrada.
   * Devuelve el `code` a canjear o lanza `GamAuthError`.
   */
  protected validateCallback(
    params: CallbackParams,
    transaction: GamTransaction | null | undefined,
    { hadAnyTransaction }: { hadAnyTransaction: boolean }
  ): { code: string; transaction: GamTransaction } {
    if (params.error) {
      throw new GamAuthError(
        'idp_error',
        `GAM devolvió un error en el login: ${params.error}${params.errorDescription ? ` - ${params.errorDescription}` : ''}`,
        { gamCode: params.error, details: { error: params.error, error_description: params.errorDescription } }
      );
    }
    if (!params.code) {
      throw new GamAuthError('missing_code', 'La URL de retorno no contiene el parámetro "code".');
    }
    if (!params.state) {
      throw new GamAuthError('invalid_state', 'La URL de retorno no contiene "state": no se puede verificar el origen del login (posible CSRF).');
    }
    if (!transaction) {
      if (hadAnyTransaction) {
        throw new GamAuthError('invalid_state', 'El "state" recibido no corresponde a ningún login iniciado por esta aplicación (posible CSRF).');
      }
      throw new GamAuthError(
        'transaction_not_found',
        'No se encontró el login iniciado (code_verifier). Iniciá el login desde la misma pestaña y navegador, o el login ya fue procesado.'
      );
    }
    if (Date.now() - transaction.createdAt > this.transactionTtlMs) {
      throw new GamAuthError('transaction_expired', 'El login iniciado expiró. Volvé a iniciar sesión.');
    }
    return { code: params.code, transaction };
  }

  /** POST al endpoint de tokens; agrega `client_id` y, si existe, `client_secret` en el body. */
  protected async tokenRequest(
    endpoint: keyof GamEndpoints,
    form: Record<string, string | undefined>
  ): Promise<GamTokenSet> {
    const data = await requestJson({
      fetch: this.fetchFn,
      endpoint: this.restUrl(endpoint),
      method: 'POST',
      form: { ...form, client_id: this.clientId, client_secret: this.#clientSecret },
    });
    return toTokenSet(data);
  }

  /** Canjea un authorization code por tokens (RFC 7636 §4.5). */
  async exchangeCode(params: { code: string; codeVerifier: string; redirectUri: string }): Promise<GamTokenSet> {
    if (!params.code || !params.codeVerifier || !params.redirectUri) {
      throw new GamAuthError('config_error', 'exchangeCode requiere code, codeVerifier y redirectUri.');
    }
    return this.tokenRequest('token', {
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: params.redirectUri,
      code_verifier: params.codeVerifier,
    });
  }

  /** Renueva el access token. Si GAM no devuelve un refresh token nuevo, se conserva el actual. */
  async refreshToken(refreshToken: string, options: { scope?: string } = {}): Promise<GamTokenSet> {
    if (!refreshToken) {
      throw new GamAuthError('not_authenticated', 'No hay refresh token para renovar la sesión.');
    }
    const tokens = await this.tokenRequest('token', {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      scope: options.scope,
    });
    return tokens.refreshToken ? tokens : { ...tokens, refreshToken };
  }

  /** Consulta el perfil del usuario con el access token. */
  async getUserInfo(accessToken: string, options: { version?: 'v1' | 'v2' } = {}): Promise<GamUserInfo> {
    if (!accessToken) {
      throw new GamAuthError('not_authenticated', 'Se requiere un access token para consultar userinfo.');
    }
    const data = await requestJson({
      fetch: this.fetchFn,
      endpoint: this.restUrl(options.version === 'v2' ? 'userInfoV2' : 'userInfo'),
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return normalizeUserInfo(data);
  }

  /** URL de cierre de sesión federado: destruye la sesión SSO de GAM además de la local. */
  buildLogoutUrl(options: GamLogoutUrlOptions = {}): string {
    const params = new URLSearchParams(options.extraParams ?? {});
    params.set('client_id', this.clientId);
    if (options.postLogoutRedirectUri) params.set('redirect_uri', options.postLogoutRedirectUri);
    if (options.accessToken) params.set('token', options.accessToken);
    if (options.state) params.set('state', options.state);
    return withQuery(this.publicEndpointUrl('signout'), params);
  }
}

function stripUndefined<T extends object>(value: T | undefined): Partial<T> {
  if (!value) return {};
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== '')) as Partial<T>;
}
