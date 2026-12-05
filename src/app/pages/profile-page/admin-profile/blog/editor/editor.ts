import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  PLATFORM_ID,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import TextAlign from '@tiptap/extension-text-align';
import { Color, FontSize, TextStyle } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import Youtube from '@tiptap/extension-youtube';
import { Placeholder } from '@tiptap/extensions';
import { AdminService } from '../../../../../core/services/admin.service';
import { BlogCategoryRow, BlogTagRow, BlogWriterRow, PostStatus } from '../../../../../core/models/admin';
import { uploadBlogMedia } from '../../../../../core/services/blog-media';
import { Icon } from '../../../../../shared/kit/icon/icon';
import { adminErrorMessage } from '../../admin-profile';
import { VideoBlock } from './video-block';

// ==========================================================
// The post editor (Blog → Create new post, and Edit on a post): a top bar
// (back, status, undo / redo, preview, save, publish or schedule), a rail
// with Add (picture, video, YouTube, divider, quote, code) and Settings
// (cover, publish date, writer, excerpt, featured; categories; tags), the
// formatting toolbar, the title and the text. Pictures and videos upload
// straight to Storage; they can also be dropped or pasted into the text.
// ?post=<slug> opens a post, ?new=1 starts one.
// ==========================================================

type Panel = 'add' | 'settings' | null;
type SettingsTab = 'general' | 'categories' | 'tags';

const MAX_EXCERPT = 500;
const SIZES = ['14px', '16px', '18px', '20px', '24px', '28px', '32px'];
const STYLES = [
  { key: 'p', label: 'Paragraph' },
  { key: 'h2', label: 'Heading 1' },
  { key: 'h3', label: 'Heading 2' },
  { key: 'h4', label: 'Heading 3' },
];

interface Upload {
  name: string;
  share: number; // 0–1
}

