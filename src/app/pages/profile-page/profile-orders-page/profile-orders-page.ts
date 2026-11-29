import { Component, afterNextRender, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { OrderService } from '../../../core/services/order.service';
import { DeclarationsService } from '../../../core/services/declarations.service';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { ORDER_STATUS_LABELS, Order, PAYMENT_STATUS_LABELS } from '../../../core/models/order';
import { ProgressBar } from '../../../shared/components/progress-bar/progress-bar';

// The client's orders, newest first. Each row opens the order's page
// (progress, payment, documents, messages). A 1% Declarations client also
// gets that service's own page, pinned above the list.
@Component({
  selector: 'app-profile-orders-page',
  imports: [RouterLink, DatePipe, DecimalPipe, ProgressBar],
  templateUrl: './profile-orders-page.html',
  styleUrl: './profile-orders-page.scss',
})
export class ProfileOrdersPage {
  private readonly orders = inject(OrderService);
  private readonly declarationsApi = inject(DeclarationsService);

  protected readonly orderLabels = ORDER_STATUS_LABELS;
  protected readonly paymentLabels = PAYMENT_STATUS_LABELS;

  protected readonly list = signal<Order[] | null>(null);
  protected readonly error = signal<string | null>(null);
  // Set only for 1% Declarations clients: the month to report, and whether it is
  protected readonly declarations = signal<{ month: string; reported: boolean } | null>(null);

  constructor() {
    afterNextRender(() => {
      this.load();
      this.loadDeclarations();
    });
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    try {
      this.list.set(await this.orders.list());
    } catch (error) {
      this.error.set(authErrorMessage(error));
    }
  }

  // Not a declarations client (or it failed): no pinned row, nothing else changes
  private async loadDeclarations(): Promise<void> {
    try {
      const mine = await this.declarationsApi.mine();
      const month = mine.reportingMonth;
      const [y, m] = month.split('-').map(Number);
      this.declarations.set({
        month: y ? new Date(y, m - 1, 1).toLocaleString('en', { month: 'long', year: 'numeric' }) : month,
        reported: mine.months.some((row) => row.month === month && !!row.reportedAt),
      });
    } catch {
      this.declarations.set(null);
    }
  }
}
