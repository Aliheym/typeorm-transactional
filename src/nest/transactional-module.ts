import type { BeforeApplicationShutdown, DynamicModule, FactoryProvider } from '@nestjs/common';
import { DataSource } from 'typeorm';

import type { EnableTransactionalOptions } from '../options';
import { registrationOf } from '../registry';
import { disableTransactionalOnceDestroyed, enableTransactional } from '../setup';

type DataSourceOptions = Omit<EnableTransactionalOptions, 'name'>;

export interface TransactionalModuleOptions {
  /** Keyed by the TypeORM connection name. An existing `default` one takes part even when unlisted. */
  dataSources?: Record<string, DataSourceOptions>;
}

// Importing getDataSourceToken() fails in monorepos that install @nestjs/typeorm inside one app.
const dataSourceTokenOf = (name: string) => (name === 'default' ? DataSource : `${name}DataSource`);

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

const providerNameOf = (name: string) => Symbol(`typeorm-transactional: ${name}`);

const listedDataSource = (name: string, options: DataSourceOptions): FactoryProvider => ({
  provide: providerNameOf(name),
  inject: [dataSourceTokenOf(name)],
  useFactory: (dataSource: DataSource) => new EnabledDataSource(dataSource, { ...options, name }),
});

const unlistedDefaultDataSource = (optional: boolean): FactoryProvider => ({
  provide: providerNameOf('default'),
  inject: [{ token: dataSourceTokenOf('default'), optional }],
  useFactory: (dataSource?: DataSource) => {
    if (!dataSource) return undefined;

    const isEnabledElsewhere = registrationOf(dataSource) !== undefined;
    if (isEnabledElsewhere) return undefined;

    return new EnabledDataSource(dataSource, { name: 'default' });
  },
});

export class TransactionalModule {
  static forRoot({ dataSources }: TransactionalModuleOptions = {}): DynamicModule {
    const listed = Object.entries(dataSources ?? {}).map(([name, options]) =>
      listedDataSource(name, options),
    );
    if (dataSources?.default) return { module: TransactionalModule, providers: listed };

    const isOptional = listed.length > 0;

    return {
      module: TransactionalModule,
      providers: [unlistedDefaultDataSource(isOptional), ...listed],
    };
  }
}
