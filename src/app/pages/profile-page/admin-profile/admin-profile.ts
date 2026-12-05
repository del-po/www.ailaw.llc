import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AdminAccount, RecordKind } from '../../../core/models/records';
import { AdminRecordsService } from '../../../core/services/admin-records.service';
import { AdminService } from '../../../core/services/admin.service';
import { AuthService } from '../../../core/services/auth.service';
import { OrderService } from '../../../core/services/order.service';
import { AuctionService } from '../../../core/services/auction.service';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { ProfilePage, PanelNavItem, PanelPerson } from './frame';
import { authErrorMessage } from '../../../core/services/auth-errors';
import { IconName } from '../../../shared/kit/icon/icons';
// ---------- The panel's sidebar ----------
// In alphabetical order. `count` is the small number shown next to an item:
// what is waiting there (AdminLayout.counts).
export type NavCount = 'orders' | 'lawyers' | 'declarations' | 'auctions';

export interface NavItem {
  label: string;
  link: string;
  icon: IconName;
  count?: NavCount;
  // A section with a submenu: it folds open in the sidebar
  children?: { label: string; link: string }[];
  // The button on top of the submenu (e.g. Create new post)
  action?: { label: string; link: string; query?: Record<string, string> };
}

export const ADMIN_NAV: NavItem[] = [
  { label: 'Admin Profile', link: '/admin/profile', icon: 'user' },
  { label: 'Analytics', link: '/admin/analytics', icon: 'chart' },
  { label: 'Auctions', link: '/admin/auctions', icon: 'gavel', count: 'auctions' },
  {
    label: 'Blog',
    link: '/admin/blog',
    icon: 'edit',
    action: { label: 'Create new post', link: '/admin/blog/write', query: { new: '1' } },
    children: [
      { label: 'Posts', link: '/admin/blog/posts' },
      { label: 'Comments', link: '/admin/blog/comments' },
      { label: 'Categories', link: '/admin/blog/categories' },
      { label: 'Tags', link: '/admin/blog/tags' },
      { label: 'Writers', link: '/admin/blog/writers' },
      { label: 'Analytics', link: '/admin/blog/analytics' },
    ],
  },
  { label: 'Clients', link: '/admin/clients', icon: 'users' },
  { label: 'Lawyers', link: '/admin/lawyers', icon: 'scales', count: 'lawyers' },
  { label: 'Orders', link: '/admin/orders', icon: 'file', count: 'orders' },
  { label: 'Services', link: '/admin/services', icon: 'box', count: 'declarations' },
  { label: 'Settings', link: '/admin/account', icon: 'settings' },
];

// Each section's names, for headings and buttons
export const KIND_NAMES: Record<RecordKind, { title: string; one: string; lead: string }> = {
  services: { title: 'Services', one: 'service', lead: 'The service catalogue: what AI Law offers, at what price.' },
  clients: { title: 'Clients', one: 'client', lead: 'Every client: users, verified clients and guests.' },
  orders: { title: 'Orders', one: 'order', lead: 'Every order, its work and its payment.' },
  lawyers: { title: 'Lawyers', one: 'lawyer', lead: 'Lawyers working with AI Law, and applications.' },
  blog: { title: 'Blog', one: 'article', lead: 'Articles: drafts, scheduled and published.' },
};

// Known codes get a friendly message; anything else is the backend's own wording,
// which for admins is a useful validation message (e.g. "Invalid price.")
export function adminErrorMessage(error: unknown): string {
  const message = (error as { message?: string })?.message ?? '';
  const friendly = authErrorMessage(error);
  return friendly && !friendly.startsWith('Something went wrong')
    ? friendly
    : message || 'Something went wrong.';
}


// The Admin Control Panel in the shared panel layout: the sidebar holds the
// signed-in admin and the sections with what is waiting in each; the
// selected section opens in the main area (always white here). The admin guard has already
// checked the role before this loads; the admin door checks it again on
// every request.
@Component({
  selector: 'app-admin-layout',
  imports: [RouterOutlet, ProfilePage, Header, Footer],
  templateUrl: './admin-profile.html',
  styleUrl: './admin-profile.scss',
})
export class AdminLayout {
  protected readonly auth = inject(AuthService);
  private readonly admin = inject(AdminService);
  private readonly records = inject(AdminRecordsService);
  private readonly orders = inject(OrderService);
  private readonly auctions = inject(AuctionService);
  private readonly router = inject(Router);

  // What is waiting in each section; empty until loaded (or when it failed)
  protected readonly counts = signal<Partial<Record<NavCount, number>>>({});
  protected readonly me = signal<AdminAccount | null>(null);

  protected readonly name = computed(
    () =>
      this.me()?.displayName ||
      this.auth.profile()?.DisplayName ||
      this.auth.user()?.displayName ||
      'Admin',
  );
  protected readonly photo = computed(
    () => this.me()?.photoUrl || this.auth.profile()?.PhotoURL || '',
  );
  protected readonly level = computed(() =>
    this.me()?.adminLevel === 'superadmin' ? 'Superadmin' : 'Administrator',
  );

  protected readonly person = computed<PanelPerson>(() => ({
    name: this.name(),
    photo: this.photo(),
    subtitle: this.level(),
    link: '/admin/profile',
  }));

  // The sections, each with what is waiting in it
  protected readonly items = computed<PanelNavItem[]>(() =>
    ADMIN_NAV.map((item) => ({
      label: item.label,
      link: item.link,
      icon: item.icon,
      count: item.count ? (this.counts()[item.count] ?? 0) : 0,
      children: item.children,
      action: item.action,
    })),
  );

  constructor() {
    afterNextRender(() => {
      this.loadMe();
      this.loadCounts();
      // Figures change as the admin works: refresh them on every page change
      this.router.events
        .pipe(filter((e) => e instanceof NavigationEnd))
        .subscribe(() => this.loadCounts());
    });
  }

  // The profile page saves changes: it calls this so the sidebar follows
  loadMe(): void {
    this.records
      .me()
      .then((me) => {
        this.me.set(me);
        this.auth.admin.set(me);
      })
      .catch(() => undefined);
  }

  // Each number comes on its own; one failing leaves just that one empty
  private loadCounts(): void {
    const set = (key: NavCount, n: number) => this.counts.update((c) => ({ ...c, [key]: n }));
    this.admin
      .declarationCounts()
      .then((c) => set('declarations', c.notReported + c.toFile + c.toVerify))
      .catch(() => undefined);
    this.orders
      .adminList()
      .then((list) =>
        set('orders', list.filter((o) => ['placed', 'in_progress'].includes(o.orderStatus)).length),
      )
      .catch(() => undefined);
    this.auctions
      .board()
      .then((b) => set('auctions', b.open.length + b.attention.length))
      .catch(() => undefined);
    this.admin
      .listLawyers()
      .then((list) => set('lawyers', list.filter((l) => l.status === 'applied').length))
      .catch(() => undefined);
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/admin/login');
  }
}