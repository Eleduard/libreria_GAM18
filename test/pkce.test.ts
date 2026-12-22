import { describe, expect, it } from 'vitest';
import { generateCodeChallenge, generateCodeVerifier, generateState, timingSafeEqual } from '../src/core/pkce.js';

describe('PKCE', () => {
  it('calcula el code_challenge S256 del vector de prueba del RFC 7636 (apéndice B)', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    await expect(generateCodeChallenge(verifier)).resolves.toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('genera verifiers de 43 a 128 caracteres con el charset permitido', () => {
    const allowed = /^[A-Za-z0-9\-._~]+$/;
    const short = generateCodeVerifier();
    const long = generateCodeVerifier(96);
    expect(short).toHaveLength(43);
    expect(long).toHaveLength(128);
    expect(short).toMatch(allowed);
    expect(long).toMatch(allowed);
    expect(generateCodeVerifier(1)).toHaveLength(43);
  });

  it('genera valores únicos', () => {
    const values = new Set(Array.from({ length: 50 }, () => generateState()));
    expect(values.size).toBe(50);
  });

  it('compara en tiempo constante', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
  });
});
