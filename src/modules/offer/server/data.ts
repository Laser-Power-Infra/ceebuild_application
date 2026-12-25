import 'server-only';
import { prisma } from '@/lib/prisma';
import { manualPrices } from '@/lib/manualPrice';
import { normalizeDocketNo } from '@/lib/dockets';
import { unitCheck, otherInRate } from '@/lib/costing/units';
import { toNum } from '@/lib/bom/parse';
import { offerApprovalMarks } from './approvalWording';
import { isServiceLine, SERVICE_SAC } from '@/lib/offer/serviceLine';
import { weldTermsForOffer } from '@/modules/costing/server/weld';
import { offerDrawingRefs } from './drawingRefs';

// The offer (quotation) content of a docket: the docket header / terms and the priced lines exactly as
// the quotation page shows them. Shared by /api/quotation/[id] (the page) and the server-side offer
// PDF (offer auto-send, Puja 01-12-2026), so the PDF that is sent always matches the page.

export interface OfferLine {
  id: number | string;
  itemNameParty: string | null;
  ourItemName: string | null;
  qty: string | null;
  uom: string | null;
  price: string | null;
  uomOfQtn: string | null;
  unitWtOfMemberKg?: string | null;
  hsn?: string | null;
  finish?: string | null;
  finishNote?: string | null;
  separateLine?: boolean;
  /** Freight / transport line: no finish, no approval mark, rate per its own unit (src/lib/offer/serviceLine.ts). */
  serviceLine?: boolean;
  manualPrice?: { approvedBy: string | null };
  offer?: { same: boolean; rate: number | null; value: number | null; working: string | null; mismatch: string | null };
  /** 03-12-2026 r4: "Subject to approval of drawing / QAP by <utility>" or "Regret" (enquiry drawing options). */
  approval?: { mark: 'SUBJECT_TO_APPROVAL' | 'REGRET'; text: string } | null;
  /** Puja 09-12-2026: drawing no. printed under the item – client's approved drawing with ours in brackets. */
  drawingRef?: string | null;
  [k: string]: unknown;
}

