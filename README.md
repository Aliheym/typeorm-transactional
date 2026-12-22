# typeorm-transactional

[![npm version](https://img.shields.io/npm/v/typeorm-transactional/next.svg?style=flat)](https://www.npmjs.com/package/typeorm-transactional)

Transactions for your existing TypeORM code, with no transaction object to pass around.

You save an order, you charge the card, the card is declined. Now there's an order nobody paid for. Wrap both in a transaction and it's all or nothing, without changing the functions you already have.

> 1.0 is a release candidate. Without `@next`, npm still installs 0.6, the current stable version: see [its README](https://github.com/Aliheym/typeorm-transactional/tree/0.6.x#readme). Coming from 0.x? [The migration guide](https://aliheym.github.io/typeorm-transactional/migration) shows what to change.

## Install

```sh
npm install typeorm-transactional@next
```

You need Node.js 22.13 or later and TypeORM 0.3.10 or later, including 1.x.

## Use it

Switch it on once, where you create your DataSource:

```ts
import { enableTransactional } from 'typeorm-transactional';

enableTransactional(dataSource);
```

Then wrap the work that belongs together:

```ts
import { runInTransaction } from 'typeorm-transactional';

await runInTransaction(async () => {
  const order = await orders.save({ item: 'Piano' });
  await chargeCard(order.id, 5000);
});
```

Card declined? The order is gone too. `orders` is your normal repository, and `chargeCard` doesn't need to know it's in a transaction.

## With NestJS

Import the module next to your `TypeOrmModule`:

```ts
import { TransactionalModule } from 'typeorm-transactional/nest';

@Module({
  imports: [TypeOrmModule.forRoot(options), TransactionalModule.forRoot()],
})
export class AppModule {}
```

And decorate the method:

```ts
import { Transactional } from 'typeorm-transactional';

@Transactional()
async placeOrder(item: string, price: number) {
  const order = await this.orders.save({ item });
  await this.payments.chargeCard(order.id, price);
}
```

It works with NestJS 9 to 12.

## Documentation

- [Getting started](https://aliheym.github.io/typeorm-transactional/getting-started)
- [NestJS](https://aliheym.github.io/typeorm-transactional/nestjs)
- [Moving from 0.x to 1.0](https://aliheym.github.io/typeorm-transactional/migration)
- [Changelog](CHANGELOG.md)

## Credits

This project started as a fork of [typeorm-transactional-cls-hooked](https://github.com/odavid/typeorm-transactional-cls-hooked) by Ohad David. Thanks to Ohad and everyone who contributed to it.

[MIT license](LICENSE.txt)
