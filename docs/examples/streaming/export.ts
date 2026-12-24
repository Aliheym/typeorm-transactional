import { createWriteStream } from 'node:fs';
import type { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { runInTransaction } from 'typeorm-transactional';

import { orders } from '../shop';

// #region rows
const openOrders = () =>
  orders.createQueryBuilder('o').select('o.item', 'item').stream();
// #endregion rows

// #region lines
async function* toLines(rows: AsyncIterable<{ item: string }>) {
  for await (const row of rows) yield `${row.item}\n`;
}
// #endregion lines

// #region returned
export async function getOrders() {
  return runInTransaction(async () => openOrders());
}
// #endregion returned

// #region export
export async function exportOrders(destination: Writable) {
  await runInTransaction(
    async () => {
      const rows = await openOrders();
      await pipeline(rows, toLines, destination);
    },
    { readOnly: true },
  );
}
// #endregion export

// #region call
export async function exportToFile() {
  await exportOrders(createWriteStream('orders.txt'));
}
// #endregion call

// #region not-supported
export async function getOrdersStream() {
  return runInTransaction(async () => openOrders(), {
    propagation: 'notSupported',
  });
}
// #endregion not-supported
