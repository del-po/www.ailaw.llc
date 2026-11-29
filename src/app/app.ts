import { Component, afterNextRender, inject } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AuthService } from './core/services/auth.service';
import { Announcement } from './shared/components/announcement/announcement';
import { ThemeService } from './core/services/theme.service';
import { rememberFirstVisit } from './core/services/first-visit';

// Pages a lawyer may still open: their Workspace, signing in and out, and the legal pages
const STAFF_PAGES =
  /^\/(workspace|login|forgot-password|reset-password|verify-email|auth\/action|privacy|terms)(\/|\?|#|$)/;

@Component({
  imports: [RouterOutlet, Announcement],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  // Started here so the saved theme applies on every page, not only pages with the switch
  private readonly theme = inject(ThemeService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  constructor() {
    // Where this visitor first came from, for Analytics (core/services/first-visit.ts)
    afterNextRender(() => rememberFirstVisit());

    // A lawyer-only login works only in the Workspace: any other page sends
    // them back there. Lawyers who are also clients or admins go anywhere.
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(async (e) => {
        await this.auth.whenReady();
        if (this.auth.lawyerOnly() && !STAFF_PAGES.test(e.urlAfterRedirects)) {
          await this.router.navigateByUrl('/workspace', { replaceUrl: true });
        }
      });
  }
}
