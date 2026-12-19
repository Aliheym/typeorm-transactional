import type { NoRollbackFor } from './options';
import type { Transaction } from './transaction';

export interface RollbackOnly {
  cause: unknown;
}

export interface RollbackUnit {
  readonly transaction: Transaction;
  readonly rollbackOnly: RollbackOnly | undefined;
  markRollbackOnly(cause: unknown): void;
}

export const markRollbackOnly = (
  unit: { rollbackOnly: RollbackOnly | undefined },
  cause: unknown,
) => {
  unit.rollbackOnly ??= { cause };
};

export const rollsBackOn = (error: unknown, noRollbackFor: NoRollbackFor | undefined) => {
  if (!noRollbackFor) return true;

  if (typeof noRollbackFor === 'function') return !noRollbackFor(error);

  const isExempt = noRollbackFor.some((errorClass) => error instanceof errorClass);
  return !isExempt;
};
