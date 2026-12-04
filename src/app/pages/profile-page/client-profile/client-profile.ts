import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { ProfilePage, PanelNavItem, PanelPerson } from './frame';

// The profile's sidebar. Log Out sits at the bottom of every panel.
//   My Profile  personal and contact details
//   Orders      every order (1% Declarations as one entry): progress,
//               payments, documents and messages of each
//   Settings    how AI Law reaches them (email, Telegram); deleting the account
export const PROFILE_NAV: PanelNavItem[] = [
  { label: 'My Profile', link: '/profile', icon: 'user', exact: true },
  { label: 'Orders', link: '/profile/orders', icon: 'file' },
  { label: 'Settings', link: '/profile/settings', icon: 'settings' },
];

// The client's profile in the shared panel layout: My Profile, Orders and
// Settings in the sidebar, the open page in the main area. Loads the
// client's record once, for every page.
@Component({
  selector: 'app-profile-layout',
  imports: [RouterOutlet, ProfilePage, Header, Footer],
  templateUrl: './client-profile.html',
  styleUrl: './client-profile.scss',
})
export class ProfileLayout {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly items = PROFILE_NAV;
  protected readonly loadError = signal<string | null>(null);

  protected readonly person = computed<PanelPerson>(() => {
    const profile = this.auth.profile();
    return {
      name: profile?.DisplayName || this.auth.user()?.displayName || 'Client',
      // Once the record is loaded it decides (a removed photo stays removed)
      photo: profile ? profile.PhotoURL : this.auth.user()?.photoURL || '',
      subtitle: profile?.ClientID ? 'Client · ' + profile.ClientID : 'Client',
      link: '/profile',
    };
  });

  constructor() {
    afterNextRender(() => this.load());
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      await this.auth.loadProfile();
    } catch (error) {
      this.loadError.set(authErrorMessage(error));
    }
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/');
  }
}
