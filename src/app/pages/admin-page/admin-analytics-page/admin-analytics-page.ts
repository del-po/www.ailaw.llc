import { Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import {
  AnalyticsRange,
  AnalyticsResult,
  AnalyticsTab,
  Ranked,
  Trend,
} from '../../../core/models/records';
import { AdminRecordsService } from '../../../core/services/admin-records.service';
import { AdminLineChart, LinePoint } from '../admin-line-chart/admin-line-chart';
import { AdminPieChart } from '../admin-pie-chart/admin-pie-chart';
import { AdminRankChart } from '../admin-rank-chart/admin-rank-chart';
import { adminErrorMessage } from '../admin-links';

const TABS: { key: AnalyticsTab; label: string }[] = [
  { key: 'services', label: 'Services' },
  { key: 'clients', label: 'Clients' },
  { key: 'orders', label: 'Orders' },
  { key: 'lawyers', label: 'Lawyers' },
  { key: 'blog', label: 'Blog' },
  { key: 'website', label: 'Website' },
];

const RANGES: { key: AnalyticsRange; label: string }[] = [
  { key: '30d', label: '30 days' },
  { key: '3m', label: '3 months' },
  { key: '6m', label: '6 months' },
  { key: '1y', label: '1 year' },
];

// Analytics: every figure of the panel in one place, a tab per section.
// All of it is counted by the backend from the database (analytics:get);
// figures waiting for data the site has only started collecting say so.
@Component({
  selector: 'app-admin-analytics-page',
  imports: [NgTemplateOutlet, AdminLineChart, AdminRankChart, AdminPieChart],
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

  protected readonly currency = computed(() => this.data()?.currency ?? 'GEL');
  protected readonly money = (n: number) => `${Math.round(n).toLocaleString('en-US')} ${this.currency()}`;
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
    this.load();
  }

  protected setRange(range: AnalyticsRange): void {
    this.range.set(range);
    this.load();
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

  protected top(key: string): Ranked | null {
    const value = this.data()?.[key] as Ranked | null | undefined;
    return value && typeof value === 'object' ? value : null;
  }

  // A trend's points for the line chart
  protected trend(key: string, field: string): LinePoint[] {
    const value = this.data()?.[key] as Trend | undefined;
    return (value?.points ?? []).map((p) => ({ label: p.key, value: Number(p[field]) || 0 }));
  }

  // { a: 1, b: 2 } → [{ label, value }]
  protected map(key: string): Ranked[] {
    const value = (this.data()?.[key] ?? {}) as Record<string, number>;
    return Object.entries(value).map(([label, n]) => ({ label, value: n }));
  }

  protected direction(n: number | null): string {
    return n === null || n === 0 ? '' : n > 0 ? 'up' : 'down';
  }

  protected percent(n: number | null): string {
    if (n === null) return 'No earlier data';
    return (n > 0 ? '↑ +' : n < 0 ? '↓ ' : '') + n + '%';
  }

  protected waiting(): string[] {
    return this.data()?.waiting ?? [];
  }
}
