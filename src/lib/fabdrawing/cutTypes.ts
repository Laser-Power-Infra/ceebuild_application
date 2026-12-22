// Cut name master (Puja 22-12-2026 "cut name masters with pictures"): one name per shape of cut, with the picture, how
// the size is written and where the cut stands on our own drawings. The pictures are drawn here from the shape (SVG
// text), so the page and any print use the same ones. a / b / c are letters, never sizes: the size of a cut comes only
// from the approved drawing of the mark.

type P3 = [number, number, number];
type P2 = [number, number];
/** A flat plate: polygon in (u, v) from an origin, with a thickness vector. */
type Plate = { o: P3; u: P3; v: P3; t: P3; poly: P2[]; cut?: boolean; /** An opening inside the plate, drawn on top. */ open?: boolean };
type Dim = { from: P2; to: P2; label: string; off: P2 };
type Flat = { title: string; keep: P2[][]; cut: P2[][]; lines?: P2[][]; dims: Dim[] };

export const CUT_GROUPS = ['End cuts', 'Notches', 'Lengthwise and edge cuts', 'Plate cuts', 'Pipe and rod cuts'] as const;
export type CutGroup = (typeof CUT_GROUPS)[number];

export interface CutType {
  key: string;
  name: string;
  group: CutGroup;
  /** Other names used for the same cut. */
  also: string | null;
  /** Plain words for the shop floor. */
  hindi: string;
  what: string;
  sections: string;
  /** How the size is written on a part drawing. */
  write: string;
  /** Kind the app stores on the mark (drawing_features). */
  appKind: 'Cut length' | 'NOTCH' | 'CHAMFER' | 'FISHTAIL' | '–';
  /** Where it stands on our drawings; null = standard shape, no use recorded yet. */
  usedOn: string | null;
  solid: Plate[];
  flat: Flat;
}

const L = 120; // stub length drawn, not a size
const A = 50;
const T = 5;
const X: P3 = [1, 0, 0];
const Y: P3 = [0, 1, 0];
const Z: P3 = [0, 0, 1];
const rect = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
/** Angle: standing leg behind (heel at the bottom), lying leg towards the viewer. */
const standing = (poly: P2[], cut = false): Plate => ({ o: [0, 0, 0], u: X, v: Y, t: [0, 0, T], poly, cut });
const lying = (poly: P2[], cut = false): Plate => ({ o: [0, 0, 0], u: X, v: Z, t: [0, T, 0], poly, cut });
/** Channel lying on its web: web W wide, flanges F high. */
const W = 75;
const F = 32;
const web = (poly: P2[], cut = false): Plate => ({ o: [0, 0, 0], u: X, v: Z, t: [0, T, 0], poly, cut });
const farFlange = (poly: P2[], cut = false): Plate => ({ o: [0, 0, 0], u: X, v: Y, t: [0, 0, T], poly, cut });
const nearFlange = (poly: P2[], cut = false): Plate => ({ o: [0, 0, W - T], u: X, v: Y, t: [0, 0, T], poly, cut });
const fullLeg = rect(0, 0, L, A);

const TAIL = (18 * Math.PI) / 180;
const SLIT = 55;
const c = Math.cos(TAIL);
const s = Math.sin(TAIL);

function rod(cone: number, r: number, tip: number): Plate[] {
  const n = 14;
  const out: Plate[] = [];
  const at = (x: number, rad: number, i: number): P3 => [x, r + rad * Math.cos((2 * Math.PI * i) / n), rad * Math.sin((2 * Math.PI * i) / n)];
  const quad = (a: P3, b: P3, d: P3): Plate => ({ o: a, u: sub(b, a), v: sub(d, a), t: [0, 0, 0], poly: rect(0, 0, 1, 1) });
  for (let i = 0; i < n; i++) {
    out.push(quad(at(cone, r, i), at(L, r, i), at(cone, r, i + 1)));
    // Cone facet: a trapezium, in the (length, width) axes of its own plane.
    const a = at(cone, r, i);
    const b = at(cone, r, i + 1);
    const p = at(0, tip, i);
    const k = tip / r;
    out.push({ o: a, u: sub(p, a), v: sub(b, a), t: [0, 0, 0], poly: [[0, 0], [1, 0], [1, k], [0, 1]] });
  }
  return out;
}
/** Pipe with its end at x = end(y above the bottom, z from the centre). */
function tube(end: (y: number, z: number) => number): Plate[] {
  const n = 48;
  const r = 22;
  const ring = Array.from({ length: n }, (_, i) => (2 * Math.PI * (i + 0.5)) / n).map((q) => [r + r * Math.cos(q), r * Math.sin(q)] as P2);
  return ring.map(([y0, z0], i) => {
    const [y1, z1] = ring[(i + 1) % n];
    return { o: [0, y0, z0], u: X, v: [0, y1 - y0, z1 - z0], t: [0, 0, 0], poly: [[end(y0, z0), 0], [L, 0], [L, 1], [end(y1, z1), 1]] };
  });
}
function sub(a: P3, b: P3): P3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

const arc = (cx: number, cy: number, r: number, from: number, to: number): P2[] =>
  Array.from({ length: 9 }, (_, i) => {
    const q = ((from + ((to - from) * i) / 8) * Math.PI) / 180;
    return [cx + r * Math.cos(q), cy + r * Math.sin(q)] as P2;
  });
const plateOf = (poly: P2[], cut = false): Plate => ({ o: [0, 0, 0], u: X, v: Z, t: [0, T, 0], poly, cut });
const PW = 80;
const roundPlate: P2[] = [...arc(20, 20, 20, 180, 270), [L, 0], [L, PW], ...arc(20, PW - 20, 20, 90, 180)];

