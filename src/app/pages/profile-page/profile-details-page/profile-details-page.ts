import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ProfileUpdate } from '../../../core/models/profile';
import { AuthService } from '../../../core/services/auth.service';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { Shape } from '../../../shared/kit/shapes/shape';
import { countryFromPhone } from '../../../core/content/dial-codes';

// The form's status, for its message
interface FormState {
  busy: boolean;
  error: string | null;
  done: string | null;
}

const IDLE: FormState = { busy: false, error: null, done: null };

// My Profile: personal and contact information (an empty country fills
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
  // The new address the confirmation link went to
  protected readonly emailSent = signal<string | null>(null);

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

    this.details.set({ busy: true, error: null, done: null });
    try {
      await this.auth.updateProfile({
        firstName: value('firstName'),
        lastName: value('lastName'),
        displayName: value('displayName'),
        phone: value('phone'),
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
