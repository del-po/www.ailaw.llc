import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { OrderService } from '../../../../../core/services/order.service';
import { authErrorMessage } from '../../../../../core/services/auth-errors';
import { ORDER_STATUS_LABELS, Order, PAYMENT_STATUS_LABELS } from '../../../../../core/models/order';
import { DocumentFile, FolderView } from '../../../../../core/models/document';
import { BankTransfer } from '../../../../../shared/components/bank-transfer/bank-transfer';
import { ProgressTracker } from '../../../../../shared/components/progress-tracker/progress-tracker';
import { Shape } from '../../../../../shared/kit/shapes/shape';
import { AuctionStatus } from '../../../../../shared/components/auction-status/auction-status';

type Tab = 'progress' | 'payment' | 'documents' | 'messages';

const TABS: { id: Tab; label: string }[] = [
  { id: 'progress', label: 'Progress' },
  { id: 'payment', label: 'Payment' },
  { id: 'documents', label: 'Documents' },
  { id: 'messages', label: 'Messages' },
];

// Invoices and receipts among the order's files, shown under Payment too
const PAYMENT_FILE = /invoice|receipt/i;

// One message on the order: an update AI Law or a lawyer wrote on a step
interface Message {
  at: string;
  step: string;
  text: string;
}

// One of the client's orders on its own page (/profile/orders/:orderId):
// Progress (the tracker, the services ordered, rating), Payment (amounts,
// status, bank transfer, invoices and receipts), Documents (the order's
// folder) and Messages (updates on the order, asking AI Law about it).
// The open tab lives in the address (?tab=…), so links and Back work.
@Component({
  selector: 'app-profile-order-page',
  imports: [
    RouterLink,
    DatePipe,
    DecimalPipe,
    NgTemplateOutlet,
    BankTransfer,
    ProgressTracker,
    Shape,
    AuctionStatus,
  ],
  templateUrl: './profile-order-page.html',
  styleUrl: './profile-order-page.scss',
})
export class ProfileOrderPage {
  private readonly orders = inject(OrderService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly tabs = TABS;
  protected readonly orderLabels = ORDER_STATUS_LABELS;
  protected readonly paymentLabels = PAYMENT_STATUS_LABELS;

  protected readonly order = signal<Order | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly tab = signal<Tab>('progress');
  protected readonly rating = signal(false);

  // The order's folder, and the subfolder open in it ('' = the order folder)
  protected readonly folder = signal<FolderView | null>(null);
  protected readonly folderLoading = signal(false);
  protected readonly folderError = signal<string | null>(null);
  protected readonly subPath = signal<string[]>([]);
  protected readonly downloading = signal<string | null>(null);
  // Every file of the order folder's top level, for Payment's invoices
  private readonly topFiles = signal<DocumentFile[]>([]);

  protected readonly cancelled = computed(() => this.order()?.orderStatus === 'cancelled');
  protected readonly ongoing = computed(() => this.order()?.billing === 'ongoing');
  protected readonly isDeclarations = computed(
    () => this.ongoing() && /declaration/i.test(this.order()?.service ?? ''),
  );
  protected readonly paymentFiles = computed(() =>
    this.topFiles().filter((f) => PAYMENT_FILE.test(f.name)),
  );

  // Updates the client may see, newest first
  protected readonly messages = computed<Message[]>(() =>
    (this.order()?.tracker?.steps ?? [])
      .flatMap((s) =>
        s.updates.filter((u) => u.visible !== false).map((u) => ({ at: u.at, step: s.label, text: u.text })),
      )
      .sort((a, b) => b.at.localeCompare(a.at)),
  );

  // Opens the chat with a question about this order already written
  protected readonly askLink = computed(() => {
    const o = this.order();
    return o ? `About my order ${o.orderNumber} (${o.service || 'service'}): ` : '';
  });

  constructor() {
    afterNextRender(() => {
      const tab = this.route.snapshot.queryParamMap.get('tab') as Tab | null;
      if (tab && TABS.some((t) => t.id === tab)) this.tab.set(tab);
      this.load();
    });
  }

  protected open(tab: Tab): void {
    this.tab.set(tab);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'progress' ? null : tab },
      replaceUrl: true,
    });
  }

  private async load(): Promise<void> {
    this.error.set(null);
    try {
      const order = await this.orders.get(this.route.snapshot.paramMap.get('orderId') ?? '');
      this.order.set(order);
      if (order.folderId) await this.loadFolder([]);
    } catch (error) {
      this.error.set(authErrorMessage(error));
    }
  }

  // ---------- Documents ----------

  protected async loadFolder(sub: string[]): Promise<void> {
    const base = this.order()?.folderId;
    if (!base) return;
    this.folderLoading.set(true);
    this.folderError.set(null);
    try {
      const view = await this.orders.folder([base, ...sub].join('/'));
      this.folder.set(view);
      this.subPath.set(sub);
      if (!sub.length) this.topFiles.set(view.files);
    } catch (error) {
      this.folderError.set(authErrorMessage(error));
    } finally {
      this.folderLoading.set(false);
    }
  }

  protected openFolder(name: string): void {
    this.loadFolder([...this.subPath(), name]);
  }

  protected up(levels: number): void {
    this.loadFolder(this.subPath().slice(0, this.subPath().length - levels));
  }

  // Fetches the file through the Orders API and saves it in the browser
  protected async download(file: DocumentFile): Promise<void> {
    this.downloading.set(file.fileId);
    this.folderError.set(null);
    try {
      const result = await this.orders.document(file.fileId);
      const bytes = Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType }));
      const link = document.createElement('a');
      link.href = url;
      link.download = result.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      this.folderError.set(authErrorMessage(error));
    } finally {
      this.downloading.set(null);
    }
  }

  // "PDF", "DOC", "IMG"… from the file type
  protected kind(file: DocumentFile): string {
    const type = file.mimeType;
    if (type === 'application/pdf') return 'PDF';
    if (type.includes('word') || type.includes('document')) return 'DOC';
    if (type.includes('sheet') || type.includes('excel')) return 'XLS';
    if (type.startsWith('image/')) return 'IMG';
    return 'FILE';
  }

  // 1 536 000 → "1.5 MB"
  protected size(bytes: number): string {
    if (!bytes) return '';
    if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  // ---------- Rating ----------

  // Stars for a completed order; the lawyer who led it gets the rating too
  protected async rate(stars: number): Promise<void> {
    const order = this.order();
    if (!order) return;
    this.rating.set(true);
    try {
      await this.orders.rate(order.orderId, stars);
      this.order.set({ ...order, rating: stars });
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.rating.set(false);
    }
  }
}
