import { enterTestingMode, flushHeldHooks, leaveTestingMode } from '../testing-mode';

export interface TransactionalTestingOptions {
  hooks?: 'manual';
}

export interface TransactionalTesting {
  flushCommitHooks(): Promise<void>;
  flushRollbackHooks(error?: unknown): Promise<void>;
}

export const enableTransactionalTesting = (
  options: TransactionalTestingOptions = {},
): TransactionalTesting => {
  enterTestingMode(options.hooks === 'manual');

  return {
    flushCommitHooks: () => flushHeldHooks({ status: 'committed' }),
    flushRollbackHooks: (error?: unknown) => flushHeldHooks({ status: 'rolledBack', error }),
  };
};

export const disableTransactionalTesting = (): void => {
  leaveTestingMode();
};
