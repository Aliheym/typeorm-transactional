import type { TransactionOptions } from './options';
import { runInTransaction, type Work } from './run-in-transaction';

export type AnyMethod = (...args: never[]) => unknown;

export type PromiseFunction = (...args: never[]) => PromiseLike<unknown>;

export type RunCall = <T>(work: Work<T>) => Promise<T>;

export const wrapMethod = <F extends AnyMethod>(method: F, runCall: RunCall): F => {
  const wrapped = function (this: unknown, ...args: unknown[]) {
    return runCall(() => Reflect.apply(method, this, args));
  };
  Object.defineProperty(wrapped, 'name', { value: method.name, configurable: true });

  return wrapped as unknown as F;
};

export const wrapInTransaction = <F extends PromiseFunction>(
  fn: F,
  options: TransactionOptions = {},
): F => wrapMethod(fn, (work) => runInTransaction(work, options));
