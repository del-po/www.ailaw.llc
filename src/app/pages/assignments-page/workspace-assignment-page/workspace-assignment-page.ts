import { Component, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { readUpload } from '../../../core/services/read-upload';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { ChatMessage } from '../../../core/models/chat';
import { Assignment, CaseView } from '../../../core/models/lawyer';
import { ChatInput, ChatSubmit } from '../../../shared/components/chat-input/chat-input';
import { ActionCard } from '../../../shared/components/action-card/action-card';
import { ProgressTracker } from '../../../shared/components/progress-tracker/progress-tracker';
import { ProgressAction } from '../../../core/models/progress';
import { Shape } from '../../../shared/kit/shapes/shape';
import { formatMessage } from '../../chat-page/format-message';
import { eventLabel, isLate, saveBase64, statusLabel } from '../../profile-page/lawyer-profile/lawyer-profile';

// One assignment's workspace: details and instructions, the client's
// documents, working files, submitting the result (and resubmitting after
// a revision request), the case chat and the assignment's history
@Component({
  selector: 'app-workspace-assignment-page',
  imports: [DatePipe, DecimalPipe, RouterLink, Shape, ChatInput, ActionCard, ProgressTracker],
  templateUrl: './workspace-assignment-page.html',
  styleUrl: './workspace-assignment-page.scss',
})
export class WorkspaceAssignmentPage {
  protected readonly workspace = inject(WorkspaceService);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  private readonly thread = viewChild<ElementRef<HTMLElement>>('thread');

  protected readonly view = signal<CaseView | null>(null);
  protected readonly messages = signal<ChatMessage[]>([]);
  protected readonly asking = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly statusLabel = statusLabel;
  protected readonly eventLabel = eventLabel;
  protected readonly isLate = isLate;
  protected readonly format = formatMessage;

  protected readonly a = computed(() => this.view()?.assignment ?? null);
  // The lead lawyer submits while the work is open (not waiting for approval)
  protected readonly canSubmit = computed(() => {
    const a = this.a();
    return !!a && a.role === 'lead' && (a.status === 'assigned' || a.status === 'in_progress' || a.status === 'revision');
  });
  protected readonly tasks = computed(() =>
    // "1. File the declaration…" → "File the declaration…": the list numbers them
    (this.a()?.tasks ?? '')
      .split('\n')
      .map((t) => t.trim().replace(/^\d+\.\s*/, ''))
      .filter(Boolean),
  );
  protected readonly detailRows = computed(() =>
    Object.entries(this.view()?.details ?? {}).map(([key, value]) => ({
      label: key.replace(/_/g, ' '),
      value: String(value),
    })),
  );
  protected readonly history = computed(() => [...(this.view()?.history ?? [])].reverse());

  constructor() {
    afterNextRender(() => this.load());
  }

  private async load(): Promise<void> {
    try {
      const view = await this.workspace.openCase(this.id);
      this.view.set(view);
      this.messages.set(view.chat.messages);
      this.scrollDown();
    } catch (error) {
      this.error.set(authErrorMessage(error) ?? 'This assignment could not be opened.');
    }
  }

  // ---------- Documents ----------

  protected async download(path: string): Promise<void> {
    try {
      saveBase64(await this.workspace.download(this.id, path));
    } catch (error) {
      this.error.set(authErrorMessage(error) ?? 'Something went wrong.');
    }
  }

  protected async upload(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    await this.run(async () => {
      const documents = await this.workspace.upload(this.id, await readUpload(file));
      this.view.update((view) => (view ? { ...view, documents } : view));
      this.notice.set(`“${file.name}” is in your working folder.`);
    });
    input.value = '';
  }

  // ---------- Submitting the result ----------

  protected async submit(form: HTMLFormElement, event: Event): Promise<void> {
    event.preventDefault();
    const file = (form.elements.namedItem('result') as HTMLInputElement).files?.[0];
    const note = (form.elements.namedItem('note') as HTMLTextAreaElement).value.trim();
    if (!file) return;
    if (!confirm(`Submit “${file.name}” as your result?`)) return;

    await this.run(async () => {
      const view = await this.workspace.deliver(this.id, await readUpload(file), note);
      this.view.set({ ...view, chat: { id: view.chat.id, messages: this.messages() } });
      form.reset();
      this.notice.set(
        view.assignment.status === 'submitted'
          ? 'Submitted. AI Law reviews it before it goes to the client; you will be notified.'
          : 'Delivered. The client has the document in their account and by email.',
      );
    });
  }

  // ---------- Progress ----------

  protected async step(action: ProgressAction): Promise<void> {
    const done: Record<ProgressAction['op'], string> = {
      block: 'The step is on hold.',
      unblock: 'The step goes on.',
      update: 'Update saved.',
      complete: 'Step marked done.',
    };
    await this.run(async () => {
      const view = await this.workspace.stepAction(this.id, action);
      this.view.set({ ...view, chat: { id: view.chat.id, messages: this.messages() } });
      this.notice.set(done[action.op]);
    });
  }

  // ---------- Case chat ----------

  protected async ask(submit: ChatSubmit): Promise<void> {
    const text = submit.text.trim();
    if (!text || this.asking()) return;

    const draftId = 'draft-' + Date.now();
    this.asking.set(true);
    this.messages.update((list) => [
      ...list,
      { id: 'q-' + draftId, role: 'user', parts: [{ type: 'text', text }], createdAt: Date.now() },
      { id: draftId, role: 'assistant', parts: [{ type: 'text', text: '' }], createdAt: Date.now(), streaming: true },
    ]);
    this.scrollDown();

    try {
      await this.workspace.ask(this.id, text, (event) => {
        if (event.type === 'text') {
          this.updateDraft(draftId, (m) => ({ ...m, parts: [{ type: 'text', text: textOf(m) + event.text }] }));
          this.scrollDown();
        } else if (event.type === 'done') {
          this.updateDraft(draftId, () => event.reply);
        } else if (event.type === 'error') {
          throw new Error(event.error);
        }
      });
    } catch (error) {
      this.updateDraft(draftId, (m) => ({
        ...m,
        streaming: false,
        failed: true,
        parts: [{ type: 'text', text: authErrorMessage(error) ?? 'The answer did not arrive. Try again.' }],
      }));
    } finally {
      this.asking.set(false);
    }
  }

  // ---------- Helpers ----------

  protected late(a: Assignment): boolean {
    return isLate(a);
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await action();
    } catch (error) {
      this.error.set(authErrorMessage(error) ?? 'Something went wrong.');
    } finally {
      this.busy.set(false);
    }
  }

  private updateDraft(id: string, change: (m: ChatMessage) => ChatMessage): void {
    this.messages.update((list) => list.map((m) => (m.id === id ? change(m) : m)));
  }

  private scrollDown(): void {
    requestAnimationFrame(() => {
      const el = this.thread()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }
}

function textOf(message: ChatMessage): string {
  const part = message.parts.find((p) => p.type === 'text');
  return part && part.type === 'text' ? part.text : '';
}
