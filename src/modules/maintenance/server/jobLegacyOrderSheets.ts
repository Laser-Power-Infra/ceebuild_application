// Old order sheets (Puja 21-12-2026: "these are all old sheets, extract suitable data and connect to the requisite data"):
// 1 ORDER TO EXEC – ORDER BOOKING SHEET (CSV): client PO no. -> our Tally SO no. (CB-SO/…). For an app order with that
//   PO no. (poNoKey, else a saved ref alias) the SO no. is saved as an order ref alias (source LEGACY_BOOKING_SHEET), so
//   Tally sales vouchers carrying only our SO no. link to the client PO by the alias rule. An SO no. already saved on
//   another order is reported, never moved. PO not in the app = reported.
// 2 SUPPLY HISTORY – ORDER HISTORY (CSV): POs 2004–2016 into lg_old_order_history (reference only, never orders).
// Undo = aliases / rows of the run.
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { poNoKey } from '@/lib/orders/poNumber';
import { gateDate } from '@/lib/accounts/gateInward';

export const LEGACY_ORDER_SHEET_FILES = { booking: 'Order booking sheet.csv', history: 'Order history.csv' } as const;
const sql = Prisma.sql;
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const ok = (v: string) => (v && !/^#(N\/A|REF!|VALUE!)/.test(v) ? v : '');

function rowsOf(buf: Buffer) {
  const wb = XLSX.read(buf, { type: 'buffer', raw: true });
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: null, raw: false }).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/\s+/g, ' ').trim().toUpperCase(), s(v)])));
}

export async function runLegacyOrderSheets(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx)!;
  const bFile = ctx.files[LEGACY_ORDER_SHEET_FILES.booking];
  const hFile = ctx.files[LEGACY_ORDER_SHEET_FILES.history];
  if (!bFile && !hFile) throw new Error(`Upload ${LEGACY_ORDER_SHEET_FILES.booking} and / or ${LEGACY_ORDER_SHEET_FILES.history} first.`);
  const { prisma } = await import('@/lib/prisma');

  const booking: Record<string, unknown>[] = [];
  let aliasNew = 0, noOrder = 0, clash = 0, already = 0;
  if (bFile) {
    const orders = await prisma.order.findMany({ select: { id: true, poNumber: true } });
    const byKey = new Map<string, number>();
    for (const o of orders) byKey.set(poNoKey(o.poNumber), o.id);
    const aliases = await prisma.$queryRaw<{ k: string; id: number }[]>(sql`SELECT alias_key AS k, order_id AS id FROM order_ref_aliases`);
    const aliasOf = new Map(aliases.map((a) => [a.k, a.id]));
    const seen = new Set<string>();
    for (const r of rowsOf(bFile)) {
      const po = ok(r['PARTY PO NO']);
      const so = ok(r['TALLY ORDER NO']);
      if (!po || !so) continue;
      const pk = poNoKey(po), sk = poNoKey(so);
      if (!pk || !sk || seen.has(`${pk}|${sk}`)) continue;
      seen.add(`${pk}|${sk}`);
      const orderId = byKey.get(pk) ?? aliasOf.get(pk) ?? null;
      const base = { po, so, project: ok(r['PROJECT_DETAILS']), party: ok(r['PARTY NAME']), qty: ok(r['QTY']), unit: ok(r['UM']) };
      if (!orderId) {
        noOrder += 1;
        booking.push({ ...base, order: '–', result: 'PO not in the app (old / supply history)' });
        continue;
      }
      const on = aliasOf.get(sk);
      if (on === orderId) {
        already += 1;
        booking.push({ ...base, order: orderId, result: 'SO no. already saved on this order' });
        continue;
      }
      if (on && on !== orderId) {
        clash += 1;
        booking.push({ ...base, order: orderId, result: `SO no. already saved on order #${on} – not moved, check` });
        continue;
      }
      aliasNew += 1;
      if (ctx.apply) {
        await prisma.$executeRaw(sql`INSERT INTO order_ref_aliases (order_id, alias, alias_key, source, set_by_name) VALUES (${orderId}, ${so}, ${sk}, 'LEGACY_BOOKING_SHEET', ${user.name}) ON CONFLICT (alias_key) DO NOTHING`);
        await prisma.$executeRaw(sql`INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_id, user_name)
          VALUES ('order_ref_aliases', ${orderId}, 'alias', NULL, ${`${so} (old order booking sheet, PO ${po})`}, ${user.id}, ${user.name})`);
        aliasOf.set(sk, orderId);
      }
      booking.push({ ...base, order: orderId, result: ctx.apply ? 'SO no. saved as order ref' : 'SO no. would be saved as order ref' });
    }
  }

  const history: Record<string, unknown>[] = [];
  let histNew = 0;
  if (hFile) {
    const have = new Set((await prisma.$queryRaw<{ k: string }[]>(sql`SELECT row_key AS k FROM lg_old_order_history`).catch(() => [])).map((r) => r.k));
    for (const r of rowsOf(hFile)) {
      const auth = ok(r['NAME OF ORDERING AUTHORITY']), po = ok(r['PURCHASE ORDER NO']), item = ok(r['ITEM']);
      if (!auth && !po && !item) continue;
      const dateRaw = ok(r['DATE']);
      const date = gateDate(dateRaw);
      const qty = Number(ok(r['ORDERED QTY']).replace(/,/g, ''));
      const key = [auth, po, dateRaw, item, ok(r['ORDERED QTY'])].join('|').slice(0, 480);
      const fresh = !have.has(key);
      if (fresh) histNew += 1;
      if (fresh && ctx.apply) {
        await prisma.$executeRaw(sql`INSERT INTO lg_old_order_history (authority, po_no, po_date, po_date_raw, item, qty, unit, responsible, row_key, created_by_name)
          VALUES (${auth || null}, ${po || null}, ${date}::date, ${dateRaw || null}, ${item || null}, ${Number.isFinite(qty) ? qty : null}, ${ok(r['UM']) || null}, ${ok(r['RESPONSIBLE PERSON FOR THIS PARTY']) || null}, ${key}, ${user.name})
          ON CONFLICT (row_key) DO NOTHING`);
        have.add(key);
      }
      history.push({ authority: auth, po, date: date ?? dateRaw, item, qty: ok(r['ORDERED QTY']), unit: ok(r['UM']), new: fresh ? 'yes' : 'already loaded' });
    }
  }
  return {
    Summary: [
      { item: 'Booking sheet – SO no. saved / would be saved as order ref', value: aliasNew },
      { item: 'Booking sheet – already saved / saved on another order / PO not in app', value: `${already} / ${clash} / ${noOrder}` },
      { item: 'Order history 2004–2016 – rows new', value: histNew },
    ],
    Booking: booking,
    'Old orders 2004-2016': history,
  };
}
