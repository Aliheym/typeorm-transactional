import 'reflect-metadata';

import { Writable } from 'node:stream';

import type { DataSource } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { isTransactionalError } from '../../src/errors';
import { afterCommit } from '../../src/hooks';
import type { Propagation } from '../../src/options';
import { runInTransaction } from '../../src/run-in-transaction';
import { disableTransactional, enableTransactional } from '../../src/setup';
import { SkipTransactional, Transactional } from '../../src/transactional';
import { wrapInTransaction } from '../../src/wrap-in-transaction';

const fakeDataSource = () =>
  ({
    options: { type: 'postgres' },
    createQueryRunner: () => undefined,
    createEntityManager: () => ({ transaction: async () => undefined }),
    manager: { transaction: async () => undefined },
  }) as unknown as DataSource;

const runsInScope = () => {
  try {
    afterCommit(() => undefined);

    return true;
  } catch (error) {
    if (isTransactionalError(error, 'TRANSACTIONAL_NO_SCOPE')) return false;

    throw error;
  }
};

const methodContext = (name: string) =>
  ({ kind: 'method', name, static: false, private: false }) as ClassMethodDecoratorContext;

const classContext = { kind: 'class', name: 'Service' } as ClassDecoratorContext;

type Decorate = (target: unknown, ...rest: unknown[]) => unknown;

const legacyMethod = (decorator: unknown, prototype: object, key: string) => {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, key) as PropertyDescriptor;
  (decorator as Decorate)(prototype, key, descriptor);
  Object.defineProperty(prototype, key, descriptor);
};

const standardMethod = (decorator: unknown, prototype: object, key: string) => {
  const method = (prototype as Record<string, unknown>)[key];
  const replaced = (decorator as Decorate)(method, methodContext(key)) ?? method;
  Object.defineProperty(prototype, key, { value: replaced });
};

const modes = [
  {
    mode: 'legacy',
    onMethod: legacyMethod,
    onClass: (decorator: unknown, target: object) => (decorator as Decorate)(target),
  },
  {
    mode: 'standard',
    onMethod: standardMethod,
    onClass: (decorator: unknown, target: object) => (decorator as Decorate)(target, classContext),
  },
] as const;

const dataSource = fakeDataSource();

beforeEach(() => enableTransactional(dataSource));

afterEach(() => disableTransactional(dataSource));

describe.each(modes)('@Transactional() with $mode decorators', ({ onMethod, onClass }) => {
  it('runs a decorated method in a scope and keeps this, arguments and name', async () => {
    class Service {
      readonly prefix = 'value';

      async read(suffix: string) {
        return { inScope: runsInScope(), value: `${this.prefix}:${suffix}` };
      }
    }
    onMethod(Transactional(), Service.prototype, 'read');

    expect(await new Service().read('a')).toEqual({ inScope: true, value: 'value:a' });
    expect(Service.prototype.read.name).toBe('read');
  });

  it('keeps metadata other decorators put on the method, such as Nest routes', () => {
    class Controller {
      async list() {
        return [];
      }
    }
    Reflect.defineMetadata('path', '/items', Controller.prototype.list);
    onMethod(Transactional(), Controller.prototype, 'list');
    onClass(Transactional(), Controller);

    expect(Reflect.getMetadata('path', Controller.prototype.list)).toBe('/items');
  });

  it('on a class, runs every own promise-returning method in a scope', async () => {
    class Service {
      async read() {
        return runsInScope();
      }

      find() {
        return Promise.resolve(runsInScope());
      }
    }
    onClass(Transactional(), Service);

    expect(await new Service().read()).toBe(true);
    expect(await new Service().find()).toBe(true);
  });

  it('on a class, passes a synchronous return value and a synchronous throw straight through', () => {
    const failure = new Error('sync');

    class Service {
      label() {
        return 'label';
      }

      fail(): never {
        throw failure;
      }
    }
    onClass(Transactional(), Service);

    expect(new Service().label()).toBe('label');
    expect(() => new Service().fail()).toThrow(failure);
  });

  it('on a class, leaves the constructor, accessors, Nest lifecycle methods and exclude alone', async () => {
    class Service {
      get inScope() {
        return runsInScope();
      }

      async onModuleInit() {
        return runsInScope();
      }

      async seed() {
        return runsInScope();
      }
    }
    onClass(Transactional({ exclude: ['seed'] }), Service);

    const service = new Service();
    expect(service.inScope).toBe(false);
    expect(await service.onModuleInit()).toBe(false);
    expect(await service.seed()).toBe(false);
  });

  it('@SkipTransactional() and a method-level @Transactional() win over the class decorator', async () => {
    class Service {
      async skipped() {
        return runsInScope();
      }

      async independent() {
        return runsInScope();
      }
    }
    onMethod(SkipTransactional(), Service.prototype, 'skipped');
    onMethod(Transactional({ propagation: 'notSupported' }), Service.prototype, 'independent');
    const independent = Service.prototype.independent;
    onClass(Transactional(), Service);

    expect(await new Service().skipped()).toBe(false);
    expect(Service.prototype.independent).toBe(independent);
  });

  it('on a class, a synchronous throw the caller catches does not roll back the caller', async () => {
    class Parser {
      parse(): never {
        throw new Error('bad input');
      }
    }
    onClass(Transactional(), Parser);

    const outcome = runInTransaction(async () => {
      try {
        new Parser().parse();
      } catch {
        return 'handled';
      }
    });

    await expect(outcome).resolves.toBe('handled');
  });

  it('on a class, a call that cannot start throws synchronously, even from a synchronous method', () => {
    class Service {
      label() {
        return 'label';
      }
    }
    onClass(Transactional({ propagation: 'mandatory' }), Service);

    expect(() => new Service().label()).toThrow(
      expect.objectContaining({ code: 'TRANSACTIONAL_REQUIRED' }),
    );
  });

  it('on a class, passes a writable stream such as an HTTP response straight through', () => {
    const response = new Writable();

    class Controller {
      reply() {
        return response;
      }
    }
    onClass(Transactional(), Controller);

    expect(new Controller().reply()).toBe(response);
  });

  it('on a class, rejects an Observable-like return value synchronously', () => {
    class Service {
      watch() {
        return { subscribe: () => undefined };
      }
    }
    onClass(Transactional(), Service);

    expect(() => new Service().watch()).toThrow(
      expect.objectContaining({ code: 'TRANSACTIONAL_UNSUPPORTED_RETURN_VALUE' }),
    );
  });
});

