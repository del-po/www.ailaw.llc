import { Component, HostListener, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AdminService } from '../../../../../core/services/admin.service';
import {
  BlogPostReport,
  BlogPostRow,
  PostMove,
  PostMoveResult,
  PostStatus,
} from '../../../../../core/models/admin';
import { Icon } from '../../../../../shared/kit/icon/icon';
import { adminErrorMessage } from '../../admin-profile';

// ==========================================================
// Blog → Posts: every post in four tabs (Published, Scheduled, Drafts,
// Trash), with search, a filter (date, writers, categories), a table whose
// columns and actions follow the tab, and actions for several posts at
// once. Edit and Create new post open the writing editor (/admin/blog/write).
// ==========================================================

type Tab = PostStatus;
type DateRange = 'all' | '7' | '14' | '30' | 'custom';

interface TabInfo {
  key: Tab;
  label: string;
}

const TABS: TabInfo[] = [
  { key: 'published', label: 'Published' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'draft', label: 'Drafts' },
  { key: 'trashed', label: 'Trash' },
];

// What the tick boxes can do to several posts at once, per tab
interface BulkAction {
  label: string;
  run: 'publish' | 'draft' | 'trash' | 'restore' | 'purge';
  danger?: boolean;
}

const BULK: Record<Tab, BulkAction[]> = {
  published: [
    { label: 'Move to drafts', run: 'draft' },
    { label: 'Delete', run: 'trash', danger: true },
  ],
  scheduled: [
    { label: 'Revert to draft', run: 'draft' },
    { label: 'Move to trash', run: 'trash', danger: true },
  ],
  draft: [
    { label: 'Publish', run: 'publish' },
    { label: 'Move to trash', run: 'trash', danger: true },
  ],
  trashed: [
    { label: 'Restore', run: 'restore' },
    { label: 'Delete for good', run: 'purge', danger: true },
  ],
};

// How many rows show at first; "Show more" adds as many again
const PAGE = 50;
const DAY = 86400000;

