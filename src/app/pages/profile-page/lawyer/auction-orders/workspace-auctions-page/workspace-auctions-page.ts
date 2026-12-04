import { Component, DestroyRef, afterNextRender, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuctionService, startTicker } from '../../../../../core/services/auction.service';
import {
  BidField,
  LawyerAuction,
  LawyerAuctions,
  auctionError,
  auctionTarget,
  clockOffset,
  hoursText,
  remaining,
} from '../../../../../core/models/auction';
import { Shape } from '../../../../../shared/kit/shapes/shape';

// Auction Orders: new orders open for bidding, each with its clock, the
// best offer so far (without who made it) and the lawyer's own; and the
// orders they bid on lately, with the result. The best offer when the clock
// runs out gets the order; with no bid at all, AI Law gives it to the
// lawyer with the fewest open orders.
@Component({
  selector: 'app-workspace-auctions-page',
  imports: [DatePipe, DecimalPipe, RouterLink, Shape],
  templateUrl: './workspace-auctions-page.html',
  styleUrl: './workspace-auctions-page.scss',
})
export class WorkspaceAuctionsPage {
  private readonly auctions = inject(AuctionService);
  private readonly destroy = inject(DestroyRef);

  protected readonly hoursText = hoursText;

  protected readonly data = signal<LawyerAuctions | null>(null);
  protected readonly error = signal(false);
  protected readonly busy = signal('');
  // A bid's own message, per order
  protected readonly messages = signal<Record<string, { text: string; ok: boolean }>>({});

  protected readonly now = signal(Date.now());
  private offset = 0;

  constructor() {
    afterNextRender(() => {
      this.load();
      startTicker(this.destroy, this.now, () => this.load(true));
    });
  }

  protected async load(quiet = false): Promise<void> {
    if (!quiet) this.error.set(false);
    try {
      const data = await this.auctions.lawyerList();
      const sample = data.open[0] ?? data.recent[0];
      if (sample) this.offset = clockOffset(sample.serverNow);
      this.data.set(data);
      this.error.set(false);
    } catch {
      if (!quiet) this.error.set(true);
    }
  }

  // The clock and what it counts to
  protected clock(a: LawyerAuction): string {
    return remaining(auctionTarget(a), this.offset, this.now());
  }

  protected clockLabel(a: LawyerAuction): string {
    return a.bidCount > 0 ? 'Closes in' : 'Given automatically in';
  }

  protected label(field: BidField): string {
    return this.data()?.fields[field]?.label ?? field;
  }

  protected unit(field: BidField, a: LawyerAuction): string {
    return field === 'price' ? a.currency : 'hours';
  }

  protected limit(field: BidField, a: LawyerAuction): { min: number; max: number } {
    return field === 'price'
      ? { min: a.limits.minPrice, max: a.limits.maxPrice }
      : { min: a.limits.minHours, max: a.limits.maxHours };
  }

  protected value(
    v: { hours: number | null; price: number | null } | null,
    field: BidField,
    a: LawyerAuction,
  ): string {
    if (!v) return '—';
    const n = v[field];
    if (n === null || n === undefined) return '—';
    return field === 'hours' ? hoursText(n) : `${n} ${a.currency}`;
  }

  // Every field of an offer, e.g. "24 h · 150 GEL"
  protected offer(
    v: { hours: number | null; price: number | null } | null,
    a: LawyerAuction,
  ): string {
    return a.fields.map((f) => this.value(v, f, a)).join(' · ');
  }

  protected async bid(a: LawyerAuction, form: HTMLFormElement, event: Event): Promise<void> {
    event.preventDefault();
    const values: { hours?: number; price?: number } = {};
    for (const field of a.fields) {
      const input = form.elements.namedItem(field) as HTMLInputElement | null;
      values[field] = Number(String(input?.value ?? '').replace(',', '.'));
    }
    this.busy.set(a.orderNumber);
    this.say(a.orderNumber, '', true);
    try {
      this.data.set(await this.auctions.bid(a.orderNumber, values));
      this.say(a.orderNumber, 'Your bid leads. The clock starts again.', true);
      form.reset();
    } catch (err) {
      this.say(a.orderNumber, auctionError(err), false);
      this.load(true);
    } finally {
      this.busy.set('');
    }
  }

  private say(orderNumber: string, text: string, ok: boolean): void {
    this.messages.update((m) => ({ ...m, [orderNumber]: { text, ok } }));
  }
}
