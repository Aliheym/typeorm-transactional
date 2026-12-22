import { expect, it, vi } from 'vitest';

vi.mock('@nestjs/typeorm', () => {
  throw new Error("Cannot find module '@nestjs/typeorm'");
});

it('loads /nest when @nestjs/typeorm is installed where the library cannot find it', async () => {
  const { TransactionalModule } = await import('../../src/nest');

  expect(TransactionalModule.forRoot().providers).toHaveLength(1);
});
