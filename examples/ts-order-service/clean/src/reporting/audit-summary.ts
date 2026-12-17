import type { Order } from '../domain/order.js';

export interface AuditSummary {
  readonly count: number;
  readonly totalCents: number;
}

export function buildAuditSummary(orders: readonly Order[]): AuditSummary {
  const totalCents = orders.reduce((sum, order) => sum + order.totalCents, 0);
  return { count: orders.length, totalCents };
}
