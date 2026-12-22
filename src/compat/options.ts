import { fromTypeormIsolationLevel } from '../dialect';
import type {
  IsolationLevel as CoreIsolationLevel,
  Propagation as CorePropagation,
} from '../options';

export type DataSourceName = string;

export enum IsolationLevel {
  READ_UNCOMMITTED = 'READ UNCOMMITTED',
  READ_COMMITTED = 'READ COMMITTED',
  REPEATABLE_READ = 'REPEATABLE READ',
  SERIALIZABLE = 'SERIALIZABLE',
}

export enum Propagation {
  MANDATORY = 'MANDATORY',
  NESTED = 'NESTED',
  NEVER = 'NEVER',
  NOT_SUPPORTED = 'NOT_SUPPORTED',
  REQUIRED = 'REQUIRED',
  REQUIRES_NEW = 'REQUIRES_NEW',
  SUPPORTS = 'SUPPORTS',
}

export enum StorageDriver {
  AUTO = 'AUTO',
  CLS_HOOKED = 'CLS_HOOKED',
  ASYNC_LOCAL_STORAGE = 'ASYNC_LOCAL_STORAGE',
}

export interface WrapInTransactionOptions {
  connectionName?: DataSourceName;
  propagation?: Propagation;
  isolationLevel?: IsolationLevel;
  name?: string | symbol;
}

const corePropagations: Record<Propagation, CorePropagation> = {
  [Propagation.MANDATORY]: 'mandatory',
  [Propagation.NESTED]: 'nested',
  [Propagation.NEVER]: 'never',
  [Propagation.NOT_SUPPORTED]: 'notSupported',
  [Propagation.REQUIRED]: 'required',
  [Propagation.REQUIRES_NEW]: 'requiresNew',
  [Propagation.SUPPORTS]: 'supports',
};

const toCorePropagation = (propagation: Propagation | undefined) => {
  if (!propagation) return undefined;

  const unknownForTheCoreToReject = propagation as string as CorePropagation;
  return corePropagations[propagation] ?? unknownForTheCoreToReject;
};

const toCoreIsolationLevel = (level: IsolationLevel | undefined) => {
  const unknownForTheCoreToReject = level as string as CoreIsolationLevel;

  return fromTypeormIsolationLevel(level) ?? unknownForTheCoreToReject;
};

export const toCoreOptions = ({ propagation, isolationLevel }: WrapInTransactionOptions) => ({
  propagation: toCorePropagation(propagation),
  isolationLevel: toCoreIsolationLevel(isolationLevel),
});
