import type { Readable } from 'node:stream';

const isReadable = (value: unknown): value is Readable => {
  const candidate = value as Partial<Readable> | undefined;

  return typeof candidate?.destroy === 'function' && typeof candidate.once === 'function';
};

const isUnread = (stream: Readable) => !stream.readableEnded && !stream.destroyed;

export class OpenStreams {
  private readonly streams = new Set<Readable>();

  watch(value: unknown) {
    if (!isReadable(value)) return;

    this.streams.add(value);
    value.once('close', () => this.streams.delete(value));
  }

  destroyUnread() {
    if (this.streams.size === 0) return false;

    const unread = [...this.streams].filter(isUnread);
    this.streams.clear();

    for (const stream of unread) stream.destroy();

    return unread.length > 0;
  }
}
