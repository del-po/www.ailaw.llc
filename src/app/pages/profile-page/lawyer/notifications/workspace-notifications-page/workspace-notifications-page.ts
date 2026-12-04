import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { AppNotification } from '../../../../../core/models/lawyer';
import { internalPath } from '../../lawyer-utils';

// Notifications (the header's bell): new assignments, deadline reminders,
// revision requests, submission updates and payments, newest first, with
// read and unread
@Component({
  selector: 'app-workspace-notifications-page',
  imports: [DatePipe],
  templateUrl: './workspace-notifications-page.html',
  styleUrl: './workspace-notifications-page.scss',
})
export class WorkspaceNotificationsPage {
  private readonly workspace = inject(WorkspaceService);
  private readonly router = inject(Router);

  protected readonly list = signal<AppNotification[] | null>(null);
  protected readonly error = signal(false);
  protected readonly unreadOnly = signal(false);
  protected readonly unread = this.workspace.unread;

  protected readonly shown = computed(() =>
    (this.list() ?? []).filter((n) => !this.unreadOnly() || !n.read),
  );

  constructor() {
    afterNextRender(() => this.load());
  }

  protected async load(): Promise<void> {
    this.error.set(false);
    try {
      this.list.set(await this.workspace.notifications());
    } catch {
      this.error.set(true);
    }
  }

  protected async readAll(): Promise<void> {
    this.list.set(await this.workspace.markRead().catch(() => this.list()));
  }

  // Opening one marks it read, then goes to its page
  protected async open(n: AppNotification): Promise<void> {
    if (!n.read) this.list.set(await this.workspace.markRead([n.id]).catch(() => this.list()));
    const path = internalPath(n.link);
    if (path) await this.router.navigateByUrl(path);
  }

  protected icon(type: string): string {
    return type.startsWith('payment') ? '₾' : type === 'assignment.deadline' ? '!' : type === 'assignment.revision' ? '↺' : '+';
  }
}
