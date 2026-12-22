import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Order, Payment } from '../getting-started/entities';
import { OrdersService } from './orders.service';
import { PaymentsService } from './payments.service';

@Module({
  imports: [TypeOrmModule.forFeature([Order, Payment])],
  providers: [OrdersService, PaymentsService],
})
export class OrdersModule {}
