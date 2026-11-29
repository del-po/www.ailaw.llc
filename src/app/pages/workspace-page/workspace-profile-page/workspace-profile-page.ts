import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { readUpload } from '../../../core/services/read-upload';
import { ProfileChanges, WorkspaceService } from '../../../core/services/workspace.service';
import { LawyerProfile, NotificationSetting } from '../../../core/models/lawyer';
import { Shape } from '../../../shared/kit/shapes/shape';

const TEXT_FIELDS = [
  'phone',
  'address',
  'languages',
  'specializations',
  'experience',
  'education',
  'qualifications',
  'availability',
  'bio',
  'iban',
] as const;

// My Profile: photo, contact details, professional background, licence,
// and which notifications arrive by email or Telegram
@Component({
  selector: 'app-workspace-profile-page',
  imports: [DatePipe, Shape],
  templateUrl: './workspace-profile-page.html',
  styleUrl: './workspace-profile-page.scss',
})
export class WorkspaceProfilePage {
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly profile = signal<LawyerProfile | null>(null);
  protected readonly settings = signal<NotificationSetting[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly initials = computed(() => {
    const p = this.profile();
    return p ? (p.firstName.charAt(0) + p.lastName.charAt(0)).toUpperCase() : '·';
  });

  constructor() {
    afterNextRender(async () => {
      try {
        this.show(await this.workspace.profile());
      } catch (error) {
        this.error.set(authErrorMessage(error) ?? 'Your profile could not be loaded.');
      }
    });
  }

  protected save(form: HTMLFormElement, event: Event): void {
    event.preventDefault();
    const value = (name: string) =>
      (form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement).value.trim();
    const changes: ProfileChanges = {};
    for (const name of TEXT_FIELDS) changes[name] = value(name);
    this.change(changes, 'Your profile is saved.', () => {
      (form.elements.namedItem('iban') as HTMLInputElement).value = '';
    });
  }

  protected async photo(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    this.change({ photo: await readUpload(file) }, 'Your photo is saved.');
    input.value = '';
  }

  protected removePhoto(): void {
    this.change({ removePhoto: true }, 'Your photo is removed.');
  }

  // One checkbox: a notification type through one channel
  protected toggle(type: string, channel: string, on: boolean): void {
    this.change({ notifications: { [type]: { [channel]: on } } }, 'Notification settings saved.');
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    this.workspace.current.set(null);
    await this.router.navigateByUrl('/workspace/login');
  }

  private async change(changes: ProfileChanges, done: string, after?: () => void): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      this.show(await this.workspace.updateProfile(changes));
      after?.();
      this.notice.set(done);
    } catch (error) {
      this.error.set(authErrorMessage(error) ?? 'Something went wrong.');
    } finally {
      this.busy.set(false);
    }
  }

  private show(view: { profile: LawyerProfile; notifications: NotificationSetting[] }): void {
    this.profile.set(view.profile);
    this.settings.set(view.notifications);
  }
}
