import { DataSource, type DataSourceOptions } from 'typeorm';
import { enableTransactional } from 'typeorm-transactional';

import { Visit } from './visit.entity';

export const connect = async (database: DataSourceOptions) => {
  const dataSource = new DataSource({ ...database, entities: [Visit], synchronize: true });
  enableTransactional(dataSource);

  return dataSource.initialize();
};
