import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { sectionKeyWithMaster } from '@/lib/bom/parse';
import { vendorNameMatches, type OpenPoLine } from '@/lib/stores/inward';
import { datesProblem, earliestStart, rollingDates, rollingFlag, dueThisWeek, type RollingFlag, type RollingStatus } from '@/lib/rm/rolling';
import { numSetting } from '@/lib/orderExec/settings';

// Rolling, delivery & unloading plan (Puja 08-12-2026, Purchase > Purchase orders > "Rolling, delivery & unloading
// plan"). Purchase enters the mill's expected rolling of the RM orders already placed – supplier + section, rolling
// date, expected dispatch / arrival / unloading, MT, note. Each row links to that supplier's open PO lines of the
// section (the same open lines and supplier-name matching as RM inward: "Aanchal" = "Aanchal Ispat Limited"); those
// lines then read "Expected on <date>" instead of "Pending", the production forecast takes the arrival as the RM date
// of every order waiting on them (earliest start = arrival + 1; ready for inspection follows) and, when the RM comes
// in on RM inward, the matching row is marked received and the draft cards from received material are made for
// approval. Plain SQL (table rm_rolling_plan, migration 20261213090000_rm_rolling_plan); nothing until it is applied.

const sql = Prisma.sql;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const ymd = (d: Date | string | null | undefined) => (d ? (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10)) : null);

