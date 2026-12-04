import {
  Component,
  DestroyRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuctionService, startTicker } from '../../../../../core/services/auction.service';
import {
  AUCTION_STATUS_LABELS,
  AdminAuction,
  OUTCOME_LABELS,
  auctionError,
  auctionTarget,
  clockOffset,
  hoursText,
  remaining,
} from '../../../../../core/models/auction';
import { Shape } from '../../../../../shared/kit/shapes/shape';

// One order's auction for the admin: its clock, every bid with its lawyer,
// who got the order and how; and the admin's hand on it: give the order to
// any lawyer (also after it was given), close the bidding now, or start a
// new round. Used on the Auctions board and in each order's workspace.
@Component({
  selector: 'app-admin-auction-panel',
  imports: [DatePipe, DecimalPipe, RouterLink, Shape],
  templateUrl: './admin-auction-panel.html',
  styleUrl: './admin-auction-panel.scss',
})
export class AdminAuctionPanel {
  private readonly auctions = inject(AuctionService);
  private readonly destroy = inject(DestroyRef);

  readonly orderNumber = input.required<string>();
  // Shows the order's own line (service, client, link): on the board
  readonly withOrder = input(false);
  // Something changed (given, closed, restarted): the page reloads its own view
  readonly changed = output<void>();

  protected readonly statusLabels = AUCTION_STATUS_LABELS;
  protected readonly outcomeLabels = OUTCOME_LABELS;
  protected readonly hoursText = hoursText;

  protected readonly a = signal<AdminAuction | null>(null);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly busy = signal(false);
  protected readonly now = signal(Date.now());
  private offset = 0;

  protected readonly live = computed(() =>
    ['open', 'closing', 'restarting'].includes(this.a()?.status ?? ''),
  );
  protected readonly round = computed(() => this.a()?.round ?? 0);
  protected readonly showPrice = computed(() =>
    (this.a()?.bids ?? []).some((b) => b.price !== null),
  );

  constructor() {
    afterNextRender(() => {
      this.load();
      // Only open auctions change by themselves
      startTicker(this.destroy, this.now, () => this.live() && this.load(true));
    });
  }

  // The page around changed who has the order
  reload(): void {
    this.load(true);
  }

  protected async load(quiet = false): Promise<void> {
    try {
      const a = await this.auctions.get(this.orderNumber());
      this.offset = clockOffset(a.serverNow);
      const before = this.a()?.status;
      this.a.set(a);
      if (!quiet) this.error.set('');
      // Decided while watching: the page around shows the new lawyer
      if (before && before !== a.status) this.changed.emit();
    } catch (err) {
      if (!quiet) this.error.set(auctionError(err));
    }
  }

  protected clock(): string {
    const a = this.a();
    return a ? remaining(auctionTarget(a), this.offset, this.now()) : '';
  }

  protected async assign(lawyerId: string): Promise<void> {
    const a = this.a();
    if (!a || !lawyerId) return;
    const name = a.lawyers?.find((l) => l.lawyerId === lawyerId)?.name ?? lawyerId;
    const taking =
      a.winner && a.status === 'assigned'
        ? ` ${a.winner.lawyerName} will be taken off the order.`
        : '';
    if (!confirm(`Give order ${a.orderNumber} to ${name} now?${taking}`)) return;
    await this.run(
      () => this.auctions.assign(a.orderNumber, lawyerId),
      `Given to ${name}. The lawyer and the client have been told.`,
    );
  }

  protected async closeNow(): Promise<void> {
    const a = this.a();
    if (
      !a ||
      !confirm(
        'Close the bidding now? The best offer so far wins; with none, the fallback rule chooses.',
      )
    )
      return;
    await this.run(() => this.auctions.closeNow(a.orderNumber), 'Bidding closed.');
  }

  protected async restart(): Promise<void> {
    const a = this.a();
    if (!a) return;
    const taking =
      a.winner && a.status === 'assigned'
        ? ` ${a.winner.lawyerName} will be taken off the order, and`
        : '';
    const text =
      a.status === 'none'
        ? `Start an auction on ${a.orderNumber}? Every available lawyer is told.`
        : `Start a new round on ${a.orderNumber}?${taking} earlier bids are set aside and lawyers bid again.`;
    if (!confirm(text)) return;
    await this.run(
      () => this.auctions.restart(a.orderNumber),
      'Bidding is open. Lawyers have been told.',
    );
  }

  private async run(action: () => Promise<AdminAuction>, done: string): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const a = await action();
      this.offset = clockOffset(a.serverNow);
      this.a.set(a);
      this.notice.set(done);
      this.changed.emit();
    } catch (err) {
      this.error.set(auctionError(err));
      await this.load(true);
    } finally {
      this.busy.set(false);
    }
  }
}
