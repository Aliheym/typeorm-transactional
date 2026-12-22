import { DataSource } from 'typeorm';
import { enableTransactional } from 'typeorm-transactional';

import { Order, Payment } from './entities';

export const dataSource = new DataSource({
  type: 'postgres',
  url: 'postgres://postgres:postgres@localhost:5432/shop',
  entities: [Order, Payment],
  synchronize: true,
});

enableTransactional(dataSource);
