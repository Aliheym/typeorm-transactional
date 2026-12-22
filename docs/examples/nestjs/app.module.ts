import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TransactionalModule } from 'typeorm-transactional/nest';

import { OrdersModule } from './orders.module';

const databaseOptions = {
  type: 'postgres',
  url: 'postgres://postgres:postgres@localhost:5432/shop',
  autoLoadEntities: true,
} as const;

// #region example
@Module({
  imports: [
    TypeOrmModule.forRoot(databaseOptions),
    TransactionalModule.forRoot(),
    OrdersModule,
  ],
})
export class AppModule {}
// #endregion example
