import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { Footer } from '../../../shared/components/footer/footer';
import {
  PanelLayout,
  PanelNavItem,
  PanelPerson,
} from '../../../shared/components/panel-layout/panel-layout';

// The lawyer's profile pages in the shared panel layout, with no header (the
// lawyers' site has none) and the footer: the lawyer and their menu in the
// sidebar, the open page in the main area. The Workspace
// itself (the chat, /workspace) is not here; the brand leads back to it.
@Component({
  selector: 'app-workspace-layout',
  imports: [RouterOutlet, PanelLayout, Footer],
  templateUrl: './workspace-layout.html',
  styleUrl: './workspace-layout.scss',
})
export class WorkspaceLayout {
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly router = inject(Router);
  protected readonly error = signal(false);

  // My Profile first. The AI Assistant is the Workspace itself: the chat page
  // in its lawyer mode (/workspace)
  protected readonly items = computed<PanelNavItem[]>(() => [
    { label: 'My Profile', link: '/workspace/profile', icon: 'user' },
    { label: 'Assignments', link: '/workspace/assignments', icon: 'file' },
    { label: 'Auction Orders', link: '/workspace/auctions', icon: 'gavel' },
    { label: 'Performance', link: '/workspace/performance', icon: 'chart' },
    { label: 'AI Assistant', link: '/workspace', icon: 'chat', exact: true },
    {
      label: 'Notifications',
      link: '/workspace/notifications',
      icon: 'bell',
      count: this.workspace.unread(),
    },
  ]);

  protected readonly person = computed<PanelPerson>(() => {
    const me = this.workspace.current();
    const name = me ? `${me.firstName} ${me.lastName}`.trim() : '';
    return {
      name: name || this.auth.user()?.displayName || 'Lawyer',
      photo: me?.photoUrl || this.auth.user()?.photoURL || '',
      subtitle: me?.lawyerId ? 'Lawyer · ' + me.lawyerId : 'Lawyer',
      link: '/workspace/profile',
    };
  });

  constructor() {
    // Who I am first: it also activates a newly approved lawyer
    afterNextRender(() => {
      this.workspace.me().catch(() => this.error.set(true));
    });
  }

  protected async signOut(): Promise<void> {
    const next = this.auth.loginUrl();
    await this.auth.signOut();
    this.workspace.current.set(null);
    await this.router.navigateByUrl(next);
  }
}
