import type { TransactionOptions } from './options';
import { runNamed } from './run-in-transaction';

export type AnyMethod = (...args: never[]) => unknown;

export type PromiseFunction = (...args: never[]) => PromiseLike<unknown>;

const ownerNameOf = (self: unknown) => {
  const owner = typeof self === 'function' ? self : (self as object | undefined)?.constructor;

  return owner === Object ? undefined : owner?.name;
};

const callNameOf = (self: unknown, method: AnyMethod) => {
  const ownerName = ownerNameOf(self);

  return ownerName ? `${ownerName}.${method.name}` : method.name;
};

export const wrapMethod = <F extends AnyMethod>(method: F, options: TransactionOptions): F => {
  const wrapped = function (this: unknown, ...args: unknown[]) {
    return runNamed(() => Reflect.apply(method, this, args), options, callNameOf(this, method));
  };
  Object.defineProperty(wrapped, 'name', { value: method.name, configurable: true });

  return wrapped as unknown as F;
};

export const wrapInTransaction = <F extends PromiseFunction>(
  fn: F,
  options: TransactionOptions = {},
): F => wrapMethod(fn, options);
