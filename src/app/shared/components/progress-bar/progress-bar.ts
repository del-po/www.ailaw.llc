import { Component, input } from '@angular/core';
import { ProgressSummary } from '../../../core/models/progress';

// A small progress bar for lists (orders, assignments): percent, a thin
// bar, and steps done when the order has steps
@Component({
  selector: 'app-progress-bar',
  template: `
    @if (progress(); as p) {
      <span class="bar" [class.is-blocked]="p.blocked" role="img" [attr.aria-label]="p.percent + '% complete'">
        <span class="fill" [style.width.%]="p.percent"></span>
      </span>
      <span class="text">
        {{ p.percent }}%{{ p.total ? ' · ' + p.done + '/' + p.total : '' }}{{ p.blocked ? ' · on hold' : '' }}
      </span>
    }
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .bar {
      flex: 1;
      height: 4px;
      min-width: 40px;
      background: var(--line);
      overflow: hidden;
    }
    .fill {
      display: block;
      height: 100%;
      background: rgb(var(--yellow));
    }
    .is-blocked .fill {
      background: var(--late, #c0392b);
    }
    .text {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--text-muted);
      white-space: nowrap;
    }
  `,
})
export class ProgressBar {
  readonly progress = input<ProgressSummary | null | undefined>(null);
}
