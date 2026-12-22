import { IsolationLevelMismatchError } from './errors';
import type { IsolationLevel } from './options';

const strength: Record<IsolationLevel, number> = {
  readUncommitted: 0,
  readCommitted: 1,
  repeatableRead: 2,
  serializable: 3,
};

interface JoiningCall {
  callName?: string;
  tolerate?: () => void;
}

export const assertJoinableIsolation = (
  requested: IsolationLevel | undefined,
  active: IsolationLevel | undefined,
  { callName, tolerate }: JoiningCall = {},
) => {
  if (!requested || !active) return;

  const activeIsWeaker = strength[active] < strength[requested];
  if (!activeIsWeaker) return;

  if (tolerate) return tolerate();

  throw new IsolationLevelMismatchError(requested, active, callName);
};
