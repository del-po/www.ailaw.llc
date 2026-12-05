import { Component, PLATFORM_ID, computed, effect, inject, input, signal } from '@angular/core';
import { DatePipe, NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BlogComment } from '../../../../core/models/blog';
import { AuthService } from '../../../../core/services/auth.service';
import { BlogService } from '../../../../core/services/blog.service';

// ==========================================================
// A post's comments, under the article: everyone reads them; a client
// who is logged in writes one, replies to one (one level deep) or reports
// one. AI Law's answers are marked. With approval turned on (Blog →
// Comments), a new comment shows only to its writer, as waiting.
// ==========================================================

interface Thread {
  comment: BlogComment;
  replies: BlogComment[];
}

@Component({
  selector: 'app-post-comments',
  imports: [RouterLink, DatePipe, NgTemplateOutlet],
  templateUrl: './post-comments.html',
  styleUrl: './post-comments.scss',
})
export class PostComments {
  private readonly blog = inject(BlogService);
  protected readonly auth = inject(AuthService);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly slug = input.required<string>();

  protected readonly comments = signal<BlogComment[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly text = signal('');
  // The comment being replied to, and the reply's text
  protected readonly replyTo = signal<string | null>(null);
  protected readonly replyText = signal('');
  protected readonly reported = signal<Set<string>>(new Set());

  protected readonly returnUrl = computed(() => '/blog/' + this.slug());

  protected readonly threads = computed<Thread[]>(() => {
    const list = this.comments() ?? [];
    return list
      .filter((c) => !c.parentId)
      .map((comment) => ({ comment, replies: list.filter((r) => r.parentId === comment.id) }));
  });

  constructor() {
    effect(() => {
      const slug = this.slug();
      if (this.isBrowser && slug) this.load(slug);
    });
  }

  private async load(slug: string): Promise<void> {
    try {
      this.comments.set(await firstValueFrom(this.blog.getComments(slug)));
      // A link to one comment (#comment-…): bring it into view
      const target = location.hash.startsWith('#comment-') ? location.hash.slice(1) : '';
      if (target) setTimeout(() => document.getElementById(target)?.scrollIntoView({ block: 'center' }), 50);
    } catch {
      this.comments.set([]);
    }
  }

  protected async post(): Promise<void> {
    const text = this.text().trim();
    if (!text) return;
    if (await this.write(text, '')) this.text.set('');
  }

  protected openReply(id: string): void {
    this.replyTo.set(this.replyTo() === id ? null : id);
    this.replyText.set('');
  }

  protected async postReply(parentId: string): Promise<void> {
    const text = this.replyText().trim();
    if (!text) return;
    if (await this.write(text, parentId)) {
      this.replyTo.set(null);
      this.replyText.set('');
    }
  }

  // The new comment shows at once: as waiting when approval is on
  private async write(text: string, parentId: string): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const added = await this.blog.addComment(this.slug(), text, parentId);
      this.comments.update((list) => [...(list ?? []), added]);
      if (added.pending) this.notice.set('Thanks! Your comment will appear once it’s approved.');
      return true;
    } catch (error) {
      this.error.set(message(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async report(id: string): Promise<void> {
    if (!confirm('Report this comment to AI Law?')) return;
    try {
      await this.blog.reportComment(id);
      this.reported.update((set) => new Set(set).add(id));
    } catch (error) {
      this.error.set(message(error));
    }
  }

  protected readonly initial = (name: string) => (name.trim().charAt(0) || '?').toUpperCase();
}

function message(error: unknown): string {
  const code = (error as { message?: string })?.message ?? '';
  if (code === 'AUTH_REQUIRED' || code === 'auth/no-current-user') return 'Please log in again to comment.';
  if (code === 'FORBIDDEN') return 'Comments are written with a client account.';
  if (/^[A-Z_]+$/.test(code) || !code) return 'Something went wrong. Please try again.';
  return code;
}
