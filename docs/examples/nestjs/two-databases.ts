import { Injectable, Module } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';
import { TransactionalModule } from 'typeorm-transactional/nest';

import { Order } from '../getting-started/entities';

// #region service
@Injectable()
export class ReportsService {
  constructor(
    @InjectRepository(Order, 'reporting')
    private readonly orders: Repository<Order>,
  ) {}

  @Transactional('reporting')
  async archive(item: string) {
    await this.orders.save({ item });
  }
}
// #endregion service

const shopOptions = {
  type: 'postgres',
  database: 'shop',
  autoLoadEntities: true,
} as const;

const reportsOptions = {
  type: 'postgres',
  database: 'reports',
  autoLoadEntities: true,
} as const;

// #region module
@Module({
  imports: [
    TypeOrmModule.forRoot(shopOptions),
    TypeOrmModule.forRoot({ ...reportsOptions, name: 'reporting' }),
    TypeOrmModule.forFeature([Order], 'reporting'),
    TransactionalModule.forRoot({
      dataSources: {
        default: {},
        reporting: {},
      },
    }),
  ],
  providers: [ReportsService],
})
export class AppModule {}
// #endregion module
