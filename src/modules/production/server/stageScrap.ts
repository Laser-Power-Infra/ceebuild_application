import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { isAdminRole } from '@/lib/auth/session';
import { splitMark } from '@/lib/planning/jobSteps';
import { checkCardSplit, estimateBars, offcutPerBar, splitBarCard, SPLIT_FIELD_LABEL, type BarCardTotals, type BarShare } from '@/lib/production/barSplit';
import { holeSlugKg, holesBookedHere, notchKg, pieceKg, rejectedKg, scrapAllowed, scrapStageOf, scrapTotalsBy, thicknessOfSection, type FeatureRow, type PartScrap, type ScrapRowLite } from '@/lib/production/stageScrap';
import { getPlanSettings } from '@/modules/settings/server';
import { REBOOK_TAG } from '@/lib/factory/stageFlow';
import { audit } from '@/modules/stores/server/common';
import { worksOrderNo } from '@/lib/orders/worksOrder';

// Scrap auto from stage entries (backlog 3.5 + 3.4(d), Puja 08/09-12-2026): every stage entry booked on a card line writes
// one scrap_entries row (source STAGE_AUTO) right after the entry – cutting = bar kg in − pieces kg out (offcuts back to
// stock), split across the order · marks of the bar card by pcs × length; holing = hole slugs; notching = notch pieces;
// every stage: rejected pcs × piece kg + reason. Columns from migration 20261214130000_scrap_from_stage_entries; before it
// is applied the row is still written (kg, card, ref) with the details in the remarks.

const sql = Prisma.sql;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

