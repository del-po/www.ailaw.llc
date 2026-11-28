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

  protected readonly columns = computed(() => this.fields().filter((f) => f.column && !f.hidden));

  protected readonly shown = computed(() => {
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return this.rows();
    return this.rows().filter((r) => {
      const text = (r.id + ' ' + r.title + ' ' + JSON.stringify(r.values)).toLowerCase();
      return words.every((w) => text.includes(w));
    });
  });

  constructor() {
    if (this.isBrowser) this.load();
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    this.loading.set(true);
    try {
      const list = await this.records.list(this.kind, this.archived());
      this.fields.set(list.fields);
      this.rows.set(list.records.sort((a, b) => sortKey(b).localeCompare(sortKey(a))));
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  protected toggleArchived(): void {
    this.archived.update((a) => !a);
    this.load();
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
