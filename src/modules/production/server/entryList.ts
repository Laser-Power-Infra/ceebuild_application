import 'server-only';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { machineDayTotals, MANUAL_LABEL, matchManual, SOURCE_LABELS, type EntrySource } from '@/lib/planning/dailyEntry';
import { rankCardLines, type ListFilters } from '@/lib/planning/entryDetails';
import { OPERATION_LABELS, type Operation } from '@/lib/planning/machines';
import { bomLines, listDaily } from './dailyEntry';
import { orderMarkStages } from './dailyPlan';
import type { EntryList, EntryListRow, UnmappedEntry } from '../dailyPlanTypes';

// Production entry list (Puja build guide 01-12-2026 msg 3, outputs): entries of a date range from the
// card-based production_entry table, plus the earlier order-first daily entries (daily_production_entries)
// of the same range; filters machine / order; pieces and MT per machine per day; done vs pending per
// mark of the order; Excel. And the "Other / Manual – to be mapped" entries with their mapping candidates.

const sql = Prisma.sql;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const opText = (op: string) => OPERATION_LABELS[op as Operation] ?? op;

export async function listEntries(f: ListFilters): Promise<EntryList> {
  const rows = await prisma.$queryRaw<(Omit<EntryListRow, 'origin' | 'wtKg' | 'status'> & { unitWt: number | null; bomWt: number | null; kgPerM: number | null; unplanned: boolean; mapStatus: string | null })[]>(sql`
    SELECT e.entry_id AS id, to_char(coalesce(e.entry_date, (e.entered_at + interval '330 minutes')::date), 'YYYY-MM-DD') AS date, e.shift,
      e.machine_code AS "machineCode", e.operation, e.card_no AS "cardNo", o.id AS "orderId", o.po_number AS "poNumber",
      coalesce(l.mark_no, bp.mark_no, e.manual_mark_no) AS "markNo", coalesce(c.section_label, sm.label, e.section_key) AS "sectionLabel",
      coalesce(l.cut_length_mm, e.length_mm) AS "lengthMm", e.qty_made AS qty, e.material_source AS source, e.operator_name AS "operatorName",
      e.remark, e.photo_key AS "photoKey", e.entered_by AS "enteredBy", e.entered_at AS "enteredAt", e.split_group AS "splitGroup", e.map_note AS "mapNote",
      e.unplanned, e.map_status AS "mapStatus", l.unit_wt_kg::float AS "unitWt", bp.unit_wt_kg::float AS "bomWt", sm.kg_per_m::float AS "kgPerM"
    FROM production_entry e
      LEFT JOIN production_card_line l ON l.card_line_id = e.card_line_id
      LEFT JOIN production_card c ON c.card_id = e.card_id
      LEFT JOIN bom_pieces bp ON bp.id = e.mapped_bom_line_id
      LEFT JOIN orders o ON o.id = coalesce(e.order_id, l.order_id)
      LEFT JOIN section_master sm ON sm.section_key = coalesce(c.section_key, e.section_key, bp.section_key)
    WHERE coalesce(e.entry_date, (e.entered_at + interval '330 minutes')::date) BETWEEN ${f.from}::date AND ${f.to}::date
      ${f.machineId ? sql`AND e.machine_id = ${f.machineId}` : sql``}
      ${f.orderId ? sql`AND coalesce(e.order_id, l.order_id) = ${f.orderId}` : sql``}
    ORDER BY 2 DESC, e.entry_id DESC LIMIT 3000`);
  const out: EntryListRow[] = rows.map(({ unitWt, bomWt, kgPerM, unplanned, mapStatus, ...r }) => {
    const uw = unitWt ?? bomWt ?? (kgPerM !== null && r.lengthMm ? (r.lengthMm * kgPerM) / 1000 : null);
    return {
      ...r,
      enteredAt: r.enteredAt ? new Date(r.enteredAt as unknown as Date).toISOString() : null,
      origin: 'CARD',
      status: mapStatus === 'MANUAL' ? (r.orderId ? 'MANUAL' : 'OTHER') : mapStatus === 'MAPPED' ? 'MAPPED' : unplanned ? 'OTHER' : 'CARD',
      wtKg: uw === null ? null : r3(uw * r.qty),
    };
  });
  // Earlier entries (order-first screen of 30-11-2026) of the same range.
  const old = await listDaily({ from: f.from, to: f.to, machineId: f.machineId, orderId: f.orderId });
  for (const r of old.rows)
    out.push({
      id: r.id,
      date: r.date,
      shift: r.shift,
      machineCode: r.machineCode,
      operation: r.operation,
      cardNo: null,
      orderId: r.orderId,
      poNumber: r.poNumber,
      markNo: r.marks,
      sectionLabel: r.sectionLabel,
      lengthMm: r.lengthMm,
      qty: r.pieces,
      source: r.source,
      operatorName: r.operatorName,
      remark: r.remarks,
      photoKey: r.photoKey,
      enteredBy: r.createdByName,
      enteredAt: null,
      splitGroup: null,
      mapNote: r.mapNote,
      origin: 'OLD',
      status: r.status === 'MANUAL' ? 'MANUAL' : 'MAPPED',
      wtKg: r.wtKg,
    });
  out.sort((a, b) => b.date.localeCompare(a.date) || (b.enteredAt ?? '').localeCompare(a.enteredAt ?? ''));
  const unmapped = await prisma.cardEntry.count({ where: { mapStatus: 'MANUAL', ...(f.orderId ? { orderId: f.orderId } : {}) } });
  return {
    filters: f,
    rows: out,
    totals: machineDayTotals(out.map((r) => ({ date: r.date, machineCode: r.machineCode, pieces: r.qty, kg: r.wtKg }))),
    marks: f.orderId ? await orderMarkStages(f.orderId) : null,
    oldProgress: f.orderId ? old.progress : null,
    unmapped: unmapped + old.unmapped,
  };
}

