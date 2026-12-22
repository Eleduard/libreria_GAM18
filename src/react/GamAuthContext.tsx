import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { GamAuthClient } from '../core/GamAuthClient.js';
import { GamAuthError, toGamAuthError } from '../core/errors.js';
import { resolveStorage, type GamStorageOption } from '../core/storage.js';
import type { GamAuthorizeOptions, GamConfig, GamTokenSet, GamUserInfo } from '../core/types.js';

export type GamLoginOptions = GamAuthorizeOptions;

export interface GamLogoutOptions {
  /** Además de la sesión local, cierra la sesión SSO de GAM (redirige a `/oauth/gam/signout`). */
  federated?: boolean;
  /** URL a la que GAM vuelve tras el logout federado. Default: el origin de la app. */
  returnTo?: string;
}

export interface GamRedirectCallbackResult {
  tokens: GamTokenSet;
  /** `null` si `fetchUserInfo` es false o si /userinfo falló. */
  user: GamUserInfo | null;
  returnTo?: string;
}

export interface GamAuthContextValue {
  client: GamAuthClient;
  /** true mientras se restaura la sesión guardada o se procesa un callback. */
  isLoading: boolean;
  /** true mientras se renueva el access token (no bloquea la UI). */
  isRefreshing: boolean;
  /** Hay sesión utilizable: access token vigente, o vencido pero renovable con refresh token. */
  isAuthenticated: boolean;
  user: GamUserInfo | null;
  tokens: GamTokenSet | null;
  error: GamAuthError | null;
  /** Redirige al login de GAM (Authorization Code + PKCE). */
  loginWithRedirect: (options?: GamLoginOptions) => Promise<void>;
  /** Procesa la URL de retorno de GAM. Idempotente: seguro con React StrictMode. */
  handleRedirectCallback: (url?: string) => Promise<GamRedirectCallbackResult>;
  /** Devuelve un access token vigente, renovándolo si está por vencer. `null` si no hay sesión. */
  getAccessToken: () => Promise<string | null>;
  /** Fuerza la renovación con el refresh token. */
  refreshSession: () => Promise<boolean>;
  logout: (options?: GamLogoutOptions) => Promise<void>;
  clearError: () => void;
}

export interface GamAuthProviderProps {
  children?: ReactNode;
  /** Cliente creado a nivel de módulo (recomendado). */
  client?: GamAuthClient;
  /** Alternativa a `client`: se usa una sola vez para crear el cliente. */
  config?: GamConfig;
  /** Dónde guardar la sesión (tokens + usuario). Default: `'local'` (localStorage). */
  tokenStorage?: GamStorageOption;
  /** Consultar /userinfo tras el login. Default: true. */
  fetchUserInfo?: boolean;
  /** Margen para renovar el token antes de que venza. Default: 60 segundos. */
  refreshLeewaySeconds?: number;
}

interface StoredSession {
  version: 1;
  tokens: GamTokenSet;
  user: GamUserInfo | null;
}

const MAX_TIMEOUT_MS = 2_147_000_000;
const MIN_REFRESH_DELAY_MS = 10_000;

function parseSession(raw: string | null | undefined): StoredSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredSession> | null;
    if (!parsed || parsed.version !== 1 || typeof parsed.tokens?.accessToken !== 'string') return null;
    return { version: 1, tokens: parsed.tokens, user: parsed.user ?? null };
  } catch {
    return null;
  }
}

const GamAuthContext = createContext<GamAuthContextValue | null>(null);

