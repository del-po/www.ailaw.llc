import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import {
  AnalyticsRange,
  AnalyticsResult,
  AnalyticsTab,
  Ranked,
  Trend,
} from '../../../../../core/models/records';
import { AdminRecordsService } from '../../../../../core/services/admin-records.service';
import { SteppedFrame } from '../../../../../shared/kit/stepped-frame/stepped-frame';
import { Shape } from '../../../../../shared/kit/shapes/shape';
import { AdminLineChart, LinePoint } from '../admin-line-chart/admin-line-chart';
import { AdminPieChart } from '../admin-pie-chart/admin-pie-chart';
import { AdminRankChart } from '../admin-rank-chart/admin-rank-chart';
import { adminErrorMessage } from '../../admin-links';

const TABS: { key: AnalyticsTab; label: string }[] = [
  { key: 'services', label: 'Services' },
  { key: 'clients', label: 'Clients' },
  { key: 'orders', label: 'Orders' },
  { key: 'lawyers', label: 'Lawyers' },
  { key: 'blog', label: 'Blog' },
  { key: 'website', label: 'Website' },
];

const RANGES: { key: AnalyticsRange; label: string }[] = [
  { key: '30d', label: '30D' },
  { key: '3m', label: '3M' },
  { key: '6m', label: '6M' },
  { key: '1y', label: '1Y' },
];

// One figure in a tab's stats card
interface Stat {
  label: string;
  value: string;
  sub?: string;
  dir?: string;
}

// A line the chart can show: "all", or one service / lawyer / measure
interface Line {
  id: string;
  label: string;
  points: LinePoint[];
}

// A trend from the backend with its own name ({ id, label, unit, points })
type NamedTrend = Trend & { id: string; label: string };

// Pies show the largest five; the rest join "Other"
const PIE_SLICES = 5;

// Analytics: a tab per section. Each tab is one glass stats card and its
// chart (with a picker where there is more than one line to show), plus
// the pies or rankings that section needs. Every figure is counted by the
// backend (analytics:get); the Website tab reads Google Analytics.
@Component({
  selector: 'app-admin-analytics-page',
  imports: [AdminLineChart, AdminRankChart, AdminPieChart, SteppedFrame, Shape],
  templateUrl: './admin-analytics-page.html',
  styleUrl: './admin-analytics-page.scss',
})
export class AdminAnalyticsPage {
  private readonly records = inject(AdminRecordsService);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly tabs = TABS;
  protected readonly ranges = RANGES;
  protected readonly tab = signal<AnalyticsTab>('services');
  protected readonly range = signal<AnalyticsRange>('3m');
  protected readonly data = signal<AnalyticsResult | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(false);
  // The line the chart shows ('all' or an id from lines())
  protected readonly line = signal('all');

  protected readonly currency = computed(() => this.data()?.currency ?? 'GEL');
  protected readonly money = (n: number) => `${Math.round(n).toLocaleString('en-US')} ${this.currency()}`;
  protected readonly count = (n: number) => Math.round(n).toLocaleString('en-US');
  protected readonly plain = (n: number) => Math.round(n * 100) / 100 + '';

  constructor() {
    const query = inject(ActivatedRoute).snapshot.queryParamMap;
    const tab = query.get('tab') as AnalyticsTab;
    if (TABS.some((t) => t.key === tab)) this.tab.set(tab);
    const range = query.get('range') as AnalyticsRange;
    if (RANGES.some((r) => r.key === range)) this.range.set(range);
    if (this.isBrowser) this.load();
  }

  protected pick(tab: AnalyticsTab): void {
    this.tab.set(tab);
    this.line.set('all');
    this.load();
  }

  protected setRange(range: AnalyticsRange): void {
    this.range.set(range);
    this.load();
  }

  protected setLine(event: Event): void {
    this.line.set((event.target as HTMLSelectElement).value);
  }

