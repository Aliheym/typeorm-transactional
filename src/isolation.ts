import { IsolationLevelMismatchError } from './errors';
import type { IsolationLevel } from './options';

const strength: Record<IsolationLevel, number> = {
  readUncommitted: 0,
  readCommitted: 1,
  repeatableRead: 2,
  serializable: 3,
};

export const assertJoinableIsolation = (
  requested: IsolationLevel | undefined,
  active: IsolationLevel | undefined,
  callName?: string,
) => {
  if (!requested || !active) return;

  const activeIsWeaker = strength[active] < strength[requested];
  if (!activeIsWeaker) return;

  throw new IsolationLevelMismatchError(requested, active, callName);
};
