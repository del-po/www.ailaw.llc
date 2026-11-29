import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Field, FieldValue, RecordDetail, RecordKind, RecordRow } from '../../../core/models/records';
import { AdminRecordsService } from '../../../core/services/admin-records.service';
import { AdminService } from '../../../core/services/admin.service';
import { readUpload } from '../../../core/services/read-upload';
import { AdminDeclarationsPage } from '../admin-declarations-page/admin-declarations-page';
import { AdminFileBrowser } from '../admin-file-browser/admin-file-browser';
import { AdminRecordForm } from '../admin-record-form/admin-record-form';
import { KIND_NAMES, adminErrorMessage } from '../admin-links';

type Tab = 'details' | 'files' | 'orders' | 'work' | 'prices' | 'assignments' | 'tool' | 'steps';

// The service tool shown inside a service's page, by the service's plugin
const TOOLS: Record<string, string> = { 'small-business-declarations': '1% Declarations' };

// One record of a section, the same page for all five: its fields
// (Details), and what belongs to it — its folder (Files), orders, the
// order's work, a service's price history and tool (1% Declarations), a
// lawyer's assignments. "new" as the id makes a new record; a new order is
// placed with the order form (prices, agreement, emails), not the editor.
import { AdminWorkflowEditor } from '../admin-workflow-editor/admin-workflow-editor';

@Component({
  selector: 'app-admin-record-page',
  imports: [RouterLink, DatePipe, AdminRecordForm, AdminFileBrowser, AdminDeclarationsPage, AdminWorkflowEditor],
  templateUrl: './admin-record-page.html',
  styleUrl: './admin-record-page.scss',
})
export class AdminRecordPage {
  private readonly records = inject(AdminRecordsService);
  private readonly admin = inject(AdminService);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly route = inject(ActivatedRoute);

  protected readonly kind = this.route.snapshot.data['kind'] as RecordKind;
  protected readonly names = KIND_NAMES[this.kind];
  protected readonly id = signal(this.route.snapshot.paramMap.get('id') ?? 'new');
  protected readonly creating = computed(() => this.id() === 'new');

  protected readonly detail = signal<RecordDetail | null>(null);
  protected readonly fields = signal<Field[]>([]);
  protected readonly tab = signal<Tab>('details');
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly verifying = signal(false);
  // Only the superadmin sees Delete for good on an order
  protected readonly isSuperadmin = signal(false);

  // For a new order: the clients and services to pick from
  protected readonly clientOptions = signal<RecordRow[]>([]);
  protected readonly serviceOptions = signal<RecordRow[]>([]);

  protected readonly record = computed(() => this.detail()?.record ?? null);
  protected readonly values = computed<Record<string, FieldValue>>(() => this.record()?.values ?? {});
  protected readonly related = computed(() => this.detail()?.related ?? {});
  // The service's slug, which its workflow is kept under
  protected readonly slug = computed(() => String(this.values()['serviceId'] ?? ''));
  protected readonly tool = computed(() => TOOLS[String(this.values()['plugin'] ?? '')] ?? '');

  // The tabs this record has
  protected readonly tabs = computed(() => {
    const list: { key: Tab; label: string }[] = [{ key: 'details', label: 'Details' }];
    if (this.creating()) return list;
    const r = this.related();
    // A service's steps: what every new order of it runs, and how each completes
    if (this.kind === 'services') list.push({ key: 'steps', label: 'Steps' });
    if (this.kind === 'services' && this.tool()) list.push({ key: 'tool', label: this.tool() });
    if (r.folder !== undefined && this.kind !== 'services') list.push({ key: 'files', label: 'Files' });
    if (r.orders) list.push({ key: 'orders', label: `Orders (${r.orders.length})` });
    if (this.kind === 'orders') list.push({ key: 'work', label: 'Work' });
    if (r.priceHistory) list.push({ key: 'prices', label: 'Price history' });
    if (r.assignments && this.kind === 'lawyers') list.push({ key: 'assignments', label: `Assignments (${r.assignments.length})` });
    return list;
  });

