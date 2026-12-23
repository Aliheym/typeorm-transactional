import type { Readable } from 'node:stream';

import type { Outcome } from './transaction';

interface WatchedStream {
  readonly openedAtLevel: number;
  readonly settled: Promise<void>;
  onReaderLost: (() => void) | undefined;
}

export const isReadable = (value: unknown): value is Readable => {
  const candidate = value as Partial<Readable> | undefined;

  return typeof candidate?.destroy === 'function' && typeof candidate.once === 'function';
};

const isOpen = (stream: Readable) => !stream.readableEnded && !stream.destroyed;

const hasReader = (stream: Readable) =>
  stream.listenerCount('data') > 0 || stream.listenerCount('readable') > 0;

const isUnread = (stream: Readable) => isOpen(stream) && !hasReader(stream);

const destroyAll = (streams: Readable[]) => {
  for (const stream of streams) stream.destroy();
};

export class OpenStreams {
  private readonly streams = new Map<Readable, WatchedStream>();

  get areOpen() {
    return this.streams.size > 0;
  }

  watch(stream: Readable, openedAtLevel: number) {
    const settled = new Promise<void>((resolve) => {
      stream.once('close', () => {
        this.streams.delete(stream);
        resolve();
      });
    });
    const watched: WatchedStream = { openedAtLevel, settled, onReaderLost: undefined };

    stream.on('removeListener', () => {
      if (watched.onReaderLost) setImmediate(watched.onReaderLost);
    });
    this.streams.set(stream, watched);
  }

  async closeOpenedFrom(level: number, outcome: Outcome, connectionLost: Promise<void>) {
    const watched = [...this.streams].filter(([, { openedAtLevel }]) => openedAtLevel >= level);
    if (watched.length === 0) return false;

    const streams = watched.map(([stream]) => stream);
    const unread = { wereLeft: false };
    if (outcome === 'commit') this.destroyOnceUnread(watched, unread);
    else destroyAll(streams);

    const allSettled = Promise.all(watched.map(([, { settled }]) => settled));
    const abandoned = await Promise.race([
      allSettled.then(() => false),
      connectionLost.then(() => true),
    ]);
    if (abandoned) this.abandon(streams);

    return unread.wereLeft;
  }

  private destroyOnceUnread(watched: [Readable, WatchedStream][], unread: { wereLeft: boolean }) {
    for (const [stream, entry] of watched) {
      const destroyIfUnread = () => {
        if (!isUnread(stream)) return;

        unread.wereLeft = true;
        stream.destroy();
      };

      entry.onReaderLost = destroyIfUnread;
      destroyIfUnread();
    }
  }

  private abandon(streams: Readable[]) {
    destroyAll(streams);

    for (const stream of streams) this.streams.delete(stream);
  }
}
