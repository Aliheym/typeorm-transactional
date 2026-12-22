import type { RetryOptions, TransactionDefaults } from './options';

interface FailedAttempt {
  number: number;
  error: unknown;
  settings: TransactionDefaults;
  lostToConflict: boolean;
}

const firstBackoffMs = 50;
const longestBackoffMs = 1_000;

const randomisedBackoff = (attempt: number) => {
  const longest = Math.min(firstBackoffMs * 2 ** (attempt - 1), longestBackoffMs);

  return Math.random() * longest;
};

export const retryOptionsOf = ({ retry }: TransactionDefaults): RetryOptions | undefined => {
  if (retry === undefined || retry === null) return undefined;

  return typeof retry === 'object' ? retry : { attempts: retry };
};

const isRetryable = (failed: FailedAttempt, { on }: RetryOptions) => {
  if (on) return on(failed.error);

  return failed.lostToConflict;
};

const delayAfter = (attempt: number, { delay = randomisedBackoff }: RetryOptions) => {
  if (typeof delay === 'number') return delay;

  return delay(attempt);
};

export const delayBeforeRetry = (failed: FailedAttempt): number | undefined => {
  const options = retryOptionsOf(failed.settings);
  const hasAttemptsLeft = options !== undefined && failed.number < options.attempts;
  if (!hasAttemptsLeft) return undefined;

  try {
    if (!isRetryable(failed, options)) return undefined;

    const delay = delayAfter(failed.number, options);
    return Number.isFinite(delay) ? delay : undefined;
  } catch {
    return undefined;
  }
};
