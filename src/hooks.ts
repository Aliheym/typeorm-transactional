import { hookErrorHandlerOf } from './after-hooks';
import { currentScope } from './context';
import { NoScopeError } from './errors';
import type { AfterPhase, Completion } from './hook-collection';
import { innermostHooks } from './scope';
import { settingsForCall } from './transaction';

export interface AfterHookOptions {
  background?: boolean;
}

export interface AfterCommitOptions extends AfterHookOptions {
  /** Outside any transactional call, runs the hook at once instead of throwing. */
  withoutTransaction?: 'run';
}

const hooksOfCurrentScope = () => {
  const hooks = innermostHooks(currentScope());
  if (!hooks) throw new NoScopeError();

  return hooks;
};

const addAfterHook = (
  phase: AfterPhase,
  run: (completion: Completion) => unknown,
  { background = false }: AfterHookOptions,
) => {
  hooksOfCurrentScope().addAfter({ phase, run, background });
};

export const beforeCommit = (hook: () => unknown): void => {
  hooksOfCurrentScope().addBeforeCommit(hook);
};

export const errorOf = (completion: Completion) => {
  if (completion.status === 'rolledBack') return completion.error;

  return undefined;
};

const runNow = async (hook: () => unknown) => {
  try {
    await hook();
  } catch (error) {
    const reportError = hookErrorHandlerOf(settingsForCall({}, undefined));
    reportError(error);
  }
};

export const afterCommit = (hook: () => unknown, options: AfterCommitOptions = {}): void => {
  const mayRunNow = options.withoutTransaction === 'run';
  if (mayRunNow && !innermostHooks(currentScope())) {
    void runNow(hook);
    return;
  }

  addAfterHook('commit', () => hook(), options);
};

export const afterRollback = (
  hook: (error: unknown) => unknown,
  options: AfterHookOptions = {},
): void => {
  addAfterHook('rollback', (completion) => hook(errorOf(completion)), options);
};

export const afterCompletion = (
  hook: (completion: Completion) => unknown,
  options: AfterHookOptions = {},
): void => {
  addAfterHook('completion', hook, options);
};
