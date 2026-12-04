import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DeclarationsService } from '../../../../../core/services/declarations.service';
import { OrderService } from '../../../../../core/services/order.service';
import { authErrorMessage } from '../../../../../core/services/auth-errors';
import { IncomeEntry, MyDeclarationMonth, MyDeclarations } from '../../../../../core/models/declarations';
import { Shape } from '../../../../../shared/kit/shapes/shape';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const CURRENCIES = ['GEL', 'USD', 'EUR', 'GBP'];

// One payment row in the form (amount kept as typed)
interface Row {
  date: string;
  currency: string;
  amount: string;
}

// One year of the table: an Income line and a Tax line
interface YearRow {
  year: string;
  income: (number | null)[];
  tax: (number | null)[];
  // per month: 'delivered', 'reported', 'due' (to report now), '' (nothing yet)
  state: string[];
  incomeTotal: number;
  taxTotal: number;
}

const sum = (list: (number | null)[]) => list.reduce<number>((t, v) => t + (v ?? 0), 0);
const EMPTY = (month: string): MyDeclarationMonth => ({
  month,
  income: null,
  tax: null,
  reportedAt: '',
  deliveredAt: '',
  fileId: '',
  entries: [],
});

// 1% Declarations: the client's one entry for the whole ongoing service.
// Every year as a table of income and tax; a month opens to download its
// declaration and to report or change its income (the tax is AI Law's).
// Their lawyer hears of every change.
@Component({
  selector: 'app-profile-declarations-page',
  imports: [DecimalPipe, RouterLink, Shape],
  templateUrl: './profile-declarations-page.html',
  styleUrl: './profile-declarations-page.scss',
})
export class ProfileDeclarationsPage {
  private readonly declarations = inject(DeclarationsService);
  private readonly orders = inject(OrderService);
  private readonly route = inject(ActivatedRoute);

  protected readonly monthLabels = MONTHS;
  protected readonly currencies = CURRENCIES;

  protected readonly data = signal<MyDeclarations | null>(null);
  protected readonly error = signal<string | null>(null);
  // The page can't be used: the account isn't linked to the service
  protected readonly blocked = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly downloading = signal(false);

  // The open month (yyyy-MM), and its form: no income, or one row per payment
  protected readonly month = signal('');
  protected readonly zero = signal(false);
  protected readonly rows = signal<Row[]>([]);

  protected readonly reportingMonth = computed(() => this.data()?.reportingMonth ?? '');
  protected readonly firstMonth = computed(() => this.data()?.serviceStart ?? '');
  protected readonly ended = computed(() => this.data()?.status === 'ended');

  // From the year the service started (or the first figures) to this year, newest first
  protected readonly table = computed<YearRow[]>(() => {
    const d = this.data();
    if (!d) return [];
    const byMonth = new Map(d.months.map((m) => [m.month, m]));
    const first = Math.min(
      Number((d.serviceStart || d.reportingMonth).slice(0, 4)),
      ...d.months.map((m) => Number(m.month.slice(0, 4))),
    );
    const last = Number(d.reportingMonth.slice(0, 4));
    const years: YearRow[] = [];
    for (let y = last; y >= first; y--) {
      const keys = MONTHS.map((_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
      const months = keys.map((k) => byMonth.get(k) ?? null);
      const income = months.map((m) => m?.income ?? null);
      const tax = months.map((m) => m?.tax ?? null);
      const state = months.map((m, i) =>
        m?.fileId || m?.deliveredAt
          ? 'delivered'
          : m?.income != null
            ? 'reported'
            : this.editable(keys[i])
              ? 'due'
              : '',
      );
      years.push({
        year: String(y),
        income,
        tax,
        state,
        incomeTotal: sum(income),
        taxTotal: sum(tax),
      });
    }
    return years;
  });

  protected readonly open = computed(() => {
    const month = this.month();
    if (!month) return null;
    return this.data()?.months.find((m) => m.month === month) ?? EMPTY(month);
  });

  protected readonly firstDay = computed(() => (this.month() ? this.month() + '-01' : ''));
  protected readonly lastDay = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return y ? `${this.month()}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` : '';
  });

  protected readonly penalty = computed(
    () => Math.round((this.data()?.outstandingDebt ?? 0) * 0.0005 * 100) / 100,
  );

  constructor() {
    afterNextRender(() => this.load(true));
  }

  protected async load(first = false): Promise<void> {
    this.error.set(null);
    try {
      this.data.set(await this.declarations.mine());
      if (first) await this.fromDraft();
    } catch (error) {
      const code = (error as Error)?.message;
      if (code === 'NOT_A_DECLARATIONS_CLIENT' || code === 'VERIFICATION_PENDING')
        this.blocked.set(authErrorMessage(error));
      else this.error.set(authErrorMessage(error));
    }
  }

