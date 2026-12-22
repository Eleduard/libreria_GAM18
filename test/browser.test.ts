// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { GamAuthClient } from '../src/core/GamAuthClient.js';
import { GamServerClient } from '../src/server/GamServerClient.js';
import { BASE_URL, CLIENT_ID, REDIRECT_URI } from './helpers.js';

const base = { baseUrl: BASE_URL, clientId: CLIENT_ID, redirectUri: REDIRECT_URI };

afterEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe('protección del client secret en el navegador', () => {
  it('GamAuthClient lanza config_error si se configura clientSecret', () => {
    expect(() => new GamAuthClient({ ...base, clientSecret: 'expuesto' })).toThrowError(
      expect.objectContaining({ code: 'config_error' })
    );
  });

  it('permite el secret solo con dangerouslyAllowBrowserSecret', () => {
    expect(
      () => new GamAuthClient({ ...base, clientSecret: 'expuesto', dangerouslyAllowBrowserSecret: true })
    ).not.toThrow();
  });

  it('GamServerClient no puede instanciarse en el navegador', () => {
    expect(() => new GamServerClient({ ...base, clientSecret: 'expuesto' })).toThrowError(
      expect.objectContaining({ code: 'config_error' })
    );
  });
});

describe('almacenamiento por defecto en el navegador', () => {
  it('guarda la transacción PKCE en sessionStorage (no en localStorage)', async () => {
    const client = new GamAuthClient(base);
    await client.createAuthorizeUrl();
    expect(window.sessionStorage.getItem('gam:tx')).not.toBeNull();
    expect(window.localStorage.getItem('gam:tx')).toBeNull();
  });

  it('respeta storageKeyPrefix para aislar apps en el mismo origen', async () => {
    const client = new GamAuthClient({ ...base, storageKeyPrefix: 'app2' });
    await client.createAuthorizeUrl();
    expect(window.sessionStorage.getItem('app2:tx')).not.toBeNull();
    expect(window.sessionStorage.getItem('gam:tx')).toBeNull();
  });
});
