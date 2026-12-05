import { Component, HostListener, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { AdminService } from '../../../../../core/services/admin.service';
import { BlogWriterRow, WriterRole } from '../../../../../core/models/admin';
import { Icon } from '../../../../../shared/kit/icon/icon';
import { adminErrorMessage } from '../../admin-profile';

// ==========================================================
// Blog → Writers: everyone credited on posts, with their photo, title,
// role and post count. Add writer and Edit open the writer's profile page
// (writer.ts); the three dots hold Edit and Remove — removing a writer who
// has posts asks who those posts go to.
// ==========================================================

export const ROLE_NAMES: Record<WriterRole, string> = {
  owner: 'Owner',
  writer: 'Writer',
  guest: 'Guest writer',
};

@Component({
  selector: 'app-admin-blog-writers-page',
  imports: [RouterLink, Icon],
  templateUrl: './writers.html',
  styleUrl: './writers.scss',
})
export class AdminBlogWritersPage {
  private readonly admin = inject(AdminService);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly roleNames = ROLE_NAMES;
  protected readonly writers = signal<BlogWriterRow[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly menuFor = signal<string | null>(null);
  // Remove: the writer, and who gets their posts
  protected readonly removing = signal<BlogWriterRow | null>(null);
  protected readonly moveTo = signal('');

  protected readonly others = computed(() => {
    const w = this.removing();
    return (this.writers() ?? []).filter((x) => x.id !== w?.id);
  });

  constructor() {
    if (this.isBrowser) this.load();
  }

  protected async load(): Promise<void> {
    this.error.set(null);
    try {
      this.writers.set((await this.admin.blogWriters()).writers);
    } catch (error) {
      this.error.set(adminErrorMessage(error));
      this.writers.set(this.writers() ?? []);
    }
  }

  protected edit(w: BlogWriterRow): void {
    this.menuFor.set(null);
    this.router.navigate(['/admin/blog/writers', w.id]);
  }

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
    this.removing.set(null);
  }

  protected askRemove(w: BlogWriterRow): void {
    this.menuFor.set(null);
    this.moveTo.set(this.others().find((x) => x.role === 'owner')?.id ?? '');
    this.removing.set(w);
    if (!this.moveTo()) this.moveTo.set(this.others()[0]?.id ?? '');
  }

  protected async confirmRemove(): Promise<void> {
    const w = this.removing();
    if (!w) return;
    if (w.posts && !this.moveTo()) return;
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const result = await this.admin.removeWriter(w.id, w.posts ? this.moveTo() : '');
      const to = this.writers()?.find((x) => x.id === this.moveTo())?.name;
      this.removing.set(null);
      this.notice.set(`"${w.name}" removed.` + (result.moved ? ` ${result.moved} post(s) moved to ${to}.` : ''));
      await this.load();
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly initial = (name: string) => (name.trim().charAt(0) || '?').toUpperCase();
}
