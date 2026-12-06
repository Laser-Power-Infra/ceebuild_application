// Rework order (Puja Agarwal, GM, 30-11-2026). Client-safe types, labels and pure helpers
// (tests/rework.test.ts). A rework order is an `orders` row of type REWORK against a parent order:
// basis = the client's return / rejection mail; no billing by default (Rs 0); its cost (job work,
// transport both ways) is booked against the PARENT order's cost progress / net profit.

import type { Routing } from '@/lib/planning/machines';

export const REWORK_STATUSES = ['AWAITING_RETURN', 'MATERIAL_RECEIVED', 'IN_REWORK', 'REWORK_DONE', 'DISPATCHED', 'CLOSED', 'CANCELLED'] as const;
export type ReworkStatus = (typeof REWORK_STATUSES)[number];
export const REWORK_STATUS_LABELS: Record<ReworkStatus, string> = {
  AWAITING_RETURN: 'Awaiting return of material',
  MATERIAL_RECEIVED: 'Material received',
  IN_REWORK: 'In rework',
  REWORK_DONE: 'Rework done',
  DISPATCHED: 'Dispatched back',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
};

export const WHERE_DONE = ['TO_CONFIRM', 'IN_HOUSE', 'JOB_WORK'] as const;
export type WhereDone = (typeof WHERE_DONE)[number];
export const WHERE_DONE_LABELS: Record<WhereDone, string> = { TO_CONFIRM: 'To confirm', IN_HOUSE: 'In-house', JOB_WORK: 'Job work' };

export const REWORK_COST_KINDS = ['JOB_WORK', 'TRANSPORT_IN', 'TRANSPORT_OUT', 'OTHER'] as const;
export type ReworkCostKind = (typeof REWORK_COST_KINDS)[number];
export const REWORK_COST_LABELS: Record<ReworkCostKind, string> = {
  JOB_WORK: 'Job work',
  TRANSPORT_IN: 'Transport – return to factory',
  TRANSPORT_OUT: 'Transport – back to client',
  OTHER: 'Other',
};

/** Order type on `orders.order_type`. */
export const ORDER_TYPE_REWORK = 'REWORK';
/** Tag shown in the Orders list. */
export const REWORK_TAG = 'Rework';

export interface ReworkItem {
  /** Mark used by production, inspection call and dispatch (e.g. SR, EB). */
  markNo: string;
  item: string;
  nos: number;
  kgEach: number | null;
  kg: number;
  note: string | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Validated returned items: whole nos > 0, kg = nos x kg each when not given; unique marks. */
export function parseReworkItems(raw: unknown): ReworkItem[] {
  const arr = Array.isArray(raw) ? raw : [];
  const out: ReworkItem[] = [];
  arr.forEach((x, i) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const item = String(o.item ?? '').trim().slice(0, 200);
    const nosRaw = String(o.nos ?? '').replace(/,/g, '').trim();
    if (!item && !nosRaw) return;
    if (!item) throw new Error(`Line ${i + 1}: item is required.`);
    const nos = Number(nosRaw);
    if (!Number.isInteger(nos) || nos <= 0 || nos > 10_000_000) throw new Error(`${item}: nos must be a whole number above 0.`);
    const kgEachRaw = String(o.kgEach ?? '').replace(/,/g, '').trim();
    const kgEach = kgEachRaw === '' ? null : Number(kgEachRaw);
    if (kgEach !== null && (!Number.isFinite(kgEach) || kgEach < 0 || kgEach > 100_000)) throw new Error(`${item}: kg each must be a positive number.`);
    const kgRaw = String(o.kg ?? '').replace(/,/g, '').trim();
    const kg = kgRaw === '' ? (kgEach === null ? 0 : r3(nos * kgEach)) : Number(kgRaw);
    if (!Number.isFinite(kg) || kg < 0) throw new Error(`${item}: weight must be a positive number.`);
    const markNo = (String(o.markNo ?? '').trim() || markFrom(item, i)).toUpperCase().replace(/\s+/g, '-').slice(0, 40);
    out.push({ markNo, item, nos, kgEach, kg: r3(kg), note: String(o.note ?? '').trim().slice(0, 300) || null });
  });
  if (!out.length) throw new Error('Give at least one returned item (item and nos).');
  const marks = new Set<string>();
  for (const it of out) {
    if (marks.has(it.markNo)) throw new Error(`Mark ${it.markNo} is used twice – give each item its own mark.`);
    marks.add(it.markNo);
  }
  return out;
}

/** Initials of the item name as a mark ("Stay rods" -> "SR", "Eye bolts" -> "EB"). */
export function markFrom(item: string, i: number): string {
  const ini = item.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 4);
  return ini || `RW${i + 1}`;
}

export const totalKg = (items: Pick<ReworkItem, 'kg'>[]) => r3(items.reduce((a, x) => a + x.kg, 0));

/** Order / rework number: RW-<parent PO>-<n>. */
export const reworkNumber = (parentPo: string, n: number) => `RW-${parentPo.trim()}-${n}`;

/**
 * Stages a rework needs, picked on the rework entry (user 05-12-2026: "stages reqd for rework be added as a multiple
 * selection option … to define what is to be done"), in flow order. Stored in rework_orders.operation as
 * "Stages: Cutting + Re-galvanising — <detail>" (no schema change); the fabrication stages set the routing.
 */
