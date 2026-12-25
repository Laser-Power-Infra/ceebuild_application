import 'server-only';
import { prisma } from '@/lib/prisma';
import { CUT_STAGES } from '@/lib/planning/prodStages';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { rowCheck, sectionSize, sectionType, type CutRegisterRow } from '@/lib/factory/cutRegister';

// Cut pieces register (rule 283, Puja 20-12-2026). Base = the latest BOM of every live order (one row per order · mark ·
// cut length); cut = cutting entries (production_entry, cropping / shearing) on card lines + mapped manual entries;
// booked = the order's production_entries of the cutting stages (includes old stock / from-stock bookings).

type Row = Record<string, unknown>;
const n = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const mk = (v: unknown) => String(v ?? '').trim().toUpperCase().replace(/^EPC-PD-2023-/, '');

export async function cutRegister(): Promise<CutRegisterRow[]> {
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const ops = [...CUT_STAGES];
  const [pieces, entries, booked, disp] = await Promise.all([
    q(
      `WITH lu AS (SELECT DISTINCT ON (order_id) id, order_id FROM bom_uploads ORDER BY order_id, id DESC)
       SELECT o.id AS order_id, o.po_number, o.client, p.mark_no, p.section, p.section_key, p.length_mm, sum(coalesce(p.total_qty, 0)) AS qty, sum(coalesce(p.total_wt_kg, coalesce(p.unit_wt_kg, 0) * coalesce(p.total_qty, 0))) AS kg
         FROM lu JOIN orders o ON o.id = lu.order_id JOIN bom_pieces p ON p.upload_id = lu.id
        WHERE coalesce(o.cancel_status, '') = '' AND coalesce(p.mark_no, '') <> ''
        GROUP BY 1, 2, 3, 4, 5, 6, 7`,
    ),
    q(
      `SELECT coalesce(l.order_id, e.order_id) AS order_id, coalesce(l.mark_no, bp.mark_no, e.manual_mark_no) AS mark_no,
              coalesce(l.cut_length_mm, bp.length_mm, e.length_mm) AS length_mm, sum(e.qty_made) AS pcs,
              array_remove(array_agg(DISTINCT e.card_no), NULL) AS cards, max(coalesce(e.entry_date, e.entered_at::date)) AS last_date
         FROM production_entry e
         LEFT JOIN production_card_line l ON l.card_line_id = e.card_line_id
         LEFT JOIN bom_pieces bp ON bp.id = e.mapped_bom_line_id
        WHERE e.operation = ANY($1::text[]) AND (e.card_line_id IS NOT NULL OR e.map_status = 'MAPPED')
        GROUP BY 1, 2, 3`,
      ops,
    ),
    q(`SELECT order_id, mark_no, length_mm, sum(pieces) AS pcs, max(entry_date) AS last_date FROM production_entries WHERE operation = ANY($1::text[]) GROUP BY 1, 2, 3`, ops),
    q(
      `SELECT pl.order_id, ll.mark_no, ll.length_mm, sum(ll.pieces) AS pcs, sum(coalesce(ll.galv_kg, ll.black_kg, 0)) AS kg, min(d.dispatch_date) AS first_date
         FROM packing_list_lines ll JOIN packing_lists pl ON pl.id = ll.packing_list_id JOIN dispatches d ON d.id = pl.dispatch_id
        GROUP BY 1, 2, 3`,
    ),
  ]);
  const key = (o: unknown, m: unknown, l: unknown) => `${n(o)}|${mk(m)}|${n(l)}`;
  const byMark = (o: unknown, m: unknown) => `${n(o)}|${mk(m)}`;
  const ent = new Map<string, Row>();
  const entMark = new Map<string, Row[]>();
  for (const e of entries) {
    ent.set(key(e.order_id, e.mark_no, e.length_mm), e);
    entMark.set(byMark(e.order_id, e.mark_no), [...(entMark.get(byMark(e.order_id, e.mark_no)) ?? []), e]);
  }
  const dp = new Map<string, Row[]>();
  for (const d of disp) dp.set(byMark(d.order_id, d.mark_no), [...(dp.get(byMark(d.order_id, d.mark_no)) ?? []), d]);
  const bk = new Map<string, Row[]>();
  for (const b of booked) bk.set(byMark(b.order_id, b.mark_no), [...(bk.get(byMark(b.order_id, b.mark_no)) ?? []), b]);
  // A mark with one BOM length takes every entry / booking of the mark; with several lengths each takes its own length.
  const lengthsOf = new Map<string, number>();
  for (const p of pieces) lengthsOf.set(byMark(p.order_id, p.mark_no), (lengthsOf.get(byMark(p.order_id, p.mark_no)) ?? 0) + 1);

  const out: CutRegisterRow[] = [];
  for (const p of pieces) {
    const bm = byMark(p.order_id, p.mark_no);
    const single = (lengthsOf.get(bm) ?? 0) <= 1;
    const es = single ? entMark.get(bm) ?? [] : [ent.get(key(p.order_id, p.mark_no, p.length_mm))].filter(Boolean) as Row[];
    const bs = (bk.get(bm) ?? []).filter((b) => single || n(b.length_mm) === n(p.length_mm) || b.length_mm == null);
    const cutEntries = es.reduce((s, e) => s + n(e.pcs), 0);
    const bookedPcs = bs.reduce((s, b) => s + n(b.pcs), 0);
    const orderQty = Math.round(n(p.qty));
    const unitWt = orderQty > 0 ? n(p.kg) / orderQty : 0;
    const ds = (dp.get(bm) ?? []).filter((d) => single || n(d.length_mm) === n(p.length_mm) || d.length_mm == null);
    const dPcs = ds.reduce((s, d) => s + n(d.pcs), 0);
    const dKg = ds.reduce((s, d) => s + n(d.kg), 0);
    const firsts = ds.map((d) => d.first_date).filter(Boolean).map((d) => new Date(d as string).toISOString().slice(0, 10)).sort();
    const dates = [...es.map((e) => e.last_date), ...bs.map((b) => b.last_date)].filter(Boolean).map((d) => new Date(d as string).toISOString().slice(0, 10)).sort();
    const row: CutRegisterRow = {
      orderId: n(p.order_id),
      worksOrder: worksOrderNo(n(p.order_id)),
      poNumber: String(p.po_number ?? ''),
      client: String(p.client ?? ''),
      mark: String(p.mark_no ?? '').trim(),
      sectionType: sectionType(p.section_key as string, p.section as string),
      section: String(p.section ?? p.section_key ?? ''),
      size: sectionSize(p.section_key as string, p.section as string),
      lengthMm: p.length_mm == null ? null : n(p.length_mm),
      orderQty,
      cutEntries,
      booked: bookedPcs,
      balance: Math.max(orderQty - Math.max(cutEntries, bookedPcs), 0),
      unitWtKg: unitWt,
      orderKg: n(p.kg),
      cutKg: Math.max(cutEntries, bookedPcs) * unitWt,
      dispatchedPcs: dPcs,
      dispatchedKg: dKg || dPcs * unitWt,
      firstDispatch: firsts[0] ?? null,
      cards: [...new Set(es.flatMap((e) => (Array.isArray(e.cards) ? (e.cards as string[]) : [])))].sort(),
      lastDate: dates.length ? dates[dates.length - 1] : null,
      check: '',
    };
    row.check = rowCheck(row);
    out.push(row);
  }
  return out.sort((a, b) => a.orderId - b.orderId || a.sectionType.localeCompare(b.sectionType) || a.mark.localeCompare(b.mark) || (a.lengthMm ?? 0) - (b.lengthMm ?? 0));
}

