import 'server-only';
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { putObject, s3Configured } from '@/lib/s3';
import { sectionKey as toSectionKey } from '@/lib/bom/parse';
import { BLACK_OUTPUT, challanKey } from '@/lib/legacy/s6Map';
import { PROVISIONAL_NOTE, checkBill, massBalance, matchReadyStock, monthsBetween, type BillCheck, type MbMonthIn, type MbMonthOut, type MonthReady, type OutMove, type ReadyLot } from '@/lib/finance/readyStock';
import { isRmItem, kgOfQty, monthOf, parseReadyList } from '@/lib/finance/takeover';

// Takeover date + ready-stock list (Puja 05-12-2026, contractor bill check point 9). Admin -> Company profile holds the
// takeover date and the takeover ready-stock list; saving either re-runs the monthly mass balance and the contractor
// bill checks and stores the run. Until both are filled: start 01-04-2025, ready stock from the mass balance only, every
// figure "provisional – takeover date and ready-stock list pending".

const sql = Prisma.sql;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const r1 = (n: number) => Math.round(n * 10) / 10;
const MIGRATION = 'Takeover tables missing – apply migration 20261207140000_takeover_ready_stock on the server (after a DB backup).';
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const m = (e as Error).message ?? '';
    if (/takeover_settings|ready_stock_|contractor_bill_lines/.test(m) && /does not exist|relation/i.test(m)) throw new UserError(MIGRATION);
    throw e;
  }
}
const log = (user: AuthUser, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
  prisma.editLog.create({ data: { tableName, recordId, fieldName, oldValue: oldValue == null ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue), newValue: newValue == null ? null : typeof newValue === 'string' ? newValue : JSON.stringify(newValue), ...auditUser(user) } });

export async function getTakeover() {
  return guard(async () => {
    const [s, lots, run] = await Promise.all([
      prisma.takeoverSettings.findUnique({ where: { id: 1 } }),
      prisma.readyStockLot.aggregate({ where: { active: true }, _count: true, _sum: { kg: true } }),
      prisma.readyStockRun.findFirst({ orderBy: { id: 'desc' } }),
    ]);
    const takeoverDate = ymd(s?.takeoverDate);
    const provisional = !takeoverDate || lots._count === 0;
    return {
      takeoverDate,
      provisionalStart: ymd(s?.provisionalStart) ?? '2025-04-01',
      startDate: takeoverDate ?? ymd(s?.provisionalStart) ?? '2025-04-01',
      provisional,
      list: { lots: lots._count, kg: lots._sum.kg?.toNumber() ?? 0, fileName: s?.listFileName ?? null, by: s?.listUploadedBy ?? null, at: s?.listUploadedAt?.toISOString() ?? null },
      lastRun: run ? { id: run.id, at: run.runAt.toISOString(), by: run.runBy, reason: run.reason, provisional: run.provisional, start: ymd(run.startDate), note: run.note } : null,
    };
  });
}

