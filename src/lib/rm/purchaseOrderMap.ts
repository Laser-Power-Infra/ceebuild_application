// Purchases -> orders through the indent (Puja 21-12-2026: "jo indent hue hain jis order ke against aaye the, uske
// against mapping karo … as indented, tabhi to wo aaya hoga, jis bhi vendor se aaya … purchase data hai jitna, har order
// se map karo"). Steel is bought only because it was indented, whoever supplied it. So every purchase line (section + kg)
// goes to the indent it was bought for, and the indent's orders take it:
//   1 our PO no. on the purchase (Tally order ref) = the PO of an indent line of the same section -> those indents
//   2 the indent no. (CIND…) written on the purchase -> that indent
//   3 else the oldest indent of the same section raised on or before the purchase date that still has kg open
//     ("Assumed – oldest open indent of the section")
// Within an indent the kg goes to its order lines oldest first, up to each line's indented kg; kg beyond every open
// indent = "No open indent – stock". Rules only, no AI. Pure (testable).

export type IndentLine = {
  indentKey: string; // normalised indent no. (CIND115/25-26 -> CIND1152526)
  indentNo: string;
  seq: number; // order of raising (date, then number)
  date: string | null; // YYYY-MM-DD raised / planned
  section: string; // normalised size key (100x50)
  kg: number; // indented kg for this order line
  orderId: number | null; // app order
  lgOrderId: number | null; // legacy order when no app order
  poKeys: string[]; // our PO nos. (normalised) placed against this indent + section
  source: string; // APP | LEGACY
};
export type Purchase = { id: string; date: string; section: string; kg: number; poKey: string | null; indentKey: string | null; supplier: string | null };
export type MapRow = { purchaseId: string; section: string; kg: number; indentNo: string | null; orderId: number | null; lgOrderId: number | null; basis: string };

export const indentKeyOf = (s: string | null | undefined) => {
  const m = String(s ?? '').toUpperCase().match(/CIND\s*[-/]?\s*(\d+)\s*[/-]?\s*(\d{2})?\s*-?\s*(\d{2})?/);
  return m ? `CIND${Number(m[1])}${m[2] ?? ''}${m[3] ?? ''}` : null;
};

export type MapOpts = { typeMatch?: (type: string) => (section: string) => boolean; qtyTolPct?: number; aroundDays?: number };

/** A purchase without a size (section "*ANGLE"): the indent lines of that item type. First the indent raised within
 *  aroundDays before the purchase whose open kg of the type equals the purchase kg (qty tolerance), nearest date first;
 *  else the oldest open indent of the type ("Assumed"). */
function typeCands<T extends IndentLine & { left: number }>(p: Purchase, open: T[], o: MapOpts): { cands: T[]; basis: string | null } {
  const t = p.section.slice(1);
  const m = o.typeMatch?.(t);
  if (!m) return { cands: [], basis: null };
  const lines = open.filter((l) => m(l.section) && l.left > 0.0005 && (!l.date || l.date <= p.date));
  const by = new Map<string, T[]>();
  for (const l of lines) by.set(l.indentKey, [...(by.get(l.indentKey) ?? []), l]);
  const tol = (p.kg * (o.qtyTolPct ?? 1)) / 100 + 0.5;
  const day = (d: string | null) => (d ? (Date.parse(p.date) - Date.parse(d)) / 864e5 : 9999);
  const near = [...by.values()]
    .filter((g) => day(g[0].date) <= (o.aroundDays ?? 15) && Math.abs(g.reduce((a, l) => a + l.left, 0) - p.kg) <= tol)
    .sort((a, b) => day(a[0].date) - day(b[0].date));
  if (near.length) return { cands: near[0], basis: `Item type ${t} – indent ${near[0][0].indentNo} raised ${near[0][0].date ?? ''} with the same open kg` };
  return { cands: lines.sort((a, b) => a.seq - b.seq), basis: null };
}

