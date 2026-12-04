import { Component, afterNextRender, booleanAttribute, input, output, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Icon } from '../../shared/kit/icon/icon';
import { IconName } from '../../shared/kit/icon/icons';
import { SteppedFrame } from '../../shared/kit/stepped-frame/stepped-frame';
import { Shape } from '../../shared/kit/shapes/shape';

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
// The panel framework shared by the admin panel, the lawyer's profile and
// the client's profile: a framed black sidebar (brand, the signed-in
// person, the menu, Log Out) interlocking with the framed main area. Each
// layout gives its own menu and person, puts its page (a <router-outlet />)
// inside, and places the header and footer around it if it has them:
//
//   <div class="panel-page">
//     <app-header />
//     <app-profile-page [items]="items()" [person]="person()" (signOut)="signOut()">
//       <router-outlet />
//     </app-profile-page>
//     <app-footer />
//   </div>
//
// Without a header above it, set belowHeader to false: the top edges are
// then outer edges instead of joints.
// ==========================================================
@Component({
  selector: 'app-profile-page',
  imports: [RouterLink, RouterLinkActive, Icon, SteppedFrame, Shape],
  templateUrl: './profile-page.html',
  styleUrl: './profile-page.scss',
})
export class ProfilePage {
  readonly items = input.required<PanelNavItem[]>();
  readonly person = input<PanelPerson | null>(null);
  // Where the brand leads
  readonly brandLink = input('/');
  // The main area stays white whatever the site's theme (admin)
  readonly light = input(false, { transform: booleanAttribute });
  // A header sits right above: the top edges interlock with it
  readonly belowHeader = input(true, { transform: booleanAttribute });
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
