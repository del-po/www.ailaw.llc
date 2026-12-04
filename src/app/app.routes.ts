import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth-guard';
import { adminGuard } from './core/guards/admin-guard';
import { guestGuard } from './core/guards/guest-guard';
import { authActionGuard } from './core/guards/auth-action-guard';
import { staffGuard } from './core/guards/staff-guard';
import { notLawyerGuard } from './core/guards/lawyer-guard';
import { RecordKind } from './core/models/records';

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
      import('./pages/profile-page/profile-layout/profile-layout').then((m) => m.ProfileLayout),
    children: [
      // My Profile: personal and contact details
      {
        path: '',
        loadComponent: () =>
          import('./pages/profile-page/profile-details-page/profile-details-page').then(
            (m) => m.ProfileDetailsPage,
          ),
      },
      // Orders: the list, 1% Declarations, and each order on its own page
      {
        path: 'orders',
        loadComponent: () =>
          import('./pages/profile-page/profile-orders-page/profile-orders-page').then(
            (m) => m.ProfileOrdersPage,
          ),
      },
      {
        path: 'orders/declarations',
        loadComponent: () =>
          import('./pages/profile-page/profile-declarations-page/profile-declarations-page').then(
            (m) => m.ProfileDeclarationsPage,
          ),
      },
      {
        path: 'orders/:orderId',
        loadComponent: () =>
          import('./pages/profile-page/profile-order-page/profile-order-page').then(
            (m) => m.ProfileOrderPage,
          ),
      },
      // Settings: how AI Law reaches them, deleting the account
      {
        path: 'settings',
        loadComponent: () =>
          import('./pages/profile-page/profile-settings-page/profile-settings-page').then(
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
          import('./pages/workspace-page/workspace-layout/workspace-layout').then(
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
              import('./pages/workspace-page/workspace-auctions-page/workspace-auctions-page').then(
                (m) => m.WorkspaceAuctionsPage,
              ),
          },
          {
            path: 'performance',
            loadComponent: () =>
              import('./pages/workspace-page/workspace-performance-page/workspace-performance-page').then(
                (m) => m.WorkspacePerformancePage,
              ),
          },
          {
            path: 'profile',
            loadComponent: () =>
              import('./pages/workspace-page/workspace-profile-page/workspace-profile-page').then(
                (m) => m.WorkspaceProfilePage,
              ),
          },
          {
            path: 'notifications',
            loadComponent: () =>
              import('./pages/workspace-page/workspace-notifications-page/workspace-notifications-page').then(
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
      import('./pages/lawyer-page/lawyer-layout/lawyer-layout').then((m) => m.LawyerLayout),
    children: [
      // Their services (e.g. 1% Declarations) and every assignment of theirs
      {
        path: '',
        loadComponent: () =>
          import('./pages/workspace-page/workspace-assignments-page/workspace-assignments-page').then(
            (m) => m.WorkspaceAssignmentsPage,
          ),
      },
      // A service given to the lawyer as a whole (service-based), e.g.
      // 1% Declarations: their clients as a sheet
      {
        path: 'services/:slug',
        loadComponent: () =>
          import('./pages/workspace-page/workspace-service-page/workspace-service-page').then(
            (m) => m.WorkspaceServicePage,
          ),
      },
      {
        path: ':id',
        loadComponent: () =>
          import('./pages/workspace-page/workspace-assignment-page/workspace-assignment-page').then(
            (m) => m.WorkspaceAssignmentPage,
          ),
      },
    ],
  },
  {
    path: 'auction',
    canMatch: [staffGuard],
    loadComponent: () =>
      import('./pages/lawyer-page/lawyer-auction-page/lawyer-auction-page').then(
        (m) => m.LawyerAuctionPage,
      ),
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
      import('./pages/admin-page/admin-layout/admin-layout').then((m) => m.AdminLayout),
    children: [
      // ---------- The panel: Admin Profile, Analytics, five sections ----------
      { path: '', pathMatch: 'full', redirectTo: 'analytics' },
      {
        path: 'profile',
        loadComponent: () =>
          import('./pages/admin-page/admin-profile-page/admin-profile-page').then(
            (m) => m.AdminProfilePage,
          ),
      },
      // The admin's own settings: password, and the admins (superadmin)
      {
        path: 'account',
        loadComponent: () =>
          import('./pages/admin-page/admin-account-page/admin-account-page').then(
            (m) => m.AdminAccountPage,
          ),
      },
      {
        path: 'analytics',
        loadComponent: () =>
          import('./pages/admin-page/admin-analytics-page/admin-analytics-page').then(
            (m) => m.AdminAnalyticsPage,
          ),
      },
      // Services: the list, the new-service form, and one service's own page
      // (its tool, details, edit)
      {
        path: 'services',
        data: { kind: 'services' },
        loadComponent: () =>
          import('./pages/admin-page/admin-records-page/admin-records-page').then(
            (m) => m.AdminRecordsPage,
          ),
      },
      {
        path: 'services/new',
        data: { kind: 'services' },
        loadComponent: () =>
          import('./pages/admin-page/admin-record-page/admin-record-page').then(
            (m) => m.AdminRecordPage,
          ),
      },
      {
        path: 'services/:id',
        loadComponent: () =>
          import('./pages/admin-page/admin-service-page/admin-service-page').then(
            (m) => m.AdminServicePage,
          ),
      },
      ...recordRoutes('clients'),
      // Order auctions: the live board and the rules
      {
        path: 'auctions',
        loadComponent: () =>
          import('./pages/admin-page/admin-auctions-page/admin-auctions-page').then(
            (m) => m.AdminAuctionsPage,
          ),
      },
      // Orders: the list, the new-order form, and one order's own page
      // (progress, details, folder)
      {
        path: 'orders',
        data: { kind: 'orders' },
        loadComponent: () =>
          import('./pages/admin-page/admin-records-page/admin-records-page').then(
            (m) => m.AdminRecordsPage,
          ),
      },
      {
        path: 'orders/new',
        data: { kind: 'orders' },
        loadComponent: () =>
          import('./pages/admin-page/admin-record-page/admin-record-page').then(
            (m) => m.AdminRecordPage,
          ),
      },
      {
        path: 'orders/:orderNumber',
        loadComponent: () =>
          import('./pages/admin-page/admin-order-page/admin-order-page').then(
            (m) => m.AdminOrderPage,
          ),
      },
      // Old links to the order workspace
      { path: 'orders/:orderNumber/workspace', redirectTo: 'orders/:orderNumber' },
      ...recordRoutes('lawyers'),
      // The blog's writing editor (list + Markdown editor)
      {
        path: 'blog/write',
        loadComponent: () =>
          import('./pages/admin-page/admin-blog-page/admin-blog-page').then((m) => m.AdminBlogPage),
      },
      ...recordRoutes('blog'),

      // ---------- Older pages, not in the sidebar ----------
      {
        path: 'overview',
        loadComponent: () =>
          import('./pages/admin-page/admin-dashboard-page/admin-dashboard-page').then(
            (m) => m.AdminDashboardPage,
          ),
      },
      {
        path: 'documents',
        loadComponent: () =>
          import('./pages/admin-page/admin-documents-page/admin-documents-page').then(
            (m) => m.AdminDocumentsPage,
          ),
      },
      {
        path: 'review',
        loadComponent: () =>
          import('./pages/admin-page/admin-review-page/admin-review-page').then(
            (m) => m.AdminReviewPage,
          ),
      },
      {
        path: 'logs',
        loadComponent: () =>
          import('./pages/admin-page/admin-logs-page/admin-logs-page').then((m) => m.AdminLogsPage),
      },
      // 1% Declarations now opens inside Services → 1% Declarations
      {
        path: 'declarations',
        loadComponent: () =>
          import('./pages/admin-page/admin-declarations-page/admin-declarations-page').then(
            (m) => m.AdminDeclarationsPage,
          ),
      },
      {
        path: 'ai',
        loadComponent: () =>
          import('./pages/admin-page/admin-ai-page/admin-ai-page').then((m) => m.AdminAiPage),
      },
      {
        path: 'communications',
        loadComponent: () =>
          import('./pages/admin-page/admin-communications-page/admin-communications-page').then(
            (m) => m.AdminCommunicationsPage,
          ),
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./pages/admin-page/admin-settings-page/admin-settings-page').then(
            (m) => m.AdminSettingsPage,
          ),
      },
      {
        path: 'content',
        loadComponent: () =>
          import('./pages/admin-page/admin-content-page/admin-content-page').then(
            (m) => m.AdminContentPage,
          ),
      },
    ],
  },

  // Unknown URLs
  { path: '**', redirectTo: '' },
];

// A section run by the editing engine: its list, and one record (or "new")
function recordRoutes(kind: RecordKind): Routes {
  return [
    {
      path: kind,
      data: { kind },
      loadComponent: () =>
        import('./pages/admin-page/admin-records-page/admin-records-page').then(
          (m) => m.AdminRecordsPage,
        ),
    },
    {
      path: kind + '/:id',
      data: { kind },
      loadComponent: () =>
        import('./pages/admin-page/admin-record-page/admin-record-page').then(
          (m) => m.AdminRecordPage,
        ),
    },
  ];
}
