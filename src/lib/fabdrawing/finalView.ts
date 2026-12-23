// FINAL VIEW of a part (Puja 08-12-2026: "all views of the part with final view too"): the part as it leaves the
// shop – after bending, welding and marking – drawn in elevation next to the cutting views. Pure geometry (tested):
// the member's centre line from end A with each bend applied in turn (the angle printed on the bend is the
// included angle of the bent part, 90 = square bend; a straight part is one segment; 4 bends = hat clamp), the holes on that line, and
// the welded pieces (WELD features) as short stubs at their positions. Units: mm of the part; the renderer fits the
// points into its box (aspect kept).

export interface FinalViewInput {
  lengthMm: number | null;
  bends?: { positionMm: number; angleDeg: number }[] | null;
  holes?: { positionMm: number; diaMm: number }[] | null;
  /** Slots / notches of the part: counted in the caption, so a slotted part is never "no holes". */
  slots?: number;
  notches?: number;
  welds?: { positionMm: number | null; lengthMm?: number | null }[] | null;
}

export interface FinalView {
  /** Centre line of the finished part, end A first (mm). */
  line: [number, number][];
  /** Holes on the centre line (mm). */
  holes: { x: number; y: number; diaMm: number }[];
  /** Welded pieces: stub from the line, perpendicular to it (mm). */
  welds: { x1: number; y1: number; x2: number; y2: number }[];
  /** Bounding box of everything (mm). */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  /** One line for under the view, e.g. "Straight, 2 holes, 1 welded piece". */
  caption: string;
}

/** Point at distance `d` along a polyline. */
function along(line: [number, number][], d: number): { x: number; y: number; dir: number } {
  let left = d;
  for (let i = 1; i < line.length; i++) {
    const [x1, y1] = line[i - 1];
    const [x2, y2] = line[i];
    const seg = Math.hypot(x2 - x1, y2 - y1);
    const dir = Math.atan2(y2 - y1, x2 - x1);
    if (left <= seg || i === line.length - 1) {
      const k = seg ? Math.min(left, seg) / seg : 0;
      return { x: x1 + (x2 - x1) * k, y: y1 + (y2 - y1) * k, dir };
    }
    left -= seg;
  }
  return { x: line[0][0], y: line[0][1], dir: 0 };
}

export function finalView(i: FinalViewInput): FinalView | null {
  const L = i.lengthMm && i.lengthMm > 0 ? i.lengthMm : null;
  if (!L) return null;
  const bends = [...(i.bends ?? [])].filter((b) => b.positionMm > 0 && b.positionMm < L).sort((a, b) => a.positionMm - b.positionMm);
  const line: [number, number][] = [[0, 0]];
  let dir = 0;
  let at = 0;
  let x = 0;
  let y = 0;
  // Turn direction (the drawing data has none): 2 bends = U / channel (same way), 4 bends = hat clamp (+ - - +),
  // otherwise the same way. The final view is a picture of the shape; the bend table on the sheet is the dimension.
  const sign = (k: number) => (bends.length === 4 ? [1, -1, -1, 1][k] : 1);
  for (const [k, b] of bends.entries()) {
    const seg = b.positionMm - at;
    x += seg * Math.cos(dir);
    y += seg * Math.sin(dir);
    line.push([x, y]);
    // Included angle a: the next leg turns by (180 - a) degrees; alternate bends turn the same way (U / hat shapes).
    const turn = ((180 - Math.max(1, Math.min(179, b.angleDeg))) * Math.PI) / 180;
    dir += sign(k) * turn;
    at = b.positionMm;
  }
  x += (L - at) * Math.cos(dir);
  y += (L - at) * Math.sin(dir);
  line.push([x, y]);

  const holes = (i.holes ?? []).filter((h) => h.positionMm >= 0 && h.positionMm <= L).map((h) => {
    const p = along(line, h.positionMm);
    return { x: p.x, y: p.y, diaMm: h.diaMm };
  });
  const stub = Math.max(L * 0.06, 40);
  const welds = (i.welds ?? []).map((w) => {
    const p = along(line, w.positionMm ?? L / 2);
    const len = w.lengthMm && w.lengthMm > 0 ? Math.min(w.lengthMm, L * 0.25) : stub;
    const n = p.dir + Math.PI / 2;
    return { x1: p.x, y1: p.y, x2: p.x + len * Math.cos(n), y2: p.y + len * Math.sin(n) };
  });
  const xs = [...line.map((p) => p[0]), ...welds.flatMap((w) => [w.x1, w.x2])];
  const ys = [...line.map((p) => p[1]), ...welds.flatMap((w) => [w.y1, w.y2])];
  const bounds = { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  const nh = holes.length;
  const nw = welds.length;
  const caption = [
    bends.length ? `${bends.length} bend${bends.length > 1 ? 's' : ''} (${bends.map((b) => `${Math.round(b.angleDeg)}°`).join(', ')})` : 'Straight',
    // null / undefined = never captured (Puja 19-12-2026): never printed as "no holes".
    nh ? `${nh} hole${nh > 1 ? 's' : ''}` : i.slots ? null : i.holes == null ? 'holes not captured – TO CONFIRM' : 'no holes',
    i.slots ? `${i.slots} slot${i.slots > 1 ? 's' : ''}` : null,
    i.notches ? `${i.notches} notch${i.notches > 1 ? 'es' : ''} / end cut${i.notches > 1 ? 's' : ''}` : null,
    nw ? `${nw} welded piece${nw > 1 ? 's' : ''}` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return { line, holes, welds, bounds, caption };
}
