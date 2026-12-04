import { Component, DestroyRef, afterNextRender, inject, signal } from '@angular/core';
import { DatePipe, KeyValuePipe, LowerCasePipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuctionService, startTicker } from '../../../../../core/services/auction.service';
import {
  AUCTION_STATUS_LABELS,
  AdminAuction,
  AuctionBoard,
  AuctionRules,
  AuctionRulesView,
  BidField,
  OUTCOME_LABELS,
  auctionError,
  auctionTarget,
  clockOffset,
  hoursText,
  remaining,
} from '../../../../../core/models/auction';
import { Shape } from '../../../../../shared/kit/shapes/shape';
import { AdminAuctionPanel } from '../../shared/admin-auction-panel/admin-auction-panel';

// How bids are compared: the first criterion that differs decides
const COMPARE: { key: string; label: string; fields: BidField[] }[] = [
  { key: 'hours', label: 'Delivery time', fields: ['hours'] },
  { key: 'hours,price', label: 'Delivery time, then fee', fields: ['hours', 'price'] },
  { key: 'price,hours', label: 'Fee, then delivery time', fields: ['price', 'hours'] },
  { key: 'price', label: 'Fee', fields: ['price'] },
];

// Admin Panel → Auctions: every order lawyers are bidding on now, those no
// lawyer could take, and the latest results; each opens its full auction
// (every bid, give to any lawyer, close now, new round). The rules (times,
// what is compared, the fallback) are edited at the top.
@Component({
  selector: 'app-admin-auctions-page',
  imports: [
    DatePipe,
    KeyValuePipe,
    LowerCasePipe,
    NgTemplateOutlet,
    RouterLink,
    Shape,
    AdminAuctionPanel,
  ],
  templateUrl: './admin-auctions-page.html',
  styleUrl: './admin-auctions-page.scss',
})
export class AdminAuctionsPage {
  private readonly auctions = inject(AuctionService);
  private readonly destroy = inject(DestroyRef);

  protected readonly statusLabels = AUCTION_STATUS_LABELS;
  protected readonly outcomeLabels = OUTCOME_LABELS;
  protected readonly hoursText = hoursText;
  protected readonly compare = COMPARE;

  protected readonly board = signal<AuctionBoard | null>(null);
  protected readonly error = signal('');
  // The order whose full auction is open (?order=AIL-… from notifications)
  protected readonly open = signal(
    inject(ActivatedRoute).snapshot.queryParamMap.get('order') ?? '',
  );

  protected readonly rules = signal<AuctionRulesView | null>(null);
  protected readonly rulesOpen = signal(false);
  protected readonly rulesBusy = signal(false);
  protected readonly rulesError = signal('');
  protected readonly rulesNotice = signal('');

  protected readonly now = signal(Date.now());
  private offset = 0;

  constructor() {
    afterNextRender(() => {
      this.load();
      this.auctions
        .rules()
        .then((r) => this.rules.set(r))
        .catch(() => undefined);
      startTicker(this.destroy, this.now, () => this.load(true), 5000);
    });
  }

  protected async load(quiet = false): Promise<void> {
    try {
      const board = await this.auctions.board();
      const sample = board.open[0] ?? board.attention[0] ?? board.recent[0];
      if (sample) this.offset = clockOffset(sample.serverNow);
      this.board.set(board);
      this.error.set('');
    } catch (err) {
      if (!quiet) this.error.set(auctionError(err));
    }
  }

  protected toggle(orderNumber: string): void {
    this.open.update((o) => (o === orderNumber ? '' : orderNumber));
  }

  protected clock(a: AdminAuction): string {
    return remaining(auctionTarget(a), this.offset, this.now());
  }

  // "Law B · 24 h" for the row: who got it, or who leads
  protected who(a: AdminAuction): string {
    if (a.winner) return `${a.winner.lawyerName} · ${hoursText(a.winner.hours)}`;
    if (a.best) return `Leading: ${a.best.lawyerName} · ${hoursText(a.best.hours)}`;
    return a.status === 'open' ? 'No bids yet' : '—';
  }

  // How it was decided, or where it stands
  protected badge(a: AdminAuction): string {
    return a.outcome ? this.outcomeLabels[a.outcome] : this.statusLabels[a.status];
  }

  // ---------- Rules ----------

  protected compareKey(r: AuctionRules): string {
    return r.criteria.map((c) => c.field).join(',');
  }

  protected async saveRules(form: HTMLFormElement, event: Event): Promise<void> {
    event.preventDefault();
    const f = form.elements;
    const text = (name: string) =>
      (f.namedItem(name) as HTMLInputElement | HTMLSelectElement).value;
    const checked = (name: string) => (f.namedItem(name) as HTMLInputElement).checked;
    const fields = COMPARE.find((c) => c.key === text('compare'))?.fields ?? ['hours'];
    const rules: Partial<AuctionRules> = {
      enabled: checked('enabled'),
      startOn: text('startOn') as AuctionRules['startOn'],
      bidWindowSeconds: Number(text('bidWindowSeconds')),
      fallbackSeconds: Number(text('fallbackSeconds')),
      criteria: fields.map((field) => ({ field, better: 'lower' as const })),
      fallback: text('fallback'),
      minHours: Number(text('minHours')),
      maxHours: Number(text('maxHours')),
      minPrice: Number(text('minPrice')),
      maxPrice: Number(text('maxPrice')),
      showLawyerNames: checked('showLawyerNames'),
      skipServices: text('skipServices')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    };
    this.rulesBusy.set(true);
    this.rulesError.set('');
    this.rulesNotice.set('');
    try {
      this.rules.set(await this.auctions.saveRules(rules));
      this.rulesNotice.set('Saved. New auctions follow these rules; running ones keep theirs.');
    } catch (err) {
      this.rulesError.set(auctionError(err));
    } finally {
      this.rulesBusy.set(false);
    }
  }
}
