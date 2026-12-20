import { UnsupportedReturnValueError } from './errors';
import type { TransactionOptions } from './options';
import { type Ending, startInTransaction } from './run-in-transaction';

export type AnyMethod = (...args: never[]) => unknown;

export type PromiseFunction = (...args: never[]) => PromiseLike<unknown>;

const ignore = () => {};

const hasMethod = (value: unknown, name: string) => {
  const isObject = typeof value === 'object' && value !== null;
  if (!isObject) return false;

  return typeof (value as Record<string, unknown>)[name] === 'function';
};

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> => hasMethod(value, 'then');

const isObservableOrReadableStream = (value: unknown) => {
  const isReadableStream = hasMethod(value, 'pipe') && hasMethod(value, 'read');

  return hasMethod(value, 'subscribe') || isReadableStream;
};

const callImmediately = (method: AnyMethod, thisArg: unknown, args: unknown[]): Ending<unknown> => {
  try {
    const value = Reflect.apply(method, thisArg, args);
    if (isObservableOrReadableStream(value)) throw new UnsupportedReturnValueError(method.name);

    return { failed: false, value };
  } catch (error) {
    return { failed: true, error };
  }
};

const callInTransaction = (
  method: AnyMethod,
  thisArg: unknown,
  args: unknown[],
  options: TransactionOptions,
) => {
  let immediate: Ending<unknown> | undefined;

  const outcome = startInTransaction(() => {
    const ending = callImmediately(method, thisArg, args);
    const returnedPromise = !ending.failed && isPromiseLike(ending.value);
    if (returnedPromise) return ending.value;

    immediate = ending;
    return undefined;
  }, options);

  if (!immediate) return outcome;

  outcome.then(ignore, ignore);
  if (immediate.failed) throw immediate.error;

  return immediate.value;
};

export const wrapMethod = <F extends AnyMethod>(method: F, options: TransactionOptions): F => {
  const wrapped = function (this: unknown, ...args: unknown[]) {
    return callInTransaction(method, this, args, options);
  };
  Object.defineProperty(wrapped, 'name', { value: method.name });

  return wrapped as unknown as F;
};

export const wrapInTransaction = <F extends PromiseFunction>(
  fn: F,
  options: TransactionOptions = {},
): F => wrapMethod(fn, options);
