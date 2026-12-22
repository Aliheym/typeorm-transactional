/// <reference types="node" preserve="true" />
import { EventEmitter } from 'events';

import {
  getHookInContext,
  getTransactionalContext,
  getTransactionalOptions,
  setHookInContext,
} from '../common';
import { StorageDriver } from '../storage/driver/interface';
import { warnHooksWillBeAwaited } from '../deprecations';

export const getTransactionalContextHook = (): EventEmitter => {
  const context = getTransactionalContext();

  const emitter = getHookInContext(context);
  if (!emitter) {
    throw new Error('No hook manager found in context. Are you using @Transactional()?');
  }

  return emitter;
};

const raiseAsUncaughtException = (error: unknown) =>
  queueMicrotask(() => {
    throw error;
  });

const callEveryListener = (hook: EventEmitter, event: string, ...args: unknown[]) => {
  for (const listener of hook.listeners(event)) {
    try {
      listener.apply(hook, args);
    } catch (error) {
      raiseAsUncaughtException(error);
    }
  }
};

export const runAndTriggerHooks = async (hook: EventEmitter, cb: () => unknown) => {
  try {
    const result = await Promise.resolve(cb());

    setImmediate(() => {
      callEveryListener(hook, 'commit');

      callEveryListener(hook, 'end', undefined);
      hook.removeAllListeners();
    });

    return result;
  } catch (err) {
    setImmediate(() => {
      callEveryListener(hook, 'rollback', err);

      callEveryListener(hook, 'end', err);
      hook.removeAllListeners();
    });

    throw err;
  }
};

export const createEventEmitterInNewContext = (context: StorageDriver): EventEmitter => {
  const options = getTransactionalOptions();

  const emitter = new EventEmitter();
  emitter.setMaxListeners(options.maxHookHandlers);
  return emitter;
};

export const runInNewHookContext = async (context: StorageDriver, cb: () => unknown) => {
  const hook = createEventEmitterInNewContext(context);

  return await context.run(() => {
    setHookInContext(context, hook);

    return runAndTriggerHooks(hook, cb);
  });
};

const getHookForRegistering = () => {
  const hook = getTransactionalContextHook();
  warnHooksWillBeAwaited();

  return hook;
};

export const runOnTransactionCommit = (cb: () => void) => {
  getHookForRegistering().once('commit', cb);
};

export const runOnTransactionRollback = (cb: (e: Error) => void) => {
  getHookForRegistering().once('rollback', cb);
};

export const runOnTransactionComplete = (cb: (e: Error | undefined) => void) => {
  getHookForRegistering().once('end', cb);
};
