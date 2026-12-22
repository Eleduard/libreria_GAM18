/**
 * @eleduard/gam-auth — núcleo (navegador y Node.js, sin React).
 * OAuth 2.0 + PKCE para GeneXus Access Manager (GAM 18).
 *
 * - React: `@eleduard/gam-auth/react`
 * - Backend con client secret: `@eleduard/gam-auth/server`
 */
export { GamAuthClient } from './core/GamAuthClient.js';
export { DEFAULT_ENDPOINTS, DEFAULT_SCOPE, DEFAULT_TRANSACTION_TTL_MS } from './core/base.js';
export { GamAuthError, isGamAuthError, toGamAuthError, type GamAuthErrorCode } from './core/errors.js';
export { generateCodeChallenge, generateCodeVerifier, generateState } from './core/pkce.js';
export {
  BrowserStorage,
  MemoryStorage,
  resolveStorage,
  getDefaultTransactionStorage,
  type BrowserStorageKind,
  type GamStorageOption,
} from './core/storage.js';
export { getGamConfigFromEnv, type GamEnvOptions, type GamEnvSource } from './core/env.js';
export type {
  GamAuthorizeOptions,
  GamBaseConfig,
  GamCallbackResult,
  GamConfig,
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
