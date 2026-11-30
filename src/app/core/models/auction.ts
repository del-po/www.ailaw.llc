// Order auctions (functions/core/auction.js): lawyers bid for new orders,
// the best offer gets the order; with no bid, the fallback rule chooses.

export type AuctionStatus =
  'open' | 'closing' | 'restarting' | 'assigned' | 'unassigned' | 'error' | 'cancelled' | 'none';

export type AuctionOutcome = '' | 'bid' | 'fallback' | 'manual';

// What a bid can offer
export type BidField = 'hours' | 'price';

export interface BidValues {
  hours: number | null;
  price: number | null;
}

export type BidStatus = 'leading' | 'outbid' | 'won' | 'lost' | 'void';

// The clocks and counts every side sees. serverNow lets the countdown
// follow the server's clock, not the visitor's.
export interface AuctionTimes {
  status: AuctionStatus;
  round: number;
  openedAt: string;
  closesAt: string;
  fallbackAt: string;
  decidedAt: string;
  outcome: AuctionOutcome;
  bidCount: number;
  bidders: number;
  fields: BidField[];
  bidWindowSeconds: number;
  serverNow: string;
}

// ---------- Lawyer ----------

export interface LawyerAuction extends AuctionTimes {
  orderNumber: string;
  service: string;
  items: { name: string; quantity: number }[];
  fee: number | null;
  currency: string;
  paid: boolean;
  placedAt: string;
  limits: { minHours: number; maxHours: number; minPrice: number; maxPrice: number };
  best: BidValues | null;
  mine: (BidValues & { placedAt: string; status: BidStatus }) | null;
  leading: boolean;
  // Once decided: won | lost | closed (decided without their bid)
  result: '' | 'won' | 'lost' | 'closed';
  assignmentId: string;
}

export interface LawyerAuctions {
  open: LawyerAuction[];
  recent: LawyerAuction[];
  fields: Record<BidField, { label: string; unit: string }>;
}

// ---------- Client ----------

export interface ClientAuction extends AuctionTimes {
  bids: { lawyer: string; hours: number | null; placedAt: string; status: BidStatus }[];
  best: { lawyer: string; hours: number | null } | null;
  winner: { lawyer: string; hours: number | null; dueAt: string } | null;
}

// ---------- Admin ----------

export interface AuctionRules {
  enabled: boolean;
  startOn: 'placed' | 'paid';
  bidWindowSeconds: number;
  fallbackSeconds: number;
  criteria: { field: BidField; better: 'lower' | 'higher' }[];
  fallback: string;
  minHours: number;
  maxHours: number;
  minPrice: number;
  maxPrice: number;
  showLawyerNames: boolean;
  skipServices: string[];
}

export interface AuctionRulesView {
  rules: AuctionRules;
  choices: {
    fields: Record<BidField, { label: string; unit: string }>;
    fallbacks: Record<string, string>;
    startOn: Record<string, string>;
  };
}

export interface AdminBid extends BidValues {
  bidId: string;
  round: number;
  lawyerId: string;
  lawyerName: string;
  placedAt: string;
  status: BidStatus;
}

export interface AuctionLawyer {
  lawyerId: string;
  name: string;
}

export interface AdminAuction extends AuctionTimes {
  orderNumber: string;
  orderId: string;
  service: string;
  client: string;
  total: number;
  currency: string;
  paid: boolean;
  orderStatus: string;
  placedAt: string;
  rules: AuctionRules | null;
  error: string;
  decidedBy: string;
  best: (BidValues & { lawyerId: string; lawyerName: string }) | null;
  winner: {
    lawyerId: string;
    lawyerName: string;
    bidId: string;
    hours: number | null;
    price: number | null;
    assignmentId: string;
    dueAt: string;
  } | null;
  bids: AdminBid[];
  // Only with auction:get (one order)
  lawyers?: AuctionLawyer[];
}

export interface AuctionBoard {
  open: AdminAuction[];
  attention: AdminAuction[];
  recent: AdminAuction[];
  lawyers: AuctionLawyer[];
}

// ---------- Shared wording ----------

export const OUTCOME_LABELS: Record<AuctionOutcome, string> = {
  '': '',
  bid: 'Best bid',
  fallback: 'Automatic',
  manual: 'By admin',
};

export const AUCTION_STATUS_LABELS: Record<AuctionStatus, string> = {
  open: 'Bidding',
  closing: 'Deciding',
  restarting: 'Restarting',
  assigned: 'Assigned',
  unassigned: 'No lawyer',
  error: 'Failed',
  cancelled: 'Cancelled',
  none: 'No auction',
};

export const AUCTION_ERRORS: Record<string, string> = {
  BID_NOT_BETTER: 'Your offer must beat the best one.',
  BID_TOO_LOW: 'That is below the lowest allowed.',
  BID_TOO_HIGH: 'That is above the highest allowed.',
  INVALID_BID: 'Enter a valid number.',
  AUCTION_CLOSED: 'Bidding on this order has closed.',
  ALREADY_ASSIGNED: 'This lawyer already leads the order.',
  LAWYER_NOT_AVAILABLE: 'This lawyer can’t take orders now.',
  ORDER_CLOSED: 'The order is closed.',
  ORDER_HAS_NO_FOLDER: 'The order has no folder yet.',
  AUCTION_NOT_OPENED: 'The auction could not be started.',
  AUCTION_BUSY: 'The auction is being decided. Try again in a moment.',
  INVALID_SETTING: 'One of the values is not allowed.',
};

export function auctionError(error: unknown): string {
  const code = (error as { message?: string })?.message ?? '';
  return (
    AUCTION_ERRORS[code] ?? (code ? code.replace(/_/g, ' ').toLowerCase() : 'Something went wrong.')
  );
}

// ---------- Countdown ----------

// What the clock counts to now: the bid window once someone bid, else the
// fallback time; '' when not bidding
export function auctionTarget(a: AuctionTimes): string {
  if (a.status !== 'open') return '';
  return a.bidCount > 0 ? a.closesAt : a.fallbackAt;
}

// The difference between the server's clock and this browser's (ms)
export const clockOffset = (serverNow: string): number =>
  serverNow ? Date.parse(serverNow) - Date.now() : 0;

// "4:59", "0:07"; '' when nothing to count
export function remaining(target: string, offset: number, nowMs: number): string {
  if (!target) return '';
  const ms = Math.max(0, Date.parse(target) - (nowMs + offset));
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

// "24 h", "1.5 h"
export const hoursText = (h: number | null | undefined): string =>
  h === null || h === undefined ? '—' : `${h} h`;
