import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { ServiceCard } from '../../../core/models/lawyer';
import {
  DeclarationMonth,
  LawyerDeclarationClient,
  LawyerDeclarations,
} from '../../../core/models/declarations';
import { readUpload } from '../../../core/services/read-upload';
import { Shape } from '../../../shared/kit/shapes/shape';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FIRST_YEAR = 2022;
const DECLARATIONS = 'small-business-declarations';

// What the door's error codes mean here
const ERRORS: Record<string, string> = {
  CLIENT_NOT_FOUND: 'This client is not yours any more. Refresh the page.',
  SERVICE_ENDED: 'This client ended the service.',
  INVALID_AMOUNT: 'Enter the amounts in GEL.',
  INVALID_FILE_TYPE: 'The declaration must be a PDF.',
  FILE_TOO_LARGE: 'The PDF is too large (20 MB at most).',
  FILE_NOT_FOUND: 'There is no declaration for this month yet.',
  NO_EMAIL: 'The client has no email or Telegram: AI Law has to add one first.',
  NO_CLIENT_FOLDER: 'The client has no folder yet: AI Law has to sort it out first.',
  NOT_DELIVERED: 'The declaration is saved, but could not be sent. Try "Send again" later.',
};

// One client's year, laid out like a sheet: an Income line and a Tax line
interface SheetRow {
  client: LawyerDeclarationClient;
  income: (number | null)[];
  tax: (number | null)[];
  // per month: 'delivered', 'reported' or ''
  state: string[];
  incomeTotal: number;
  taxTotal: number;
}

const sum = (list: (number | null)[]) => list.reduce<number>((t, v) => t + (v ?? 0), 0);

// A service-based service given to the lawyer as a whole (Assignments →
// its card). For 1% Declarations: the lawyer's own clients as a sheet;
// clicking a month opens it to type in the income and the tax and to
// upload the filed declaration, which goes to the client.
@Component({
  selector: 'app-workspace-service-page',
  imports: [DatePipe, DecimalPipe, RouterLink, Shape],
  templateUrl: './workspace-service-page.html',
  styleUrl: './workspace-service-page.scss',
})
export class WorkspaceServicePage {
  private readonly workspace = inject(WorkspaceService);

  protected readonly slug = inject(ActivatedRoute).snapshot.paramMap.get('slug') ?? '';
  protected readonly monthLabels = MONTHS;

  protected readonly service = signal<ServiceCard | null>(null);
  protected readonly missing = signal(false);
  protected readonly data = signal<LawyerDeclarations | null>(null);
  protected readonly year = signal(String(new Date().getFullYear()));
  protected readonly search = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  // The open month: client key and yyyy-MM
  protected readonly openKey = signal<string | null>(null);
  protected readonly month = signal('');

  protected readonly isDeclarations = computed(() => this.service()?.tool === DECLARATIONS);

  protected readonly years = computed(() => {
    const last = Math.max(
      new Date().getFullYear(),
      Number(this.data()?.reportingMonth.slice(0, 4) ?? 0),
    );
    return Array.from({ length: last - FIRST_YEAR + 1 }, (_, i) => String(last - i));
  });

