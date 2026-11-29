import { Component, afterNextRender, booleanAttribute, input, output, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Footer } from '../footer/footer';
import { Header } from '../header/header';
import { Icon } from '../../kit/icon/icon';
import { IconName } from '../../kit/icon/icons';
import { SteppedFrame } from '../../kit/stepped-frame/stepped-frame';
import { Shape } from '../../kit/shapes/shape';

// One menu item of the sidebar. `count` is the small number next to it
// (what is waiting there; 0 hides it). `exact`: open only on this very
// address, not on the pages under it (for start pages like /profile).
export interface PanelNavItem {
  label: string;
  link: string;
  icon: IconName;
  count?: number;
  exact?: boolean;
}

// Who is signed in, shown under the brand; the card links to their profile
export interface PanelPerson {
  name: string;
  photo: string;
  subtitle: string;
  link: string;
}

// ==========================================================
// The panel framework shared by the admin panel, the lawyer's Workspace and
// the client's profile: the site's header, a framed black sidebar (brand,
// the signed-in person, the menu, Log Out) interlocking with the framed
// main area, and the footer. Each layout gives its own menu and person and
// puts its page (a <router-outlet />) inside:
//
//   <app-panel-layout [items]="items()" [person]="person()" (signOut)="signOut()">
//     <router-outlet />
//   </app-panel-layout>
// ==========================================================
@Component({
  selector: 'app-panel-layout',
  imports: [RouterLink, RouterLinkActive, Header, Footer, Icon, SteppedFrame, Shape],
  templateUrl: './panel-layout.html',
  styleUrl: './panel-layout.scss',
})
export class PanelLayout {
  readonly items = input.required<PanelNavItem[]>();
  readonly person = input<PanelPerson | null>(null);
  // Where the brand leads
  readonly brandLink = input('/');
  // The main area stays white whatever the site's theme (admin)
  readonly light = input(false, { transform: booleanAttribute });
  readonly signOut = output<void>();

  // Phones: the sidebar sits above the main area, so their frames join top to bottom
  protected readonly narrow = signal(false);

  constructor() {
    afterNextRender(() => {
      const phone = window.matchMedia('(max-width: 767.98px)');
      this.narrow.set(phone.matches);
      phone.addEventListener('change', (e) => this.narrow.set(e.matches));
    });
  }
}
