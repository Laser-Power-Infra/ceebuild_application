// Stock earmarked for a group of orders (Puja 11-12-2026: "stock earmarked for UPCL orders – NC26Y-00008 / NC26Y-00016,
// O226Y-00051, AKS-UPCL 'AKS/RNC/UPCL/Uttarakhand/PO/14(A)' – is not offered to other orders"). Pure and client-safe –
// tests/openNeed.test.ts.
//
//  - A stock row (cut piece / store bar) is earmarked when its note says "<TAG> – DO NOT USE FOR OTHER ORDERS" (the
//    galvanised-parts import writes "UPCL – DO NOT USE FOR OTHER ORDERS"), when its note names a tag or a PO of the
//    earmark list (exec_settings STOCK_EARMARK, "UPCL: NC26Y-00008, …; <TAG>: <PO>, …"), or when it is reserved to an
//    order of a listed tag.
//  - Orders of a tag = the POs listed for it + every order whose PO no., utility, project, end client, scheme or
//    client names the tag as a word. An earmarked row is offered only to those orders (none found = to no order).

import { poNoKey } from '@/lib/orders/poNumber';

export interface EarmarkSetting {
  tag: string;
  poNos: string[];
}

/** "UPCL: NC26Y-00008, NC26Y-00016; KESCO: N926Y-00023" -> [{ tag: 'UPCL', poNos: [...] }, …]; a bare "UPCL" = tag only. */
export function parseEarmarkSetting(v: string | null | undefined): EarmarkSetting[] {
  const out: EarmarkSetting[] = [];
  for (const part of String(v ?? '').split(';')) {
    const t = part.trim();
    if (!t) continue;
    const i = t.indexOf(':');
    const tag = (i < 0 ? t : t.slice(0, i)).trim().toUpperCase();
    if (!tag) continue;
    const poNos = i < 0 ? [] : t.slice(i + 1).split(',').map((p) => p.trim()).filter(Boolean);
    const e = out.find((x) => x.tag === tag);
    if (e) e.poNos.push(...poNos);
    else out.push({ tag, poNos });
  }
  return out;
}

const DNU = /([A-Za-z0-9&]+)\s*[–—-]+\s*DO\s+NOT\s+USE\s+FOR\s+OTHER\s+ORDERS/i;

/** Tag of "<TAG> – DO NOT USE FOR OTHER ORDERS" in a note (upper case), else null. */
export function earmarkTagOfNote(note: string | null | undefined): string | null {
  const m = DNU.exec(String(note ?? ''));
  return m ? m[1].toUpperCase() : null;
}

const wordRe = (tag: string) => new RegExp(`(^|[^A-Z0-9])${tag.replace(/[^A-Z0-9]/g, (c) => `\\${c}`)}([^A-Z0-9]|$)`);

export interface EarmarkOrder {
  id: number;
  poNumber: string;
  /** Utility, project, end client, scheme, client / party – any may be null. */
  words: (string | null | undefined)[];
}

/** Orders of a tag: listed POs + orders naming the tag as a word (PO no., utility, project, end client, scheme, client). */
export function ordersOfTag(tag: string, setting: EarmarkSetting[], orders: EarmarkOrder[]): number[] {
  const t = tag.toUpperCase();
  const listed = new Set((setting.find((s) => s.tag === t)?.poNos ?? []).map(poNoKey).filter(Boolean));
  const re = wordRe(t);
  return orders.filter((o) => listed.has(poNoKey(o.poNumber)) || [o.poNumber, ...o.words].some((w) => re.test(String(w ?? '').toUpperCase()))).map((o) => o.id);
}

export interface Earmark {
  tag: string;
  /** Orders the row may go to. */
  orderIds: number[];
  /** Why the row is earmarked, in business words. */
  why: string;
}

/** Earmark of a stock row (null = free for every order). `reservedOrderId` = the order the row is reserved to, if any. */
export function stockEarmark(row: { note?: string | null; reservedOrderId?: number | null }, setting: EarmarkSetting[], orders: EarmarkOrder[]): Earmark | null {
  const noteTag = earmarkTagOfNote(row.note);
  if (noteTag) return { tag: noteTag, orderIds: ordersOfTag(noteTag, setting, orders), why: `${noteTag} – do not use for other orders (stock note)` };
  const note = String(row.note ?? '').toUpperCase();
  const noteKey = note.replace(/[^A-Z0-9]/g, '');
  for (const s of setting) {
    const po = s.poNos.find((p) => poNoKey(p) && noteKey.includes(poNoKey(p)));
    if (po || (note && wordRe(s.tag).test(note))) return { tag: s.tag, orderIds: ordersOfTag(s.tag, setting, orders), why: `Noted for ${po ? `PO ${po}` : s.tag} (stock note)` };
  }
  if (row.reservedOrderId) {
    for (const s of setting) {
      const ids = ordersOfTag(s.tag, setting, orders);
      if (ids.includes(row.reservedOrderId)) {
        const po = orders.find((o) => o.id === row.reservedOrderId)?.poNumber;
        return { tag: s.tag, orderIds: ids, why: `Reserved to ${s.tag} order${po ? ` ${po}` : ''}` };
      }
    }
  }
  return null;
}
