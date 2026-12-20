import type { DataSource } from 'typeorm';

import { UnsupportedDataSourceError } from './errors';
import type { EnableTransactionalOptions } from './options';
import { assertNameFree, register, registrationOf, unregister } from './registry';
import { installSeam } from './seam';
import { assertValidOptions } from './validate-options';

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
  assertValidOptions(defaults);

  const uninstallSeam = registrationOf(dataSource)?.uninstallSeam ?? installSeam(dataSource);

  register(dataSource, { name, implicit, defaults, uninstallSeam });
};

export const disableTransactional = (dataSource: DataSource): void => {
  registrationOf(dataSource)?.uninstallSeam();

  unregister(dataSource);
};