@Component({
  selector: 'app-admin-blog-editor-page',
  imports: [Icon],
  templateUrl: './editor.html',
  styleUrl: './editor.scss',
})
export class AdminBlogEditorPage implements OnDestroy {
  private readonly admin = inject(AdminService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly sanitizer = inject(DomSanitizer);

  private readonly host = viewChild<ElementRef<HTMLElement>>('content');
  private editor: Editor | null = null;

  protected readonly sizes = SIZES;
  protected readonly styles = STYLES;
  protected readonly maxExcerpt = MAX_EXCERPT;

  // ---------- The post ----------
  protected readonly slug = signal('');
  protected readonly status = signal<PostStatus>('draft');
  protected readonly title = signal('');
  protected readonly excerpt = signal('');
  protected readonly author = signal('');
  protected readonly category = signal('');
  protected readonly tags = signal<string[]>([]);
  protected readonly featured = signal(false);
  protected readonly publishedAt = signal(''); // ISO
  protected readonly publishTime = signal(''); // "yyyy-MM-ddTHH:mm", Tbilisi: the Publish date field
  protected readonly cover = signal(''); // what shows: the current link or the new upload
  private coverPath = '';
  private removeCover = false;

  // ---------- Lists for Settings ----------
  protected readonly writers = signal<BlogWriterRow[]>([]);
  protected readonly categories = signal<BlogCategoryRow[]>([]);
  protected readonly allTags = signal<BlogTagRow[]>([]);
  protected readonly tagQuery = signal('');

  // ---------- The page ----------
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly dirty = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly panel = signal<Panel>('settings');
  protected readonly tab = signal<SettingsTab>('general');
  protected readonly publishMenu = signal(false);
  protected readonly scheduling = signal(false);
  protected readonly scheduleTime = signal('');
  // The post as the site will show it: HTML cleaned by the Blog API
  protected readonly preview = signal<SafeHtml | null>(null);
  protected readonly uploads = signal<Upload[]>([]);
  // Bumped on every change in the text, so the toolbar shows what is on
  private readonly tick = signal(0);

  protected readonly statusLabel = computed(
    () => ({ draft: 'Draft', published: 'Published', scheduled: 'Scheduled', trashed: 'In trash' })[this.status()],
  );

  protected readonly tagChoices = computed(() => {
    const words = this.tagQuery().toLowerCase().trim();
    const names = new Set([...this.allTags().map((t) => t.name), ...this.tags()]);
    return [...names].filter((n) => !words || n.toLowerCase().includes(words)).sort((a, b) => a.localeCompare(b));
  });

  // The post's writer is in Blog → Writers (older posts may name someone else)
  protected readonly authorListed = computed(() => this.writers().some((w) => w.name === this.author()));

  // The query typed in Tags isn't a tag yet: it can be added
  protected readonly canAddTag = computed(() => {
    const q = this.tagQuery().trim();
    return !!q && !q.includes(',') && !this.tagChoices().some((t) => t.toLowerCase() === q.toLowerCase());
  });

  constructor() {
    if (!this.isBrowser) return;
    afterNextRender(() => this.start());
  }

  ngOnDestroy(): void {
    this.editor?.destroy();
  }

  // ---------- Loading ----------

  private async start(): Promise<void> {
    this.createEditor();
    const q = this.route.snapshot.queryParamMap;
    const slug = q.get('post') ?? '';
    const lists = Promise.all([
      this.admin.blogWriters().then((r) => this.writers.set(r.writers)),
      this.admin.blogCategories().then((r) => this.categories.set(r.categories)),
      this.admin.blogTags().then((r) => this.allTags.set(r.tags)),
    ]).catch(() => undefined);
    try {
      if (slug) {
        const post = await this.admin.getPost(slug);
        this.slug.set(post.slug);
        this.status.set(post.status);
        this.title.set(post.title);
        this.excerpt.set(post.deck);
        this.author.set(post.author);
        this.category.set(post.category);
        this.tags.set(post.tags.split(',').map((t) => t.trim()).filter(Boolean));
        this.featured.set(post.featured);
        this.publishedAt.set(post.publishedAt);
        this.publishTime.set(tbilisiInput(post.publishedAt));
        this.cover.set(post.cover);
        this.editor?.commands.setContent(post.body || '', { emitUpdate: false });
      } else {
        await lists;
        // A new post: written by the owner (or the first writer)
        const w = this.writers();
        this.author.set((w.find((x) => x.role === 'owner') ?? w[0])?.name ?? '');
      }
      this.dirty.set(false);
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  private createEditor(): void {
    const element = this.host()?.nativeElement;
    if (!element) return;
    this.editor = new Editor({
      element,
      extensions: [
        StarterKit.configure({
          heading: { levels: [2, 3, 4] },
          link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
        }),
        TextStyle,
        Color,
        FontSize,
        Highlight.configure({ multicolor: true }),
        TextAlign.configure({ types: ['heading', 'paragraph'] }),
        Image.configure({ inline: false }),
        Youtube.configure({ nocookie: true, width: 640, height: 360 }),
        VideoBlock,
        Placeholder.configure({ placeholder: 'Start writing your post…' }),
      ],
      editorProps: {
        attributes: { class: 'prose', 'aria-label': 'Post text' },
        // Pictures and videos dropped or pasted into the text are uploaded
        handleDrop: (_view, event) => this.takeFiles((event as DragEvent).dataTransfer?.files),
        handlePaste: (_view, event) => this.takeFiles(event.clipboardData?.files),
      },
      onUpdate: () => {
        this.dirty.set(true);
        this.tick.update((n) => n + 1);
      },
      onSelectionUpdate: () => this.tick.update((n) => n + 1),
      onTransaction: () => this.tick.update((n) => n + 1),
    });
  }

  // ---------- Toolbar ----------

  // What is on where the cursor is (re-read on every change)
  protected is(name: string, attrs?: Record<string, unknown>): boolean {
    this.tick();
    return !!this.editor?.isActive(name, attrs);
  }

  protected currentStyle(): string {
    this.tick();
    for (const level of [2, 3, 4]) if (this.editor?.isActive('heading', { level })) return 'h' + level;
    return 'p';
  }

  protected currentSize(): string {
    this.tick();
    return String(this.editor?.getAttributes('textStyle')['fontSize'] ?? '');
  }

  protected currentColor(attr: 'textStyle' | 'highlight'): string {
    this.tick();
    const color = this.editor?.getAttributes(attr)['color'];
    return String(color || (attr === 'textStyle' ? '#111111' : '#fedd00'));
  }

  protected canUndo(): boolean {
    this.tick();
    return !!this.editor?.can().undo();
  }

  protected canRedo(): boolean {
    this.tick();
    return !!this.editor?.can().redo();
  }

  private chain() {
    return this.editor!.chain().focus();
  }

  protected setStyle(key: string): void {
    if (key === 'p') this.chain().setParagraph().run();
    else this.chain().setHeading({ level: Number(key.slice(1)) as 2 | 3 | 4 }).run();
  }

  protected setSize(size: string): void {
    if (size) this.chain().setFontSize(size).run();
    else this.chain().unsetFontSize().run();
  }

  protected setColor(color: string): void {
    this.chain().setColor(color).run();
  }

  protected setHighlight(color: string): void {
    this.chain().setHighlight({ color }).run();
  }

  protected run(action: string): void {
    const c = this.chain();
    switch (action) {
      case 'bold':
        c.toggleBold().run();
        break;
      case 'italic':
        c.toggleItalic().run();
        break;
      case 'underline':
        c.toggleUnderline().run();
        break;
      case 'strike':
        c.toggleStrike().run();
        break;
      case 'highlight':
        c.toggleHighlight({ color: '#fedd00' }).run();
        break;
      case 'quote':
        c.toggleBlockquote().run();
        break;
      case 'code':
        c.toggleCode().run();
        break;
      case 'codeBlock':
        c.toggleCodeBlock().run();
        break;
      case 'bullets':
        c.toggleBulletList().run();
        break;
      case 'numbers':
        c.toggleOrderedList().run();
        break;
      case 'indent':
        c.sinkListItem('listItem').run();
        break;
      case 'outdent':
        c.liftListItem('listItem').run();
        break;
      case 'divider':
        c.setHorizontalRule().run();
        break;
      case 'clear':
        c.unsetAllMarks().clearNodes().run();
        break;
      case 'undo':
        c.undo().run();
        break;
      case 'redo':
        c.redo().run();
        break;
    }
  }

  protected align(side: 'left' | 'center' | 'right' | 'justify'): void {
    this.chain().setTextAlign(side).run();
  }

  protected link(): void {
    const current = String(this.editor?.getAttributes('link')['href'] ?? '');
    const url = prompt('Link address (leave empty to remove the link):', current || 'https://');
    if (url === null) return;
    const clean = url.trim();
    if (!clean || clean === 'https://') this.chain().extendMarkRange('link').unsetLink().run();
    else this.chain().extendMarkRange('link').setLink({ href: clean }).run();
  }

  protected youtube(): void {
    const url = prompt('YouTube video link:');
    if (!url?.trim()) return;
    if (!this.chain().setYoutubeVideo({ src: url.trim() }).run()) this.error.set('That doesn’t look like a YouTube link.');
  }

  // ---------- Uploads ----------

  protected pickFiles(input: HTMLInputElement): void {
    this.takeFiles(input.files);
    input.value = '';
  }

  // → true when it took the files (so the editor doesn't paste them itself)
  private takeFiles(files: FileList | null | undefined): boolean {
    const list = [...(files ?? [])].filter((f) => /^(image|video)\//.test(f.type));
    if (!list.length) return false;
    for (const file of list) this.upload(file);
    return true;
  }

  private async upload(file: File): Promise<void> {
    if (file.size > 300 * 1024 * 1024) {
      this.error.set(`${file.name} is larger than 300 MB.`);
      return;
    }
    const entry: Upload = { name: file.name, share: 0 };
    this.uploads.update((u) => [...u, entry]);
    try {
      const { url } = await uploadBlogMedia(file, (share) => {
        entry.share = share;
        this.uploads.update((u) => [...u]);
      });
      if (file.type.startsWith('video/')) {
        this.chain().insertContent({ type: 'video', attrs: { src: url } }).run();
      } else {
        this.chain().setImage({ src: url, alt: file.name.replace(/\.[^.]+$/, '') }).run();
      }
    } catch {
      this.error.set(`${file.name} could not be uploaded. Check that you are logged in as an admin.`);
    } finally {
      this.uploads.update((u) => u.filter((x) => x !== entry));
    }
  }

  protected async pickCover(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      this.error.set('The cover must be a picture.');
      return;
    }
    const entry: Upload = { name: 'Cover: ' + file.name, share: 0 };
    this.uploads.update((u) => [...u, entry]);
    try {
      const { path, url } = await uploadBlogMedia(file, (share) => {
        entry.share = share;
        this.uploads.update((u) => [...u]);
      });
      this.coverPath = path;
      this.removeCover = false;
      this.cover.set(url);
      this.dirty.set(true);
    } catch {
      this.error.set('The cover could not be uploaded.');
    } finally {
      this.uploads.update((u) => u.filter((x) => x !== entry));
    }
  }

  protected dropCover(): void {
    this.cover.set('');
    this.coverPath = '';
    this.removeCover = true;
    this.dirty.set(true);
  }

  // ---------- Settings ----------

  protected change<T>(field: { set: (v: T) => void }, value: T): void {
    field.set(value);
    this.dirty.set(true);
  }

  protected toggleTag(name: string, on: boolean): void {
    this.tags.update((list) => (on ? [...new Set([...list, name])] : list.filter((t) => t !== name)));
    this.dirty.set(true);
  }

  protected addTag(): void {
    const name = this.tagQuery().trim();
    if (!name || name.includes(',')) return;
    this.toggleTag(name, true);
    this.tagQuery.set('');
  }

  // ---------- Saving ----------

  protected togglePublishMenu(event: Event): void {
    event.stopPropagation();
    this.publishMenu.update((open) => !open);
  }

  @HostListener('document:click')
  protected closeMenus(): void {
    this.publishMenu.set(false);
  }

  // Leaving with unsaved changes asks first
  @HostListener('window:beforeunload', ['$event'])
  protected beforeUnload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }

  protected back(): void {
    if (this.dirty() && !confirm('Leave without saving your changes?')) return;
    const tab = this.status() === 'draft' ? 'draft' : this.status();
    this.router.navigate(['/admin/blog/posts'], { queryParams: { tab } });
  }

  // Save as draft (or, for a scheduled post, keep it scheduled)
  protected saveDraft(): void {
    const s = this.status();
    if (s === 'scheduled') this.save('scheduled', this.publishTime());
    else if (s === 'published') this.save('published', this.publishTime());
    else this.save('draft');
  }

  protected publishNow(): void {
    this.publishMenu.set(false);
    this.save('published', this.status() === 'published' ? this.publishTime() : '');
  }

  protected openSchedule(): void {
    this.publishMenu.set(false);
    const later = new Date(Date.now() + 86400000).toISOString();
    this.scheduleTime.set(this.status() === 'scheduled' ? this.publishTime() : tbilisiInput(later));
    this.scheduling.set(true);
  }

  protected confirmSchedule(time: string): void {
    if (!time) return;
    this.scheduling.set(false);
    this.save('scheduled', time);
  }

  protected revertToDraft(): void {
    this.publishMenu.set(false);
    if (!confirm('Take this post off the site and keep it as a draft?')) return;
    this.save('draft');
  }

  private async save(status: PostStatus, publishAt = ''): Promise<void> {
    if (!this.editor) return;
    if (!this.title().trim()) {
      this.error.set('Give the post a title first.');
      return;
    }
    if (this.uploads().length) {
      this.error.set('Wait for the uploads to finish.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const result = await this.admin.savePost({
        slug: this.slug(),
        title: this.title().trim(),
        deck: this.excerpt().trim(),
        body: this.editor.getHTML(),
        format: 'html',
        author: this.author(),
        category: this.category(),
        tags: this.tags().join(','),
        featured: this.featured(),
        status,
        publishAt,
        coverPath: this.coverPath || undefined,
        removeCover: this.removeCover,
      });
      const fresh = await this.admin.getPost(result.slug);
      this.slug.set(fresh.slug);
      this.status.set(fresh.status);
      this.publishedAt.set(fresh.publishedAt);
      this.publishTime.set(tbilisiInput(fresh.publishedAt));
      this.cover.set(fresh.cover);
      this.coverPath = '';
      this.removeCover = false;
      this.dirty.set(false);
      // The address now names the post, so reloading opens it
      this.router.navigate([], { queryParams: { post: fresh.slug }, replaceUrl: true });
      this.notice.set(
        fresh.status === 'published'
          ? 'Published.'
          : fresh.status === 'scheduled'
            ? `Scheduled for ${format(fresh.publishedAt)}.`
            : 'Saved as a draft.',
      );
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- Preview ----------

  protected async openPreview(): Promise<void> {
    if (!this.editor) return;
    try {
      const { html } = await this.admin.previewPost(this.editor.getHTML(), 'html');
      this.preview.set(this.sanitizer.bypassSecurityTrustHtml(html));
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    }
  }

  protected readonly format = format;
}

// "5 Dec 2026, 18:15", Tbilisi time
function format(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t)
    ? ''
    : new Date(t).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Tbilisi',
      });
}

// An ISO time → "2026-12-05T18:15" in Tbilisi (UTC+4), for the date fields
function tbilisiInput(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : new Date(t + 4 * 3600 * 1000).toISOString().slice(0, 16);
}