export async function saveTakeoverDate(input: Record<string, unknown>, user: AuthUser) {
  return guard(async () => {
    const t = String(input.takeoverDate ?? '').trim();
    if (t && !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new UserError('Takeover date: give a date.');
    if (t && t > today()) throw new UserError('The takeover date cannot be in the future.');
    const old = await prisma.takeoverSettings.findUnique({ where: { id: 1 } });
    const d = t ? new Date(`${t}T00:00:00Z`) : null;
    await prisma.takeoverSettings.upsert({ where: { id: 1 }, create: { id: 1, takeoverDate: d, updatedByName: user.name }, update: { takeoverDate: d, updatedByName: user.name, updatedAt: new Date() } });
    await log(user, 'takeover_settings', 1, 'takeover_date', ymd(old?.takeoverDate), t || null);
    const r = await runReadyStockChecks(user, t ? `Takeover date set to ${t}` : 'Takeover date cleared');
    return `Takeover date ${t ? `saved (${t.split('-').reverse().join('-')})` : 'cleared'}. ${r}`;
  });
}

/** Upload of the takeover ready-stock list (Excel / CSV): replaces the active list (old rows kept inactive), then re-runs. */
export async function uploadReadyList(file: File | null, user: AuthUser) {
  return guard(async () => {
    if (!file || !file.size) throw new UserError('Choose the ready-stock list file (Excel / CSV).');
    if (file.size > 10 * 1024 * 1024) throw new UserError('File above 10 MB.');
    const bytes = Buffer.from(await file.arrayBuffer());
    const wb = XLSX.read(bytes, { type: 'buffer' });
    let parsed: ReturnType<typeof parseReadyList> | null = null;
    let lastErr = '';
    for (const name of wb.SheetNames) {
      try {
        parsed = parseReadyList(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: false, blankrows: false }));
        if (parsed.lots.length) break;
      } catch (e) {
        lastErr = (e as Error).message;
      }
    }
    if (!parsed?.lots.length) throw new UserError(lastErr || 'No ready-stock line found in the file.');
    let key: string | null = null;
    if (s3Configured) {
      key = `takeover/ready-stock/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, '_')}`;
      await putObject(key, bytes, file.type || 'application/octet-stream');
    }
    const lots = parsed.lots;
    await prisma.$transaction(async (tx) => {
      await tx.readyStockLot.updateMany({ where: { active: true }, data: { active: false } });
      await tx.readyStockLot.createMany({ data: lots.map((l) => ({ markNo: l.markNo, sectionLabel: l.sectionLabel, sectionKey: toSectionKey(l.sectionLabel), lengthMm: l.lengthMm, pcs: l.pcs, kg: l.kg, orderRef: l.orderRef, remarks: l.remarks, uploadedBy: user.name })) });
      await tx.takeoverSettings.upsert({ where: { id: 1 }, create: { id: 1, listFileKey: key, listFileName: file.name, listUploadedBy: user.name, listUploadedAt: new Date() }, update: { listFileKey: key, listFileName: file.name, listUploadedBy: user.name, listUploadedAt: new Date() } });
    });
    const kg = r1(lots.reduce((t, l) => t + l.kg, 0));
    await log(user, 'ready_stock_lots', 0, 'upload', null, { file: file.name, lots: lots.length, kg, skipped: parsed.skipped.length });
    const r = await runReadyStockChecks(user, `Ready-stock list uploaded (${lots.length} lines)`);
    return `Ready-stock list loaded: ${lots.length} lines, ${kg.toLocaleString('en-IN')} kg${parsed.skipped.length ? ` (${parsed.skipped.length} rows skipped: ${parsed.skipped.slice(0, 3).join('; ')}${parsed.skipped.length > 3 ? ' …' : ''})` : ''}. ${r}`;
  });
}

// ---------------------------------------------------------------- the mass balance (TOTAL steel)

