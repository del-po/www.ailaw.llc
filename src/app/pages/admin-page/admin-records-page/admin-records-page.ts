import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Field, FieldType, FieldValue, RecordKind, RecordRow } from '../../../core/models/records';
import { AdminRecordsService } from '../../../core/services/admin-records.service';
import { KIND_NAMES, adminErrorMessage } from '../admin-links';

const TYPES: FieldType[] = ['text', 'longtext', 'email', 'number', 'money', 'boolean', 'choice', 'date', 'datetime', 'list', 'object'];

// One section's list (Services, Clients, Orders, Lawyers, Blog), the same
// page for all five: the section comes from the route (data.kind). The
// columns are the fields marked as columns; search goes through every
// value. "Fields" sets how each field looks everywhere in the panel, and
// adds new ones.
@Component({
  selector: 'app-admin-records-page',
  imports: [RouterLink],
  templateUrl: './admin-records-page.html',
  styleUrl: './admin-records-page.scss',
})
export class AdminRecordsPage {
  private readonly records = inject(AdminRecordsService);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly kind = inject(ActivatedRoute).snapshot.data['kind'] as RecordKind;
  protected readonly names = KIND_NAMES[this.kind];
  protected readonly types = TYPES;

  protected readonly fields = signal<Field[]>([]);
  protected readonly rows = signal<RecordRow[]>([]);
  protected readonly archived = signal(false);
  protected readonly query = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly showFields = signal(false);
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);

  // Orders and services: several picked at once to archive, restore or delete
  protected readonly selectable = ['orders', 'services', 'lawyers', 'clients'].includes(this.kind);
  private readonly word =
    ({ services: 'service', lawyers: 'lawyer', clients: 'client' } as Record<string, string>)[this.kind] ?? 'order';
  protected readonly selected = signal<Set<string>>(new Set());
  protected readonly isSuperadmin = signal(false);

  protected readonly columns = computed(() => this.fields().filter((f) => f.column && !f.hidden));

  protected readonly shown = computed(() => {
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return this.rows();
    return this.rows().filter((r) => {
      const text = (r.id + ' ' + r.title + ' ' + JSON.stringify(r.values)).toLowerCase();
      return words.every((w) => text.includes(w));
    });
  });

  // How many of the rows on screen are picked
  protected readonly pickedShown = computed(() => this.shown().filter((r) => this.selected().has(r.id)));
  protected readonly allPicked = computed(
    () => this.shown().length > 0 && this.pickedShown().length === this.shown().length,
  );

  constructor() {
    if (this.isBrowser) {
      this.load();
      if (this.kind !== 'services') {
        this.records
          .me()
          .then((me) => this.isSuperadmin.set(me.adminLevel === 'superadmin'))
          .catch(() => this.isSuperadmin.set(false));
      }
    }
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    this.loading.set(true);
    try {
      const list = await this.records.list(this.kind, this.archived());
      this.fields.set(list.fields);
      this.rows.set(list.records.sort((a, b) => sortKey(b).localeCompare(sortKey(a))));
      this.selected.set(new Set());
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  protected toggleArchived(): void {
    this.archived.update((a) => !a);
    this.notice.set(null);
    this.load();
  }

  // ---------- Picking several orders ----------

  protected isPicked(row: RecordRow): boolean {
    return this.selected().has(row.id);
  }

  protected pick(row: RecordRow, on: boolean): void {
    this.selected.update((set) => {
      const next = new Set(set);
      if (on) next.add(row.id);
      else next.delete(row.id);
      return next;
    });
  }

  protected pickAll(on: boolean): void {
    this.selected.set(on ? new Set(this.shown().map((r) => r.id)) : new Set());
  }

  // Archive (or restore, in the archive) every picked order
  protected async archivePicked(): Promise<void> {
    const ids = this.pickedShown().map((r) => r.id);
    if (!ids.length) return;
    const restoring = this.archived();
    const question = restoring
      ? `Restore ${ids.length} ${this.word}(s) from the archive?`
      : `Move ${ids.length} ${this.word}(s) to the archive? They can be restored from there.`;
    if (!confirm(question)) return;
    const archive = (id: string) =>
      this.kind === 'services' ? this.records.archive('services', id) : this.records.remove(this.kind, id);
    await this.bulk(ids, (id) => (restoring ? this.records.restore(this.kind, id) : archive(id)), restoring ? 'restored' : 'archived');
  }

  // Erase every picked one for good: orders by the superadmin only; a
  // service only while no order uses it
  protected async purgePicked(): Promise<void> {
    const ids = this.pickedShown().map((r) => r.id);
    if (!ids.length) return;
    const typed = prompt(
      this.kind === 'services'
        ? `Delete ${ids.length} service(s) for good?\n\nThey can't be restored. Services that have orders are skipped (archive those).\nType DELETE to confirm:`
        : this.kind === 'clients'
          ? `Delete ${ids.length} client(s) for good?\n\nEverything of theirs is erased and can't be restored: their orders, files, 1% declarations, chats and website login. Admins are skipped.\nType DELETE to confirm:`
          : this.kind === 'lawyers'
          ? `Delete ${ids.length} lawyer(s) for good?\n\nTheir records, files and lawyer access are erased and can't be restored. Their past work stays on the orders. Lawyers with open assignments are skipped.\nType DELETE to confirm:`
          : `Delete ${ids.length} order(s) for good?\n\nTheir records, files and history are erased and can't be restored.\nType DELETE to confirm:`,
    );
    if (typed === null) return;
    if (typed.trim() !== 'DELETE') {
      this.error.set('You didn’t type DELETE, so nothing was deleted.');
      return;
    }
    await this.bulk(
      ids,
      (id) =>
        this.kind === 'services'
          ? this.records.remove('services', id)
          : this.records.purge(this.kind as 'orders' | 'clients' | 'lawyers', id),
      'deleted',
    );
  }

  // One order at a time, so each is logged on its own and one failure
  // doesn't stop the rest
  private async bulk(ids: string[], job: (id: string) => Promise<unknown>, done: string): Promise<void> {
    this.error.set(null);
    this.notice.set(null);
    this.busy.set(true);
    const failed: string[] = [];
    let firstError = '';
    for (const id of ids) {
      try {
        await job(id);
      } catch (error) {
        failed.push(id);
        firstError ||= adminErrorMessage(error);
      }
    }
    this.busy.set(false);
    await this.load();
    const ok = ids.length - failed.length;
    if (ok) this.notice.set(`${ok} ${this.word}(s) ${done}.`);
    if (failed.length) this.error.set(`Not ${done}: ${failed.join(', ')} — ${firstError}`);
  }

  protected open(row: RecordRow): void {
    this.router.navigate(['/admin', this.kind, row.id]);
  }

  protected cell(f: Field, row: RecordRow): string {
    return show(f, row.values[f.key] ?? null, String(row.values['currency'] ?? ''));
  }

  // ---------- Fields ----------

  protected async look(f: Field, change: Partial<Field>): Promise<void> {
    await this.fieldJob(() => this.records.setField(this.kind, f.key, change));
  }

  protected async addField(key: string, label: string, type: string): Promise<void> {
    if (!key.trim()) return;
    await this.fieldJob(() =>
      this.records.addField(this.kind, key.trim(), { label: label.trim() || undefined, type: type as FieldType }),
    );
  }

  protected async removeField(f: Field): Promise<void> {
    if (!confirm(`Remove the field "${f.label}" from the panel? Values already saved on records stay.`)) return;
    await this.fieldJob(() => this.records.removeField(this.kind, f.key));
  }

  private async fieldJob(job: () => Promise<Field[]>): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      this.fields.set(await job());
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}

// Newest first: by created date when there is one
function sortKey(r: RecordRow): string {
  return String(r.values['createdAt'] ?? r.values['updatedAt'] ?? '');
}

// A value as one short line in the table
export function show(f: Field, value: FieldValue, currency = ''): string {
  if (value === null || value === undefined || value === '') return '—';
  switch (f.type) {
    case 'boolean':
      return value ? 'Yes' : 'No';
    case 'money':
      return `${Number(value).toLocaleString('en-US')} ${currency || ''}`.trim();
    case 'date':
    case 'datetime': {
      const d = new Date(String(value));
      return Number.isNaN(d.getTime())
        ? String(value)
        : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Tbilisi' });
    }
    case 'list':
      return Array.isArray(value) ? value.join(', ') : String(value);
    case 'object':
      return '{…}';
    default: {
      const text = String(value);
      return text.length > 80 ? text.slice(0, 80) + '…' : text;
    }
  }
}