let tableSeen = false;
export async function rollingTable(): Promise<boolean> {
  if (tableSeen) return true;
  const r = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('rm_rolling_plan') IS NOT NULL AS ok`.catch(() => [{ ok: false }]);
  tableSeen = !!r[0]?.ok;
  return tableSeen;
}
const NOT_SET_UP = 'The rolling plan is not set up yet (migration 20261213090000_rm_rolling_plan – apply it on the Maintenance page).';

interface DbRow {
  id: number;
  vendor_id: number | null;
  vendor_name: string;
  section: string;
  section_key: string;
  rolling_date: Date;
  dispatch_date: Date | null;
  arrival_date: Date;
  unloading_date: Date | null;
  unloading_note: string | null;
  qty_mt: string | number | null;
  note: string | null;
  status: string;
  status_reason: string | null;
  updated_by_name: string | null;
  updated_at: Date;
}

export interface RollingSettings {
  transitDays: number;
  dispatchDays: number;
  redDays: number;
}
export async function rollingSettings(): Promise<RollingSettings> {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const s = await execSettings();
  return { transitDays: numSetting(s, 'ROLL_TRANSIT_DAYS'), dispatchDays: numSetting(s, 'ROLL_DISPATCH_DAYS'), redDays: numSetting(s, 'ROLL_DELAY_RED_DAYS') };
}

/** Per order – internal (production forecast `expectedRmByOrder`), never shown on the Purchase screen. */
export interface RollingOrderView {
  orderId: number;
  lines: number;
  balanceBars: number;
  balanceKg: number | null;
}
/** Per indent no. – what the Rolling screen shows (rule 240: the client side by the indent no. only). */
export interface RollingIndentView {
  indentNo: string;
  lines: number;
  balanceBars: number;
  balanceKg: number | null;
}
export interface RollingRowView {
  id: number;
  vendorId: number | null;
  vendor: string;
  section: string;
  sectionKey: string;
  rolling: string;
  dispatch: string | null;
  arrival: string;
  unloading: string | null;
  unloadingNote: string | null;
  qtyMt: number | null;
  note: string | null;
  status: RollingStatus;
  statusReason: string | null;
  flag: RollingFlag;
  earliestStart: string;
  /** Open PO lines this row covers (supplier + section, balance > 0). */
  lineIds: number[];
  orders: RollingOrderView[];
  indents: RollingIndentView[];
  openKg: number | null;
  updatedBy: string | null;
}

async function vendorsAll() {
  return prisma.partyMaster.findMany({ where: { active: true }, select: { id: true, name: true } });
}

/** Vendor of a row: its id, else the one vendor whose name matches the row's supplier name (never a guess between two). */
function resolveVendor(r: { vendor_id: number | null; vendor_name: string }, vendors: { id: number; name: string }[]): number | null {
  if (r.vendor_id) return r.vendor_id;
  const m = vendors.filter((v) => vendorNameMatches(v.name, r.vendor_name));
  return m.length === 1 ? m[0].id : null;
}

/** Rows with their linked open PO lines and the orders waiting on them. `all` = received / cancelled rows too. */
export async function listRolling(opts: { all?: boolean } = {}): Promise<{ ready: boolean; rows: RollingRowView[]; settings: RollingSettings; today: string }> {
  const settings = await rollingSettings();
  const today = istToday();
  if (!(await rollingTable())) return { ready: false, rows: [], settings, today };
  const db = await prisma.$queryRaw<DbRow[]>(sql`SELECT * FROM rm_rolling_plan ${opts.all ? sql`` : sql`WHERE status = 'PLANNED' OR updated_at > now() - interval '7 days'`} ORDER BY rolling_date, vendor_name, section`);
  const [{ loadSectionMasterIndex }, { openPoLines }] = await Promise.all([import('@/modules/sections/server/keys'), import('@/modules/stores/server/inward')]);
  const [idx, vendors] = await Promise.all([loadSectionMasterIndex().catch(() => null), vendorsAll()]);
  const keyOf = (text: string, stored?: string | null) => sectionKeyWithMaster(text, idx) ?? stored ?? text.toUpperCase().replace(/[^A-Z0-9.]/g, '');
  const linesByVendor = new Map<number, OpenPoLine[]>();
  const linesOf = async (vid: number) => {
    if (!linesByVendor.has(vid)) linesByVendor.set(vid, await openPoLines(vid).catch(() => []));
    return linesByVendor.get(vid)!;
  };
  const used = new Set<number>(); // a line follows the earliest planned row of its supplier + section only
  const built: (RollingRowView & { _lines: OpenPoLine[] })[] = [];
  for (const r of db) {
    const vid = resolveVendor(r, vendors);
    const key = keyOf(r.section, r.section_key);
    const status = (['PLANNED', 'RECEIVED', 'CANCELLED'].includes(r.status) ? r.status : 'PLANNED') as RollingStatus;
    let ls: OpenPoLine[] = [];
    if (vid && status === 'PLANNED') {
      ls = (await linesOf(vid)).filter((l) => l.orderedBars - l.receivedBars > 0 && !used.has(l.lineId) && (l.sectionKey === key || keyOf(l.sectionLabel, l.sectionKey) === key));
      for (const l of ls) used.add(l.lineId);
    }
    const arrival = ymd(r.arrival_date)!;
    const unloading = ymd(r.unloading_date);
    built.push({
      id: r.id,
      vendorId: vid,
      vendor: r.vendor_name,
      section: r.section,
      sectionKey: key,
      rolling: ymd(r.rolling_date)!,
      dispatch: ymd(r.dispatch_date),
      arrival,
      unloading,
      unloadingNote: r.unloading_note,
      qtyMt: r.qty_mt == null ? null : Number(r.qty_mt),
      note: r.note,
      status,
      statusReason: r.status_reason,
      flag: rollingFlag({ status, rolling: ymd(r.rolling_date)! }, today, settings.redDays),
      earliestStart: earliestStart(arrival, unloading),
      lineIds: ls.map((l) => l.lineId),
      orders: [],
      indents: [],
      openKg: null,
      updatedBy: r.updated_by_name,
      _lines: ls,
    });
  }
  // `orders` (by order id) feeds the production forecast; the screen shows `indents` – tracked by the indent no. only
  // (Puja 11-12-2026, rule 240: no client PO no. on a Purchase screen).
  const rows: RollingRowView[] = built.map(({ _lines, ...r }) => {
    const by = new Map<number, RollingOrderView>();
    const byIndent = new Map<string, RollingIndentView>();
    let kg = 0;
    let kgKnown = false;
    for (const l of _lines) {
      const bal = l.orderedBars - l.receivedBars;
      const k = l.kgPerM ? (l.barLengthMm / 1000) * bal * l.kgPerM : null;
      if (k != null) (kg += k), (kgKnown = true);
      const o = by.get(l.orderId) ?? { orderId: l.orderId, lines: 0, balanceBars: 0, balanceKg: null };
      o.lines++;
      o.balanceBars += bal;
      if (k != null) o.balanceKg = Math.round((o.balanceKg ?? 0) + k);
      by.set(l.orderId, o);
      const i = byIndent.get(l.indentNo) ?? { indentNo: l.indentNo, lines: 0, balanceBars: 0, balanceKg: null };
      i.lines++;
      i.balanceBars += bal;
      if (k != null) i.balanceKg = Math.round((i.balanceKg ?? 0) + k);
      byIndent.set(l.indentNo, i);
    }
    const indents = [...byIndent.values()].sort((a, b) => a.indentNo.localeCompare(b.indentNo, 'en', { numeric: true }));
    return { ...r, orders: [...by.values()], indents, openKg: kgKnown ? Math.round(kg) : null };
  });
  return { ready: true, rows, settings, today };
}

/** Indent line id -> expected arrival (planned rows): the lines read "Expected on <date>" instead of "Pending". */
export async function expectedByLine(): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!(await rollingTable())) return out;
  for (const r of (await listRolling()).rows) if (r.status === 'PLANNED') for (const id of r.lineIds) if (!out.has(id)) out.set(id, r.arrival);
  return out;
}

/**
 * Order -> RM expected (the latest planned arrival among its waiting sections) and earliest start: the production
 * forecast takes it as the RM date (deliveries.ts), so ready-for-inspection moves with the mill plan.
 */
export async function expectedRmByOrder(): Promise<Map<number, { arrival: string; earliestStart: string; sections: string[] }>> {
  const out = new Map<number, { arrival: string; earliestStart: string; sections: string[] }>();
  if (!(await rollingTable())) return out;
  for (const r of (await listRolling()).rows) {
    if (r.status !== 'PLANNED') continue;
    for (const o of r.orders) {
      const cur = out.get(o.orderId);
      const es = r.earliestStart;
      if (!cur) out.set(o.orderId, { arrival: r.arrival, earliestStart: es, sections: [r.section] });
      else {
        if (r.arrival > cur.arrival) cur.arrival = r.arrival;
        if (es > cur.earliestStart) cur.earliestStart = es;
        if (!cur.sections.includes(r.section)) cur.sections.push(r.section);
      }
    }
  }
  return out;
}

const s = (v: unknown, max = 500) => {
  const t = String(v ?? '').trim();
  return t ? t.slice(0, max) : null;
};
const dateOrNull = (v: unknown) => {
  const t = String(v ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
};

async function log(id: number, field: string, oldValue: unknown, newValue: unknown, user: AuthUser) {
  const str = (v: unknown) => (v == null ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));
  await prisma.editLog.create({ data: { tableName: 'rm_rolling_plan', recordId: id, fieldName: field.slice(0, 100), oldValue: str(oldValue), newValue: str(newValue) ?? '', ...auditUser(user) } });
}

/** Add / change a plan row. Blank dispatch / arrival / unloading = the defaults from the rolling date. */
export async function saveRolling(input: Record<string, unknown>, user: AuthUser): Promise<string> {
  if (!(await rollingTable())) throw new UserError(NOT_SET_UP);
  const id = Number(input.id) || null;
  const vendorId = Number(input.vendorId) || null;
  const v = vendorId ? await prisma.partyMaster.findUnique({ where: { id: vendorId }, select: { id: true, name: true } }) : null;
  if (!v) throw new UserError('Choose the supplier.');
  const section = s(input.section, 80);
  if (!section) throw new UserError('Enter the section & size (e.g. Flat 50x8, Channel 100x50).');
  const rolling = dateOrNull(input.rolling);
  if (!rolling) throw new UserError('Enter the rolling date.');
  const st = await rollingSettings();
  const tr = await prisma.$queryRaw<{ t: number | null }[]>(sql`SELECT transit_days AS t FROM party_master WHERE id = ${v.id}`).catch(() => [{ t: null }]);
  const def = rollingDates(rolling, { supplierTransitDays: tr[0]?.t ?? null, transitDays: st.transitDays, dispatchDays: st.dispatchDays });
  const dispatch = dateOrNull(input.dispatch) ?? def.dispatch;
  const arrival = dateOrNull(input.arrival) ?? def.arrival;
  const unloading = dateOrNull(input.unloading) ?? arrival;
  const bad = datesProblem({ rolling, dispatch, arrival, unloading });
  if (bad) throw new UserError(bad);
  const qtyRaw = String(input.qtyMt ?? '').trim();
  const qty = qtyRaw ? Number(qtyRaw) : null;
  if (qty !== null && !(qty > 0 && qty < 100000)) throw new UserError('Qty MT must be a positive number.');
  const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
  const key = sectionKeyWithMaster(section, await loadSectionMasterIndex().catch(() => null)) ?? section.toUpperCase();
  const data = { vendor_id: v.id, vendor_name: v.name, section, section_key: key, rolling_date: rolling, dispatch_date: dispatch, arrival_date: arrival, unloading_date: unloading, unloading_note: s(input.unloadingNote), qty_mt: qty, note: s(input.note) };
  if (id) {
    const old = (await prisma.$queryRaw<DbRow[]>(sql`SELECT * FROM rm_rolling_plan WHERE id = ${id}`))[0];
    if (!old) throw new UserError('Plan row not found.');
    if (old.status !== 'PLANNED') throw new UserError(`This row is ${old.status.toLowerCase()} – add a new row instead.`);
    await prisma.$executeRaw(sql`UPDATE rm_rolling_plan SET vendor_id = ${data.vendor_id}, vendor_name = ${data.vendor_name}, section = ${data.section}, section_key = ${data.section_key},
      rolling_date = ${data.rolling_date}::date, dispatch_date = ${data.dispatch_date}::date, arrival_date = ${data.arrival_date}::date, unloading_date = ${data.unloading_date}::date,
      unloading_note = ${data.unloading_note}, qty_mt = ${data.qty_mt}, note = ${data.note}, updated_by_name = ${user.name}, updated_at = now() WHERE id = ${id}`);
    const before = { vendor: old.vendor_name, section: old.section, rolling: ymd(old.rolling_date), dispatch: ymd(old.dispatch_date), arrival: ymd(old.arrival_date), unloading: ymd(old.unloading_date), unloadingNote: old.unloading_note, qtyMt: old.qty_mt == null ? null : Number(old.qty_mt), note: old.note };
    const after = { vendor: data.vendor_name, section, rolling, dispatch, arrival, unloading, unloadingNote: data.unloading_note, qtyMt: qty, note: data.note };
    await log(id, 'ALL_FIELDS', before, after, user);
  } else {
    const r = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO rm_rolling_plan (vendor_id, vendor_name, section, section_key, rolling_date, dispatch_date, arrival_date, unloading_date, unloading_note, qty_mt, note, created_by_name, updated_by_name)
      VALUES (${data.vendor_id}, ${data.vendor_name}, ${data.section}, ${data.section_key}, ${data.rolling_date}::date, ${data.dispatch_date}::date, ${data.arrival_date}::date, ${data.unloading_date}::date, ${data.unloading_note}, ${data.qty_mt}, ${data.note}, ${user.name}, ${user.name}) RETURNING id`);
    await log(r[0].id, 'ALL_FIELDS', 'NONE (New Record)', data, user);
  }
  const n = await refreshForecast();
  return `${section} from ${v.name}: rolling ${rolling.split('-').reverse().join('-')}, arrival ${arrival.split('-').reverse().join('-')}, unloading ${unloading.split('-').reverse().join('-')}.${n}`;
}

