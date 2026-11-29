import { Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AdminAccount } from '../../../core/models/records';
import { AdminRecordsService } from '../../../core/services/admin-records.service';
import { AdminService } from '../../../core/services/admin.service';
import { AuthService } from '../../../core/services/auth.service';
import { OrderService } from '../../../core/services/order.service';
import { Footer } from '../../../shared/components/footer/footer';
import { Header } from '../../../shared/components/header/header';
import { Icon } from '../../../shared/kit/icon/icon';
import { SteppedFrame } from '../../../shared/kit/stepped-frame/stepped-frame';
import { Shape } from '../../../shared/kit/shapes/shape';
import { ADMIN_NAV, NavCount, NavItem } from '../admin-links';

// The Admin Control Panel, between the site's own header and footer: a dark sidebar (the brand, the signed-in admin,
// the sections with what is waiting in each, Log Out at the bottom) and the
// main area, where the selected section opens. The admin guard has already
// checked the role before this loads; the admin door checks it again on
// every request.
@Component({
  selector: 'app-admin-layout',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Header, Footer, Icon, SteppedFrame, Shape],
  templateUrl: './admin-layout.html',
  styleUrl: './admin-layout.scss',
})
export class AdminLayout {
  protected readonly auth = inject(AuthService);
  private readonly admin = inject(AdminService);
  private readonly records = inject(AdminRecordsService);
  private readonly orders = inject(OrderService);
  private readonly router = inject(Router);

  // Phones: the sidebar sits above the main area, so their frames join top to bottom
  protected readonly narrow = signal(false);

  protected readonly nav = ADMIN_NAV;
  // What is waiting in each section; empty until loaded (or when it failed)
  protected readonly counts = signal<Partial<Record<NavCount, number>>>({});
  protected readonly me = signal<AdminAccount | null>(null);

  protected readonly name = computed(
    () => this.me()?.displayName || this.auth.profile()?.DisplayName || this.auth.user()?.displayName || 'Admin',
  );
  protected readonly photo = computed(() => this.me()?.photoUrl || this.auth.profile()?.PhotoURL || '');
  protected readonly level = computed(() =>
    this.me()?.adminLevel === 'superadmin' ? 'Superadmin' : 'Administrator',
  );

  constructor() {
    afterNextRender(() => {
      const phone = window.matchMedia('(max-width: 767.98px)');
      this.narrow.set(phone.matches);
      phone.addEventListener('change', (e) => this.narrow.set(e.matches));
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
      .then((me) => this.me.set(me))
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
    this.admin
      .listLawyers()
      .then((list) => set('lawyers', list.filter((l) => l.status === 'applied').length))
      .catch(() => undefined);
  }

  protected count(item: NavItem): number {
    return item.count ? (this.counts()[item.count] ?? 0) : 0;
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/admin/login');
  }
}
