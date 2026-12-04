import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { CommunicationsService, MyChannels } from '../../../core/services/communications.service';
import { Shape } from '../../../shared/kit/shapes/shape';
import { Icon } from '../../../shared/kit/icon/icon';

// Typed by the person to confirm deleting the account
const DELETE_WORD = 'DELETE';

// One status per block, so each shows its own message
interface FormState {
  busy: boolean;
  error: string | null;
  done: string | null;
}

const IDLE: FormState = { busy: false, error: null, done: null };

// Settings: how AI Law reaches the client (email always, Telegram when
// connected), and deleting the account
@Component({
  selector: 'app-profile-settings-page',
  imports: [DatePipe, Shape, Icon],
  templateUrl: './profile-settings-page.html',
  styleUrl: './profile-settings-page.scss',
})
export class ProfileSettingsPage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly comms = inject(CommunicationsService);
  private readonly router = inject(Router);

  protected readonly deleteWord = DELETE_WORD;

  protected readonly removal = signal<FormState>(IDLE);
  protected readonly confirmingDelete = signal(false);

  // Channels: email always; Telegram through the AI Law bot
  protected readonly channels = signal<MyChannels | null>(null);
  protected readonly telegram = signal<FormState>(IDLE);
  protected readonly telegramOn = computed(
    () => !!this.channels()?.channels.some((c) => c.key === 'telegram' && c.enabled),
  );

  ngOnInit(): void {
    this.comms
      .mine()
      .then((c) => this.channels.set(c))
      .catch(() => undefined);
  }

  // ---------- How we reach you ----------

  // Opens the bot with a one-time link; once they press Start, Refresh shows it
  protected connectTelegram(): void {
    const tab = window.open('', '_blank');
    this.run(
      this.telegram,
      'Press Start in Telegram, then come back and press Refresh.',
      async () => {
        const { url } = await this.comms.telegramLink();
        if (tab) tab.location.href = url;
        else window.location.href = url;
      },
    ).then(() => {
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
