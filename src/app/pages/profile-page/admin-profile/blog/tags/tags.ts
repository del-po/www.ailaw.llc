import { Component, HostListener, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { AdminService } from '../../../../../core/services/admin.service';
import { BlogTagRow } from '../../../../../core/models/admin';
import { Icon } from '../../../../../shared/kit/icon/icon';
import { adminErrorMessage } from '../../admin-profile';

// ==========================================================
// Blog → Tags: every tag with its post count. Create tag and Edit open the
// same window (name, URL slug); the three dots hold Delete; ticking
// several deletes them together.
// ==========================================================

const MAX_NAME = 100;
const PAGE = 100;

interface Draft {
  id: string; // '' for a new one
  name: string;
  urlSlug: string;
  slugTouched: boolean; // typed by hand: no longer follows the name
}

@Component({
  selector: 'app-admin-blog-tags-page',
  imports: [Icon],
  templateUrl: './tags.html',
  styleUrl: './tags.scss',
})
export class AdminBlogTagsPage {
  private readonly admin = inject(AdminService);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly maxName = MAX_NAME;

  protected readonly tags = signal<BlogTagRow[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly query = signal('');
  protected readonly shownCount = signal(PAGE);
  protected readonly menuFor = signal<string | null>(null);
  protected readonly selected = signal<Set<string>>(new Set());
  protected readonly draft = signal<Draft | null>(null);
  protected readonly formError = signal<string | null>(null);

  protected readonly matching = computed(() => {
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    return (this.tags() ?? []).filter((t) => {
      const text = (t.name + ' ' + t.slug).toLowerCase();
      return words.every((w) => text.includes(w));
    });
  });

  protected readonly visible = computed(() => this.matching().slice(0, this.shownCount()));
  protected readonly picked = computed(() => this.matching().filter((t) => this.selected().has(t.id)));
  protected readonly allPicked = computed(
    () => this.matching().length > 0 && this.picked().length === this.matching().length,
  );

  constructor() {
    if (this.isBrowser) this.load();
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    try {
      this.tags.set((await this.admin.blogTags()).tags);
    } catch (error) {
      this.error.set(adminErrorMessage(error));
      this.tags.set(this.tags() ?? []);
    }
  }

  protected search(value: string): void {
    this.query.set(value);
    this.shownCount.set(PAGE);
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
    this.selected.set(on ? new Set(this.matching().map((t) => t.id)) : new Set());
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
    this.draft.set(null);
  }

  // ---------- Delete ----------

  protected removePicked(): void {
    const ids = this.picked().map((t) => t.id);
    if (ids.length) this.remove(ids);
  }

  protected async remove(ids: string[]): Promise<void> {
    this.menuFor.set(null);
    const list = (this.tags() ?? []).filter((t) => ids.includes(t.id));
    const posts = list.reduce((n, t) => n + t.posts, 0);
    const what = list.length === 1 ? `"${list[0].name}"` : `${list.length} tags`;
    const note = posts ? `\n\nIt will be taken off ${posts} post(s).` : '';
    if (!confirm(`Delete ${what}?${note}`)) return;
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const result = await this.admin.deleteTags(ids);
      this.notice.set(`${result.done.length} ${result.done.length === 1 ? 'tag' : 'tags'} deleted.`);
      this.selected.set(new Set());
      await this.load();
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- Create / Edit window ----------

  protected openNew(): void {
    this.formError.set(null);
    this.draft.set({ id: '', name: '', urlSlug: '', slugTouched: false });
  }

  protected openEdit(t: BlogTagRow): void {
    this.menuFor.set(null);
    this.formError.set(null);
    this.draft.set({ id: t.id, name: t.name, urlSlug: t.slug, slugTouched: true });
  }

  protected setName(name: string): void {
    this.draft.update((d) => (d ? { ...d, name, urlSlug: d.slugTouched ? d.urlSlug : slugOf(name) } : d));
  }

  protected setSlug(value: string): void {
    this.draft.update((d) => (d ? { ...d, urlSlug: slugOf(value, true), slugTouched: true } : d));
  }

  protected async save(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    const name = d.name.trim();
    if (!name) {
      this.formError.set('Give the tag a name.');
      return;
    }
    this.busy.set(true);
    this.formError.set(null);
    this.notice.set(null);
    try {
      const result = await this.admin.saveTag({ id: d.id || undefined, name, urlSlug: d.urlSlug || slugOf(name) });
      this.draft.set(null);
      this.notice.set(
        (d.id ? `"${name}" saved.` : `"${name}" created.`) + (result.renamed ? ` Renamed on ${result.renamed} post(s).` : ''),
      );
      await this.load();
    } catch (error) {
      this.formError.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}

// Georgian → Latin, then lowercase words joined by "-" (as the backend makes it).
// While typing, a "-" at the end is kept so the next word can follow.
const KA: Record<string, string> = {
  ა: 'a', ბ: 'b', გ: 'g', დ: 'd', ე: 'e', ვ: 'v', ზ: 'z', თ: 't', ი: 'i', კ: 'k', ლ: 'l', მ: 'm', ნ: 'n',
  ო: 'o', პ: 'p', ჟ: 'zh', რ: 'r', ს: 's', ტ: 't', უ: 'u', ფ: 'p', ქ: 'k', ღ: 'gh', ყ: 'q', შ: 'sh',
  ჩ: 'ch', ც: 'ts', ძ: 'dz', წ: 'ts', ჭ: 'ch', ხ: 'kh', ჯ: 'j', ჰ: 'h',
};

function slugOf(text: string, typing = false): string {
  const slug = [...text]
    .map((c) => KA[c] ?? c)
    .join('')
    .toLowerCase()
    .replace(/%/g, '-percent-')
    .replace(/&/g, '-and-')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 80);
  return typing ? slug : slug.replace(/-+$/, '');
}
