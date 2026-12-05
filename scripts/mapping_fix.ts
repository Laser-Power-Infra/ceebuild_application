// R93–R96 mapping fix for all unmapped / short-supply production entries (Puja 05-12-2026).
// Schema map: docs/mapping-fix-schema.md. Short supplies: scripts/data/shortages.json.
//
// DRY RUN (default) – writes NOTHING, makes reports/mapping-fix-<date>.xlsx (one sheet per step):
//   node --env-file=.env --conditions=react-server --import tsx scripts/mapping_fix.ts [--out reports/x.xlsx]
//
// APPLY – only after Puja approves the dry-run report, and after the DB backup:
//   ... scripts/mapping_fix.ts --apply --by <admin username>
//
// Rules: an entry is never deleted – it is mapped, or sent to Puja's approval list ("Which order / mark?").
// Lines locked under the 02-12 rule (old stock already given for production) are never re-mapped.
// R95 match order: a) open BOM lines of all open orders incl. additional-supply lot lines → b) stock reuse plan
// (stock allocations) → c) HO instruction mails → d) short-supply mails; several = earliest due date (others listed).
// Mails are listed for reading (no AI call in this script); they map only through a lot in shortages.json.
// Every change: edit_logs (user system:mapping-fix via the --by Admin, rule tag in the text).
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { MAP_FIX_USER, isLocked, matchEntry, mentionsInstruction, mentionsShortage, needsFix, type Candidate } from '../src/lib/planning/mappingFix';
import { sectionKey } from '../src/lib/bom/parse';
import { FAB_FALLBACK_CAT, galvPerKgBlack, rmRateOn } from '../src/lib/costing/poProgress';

