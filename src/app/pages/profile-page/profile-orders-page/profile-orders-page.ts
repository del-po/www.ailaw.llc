import { Component, afterNextRender, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { OrderService } from '../../../core/services/order.service';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { ORDER_STATUS_LABELS, Order, PAYMENT_STATUS_LABELS } from '../../../core/models/order';
import { BankTransfer } from '../../../shared/components/bank-transfer/bank-transfer';

import { ProgressBar } from '../../../shared/components/progress-bar/progress-bar';
import { ProgressTracker } from '../../../shared/components/progress-tracker/progress-tracker';

@Component({
  selector: 'app-profile-orders-page',
  imports: [RouterLink, DatePipe, DecimalPipe, BankTransfer, ProgressBar, ProgressTracker],
  templateUrl: './profile-orders-page.html',
  styleUrl: './profile-orders-page.scss',
})
export class ProfileOrdersPage {
  private readonly orders = inject(OrderService);

  protected readonly orderLabels = ORDER_STATUS_LABELS;
  protected readonly paymentLabels = PAYMENT_STATUS_LABELS;

  protected readonly list = signal<Order[] | null>(null);
  protected readonly error = signal<string | null>(null);

  // The order opened below its row, with its lines
  protected readonly openId = signal<string | null>(null);
  protected readonly detail = signal<Order | null>(null);
  protected readonly rating = signal(false);

  constructor() {
    afterNextRender(() => this.load());
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    try {
      this.list.set(await this.orders.list());
    } catch (error) {
      this.error.set(authErrorMessage(error));
    }
  }

  // Stars for a completed order; the lawyer who led it gets the rating too
  protected async rate(order: Order, stars: number): Promise<void> {
    this.rating.set(true);
    try {
      await this.orders.rate(order.orderId, stars);
      this.detail.set({ ...order, rating: stars });
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.rating.set(false);
    }
  }

  protected async toggle(order: Order): Promise<void> {
    if (this.openId() === order.orderId) {
      this.openId.set(null);
      return;
    }

    this.openId.set(order.orderId);
    this.detail.set(null);
    try {
      this.detail.set(await this.orders.get(order.orderId));
    } catch (error) {
      this.error.set(authErrorMessage(error));
    }
  }
}
