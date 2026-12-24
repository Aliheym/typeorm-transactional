import { runInScope } from './context';
import { publishHookError } from './diagnostics';
import { HooksFailedError } from './errors';
import type { Completion, HookCollection, HookErrorHandler } from './hook-collection';
import type { TransactionDefaults } from './options';

export type RunAfterHooks = (completion: Completion) => Promise<void>;

const logHookError: HookErrorHandler = (error) => {
  console.error('typeorm-transactional: a transaction hook failed', error);
};

export const hookErrorHandlerOf = (settings: TransactionDefaults): HookErrorHandler => {
  const handle = settings.onHookError ?? logHookError;

  return (error) => {
    publishHookError({ error });

    try {
      handle(error);
    } catch (handlerError) {
      logHookError(handlerError);
    }
  };
};

const runRejecting = async (
  hooks: HookCollection,
  completion: Completion,
  background: HookErrorHandler,
) => {
  const errors: unknown[] = [];
  const collect = (error: unknown) => {
    publishHookError({ error });
    errors.push(error);
  };

  await hooks.runAfter(completion, { awaited: collect, background });

  if (errors.length > 0) throw new HooksFailedError(errors);
};

interface EndedCall {
  hooks: HookCollection;
  settings: TransactionDefaults;
  failed: boolean;
}

export const afterHooksRunner =
  ({ hooks, settings, failed }: EndedCall): RunAfterHooks =>
  (completion) => {
    const report = hookErrorHandlerOf(settings);
    const isSuccess = !failed && completion.status === 'committed';
    const rejects = settings.rejectOnHookError && isSuccess;

    return runInScope(undefined, () => {
      if (rejects) return runRejecting(hooks, completion, report);

      return hooks.runAfter(completion, { awaited: report, background: report });
    });
  };
