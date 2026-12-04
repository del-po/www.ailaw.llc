import { Component, computed, input, signal } from '@angular/core';

export interface LinePoint {
  // Under the chart and in the tooltip, e.g. "2026-11-02"
  label: string;
  value: number;
}

const WIDTH = 640;
const HEIGHT = 200;
const TOP = 12;
const LEFT = 44;

// One measure over time as a line with a yellow fill under it (revenue,
// orders, views …). Hovering shows the point; a hidden table holds the same
// figures for screen readers.
@Component({
  selector: 'app-admin-line-chart',
  templateUrl: './admin-line-chart.html',
  styleUrl: './admin-line-chart.scss',
})
export class AdminLineChart {
  readonly points = input.required<LinePoint[]>();
  readonly format = input<(value: number) => string>((n) => String(n));
  // Height of the drawing in px (it stretches to the width)
  readonly height = input(200);

  protected readonly width = WIDTH;
  protected readonly viewHeight = HEIGHT;
  protected readonly left = LEFT;
  protected readonly hovered = signal<number | null>(null);

  // A round top for the scale: 0, ¼, ½, ¾ of it as grid lines
  protected readonly top = computed(() => niceTop(Math.max(0, ...this.points().map((p) => p.value))));
  protected readonly grid = computed(() =>
    [0, 0.25, 0.5, 0.75, 1].map((f) => ({ y: this.y(f * this.top()), value: Math.round(f * this.top()) })),
  );

  protected readonly dots = computed(() => {
    const list = this.points();
    const step = (WIDTH - LEFT) / Math.max(list.length - 1, 1);
    return list.map((p, i) => ({ ...p, x: LEFT + i * step, y: this.y(p.value) }));
  });

  protected readonly line = computed(() => this.dots().map((d, i) => (i ? 'L' : 'M') + d.x + ',' + d.y).join(' '));
  protected readonly area = computed(() => {
    const d = this.dots();
    return d.length ? `${this.line()} L${d[d.length - 1].x},${HEIGHT} L${d[0].x},${HEIGHT} Z` : '';
  });

  protected readonly ticks = computed(() => {
    const d = this.dots();
    if (!d.length) return [];
    const picks = [...new Set([0, Math.floor((d.length - 1) / 2), d.length - 1])];
    return picks.map((i) => ({ label: d[i].label, left: (d[i].x / WIDTH) * 100 }));
  });

  protected readonly tip = computed(() => {
    const i = this.hovered();
    const d = i == null ? null : this.dots()[i];
    return d ? { ...d, left: Math.min(88, Math.max(12, (d.x / WIDTH) * 100)) } : null;
  });

  protected hover(event: MouseEvent, box: HTMLElement): void {
    const d = this.dots();
    if (!d.length) return;
    const x = ((event.clientX - box.getBoundingClientRect().left) / box.clientWidth) * WIDTH;
    let best = 0;
    d.forEach((p, i) => {
      if (Math.abs(p.x - x) < Math.abs(d[best].x - x)) best = i;
    });
    this.hovered.set(best);
  }

  private y(value: number): number {
    return HEIGHT - ((HEIGHT - TOP) * value) / (this.top() || 1);
  }
}

// 87 → 100, 1340 → 1500: a round number at or above the largest value
function niceTop(max: number): number {
  if (max <= 0) return 4;
  const power = 10 ** Math.floor(Math.log10(max));
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  return (steps.find((s) => s * power >= max) ?? 10) * power;
}
