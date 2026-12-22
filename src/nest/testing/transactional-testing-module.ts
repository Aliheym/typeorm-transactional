import type { DynamicModule, OnApplicationShutdown } from '@nestjs/common';

import {
  disableTransactionalTesting,
  enableTransactionalTesting,
  type TransactionalTesting,
  type TransactionalTestingOptions,
} from '../../testing';

export class TransactionalTestingHooks implements TransactionalTesting, OnApplicationShutdown {
  readonly #testing: TransactionalTesting;

  constructor(options?: TransactionalTestingOptions) {
    this.#testing = enableTransactionalTesting(options);
  }

  flushCommitHooks() {
    return this.#testing.flushCommitHooks();
  }

  flushRollbackHooks(error?: unknown) {
    return this.#testing.flushRollbackHooks(error);
  }

  onApplicationShutdown() {
    disableTransactionalTesting();
  }
}

export class TransactionalTestingModule {
  static forRoot(options?: TransactionalTestingOptions): DynamicModule {
    return {
      module: TransactionalTestingModule,
      global: true,
      providers: [
        {
          provide: TransactionalTestingHooks,
          useFactory: () => new TransactionalTestingHooks(options),
        },
      ],
      exports: [TransactionalTestingHooks],
    };
  }
}
