import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';

import { startingIsolationLevelOf } from '../../src/dialect';

const driverOfTypeormOne = { supportedIsolationLevels: ['READ COMMITTED', 'SERIALIZABLE'] };
const driverOfTypeormZeroThree = {};

const dataSourceWith = (options: object, driver: object) =>
  ({ options, driver }) as unknown as DataSource;

describe('the isolation level a transaction has when no call chose one', () => {
  it('is the level set on the DataSource when TypeORM starts every transaction at it', () => {
    const options = { type: 'postgres', isolationLevel: 'SERIALIZABLE' };
    const dataSource = dataSourceWith(options, driverOfTypeormOne);

    expect(startingIsolationLevelOf(dataSource)).toBe('serializable');
  });

  it('is the database default when TypeORM 0.3 ignores a level set on the DataSource', () => {
    const options = { type: 'postgres', isolationLevel: 'SERIALIZABLE' };
    const dataSource = dataSourceWith(options, driverOfTypeormZeroThree);

    expect(startingIsolationLevelOf(dataSource)).toBe('readCommitted');
  });

  it('follows a level the DataSource gets later', () => {
    const options = { type: 'postgres', isolationLevel: 'SERIALIZABLE' };
    const dataSource = dataSourceWith(options, driverOfTypeormOne);
    expect(startingIsolationLevelOf(dataSource)).toBe('serializable');

    options.isolationLevel = 'READ COMMITTED';

    expect(startingIsolationLevelOf(dataSource)).toBe('readCommitted');
  });

  it('is the database default when the DataSource sets none', () => {
    const dataSource = dataSourceWith({ type: 'mysql' }, driverOfTypeormOne);

    expect(startingIsolationLevelOf(dataSource)).toBe('repeatableRead');
  });

  it('is unknown when the DataSource sets a level outside the four standard ones', () => {
    const options = { type: 'mssql', isolationLevel: 'SNAPSHOT' };
    const dataSource = dataSourceWith(options, { supportedIsolationLevels: ['SNAPSHOT'] });

    expect(startingIsolationLevelOf(dataSource)).toBeUndefined();
  });
});
