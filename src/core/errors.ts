/**
 * Códigos de error de la librería. Permiten reaccionar a cada caso sin parsear mensajes.
 *
 * - `config_error`: configuración inválida (falta clientId, secret en el navegador, etc.).
 * - `missing_code`: la URL de callback no trae `code`.
 * - `invalid_state`: el `state` falta o no coincide con una transacción iniciada (posible CSRF).
 * - `transaction_not_found`: no hay ninguna transacción PKCE guardada (otra pestaña, storage borrado).
 * - `transaction_expired`: la transacción PKCE superó su tiempo de vida.
 * - `idp_error`: GAM respondió con un error OAuth/GAM (en la URL o en el body).
 * - `http_error`: GAM respondió con un estado HTTP de error sin un error reconocible.
 * - `network_error`: no se pudo conectar (red caída, CORS, DNS).
 * - `invalid_response`: GAM respondió algo que no es el JSON esperado.
 * - `not_authenticated`: se pidió una operación que requiere sesión y no la hay.
 */
export type GamAuthErrorCode =
  | 'config_error'
  | 'missing_code'
  | 'invalid_state'
  | 'transaction_not_found'
  | 'transaction_expired'
  | 'idp_error'
  | 'http_error'
  | 'network_error'
  | 'invalid_response'
  | 'not_authenticated';

export interface GamAuthErrorOptions {
  /** Estado HTTP de la respuesta, si la hubo. */
  status?: number;
  /** Endpoint involucrado (nunca incluye credenciales: se envían en el body). */
  endpoint?: string;
  /** Código de error devuelto por GAM (`error`, `error.code` o `Code`). */
  gamCode?: string;
  /** Body de la respuesta de GAM u otra información de diagnóstico. */
  details?: unknown;
  cause?: unknown;
}

export class GamAuthError extends Error {
  override readonly name = 'GamAuthError';
  readonly code: GamAuthErrorCode;
  readonly status?: number;
  readonly endpoint?: string;
  readonly gamCode?: string;
  readonly details?: unknown;

  constructor(code: GamAuthErrorCode, message: string, options: GamAuthErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.code = code;
    this.status = options.status;
    this.endpoint = options.endpoint;
    this.gamCode = options.gamCode;
    this.details = options.details;
  }
}

export function isGamAuthError(value: unknown): value is GamAuthError {
  return value instanceof GamAuthError;
}

/** Convierte cualquier valor lanzado en un `GamAuthError` (conserva el original en `cause`). */
export function toGamAuthError(value: unknown, fallbackCode: GamAuthErrorCode = 'network_error'): GamAuthError {
  if (value instanceof GamAuthError) return value;
  const message = value instanceof Error ? value.message : String(value);
  return new GamAuthError(fallbackCode, message, { cause: value });
}
