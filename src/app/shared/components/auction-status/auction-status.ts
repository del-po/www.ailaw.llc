import {
  Component,
  DestroyRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { AuctionService, startTicker } from '../../../core/services/auction.service';
import {
  ClientAuction,
  auctionTarget,
  clockOffset,
  hoursText,
  remaining,
} from '../../../core/models/auction';

// The client's view of how lawyers compete for their order: who offered
// which delivery time (as "Lawyer 1, 2…" unless AI Law shows names), the
// clock, and who got it. Shows nothing for an order without an auction.
@Component({
  selector: 'app-auction-status',
  imports: [DatePipe],
  templateUrl: './auction-status.html',
  styleUrl: './auction-status.scss',
})
export class AuctionStatus {
  private readonly auctions = inject(AuctionService);
  private readonly destroy = inject(DestroyRef);

  readonly orderId = input.required<string>();

  protected readonly hoursText = hoursText;
  protected readonly a = signal<ClientAuction | null>(null);
  protected readonly now = signal(Date.now());
  private offset = 0;

  protected readonly bidding = computed(() => this.a()?.status === 'open');
  // Whatever went wrong behind the scenes, the client only sees that a
  // lawyer is being chosen
  protected readonly choosing = computed(() =>
    ['open', 'unassigned', 'error'].includes(this.a()?.status ?? ''),
  );

  constructor() {
    afterNextRender(() => {
      this.load();
      startTicker(this.destroy, this.now, () => this.bidding() && this.load(), 5000);
    });
  }

  private async load(): Promise<void> {
    try {
      const a = await this.auctions.forClient(this.orderId());
      if (a) this.offset = clockOffset(a.serverNow);
      this.a.set(a);
    } catch {
      // The rest of the order page works without it
    }
  }

  protected clock(): string {
    const a = this.a();
    return a ? remaining(auctionTarget(a), this.offset, this.now()) : '';
  }
}
