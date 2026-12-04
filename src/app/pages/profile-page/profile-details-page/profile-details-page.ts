import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ProfileUpdate } from '../../../core/models/profile';
import { AuthService } from '../../../core/services/auth.service';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { Shape } from '../../../shared/kit/shapes/shape';

// The form's status, for its message
interface FormState {
  busy: boolean;
  error: string | null;
  done: string | null;
}

const IDLE: FormState = { busy: false, error: null, done: null };

// My Profile: personal and contact information. How AI Law reaches the
// client and deleting the account are under Settings.
@Component({
  selector: 'app-profile-details-page',
  imports: [DatePipe, Shape],
  templateUrl: './profile-details-page.html',
  styleUrl: './profile-details-page.scss',
})
export class ProfileDetailsPage {
  protected readonly auth = inject(AuthService);

  protected readonly details = signal<FormState>(IDLE);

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
