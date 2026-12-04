import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { PanelLayout, PanelPerson } from '../../../shared/components/panel-layout/panel-layout';
import { PROFILE_NAV } from '../profile-links';
import { readUpload } from '../../../core/services/read-upload';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// The client's profile in the shared panel layout: My Profile, Orders and
// Settings in the sidebar, the open page in the main area. Their photo
// in the sidebar opens a menu to upload, replace or remove it. Loads the
// client's record once, for every page.
@Component({
  selector: 'app-profile-layout',
  imports: [RouterOutlet, PanelLayout, Header, Footer],
  templateUrl: './profile-layout.html',
  styleUrl: './profile-layout.scss',
})
export class ProfileLayout {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly items = PROFILE_NAV;
  protected readonly loadError = signal<string | null>(null);
  protected readonly photoBusy = signal(false);
  protected readonly photoError = signal<string | null>(null);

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

  protected async setPhoto(file: File): Promise<void> {
    if (!PHOTO_TYPES.includes(file.type)) {
      this.photoError.set('Choose a JPG, PNG or WebP picture.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      this.photoError.set('The picture is too large (5 MB at most).');
      return;
    }
    await this.photoChange(async () => this.auth.setPhoto({ photo: await readUpload(file) }));
  }

  protected async removePhoto(): Promise<void> {
    if (!confirm('Remove your photo?')) return;
    await this.photoChange(() => this.auth.setPhoto({ remove: true }));
  }

  private async photoChange(change: () => Promise<void>): Promise<void> {
    this.photoBusy.set(true);
    this.photoError.set(null);
    try {
      await change();
    } catch (error) {
      this.photoError.set(authErrorMessage(error));
    } finally {
      this.photoBusy.set(false);
    }
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/');
  }
}
