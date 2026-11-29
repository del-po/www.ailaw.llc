import { Component, afterNextRender, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { SteppedFrame } from '../../../shared/kit/stepped-frame/stepped-frame';

// The lawyer's Workspace Home, where they land after login: the site's header (with the Workspace links and
// the bell), one framed main panel for the page, and the footer
@Component({
  selector: 'app-workspace-home-layout',
  imports: [RouterOutlet, Header, Footer, SteppedFrame],
  templateUrl: './workspace-home-layout.html',
  styleUrl: './workspace-home-layout.scss',
})
export class WorkspaceHomeLayout {
  private readonly workspace = inject(WorkspaceService);
  protected readonly error = signal(false);

  constructor() {
    // Who I am first: it also activates a newly approved lawyer
    afterNextRender(() => {
      this.workspace.me().catch(() => this.error.set(true));
    });
  }
}
