import type { TransactionOptions } from './options';
import { runNamed, type Work } from './run-in-transaction';

export type AnyMethod = (...args: never[]) => unknown;

export type PromiseFunction = (...args: never[]) => PromiseLike<unknown>;

export type RunCall = <T>(work: Work<T>, callName: string) => Promise<T>;

const ownerNameOf = (self: unknown) => {
  const owner = typeof self === 'function' ? self : (self as object | undefined)?.constructor;

  return owner === Object ? undefined : owner?.name;
};

const callNameOf = (self: unknown, method: AnyMethod) => {
  const ownerName = ownerNameOf(self);

  return ownerName ? `${ownerName}.${method.name}` : method.name;
};

export const wrapMethod = <F extends AnyMethod>(method: F, runCall: RunCall): F => {
  const wrapped = function (this: unknown, ...args: unknown[]) {
    return runCall(() => Reflect.apply(method, this, args), callNameOf(this, method));
  };
  Object.defineProperty(wrapped, 'name', { value: method.name, configurable: true });

  return wrapped as unknown as F;
};

export const wrapInTransaction = <F extends PromiseFunction>(
  fn: F,
  options: TransactionOptions = {},
): F => wrapMethod(fn, (work, callName) => runNamed(work, options, callName));
