// Process stages on the part drawing (Puja 07-12-2026: "the part drawing of one part will show all stages
// applicable to the part"). Pure: from a part model (+ the mark's route when known, + finish) the ordered list of
// the stages that apply to the part, each with what is done there and its check, in shop order:
// cutting -> punching / drilling -> notching -> bending -> welding -> (annealing) -> threading (outside, G.M. Dalui)
// -> marking / numbering -> galvanising (only when the finish is galvanised).
// Route known (edited route > drawing steps > register PROCESS ROUTE, src/lib/planning/prodStages.ts plannedRoute):
// its stages are listed even without geometry ("as per route"); a stage the geometry needs but the route lacks is
// listed with a red "not on the route" note. Route unknown (or cutting only): stages from the geometry.
// A stage with nothing to do is not listed. Rendered as the "Process stages" table on every PART sheet
// (src/lib/fabdrawing/partAssembly.ts).

import { featureLabel, type PartFeature } from '../drawingmap/partLayout';
import { notchOf } from '../drawingmap/notchShape';
import { needsFormingDefault } from '../drawingmap/approvedRef';
import { coarsePitch, detectThreading, parseThreadSize } from '../outsideJob/rules';

export type StageKey = 'CUT' | 'HOLES' | 'NOTCH' | 'BEND' | 'WELD' | 'ANNEAL' | 'THREAD' | 'MARK' | 'GALV';

// Marking before bending (Puja 15-12-2026).
export const STAGE_KEYS: readonly StageKey[] = ['CUT', 'HOLES', 'NOTCH', 'MARK', 'BEND', 'WELD', 'ANNEAL', 'THREAD', 'GALV'];

export interface PartStageRow {
  no: number;
  key: StageKey;
  stage: string;
  todo: string;
  check: string;
  /** QAP hold point (4.1, before galvanising OUT): work does not go on until released. */
  hold: boolean;
  /** Where the stage comes from. */
  source: 'ROUTE' | 'GEOMETRY' | 'ROUTE+GEOMETRY' | 'FINISH' | 'ALWAYS';
  /** Something to confirm / route mismatch: printed in red. */
  warn: boolean;
}

/** The part fields the table reads (a PartDrawingModel fits). */
export interface StagePartInput {
  mark: string;
  /** Mark as hard-stamped (full BOM mark, drawing no. / code) when it differs from `mark`. */
  stampMark?: string | null;
  member?: string | null;
  item?: string | null;
  section: string;
  lengthMm: number | null;
  totalQty?: number | null;
  operations?: string[] | null;
  holes?: { diaMm: number; positionMm: number; gaugeMm?: number | null }[] | null;
  bends?: { positionMm: number; angleDeg: number }[] | null;
  features?: PartFeature[] | null;
  partCode?: string | null;
  /** Route of the mark (operation codes) stored on the model. */
  route?: string[] | null;
  needsForming?: boolean | null;
  kerfMm?: number | null;
  /** Values not all from this order's approved sheet (featureBasis.partBasis): released, first-off checked by QC. */
  forApproval?: boolean | null;
  ctx?: { finish?: string | null; parent?: { drawingNo?: string | null; available?: boolean; sheet?: boolean } | null } | null;
}

export interface StageOpts {
  /** Operation codes of the mark's route (CROPPING / SHEARING / PUNCHING / DRILLING / NOTCHING / BENDING / WELDING / ANNEALING / THREADING / NUMBERING). null = not known. */
  route?: readonly string[] | null;
  finish?: string | null;
  needsForming?: boolean | null;
  kerfMm?: number | null;
  forApproval?: boolean | null;
}

/** Check added to a geometry stage whose values are FOR APPROVAL (Puja 08-12-2026: never on hold). */
export const FIRST_OFF_CHECK = 'first-off piece checked by QC against this drawing before the batch (values For approval)';

const ROUTE_KEY: Record<string, StageKey> = {
  CROPPING: 'CUT',
  SHEARING: 'CUT',
  PUNCHING: 'HOLES',
  DRILLING: 'HOLES',
  NOTCHING: 'NOTCH',
  BENDING: 'BEND',
  WELDING: 'WELD',
  ANNEALING: 'ANNEAL',
  THREADING: 'THREAD',
  NUMBERING: 'MARK',
};