describe('@Transactional() on a class with legacy decorators stacked on a method', () => {
  const replacingDecorator = (_target: object, _key: string, descriptor: PropertyDescriptor) => {
    const method = descriptor.value as (...args: unknown[]) => unknown;
    descriptor.value = function (this: unknown, ...args: unknown[]) {
      return Reflect.apply(method, this, args);
    };
  };

  it('keeps @SkipTransactional() when another decorator replaces the method above it', async () => {
    class Service {
      async skipped() {
        return runsInScope();
      }
    }
    legacyMethod(SkipTransactional(), Service.prototype, 'skipped');
    legacyMethod(replacingDecorator, Service.prototype, 'skipped');
    (Transactional() as (target: object) => void)(Service);

    expect(await new Service().skipped()).toBe(false);
  });
});

describe('a synchronous method under every propagation', () => {
  const syncLabel = (propagation: Propagation) => {
    class Service {
      label() {
        return `label:${propagation}`;
      }
    }
    (Transactional({ propagation }) as (target: object) => void)(Service);

    return new Service().label();
  };

  const outside: Propagation[] = [
    'required',
    'requiresNew',
    'nested',
    'supports',
    'notSupported',
    'never',
  ];
  const inside: Propagation[] = [
    'required',
    'requiresNew',
    'nested',
    'supports',
    'notSupported',
    'mandatory',
  ];

  it.each(outside)('returns its value synchronously outside a transaction: %s', (propagation) => {
    expect(syncLabel(propagation)).toBe(`label:${propagation}`);
  });

  it.each(inside)(
    'returns its value synchronously inside a transaction: %s',
    async (propagation) => {
      const label = await runInTransaction(async () => syncLabel(propagation));

      expect(label).toBe(`label:${propagation}`);
    },
  );
});

describe('Transactional() arguments', () => {
  it('reads a first string argument as a DataSource name', async () => {
    const analytics = fakeDataSource();
    enableTransactional(analytics, { name: 'analytics', implicit: false });

    class Service {
      async read() {
        return runsInScope();
      }
    }
    legacyMethod(Transactional('analytics', { readOnly: true }), Service.prototype, 'read');

    expect(await new Service().read()).toBe(true);
    disableTransactional(analytics);
  });

  it('rejects an unknown propagation when the decorator is created', () => {
    expect(() => Transactional({ propagation: 'REQUIRED' as never })).toThrow(
      expect.objectContaining({ code: 'TRANSACTIONAL_INVALID_OPTION' }),
    );
  });
});

describe('wrapInTransaction()', () => {
  it('keeps this, arguments and the name', async () => {
    const counter = {
      step: 2,
      add: wrapInTransaction(async function add(this: { step: number }, value: number) {
        return value + this.step;
      }),
    };

    expect(await counter.add(1)).toBe(3);
    expect(counter.add.name).toBe('add');
  });
});