/** Fix on a row: New date (rolling moves, the other dates follow) / Mark received / Cancel (reason). */
export async function rollingFix(input: Record<string, unknown>, user: AuthUser): Promise<string> {
  if (!(await rollingTable())) throw new UserError(NOT_SET_UP);
  const id = Number(input.id) || 0;
  const old = (await prisma.$queryRaw<DbRow[]>(sql`SELECT * FROM rm_rolling_plan WHERE id = ${id}`))[0];
  if (!old) throw new UserError('Plan row not found.');
  if (old.status !== 'PLANNED') throw new UserError(`This row is already ${old.status.toLowerCase()}.`);
  const action = String(input.action ?? '').toUpperCase();
  const reason = s(input.reason);
  if (action === 'NEW_DATE') {
    const rolling = dateOrNull(input.date);
    if (!rolling) throw new UserError('Enter the new rolling date.');
    const shift = Math.round((Date.parse(`${rolling}T00:00:00Z`) - old.rolling_date.getTime()) / 86_400_000);
    const move = (d: Date | null) => (d ? new Date(d.getTime() + shift * 86_400_000).toISOString().slice(0, 10) : null);
    await prisma.$executeRaw(sql`UPDATE rm_rolling_plan SET rolling_date = ${rolling}::date, dispatch_date = ${move(old.dispatch_date)}::date, arrival_date = ${move(old.arrival_date)}::date, unloading_date = ${move(old.unloading_date)}::date,
      status_reason = ${reason}, updated_by_name = ${user.name}, updated_at = now() WHERE id = ${id}`);
    await log(id, 'rolling_date (new date)', ymd(old.rolling_date), { rolling, arrival: move(old.arrival_date), reason }, user);
    return `${old.section}: new rolling date ${rolling.split('-').reverse().join('-')} (arrival ${move(old.arrival_date)!.split('-').reverse().join('-')}).${await refreshForecast()}`;
  }
  if (action === 'RECEIVED' || action === 'CANCEL') {
    if (action === 'CANCEL' && !reason) throw new UserError('Give the reason for cancelling.');
    const st = action === 'RECEIVED' ? 'RECEIVED' : 'CANCELLED';
    await prisma.$executeRaw(sql`UPDATE rm_rolling_plan SET status = ${st}, status_reason = ${reason}, received_at = ${st === 'RECEIVED' ? new Date() : null}, updated_by_name = ${user.name}, updated_at = now() WHERE id = ${id}`);
    await log(id, 'status', old.status, { status: st, reason }, user);
    return `${old.section} from ${old.vendor_name}: ${st === 'RECEIVED' ? 'marked received' : 'cancelled'}.${await refreshForecast()}`;
  }
  throw new UserError('Choose New date, Mark received or Cancel.');
}

