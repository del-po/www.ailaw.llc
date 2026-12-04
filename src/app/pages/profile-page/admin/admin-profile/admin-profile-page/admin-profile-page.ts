import { Component, PLATFORM_ID, inject, signal } from '@angular/core';
import { DatePipe, isPlatformBrowser } from '@angular/common';
import { AdminAccount, Permission } from '../../../../../core/models/records';
import { AdminRecordsService } from '../../../../../core/services/admin-records.service';
import { readUpload } from '../../../../../core/services/read-upload';
import { AuthService } from '../../../../../core/services/auth.service';
import { AdminLayout } from '../../admin-layout/admin-layout';
import { adminErrorMessage } from '../../admin-links';

// Admin Profile: the signed-in admin's photo and personal information
// (first and last name, phone, email), shown as they are; Edit opens them.
// A new email is the admin login's, confirmed with a link sent to it. The
// password and the admins are under Settings (admin-account-page).
@Component({
  selector: 'app-admin-profile-page',
  imports: [DatePipe],
  templateUrl: './admin-profile-page.html',
  styleUrl: './admin-profile-page.scss',
})
export class AdminProfilePage {
  private readonly records = inject(AdminRecordsService);
  private readonly layout = inject(AdminLayout);
  private readonly auth = inject(AuthService);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly me = signal<(AdminAccount & { permissionList: Permission[] }) | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected readonly editing = signal(false);
  // The new address the link went to; the password, only when Firebase asks
  protected readonly emailSent = signal<string | null>(null);
  protected readonly emailNeedsPassword = signal(false);

  constructor() {
    if (this.isBrowser) this.load();
  }

  private async load(): Promise<void> {
    try {
      this.me.set(await this.records.me());
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    }
  }

  private async run(job: () => Promise<unknown>, done: string): Promise<boolean> {
    this.error.set(null);
    this.notice.set(null);
    this.busy.set(true);
    try {
      await job();
      if (done) this.notice.set(done);
      this.layout.loadMe();
      return true;
    } catch (error) {
      this.error.set(adminErrorMessage(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- Personal information ----------

  protected startEdit(): void {
    this.editing.set(true);
    this.notice.set(null);
    this.error.set(null);
  }

  protected cancelEdit(): void {
    this.editing.set(false);
    this.emailNeedsPassword.set(false);
    this.error.set(null);
  }

  // What changed is saved: names and phone straight away; a new email by link
  protected async save(form: HTMLFormElement): Promise<void> {
    const m = this.me();
    if (!m) return;
    const field = (name: string) =>
      (form.elements.namedItem(name) as HTMLInputElement | null)?.value.trim() ?? '';
    const details = { firstName: field('firstName'), lastName: field('lastName'), phone: field('phone') };
    const changed = (Object.keys(details) as (keyof typeof details)[]).filter(
      (k) => details[k] !== (m[k] ?? ''),
    );
    const email = field('email').toLowerCase();
    const newEmail = email && email !== m.email.toLowerCase() ? email : '';
    if (!changed.length && !newEmail) {
      this.editing.set(false);
      return;
    }

    if (changed.length) {
      const saved = await this.run(async () => this.me.set(await this.records.updateMe(details)), 'Saved.');
      if (!saved) return;
    }
    if (newEmail) {
      const password = this.emailNeedsPassword() ? field('password') : null;
      this.busy.set(true);
      try {
        await this.auth.changeEmail(password, newEmail);
        this.emailSent.set(newEmail);
        this.emailNeedsPassword.set(false);
        this.notice.set(`Saved. A confirmation link is on its way to ${newEmail}.`);
      } catch (error) {
        if ((error as { code?: string })?.code === 'auth/requires-recent-login') {
          this.emailNeedsPassword.set(true);
          this.error.set('For your security, type your current password, then press Save again.');
        } else {
          this.error.set(adminErrorMessage(error));
        }
        this.busy.set(false);
        return;
      }
      this.busy.set(false);
    }
    this.editing.set(false);
  }

  // ---------- Photo ----------

  protected photo(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) this.run(async () => this.me.set(await this.records.updateMe({ photo: await readUpload(file) })), 'Photo saved.');
  }

  protected removePhoto(): void {
    this.run(async () => this.me.set(await this.records.updateMe({ removePhoto: true })), 'Photo removed.');
  }
}
