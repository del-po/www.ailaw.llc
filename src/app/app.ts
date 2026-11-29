import { Component, afterNextRender, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Announcement } from './shared/components/announcement/announcement';
import { ThemeService } from './core/services/theme.service';
import { rememberFirstVisit } from './core/services/first-visit';
import { startGoogleAnalytics } from './core/services/google-analytics';

@Component({
  imports: [RouterOutlet, Announcement],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  // Started here so the saved theme applies on every page, not only pages with the switch
  private readonly theme = inject(ThemeService);

  constructor() {
    // Where this visitor first came from, for Analytics (core/services/first-visit.ts)
    afterNextRender(() => {
      rememberFirstVisit();
      // Website traffic for the Analytics section's Website tab
      startGoogleAnalytics();
    });
  }
}
