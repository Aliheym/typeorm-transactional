import { type DynamicModule, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { DataSourceOptions } from 'typeorm';
import { TransactionalModule, type TransactionalModuleOptions } from 'typeorm-transactional/nest';
import { ReportsService } from './reports.service';
import { RequestVisitsService } from './request-visits.service';
import { StartupModule } from './startup.module';
import { Visit } from './visit.entity';
import { VisitsController } from './visits.controller';
import { VisitsModule } from './visits.module';

export interface AppOptions {
  database: DataSourceOptions;
  reportingDatabase: DataSourceOptions;
  transactional?: TransactionalModuleOptions;
}

const schema = { entities: [Visit], synchronize: true, retryAttempts: 0 };

@Module({})
export class AppModule {
  static with({ database, reportingDatabase, transactional }: AppOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        StartupModule,
        VisitsModule,
        TransactionalModule.forRoot(transactional),
        TypeOrmModule.forRoot({ ...database, ...schema }),
        TypeOrmModule.forRoot({ ...reportingDatabase, ...schema, name: 'reporting' }),
        TypeOrmModule.forFeature([Visit], 'reporting'),
      ],
      controllers: [VisitsController],
      providers: [RequestVisitsService, ReportsService],
    };
  }
}