  // A draft from the chat ("Edit" on its card) opens its month with its payments
  private async fromDraft(): Promise<void> {
    const draftId = this.route.snapshot.queryParamMap.get('draft');
    if (!draftId) return;
    try {
      const draft = await this.declarations.draft(draftId);
      if (draft.month !== this.reportingMonth()) return;
      this.pick(draft.month);
      this.zero.set(!draft.entries.length);
      this.rows.set(draft.entries.length ? draft.entries.map(toRow) : [newRow()]);
    } catch {
      // An unknown draft just leaves the table as it is
    }
  }

  // ---------- Reading ----------

  protected monthKey(year: string, index: number): string {
    return `${year}-${String(index + 1).padStart(2, '0')}`;
  }

  protected monthName(month: string): string {
    return month ? `${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}` : '';
  }

  // Income can be reported for a month that is over and covered by the service
  protected editable(month: string): boolean {
    return (
      !this.ended() &&
      month <= this.reportingMonth() &&
      (!this.firstMonth() || month >= this.firstMonth())
    );
  }

  // A month cell opens it; the same cell again closes it. Months still to
  // come, or before the service, have nothing to open.
  protected pick(month: string): void {
    if (this.month() === month) {
      this.month.set('');
      return;
    }
    const m = this.data()?.months.find((x) => x.month === month);
    if (!m && !this.editable(month)) return;
    this.month.set(month);
    this.error.set(null);
    this.notice.set(null);
    this.zero.set(m?.income === 0 && !m.entries.length);
    this.rows.set(
      m?.entries.length
        ? m.entries.map(toRow)
        : m?.income
          ? [{ date: month + '-01', currency: 'GEL', amount: String(m.income) }]
          : [newRow()],
    );
  }

  // ---------- The form ----------

  protected addRow(): void {
    this.rows.update((rows) => [...rows, newRow()]);
  }

  protected removeRow(index: number): void {
    this.rows.update((rows) => rows.filter((_, i) => i !== index));
  }

  protected setRow(index: number, key: keyof Row, value: string): void {
    this.rows.update((rows) => rows.map((r, i) => (i === index ? { ...r, [key]: value } : r)));
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set(null);
    this.notice.set(null);
    let entries: IncomeEntry[] = [];
    if (!this.zero()) {
      const rows = this.rows().filter((r) => r.date || r.amount);
      if (!rows.length) {
        this.error.set(authErrorMessage(new Error('NO_INCOME_ENTRIES')));
        return;
      }
      if (rows.some((r) => !r.date || !/^\d+(\.\d+)?$/.test(r.amount.trim()))) {
        this.error.set('Each payment needs a date and an amount (numbers only, like 1234.56).');
        return;
      }
      entries = rows.map((r) => ({ date: r.date, currency: r.currency, amount: Number(r.amount) }));
    }
    const open = this.open();
    const month = this.monthName(this.month());
    const what = this.zero()
      ? 'no income'
      : `${entries.length} payment${entries.length > 1 ? 's' : ''}`;
    const replaces = open?.income != null ? ' This replaces what was reported before.' : '';
    const filed = open?.fileId
      ? ' The declaration for this month is already filed: your lawyer will check whether it needs a correction.'
      : '';
    if (!confirm(`Report ${what} for ${month}?${replaces}${filed}`)) return;

    this.busy.set(true);
    try {
      const saved = await this.declarations.report({
        month: this.month(),
        ...(this.zero() ? { zero: true } : { entries }),
      });
      this.notice.set(
        `Saved: ${month}, ${saved.income.toFixed(2)} GEL. Your lawyer has been told.`,
      );
      await this.load();
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- Cancelling ----------

  protected async cancel(d: MyDeclarations): Promise<void> {
    const from = this.monthName(d.endsFrom);
    if (
      !confirm(
        `Cancel your 1% Declarations service?\n\nWe file no declarations from ${from} on. ` +
          'Declarations already delivered stay yours. To start again later, order the service again.',
      )
    )
      return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const result = await this.declarations.cancel();
      this.month.set('');
      this.notice.set(`Your service is cancelled from ${this.monthName(result.endsFrom)}.`);
      await this.load();
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- The declaration ----------

  protected async download(month: MyDeclarationMonth): Promise<void> {
    this.downloading.set(true);
    this.error.set(null);
    try {
      const result = await this.orders.document(month.fileId);
      const bytes = Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType }));
      const link = document.createElement('a');
      link.href = url;
      link.download = result.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.downloading.set(false);
    }
  }
}

const newRow = (): Row => ({ date: '', currency: 'GEL', amount: '' });
const toRow = (e: IncomeEntry): Row => ({
  date: e.date,
  currency: e.currency,
  amount: String(e.amount),
});
