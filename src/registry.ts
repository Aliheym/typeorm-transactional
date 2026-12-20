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
let soleImplicit: DataSource | undefined;

const findSoleImplicit = () => {
  const implicit = [...registrations.entries()].filter(([, { implicit }]) => implicit);
  if (implicit.length !== 1) return undefined;

  const [[dataSource]] = implicit as [[DataSource, Registration]];
  return dataSource;
};

export const registrationOf = (dataSource: DataSource) => registrations.get(dataSource);

const registerAsNewest = (dataSource: DataSource, registration: Registration) => {
  registrations.delete(dataSource);
  registrations.set(dataSource, registration);
};

export const register = (dataSource: DataSource, registration: Registration) => {
  registerAsNewest(dataSource, registration);

  soleImplicit = findSoleImplicit();
};

export const unregister = (dataSource: DataSource) => {
  registrations.delete(dataSource);

  soleImplicit = findSoleImplicit();
};

export const soleImplicitDataSource = () => soleImplicit;

export const defaultsOf = (dataSource: DataSource): TransactionDefaults =>
  registrationOf(dataSource)?.defaults ?? {};

export const enlistsImplicitly = (dataSource: DataSource) =>
  registrationOf(dataSource)?.implicit ?? false;

export const describeDataSource = (dataSource: DataSource) => {
  const registration = registrationOf(dataSource);
  if (!registration) return 'an unregistered DataSource';

  return `DataSource '${registration.name}'`;
};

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

const resolveName = (name: string) => {
  const latest = dataSourcesNamed(name).at(-1);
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
