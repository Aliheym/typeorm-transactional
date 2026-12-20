import {
  DataSource,
  EntitySchema,
  type EntitySubscriberInterface,
  EventSubscriber,
  type InsertEvent,
} from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect } from 'vitest';

import { database, type Observer } from './support/database';
import { same, scenario } from './support/intent';
import { Abort, swallowAbort } from './support/outcomes';
import { subject } from './support/subject';

const { runInTransaction } = subject;

interface Entry {
  id: number;
  label: string;
}

const EntrySchema = new EntitySchema<Entry>({
  name: 'Entry',
  tableName: 'ledger',
  columns: {
    id: { type: Number, primary: true, generated: 'increment' },
    label: { type: String, unique: true },
  },
});

type AuditVia = 'off' | 'beforeInsert:manager' | 'beforeInsert:queryRunner' | 'afterInsert:manager';

let auditVia: AuditVia = 'off';

const auditSql = "INSERT INTO ledger (label) VALUES ('audit')";

class AuditSubscriber implements EntitySubscriberInterface<Entry> {
  async beforeInsert(event: InsertEvent<Entry>) {
    if (auditVia === 'beforeInsert:manager') await event.manager.query(auditSql);
    if (auditVia === 'beforeInsert:queryRunner') await event.queryRunner.query(auditSql);
  }

  async afterInsert(event: InsertEvent<Entry>) {
    if (auditVia === 'afterInsert:manager') await event.manager.query(auditSql);
  }
}

EventSubscriber()(AuditSubscriber);

const databaseName = `semantics_subscriber_${process.pid}`;
let dataSource: DataSource;
let observer: Observer;

beforeAll(async () => {
  await database.createDatabase(databaseName);
  dataSource = new DataSource({
    ...database.dataSourceOptions(databaseName),
    entities: [EntrySchema],
    subscribers: [AuditSubscriber],
    synchronize: true,
  });
  await dataSource.initialize();
  subject.enableTransactional(dataSource, 'default');
  observer = await database.connectObserver(databaseName);
});

beforeEach(async () => {
  auditVia = 'off';
  await observer.truncate();
});

afterAll(async () => {
  await observer.close();
  await dataSource.destroy();
  await database.dropDatabase(databaseName);
});

const rollBackAfter = (work: () => Promise<unknown>) =>
  swallowAbort(
    runInTransaction(async () => {
      await work();
      throw new Abort();
    }),
  );

const repository = () => dataSource.getRepository(EntrySchema);

describe('writes made by a TypeORM subscriber roll back with the transaction', () => {
  scenario(
    'A34',
    'a beforeInsert subscriber writing through event.manager, when save() is the first statement',
    same,
    async () => {
      auditVia = 'beforeInsert:manager';

      await rollBackAfter(() => repository().save({ label: 'order' }));

      expect(await observer.labels()).toEqual([]);
    },
  );

  scenario(
    'A35',
    'a beforeInsert subscriber writing through event.manager, when insert() is the first statement',
    same,
    async () => {
      auditVia = 'beforeInsert:manager';

      await rollBackAfter(() => repository().insert({ label: 'order' }));

      expect(await observer.labels()).toEqual([]);
    },
  );

  scenario(
    'A36',
    'a beforeInsert subscriber writing through event.queryRunner, when save() is the first statement',
    same,
    async () => {
      auditVia = 'beforeInsert:queryRunner';

      await rollBackAfter(() => repository().save({ label: 'order' }));

      expect(await observer.labels()).toEqual([]);
    },
  );

  scenario(
    'A37',
    'the same beforeInsert subscriber after an earlier query in the transaction',
    same,
    async () => {
      auditVia = 'beforeInsert:manager';

      await rollBackAfter(async () => {
        await dataSource.query('SELECT 1');
        await repository().save({ label: 'order' });
      });

      expect(await observer.labels()).toEqual([]);
    },
  );

  scenario(
    'A38',
    'an afterInsert subscriber writing through event.manager, when save() is the first statement',
    same,
    async () => {
      auditVia = 'afterInsert:manager';

      await rollBackAfter(() => repository().save({ label: 'order' }));

      expect(await observer.labels()).toEqual([]);
    },
  );

  scenario(
    'A39',
    'a beforeInsert subscriber write inside a NESTED call that rolls back, after the outer already queried',
    same,
    async () => {
      auditVia = 'off';

      await runInTransaction(async () => {
        await dataSource.query('SELECT 1');
        auditVia = 'beforeInsert:manager';
        await swallowAbort(
          runInTransaction(
            async () => {
              await repository().save({ label: 'order' });
              throw new Abort();
            },
            { propagation: 'nested' },
          ),
        );
        auditVia = 'off';
      });

      expect(await observer.labels()).toEqual([]);
    },
  );
});