const sql = Prisma.sql;
const argv = process.argv.slice(2);
const arg = (k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const apply = argv.includes('--apply');
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase().replace(/\s+/g, '');

interface ShortageCfg {
  key: string;
  order: { poLike?: string; invoiceNo?: string; orderId?: number };
  invoiceRef: string;
  receivedAt?: string;
  receivedOn?: string;
  cause: 'WRONG_INDENT' | 'DISPATCH_SHORT';
  causeNote?: string;
  bomRev?: string;
  indentNo?: string | null;
  indentMissing?: string;
  lines: { markNo: string; section: string; lengthMm: number; qtyShort: number; note?: string }[];
  entries?: { entryId: number; mark: string | null; note?: string }[];
  balanceCheck?: { poLike: string; sets: number; note: string };
}

async function main() {
  const { prisma } = await import('../src/lib/prisma');
  const { bomLines } = await import('../src/modules/production/server/dailyEntry');
  const { listAddlLots, createAddlLot, mapEntryToLot, setLotCostLines, setMapSource } = await import('../src/modules/production/server/addlSupply');
  const { allRates } = await import('../src/modules/costing/server/master');

  let user: { id: number; username: string; name: string; role: 'Admin' } | null = null;
  if (apply) {
    const by = arg('--by');
    const u = by ? await prisma.user.findUnique({ where: { username: by } }) : null;
    if (!u || u.role !== 'Admin' || !u.isActive) throw new Error('--apply needs --by <active Admin username>.');
    user = { id: u.id, username: u.username, name: `${MAP_FIX_USER} (${u.name})`, role: 'Admin' };
  }
  const cfg = JSON.parse(fs.readFileSync(arg('--shortages') ?? 'scripts/data/shortages.json', 'utf8')) as { shortages: ShortageCfg[] };
  const sheets: Record<string, Record<string, unknown>[]> = { 'Auto-mapped': [], 'Multiple matches': [], 'No match (to Puja)': [], 'Locked (02-12)': [], 'Daily entries (manual)': [], 'Shortages found': [], 'Instruction mails': [], 'Additional-supply lots': [], 'BOM revisions to apply': [], 'Cost lines': [], 'Balance check': [] };

  // ---- 1. entries to fix
  const ents = await prisma.cardEntry.findMany({
    where: { OR: [{ mapStatus: 'MANUAL' }, { AND: [{ cardLineId: null }, { mapStatus: null }] }, { remark: { startsWith: 'Other (not planned)' } }, { remark: { contains: 'instruction', mode: 'insensitive' } }, { remark: { contains: 'as per mail', mode: 'insensitive' } }, { remark: { contains: 'puja', mode: 'insensitive' } }] },
    orderBy: { id: 'asc' },
  });
  const fix = ents.map((e) => ({ e, why: needsFix({ id: e.id, mapStatus: e.mapStatus, orderId: e.orderId, manualMarkNo: e.manualMarkNo, remark: e.remark, cardLineId: e.cardLineId }) }));
  for (const { e } of fix.filter((f) => !f.why && isLocked(f.e.remark))) sheets['Locked (02-12)'].push({ Entry: e.id, Remark: e.remark, Result: 'Locked under the 02-12 rule – never re-mapped' });
  const todo = fix.filter((f) => f.why);

  // ---- 3a. shortages: lots from shortages.json (resolve the original order)
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true, deliveryDue: true, state: true, docket: { select: { deliveryState: true } } } });
  const lotPlans: { cfg: ShortageCfg; orderId: number | null; poNumber: string; problem: string | null }[] = [];
  for (const s of cfg.shortages) {
    let orderId = s.order.orderId ?? null;
    let problem: string | null = null;
    if (!orderId && s.order.invoiceNo) {
      const inv = await prisma.invoice.findFirst({ where: { invoiceNo: s.order.invoiceNo }, select: { orderId: true } });
      orderId = inv?.orderId ?? null;
    }
    if (!orderId && s.order.poLike) {
      const c = orders.filter((o) => o.poNumber.toUpperCase().includes(s.order.poLike!.toUpperCase()));
      if (c.length === 1) orderId = c[0].id;
      else problem = c.length ? `Invoice ${s.order.invoiceNo ?? '–'} not in the app; ${c.length} orders match "${s.order.poLike}" (${c.map((o) => o.poNumber).join(', ')}) – set order.orderId in shortages.json` : `No order matches "${s.order.poLike}"`;
    }
    lotPlans.push({ cfg: s, orderId, poNumber: orders.find((o) => o.id === orderId)?.poNumber ?? '', problem });
  }

  // ---- 1b. shortage + instruction mails (order mail threads, last 30 days for instructions)
  const threads = await prisma.orderMailThread.findMany({ where: { removed: false }, select: { id: true, orderId: true, threadId: true, subject: true, lastDate: true, category: true, order: { select: { poNumber: true } } } });
  const since = new Date(Date.now() - 30 * 86400_000);
  for (const t of threads) {
    if (mentionsShortage(t.subject)) sheets['Shortages found'].push({ Order: t.order.poNumber, Subject: t.subject, 'Last mail': ymd(t.lastDate), Thread: `https://mail.google.com/mail/#all/${t.threadId}`, 'In shortages.json': lotPlans.some((l) => l.orderId === t.orderId) ? 'yes' : 'NO – add it (marks, qty short, invoice, BOM rev)' });
    if (mentionsInstruction(t.subject) && t.lastDate && t.lastDate >= since) sheets['Instruction mails'].push({ Order: t.order.poNumber, Subject: t.subject, 'Last mail': ymd(t.lastDate), Thread: `https://mail.google.com/mail/#all/${t.threadId}` });
  }

  // ---- 2. candidates
  const cands: Candidate[] = [];
  const done = await prisma.$queryRaw<{ order_id: number; mark: string; pcs: number }[]>(sql`SELECT order_id, upper(btrim(mark_no)) AS mark, coalesce(sum(pieces),0)::int AS pcs FROM production_entries WHERE operation IN ('CROPPING','SHEARING') GROUP BY 1, 2`);
  const D = new Map(done.map((d) => [`${d.order_id}|${up(d.mark)}`, d.pcs]));
  const bomByOrder = new Map<number, Awaited<ReturnType<typeof bomLines>>['lines']>();
  for (const o of orders) {
    const b = await bomLines(prisma, o.id);
    bomByOrder.set(o.id, b.lines);
    for (const l of b.lines) {
      if (l.boughtOut || !l.sectionKey || !l.lengthMm) continue;
      const pending = Math.max(0, Math.round(l.qty) - (D.get(`${o.id}|${up(l.markNo)}`) ?? 0));
      if (pending > 0) cands.push({ source: 'a', orderId: o.id, poNumber: o.poNumber, markNo: l.markNo, sectionKey: l.sectionKey, lengthMm: l.lengthMm, pending, due: ymd(o.deliveryDue), bomLineId: l.id, ref: `BOM line #${l.id}` });
    }
  }
  const lots = (await listAddlLots(null)) ?? [];
  for (const lot of lots) {
    const o = orders.find((x) => x.id === lot.orderId);
    for (const l of lot.lines) if (l.qtyShort - l.done > 0) cands.push({ source: 'a', orderId: lot.orderId, poNumber: lot.poNumber, markNo: `${l.markNo}/${lot.lotNo}`, sectionKey: l.sectionKey, lengthMm: l.lengthMm, pending: l.qtyShort - l.done, due: ymd(o?.deliveryDue ?? null), lotLineId: l.id, ref: `Additional supply ${lot.lotNo} line #${l.id}` });
  }
  const allocs = await prisma.stockAllocation.findMany({ where: { status: { in: ['PENDING', 'APPROVED'] } } });
  for (const a of allocs) {
    const o = orders.find((x) => x.id === a.orderId);
    if (!o) continue;
    const bl = (bomByOrder.get(a.orderId) ?? []).find((l) => up(l.markNo) === up(a.markNo));
    cands.push({ source: 'b', orderId: a.orderId, poNumber: o.poNumber, markNo: a.markNo, sectionKey: a.sectionKey, lengthMm: a.cutLengthMm, pending: a.pcs, due: ymd(o.deliveryDue), bomLineId: bl?.id ?? null, ref: `Stock reuse plan #${a.id} (${a.status})` });
  }

  // Entries forced to a lot by shortages.json (e.g. entry #10 → Assam lot).
  const forced = new Map<number, { cfg: ShortageCfg; mark: string | null; note?: string }>();
  for (const s of cfg.shortages) for (const fe of s.entries ?? []) forced.set(fe.entryId, { cfg: s, mark: fe.mark, note: fe.note });

  // ---- 2. match
  type Plan = { entryId: number; action: 'LOT' | 'BOM' | 'CARD' | 'ASK'; target: number | null; source: string; proposal: string; options: string[] };
  const plans: Plan[] = [];
  for (const { e, why } of todo) {
    const row = { Entry: e.id, Date: ymd(e.entryDate) ?? ymd(e.enteredAt), By: e.enteredBy, Machine: e.machineCode, Operation: e.operation, Section: e.sectionKey, 'Cut length': e.lengthMm, Pcs: e.qtyMade, 'Order on entry': orders.find((o) => o.id === e.orderId)?.poNumber ?? '', 'Typed mark': e.manualMarkNo, Remark: e.remark, Why: why };
    const f = forced.get(e.id);
    if (f) {
      const lp = lotPlans.find((l) => l.cfg.key === f.cfg.key);
      const lot = lots.find((l) => l.orderId === lp?.orderId && l.invoiceRef === f.cfg.invoiceRef);
      const opts = f.cfg.lines.map((l) => `${l.markNo} (${l.section} × ${l.lengthMm}, ${l.qtyShort} short${l.note ? `, ${l.note}` : ''})`);
      if (f.mark) {
        const line = lot?.lines.find((l) => l.markNo === f.mark!.toUpperCase());
        sheets['Auto-mapped'].push({ ...row, 'Mapped to': `Additional supply ${lot?.lotNo ?? `(lot to create: ${f.cfg.key})`} ${f.mark}`, Source: `shortages.json ${f.cfg.key}`, Note: f.note ?? '' });
        plans.push({ entryId: e.id, action: 'LOT', target: line?.id ?? null, source: `R93 lot ${f.cfg.key} mark ${f.mark}`, proposal: f.mark, options: opts });
      } else {
        sheets['No match (to Puja)'].push({ ...row, Question: `Additional supply ${f.cfg.key}: M1 or M2? (Satya to confirm)`, Options: opts.join(' | '), Note: f.note ?? '' });
        plans.push({ entryId: e.id, action: 'ASK', target: null, source: `R93 lot ${f.cfg.key}`, proposal: `additional supply ${f.cfg.key} – which mark?`, options: opts });
      }
      continue;
    }
    // An entry already on an order matches only within that order (a typed order is never moved).
    const pool = e.orderId ? cands.filter((c) => c.orderId === e.orderId) : cands;
    const m = matchEntry({ sectionKey: e.sectionKey, lengthMm: e.lengthMm, pcs: e.qtyMade }, pool);
    const fmt = (c: Candidate) => `${c.poNumber} ${c.markNo} (${c.sectionKey} × ${c.lengthMm}, pending ${c.pending}, due ${c.due ?? '–'}) – ${c.ref}`;
    if (m.kind === 'NONE') {
      const near = pool.filter((c) => c.sectionKey.toUpperCase() === (e.sectionKey ?? '').toUpperCase()).slice(0, 8);
      sheets['No match (to Puja)'].push({ ...row, Question: 'Which order / mark?', Reason: m.note, Options: near.map(fmt).join(' | ') || '–' });
      plans.push({ entryId: e.id, action: 'ASK', target: null, source: 'R95 no match', proposal: '', options: near.map((c) => `${c.lotLineId ? `lot:${c.lotLineId}` : c.bomLineId ? `bom:${c.bomLineId}` : '–'} ${fmt(c)}`) });
      continue;
    }
    const c = m.chosen!;
    const target = c.lotLineId ? { action: 'LOT' as const, id: c.lotLineId } : c.bomLineId ? { action: 'BOM' as const, id: c.bomLineId } : null;
    const sheet = m.kind === 'ONE' ? 'Auto-mapped' : 'Multiple matches';
    sheets[sheet].push({ ...row, 'Mapped to': fmt(c), Source: `${c.source}) ${c.ref}`, Others: m.others.map(fmt).join(' | '), Note: m.note });
    if (!target) plans.push({ entryId: e.id, action: 'ASK', target: null, source: c.ref, proposal: fmt(c), options: [] });
    else plans.push({ entryId: e.id, action: target.action, target: target.id, source: `R95 ${c.source}) ${c.ref}`, proposal: fmt(c), options: m.others.map(fmt) });
  }

  // Daily production entries saved "Manual – to be mapped" (other entry table): mapped per order by the existing path.
  const daily = await prisma.dailyProductionEntry.findMany({ where: { status: 'MANUAL' }, orderBy: { id: 'asc' } });
  for (const d of daily) sheets['Daily entries (manual)'].push({ Entry: `D-${d.id}`, Date: ymd(d.entryDate), Order: orders.find((o) => o.id === d.orderId)?.poNumber ?? d.orderId, Section: d.sectionKey, 'Cut length': d.lengthMm, Pcs: d.pieces, Mark: d.manualMarkNo, Locked: isLocked(d.remarks) ? 'yes – never re-mapped' : '', Action: isLocked(d.remarks) ? 'none' : 'map to the order BOM (Map now path) – left manual with the reason if no BOM match' });

  // ---- 3. lots, cost lines, BOM revisions, balance check
  const rates = await allRates();
  const sm = await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, label: true } });
  const kgm = (k: string) => sm.find((x) => x.sectionKey === k)?.kgPerM.toNumber() ?? null;
  const costFor = (s: ShortageCfg, orderId: number) => {
    const o = orders.find((x) => x.id === orderId);
    const state = (o?.docket.deliveryState ?? o?.state ?? '').toUpperCase();
    const out: { head: string; kg: number | null; rate: number | null; rateRef: string | null; amount: number | null; note: string | null }[] = [];
    let totalKg = 0;
    for (const l of s.lines) {
      const k = sectionKey(l.section) ?? '';
      const m = kgm(k);
      const kg = m === null ? null : Math.round(l.qtyShort * (l.lengthMm / 1000) * m * 1000) / 1000;
      if (kg !== null) totalKg += kg;
      const r = rmRateOn(rates, k, today);
      out.push({ head: `Material ${l.markNo} (${l.section} × ${l.lengthMm} × ${l.qtyShort})`, kg, rate: r?.value ?? null, rateRef: r ? `RM_RATE ${r.subject} from ${r.effectiveFrom}` : null, amount: kg !== null && r ? Math.round(kg * r.value * 100) / 100 : null, note: kg === null ? `kg/m of ${k} missing in the section master` : r ? 'R51: if cut from old stock, the lower of today and the old PO rate applies' : 'RM rate missing in the Costing Master' });
    }
    const fab = rates.filter((r) => r.kind === 'FAB_RATE' && r.subject === FAB_FALLBACK_CAT && r.effectiveFrom <= today).sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
    out.push({ head: 'Cutting / fabrication', kg: totalKg, rate: fab?.value ?? null, rateRef: fab ? `FAB_RATE ${fab.subject} from ${fab.effectiveFrom}` : null, amount: fab ? Math.round(totalKg * fab.value * 100) / 100 : null, note: fab ? null : 'FAB_RATE missing' });
    const g = galvPerKgBlack(rates, today);
    out.push({ head: 'Galvanising (incl. zinc, transport)', kg: totalKg, rate: g.missing ? null : g.value, rateRef: g.rates.map((x) => `${x.kind} ${x.subject}`).join(', ') || null, amount: g.missing ? null : Math.round(totalKg * g.value * 100) / 100, note: g.missing ? 'GI cost master incomplete' : null });
    const fr = rates.filter((r) => r.kind === 'FREIGHT_MT' && r.subject === state && r.effectiveFrom <= today).sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
    out.push({ head: `Freight to ${state || '–'}`, kg: totalKg, rate: fr?.value ?? null, rateRef: fr ? `FREIGHT_MT ${fr.subject} from ${fr.effectiveFrom}` : null, amount: fr ? Math.round((totalKg / 1000) * fr.value * 100) / 100 : null, note: fr ? 'master Rs/MT × kg (no freight bill yet)' : `Destination state missing / no FREIGHT_MT for ${state || 'the state'} – freight not included` });
    return out;
  };
  for (const lp of lotPlans) {
    const s = lp.cfg;
    const existing = lots.find((l) => l.orderId === lp.orderId && l.invoiceRef === s.invoiceRef);
    sheets['Additional-supply lots'].push({ Key: s.key, Order: lp.poNumber || '–', Invoice: s.invoiceRef, Received: `${s.receivedAt ?? ''} ${s.receivedOn ?? ''}`.trim(), Cause: s.cause, 'Root cause': s.indentMissing ?? s.causeNote ?? '', 'BOM rev': s.bomRev ?? '', Lines: s.lines.map((l) => `${l.markNo} ${l.section} × ${l.lengthMm} × ${l.qtyShort}`).join(' | '), 'Pcs short': s.lines.reduce((a, l) => a + l.qtyShort, 0), Status: lp.problem ? `PROBLEM – ${lp.problem}` : existing ? `exists ${existing.lotNo}: ${existing.progress.done} of ${existing.progress.short} done` : 'WOULD CREATE', Billing: 'Follows the client PO terms – flagged to Puja' });
    if (lp.orderId) {
      for (const c of costFor(s, lp.orderId)) sheets['Cost lines'].push({ Lot: s.key, Order: lp.poNumber, Head: c.head, kg: c.kg ?? '–', Rate: c.rate ?? '–', 'Rate source': c.rateRef ?? '–', Amount: c.amount ?? '–', Note: c.note ?? '' });
      // Corrected BOM rev: balance sets of this order + other open orders with the same drawing / section pieces.
      const mine = bomByOrder.get(lp.orderId) ?? [];
      const dwgs = new Set(mine.map((l) => l.drawingNo).filter((x): x is string => !!x));
      for (const o of orders) {
        const b = bomByOrder.get(o.id) ?? [];
        const same = o.id === lp.orderId || b.some((l) => l.drawingNo && dwgs.has(l.drawingNo));
        if (!same) continue;
        for (const l of s.lines) {
          const has = b.some((x) => up(x.markNo) === up(l.markNo) && x.lengthMm === l.lengthMm);
          sheets['BOM revisions to apply'].push({ Lot: s.key, Order: o.poNumber, 'Same order': o.id === lp.orderId ? 'yes (balance sets)' : 'no – same drawing', Mark: l.markNo, 'In current BOM': has ? 'yes' : 'NO', Action: has ? 'none' : `Upload the corrected BOM (${s.bomRev ?? 'new rev'}) with ${l.markNo} – BOM change goes through the normal BOM check` });
        }
      }
    }
    if (s.balanceCheck) {
      const bo = orders.filter((o) => o.poNumber.toUpperCase().includes(s.balanceCheck!.poLike.toUpperCase()));
      for (const o of bo) {
        const b = bomByOrder.get(o.id) ?? [];
        for (const l of s.lines) {
          const bl = b.find((x) => up(x.markNo) === up(l.markNo));
          sheets['Balance check'].push({ Order: o.poNumber, Mark: l.markNo, 'BOM qty': bl ? Math.round(bl.qty) : '–', 'Cut (BOM mark)': D.get(`${o.id}|${up(l.markNo)}`) ?? 0, 'Lot pieces booked as': `${l.markNo}/<lot no> – not counted here`, Result: 'No double count: lot pieces carry the lot tag', Note: s.balanceCheck.note });
        }
      }
    }
  }

  const write = (suffix: string) => {
    const wb = XLSX.utils.book_new();
    const summary = [
      { Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing written' },
      { Item: 'Production entries looked at', Value: ents.length },
      { Item: 'To fix', Value: todo.length },
      ...Object.entries(sheets).map(([k, v]) => ({ Item: k, Value: v.length })),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Summary');
    for (const [k, v] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(v.length ? v : [{ '': 'none' }]), k.slice(0, 31));
    const f = arg('--out') ?? `reports/mapping-fix-${today}${suffix}.xlsx`;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    XLSX.writeFile(wb, f);
    return f;
  };

  if (!apply) {
    console.log(`DRY RUN – nothing written. To fix ${todo.length}; auto ${sheets['Auto-mapped'].length}, several ${sheets['Multiple matches'].length}, to Puja ${sheets['No match (to Puja)'].length}; lots ${lotPlans.length}. Report: ${write('')}`);
    return;
  }

  // ---- APPLY
  const { createApprovalRequest } = await import('../src/modules/approvalRequests/server');
  const { mapManualEntry } = await import('../src/modules/production/server/dailyPlan');
  const { mapManualEntries } = await import('../src/modules/production/server/dailyEntry');
  const results: Record<string, unknown>[] = [];
  // Lots first (so forced entries find their line), with cost lines.
  for (const lp of lotPlans) {
    if (!lp.orderId) {
      results.push({ Step: 'Lot', Key: lp.cfg.key, Result: `SKIPPED – ${lp.problem}` });
      continue;
    }
    const s = lp.cfg;
    const r = await createAddlLot({ orderId: lp.orderId, invoiceRef: s.invoiceRef, receivedAt: s.receivedAt, receivedOn: s.receivedOn, cause: s.cause, causeNote: s.causeNote, bomRev: s.bomRev, indentNo: s.indentNo ?? null, indentMissing: s.indentMissing, lines: s.lines.map((l) => ({ markNo: l.markNo, sectionKey: sectionKey(l.section) ?? up(l.section), sectionLabel: l.section, lengthMm: l.lengthMm, qtyShort: l.qtyShort, note: l.note ?? null })) }, user!);
    await setLotCostLines(r.id, costFor(s, lp.orderId), user!);
    results.push({ Step: 'Lot', Key: s.key, Result: `${r.created ? 'CREATED' : 'EXISTS'} ${r.lotNo}` });
  }
  const lotsNow = (await listAddlLots(null)) ?? [];
  for (const p of plans) {
    try {
      if (p.action === 'LOT') {
        let id = p.target;
        if (!id) {
          const f = forced.get(p.entryId)!;
          const lp = lotPlans.find((l) => l.cfg.key === f.cfg.key);
          id = lotsNow.find((l) => l.orderId === lp?.orderId && l.invoiceRef === f.cfg.invoiceRef)?.lines.find((l) => l.markNo === (f.mark ?? '').toUpperCase())?.id ?? null;
        }
        if (!id) throw new Error('lot line not found');
        const r = await mapEntryToLot(p.entryId, id, p.source, user!);
        results.push({ Step: 'Map', Entry: p.entryId, Result: `MAPPED – ${r.note}` });
      } else if (p.action === 'BOM' || p.action === 'CARD') {
        const r = await mapManualEntry({ entryId: p.entryId, ...(p.action === 'BOM' ? { bomLineId: p.target } : { cardLineId: p.target }) }, user!);
        await setMapSource(p.entryId, p.source);
        results.push({ Step: 'Map', Entry: p.entryId, Result: `MAPPED – ${r.note}` });
      } else {
        const e = todo.find((t) => t.e.id === p.entryId)!.e;
        await createApprovalRequest({ type: 'ENTRY_MAPPING', orderId: e.orderId, reason: `R95 mapping fix: ${p.source}`, payload: { entryId: e.id, section: e.sectionKey, lengthMm: e.lengthMm, pcs: e.qtyMade, proposal: p.proposal, options: p.options.slice(0, 20) } }, user!);
        results.push({ Step: 'To Puja', Entry: p.entryId, Result: 'Approval request "Which order / mark?" created' });
      }
    } catch (err) {
      results.push({ Step: 'Map', Entry: p.entryId, Result: `FAILED – ${(err as Error).message}` });
    }
  }
  for (const oid of [...new Set(daily.filter((d) => !isLocked(d.remarks)).map((d) => d.orderId))]) {
    const r = await mapManualEntries(oid, user!).catch((e: Error) => ({ error: e.message }));
    results.push({ Step: 'Daily entries', Order: orders.find((o) => o.id === oid)?.poNumber ?? oid, Result: JSON.stringify(r).slice(0, 300) });
  }
  sheets['Apply results'] = results;
  console.log(`APPLIED. ${results.filter((r) => String(r.Result).startsWith('MAPPED')).length} mapped, ${results.filter((r) => r.Step === 'To Puja').length} to Puja, ${results.filter((r) => String(r.Result).startsWith('FAILED')).length} failed. Report: ${write('-apply')}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
