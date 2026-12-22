import { describe, expect, it } from 'vitest';
import { GamAuthClient } from '../src/core/GamAuthClient.js';
import { getGamConfigFromEnv } from '../src/core/env.js';
import { getGamServerConfigFromEnv } from '../src/server/GamServerClient.js';

describe('getGamConfigFromEnv', () => {
  it('lee solo el objeto que recibe, con el prefijo VITE_GAM_ por defecto', () => {
    const config = getGamConfigFromEnv({
      VITE_GAM_BASE_URL: ' https://idp/App ',
      VITE_GAM_CLIENT_ID: 'abc',
      VITE_GAM_REDIRECT_URI: 'https://app/cb',
      VITE_GAM_SCOPE: '',
      OTRA: 'x',
    });
    expect(config).toEqual({ baseUrl: 'https://idp/App', clientId: 'abc', redirectUri: 'https://app/cb' });
  });

  it('los overrides tienen prioridad y el resultado sirve directo para el cliente', () => {
    const config = getGamConfigFromEnv(
      { VITE_GAM_BASE_URL: 'https://idp/App', VITE_GAM_CLIENT_ID: 'abc', VITE_GAM_REDIRECT_URI: 'https://env/cb' },
      { redirectUri: 'https://app/cb', scope: undefined }
    );
    expect(config.redirectUri).toBe('https://app/cb');
    expect(() => new GamAuthClient(config)).not.toThrow();
  });

  it('nunca lee un client secret con prefijo público', () => {
    const config = getGamConfigFromEnv({ VITE_GAM_CLIENT_ID: 'abc', VITE_GAM_CLIENT_SECRET: 'secreto' });
    expect(config).not.toHaveProperty('clientSecret');
    expect(JSON.stringify(config)).not.toContain('secreto');
  });

  it('acepta un prefijo personalizado; los faltantes los informa el cliente', () => {
    const config = getGamConfigFromEnv({ NEXT_PUBLIC_GAM_CLIENT_ID: 'n' }, {}, { prefix: 'NEXT_PUBLIC_GAM_' });
    expect(config).toEqual({ baseUrl: '', clientId: 'n', redirectUri: '' });
    expect(() => new GamAuthClient(config)).toThrowError(expect.objectContaining({ code: 'config_error' }));
  });
});

describe('getGamServerConfigFromEnv', () => {
  it('lee la configuración del servidor, incluido el secret', () => {
    expect(
      getGamServerConfigFromEnv({
        GAM_BASE_URL: 'https://idp/App',
        GAM_CLIENT_ID: 'abc',
        GAM_CLIENT_SECRET: 's3cr3t',
        GAM_REDIRECT_URI: 'https://app/cb',
      })
    ).toEqual({ baseUrl: 'https://idp/App', clientId: 'abc', clientSecret: 's3cr3t', redirectUri: 'https://app/cb' });
  });

  it('rechaza prefijos públicos', () => {
    expect(() => getGamServerConfigFromEnv({}, { prefix: 'VITE_GAM_' })).toThrowError(
      expect.objectContaining({ code: 'config_error' })
    );
    expect(() => getGamServerConfigFromEnv({}, { prefix: 'NEXT_PUBLIC_GAM_' })).toThrow();
  });
});
