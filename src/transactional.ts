import type { DataSourceReference, TransactionOptions } from './options';
import { runNamed } from './run-in-transaction';
import { assertValidOptions } from './validate-options';
import {
  type AnyMethod,
  type PromiseFunction,
  type RunCall,
  wrapMethod,
} from './wrap-in-transaction';

export interface TransactionalOptions extends TransactionOptions {
  exclude?: readonly (string | symbol)[];
}

type AnyClass = abstract new (...args: never[]) => unknown;

export interface TransactionalDecorator {
  <C extends AnyClass>(target: C): void;
  <C extends AnyClass>(target: C, context: ClassDecoratorContext<C>): void;
  <F extends PromiseFunction>(
    target: object,
    key: string | symbol,
    descriptor: TypedPropertyDescriptor<F>,
  ): void;
  <F extends PromiseFunction>(target: F, context: ClassMethodDecoratorContext): F;
}

export interface SkipTransactionalDecorator {
  <F extends AnyMethod>(
    target: object,
    key: string | symbol,
    descriptor: TypedPropertyDescriptor<F>,
  ): void;
  <F extends AnyMethod>(target: F, context: ClassMethodDecoratorContext): void;
}

interface Member {
  method: AnyMethod;
  key: string | symbol;
  prototype?: object;
}

type DecoratedMember = (member: Member) => AnyMethod;

type DecoratedClass = (prototype: object) => void;

const nestLifecycleMethods: ReadonlySet<string | symbol> = new Set([
  'onModuleInit',
  'onApplicationBootstrap',
  'onModuleDestroy',
  'beforeApplicationShutdown',
  'onApplicationShutdown',
]);

const methodsDecoratedOnTheirOwn = new WeakSet<object>();

const keysDecoratedOnTheirOwn = new WeakMap<object, Set<string | symbol>>();

const markDecoratedOnItsOwn = ({ method, key, prototype }: Member) => {
  if (!prototype) return methodsDecoratedOnTheirOwn.add(method);

  const keys = keysDecoratedOnTheirOwn.get(prototype) ?? new Set();
  keys.add(key);
  keysDecoratedOnTheirOwn.set(prototype, keys);
};

const isDecoratedOnItsOwn = (prototype: object, key: string | symbol, method: object) => {
  const markedByKey = keysDecoratedOnTheirOwn.get(prototype)?.has(key) ?? false;

  return markedByKey || methodsDecoratedOnTheirOwn.has(method);
};

interface MetadataReflect {
  getMetadata?: (key: unknown, target: object, propertyKey: string | symbol) => unknown;
  getOwnMetadataKeys?: (target: object) => unknown[];
  getOwnMetadata?: (key: unknown, target: object) => unknown;
  defineMetadata?: (key: unknown, value: unknown, target: object) => void;
}

const copyMetadata = (from: object, to: object) => {
  const { getOwnMetadataKeys, getOwnMetadata, defineMetadata } = Reflect as MetadataReflect;
  const hasReflectMetadata = getOwnMetadataKeys && getOwnMetadata && defineMetadata;
  if (!hasReflectMetadata) return;

  for (const key of getOwnMetadataKeys(from)) {
    defineMetadata(key, getOwnMetadata(key, from), to);
  }
};

const wrapKeepingMetadata = (method: AnyMethod, runCall: RunCall) => {
  const wrapped = wrapMethod(method, runCall);
  copyMetadata(method, wrapped);

  return wrapped;
};

const wrapDecorated = (member: Member, runCall: RunCall) => {
  const wrapped = wrapKeepingMetadata(member.method, runCall);
  markDecoratedOnItsOwn({ ...member, method: wrapped });

  return wrapped;
};

const isExcluded = (key: string | symbol, exclude: readonly (string | symbol)[]) =>
  key === 'constructor' || nestLifecycleMethods.has(key) || exclude.includes(key);

const isAsyncFunction = (value: unknown): value is AnyMethod =>
  Object.prototype.toString.call(value) === '[object AsyncFunction]';

const isDeclaredAsync = (prototype: object, key: string | symbol) => {
  const { getMetadata } = Reflect as MetadataReflect;

  return getMetadata?.('design:returntype', prototype, key) === Promise;
};

const isAsyncMethod = (
  prototype: object,
  key: string | symbol,
  value: unknown,
): value is AnyMethod => {
  if (typeof value !== 'function') return false;

  return isAsyncFunction(value) || isDeclaredAsync(prototype, key);
};

