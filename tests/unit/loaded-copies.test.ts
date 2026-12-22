import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerLoadedCopy } from '../../src/loaded-copies';

const copiesKey = Symbol.for('typeorm-transactional.copies');

describe('registerLoadedCopy', () => {
  const emitWarning = vi.spyOn(process, 'emitWarning');
  const copiesOfThisRun: unknown = Reflect.get(globalThis, copiesKey);

  beforeEach(() => {
    emitWarning.mockImplementation(() => undefined);
    Reflect.deleteProperty(globalThis, copiesKey);
  });

  afterEach(() => {
    Reflect.set(globalThis, copiesKey, copiesOfThisRun);
    emitWarning.mockReset();
  });

  it('stays quiet when one copy loads, even again after a module reset', () => {
    registerLoadedCopy('/app/node_modules/typeorm-transactional/dist');
    registerLoadedCopy('/app/node_modules/typeorm-transactional/dist');

    expect(emitWarning).not.toHaveBeenCalled();
  });

  it('warns once for a second copy and names both folders', () => {
    registerLoadedCopy('/app/node_modules/typeorm-transactional/dist');
    registerLoadedCopy('/app/node_modules/orders/node_modules/typeorm-transactional/dist');
    registerLoadedCopy('/app/node_modules/orders/node_modules/typeorm-transactional/dist');

    expect(emitWarning).toHaveBeenCalledTimes(1);
    const [message] = emitWarning.mock.calls[0] ?? [];
    expect(message).toContain('/app/node_modules/typeorm-transactional/dist');
    expect(message).toContain('/app/node_modules/orders/node_modules/typeorm-transactional/dist');
  });
});
