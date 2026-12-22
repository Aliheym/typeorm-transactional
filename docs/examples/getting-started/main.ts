import { dataSource } from './data-source';
import { Order } from './entities';
import { placeOrder } from './orders';

await dataSource.initialize();

await placeOrder('Keyboard', 80);

try {
  await placeOrder('Piano', 5000);
} catch (error) {
  console.log(String(error));
}

console.log(await dataSource.getRepository(Order).find());

await dataSource.destroy();
