import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { Assignment } from '../../../core/models/lawyer';
import { byUrgency, dueWithin, isLate, isOpen, statusLabel } from '../workspace-utils';

// Home: a greeting, and today's priorities — urgent work, deadlines coming
// up, new assignments and revision requests
@Component({
  selector: 'app-workspace-home-page',
  imports: [DatePipe, RouterLink],
  templateUrl: './workspace-home-page.html',
  styleUrl: './workspace-home-page.scss',
})
export class WorkspaceHomePage {
  private readonly workspace = inject(WorkspaceService);

  protected readonly me = this.workspace.current;
  protected readonly unread = this.workspace.unread;
  protected readonly assignments = signal<Assignment[] | null>(null);
  protected readonly error = signal(false);

  protected readonly statusLabel = statusLabel;
  protected readonly isLate = isLate;

  private readonly open = computed(() => (this.assignments() ?? []).filter(isOpen).sort(byUrgency));
  protected readonly urgent = computed(() =>
    this.open().filter((a) => a.priority !== 'normal' || isLate(a)),
  );
  protected readonly dueSoon = computed(() => this.open().filter((a) => dueWithin(a, 7)));
  protected readonly fresh = computed(() => this.open().filter((a) => a.status === 'assigned'));
  protected readonly revisions = computed(() => this.open().filter((a) => a.status === 'revision'));
  protected readonly openCount = computed(() => this.open().length);
  protected readonly nothingToday = computed(
    () =>
      !this.urgent().length && !this.dueSoon().length && !this.fresh().length && !this.revisions().length,
  );

  // "Good morning" by the time of day
  protected readonly greeting = (() => {
    const hour = new Date().getHours();
    return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  })();

  protected readonly initials = computed(() => {
    const me = this.me();
    return me ? (me.firstName.charAt(0) + me.lastName.charAt(0)).toUpperCase() : '·';
  });

  constructor() {
    afterNextRender(() => {
      this.workspace
        .assignments()
        .then((list) => this.assignments.set(list))
        .catch(() => this.error.set(true));
    });
  }
}
