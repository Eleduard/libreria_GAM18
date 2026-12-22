/**
 * OAuth 2.0 PKCE (RFC 7636) sin dependencias: Web Crypto API (navegadores modernos y Node.js 18+).
 */
import { GamAuthError } from './errors.js';

function getCrypto(): Crypto {
  const instance = globalThis.crypto;
  if (!instance?.getRandomValues || !instance.subtle) {
    throw new GamAuthError(
      'config_error',
      'No hay una Web Crypto API disponible. Se requiere Node.js 18+ o un navegador moderno en un contexto seguro (HTTPS o localhost).'
    );
  }
  return instance;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Cadena aleatoria base64url sin sesgo. 32 bytes → 43 caracteres (256 bits de entropía).
 */
export function generateRandomString(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  getCrypto().getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/**
 * Genera un `code_verifier` (RFC 7636 §4.1). Con `byteLength` entre 32 y 96 produce entre 43 y 128 caracteres.
 */
export function generateCodeVerifier(byteLength = 32): string {
  const clamped = Math.max(32, Math.min(96, Math.floor(byteLength)));
  return generateRandomString(clamped);
}

/** `code_challenge` con método S256: BASE64URL(SHA256(verifier)). */
export async function generateCodeChallenge(verifier: string): Promise<string> {
  const digest = await getCrypto().subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

/** Valor `state` anti-CSRF (RFC 6749 §10.12). */
export function generateState(): string {
  return generateRandomString(32);
}

/** Comparación en tiempo constante para valores como `state`. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
