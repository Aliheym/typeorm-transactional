import { DataSource, QueryRunner } from 'typeorm';

const abortsTransactionOnFailedStatement = (dataSource: DataSource) =>
  dataSource.options.type === 'postgres';

export const trackFailedStatements = (dataSource: DataSource, queryRunner?: QueryRunner) => {
  if (!queryRunner || !abortsTransactionOnFailedStatement(dataSource)) {
    return { lastStatementFailed: () => false, stop: () => undefined };
  }

  const originalQuery = queryRunner.query;
  let lastStatementFailed = false;

  queryRunner.query = function (this: QueryRunner, ...args: Parameters<QueryRunner['query']>) {
    return (originalQuery.apply(this, args) as Promise<unknown>).then(
      (result) => {
        lastStatementFailed = false;
        return result;
      },
      (error: unknown) => {
        lastStatementFailed = true;
        throw error;
      },
    );
  } as QueryRunner['query'];

  return {
    lastStatementFailed: () => lastStatementFailed,
    stop: () => {
      queryRunner.query = originalQuery;
    },
  };
};
