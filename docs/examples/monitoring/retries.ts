import { subscribe } from 'node:diagnostics_channel';

import {
  diagnosticsChannels,
  type RetryEvent,
} from 'typeorm-transactional';

// #region example
subscribe(diagnosticsChannels.retry, (message) => {
  const { failedAttempt, error } = message as RetryEvent;

  console.warn(`Attempt ${failedAttempt} failed`, String(error));
});
// #endregion example