/** Re-take today's completion-forecast snapshot (the Inspection offer reads it), so the new RM dates show at once. */
async function refreshForecast(): Promise<string> {
  try {
    const { snapshotCompletionForecasts } = await import('@/modules/cockpit/server/completionHistory');
    await snapshotCompletionForecasts();
    return ' Production forecast and ready-for-inspection dates updated.';
  } catch (e) {
    console.error('[rolling] forecast refresh', e);
    return ' (Forecast refresh failed – it updates with the next scheduled run.)';
  }
}

/** Home tile "RM due this week". */
export async function rollingTile(): Promise<{ ready: boolean; sections: number; mt: number; rows: number; delayed: number; red: number }> {
  const d = await listRolling();
  if (!d.ready) return { ready: false, sections: 0, mt: 0, rows: 0, delayed: 0, red: 0 };
  const w = dueThisWeek(d.rows.map((r) => ({ status: r.status, arrival: r.arrival, sectionKey: r.sectionKey, qtyMt: r.qtyMt ?? (r.openKg != null ? r.openKg / 1000 : null) })), d.today);
  const delayed = d.rows.filter((r) => r.flag === 'DELAYED_AMBER' || r.flag === 'DELAYED_RED');
  return { ready: true, ...w, delayed: delayed.length, red: delayed.filter((r) => r.flag === 'DELAYED_RED').length };
}

