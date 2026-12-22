import type { DataSource } from 'typeorm';

export const fakeDataSource = () =>
  ({
    options: { type: 'postgres' },
    isInitialized: false,
    createQueryRunner: () => undefined,
    destroy: async () => undefined,
    createEntityManager: () => ({ transaction: async () => undefined }),
    manager: { transaction: async () => undefined },
  }) as unknown as DataSource & { isInitialized: boolean };
