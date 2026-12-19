import { AsyncLocalStorage } from 'node:async_hooks';

import type { Scope } from './scope';

const storage = new AsyncLocalStorage<Scope | undefined>();

export const currentScope = (): Scope | undefined => storage.getStore();

export const runInScope = <T>(scope: Scope | undefined, fn: () => T): T => storage.run(scope, fn);

export const enterScopeForRestOfCall = (scope: Scope) => storage.enterWith(scope);
