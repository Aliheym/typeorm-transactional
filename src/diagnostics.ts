import { channel, type TracingChannel, tracingChannel } from 'node:diagnostics_channel';
import type { DataSource } from 'typeorm';

import type { IsolationLevel } from './options';

export const diagnosticsChannels = {
  begin: 'typeorm-transactional:begin',
  commit: 'typeorm-transactional:commit',
  rollback: 'typeorm-transactional:rollback',
  savepoint: 'typeorm-transactional:savepoint',
  retry: 'typeorm-transactional:retry',
  hookError: 'typeorm-transactional:hook-error',
} as const;

/** The same object in every event of one transaction, so it can key a `WeakMap`. */
export interface TransactionDetails {
  readonly dataSource: string;
  readonly database: DataSource['options']['type'];
  readonly isolationLevel: IsolationLevel | undefined;
  readonly readOnly: boolean;
}

export interface TransactionEvent {
  readonly transaction: TransactionDetails;
}

export type SavepointAction = 'create' | 'release' | 'rollback';

export interface SavepointEvent extends TransactionEvent {
  readonly action: SavepointAction;
}

export interface RetryEvent {
  /** Undefined when the failed attempt never queried a database. */
  readonly transaction: TransactionDetails | undefined;
  readonly failedAttempt: number;
  readonly delay: number;
  readonly error: unknown;
}

export interface HookErrorEvent {
  readonly error: unknown;
}

const tracing = {
  begin: tracingChannel<unknown, TransactionEvent>(diagnosticsChannels.begin),
  commit: tracingChannel<unknown, TransactionEvent>(diagnosticsChannels.commit),
  rollback: tracingChannel<unknown, TransactionEvent>(diagnosticsChannels.rollback),
};

const savepointTracing = tracingChannel<unknown, SavepointEvent>(diagnosticsChannels.savepoint);

const trace = <Event extends object, T>(
  operation: TracingChannel<unknown, Event>,
  event: Event,
  run: () => Promise<T>,
): Promise<T> => {
  if (!operation.hasSubscribers) return run();

  return operation.tracePromise(run, event);
};

export const traceTransaction = <T>(
  operation: keyof typeof tracing,
  transaction: TransactionDetails,
  run: () => Promise<T>,
) => trace(tracing[operation], { transaction }, run);

export const traceSavepoint = <T>(
  action: SavepointAction,
  transaction: TransactionDetails,
  run: () => Promise<T>,
) => trace(savepointTracing, { transaction, action }, run);

const retryChannel = channel(diagnosticsChannels.retry);

export const publishRetry = (event: RetryEvent) => retryChannel.publish(event);

const hookErrorChannel = channel(diagnosticsChannels.hookError);

export const publishHookError = (event: HookErrorEvent) => hookErrorChannel.publish(event);
