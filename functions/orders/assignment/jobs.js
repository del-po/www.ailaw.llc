// ==========================================================
// Assignment: background job
//   auctionClock  every minute: decides the order auctions whose time is up
// ==========================================================

import { onSchedule } from 'firebase-functions/v2/scheduler';
import { log } from '../../shared/app.js';
import { SECRETS } from '../../doors/door.js';
import { jobEnvironment } from '../../doors/index.js';
import { refreshCompany } from '../../shared/records.js';
import { settleDue } from './auction.js';

// ---------- Order auctions ----------

// Decides every auction whose time is up (orders/assignment/auction.js). Pages showing
// auctions do the same as they read them; this covers the time nobody looks.
export const auctionClock = onSchedule(
  {
    schedule: 'every 1 minutes',
    timeZone: 'Asia/Tbilisi',
    region: 'europe-west1',
    secrets: Object.values(SECRETS),
    timeoutSeconds: 120,
  },
  async () => {
    try {
      const env = jobEnvironment();
      await refreshCompany();
      await settleDue(env);
    } catch (err) {
      await log('auctionClock', err);
    }
  },
);