const LIST: readonly CutType[] = [
  {
    key: 'STRAIGHT',
    group: 'End cuts',
    also: 'Square cut',
    name: 'Straight cut',
    hindi: 'Seedha cut – end 90° par',
    what: 'End cut square to the length. Nothing else is removed.',
    sections: 'All sections',
    write: 'Cut length only',
    appKind: 'Cut length',
    usedOn: 'Every mark with no end detail on its drawing',
    solid: [standing(fullLeg), lying(fullLeg)],
    flat: { title: 'View on one leg', keep: [fullLeg], cut: [], dims: [{ from: [0, 0], to: [L, 0], label: 'cut length', off: [0, -12] }] },
  },
  {
    key: 'SKEW',
    group: 'End cuts',
    also: 'Slant cut, angle cut',
    name: 'Skew cut',
    hindi: 'Tirchha cut – poora end slant mein',
    what: 'The whole end is cut on one slant, edge to edge.',
    sections: 'Flat, angle, channel, pipe',
    write: 'SKEW a (a = how far the slant runs along the length), and which edge is longer',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf([[0, 0], [L, 0], [L, A], [35, A]]), plateOf([[0, 0], [35, A], [0, A]], true)],
    flat: { title: 'View on the flat', keep: [[[0, 0], [L, 0], [L, A], [35, A]]], cut: [[[0, 0], [35, A], [0, A]]], dims: [{ from: [0, A], to: [35, A], label: 'a', off: [0, 10] }] },
  },
  {
    key: 'CORNER',
    group: 'End cuts',
    also: 'Snip, toe cut',
    name: 'Corner cut',
    hindi: 'Kona cut – ek leg ka ek kona',
    what: 'One corner of one leg is cut off at the end. The heel and the other leg stay full.',
    sections: 'Angle, flat',
    write: 'BC a x b (a along the length, b across the leg)',
    appKind: 'NOTCH',
    usedOn: 'Lanarsy PO 112 bracing angles: 2344 = BC 16x28 both ends; 2296 and 2234 = BC 14x27 one end, BC 17x33 other end',
    solid: [standing([[0, 0], [L, 0], [L, A], [18, A], [0, A - 28]]), standing([[0, A - 28], [18, A], [0, A]], true), lying(fullLeg)],
    flat: {
      title: 'View on the cut leg',
      keep: [[[0, 0], [L, 0], [L, A], [18, A], [0, A - 28]]],
      cut: [[[0, A - 28], [18, A], [0, A]]],
      dims: [{ from: [0, A], to: [18, A], label: 'a', off: [0, 10] }, { from: [0, A - 28], to: [0, A], label: 'b', off: [-10, 0] }],
    },
  },
  {
    key: 'POINT',
    group: 'End cuts',
    also: 'Double corner cut, arrow end',
    name: 'Point cut',
    hindi: 'Dono kone cut – end nok jaisa',
    what: 'Both corners of the same leg are cut off, so the end comes to a point.',
    sections: 'Angle, flat',
    write: 'Two corner cuts: a x b on the toe side + c x d on the heel side',
    appKind: 'NOTCH',
    usedOn: 'AKS PO 14(A) diagonal bracing angle, both ends (with the leg notch)',
    solid: [standing([[31, 0], [L, 0], [L, A], [25, A], [0, 28]]), standing([[0, 28], [25, A], [0, A]], true), standing([[0, 0], [31, 0], [0, 28]], true), lying(rect(40, 0, L, A))],
    flat: {
      title: 'View on the cut leg',
      keep: [[[31, 0], [L, 0], [L, A], [25, A], [0, 28]]],
      cut: [[[0, 28], [25, A], [0, A]], [[0, 0], [31, 0], [0, 28]]],
      dims: [
        { from: [0, A], to: [25, A], label: 'a', off: [0, 10] },
        { from: [0, 28], to: [0, A], label: 'b', off: [-10, 0] },
        { from: [0, 0], to: [31, 0], label: 'c', off: [0, -12] },
        { from: [0, 0], to: [0, 28], label: 'd', off: [-10, 0] },
      ],
    },
  },
  {
    key: 'LEG_NOTCH',
    group: 'Notches',
    also: 'Leg cut-back',
    name: 'Leg notch',
    hindi: 'Ek leg end se kaat kar hatana',
    what: 'One leg is removed for a short length at the end. The other (bolted) leg stays.',
    sections: 'Angle',
    write: 'LEG NOTCH a, and which leg is removed',
    appKind: 'NOTCH',
    usedOn: 'AKS PO 14(A) diagonal bracing angle: outstanding leg removed 40 at both ends',
    solid: [standing(fullLeg), lying(rect(38, 0, L, A)), lying(rect(0, T, 38, A), true)],
    flat: { title: 'View on the notched leg', keep: [rect(38, 0, L, A), rect(0, 0, 38, T)], cut: [rect(0, T, 38, A)], dims: [{ from: [0, A], to: [38, A], label: 'a', off: [0, 10] }] },
  },
  {
    key: 'FLANGE',
    group: 'Notches',
    also: 'Flange strip',
    name: 'Flange cut',
    hindi: 'Channel ka flange end se hatana',
    what: 'One flange (or both) is removed for a short length at the end. The web stays full width.',
    sections: 'Channel, joist',
    write: 'FLANGE CUT a, one flange / both flanges',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [web(rect(0, 0, L, W)), farFlange(rect(0, 0, L, F)), nearFlange(rect(40, 0, L, F)), nearFlange(rect(0, T, 40, F), true)],
    flat: { title: 'View on the cut flange', keep: [rect(40, 0, L, F), rect(0, 0, 40, T)], cut: [rect(0, T, 40, F)], dims: [{ from: [0, F], to: [40, F], label: 'a', off: [0, 10] }] },
  },
  {
    key: 'COPE',
    group: 'Notches',
    also: 'Cope, block cut',
    name: 'End notch (cope)',
    hindi: 'End par flange aur web ka chaukor tukda',
    what: 'A square piece is cut out at the end through the flange and part of the web, so the member fits into another one.',
    sections: 'Channel, joist',
    write: 'COPE a x b (a along the length, b down the web)',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [web([[0, 0], [L, 0], [L, W], [38, W], [38, 45], [0, 45]]), web(rect(0, 45, 38, W), true), farFlange(rect(0, 0, L, F)), nearFlange(rect(38, 0, L, F)), nearFlange(rect(0, 0, 38, F), true)],
    flat: {
      title: 'View on the web',
      keep: [[[0, 0], [L, 0], [L, W], [38, W], [38, 45], [0, 45]]],
      cut: [rect(0, 45, 38, W)],
      lines: [[[0, T], [L, T]], [[38, W - T], [L, W - T]]],
      dims: [{ from: [0, W], to: [38, W], label: 'a', off: [0, 10] }, { from: [0, 45], to: [0, W], label: 'b', off: [-10, 0] }],
    },
  },
  {
    key: 'V_NOTCH',
    group: 'Notches',
    also: 'V cut, bend notch',
    name: 'V-notch',
    hindi: 'V cut – mod (bend) karne ke liye',
    what: 'A V is cut through one flange and the web up to the other flange. The member is then bent there, the V closes and is welded.',
    sections: 'Channel, angle',
    write: 'V a x b at x (a = opening, b = depth, x = centre from end A)',
    appKind: 'NOTCH',
    usedOn: 'Lanarsy PO 112 V-cross arm ISMC 75x40 x 1476: 4 nos V 63x68 (size calculated by us, not printed on the approved drawing)',
    solid: [
      web([[0, 0], [L, 0], [L, W], [88, W], [60, T], [32, W], [0, W]]),
      web([[60, T], [88, W], [32, W]], true),
      farFlange(rect(0, 0, L, F)),
      nearFlange(rect(0, 0, 32, F)),
      nearFlange(rect(88, 0, L, F)),
      nearFlange(rect(32, 0, 88, F), true),
    ],
    flat: {
      title: 'View on the web',
      keep: [[[0, 0], [L, 0], [L, W], [88, W], [60, T], [32, W], [0, W]]],
      cut: [[[60, T], [88, W], [32, W]]],
      lines: [[[0, T], [L, T]]],
      dims: [
        { from: [32, W], to: [88, W], label: 'a', off: [0, 10] },
        { from: [L, T], to: [L, W], label: 'b', off: [10, 0] },
        { from: [0, 0], to: [60, 0], label: 'x', off: [0, -12] },
      ],
    },
  },
  {
    key: 'C_CUT',
    group: 'Notches',
    also: 'Square notch, middle notch',
    name: 'C-cut',
    hindi: 'C cut – beech mein kinare se khula cut',
    what: 'An open square cut in the edge, away from the ends, so another member can sit in it.',
    sections: 'Angle, flat, channel',
    write: 'C a x b at x (a along the length, b deep, x = centre from end A)',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [standing([[0, 0], [L, 0], [L, A], [80, A], [80, 24], [40, 24], [40, A], [0, A]]), standing(rect(40, 24, 80, A), true), lying(fullLeg)],
    flat: {
      title: 'View on the cut leg',
      keep: [[[0, 0], [L, 0], [L, A], [80, A], [80, 24], [40, 24], [40, A], [0, A]]],
      cut: [rect(40, 24, 80, A)],
      dims: [
        { from: [40, A], to: [80, A], label: 'a', off: [0, 10] },
        { from: [L, 24], to: [L, A], label: 'b', off: [10, 0] },
        { from: [0, 0], to: [60, 0], label: 'x', off: [0, -12] },
      ],
    },
  },
  {
    key: 'FISHTAIL',
    group: 'End cuts',
    also: 'Split end',
    name: 'Fish-tail',
    hindi: 'Machhli ki poonchh – heel par cheer kar dono leg bahar',
    what: 'The end is slit along the heel and the two legs are bent outward, to hold in concrete.',
    sections: 'Angle',
    write: 'FISH-TAIL a, each leg bent c° outward (a = slit length)',
    appKind: 'FISHTAIL',
    usedOn: 'Assam DTR fencing posts (WO-29, WO-9), end A',
    solid: [
      standing(rect(SLIT, 0, L, A)),
      lying(rect(SLIT, 0, L, A)),
      { o: [SLIT, 0, 0], u: [-c, 0, -s], v: Y, t: [0, 0, T], poly: rect(0, 0, SLIT, A) },
      { o: [SLIT, 0, 0], u: [-c, -s, 0], v: Z, t: [0, T, 0], poly: rect(0, 0, SLIT, A) },
    ],
    flat: {
      title: 'View from the side',
      keep: [rect(SLIT, 0, L, A), [[SLIT, 0], [SLIT, T], [SLIT - SLIT * c, T - SLIT * s], [SLIT - SLIT * c, -SLIT * s]], rect(0, 7, SLIT, A)],
      cut: [],
      dims: [{ from: [0, A], to: [SLIT, A], label: 'a', off: [0, 10] }],
    },
  },
  {
    key: 'TAPER',
    group: 'Lengthwise and edge cuts',
    also: 'Taper cutting',
    name: 'Taper cut',
    hindi: 'Taper – chaudai dheere dheere kam',
    what: 'The width reduces evenly along the length, from b at one end to c at the other.',
    sections: 'Flat, plate, channel',
    write: 'TAPER b to c over a',
    appKind: 'CHAMFER',
    usedOn: 'V-cross arm 352DM (taper cutting line in the fabrication rate chart)',
    solid: [plateOf([[0, 22], [L, 0], [L, PW], [0, PW - 22]]), plateOf([[0, 0], [L, 0], [0, 22]], true), plateOf([[0, PW], [0, PW - 22], [L, PW]], true)],
    flat: {
      title: 'View on the plate',
      keep: [[[0, 22], [L, 0], [L, PW], [0, PW - 22]]],
      cut: [[[0, 0], [L, 0], [0, 22]], [[0, PW], [0, PW - 22], [L, PW]]],
      dims: [
        { from: [0, 0], to: [L, 0], label: 'a', off: [0, -12] },
        { from: [L, 0], to: [L, PW], label: 'b', off: [10, 0] },
        { from: [0, 22], to: [0, PW - 22], label: 'c', off: [-10, 0] },
      ],
    },
  },
  {
    key: 'PLATE_CORNER',
    group: 'Plate cuts',
    also: 'Corner snip, corner chamfer',
    name: 'Plate corner cut',
    hindi: 'Plate ke kone cut',
    what: 'One or more corners of a plate are cut off straight.',
    sections: 'Plate (gusset, cleat, base plate)',
    write: 'CORNER a x b, nos of corners',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf([[24, 0], [L, 0], [L, PW], [24, PW], [0, PW - 24], [0, 24]]), plateOf([[0, 0], [24, 0], [0, 24]], true), plateOf([[0, PW], [0, PW - 24], [24, PW]], true)],
    flat: {
      title: 'View on the plate',
      keep: [[[24, 0], [L, 0], [L, PW], [24, PW], [0, PW - 24], [0, 24]]],
      cut: [[[0, 0], [24, 0], [0, 24]], [[0, PW], [0, PW - 24], [24, PW]]],
      dims: [{ from: [0, PW], to: [24, PW], label: 'a', off: [0, 10] }, { from: [0, PW - 24], to: [0, PW], label: 'b', off: [-10, 0] }],
    },
  },
  {
    key: 'ROUND',
    group: 'Plate cuts',
    also: 'Radius cut',
    name: 'Round corner cut',
    hindi: 'Gol kona',
    what: 'The corners are cut to a radius instead of a straight line.',
    sections: 'Plate, flat',
    write: 'R a, nos of corners',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf(roundPlate), plateOf([[0, 0], ...[...arc(20, 20, 20, 180, 270)].reverse()], true), plateOf([[0, PW], ...arc(20, PW - 20, 20, 90, 180)], true)],
    flat: {
      title: 'View on the plate',
      keep: [roundPlate],
      cut: [[[0, 0], ...[...arc(20, 20, 20, 180, 270)].reverse()], [[0, PW], ...arc(20, PW - 20, 20, 90, 180)]],
      dims: [{ from: [0, PW], to: [20, PW], label: 'R a', off: [0, 10] }],
    },
  },
  {
    key: 'ROD_POINT',
    group: 'Pipe and rod cuts',
    also: 'Pointing',
    name: 'Rod point',
    hindi: 'Rod ki nok',
    what: 'The end of a round rod is forged or ground to a cone, so it drives into the ground.',
    sections: 'Round rod',
    write: 'POINT a long, tip Ø b',
    appKind: '–',
    usedOn: 'AKS PO 14(A) earthing rod: point 50 long, tip Ø6',
    solid: rod(48, 11, 3),
    flat: {
      title: 'View from the side',
      keep: [[[0, 8], [48, 0], [L, 0], [L, 22], [48, 22], [0, 14]]],
      cut: [[[0, 0], [48, 0], [0, 8]], [[0, 22], [0, 14], [48, 22]]],
      lines: [[[48, 0], [48, 22]]],
      dims: [{ from: [0, 22], to: [48, 22], label: 'a', off: [0, 10] }, { from: [0, 8], to: [0, 14], label: 'Ø b', off: [-10, 0] }],
    },
  },
  {
    key: 'MITRE',
    group: 'End cuts',
    also: '45 degree cut, frame corner cut',
    name: 'Mitre cut',
    hindi: 'Frame ke kone ka 45° cut',
    what: 'The end is cut at half the corner angle so two pieces meet in a clean frame corner. On an angle, only the leg in the frame plane is slanted.',
    sections: 'Angle, flat, channel',
    write: 'MITRE c° (c = cut angle, 45° for a square frame)',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [standing(fullLeg), lying([[0, 0], [L, 0], [L, A], [A, A]]), lying([[0, 0], [A, A], [0, A]], true)],
    flat: { title: 'View on the frame leg', keep: [[[0, 0], [L, 0], [L, A], [A, A]]], cut: [[[0, 0], [A, A], [0, A]]], dims: [{ from: [0, A], to: [A, A], label: 'c° over the leg', off: [0, 10] }] },
  },
  {
    key: 'BOTH_CORNERS',
    group: 'End cuts',
    also: 'Both toes cut',
    name: 'Both-leg corner cut',
    hindi: 'Dono leg ke kone cut',
    what: 'The toe corner of each leg is cut off at the end. The heel stays full.',
    sections: 'Angle',
    write: 'a x b on leg A + a x b on leg B',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [standing([[0, 0], [L, 0], [L, A], [22, A], [0, 25]]), standing([[0, 25], [22, A], [0, A]], true), lying([[0, 0], [L, 0], [L, A], [22, A], [0, 25]]), lying([[0, 25], [22, A], [0, A]], true)],
    flat: { title: 'View on each leg', keep: [[[0, 0], [L, 0], [L, A], [22, A], [0, 25]]], cut: [[[0, 25], [22, A], [0, A]]], dims: [{ from: [0, A], to: [22, A], label: 'a', off: [0, 10] }, { from: [0, 25], to: [0, A], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'HEEL',
    group: 'End cuts',
    also: 'Back cut',
    name: 'Heel cut',
    hindi: 'Angle ki heel (peeth) ka kona cut',
    what: 'The heel corner is cut off at the end through both legs, so the angle clears the root of another angle.',
    sections: 'Angle',
    write: 'HEEL a x b (a along the length, b up the leg)',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [standing([[26, 0], [L, 0], [L, A], [0, A], [0, 24]]), standing([[0, 0], [26, 0], [0, 24]], true), lying([[26, 0], [L, 0], [L, A], [0, A], [0, 24]]), lying([[0, 0], [26, 0], [0, 24]], true)],
    flat: { title: 'View on one leg', keep: [[[26, 0], [L, 0], [L, A], [0, A], [0, 24]]], cut: [[[0, 0], [26, 0], [0, 24]]], dims: [{ from: [0, 0], to: [26, 0], label: 'a', off: [0, -12] }, { from: [0, 0], to: [0, 24], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'WEB_CUT',
    group: 'Notches',
    also: 'Web cut-back',
    name: 'Web cut',
    hindi: 'End se web hatana, flange rakhna',
    what: 'The web is removed for a short length at the end. Both flanges stay and stand out like a fork.',
    sections: 'Channel, joist',
    write: 'WEB CUT a',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [web(rect(38, 0, L, W)), web(rect(0, T, 38, W - T), true), farFlange(rect(0, 0, L, F)), nearFlange(rect(0, 0, L, F))],
    flat: { title: 'View on the web', keep: [rect(38, 0, L, W), rect(0, 0, 38, T), rect(0, W - T, 38, W)], cut: [rect(0, T, 38, W - T)], dims: [{ from: [0, W], to: [38, W], label: 'a', off: [0, 10] }] },
  },
  {
    key: 'DOUBLE_COPE',
    group: 'Notches',
    also: 'Double-side cope',
    name: 'Double cope',
    hindi: 'End par upar-neeche dono taraf chaukor cut',
    what: 'Both flanges and a strip of web beside each are removed at the end. A tongue of web stays in the middle.',
    sections: 'Channel, joist',
    write: 'DOUBLE COPE a x b (each side)',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [web([[0, 20], [38, 20], [38, 0], [L, 0], [L, W], [38, W], [38, W - 20], [0, W - 20]]), web(rect(0, 0, 38, 20), true), web(rect(0, W - 20, 38, W), true), farFlange(rect(38, 0, L, F)), nearFlange(rect(38, 0, L, F))],
    flat: { title: 'View on the web', keep: [[[0, 20], [38, 20], [38, 0], [L, 0], [L, W], [38, W], [38, W - 20], [0, W - 20]]], cut: [rect(0, 0, 38, 20), rect(0, W - 20, 38, W)], lines: [[[38, T], [L, T]], [[38, W - T], [L, W - T]]], dims: [{ from: [0, W], to: [38, W], label: 'a', off: [0, 10] }, { from: [0, W - 20], to: [0, W], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'STEP',
    group: 'Notches',
    also: 'Single-side notch',
    name: 'Step cut',
    hindi: 'End par ek taraf se chaudai kam',
    what: 'A square piece is removed from one side at the end, leaving a step.',
    sections: 'Flat, plate',
    write: 'STEP a x b (a along the length, b across the width)',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf([[0, 0], [L, 0], [L, A], [40, A], [40, 26], [0, 26]]), plateOf(rect(0, 26, 40, A), true)],
    flat: { title: 'View on the flat', keep: [[[0, 0], [L, 0], [L, A], [40, A], [40, 26], [0, 26]]], cut: [rect(0, 26, 40, A)], dims: [{ from: [0, A], to: [40, A], label: 'a', off: [0, 10] }, { from: [0, 26], to: [0, A], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'TONGUE',
    group: 'Notches',
    also: 'Tab cut',
    name: 'Tongue cut',
    hindi: 'Dono taraf se kaat kar beech ki jeebh',
    what: 'Both sides are cut back at the end, leaving a tongue in the middle that fits a slot.',
    sections: 'Flat, plate',
    write: 'TONGUE a long x b wide',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf([[0, 16], [38, 16], [38, 0], [L, 0], [L, A], [38, A], [38, 34], [0, 34]]), plateOf(rect(0, 0, 38, 16), true), plateOf(rect(0, 34, 38, A), true)],
    flat: { title: 'View on the flat', keep: [[[0, 16], [38, 16], [38, 0], [L, 0], [L, A], [38, A], [38, 34], [0, 34]]], cut: [rect(0, 0, 38, 16), rect(0, 34, 38, A)], dims: [{ from: [0, A], to: [38, A], label: 'a', off: [0, 10] }, { from: [0, 16], to: [0, 34], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'U_NOTCH',
    group: 'Notches',
    also: 'Round-bottom notch',
    name: 'U-notch',
    hindi: 'U cut – kinare se khula, andar gol',
    what: 'A cut open at the edge with a round bottom, for a rod or bolt to sit in.',
    sections: 'Flat, plate, angle',
    write: 'U a wide x b deep at x',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf([[0, 0], [L, 0], [L, A], [76, A], ...arc(60, 32, 16, 360, 180), [44, A], [0, A]]), plateOf([[76, A], ...arc(60, 32, 16, 360, 180), [44, A]], true)],
    flat: { title: 'View on the flat', keep: [[[0, 0], [L, 0], [L, A], [76, A], ...arc(60, 32, 16, 360, 180), [44, A], [0, A]]], cut: [[[76, A], ...arc(60, 32, 16, 360, 180), [44, A]]], dims: [{ from: [44, A], to: [76, A], label: 'a', off: [0, 10] }, { from: [L, 16], to: [L, A], label: 'b', off: [10, 0] }, { from: [0, 0], to: [60, 0], label: 'x', off: [0, -12] }] },
  },
  {
    key: 'END_SLOT',
    group: 'Notches',
    also: 'Fork cut, open slot, slit',
    name: 'End slot',
    hindi: 'End se khula seedha slot',
    what: 'A slot open at the end of the piece, so a plate or bolt slides in.',
    sections: 'Flat, plate',
    write: 'END SLOT a deep x b wide',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf([[0, 0], [L, 0], [L, A], [0, A], [0, 32], [48, 32], [48, 18], [0, 18]]), plateOf(rect(0, 18, 48, 32), true)],
    flat: { title: 'View on the flat', keep: [[[0, 0], [L, 0], [L, A], [0, A], [0, 32], [48, 32], [48, 18], [0, 18]]], cut: [rect(0, 18, 48, 32)], dims: [{ from: [0, A], to: [48, A], label: 'a', off: [0, 10] }, { from: [0, 18], to: [0, 32], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'BEVEL',
    group: 'Lengthwise and edge cuts',
    also: 'Weld preparation, edge chamfer',
    name: 'Bevel cut',
    hindi: 'Welding ke liye kinare ki dhalaan',
    what: 'The edge is sloped through the thickness, for a butt weld.',
    sections: 'Plate, flat, pipe end',
    write: 'BEVEL c°, root face b',
    appKind: 'CHAMFER',
    usedOn: null,
    solid: [{ o: [0, 0, 0], u: X, v: Y, t: [0, 0, 60], poly: [[0, 0], [L, 0], [L, 28], [22, 28], [0, 8]] }, { o: [0, 0, 0], u: X, v: Y, t: [0, 0, 60], poly: [[0, 8], [22, 28], [0, 28]], cut: true }],
    flat: { title: 'View on the thickness', keep: [[[0, 0], [L, 0], [L, 28], [22, 28], [0, 8]]], cut: [[[0, 8], [22, 28], [0, 28]]], dims: [{ from: [0, 28], to: [22, 28], label: 'c°', off: [0, 10] }, { from: [0, 0], to: [0, 8], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'DOUBLE_BEVEL',
    group: 'Lengthwise and edge cuts',
    also: 'K / X weld preparation',
    name: 'Double bevel cut',
    hindi: 'Kinare ki dono taraf dhalaan',
    what: 'The edge is sloped from both faces, for welding thick plate from both sides.',
    sections: 'Plate',
    write: 'DOUBLE BEVEL c°, root face b',
    appKind: 'CHAMFER',
    usedOn: null,
    solid: [{ o: [0, 0, 0], u: X, v: Y, t: [0, 0, 60], poly: [[18, 0], [L, 0], [L, 32], [18, 32], [0, 19], [0, 13]] }, { o: [0, 0, 0], u: X, v: Y, t: [0, 0, 60], poly: [[0, 19], [18, 32], [0, 32]], cut: true }, { o: [0, 0, 0], u: X, v: Y, t: [0, 0, 60], poly: [[0, 0], [18, 0], [0, 13]], cut: true }],
    flat: { title: 'View on the thickness', keep: [[[18, 0], [L, 0], [L, 32], [18, 32], [0, 19], [0, 13]]], cut: [[[0, 19], [18, 32], [0, 32]], [[0, 0], [18, 0], [0, 13]]], dims: [{ from: [0, 32], to: [18, 32], label: 'c°', off: [0, 10] }, { from: [0, 13], to: [0, 19], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'RIP',
    group: 'Lengthwise and edge cuts',
    also: 'Slitting, strip cut',
    name: 'Rip cut',
    hindi: 'Lambai mein cheer kar chaudai kam',
    what: 'A flat or plate is cut along its full length to a smaller width.',
    sections: 'Flat, plate',
    write: 'RIP to width b',
    appKind: '–',
    usedOn: null,
    solid: [plateOf(rect(0, 0, L, 34)), plateOf(rect(0, 34, L, 62), true)],
    flat: { title: 'View on the flat', keep: [rect(0, 0, L, 34)], cut: [rect(0, 34, L, 62)], dims: [{ from: [0, 0], to: [0, 34], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'SPLIT',
    group: 'Lengthwise and edge cuts',
    also: 'Web split',
    name: 'Split cut',
    hindi: 'Channel / joist ko lambai mein do hisse',
    what: 'The web is cut along the full length. A channel gives two angle shapes, a joist gives two tees.',
    sections: 'Channel, joist',
    write: 'SPLIT at b from the back of the flange',
    appKind: '–',
    usedOn: null,
    solid: [web(rect(0, 0, L, 38)), farFlange(rect(0, 0, L, F)), web(rect(0, 38, L, W), true), nearFlange(rect(0, 0, L, F), true)],
    flat: { title: 'View on the web', keep: [rect(0, 0, L, 38)], cut: [rect(0, 38, L, W)], lines: [[[0, T], [L, T]]], dims: [{ from: [0, 0], to: [0, 38], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'TRIANGLE',
    group: 'Plate cuts',
    also: 'Gusset cut, stiffener cut',
    name: 'Triangle cut',
    hindi: 'Tikona plate',
    what: 'A rectangle is cut corner to corner to make triangular gussets or stiffeners.',
    sections: 'Plate',
    write: 'TRIANGLE a x b',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf([[0, 0], [L, 0], [L, PW]]), plateOf([[0, 0], [L, PW], [0, PW]], true)],
    flat: { title: 'View on the plate', keep: [[[0, 0], [L, 0], [L, PW]]], cut: [[[0, 0], [L, PW], [0, PW]]], dims: [{ from: [0, 0], to: [L, 0], label: 'a', off: [0, -12] }, { from: [L, 0], to: [L, PW], label: 'b', off: [10, 0] }] },
  },
  {
    key: 'ARC',
    group: 'Plate cuts',
    also: 'Curved cut, pole seat',
    name: 'Arc cut',
    hindi: 'Gol pole / pipe par baithne wala cut',
    what: 'The end or edge is cut to a hollow curve so the plate sits against a round pole or pipe.',
    sections: 'Plate, flat',
    write: 'ARC a wide, R b (R to suit the pole or pipe)',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf([[0, 0], [L, 0], [L, PW], [0, PW], ...arc(-14, PW / 2, 42.4, 70.7, -70.7)]), plateOf([[0, PW], ...arc(-14, PW / 2, 42.4, 70.7, -70.7), [0, 0]], true)],
    flat: { title: 'View on the plate', keep: [[[0, 0], [L, 0], [L, PW], [0, PW], ...arc(-14, PW / 2, 42.4, 70.7, -70.7)]], cut: [[[0, PW], ...arc(-14, PW / 2, 42.4, 70.7, -70.7), [0, 0]]], dims: [{ from: [0, 0], to: [0, PW], label: 'a', off: [-10, 0] }] },
  },
  {
    key: 'CIRCLE',
    group: 'Plate cuts',
    also: 'Round plate, disc',
    name: 'Circle cut',
    hindi: 'Poori gol plate',
    what: 'The plate is cut to a full circle.',
    sections: 'Plate',
    write: 'CIRCLE Ø a',
    appKind: '–',
    usedOn: null,
    solid: [plateOf([...arc(45, 45, 45, 0, 180), ...arc(45, 45, 45, 180, 360)])],
    flat: { title: 'View on the plate', keep: [[...arc(45, 45, 45, 0, 180), ...arc(45, 45, 45, 180, 360)]], cut: [[[0, 0], [45, 0], ...arc(45, 45, 45, 270, 180)], [[0, 90], [0, 45], ...arc(45, 45, 45, 180, 90)], [[90, 90], [45, 90], ...arc(45, 45, 45, 90, 0)], [[90, 0], [90, 45], ...arc(45, 45, 45, 360, 270)]], dims: [{ from: [0, 90], to: [90, 90], label: 'Ø a', off: [0, 10] }] },
  },
  {
    key: 'WINDOW',
    group: 'Plate cuts',
    also: 'Inside cut, cut-out',
    name: 'Window cut',
    hindi: 'Plate ke andar khidki',
    what: 'An opening cut inside the plate, closed on all sides. A punched hole or slot is not a cut and stays under holes.',
    sections: 'Plate, web of channel',
    write: 'WINDOW a x b, with position',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf(rect(0, 0, L, PW)), { ...plateOf(rect(35, 22, 85, 58), true), open: true }],
    flat: { title: 'View on the plate', keep: [rect(0, 0, L, PW)], cut: [rect(35, 22, 85, 58)], dims: [{ from: [35, 58], to: [85, 58], label: 'a', off: [0, 10] }, { from: [85, 22], to: [85, 58], label: 'b', off: [10, 0] }] },
  },
  {
    key: 'SCALLOP',
    group: 'Plate cuts',
    also: 'Rat hole, weld clearance cut',
    name: 'Scallop cut',
    hindi: 'Weld ke liye andar ki taraf gol kona',
    what: 'A corner is cut to a hollow quarter circle so a weld can pass behind the plate.',
    sections: 'Stiffener plate, web',
    write: 'SCALLOP R a',
    appKind: 'NOTCH',
    usedOn: null,
    solid: [plateOf([[28, 0], [L, 0], [L, PW], [0, PW], ...arc(0, 0, 28, 90, 0)]), plateOf([[0, 0], [28, 0], ...arc(0, 0, 28, 0, 90)], true)],
    flat: { title: 'View on the plate', keep: [[[28, 0], [L, 0], [L, PW], [0, PW], ...arc(0, 0, 28, 90, 0)]], cut: [[[0, 0], [28, 0], ...arc(0, 0, 28, 0, 90)]], dims: [{ from: [0, 0], to: [28, 0], label: 'R a', off: [0, -12] }] },
  },
  {
    key: 'PIPE_SLANT',
    group: 'Pipe and rod cuts',
    also: 'Pipe mitre',
    name: 'Pipe slant cut',
    hindi: 'Pipe ka tirchha cut',
    what: 'The pipe end is cut on one flat slant.',
    sections: 'Pipe',
    write: 'SLANT a over the pipe Ø, or c°',
    appKind: 'NOTCH',
    usedOn: null,
    solid: tube((y) => y * 0.9),
    flat: { title: 'View from the side', keep: [[[0, 0], [L, 0], [L, 44], [40, 44]]], cut: [[[0, 0], [40, 44], [0, 44]]], dims: [{ from: [0, 44], to: [40, 44], label: 'a', off: [0, 10] }] },
  },
  {
    key: 'SADDLE',
    group: 'Pipe and rod cuts',
    also: 'Fish-mouth, pipe profile cut',
    name: 'Saddle cut',
    hindi: 'Pipe ka gol muh – doosre pipe par baithne wala',
    what: 'The pipe end is cut to a hollow curve so it sits on another round pipe.',
    sections: 'Pipe',
    write: 'SADDLE to suit pipe Ø a',
    appKind: 'NOTCH',
    usedOn: null,
    solid: tube((_y, z) => Math.sqrt(Math.max(0, 22 * 22 - z * z))),
    flat: { title: 'View from the top', keep: [[[L, 0], [L, 44], ...arc(0, 22, 22, 90, -90)]], cut: [[[0, 44], ...arc(0, 22, 22, 90, -90)]], dims: [{ from: [0, 0], to: [0, 44], label: 'Ø a', off: [-10, 0] }] },
  },
  {
    key: 'PIPE_SLOT',
    group: 'Pipe and rod cuts',
    also: 'Slotted pipe end',
    name: 'Pipe slot cut',
    hindi: 'Pipe ke end mein plate ke liye cheer',
    what: 'Two opposite slots are cut in the pipe end so a gusset plate slides in.',
    sections: 'Pipe',
    write: 'PIPE SLOT a deep x b wide',
    appKind: 'NOTCH',
    usedOn: null,
    solid: tube((_y, z) => (Math.abs(z) < 6 ? 46 : 0)),
    flat: { title: 'View from the top', keep: [[[0, 0], [L, 0], [L, 44], [0, 44], [0, 28], [46, 28], [46, 16], [0, 16]]], cut: [rect(0, 16, 46, 28)], dims: [{ from: [0, 44], to: [46, 44], label: 'a', off: [0, 10] }, { from: [0, 16], to: [0, 28], label: 'b', off: [-10, 0] }] },
  },
  {
    key: 'ROD_CHAMFER',
    group: 'Pipe and rod cuts',
    also: 'End chamfer',
    name: 'Rod chamfer',
    hindi: 'Rod ke end ka kinara halka dhalaan',
    what: 'The sharp edge at the rod end is sloped, so a nut starts easily on the thread.',
    sections: 'Round rod, bolt',
    write: 'CHAMFER a x c°',
    appKind: 'CHAMFER',
    usedOn: null,
    solid: rod(10, 16, 9),
    flat: { title: 'View from the side', keep: [[[0, 7], [10, 0], [L, 0], [L, 32], [10, 32], [0, 25]]], cut: [[[0, 0], [10, 0], [0, 7]], [[0, 32], [0, 25], [10, 32]]], lines: [[[10, 0], [10, 32]]], dims: [{ from: [0, 32], to: [10, 32], label: 'a', off: [0, 10] }] },
  },
];

/** The master, group by group. */
export const CUT_TYPES: readonly CutType[] = CUT_GROUPS.flatMap((g) => LIST.filter((t) => t.group === g));

/* ---------- picture ---------- */

const YAW = (32 * Math.PI) / 180;
const PITCH = (33 * Math.PI) / 180;
const add = (a: P3, b: P3, k = 1): P3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Screen x, screen y (down), depth (bigger = nearer). The cut end (x = 0) is the near end. */
function view(p: P3): P3 {
  const x = p[0] * Math.cos(YAW) + p[2] * Math.sin(YAW);
  const z = -p[0] * Math.sin(YAW) + p[2] * Math.cos(YAW);
  return [x, -(p[1] * Math.cos(PITCH) - z * Math.sin(PITCH)), p[1] * Math.sin(PITCH) + z * Math.cos(PITCH)];
}
const n1 = (v: number) => String(Math.round(v * 10) / 10);
const pts = (ps: ReadonlyArray<readonly number[]>) => ps.map((p) => `${n1(p[0])},${n1(p[1])}`).join(' ');

/** Facets of a round surface carry no edge lines. */
const smooth = (pl: Plate) => !pl.t.some((q) => q !== 0);
type Face = { p: P3[]; depth: number; shade: number; cut: boolean; line: string };
function facesOf(pl: Plate): Face[] {
  const at = (q: P2): P3 => add(add(pl.o, pl.u, q[0]), pl.v, q[1]);
  const near = pl.poly.map(at);
  const thick = pl.t.some((k) => k !== 0);
  const far = near.map((p) => add(p, pl.t));
  const raw: P3[][] = [near];
  if (thick) {
    raw.push(far);
    near.forEach((p, i) => {
      const j = (i + 1) % near.length;
      raw.push([p, near[j], far[j], far[i]]);
    });
  }
  return raw.map((ps) => {
    const v = ps.map(view);
    // Newell normal: right for hollow shapes too.
    const nv = ps.reduce<P3>((q, a, i) => add(q, cross(a, ps[(i + 1) % ps.length])), [0, 0, 0]);
    const len = Math.hypot(...nv) || 1;
    const light = Math.abs((nv[1] * 0.85 + nv[2] * 0.35 + nv[0] * 0.2) / len);
    return { p: v, depth: v.reduce((a, q) => a + q[2], 0) / v.length, shade: Math.round(150 + 80 * Math.min(1, light)), cut: !!pl.cut, line: smooth(pl) ? 'none' : '#334155' };
  });
}

const rgb = (f: Face) => `rgb(${f.shade - 12},${f.shade},${Math.min(255, f.shade + 14)})`;

/** Picture of a cut: the piece on the left, the measured view on the right; red dashed = steel removed. */
export function cutTypeSvg(t: CutType): string {
  const out: string[] = [];
  const faces = t.solid.flatMap(facesOf);
  const xs = faces.flatMap((f) => f.p.map((p) => p[0]));
  const ys = faces.flatMap((f) => f.p.map((p) => p[1]));
  const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  const k = Math.min(185 / box.w, 130 / box.h);
  const ox = 8 + (190 - box.w * k) / 2 - box.x * k;
  const oy = 12 + (140 - box.h * k) / 2 - box.y * k;
  const scr = (p: P3): P2 => [ox + p[0] * k, oy + p[1] * k];
  const sorted = [...faces].sort((a, b) => a.depth - b.depth);
  for (const f of sorted.filter((q) => !q.cut)) out.push(`<polygon points="${pts(f.p.map(scr))}" fill="${rgb(f)}" stroke="${f.line === 'none' ? rgb(f) : f.line}" stroke-width="0.8" stroke-linejoin="round"/>`);
  // Removed steel: only the two big faces' outline, so the picture stays clear.
  for (const pl of t.solid.filter((q) => q.cut)) {
    const [a, b] = facesOf(pl);
    const f = a.depth > b.depth ? a : b;
    out.push(`<polygon points="${pts(f.p.map(scr))}" fill="${pl.open ? '#fdeaea' : '#dc2626'}" fill-opacity="${pl.open ? 1 : 0.13}" stroke="#dc2626" stroke-width="1.1" stroke-dasharray="4 2.5"/>`);
  }

  const m = 1.15;
  const all = [...t.flat.keep, ...t.flat.cut].flat();
  const minY = Math.min(...all.map((p) => p[1]));
  const maxY = Math.max(...all.map((p) => p[1]));
  const cy = 82 + ((maxY + minY) / 2) * m;
  const fp = (p: P2): P2 => [238 + p[0] * m, cy - p[1] * m];
  for (const p of t.flat.keep) out.push(`<polygon points="${pts(p.map(fp))}" fill="#e2e8f0" stroke="#334155" stroke-width="1.2"/>`);
  for (const p of t.flat.cut) out.push(`<polygon points="${pts(p.map(fp))}" fill="#dc2626" fill-opacity="0.13" stroke="#dc2626" stroke-width="1.1" stroke-dasharray="4 2.5"/>`);
  for (const p of t.flat.lines ?? []) out.push(`<polyline points="${pts(p.map(fp))}" fill="none" stroke="#64748b" stroke-width="0.8"/>`);
  for (const d of t.flat.dims) {
    const a = fp(d.from);
    const b = fp(d.to);
    const o: P2 = [d.off[0], -d.off[1]];
    const a2: P2 = [a[0] + o[0], a[1] + o[1]];
    const b2: P2 = [b[0] + o[0], b[1] + o[1]];
    out.push(`<path d="M${n1(a[0])} ${n1(a[1])}L${n1(a2[0])} ${n1(a2[1])}M${n1(b[0])} ${n1(b[1])}L${n1(b2[0])} ${n1(b2[1])}M${n1(a2[0])} ${n1(a2[1])}L${n1(b2[0])} ${n1(b2[1])}" stroke="#1d4ed8" stroke-width="0.8" fill="none"/>`);
    for (const q of [a2, b2]) out.push(`<circle cx="${n1(q[0])}" cy="${n1(q[1])}" r="1.5" fill="#1d4ed8"/>`);
    const vert = Math.abs(d.off[0]) > 0;
    const tx = (a2[0] + b2[0]) / 2 + (vert ? Math.sign(d.off[0]) * 5 : 0);
    const ty = (a2[1] + b2[1]) / 2 + (vert ? 4 : d.off[1] > 0 ? -4 : 12);
    out.push(`<text x="${n1(tx)}" y="${n1(ty)}" font-size="12" font-weight="700" fill="#1d4ed8" text-anchor="${vert ? (d.off[0] > 0 ? 'start' : 'end') : 'middle'}">${d.label}</text>`);
  }
  out.push(`<text x="307" y="174" font-size="9.5" fill="#64748b" text-anchor="middle">${t.flat.title}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 410 178" role="img" aria-label="${t.name}" font-family="Arial, sans-serif">${out.join('')}</svg>`;
}
