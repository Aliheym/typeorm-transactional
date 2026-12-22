import { runInScope } from './context';
import type { Completion, HookCollection, HookErrorHandler } from './hook-collection';

interface HeldHooks {
  hooks: HookCollection;
  onError: HookErrorHandler;
}

interface TestingMode {
  holdsHooks: boolean;
  held: HeldHooks[];
}

let testingMode: TestingMode | undefined;

export const enterTestingMode = (holdsHooks: boolean) => {
  testingMode = { holdsHooks, held: [] };
};

export const leaveTestingMode = () => {
  testingMode = undefined;
};

export const isTestingMode = () => testingMode !== undefined;

export const holdsHooksForFlush = () => testingMode?.holdsHooks ?? false;

export const holdForFlush = (hooks: HookCollection, onError: HookErrorHandler) => {
  if (!testingMode?.holdsHooks) return false;

  testingMode.held.push({ hooks, onError });
  return true;
};

export const flushHeldHooks = async (completion: Completion) => {
  while (testingMode?.held.length) {
    const batch = testingMode.held.splice(0);

    for (const { hooks, onError } of batch) {
      await runInScope(undefined, () => hooks.runAfter(completion, onError));
    }
  }
};
