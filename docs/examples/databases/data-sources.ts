import {
  Column,
  DataSource,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { enableTransactional } from 'typeorm-transactional';

import { dataSource } from '../shop';

@Entity()
export class Sale {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column('text')
  item!: string;
}

export const reporting = new DataSource({
  type: 'postgres',
  url: 'postgres://postgres:postgres@localhost:5432/reporting',
  entities: [Sale],
  synchronize: true,
});

// #region enable
enableTransactional(dataSource);
enableTransactional(reporting, { name: 'reporting' });
// #endregion enable

export const sales = reporting.getRepository(Sale);
