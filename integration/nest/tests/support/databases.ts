import { basename } from 'node:path';
import { Client } from 'pg';
import type { DataSourceOptions } from 'typeorm';
import { afterAll, beforeAll, expect } from 'vitest';

const connection = {
  host: process.env.TEST_DATABASE_HOST ?? 'localhost',
  port: Number(process.env.TEST_DATABASE_PORT ?? 5435),
  password: 'postgres',
};

const query = async (database: string, sql: string) => {
  const client = new Client({ ...connection, user: 'postgres', database });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
};

const optionsFor = (database: string): DataSourceOptions => ({
  type: 'postgres',
  ...connection,
  username: 'postgres',
  database,
});

export const useDatabases = () => {
  const testFile = basename(expect.getState().testPath ?? 'unknown', '.test.ts');
  const prefix = `nest_${testFile.replaceAll('-', '_')}`;
  const main = `${prefix}_main`;
  const reporting = `${prefix}_reporting`;
  const names = [main, reporting];

  const dropAll = async () => {
    for (const name of names) await query('postgres', `DROP DATABASE IF EXISTS ${name}`);
  };

  beforeAll(async () => {
    await dropAll();
    for (const name of names) await query('postgres', `CREATE DATABASE ${name}`);
  });

  afterAll(dropAll);

  return {
    options: { database: optionsFor(main), reportingDatabase: optionsFor(reporting) },
    savedPages: async () => {
      const { rows } = await query(main, 'SELECT page FROM visit ORDER BY page');

      return rows.map(({ page }) => page as string);
    },
    clear: () => query(main, 'TRUNCATE visit'),
  };
};
