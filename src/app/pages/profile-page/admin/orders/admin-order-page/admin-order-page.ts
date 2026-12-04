import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AdminService } from '../../../../../core/services/admin.service';
import { AdminRecordsService } from '../../../../../core/services/admin-records.service';
import { OrderService } from '../../../../../core/services/order.service';
import { OrderWorkspace } from '../../../../../core/models/admin';
import { ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS } from '../../../../../core/models/order';
import { ProgressAction } from '../../../../../core/models/progress';
import { Shape } from '../../../../../shared/kit/shapes/shape';
import { Icon } from '../../../../../shared/kit/icon/icon';
import { SteppedFrame } from '../../../../../shared/kit/stepped-frame/stepped-frame';
import { ProgressTracker } from '../../../../../shared/components/progress-tracker/progress-tracker';
import { AdminAuctionPanel } from '../../shared/admin-auction-panel/admin-auction-panel';
import { AdminFileBrowser } from '../../shared/admin-file-browser/admin-file-browser';
import { adminErrorMessage } from '../../admin-links';

// One order, on one page: its progress (steps, %, deadline), its details
// (order, client and contact, payment, lawyer) and its folder with every
// document in it. The lawyer is changed here too (the order's auction), and
// the order can be marked paid, cancelled, archived or deleted.
@Component({
  selector: 'app-admin-order-page',
  imports: [
    DatePipe,
    DecimalPipe,
    RouterLink,
    Shape,
    Icon,
    SteppedFrame,
    ProgressTracker,
    AdminAuctionPanel,
    AdminFileBrowser,
  ],
  templateUrl: './admin-order-page.html',
  styleUrl: './admin-order-page.scss',
})
export class AdminOrderPage {
  private readonly admin = inject(AdminService);
  private readonly records = inject(AdminRecordsService);
  private readonly orders = inject(OrderService);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly orderNumber =
    inject(ActivatedRoute).snapshot.paramMap.get('orderNumber') ?? '';

  protected readonly orderLabels = ORDER_STATUS_LABELS;
  protected readonly paymentLabels = PAYMENT_STATUS_LABELS;

  protected readonly w = signal<OrderWorkspace | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly isSuperadmin = signal(false);
  // The lawyer's auction panel, and the folder's documents, open on a click
  protected readonly changingLawyer = signal(false);
  protected readonly folderOpen = signal(false);

  protected readonly isOpen = computed(() =>
    ['placed', 'in_progress'].includes(this.w()?.order.orderStatus ?? ''),
  );

  // The lawyer working on it now (the lead), or none
  protected readonly lawyer = computed(
    () => this.w()?.assignments.find((a) => a.role === 'lead' && a.status !== 'cancelled') ?? null,
  );

  // The order's own folder name, e.g. "AIL-20261130-1A2B3C4D - Rental agreement"
  protected readonly folderName = computed(() => this.w()?.order.folder.split('/').pop() ?? '');

  constructor() {
    if (!this.isBrowser) return;
    this.load();
    this.records
      .me()
      .then((me) => this.isSuperadmin.set(me.adminLevel === 'superadmin'))
      .catch(() => this.isSuperadmin.set(false));
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    try {
      this.w.set(await this.admin.orderWorkspace(this.orderNumber));
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    }
  }

  // Runs one change, then shows the order as it is after it
  private async run(change: () => Promise<unknown>, done: string): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await change();
      await this.load();
      this.notice.set(done);
      return true;
    } catch (error) {
      this.error.set(adminErrorMessage(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- Progress ----------

  protected trackerAction(action: ProgressAction): Promise<boolean> {
    if (action.op === 'complete') return Promise.resolve(false);
    const done = {
      block: 'The step is on hold.',
      unblock: 'The step goes on.',
      update: 'Update saved.',
    };
    return this.run(
      () =>
        this.admin.stepAction(
          this.orderNumber,
          action.stepNo,
          action.op as 'block' | 'unblock' | 'update',
          {
            text: action.text,
            visible: action.visible,
          },
        ),
      done[action.op],
    );
  }

  protected startWorkflow(): Promise<boolean> {
    return this.run(() => this.admin.startWorkflow(this.orderNumber), 'The workflow is running.');
  }

  // ---------- The order ----------

  protected markPaid(): Promise<boolean> {
    const o = this.w()!.order;
    if (!confirm(`Mark ${o.orderNumber} paid? The client gets a receipt and the work starts.`)) {
      return Promise.resolve(false);
    }
    return this.run(
      () =>
        this.orders.adminUpdate(o.orderId, { orderStatus: o.orderStatus, paymentStatus: 'paid' }),
      'Marked paid: the client gets a receipt and the work starts.',
    );
  }

  protected cancel(): Promise<boolean> {
    const o = this.w()!.order;
    if (!confirm(`Cancel ${o.orderNumber}? Its folder stays as it is.`))
      return Promise.resolve(false);
    return this.run(
      () =>
        this.orders.adminUpdate(o.orderId, {
          orderStatus: 'cancelled',
          paymentStatus: o.paymentStatus,
        }),
      'Order cancelled.',
    );
  }

  protected async archive(): Promise<void> {
    const archived = this.w()!.order.archived;
    if (
      !archived &&
      !confirm(`Move ${this.orderNumber} to the archive? It can be restored from there.`)
    ) {
      return;
    }
    if (archived) {
      await this.run(() => this.records.restore('orders', this.orderNumber), 'Restored.');
      return;
    }
    if (await this.run(() => this.records.remove('orders', this.orderNumber), 'Archived.')) {
      await this.router.navigate(['/admin/orders']);
    }
  }

  protected async purge(): Promise<void> {
    const typed = prompt(
      `Delete order ${this.orderNumber} for good?\n\nIts record, files and history are erased and can't be restored.\nType DELETE to confirm:`,
    );
    if (typed === null) return;
    if (typed.trim() !== 'DELETE') {
      this.error.set('You didn’t type DELETE, so nothing was deleted.');
      return;
    }
    if (await this.run(() => this.records.purge('orders', this.orderNumber), 'Deleted.')) {
      await this.router.navigate(['/admin/orders']);
    }
  }
}
