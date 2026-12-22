import { AsyncLocalStorage } from 'node:async_hooks';

export interface TransactionalContext {
  readonly active: boolean;
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  run<T>(callback: () => T): T;
}

interface Store {
  values: Map<string, unknown>;
  parent: Store | undefined;
}

const storage = new AsyncLocalStorage<Store>();

const context: TransactionalContext = {
  get active() {
    return storage.getStore() !== undefined;
  },

  get(key) {
    for (let store = storage.getStore(); store; store = store.parent) {
      if (store.values.has(key)) return store.values.get(key);
    }

    return undefined;
  },

  set(key, value) {
    const store = storage.getStore();
    if (!store) {
      throw new Error(`Cannot set '${key}' outside a transactional call or context.run().`);
    }

    store.values.set(key, value);
  },

  run(callback) {
    return storage.run({ values: new Map(), parent: storage.getStore() }, callback);
  },
};

export const getTransactionalContext = () => context;

const insideCallKey = '@transactional/hook';

export const runInsideCallContext = <T>(callback: () => T) =>
  context.run(() => {
    context.set(insideCallKey, true);

    return callback();
  });

export const startedInsideCall = () => context.get(insideCallKey) === true;
