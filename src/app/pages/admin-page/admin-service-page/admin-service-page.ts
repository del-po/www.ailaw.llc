import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FieldValue, RecordDetail } from '../../../core/models/records';
import { AdminRecordsService } from '../../../core/services/admin-records.service';
import { AdminService } from '../../../core/services/admin.service';
import { readUpload } from '../../../core/services/read-upload';
import { Shape } from '../../../shared/kit/shapes/shape';
import { SteppedFrame } from '../../../shared/kit/stepped-frame/stepped-frame';
import { AdminDeclarationsPage } from '../admin-declarations-page/admin-declarations-page';
import { AdminRecordForm } from '../admin-record-form/admin-record-form';
import { AdminWorkflowEditor } from '../admin-workflow-editor/admin-workflow-editor';
import { adminErrorMessage } from '../admin-links';

// A service's own tool, shown first on its page (by the service's plugin)
const TOOLS: Record<string, string> = { 'small-business-declarations': 'Income reports' };

// Who can order the service (the service's `requires`)
const WHO = [
  { value: 'guest', label: 'Anyone (guests too)' },
  { value: 'user', label: 'Signed-in clients' },
  { value: 'verified', label: 'Verified clients' },
];

// One service, on one page: its tool first when it has one (1%
// Declarations: every client's income reports), then its details, briefly.
// Edit opens every field the service has in the database, with its steps.
@Component({
  selector: 'app-admin-service-page',
  imports: [
    DatePipe,
    DecimalPipe,
    RouterLink,
    Shape,
    SteppedFrame,
    AdminDeclarationsPage,
    AdminRecordForm,
    AdminWorkflowEditor,
  ],
  templateUrl: './admin-service-page.html',
  styleUrl: './admin-service-page.scss',
})
export class AdminServicePage {
  private readonly records = inject(AdminRecordsService);
  private readonly admin = inject(AdminService);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  protected readonly who = WHO;

  protected readonly detail = signal<RecordDetail | null>(null);
  protected readonly editing = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected readonly v = computed<Record<string, FieldValue>>(
    () => this.detail()?.record.values ?? {},
  );
  protected readonly archived = computed(() => this.detail()?.record.archived === true);
  protected readonly tool = computed(() => TOOLS[this.text('plugin')] ?? '');

  constructor() {
    if (this.isBrowser) this.load();
  }

  private async load(): Promise<void> {
    this.error.set(null);
    try {
      this.detail.set(await this.records.get('services', this.id));
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    }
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

  // ---------- Showing ----------

  protected text(key: string): string {
    const value = this.v()[key];
    return value === null || value === undefined ? '' : String(value);
  }

  protected num(key: string): number | null {
    const value = this.v()[key];
    return value === null || value === undefined || value === '' ? null : Number(value);
  }

  // ---------- Changing ----------

  protected save(values: Record<string, FieldValue>): void {
    if (!Object.keys(values).length) {
      this.editing.set(false);
      return;
    }
    this.run(async () => {
      this.detail.set(await this.records.update('services', this.id, values));
      this.editing.set(false);
    }, 'Saved.');
  }

  // Who can order: changed right from the details
  protected setWho(requires: string): void {
    if (requires === this.text('requires')) return;
    this.run(
      async () => this.detail.set(await this.records.update('services', this.id, { requires })),
      'Saved: ' +
        (WHO.find((w) => w.value === requires)?.label ?? requires).toLowerCase() +
        ' can order it.',
    );
  }

  protected upload(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.run(async () => {
      await this.admin.uploadServiceImage(Number(this.v()['number']), await readUpload(file));
      await this.load();
    }, 'Picture saved.');
  }

  protected archive(): void {
    if (
      !confirm(
        `Move "${this.text('name')}" to the archive? It goes off the site and can be restored.`,
      )
    )
      return;
    this.run(async () => {
      await this.records.archive('services', this.id);
      await this.router.navigate(['/admin/services']);
    });
  }

  protected restore(): void {
    this.run(
      async () => this.detail.set(await this.records.restore('services', this.id)),
      'Restored.',
    );
  }

  protected remove(): void {
    if (!confirm(`Delete "${this.text('name')}" for good? Only possible while no order uses it.`))
      return;
    this.run(async () => {
      await this.records.remove('services', this.id);
      await this.router.navigate(['/admin/services']);
    });
  }
}
