import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { ProfileUpdate } from '../../../core/models/profile';
import { AuthService } from '../../../core/services/auth.service';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { CommunicationsService, MyChannels } from '../../../core/services/communications.service';
import { Shape } from '../../../shared/kit/shapes/shape';
import { ThemeSwitch } from '../../../shared/components/theme-switch/theme-switch';
import { MIN_PASSWORD } from '../../auth-page/auth-utils';

// Typed by the person to confirm deleting the account
const DELETE_WORD = 'DELETE';

// One status per form, so each shows its own message
interface FormState {
  busy: boolean;
  error: string | null;
  done: string | null;
}

const IDLE: FormState = { busy: false, error: null, done: null };

const PROVIDER_NAMES: Record<string, string> = {
  password: 'Email and password',
  'google.com': 'Google',
};

// Client Details: personal and contact information, how AI Law reaches
// them (email always, Telegram when connected), password and security,
// account preferences (theme, deleting the account)
@Component({
  selector: 'app-profile-details-page',
  imports: [DatePipe, Shape, ThemeSwitch],
  templateUrl: './profile-details-page.html',
  styleUrl: './profile-details-page.scss',
})
export class ProfileDetailsPage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly comms = inject(CommunicationsService);
  private readonly router = inject(Router);

  protected readonly minPassword = MIN_PASSWORD;
  protected readonly deleteWord = DELETE_WORD;

  protected readonly details = signal<FormState>(IDLE);
  protected readonly password = signal<FormState>(IDLE);
  protected readonly removal = signal<FormState>(IDLE);
  protected readonly confirmingDelete = signal(false);

  // Channels: email always; Telegram through the AI Law bot
  protected readonly channels = signal<MyChannels | null>(null);
  protected readonly telegram = signal<FormState>(IDLE);
  protected readonly telegramOn = computed(() =>
    !!this.channels()?.channels.some((c) => c.key === 'telegram' && c.enabled),
  );

  ngOnInit(): void {
    this.comms.mine().then((c) => this.channels.set(c)).catch(() => undefined);
  }

  // Opens the bot with a one-time link; once they press Start, Refresh shows it
  protected connectTelegram(): void {
    const tab = window.open('', '_blank');
    this.run(this.telegram, 'Press Start in Telegram, then come back and press Refresh.', async () => {
      const { url } = await this.comms.telegramLink();
      if (tab) tab.location.href = url;
      else window.location.href = url;
    }).then(() => {
      if (this.telegram().error) tab?.close();
    });
  }

  protected refreshChannels(): void {
    this.run(this.telegram, null, async () => this.channels.set(await this.comms.mine()));
  }

  protected disconnectTelegram(): void {
    this.run(this.telegram, 'Telegram is disconnected.', async () =>
      this.channels.set(await this.comms.telegramUnlink()),
    );
  }

  // "Email and password, Google"
  protected readonly signInMethods = computed(() =>
    (this.auth.profile()?.Providers ?? '')
      .split(',')
      .filter(Boolean)
      .map((id) => PROVIDER_NAMES[id] ?? id)
      .join(', '),
  );

  // ---------- Details ----------

  protected saveDetails(event: Event, form: HTMLFormElement): void {
    event.preventDefault();
    const value = (name: string) =>
      (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement).value.trim();

    this.run(this.details, 'Your details are saved.', () =>
      this.auth.updateProfile({
        firstName: value('firstName'),
        lastName: value('lastName'),
        displayName: value('displayName'),
        phone: value('phone'),
        country: value('country'),
        entityType: value('entityType') as ProfileUpdate['entityType'],
        gender: value('gender') as ProfileUpdate['gender'],
      }),
    );
  }

  // ---------- Password ----------

  protected changePassword(
    event: Event,
    current: string,
    next: string,
    repeat: string,
    form: HTMLFormElement,
  ): void {
    event.preventDefault();

    if (next !== repeat) {
      this.password.set({ ...IDLE, error: "The two new passwords don't match." });
      return;
    }

    this.run(this.password, 'Your password is changed.', async () => {
      await this.auth.changePassword(current, next);
      form.reset();
    });
  }

  // ---------- Delete account ----------

  protected deleteAccount(event: Event, form: HTMLFormElement): void {
    event.preventDefault();
    const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | null;
    const confirmWord = field('confirm')?.value ?? '';
    const currentPassword = field('password')?.value;

    if (confirmWord.trim().toUpperCase() !== DELETE_WORD) {
      this.removal.set({ ...IDLE, error: `Type ${DELETE_WORD} to confirm.` });
      return;
    }

    this.run(this.removal, null, async () => {
      await this.auth.deleteAccount(currentPassword);
      await this.router.navigateByUrl('/');
    });
  }

  // ---------- Helpers ----------

  private async run(
    state: ReturnType<typeof signal<FormState>>,
    doneMessage: string | null,
    action: () => Promise<void>,
  ): Promise<void> {
    state.set({ busy: true, error: null, done: null });
    try {
      await action();
      state.set({ ...IDLE, done: doneMessage });
    } catch (error) {
      state.set({ ...IDLE, error: authErrorMessage(error) });
    }
  }
}