/** Finish text says hot-dip galvanised (never for "MS / black", "painted", "non-galvanised"). */
export function isGalvanisedFinish(finish: string | null | undefined): boolean {
  const f = String(finish ?? '');
  if (/\b(non|un)[\s-]*galv|\bnot\s+galv/i.test(f)) return false;
  return /galv|\bHDG\b|hot[\s-]*dip/i.test(f);
}

const FIRST_OFF_KEYS = new Set<StageKey>(['HOLES', 'NOTCH', 'BEND', 'WELD']);
const r1 = (v: number) => Math.round(v * 10) / 10;
const list = (xs: number[], max = 8) => (xs.length > max ? `${xs.slice(0, max).map(r1).join(' / ')} … (see view)` : xs.map(r1).join(' / '));

/** Lanarsy 08-12-2026: approved sheet not on file = nothing to take a feature from; never assume a dimension. */
export const FEATURE_MISSING = 'Feature data missing – sheet needed';
// Puja 08-12-2026: never a hold – the values go in from the earlier approved drawing (Drawing features, source Reference).
const missingText = (no: string | null | undefined) => `${FEATURE_MISSING}${no ? ` (approved drawing ${no} not on file)` : ''} – no dimension assumed; not on hold: enter the values from the earlier approved drawing (Drawing features, source "Reference").`;

/** Which end(s) a notch / end cut is at: end A, end B or "@ x from A". */
function notchWhere(f: PartFeature, L: number | null): string {
  const p = f.positionMm;
  if (p == null) return 'position TBC';
  const n = f.kind === 'NOTCH' ? notchOf(f, L) : null;
  if (n?.at === 'A' || n?.at === 'B') return `end ${n.at}`;
  const reach = (n?.alongMm ?? f.lengthMm ?? 0) / 2 + 5;
  if (p <= reach) return 'end A';
  if (L && L - p <= reach) return 'end B';
  return `${r1(p)} from end A`;
}

/**
 * Ordered process stages of one part. Pure. `opts` overrides the model's own route / finish / forming / kerf.
 */
