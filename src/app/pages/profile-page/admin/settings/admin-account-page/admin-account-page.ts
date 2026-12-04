import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { AdminAccount, Permission } from '../../../../../core/models/records';
import { AdminRecordsService } from '../../../../../core/services/admin-records.service';
import { AuthService } from '../../../../../core/services/auth.service';
import { MIN_PASSWORD } from '../../../../auth-page/auth-utils';
import { adminErrorMessage } from '../../admin-links';

// Settings (the admin's own, beside Admin Profile): their password, and for a
// superadmin every admin: add new ones (each gets an admin login of their
// own, separate from any client account), set their level and permissions,
// remove them. The company's settings are System Settings (/admin/settings).
@Component({
  selector: 'app-admin-account-page',
  templateUrl: './admin-account-page.html',
  styleUrl: '../../admin-profile/admin-profile-page/admin-profile-page.scss',
})
export class AdminAccountPage {
  private readonly records = inject(AdminRecordsService);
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
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- Password ----------

  // Current password, then the new one twice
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
