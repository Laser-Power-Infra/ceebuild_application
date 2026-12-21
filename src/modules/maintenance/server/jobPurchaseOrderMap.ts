// Purchases -> orders through the indent (Puja 21-12-2026, see src/lib/rm/purchaseOrderMap.ts). Maintenance job
// PURCHASE_ORDER_MAP: every Tally purchase line of steel (section + kg from tally_voucher_size, else the item name) goes
// to its indent and the indent's orders. Indents: app RM indents (issued / legacy, with the order, our PO on the line,
// the ERP CIND no.) + legacy register indent lines (S4 planning line -> legacy order -> app order) with the PO nos. of
// the S5 indent sheet. An app indent with the same CIND no. for the same order + section replaces the legacy line.
// Apply replaces the earlier map (rows of earlier runs are deleted first) and re-runs the contractor bill checks.
import { Prisma } from '@prisma/client';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { mapPurchases, indentKeyOf, parseSizeText, type IndentLine, type Purchase } from '@/lib/rm/purchaseOrderMap';
import { poNoKey } from '@/lib/orders/poNumber';

const sql = Prisma.sql;
// One section from a size text: angle (first two equal) = 3 figures, channel / flat = 2, round / square = 1; lengths and
// counts after the section ("100X50X6.2X6600X397") are not part of it.
const secKey = (s: string | null | undefined) => {
  const n = (String(s ?? '').toUpperCase().match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (!n.length) return '';
  if (n.length >= 3 && n[0] === n[1]) return n.slice(0, 3).join('x');
  return n.slice(0, Math.min(2, n.length)).join('x');
};
// A text naming more than one section ("50X50X6 & 65X65X6", "100x50, 75x40") – its kg cannot be split, so it gives no size.
const multiSection = (s: string | null | undefined) => {
  const parts = String(s ?? '').toUpperCase().split(/[,&+\/;]|\bAND\b/).filter((x) => /\d+\s*X\s*\d+/.test(x));
  return new Set(parts.map((x) => secKey(x))).size > 1;
};
const STEEL = /\b(MS|M\.S\.|FLAT|ANGLE|CHANNEL|ISMC|ISA|ISMB|BEAM|PLATE|ROD|ROUND|SQ|SQUARE|PIPE|TUBE|STEEL|HR|SHEET|JOIST)\b/i;
const NOT_STEEL = /\b(ZINC|NUT|BOLT|WASHER|PAINT|GAS|OXYGEN|ELECTRODE|DIESEL|GRIND|CUTTING WHEEL|BLADE)\b/i;

export async function runPurchaseOrderMap(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');

  // ---- indents
  const app = await prisma.$queryRaw<{ ino: string; erp: string | null; d: string | null; sec: string; kg: number | null; ord: number; ref: string | null; id: number }[]>(sql`
    SELECT i.indent_no AS ino, i.erp_indent_no AS erp,
           -- a LEGACY indent was recorded long after the purchase (backward mapping): it counts from the order's PO date
           to_char(CASE WHEN i.status = 'LEGACY' OR i.indent_no LIKE 'LG-%' THEN o.po_date ELSE coalesce(i.issued_at, i.created_at) END, 'YYYY-MM-DD') AS d,
           l.section_key AS sec, l.wt_kg::float AS kg, i.order_id AS ord, l.order_ref AS ref, i.id
      FROM rm_indents i JOIN rm_indent_lines l ON l.indent_id = i.id JOIN orders o ON o.id = i.order_id
     WHERE i.status NOT IN ('DRAFT', 'CANCELLED') AND coalesce(l.wt_kg, 0) > 0
       AND NOT coalesce(o.direct_dispatch, false)`).catch(() => []); // OBND = direct dispatch: never indented / bought for
  const lg = await prisma.$queryRaw<{ ino: string | null; sec: string | null; kg: number | null; ord: number | null; lgo: number | null; d: string | null; rd: string | null }[]>(sql`
    SELECT coalesce(i.indent_no, li.indent_raw) AS ino, li.section_key AS sec, li.rm_order_kg::float AS kg, lo.order_id AS ord, pl.lg_order_id AS lgo,
           to_char(p.planning_date, 'YYYY-MM-DD') AS d, to_char(pl.required_date, 'YYYY-MM-DD') AS rd
      FROM lg_indent_line li LEFT JOIN lg_indent i ON i.id = li.indent_id
      JOIN lg_planning_line pl ON pl.lg_row_id = li.planning_lg_row_id
      LEFT JOIN lg_order lo ON lo.id = pl.lg_order_id LEFT JOIN lg_planning p ON p.id = pl.planning_id
     WHERE li.stock_category = 'INDENT' AND coalesce(li.rm_order_kg, 0) > 0
       AND NOT EXISTS (SELECT 1 FROM orders od WHERE od.id = lo.order_id AND coalesce(od.direct_dispatch, false))`).catch(() => []);
  const s5 = await prisma.$queryRaw<{ ino: string | null; sec: string | null; po: string | null }[]>(sql`
    SELECT coalesce(i.indent_no, li.indent_raw) AS ino, li.section_key AS sec, li.po_no AS po
      FROM lg_indent_line li LEFT JOIN lg_indent i ON i.id = li.indent_id WHERE li.s5_lg_row_id IS NOT NULL AND li.po_no IS NOT NULL`).catch(() => []);
  const poOf = new Map<string, Set<string>>();
  for (const r of s5) {
    const k = `${indentKeyOf(r.ino) ?? r.ino}|${secKey(r.sec)}`;
    poOf.set(k, (poOf.get(k) ?? new Set()).add(poNoKey(r.po)));
  }
  const indents: IndentLine[] = [];
  const appKeys = new Set<string>();
  for (const r of app) {
    const ik = indentKeyOf(r.erp) ?? indentKeyOf(r.ino) ?? poNoKey(r.ino);
    const sec = secKey(r.sec);
    appKeys.add(`${ik}|${r.ord}|${sec}`);
    const pos = new Set<string>(poOf.get(`${ik}|${sec}`) ?? []);
    if (r.ref) pos.add(poNoKey(r.ref));
    indents.push({ indentKey: ik, indentNo: r.erp ? `${r.erp} (${r.ino})` : r.ino, seq: 0, date: r.d, section: sec, kg: r.kg ?? 0, orderId: r.ord, lgOrderId: null, poKeys: [...pos], source: 'APP' });
  }
  let lgSkipped = 0;
  for (const r of lg) {
    const ik = indentKeyOf(r.ino) ?? poNoKey(r.ino ?? '');
    const sec = secKey(r.sec);
    if (!sec || !ik) continue;
    if (r.ord && appKeys.has(`${ik}|${r.ord}|${sec}`)) {
      lgSkipped += 1;
      continue;
    }
    indents.push({ indentKey: ik, indentNo: r.ino ?? ik, seq: 0, date: r.d ?? r.rd, section: sec, kg: r.kg ?? 0, orderId: r.ord, lgOrderId: r.ord ? null : r.lgo, poKeys: [...(poOf.get(`${ik}|${sec}`) ?? [])], source: 'LEGACY' });
  }
  // raising order: date, then the number inside the indent no.
  const n = (s: string) => Number((s.match(/\d+/) ?? ['0'])[0]);
  indents.sort((a, b) => (a.date ?? '9999') < (b.date ?? '9999') ? -1 : (a.date ?? '9999') > (b.date ?? '9999') ? 1 : n(a.indentKey) - n(b.indentKey));
  indents.forEach((l, i) => (l.seq = i));

  // ---- purchases
  const rows = await prisma.$queryRaw<{ id: bigint; d: string; party: string | null; vno: string | null; ref: string | null; item: string | null; qty: number | null; uom: string | null; narr: string | null; vt: string | null; inv: string | null }[]>(sql`
    SELECT id, to_char(voucher_date, 'YYYY-MM-DD') AS d, party_name AS party, voucher_no AS vno, order_ref AS ref, item_name AS item, qty::float AS qty, uom, narration AS narr, voucher_type AS vt, supplier_invoice_no AS inv
      FROM tl_purchase WHERE coalesce(voucher_type, '') !~* '(debit|credit)'`).catch(() => []);
  const sizes = await prisma.$queryRaw<{ pid: bigint; sec: string; kg: number }[]>(sql`SELECT tl_purchase_id AS pid, section_key AS sec, kg::float AS kg FROM tally_voucher_size`).catch(() => []);
  const sizeOf = new Map<string, { sec: string; kg: number }[]>();
  for (const s of sizes) sizeOf.set(String(s.pid), [...(sizeOf.get(String(s.pid)) ?? []), { sec: secKey(s.sec), kg: s.kg }]);
  // Generic Tally items ("MS Angle", "MS FLAT") carry no size: the gate register (AD Report IN-OUT, same supplier bill no.)
  // and app RM receipts (same bill no.) give the sizes of that bill, the Tally kg is split in their proportion.
  const invKey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/^(INV|BILL|NO)[^0-9A-Z]*/g, '').replace(/[^0-9A-Z]/g, '');
  const firstWord = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/^M\/?S\.?\s*/, '').split(/[^A-Z0-9]+/).filter(Boolean)[0] ?? '';
  // kg/m of each section (section master) – to split one text naming several sections / lengths / pieces by weight
  const kgmOf = new Map<string, number>();
  for (const m of await prisma.$queryRaw<{ k: string; v: number }[]>(sql`SELECT section_key AS k, kg_per_m::float AS v FROM section_master WHERE kg_per_m > 0`).catch(() => []))
    if (!kgmOf.has(secKey(m.k))) kgmOf.set(secKey(m.k), m.v);
  /** "100x50x6.2x6600x397" = one section; "50x50x6x7113x164x50x50x6x7124x235" = parts weighed by kg/m × length × pcs
   *  (Puja 21-12-2026). Several sections without lengths / pieces or kg/m = no size from this text. */
  const splitBySize = (text: string | null, kg: number): { sec: string; kg: number }[] => {
    const parts = parseSizeText(text).filter((p) => p.section.includes('x') || /ROUND|SQ/i.test(String(text)));
    const secs = new Set(parts.map((p) => p.section));
    if (!parts.length || !(kg > 0)) return [];
    if (secs.size === 1) return [{ sec: parts[0].section, kg }];
    const w = parts.map((p) => (p.lengthMm && p.pcs && kgmOf.get(p.section) ? (kgmOf.get(p.section)! * p.lengthMm * p.pcs) / 1000 : null));
    if (w.some((x) => x === null)) return [];
    const tot = (w as number[]).reduce((a, b) => a + b, 0);
    const by = new Map<string, number>();
    parts.forEach((p, i) => by.set(p.section, (by.get(p.section) ?? 0) + (kg * (w[i] as number)) / tot));
    return [...by.entries()].map(([sec, k]) => ({ sec, kg: Math.round(k * 1000) / 1000 }));
  };
  const billSizes = new Map<string, { sec: string; kg: number; party: string | null; d: string; src: string }[]>();
  const addBill = (inv: string | null, r: { sec: string; kg: number; party: string | null; d: string; src: string }) => {
    const k = invKey(inv);
    if (!k || !r.sec || !(r.kg > 0)) return;
    billSizes.set(k, [...(billSizes.get(k) ?? []), r]);
  };
  for (const g of await prisma.$queryRaw<{ inv: string | null; sec: string | null; kg: number | null; party: string | null; d: string }[]>(sql`
    SELECT invoice_no AS inv, coalesce(description, size_key) AS sec, kg::float AS kg, party, to_char(received_date, 'YYYY-MM-DD') AS d FROM gate_inward_lines WHERE direction = 'IN' AND kind = 'RM' AND received_date IS NOT NULL`).catch(() => []))
    for (const part of splitBySize(g.sec, g.kg ?? 0)) addBill(g.inv, { sec: part.sec, kg: part.kg, party: g.party, d: g.d, src: 'gate register' });
  for (const g of await prisma.$queryRaw<{ inv: string | null; sec: string; kg: number | null; party: string | null; d: string }[]>(sql`
    SELECT r.invoice_no AS inv, l.section_key AS sec, l.wt_kg::float AS kg, r.supplier AS party, to_char(r.receipt_date, 'YYYY-MM-DD') AS d FROM rm_receipts r JOIN rm_receipt_lots l ON l.receipt_id = r.id`).catch(() => []))
    addBill(g.inv, { sec: secKey(g.sec), kg: g.kg ?? 0, party: g.party, d: g.d, src: 'app RM receipt' });
  const cat = (item: string, sec: string) => {
    const n = sec.split('x').map(Number);
    if (/ANGLE/i.test(item)) return n.length >= 3 || (n.length === 2 && n[0] === n[1]);
    if (/FLAT/i.test(item)) return n.length === 2 && n[1] <= 25 && n[0] > n[1];
    if (/CHANNEL|ISMC/i.test(item)) return n.length >= 2 && n[1] >= 25 && n[0] > n[1];
    if (/SQ/i.test(item)) return n.length <= 2 && (n.length === 1 || n[0] === n[1]);
    if (/ROUND|ROD/i.test(item)) return n.length === 1;
    return true;
  };
  let fromBill = 0;
  let byQty = 0;
  let byType = 0;
  const rs = (await prisma.$queryRaw<{ t: number | null; d: number | null }[]>(sql`SELECT qty_tol_pct::float AS t, po_wait_days AS d FROM recon_settings WHERE id = 1`).catch(() => []))[0];
  const qtyTol = rs?.t ?? 1;
  const qtyDays = rs?.d ?? 15;
  const purchases: Purchase[] = [];
  const meta = new Map<string, { party: string | null; vno: string | null; d: string }>();
  const skipped: Record<string, unknown>[] = [];
  for (const r of rows) {
    const id = String(r.id);
    const item = r.item ?? '';
    if (!STEEL.test(item) || NOT_STEEL.test(item)) continue;
    meta.set(id, { party: r.party, vno: r.vno, d: r.d });
    const poKey = r.ref ? poNoKey(r.ref) : null;
    const indentKey = indentKeyOf(`${r.ref ?? ''} ${r.narr ?? ''}`);
    const known = sizeOf.get(id);
    if (known?.length) {
      for (const s of known) if (s.sec && s.kg > 0) purchases.push({ id, date: r.d, section: s.sec, kg: s.kg, poKey, indentKey, supplier: r.party });
      continue;
    }
    const itemParts = splitBySize(item, r.qty && /^(KG|KGS)$/i.test(r.uom ?? '') ? r.qty : r.qty && /^(MT|TON|TONNE)/i.test(r.uom ?? '') ? r.qty * 1000 : 0);
    if (itemParts.length > 1) {
      for (const pp of itemParts) purchases.push({ id, date: r.d, section: pp.sec, kg: pp.kg, poKey, indentKey, supplier: r.party });
      continue;
    }
    const sec = multiSection(item) ? '' : secKey(item);
    const kg = r.qty && /^(KG|KGS)$/i.test(r.uom ?? '') ? r.qty : r.qty && /^(MT|TON|TONNE)/i.test(r.uom ?? '') ? r.qty * 1000 : null;
    if (kg && (!sec || sec.split('x').length < 2)) {
      const fw = firstWord(r.party);
      const all = (billSizes.get(invKey(r.inv)) ?? []).filter((b) => !fw || firstWord(b.party) === fw || Math.abs(Date.parse(b.d) - Date.parse(r.d)) <= 15 * 864e5);
      let fit = all.filter((b) => cat(item, b.sec));
      // Puja 21-12-2026 "qty se match karo": no bill no. match -> a gate / receipt bill of the same supplier within
      // PO_QTY_DAYS whose kg of this item type equals the Tally kg (recon qty tolerance); only one such bill.
      if (!fit.length && fw) {
        const groups = new Map<string, { sec: string; kg: number; party: string | null; d: string; src: string }[]>();
        for (const [bk, arr] of billSizes) for (const b of arr) {
          if (firstWord(b.party) !== fw || Math.abs(Date.parse(b.d) - Date.parse(r.d)) > qtyDays * 864e5 || !cat(item, b.sec)) continue;
          const g = `${bk}|${b.d}`;
          groups.set(g, [...(groups.get(g) ?? []), b]);
        }
        const same = [...groups.values()].filter((g) => Math.abs(g.reduce((a, b) => a + b.kg, 0) - kg) <= (kg * qtyTol) / 100 + 0.5);
        if (same.length === 1) {
          fit = same[0];
          byQty += 1;
        }
      }
      const use = fit;
      const tot = use.reduce((a, b) => a + b.kg, 0);
      if (tot > 0) {
        fromBill += 1;
        for (const b of use) purchases.push({ id, date: r.d, section: b.sec, kg: Math.round((kg * b.kg) / tot * 1000) / 1000, poKey, indentKey, supplier: r.party });
        continue;
      }
    }
    // still no size: the item type (angle / flat / channel …) goes to the indent of that type raised around the purchase
    // date whose open kg equals the purchase kg (Puja 21-12-2026 "indent date and qty around that date"), see lib
    const type = /ANGLE/i.test(item) ? 'ANGLE' : /FLAT/i.test(item) ? 'FLAT' : /CHANNEL|ISMC/i.test(item) ? 'CHANNEL' : /SQ/i.test(item) ? 'SQ' : /ROUND|ROD/i.test(item) ? 'ROUND' : null;
    if (kg && type && (!sec || sec.split('x').length < 2)) {
      purchases.push({ id, date: r.d, section: `*${type}`, kg, poKey, indentKey, supplier: r.party });
      byType += 1;
      continue;
    }
    if (!sec || sec.split('x').length < 2 || !kg) {
      skipped.push({ voucher: r.vno, date: r.d, supplier: r.party, item, qty: r.qty, uom: r.uom, why: !kg ? 'qty not in kg / MT' : 'size not in the item name and not set (Steel – size pending)' });
      continue;
    }
    purchases.push({ id, date: r.d, section: sec, kg, poKey, indentKey, supplier: r.party });
  }

  const typeOf = (t: string) => (sec: string) => cat(t === 'SQ' ? 'SQ' : t === 'ROUND' ? 'ROUND' : t, sec);
  const map = mapPurchases(purchases, indents, { typeMatch: typeOf, qtyTolPct: qtyTol, aroundDays: qtyDays });
  if (ctx.apply) {
    await prisma.$executeRaw(sql`DELETE FROM purchase_order_map`);
    for (const m of map) {
      const mt = meta.get(m.purchaseId)!;
      await prisma.$executeRaw(sql`INSERT INTO purchase_order_map (tl_purchase_id, purchase_date, supplier, voucher_no, section_key, kg, indent_no, order_id, lg_order_id, basis, created_by_name)
        VALUES (${BigInt(m.purchaseId)}, ${mt.d}::date, ${mt.party}, ${mt.vno}, ${m.section}, ${m.kg}, ${m.indentNo}, ${m.orderId}, ${m.lgOrderId}, ${m.basis}, ${user!.name})`);
    }
    await prisma.$executeRaw(sql`INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_id, user_name)
      VALUES ('purchase_order_map', 0, 'rebuild', NULL, ${`${map.length} rows from ${purchases.length} purchase lines`}, ${user!.id}, ${user!.name})`);
    const { recheckContractorBills } = await import('@/modules/accounts/server/contractorBillMarks');
    await recheckContractorBills().catch(() => 0);
  }

  // per order summary
  const orders = await prisma.order.findMany({ select: { id: true, poNumber: true } });
  const poOfOrder = new Map(orders.map((o) => [o.id, o.poNumber]));
  const per = new Map<string, { indented: number; got: number; assumed: number; first: string; last: string }>();
  for (const l of indents) {
    const k = l.orderId ? `order ${poOfOrder.get(l.orderId) ?? l.orderId}` : l.lgOrderId ? `legacy order #${l.lgOrderId}` : 'no order';
    const e = per.get(k) ?? { indented: 0, got: 0, assumed: 0, first: '', last: '' };
    e.indented += l.kg;
    per.set(k, e);
  }
  for (const m of map) {
    const k = m.orderId ? `order ${poOfOrder.get(m.orderId) ?? m.orderId}` : m.lgOrderId ? `legacy order #${m.lgOrderId}` : 'stock (no open indent)';
    const e = per.get(k) ?? { indented: 0, got: 0, assumed: 0, first: '', last: '' };
    const d = meta.get(m.purchaseId)!.d;
    e.got += m.kg;
    if (/^Assumed/.test(m.basis)) e.assumed += m.kg;
    e.first = !e.first || d < e.first ? d : e.first;
    e.last = !e.last || d > e.last ? d : e.last;
    per.set(k, e);
  }
  const bases: Record<string, number> = {};
  for (const m of map) {
    const b = m.basis.replace(/ \(.*$/, '').replace(/indent [^,]+$/, 'indent');
    bases[b] = (bases[b] ?? 0) + m.kg;
  }
  return {
    Summary: [
      { item: 'Indent lines (app / legacy; legacy replaced by app)', value: `${indents.filter((l) => l.source === 'APP').length} / ${indents.filter((l) => l.source === 'LEGACY').length}; ${lgSkipped}` },
      { item: 'Steel purchase lines mapped / skipped', value: `${new Set(purchases.map((p) => p.id)).size} / ${skipped.length}` },
      { item: 'Generic items sized from the same bill no. / by same supplier + kg / only the item type (indent date + qty)', value: `${fromBill - byQty} / ${byQty} / ${byType}` },
      { item: 'Kg by basis', value: Object.entries(bases).map(([k, v]) => `${k}: ${Math.round(v)}`).join(' · ') },
      { item: ctx.apply ? 'Map rows written' : 'Map rows that would be written', value: map.length },
    ],
    Orders: [...per.entries()].map(([k, e]) => ({ order: k, 'indented kg': Math.round(e.indented), 'purchased kg mapped': Math.round(e.got), 'of which assumed (oldest open indent)': Math.round(e.assumed), 'first purchase': e.first, 'last purchase': e.last })).sort((a, b) => b['purchased kg mapped'] - a['purchased kg mapped']),
    Map: map.slice(0, 20000).map((m) => ({ date: meta.get(m.purchaseId)!.d, voucher: meta.get(m.purchaseId)!.vno, supplier: meta.get(m.purchaseId)!.party, section: m.section, kg: m.kg, indent: m.indentNo ?? '', order: m.orderId ? poOfOrder.get(m.orderId) ?? m.orderId : m.lgOrderId ? `legacy #${m.lgOrderId}` : '', basis: m.basis })),
    Skipped: skipped,
  };
}