export function partStages(p: StagePartInput, opts: StageOpts = {}): PartStageRow[] {
  const routeIn = opts.route !== undefined ? opts.route : (p.route ?? null);
  const route = routeIn && routeIn.length ? routeIn.map((o) => String(o).trim().toUpperCase()) : null;
  // Cutting only = the fallback route, says nothing about the other stages: derive from the geometry.
  // Marking is on every route (15-12-2026), so cutting + marking says nothing about holes / bends either.
  const routeKnown = !!route && route.some((o) => ROUTE_KEY[o] && ROUTE_KEY[o] !== 'CUT' && ROUTE_KEY[o] !== 'MARK');
  const onRoute = new Set<StageKey>(routeKnown ? route!.map((o) => ROUTE_KEY[o]).filter((k): k is StageKey => !!k) : []);
  const finish = opts.finish !== undefined ? opts.finish : (p.ctx?.finish ?? null);
  const kerf = opts.kerfMm !== undefined ? opts.kerfMm : (p.kerfMm ?? null);
  const forApproval = !!(opts.forApproval ?? p.forApproval);
  const text = `${p.member ?? ''} ${p.item ?? ''}`;
  const forming = opts.needsForming ?? p.needsForming ?? needsFormingDefault(null, p.section, text);
  const ops = (p.operations ?? []).join(' | ');
  const L = p.lengthMm && p.lengthMm > 0 ? p.lengthMm : null;
  const holes = p.holes ?? null;
  const feats = p.features ?? [];
  // No approved sheet on file: a stage without captured geometry says so in red (Puja 08-12-2026, Lanarsy).
  const noSheet = p.ctx?.parent?.sheet === false || p.ctx?.parent?.available === false;
  const miss = missingText(p.ctx?.parent?.drawingNo);
  const slots = feats.filter((f) => f.kind === 'SLOT');
  // A fish-tail end (slit + legs bent out, ASSAM_DRG_1412) is an end cut: listed with the notching.
  const notches = feats.filter((f) => f.kind === 'NOTCH' || f.kind === 'FISHTAIL');
  const welds = feats.filter((f) => f.kind === 'WELD');
  const bends = p.bends ?? [];
  const mark = `${p.partCode && p.partCode !== p.mark ? `${p.partCode} / ` : ''}${p.stampMark || p.mark}`;

  type Draft = { key: StageKey; stage: string; todo: string; check: string; hold?: boolean; geo: boolean; warn?: boolean; always?: boolean; finish?: boolean };
  const drafts: Draft[] = [];

  // Cutting – every part.
  drafts.push({
    key: 'CUT',
    stage: 'Cutting',
    todo: `${p.section || 'Section TO CONFIRM'} to ${L ? `${r1(L)} mm` : 'length TO CONFIRM'}${p.totalQty ? `, ${p.totalQty} nos` : ''}, square cut both ends; saw kerf ${kerf != null ? `${kerf} mm` : 'as per plan settings'} per cut (cutting plan)${forming && (bends.length || onRoute.has('BEND')) ? '; cut the first-off blank only until its length is verified' : ''}.`,
    check: 'F-02 (QAP 2.3): cut length, no minus tolerance; first piece before the batch',
    geo: true,
    warn: !L,
    always: true,
  });

  // Punching / drilling: holes and slots.
  const holeOps = /\b(drill|punch|hole)/i.test(ops);
  if ((holes && holes.length) || slots.length || onRoute.has('HOLES') || (holes === null && holeOps)) {
    const parts: string[] = [];
    if (holes && holes.length) {
      const byDia = new Map<number, number[]>();
      for (const h of holes) byDia.set(h.diaMm, [...(byDia.get(h.diaMm) ?? []), h.positionMm]);
      for (const [d, ps] of byDia) {
        const gs = [...new Set(holes.filter((h) => h.diaMm === d && h.gaugeMm != null && h.gaugeMm > 0).map((h) => r1(h.gaugeMm!)))];
        parts.push(`${ps.length} × Ø${r1(d)} @ ${list([...ps].sort((a, b) => a - b))} from end A${gs.length ? `, gauge ${gs.join(' / ')}` : ''}`);
      }
    }
    for (const s of slots) parts.push(`${featureLabel(s)}${s.positionMm != null ? ` @ ${r1(s.positionMm)} from A` : ''}`);
    const routeOps = route ? route.filter((o) => o === 'PUNCHING' || o === 'DRILLING') : [];
    const label = routeOps.length === 1 ? (routeOps[0] === 'PUNCHING' ? 'Punching' : 'Drilling') : 'Punching / drilling';
    const geo = parts.length > 0;
    drafts.push({
      key: 'HOLES',
      stage: label,
      todo: geo ? `${parts.join('; ')}.` : noSheet ? miss : holes === null ? `${onRoute.has('HOLES') ? 'As per route – ' : ''}holes NOT CAPTURED: take them from the approved drawing (to confirm).` : 'As per route.',
      check: 'F-02 (QAP 2.4): hole dia, pitch, edge distance vs drawing',
      geo,
      warn: !geo && (holes === null || noSheet),
    });
  }

  // Notching / end cuts.
  if (notches.length || onRoute.has('NOTCH') || (!feats.length && /\bnotch/i.test(ops))) {
    const geo = notches.length > 0;
    drafts.push({
      key: 'NOTCH',
      stage: 'Notching',
      todo: geo ? `${notches.map((n) => `${featureLabel(n)} at ${notchWhere(n, L)}`).join('; ')}.` : noSheet ? miss : 'As per route / approved drawing.',
      warn: !geo && noSheet,
      check: 'F-02 (QAP 2.4): notch size and position',
      geo,
    });
  }

  // Bending (forming: first-off sample).
  const bendOps = /\bbend/i.test(ops);
  if (bends.length || onRoute.has('BEND') || bendOps) {
    const geo = bends.length > 0;
    const what = geo ? `${bends.map((b) => `${r1(b.angleDeg)}° @ ${r1(b.positionMm)}`).join(', ')} mm from end A` : noSheet ? miss.replace(/.$/, '') : 'As per route / approved drawing';
    drafts.push({
      key: 'BEND',
      stage: 'Bending',
      todo: `${what}${forming ? '; first-off sample – verify blank length, then the batch (verified length = cut length)' : ''}.`,
      check: forming ? 'F-02 (QAP 2.4): first-off sample verified before the batch' : 'F-02 (QAP 2.4): bend angle and position',
      warn: !geo && noSheet,
      geo,
    });
  }

  // Welding.
  // Rule 221 (Puja 19-12-2026, Lanarsy belting angles): the old template line "Weld to posts …" (from the member name)
  // is no record – stored sheets that carry it get no welding stage unless a WELD feature / the route has it.
  const weldOps = (p.operations ?? []).filter((o) => /\bweld/i.test(o) && (!/^Weld to posts\b/i.test(o) || welds.length > 0 || onRoute.has('WELD')));
  if (welds.length || onRoute.has('WELD') || weldOps.length) {
    const geo = welds.length > 0 || weldOps.length > 0;
    drafts.push({
      key: 'WELD',
      stage: 'Welding',
      todo: welds.length ? `${welds.map((w) => `${featureLabel(w)}${w.weldType && !featureLabel(w).toUpperCase().includes(w.weldType.toUpperCase()) ? ` (${w.weldType})` : ''}`).join('; ')}.` : weldOps.length ? `${weldOps.join('; ')}.` : noSheet ? miss : 'As per route / approved drawing.',
      warn: !geo && noSheet,
      check: 'F-04 (QAP 3.1): weld length and fillet size',
      geo,
    });
  }

  // Annealing (route only).
  if (onRoute.has('ANNEAL')) drafts.push({ key: 'ANNEAL', stage: 'Annealing', todo: 'As per route.', check: '–', geo: false });

  // Threading – outside job work, never at Ceebuild.
  const threaded = detectThreading(text, p.mark);
  if (threaded || onRoute.has('THREAD')) {
    const size = parseThreadSize(text) ?? parseThreadSize(p.section);
    const pitch = coarsePitch(size);
    drafts.push({
      key: 'THREAD',
      stage: 'Threading (outside)',
      todo: `Outside job work – G.M. Dalui, on the outside job card + challan out / in${size ? `; thread ${size}${pitch ? ` × ${pitch}` : ''}` : '; thread size / length as per drawing'}.`,
      check: 'On return: count + thread fit (nut runs freely) before the next stage',
      geo: threaded,
    });
  }

  // Marking / numbering – every part is hard-stamped with its mark.
  drafts.push({
    key: 'MARK',
    stage: 'Marking / numbering',
    todo: `Hard-stamp ${mark} on face A (spot on the view).`,
    check: 'Mark legible and same as the drawing',
    geo: true,
    always: true,
  });

  // Galvanising – only for a galvanised finish.
  if (isGalvanisedFinish(finish)) {
    drafts.push({
      key: 'GALV',
      stage: 'Galvanising',
      todo: `${finish} – out on challan to the galvaniser after marking.`,
      check: 'HOLD 4.1: release before galvanising OUT; coating thickness on return',
      hold: true,
      geo: false,
      finish: true,
    });
  }

  const order = (k: StageKey) => STAGE_KEYS.indexOf(k);
  return drafts
    .sort((a, b) => order(a.key) - order(b.key))
    .map((d, i) => {
      const inRoute = onRoute.has(d.key);
      const missing = routeKnown && !inRoute && !d.always && !d.finish && d.geo;
      return {
        no: i + 1,
        key: d.key,
        stage: d.stage,
        todo: missing ? `${d.todo} NOT ON THE MARK'S ROUTE – add it to the route.` : d.todo,
        check: forApproval && d.geo && FIRST_OFF_KEYS.has(d.key) ? `${d.check}; ${FIRST_OFF_CHECK}` : d.check,
        hold: !!d.hold,
        source: d.finish ? 'FINISH' : d.always && !inRoute ? 'ALWAYS' : inRoute && d.geo ? 'ROUTE+GEOMETRY' : inRoute ? 'ROUTE' : 'GEOMETRY',
        warn: !!d.warn || missing,
      } satisfies PartStageRow;
    });
}
