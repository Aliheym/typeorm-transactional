import type { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';

export const createLatch = () => {
  const { promise: opened, resolve: open } = Promise.withResolvers<void>();
  return { opened, open };
};

export const createBarrier = (parties: number) => {
  const latch = createLatch();
  let arrived = 0;

  return async () => {
    arrived += 1;
    if (arrived === parties) latch.open();
    await latch.opened;
  };
};

export const nextMacrotask = () => setImmediate();

export const captureProcessErrors = async (
  event: 'uncaughtException' | 'unhandledRejection',
  run: () => Promise<void>,
) => {
  const emitter: EventEmitter = process;
  const previousListeners = emitter.listeners(event) as ((error: unknown) => void)[];
  emitter.removeAllListeners(event);

  const errors: unknown[] = [];
  const record = (error: unknown) => errors.push(error);
  emitter.on(event, record);

  try {
    await run();
  } finally {
    emitter.off(event, record);
    for (const listener of previousListeners) emitter.on(event, listener);
  }

  return errors;
};