async function monthInputs(start: string): Promise<{ opening: number | null; months: MbMonthIn[]; sources: string[] }> {
  const end = today();
  const months = monthsBetween(start, end);
  const by = new Map<string, MbMonthIn>(months.map((m) => [m, { month: m, purchasesKg: 0, scrapKg: 0, outputKg: 0, readyListKg: 0, closingKg: null }]));
  const sources: string[] = [];
  const safeQ = async <T,>(p: Promise<T>, fb: T, what: string) => {
    try {
      return await p;
    } catch {
      sources.push(`${what}: not loaded`);
      return fb;
    }
  };
  const [pur, scrap, stock, s6, galv] = await Promise.all([
    safeQ(prisma.$queryRaw<{ d: Date; item_name: string | null; qty: number | null; uom: string | null }[]>(sql`SELECT voucher_date AS d, item_name, qty::float AS qty, uom FROM tl_purchase WHERE voucher_date >= ${new Date(`${start}T00:00:00Z`)}`), [], 'Tally T05 purchases'),
    safeQ(prisma.$queryRaw<{ d: Date; qty: number | null; uom: string | null; kg: number | null }[]>(sql`SELECT voucher_date AS d, qty::float AS qty, uom, weight_kg::float AS kg FROM tl_scrap_sales WHERE voucher_date >= ${new Date(`${start}T00:00:00Z`)}`), [], 'Tally scrap sales'),
    safeQ(prisma.$queryRaw<{ d: Date; item_name: string; opening: number | null; closing: number | null; closing_kg: number | null; uom: string | null }[]>(sql`SELECT as_on_date AS d, item_name, opening_qty::float AS opening, closing_qty::float AS closing, closing_weight_kg::float AS closing_kg, uom FROM tl_stock`), [], 'Tally T13 stock'),
    safeQ(prisma.$queryRaw<{ d: Date; challan_key: string | null; kg: number | null }[]>(sql`SELECT move_date AS d, challan_key, kg::float AS kg FROM lg_s6_movement WHERE move_date >= ${new Date(`${start}T00:00:00Z`)} AND move_type IN (${Prisma.join([...BLACK_OUTPUT])})`), [], 'S6 legacy GI-out'),
    safeQ(prisma.$queryRaw<{ d: Date; challan_no: string; kg: number | null }[]>(sql`SELECT challan_date AS d, challan_no, black_wt_kg::float AS kg FROM galv_challans WHERE direction = 'OUT' AND challan_date >= ${new Date(`${start}T00:00:00Z`)}`), [], 'app GI-out challans'),
  ]);
  for (const p of pur) {
    if (!isRmItem(p.item_name)) continue;
    const kg = kgOfQty(p.qty, p.uom);
    const m = by.get(monthOf(ymd(p.d)!));
    if (m && kg) m.purchasesKg += kg;
  }
  for (const s of scrap) {
    const kg = s.kg ?? kgOfQty(s.qty, s.uom);
    const m = by.get(monthOf(ymd(s.d)!));
    if (m && kg) m.scrapKg += kg;
  }
  const s6Keys = new Set(s6.map((x) => x.challan_key).filter(Boolean));
  for (const x of s6) {
    const m = by.get(monthOf(ymd(x.d)!));
    if (m && x.kg) m.outputKg += x.kg;
  }
  for (const g of galv) {
    if (s6Keys.has(challanKey(g.challan_no))) continue; // same challan already in the legacy S6 report
    const m = by.get(monthOf(ymd(g.d)!));
    if (m && g.kg) m.outputKg += g.kg;
  }
  // RM stock at each month end: the latest Tally stock date inside the month, steel items only.
  const rmStock = stock.filter((s) => isRmItem(s.item_name));
  const byDate = new Map<string, typeof rmStock>();
  for (const s of rmStock) byDate.set(ymd(s.d)!, [...(byDate.get(ymd(s.d)!) ?? []), s]);
  const dates = [...byDate.keys()].sort();
  const kgAt = (rows: typeof rmStock, f: 'opening' | 'closing') => rows.reduce((t, s) => t + ((f === 'closing' ? (s.closing_kg ?? kgOfQty(s.closing, s.uom)) : kgOfQty(s.opening, s.uom)) ?? 0), 0);
  for (const m of months) {
    const d = dates.filter((x) => monthOf(x) === m).pop();
    if (d) by.get(m)!.closingKg = r1(kgAt(byDate.get(d)!, 'closing'));
  }
  const before = dates.filter((x) => x < start).pop();
  const firstIn = dates.find((x) => monthOf(x) === monthOf(start));
  const opening = before ? r1(kgAt(byDate.get(before)!, 'closing')) : firstIn ? r1(kgAt(byDate.get(firstIn)!, 'opening')) : null;
  if (!rmStock.length) sources.push('Tally T13 stock: no steel items loaded – mass balance not possible');
  return { opening, months: [...by.values()].map((m) => ({ ...m, purchasesKg: r1(m.purchasesKg), scrapKg: r1(m.scrapKg), outputKg: r1(m.outputKg) })), sources };
}

/** GI-out lines by mark (app challans) matched FIFO to the ready-stock list. */
async function listMatches(start: string) {
  const [lots, items] = await Promise.all([
    prisma.readyStockLot.findMany({ where: { active: true }, orderBy: { id: 'asc' } }),
    prisma.$queryRaw<{ d: Date; challan_no: string; mark_no: string | null; size: string | null; pieces: number; kg: number | null }[]>(sql`
      SELECT c.challan_date AS d, c.challan_no, i.mark_no, i.size, i.pieces, i.weight_kg::float AS kg
      FROM galv_challan_items i JOIN galv_challans c ON c.id = i.challan_id
      WHERE i.direction = 'OUT' AND i.mark_no IS NOT NULL AND c.challan_date >= ${new Date(`${start}T00:00:00Z`)}`).catch(() => []),
  ]);
  if (!lots.length) return [];
  const rl: ReadyLot[] = lots.map((l) => ({ id: l.id, markNo: l.markNo, sectionKey: l.sectionKey, kg: l.kg.toNumber(), pcs: l.pcs }));
  const mv: OutMove[] = items.filter((i) => (i.kg ?? 0) > 0).map((i) => ({ date: ymd(i.d)!, markNo: i.mark_no!, sectionKey: toSectionKey(i.size), kg: i.kg!, pcs: i.pieces || null, ref: i.challan_no }));
  return matchReadyStock(rl, mv);
}