export const REWORK_STAGES = [
  { key: 'CUTTING', label: 'Cutting', hint: 'new / re-cut pieces' },
  { key: 'HOLING', label: 'Holing', hint: 'punching / drilling' },
  { key: 'NOTCHING', label: 'Notching', hint: '' },
  { key: 'BENDING', label: 'Bending', hint: 'incl. straightening' },
  { key: 'WELDING', label: 'Welding', hint: '' },
  { key: 'THREADING', label: 'Threading', hint: 'outside (G.M. Dalui)' },
  { key: 'MARKING', label: 'Marking / numbering', hint: 'stamping' },
  { key: 'DEGALV', label: 'De-galvanising', hint: 'pickling / stripping' },
  { key: 'GALVANISING', label: 'Re-galvanising', hint: '' },
  { key: 'PAINTING', label: 'Painting', hint: 'touch-up / zinc-rich paint' },
  { key: 'INSPECTION', label: 'Inspection', hint: '' },
  { key: 'PACKING', label: 'Packing', hint: '' },
  { key: 'DISPATCH', label: 'Dispatch', hint: '' },
] as const;
export type ReworkStage = (typeof REWORK_STAGES)[number]['key'];
const STAGE_SEP = ' — ';

/** Operation text from the stages picked (flow order) + an optional detail. */
export function reworkOperationText(stages: readonly string[], detail: string | null | undefined): string {
  const picked = REWORK_STAGES.filter((s) => stages.includes(s.key)).map((s) => s.label);
  const d = String(detail ?? '').trim();
  return picked.length ? `Stages: ${picked.join(' + ')}${d ? `${STAGE_SEP}${d}` : ''}` : d;
}

/** Stages + detail back from the operation text (older free-text operations: no stages, all text is the detail). */
export function reworkStagesOf(operation: string | null | undefined): { stages: ReworkStage[]; detail: string } {
  const t = String(operation ?? '').trim();
  const m = t.match(/^Stages:\s*(.*?)(?:\s+—\s+([\s\S]*))?$/);
  if (!m) return { stages: [], detail: t };
  const names = m[1].split('+').map((x) => x.trim().toLowerCase());
  return { stages: REWORK_STAGES.filter((s) => names.includes(s.label.toLowerCase())).map((s) => s.key), detail: (m[2] ?? '').trim() };
}

/**
 * Production routing of a rework mark. Stages picked: cutting / holing / notching / bending / welding / threading /
 * marking as picked (non-fabrication stages only = numbering pass). Older free-text operations: from the wording – no
 * cutting (the pieces exist); threading / welding / bending / drilling as named. Nothing recognised = numbering only.
 */
export function reworkRouting(operation: string | null | undefined): Routing {
  const { stages } = reworkStagesOf(operation);
  if (stages.length) {
    const has = (k: ReworkStage) => (stages.includes(k) ? 1 : 0);
    const r: Routing = { cutOp: has('CUTTING') ? 'CROPPING' : 'NONE', holes: has('HOLING'), notches: has('NOTCHING'), bends: has('BENDING'), welds: has('WELDING'), threads: has('THREADING'), numbering: !!has('MARKING') };
    if (r.cutOp === 'NONE' && !r.holes && !r.notches && !r.bends && !r.welds && !r.threads) r.numbering = true;
    return r;
  }
  const t = String(operation ?? '').toLowerCase();
  const r: Routing = { cutOp: 'NONE', holes: 0, notches: 0, bends: 0, welds: 0, threads: 0, numbering: false };
  if (/thread/.test(t)) r.threads = 1;
  if (/weld/.test(t)) r.welds = 1;
  if (/bend/.test(t)) r.bends = 1;
  if (/drill|punch|hole/.test(t)) r.holes = 1;
  if (!r.threads && !r.welds && !r.bends && !r.holes) r.numbering = true;
  return r;
}

/** "Rework" tag text in the Orders list: Rework (parent PO). */
export const reworkLabel = (parentPo: string | null | undefined) => `${REWORK_TAG}${parentPo ? ` (${parentPo})` : ''}`;

export interface ReworkView {
  id: number;
  orderId: number;
  reworkNo: string;
  parent: { id: number; poNumber: string; poDate: string; client: string | null; project: string | null; state: string | null };
  reason: string;
  items: ReworkItem[];
  totalWtKg: number | null;
  operation: string | null;
  whereDone: WhereDone;
  whereNote: string | null;
  jobWorker: string | null;
  targetDate: string | null;
  status: ReworkStatus;
  statusNote: string | null;
  billable: boolean;
  basis: { kind: string; threadId: string | null; subject: string | null; from: string | null; mailDate: string | null; documentId: number | null; fileName: string | null; url: string | null };
  receipts: { id: number; date: string; challanNo: string | null; wtKg: number | null; items: { markNo: string; nos: number; kg: number | null }[]; remarks: string | null; by: string | null }[];
  costs: { id: number; kind: ReworkCostKind; date: string; amount: number; ref: string | null; note: string | null; by: string | null }[];
  costTotal: number;
  receivedKg: number;
  createdByName: string | null;
  createdAt: string;
}
