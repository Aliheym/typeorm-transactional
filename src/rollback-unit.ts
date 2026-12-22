import type { HookCollection } from './hook-collection';
import type { NoRollbackFor } from './options';
import type { Transaction } from './transaction';

export interface RollbackOnly {
  cause: unknown;
  failedCall?: string;
  requestedByOwner?: boolean;
}

export interface RollbackUnit {
  readonly transaction: Transaction;
  readonly hooks: HookCollection;
  readonly rollbackOnly: RollbackOnly | undefined;
  readonly isFinished: boolean;
  markRollbackOnly(cause: unknown, failedCall?: string): void;
  requestRollback(): void;
}

export const requestRollback = (unit: { rollbackOnly: RollbackOnly | undefined }) => {
  unit.rollbackOnly = { cause: undefined, requestedByOwner: true };
};

export const markRollbackOnly = (
  unit: { rollbackOnly: RollbackOnly | undefined },
  cause: unknown,
  failedCall?: string,
) => {
  unit.rollbackOnly ??= { cause, failedCall };
};

const isExemptBy = (noRollbackFor: NoRollbackFor, error: unknown) => {
  if (typeof noRollbackFor === 'function') return noRollbackFor(error);

  return noRollbackFor.some((errorClass) => error instanceof errorClass);
};

export const rollsBackOn = (error: unknown, noRollbackFor: NoRollbackFor | undefined) => {
  if (!noRollbackFor) return true;

  try {
    return !isExemptBy(noRollbackFor, error);
  } catch {
    return true;
  }
};
