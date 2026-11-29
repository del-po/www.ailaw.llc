import { Component, computed, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ProgressAction, ProgressStep, ProgressView } from '../../../core/models/progress';

type Mode = 'client' | 'lawyer' | 'admin';

const STATUS_LABELS: Record<string, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  in_review: 'Awaiting approval',
  completed: 'Completed',
  blocked: 'On hold',
  skipped: 'Skipped',
};

// An order's progress: deadline, estimated completion, the overall bar and
// the task checklist with each step's status, dates and updates. The same
// component on the client's, the lawyer's and the admin's pages; the numbers
// come from the backend. Lawyers (their own steps, lead only) and admins
// also block, unblock, add updates and, lawyers, mark a step done.
@Component({
  selector: 'app-progress-tracker',
  imports: [DatePipe],
  templateUrl: './progress-tracker.html',
  styleUrl: './progress-tracker.scss',
})
export class ProgressTracker {
  readonly progress = input.required<ProgressView>();
  readonly mode = input<Mode>('client');
  // A lawyer's role on the order: only the lead changes steps
  readonly lead = input(false);
  readonly busy = input(false);
  readonly act = output<ProgressAction>();

  protected readonly labels = STATUS_LABELS;
  // The step whose small form is open, and for what
  protected readonly editing = signal<{ stepNo: number; op: 'block' | 'update' | 'complete' } | null>(null);

  protected readonly late = computed(() => {
    const p = this.progress();
    return !!p.deadline && p.percent < 100 && Date.parse(p.deadline) < Date.now();
  });
  // The estimate falls after the deadline
  protected readonly behind = computed(() => {
    const p = this.progress();
    return !!p.deadline && !!p.estimatedCompletion && Date.parse(p.estimatedCompletion) > Date.parse(p.deadline);
  });

  protected open(step: ProgressStep): boolean {
    return step.status !== 'completed' && step.status !== 'skipped';
  }

  // Changing a step's state: admins any open step; lawyers their own, lead only
  protected canChange(step: ProgressStep): boolean {
    if (!this.open(step)) return false;
    if (this.mode() === 'admin') return true;
    return this.mode() === 'lawyer' && this.lead() && step.owner === 'lawyer';
  }

  protected canComplete(step: ProgressStep): boolean {
    return this.mode() === 'lawyer' && this.canChange(step) && step.status === 'in_progress' && !step.needsFile;
  }

  // Updates explain open work: a finished step needs none
  protected canUpdate(step: ProgressStep): boolean {
    return this.mode() !== 'client' && this.open(step);
  }

  protected start(stepNo: number, op: 'block' | 'update' | 'complete'): void {
    this.editing.set({ stepNo, op });
  }

  protected unblock(step: ProgressStep): void {
    this.act.emit({ stepNo: step.stepNo, op: 'unblock', text: '', visible: true });
  }

  protected send(form: HTMLFormElement, event: Event): void {
    event.preventDefault();
    const editing = this.editing();
    if (!editing) return;
    const text = (form.elements.namedItem('text') as HTMLTextAreaElement).value.trim();
    const visible = (form.elements.namedItem('visible') as HTMLInputElement | null)?.checked ?? false;
    if (!text && editing.op !== 'complete') return;
    this.act.emit({ stepNo: editing.stepNo, op: editing.op, text, visible });
    this.editing.set(null);
  }
}
