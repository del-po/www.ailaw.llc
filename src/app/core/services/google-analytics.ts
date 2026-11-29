import { GA_MEASUREMENT_ID } from '../config/analytics.config';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

// Loads Google Analytics (gtag.js) once, in the browser only. Page views
// of the Angular pages are counted by GA itself (enhanced measurement:
// "page changes based on browser history events", on by default).
export function startGoogleAnalytics(): void {
  if (!GA_MEASUREMENT_ID || typeof window === 'undefined' || window.gtag) return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    // gtag.js expects the arguments object itself
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', GA_MEASUREMENT_ID);
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_MEASUREMENT_ID;
  document.head.appendChild(script);
}
