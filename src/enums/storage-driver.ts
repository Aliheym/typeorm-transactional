/**
 * Enumeration that represents storage engines to use with {@link initializeTransactionalContext}
 */
export enum StorageDriver {
  /**
   * Uses AsyncLocalStorage (Node.js >= 16 required)
   */
  AUTO = 'AUTO',

  /**
   * Uses AsyncLocalStorage (Node.js >= 16 required)
   */
  ASYNC_LOCAL_STORAGE = 'ASYNC_LOCAL_STORAGE',
}