@Component({
  selector: 'app-admin-blog-posts-page',
  imports: [RouterLink, Icon],
  templateUrl: './posts.html',
  styleUrl: './posts.scss',
})
export class AdminBlogPostsPage {
  private readonly admin = inject(AdminService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly tabs = TABS;
  protected readonly posts = signal<BlogPostRow[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);

  // The open tab: kept in the address (?tab=), so Back returns to it
  protected readonly tab = signal<Tab>(this.tabFromUrl());

  // ---------- Search and filter ----------
  protected readonly query = signal('');
  protected readonly filterOpen = signal(false);
  protected readonly range = signal<DateRange>('all');
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly writers = signal<Set<string>>(new Set());
  protected readonly categories = signal<Set<string>>(new Set());
  protected readonly shownCount = signal(PAGE);

  // ---------- Row menu, tick boxes, dialogs ----------
  protected readonly menuFor = signal<string | null>(null);
  protected readonly selected = signal<Set<string>>(new Set());
  // Publish later / Reschedule: the posts and the time picked
  protected readonly scheduling = signal<{ slugs: string[]; time: string } | null>(null);
  protected readonly report = signal<BlogPostReport | null>(null);
  protected readonly reportLoading = signal(false);

  // How many posts each tab has
  protected readonly counts = computed(() => {
    const c: Record<Tab, number> = { published: 0, scheduled: 0, draft: 0, trashed: 0 };
    for (const p of this.posts() ?? []) c[p.status] = (c[p.status] ?? 0) + 1;
    return c;
  });

  // Everyone who wrote a post, and every category: the filter's choices
  protected readonly allWriters = computed(() => distinct((this.posts() ?? []).map((p) => p.author)));
  protected readonly allCategories = computed(() => distinct((this.posts() ?? []).map((p) => p.category)));

  // The filter's date choices: scheduled posts look ahead, the rest back
  protected readonly ranges = computed<{ key: DateRange; label: string }[]>(() => {
    const ahead = this.tab() === 'scheduled';
    return [
      { key: 'all', label: 'All' },
      { key: '7', label: ahead ? 'Next 7 days' : 'Last 7 days' },
      { key: '14', label: ahead ? 'Next 14 days' : 'Last 14 days' },
      { key: '30', label: ahead ? 'Next month' : 'Last month' },
      { key: 'custom', label: 'Custom' },
    ];
  });

  // Which date the filter looks at in the open tab
  protected readonly dateLabel = computed(
    () => ({ published: 'Published', scheduled: 'Due', draft: 'Last updated', trashed: 'Deleted' })[this.tab()],
  );

  protected readonly filterCount = computed(
    () => (this.range() !== 'all' ? 1 : 0) + this.writers().size + this.categories().size,
  );

  // The open tab's posts, searched, filtered and sorted
  protected readonly matching = computed(() => {
    const tab = this.tab();
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    const writers = this.writers();
    const categories = this.categories();
    const [start, end] = this.dateLimits();
    const list = (this.posts() ?? []).filter((p) => {
      if (p.status !== tab) return false;
      if (writers.size && !writers.has(p.author)) return false;
      if (categories.size && !categories.has(p.category)) return false;
      if (start || end) {
        const t = Date.parse(dateOf(p));
        if (Number.isNaN(t) || (start && t < start) || (end && t >= end)) return false;
      }
      if (words.length) {
        const text = [p.title, p.author, p.category, ...p.tags].join(' ').toLowerCase();
        if (!words.every((w) => text.includes(w))) return false;
      }
      return true;
    });
    // Scheduled: soonest first; the rest newest first (published: pinned on top)
    return list.sort((a, b) => {
      if (tab === 'published' && a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const d = dateOf(b).localeCompare(dateOf(a));
      return tab === 'scheduled' ? -d : d;
    });
  });

  protected readonly visible = computed(() => this.matching().slice(0, this.shownCount()));

  // ---------- Picking several ----------
  protected readonly picked = computed(() => this.matching().filter((p) => this.selected().has(p.slug)));
  protected readonly allPicked = computed(
    () => this.matching().length > 0 && this.picked().length === this.matching().length,
  );
  protected readonly bulk = computed(() => BULK[this.tab()]);

  constructor() {
    if (this.isBrowser) this.load();
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    try {
      this.posts.set((await this.admin.blogPosts()).posts);
    } catch (error) {
      this.error.set(adminErrorMessage(error));
      this.posts.set(this.posts() ?? []);
    }
  }

  // ---------- Tabs ----------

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

  // ---------- Search and filter ----------

  protected search(value: string): void {
    this.query.set(value);
    this.shownCount.set(PAGE);
  }

  protected setRange(range: DateRange): void {
    this.range.set(range);
    this.shownCount.set(PAGE);
  }

  protected toggleIn(which: 'writers' | 'categories', value: string, on: boolean): void {
    this[which].update((set) => {
      const next = new Set(set);
      if (on) next.add(value);
      else next.delete(value);
      return next;
    });
    this.shownCount.set(PAGE);
  }

  protected clearFilters(): void {
    this.range.set('all');
    this.from.set('');
    this.to.set('');
    this.writers.set(new Set());
    this.categories.set(new Set());
    this.shownCount.set(PAGE);
  }

  // The date range as times: [from, until) — 0 where open
  private dateLimits(): [number, number] {
    const range = this.range();
    if (range === 'all') return [0, 0];
    if (range === 'custom') {
      const start = this.from() ? Date.parse(this.from() + 'T00:00:00+04:00') : 0;
      const end = this.to() ? Date.parse(this.to() + 'T00:00:00+04:00') + DAY : 0;
      return [start || 0, end || 0];
    }
    // Scheduled posts look ahead: due in the next 7, 14 or 30 days
    const days = Number(range) * DAY;
    return this.tab() === 'scheduled' ? [Date.now(), Date.now() + days] : [Date.now() - days, 0];
  }

  // ---------- Tick boxes ----------

  protected pick(slug: string, on: boolean): void {
    this.selected.update((set) => {
      const next = new Set(set);
      if (on) next.add(slug);
      else next.delete(slug);
      return next;
    });
  }

  // Every post of the tab that matches, not only the rows on screen
  protected pickAll(on: boolean): void {
    this.selected.set(on ? new Set(this.matching().map((p) => p.slug)) : new Set());
  }

  protected runBulk(action: BulkAction): void {
    const slugs = this.picked().map((p) => p.slug);
    if (slugs.length) this.run(action.run, slugs);
  }

  // ---------- Row menu ----------

  protected toggleMenu(slug: string, event: Event): void {
    event.stopPropagation();
    this.menuFor.update((open) => (open === slug ? null : slug));
  }

  @HostListener('document:click')
  @HostListener('document:keydown.escape')
  protected closeMenu(): void {
    this.menuFor.set(null);
  }

  // ---------- Actions ----------

  // One action for one post or several; Delete for good asks first
  protected async run(action: BulkAction['run'], slugs: string[]): Promise<void> {
    this.menuFor.set(null);
    const n = slugs.length;
    const what = n === 1 ? `"${this.titleOf(slugs[0])}"` : `${n} posts`;
    if (action === 'purge' && !confirm(`Delete ${what} for good? This can't be undone.`)) return;
    const moves: Record<Exclude<BulkAction['run'], 'purge'>, PostMove> = {
      publish: 'published',
      draft: 'draft',
      trash: 'trashed',
      restore: 'restore',
    };
    const done: Record<BulkAction['run'], string> = {
      publish: 'published',
      draft: 'moved to drafts',
      trash: 'moved to trash',
      restore: 'restored',
      purge: 'deleted for good',
    };
    await this.act(
      () => (action === 'purge' ? this.admin.purgePosts(slugs) : this.admin.movePosts(slugs, moves[action])),
      done[action],
    );
  }

  // Publish later / Reschedule: opens the time picker
  protected schedule(slugs: string[]): void {
    this.menuFor.set(null);
    const current = slugs.length === 1 ? this.posts()?.find((p) => p.slug === slugs[0])?.publishedAt : '';
    const later = new Date(Date.now() + DAY).toISOString();
    this.scheduling.set({ slugs, time: tbilisiInput(current && Date.parse(current) > Date.now() ? current : later) });
  }

  protected async confirmSchedule(time: string): Promise<void> {
    const job = this.scheduling();
    if (!job) return;
    if (!time) {
      this.error.set('Pick a date and time.');
      return;
    }
    this.scheduling.set(null);
    await this.act(() => this.admin.movePosts(job.slugs, 'scheduled', time), 'scheduled');
  }

  protected async togglePin(post: BlogPostRow): Promise<void> {
    this.menuFor.set(null);
    await this.act(
      async () => {
        await this.admin.pinPost(post.slug, !post.pinned);
        return { done: [post.slug], skipped: [] };
      },
      post.pinned ? 'unpinned' : 'pinned to the top of the blog',
    );
  }

  // Share: the phone's share sheet where there is one, otherwise the link is copied
  protected async share(post: BlogPostRow): Promise<void> {
    this.menuFor.set(null);
    const url = `${location.origin}/blog/${post.slug}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: post.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      this.notice.set(`Link copied: ${url}`);
    } catch {
      // Share sheet closed: nothing to do
    }
  }

  protected async openReport(post: BlogPostRow): Promise<void> {
    this.menuFor.set(null);
    this.reportLoading.set(true);
    this.report.set(null);
    try {
      this.report.set(await this.admin.postReport(post.slug));
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.reportLoading.set(false);
    }
  }

  protected closeReport(): void {
    this.report.set(null);
    this.reportLoading.set(false);
  }

  protected edit(post: BlogPostRow): void {
    this.router.navigate(['/admin/blog/write'], { queryParams: { post: post.slug } });
  }

  // Runs a change, then reloads the list and says what happened
  private async act(job: () => Promise<PostMoveResult>, done: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const result = await job();
      const n = result.done.length;
      this.notice.set(
        (n === 1 ? `"${this.titleOf(result.done[0])}" ${done}.` : `${n} posts ${done}.`) +
          (result.skipped.length ? ` ${result.skipped.length} skipped.` : ''),
      );
      this.selected.set(new Set());
      await this.load();
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  private titleOf(slug: string): string {
    return this.posts()?.find((p) => p.slug === slug)?.title ?? slug;
  }

  // ---------- Showing values ----------

  protected readonly day = (iso: string) => format(iso, false);
  protected readonly dayTime = (iso: string) => format(iso, true);
  protected readonly ago = timeAgo;

  protected reportMax(r: BlogPostReport): number {
    return Math.max(1, ...r.days.map((d) => d.views));
  }
}

// The date a tab sorts and filters by
function dateOf(p: BlogPostRow): string {
  switch (p.status) {
    case 'published':
    case 'scheduled':
      return p.publishedAt || p.updatedAt;
    case 'trashed':
      return p.trashedAt || p.updatedAt;
    default:
      return p.updatedAt || p.createdAt;
  }
}

function distinct(values: string[]): string[] {
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

// "5 Dec 2026" or "5 Dec 2026, 18:15", Tbilisi time
function format(iso: string, withTime: boolean): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  return new Date(t).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
    timeZone: 'Asia/Tbilisi',
  });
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
    if (value < size) return value <= 1 && unit === 'second' ? 'just now' : `${value} ${unit}${value === 1 ? '' : 's'} ago`;
    value = Math.floor(value / size);
  }
  return format(iso, false);
}

// An ISO time → "2026-12-05T18:15" in Tbilisi (UTC+4), for the time picker
function tbilisiInput(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : new Date(t + 4 * 3600 * 1000).toISOString().slice(0, 16);
}
