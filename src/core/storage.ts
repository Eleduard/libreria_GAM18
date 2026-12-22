import type { GamStorage } from './types.js';

export type BrowserStorageKind = 'local' | 'session';

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.document !== 'undefined';
}

function getWebStorage(kind: BrowserStorageKind): Storage | null {
  if (!isBrowser()) return null;
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    // Acceso bloqueado (cookies deshabilitadas, iframes de terceros, etc.)
    return null;
  }
}

/**
 * Adaptador sobre `localStorage` o `sessionStorage`. Si el storage del navegador no está
 * disponible, guarda en memoria para no romper la app.
 */
export class BrowserStorage implements GamStorage {
  private readonly fallback = new MemoryStorage();

  constructor(private readonly kind: BrowserStorageKind = 'session') {}

  getItem(key: string): string | null {
    const storage = getWebStorage(this.kind);
    if (!storage) return this.fallback.getItem(key);
    try {
      return storage.getItem(key);
    } catch {
      return this.fallback.getItem(key);
    }
  }

  setItem(key: string, value: string): void {
    const storage = getWebStorage(this.kind);
    try {
      if (storage) {
        storage.setItem(key, value);
        return;
      }
    } catch {
      // cuota excedida o storage bloqueado → memoria
    }
    this.fallback.setItem(key, value);
  }

  removeItem(key: string): void {
    this.fallback.removeItem(key);
    try {
      getWebStorage(this.kind)?.removeItem(key);
    } catch {
      // ignorar
    }
  }
}

/** Almacenamiento en memoria: Node.js, SSR, tests o sesiones que no deben sobrevivir a una recarga. */
export class MemoryStorage implements GamStorage {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

export type GamStorageOption = 'local' | 'session' | 'memory' | GamStorage;

/** Resuelve una opción de almacenamiento a un adaptador concreto. */
export function resolveStorage(option: GamStorageOption): GamStorage {
  if (typeof option === 'object') return option;
  if (option === 'memory' || !isBrowser()) return new MemoryStorage();
  return new BrowserStorage(option);
}

/** Storage por defecto para transacciones PKCE: `sessionStorage` en el navegador, memoria fuera de él. */
export function getDefaultTransactionStorage(): GamStorage {
  return resolveStorage('session');
}
