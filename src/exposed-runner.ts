import type { EntityManager, QueryRunner } from 'typeorm';

import { replaceOwnProperty, restoreAll } from './own-property';

type AnyMethod = (...args: unknown[]) => unknown;

const isMethod = ({ value }: PropertyDescriptor) => typeof value === 'function';

const ownMethodNames = (prototype: object) =>
  Object.entries(Object.getOwnPropertyDescriptors(prototype))
    .filter(([, descriptor]) => isMethod(descriptor))
    .map(([name]) => name);

const inheritedMethodNames = (instance: object) => {
  const names = new Set<string>();

  let prototype = Object.getPrototypeOf(instance);
  while (prototype && prototype !== Object.prototype) {
    for (const name of ownMethodNames(prototype)) names.add(name);
    prototype = Object.getPrototypeOf(prototype);
  }

  names.delete('constructor');

  return names;
};

export const runnerBoundTo = (manager: EntityManager): QueryRunner | undefined =>
  Object.getOwnPropertyDescriptor(manager, 'queryRunner')?.value;

/**
 * TypeORM stores `manager.queryRunner` in the repositories, query builders and lazy relations it
 * creates, and they outlive the transaction. So its own methods must not see the runner.
 */
export const exposeRunner = (
  manager: EntityManager,
  currentRunner: () => QueryRunner | undefined,
) => {
  if (manager.queryRunner) return () => {};

  let hidden = false;
  const callWithRunnerHidden = (name: string) => {
    const replacement = Object.getOwnPropertyDescriptor(manager, name)?.value;

    return function (this: EntityManager, ...args: unknown[]) {
      const inherited = Reflect.get(Object.getPrototypeOf(manager), name);
      const method = (replacement ?? inherited) as AnyMethod;
      const wasHidden = hidden;
      hidden = true;

      try {
        return method.apply(this, args);
      } finally {
        hidden = wasHidden;
      }
    };
  };

  const restorers = [...inheritedMethodNames(manager)].map((name) =>
    replaceOwnProperty(manager, name as keyof EntityManager & string, callWithRunnerHidden(name)),
  );

  Object.defineProperty(manager, 'queryRunner', {
    configurable: true,
    get: () => (hidden ? undefined : currentRunner()),
    set: (queryRunner: QueryRunner) => {
      replaceOwnProperty(manager, 'queryRunner', queryRunner);
    },
  });

  return restoreAll([...restorers, () => Reflect.deleteProperty(manager, 'queryRunner')]);
};
