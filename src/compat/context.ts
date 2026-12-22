import { AsyncLocalStorage } from 'node:async_hooks';
import { types } from 'node:util';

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

const newStore = (): Store => ({ values: new Map(), parent: storage.getStore() });

const inheritFrom = (ancestor: Store, store: Store) => {
  for (const [key, value] of ancestor.values) {
    if (!store.values.has(key)) store.values.set(key, value);
  }
};

// Without this, a job that schedules its next run from inside its own call keeps every earlier run in memory.
const detachFromFinishedRuns = (store: Store) => {
  for (let ancestor = store.parent; ancestor; ancestor = ancestor.parent) {
    inheritFrom(ancestor, store);
  }

  store.parent = undefined;
};

const finishOnThrow = <T>(work: () => T, finish: () => void): T => {
  try {
    return work();
  } catch (error) {
    finish();

    throw error;
  }
};

const onceSettled = <T>(result: T, finish: () => void): T => {
  if (types.isPromise(result)) return result.finally(finish) as T;

  finish();

  return result;
};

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
    return storage.run(newStore(), callback);
  },
};

export const getTransactionalContext = () => context;

const insideCallKey = '@transactional/hook';

export const runInsideCallContext = <T>(callback: () => T) => {
  const store = newStore();
  store.values.set(insideCallKey, true);

  const detach = () => detachFromFinishedRuns(store);
  const result = finishOnThrow(() => storage.run(store, callback), detach);

  return onceSettled(result, detach);
};

export const startedInsideCall = () => context.get(insideCallKey) === true;
