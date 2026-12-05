// ==========================================================
// AI Law — Firebase Functions
// Every function Firebase runs is listed here; the code lives with what it
// does:
//   doors/        client, lawyer, admin: the website's three ways in
//   orders/       onOrderPaid, daily; assignment/: auctionClock
//   services/declarations/   the 1% declarations jobs and Telegram bot
// ==========================================================

export { admin, client, lawyer } from './doors/index.js';
export { daily, onOrderPaid } from './orders/jobs.js';
export { auctionClock } from './orders/assignment/jobs.js';
export {
  declarationReminders,
  declarationsBot,
  declarationsMonthChanged,
} from './services/declarations/jobs.js';
