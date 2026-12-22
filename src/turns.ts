import { AsyncLocalStorage } from 'node:async_hooks';
import type { DataSource, EntityManager } from 'typeorm';

export type ManagerWork = (manager: EntityManager) => unknown;

interface EnclosingTurn {
  readonly kind: 'plainTransaction' | 'endingCall';
  readonly dataSource: DataSource;
  readonly queue: object;
  isOpen: boolean;
}

const lastTurns = new WeakMap<object, Promise<void>>();

const enclosingTurns = new AsyncLocalStorage<readonly EnclosingTurn[]>();

const openTurns = () => (enclosingTurns.getStore() ?? []).filter(({ isOpen }) => isOpen);

const innermostQueue = (turns: readonly EnclosingTurn[], dataSource: DataSource) =>
  turns.filter((turn) => turn.dataSource === dataSource).at(-1)?.queue ?? dataSource;

const queueForPlainTransaction = (dataSource: DataSource) =>
  innermostQueue(openTurns(), dataSource);

const queueForCall = (dataSource: DataSource) => {
  const plainTransactions = openTurns().filter(({ kind }) => kind === 'plainTransaction');

  return innermostQueue(plainTransactions, dataSource);
};

const waitForTurnIn = async (queue: object) => {
  const previousTurn = lastTurns.get(queue) ?? Promise.resolve();
  let endTurn = () => {};
  const ownTurn = new Promise<void>((resolve) => {
    endTurn = resolve;
  });
  const queueAfterOwnTurn = previousTurn.then(() => ownTurn);

  lastTurns.set(queue, queueAfterOwnTurn);
  await previousTurn;

  return endTurn;
};

const closeOnceItsQueueIsEmpty = async (turn: EnclosingTurn): Promise<void> => {
  const lastTurn = lastTurns.get(turn.queue);
  await lastTurn;

  const hasNewTurns = lastTurns.get(turn.queue) !== lastTurn;
  if (hasNewTurns) return closeOnceItsQueueIsEmpty(turn);

  turn.isOpen = false;
};

export class CallTurn {
  private readonly ending: EnclosingTurn;

  private constructor(
    dataSource: DataSource,
    private readonly endTurn: () => void,
  ) {
    this.ending = { kind: 'endingCall', dataSource, queue: {}, isOpen: true };
  }

  static async waitFor(dataSource: DataSource) {
    return new CallTurn(dataSource, await waitForTurnIn(queueForCall(dataSource)));
  }

  /** TypeORM awaits subscribers while it ends a call, so a plain transaction they start can't wait for that call. */
  runWhileEnding<T>(end: () => Promise<T>) {
    return enclosingTurns.run([...openTurns(), this.ending], end);
  }

  end() {
    this.ending.isOpen = false;
    void closeOnceItsQueueIsEmpty(this.ending).then(this.endTurn);
  }
}

export const runPlainTransactionInTurn = async (
  dataSource: DataSource,
  work: ManagerWork,
  runTransaction: (work: ManagerWork) => Promise<unknown>,
) => {
  const endTurn = await waitForTurnIn(queueForPlainTransaction(dataSource));

  const enclosing = openTurns();
  const wholeTurn: EnclosingTurn = {
    kind: 'plainTransaction',
    dataSource,
    queue: {},
    isOpen: true,
  };

  const workInTurn = async (manager: EntityManager) => {
    const turnUntilCommit = { ...wholeTurn };

    try {
      return await enclosingTurns.run([...enclosing, turnUntilCommit], () => work(manager));
    } finally {
      await closeOnceItsQueueIsEmpty(turnUntilCommit);
    }
  };

  try {
    return await enclosingTurns.run([...enclosing, wholeTurn], () => runTransaction(workInTurn));
  } finally {
    wholeTurn.isOpen = false;
    void closeOnceItsQueueIsEmpty(wholeTurn).then(endTurn);
  }
};
