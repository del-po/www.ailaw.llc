import { Component, HostListener, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { AdminService } from '../../../../../core/services/admin.service';
import { BlogCategoryRow } from '../../../../../core/models/admin';
import { readUpload } from '../../../../../core/services/read-upload';
import { Icon } from '../../../../../shared/kit/icon/icon';
import { adminErrorMessage } from '../../admin-profile';

// ==========================================================
// Blog → Categories: the categories with their post counts, in the order
// they show on the blog (drag by the handle to change it). Create category
// and Edit open the same window: name, description, picture, URL slug.
// The three dots hold Delete; ticking several deletes them together.
// ==========================================================

const MAX_NAME = 60;
const MAX_TEXT = 500;

// The category being created or edited in the window
interface Draft {
  id: string; // '' for a new one
  name: string;
  description: string;
  urlSlug: string;
  slugTouched: boolean; // typed by hand: no longer follows the name
  image: string; // what shows now: the current picture or the new one
  file: File | null;
  removeImage: boolean;
}

@Component({
  selector: 'app-admin-blog-categories-page',
  imports: [Icon],
  templateUrl: './categories.html',
  styleUrl: './categories.scss',
})
export class AdminBlogCategoriesPage {
  private readonly admin = inject(AdminService);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly maxName = MAX_NAME;
  protected readonly maxText = MAX_TEXT;

  protected readonly categories = signal<BlogCategoryRow[] | null>(null);
  protected readonly total = signal(0);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly query = signal('');
  protected readonly menuFor = signal<string | null>(null);
  protected readonly selected = signal<Set<string>>(new Set());
  protected readonly draft = signal<Draft | null>(null);
  protected readonly formError = signal<string | null>(null);
  // Dragging: the row being moved
  protected readonly dragging = signal<string | null>(null);

  protected readonly matching = computed(() => {
    const words = this.query().toLowerCase().split(/\s+/).filter(Boolean);
    return (this.categories() ?? []).filter((c) => {
      const text = (c.name + ' ' + c.slug).toLowerCase();
      return words.every((w) => text.includes(w));
    });
  });

  protected readonly picked = computed(() => this.matching().filter((c) => this.selected().has(c.id)));
  protected readonly allPicked = computed(
    () => this.matching().length > 0 && this.picked().length === this.matching().length,
  );
  // The order can be dragged only while the whole list shows
  protected readonly canDrag = computed(() => !this.query().trim());

  constructor() {
    if (this.isBrowser) this.load();
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    try {
      const result = await this.admin.blogCategories();
      this.categories.set(result.categories);
      this.total.set(result.total);
    } catch (error) {
      this.error.set(adminErrorMessage(error));
      this.categories.set(this.categories() ?? []);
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
    this.closeForm();
  }

  // ---------- Delete ----------

  protected removePicked(): void {
    const ids = this.picked().map((c) => c.id);
    if (ids.length) this.remove(ids);
  }

  protected async remove(ids: string[]): Promise<void> {
    this.menuFor.set(null);
    const list = (this.categories() ?? []).filter((c) => ids.includes(c.id));
    const posts = list.reduce((n, c) => n + c.posts, 0);
    const what = list.length === 1 ? `"${list[0].name}"` : `${list.length} categories`;
    const note = posts ? `\n\nTheir ${posts} post(s) stay, without a category.` : '';
    if (!confirm(`Delete ${what}?${note}`)) return;
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const result = await this.admin.deleteCategories(ids);
      this.notice.set(`${result.done.length} ${result.done.length === 1 ? 'category' : 'categories'} deleted.`);
      this.selected.set(new Set());
      await this.load();
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- Order (drag by the handle) ----------

  protected dragStart(id: string, event: DragEvent): void {
    this.dragging.set(id);
    event.dataTransfer?.setData('text/plain', id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  // Moves the dragged row to where the pointer is
  protected dragOver(overId: string, event: DragEvent): void {
    const id = this.dragging();
    if (!id || id === overId) return;
    event.preventDefault();
    this.categories.update((list) => {
      if (!list) return list;
      const from = list.findIndex((c) => c.id === id);
      const to = list.findIndex((c) => c.id === overId);
      if (from < 0 || to < 0) return list;
      const next = [...list];
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  }

  protected async dragEnd(): Promise<void> {
    if (!this.dragging()) return;
    this.dragging.set(null);
    try {
      await this.admin.orderCategories((this.categories() ?? []).map((c) => c.id));
    } catch (error) {
      this.error.set(adminErrorMessage(error));
      await this.load();
    }
  }

  // Keyboard: move one row up or down
  protected async move(id: string, step: -1 | 1): Promise<void> {
    this.menuFor.set(null);
    const list = [...(this.categories() ?? [])];
    const from = list.findIndex((c) => c.id === id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= list.length) return;
    list.splice(to, 0, list.splice(from, 1)[0]);
    this.categories.set(list);
    this.dragging.set(id);
    await this.dragEnd();
  }

  // ---------- Create / Edit window ----------

  protected openNew(): void {
    this.formError.set(null);
    this.draft.set({
      id: '',
      name: '',
      description: '',
      urlSlug: '',
      slugTouched: false,
      image: '',
      file: null,
      removeImage: false,
    });
  }

  protected openEdit(c: BlogCategoryRow): void {
    this.menuFor.set(null);
    this.formError.set(null);
    this.draft.set({
      id: c.id,
      name: c.name,
      description: c.description,
      urlSlug: c.slug,
      slugTouched: true,
      image: c.image,
      file: null,
      removeImage: false,
    });
  }

  protected closeForm(): void {
    const d = this.draft();
    if (d?.file && d.image.startsWith('blob:')) URL.revokeObjectURL(d.image);
    this.draft.set(null);
  }

  protected setName(name: string): void {
    this.draft.update((d) => (d ? { ...d, name, urlSlug: d.slugTouched ? d.urlSlug : slugOf(name) } : d));
  }

  protected setSlug(value: string): void {
    this.draft.update((d) => (d ? { ...d, urlSlug: slugOf(value, true), slugTouched: true } : d));
  }

  protected setDescription(description: string): void {
    this.draft.update((d) => (d ? { ...d, description } : d));
  }

  protected pickImage(input: HTMLInputElement): void {
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      this.formError.set('Use a JPG, PNG or WebP picture.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      this.formError.set('The picture is larger than 5 MB.');
      return;
    }
    this.formError.set(null);
    this.draft.update((d) => (d ? { ...d, file, image: URL.createObjectURL(file), removeImage: false } : d));
  }

  protected removeImage(): void {
    this.draft.update((d) => (d ? { ...d, file: null, image: '', removeImage: true } : d));
  }

  protected async save(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    if (!d.name.trim()) {
      this.formError.set('Give the category a name.');
      return;
    }
    this.busy.set(true);
    this.formError.set(null);
    this.notice.set(null);
    try {
      const result = await this.admin.saveCategory({
        id: d.id || undefined,
        name: d.name.trim(),
        description: d.description.trim(),
        urlSlug: d.urlSlug || slugOf(d.name),
        image: d.file ? await readUpload(d.file) : undefined,
        removeImage: d.removeImage,
      });
      this.closeForm();
      this.notice.set(
        (d.id ? `"${d.name.trim()}" saved.` : `"${d.name.trim()}" created.`) +
          (result.renamed ? ` Renamed on ${result.renamed} post(s).` : ''),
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
