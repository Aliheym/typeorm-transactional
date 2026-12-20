import type { Readable } from 'node:stream';

import type { Outcome } from './transaction';

interface WatchedStream {
  readonly openedAtLevel: number;
  readonly closed: Promise<void>;
}

const isReadable = (value: unknown): value is Readable => {
  const candidate = value as Partial<Readable> | undefined;

  return typeof candidate?.destroy === 'function' && typeof candidate.once === 'function';
};

const isOpen = (stream: Readable) => !stream.readableEnded && !stream.destroyed;

const isUnread = (stream: Readable) => isOpen(stream) && stream.readableFlowing === null;

export class OpenStreams {
  private readonly streams = new Map<Readable, WatchedStream>();

  watch(value: unknown, openedAtLevel: number) {
    if (!isReadable(value)) return;

    const closed = new Promise<void>((resolve) => {
      value.once('close', () => {
        this.streams.delete(value);
        resolve();
      });
    });
    this.streams.set(value, { openedAtLevel, closed });
  }

  async closeOpenedFrom(level: number, outcome: Outcome) {
    if (this.streams.size === 0) return false;

    const watched = [...this.streams].filter(([, { openedAtLevel }]) => openedAtLevel >= level);
    const streams = watched.map(([stream]) => stream);
    const toDestroy = outcome === 'commit' ? streams.filter(isUnread) : streams;
    for (const stream of toDestroy) stream.destroy();

    await Promise.all(watched.map(([, { closed }]) => closed));

    return outcome === 'commit' && toDestroy.length > 0;
  }
}
