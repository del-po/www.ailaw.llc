import {
  Component,
  DestroyRef,
  ElementRef,
  PLATFORM_ID,
  afterNextRender,
  effect,
  inject,
  input,
  numberAttribute,
  signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

// ==========================================================
// Stepped frame: the outline the site's panels sit in (header, page content,
// footer, the admin sidebar and main area), in the style of the
// panel-stepped shape. Drawn to fit any box: corners, steps and tabs keep
// their size, only the straight edges stretch.
//
// Each edge says what it does:
//   deco         outer edge: small raised steps (top/bottom) or small
//                notches (sides), for the look
//   plain        straight
//   bump         an edge that meets the next panel: two tabs stick out
//   dent         the edge on the other side: two recesses the tabs fit into
//   bump-start / bump-end / dent-start / dent-end
//                only the first (left / top) or last (right / bottom) tab
// A panel's `bump` edge and the next panel's `dent` edge interlock with an
// even gap all along, as long as the two edges are the same length and line
// up (start tabs sit a fixed distance from the left / top, end tabs from the
// right / bottom).
//
// Put it inside a parent with position: relative and isolation: isolate: it
// fills it and sits behind everything in it (z-index -1 inside that parent).
// Colours: --frame-fill, --frame-stroke, --frame-stroke-width.
// ==========================================================

export type Edge =
  | 'deco'
  | 'plain'
  | 'bump'
  | 'dent'
  | 'bump-start'
  | 'bump-end'
  | 'dent-start'
  | 'dent-end';

type Side = 'top' | 'right' | 'bottom' | 'left';

// Sizes in px at scale 1
const CUT = 16; // the corner cuts
const DEPTH = 12; // how far a tab sticks out (and a recess goes in)
const DECO = 6; // height of the decorative steps
const NOTCH = 3; // depth of the small side notches

// Where the joint tabs sit along an edge: [from, to], from the edge's start
// (start tab) or end (end tab)
const H_TAB_START: [number, number] = [56, 216];
const H_TAB_END: [number, number] = [96, 256];
const V_TAB_START: [number, number] = [96, 256];
const V_TAB_END: [number, number] = [96, 256];
const H_END_MIN = 560; // shorter edges keep only the start tab
const V_END_MIN = 640;

type Feature = { from: number; to: number; out: boolean; depth: number };

// The features of one edge along its own axis (x for top/bottom, y for sides)
function featuresOf(edge: Edge, side: Side, len: number, s: number): { base: number; list: Feature[] } {
  const horizontal = side === 'top' || side === 'bottom';
  const [kind, which] = edge.split('-') as [string, string | undefined];

  if (kind === 'plain') return { base: 0, list: [] };

  if (kind === 'deco') {
    if (horizontal) {
      // Raised steps near both ends (the far one only on long edges)
      const list: Feature[] = [{ from: 36 * s, to: 110 * s, out: true, depth: DECO * s }];
      if (len >= 400 * s) list.push({ from: len - 150 * s, to: len - 62 * s, out: true, depth: DECO * s });
      // Top: steps near the left / right; bottom: mirrored, so they read the same
      if (side === 'bottom') list.forEach((f) => ([f.from, f.to] = [len - f.to, len - f.from]));
      return { base: DECO * s, list };
    }
    // Sides: a small notch, high on the right, low on the left (the left
    // side is walked bottom → top, so "low" is near the walk's start)
    if (len < 120 * s) return { base: 0, list: [] };
    const notch = side === 'right' ? [34 * s, 52 * s] : [40 * s, 58 * s];
    return { base: 0, list: [{ from: notch[0], to: notch[1], out: false, depth: NOTCH * s }] };
  }

  // Joints: bump (out) or dent (in)
  const out = kind === 'bump';
  const [startTab, endTab, endMin] = horizontal
    ? [H_TAB_START, H_TAB_END, H_END_MIN]
    : [V_TAB_START, V_TAB_END, V_END_MIN];
  const list: Feature[] = [];
  if (which !== 'end' && len >= (startTab[1] + CUT) * s) {
    list.push({ from: startTab[0] * s, to: startTab[1] * s, out, depth: DEPTH * s });
  }
  if (which !== 'start' && (which === 'end' || len >= endMin * s)) {
    list.push({ from: len - endTab[1] * s, to: len - endTab[0] * s, out, depth: DEPTH * s });
  }
  // Bottom and left run the other way round the outline, so their "start"
  // (left / top) is at the far end of the walk: flip them into walk order
  if (side === 'bottom' || side === 'left') list.forEach((f) => ([f.from, f.to] = [len - f.to, len - f.from]));
  return { base: out ? DEPTH * s : 0, list: list.filter((f) => f.from >= CUT * s && f.to <= len - CUT * s) };
}

// The points of one edge as [along, inward], walking clockwise. The corner
// cuts start past the neighbouring edges' insets, so every cut stays at 45°.
function edgeWalk(
  f: { base: number; list: Feature[] },
  len: number,
  s: number,
  prevBase: number,
  nextBase: number,
): [number, number][] {
  const { base, list } = f;
  const pts: [number, number][] = [[CUT * s + prevBase, base]];
  for (const t of [...list].sort((a, b) => a.from - b.from)) {
    const level = t.out ? base - t.depth : base + t.depth;
    pts.push([t.from, base], [t.from + t.depth, level], [t.to - t.depth, level], [t.to, base]);
  }
  pts.push([len - CUT * s - nextBase, base]);
  return pts;
}

export function steppedPath(
  width: number,
  height: number,
  edges: Record<Side, Edge>,
  scale = 1,
  inset = 0.5,
): string {
  const w = width - inset * 2;
  const h = height - inset * 2;
  const s = scale;
  const top = featuresOf(edges.top, 'top', w, s);
  const right = featuresOf(edges.right, 'right', h, s);
  const bottom = featuresOf(edges.bottom, 'bottom', w, s);
  const left = featuresOf(edges.left, 'left', h, s);
  const out: [number, number][] = [];
  // Walk clockwise: top (left → right), right (top → bottom), bottom
  // (right → left), left (bottom → top); along = distance from that walk's start
  for (const [a, v] of edgeWalk(top, w, s, left.base, right.base)) out.push([a, v]);
  for (const [a, v] of edgeWalk(right, h, s, top.base, bottom.base)) out.push([w - v, a]);
  for (const [a, v] of edgeWalk(bottom, w, s, right.base, left.base)) out.push([w - a, h - v]);
  for (const [a, v] of edgeWalk(left, h, s, bottom.base, top.base)) out.push([v, h - a]);
  return 'M ' + out.map(([x, y]) => `${(x + inset).toFixed(1)} ${(y + inset).toFixed(1)}`).join(' L ') + ' Z';
}

@Component({
  selector: 'app-stepped-frame',
  template: `
    <svg class="frame-svg" [attr.viewBox]="box()" aria-hidden="true" focusable="false">
      <path [attr.d]="d()" stroke-linejoin="miter" />
    </svg>
  `,
  styles: `
    :host {
      position: absolute;
      inset: 0;
      z-index: -1;
      pointer-events: none;
    }
    .frame-svg {
      display: block;
      width: 100%;
      height: 100%;
      overflow: visible;
    }
    path {
      fill: var(--frame-fill, transparent);
      stroke: var(--frame-stroke, currentColor);
      stroke-width: var(--frame-stroke-width, 1px);
      vector-effect: non-scaling-stroke;
      transition:
        fill var(--ease, 0.2s),
        stroke var(--ease, 0.2s);
    }
  `,
})
export class SteppedFrame {
  readonly scale = input(1, { transform: numberAttribute });
  readonly top = input<Edge>('deco');
  readonly right = input<Edge>('deco');
  readonly bottom = input<Edge>('deco');
  readonly left = input<Edge>('deco');

  protected readonly d = signal('');
  protected readonly box = signal('0 0 1 1');
  private readonly size = signal<[number, number]>([0, 0]);

  constructor() {
    const host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const destroyRef = inject(DestroyRef);

    // Redraw whenever the size or an edge changes
    effect(() => {
      const [width, height] = this.size();
      if (!width || !height) return;
      this.box.set(`0 0 ${width} ${height}`);
      this.d.set(
        steppedPath(
          width,
          height,
          { top: this.top(), right: this.right(), bottom: this.bottom(), left: this.left() },
          this.scale(),
        ),
      );
    });

    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    afterNextRender(() => {
      const measure = () => {
        const { width, height } = host.getBoundingClientRect();
        this.size.set([Math.round(width), Math.round(height)]);
      };
      const observer = new ResizeObserver(measure);
      observer.observe(host);
      measure();
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }
}
