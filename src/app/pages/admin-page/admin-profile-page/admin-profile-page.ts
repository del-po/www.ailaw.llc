import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { DatePipe, isPlatformBrowser } from '@angular/common';
import { AdminAccount, Permission } from '../../../core/models/records';
import { AdminRecordsService } from '../../../core/services/admin-records.service';
import { readUpload } from '../../../core/services/read-upload';
import { AuthService } from '../../../core/services/auth.service';
import { MIN_PASSWORD } from '../../auth-page/auth-utils';
import { AdminLayout } from '../admin-layout/admin-layout';
import { adminErrorMessage } from '../admin-links';

// Admin Profile: the signed-in admin's own details (photo, first and last
// name, phone, email) and their login: the email, changed with a link sent
// to the new address, and the password. A
// superadmin also sees every admin here, adds new ones (each gets an admin
// login of their own, separate from any client account) and sets their
// level and permissions.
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
  protected readonly admins = signal<AdminAccount[]>([]);
  protected readonly permissions = signal<Permission[]>([]);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected readonly isSuper = computed(() => this.me()?.adminLevel === 'superadmin');

  constructor() {
    if (this.isBrowser) this.load();
  }

  private async load(): Promise<void> {
    try {
      this.me.set(await this.records.me());
      if (this.isSuper()) {
        const list = await this.records.admins();
        this.admins.set(list.admins);
        this.permissions.set(list.permissions);
      }
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    }
  }

  private async run(job: () => Promise<unknown>, done: string): Promise<void> {
    this.error.set(null);
    this.notice.set(null);
    this.busy.set(true);
    try {
      await job();
      this.notice.set(done);
      this.layout.loadMe();
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- Own profile ----------

  protected saveMe(form: HTMLFormElement): void {
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value.trim();
    this.run(async () => {
      this.me.set(
        await this.records.updateMe({
          firstName: field('firstName'),
          lastName: field('lastName'),
          phone: field('phone'),
        }),
      );
    }, 'Profile saved.');
  }

  // The new address gets a link; the email changes once it is opened. The
  // current password is asked for only when Firebase wants a fresh sign-in
  protected readonly emailSent = signal<string | null>(null);
  protected readonly emailNeedsPassword = signal(false);

  protected async changeEmail(form: HTMLFormElement): Promise<void> {
    const field = (name: string) =>
      (form.elements.namedItem(name) as HTMLInputElement | null)?.value.trim() ?? '';
    const email = field('newEmail').toLowerCase();
    if (email === (this.me()?.email ?? '').toLowerCase()) {
      this.error.set('That is already your email.');
      return;
    }
    const password = this.emailNeedsPassword() ? field('password') : null;
    this.error.set(null);
    this.notice.set(null);
    this.busy.set(true);
    try {
      await this.auth.changeEmail(password, email);
      this.emailSent.set(email);
      this.emailNeedsPassword.set(false);
      this.notice.set(`A confirmation link is on its way to ${email}.`);
    } catch (error) {
      if ((error as { code?: string })?.code === 'auth/requires-recent-login') {
        this.emailNeedsPassword.set(true);
        this.error.set('For your security, type your current password, then press Change email again.');
      } else {
        this.error.set(adminErrorMessage(error));
      }
    } finally {
      this.busy.set(false);
    }
  }

  // Current password, then the new one twice; the same password next sign-in on
  protected readonly minPassword = MIN_PASSWORD;

  protected changePassword(form: HTMLFormElement): void {
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value;
    const next = field('next');
    if (next.length < MIN_PASSWORD) {
      this.error.set(`The new password needs at least ${MIN_PASSWORD} characters.`);
      return;
    }
    if (next !== field('repeat')) {
      this.error.set("The two new passwords don't match.");
      return;
    }
    this.run(async () => {
      await this.auth.changePassword(field('current'), next);
      form.reset();
    }, 'Your password is changed.');
  }

  protected photo(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) this.run(async () => this.me.set(await this.records.updateMe({ photo: await readUpload(file) })), 'Photo saved.');
  }

  protected removePhoto(): void {
    this.run(async () => this.me.set(await this.records.updateMe({ removePhoto: true })), 'Photo removed.');
  }

  // ---------- Admins (superadmin) ----------

  protected setLevel(a: AdminAccount, level: string): void {
    this.change(a, { adminLevel: level as 'admin' | 'superadmin' }, 'Level changed.');
  }

  protected setPermission(a: AdminAccount, key: string, on: boolean): void {
    this.change(a, { permissions: { ...a.permissions, [key]: on } }, 'Permissions saved.');
  }

  protected removeAdmin(a: AdminAccount): void {
    if (!confirm(`Remove ${a.displayName || a.email} as admin? Their admin login is deleted; a client account they may have stays.`)) {
      return;
    }
    this.run(async () => {
      await this.records.removeAdmin(a.adminId);
      this.admins.set((await this.records.admins()).admins);
    }, 'Admin removed.');
  }

  // The new admin is emailed a link to set their password, and the admin login page
  protected addAdmin(form: HTMLFormElement): void {
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value.trim();
    const email = field('email');
    if (!email) return;
    this.run(async () => {
      await this.records.addAdmin(email, field('firstName'), field('lastName'));
      this.admins.set((await this.records.admins()).admins);
      form.reset();
    }, `Admin added. ${email} was emailed a link to set their password.`);
  }

  private change(
    a: AdminAccount,
    change: { adminLevel?: 'admin' | 'superadmin'; permissions?: Record<string, boolean> },
    done: string,
  ): void {
    this.run(async () => {
      await this.records.setAdmin({ adminId: a.adminId, ...change });
      this.admins.set((await this.records.admins()).admins);
    }, done);
  }
}
