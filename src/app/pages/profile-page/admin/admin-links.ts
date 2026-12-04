import { authErrorMessage } from '../../../core/services/auth-errors';
import { IconName } from '../../../shared/kit/icon/icons';
import { RecordKind } from '../../../core/models/records';

// ---------- The panel's sidebar ----------
// Admin Profile, Analytics, then the five sections run by the editing engine
// (plugins/records). `count` is the small number shown next to an item:
// what is waiting there (AdminLayout.counts).
export type NavCount = 'orders' | 'lawyers' | 'declarations' | 'auctions';

export interface NavItem {
  label: string;
  link: string;
  icon: IconName;
  count?: NavCount;
}

export const ADMIN_NAV: NavItem[] = [
  { label: 'Admin Profile', link: '/admin/profile', icon: 'user' },
  { label: 'Analytics', link: '/admin/analytics', icon: 'chart' },
  { label: 'Services', link: '/admin/services', icon: 'box', count: 'declarations' },
  { label: 'Clients', link: '/admin/clients', icon: 'users' },
  { label: 'Orders', link: '/admin/orders', icon: 'file', count: 'orders' },
  // Order auctions: open ones and those no lawyer could take
  { label: 'Auctions', link: '/admin/auctions', icon: 'gavel', count: 'auctions' },
  { label: 'Lawyers', link: '/admin/lawyers', icon: 'scales', count: 'lawyers' },
  { label: 'Blog', link: '/admin/blog', icon: 'edit' },
  // The admin's own: password, and the admins (superadmin)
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
