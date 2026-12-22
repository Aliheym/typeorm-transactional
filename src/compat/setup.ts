import type { DataSource } from 'typeorm';

import { latestDataSourceNamed } from '../registry';
import { disableTransactional, enableTransactional } from '../setup';
import { getTransactionalContext } from './context';
import { warnClsHookedRemoved } from './deprecations';
import { changeLegacyBehaviour, type LegacyBehaviour } from './legacy-behaviour';
import { type DataSourceName, StorageDriver } from './options';

export interface TypeormTransactionalOptions {
  /** @deprecated Has no effect since 1.0. */
  maxHookHandlers: number;
  /** @deprecated Has no effect since 1.0: AsyncLocalStorage is always used. */
  storageDriver: StorageDriver;
  legacy: Partial<LegacyBehaviour>;
}

export interface AddTransactionalDataSourceInput {
  name?: DataSourceName;
  dataSource: DataSource;
  /** @deprecated Has no effect since 1.0: `DataSource` methods always take part in transactions. */
  patch?: boolean;
}

export const initializeTransactionalContext = ({
  storageDriver,
  legacy = {},
}: Partial<TypeormTransactionalOptions> = {}) => {
  if (storageDriver === StorageDriver.CLS_HOOKED) warnClsHookedRemoved();

  changeLegacyBehaviour(legacy);

  return getTransactionalContext();
};

export const addTransactionalDataSource = (
  input: AddTransactionalDataSourceInput | DataSource,
): DataSource => {
  const { name, dataSource } =
    'dataSource' in input ? input : { name: 'default', dataSource: input };
  enableTransactional(dataSource, { name });

  return dataSource;
};

export const getDataSourceByName = (name: DataSourceName) => latestDataSourceNamed(name);

export const deleteDataSourceByName = (name: DataSourceName) => {
  const dataSource = latestDataSourceNamed(name);
  if (!dataSource) return false;

  disableTransactional(dataSource);

  return true;
};
