import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamAuthError } from '../src/core/errors.js';
import { GamServerClient, type GamServerConfig } from '../src/server/GamServerClient.js';
import { BASE_URL, CLIENT_ID, REDIRECT_URI, createFetchMock, jsonResponse, tokenPayload, type RecordedCall } from './helpers.js';

const SECRET = 'S3cr3t-de-la-app';
const PASSWORD = 'C0ntraseña-del-usuario';

function setup(
  overrides: Partial<GamServerConfig> = {},
  handler: (call: RecordedCall) => Response | Promise<Response> = () => jsonResponse(tokenPayload())
) {
  const mock = createFetchMock(handler);
  const client = new GamServerClient({
    baseUrl: BASE_URL,
    clientId: CLIENT_ID,
    clientSecret: SECRET,
    redirectUri: REDIRECT_URI,
    fetch: mock.fetch,
    ...overrides,
  });
  return { client, ...mock };
}

async function catchError(promise: Promise<unknown>): Promise<GamAuthError> {
  const error = await promise.then(
    () => {
      throw new Error('Se esperaba un error');
    },
    (err: unknown) => err
  );
  expect(error).toBeInstanceOf(GamAuthError);
  return error as GamAuthError;
}

/** El secret y la contraseña no deben aparecer en ninguna parte de un error. */
function expectNoCredentials(error: GamAuthError) {
  const serialized = JSON.stringify({
    message: error.message,
    endpoint: error.endpoint,
    details: error.details,
    stack: error.stack,
  });
  expect(serialized).not.toContain(SECRET);
  expect(serialized).not.toContain(PASSWORD);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('GamServerClient: configuración', () => {
  it('exige clientSecret', () => {
    expect(() => new GamServerClient({ baseUrl: BASE_URL, clientId: CLIENT_ID, clientSecret: '' })).toThrowError(
      expect.objectContaining({ code: 'config_error' })
    );
  });

  it('no expone el secret en getConfig() ni al serializar', () => {
    const { client } = setup();
    expect(JSON.stringify(client.getConfig())).not.toContain(SECRET);
    expect(JSON.stringify(client)).not.toContain(SECRET);
  });
});

describe('GamServerClient: password grant', () => {
  it('envía client_id, client_secret y credenciales en el body al endpoint v2.0', async () => {
    const { client, calls } = setup();
    const tokens = await client.passwordGrant({
      username: 'jperez',
      password: PASSWORD,
      additionalParams: { authentication_type_name: 'local', client_secret: 'pisado', grant_type: 'otro' },
    });

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe(`${BASE_URL}/oauth/gam/v2.0/access_token`);
    expect(call.url).not.toContain(SECRET);
    expect(call.url).not.toContain(PASSWORD);
    expect(call.method).toBe('POST');
    expect(Object.fromEntries(call.body)).toEqual({
      authentication_type_name: 'local',
      grant_type: 'password',
      scope: 'gam_user_data+gam_user_roles',
      username: 'jperez',
      password: PASSWORD,
      client_id: CLIENT_ID,
      client_secret: SECRET,
    });
    expect(tokens.accessToken).toBe('access-1');
  });

  it('no incluye secret ni contraseña en los errores de GAM', async () => {
    const { client } = setup({}, () =>
      jsonResponse({ error: { code: '11', message: 'Usuario o contraseña incorrectos' } }, 401)
    );
    const error = await catchError(client.passwordGrant({ username: 'jperez', password: PASSWORD }));
    expect(error.code).toBe('idp_error');
    expect(error.gamCode).toBe('11');
    expectNoCredentials(error);
  });

  it('no incluye secret ni contraseña en los errores de red', async () => {
    const { client } = setup({}, () => Promise.reject(new TypeError('connect ECONNREFUSED')));
    const error = await catchError(client.passwordGrant({ username: 'jperez', password: PASSWORD }));
    expect(error.code).toBe('network_error');
    expectNoCredentials(error);
  });

  it('exige usuario y contraseña', async () => {
    const { client, calls } = setup();
    const error = await catchError(client.passwordGrant({ username: 'jperez', password: '' }));
    expect(error.code).toBe('config_error');
    expect(calls).toHaveLength(0);
  });
});

describe('GamServerClient: authorization code + PKCE + secret', () => {
  it('genera la URL sin el secret y devuelve la transacción para guardar en sesión', async () => {
    const { client } = setup();
    const { url, transaction } = await client.createAuthorizeUrl({ returnTo: '/inicio' });
    expect(url).not.toContain(SECRET);
    expect(new URL(url).searchParams.get('state')).toBe(transaction.state);
    expect(transaction).toMatchObject({ clientId: CLIENT_ID, redirectUri: REDIRECT_URI, returnTo: '/inicio' });
    expect(JSON.stringify(transaction)).not.toContain(SECRET);
  });

  it('canjea el código con code_verifier + client_secret', async () => {
    const { client, calls } = setup();
    const { transaction } = await client.createAuthorizeUrl({ returnTo: '/inicio' });
    const result = await client.handleCallback(`${REDIRECT_URI}?code=abc&state=${transaction.state}`, transaction);

    expect(Object.fromEntries(calls[0]!.body)).toEqual({
      grant_type: 'authorization_code',
      code: 'abc',
      redirect_uri: REDIRECT_URI,
      code_verifier: transaction.verifier,
      client_id: CLIENT_ID,
      client_secret: SECRET,
    });
    expect(result).toMatchObject({ returnTo: '/inicio', tokens: { accessToken: 'access-1' } });
  });

  it('rechaza un state distinto', async () => {
    const { client, calls } = setup();
    const { transaction } = await client.createAuthorizeUrl();
    const error = await catchError(client.handleCallback(`${REDIRECT_URI}?code=abc&state=otro`, transaction));
    expect(error.code).toBe('invalid_state');
    expect(calls).toHaveLength(0);
  });

  it('rechaza el callback sin transacción guardada', async () => {
    const { client } = setup();
    const error = await catchError(client.handleCallback(`${REDIRECT_URI}?code=abc&state=x`, undefined));
    expect(error.code).toBe('transaction_not_found');
  });

  it('rechaza una transacción vencida', async () => {
    vi.useFakeTimers();
    const { client } = setup({ transactionTtlMs: 1000 });
    const { transaction } = await client.createAuthorizeUrl();
    vi.advanceTimersByTime(2000);
    const error = await catchError(client.handleCallback(`${REDIRECT_URI}?code=abc&state=${transaction.state}`, transaction));
    expect(error.code).toBe('transaction_expired');
  });

  it('exige redirectUri para el flujo authorization code', async () => {
    const { client } = setup({ redirectUri: undefined });
    const error = await catchError(client.createAuthorizeUrl());
    expect(error.code).toBe('config_error');
  });

  it('envía client_secret al renovar tokens', async () => {
    const { client, calls } = setup();
    await client.refreshToken('refresh-1');
    expect(calls[0]!.body.get('client_secret')).toBe(SECRET);
    expect(calls[0]!.body.get('grant_type')).toBe('refresh_token');
  });
});
