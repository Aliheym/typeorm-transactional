import { InvalidOptionError } from './errors';
import {
  IsolationLevel,
  Propagation,
  type TransactionDefaults,
  type TransactionOptions,
} from './options';
import { retryOptionsOf } from './retry';

const constantNameOf = (legacyValue: string) =>
  legacyValue
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');

const quotedList = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

const fixFor = (value: string, constants: Record<string, string>, constantsName: string) => {
  const constantName = constantNameOf(value);
  const renamed = constants[constantName];
  if (!renamed) return `Use one of ${quotedList(Object.values(constants))}.`;

  return `Since 1.0 it is spelled '${renamed}' (${constantsName}.${constantName}); 0.x spellings are accepted only by typeorm-transactional/compat.`;
};

const assertOneOf = (
  option: string,
  constants: Record<string, string>,
  constantsName: string,
  value: unknown,
) => {
  const isUnset = value === undefined || value === null;
  if (isUnset) return;

  const isKnown = Object.values<unknown>(constants).includes(value);
  if (isKnown) return;

  const spelling = String(value);
  throw new InvalidOptionError(option, spelling, fixFor(spelling, constants, constantsName));
};

const isAttemptCount = (value: unknown) => Number.isInteger(value) && Number(value) >= 1;

const isDelay = (value: unknown) => {
  const isMilliseconds = Number.isFinite(value) && Number(value) >= 0;

  return value === undefined || typeof value === 'function' || isMilliseconds;
};

const isErrorCheck = (value: unknown) => value === undefined || typeof value === 'function';

const assertOption = (isValid: boolean, option: string, value: unknown, fix: string) => {
  if (!isValid) throw new InvalidOptionError(option, String(value), fix);
};

const assertValidRetry = (options: TransactionDefaults) => {
  const retry = retryOptionsOf(options);
  if (!retry) return;

  const { attempts, delay, on } = retry;

  assertOption(
    isAttemptCount(attempts),
    'retry',
    attempts,
    'Pass how many times the call may run in total, as a whole number: retry: 3 or retry: { attempts: 3 }. Use 1 to turn retrying off.',
  );
  assertOption(
    isDelay(delay),
    'retry.delay',
    delay,
    'Pass a number of milliseconds, or a function that returns one.',
  );
  assertOption(
    isErrorCheck(on),
    'retry.on',
    on,
    'Pass a function that takes the error and returns whether to retry.',
  );
};

export const assertValidOptions = (options: TransactionOptions) => {
  assertOneOf('propagation', Propagation, 'Propagation', options.propagation);
  assertOneOf('isolationLevel', IsolationLevel, 'IsolationLevel', options.isolationLevel);
  assertValidRetry(options);
};
