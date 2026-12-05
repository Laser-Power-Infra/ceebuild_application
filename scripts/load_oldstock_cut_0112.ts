// R102 – one-time "as on date" load: old stock already cut, production (cutting) done 01-12-2026
// (Puja mail 04-12-2026; Satya's mail 02-12-2026 "Required Part Drawings"; data in
// scripts/data/oldstock_cut_0112.json = the mail's JSON attachment, unchanged).
//
// DRY RUN (default) – writes NOTHING, makes the reconciliation report:
//   node --env-file=.env --conditions=react-server --import tsx scripts/load_oldstock_cut_0112.ts
//        [--file scripts/data/oldstock_cut_0112.json] [--out scratch/oldstock_cut_0112_dryrun.xlsx]
//        [--map UPCL-AKS=123 --map UPCL-Laser=124 ...] [--machine CODE]
//
// APPLY – only after Puja approves the dry-run report, and after the DB backup:
//   ... same command ... --apply --by <admin username> [--confirm-excess] [--skip-problems]
//
// Each booking goes through the app's own Production Entry save (saveDaily): the same BOM /
// cutting-plan mapping, gates and edit_logs as an entry typed on the phone. Source OLD_STOCK,
// shift A, operator Satya, date 01-12-2026. Bars used are taken off the store stock line of the
// section + bar length; a remnant marked "→ store" becomes an offcut line, a scrap remnant is
// logged with its kg. Lines already loaded (same remark) are skipped, so a second run adds nothing.
// Lines that cannot be booked as written (e.g. LCC cleats "150–350, ≈120 pcs" with no length
// per piece) are reported, never guessed.
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { parseLine, splitByBalance, type OldStockLine, type ParsedLine } from '../src/lib/planning/oldStockCutLoad';

const DATE = '2026-12-01';
const TAG = 'Old stock already cut 01-12-2026';
const REMARK = `${TAG} (Satya mail 02-12-2026 "Required Part Drawings", Puja mail 04-12-2026) – locked, never re-mapped`;

