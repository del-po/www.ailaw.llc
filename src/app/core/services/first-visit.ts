// Where a visitor first came from, kept in their browser for Analytics:
//   blog:<slug>      their first page was a blog article
//   utm:<campaign>   a link with ?utm_source= / ?utm_campaign=
//   <site>           another site sent them (google.com, facebook.com …)
//   direct           typed the address or used a bookmark
// Saved once, on the first page of the first visit; sent with sign-up
// (Clients.source) and with orders (Orders.referral). Nothing personal.

const KEY = 'ailaw.firstVisit';

export function rememberFirstVisit(): void {
  try {
    if (localStorage.getItem(KEY)) return;
    localStorage.setItem(KEY, sourceOf(location, document.referrer));
  } catch {
    // Storage blocked (private mode): nothing is counted
  }
}

export function firstVisit(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

function sourceOf(place: Location, referrer: string): string {
  const article = place.pathname.match(/^\/blog\/([\w-]+)/);
  if (article) return 'blog:' + article[1];
  const params = new URLSearchParams(place.search);
  const campaign = params.get('utm_campaign') || params.get('utm_source');
  if (campaign) return 'utm:' + campaign.replace(/[^\w.-]/g, '').slice(0, 60);
  try {
    const host = referrer ? new URL(referrer).hostname.replace(/^www\./, '') : '';
    if (host && host !== place.hostname.replace(/^www\./, '')) return host.slice(0, 60);
  } catch {
    // An odd referrer: treated as direct
  }
  return 'direct';
}
