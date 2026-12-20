import type { TransactionOptions } from './options';
import { runInTransaction } from './run-in-transaction';

export type AnyMethod = (...args: never[]) => unknown;

export type PromiseFunction = (...args: never[]) => PromiseLike<unknown>;

export const wrapMethod = <F extends AnyMethod>(method: F, options: TransactionOptions): F => {
  const wrapped = function (this: unknown, ...args: unknown[]) {
    return runInTransaction(() => Reflect.apply(method, this, args), options);
  };
  Object.defineProperty(wrapped, 'name', { value: method.name, configurable: true });

  return wrapped as unknown as F;
};

export const wrapInTransaction = <F extends PromiseFunction>(
  fn: F,
  options: TransactionOptions = {},
): F => wrapMethod(fn, options);
