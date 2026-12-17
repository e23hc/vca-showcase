import { OrderService } from '../application/order-service.js';
// Seeded architectural violation: controller bypasses application to import infrastructure directly.
import { InMemoryOrderRepository } from '../infrastructure/order-repository.js';
import { buildAuditSummary, type AuditSummary } from '../reporting/audit-summary.js';

export class OrdersController {
  constructor(
    private readonly service: OrderService,
    private readonly repository: InMemoryOrderRepository,
  ) {}

  handleCreate(id: string, customerId: string, totalCents: number): AuditSummary {
    this.service.placeOrder(id, customerId, totalCents);
    return buildAuditSummary(this.repository.listAll());
  }
}