/** Group members whose WhatsApp name contains one of the names (Evolution: group participants × instance contacts). */
export async function mentionsByName(groupJid: string, names: string[]): Promise<{ name: string; mobile: string }[]> {
  const key = String(process.env.EVOLUTION_API_KEY ?? '').trim();
  if (!key || !names.length) return [];
  const base = (String(process.env.EVOLUTION_URL ?? '').trim() || 'http://192.168.1.190:6026').replace(/\/+$/, '');
  const inst = String(process.env.EVOLUTION_INSTANCE ?? '').trim() || 'reminder-bot';
  const h = { apikey: key, 'content-type': 'application/json' };
  const parts = (await fetch(`${base}/group/participants/${encodeURIComponent(inst)}?groupJid=${encodeURIComponent(groupJid)}`, { headers: h, signal: AbortSignal.timeout(30_000) })
    .then((r) => r.json())
    .catch(() => ({}))) as { participants?: { id?: string; name?: string; pushName?: string }[] };
  const contacts = (await fetch(`${base}/chat/findContacts/${encodeURIComponent(inst)}`, { method: 'POST', headers: h, body: JSON.stringify({ where: {} }), signal: AbortSignal.timeout(30_000) })
    .then((r) => r.json())
    .catch(() => [])) as { remoteJid?: string; id?: string; pushName?: string; name?: string }[];
  const nameOf = new Map<string, string>();
  for (const c of Array.isArray(contacts) ? contacts : []) nameOf.set(String(c.remoteJid ?? c.id ?? '').split('@')[0], `${c.name ?? ''} ${c.pushName ?? ''}`);
  const out: { name: string; mobile: string }[] = [];
  for (const nm of names) {
    const want = nm.toLowerCase();
    const hit = (parts.participants ?? []).find((p) => {
      const num = String(p.id ?? '').split('@')[0];
      return `${p.name ?? ''} ${p.pushName ?? ''} ${nameOf.get(num) ?? ''}`.toLowerCase().includes(want);
    });
    if (hit) out.push({ name: nm, mobile: String(hit.id).split('@')[0] });
  }
  return out;
}

