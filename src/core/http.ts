import { GamAuthError } from './errors.js';
import type { GamFetch } from './types.js';

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asText(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

/**
 * Detecta los formatos de error que devuelve GAM, incluso con HTTP 200:
 *  - OAuth estándar: `{ "error": "invalid_grant", "error_description": "..." }`
 *  - REST v2.0:      `{ "error": { "code": "11", "message": "..." } }`
 *  - Legacy:         `{ "Code": "11", "Message": "..." }`
 */
export function extractGamError(body: unknown): { code?: string; message: string } | null {
  if (!isRecord(body)) return null;

  const error = body.error;
  if (typeof error === 'string' && error !== '') {
    return { code: error, message: asText(body.error_description) ?? error };
  }
  if (isRecord(error)) {
    return { code: asText(error.code), message: asText(error.message) ?? 'Error informado por GAM.' };
  }

  const legacyCode = asText(body.Code);
  if (legacyCode !== undefined && legacyCode !== '0') {
    return { code: legacyCode, message: asText(body.Message) ?? `Error informado por GAM (código ${legacyCode}).` };
  }
  return null;
}

export interface GamRequest {
  fetch: GamFetch | undefined;
  endpoint: string;
  method: 'GET' | 'POST';
  headers?: Record<string, string>;
  /** Parámetros que se envían como `application/x-www-form-urlencoded` (nunca en la URL). */
  form?: Record<string, string | undefined>;
}

function resolveFetch(custom: GamFetch | undefined): GamFetch {
  if (custom) return custom;
  if (typeof globalThis.fetch !== 'function') {
    throw new GamAuthError('config_error', 'No hay fetch disponible en este entorno. Usá Node.js 18+ o pasá `fetch` en la configuración.');
  }
  return (input, init) => globalThis.fetch(input, init);
}

/**
 * Ejecuta una llamada a GAM y devuelve el JSON de respuesta.
 * Lanza `GamAuthError` ante error de red, HTTP de error, error de GAM en el body o respuesta no JSON.
 * Los mensajes de error nunca incluyen los parámetros enviados (secret, contraseña, code).
 */
export async function requestJson(request: GamRequest): Promise<JsonObject> {
  const fetchFn = resolveFetch(request.fetch);
  const headers: Record<string, string> = { Accept: 'application/json', ...request.headers };
  let body: string | undefined;

  if (request.form) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(request.form)) {
      if (value !== undefined && value !== '') params.append(key, value);
    }
    body = params.toString();
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }

  let response: Response;
  try {
    response = await fetchFn(request.endpoint, { method: request.method, headers, body });
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new GamAuthError(
      'network_error',
      `No se pudo conectar con GAM (${request.endpoint}): ${reason}. Verificá la URL, la red y la configuración de CORS.`,
      { endpoint: request.endpoint, cause }
    );
  }

  const text = await response.text().catch(() => '');
  let data: unknown;
  if (text.trim() !== '') {
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
  }

  const gamError = extractGamError(data);
  if (gamError) {
    throw new GamAuthError('idp_error', `GAM: ${gamError.message}${gamError.code ? ` (código ${gamError.code})` : ''}`, {
      status: response.status,
      endpoint: request.endpoint,
      gamCode: gamError.code,
      details: data,
    });
  }

  if (!response.ok) {
    throw new GamAuthError('http_error', `GAM respondió HTTP ${response.status} ${response.statusText}`.trim(), {
      status: response.status,
      endpoint: request.endpoint,
      details: data ?? text.slice(0, 500),
    });
  }

  if (!isRecord(data)) {
    throw new GamAuthError('invalid_response', 'GAM devolvió una respuesta que no es un objeto JSON.', {
      status: response.status,
      endpoint: request.endpoint,
      details: text.slice(0, 500),
    });
  }

  return data;
}
