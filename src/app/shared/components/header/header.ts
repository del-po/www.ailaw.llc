import {
  Component,
  ElementRef,
  booleanAttribute,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { CartService } from '../../../core/services/cart.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { Logo } from '../../kit/logo/logo';
import { Icon } from '../../kit/icon/icon';
import { Shape } from '../../kit/shapes/shape';
import { IconName } from '../../kit/icon/icons';
import { SteppedFrame } from '../../kit/stepped-frame/stepped-frame';

interface NavLink {
  label: string;
  link: string;
  icon: IconName;
  // Active only on this very address, not the pages under it (/workspace)
  exact?: boolean;
}

@Component({
  selector: 'app-header',
  imports: [RouterLink, RouterLinkActive, Logo, Icon, Shape, SteppedFrame],
  templateUrl: './header.html',
  styleUrl: './header.scss',
  host: {
    '(document:click)': 'closeOnOutsideClick($event)',
    '(document:keydown.escape)': 'closeMenus()',
  },
})
export class Header {
  // The stepped frame around the header; off on the home page, which has its own frame
  readonly framed = input(true, { transform: booleanAttribute });

  private readonly mainLinks: NavLink[] = [
    { label: 'Services', link: '/services', icon: 'scales' },
    { label: 'Chat', link: '/chat', icon: 'chat' },
    { label: 'Blog', link: '/blog', icon: 'blog' },
  ];

  private readonly extraLinks: NavLink[] = [
    { label: 'Cart', link: '/cart', icon: 'cart' },
    { label: 'Profile', link: '/profile', icon: 'user' },
  ];

  // A lawyer session: Workspace (their AI assistant), then the Assignments
  // and Auction pages (their own pages, not the profile panel's)
  private readonly lawyerLinks: NavLink[] = [
    { label: 'Workspace', link: '/workspace', icon: 'chat', exact: true },
    { label: 'Assignments', link: '/assignments', icon: 'file' },
    { label: 'Auction', link: '/workspace/auctions', icon: 'gavel' },
  ];

  private readonly lawyerExtraLinks: NavLink[] = [
    { label: 'Notifications', link: '/workspace/notifications', icon: 'bell' },
    { label: 'My Profile', link: '/workspace/profile', icon: 'user' },
  ];

  protected readonly auth = inject(AuthService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly links = computed(() =>
    this.auth.isStaff() ? this.lawyerLinks : this.mainLinks,
  );
  protected readonly moreLinks = computed(() =>
    this.auth.isStaff() ? this.lawyerExtraLinks : this.extraLinks,
  );
  // The lawyer's photo from their record; a client's from theirs once it is
  // loaded (their own upload, or none if they removed it); else the login's (Google)
  protected readonly photo = computed(() => {
    if (this.auth.isStaff())
      return this.workspace.current()?.photoUrl || this.auth.user()?.photoURL || '';
    // An admin session: the admin's own photo (Admin Profile)
    if (this.auth.isAdmin()) return this.auth.admin()?.photoUrl || '';
    const profile = this.auth.profile();
    return profile ? profile.PhotoURL : this.auth.user()?.photoURL || '';
  });
  private readonly router = inject(Router);

  protected readonly cartCount = inject(CartService).count;

  constructor() {
    // The menu shows "Admin" for admins, so the profile is loaded once after sign-in
    effect(() => {
      if (this.auth.user() && !this.auth.profile() && !this.auth.isStaff()) {
        this.auth.loadProfile().catch(() => undefined);
      }
    });
    // Lawyers: their name, photo and unread notifications, once per visit
    effect(() => {
      if (this.auth.isStaff() && !this.workspace.current()) {
        this.workspace.me().catch(() => undefined);
      }
    });
  }

  // "Gocha Okreshidze" → "GO"; falls back to the first letter of the email
  protected readonly initials = computed(() => {
    const user = this.auth.user();
    const words = (user?.displayName ?? '').split(/\s+/).filter(Boolean);
    const letters = words.length ? words.slice(0, 2).map((w) => w[0]) : [user?.email?.[0] ?? '?'];
    return letters.join('').toUpperCase();
  });

  // ---------- Dropdowns: burger (site links) and account ----------

  private readonly dropdown = viewChild<ElementRef<HTMLElement>>('dropdown');
  private readonly account = viewChild<ElementRef<HTMLElement>>('account');
  protected readonly menuOpen = signal(false);
  protected readonly accountOpen = signal(false);

  protected toggleMenu(event: MouseEvent): void {
    event.stopPropagation();
    this.accountOpen.set(false);
    this.menuOpen.update((open) => !open);
  }

  protected toggleAccount(event: MouseEvent): void {
    event.stopPropagation();
    this.menuOpen.set(false);
    this.accountOpen.update((open) => !open);
  }

  protected closeMenus(): void {
    this.menuOpen.set(false);
    this.accountOpen.set(false);
  }

  protected closeOnOutsideClick(event: MouseEvent): void {
    const target = event.target as Node;
    if (this.menuOpen() && !this.dropdown()?.nativeElement.contains(target)) {
      this.menuOpen.set(false);
    }
    if (this.accountOpen() && !this.account()?.nativeElement.contains(target)) {
      this.accountOpen.set(false);
    }
  }

  protected async logOut(): Promise<void> {
    this.closeMenus();
    // Lawyers and admins go back to their own login page
    const next = this.auth.portal() === 'client' ? '/' : this.auth.loginUrl();
    await this.auth.signOut();
    this.workspace.current.set(null);
    await this.router.navigateByUrl(next);
  }
}