let colsReady: boolean | null = null;
/** Are the stage columns on scrap_entries (migration applied)? Cached once true. */
export async function stageScrapColumns(): Promise<boolean> {
  if (colsReady) return true;
  const r = await prisma.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'scrap_entries' AND column_name IN ('production_entry_id', 'entry_group', 'size_missing')`).catch(() => [{ n: 0 }]);
  colsReady = (r[0]?.n ?? 0) >= 3;
  return colsReady;
}

export interface CardInfo {
  cardId: number;
  cardNo: string;
  sectionKey: string;
  sectionLabel: string | null;
  sectionType: string | null;
  barLengthMm: number;
  plannedBars: number;
  kgPerM: number | null;
  offcutMmPerBar: number;
  plannedMm: number;
  lines: Map<number, { id: number; orderId: number; markNo: string; cutLengthMm: number; approvedDrawingNo: string | null; route: string[] }>;
}

async function cardInfo(cardId: number): Promise<CardInfo> {
  const c = await prisma.planCard.findUnique({ where: { id: cardId }, select: { id: true, cardNo: true, sectionKey: true, sectionLabel: true, barLengthMm: true, barsUsed: true, cuttingPattern: true, lines: { select: { id: true, orderId: true, markNo: true, cutLengthMm: true, plannedPcs: true, approvedDrawingNo: true, processRoute: true } } } });
  if (!c) throw new UserError('Card not found.');
  const [s, ps] = await Promise.all([prisma.sectionMaster.findUnique({ where: { sectionKey: c.sectionKey }, select: { kgPerM: true, sectionType: true, label: true } }), getPlanSettings()]);
  return toCardInfo(c, s, ps.minOffcutMm);
}

type CardRow = { id: number; cardNo: string; sectionKey: string; sectionLabel: string | null; barLengthMm: number; barsUsed: number; cuttingPattern: unknown; lines: { id: number; orderId: number; markNo: string; cutLengthMm: number; plannedPcs: number; approvedDrawingNo: string | null; processRoute: unknown }[] };
type SectionRow = { kgPerM: unknown; sectionType: string | null; label: string | null } | null;

function toCardInfo(c: CardRow, s: SectionRow, minOffcutMm: number): CardInfo {
  const pattern = (Array.isArray(c.cuttingPattern) ? c.cuttingPattern : []) as unknown as { bars: number; scrapMm: number }[];
  return {
    cardId: c.id,
    cardNo: c.cardNo,
    sectionKey: c.sectionKey,
    sectionLabel: c.sectionLabel ?? s?.label ?? null,
    sectionType: s?.sectionType ?? null,
    barLengthMm: c.barLengthMm,
    plannedBars: c.barsUsed,
    // Standard kg/m of the section (weights are standard, never typed) – the same figure for bars in and pieces out.
    kgPerM: s ? Number(s.kgPerM) : null,
    offcutMmPerBar: offcutPerBar(pattern, minOffcutMm),
    plannedMm: c.lines.reduce((t, l) => t + l.plannedPcs * l.cutLengthMm, 0),
    lines: new Map(c.lines.map((l) => [l.id, { id: l.id, orderId: l.orderId, markNo: l.markNo, cutLengthMm: l.cutLengthMm, approvedDrawingNo: l.approvedDrawingNo, route: ((l.processRoute as { op: string }[]) ?? []).map((r) => String(r.op)) }])),
  };
}

// Speed 24-12-2026: cards + sections + plan settings read once for many cards (was cardInfo per card = 7 queries each).
async function cardInfos(cardIds: number[]): Promise<Map<number, CardInfo>> {
  const out = new Map<number, CardInfo>();
  if (!cardIds.length) return out;
  const cs = await prisma.planCard.findMany({ where: { id: { in: cardIds } }, select: { id: true, cardNo: true, sectionKey: true, sectionLabel: true, barLengthMm: true, barsUsed: true, cuttingPattern: true, lines: { select: { id: true, orderId: true, markNo: true, cutLengthMm: true, plannedPcs: true, approvedDrawingNo: true, processRoute: true } } } });
  if (!cs.length) return out;
  const [secs, ps] = await Promise.all([prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(cs.map((c) => c.sectionKey))] } }, select: { sectionKey: true, kgPerM: true, sectionType: true, label: true } }), getPlanSettings()]);
  const secBy = new Map(secs.map((x) => [x.sectionKey, x]));
  for (const c of cs) out.set(c.id, toCardInfo(c, secBy.get(c.sectionKey) ?? null, ps.minOffcutMm));
  return out;
}

export interface CutSplit {
  totals: BarCardTotals;
  shares: Map<number, BarShare>;
  barsEntered: number | null;
  estimated: boolean;
  basis: string;
}

/**
 * Order-wise split of one cutting save on a bar card: bars used (entered, else estimated from the card plan), input kg,
 * pieces kg out, offcut kg back to stock, kerf / end loss and scrap, per order · mark in proportion to pcs × length.
 */
export async function cuttingSplitForCard(cardId: number, rows: { cardLineId: number; pcs: number; rejectedPcs?: number }[], barsUsed: number | null): Promise<CutSplit | null> {
  const c = await cardInfo(cardId);
  if (!c.kgPerM) return null;
  const lines = rows
    .map((r) => ({ r, l: c.lines.get(r.cardLineId) }))
    .filter((x): x is { r: (typeof rows)[number]; l: NonNullable<ReturnType<CardInfo['lines']['get']>> } => !!x.l)
    .map(({ r, l }) => ({ key: String(l.id), orderId: l.orderId, markNo: l.markNo, pcs: Math.max(0, r.pcs), rejectedPcs: Math.max(0, r.rejectedPcs ?? 0), lengthMm: l.cutLengthMm }));
  if (!lines.length) return null;
  const entered = barsUsed !== null && Number.isFinite(barsUsed) && barsUsed > 0 ? barsUsed : null;
  const mm = lines.reduce((t, l) => t + (l.pcs + l.rejectedPcs) * l.lengthMm, 0);
  const bars = entered ?? estimateBars(c.plannedBars, mm, c.plannedMm);
  const { totals, shares } = splitBarCard({ barsUsed: bars, barLengthMm: c.barLengthMm, kgPerM: c.kgPerM, offcutMmPerBar: c.offcutMmPerBar, lines });
  const basis = `${entered ? `${entered} bars used (entered)` : `${bars} bars estimated from the card (${c.plannedBars} bars for the card plan)`} × ${c.barLengthMm} mm × ${c.kgPerM} kg/m = ${totals.inputKg} kg in; pieces ${totals.outputKg} kg out; offcut ${totals.offcutKg} kg to stock; kerf / end loss ${totals.endLossKg} kg; split by pcs × length over ${lines.length} order · mark(s)`;
  return { totals, shares: new Map(shares.map((s) => [Number(s.key), s])), barsEntered: entered, estimated: !entered, basis };
}

/** Drawing features of a card line's mark (approved drawing no. of the line → latest APPROVED library drawing). */
async function markFeatures(line: { markNo: string; cutLengthMm: number; approvedDrawingNo: string | null }): Promise<FeatureRow[] | null> {
  const sm = splitMark(line.markNo, line.cutLengthMm, line.approvedDrawingNo);
  if (!sm.drawingNo) return null;
  const d = await prisma.approvedDrawing.findFirst({ where: { drawingNo: sm.drawingNo, status: 'APPROVED' }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!d) return null;
  const f = await prisma.drawingFeature.findMany({ where: { drawingId: d.id }, select: { markNo: true, kind: true, count: true, positions: true, diaMm: true, note: true } });
  return f.filter((x) => x.markNo.trim().toUpperCase() === sm.mark).map((x) => ({ kind: x.kind, count: x.count, positions: x.positions, diaMm: x.diaMm ? Number(x.diaMm) : null, note: x.note }));
}

export interface StageScrapIn {
  /** production_entry.entry_id (card entry) just booked. */
  entryId: number;
  cardLineId: number;
  operation: string;
  qty: number;
  machineId: number;
  date: string;
  labourBy: string | null;
  operatorName: string | null;
  contractorPartyId: number | null;
  rejectedPcs?: number;
  rejectReason?: string | null;
  /** Bars used entered for a single-mark cutting save (else estimated). */
  barsUsed?: number | null;
  /** Pre-computed share of a multi-mark save (saveCardEntryForm / split). */
  share?: BarShare | null;
  group?: string | null;
  groupBars?: number | null;
  groupBasis?: string | null;
}

/** The scrap row of a stage entry, worked out but not written (one calculation – the live entry and the re-booking job). */
export interface StageScrapCalc {
  c: CardInfo;
  l: NonNullable<ReturnType<CardInfo['lines']['get']>>;
  stage: ReturnType<typeof scrapStageOf>;
  rej: number;
  reason: string | null;
  kg: number;
  inputKg: number | null;
  outputKg: number | null;
  rejKg: number | null;
  offcutKg: number | null;
  endLossKg: number | null;
  bars: number | null;
  missing: string | null;
  basis: string;
}

/**
 * Work out the scrap row of a stage entry (reads only). `{ note }` = no row for this entry (nothing done, no card line,
 * square bar → keyway bin, other stage without rejected pcs). Never throws for missing data; nothing is guessed.
 */
export async function stageScrapCalc(a: StageScrapIn): Promise<StageScrapCalc | { note: string }> {
  if (!(a.qty > 0) && !((a.rejectedPcs ?? 0) > 0)) return { note: '' };
  const line = await prisma.planCardLine.findUnique({ where: { id: a.cardLineId }, select: { cardId: true } });
  if (!line) return { note: '' };
  const c = await cardInfo(line.cardId);
  const l = c.lines.get(a.cardLineId);
  if (!l) return { note: '' };
  if (!scrapAllowed(c.sectionKey, c.sectionType)) return { note: 'Square bar – pieces go to the keyway bin (G.M. Dalui), no scrap.' };
  const stage = scrapStageOf(a.operation);
  const rej = Math.max(0, Math.floor(a.rejectedPcs ?? 0));
  const reason = rej > 0 ? String(a.rejectReason ?? '').trim().slice(0, 300) || null : null;
  const one = pieceKg(l.cutLengthMm, c.kgPerM);
  let kg = 0;
  let inputKg: number | null = null;
  let outputKg: number | null = null;
  let rejKg: number | null = null;
  let offcutKg: number | null = null;
  let endLossKg: number | null = null;
  let bars: number | null = null;
  let missing: string | null = null;
  let basis: string;
  if (stage === 'CUTTING') {
    let share = a.share ?? null;
    let cutBasis = a.groupBasis ?? null;
    if (!share) {
      const s = await cuttingSplitForCard(c.cardId, [{ cardLineId: l.id, pcs: a.qty, rejectedPcs: rej }], a.barsUsed ?? null);
      share = s?.shares.get(l.id) ?? null;
      cutBasis = s?.basis ?? null;
    }
    if (!share) {
      missing = `size missing – kg/m of ${c.sectionKey} not in the section master`;
      basis = missing;
    } else {
      bars = share.bars;
      inputKg = share.inputKg;
      outputKg = share.outputKg;
      rejKg = share.rejectedKg;
      offcutKg = share.offcutKg;
      endLossKg = share.endLossKg;
      kg = share.scrapKg;
      basis = `${cutBasis ?? ''}${a.share ? ` · this mark ${Math.round(share.share * 1000) / 10} % = ${share.bars} bars, ${share.inputKg} kg in` : ''}`;
    }
  } else {
    let part: PartScrap = { kg: 0, missing: null, basis: '' };
    if (stage === 'HOLING' || stage === 'NOTCHING') {
      const feats = await markFeatures(l);
      const t = thicknessOfSection(c.sectionKey, c.sectionLabel);
      if (stage === 'HOLING' && !holesBookedHere(l.route, a.operation)) part = { kg: 0, missing: null, basis: 'holes booked at the first holing stage of the route' };
      else if (!feats) part = { kg: 0, missing: 'size missing – no approved drawing features for this mark', basis: 'no approved drawing' };
      else part = stage === 'HOLING' ? holeSlugKg(feats, t, a.qty) : notchKg(feats, t, a.qty);
    }
    const rk = rejectedKg(rej, one);
    kg = r3(part.kg + rk.kg);
    rejKg = rej > 0 ? rk.kg : null;
    missing = part.missing ?? rk.missing;
    outputKg = one ? r3(a.qty * one) : null;
    basis = [part.basis, rej > 0 ? rk.basis : ''].filter(Boolean).join(' · ');
    if (stage === 'OTHER' && rej === 0) return { note: '' };
  }
  return { c, l, stage, rej, reason, kg, inputKg, outputKg, rejKg, offcutKg, endLossKg, bars, missing, basis };
}

/**
 * Write the scrap row of a stage entry. Returns a short note for the user ("scrap 1.2 kg booked", "size missing – …",
 * "square bar – keyway bin"). Never throws for missing data; nothing is guessed.
 */
export async function bookStageScrap(a: StageScrapIn, user: AuthUser | { name: string }): Promise<string> {
  const calc = await stageScrapCalc(a);
  if ('note' in calc) return calc.note;
  return (await writeStageScrap(a, calc, user)).note;
}

/** Write a worked-out scrap row (scrap_entries STAGE_AUTO + edit_logs). Returns the row id and the user note. */
export async function writeStageScrap(a: StageScrapIn, calc: StageScrapCalc, user: AuthUser | { name: string }): Promise<{ id: number; note: string }> {
  const { c, l, stage, rej, reason, kg, inputKg, outputKg, rejKg, offcutKg, endLossKg, bars, missing, basis } = calc;
  const doneBy = await doneByText(a);
  const entry = await prisma.cardEntry.findUnique({ where: { id: a.entryId }, select: { machineCode: true } });
  const ref = `Card ${c.cardNo} · entry #${a.entryId}`;
  const remarks = [`${a.operation} ${l.markNo}: ${basis}`, reason ? `rejected ${rej} pcs – ${reason}` : '', missing ?? ''].filter(Boolean).join(' · ').slice(0, 1000);
  const entryDate = new Date(`${a.date}T00:00:00Z`);
  let id: number;
  if (await stageScrapColumns()) {
    const r = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO scrap_entries (entry_date, source, section_key, section_label, card_id, ref, kg, remarks, created_by_name,
        production_entry_id, stage, operation, order_id, mark_no, machine_id, done_by, input_kg, output_kg, rejected_pcs, rejected_kg, reason,
        bars_used, offcut_kg, end_loss_kg, entry_group, group_bars_used, basis, size_missing)
      VALUES (${entryDate}::date, 'STAGE_AUTO', ${c.sectionKey}, ${c.sectionLabel}, ${c.cardId}, ${ref}, ${kg}, ${remarks}, ${user.name},
        ${a.entryId}, ${stage === 'OTHER' ? a.operation.toUpperCase() : stage}, ${a.operation.toUpperCase()}, ${l.orderId}, ${l.markNo.toUpperCase()}, ${a.machineId}, ${doneBy}, ${inputKg}, ${outputKg}, ${rej || null}, ${rejKg}, ${reason},
        ${bars}, ${offcutKg}, ${endLossKg}, ${a.group ?? null}, ${a.groupBars ?? null}, ${basis.slice(0, 1000)}, ${!!missing})
      RETURNING id`);
    id = r[0].id;
  } else {
    const row = await prisma.scrapEntry.create({ data: { entryDate, source: 'STAGE_AUTO', sectionKey: c.sectionKey, sectionLabel: c.sectionLabel, cardId: c.cardId, ref, kg, remarks: `${remarks} · ${entry?.machineCode ?? ''} · ${doneBy ?? ''}`.slice(0, 1000), createdByName: user.name } });
    id = row.id;
  }
  await audit(prisma, user, 'scrap_entries', id, 'ALL_FIELDS', 'NONE (New Record)', { entry: a.entryId, card: c.cardNo, mark: l.markNo, stage, kg, inputKg, outputKg, offcutKg, endLossKg, bars, rejectedPcs: rej, reason, missing, group: a.group ?? null });
  if (missing) return { id, note: `Scrap: ${missing}${rej > 0 && rejKg ? ` (rejected ${rejKg} kg booked)` : ''}.` };
  return { id, note: kg > 0 ? `Scrap ${kg} kg booked (${stage.toLowerCase()}${offcutKg ? `, offcut ${offcutKg} kg to stock` : ''}).` : '' };
}

async function doneByText(a: StageScrapIn): Promise<string | null> {
  if (a.labourBy === 'CONTRACTOR' && a.contractorPartyId) {
    const p = await prisma.partyMaster.findUnique({ where: { id: a.contractorPartyId }, select: { name: true } }).catch(() => null);
    return `Contractor – ${p?.name ?? `#${a.contractorPartyId}`}`;
  }
  const who = a.operatorName ?? null;
  if (a.labourBy === 'INHOUSE') return `In-house${who ? ` – ${who}` : ''}`;
  return who;
}

/** Scrap rows of a group of entries already booked? (re-tap guard: one scrap row per entry). */
export async function scrapBookedFor(entryIds: number[]): Promise<Set<number>> {
  if (!entryIds.length) return new Set();
  if (await stageScrapColumns()) {
    const r = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT production_entry_id AS id FROM scrap_entries WHERE deleted_at IS NULL AND production_entry_id IN (${Prisma.join(entryIds)})`);
    return new Set(r.map((x) => x.id));
  }
  const r = await prisma.scrapEntry.findMany({ where: { source: 'STAGE_AUTO', deletedAt: null }, select: { ref: true } });
  return new Set(r.map((x) => Number(/entry #(\d+)/.exec(x.ref ?? '')?.[1] ?? 0)).filter((n) => entryIds.includes(n)));
}

/** A deleted entry takes its own scrap row(s) with it (soft delete, edit_logs). Returns the rows removed. */
export async function dropEntryScrap(entryId: number, user: AuthUser, reason: string): Promise<number> {
  const rows = (await stageScrapColumns())
    ? await prisma.$queryRaw<{ id: number; kg: number }[]>(sql`SELECT id, kg::float AS kg FROM scrap_entries WHERE deleted_at IS NULL AND production_entry_id = ${entryId}`)
    : (await prisma.scrapEntry.findMany({ where: { source: 'STAGE_AUTO', deletedAt: null, ref: { endsWith: `entry #${entryId}` } }, select: { id: true, kg: true } })).map((r) => ({ id: r.id, kg: Number(r.kg) }));
  for (const r of rows) {
    await prisma.scrapEntry.update({ where: { id: r.id }, data: { deletedAt: new Date() } });
    await audit(prisma, user, 'scrap_entries', r.id, 'deleted_at', null, { kg: r.kg, reason: `Production entry #${entryId} deleted – ${reason}`.slice(0, 500) });
  }
  return rows.length;
}

// ---------------------------------------------------------------- Scrap page

export interface ScrapStageRow extends ScrapRowLite {
  id: number;
  ref: string | null;
  mark: string | null;
  doneBy: string | null;
  outputKg: number | null;
  offcutKg: number | null;
  rejectedPcs: number | null;
  reason: string | null;
  basis: string | null;
  sizeMissing: boolean;
}

/** All scrap rows with stage / order / machine (columns when applied) for the Scrap page totals. */
export async function scrapStageRows(): Promise<{ rows: ScrapStageRow[]; columns: boolean }> {
  const cols = await stageScrapColumns();
  if (!cols) {
    const r = await prisma.scrapEntry.findMany({ where: { deletedAt: null }, orderBy: [{ entryDate: 'desc' }, { id: 'desc' }] });
    return { columns: false, rows: r.map((e) => ({ id: e.id, date: e.entryDate.toISOString().slice(0, 10), source: e.source, stage: e.source === 'CUT_AUTO' ? 'CUTTING' : null, section: e.sectionLabel ?? e.sectionKey, order: null, machine: null, kg: Number(e.kg), inputKg: null, ref: e.ref, mark: null, doneBy: null, outputKg: null, offcutKg: null, rejectedPcs: null, reason: null, basis: e.remarks, sizeMissing: false })) };
  }
  const r = await prisma.$queryRaw<{ id: number; d: string; source: string; stage: string | null; section: string | null; order_id: number | null; machine: string | null; kg: number; input_kg: number | null; output_kg: number | null; offcut_kg: number | null; ref: string | null; mark_no: string | null; done_by: string | null; rejected_pcs: number | null; reason: string | null; basis: string | null; remarks: string | null; size_missing: boolean }[]>(sql`
    SELECT s.id, to_char(s.entry_date, 'YYYY-MM-DD') AS d, s.source, coalesce(s.stage, CASE WHEN s.source = 'CUT_AUTO' THEN 'CUTTING' END) AS stage,
      coalesce(s.section_label, s.section_key) AS section, s.order_id, m.code AS machine, s.kg::float AS kg, s.input_kg::float AS input_kg,
      s.output_kg::float AS output_kg, s.offcut_kg::float AS offcut_kg, s.ref, s.mark_no, s.done_by, s.rejected_pcs, s.reason, s.basis, s.remarks, s.size_missing
    FROM scrap_entries s LEFT JOIN machines m ON m.id = s.machine_id
    WHERE s.deleted_at IS NULL ORDER BY s.entry_date DESC, s.id DESC`);
  return {
    columns: true,
    rows: r.map((x) => ({ id: x.id, date: x.d, source: x.source, stage: x.stage, section: x.section, order: x.order_id ? worksOrderNo(x.order_id) : null, machine: x.machine, kg: x.kg, inputKg: x.input_kg, ref: x.ref, mark: x.mark_no, doneBy: x.done_by, outputKg: x.output_kg, offcutKg: x.offcut_kg, rejectedPcs: x.rejected_pcs, reason: x.reason, basis: x.basis ?? x.remarks, sizeMissing: x.size_missing })),
  };
}

export async function scrapTotals() {
  const { rows, columns } = await scrapStageRows();
  const withIn = rows.filter((r) => r.inputKg && r.inputKg > 0);
  const inKg = withIn.reduce((t, r) => t + (r.inputKg ?? 0), 0);
  return {
    columns,
    rows,
    total: { kg: r3(rows.reduce((t, r) => t + r.kg, 0)), inputKg: r3(inKg), pct: inKg > 0 ? Math.round((withIn.reduce((t, r) => t + r.kg, 0) / inKg) * 10000) / 100 : null, offcutKg: r3(rows.reduce((t, r) => t + (r.offcutKg ?? 0), 0)), sizeMissing: rows.filter((r) => r.sizeMissing).length },
    byStage: scrapTotalsBy(rows, 'stage'),
    bySection: scrapTotalsBy(rows, 'section'),
    byOrder: scrapTotalsBy(rows, 'order'),
    byMachine: scrapTotalsBy(rows, 'machine'),
    byDate: scrapTotalsBy(rows, 'date').slice(0, 31),
  };
}

/**
 * Admin correction of scrap (the only manual scrap, Puja 08-12-2026): + or − kg with a reason, logged in edit_logs.
 * Square bar refused (keyway bin).
 */
export async function adminScrapCorrection(input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can correct scrap.');
  const reason = String(input.reason ?? '').trim().slice(0, 300);
  if (reason.length < 5) throw new UserError('Give the reason for the correction.');
  const kg = Number(input.kg);
  if (!Number.isFinite(kg) || kg === 0 || Math.abs(kg) > 1e6) throw new UserError('Correction kg must be a number (+ adds scrap, − takes it off).');
  const date = String(input.date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new UserError('Date missing.');
  const sectionKey = String(input.sectionKey ?? '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 40) || null;
  const sec = sectionKey ? await prisma.sectionMaster.findUnique({ where: { sectionKey }, select: { sectionType: true, label: true } }) : null;
  if (!scrapAllowed(sectionKey, sec?.sectionType)) throw new UserError('Square bar cut pieces are never scrap – they go to the "Square bar – keyway (G.M. Dalui)" bin.');
  const ref = String(input.ref ?? '').trim().slice(0, 100) || null;
  const orderId = Number(input.orderId) > 0 ? Number(input.orderId) : null;
  let id: number;
  if (await stageScrapColumns()) {
    const r = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO scrap_entries (entry_date, source, section_key, section_label, ref, kg, remarks, created_by_name, reason, order_id, stage)
      VALUES (${new Date(`${date}T00:00:00Z`)}::date, 'ADMIN_CORRECTION', ${sectionKey}, ${sec?.label ?? null}, ${ref}, ${r3(kg)}, ${`Admin correction: ${reason}`}, ${user.name}, ${reason}, ${orderId}, ${String(input.stage ?? '').trim().toUpperCase().slice(0, 20) || null})
      RETURNING id`);
    id = r[0].id;
  } else {
    const row = await prisma.scrapEntry.create({ data: { entryDate: new Date(`${date}T00:00:00Z`), source: 'ADMIN_CORRECTION', sectionKey, sectionLabel: sec?.label ?? null, ref, kg: r3(kg), remarks: `Admin correction: ${reason}`, createdByName: user.name } });
    id = row.id;
  }
  await audit(prisma, user, 'scrap_entries', id, 'ADMIN_CORRECTION', null, { kg: r3(kg), reason, sectionKey, ref, orderId, date });
  return id;
}

// ---------------------------------------------------------------- "Bar card → orders split" check

export interface SplitCheckRow {
  card: string;
  cardId: number;
  save: string;
  date: string;
  barsEntered: number | null;
  orders: string;
  status: 'OK' | 'MISMATCH' | 'NOT BOOKED' | 'OVER CARD';
  detail: string;
}

/**
 * "Bar card → orders split" check: for every cutting save on a bar card the order · mark rows must add up to the card
 * (bars entered for the save; input kg = bars × bar length × kg/m; pieces kg out = pcs × length × kg/m of the entries).
 * Flags: MISMATCH (sum ≠ card), NOT BOOKED (cutting entry without a scrap row), OVER CARD (bars booked > the card's bars).
 */
export async function barSplitCheck(opts: { from?: string | null; /** Rule 241: orders by works order no. (Factory › Scrap); the Maintenance report keeps the PO. */ wo?: boolean } = {}): Promise<{ rows: SplitCheckRow[]; summary: Record<string, number>; columns: boolean }> {
  const columns = await stageScrapColumns();
  const from = opts.from && /^\d{4}-\d{2}-\d{2}$/.test(opts.from) ? new Date(`${opts.from}T00:00:00Z`) : null;
  const allEntries = await prisma.cardEntry.findMany({
    where: { operation: { in: ['CROPPING', 'SHEARING'] }, cardId: { not: null }, cardLineId: { not: null }, qtyMade: { gt: 0 }, ...(from ? { entryDate: { gte: from } } : {}) },
    select: { id: true, cardId: true, cardNo: true, cardLineId: true, qtyMade: true, entryDate: true, remark: true },
    orderBy: { id: 'asc' },
  });
  // Re-booking corrections (STAGE_REBOOK_1012, backlog 3.4) are no cutting save: their scrap rows (group "RB…") re-split
  // the card's figures between order · marks and must add up to 0 – checked below as their own group.
  const entries = allEntries.filter((e) => !String(e.remark ?? '').startsWith(REBOOK_TAG));
  const rows: SplitCheckRow[] = [];
  if (!entries.length) return { rows, summary: { saves: 0 }, columns };
  type S = { id: number; pe: number | null; card_id: number | null; grp: string | null; gbars: number | null; bars: number | null; input_kg: number | null; output_kg: number | null; rejected_kg: number | null; offcut_kg: number | null; end_loss_kg: number | null; kg: number; order_id: number | null; mark_no: string | null };
  const scrap: S[] = columns
    ? await prisma.$queryRaw<S[]>(sql`SELECT id, production_entry_id AS pe, card_id, entry_group AS grp, group_bars_used::float AS gbars, bars_used::float AS bars, input_kg::float AS input_kg, output_kg::float AS output_kg, rejected_kg::float AS rejected_kg, offcut_kg::float AS offcut_kg, end_loss_kg::float AS end_loss_kg, kg::float AS kg, order_id, mark_no
        FROM scrap_entries WHERE deleted_at IS NULL AND source = 'STAGE_AUTO' AND stage = 'CUTTING' AND card_id IN (${Prisma.join([...new Set(allEntries.map((e) => e.cardId!))])})`)
    : [];
  const byEntry = new Map(scrap.filter((s) => s.pe).map((s) => [s.pe!, s]));
  const cards = await cardInfos([...new Set(allEntries.map((e) => e.cardId!))]);
  const orderNos = new Map((await prisma.order.findMany({ where: { id: { in: [...new Set(scrap.map((s) => s.order_id ?? 0))] } }, select: { id: true, poNumber: true } })).map((o) => [o.id, opts.wo ? worksOrderNo(o.id) : o.poNumber]));
  // One save = the scrap group (inline "+ Entry"), else the entry alone.
  const saves = new Map<string, { cardId: number; cardNo: string; date: string; entries: typeof entries; scrap: S[] }>();
  for (const e of entries) {
    const s = byEntry.get(e.id);
    const key = s?.grp ? `G:${s.grp}` : `E:${e.id}`;
    const v = saves.get(key) ?? { cardId: e.cardId!, cardNo: e.cardNo ?? `#${e.cardId}`, date: e.entryDate ? e.entryDate.toISOString().slice(0, 10) : '', entries: [], scrap: [] };
    v.entries.push(e);
    if (s) v.scrap.push(s);
    saves.set(key, v);
  }
  const barsPerCard = new Map<number, number>();
  for (const [key, v] of saves) {
    const c = cards.get(v.cardId);
    const orders = [...new Set(v.scrap.map((s) => `${orderNos.get(s.order_id ?? 0) ?? '–'} · ${s.mark_no ?? '–'}`))].join(', ');
    if (!v.scrap.length || v.scrap.length < v.entries.length) {
      rows.push({ card: v.cardNo, cardId: v.cardId, save: key, date: v.date, barsEntered: null, orders, status: 'NOT BOOKED', detail: `${v.entries.length - v.scrap.length} cutting entr${v.entries.length - v.scrap.length === 1 ? 'y' : 'ies'} without a scrap / split row${columns ? '' : ' (migration 20261214130000_scrap_from_stage_entries not applied)'}` });
      continue;
    }
    const gb = v.scrap[0].gbars;
    const bars = gb ?? v.scrap.reduce((t, s) => t + (s.bars ?? 0), 0);
    barsPerCard.set(v.cardId, (barsPerCard.get(v.cardId) ?? 0) + bars);
    const kgm = c?.kgPerM ?? null;
    const card: Partial<BarCardTotals> = { bars: r3(bars) };
    if (kgm && c) {
      card.inputKg = r3((bars * c.barLengthMm * kgm) / 1000);
      card.outputKg = r3(v.entries.reduce((t, e) => t + (e.qtyMade * (c.lines.get(e.cardLineId!)?.cutLengthMm ?? 0) * kgm) / 1000, 0));
    }
    const chk = checkCardSplit(card, v.scrap.map((s) => ({ bars: s.bars ?? 0, inputKg: s.input_kg ?? 0, outputKg: s.output_kg ?? 0 })));
    // Scrap = kerf / end loss + rejected on every row.
    const rowErr = v.scrap.filter((s) => Math.abs(r3((s.end_loss_kg ?? 0) + (s.rejected_kg ?? 0)) - r3(s.kg)) > 0.001);
    const detail = [...chk.diffs.map((d) => `${SPLIT_FIELD_LABEL[d.field]}: card ${d.card}, orders ${d.orders} (diff ${d.diff})`), ...rowErr.map((s) => `row #${s.id}: scrap ${s.kg} ≠ kerf / end loss + rejected`)].join('; ');
    rows.push({ card: v.cardNo, cardId: v.cardId, save: key, date: v.date, barsEntered: gb, orders, status: chk.ok && !rowErr.length ? 'OK' : 'MISMATCH', detail: detail || `bars ${r3(bars)}, ${card.inputKg ?? '–'} kg in = Σ orders` });
  }
  for (const [cardId, bars] of barsPerCard) {
    const c = cards.get(cardId);
    if (c && c.plannedBars > 0 && bars > c.plannedBars + 0.001) rows.push({ card: c.cardNo, cardId, save: 'card', date: '', barsEntered: r3(bars), orders: '', status: 'OVER CARD', detail: `${r3(bars)} bars booked against ${c.plannedBars} bars on the card` });
  }
  // Re-split groups of the re-booking (moves between order · marks only): every figure adds up to 0 over the group.
  const rb = new Map<string, S[]>();
  for (const s of scrap) if (s.grp?.startsWith('RB')) rb.set(s.grp, [...(rb.get(s.grp) ?? []), s]);
  for (const [grp, ss] of rb) {
    const c = cards.get(ss[0].card_id ?? 0);
    const tol = 0.001 * (ss.length + 1);
    const sums = { bars: r3(ss.reduce((t, s) => t + (s.bars ?? 0), 0)), inputKg: r3(ss.reduce((t, s) => t + (s.input_kg ?? 0), 0)), outputKg: r3(ss.reduce((t, s) => t + (s.output_kg ?? 0), 0)), endLossKg: r3(ss.reduce((t, s) => t + (s.end_loss_kg ?? 0), 0)) };
    const off = Object.entries(sums).filter(([, v]) => Math.abs(v) > tol);
    const orders = [...new Set(ss.map((s) => `${orderNos.get(s.order_id ?? 0) ?? '–'} · ${s.mark_no ?? '–'}`))].join(', ');
    rows.push({ card: c?.cardNo ?? `#${ss[0].card_id}`, cardId: ss[0].card_id ?? 0, save: `${grp} (re-booking)`, date: '', barsEntered: 0, orders, status: off.length ? 'MISMATCH' : 'OK', detail: off.length ? `re-split does not add up to 0: ${off.map(([k, v]) => `${k} ${v}`).join(', ')}` : `re-split between order · marks, adds up to 0 (${ss.length} rows)` });
  }
  const summary: Record<string, number> = { saves: saves.size };
  for (const r of rows) summary[r.status] = (summary[r.status] ?? 0) + 1;
  return { rows: rows.sort((a, b) => (a.status === 'OK' ? 1 : 0) - (b.status === 'OK' ? 1 : 0) || b.date.localeCompare(a.date)), summary, columns };
}
