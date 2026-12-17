import type { Order } from '../domain/order.js';

export class InMemoryOrderRepository {
  private readonly records = new Map<string, Order>();

  save(order: Order): void {
    this.records.set(order.id, order);
  }

  findById(id: string): Order | undefined {
    return this.records.get(id);
  }

  listAll(): readonly Order[] {
    return [...this.records.values()];
  }
}