export interface RunResult {
  start: string;
  provisional: boolean;
  opening: number | null;
  months: MbMonthOut[];
  bills: BillCheck[];
  sources: string[];
}

/** Compute the mass balance + bill checks now (nothing stored). */
export async function computeReadyStock(): Promise<RunResult> {
  return guard(async () => {
    const t = await getTakeover();
    const [inp, matches] = await Promise.all([monthInputs(t.startDate), listMatches(t.startDate)]);
    for (const m of matches) {
      const mm = inp.months.find((x) => x.month === monthOf(m.date));
      if (mm) mm.readyListKg = r1((mm.readyListKg ?? 0) + m.kg);
    }
    const months = massBalance(inp.opening, inp.months);
    if (t.provisional) for (const m of months) m.note = [m.note, PROVISIONAL_NOTE].filter(Boolean).join(' · ');
    const mr: MonthReady[] = months.map((m) => ({ month: m.month, readyKg: m.readyKg, outputKg: m.outputKg }));
    const bills = await prisma.accContractorBill.findMany({ where: { deletedAt: null, wageMonth: { gte: new Date(`${t.startDate.slice(0, 7)}-01T00:00:00Z`) } }, orderBy: { wageMonth: 'asc' } });
    const lines = bills.length ? await prisma.contractorBillLine.findMany({ where: { billId: { in: bills.map((b) => b.id) } }, orderBy: [{ billId: 'asc' }, { lineNo: 'asc' }] }) : [];
    const checks = bills.map((b) => {
      const ls = lines.filter((l) => l.billId === b.id);
      const wm = ymd(b.wageMonth)!;
      const endOfMonth = new Date(Date.UTC(Number(wm.slice(0, 4)), Number(wm.slice(5, 7)), 0)).toISOString().slice(0, 10);
      const from = ymd(ls.find((l) => l.periodFrom)?.periodFrom) ?? `${wm.slice(0, 7)}-01`;
      const to = ymd(ls.find((l) => l.periodTo)?.periodTo) ?? endOfMonth;
      const c = checkBill(
        { billNo: b.billNo, partyName: b.partyName, periodFrom: from, periodTo: to, lines: ls.length ? ls.map((l) => ({ description: l.description, uom: l.uom, qty: l.qty?.toNumber() ?? null, rate: l.rate?.toNumber() ?? null, amount: l.amount?.toNumber() ?? null })) : [{ description: 'Bill total (lines not entered)', uom: null, qty: null, rate: null, amount: b.amount.toNumber() }] },
        mr,
        t.provisional,
      );
      if (!ls.length) c.note = ['GAP: bill lines (kg) not in the Tally data – bill cannot be checked against ready stock', c.note].filter(Boolean).join(' · ');
      return c;
    });
    return { start: t.startDate, provisional: t.provisional, opening: inp.opening, months, bills: checks, sources: inp.sources };
  });
}

/** Re-run and store (on save of the takeover date / list, or by hand). */
export async function runReadyStockChecks(user: AuthUser, reason: string): Promise<string> {
  const r = await computeReadyStock();
  const ready = r.months.reduce((t, m) => t + (m.readyKg ?? 0), 0);
  const note = [r.provisional ? PROVISIONAL_NOTE : null, ...r.sources].filter(Boolean).join(' · ') || null;
  const run = await prisma.readyStockRun.create({ data: { runBy: user.name, reason, startDate: new Date(`${r.start}T00:00:00Z`), provisional: r.provisional, months: r.months as unknown as Prisma.InputJsonValue, bills: r.bills as unknown as Prisma.InputJsonValue, note } });
  return `Mass balance and contractor bill checks re-run (run #${run.id}, from ${r.start.split('-').reverse().join('-')}${r.provisional ? ', provisional' : ''}): ${r1(ready).toLocaleString('en-IN')} kg from ready stock, ${r.bills.length} bill(s) checked.`;
}

