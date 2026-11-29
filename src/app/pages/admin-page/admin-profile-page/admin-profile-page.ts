import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { DatePipe, isPlatformBrowser } from '@angular/common';
import { AdminAccount, Permission } from '../../../core/models/records';
import { AdminRecordsService } from '../../../core/services/admin-records.service';
import { readUpload } from '../../../core/services/read-upload';
import { AdminLayout } from '../admin-layout/admin-layout';
import { adminErrorMessage } from '../admin-links';

// Admin Profile: the signed-in admin's own details (photo, name, phone;
// the email is the login's), their level and permissions. A superadmin
// also sees every admin here and decides who is one, at which level, with
// which permissions.
@Component({
  selector: 'app-admin-profile-page',
  imports: [DatePipe],
  templateUrl: './admin-profile-page.html',
  styleUrl: './admin-profile-page.scss',
})
export class AdminProfilePage {
  private readonly records = inject(AdminRecordsService);
  private readonly layout = inject(AdminLayout);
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
          displayName: field('displayName'),
          phone: field('phone'),
        }),
      );
    }, 'Profile saved.');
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
    this.change(a, { role: 'admin', adminLevel: level as 'admin' | 'superadmin' }, 'Level changed.');
  }

  protected setPermission(a: AdminAccount, key: string, on: boolean): void {
    this.change(a, { role: 'admin', permissions: { ...a.permissions, [key]: on } }, 'Permissions saved.');
  }

  protected removeAdmin(a: AdminAccount): void {
    if (confirm(`Take admin access away from ${a.displayName || a.email}?`)) {
      this.change(a, { role: 'client' }, 'No longer an admin.');
    }
  }

  // A client code or an email. The new admin is emailed the admin login page.
  protected addAdmin(key: string): void {
    key = key.trim();
    if (!key) return;
    this.error.set(null);
    this.notice.set(null);
    this.busy.set(true);
    this.records
      .addAdmin(key)
      .then(async (result) => {
        const list = await this.records.admins();
        this.admins.set(list.admins);
        this.notice.set(
          result.invited
            ? `Invite sent to ${result.email}. They become admin at their first login.`
            : 'Admin added. The admin login link was emailed to them.',
        );
      })
      .catch((error) => this.error.set(adminErrorMessage(error)))
      .finally(() => this.busy.set(false));
  }

  private change(
    a: AdminAccount,
    change: { role: 'admin' | 'client'; adminLevel?: 'admin' | 'superadmin'; permissions?: Record<string, boolean> },
    done: string,
  ): void {
    this.run(async () => {
      await this.records.setAdmin({ clientId: a.clientId, ...change });
      const list = await this.records.admins();
      this.admins.set(list.admins);
    }, done);
  }
}
