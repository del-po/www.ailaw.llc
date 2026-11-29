import { Component, computed, input } from '@angular/core';

// Yellow, black, then greys: the panel's palette, in the order slices take it
const COLOURS = ['#FEDD00', '#2D2A27', '#9a9a96', '#cfcfcb', '#6d6a66', '#e8e2a8'];
const RADIUS = 60;
const CIRCLE = 2 * Math.PI * RADIUS;

// Shares of a whole as a ring with the total in the middle, and a legend
// with each part's count and percentage (clients by type, by gender …)
@Component({
  selector: 'app-admin-pie-chart',
  templateUrl: './admin-pie-chart.html',
  styleUrl: './admin-pie-chart.scss',
})
export class AdminPieChart {
  readonly items = input.required<{ label: string; value: number }[]>();
  // Diameter of the ring in px
  readonly size = input(150);

  protected readonly radius = RADIUS;
  protected readonly total = computed(() => this.items().reduce((n, i) => n + i.value, 0));

  // Each slice as a dash along the ring, starting where the last one ended
  protected readonly slices = computed(() => {
    const total = this.total() || 1;
    let offset = 0;
    return this.items().map((item, i) => {
      const length = (item.value / total) * CIRCLE;
      const slice = {
        ...item,
        colour: COLOURS[i % COLOURS.length],
        dash: `${length} ${CIRCLE - length}`,
        offset: -offset,
        percent: Math.round((item.value / total) * 100),
      };
      offset += length;
      return slice;
    });
  });
}
