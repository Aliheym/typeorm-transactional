import type { DataSource } from 'typeorm';

import {
  DataSourceNameTakenError,
  TransactionalNotEnabledError,
  UnknownDataSourceError,
} from './errors';
import type { DataSourceReference, TransactionDefaults } from './options';
import { isTestingMode } from './testing-mode';

export interface Registration {
  name: string;
  implicit: boolean;
  defaults: TransactionDefaults;
  uninstallSeam: () => void;
}

const registrations = new Map<DataSource, Registration>();

export const registrationOf = (dataSource: DataSource) => registrations.get(dataSource);

const registerAsNewest = (dataSource: DataSource, registration: Registration) => {
  registrations.delete(dataSource);
  registrations.set(dataSource, registration);
};

export const register = (dataSource: DataSource, registration: Registration) => {
  registerAsNewest(dataSource, registration);
};

export const unregister = (dataSource: DataSource) => {
  registrations.delete(dataSource);
};

const implicitDataSources = () =>
  [...registrations.entries()]
    .filter(([, registration]) => registration.implicit)
    .map(([dataSource]) => dataSource);

const onlyOne = (dataSources: DataSource[]) => {
  if (dataSources.length !== 1) return undefined;

  return dataSources[0];
};

export const soleImplicitDataSource = () => {
  const implicit = implicitDataSources();
  if (implicit.length === 1) return implicit[0];

  return onlyOne(implicit.filter((dataSource) => dataSource.isInitialized));
};

export const defaultsOf = (dataSource: DataSource): TransactionDefaults =>
  registrationOf(dataSource)?.defaults ?? {};

export const enlistsImplicitly = (dataSource: DataSource) =>
  registrationOf(dataSource)?.implicit ?? false;

export const describeDataSource = (dataSource: DataSource) => {
  const registration = registrationOf(dataSource);
  if (!registration) return 'an unregistered DataSource';

  return `DataSource '${registration.name}'`;
};

export const nameOf = (dataSource: DataSource) => registrationOf(dataSource)?.name;

const dataSourcesNamed = (name: string) =>
  [...registrations.entries()]
    .filter(([, registration]) => registration.name === name)
    .map(([dataSource]) => dataSource);

export const assertNameFree = (name: string, dataSource: DataSource) => {
  const isOtherInitialized = (holder: DataSource) => holder !== dataSource && holder.isInitialized;

  const nameIsTaken = dataSourcesNamed(name).some(isOtherInitialized);
  if (nameIsTaken) throw new DataSourceNameTakenError(name);
};

const registeredNames = () => [...registrations.values()].map(({ name }) => name);

export const latestDataSourceNamed = (name: string) => dataSourcesNamed(name).at(-1);

export const hasSeveralDataSources = () => registrations.size > 1;

const resolveName = (name: string) => {
  const latest = latestDataSourceNamed(name);
  if (!latest) throw new UnknownDataSourceError(`named '${name}'`, registeredNames());

  assertNameFree(name, latest);

  return latest;
};

export const resolveDataSource = (reference: DataSourceReference): DataSource => {
  if (typeof reference === 'string') return resolveName(reference);

  if (!registrations.has(reference)) {
    throw new UnknownDataSourceError('passed', registeredNames());
  }

  return reference;
};

export const isDataSourceFreeTestRun = () => registrations.size === 0 && isTestingMode();

export const assertAnyDataSourceEnabled = () => {
  const runsWithoutDataSources = registrations.size === 0 && !isTestingMode();
  if (runsWithoutDataSources) throw new TransactionalNotEnabledError();
};
