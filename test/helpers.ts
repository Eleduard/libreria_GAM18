import { vi } from 'vitest';

export const BASE_URL = 'https://idp.example.com/App';
export const CLIENT_ID = 'client-123';
export const REDIRECT_URI = 'https://app.example.com/oauth/gam/callback';

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: URLSearchParams;
  rawBody: string;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * fetch simulado: registra cada llamada (con el body decodificado) y responde con `handler`.
 */
export function createFetchMock(handler: (call: RecordedCall) => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const fn = vi.fn(async (input: string, init?: RequestInit) => {
    const rawBody = typeof init?.body === 'string' ? init.body : '';
    const call: RecordedCall = {
      url: input,
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: new URLSearchParams(rawBody),
      rawBody,
    };
    calls.push(call);
    return handler(call);
  });
  return { fetch: fn, calls };
}

export const tokenPayload = (overrides: Record<string, unknown> = {}) => ({
  access_token: 'access-1',
  token_type: 'Bearer',
  expires_in: 3600,
  refresh_token: 'refresh-1',
  scope: 'gam_user_data+gam_user_roles',
  user_guid: 'guid-1',
  ...overrides,
});
