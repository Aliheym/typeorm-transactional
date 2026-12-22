import { isTransactionalError } from '../errors';
import { afterCommit, afterCompletion, afterRollback, errorOf } from '../hooks';
import { holdsHooksForFlush } from '../testing-mode';
import { runInsideCallContext, startedInsideCall } from './context';
import { warnHooksInBackground, warnLateWork } from './deprecations';
import { isLegacy } from './legacy-behaviour';

const registersTooLate = (error: unknown) => {
  const transactionFinished = isTransactionalError(error, 'TRANSACTIONAL_ALREADY_FINISHED');
  const runsInsideHook =
    isTransactionalError(error, 'TRANSACTIONAL_NO_SCOPE') && startedInsideCall();

  return transactionFinished || runsInsideHook;
};

const registerOrDropLate = (register: () => void) => {
  try {
    register();
  } catch (error) {
    const isDropped = isLegacy('allowLateWork') && registersTooLate(error);
    if (!isDropped) throw error;

    warnLateWork();
  }
};

const inLegacyTiming = <Args extends unknown[]>(hook: (...args: Args) => unknown) => {
  const run = (...args: Args) => runInsideCallContext(() => hook(...args));
  if (!isLegacy('backgroundHooks')) return run;

  warnHooksInBackground();

  return (...args: Args) => {
    if (holdsHooksForFlush()) return run(...args);

    setImmediate(() => run(...args));
  };
};

export const runOnTransactionCommit = (hook: () => unknown): void =>
  registerOrDropLate(() => afterCommit(inLegacyTiming(hook)));

export const runOnTransactionRollback = (hook: (error: Error) => unknown): void =>
  registerOrDropLate(() => afterRollback(inLegacyTiming(hook) as (error: unknown) => unknown));

export const runOnTransactionComplete = (hook: (error: Error | undefined) => unknown): void =>
  registerOrDropLate(() => {
    const run = inLegacyTiming(hook);

    afterCompletion((completion) => run(errorOf(completion) as Error | undefined));
  });
