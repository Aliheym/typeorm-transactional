import { AsyncLocalStorage } from 'async_hooks';

import { StorageKey, StorageValue, StorageDriver } from '../interface';

// Each run gets its own Store that reads through to the Store it was started in,
// matching cls-hooked's Object.create(parentContext): a child sees its parent's
// values live, and its own writes never reach the parent or a sibling run.
class Store {
  private readonly values = new Map<StorageKey, StorageValue>();

  constructor(private readonly parent?: Store) {}

  public get<T>(key: StorageKey): T | undefined {
    if (this.values.has(key)) {
      return this.values.get(key) as T;
    }

    // A loop, not recursion: a run started from inside another run nests under
    // it, so a job that reschedules itself builds an unbounded chain.
    for (let store = this.parent; store; store = store.parent) {
      if (store.values.has(key)) {
        return store.values.get(key) as T;
      }
    }

    return undefined;
  }

  public set(key: StorageKey, value: StorageValue): void {
    this.values.set(key, value);
  }
}

export class AsyncLocalStorageDriver implements StorageDriver {
  private context: AsyncLocalStorage<Store>;

  constructor() {
    this.context = new AsyncLocalStorage();
  }

  get active() {
    return this.context.getStore() !== undefined;
  }

  public get<T>(key: StorageKey): T {
    return this.context.getStore()?.get<T>(key) as T;
  }

  public set(key: StorageKey, value: StorageValue): void {
    const store = this.context.getStore();

    if (!store) {
      throw new Error('No context available. ns.run() or ns.bind() must be called first.');
    }

    store.set(key, value);
  }

  public run<T>(cb: () => Promise<T>): Promise<T> {
    return this.context.run(new Store(this.context.getStore()), cb);
  }
}
