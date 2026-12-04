import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { Performance } from '../../../../../core/models/lawyer';

// Performance & Earnings: workload, ratings and reviews, ranking, revenue
// for AI Law, the lawyer's earnings and their financial history
@Component({
  selector: 'app-workspace-performance-page',
  imports: [DatePipe, DecimalPipe, RouterLink],
  templateUrl: './workspace-performance-page.html',
  styleUrl: './workspace-performance-page.scss',
})
export class WorkspacePerformancePage {
  private readonly workspace = inject(WorkspaceService);

  protected readonly data = signal<Performance | null>(null);
  protected readonly error = signal(false);

  // Bar heights for the last 12 months, against the busiest month
  protected readonly bars = computed(() => {
    const months = this.data()?.workload.months ?? [];
    const top = Math.max(1, ...months.map((m) => m.completed));
    return months.map((m) => ({ ...m, height: Math.round((m.completed / top) * 100) }));
  });

  protected readonly stars = (rating: number) => '★'.repeat(Math.round(rating)) + '☆'.repeat(5 - Math.round(rating));

  constructor() {
    afterNextRender(() => {
      this.workspace
        .performance()
        .then((data) => this.data.set(data))
        .catch(() => this.error.set(true));
    });
  }

  protected stateLabel(state: string): string {
    return state === 'paid' ? 'Paid' : state === 'awaiting' ? 'Awaiting payment' : 'In progress';
  }
}
