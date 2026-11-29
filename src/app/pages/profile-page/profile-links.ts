import { PanelNavItem } from '../../shared/components/panel-layout/panel-layout';

// The profile's sidebar. Log Out sits at the bottom of every panel.
//   Client Details  personal and contact details, password and security,
//                   account preferences
//   Orders          every order (1% Declarations too): progress, payments,
//                   documents and messages of each
export const PROFILE_NAV: PanelNavItem[] = [
  { label: 'Client Details', link: '/profile', icon: 'user', exact: true },
  { label: 'Orders', link: '/profile/orders', icon: 'file' },
];
