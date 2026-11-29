import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { Assignment } from '../../../core/models/lawyer';
import { Shape } from '../../../shared/kit/shapes/shape';
import { ProgressBar } from '../../../shared/components/progress-bar/progress-bar';
import { AssignmentFilter, FILTERS, byUrgency, inFilter, isLate, statusLabel } from '../workspace-utils';

// Assignments: every assignment as a card, with search and the status
// filters; a card opens the assignment's own workspace
@Component({
  selector: 'app-workspace-assignments-page',
  imports: [DatePipe, DecimalPipe, RouterLink, Shape, ProgressBar],
  templateUrl: './workspace-assignments-page.html',
  styleUrl: './workspace-assignments-page.scss',
})
export class WorkspaceAssignmentsPage {
  private readonly workspace = inject(WorkspaceService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly filters = FILTERS;
  protected readonly statusLabel = statusLabel;
  protected readonly isLate = isLate;

  protected readonly assignments = signal<Assignment[] | null>(null);
  protected readonly error = signal(false);
  protected readonly query = signal('');
  // ?filter=new|in_progress|revision|completed (the home page links here)
  protected readonly filter = signal<AssignmentFilter>(
    (FILTERS.find((f) => f.key === this.route.snapshot.queryParamMap.get('filter'))?.key ?? 'all'),
  );

  protected readonly counts = computed(() =>
    Object.fromEntries(
      FILTERS.map((f) => [f.key, (this.assignments() ?? []).filter((a) => inFilter(a, f.key)).length]),
    ),
  );

  protected readonly shown = computed(() => {
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    return (this.assignments() ?? [])
      .filter((a) => inFilter(a, this.filter()))
      .filter((a) => {
        const text = `${a.service} ${a.client} ${a.orderNumber} ${a.assignmentId}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort(byUrgency);
  });

  constructor() {
    afterNextRender(() => this.load());
  }

  protected async load(): Promise<void> {
    this.error.set(false);
    try {
      this.assignments.set(await this.workspace.assignments());
    } catch {
      this.error.set(true);
    }
  }

  protected choose(filter: AssignmentFilter): void {
    this.filter.set(filter);
    this.router.navigate([], {
      queryParams: { filter: filter === 'all' ? null : filter },
      replaceUrl: true,
    });
  }
}