/** The register as it stands now: xlsx (first sheet = only the lines to check) in the file store + the message text. */
async function buildCutRegisterMessage(names: string[]) {
  const XLSX = await import('xlsx');
  const { REGISTER_HEAD, registerRow, totalsOf, totalsRows, registerMessage } = await import('@/lib/factory/cutRegister');
  const { putObject } = await import('@/lib/s3');
  const rows = (await cutRegister()).filter((r) => r.cutEntries > 0 || r.booked > 0 || r.dispatchedPcs > 0);
  const toCheck = rows.filter((r) => r.check);
  const t = totalsOf(rows);
  const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([REGISTER_HEAD, ...toCheck.map(registerRow)]), 'Lines to check');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([REGISTER_HEAD, ...rows.map(registerRow), [], ...totalsRows(t)]), 'Cut pieces register');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const fileName = `Cut_pieces_register_${day}.xlsx`;
  const key = `reports/cut-register/${fileName}`;
  await putObject(key, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return { rows, toCheck, totals: t, day, fileName, key, body: registerMessage({ day, names, lines: rows.length, toCheck: toCheck.length, totals: t }) };
}
const registerNames = (ex: Record<string, string>) => String(ex.WA_ROUTE_CUT_REGISTER ?? 'Souren: | Pandeyji:').split('|').map((x) => x.split(':')[0].trim()).filter(Boolean);

/**
 * Weekly cut pieces register to the factory group (Puja 20-12-2026: "every week basis ye updated list jaegi", Souren and
 * Pandeyji tagged to validate): one open task "Validate cut pieces register" (the outbox reminds until it is closed), one
 * outbox row to exec_settings WA_GROUP_FACTORY within staff hours. The new week's list closes the earlier one; nothing to
 * check = no message (25-12-2026).
 */
export async function queueWeeklyCutRegister(byName = 'Scheduler (automatic)') {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const ex = (await execSettings().catch(() => ({}))) as Record<string, string>;
  const names = registerNames(ex);
  const m = await buildCutRegisterMessage(names);
  const older = await prisma.adminTask.updateMany({ where: { source: 'CUT_REGISTER', status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date(), closedByName: `${byName} – replaced by the list of ${m.day}` } });
  if (!m.toCheck.length) return { lines: m.rows.length, toCheck: 0, olderClosed: older.count, note: 'nothing to check – no message' };
  const t = m.totals;
  const task = await prisma.adminTask.create({
    data: { title: `Validate cut pieces register ${m.day}`, details: `Count / confirm the ${m.toCheck.length} lines with a Check note and reply in the factory group. ${m.rows.length} lines; order ${t.orderPcs} pcs / ${t.orderKg} kg; cut ${t.cutPcs} pcs / ${t.cutKg} kg; balance ${t.balancePcs} pcs.`, status: 'OPEN', source: 'CUT_REGISTER', createdByName: byName, assignedToName: names.join(', ') },
  });
  const row = await prisma.waOutbox.create({
    data: { kind: 'FACTORY_CUT_REGISTER', toNumber: null, toName: names.join(' & '), body: m.body, lang: 'en', refTable: 'admin_tasks', refId: task.id, status: 'QUEUED', createdByName: byName, groupName: ex.WA_GROUP_FACTORY ?? 'CEEBUILD FACTORY', attachmentKey: m.key, attachmentName: m.fileName },
  });
  return { lines: m.rows.length, toCheck: m.toCheck.length, task: task.id, outbox: row.id, file: m.fileName, totals: t, olderClosed: older.count };
}

