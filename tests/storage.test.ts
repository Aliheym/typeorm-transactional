import { AsyncLocalStorageDriver } from '../src/storage/driver/async-local-storage';
import { ClsHookedDriver } from '../src/storage/driver/cls-hooked';
import { StorageDriver } from '../src/storage/driver/interface';

// The AsyncLocalStorage driver must behave like the cls-hooked driver it replaces,
// so every case runs against both.
describe.each([
  ['cls-hooked', () => new ClsHookedDriver()],
  ['AsyncLocalStorage', () => new AsyncLocalStorageDriver()],
])('%s storage driver', (_name, createDriver: () => StorageDriver) => {
  const key = 'storage-test-key';
  let context: StorageDriver;

  beforeEach(() => {
    context = createDriver();
  });

  it('is inactive outside a run', () => {
    expect(context.active).toBe(false);
    expect(context.get(key)).toBeUndefined();
    expect(() => context.set(key, 'value')).toThrow();
  });

  it('keeps a value set in the outermost run', async () => {
    const result = await context.run(async () => {
      context.set(key, 'outer');
      await Promise.resolve();
      return { active: context.active, value: context.get(key) };
    });

    expect(result).toEqual({ active: true, value: 'outer' });
    expect(context.active).toBe(false);
  });

  it('keeps concurrent top-level runs apart', async () => {
    const run = (value: string, release: Promise<void>) =>
      context.run(async () => {
        context.set(key, value);
        await release;
        return context.get(key);
      });

    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const results = Promise.all([run('first', released), run('second', released)]);
    release();

    expect(await results).toEqual(['first', 'second']);
  });

  it('keeps the writes of overlapping nested runs apart', async () => {
    let secondWrote!: () => void;
    const secondHasWritten = new Promise<void>((resolve) => (secondWrote = resolve));
    let firstRead!: () => void;
    const firstHasRead = new Promise<void>((resolve) => (firstRead = resolve));

    const result = await context.run(async () => {
      context.set(key, 'parent');

      const first = context.run(async () => {
        context.set(key, 'first');
        await secondHasWritten;
        const seen = context.get(key);
        firstRead();
        return seen;
      });
      const second = context.run(async () => {
        context.set(key, 'second');
        secondWrote();
        await firstHasRead;
        return context.get(key);
      });

      return { first: await first, second: await second, parent: context.get(key) };
    });

    expect(result).toEqual({ first: 'first', second: 'second', parent: 'parent' });
  });

  it('lets a nested run read what its parent writes after the nested run starts', async () => {
    let childStarted!: () => void;
    const childHasStarted = new Promise<void>((resolve) => (childStarted = resolve));
    let parentWrote!: () => void;
    const parentHasWritten = new Promise<void>((resolve) => (parentWrote = resolve));

    const seen = await context.run(async () => {
      context.set(key, 'before');

      const child = context.run(async () => {
        childStarted();
        await parentHasWritten;
        return context.get(key);
      });

      await childHasStarted;
      context.set(key, 'after');
      parentWrote();
      return child;
    });

    expect(seen).toBe('after');
  });

  it('reads a value set 20,000 nested runs up, as a self-rescheduling job nests', async () => {
    const nest = async (remaining: number): Promise<unknown> => {
      // Yield so each level nests through the context, not the call stack.
      await Promise.resolve();
      return remaining === 0 ? context.get(key) : context.run(() => nest(remaining - 1));
    };

    const seen = await context.run(async () => {
      context.set(key, 'root');
      return nest(20_000);
    });

    expect(seen).toBe('root');
  });
});
