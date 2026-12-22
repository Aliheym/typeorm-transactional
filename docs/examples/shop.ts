import {
  Column,
  DataSource,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { enableTransactional } from 'typeorm-transactional';

import { Order, Payment } from './getting-started/entities';

@Entity()
export class Attempt {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column('text')
  item!: string;
}

@Entity()
export class Gift {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column('int')
  orderId!: number;
}

@Entity()
export class Product {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column('text')
  name!: string;

  @Column('int')
  stock!: number;
}

export const dataSource = new DataSource({
  type: 'postgres',
  url: 'postgres://postgres:postgres@localhost:5432/shop',
  entities: [Order, Payment, Attempt, Gift, Product],
  synchronize: true,
});

enableTransactional(dataSource);

export const orders = dataSource.getRepository(Order);
export const payments = dataSource.getRepository(Payment);
export const attempts = dataSource.getRepository(Attempt);
export const gifts = dataSource.getRepository(Gift);
export const products = dataSource.getRepository(Product);

export async function chargeCard(orderId: number, price: number) {
  if (price > 1000) throw new Error('Card declined');

  await payments.save({ orderId, amount: price });
}
