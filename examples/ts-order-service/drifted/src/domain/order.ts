export interface Order {
  readonly id: string;
  readonly customerId: string;
  readonly totalCents: number;
}

export function createOrder(id: string, customerId: string, totalCents: number): Order {
  if (totalCents < 0) {
    throw new RangeError('Order total must be non-negative');
  }
  return { id, customerId, totalCents };
}
