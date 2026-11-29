import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService, Portal } from '../../../core/services/auth.service';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { Shape } from '../../../shared/kit/shapes/shape';
import { Icon } from '../../../shared/kit/icon/icon';
import { SteppedFrame } from '../../../shared/kit/stepped-frame/stepped-frame';
import { safeReturnUrl } from '../auth-utils';

// The admins' and lawyers' own login pages (/admin/login, /workspace/login),
// sent to them by email once they are made admin or approved as lawyers.
// Which one is set by the route's data: { portal: 'admin' | 'lawyer' }.
const TEXT: Record<'admin' | 'lawyer', { tag: string; title: string; lead: string; home: string }> = {
  admin: {
    tag: 'Admin',
    title: 'Admin login',
    lead: 'The AI Law Admin Control Panel.',
    home: '/admin',
  },
  lawyer: {
    tag: 'Lawyer',
    title: 'Lawyer login',
    lead: 'Your AI Law Workspace and assignments.',
    home: '/workspace',
  },
};

@Component({
  selector: 'app-staff-login-page',
  imports: [RouterLink, Header, Footer, Shape, Icon, SteppedFrame],
  templateUrl: './staff-login-page.html',
  styleUrl: './staff-login-page.scss',
})
export class StaffLoginPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly portal = toSignal(
    this.route.data.pipe(map((d) => (d['portal'] === 'admin' ? 'admin' : 'lawyer') as 'admin' | 'lawyer')),
    { initialValue: 'lawyer' as const },
  );
  protected readonly text = computed(() => TEXT[this.portal()]);

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected submit(event: Event, email: string, password: string): void {
    event.preventDefault();
    this.run((portal) => this.auth.signIn(email.trim(), password, portal));
  }

  protected google(): void {
    this.run((portal) => this.auth.signInWithGoogle(portal));
  }

  private async run(signIn: (portal: Portal) => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);

    try {
      await signIn(this.portal());
      // Back to the page they asked for, if it belongs to this portal
      const home = this.text().home;
      const wanted = safeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'), home);
      await this.router.navigateByUrl(wanted.startsWith(home) ? wanted : home);
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