/**
 * RM inward saved (Puja 08-12-2026): planned rows of this supplier + the received sections are marked received, then
 * the draft cards from received material are made for today's receipts of the supplier (same cutting logic as the
 * received-material plan: OK lots first, measured bars, order priority) – they stay Draft for approval / release.
 */
export async function onRollingReceived(vendorId: number, sectionKeys: string[], date: string, user: AuthUser): Promise<string | null> {
  if (!(await rollingTable())) return null;
  const d = await listRolling();
  const keys = new Set(sectionKeys);
  const hit = d.rows.filter((r) => r.status === 'PLANNED' && r.vendorId === vendorId && keys.has(r.sectionKey));
  if (!hit.length) return null;
  for (const r of hit) {
    await prisma.$executeRaw(sql`UPDATE rm_rolling_plan SET status = 'RECEIVED', status_reason = ${`RM inward ${date}`}, received_at = now(), updated_by_name = ${user.name}, updated_at = now() WHERE id = ${r.id} AND status = 'PLANNED'`);
    await log(r.id, 'status', 'PLANNED', { status: 'RECEIVED', by: 'RM inward', date }, user);
  }
  let cards = '';
  try {
    const { generateReceiptPlan } = await import('@/modules/production/server/receiptPlan');
    const p = await generateReceiptPlan({ vendorId, from: date, to: date }, user);
    cards = ` Draft production cards: ${p.cards} on plan ${p.planNo} (${p.planDate.split('-').reverse().join('-')}) – for approval / release.`;
  } catch (e) {
    cards = ` Draft cards not made: ${(e as Error).message}`;
  }
  await refreshForecast();
  return `Rolling plan: ${hit.map((r) => r.section).join(', ')} received.${cards}`;
}

export { rollingDates };