  private async load(): Promise<void> {
    this.error.set(null);
    this.loading.set(true);
    this.router.navigate([], { queryParams: { tab: this.tab(), range: this.range() }, replaceUrl: true });
    try {
      this.data.set(await this.records.analytics(this.tab(), this.range()));
    } catch (error) {
      this.data.set(null);
      this.error.set(adminErrorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  // ---------- The stats card of each tab ----------

  protected readonly stats = computed<Stat[]>(() => {
    const d = this.data();
    if (!d) return [];
    const m = this.money;
    const best = (key: string) => this.top(key)?.label ?? '—';
    const bestSub = (key: string, fmt: (n: number) => string = m) => {
      const t = this.top(key);
      return t ? fmt(t.value) : '';
    };
    const or = (n: number | null, fmt: (n: number) => string) => (n === null ? '—' : fmt(n));
    const pct = (n: number) => n + '%';

    switch (d.tab) {
      case 'services':
        return [
          { label: 'Active services', value: or(this.n('activeServices'), this.count) },
          { label: 'Categories', value: or(this.n('categories'), this.count) },
          {
            label: 'Avg listed price',
            value: m(this.n('averagePrice') ?? 0),
            ...this.trendOf('averagePriceChange'),
          },
          { label: 'Revenue', value: m(this.n('revenue') ?? 0), ...this.trendOf('revenueChange') },
          { label: 'Highest revenue', value: best('highest'), sub: bestSub('highest') },
          { label: 'Lowest revenue', value: best('lowest'), sub: bestSub('lowest') },
        ];
      case 'clients':
        return [
          { label: 'Clients', value: or(this.n('total'), this.count), sub: `${this.n('registered') ?? 0} with a login` },
          { label: 'Paying', value: or(this.n('paying'), this.count) },
          { label: 'With open orders', value: or(this.n('withOpenOrders'), this.count) },
          { label: 'Avg spending', value: m(this.n('averageSpending') ?? 0) },
          { label: 'Top client', value: best('topClient'), sub: bestSub('topClient') },
          {
            label: 'Growth',
            value: or(this.n('growthRate'), pct),
            sub: `${this.n('newInPeriod') ?? 0} new`,
          },
        ];
      case 'orders':
        return [
          { label: 'Orders', value: or(this.n('total'), this.count), ...this.trendOf('volumeChange') },
          { label: 'Pending', value: or(this.n('pending'), this.count) },
          { label: 'In progress', value: or(this.n('inProgress'), this.count) },
          { label: 'Completed', value: or(this.n('completed'), this.count) },
          { label: 'Cancelled', value: or(this.n('cancelled'), this.count) },
          { label: 'Avg completion', value: or(this.n('averageCompletionDays'), (n) => n + ' d') },
          { label: 'On time', value: or(this.n('onTimeRate'), pct) },
          { label: 'Overdue now', value: or(this.n('overdue'), this.count) },
        ];
      case 'lawyers':
        return [
          { label: 'Lawyers', value: or(this.n('total'), this.count), sub: `${this.n('applications') ?? 0} applications` },
          { label: 'With active orders', value: or(this.n('withActiveOrders'), this.count) },
          { label: 'Revenue', value: m(this.n('revenue') ?? 0) },
          { label: 'Top revenue', value: best('topRevenue'), sub: bestSub('topRevenue') },
          { label: 'Earnings', value: m(this.n('earnings') ?? 0) },
          { label: 'Top earner', value: best('topEarner'), sub: bestSub('topEarner') },
          { label: 'Avg rating', value: or(this.n('averageRating'), (n) => n + ' / 5') },
          { label: 'Top rated', value: best('topRated'), sub: bestSub('topRated', (n) => n + ' / 5') },
        ];
      case 'blog':
        return [
          { label: 'Published', value: or(this.n('published'), this.count) },
          { label: 'Categories', value: or(this.n('categories'), this.count) },
          { label: 'Views', value: or(this.n('views'), this.count), sub: `${this.n('allTimeViews') ?? 0} all time` },
          { label: 'Most viewed', value: best('mostViewed'), sub: bestSub('mostViewed', (n) => n + ' views') },
          { label: 'Top category', value: best('topCategory') },
          { label: 'Avg views', value: or(this.n('averageViews'), this.count) },
          { label: 'Clients from blog', value: or(this.n('registrations'), this.count) },
          { label: 'Orders from blog', value: or(this.n('orders'), this.count) },
          { label: 'Conversion', value: or(this.n('conversionRate'), pct) },
        ];
      case 'website':
        if (!d['connected']) return [];
        return [
          { label: 'Visitors', value: or(this.n('visitors'), this.count), ...this.trendOf('visitorsChange') },
          { label: 'New visitors', value: or(this.n('newVisitors'), this.count) },
          { label: 'Sessions', value: or(this.n('sessions'), this.count) },
          { label: 'Page views', value: or(this.n('pageViews'), this.count), ...this.trendOf('pageViewsChange') },
          { label: 'Avg session', value: or(this.n('averageSession'), duration) },
          { label: 'Engaged', value: or(this.n('engagementRate'), pct) },
        ];
    }
  });

  // ---------- The chart of each tab ----------

  // Lines the picker offers: "All" first, then each service / lawyer, or
  // the measures of the tab (visitors, page views)
  protected readonly lines = computed<Line[]>(() => {
    const d = this.data();
    if (!d) return [];
    const named = (key: string, field: string): Line[] =>
      ((d[key] as NamedTrend[] | undefined) ?? []).map((t) => ({
        id: t.id,
        label: t.label,
        points: points(t, field),
      }));
    switch (d.tab) {
      case 'services':
        return [
          { id: 'all', label: 'All services', points: this.trend('revenueTrend', 'revenue') },
          ...named('revenueTrendByService', 'revenue'),
        ];
      case 'lawyers':
        return [
          { id: 'all', label: 'All lawyers', points: this.trend('revenueTrend', 'revenue') },
          ...named('revenueTrendByLawyer', 'revenue'),
        ];
      case 'clients':
        return [
          { id: 'all', label: 'All clients', points: this.trend('growthTrend', 'total') },
          { id: 'new', label: 'New clients', points: this.trend('growthTrend', 'new') },
        ];
      case 'orders':
        return [{ id: 'all', label: 'Orders placed', points: this.trend('trend', 'orders') }];
      case 'blog':
        return [{ id: 'all', label: 'Views', points: this.trend('trend', 'views') }];
      case 'website':
        return [
          { id: 'all', label: 'Visitors', points: this.trend('trend', 'visitors') },
          { id: 'views', label: 'Page views', points: this.trend('trend', 'views') },
        ];
    }
  });

  protected readonly shown = computed(
    () => this.lines().find((l) => l.id === this.line()) ?? this.lines()[0] ?? null,
  );

  protected readonly chartTitle = computed(() => {
    switch (this.tab()) {
      case 'services':
      case 'lawyers':
        return 'Revenue over time';
      case 'clients':
        return 'Client growth';
      case 'orders':
        return 'Orders over time';
      case 'blog':
        return 'Views over time';
      default:
        return 'Traffic over time';
    }
  });

  protected readonly chartFormat = computed(() =>
    this.tab() === 'services' || this.tab() === 'lawyers' ? this.money : this.count,
  );

  // ---------- Reading the figures ----------

  // A number, or null when the backend has none yet
  protected n(key: string): number | null {
    const value = this.data()?.[key];
    return typeof value === 'number' ? value : null;
  }

  protected list(key: string): Ranked[] {
    const value = this.data()?.[key];
    return Array.isArray(value) ? (value as Ranked[]) : [];
  }

  // The largest few, the rest summed up as "Other"
  protected pie(key: string): Ranked[] {
    const all = this.list(key);
    if (all.length <= PIE_SLICES + 1) return all;
    const rest = all.slice(PIE_SLICES).reduce((n, i) => n + i.value, 0);
    return [...all.slice(0, PIE_SLICES), { label: 'Other', value: rest }];
  }

  protected top(key: string): Ranked | null {
    const value = this.data()?.[key] as Ranked | null | undefined;
    return value && typeof value === 'object' ? value : null;
  }

  protected trend(key: string, field: string): LinePoint[] {
    return points(this.data()?.[key] as Trend | undefined, field);
  }

  // "↑ +12%" under a figure, coloured by its direction
  private trendOf(key: string): Pick<Stat, 'sub' | 'dir'> {
    const n = this.n(key);
    if (n === null) return { sub: 'no earlier data' };
    return { sub: (n > 0 ? '↑ +' : n < 0 ? '↓ ' : '') + n + '%', dir: n > 0 ? 'up' : n < 0 ? 'down' : '' };
  }

  protected waiting(): string[] {
    return this.data()?.waiting ?? [];
  }
}

function points(trend: Trend | undefined, field: string): LinePoint[] {
  return (trend?.points ?? []).map((p) => ({ label: p.key, value: Number(p[field]) || 0 }));
}

// 135 seconds → "2:15"
function duration(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
