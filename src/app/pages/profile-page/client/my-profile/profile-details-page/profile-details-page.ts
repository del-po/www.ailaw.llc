import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ProfileUpdate } from '../../../../../core/models/profile';
import { AuthService } from '../../../../../core/services/auth.service';
import { authErrorMessage } from '../../../../../core/services/auth-errors';
import { Shape } from '../../../../../shared/kit/shapes/shape';
import { cleanPhone, countryFromPhone } from '../../../../../core/content/dial-codes';
import { readUpload } from '../../../../../core/services/read-upload';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// The form's status, for its message
interface FormState {
  busy: boolean;
  error: string | null;
  done: string | null;
}

const IDLE: FormState = { busy: false, error: null, done: null };

// My Profile: their photo (upload, replace, remove), personal and contact
// information (an empty country fills
// itself in from the phone's dialing code), and the email: changed with a
// confirmation link for email-and-password logins, Google's for Google ones.
// How AI Law reaches the client and deleting the account are under Settings.
@Component({
  selector: 'app-profile-details-page',
  imports: [DatePipe, Shape],
  templateUrl: './profile-details-page.html',
  styleUrl: './profile-details-page.scss',
})
export class ProfileDetailsPage {
  protected readonly auth = inject(AuthService);

  protected readonly details = signal<FormState>(IDLE);
  protected readonly email = signal<FormState>(IDLE);
  protected readonly photo = signal<FormState>(IDLE);
  // The new address the confirmation link went to
  protected readonly emailSent = signal<string | null>(null);

  // ---------- Photo ----------

  protected async pickPhoto(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) {
      this.photo.set({ ...IDLE, error: 'Choose a JPG, PNG or WebP picture.' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      this.photo.set({ ...IDLE, error: 'The picture is too large (5 MB at most).' });
      return;
    }
    await this.photoChange(async () => this.auth.setPhoto({ photo: await readUpload(file) }));
  }

  protected async removePhoto(): Promise<void> {
    if (!confirm('Remove your photo?')) return;
    await this.photoChange(() => this.auth.setPhoto({ remove: true }));
  }

  private async photoChange(change: () => Promise<void>): Promise<void> {
    this.photo.set({ busy: true, error: null, done: null });
    try {
      await change();
      this.photo.set(IDLE);
    } catch (error) {
      this.photo.set({ ...IDLE, error: authErrorMessage(error) });
    }
  }

  // ---------- Details ----------

  // "+995 …" fills an empty Country with Georgia; never overwrites one
  protected fillCountry(form: HTMLFormElement, phone: string): void {
    const field = form.elements.namedItem('country') as HTMLInputElement | null;
    if (!field || field.value.trim()) return;
    const country = countryFromPhone(phone);
    if (country) field.value = country;
  }

  protected async changeEmail(event: Event, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    const value = (name: string) =>
      (form.elements.namedItem(name) as HTMLInputElement).value.trim();
    const newEmail = value('newEmail').toLowerCase();
    if (newEmail === (this.auth.profile()?.Email ?? '').toLowerCase()) {
      this.email.set({ ...IDLE, error: 'That is already your email.' });
      return;
    }
    this.email.set({ busy: true, error: null, done: null });
    try {
      await this.auth.changeEmail(value('password'), newEmail);
      this.email.set(IDLE);
      this.emailSent.set(newEmail);
    } catch (error) {
      this.email.set({ ...IDLE, error: authErrorMessage(error) });
    }
  }

  protected async saveDetails(event: Event, form: HTMLFormElement): Promise<void> {
    event.preventDefault();
    const value = (name: string) =>
      (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement).value.trim();
    const phone = cleanPhone(value('phone'));
    if (phone === null) {
      this.details.set({ ...IDLE, error: authErrorMessage(new Error('INVALID_PHONE')) });
      return;
    }

    this.details.set({ busy: true, error: null, done: null });
    try {
      await this.auth.updateProfile({
        firstName: value('firstName'),
        lastName: value('lastName'),
        displayName: value('displayName'),
        phone,
        country: value('country'),
        entityType: value('entityType') as ProfileUpdate['entityType'],
        gender: value('gender') as ProfileUpdate['gender'],
      });
      this.details.set({ ...IDLE, done: 'Your details are saved.' });
    } catch (error) {
      this.details.set({ ...IDLE, error: authErrorMessage(error) });
    }
  }
}
