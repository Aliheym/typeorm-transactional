import { InvalidOptionError } from './errors';
import { IsolationLevel, Propagation, type TransactionOptions } from './options';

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

export const assertValidOptions = (options: TransactionOptions) => {
  assertOneOf('propagation', Propagation, 'Propagation', options.propagation);
  assertOneOf('isolationLevel', IsolationLevel, 'IsolationLevel', options.isolationLevel);
};