const statusText = (s: EntryListRow['status']) => (s === 'CARD' ? 'Card' : s === 'MANUAL' ? MANUAL_LABEL : s === 'MAPPED' ? 'Mapped' : 'Other (not planned)');

/** Excel of the list: entries, pieces + MT per machine per day, done vs pending per mark (order filter). */
export async function entriesWorkbook(f: ListFilters): Promise<Buffer> {
  const l = await listEntries(f);
  const wb = XLSX.utils.book_new();
  const head = ['Date', 'Shift', 'Machine', 'Operation', 'Card', 'PO', 'Mark', 'Section', 'Cut length mm', 'Pieces', 'Wt kg', 'Material source', 'Operator', 'Status', 'Remark', 'Entered by', 'Entered at', 'Photo', 'Table'];
  const aoa = [
    head,
    ...l.rows.map((r) => [r.date, r.shift ?? '', r.machineCode, opText(r.operation), r.cardNo ?? '', r.poNumber ?? '', r.markNo ?? '', r.sectionLabel ?? '', r.lengthMm ?? '', r.qty, r.wtKg ?? '', SOURCE_LABELS[r.source as EntrySource] ?? r.source ?? '', r.operatorName ?? '', statusText(r.status), r.remark ?? '', r.enteredBy ?? '', r.enteredAt ? new Date(r.enteredAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '', r.photoKey ? 'yes' : '', r.origin === 'OLD' ? 'earlier daily entry' : 'production entry']),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Entries');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Date', 'Machine', 'Entries', 'Pieces', 'MT', 'Weight incomplete'], ...l.totals.map((t) => [t.date, t.machineCode, t.entries, t.pieces, t.mt, t.kgMissing ? 'yes' : ''])]), 'Per machine per day');
  if (l.marks?.length) {
    const rows: (string | number)[][] = [['Mark', 'Section', 'Required', 'Stage', 'Done nos', 'Done kg', 'Balance nos', 'Balance kg', 'Cards']];
    for (const m of l.marks) for (const s of m.stages) rows.push([m.markNo, m.section ?? '', m.required, s.label, s.doneNos, s.doneKg ?? '', s.balanceNos, s.balanceKg ?? '', m.cards.join(', ')]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Done vs pending');
  }
  if (l.oldProgress?.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Mark', 'Section', 'Length mm', 'BOM qty', 'Cut done', 'Pending', 'Manual (to be mapped)'], ...l.oldProgress.map((p) => [p.markNo, p.sectionKey ?? '', p.lengthMm ?? '', p.required, p.done, p.pending, p.manual])]), 'Cutting vs BOM (all)');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}

/** "Other / Manual – to be mapped" entries with the card lines and BOM marks they can be mapped to. */
export async function unmappedEntries(orderId: number | null): Promise<UnmappedEntry[]> {
  const ents = await prisma.cardEntry.findMany({ where: { mapStatus: 'MANUAL', ...(orderId ? { orderId } : {}) }, orderBy: { id: 'asc' }, take: 300 });
  if (!ents.length) return [];
  const orderIds = [...new Set(ents.map((e) => e.orderId).filter((x): x is number => !!x))];
  const [orders, lines] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, poNumber: true } }),
    prisma.planCardLine.findMany({
      where: { card: { plan: { status: 'RELEASED' } }, ...(orderIds.length && ents.every((e) => e.orderId) ? { orderId: { in: orderIds } } : {}) },
      include: { card: { select: { cardNo: true, sectionKey: true, sectionLabel: true } } },
      orderBy: { id: 'desc' },
      take: 2000,
    }),
  ]);
  const po = new Map(orders.map((o) => [o.id, o.poNumber]));
  const cands = lines.map((l) => ({ cardLineId: l.id, orderId: l.orderId, markNo: l.markNo, cutLengthMm: l.cutLengthMm, sectionKey: l.card.sectionKey, ops: ((l.processRoute as { op: string }[]) ?? []).map((r) => r.op), balance: l.plannedPcs, cardNo: l.cardNo, poNumber: l.poNumber, sectionLabel: l.card.sectionLabel ?? l.card.sectionKey }));
  const boms = new Map<number, Awaited<ReturnType<typeof bomLines>>>();
  for (const oid of orderIds) boms.set(oid, await bomLines(prisma, oid));
  return ents.map((e) => {
    const ranked = rankCardLines({ orderId: e.orderId, markNo: e.manualMarkNo, lengthMm: e.lengthMm, sectionKey: e.sectionKey, operation: e.operation }, cands).slice(0, 8);
    const bom = e.orderId ? (boms.get(e.orderId)?.lines ?? []).filter((b) => !b.boughtOut) : [];
    const match = e.manualMarkNo && e.lengthMm ? matchManual(e.manualMarkNo, e.lengthMm, bom) : null;
    const bomCands = bom
      .filter((b) => b.id === match?.line?.id || (e.lengthMm && b.lengthMm !== null && Math.abs(b.lengthMm - e.lengthMm) <= 1) || (e.manualMarkNo && b.markNo.toUpperCase().replace(/\s+/g, '') === e.manualMarkNo.replace(/\s+/g, '')))
      .sort((a, b) => Number(b.id === match?.line?.id) - Number(a.id === match?.line?.id))
      .slice(0, 12);
    return {
      id: e.id,
      date: e.entryDate ? e.entryDate.toISOString().slice(0, 10) : e.enteredAt.toISOString().slice(0, 10),
      shift: e.shift,
      machineCode: e.machineCode,
      operation: e.operation,
      orderId: e.orderId,
      poNumber: e.orderId ? (po.get(e.orderId) ?? null) : null,
      manualMarkNo: e.manualMarkNo,
      sectionKey: e.sectionKey,
      lengthMm: e.lengthMm,
      qty: e.qtyMade,
      remark: e.remark,
      operatorName: e.operatorName,
      enteredBy: e.enteredBy,
      photoKey: e.photoKey,
      bomLoaded: e.orderId ? (boms.get(e.orderId)?.lines.length ?? 0) > 0 : false,
      suggestion: match?.note ?? null,
      cardLines: ranked.map((c) => ({ cardLineId: c.cardLineId, cardNo: c.cardNo, poNumber: c.poNumber, markNo: c.markNo, cutLengthMm: c.cutLengthMm, sectionLabel: c.sectionLabel, planned: c.balance, why: c.why })),
      bomLines: bomCands.map((b) => ({ bomLineId: b.id, markNo: b.markNo, section: b.section ?? b.sectionKey, lengthMm: b.lengthMm, qty: b.qty, suggested: b.id === match?.line?.id })),
    };
  });
}