export async function loadOfferData(docketId: number) {
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId } });
  if (!docket) return null;
  const items: OfferLine[] = [];
  let approvalTerm: { label: string; text: string } | null = null;
  if (docket.docketNoQtnNo && docket.docketNoQtnNo.trim() !== '') {
    const rawItems = await prisma.itemTable.findMany({
      where: { docketNoQtnNo: { equals: normalizeDocketNo(docket.docketNoQtnNo), mode: 'insensitive' } },
      orderBy: { id: 'asc' },
    });
    // Items marked OUR ITEM/NOT = NO or OUR ITEM NAME = NO are not quoted.
    const quoted = rawItems.filter((item) => {
      const notVal = (item.ourItemNot || '').trim().toUpperCase();
      const nameVal = (item.ourItemName || '').trim().toUpperCase();
      return notVal !== 'NO' && nameVal !== 'NO';
    });
    // M14: nuts & bolts and bought-out items in the client's purchase scope are quoted as their own
    // lines (from the applied BOM costing), right after the structure item they belong to.
    const costings = await prisma.itemCosting.findMany({ where: { itemId: { in: quoted.map((i) => i.id) }, applied: true }, orderBy: { id: 'desc' } });
    const manual = await manualPrices(quoted);
    // r4: subject to approval / regret marks from the enquiry's pre-approved drawing options (never breaks the offer).
    const appr = await offerApprovalMarks(docket.id, docket.utility, quoted.map((i) => i.id)).catch((e) => {
      console.error('[offer] approval marks', e);
      return null;
    });
    approvalTerm = appr?.term ?? null;
    // Puja 09-12-2026: "client drawing no. (our drawing no.)" under each item (never breaks the offer).
    const drgRefs = await offerDrawingRefs(docket.id, quoted.map((i) => i.id));
    // Puja 30-11 (CEE-000533): the offer is in the enquiry's unit, with the kg working beside the rate.
    const latest = await prisma.itemCosting.findMany({
      where: { itemId: { in: quoted.map((i) => i.id) } },
      orderBy: { id: 'desc' },
      select: { itemId: true, sets: true, blackWtKg: true, galvWtKg: true, billingBasis: true },
    });
    for (const item of quoted) {
      const lc = latest.find((x) => x.itemId === item.id);
      const kgPerSet = lc && lc.sets.toNumber() > 0 ? (lc.billingBasis === 'GALV' ? lc.galvWtKg : lc.blackWtKg).toNumber() / lc.sets.toNumber() : null;
      const u = unitCheck({ qty: toNum(item.qty), enquiryUom: item.uom, price: toNum(item.price), quoteUom: item.uomOfQtn, kgPerSet: kgPerSet ? Math.round(kgPerSet * 1000) / 1000 : null, unitWeight: item.weightPerPiece, sqmPerSet: toNum(item.sqmPerSet) });
      // Service line (freight / transport, CEE-000536): no finish, no drawing / QAP approval mark, the rate as typed
      // in its own unit (per trip), value = qty x rate only when a qty is given.
      const service = isServiceLine(item);
      const a = service ? undefined : appr?.lines.get(item.id);
      const sPrice = toNum(item.price);
      const sQty = toNum(item.qty);
      // A regretted line is listed but carries no value (not in the offer total).
      const offer = service
        ? { same: true, rate: sPrice, value: sPrice !== null && sQty !== null ? Math.round(sPrice * sQty * 100) / 100 : null, working: null, mismatch: null }
        : { same: u.same, rate: u.rateInEnquiryUnit, value: a?.mark === 'REGRET' ? null : u.offerValue, working: u.working, mismatch: u.mismatch };
      const approval = a ? { mark: a.mark, text: a.text } : null;
      const extraFlags = service ? { separateLine: true, serviceLine: true, hsn: item.hsn?.trim() || SERVICE_SAC } : { drawingRef: drgRefs.get(item.id) ?? null };
      items.push(manual[item.id] ? { ...item, ...extraFlags, manualPrice: manual[item.id], offer, approval } : { ...item, ...extraFlags, offer, approval });
      const c = costings.find((x) => x.itemId === item.id);
      if (!c) continue;
      const sets = c.sets.toNumber();
      const setsShown = Math.ceil(sets - 1e-9);
      const extra = (key: string, label: string, total: number) => {
        if (!(total > 0) || !(setsShown > 0)) return;
        items.push({
          id: `${item.id}-${key}`,
          itemNameParty: `${label} for ${item.itemNameParty || item.ourItemName || 'above item'}`,
          ourItemName: label,
          qty: String(setsShown),
          uom: 'SET',
          price: (Math.round((total / setsShown) * 100) / 100).toFixed(2),
          uomOfQtn: 'SET',
          unitWtOfMemberKg: 'SET',
          separateLine: true,
          offer: { same: true, rate: Math.round((total / setsShown) * 100) / 100, value: Math.round(Math.round((total / setsShown) * 100) * setsShown) / 100, working: null, mismatch: null },
        });
      };
      // Minmoy 08-12-2026 (CEE-000542: one enquiry line, the offer showed two): nuts & bolts and bought-out items of a
      // line quoted per set go INTO that line's rate (rate + their cost per set, same total). Only a line in another
      // unit (kg / MT …) or with a unit mismatch keeps them as separate lines. A manual price is final: nothing is added.
      const main = items[items.length - 1];
      const perSet = main?.id === item.id && !!main.offer && main.offer.rate !== null && main.offer.value !== null && !main.offer.mismatch && sQty !== null && Math.abs(sQty - setsShown) < 1e-9;
      const parts: [string, string, number][] = [
        ['nb', 'Nuts & Bolts (separate item)', c.nbSellTotal.toNumber()],
        ['bo', 'Bought-out items', c.boSellTotal.toNumber()],
      ];
      // Minmoy 08-12-2026: a manual price is the final all-in price – kept as typed, no N&B / bought-out added or listed.
      if (manual[item.id]) continue;
      // 25-12-2026 (CEE-000550): the applied rate already carries them – nothing added or listed a second time.
      const costedQty = Number((c.detail as { itemQty?: number | null } | null)?.itemQty ?? NaN);
      if (otherInRate({ rate: toNum(item.price), qty: Number.isFinite(costedQty) ? costedQty : sQty, sellTotal: c.sellTotal.toNumber(), other: parts.reduce((a, p) => a + p[2], 0) })) continue;
      // Puja 25-12-2026: nuts & bolts are always costed separately; when the enquiry gives no bolt quantity (the line
      // does not ask for bolts / hardware itself) they go as a SEPARATE add-on line with the assumption written on it –
      // never silently inside the structure rate.
      const nbAsked = /\b(bolts?|nuts?|fasteners?|hardware)\b/i.test(`${item.itemNameParty ?? ''}`);
      if (!nbAsked) {
        const nb = parts.find((p) => p[0] === 'nb');
        if (nb && nb[2] > 0) extra('nb', 'Nuts & Bolts (add-on item – quantity assumed as per drawing / IS, not given in the enquiry; please confirm)', nb[2]);
        parts.splice(parts.findIndex((p) => p[0] === 'nb'), 1);
      }
      if (perSet && main.offer) {
        let rate = main.offer.rate!;
        const add: string[] = [];
        for (const [, label, total] of parts) {
          if (!(total > 0)) continue;
          const r = Math.round((total / setsShown) * 100) / 100;
          rate = Math.round((rate + r) * 100) / 100;
          add.push(`${label.replace(' (separate item)', '').toLowerCase()} Rs ${r.toLocaleString('en-IN')}/set`);
        }
        if (add.length) (main as { price: string | null }).price = rate.toFixed(2);
        if (add.length) main.offer = { ...main.offer, rate, value: Math.round(rate * sQty! * 100) / 100, working: `${main.offer.working ? `${main.offer.working} + ` : ''}${add.join(' + ')} = Rs ${rate.toLocaleString('en-IN')}/set` };
      } else for (const [key, label, total] of parts) extra(key, label, total);
    }
  }
  // Welding content (Puja 06-12-2026): Assumptions clause + variation per extra weld-m when the costing carries welding.
  const weldTerms = await weldTermsForOffer(docket.id);
  return { docket, items, approvalTerm, weldTerms };
}
