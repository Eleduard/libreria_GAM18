import type { GamConfig } from './types.js';

export type GamEnvSource = Record<string, unknown>;

export interface GamEnvOptions {
  /** Prefijo de las variables. Default: `VITE_GAM_` */
  prefix?: string;
}

/** Lee una variable como string no vacío. */
export function readEnvString(env: GamEnvSource, key: string): string | undefined {
  const value = env[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * Arma la configuración pública a partir de un objeto de variables de entorno **que pasa la app**.
 * La librería no lee el entorno por su cuenta: así cada app usa sus propias variables.
 *
 * Lee `BASE_URL`, `PUBLIC_URL`, `CLIENT_ID`, `REDIRECT_URI` y `SCOPE` con el prefijo indicado.
 * Los valores de `overrides` tienen prioridad. Nunca lee el client secret (en el frontend no es secreto).
 * Los campos obligatorios ausentes quedan vacíos y `GamAuthClient` los informa con `config_error`.
 *
 * @example
 * // Vite
 * const client = new GamAuthClient(
 *   getGamConfigFromEnv(import.meta.env, { redirectUri: `${location.origin}/oauth/gam/callback` })
 * );
 */
export function getGamConfigFromEnv(
  env: GamEnvSource,
  overrides: Partial<GamConfig> = {},
  options: GamEnvOptions = {}
): GamConfig {
  const prefix = options.prefix ?? 'VITE_GAM_';
  const read = (name: string) => readEnvString(env ?? {}, `${prefix}${name}`);

  const config: GamConfig = {
    baseUrl: read('BASE_URL') ?? '',
    clientId: read('CLIENT_ID') ?? '',
    redirectUri: read('REDIRECT_URI') ?? '',
  };
  const publicUrl = read('PUBLIC_URL');
  const scope = read('SCOPE');
  if (publicUrl) config.publicUrl = publicUrl;
  if (scope) config.scope = scope;

  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) (config as unknown as Record<string, unknown>)[key] = value;
  }
  return config;
}
