import { DataSource, EntitySchema } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect } from 'vitest';

import { database } from './support/database';
import { change, same, scenario } from './support/intent';
import { Abort, expectToAbort, swallow } from './support/outcomes';
import { byVersion, subject } from './support/subject';

const { runInTransaction, afterCommit } = subject;

interface Author {
  id: number;
  name: string;
  books: Promise<Book[]>;
}

interface Book {
  id: number;
  title: string;
  authorId: number | null;
  author: Promise<Author | null>;
  tags: Promise<Tag[]>;
}

interface Tag {
  id: number;
  name: string;
}

const AuthorSchema = new EntitySchema<Author>({
  name: 'Author',
  columns: {
    id: { type: Number, primary: true, generated: 'increment' },
    name: { type: String },
  },
  relations: {
    books: { type: 'one-to-many', target: 'Book', inverseSide: 'author', lazy: true },
  },
});

const BookSchema = new EntitySchema<Book>({
  name: 'Book',
  columns: {
    id: { type: Number, primary: true, generated: 'increment' },
    title: { type: String },
    authorId: { type: Number, nullable: true },
  },
  relations: {
    author: {
      type: 'many-to-one',
      target: 'Author',
      inverseSide: 'books',
      joinColumn: { name: 'authorId' },
      lazy: true,
    },
    tags: { type: 'many-to-many', target: 'Tag', joinTable: true, lazy: true },
  },
});

const TagSchema = new EntitySchema<Tag>({
  name: 'Tag',
  columns: {
    id: { type: Number, primary: true, generated: 'increment' },
    name: { type: String },
  },
});

const databaseName = `semantics_lazy_relations_${process.pid}`;
let dataSource: DataSource;

beforeAll(async () => {
  await database.createDatabase(databaseName);

  dataSource = new DataSource({
    ...database.dataSourceOptions(databaseName),
    entities: [AuthorSchema, BookSchema, TagSchema],
    synchronize: true,
  });
  await dataSource.initialize();
  subject.enableTransactional(dataSource, 'default');
});

const authors = () => dataSource.getRepository(AuthorSchema);
const books = () => dataSource.getRepository(BookSchema);
const tags = () => dataSource.getRepository(TagSchema);

const authorNamed = (name: string) => authors().findOneByOrFail({ name });
const bookTitled = (title: string) => books().findOneByOrFail({ title });

const writeBook = async (title: string) => {
  const { id } = await authorNamed('Ann');
  await books().insert({ title, authorId: id });
};

const titlesBy = async (author: Author) => {
  const written = await author.books;

  return written.map(({ title }) => title).sort();
};

beforeEach(async () => {
  await books().createQueryBuilder().delete().execute();
  await authors().createQueryBuilder().delete().execute();
  await tags().createQueryBuilder().delete().execute();

  await authors().insert({ name: 'Ann' });
  await writeBook('first');
});

afterAll(async () => {
  await dataSource.destroy();
  await database.dropDatabase(databaseName);
});

const readsOutside = change(
  '§5',
  '0.6 loads the relation on another connection, outside the transaction; 1.0 loads it inside',
  { compat: '1.0' },
);

const titlesSeenByOlderEntity = () => byVersion({ '0.6': ['first'], '1.0': ['first', 'second'] });

describe('lazy relations', () => {
  scenario(
    'L01',
    'a lazy relation of an entity loaded before the transaction sees its uncommitted writes',
    readsOutside,
    async () => {
      const author = await authorNamed('Ann');

      await expectToAbort(async () => {
        await writeBook('second');

        expect(await titlesBy(author)).toEqual(titlesSeenByOlderEntity());
      });
    },
  );

  scenario(
    'L02',
    'a lazy relation of an entity loaded inside the transaction sees its uncommitted writes',
    same,
    async () => {
      await expectToAbort(async () => {
        const author = await authorNamed('Ann');
        await writeBook('second');

        expect(await titlesBy(author)).toEqual(['first', 'second']);
      });
    },
  );

  scenario(
    'L03',
    'a lazy many-to-one and many-to-many relation load inside the transaction',
    same,
    async () => {
      await expectToAbort(async () => {
        const tag = await tags().save({ name: 'new' });
        const book = await bookTitled('first');
        await books().createQueryBuilder().relation('tags').of(book).add(tag);
        await authors().update({ name: 'Ann' }, { name: 'Bea' });

        expect(await book.author).toMatchObject({ name: 'Bea' });
        expect(await book.tags).toMatchObject([{ name: 'new' }]);
      });
    },
  );

  scenario(
    'L04',
    'a lazy relation of an entity returned from a committed transaction still loads',
    same,
    async () => {
      const author = await runInTransaction(() => authorNamed('Ann'));

      expect(await titlesBy(author)).toEqual(['first']);
    },
  );

  scenario(
    'L05',
    'a lazy relation of an entity that outlives a rolled back transaction still loads',
    same,
    async () => {
      let author: Author | undefined;
      await expectToAbort(async () => {
        author = await authorNamed('Ann');
      });

      expect(await titlesBy(author as Author)).toEqual(['first']);
    },
  );

  scenario(
    'L06',
    'a lazy relation of an entity loaded in an earlier transaction sees the writes of the current one',
    readsOutside,
    async () => {
      const author = await runInTransaction(() => authorNamed('Ann'));

      await expectToAbort(async () => {
        await writeBook('second');

        expect(await titlesBy(author)).toEqual(titlesSeenByOlderEntity());
      });
    },
  );

  scenario(
    'L07',
    'a lazy relation of an entity loaded in a NESTED call loads after that call rolled back',
    same,
    async () => {
      await runInTransaction(async () => {
        let author: Author | undefined;
        const loadThenFail = async () => {
          author = await authorNamed('Ann');
          await writeBook('undone');
          throw new Abort();
        };
        await swallow(runInTransaction(loadThenFail, { propagation: 'nested' }));

        expect(await titlesBy(author as Author)).toEqual(['first']);
      });
    },
  );

  scenario('L08', 'a lazy relation loads inside an afterCommit hook', same, async () => {
    const { promise: titles, resolve } = Promise.withResolvers<string[]>();

    await runInTransaction(async () => {
      const author = await authorNamed('Ann');
      afterCommit(() => resolve(titlesBy(author)));
    });

    expect(await titles).toEqual(['first']);
  });

  scenario('L09', 'saving a lazy relation rolls back with the transaction', same, async () => {
    await expectToAbort(async () => {
      const book = await bookTitled('first');
      const author = await authors().save({ name: 'Bea' });
      book.author = Promise.resolve(author);
      await books().save(book);
    });

    const book = await bookTitled('first');
    expect(await book.author).toMatchObject({ name: 'Ann' });
  });

  scenario(
    'L10',
    'two lazy relations loaded at once stay inside the transaction',
    same,
    async () => {
      await expectToAbort(async () => {
        const [author, book] = await Promise.all([authorNamed('Ann'), bookTitled('first')]);
        await writeBook('second');
        await authors().update({ name: 'Ann' }, { name: 'Bea' });

        const [titles, writer] = await Promise.all([titlesBy(author), book.author]);
        expect(titles).toEqual(['first', 'second']);
        expect(writer).toMatchObject({ name: 'Bea' });
      });
    },
  );
});