/**
 * Auto-map (user 04-12-2026: "entries given by Satya have not been mapped"): every "Other / Manual – to be mapped"
 * entry with ONE confident match is mapped in the backend – a released card line of the same order with the same
 * mark AND cut length (±1 mm), else the single BOM line of that mark + length. Anything ambiguous stays on the
 * mapping screen with the reason. Mapping only books production to the order / mark (never money).
 */
export async function autoMapManualEntries(user: import('@/lib/auth/server').AuthUser, orderId: number | null = null): Promise<{ mapped: number; left: number; notes: string[] }> {
  const rows = await unmappedEntries(orderId);
  const { mapManualEntry } = await import('./dailyPlan');
  let mapped = 0;
  const notes: string[] = [];
  for (const e of rows) {
    const sure = e.cardLines.filter((c) => /\bmark\b/.test(c.why) && c.why.includes('length'));
    const bom = e.bomLines.filter((b) => b.suggested);
    const target = sure.length === 1 ? { cardLineId: sure[0].cardLineId } : !sure.length && bom.length === 1 ? { bomLineId: bom[0].bomLineId } : null;
    if (!target) {
      notes.push(`#${e.id}: ${sure.length > 1 ? `${sure.length} card lines match` : e.suggestion ?? 'no confident match'} – map by hand.`);
      continue;
    }
    try {
      await mapManualEntry({ entryId: e.id, ...target }, user);
      mapped++;
    } catch (err) {
      notes.push(`#${e.id}: ${(err as Error).message}`);
    }
  }
  return { mapped, left: rows.length - mapped, notes };
}
