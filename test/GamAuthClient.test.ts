import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamAuthClient } from '../src/core/GamAuthClient.js';
import { GamAuthError } from '../src/core/errors.js';
import { generateCodeChallenge } from '../src/core/pkce.js';
import { MemoryStorage } from '../src/core/storage.js';
import type { GamConfig, GamTransaction } from '../src/core/types.js';
import { BASE_URL, CLIENT_ID, REDIRECT_URI, createFetchMock, jsonResponse, tokenPayload, type RecordedCall } from './helpers.js';

function setup(
  overrides: Partial<GamConfig> = {},
  handler: (call: RecordedCall) => Response | Promise<Response> = () => jsonResponse(tokenPayload())
) {
  const storage = new MemoryStorage();
  const mock = createFetchMock(handler);
  const client = new GamAuthClient({
    baseUrl: BASE_URL,
    clientId: CLIENT_ID,
    redirectUri: REDIRECT_URI,
    transactionStorage: storage,
    fetch: mock.fetch,
    ...overrides,
  });
  return { client, storage, ...mock };
}

function storedTransactions(storage: MemoryStorage): Record<string, GamTransaction> {
  const raw = storage.getItem('gam:tx');
  return raw ? JSON.parse(raw) : {};
}

async function expectGamError(promise: Promise<unknown>, code: string): Promise<GamAuthError> {
  const error = await promise.then(
    () => {
      throw new Error(`Se esperaba un GamAuthError "${code}"`);
    },
    (err: unknown) => err
  );
  expect(error).toBeInstanceOf(GamAuthError);
  expect((error as GamAuthError).code).toBe(code);
  return error as GamAuthError;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('GamAuthClient: configuración', () => {
  it('exige baseUrl, clientId y redirectUri', () => {
    const base = { baseUrl: BASE_URL, clientId: CLIENT_ID, redirectUri: REDIRECT_URI };
    for (const missing of ['baseUrl', 'clientId', 'redirectUri'] as const) {
      expect(() => new GamAuthClient({ ...base, [missing]: '' })).toThrowError(
        expect.objectContaining({ code: 'config_error' })
      );
    }
  });

  it('no expone el client secret en getConfig()', () => {
    const { client } = setup({ clientSecret: 'super-secreto' });
    const config = client.getConfig();
    expect(config.hasClientSecret).toBe(true);
    expect(JSON.stringify(config)).not.toContain('super-secreto');
    expect(JSON.stringify(client)).not.toContain('super-secreto');
  });

  it('no lee variables de entorno: process.env no altera la configuración', () => {
    process.env.VITE_GAM_CLIENT_ID = 'del-entorno';
    process.env.GAM_BASE_URL = 'https://otro-servidor';
    try {
      const { client } = setup();
      expect(client.getConfig().clientId).toBe(CLIENT_ID);
      expect(client.getConfig().baseUrl).toBe(BASE_URL);
    } finally {
      delete process.env.VITE_GAM_CLIENT_ID;
      delete process.env.GAM_BASE_URL;
    }
  });
});

describe('GamAuthClient: createAuthorizeUrl', () => {
  it('arma la URL de signin con PKCE S256 y guarda la transacción', async () => {
    const { client, storage } = setup({ publicUrl: 'https://login.example.com/App/' });
    const { url, state } = await client.createAuthorizeUrl({ returnTo: '/panel' });

    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://login.example.com/App/oauth/gam/signin');
    expect(parsed.searchParams.get('response_type')).toBe('code');
    expect(parsed.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(parsed.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(parsed.searchParams.get('scope')).toBe('gam_user_data+gam_user_roles');
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(parsed.searchParams.get('state')).toBe(state);

    const tx = storedTransactions(storage)[state];
    expect(tx).toMatchObject({ state, clientId: CLIENT_ID, redirectUri: REDIRECT_URI, returnTo: '/panel' });
    await expect(generateCodeChallenge(tx!.verifier)).resolves.toBe(parsed.searchParams.get('code_challenge'));
  });

  it('extraParams no puede pisar los parámetros PKCE', async () => {
    const { client } = setup();
    const { url } = await client.createAuthorizeUrl({
      extraParams: { code_challenge: 'malicioso', state: 'fijo', prompt: 'login' },
    });
    const params = new URL(url).searchParams;
    expect(params.get('code_challenge')).not.toBe('malicioso');
    expect(params.get('state')).not.toBe('fijo');
    expect(params.get('prompt')).toBe('login');
  });

  it('acepta transacciones concurrentes (dos logins iniciados)', async () => {
    const { client, storage } = setup();
    const a = await client.createAuthorizeUrl();
    const b = await client.createAuthorizeUrl();
    expect(Object.keys(storedTransactions(storage)).sort()).toEqual([a.state, b.state].sort());
  });
});

describe('GamAuthClient: handleCallback', () => {
  it('canjea el código con el verifier guardado, sin client secret, y borra la transacción', async () => {
    const { client, storage, calls } = setup();
    const { state } = await client.createAuthorizeUrl({ returnTo: '/panel' });
    const tx = storedTransactions(storage)[state]!;

    const result = await client.handleCallback(`${REDIRECT_URI}?code=abc&state=${state}`);

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe(`${BASE_URL}/oauth/gam/access_token`);
    expect(call.method).toBe('POST');
    expect(call.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(call.body)).toEqual({
      grant_type: 'authorization_code',
      code: 'abc',
      redirect_uri: REDIRECT_URI,
      code_verifier: tx.verifier,
      client_id: CLIENT_ID,
    });
    expect(call.body.has('client_secret')).toBe(false);

    expect(result.returnTo).toBe('/panel');
    expect(result.tokens).toMatchObject({ accessToken: 'access-1', refreshToken: 'refresh-1', userGuid: 'guid-1' });
    expect(result.tokens.expiresAt).toBeGreaterThan(Date.now() + 3500_000);
    expect(storage.getItem('gam:tx')).toBeNull();
  });

  it('es idempotente por code (StrictMode): un solo canje', async () => {
    const { client, calls } = setup();
    const { state } = await client.createAuthorizeUrl();
    const url = `${REDIRECT_URI}?code=abc&state=${state}`;
    const [first, second] = await Promise.all([client.handleCallback(url), client.handleCallback(url)]);
    const third = await client.handleCallback(url);
    expect(calls).toHaveLength(1);
    expect(second).toBe(first);
    expect(third).toBe(first);
  });

  it('rechaza un callback sin state (no se omite la validación anti-CSRF)', async () => {
    const { client, calls } = setup();
    await client.createAuthorizeUrl();
    await expectGamError(client.handleCallback(`${REDIRECT_URI}?code=abc`), 'invalid_state');
    expect(calls).toHaveLength(0);
  });

  it('rechaza un state que no corresponde a ningún login iniciado', async () => {
    const { client, calls } = setup();
    await client.createAuthorizeUrl();
    await expectGamError(client.handleCallback(`${REDIRECT_URI}?code=abc&state=otro`), 'invalid_state');
    expect(calls).toHaveLength(0);
  });

  it('informa transaction_not_found si no hay ningún login guardado', async () => {
    const { client } = setup();
    await expectGamError(client.handleCallback(`${REDIRECT_URI}?code=abc&state=x`), 'transaction_not_found');
  });

  it('informa transaction_expired pasado el TTL y la elimina', async () => {
    vi.useFakeTimers();
    const { client, storage, calls } = setup({ transactionTtlMs: 1000 });
    const { state } = await client.createAuthorizeUrl();
    vi.advanceTimersByTime(1500);
    await expectGamError(client.handleCallback(`${REDIRECT_URI}?code=abc&state=${state}`), 'transaction_expired');
    expect(calls).toHaveLength(0);
    expect(storage.getItem('gam:tx')).toBeNull();
  });

  it('propaga el error de GAM en la URL y borra la transacción', async () => {
    const { client, storage } = setup();
    const { state } = await client.createAuthorizeUrl();
    const error = await expectGamError(
      client.handleCallback(`${REDIRECT_URI}?error=access_denied&error_description=Cancelado&state=${state}`),
      'idp_error'
    );
    expect(error.message).toContain('access_denied');
    expect(error.message).toContain('Cancelado');
    expect(storage.getItem('gam:tx')).toBeNull();
  });

  it('informa missing_code', async () => {
    const { client } = setup();
    const { state } = await client.createAuthorizeUrl();
    await expectGamError(client.handleCallback(`${REDIRECT_URI}?state=${state}`), 'missing_code');
  });

  it('borra la transacción aunque el canje falle', async () => {
    const { client, storage } = setup({}, () =>
      jsonResponse({ error: 'invalid_grant', error_description: 'Código inválido' }, 400)
    );
    const { state } = await client.createAuthorizeUrl();
    const error = await expectGamError(client.handleCallback(`${REDIRECT_URI}?code=abc&state=${state}`), 'idp_error');
    expect(error.status).toBe(400);
    expect(error.gamCode).toBe('invalid_grant');
    expect(storage.getItem('gam:tx')).toBeNull();
  });
});

describe('GamAuthClient: errores HTTP y de GAM', () => {
  async function exchangeWith(response: () => Response | Promise<Response>) {
    const { client } = setup({}, response);
    return client.exchangeCode({ code: 'c', codeVerifier: 'v', redirectUri: REDIRECT_URI });
  }

  it('detecta errores de GAM con HTTP 200 (formato REST v2.0)', async () => {
    const error = await expectGamError(
      exchangeWith(() => jsonResponse({ error: { code: '11', message: 'Usuario bloqueado' } })),
      'idp_error'
    );
    expect(error.gamCode).toBe('11');
    expect(error.message).toContain('Usuario bloqueado');
  });

  it('detecta errores de GAM en formato legacy { Code, Message }', async () => {
    const error = await expectGamError(
      exchangeWith(() => jsonResponse({ Code: 52, Message: 'Aplicación inválida' })),
      'idp_error'
    );
    expect(error.gamCode).toBe('52');
  });

  it('informa http_error ante HTTP de error sin JSON', async () => {
    const error = await expectGamError(
      exchangeWith(() => new Response('<html>Error</html>', { status: 500, statusText: 'Internal Server Error' })),
      'http_error'
    );
    expect(error.status).toBe(500);
  });

  it('informa invalid_response ante HTTP 200 sin JSON o sin access_token', async () => {
    await expectGamError(exchangeWith(() => new Response('ok', { status: 200 })), 'invalid_response');
    await expectGamError(exchangeWith(() => jsonResponse({ token_type: 'Bearer' })), 'invalid_response');
  });

  it('informa network_error si fetch falla', async () => {
    await expectGamError(
      exchangeWith(() => Promise.reject(new TypeError('Failed to fetch'))),
      'network_error'
    );
  });
});

describe('GamAuthClient: userinfo, refresh y logout', () => {
  it('consulta userinfo con Bearer, sin Content-Type, y normaliza username', async () => {
    const { client, calls } = setup({}, () => jsonResponse({ user_name: 'jperez', email: 'j@x.com' }));
    const user = await client.getUserInfo('tok');
    expect(calls[0]!.url).toBe(`${BASE_URL}/oauth/gam/userinfo`);
    expect(calls[0]!.method).toBe('GET');
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok');
    expect(calls[0]!.headers).not.toHaveProperty('Content-Type');
    expect(user).toMatchObject({ username: 'jperez', user_name: 'jperez', email: 'j@x.com' });
  });

  it('usa userinfo v2.0 si se pide', async () => {
    const { client, calls } = setup({}, () => jsonResponse({ username: 'a' }));
    await client.getUserInfo('tok', { version: 'v2' });
    expect(calls[0]!.url).toBe(`${BASE_URL}/oauth/gam/v2.0/userinfo`);
  });

  it('renueva tokens y conserva el refresh token si GAM no devuelve uno nuevo', async () => {
    const { client, calls } = setup({}, () => jsonResponse({ access_token: 'access-2', expires_in: 60 }));
    const tokens = await client.refreshToken('refresh-1');
    expect(Object.fromEntries(calls[0]!.body)).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
      client_id: CLIENT_ID,
    });
    expect(tokens).toMatchObject({ accessToken: 'access-2', refreshToken: 'refresh-1' });
  });

  it('respeta endpoints absolutos personalizados', async () => {
    const { client, calls } = setup({ endpoints: { token: 'https://proxy.example.com/token' } });
    await client.exchangeCode({ code: 'c', codeVerifier: 'v', redirectUri: REDIRECT_URI });
    expect(calls[0]!.url).toBe('https://proxy.example.com/token');
  });

  it('arma la URL de logout federado', () => {
    const { client } = setup();
    const url = new URL(client.buildLogoutUrl({ postLogoutRedirectUri: 'https://app.example.com', accessToken: 'tok' }));
    expect(url.origin + url.pathname).toBe(`${BASE_URL}/oauth/gam/signout`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT_ID,
      redirect_uri: 'https://app.example.com',
      token: 'tok',
    });
  });

  it('clearTransactions elimina logins pendientes', async () => {
    const { client, storage } = setup();
    await client.createAuthorizeUrl();
    await client.clearTransactions();
    expect(storage.getItem('gam:tx')).toBeNull();
  });
});
