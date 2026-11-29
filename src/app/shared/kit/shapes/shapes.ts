// All shapes in one place. Coordinates are kept as drawn; viewBox is the
// tight box around each path, so a shape fills its <app-shape> edge to edge.
// open: an unclosed line, drawn without fill. join: 'round' unless set.

export interface ShapeData {
  viewBox: string;
  paths: readonly string[];
  transform?: string;
  join?: 'round' | 'miter';
  open?: boolean;
}

export const SHAPES = {
  // Square tile with top-left and bottom-right cuts (cut = 21% of the side).
  // Used by the social tiles and the cart, profile and menu buttons.
  'square-cut': {
    viewBox: '0 0 100 100',
    paths: ['M 21,0 H 100 V 79 L 79,100 H 0 V 21 Z'],
  },

  // Long bar for form fields and full-width buttons, same corners as square-cut
  // (8:1, so 360px wide is 45px tall)
  field: {
    viewBox: '0 0 320 40',
    paths: ['M 8,0 H 320 V 32 L 312,40 H 0 V 8 Z'],
  },

  // ---------- Cards and panels ----------
  'card-slant': {
    viewBox: '45 40 150 115',
    paths: ['M 45,40 H 180 L 195,55 V 155 H 60 L 45,140 Z'],
  },
  'card-corner': {
    viewBox: '54 47 116 113',
    paths: ['M 54,47 H 170 V 134 L 144,160 H 54 Z'],
  },
  // card-corner with a square on top (for a 1:1 picture): the same width and
  // the same bottom-right cut, 116 units taller
  'card-corner-tall': {
    viewBox: '54 47 116 229',
    paths: ['M 54,47 H 170 V 250 L 144,276 H 54 Z'],
  },
  'card-step': {
    viewBox: '54 47 116 118',
    paths: ['M 54,47 H 170 V 140 H 143 V 165 H 54 Z'],
  },
  octagon: {
    viewBox: '35 31 131 135',
    paths: ['M 35,46 L 50,31 H 151 L 166,46 V 151 L 151,166 H 50 L 35,151 Z'],
  },
  'panel-octagon': {
    viewBox: '10 31 238 129',
    paths: ['M 25,31 H 233 L 248,46 V 145 L 233,160 H 25 L 10,145 V 46 Z'],
  },

  // Wide panel with stepped top and bottom edges, a small notch on the right
  // side and an inset on the left (roughly 16:9)
  'panel-stepped': {
    viewBox: '8 60.5 240 135',
    paths: [
      'M 38.0 60.5 L 49.0 60.5 L 54.5 66.0 L 73.0 66.0 L 78.5 71.5 L 153.0 71.5 L 158.5 66.0 L 196.0 66.0 L 201.5 71.5 L 216.0 71.5 L 216.0 66.0 L 227.0 66.0 L 232.5 71.5 L 242.5 71.5 L 248.0 77.0 L 248.0 98.25 L 245.25 101.0 L 245.25 106.5 L 248.0 109.25 L 248.0 184.5 L 242.5 190.0 L 221.0 190.0 L 215.5 195.5 L 124.0 195.5 L 118.5 190.0 L 99.0 190.0 L 93.5 195.5 L 19.0 195.5 L 13.5 190.0 L 13.5 151.5 L 8.0 146.0 L 8.0 112.0 L 13.5 106.5 L 13.5 71.5 L 19.0 66.0 L 32.5 66.0 L 38.0 60.5 Z',
    ],
    join: 'miter',
  },

  // Tall card (about 1:2) with a cut top-left, a raised tab top-right and a
  // stepped right edge
  'card-tall-stepped': {
    viewBox: '40.7 18.5 109.1 219.5',
    paths: [
      'M 40.7 226.1 L 41.3 34.9 L 54.8 18.5 L 124.9 18.5 L 135.3 34.9 L 149.8 34.9 L 149.8 78.4 L 146.2 80.9 L 146.2 166.8 L 139.0 170.5 L 139.0 192.1 L 146.2 198.3 L 146.2 222.8 L 129.9 238.0 L 51.9 238.0 Z',
    ],
    join: 'miter',
  },

  // ---------- Bars ----------
  'bar-slant': {
    viewBox: '48 40 132 49',
    paths: ['M 48,40 H 166 L 180,54 V 89 H 62 L 48,75 Z'],
  },
  'bar-slant-notch': {
    viewBox: '48 40 145 45',
    paths: ['M 48,40 H 178 L 193,55 V 85 H 177 L 173,81 H 157 L 153,85 H 63 L 48,70 Z'],
  },
  trapezoid: {
    viewBox: '22 100 210 30',
    paths: ['M 45,100 H 209 L 232,130 H 22 Z'],
  },
  'bar-side-notch': {
    viewBox: '45 99 179 38',
    paths: ['M 45,99 H 224 V 110 H 220 V 126 H 224 V 137 H 45 V 126 H 49 V 110 H 45 Z'],
  },
  'bar-side-notch-angled': {
    viewBox: '45 99 179 38',
    paths: [
      'M 45,99 H 224 V 104 L 219,110 V 126 L 224,132 V 137 H 45 V 132 L 50,126 V 110 L 45,104 Z',
    ],
  },
  'bar-notch': {
    viewBox: '20 50 216 50',
    paths: [
      'M 20 50 L 155 50 L 161 58 L 181 58 L 187 50 L 236 50 L 236 100 L 187 100 L 181 92 L 161 92 L 155 100 L 20 100 Z',
    ],
  },

  // ---------- Tabs ----------
  tab: {
    viewBox: '44 58 168 27',
    paths: ['M44 58h168l-14 27h-44l-6-11h-40l-6 11H58z'],
  },
  'tab-2': {
    viewBox: '44 58 168 27',
    paths: ['M44 58h168l-14 27h-57l-5-11h-16l-5 11H58z'],
  },
  'tab-wide': {
    viewBox: '16 58 224 27',
    paths: ['M16 58h224l-12 27H141l-5-11h-16l-5 11H28z'],
  },
  'tab-thin': {
    viewBox: '16 64 224 18',
    paths: ['M16 64h224l-12 18H141l-5-7h-16l-5 7H28z'],
  },

  // ---------- Blocks and pillars ----------
  'block-side-notch': {
    viewBox: '60 35 88 96',
    paths: ['M 60,35 H 148 V 77 H 138 V 89 H 148 V 131 H 60 V 89 H 70 V 77 H 60 Z'],
  },
  'column-notch': {
    viewBox: '80 32 96 144',
    paths: [
      'M 88,32 H 168 V 52 L 176,60 V 84 L 168,92 V 116 L 160,124 V 140 L 168,148 V 176 H 88 V 148 L 96,140 V 124 L 88,116 V 92 L 80,84 V 60 L 88,52 Z',
    ],
  },
  pillar: {
    viewBox: '48 12 160 230',
    paths: ['M78 12h100l15 15v40l15 15v90l-15 15v40l-15 15H78l-15-15v-40l-15-15v-90l15-15v-40z'],
  },
  'pillar-2': {
    viewBox: '42 20 172 230',
    paths: [
      'M72 20h112l16 16v22l14 14v38l-14 14v22l14 14v38l-14 14v22l-16 16H72l-16-16v-22l-14-14v-38l14-14v-22l-14-14v-38l14-14v-22z',
    ],
  },
  'pillar-2-wide': {
    viewBox: '6 42 230 172',
    paths: [
      'M72 20h112l16 16v22l14 14v38l-14 14v22l14 14v38l-14 14v22l-16 16H72l-16-16v-22l-14-14v-38l14-14v-22l-14-14v-38l14-14v-22z',
    ],
    transform: 'rotate(90, 128, 128)',
  },
  'pillar-3': {
    viewBox: '42 12 172 268',
    paths: [
      'M72 12h112l16 16v28l14 14v48l-14 14v28l14 14v48l-14 14v28l-16 16H72l-16-16v-28l-14-14v-48l14-14v-28l-14-14v-48l14-14v-28z',
    ],
  },
  'pillar-4': {
    viewBox: '46 16 164 228',
    paths: [
      'M72 16h112l14 14v24l12 12v40l-12 12v24l12 12v40l-12 12v24l-14 14H72l-14-14v-24l-12-12v-40l12-12v-24l-12-12v-40l12-12v-24z',
    ],
  },
  'pillar-5': {
    viewBox: '70 40 160 278',
    paths: [
      'M100 40h100l16 16v30l14 14v50l-14 14v30l14 14v50l-14 14v30l-16 16H100l-16-16v-30l-14-14v-50l14-14v-30l-14-14v-50l14-14v-30z',
    ],
  },

  // ---------- Peaks, arrows and triangles ----------
  'peak-open': {
    viewBox: '85 75 86 60',
    paths: ['M 128,75 L 85,135 L 120,135', 'M 128,75 L 171,135 L 136,135'],
    open: true,
  },
  peak: {
    viewBox: '89.7 29.7 67.7 33.6',
    paths: ['m135.72 62.47 21.68.83-34.79-33.6L89.7 62.1l19.6-.22'],
  },
  'peak-2': {
    viewBox: '98 25 60 38',
    paths: ['M136 63h22L128 25 98 63h22v-3h16z'],
  },
  'peak-3': {
    viewBox: '92 20 72 43',
    paths: ['M141 63h23L128 20 92 63h23'],
  },
  'peak-4': {
    viewBox: '92 20 72 43',
    paths: ['M133 63h31L128 20 92 63h31'],
  },
  'peak-arrow': {
    viewBox: '24 20 86 56',
    paths: ['M 24 76 L 64 76 L 64 60 L 60 60 L 67 50 L 74 60 L 70 60 L 70 76 L 110 76 L 67 20 Z'],
    join: 'miter',
  },
  chevron: {
    viewBox: '88 48 80 160',
    paths: ['M 88,48 L 168,128 L 88,208 L 88,162 L 106,144 L 106,112 L 88,94 Z'],
  },
  triangle: {
    viewBox: '66 46.43 48 41.57',
    paths: ['M90 46.43 66 88h48z'],
  },
  'triangle-sharp': {
    viewBox: '66 46.43 48 41.57',
    paths: ['M90 46.43 66 88h48z'],
    join: 'miter',
  },
  'triangle-right': {
    viewBox: '88 48 80 160',
    paths: ['M 88,48 L 168,128 L 88,208 Z'],
    join: 'miter',
  },
} satisfies Record<string, ShapeData>;

export type ShapeName = keyof typeof SHAPES;
