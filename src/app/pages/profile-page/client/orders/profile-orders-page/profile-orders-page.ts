import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { OrderService } from '../../../../../core/services/order.service';
import { DeclarationsService } from '../../../../../core/services/declarations.service';
import { authErrorMessage } from '../../../../../core/services/auth-errors';
import { ORDER_STATUS_LABELS, Order, PAYMENT_STATUS_LABELS } from '../../../../../core/models/order';
import { ProgressBar } from '../../../../../shared/components/progress-bar/progress-bar';

// The client's orders, newest first. Each row opens the order's page
// (progress, payment, documents, messages). 1% Declarations is one entry,
// pinned above the list: the ongoing service's own page, with its
// agreement; its orders don't get rows of their own.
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
  protected readonly declarations = signal<{
    month: string;
    reported: boolean;
    ended: boolean;
    orders: string[];
  } | null>(null);

  // Every order but the 1% Declarations ones (they live in its entry)
  protected readonly shown = computed(() => {
    const hidden = new Set(this.declarations()?.orders ?? []);
    return this.list()?.filter((o) => !hidden.has(o.orderNumber)) ?? null;
  });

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
        month: y
          ? new Date(y, m - 1, 1).toLocaleString('en', { month: 'long', year: 'numeric' })
          : month,
        reported: mine.months.some((row) => row.month === month && !!row.reportedAt),
        ended: mine.status === 'ended',
        orders: mine.orders.map((o) => o.orderNumber),
      });
    } catch {
      this.declarations.set(null);
    }
  }
}
