import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FieldValue, RecordDetail } from '../../../../../core/models/records';
import { AdminRecordsService } from '../../../../../core/services/admin-records.service';
import { AdminService } from '../../../../../core/services/admin.service';
import { readUpload } from '../../../../../core/services/read-upload';
import { Shape } from '../../../../../shared/kit/shapes/shape';
import { SteppedFrame } from '../../../../../shared/kit/stepped-frame/stepped-frame';
import { AdminDeclarationsPage } from '../admin-declarations-page/admin-declarations-page';
import { AdminRecordForm } from '../../shared/admin-record-form/admin-record-form';
import { AdminWorkflowEditor } from '../admin-workflow-editor/admin-workflow-editor';
import { adminErrorMessage } from '../../admin-links';

// A service's own tool, shown first on its page (by the service's plugin)
const TOOLS: Record<string, string> = { 'small-business-declarations': 'Income reports' };

// Who can order the service (the service's `requires`)
const WHO = [
  { value: 'guest', label: 'Anyone (guests too)' },
  { value: 'user', label: 'Signed-in clients' },
  { value: 'verified', label: 'Verified clients' },
];

// Who works on the service's orders (the service's `assignmentModel`,
// core/assignment.js): each order on its own (auction → automatic →
// admin), or the whole ongoing service given to its lawyers (`lawyers`)
const MODELS = [
  { value: 'order-based', label: 'Order-Based', hint: 'Each order: auction → automatic → admin' },
  { value: 'service-based', label: 'Service-Based', hint: 'The whole service, to its lawyers' },
];

// A lawyer who can be given a service
interface LawyerOption {
  id: string;
  name: string;
}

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
  protected readonly models = MODELS;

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

  protected readonly model = computed(() =>
    this.text('assignmentModel') === 'service-based' ? 'service-based' : 'order-based',
  );
  protected readonly serviceLawyers = computed<string[]>(() => {
    const list = this.v()['lawyers'];
    return Array.isArray(list) ? list : [];
  });
  // Approved and active lawyers, and anyone already on the service
  protected readonly lawyerOptions = signal<LawyerOption[]>([]);

  constructor() {
    if (this.isBrowser) this.load();
  }

  private async load(): Promise<void> {
    this.error.set(null);
    try {
      this.detail.set(await this.records.get('services', this.id));
      if (this.model() === 'service-based') await this.loadLawyers();
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    }
  }

  private async loadLawyers(): Promise<void> {
    if (this.lawyerOptions().length) return;
    const { records } = await this.records.list('lawyers');
    const on = this.serviceLawyers();
    this.lawyerOptions.set(
      records
        .filter(
          (r) => ['approved', 'active'].includes(String(r.values['status'])) || on.includes(r.id),
        )
        .map((r) => ({ id: r.id, name: r.title }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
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

  // Assignment model: changed right from the details
  protected setModel(select: HTMLSelectElement): void {
    const assignmentModel = select.value;
    if (assignmentModel === this.model()) return;
    if (
      assignmentModel === 'service-based' &&
      !confirm(
        `Make "${this.text('name')}" Service-Based? New orders of it get no auction: the client is given to one of the service's lawyers.`,
      )
    ) {
      select.value = this.model();
      return;
    }
    this.run(
      async () => {
        this.detail.set(await this.records.update('services', this.id, { assignmentModel }));
        if (assignmentModel === 'service-based') await this.loadLawyers();
      },
      'Saved: ' + (MODELS.find((m) => m.value === assignmentModel)?.label ?? assignmentModel) + '.',
    );
  }

  // A lawyer on or off the service (service-based)
  protected toggleLawyer(id: string, on: boolean): void {
    const current = this.serviceLawyers();
    const lawyers = on ? [...current, id] : current.filter((x) => x !== id);
    const name = this.lawyerOptions().find((l) => l.id === id)?.name ?? id;
    this.run(
      async () => this.detail.set(await this.records.update('services', this.id, { lawyers })),
      on ? `${name} is on the service.` : `${name} is off the service.`,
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
