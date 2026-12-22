import type { RunAfterHooks } from './after-hooks';
import { endEach } from './end-each';
import type { Completion } from './hook-collection';

interface TestingMode {
  holdsHooks: boolean;
  held: RunAfterHooks[];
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

export const holdForFlush = (runAfterHooks: RunAfterHooks) => {
  if (!testingMode?.holdsHooks) return false;

  testingMode.held.push(runAfterHooks);
  return true;
};

export const flushHeldHooks = async (completion: Completion) => {
  const heldUntilEmpty = function* () {
    while (testingMode?.held.length) yield* testingMode.held.splice(0);
  };

  await endEach(heldUntilEmpty(), (runAfterHooks) => runAfterHooks(completion));
};