const argv = process.argv.slice(2);
const arg = (k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const args = (k: string) => argv.flatMap((a, i) => (a === k && argv[i + 1] ? [argv[i + 1]] : []));
const flag = (k: string) => argv.includes(k);

/** How each sheet label is looked up among live orders (client / end client / project / PO). */
const ALIAS: Record<string, { all: string[]; not?: string[] }> = {
  Lanarsy: { all: ['lanarsy'] },
  LCC: { all: ['lcc'] },
  'UPCL-AKS': { all: ['upcl', 'aks'] },
  'UPCL-Laser': { all: ['upcl'], not: ['aks'] },
};

interface Booking {
  line: ParsedLine;
  label: string;
  orderId: number | null;
  poNumber: string;
  sectionKey: string;
  sectionLabel: string;
  lengthMm: number;
  pieces: number;
  splitNote: string;
  basis: string;
  marks: string;
  allocated: number;
  excess: number;
  kg: number | null;
  gate: string;
  problem: string | null;
  result: string;
}

async function main() {
  const { prisma } = await import('../src/lib/prisma');
  const { previewDaily, saveDaily } = await import('../src/modules/production/server/dailyEntry');
  const apply = flag('--apply');
  const file = arg('--file') ?? 'scripts/data/oldstock_cut_0112.json';
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { done: OldStockLine[]; pending: OldStockLine[] };
  const lines = data.done.map((l, i) => parseLine(l, i + 1));

  // ---- orders
  const live = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true, client: true, endClient: true, project: true } });
  const forced = new Map(args('--map').map((m) => [m.split('=')[0].trim(), Number(m.split('=')[1])] as const));
  const hay = (o: (typeof live)[number]) => [o.client, o.endClient, o.project, o.poNumber].filter(Boolean).join(' ').toLowerCase();
  const candidates = (label: string) => {
    if (forced.has(label)) return live.filter((o) => o.id === forced.get(label));
    const a = ALIAS[label];
    if (!a) return [];
    return live.filter((o) => a.all.every((w) => hay(o).includes(w)) && !(a.not ?? []).some((w) => hay(o).includes(w)));
  };
  // Of the candidates, the ones whose BOM has the section at that cut length.
  const { bomLines } = await import('../src/modules/production/server/dailyEntry');
  const bomCache = new Map<number, Awaited<ReturnType<typeof bomLines>>>();
  const bomOf = async (id: number) => {
    if (!bomCache.has(id)) bomCache.set(id, await bomLines(prisma, id));
    return bomCache.get(id)!;
  };
  async function resolve(label: string, key: string, len: number): Promise<{ id: number | null; po: string; why: string | null }> {
    const c = candidates(label);
    if (!c.length) return { id: null, po: '', why: `No live order found for "${label}" – give --map ${label}=<order id>` };
    if (c.length === 1 && forced.has(label)) return { id: c[0].id, po: c[0].poNumber, why: null };
    const fit: typeof c = [];
    for (const o of c) if ((await bomOf(o.id)).lines.some((l) => l.sectionKey === key && l.lengthMm === len)) fit.push(o);
    if (fit.length === 1) return { id: fit[0].id, po: fit[0].poNumber, why: null };
    if (!fit.length) return { id: null, po: '', why: `"${label}": no order with ${key} at ${len} mm in its BOM (candidates ${c.map((o) => `#${o.id} ${o.poNumber}`).join(', ')}) – give --map` };
    return { id: null, po: '', why: `"${label}": ${fit.length} orders have ${key} at ${len} mm (${fit.map((o) => `#${o.id} ${o.poNumber}`).join(', ')}) – give --map` };
  }

  // ---- machine (cutting)
  const mCode = arg('--machine');
  const machine = await prisma.machine.findFirst({ where: mCode ? { code: mCode } : { active: true, operation: 'CROPPING' }, orderBy: { code: 'asc' } });
  if (!machine) throw new Error(mCode ? `Machine ${mCode} not found` : 'No active CROPPING machine – give --machine CODE');

  // ---- user (apply only)
  let user: { id: number; username: string; name: string; role: 'Admin' } | null = null;
  if (apply) {
    const by = arg('--by');
    const u = by ? await prisma.user.findUnique({ where: { username: by } }) : null;
    if (!u || u.role !== 'Admin' || !u.isActive) throw new Error('--apply needs --by <active Admin username> (the person loading; Satya is recorded as operator).');
    user = { id: u.id, username: u.username, name: u.name, role: 'Admin' };
  }

  // ---- bookings
  const out: Booking[] = [];
  const preview = async (orderId: number, key: string, len: number, pcs: number) =>
    previewDaily({ orderId, machineId: machine.id, operation: machine.operation, date: DATE, shift: 'A', sectionKey: key, lengthMm: len, pieces: pcs, source: 'OLD_STOCK' });
  for (const line of lines) {
    if (line.problem || !line.sectionKey) {
      out.push({ line, label: '', orderId: null, poNumber: '', sectionKey: line.sectionKey ?? '', sectionLabel: line.sectionLabel, lengthMm: 0, pieces: 0, splitNote: '', basis: '', marks: '', allocated: 0, excess: 0, kg: null, gate: '', problem: line.problem, result: 'NOT BOOKED – problem' });
      continue;
    }
    for (const g of line.groups) {
      const res = await Promise.all(g.orders.map((lb) => resolve(lb, g.sectionKey!, g.lengthMm)));
      let shares = [g.pieces];
      let splitNote = '';
      if (g.orders.length > 1 && res.every((r) => r.id)) {
        // Several orders on one line with one count: each takes up to its open BOM balance (in sheet order).
        const bal: number[] = [];
        for (const r of res) {
          try {
            const p = await preview(r.id!, g.sectionKey!, g.lengthMm, g.pieces);
            bal.push(p.allocated);
          } catch {
            bal.push(0);
          }
        }
        shares = splitByBalance(g.pieces, bal);
        splitNote = `Auto split by open BOM balance (${g.orders.map((o, i) => `${o} ${shares[i]}`).join(', ')}) – confirm`;
      }
      const targets = g.orders.length > 1 ? g.orders.map((lb, i) => ({ lb, r: res[i], pcs: shares[i] ?? 0 })) : [{ lb: g.orders[0], r: res[0], pcs: g.pieces }];
      for (const t of targets) {
        if (t.pcs <= 0 && g.orders.length > 1) continue;
        const b: Booking = { line, label: t.lb, orderId: t.r.id, poNumber: t.r.po, sectionKey: g.sectionKey!, sectionLabel: g.sectionLabel, lengthMm: g.lengthMm, pieces: t.pcs, splitNote, basis: '', marks: '', allocated: 0, excess: 0, kg: null, gate: '', problem: t.r.why, result: '' };
        if (b.orderId) {
          try {
            const p = await preview(b.orderId, b.sectionKey, b.lengthMm, b.pieces);
            b.basis = p.basis;
            b.marks = p.split.map((s) => `${s.markNo} ×${s.pieces}`).join(', ');
            b.allocated = p.allocated;
            b.excess = p.excess;
            b.kg = p.totalKg;
            b.gate = [...p.cuttingHeld, ...p.planHold.map((h) => `plan hold: ${h}`)].join('; ');
            if (p.basis === 'MANUAL') b.problem = 'BOM of the order not loaded – would be "Manual – to be mapped"';
          } catch (e) {
            b.problem = (e as Error).message;
          }
        }
        b.result = b.problem ? 'NOT BOOKED – problem' : b.excess > 0 ? `WOULD BOOK – ${b.excess} pcs beyond BOM balance (needs --confirm-excess)` : 'WOULD BOOK';
        out.push(b);
      }
    }
  }

  // ---- stock lines (one per JSON line: bars taken once, even when the line feeds several orders)
  const stockRows: Record<string, unknown>[] = [];
  const stockPlan: { line: ParsedLine; stockId: number | null; kgPerM: number | null }[] = [];
  for (const line of lines) {
    if (!line.sectionKey || !line.stockLengthMm) {
      stockRows.push({ 'JSON line': line.idx, 'Sheet stock line': line.stockLine, Section: line.sectionLabel, 'Bar length': '–', Bars: line.bars, 'Store line': '–', 'In store': '', Result: 'Bar length not given' });
      stockPlan.push({ line, stockId: null, kgPerM: null });
      continue;
    }
    const rows = await prisma.rmStoreStock.findMany({ where: { active: true, sectionKey: line.sectionKey, lengthMm: line.stockLengthMm }, orderBy: [{ qty: 'desc' }] });
    const enough = rows.find((r) => r.qty >= line.bars) ?? null;
    const have = rows.reduce((s, r) => s + r.qty, 0);
    const w = data.done[line.idx - 1];
    const pcsLen = line.groups.reduce((s, g) => s + g.pieces * g.lengthMm, 0);
    const kgPerM = w.weight_kg && pcsLen ? (w.weight_kg / pcsLen) * 1000 : null;
    stockPlan.push({ line, stockId: enough?.id ?? null, kgPerM });
    const off = line.remnant.offcutMm;
    const scr = line.remnant.scrapMm;
    stockRows.push({
      'JSON line': line.idx,
      'Sheet stock line': line.stockLine,
      Section: line.sectionLabel,
      'Bar length': line.stockLengthMm,
      Bars: line.bars,
      'Store line': enough ? `#${enough.id}${enough.reservedIndentNo ? ` (reserved ${enough.reservedIndentNo})` : ''}${enough.notToCut ? ' NOT TO BE CUT' : ''}` : rows.length ? rows.map((r) => `#${r.id}×${r.qty}`).join(', ') : '–',
      'In store': have,
      Result: enough ? `take ${line.bars} bar(s)` : `SHORT – ${have} in store, ${line.bars} used (store line not reduced; check the stock)`,
      Remnant: line.remnant.text,
      'Offcut to store': off ? `${off} mm × ${line.bars}` : '',
      'Scrap kg': scr && kgPerM ? Math.round(((scr * line.bars) / 1000) * kgPerM * 100) / 100 : '',
    });
  }

  // ---- report
  const report = (results: Booking[]) => {
    const wb = XLSX.utils.book_new();
    const ok = results.filter((b) => !b.problem);
    const sum = [
      { Item: 'Mode', Value: apply ? 'APPLY' : 'DRY RUN – nothing written' },
      { Item: 'File', Value: file },
      { Item: 'DONE lines in file', Value: data.done.length },
      { Item: 'PENDING lines in file (not cut – stay mapped, nothing booked)', Value: data.pending.length },
      { Item: 'Bookings (order × section × cut length)', Value: results.length },
      { Item: 'Bookable', Value: ok.length },
      { Item: 'With a problem (not booked)', Value: results.length - ok.length },
      { Item: 'Pieces bookable', Value: ok.reduce((s, b) => s + b.pieces, 0) },
      { Item: 'kg bookable (standard kg/m)', Value: Math.round(ok.reduce((s, b) => s + (b.kg ?? 0), 0)) },
      { Item: 'kg in the file (DONE lines)', Value: Math.round(data.done.reduce((s, l) => s + (l.weight_kg ?? 0), 0)) },
      { Item: 'Machine', Value: `${machine.code} (${machine.operation})` },
      { Item: 'Production date / shift / operator', Value: `${DATE} / A / Satya` },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sum), 'Summary');
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        results.map((b) => ({
          'JSON line': b.line.idx,
          'Sheet stock line': b.line.stockLine,
          Order: b.label,
          'Order id': b.orderId ?? '',
          PO: b.poNumber,
          Section: b.sectionLabel,
          'Cut length': b.lengthMm || '',
          Pieces: b.pieces || '',
          kg: b.kg ?? '',
          Basis: b.basis,
          'Marks (split)': b.marks,
          'Within BOM': b.allocated,
          'Beyond BOM': b.excess,
          'Gate / hold': b.gate,
          Split: b.splitNote,
          Problem: b.problem ?? '',
          Result: b.result,
        })),
      ),
      'Bookings',
    );
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stockRows), 'Stock');
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(data.pending.map((l) => ({ 'Sheet stock line': l.stock_line, Section: l.section, Order: l.order, Item: l.item, 'Cut length': l.piece_length_mm, Pieces: l.pieces, kg: l.weight_kg ?? '', Status: 'Not cut – stays mapped, nothing booked' }))),
      'Pending (not cut)',
    );
    const f = arg('--out') ?? `scratch/oldstock_cut_0112_${apply ? 'apply' : 'dryrun'}.xlsx`;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    XLSX.writeFile(wb, f);
    return f;
  };

  if (!apply) {
    const f = report(out);
    const bad = out.filter((b) => b.problem).length;
    console.log(`DRY RUN – nothing written. ${out.length} bookings, ${out.length - bad} bookable, ${bad} with a problem. Report: ${f}`);
    return;
  }

  // ---- APPLY
  const problems = out.filter((b) => b.problem);
  if (problems.length && !flag('--skip-problems')) throw new Error(`${problems.length} booking(s) have a problem – fix (--map) or re-run with --skip-problems to load the rest. Nothing written.`);
  if (out.some((b) => !b.problem && b.excess > 0) && !flag('--confirm-excess')) throw new Error('Some bookings go beyond the BOM balance – check the report, then re-run with --confirm-excess. Nothing written.');
  const already = await prisma.dailyProductionEntry.findMany({ where: { entryDate: new Date(`${DATE}T00:00:00Z`), source: 'OLD_STOCK', remarks: { startsWith: TAG } }, select: { orderId: true, sectionKey: true, lengthMm: true, pieces: true } });
  const done = new Set(already.map((a) => `${a.orderId}|${a.sectionKey}|${a.lengthMm}|${a.pieces}`));
  for (const b of out) {
    if (b.problem) {
      b.result = 'SKIPPED – problem';
      continue;
    }
    const k = `${b.orderId}|${b.sectionKey}|${b.lengthMm}|${b.pieces}`;
    if (done.has(k)) {
      b.result = 'ALREADY LOADED – skipped';
      continue;
    }
    try {
      const r = await saveDaily(
        { orderId: b.orderId, machineId: machine.id, operation: machine.operation, date: DATE, shift: 'A', sectionKey: b.sectionKey, lengthMm: b.lengthMm, pieces: b.pieces, source: 'OLD_STOCK', operatorName: 'Satya', remarks: REMARK, confirmExcess: flag('--confirm-excess'), overrideReason: b.gate ? `${TAG}: work already done before the gate (Puja mail 04-12-2026)` : '' },
        null,
        user!,
      );
      b.result = `LOADED – daily entry #${r.id} (${r.basis}, marks ${r.marks.join(', ') || '–'})`;
      done.add(k);
    } catch (e) {
      b.result = `FAILED – ${(e as Error).message}`;
    }
  }
  // Stock: only for lines whose every booking loaded, once per line.
  for (const sp of stockPlan) {
    const mine = out.filter((b) => b.line === sp.line);
    if (!mine.length || !mine.every((b) => b.result.startsWith('LOADED'))) continue;
    const L = sp.line;
    await prisma.$transaction(async (tx) => {
      if (sp.stockId) {
        const st = await tx.rmStoreStock.findUnique({ where: { id: sp.stockId } });
        if (st && st.qty >= L.bars) {
          const qty = st.qty - L.bars;
          await tx.rmStoreStock.update({ where: { id: st.id }, data: { qty, active: qty > 0, updatedByName: user!.name } });
          await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: st.id, fieldName: 'qty', oldValue: String(st.qty), newValue: `${qty} (${L.bars} bar(s) cut – ${TAG}, sheet line ${L.stockLine})`, userId: user!.id, userName: user!.name } });
        }
      }
      if (L.remnant.offcutMm && L.sectionKey) {
        const off = await tx.rmStoreStock.create({ data: { section: L.sectionLabel, sectionKey: L.sectionKey, lengthMm: L.remnant.offcutMm, qty: L.bars, kind: 'OFFCUT', note: `Remnant of ${TAG} (sheet line ${L.stockLine})`, createdByName: user!.name } });
        await tx.editLog.create({ data: { tableName: 'rm_store_stock', recordId: off.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ section: L.sectionLabel, lengthMm: L.remnant.offcutMm, qty: L.bars, kind: 'OFFCUT', source: TAG }), userId: user!.id, userName: user!.name } });
      }
      if (L.remnant.scrapMm && sp.kgPerM) {
        const kg = Math.round(((L.remnant.scrapMm * L.bars) / 1000) * sp.kgPerM * 100) / 100;
        await tx.editLog.create({ data: { tableName: 'scrap_from_cutting', recordId: L.stockLine, fieldName: 'scrap_kg', oldValue: null, newValue: `${kg} kg – ${L.sectionLabel} ${L.remnant.scrapMm} mm × ${L.bars} (${TAG})`, userId: user!.id, userName: user!.name } });
      }
    });
  }
  const f = report(out);
  const n = (p: string) => out.filter((b) => b.result.startsWith(p)).length;
  console.log(`APPLIED. Loaded ${n('LOADED')}, already loaded ${n('ALREADY')}, skipped ${n('SKIPPED')}, failed ${n('FAILED')}. Report: ${f}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
