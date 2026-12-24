import { AsyncLocalStorage } from 'node:async_hooks';

import { registerThisCopy } from './loaded-copies';
import type { Scope } from './scope';

registerThisCopy();

const storage = new AsyncLocalStorage<Scope | undefined>();

export const currentScope = (): Scope | undefined => storage.getStore();

export const runInScope = <T>(scope: Scope | undefined, fn: () => T): T => storage.run(scope, fn);
