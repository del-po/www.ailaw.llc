import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth-guard';
import { adminGuard } from './core/guards/admin-guard';
import { guestGuard } from './core/guards/guest-guard';
import { authActionGuard } from './core/guards/auth-action-guard';
import { staffGuard } from './core/guards/staff-guard';
import { notLawyerGuard } from './core/guards/lawyer-guard';

export const routes: Routes = [
  // Main
  {
    path: '',
    loadComponent: () => import('./pages/home-page/home-page').then((m) => m.HomePage),
  },
  {
    path: 'chat',
    canActivate: [notLawyerGuard],
    loadComponent: () => import('./pages/chat-page/chat-page').then((m) => m.ChatPage),
  },
  {
    path: 'about',
    canActivate: [notLawyerGuard],
    loadComponent: () => import('./pages/about-page/about-page').then((m) => m.AboutPage),
  },

  // Services
  {
    path: 'services',
    canActivate: [notLawyerGuard],
    loadComponent: () =>
      import('./pages/services-page/services-list-page/services-list-page').then(
        (m) => m.ServicesListPage,
      ),
  },
  {
    path: 'services/:slug',
    canActivate: [notLawyerGuard],
    loadComponent: () =>
      import('./pages/services-page/service-details-page/service-details-page').then(
        (m) => m.ServiceDetailsPage,
      ),
  },

  // Blog
  {
    path: 'blog',
    canActivate: [notLawyerGuard],
    loadComponent: () =>
      import('./pages/blog-page/blog-list-page/blog-list-page').then((m) => m.BlogListPage),
  },
  {
    path: 'blog/:slug',
    canActivate: [notLawyerGuard],
    loadComponent: () =>
      import('./pages/blog-page/blog-post-page/blog-post-page').then((m) => m.BlogPostPage),
  },

  // Cart
  {
    path: 'cart',
    canActivate: [notLawyerGuard],
    loadComponent: () =>
      import('./pages/cart-page/cart-items-page/cart-items-page').then((m) => m.CartItemsPage),
  },
  {
    path: 'checkout',
    canActivate: [notLawyerGuard],
    loadComponent: () =>
      import('./pages/cart-page/checkout-page/checkout-page').then((m) => m.CheckoutPage),
  },
  {
    path: 'payment/success',
    canActivate: [notLawyerGuard],
    loadComponent: () =>
      import('./pages/cart-page/payment-success-page/payment-success-page').then(
        (m) => m.PaymentSuccessPage,
      ),
  },
  {
    path: 'payment/failed',
    canActivate: [notLawyerGuard],
    loadComponent: () =>
      import('./pages/cart-page/payment-failed-page/payment-failed-page').then(
        (m) => m.PaymentFailedPage,
      ),
  },

  // Auth
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./pages/auth-page/login-page/login-page').then((m) => m.LoginPage),
  },
  {
    path: 'register',
    canActivate: [notLawyerGuard, guestGuard],
    loadComponent: () =>
      import('./pages/auth-page/register-page/register-page').then((m) => m.RegisterPage),
  },
  {
    path: 'verify-email',
    loadComponent: () =>
      import('./pages/auth-page/verify-email-page/verify-email-page').then(
        (m) => m.VerifyEmailPage,
      ),
  },
  {
    path: 'forgot-password',
    loadComponent: () =>
      import('./pages/auth-page/forgot-password-page/forgot-password-page').then(
        (m) => m.ForgotPasswordPage,
      ),
  },
  {
    path: 'reset-password',
    loadComponent: () =>
      import('./pages/auth-page/reset-password-page/reset-password-page').then(
        (m) => m.ResetPasswordPage,
      ),
  },
  { path: 'auth/action', canActivate: [authActionGuard], children: [] },

  // Lawyer applications (public, no account needed)
  {
    path: 'join',
    canActivate: [notLawyerGuard],
    loadComponent: () =>
      import('./pages/auth-page/lawyer-apply-page/lawyer-apply-page').then(
        (m) => m.LawyerApplyPage,
      ),
  },

  // Legal
  {
    path: 'privacy',
    loadComponent: () =>
      import('./pages/legal-page/privacy-page/privacy-page').then((m) => m.PrivacyPage),
  },
  {
    path: 'terms',
    loadComponent: () =>
      import('./pages/legal-page/terms-page/terms-page').then((m) => m.TermsPage),
  },

  // Profile (logged-in clients only)
  {
    path: 'profile',
    canActivate: [notLawyerGuard, authGuard],
    loadComponent: () =>
      import('./pages/profile-page/client-profile/client-profile').then((m) => m.ProfileLayout),
    children: [
      // My Profile: personal and contact details
      {
        path: '',
        loadComponent: () =>
          import('./pages/profile-page/client-profile/my-profile/my-profile').then(
            (m) => m.ProfileDetailsPage,
          ),
      },
      // Orders: the list, 1% Declarations, and each order on its own page
      {
        path: 'orders',
        loadComponent: () =>
          import('./pages/profile-page/client-profile/orders/orders').then(
            (m) => m.ProfileOrdersPage,
          ),
      },
      {
        path: 'orders/declarations',
        loadComponent: () =>
          import('./pages/profile-page/client-profile/orders/declarations').then(
            (m) => m.ProfileDeclarationsPage,
          ),
      },
      {
        path: 'orders/:orderId',
        loadComponent: () =>
          import('./pages/profile-page/client-profile/orders/order').then(
            (m) => m.ProfileOrderPage,
          ),
      },
      // Settings: how AI Law reaches them, deleting the account
      {
        path: 'settings',
        loadComponent: () =>
          import('./pages/profile-page/client-profile/settings/settings').then(
            (m) => m.ProfileSettingsPage,
          ),
      },
      // Older addresses (emails, bookmarks) lead to where their content is now
      { path: 'declarations', redirectTo: 'orders/declarations' },
      { path: 'documents', redirectTo: 'orders' },
      { path: 'payments', redirectTo: 'orders' },
      { path: 'conversations', redirectTo: 'orders' },
    ],
  },

  // The lawyers' and admins' own login pages (linked in their emails). The
  // general /login signs in clients only.
  {
    path: 'lawyer/login',
    canActivate: [guestGuard],
    data: { portal: 'lawyer' },
    loadComponent: () =>
      import('./pages/auth-page/staff-login-page/staff-login-page').then((m) => m.StaffLoginPage),
  },
  // The lawyers' login's older address (emails already sent)
  { path: 'workspace/login', redirectTo: 'lawyer/login' },
  {
    path: 'admin/login',
    canActivate: [guestGuard],
    data: { portal: 'admin' },
    loadComponent: () =>
      import('./pages/auth-page/staff-login-page/staff-login-page').then((m) => m.StaffLoginPage),
  },

  // Workspace (approved lawyers, signed in on /lawyer/login). The
  // Workspace itself is the chat page in its lawyer mode (no header); the
  // lawyer's profile pages open from its sidebar, in the panel layout.
  {
    path: 'workspace',
    canMatch: [staffGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () => import('./pages/chat-page/chat-page').then((m) => m.ChatPage),
      },
      // The older address of the AI Legal Assistant
      { path: 'assistant', redirectTo: '' },
      // Every other Workspace page: in the panel layout
      {
        path: '',
        loadComponent: () =>
          import('./pages/profile-page/lawyer-profile/lawyer-profile').then(
            (m) => m.WorkspaceLayout,
          ),
        children: [
          // Assignments moved to their own pages (/assignments, in the header);
          // older links (emails) lead there
          { path: 'assignments', pathMatch: 'full', redirectTo: '/assignments' },
          { path: 'assignments/:id', redirectTo: '/assignments/:id' },
          { path: 'services/:slug', redirectTo: '/assignments/services/:slug' },
          // New orders to bid on (order auctions)
          {
            path: 'auctions',
            loadComponent: () =>
              import('./pages/profile-page/lawyer-profile/auction-orders/auction-orders').then(
                (m) => m.WorkspaceAuctionsPage,
              ),
          },
          {
            path: 'performance',
            loadComponent: () =>
              import('./pages/profile-page/lawyer-profile/performance/performance').then(
                (m) => m.WorkspacePerformancePage,
              ),
          },
          {
            path: 'profile',
            loadComponent: () =>
              import('./pages/profile-page/lawyer-profile/my-profile/my-profile').then(
                (m) => m.WorkspaceProfilePage,
              ),
          },
          {
            path: 'notifications',
            loadComponent: () =>
              import('./pages/profile-page/lawyer-profile/notifications/notifications').then(
                (m) => m.WorkspaceNotificationsPage,
              ),
          },
        ],
      },
    ],
  },

  // Lawyers' own pages, outside the profile panel (to be filled in)
  {
    path: 'assignments',
    canMatch: [staffGuard],
    loadComponent: () =>
      import('./pages/assignments-page/assignments-layout/lawyer-layout').then((m) => m.LawyerLayout),
    children: [
      // Their services (e.g. 1% Declarations) and every assignment of theirs
      {
        path: '',
        loadComponent: () =>
          import('./pages/assignments-page/workspace-assignments-page/workspace-assignments-page').then(
            (m) => m.WorkspaceAssignmentsPage,
          ),
      },
      // A service given to the lawyer as a whole (service-based), e.g.
      // 1% Declarations: their clients as a sheet
      {
        path: 'services/:slug',
        loadComponent: () =>
          import('./pages/assignments-page/workspace-service-page/workspace-service-page').then(
            (m) => m.WorkspaceServicePage,
          ),
      },
      {
        path: ':id',
        loadComponent: () =>
          import('./pages/assignments-page/workspace-assignment-page/workspace-assignment-page').then(
            (m) => m.WorkspaceAssignmentPage,
          ),
      },
    ],
  },

  // Bio

  {
    path: 'bio',
    canActivate: [notLawyerGuard],
    loadComponent: () => import('./pages/bio-page/bio-page').then((m) => m.BioPage),
  },

  // Admin Control Panel (owner only). The admin chat is the /chat page,
  // which shows the Admin Assistant to admins.
  {
    path: 'admin',
    canMatch: [adminGuard],
    loadComponent: () =>
      import('./pages/profile-page/admin-profile/admin-profile').then((m) => m.AdminLayout),
    children: [
      // ---------- The panel: Admin Profile, Analytics, five sections ----------
      { path: '', pathMatch: 'full', redirectTo: 'analytics' },
      {
        path: 'profile',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/profile/profile').then(
            (m) => m.AdminProfilePage,
          ),
      },
      // The admin's own settings: password, and the admins (superadmin)
      {
        path: 'account',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/settings/settings').then(
            (m) => m.AdminAccountPage,
          ),
      },
      {
        path: 'analytics',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/analytics/analytics').then(
            (m) => m.AdminAnalyticsPage,
          ),
      },
      // Services: the list, the new-service form, and one service's own page
      // (its tool, details, edit)
      {
        path: 'services',
        data: { kind: 'services' },
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/services/records').then(
            (m) => m.AdminRecordsPage,
          ),
      },
      {
        path: 'services/new',
        data: { kind: 'services' },
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/services/record').then(
            (m) => m.AdminRecordPage,
          ),
      },
      {
        path: 'services/:id',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/services/service').then(
            (m) => m.AdminServicePage,
          ),
      },
      ...recordRoutes('clients'),
      // Order auctions: the live board and the rules
      {
        path: 'auctions',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/auctions/auctions').then(
            (m) => m.AdminAuctionsPage,
          ),
      },
      // Orders: the list, the new-order form, and one order's own page
      // (progress, details, folder)
      {
        path: 'orders',
        data: { kind: 'orders' },
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/orders/records').then(
            (m) => m.AdminRecordsPage,
          ),
      },
      {
        path: 'orders/new',
        data: { kind: 'orders' },
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/orders/record').then(
            (m) => m.AdminRecordPage,
          ),
      },
      {
        path: 'orders/:orderNumber',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/orders/order').then(
            (m) => m.AdminOrderPage,
          ),
      },
      // Old links to the order workspace
      { path: 'orders/:orderNumber/workspace', redirectTo: 'orders/:orderNumber' },
      ...recordRoutes('lawyers'),
      // ---------- Blog: its sidebar submenu, one folder per item ----------
      { path: 'blog', redirectTo: 'blog/posts', pathMatch: 'full' },
      // The post editor: ?post=<slug> opens a post, ?new=1 starts one
      {
        path: 'blog/write',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/blog/editor/editor').then((m) => m.AdminBlogEditorPage),
      },
      {
        path: 'blog/posts',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/blog/posts/posts').then((m) => m.AdminBlogPostsPage),
      },
      {
        path: 'blog/comments',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/blog/comments/comments').then(
            (m) => m.AdminBlogCommentsPage,
          ),
      },
      {
        path: 'blog/categories',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/blog/categories/categories').then(
            (m) => m.AdminBlogCategoriesPage,
          ),
      },
      {
        path: 'blog/tags',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/blog/tags/tags').then((m) => m.AdminBlogTagsPage),
      },
      {
        path: 'blog/writers',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/blog/writers/writers').then((m) => m.AdminBlogWritersPage),
      },
      // One writer's profile; "new" adds a writer
      {
        path: 'blog/writers/:id',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/blog/writers/writer').then((m) => m.AdminBlogWriterPage),
      },
      // Built one by one; until then each opens a placeholder
      ...['analytics'].map((section) => ({
        path: 'blog/' + section,
        data: { section },
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/blog/coming-next/coming-next').then(
            (m) => m.AdminBlogComingNextPage,
          ),
      })),
      // Old links to a post's record page
      { path: 'blog/:id', redirectTo: 'blog/posts' },

      // 1% Declarations now opens inside Services → 1% Declarations
      {
        path: 'declarations',
        loadComponent: () =>
          import('./pages/profile-page/admin-profile/services/declarations').then(
            (m) => m.AdminDeclarationsPage,
          ),
      },
    ],
  },

  // Unknown URLs
  { path: '**', redirectTo: '' },
];

// A section run by the editing engine: its list, and one record (or "new"),
// each from the section's own folder
function recordRoutes(kind: 'clients' | 'lawyers'): Routes {
  const pages = {
    clients: {
      list: () => import('./pages/profile-page/admin-profile/clients/records').then((m) => m.AdminRecordsPage),
      one: () => import('./pages/profile-page/admin-profile/clients/record').then((m) => m.AdminRecordPage),
    },
    lawyers: {
      list: () => import('./pages/profile-page/admin-profile/lawyers/records').then((m) => m.AdminRecordsPage),
      one: () => import('./pages/profile-page/admin-profile/lawyers/record').then((m) => m.AdminRecordPage),
    },
  }[kind];
  return [
    { path: kind, data: { kind }, loadComponent: pages.list },
    { path: kind + '/:id', data: { kind }, loadComponent: pages.one },
  ];
}
