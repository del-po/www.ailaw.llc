import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AdminAccount } from '../../../core/models/records';
import { AdminRecordsService } from '../../../core/services/admin-records.service';
import { AdminService } from '../../../core/services/admin.service';
import { AuthService } from '../../../core/services/auth.service';
import { OrderService } from '../../../core/services/order.service';
import { AuctionService } from '../../../core/services/auction.service';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import {
  PanelLayout,
  PanelNavItem,
  PanelPerson,
} from '../../../shared/components/panel-layout/panel-layout';
import { ADMIN_NAV, NavCount } from '../admin-links';

// The Admin Control Panel in the shared panel layout: the sidebar holds the
// signed-in admin and the sections with what is waiting in each; the
// selected section opens in the main area (always white here). The admin guard has already
// checked the role before this loads; the admin door checks it again on
// every request.
@Component({
  selector: 'app-admin-layout',
  imports: [RouterOutlet, PanelLayout, Header, Footer],
  templateUrl: './admin-layout.html',
  styleUrl: './admin-layout.scss',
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