  protected readonly rows = computed<SheetRow[]>(() => {
    const words = this.search().toLowerCase().split(/\s+/).filter(Boolean);
    return (this.data()?.clients ?? [])
      .filter((c) => {
        const text = `${c.name} ${c.registrationId} ${c.key}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .map((client) => {
        const months = MONTHS.map((_, i) => this.monthOf(client, this.monthKey(i)));
        const income = months.map((m) => m?.income ?? null);
        const tax = months.map((m) => m?.tax ?? null);
        const state = months.map((m) =>
          m?.deliveredAt || m?.declarationFile ? 'delivered' : m?.income != null ? 'reported' : '',
        );
        return { client, income, tax, state, incomeTotal: sum(income), taxTotal: sum(tax) };
      });
  });

  protected readonly openClient = computed(
    () => this.data()?.clients.find((c) => c.key === this.openKey()) ?? null,
  );

  protected readonly openMonth = computed(() => {
    const client = this.openClient();
    return client ? this.monthOf(client, this.month()) : null;
  });

  constructor() {
    afterNextRender(() => this.start());
  }

  private async start(): Promise<void> {
    try {
      const service = (await this.workspace.services()).find((s) => s.slug === this.slug) ?? null;
      this.service.set(service);
      if (!service) this.missing.set(true);
      else if (this.isDeclarations()) await this.load();
    } catch {
      this.error.set('The service could not be loaded. Try again.');
    }
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    try {
      this.data.set(await this.workspace.declarations(this.year()));
    } catch (err) {
      this.error.set(this.message(err));
    }
  }

  protected pickYear(year: string): void {
    this.year.set(year);
    this.openKey.set(null);
    this.data.set(null);
    this.load();
  }

  // ---------- Reading ----------

  protected monthKey(index: number): string {
    return `${this.year()}-${String(index + 1).padStart(2, '0')}`;
  }

  protected monthOf(client: LawyerDeclarationClient, month: string): DeclarationMonth | null {
    return client.months.find((m) => m.month === month) ?? null;
  }

  protected monthName(month: string): string {
    return month ? `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}` : '';
  }

  // A month cell opens it; the same cell again closes it
  protected open(client: LawyerDeclarationClient, index: number): void {
    const month = this.monthKey(index);
    if (this.openKey() === client.key && this.month() === month) {
      this.openKey.set(null);
      return;
    }
    this.openKey.set(client.key);
    this.month.set(month);
    this.error.set(null);
    this.notice.set(null);
  }

  // ---------- Changes ----------

  // Empty = clear the figure; otherwise a number of GEL
  private figure(value: string, label: string): number | null | undefined {
    if (value.trim() === '') return null;
    const n = Number(value.replace(',', '.'));
    if (!(n >= 0)) {
      this.error.set(`Enter the ${label} in GEL, or leave it empty.`);
      return undefined;
    }
    return n;
  }

  protected async saveMonth(
    client: LawyerDeclarationClient,
    incomeText: string,
    taxText: string,
  ): Promise<void> {
    const income = this.figure(incomeText, 'income');
    const tax = this.figure(taxText, 'tax');
    if (income === undefined || tax === undefined) return;
    const old = this.openMonth();
    const figures: { income?: number | null; tax?: number | null } = {};
    if (income !== (old?.income ?? null)) figures.income = income;
    if (tax !== (old?.tax ?? null)) figures.tax = tax;
    if (!Object.keys(figures).length) {
      this.notice.set('Nothing changed.');
      return;
    }
    await this.run(`${this.monthName(this.month())} saved.`, () =>
      this.workspace.setDeclarationMonth(client.key, this.month(), figures),
    );
  }

  protected async deliver(client: LawyerDeclarationClient, input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) {
      this.error.set('Choose the declaration PDF first.');
      return;
    }
    if (file.type !== 'application/pdf') {
      this.error.set('The declaration must be a PDF.');
      return;
    }
    const noTax =
      this.openMonth()?.tax == null
        ? '\nThe tax for this month is empty: the message will leave it out.'
        : '';
    const testing =
      this.data()?.sending !== 'live' ? '\n(Test mode: it goes to AI Law, not the client.)' : '';
    if (
      !confirm(
        `Send the ${this.monthName(this.month())} declaration to ${client.name}?${noTax}${testing}`,
      )
    )
      return;
    const done = await this.run('', async () => {
      const result = await this.workspace.deliverDeclaration(
        client.key,
        this.month(),
        await readUpload(file),
      );
      this.notice.set(`Delivered by ${result.deliveredVia}.`);
    });
    if (done) input.value = '';
  }

  protected async resend(client: LawyerDeclarationClient): Promise<void> {
    if (!confirm(`Send the ${this.monthName(this.month())} declaration to ${client.name} again?`))
      return;
    await this.run('', async () => {
      const result = await this.workspace.deliverDeclaration(client.key, this.month());
      this.notice.set(`Sent again by ${result.deliveredVia}.`);
    });
  }

  // Runs one change, then reloads the sheet so every figure is fresh
  private async run(message: string, change: () => Promise<unknown>): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await change();
      if (message) this.notice.set(message);
      await this.load();
      return true;
    } catch (err) {
      this.error.set(this.message(err));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private message(err: unknown): string {
    const code = err instanceof Error ? err.message : '';
    return ERRORS[code] ?? 'Something went wrong. Try again.';
  }
}