export function mapPurchases(purchases: Purchase[], indents: IndentLine[], o: MapOpts = {}): MapRow[] {
  const open = indents.map((l) => ({ ...l, left: Math.max(0, l.kg) }));
  const bySection = new Map<string, typeof open>();
  for (const l of open) bySection.set(l.section, [...(bySection.get(l.section) ?? []), l]);
  for (const arr of bySection.values()) arr.sort((a, b) => a.seq - b.seq);
  const out: MapRow[] = [];
  for (const p of [...purchases].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1))) {
    const typed = p.section.startsWith('*');
    const sec = typed ? open.filter((l) => o.typeMatch?.(p.section.slice(1))(l.section)) : bySection.get(p.section) ?? [];
    let cands: typeof open = [];
    let basis = '';
    if (typed) {
      const pos = p.poKey ? sec.filter((l) => l.poKeys.includes(p.poKey!)) : [];
      const tc = pos.length ? { cands: pos, basis: `Our PO on the purchase = PO of indent ${[...new Set(pos.map((c) => c.indentNo))].join(', ')} (item type ${p.section.slice(1)})` } : typeCands(p, open, o);
      cands = tc.cands;
      basis = tc.basis ?? '';
    }
    if (!typed && p.poKey) {
      cands = sec.filter((l) => l.poKeys.includes(p.poKey!));
      if (cands.length) basis = `Our PO on the purchase = PO of indent ${[...new Set(cands.map((c) => c.indentNo))].join(', ')}`;
    }
    if (!typed && !cands.length && p.indentKey) {
      cands = sec.filter((l) => l.indentKey === p.indentKey);
      if (cands.length) basis = `Indent no. ${cands[0].indentNo} written on the purchase`;
    }
    let assumed = typed && !basis;
    if (!typed && !cands.length) {
      cands = sec.filter((l) => l.left > 0.0005 && (!l.date || l.date <= p.date));
      assumed = true;
    }
    let left = p.kg;
    // indents in raising order; within one indent its order lines oldest first (already by seq)
    for (const l of cands) {
      if (left <= 0.0005) break;
      if (l.left <= 0.0005) continue;
      const take = Math.min(left, l.left);
      l.left -= take;
      left -= take;
      out.push({ purchaseId: p.id, section: typed ? l.section : p.section, kg: round(take), indentNo: l.indentNo, orderId: l.orderId, lgOrderId: l.lgOrderId, basis: assumed ? `Assumed – oldest open indent of the ${typed ? `item type ${p.section.slice(1)}` : 'section'} (${l.indentNo})` : basis });
    }
    if (left > 0.0005) {
      // matched indent(s) already full: anything left goes to the next open indent of the section, else stock
      if (!assumed) {
        for (const l of sec.filter((x) => x.left > 0.0005 && (!x.date || x.date <= p.date))) {
          if (left <= 0.0005) break;
          const take = Math.min(left, l.left);
          l.left -= take;
          left -= take;
          out.push({ purchaseId: p.id, section: p.section, kg: round(take), indentNo: l.indentNo, orderId: l.orderId, lgOrderId: l.lgOrderId, basis: `Assumed – more than indent ${cands[0].indentNo}, next open indent of the section (${l.indentNo})` });
        }
      }
      if (left > 0.0005) out.push({ purchaseId: p.id, section: p.section, kg: round(left), indentNo: null, orderId: null, lgOrderId: null, basis: sec.length ? 'No open indent of the section on that date – stock' : 'Section never indented – stock' });
    }
  }
  return out;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Puja 21-12-2026: "agar raw material baad me aaya hoga to clear pata chalega ki wo material aane se pehle hi chala gaya,
 *  which means no contractor work applicable against the respective mark it was indented for". A billed mark whose
 *  pieces went out (GI out, else the statement date) before the first purchase mapped to its order + section arrived
 *  was not made from that steel by the contractor. Null when the order has no mapped purchase of the section. */
export function rmArrivedAfter(section: string, outDate: string, purchases: { section: string; date: string; kg: number }[]): { firstDate: string; kg: number } | null {
  const mine = purchases.filter((p) => p.section === section && p.kg > 0);
  if (!mine.length) return null;
  const first = mine.reduce((a, b) => (b.date < a ? b.date : a), mine[0].date);
  if (first <= outDate) return null;
  return { firstDate: first, kg: Math.round(mine.reduce((s, p) => s + p.kg, 0)) };
}

/** Puja 21-12-2026: "100x50x6.2 section, 6600 length, x397 pcs". A size text can carry section, length and pieces,
 *  several in a row ("50x50x6x7113x164x50x50x6x7124x235", "100x50x6600x6.2x242x100x50x6240x6.2x70"). Section = 3
 *  figures for an angle (first two equal), else 2; a thickness (< 20 with a decimal, or a small figure right before a
 *  length) is skipped; a figure >= 1000 is the length; the next whole figure is the pieces. */
export function parseSizeText(text: string | null | undefined): { section: string; lengthMm: number | null; pcs: number | null }[] {
  const n = (String(text ?? '').toUpperCase().match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  const out: { section: string; lengthMm: number | null; pcs: number | null }[] = [];
  let i = 0;
  while (i < n.length) {
    if (n[i] >= 1000) { i += 1; continue; } // stray length without a section
    let sec: number[];
    if (i + 2 < n.length && n[i] === n[i + 1] && n[i + 2] < 1000) { sec = n.slice(i, i + 3); i += 3; }
    else if (i + 1 < n.length && n[i + 1] < 1000) { sec = n.slice(i, i + 2); i += 2; }
    else { sec = [n[i]]; i += 1; }
    // thickness of a channel / beam right after the section ("100x50x6.2") when a length follows
    if (sec.length === 2 && i + 1 < n.length && n[i] < 20 && n[i + 1] >= 1000) i += 1;
    let len: number | null = null;
    let pcs: number | null = null;
    if (i < n.length && n[i] >= 1000) {
      len = n[i];
      i += 1;
      if (i < n.length && n[i] < 20 && !Number.isInteger(n[i])) i += 1; // thickness written after the length
      if (i < n.length && Number.isInteger(n[i]) && n[i] < 1000) {
        // pieces only when what follows is not the start of the next section of the same shape
        pcs = n[i];
        i += 1;
      }
    }
    out.push({ section: sec.join('x'), lengthMm: len, pcs });
  }
  return out;
}
