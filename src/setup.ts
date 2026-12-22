import type { DataSource } from 'typeorm';

import { UnsupportedDataSourceError } from './errors';
import type { EnableTransactionalOptions } from './options';
import { replaceOwnProperty } from './own-property';
import { assertNameFree, register, registrationOf, unregister } from './registry';
import { installSeam } from './seam';
import { assertValidDefaults } from './validate-options';

const defaultName = 'default';

const assertSupported = (dataSource: DataSource) => {
  const { type } = dataSource.options;
  if (type === 'mongodb') throw new UnsupportedDataSourceError(type);
};

export const enableTransactional = (
  dataSource: DataSource,
  { name = defaultName, implicit = true, ...defaults }: EnableTransactionalOptions = {},
): void => {
  assertSupported(dataSource);
  assertNameFree(name, dataSource);
  assertValidDefaults(defaults);

  const uninstallSeam = registrationOf(dataSource)?.uninstallSeam ?? installSeam(dataSource);

  register(dataSource, { name, implicit, defaults, uninstallSeam });
};

export const disableTransactional = (dataSource: DataSource): void => {
  registrationOf(dataSource)?.uninstallSeam();

  unregister(dataSource);
};

// Disabled any earlier, a transaction that is still running would autocommit its next queries.
export const disableTransactionalOnceDestroyed = (dataSource: DataSource): void => {
  if (!dataSource.isInitialized) {
    disableTransactional(dataSource);
    return;
  }

  const destroy = dataSource.destroy.bind(dataSource);
  const restoreDestroy = replaceOwnProperty(dataSource, 'destroy', async () => {
    await destroy();

    restoreDestroy();
    disableTransactional(dataSource);
  });
};