/**
 * Before the register goes again (Puja 25-12-2026: the reminder of 25-12 still carried the figures and file of 21-12): the
 * register is built again, text and file replaced; nothing left to check = task closed, null = do not send.
 */
export async function refreshCutRegisterMessage(outboxId: number, taskId: number | null) {
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const m = await buildCutRegisterMessage(registerNames((await execSettings().catch(() => ({}))) as Record<string, string>));
  if (!m.toCheck.length) {
    if (taskId) await prisma.adminTask.updateMany({ where: { id: taskId, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date(), closedByName: 'App – no line left to check' } });
    return null;
  }
  const data = { body: m.body, attachmentKey: m.key, attachmentName: m.fileName };
  await prisma.waOutbox.update({ where: { id: outboxId }, data });
  return data;
}

/**
 * Store stock without a location (Puja 21-12-2026): one xlsx of the active store rows (old stock / offcut) whose location
 * is blank, to the factory group with Souren + Pandeyji tagged to fill the location column and send it back; one open
 * task "Fill store locations" (reminded until closed). The filled locations show on the cutting cards' Material column.
 */
export async function queueStoreLocationList(byName = 'Puja (21-12-2026)') {
  const XLSX = await import('xlsx');
  const { putObject } = await import('@/lib/s3');
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const ex = (await execSettings().catch(() => ({}))) as Record<string, string>;
  const rows = await prisma.rmStoreStock.findMany({
    where: { active: true, qty: { gt: 0 }, OR: [{ location: null }, { location: '' }] },
    orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }],
    select: { id: true, section: true, lengthMm: true, qty: true, kind: true, note: true, notToCut: true, reservedIndentNo: true },
  });
  if (!rows.length) return { rows: 0, note: 'every store row already has a location' };
  const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const head = ['Row ID', 'Section', 'Length (mm)', 'Nos', 'Kind', 'Reserved for', 'Note', 'LOCATION (fill: yard / rack)'];
  const ws = XLSX.utils.aoa_to_sheet([head, ...rows.map((r) => [r.id, r.section, r.lengthMm, r.qty, r.kind === 'FULL' ? 'Full bar' : 'Offcut', r.reservedIndentNo ?? '', [r.note, r.notToCut ? `Not to be cut: ${r.notToCut}` : ''].filter(Boolean).join(' | '), ''])]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Store locations');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const fileName = `Store_stock_locations_to_fill_${day}.xlsx`;
  const key = `reports/store-locations/${fileName}`;
  await putObject(key, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const names = String(ex.WA_ROUTE_CUT_REGISTER ?? 'Souren: | Pandeyji:').split('|').map((x) => x.split(':')[0].trim()).filter(Boolean);
  const pcs = rows.reduce((a, r) => a + r.qty, 0);
  const task = await prisma.adminTask.create({
    data: { title: `Fill store stock locations ${day}`, details: `${rows.length} store rows (${pcs} pcs) have no location. Fill the LOCATION column (yard / rack) and send the sheet back in the factory group.`, status: 'OPEN', source: 'STORE_LOCATION', createdByName: byName, assignedToName: names.join(', ') },
  });
  const body = [
    `Store stock – location missing (${day}). ${names.join(' & ')}: ${rows.length} rows / ${pcs} pcs of old stock and offcuts have no location in the app.`,
    'Please fill the last column "LOCATION" (yard / rack) for every row and send the sheet back here. The location will then print on the cutting cards (Material / Location / Received from).',
  ].join('\n');
  const row = await prisma.waOutbox.create({
    data: { kind: 'FACTORY_STORE_LOCATION', toNumber: null, toName: names.join(' & '), body, lang: 'en', refTable: 'admin_tasks', refId: task.id, status: 'QUEUED', createdByName: byName, groupName: ex.WA_GROUP_FACTORY ?? 'CEEBUILD FACTORY', attachmentKey: key, attachmentName: fileName },
  });
  return { rows: rows.length, pcs, task: task.id, outbox: row.id, file: fileName };
}
