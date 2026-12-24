import 'reflect-metadata';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isTransactionalError } from '../../src/errors';
import { afterCommit } from '../../src/hooks';
import { disableTransactional, enableTransactional } from '../../src/setup';
import {
  SkipTransactional,
  Transactional,
  type TransactionalOptions,
} from '../../src/transactional';
import { wrapInTransaction } from '../../src/wrap-in-transaction';
import { fakeDataSource } from './fake-data-source';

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

  it('on a class, runs async methods in a scope and leaves every other method untouched', async () => {
    const failure = new Error('sync');

    class Service {
      async read() {
        return runsInScope();
      }

      find() {
        return Promise.resolve(runsInScope());
      }

      label() {
        return runsInScope();
      }

      fail(): never {
        throw failure;
      }

      async *stream() {
        yield runsInScope();
      }
    }
    const { find, label, fail, stream } = Service.prototype;
    onClass(Transactional(), Service);

    expect(await new Service().read()).toBe(true);
    expect([Service.prototype.find, Service.prototype.label]).toEqual([find, label]);
    expect([Service.prototype.fail, Service.prototype.stream]).toEqual([fail, stream]);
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

  it('on a class, warns when it finds no async method to wrap', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    class Compiled {
      place() {
        return Promise.resolve();
      }
    }
    class Native {
      async place() {}
    }
    onClass(Transactional(), Compiled);
    onClass(Transactional(), Native);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('class Compiled found no async methods');
    warn.mockRestore();
  });

  it('rejects, rather than throws, when a decorated async method cannot start', async () => {
    class Service {
      async write() {
        return 'written';
      }
    }
    onMethod(Transactional({ propagation: 'mandatory' }), Service.prototype, 'write');

    let outcome: Promise<string> | undefined;
    expect(() => {
      outcome = new Service().write();
    }).not.toThrow();
    await expect(outcome).rejects.toMatchObject({ code: 'TRANSACTIONAL_REQUIRED' });
  });

  it('leaves synchronous methods of a decorated class usable without any setup', () => {
    disableTransactional(dataSource);

    class Service {
      label() {
        return 'label';
      }
    }
    onClass(Transactional(), Service);

    expect(new Service().label()).toBe('label');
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

describe('@Transactional() on a class with emitted design metadata', () => {
  it('wraps an async method that another decorator replaced with a plain function', async () => {
    class Service {
      async place() {
        return runsInScope();
      }
    }
    const { place } = Service.prototype;
    Reflect.defineMetadata('design:returntype', Promise, Service.prototype, 'place');
    Object.defineProperty(Service.prototype, 'place', {
      value: function retried(this: Service) {
        return Reflect.apply(place, this, []);
      },
    });
    (Transactional() as (target: object) => void)(Service);

    expect(await new Service().place()).toBe(true);
  });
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

  it('rejects an option name it does not know when the decorator is created', () => {
    const misspelled = { isolation: 'serializable' } as TransactionalOptions;

    expect(() => Transactional(misspelled)).toThrow(
      expect.objectContaining({ code: 'TRANSACTIONAL_INVALID_OPTION' }),
    );
  });

  it('accepts exclude next to the options of a call', () => {
    expect(() => Transactional({ exclude: ['helper'], readOnly: true })).not.toThrow();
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
