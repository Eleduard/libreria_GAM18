import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toGamAuthError, type GamAuthError } from '../core/errors.js';
import { useGamAuth, type GamRedirectCallbackResult } from './GamAuthContext.js';

export interface GamCallbackProps {
  /** Se llama una sola vez cuando el login terminó (p. ej. para navegar a `result.returnTo`). */
  onSuccess?: (result: GamRedirectCallbackResult) => void;
  onError?: (error: GamAuthError) => void;
  /** Contenido mientras se procesa el callback. */
  loading?: ReactNode;
  /** Contenido ante error. Default: el mensaje del error en un `<p role="alert">`. */
  renderError?: (error: GamAuthError) => ReactNode;
}

/**
 * Página de callback lista para usar en la ruta registrada como Redirect URI.
 *
 * @example
 * <Route path="/oauth/gam/callback" element={
 *   <GamCallback onSuccess={(r) => navigate(r.returnTo ?? '/', { replace: true })} loading={<Spinner />} />
 * } />
 */
export function GamCallback({ onSuccess, onError, loading = null, renderError }: GamCallbackProps) {
  const { handleRedirectCallback } = useGamAuth();
  const [error, setError] = useState<GamAuthError | null>(null);
  const handlers = useRef({ onSuccess, onError });

  useEffect(() => {
    handlers.current = { onSuccess, onError };
  });

  useEffect(() => {
    let active = true;
    handleRedirectCallback().then(
      (result) => {
        if (active) handlers.current.onSuccess?.(result);
      },
      (err: unknown) => {
        if (!active) return;
        const gamError = toGamAuthError(err);
        setError(gamError);
        handlers.current.onError?.(gamError);
      }
    );
    return () => {
      active = false;
    };
  }, [handleRedirectCallback]);

  if (error) {
    return <>{renderError ? renderError(error) : <p role="alert">{error.message}</p>}</>;
  }
  return <>{loading}</>;
}
