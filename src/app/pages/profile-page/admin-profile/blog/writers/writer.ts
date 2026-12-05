import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AdminService } from '../../../../../core/services/admin.service';
import { WriterRole, WriterShow } from '../../../../../core/models/admin';
import { readUpload } from '../../../../../core/services/read-upload';
import { adminErrorMessage } from '../../admin-profile';
import { ROLE_NAMES } from './writers';

// ==========================================================
// A writer's profile (Blog → Writers → Add writer / Edit): profile
// picture, name, title and role; cover image; first and last name, phone
// and email, each shown on the public profile or kept private; About; the
// profile's link. "new" in the address adds a writer.
// ==========================================================

type Extra = keyof WriterShow;

interface Form {
  name: string;
  title: string;
  role: WriterRole;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  show: WriterShow;
  about: string;
  urlSlug: string;
  slugTouched: boolean;
}

const EMPTY: Form = {
  name: '',
  title: '',
  role: 'writer',
  firstName: '',
  lastName: '',
  phone: '',
  email: '',
  show: { firstName: false, lastName: false, phone: false, email: false },
  about: '',
  urlSlug: '',
  slugTouched: false,
};

// A picture: what shows now (current link or the new file's preview)
interface Picture {
  url: string;
  file: File | null;
  removed: boolean;
}

@Component({
  selector: 'app-admin-blog-writer-page',
  imports: [RouterLink],
  templateUrl: './writer.html',
  styleUrl: './writer.scss',
})
export class AdminBlogWriterPage {
  private readonly admin = inject(AdminService);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? 'new';
  protected readonly creating = this.id === 'new';
  protected readonly roles = Object.entries(ROLE_NAMES) as [WriterRole, string][];
  protected readonly extras: { key: Extra; label: string; type: string }[] = [
    { key: 'firstName', label: 'First name', type: 'text' },
    { key: 'lastName', label: 'Last name', type: 'text' },
    { key: 'phone', label: 'Phone', type: 'tel' },
    { key: 'email', label: 'Email', type: 'email' },
  ];

  protected readonly form = signal<Form>({ ...EMPTY, show: { ...EMPTY.show } });
  protected readonly photo = signal<Picture>({ url: '', file: null, removed: false });
  protected readonly cover = signal<Picture>({ url: '', file: null, removed: false });
  protected readonly posts = signal(0);
  protected readonly loading = signal(!this.creating);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly site = this.isBrowser ? location.origin : 'https://ailaw.llc';

  protected readonly canSave = computed(() => !!this.form().name.trim() && !this.busy());

  constructor() {
    if (this.isBrowser && !this.creating) this.load();
  }

  private async load(): Promise<void> {
    try {
      const w = await this.admin.blogWriter(this.id);
      this.form.set({
        name: w.name,
        title: w.title,
        role: w.role,
        firstName: w.firstName,
        lastName: w.lastName,
        phone: w.phone,
        email: w.email,
        show: { ...w.show },
        about: w.about,
        urlSlug: w.slug,
        slugTouched: true,
      });
      this.photo.set({ url: w.photo, file: null, removed: false });
      this.cover.set({ url: w.cover, file: null, removed: false });
      this.posts.set(w.posts);
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  // ---------- Fields ----------

  protected set<K extends keyof Form>(key: K, value: Form[K]): void {
    this.form.update((f) => {
      const next = { ...f, [key]: value };
      if (key === 'name' && !f.slugTouched) next.urlSlug = slugOf(String(value));
      return next;
    });
  }

  protected setSlug(value: string): void {
    this.form.update((f) => ({ ...f, urlSlug: slugOf(value, true), slugTouched: true }));
  }

  protected toggleShow(key: Extra): void {
    this.form.update((f) => ({ ...f, show: { ...f.show, [key]: !f.show[key] } }));
  }

  // ---------- Pictures ----------

  protected pickPicture(kind: 'photo' | 'cover', input: HTMLInputElement): void {
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      this.error.set('Use a JPG, PNG or WebP picture.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      this.error.set('The picture is larger than 5 MB.');
      return;
    }
    this.error.set(null);
    this[kind].set({ url: URL.createObjectURL(file), file, removed: false });
  }

  protected removePicture(kind: 'photo' | 'cover'): void {
    this[kind].set({ url: '', file: null, removed: true });
  }

  // ---------- Save ----------

  protected async save(): Promise<void> {
    const f = this.form();
    if (!f.name.trim()) {
      this.error.set('Give the writer a name.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const photo = this.photo();
      const cover = this.cover();
      await this.admin.saveWriter({
        id: this.creating ? undefined : this.id,
        name: f.name.trim(),
        urlSlug: f.urlSlug || slugOf(f.name),
        title: f.title.trim(),
        role: f.role,
        firstName: f.firstName.trim(),
        lastName: f.lastName.trim(),
        phone: f.phone.trim(),
        email: f.email.trim(),
        show: f.show,
        about: f.about.trim(),
        photo: photo.file ? await readUpload(photo.file) : undefined,
        cover: cover.file ? await readUpload(cover.file) : undefined,
        removePhoto: photo.removed,
        removeCover: cover.removed,
      });
      await this.router.navigateByUrl('/admin/blog/writers');
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly initial = (name: string) => (name.trim().charAt(0) || '+').toUpperCase();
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
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 80);
  return typing ? slug : slug.replace(/-+$/, '');
}
