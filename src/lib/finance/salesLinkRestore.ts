// Saved Tally sales <-> order links are never undone by a rule change or a re-run (Puja 06-12-2026, fix list 6).
// Pure – tests/salesLinkRestore.test.ts.
//
// Every link / unlink of a Tally sales voucher is in edit_logs (table tl_order_links):
//   field "tl_sales.order"  record = first tl_sales row of the voucher; new value = JSON { orderId, split?, by } or
//                           "UNDONE – …" (Undo, AI review "not OK", no-order mark, Puja's wrong-link list)
//   field "tl_sales.tag"    record = one tl_sales row; new value = JSON [{ orderId, share }] (older tag screen)
// A voucher whose LAST logged event is a link, that has no tl_order_links row now and no "no order" mark, lost its
// link without an Undo: the link is put back as it was (same orders, shares and "linked by"). An explicit Undo is
// the last event, so it is never reversed; an order that no longer exists is never linked.

export interface LinkLog {
  id: number;
  recordId: number;
  fieldName: string;
  newValue: string | null;
  userName: string | null;
}
export interface LinkPart {
  orderId: number;
  share: number;
}
export type LinkEvent = { kind: 'LINK'; parts: LinkPart[]; by: string; logId: number; /** tag screen: only this tl_sales row; else every row of the voucher */ rowId?: string } | { kind: 'UNDONE'; logId: number };

export const SALES_LINK_FIELDS = ['tl_sales.order', 'tl_sales.tag'] as const;

/** One edit_logs row as a link event (null = not readable – ignored, never guessed). */
export function parseSalesLinkLog(l: LinkLog, poToId: (po: string) => number | null): LinkEvent | null {
  const raw = (l.newValue ?? '').trim();
  if (l.fieldName === 'tl_sales.order') {
    if (/^UNDONE/i.test(raw)) return { kind: 'UNDONE', logId: l.id };
    let j: { orderId?: unknown; split?: { po?: string; share?: number }[]; by?: string };
    try {
      j = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!j || typeof j !== 'object') return null;
    const by = String(j.by ?? l.userName ?? 'restored').slice(0, 200);
    if (Array.isArray(j.split) && j.split.length > 1) {
      const parts: LinkPart[] = [];
      for (const s of j.split) {
        const id = s.po ? poToId(String(s.po)) : null;
        if (!id || !(Number(s.share) > 0)) return null;
        parts.push({ orderId: id, share: Number(s.share) });
      }
      return { kind: 'LINK', parts, by, logId: l.id };
    }
    const id = Number(j.orderId);
    return Number.isInteger(id) && id > 0 ? { kind: 'LINK', parts: [{ orderId: id, share: 1 }], by, logId: l.id } : null;
  }
  if (l.fieldName === 'tl_sales.tag') {
    let j: unknown;
    try {
      j = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!Array.isArray(j)) return null;
    if (!j.length) return { kind: 'UNDONE', logId: l.id };
    const parts = j.map((x: { orderId?: unknown; share?: unknown }) => ({ orderId: Number(x.orderId), share: Number(x.share) }));
    if (parts.some((p) => !Number.isInteger(p.orderId) || !(p.share > 0))) return null;
    return { kind: 'LINK', parts, by: String(l.userName ?? 'restored').slice(0, 200), logId: l.id, rowId: String(l.recordId) };
  }
  return null;
}

export interface RestoreVoucher {
  key: string;
  /** tl_sales row ids of the voucher. */
  ids: string[];
  /** Has a tl_order_links row now. */
  linked: boolean;
  /** Marked "no order" (scrap / misc). */
  noOrder: boolean;
}

export interface RestoreLink {
  key: string;
  /** tl_sales rows to link (the tagged row, else every row of the voucher). */
  rowIds: string[];
  parts: LinkPart[];
  by: string;
  logId: number;
}

/** Vouchers whose last logged event is a link that is no longer stored: what to put back. */
export function linksToRestore(logs: LinkLog[], vouchers: RestoreVoucher[], orderExists: (id: number) => boolean, poToId: (po: string) => number | null): RestoreLink[] {
  const keyOfRow = new Map<string, string>();
  for (const v of vouchers) for (const id of v.ids) keyOfRow.set(String(id), v.key);
  const last = new Map<string, LinkEvent>();
  for (const l of [...logs].sort((a, b) => a.id - b.id)) {
    const key = keyOfRow.get(String(l.recordId));
    if (!key) continue;
    const e = parseSalesLinkLog(l, poToId);
    if (e) last.set(key, e);
  }
  const out: RestoreLink[] = [];
  for (const v of vouchers) {
    if (v.linked || v.noOrder) continue;
    const e = last.get(v.key);
    if (!e || e.kind !== 'LINK') continue;
    if (!e.parts.every((p) => orderExists(p.orderId))) continue;
    const total = e.parts.reduce((t, p) => t + p.share, 0);
    if (Math.abs(total - 1) > 0.001) continue;
    out.push({ key: v.key, rowIds: e.rowId ? [e.rowId] : v.ids, parts: e.parts, by: e.by, logId: e.logId });
  }
  return out;
}

/** A stored link made by a person (Fix, Link best, split, FIFO, tag, order created from Tally) – not by the rules / AI. */
export const linkedByHand = (by: string | null | undefined) => !/^(?:Auto – |AI – |Rule – )/.test(by ?? '');
