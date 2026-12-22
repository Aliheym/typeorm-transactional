import type { BeforeApplicationShutdown, DynamicModule, FactoryProvider } from '@nestjs/common';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';

import type { EnableTransactionalOptions } from '../options';
import { disableTransactionalOnceDestroyed, enableTransactional } from '../setup';

type DataSourceOptions = Omit<EnableTransactionalOptions, 'name'>;

export interface TransactionalModuleOptions {
  /** Keyed by the TypeORM connection name. An existing `default` one takes part even when unlisted. */
  dataSources?: Record<string, DataSourceOptions>;
}

class EnabledDataSource implements BeforeApplicationShutdown {
  constructor(
    private readonly dataSource: DataSource,
    options: EnableTransactionalOptions,
  ) {
    enableTransactional(dataSource, options);
  }

  beforeApplicationShutdown() {
    disableTransactionalOnceDestroyed(this.dataSource);
  }
}

const enabledDataSourceProvider = (
  name: string,
  options: DataSourceOptions,
  optional = false,
): FactoryProvider => ({
  provide: Symbol(`typeorm-transactional: ${name}`),
  inject: [{ token: getDataSourceToken(name), optional }],
  useFactory: (dataSource?: DataSource) =>
    dataSource && new EnabledDataSource(dataSource, { ...options, name }),
});

export class TransactionalModule {
  static forRoot({ dataSources }: TransactionalModuleOptions = {}): DynamicModule {
    const listed = Object.entries(dataSources ?? {}).map(([name, options]) =>
      enabledDataSourceProvider(name, options),
    );
    if (dataSources?.default) return { module: TransactionalModule, providers: listed };

    const isOptional = listed.length > 0;
    const unlistedDefault = enabledDataSourceProvider('default', {}, isOptional);

    return { module: TransactionalModule, providers: [unlistedDefault, ...listed] };
  }
}
