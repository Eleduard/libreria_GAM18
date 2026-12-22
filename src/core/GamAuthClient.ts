import { GamClientBase, isBrowserEnvironment, readCallbackParams } from './base.js';
import { GamAuthError } from './errors.js';
import { getDefaultTransactionStorage } from './storage.js';
import type { GamAuthorizeOptions, GamCallbackResult, GamConfig, GamStorage, GamTransaction } from './types.js';

type TransactionMap = Record<string, GamTransaction>;

function isTransaction(value: unknown): value is GamTransaction {
  if (typeof value !== 'object' || value === null) return false;
  const tx = value as Record<string, unknown>;
  return (
    typeof tx.state === 'string' &&
    typeof tx.verifier === 'string' &&
    typeof tx.clientId === 'string' &&
    typeof tx.redirectUri === 'string' &&
    typeof tx.createdAt === 'number'
  );
}

/**
 * Cliente público de GAM para navegadores (SPA): Authorization Code + PKCE, sin client secret.
 *
 * Creá una sola instancia por aplicación (a nivel de módulo) y compartila.
 */
export class GamAuthClient extends GamClientBase {
  readonly redirectUri: string;
  readonly storageKeyPrefix: string;
  private readonly transactionStorage: GamStorage;
  /** Callbacks en curso o resueltos, por `code` (un code solo puede canjearse una vez). */
  private readonly callbacks = new Map<string, Promise<GamCallbackResult>>();

  constructor(config: GamConfig) {
    if (config?.clientSecret && isBrowserEnvironment() && !config.dangerouslyAllowBrowserSecret) {
      throw new GamAuthError(
        'config_error',
        'No configures "clientSecret" en el navegador: cualquier usuario puede leerlo. ' +
          'Las SPA usan PKCE sin secret; para flujos con secret usá GamServerClient (@eleduard/gam-auth/server) en tu backend.'
      );
    }
    super(config, config?.clientSecret);

    if (typeof config.redirectUri !== 'string' || config.redirectUri.trim() === '') {
      throw new GamAuthError('config_error', 'Falta "redirectUri": la Callback URL registrada en la aplicación de GAM.');
    }
    this.redirectUri = config.redirectUri.trim();
    this.storageKeyPrefix = config.storageKeyPrefix?.trim() || 'gam';
    this.transactionStorage = config.transactionStorage ?? getDefaultTransactionStorage();
  }

  private get transactionKey(): string {
    return `${this.storageKeyPrefix}:tx`;
  }

  /**
   * Prepara el login: genera y guarda la transacción PKCE y devuelve la URL de GAM a la que redirigir.
   */
  async createAuthorizeUrl(options: GamAuthorizeOptions = {}): Promise<{ url: string; state: string }> {
    const { url, transaction } = await this.prepareAuthorization(options, this.redirectUri);
    const transactions = await this.readTransactions();
    transactions[transaction.state] = transaction;
    await this.writeTransactions(transactions);
    return { url, state: transaction.state };
  }

  /**
   * Procesa la URL de retorno de GAM: valida `state` y vigencia, canjea el código y devuelve los tokens.
   * La transacción PKCE se elimina siempre, haya éxito o error.
   * Es idempotente por `code`: llamadas repetidas (p. ej. React StrictMode) comparten el mismo resultado.
   */
  handleCallback(callbackUrl?: string | URL): Promise<GamCallbackResult> {
    const href = callbackUrl !== undefined ? String(callbackUrl) : isBrowserEnvironment() ? window.location.href : undefined;
    if (!href) {
      return Promise.reject(new GamAuthError('config_error', 'handleCallback requiere la URL de retorno fuera del navegador.'));
    }

    const params = readCallbackParams(href);
    if (params.code) {
      const existing = this.callbacks.get(params.code);
      if (existing) return existing;
    }

    const promise = (async (): Promise<GamCallbackResult> => {
      const { transaction, hadAnyTransaction } = params.state
        ? await this.takeTransaction(params.state)
        : { transaction: null, hadAnyTransaction: false };

      const validated = this.validateCallback(params, transaction, { hadAnyTransaction });
      const tokens = await this.exchangeCode({
        code: validated.code,
        codeVerifier: validated.transaction.verifier,
        redirectUri: validated.transaction.redirectUri,
      });
      return { tokens, ...(validated.transaction.returnTo !== undefined ? { returnTo: validated.transaction.returnTo } : {}) };
    })();

    if (params.code) this.callbacks.set(params.code, promise);
    return promise;
  }

  /** Elimina todas las transacciones PKCE pendientes. */
  async clearTransactions(): Promise<void> {
    await this.transactionStorage.removeItem(this.transactionKey);
  }

  /** Obtiene y elimina la transacción de `state`, descartando también las vencidas. */
  private async takeTransaction(state: string): Promise<{ transaction: GamTransaction | null; hadAnyTransaction: boolean }> {
    const transactions = await this.readTransactions();
    const hadAnyTransaction = Object.keys(transactions).length > 0;
    const transaction = Object.prototype.hasOwnProperty.call(transactions, state) ? transactions[state] ?? null : null;
    delete transactions[state];
    await this.writeTransactions(transactions);
    return { transaction, hadAnyTransaction };
  }

  private async readTransactions(): Promise<TransactionMap> {
    const raw = await this.transactionStorage.getItem(this.transactionKey);
    if (!raw) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) return {};
      const result: TransactionMap = {};
      for (const [state, tx] of Object.entries(parsed)) {
        if (isTransaction(tx) && tx.state === state) result[state] = tx;
      }
      return result;
    } catch {
      return {};
    }
  }

  private async writeTransactions(transactions: TransactionMap): Promise<void> {
    const now = Date.now();
    // Las transacciones vencidas se conservan un TTL extra para poder informar "expirado" en vez de "CSRF".
    const alive = Object.fromEntries(
      Object.entries(transactions).filter(([, tx]) => now - tx.createdAt <= this.transactionTtlMs * 2)
    );
    if (Object.keys(alive).length === 0) {
      await this.transactionStorage.removeItem(this.transactionKey);
    } else {
      await this.transactionStorage.setItem(this.transactionKey, JSON.stringify(alive));
    }
  }
}
