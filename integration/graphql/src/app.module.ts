import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo';
import { type DynamicModule, Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { DataSourceOptions } from 'typeorm';
import { TransactionalModule } from 'typeorm-transactional/nest';

import { HookLog } from './hook-log';
import { Site } from './site.entity';
import { SiteLoader } from './site-loader';
import { Visit } from './visit.entity';
import { VisitsResolver } from './visits.resolver';

@Module({})
export class AppModule {
  static with(database: DataSourceOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        TransactionalModule.forRoot(),
        TypeOrmModule.forRoot({
          ...database,
          entities: [Site, Visit],
          synchronize: true,
          retryAttempts: 0,
        }),
        TypeOrmModule.forFeature([Site, Visit]),
        GraphQLModule.forRoot<ApolloDriverConfig>({ driver: ApolloDriver, autoSchemaFile: true }),
      ],
      providers: [VisitsResolver, SiteLoader, HookLog],
    };
  }
}
