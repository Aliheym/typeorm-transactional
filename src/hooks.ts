import { currentScope } from './context';
import { NoScopeError } from './errors';
import type { AfterPhase, Completion } from './hook-collection';
import { innermostHooks } from './scope';

export interface AfterHookOptions {
  background?: boolean;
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

export const afterCommit = (hook: () => unknown, options: AfterHookOptions = {}): void => {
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