  constructor() {
    const tab = this.route.snapshot.queryParamMap.get('tab') as Tab | null;
    if (tab) this.tab.set(tab);
    // Another record of the same section opens in this same page
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      this.id.set(params.get('id') ?? 'new');
      if (this.isBrowser) this.load();
    });
    if (this.isBrowser) {
      this.records
        .me()
        .then((me) => this.isSuperadmin.set(me.adminLevel === 'superadmin'))
        .catch(() => this.isSuperadmin.set(false));
    }
  }

  private async load(): Promise<void> {
    this.error.set(null);
    this.detail.set(null);
    try {
      if (this.creating()) {
        if (this.kind === 'orders') {
          const [clients, services] = await Promise.all([this.records.list('clients'), this.records.list('services')]);
          this.clientOptions.set(clients.records.sort((a, b) => a.title.localeCompare(b.title)));
          this.serviceOptions.set(services.records.filter((s) => s.values['status'] === 'active'));
        } else {
          this.fields.set((await this.records.list(this.kind)).fields);
        }
        return;
      }
      const detail = await this.records.get(this.kind, this.id());
      this.detail.set(detail);
      this.fields.set(detail.fields);
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    }
  }

  protected pick(tab: Tab): void {
    this.tab.set(tab);
    this.router.navigate([], { queryParams: { tab: tab === 'details' ? null : tab }, replaceUrl: true });
  }

  private async run(job: () => Promise<unknown>, done = ''): Promise<boolean> {
    this.error.set(null);
    this.notice.set(null);
    this.busy.set(true);
    try {
      await job();
      if (done) this.notice.set(done);
      return true;
    } catch (error) {
      this.error.set(adminErrorMessage(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- Saving ----------

  protected save(values: Record<string, FieldValue>): void {
    if (this.creating()) {
      this.run(async () => {
        const made = await this.records.create(this.kind, values);
        await this.router.navigate(['/admin', this.kind, made.record.id], { replaceUrl: true });
        return;
      }, 'Created.');
      return;
    }
    this.run(async () => {
      const detail = await this.records.update(this.kind, this.id(), values);
      this.detail.set(detail);
      this.fields.set(detail.fields);
    }, 'Saved.');
  }

  protected remove(): void {
    const archive = ['clients', 'orders', 'lawyers'].includes(this.kind);
    const what = `${this.names.one} "${this.record()?.title}"`;
    const question = archive
      ? `Move the ${what} to the archive? It can be restored from there.`
      : `Delete the ${what} for good?`;
    if (!confirm(question)) return;
    this.run(async () => {
      await this.records.remove(this.kind, this.id());
      await this.router.navigate(['/admin', this.kind]);
    });
  }

  protected archiveService(): void {
    if (!confirm(`Move the service "${this.record()?.title}" to the archive? It goes off the site and can be restored.`)) return;
    this.run(async () => {
      await this.records.archive('services', this.id());
      await this.router.navigate(['/admin', 'services']);
    });
  }

  protected purge(): void {
    if (this.kind !== 'orders' && this.kind !== 'lawyers' && this.kind !== 'clients') return;
    const kind = this.kind;
    const name = this.record()?.title ?? this.id();
    const typed = prompt(
      kind === 'orders'
        ? `Delete order ${name} for good?\n\nIts record, files and history are erased and can't be restored.\nType DELETE to confirm:`
        : kind === 'clients'
          ? `Delete client ${name} for good?\n\nEverything of theirs is erased and can't be restored: their orders, files, 1% declarations, chats and website login.\nType DELETE to confirm:`
          : `Delete lawyer ${name} for good?\n\nTheir record, files and lawyer access are erased and can't be restored. Their past work stays on the orders.\nType DELETE to confirm:`,
    );
    if (typed === null) return;
    if (typed.trim() !== 'DELETE') {
      this.error.set('You didn’t type DELETE, so nothing was deleted.');
      return;
    }
    this.run(async () => {
      await this.records.purge(kind, this.id());
      await this.router.navigate(['/admin', kind]);
    });
  }

  protected restore(): void {
    this.run(async () => this.detail.set(await this.records.restore(this.kind, this.id())), 'Restored.');
  }

  // ---------- Buttons of their own ----------

  // A service's picture, an article's cover
  protected upload(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.run(async () => {
      const upload = await readUpload(file);
      if (this.kind === 'services') await this.admin.uploadServiceImage(Number(this.values()['number']), upload);
      if (this.kind === 'blog') await this.admin.uploadCover(this.id(), upload);
      await this.load();
    }, 'Picture saved.');
  }

  protected verify(form: HTMLFormElement): void {
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value.trim();
    this.run(async () => {
      await this.admin.verifyClient(this.id(), {
        passport: field('passport'),
        idNumber: field('idNumber'),
        address: field('address'),
        phone: field('phone'),
      });
      this.verifying.set(false);
      await this.load();
    }, 'Verified.');
  }

  protected unverify(): void {
    if (!confirm('Take the verification away from this client?')) return;
    this.run(async () => {
      await this.admin.unverifyClient(this.id());
      await this.load();
    }, 'No longer verified.');
  }

  protected approve(): void {
    if (!confirm('Approve this lawyer? A login is made for them and a welcome email sent.')) return;
    this.run(async () => {
      await this.admin.approveLawyer(this.id());
      await this.load();
    }, 'Approved.');
  }

  protected reject(): void {
    if (!confirm('Reject this application?')) return;
    this.run(async () => {
      await this.admin.rejectLawyer(this.id());
      await this.load();
    }, 'Rejected.');
  }

  // ---------- A new order ----------

  protected placeOrder(form: HTMLFormElement): void {
    const field = (name: string) =>
      ((form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null)?.value ?? '').trim();
    const clientId = field('clientId');
    this.run(async () => {
      const order = await this.admin.createOrder({
        ...(clientId
          ? { clientId }
          : {
              guest: {
                firstName: field('firstName'),
                lastName: field('lastName'),
                email: field('email'),
                phone: field('phone'),
              },
            }),
        items: [{ slug: field('service'), quantity: 1 }],
        payment: field('payment') === 'paid' ? 'paid' : 'invoice',
        customerNotes: field('notes'),
      });
      await this.router.navigate(['/admin/orders', order.orderNumber], { replaceUrl: true });
    }, 'Order placed.');
  }

  // ---------- Showing ----------

  protected text(key: string): string {
    const v = this.values()[key];
    return v === null || v === undefined ? '' : String(v);
  }

  protected rows(list: Record<string, FieldValue>[] | undefined): Record<string, FieldValue>[] {
    return list ?? [];
  }

  protected str(v: FieldValue | undefined): string {
    return v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}
