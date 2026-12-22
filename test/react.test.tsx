// @vitest-environment jsdom
import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GamAuthClient } from '../src/core/GamAuthClient.js';
import { GamAuthProvider, useGamAuth, type GamAuthContextValue } from '../src/react/GamAuthContext.js';
import { GamCallback } from '../src/react/GamCallback.js';
import { BASE_URL, CLIENT_ID, createFetchMock, jsonResponse, tokenPayload, type RecordedCall } from './helpers.js';

const REDIRECT = `${window.location.origin}/oauth/gam/callback`;

function defaultHandler(call: RecordedCall): Response {
  if (call.url.endsWith('/userinfo')) return jsonResponse({ username: 'jperez', email: 'j@x.com' });
  if (call.body.get('grant_type') === 'refresh_token') {
    return jsonResponse({ access_token: 'access-2', expires_in: 3600, refresh_token: 'refresh-2' });
  }
  return jsonResponse(tokenPayload());
}

function setup(handler: (call: RecordedCall) => Response | Promise<Response> = defaultHandler) {
  const mock = createFetchMock(handler);
  const client = new GamAuthClient({ baseUrl: BASE_URL, clientId: CLIENT_ID, redirectUri: REDIRECT, fetch: mock.fetch });
  return { client, ...mock };
}

const probe: { current: GamAuthContextValue | null } = { current: null };

function Probe() {
  const auth = useGamAuth();
  probe.current = auth;
  return (
    <div>
      <span data-testid="status">
        {auth.isLoading ? 'loading' : auth.isAuthenticated ? `auth:${auth.user?.username ?? '-'}` : 'anon'}
      </span>
      <span data-testid="error">{auth.error?.code ?? ''}</span>
    </div>
  );
}

function renderWithProvider(client: GamAuthClient, children: ReactNode = <Probe />) {
  return render(
    <StrictMode>
      <GamAuthProvider client={client}>{children}</GamAuthProvider>
    </StrictMode>
  );
}

function storeSession(tokens: Record<string, unknown>, user: Record<string, unknown> | null = { username: 'guardado' }) {
  window.localStorage.setItem('gam:session', JSON.stringify({ version: 1, tokens: { raw: {}, ...tokens }, user }));
}

beforeEach(() => {
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  cleanup();
  probe.current = null;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('GamAuthProvider', () => {
  it('procesa el callback una sola vez bajo StrictMode y persiste la sesión', async () => {
    const { client, calls } = setup();
    const { state } = await client.createAuthorizeUrl({ returnTo: '/panel' });
    window.history.replaceState({}, '', `/oauth/gam/callback?code=abc&state=${state}`);
    const onSuccess = vi.fn();

    renderWithProvider(
      client,
      <>
        <GamCallback onSuccess={onSuccess} loading={<span>procesando</span>} />
        <Probe />
      </>
    );

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onSuccess.mock.calls[0]![0]).toMatchObject({ returnTo: '/panel', user: { username: 'jperez' } });
    expect(calls.filter((c) => c.url.endsWith('/access_token'))).toHaveLength(1);
    expect(calls.filter((c) => c.url.endsWith('/userinfo'))).toHaveLength(1);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('auth:jperez'));

    const stored = JSON.parse(window.localStorage.getItem('gam:session')!);
    expect(stored.tokens.accessToken).toBe('access-1');
    expect(stored.user.username).toBe('jperez');
    expect(window.sessionStorage.getItem('gam:tx')).toBeNull();
  });

  it('muestra el error si el state no coincide', async () => {
    const { client, calls } = setup();
    await client.createAuthorizeUrl();
    window.history.replaceState({}, '', '/oauth/gam/callback?code=abc&state=falso');
    const onError = vi.fn();

    renderWithProvider(client, <GamCallback onError={onError} />);

    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0].code).toBe('invalid_state');
    expect(screen.getByRole('alert').textContent).toContain('CSRF');
    expect(calls).toHaveLength(0);
  });

  it('restaura una sesión guardada', async () => {
    storeSession({ accessToken: 'guardado', expiresAt: Date.now() + 3600_000 });
    const { client } = setup();
    renderWithProvider(client);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('auth:guardado'));
  });

  it('considera no autenticada una sesión vencida sin refresh token', async () => {
    storeSession({ accessToken: 'viejo', expiresAt: Date.now() - 1000 });
    const { client } = setup();
    renderWithProvider(client);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('anon'));
    await expect(probe.current!.getAccessToken()).resolves.toBeNull();
  });

  it('getAccessToken renueva el token si está por vencer (una sola vez aunque se llame en paralelo)', async () => {
    storeSession({ accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: Date.now() + 5_000 });
    const { client, calls } = setup();
    renderWithProvider(client);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('auth:guardado'));

    let tokens: Array<string | null> = [];
    await act(async () => {
      tokens = await Promise.all([probe.current!.getAccessToken(), probe.current!.getAccessToken()]);
    });

    expect(tokens).toEqual(['access-2', 'access-2']);
    expect(calls.filter((c) => c.body.get('grant_type') === 'refresh_token')).toHaveLength(1);
    const stored = JSON.parse(window.localStorage.getItem('gam:session')!);
    expect(stored.tokens).toMatchObject({ accessToken: 'access-2', refreshToken: 'refresh-2' });
    expect(stored.user.username).toBe('guardado');
  });

  it('cierra la sesión si GAM rechaza el refresh token', async () => {
    storeSession({ accessToken: 'access-1', refreshToken: 'revocado', expiresAt: Date.now() + 5_000 });
    const { client } = setup(() => jsonResponse({ error: 'invalid_grant' }, 400));
    renderWithProvider(client);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('auth:guardado'));

    await act(async () => {
      await expect(probe.current!.getAccessToken()).resolves.toBeNull();
    });

    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('anon'));
    expect(screen.getByTestId('error').textContent).toBe('idp_error');
    expect(window.localStorage.getItem('gam:session')).toBeNull();
  });

  it('logout limpia estado, sesión guardada y transacciones', async () => {
    storeSession({ accessToken: 'guardado', expiresAt: Date.now() + 3600_000 });
    const { client } = setup();
    await client.createAuthorizeUrl();
    renderWithProvider(client);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('auth:guardado'));

    await act(async () => {
      await probe.current!.logout();
    });

    expect(screen.getByTestId('status').textContent).toBe('anon');
    expect(window.localStorage.getItem('gam:session')).toBeNull();
    expect(window.sessionStorage.getItem('gam:tx')).toBeNull();
  });

  it('sincroniza el logout hecho en otra pestaña', async () => {
    storeSession({ accessToken: 'guardado', expiresAt: Date.now() + 3600_000 });
    const { client } = setup();
    renderWithProvider(client);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('auth:guardado'));

    act(() => {
      window.localStorage.removeItem('gam:session');
      window.dispatchEvent(new StorageEvent('storage', { key: 'gam:session', newValue: null }));
    });

    expect(screen.getByTestId('status').textContent).toBe('anon');
  });

  it('crea el cliente una sola vez cuando recibe config inline', async () => {
    const { fetch } = setup();
    const config = () => ({ baseUrl: BASE_URL, clientId: CLIENT_ID, redirectUri: REDIRECT, fetch });
    const { rerender } = render(
      <GamAuthProvider config={config()}>
        <Probe />
      </GamAuthProvider>
    );
    const first = probe.current!.client;
    rerender(
      <GamAuthProvider config={config()}>
        <Probe />
      </GamAuthProvider>
    );
    expect(probe.current!.client).toBe(first);
  });

  it('useGamAuth fuera del Provider lanza un error claro', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/GamAuthProvider/);
  });
});
