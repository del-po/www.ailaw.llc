import { Component, computed, input } from '@angular/core';

// A ranking as horizontal bars: the label, a bar as long as its share of
// the largest value, and the value (revenue by service, orders by lawyer …)
@Component({
  selector: 'app-admin-rank-chart',
  templateUrl: './admin-rank-chart.html',
  styleUrl: './admin-rank-chart.scss',
})
export class AdminRankChart {
  readonly items = input.required<{ label: string; value: number }[]>();
  readonly format = input<(value: number) => string>((n) => String(n));
  // Rows shown at most
  readonly limit = input(10);

  protected readonly rows = computed(() => {
    const list = this.items().slice(0, this.limit());
    const max = Math.max(0, ...list.map((i) => i.value)) || 1;
    return list.map((i, n) => ({ ...i, width: (i.value / max) * 100, first: n === 0 && i.value > 0 }));
  });
}
