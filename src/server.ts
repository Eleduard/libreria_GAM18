/**
 * @eleduard/gam-auth/server — cliente confidencial para Node.js (client_id + client_secret).
 * Nunca importes este módulo en código que corre en el navegador.
 */
export {
  GamServerClient,
  getGamServerConfigFromEnv,
  type GamPasswordGrantParams,
  type GamServerAuthorizeOptions,
  type GamServerConfig,
} from './server/GamServerClient.js';
export { DEFAULT_ENDPOINTS, DEFAULT_SCOPE, DEFAULT_TRANSACTION_TTL_MS } from './core/base.js';
export { GamAuthError, isGamAuthError, toGamAuthError, type GamAuthErrorCode } from './core/errors.js';
export { MemoryStorage } from './core/storage.js';
export type {
  GamAuthorizeOptions,
  GamCallbackResult,
  GamEndpoints,
  GamFetch,
  GamLogoutUrlOptions,
  GamStorage,
  GamTokenResponse,
  GamTokenSet,
  GamTransaction,
  GamUserInfo,
  GamUserRole,
} from './core/types.js';
