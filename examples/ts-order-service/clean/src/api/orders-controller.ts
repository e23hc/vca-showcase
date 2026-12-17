import { OrderService } from '../application/order-service.js';
import { buildAuditSummary, type AuditSummary } from '../reporting/audit-summary.js';

export class OrdersController {
  constructor(private readonly service: OrderService) {}

  handleCreate(id: string, customerId: string, totalCents: number): AuditSummary {
    this.service.placeOrder(id, customerId, totalCents);
    return buildAuditSummary(this.service.listOrders());
  }
}
