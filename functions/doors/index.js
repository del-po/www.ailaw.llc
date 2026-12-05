// ==========================================================
// The doors: the three ways into the backend
//   client   the website: chat, profile, checkout, orders, documents,
//            services and blog pages
//   lawyer   joining as a lawyer, the Workspace: assignments, case chat,
//            documents, delivery, profile, bidding for new orders
//   admin    the Admin Panel and the admin chat; every change is recorded
//            in the audit log (shared/audit.js)
// Each door lists the code it may load; switching a part off or on for a
// door is done in Firestore (Company/AI/Plugins/{id}: enabled, sides).
// Background jobs live with what they do: orders/jobs.js,
// orders/assignment/jobs.js, services/declarations/jobs.js.
// ==========================================================

import { SECRETS, botToken, door } from './door.js';
import accounts from '../accounts/clients.js';
import adminAssistant from '../chat/admin-assistant.js';
import admins from '../accounts/admins.js';
import analytics from '../admin/analytics.js';
import adminInsights from '../admin/insights.js';
import aiDesk from '../chat/ai-settings.js';
import commsDesk from '../chat/conversations.js';
import fileDesk from '../orders/file-desk.js';
import orderDesk from '../orders/order-desk.js';
import systemDesk from '../admin/system.js';
import assignments from '../orders/assignment/lawyer-assignments.js';
import auctions from '../orders/assignment/auctions.js';
import communications from '../notifications/channels.js';
import blog from '../blog/blog.js';
import catalogue from '../services/catalogue.js';
import content from '../content/content.js';
import documents from '../orders/documents.js';
import lawyerProfile from '../accounts/lawyer-profile.js';
import lawyerVerification from '../accounts/lawyer-verification.js';
import myOrders from '../orders/my-orders.js';
import notifications from '../notifications/bell.js';
import records from '../admin/records.js';
import ordering from '../checkout/checkout.js';
import declarations from '../services/declarations/declarations.js';
import taskDesk from '../orders/assignment/task-desk.js';

export const CLIENT = [
  accounts,
  catalogue,
  ordering,
  myOrders,
  documents,
  blog,
  content,
  declarations,
  notifications,
  auctions,
  communications,
];
export const LAWYER = [
  lawyerVerification,
  assignments,
  auctions,
  lawyerProfile,
  notifications,
  communications,
];
export const ADMIN = [
  accounts,
  catalogue,
  ordering,
  lawyerVerification,
  taskDesk,
  orderDesk,
  fileDesk,
  blog,
  content,
  declarations,
  adminAssistant,
  adminInsights,
  aiDesk,
  commsDesk,
  systemDesk,
  admins,
  records,
  analytics,
  notifications,
  auctions,
  communications,
];

export const client = door('client', CLIENT);
// Applications carry their documents: up to ~25 MB per request
export const lawyer = door('lawyer', LAWYER, { memory: '1GiB' });
export const admin = door('admin', ADMIN);

// Background jobs get the same secrets, without a web request
export function jobEnvironment() {
  return {
    keys: { gemini: SECRETS.gemini.value(), openai: SECRETS.openai.value() },
    secrets: { mailSecret: SECRETS.mailSecret.value(), smtpPassword: SECRETS.smtpPassword.value() },
    telegramToken: botToken(),
    origin: 'https://www.ailaw.llc',
  };
}
