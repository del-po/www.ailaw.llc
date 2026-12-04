import { PanelNavItem } from '../../shared/components/panel-layout/panel-layout';

// The profile's sidebar. Log Out sits at the bottom of every panel.
//   My Profile  personal and contact details
//   Orders      every order (1% Declarations as one entry): progress,
//               payments, documents and messages of each
//   Settings    how AI Law reaches them (email, Telegram); deleting the account
export const PROFILE_NAV: PanelNavItem[] = [
  { label: 'My Profile', link: '/profile', icon: 'user', exact: true },
  { label: 'Orders', link: '/profile/orders', icon: 'file' },
  { label: 'Settings', link: '/profile/settings', icon: 'settings' },
];
