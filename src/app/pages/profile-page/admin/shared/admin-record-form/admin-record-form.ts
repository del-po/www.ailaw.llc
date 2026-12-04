import { Component, computed, effect, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Field, FieldValue } from '../../../../../core/models/records';

const TBILISI = 'Asia/Tbilisi';

export interface FieldGroup {
  name: string;
  fields: Field[];
}

// The editor for one record, drawn from the section's fields (records:fields):
// a control per field by its type, in its group and order. Nothing here
// names a field: a field added to the database appears by itself.
// Read-only fields show their value and why they can't be changed here.
// `save` sends only what changed, in the shape the engine expects.
@Component({
  selector: 'app-admin-record-form',
  imports: [RouterLink],
  templateUrl: './admin-record-form.html',
  styleUrl: './admin-record-form.scss',
})
export class AdminRecordForm {
  readonly fields = input.required<Field[]>();
  readonly values = input<Record<string, FieldValue>>({});
  // A new record: read-only fields are left out
  readonly creating = input(false);
  readonly busy = input(false);

  readonly save = output<Record<string, FieldValue>>();

  // What the admin has typed, by field, as the controls hold it (text)
  protected readonly draft = signal<Record<string, string | boolean>>({});

  protected readonly groups = computed<FieldGroup[]>(() => {
    const groups: FieldGroup[] = [];
    for (const f of this.fields()) {
      if (f.hidden || (this.creating() && f.readOnly)) continue;
      let group = groups.find((g) => g.name === f.group);
      if (!group) groups.push((group = { name: f.group, fields: [] }));
      group.fields.push(f);
    }
    return groups;
  });

  protected readonly changed = computed(() => Object.keys(this.changes()).length);

  constructor() {
    // A new record loaded: the controls start from its values
    effect(() => {
      const values = this.values();
      const start: Record<string, string | boolean> = {};
      for (const f of this.fields()) start[f.key] = toControl(f, values[f.key] ?? null);
      this.draft.set(start);
    });
  }

  protected set(key: string, value: string | boolean): void {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }

  protected value(key: string): string {
    return String(this.draft()[key] ?? '');
  }

  protected checked(key: string): boolean {
    return this.draft()[key] === true;
  }

  // A choice's options, with the current value kept even if no longer listed
  protected options(f: Field): string[] {
    const current = this.value(f.key);
    const list = f.options ?? [];
    return current && !list.includes(current) ? [current, ...list] : list;
  }

  protected linkOf(f: Field): string[] | null {
    const id = this.value(f.key);
    return f.ref && id ? ['/admin', f.ref, id] : null;
  }

  // Only the fields whose control differs from the record, converted back
  private changes(): Record<string, FieldValue> {
    const out: Record<string, FieldValue> = {};
    const values = this.values();
    for (const f of this.fields()) {
      if (f.readOnly || f.hidden) continue;
      const now = this.draft()[f.key];
      if (now === undefined || now === toControl(f, values[f.key] ?? null)) continue;
      out[f.key] = fromControl(f, now);
    }
    return out;
  }

  protected submit(): void {
    const changes = this.changes();
    if (Object.keys(changes).length) this.save.emit(changes);
  }

  protected reset(): void {
    const values = this.values();
    const start: Record<string, string | boolean> = {};
    for (const f of this.fields()) start[f.key] = toControl(f, values[f.key] ?? null);
    this.draft.set(start);
  }

  protected picture(key: string): string {
    const v = this.values()[key];
    return typeof v === 'string' && /^https?:\/\//.test(v) ? v : '';
  }
}

// ---------- Values ↔ controls ----------

// A stored value → what its control shows
function toControl(f: Field, value: FieldValue): string | boolean {
  if (f.type === 'boolean') return value === true;
  if (value === null || value === undefined) return '';
  switch (f.type) {
    case 'date':
      return dayOf(String(value));
    case 'datetime':
      return localTime(String(value));
    case 'list':
      return Array.isArray(value) ? value.join(', ') : String(value);
    case 'object':
      return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
    default:
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
}

// A control's text → what the engine takes
function fromControl(f: Field, value: string | boolean): FieldValue {
  if (f.type === 'boolean') return value === true;
  const text = String(value).trim();
  if (text === '') return null;
  switch (f.type) {
    case 'number':
    case 'money':
      return Number(text);
    case 'list':
      return text.split(',').map((x) => x.trim()).filter(Boolean);
    case 'datetime':
      // The control is Tbilisi time; sent with its offset
      return text.length === 16 ? text + ':00+04:00' : text;
    default:
      return text;
  }
}

// ISO → "2026-11-29", the Tbilisi day
function dayOf(isoText: string): string {
  const date = new Date(isoText);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: TBILISI }).format(date);
}

// ISO → "2026-11-29T14:05" in Tbilisi time, for datetime-local
function localTime(isoText: string): string {
  const date = new Date(isoText);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TBILISI,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}
