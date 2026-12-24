export type Completion = { status: 'committed' } | { status: 'rolledBack'; error: unknown };

export type HookErrorHandler = (error: unknown) => void;

export interface HookErrorHandlers {
  readonly awaited: HookErrorHandler;
  readonly background: HookErrorHandler;
}

export type AfterPhase = 'commit' | 'rollback' | 'completion';

interface AfterHook {
  readonly phase: AfterPhase;
  readonly run: (completion: Completion) => unknown;
  readonly background: boolean;
}

interface SettledHooks {
  readonly hooks: HookCollection;
  readonly completion: Completion;
}

const outcomePhaseOf = (completion: Completion): AfterPhase =>
  completion.status === 'committed' ? 'commit' : 'rollback';

const runInBackground = (hook: AfterHook, completion: Completion, onError: HookErrorHandler) => {
  Promise.resolve()
    .then(() => hook.run(completion))
    .catch(onError);
};

const runAfterHook = async (
  hook: AfterHook,
  completion: Completion,
  onError: HookErrorHandlers,
) => {
  if (hook.background) return runInBackground(hook, completion, onError.background);

  try {
    await hook.run(completion);
  } catch (error) {
    onError.awaited(error);
  }
};

export class HookCollection {
  private readonly beforeCommitHooks: (() => unknown)[] = [];
  private readonly afterHooks: AfterHook[] = [];
  private readonly settled: SettledHooks[] = [];

  addBeforeCommit(hook: () => unknown) {
    this.beforeCommitHooks.push(hook);
  }

  addAfter(hook: AfterHook) {
    this.afterHooks.push(hook);
  }

  get isEmpty() {
    const hasNoHooks = this.beforeCommitHooks.length === 0 && this.afterHooks.length === 0;

    return hasNoHooks && this.settled.length === 0;
  }

  adopt(child: HookCollection) {
    if (child.isEmpty) return;

    this.settled.push(...child.settled.splice(0));
    this.beforeCommitHooks.push(...child.beforeCommitHooks.splice(0));
    this.afterHooks.push(...child.afterHooks.splice(0));
  }

  keepSettled(child: HookCollection, completion: Completion) {
    if (child.isEmpty) return;

    this.settled.push({ hooks: child, completion });
  }

  async runBeforeCommit() {
    for (const hook of this.beforeCommitHooks) {
      await hook();
    }
  }

  async runAfter(completion: Completion, onError: HookErrorHandlers) {
    for (const { hooks, completion: settledCompletion } of this.settled) {
      await hooks.runAfter(settledCompletion, onError);
    }

    await this.runPhase(outcomePhaseOf(completion), completion, onError);
    await this.runPhase('completion', completion, onError);

    this.discard();
  }

  // Work that outlives the call, such as a pooled connection, can keep this collection in memory.
  discard() {
    for (const { hooks } of this.settled) hooks.discard();

    this.settled.length = 0;
    this.beforeCommitHooks.length = 0;
    this.afterHooks.length = 0;
  }

  private async runPhase(phase: AfterPhase, completion: Completion, onError: HookErrorHandlers) {
    for (const hook of this.afterHooks) {
      if (hook.phase === phase) await runAfterHook(hook, completion, onError);
    }
  }
}
