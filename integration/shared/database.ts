import { basename, dirname } from 'node:path';
import { Client } from 'pg';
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

const databaseNameFor = (label: string) => {
  const testPath = expect.getState().testPath ?? 'unknown/tests/unknown.test.ts';
  const app = basename(dirname(dirname(testPath)));
  const testFile = basename(testPath, '.test.ts');

  return `${app}_${testFile}_${label}`.replaceAll('-', '_');
};

export const useDatabase = (label = 'main') => {
  const name = databaseNameFor(label);
  const drop = () => query('postgres', `DROP DATABASE IF EXISTS ${name}`);

  beforeAll(async () => {
    await drop();
    await query('postgres', `CREATE DATABASE ${name}`);
  });

  afterAll(drop);

  return {
    options: { type: 'postgres' as const, ...connection, username: 'postgres', database: name },
    savedPages: async () => {
      const { rows } = await query(name, 'SELECT page FROM visit ORDER BY page');

      return rows.map(({ page }) => page as string);
    },
    fillWithLongPages: (count: number) =>
      query(
        name,
        `INSERT INTO visit (page) SELECT n || repeat('x', 1000) FROM generate_series(1, ${count}) n`,
      ),
    clear: () => query(name, 'TRUNCATE visit RESTART IDENTITY'),
  };
};

export type TestDatabase = ReturnType<typeof useDatabase>;
export type DatabaseOptions = TestDatabase['options'];
