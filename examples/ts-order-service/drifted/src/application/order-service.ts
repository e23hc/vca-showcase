import { createOrder, type Order } from '../domain/order.js';
import { InMemoryOrderRepository } from '../infrastructure/order-repository.js';

export class OrderService {
  constructor(private readonly repository: InMemoryOrderRepository) {}

  placeOrder(id: string, customerId: string, totalCents: number): Order {
    const order = createOrder(id, customerId, totalCents);
    this.repository.save(order);
    return order;
  }

  listOrders(): readonly Order[] {
    return this.repository.listAll();
  }
}