export function GamAuthProvider({
  children,
  client: providedClient,
  config,
  tokenStorage = 'local',
  fetchUserInfo = true,
  refreshLeewaySeconds = 60,
}: GamAuthProviderProps) {
  const [client] = useState<GamAuthClient>(() => {
    if (providedClient) return providedClient;
    if (!config) throw new GamAuthError('config_error', 'GamAuthProvider requiere la prop "client" o "config".');
    return new GamAuthClient(config);
  });
  const [store] = useState(() => resolveStorage(tokenStorage));
  const sessionKey = `${client.storageKeyPrefix}:session`;
  const leewayMs = Math.max(0, refreshLeewaySeconds) * 1000;

  const [session, setSession] = useState<StoredSession | null>(null);
  const sessionRef = useRef<StoredSession | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [pendingCallbacks, setPendingCallbacks] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<GamAuthError | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const refreshPromise = useRef<Promise<boolean> | null>(null);
  const callbackPromises = useRef(new Map<string, Promise<GamRedirectCallbackResult>>());

  const applySession = useCallback(
    async (next: StoredSession | null) => {
      sessionRef.current = next;
      setSession(next);
      setNow(Date.now());
      try {
        if (next) await store.setItem(sessionKey, JSON.stringify(next));
        else await store.removeItem(sessionKey);
      } catch {
        // Si el storage falla la sesión sigue en memoria.
      }
    },
    [store, sessionKey]
  );

  // Restaurar la sesión guardada.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const restored = parseSession(await store.getItem(sessionKey));
        if (active && restored && !sessionRef.current) {
          sessionRef.current = restored;
          setSession(restored);
          setNow(Date.now());
        }
      } catch {
        // storage ilegible: se empieza sin sesión
      } finally {
        if (active) setIsInitializing(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [store, sessionKey]);

  // Sincronizar login/logout entre pestañas (solo localStorage emite el evento "storage").
  useEffect(() => {
    if (tokenStorage !== 'local' || typeof window === 'undefined') return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== sessionKey && event.key !== null) return;
      const next = event.key === null ? null : parseSession(event.newValue);
      sessionRef.current = next;
      setSession(next);
      setNow(Date.now());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [tokenStorage, sessionKey]);

  const refreshSession = useCallback((): Promise<boolean> => {
    if (refreshPromise.current) return refreshPromise.current;
    const current = sessionRef.current;
    const refreshToken = current?.tokens.refreshToken;
    if (!current || !refreshToken) return Promise.resolve(false);

    const promise = (async () => {
      setIsRefreshing(true);
      try {
        const tokens = await client.refreshToken(refreshToken);
        if (sessionRef.current !== current) return false; // hubo logout u otro login mientras tanto
        await applySession({ ...current, tokens });
        return true;
      } catch (err) {
        const gamError = toGamAuthError(err);
        const rejected =
          gamError.code === 'idp_error' ||
          (gamError.code === 'http_error' && (gamError.status === 400 || gamError.status === 401));
        if (rejected && sessionRef.current === current) await applySession(null);
        setError(gamError);
        return false;
      } finally {
        setIsRefreshing(false);
        refreshPromise.current = null;
      }
    })();
    refreshPromise.current = promise;
    return promise;
  }, [client, applySession]);

  // Renovación proactiva antes del vencimiento (o marcar como vencida si no hay refresh token).
  useEffect(() => {
    const expiresAt = session?.tokens.expiresAt;
    if (!session || expiresAt === undefined) return;
    const canRefresh = Boolean(session.tokens.refreshToken);
    const target = canRefresh ? expiresAt - leewayMs : expiresAt;
    const delay = Math.min(Math.max(target - Date.now(), canRefresh ? MIN_REFRESH_DELAY_MS : 0), MAX_TIMEOUT_MS);
    const id = setTimeout(() => {
      if (canRefresh) void refreshSession();
      else setNow(Date.now());
    }, delay);
    return () => clearTimeout(id);
  }, [session, leewayMs, refreshSession]);

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    const current = sessionRef.current;
    if (!current) return null;
    const { accessToken, expiresAt, refreshToken } = current.tokens;
    if (expiresAt === undefined || expiresAt - Date.now() > leewayMs) return accessToken;
    if (refreshToken) {
      const ok = await refreshSession();
      return ok ? (sessionRef.current?.tokens.accessToken ?? null) : null;
    }
    return expiresAt > Date.now() ? accessToken : null;
  }, [leewayMs, refreshSession]);

  const loginWithRedirect = useCallback(
    async (options: GamLoginOptions = {}) => {
      setError(null);
      try {
        const { url } = await client.createAuthorizeUrl(options);
        window.location.assign(url);
      } catch (err) {
        const gamError = toGamAuthError(err, 'config_error');
        setError(gamError);
        throw gamError;
      }
    },
    [client]
  );

  const handleRedirectCallback = useCallback(
    (url?: string): Promise<GamRedirectCallbackResult> => {
      const href = url ?? (typeof window !== 'undefined' ? window.location.href : '');
      const cached = callbackPromises.current.get(href);
      if (cached) return cached;

      const promise = (async () => {
        setPendingCallbacks((count) => count + 1);
        setError(null);
        try {
          const { tokens, returnTo } = await client.handleCallback(href || undefined);
          let user: GamUserInfo | null = null;
          if (fetchUserInfo) {
            try {
              user = await client.getUserInfo(tokens.accessToken);
            } catch {
              user = null; // el login es válido aunque /userinfo falle
            }
          }
          await applySession({ version: 1, tokens, user });
          return { tokens, user, ...(returnTo !== undefined ? { returnTo } : {}) };
        } catch (err) {
          const gamError = toGamAuthError(err);
          setError(gamError);
          throw gamError;
        } finally {
          setPendingCallbacks((count) => count - 1);
        }
      })();
      callbackPromises.current.set(href, promise);
      return promise;
    },
    [client, fetchUserInfo, applySession]
  );

  const logout = useCallback(
    async ({ federated = false, returnTo }: GamLogoutOptions = {}) => {
      const accessToken = sessionRef.current?.tokens.accessToken;
      await applySession(null);
      setError(null);
      await client.clearTransactions();
      if (federated && typeof window !== 'undefined') {
        window.location.assign(
          client.buildLogoutUrl({ postLogoutRedirectUri: returnTo ?? window.location.origin, accessToken })
        );
      }
    },
    [client, applySession]
  );

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<GamAuthContextValue>(() => {
    const tokens = session?.tokens ?? null;
    const expired = tokens?.expiresAt !== undefined && tokens.expiresAt <= now;
    return {
      client,
      isLoading: isInitializing || pendingCallbacks > 0,
      isRefreshing,
      isAuthenticated: Boolean(tokens) && (!expired || Boolean(tokens?.refreshToken)),
      user: session?.user ?? null,
      tokens,
      error,
      loginWithRedirect,
      handleRedirectCallback,
      getAccessToken,
      refreshSession,
      logout,
      clearError,
    };
  }, [
    client,
    session,
    now,
    isInitializing,
    pendingCallbacks,
    isRefreshing,
    error,
    loginWithRedirect,
    handleRedirectCallback,
    getAccessToken,
    refreshSession,
    logout,
    clearError,
  ]);

  return <GamAuthContext.Provider value={value}>{children}</GamAuthContext.Provider>;
}

export function useGamAuth(): GamAuthContextValue {
  const context = useContext(GamAuthContext);
  if (!context) {
    throw new Error('useGamAuth debe usarse dentro de <GamAuthProvider>.');
  }
  return context;
}
