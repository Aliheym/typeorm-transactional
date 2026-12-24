import { tracingChannel } from 'node:diagnostics_channel';

import {
  diagnosticsChannels,
  type TransactionDetails,
  type TransactionEvent,
} from 'typeorm-transactional';

// #region functions
const startTimes = new WeakMap<TransactionDetails, number>();

function rememberStart(event: unknown) {
  const { transaction } = event as TransactionEvent;

  startTimes.set(transaction, Date.now());
}

function warnIfSlow(event: unknown) {
  const { transaction } = event as TransactionEvent;
  const duration = Date.now() - (startTimes.get(transaction) ?? 0);

  if (duration > 1000) console.warn(`Slow: ${duration} ms`);
}
// #endregion functions

// #region subscribe
const begin = tracingChannel(diagnosticsChannels.begin);
const commit = tracingChannel(diagnosticsChannels.commit);

begin.start.subscribe(rememberStart);
commit.asyncEnd.subscribe(warnIfSlow);
// #endregion subscribe
