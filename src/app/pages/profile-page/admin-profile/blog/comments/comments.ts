import { Component, HostListener, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { AdminService } from '../../../../../core/services/admin.service';
import { BlogCommentRow, CommentMove, PostMoveResult } from '../../../../../core/models/admin';
import { Icon } from '../../../../../shared/kit/icon/icon';
import { adminErrorMessage } from '../../admin-profile';

// ==========================================================
// Blog → Comments: every comment and reply left on the blog, in four tabs
// (Published, Pending, Reported, Trash). View opens the conversation with a
// reply box (the reply shows on the site as AI Law); the three dots hold
// what else can be done; ticking several gives the same actions on top.
// ==========================================================

type Tab = 'published' | 'pending' | 'reported' | 'trashed';
type Act = 'approve' | 'keep' | 'trash' | 'restore' | 'purge';

const TABS: { key: Tab; label: string }[] = [
  { key: 'published', label: 'Published' },
  { key: 'pending', label: 'Pending' },
  { key: 'reported', label: 'Reported' },
  { key: 'trashed', label: 'Trash' },
];

interface BulkAction {
  label: string;
  run: Act;
  danger?: boolean;
}

const BULK: Record<Tab, BulkAction[]> = {
  published: [{ label: 'Delete', run: 'trash', danger: true }],
  pending: [
    { label: 'Approve', run: 'approve' },
    { label: 'Delete', run: 'trash', danger: true },
  ],
  reported: [
    { label: 'Keep', run: 'keep' },
    { label: 'Delete', run: 'trash', danger: true },
  ],
  trashed: [
    { label: 'Restore', run: 'restore' },
    { label: 'Delete for good', run: 'purge', danger: true },
  ],
};

const PAGE = 50;

@Component({
  selector: 'app-admin-blog-comments-page',
  imports: [Icon],
  templateUrl: './comments.html',
  styleUrl: './comments.scss',
})
export class AdminBlogCommentsPage {
  private readonly admin = inject(AdminService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly tabs = TABS;
  protected readonly comments = signal<BlogCommentRow[] | null>(null);
  protected readonly approveFirst = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected readonly tab = signal<Tab>(this.tabFromUrl());
  protected readonly query = signal('');
  protected readonly shownCount = signal(PAGE);
  protected readonly menuFor = signal<string | null>(null);
  protected readonly selected = signal<Set<string>>(new Set());

  // View: the comment opened, shown with its whole conversation
  protected readonly viewing = signal<string | null>(null);
  protected readonly replyText = signal('');

  protected readonly counts = computed(() => {
    const c: Record<Tab, number> = { published: 0, pending: 0, reported: 0, trashed: 0 };
    for (const x of this.comments() ?? []) c[tabOf(x)]++;
    return c;
  });

  protected readonly matching = computed(() => {
    const tab = this.tab();
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    return (this.comments() ?? [])
      .filter((c) => tabOf(c) === tab)
      .filter((c) => {
        if (!words.length) return true;
        const text = [c.text, c.authorName, c.postTitle].join(' ').toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort((a, b) => (tab === 'trashed' ? b.trashedAt : b.createdAt).localeCompare(tab === 'trashed' ? a.trashedAt : a.createdAt));
  });

  protected readonly visible = computed(() => this.matching().slice(0, this.shownCount()));
  protected readonly picked = computed(() => this.matching().filter((c) => this.selected().has(c.id)));
  protected readonly allPicked = computed(
    () => this.matching().length > 0 && this.picked().length === this.matching().length,
  );
  protected readonly bulk = computed(() => BULK[this.tab()]);

  // The opened comment's conversation: the comment, then its replies
  protected readonly thread = computed(() => {
    const id = this.viewing();
    const all = this.comments() ?? [];
    const opened = all.find((c) => c.id === id);
    if (!opened) return null;
    const topId = opened.parentId || opened.id;
    const top = all.find((c) => c.id === topId) ?? opened;
    const replies = all
      .filter((c) => c.parentId === topId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { opened, top, items: [top, ...replies] };
  });

  constructor() {
    if (this.isBrowser) this.load();
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    try {
      const result = await this.admin.blogComments();
      this.comments.set(result.comments);
      this.approveFirst.set(result.approveComments);
    } catch (error) {
      this.error.set(adminErrorMessage(error));
      this.comments.set(this.comments() ?? []);
    }
  }

  // ---------- Tabs and search ----------

  protected openTab(tab: Tab): void {
    if (tab === this.tab()) return;
    this.tab.set(tab);
    this.selected.set(new Set());
    this.menuFor.set(null);
    this.shownCount.set(PAGE);
    this.router.navigate([], { queryParams: { tab }, replaceUrl: true });
  }

  private tabFromUrl(): Tab {
    const t = this.route.snapshot.queryParamMap.get('tab');
    return TABS.some((x) => x.key === t) ? (t as Tab) : 'published';
  }

  protected search(value: string): void {
    this.query.set(value);
    this.shownCount.set(PAGE);
  }

  // ---------- Approve first ----------

  protected async setApproveFirst(on: boolean): Promise<void> {
    this.error.set(null);
    try {
      this.approveFirst.set((await this.admin.saveCommentSettings(on)).approveComments);
      this.notice.set(
        on ? 'New comments now wait in Pending until you approve them.' : 'New comments now appear on the site right away.',
      );
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    }
  }

  // ---------- Tick boxes ----------

  protected pick(id: string, on: boolean): void {
    this.selected.update((set) => {
      const next = new Set(set);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected pickAll(on: boolean): void {
    this.selected.set(on ? new Set(this.matching().map((c) => c.id)) : new Set());
  }

  protected runBulk(action: BulkAction): void {
    const ids = this.picked().map((c) => c.id);
    if (ids.length) this.run(action.run, ids);
  }

  // ---------- Row menu ----------

  protected toggleMenu(id: string, event: Event): void {
    event.stopPropagation();
    this.menuFor.update((open) => (open === id ? null : id));
  }

  @HostListener('document:click')
  protected closeMenu(): void {
    this.menuFor.set(null);
  }

  @HostListener('document:keydown.escape')
  protected closeAll(): void {
    this.menuFor.set(null);
    this.closeView();
  }

  // ---------- Actions ----------

  protected async run(action: Act, ids: string[]): Promise<void> {
    this.menuFor.set(null);
    const n = ids.length;
    if (action === 'purge') {
      const what = n === 1 ? 'this comment' : `${n} comments`;
      if (!confirm(`Delete ${what} for good, with any replies? This can't be undone.`)) return;
    }
    const moves: Record<Exclude<Act, 'purge'>, CommentMove> = {
      approve: 'published',
      keep: 'keep',
      trash: 'trashed',
      restore: 'restore',
    };
    const done: Record<Act, string> = {
      approve: 'approved',
      keep: 'kept (reports cleared)',
      trash: 'moved to trash',
      restore: 'restored',
      purge: 'deleted for good',
    };
    await this.act(
      () => (action === 'purge' ? this.admin.purgeComments(ids) : this.admin.moveComments(ids, moves[action])),
      done[action],
    );
  }

  protected viewLive(c: BlogCommentRow): void {
    this.menuFor.set(null);
    window.open(`/blog/${c.slug}#comment-${c.id}`, '_blank', 'noopener');
  }

  protected openView(c: BlogCommentRow): void {
    this.menuFor.set(null);
    this.replyText.set('');
    this.viewing.set(c.id);
  }

  protected closeView(): void {
    this.viewing.set(null);
    this.replyText.set('');
  }

  protected async sendReply(): Promise<void> {
    const t = this.thread();
    const text = this.replyText().trim();
    if (!t || !text) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.admin.replyToComment(t.opened.id, text);
      this.replyText.set('');
      this.notice.set('Reply posted on the site as AI Law.');
      await this.load();
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  private async act(job: () => Promise<PostMoveResult>, done: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const result = await job();
      const n = result.done.length;
      this.notice.set(
        `${n} ${n === 1 ? 'comment' : 'comments'} ${done}.` + (result.skipped.length ? ` ${result.skipped.length} skipped.` : ''),
      );
      this.selected.set(new Set());
      await this.load();
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- Showing values ----------

  protected readonly ago = timeAgo;
  protected readonly initial = (name: string) => (name.trim().charAt(0) || '?').toUpperCase();
}

// Reported: published comments someone reported (until Keep or Delete)
function tabOf(c: BlogCommentRow): Tab {
  if (c.status === 'trashed') return 'trashed';
  if (c.status === 'pending') return 'pending';
  return c.reports > 0 ? 'reported' : 'published';
}

// "2 minutes ago", "3 days ago"
function timeAgo(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  const steps: [number, string][] = [
    [60, 'second'],
    [60, 'minute'],
    [24, 'hour'],
    [30, 'day'],
    [12, 'month'],
    [Infinity, 'year'],
  ];
  let value = s;
  for (const [size, unit] of steps) {
    if (value < size) return unit === 'second' ? 'just now' : `${value} ${unit}${value === 1 ? '' : 's'} ago`;
    value = Math.floor(value / size);
  }
  return '';
}