const ownMethodKeys = (prototype: object) =>
  Reflect.ownKeys(prototype).filter((key) => {
    const value: unknown = Object.getOwnPropertyDescriptor(prototype, key)?.value;

    return key !== 'constructor' && typeof value === 'function';
  });

const warnWhenNoMethodIsAsync = (prototype: object) => {
  const keys = ownMethodKeys(prototype);
  const takesPart = (key: string | symbol) => {
    const method: unknown = Reflect.get(prototype, key);

    return (
      isAsyncMethod(prototype, key, method) || isDecoratedOnItsOwn(prototype, key, method as object)
    );
  };
  const missesEveryMethod = keys.length > 0 && !keys.some(takesPart);
  if (!missesEveryMethod) return;

  const className = (prototype as { constructor: { name: string } }).constructor.name;
  console.warn(
    `typeorm-transactional: @Transactional() on class ${className} found no async methods, so it wraps nothing. It wraps only native async methods: compile to ES2017 or later, or put @Transactional() on each method.`,
  );
};

const wrapOwnMethods = (
  prototype: object,
  runCall: RunCall,
  exclude: readonly (string | symbol)[],
) => {
  warnWhenNoMethodIsAsync(prototype);

  for (const key of Reflect.ownKeys(prototype)) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key) as PropertyDescriptor;
    const method: unknown = descriptor.value;
    if (!isAsyncMethod(prototype, key, method) || isExcluded(key, exclude)) continue;

    if (isDecoratedOnItsOwn(prototype, key, method)) continue;

    const wrapped = wrapKeepingMetadata(method, runCall);
    Object.defineProperty(prototype, key, { ...descriptor, value: wrapped });
  }
};

const isStandardContext = (context: unknown): context is DecoratorContext =>
  typeof context === 'object' && context !== null && 'kind' in context;

const decorateLegacyMethod = (
  onMember: DecoratedMember,
  prototype: object,
  key: string | symbol,
  descriptor: PropertyDescriptor,
) => {
  const isMethod = typeof descriptor.value === 'function';
  if (isMethod) descriptor.value = onMember({ method: descriptor.value, key, prototype });
};

const decorator = (onMember: DecoratedMember, onClass: DecoratedClass) =>
  ((target: unknown, context?: unknown, descriptor?: PropertyDescriptor) => {
    if (descriptor) {
      return decorateLegacyMethod(
        onMember,
        target as object,
        context as string | symbol,
        descriptor,
      );
    }

    const isStandard = isStandardContext(context);
    if (isStandard && context.kind === 'method') {
      return onMember({ method: target as AnyMethod, key: context.name });
    }

    const isClass = !isStandard || context.kind === 'class';
    if (isClass) onClass((target as AnyClass).prototype);

    return undefined;
  }) as never;

const isDataSourceReference = (
  value: DataSourceReference | TransactionalOptions,
): value is DataSourceReference => typeof value === 'string' || 'createQueryRunner' in value;

const optionsOf = (
  first: DataSourceReference | TransactionalOptions | undefined,
  second: Omit<TransactionalOptions, 'dataSource'>,
): TransactionalOptions => {
  if (first === undefined) return second;

  if (isDataSourceReference(first)) return { ...second, dataSource: first };

  return first;
};

export const methodDecorator = (runCall: RunCall): MethodDecorator =>
  decorator(
    (member) => wrapDecorated(member, runCall),
    () => undefined,
  );

export function Transactional(options?: TransactionalOptions): TransactionalDecorator;
export function Transactional(
  dataSource: DataSourceReference,
  options?: Omit<TransactionalOptions, 'dataSource'>,
): TransactionalDecorator;
export function Transactional(
  first?: DataSourceReference | TransactionalOptions,
  second: Omit<TransactionalOptions, 'dataSource'> = {},
): TransactionalDecorator {
  const options = optionsOf(first, second);
  assertValidOptions(options);

  const { exclude = [], ...methodOptions } = options;
  const runCall: RunCall = (work, callName) => runNamed(work, methodOptions, callName);
  const onMember = (member: Member) => wrapDecorated(member, runCall);
  const onClass = (prototype: object) => wrapOwnMethods(prototype, runCall, exclude);

  return decorator(onMember, onClass);
}

export const SkipTransactional = (): SkipTransactionalDecorator => {
  const onMember = (member: Member) => {
    markDecoratedOnItsOwn(member);

    return member.method;
  };

  return decorator(onMember, () => undefined);
};
