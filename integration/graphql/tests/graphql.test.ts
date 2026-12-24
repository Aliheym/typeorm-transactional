import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { useDatabase } from '../../shared/database';
import { numberedPages } from '../../shared/numbered-pages';
import { AppModule } from '../src/app.module';
import { HookLog } from '../src/hook-log';

const database = useDatabase();

interface GraphqlResult {
  data: Record<string, unknown> | null;
  errors?: { message: string }[];
}

describe('GraphQL operations on NestJS with Apollo', () => {
  let app: INestApplication;
  let hookLog: string[];

  beforeAll(async () => {
    const testingModule = await Test.createTestingModule({
      imports: [AppModule.with(database.options)],
    }).compile();
    app = testingModule.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');

    hookLog = app.get(HookLog).entries;
  });

  afterAll(() => app.close());

  beforeEach(async () => {
    await database.clear();
    hookLog.length = 0;
  });

  const send = async (query: string) => {
    const response = await fetch(`${await app.getUrl()}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    });

    return (await response.json()) as GraphqlResult;
  };

  it('commits a mutation and runs its hooks before the result is sent', async () => {
    const result = await send(
      'mutation { recordVisit(page: "home", site: "commits") { page site { name } } }',
    );

    expect(result.data).toEqual({ recordVisit: { page: 'home', site: { name: 'commits' } } });
    expect(hookLog).toEqual(['committed home']);
    expect(await database.savedPages()).toEqual(['home']);
  });

  it('keeps an earlier mutation of the same request when a later one fails', async () => {
    const result = await send(`mutation {
      first: recordVisit(page: "home", site: "earlier") { page }
      second: recordVisitThenFail(page: "about", site: "later") { page }
    }`);

    expect(result.errors?.map(({ message }) => message)).toEqual(['failed after recording about']);
    expect(hookLog).toEqual(['committed home', 'rolled back about']);
    expect(await database.savedPages()).toEqual(['home']);
  });

  it('loads uncommitted rows through a DataLoader inside a transaction', async () => {
    const result = await send('mutation { countLoadedNewSites(names: ["loader a", "loader b"]) }');

    expect(result).toEqual({ data: { countLoadedNewSites: 2 } });
  });

  it('keeps 50 concurrent requests apart', async () => {
    const pages = numberedPages(25);

    await Promise.all(
      pages.flatMap((page) => [
        send(`mutation { recordVisit(page: "${page}", site: "${page}") { page } }`),
        send(`mutation { recordVisitThenFail(page: "failing", site: "failing ${page}") { page } }`),
      ]),
    );

    expect(await database.savedPages()).toEqual(pages);
  });
});
