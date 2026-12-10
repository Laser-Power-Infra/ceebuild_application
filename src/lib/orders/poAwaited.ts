// PO awaited – provisional lines and block reasons (Puja 08-12-2026 brief, PART F "Advance processing + outside-cut
// material + block reasons"; backlog 3.10). Pure and client-safe (tested in tests/poAwaited.test.ts).
//
// Her words:
//  - an order marked "advance processing" (PO awaited) gets PROVISIONAL order lines so indent, stage entry, scrap,
//    galvanising OUT/IN, inspection and packing work against them; badge "Provisional – PO awaited"; "Apply fresh PO"
//    converts them to real lines (same ids, entries kept); cancelling flags every entry for Admin decision;
//  - job-work / outside-cut material received back passes hold point 4.1 by a simple receipt check (mark, pcs, kg,
//    dimension check) and becomes eligible for galvanising OUT;
//  - when an entry is blocked, the exact reason is shown on screen (not cleared at 4.1 / no PO line / BOM balance 0 /
//    revision pending) instead of failing silently.
// Dispatch and invoice are not in her list of what works against provisional lines: they wait for the fresh PO.

export const PROVISIONAL_LABEL = 'Provisional – PO awaited';

/** Order booked before the client's PO: its PO no. is the placeholder "PO AWAITED – …" (e.g. "PO AWAITED – ADV-33SETS"). */
export const isPoAwaitedNo = (po: string | null | undefined): boolean => /^\s*PO\s*AWAITED/i.test(po ?? '');

export type GateAction = 'PLAN' | 'INDENT' | 'STAGE_ENTRY' | 'RELEASE_41' | 'GALV_OUT' | 'INSPECTION_CALL' | 'PACKING' | 'DISPATCH' | 'INVOICE';

export const GATE_ACTIONS: readonly GateAction[] = ['PLAN', 'INDENT', 'STAGE_ENTRY', 'RELEASE_41', 'GALV_OUT', 'INSPECTION_CALL', 'PACKING', 'DISPATCH', 'INVOICE'];

export const GATE_LABEL: Record<GateAction, string> = {
  PLAN: 'Planning, production cards and release',
  INDENT: 'RM indent and stock assign',
  STAGE_ENTRY: 'Stage entry and scrap',
  RELEASE_41: 'Hold point 4.1 (release for galvanising)',
  GALV_OUT: 'Galvanising OUT / IN',
  INSPECTION_CALL: 'Inspection call',
  PACKING: 'Packing / weight list',
  DISPATCH: 'Dispatch',
  INVOICE: 'Invoice',
};

/** Work that runs against provisional lines (her list); dispatch and invoice are not in it. */
export const PROVISIONAL_ALLOWED: readonly GateAction[] = ['PLAN', 'INDENT', 'STAGE_ENTRY', 'RELEASE_41', 'GALV_OUT', 'INSPECTION_CALL', 'PACKING'];

export type BlockCode = 'REVISION_PENDING' | 'NO_PO_LINE' | 'NOT_CLEARED_41' | 'BOM_BALANCE_0' | 'RECEIPT_CHECK_PENDING';

export interface BlockReason {
  code: BlockCode;
  /** What is wrong, in plain words. */
  text: string;
  /** What clears it. */
  clears: string;
}

export interface GateFacts {
  /** The order's PO no. is the "PO AWAITED – …" placeholder. */
  poAwaited: boolean;
  /** Lines on the order (PO lines; provisional while the PO is awaited). */
  poLines: number;
  /** An "Order yet to come" revision is open on the order (order_awaited_revisions AWAITED). */
  revisionAwaited?: boolean;
  /** Offer / basis of the provisional lines, for the text (e.g. "offer CEE-000542 @ Rs 25,500 / set"). */
  basis?: string | null;
  /** Mark the facts below belong to (galvanising OUT / 4.1). */
  markNo?: string | null;
  /** BOM qty of the mark (null = not known). */
  bomQty?: number | null;
  /** Pieces of the mark already sent OUT for galvanising. */
  sentOut?: number;
  /** Pieces asked now (0 / missing = only the general state). */
  wanted?: number;
  /** Hold point 4.1 of the order's QAP (null / applies false = the order has no QAP with 4.1: nothing to clear). */
  qap41?: { applies: boolean; orderReleased: boolean; released: number } | null;
  /** Pieces of the mark received cut from outside (job work IN / cut-piece inward) without the receipt check. */
  receiptCheckPending?: number;
}

const n0 = (v: number | null | undefined) => (Number.isFinite(v) ? Number(v) : 0);
const mk = (f: GateFacts) => (f.markNo ? ` ${f.markNo}` : '');

function poAwaitedReason(f: GateFacts, what: string): BlockReason {
  if (f.poLines <= 0)
    return {
      code: 'NO_PO_LINE',
      text: `No PO line – the order has neither a PO line nor a provisional line, so ${what} has nothing to go against.`,
      clears: 'Add the line on the order (PO details), or apply the client’s PO in the “Order yet to come” box.',
    };
  return {
    code: 'REVISION_PENDING',
    text: `Revision pending – the client’s PO is awaited; the order’s lines are provisional${f.basis ? ` (${f.basis})` : ''}. ${what[0].toUpperCase()}${what.slice(1)} needs the PO.`,
    clears: 'Apply the fresh PO on the order page (box “Revision awaited – fresh PO / MC”): the provisional lines become the PO lines, every entry is kept.',
  };
}

/**
 * Why an action is blocked for an order (and a mark), in plain words with what clears it. [] = not blocked.
 * PO awaited is never a block for the work her brief lists (plan, indent, stage entry, 4.1, galvanising, inspection,
 * packing) – only for dispatch and invoice.
 */
export function blockReasons(action: GateAction, f: GateFacts): BlockReason[] {
  const out: BlockReason[] = [];
  const wanted = n0(f.wanted);
  const sent = n0(f.sentOut);
  const pending = n0(f.receiptCheckPending);
  if (action === 'DISPATCH' || action === 'INVOICE') {
    if (f.poAwaited) out.push(poAwaitedReason(f, action === 'DISPATCH' ? 'dispatch' : 'the invoice'));
    return out;
  }
  if (action === 'RELEASE_41' || action === 'GALV_OUT') {
    if (pending > 0)
      out.push({
        code: 'RECEIPT_CHECK_PENDING',
        text: `${pending} pc(s)${mk(f)} came back cut from outside (job work / cut-piece inward) without the receipt check – they are not ready for galvanising.`,
        clears: 'Do the receipt check (count, kg, dimension sample as per the QAP) on the order’s “QA records & compliance” tab, next to the 4.1 release.',
      });
  }
  if (action === 'GALV_OUT') {
    if (f.bomQty != null && Number.isFinite(f.bomQty)) {
      const left = Math.max(0, Math.floor(f.bomQty) - sent);
      if (left <= 0)
        out.push({
          code: 'BOM_BALANCE_0',
          text: `BOM balance 0 – all ${Math.floor(f.bomQty)} pc(s)${mk(f)} of the BOM are already sent for galvanising.`,
          clears: 'Nothing more to send for this mark. If more pieces are really needed, the BOM has to be revised first (BOM tab).',
        });
      else if (wanted > left)
        out.push({
          code: 'BOM_BALANCE_0',
          text: `Only ${left} pc(s)${mk(f)} left on the BOM (BOM ${Math.floor(f.bomQty)}, already sent ${sent}); ${wanted} asked.`,
          clears: `Send at most ${left} pc(s), or revise the BOM first (BOM tab).`,
        });
    }
    const q = f.qap41;
    if (q?.applies && !q.orderReleased) {
      const cleared = Math.max(0, n0(q.released) - sent);
      if (cleared <= 0 || wanted > cleared)
        out.push({
          code: 'NOT_CLEARED_41',
          text: `Not cleared at hold point 4.1${mk(f)} – released ${n0(q.released)}, already sent ${sent}${wanted ? `, ${wanted} asked` : ''}; ${cleared} pc(s) can go now.`,
          clears: 'Record the 4.1 release for this fab lot on the order’s “QA records & compliance” tab (pieces cut outside: the receipt check there releases them), or the order-level release on the QAP tab.',
        });
    }
  }
  return out;
}

/** One line of a block for a server error: "Dispatch is blocked: <why>. To clear: <what>." */
export function blockText(action: GateAction, reasons: BlockReason[]): string {
  if (!reasons.length) return '';
  return `${GATE_LABEL[action]} is blocked: ${reasons.map((r) => `${r.text} To clear: ${r.clears}`).join(' · ')}`;
}

export interface GateRow {
  action: GateAction;
  label: string;
  allowed: boolean;
  reasons: BlockReason[];
  /** Why it is allowed while the PO is awaited (her brief), shown on the order page. */
  note: string | null;
}

/** Every action of a PO-awaited order with allowed / blocked + the reasons (order page box). */
export function poAwaitedGates(f: GateFacts & { marks?: GateFacts[] }): GateRow[] {
  return GATE_ACTIONS.map((action) => {
    const own = blockReasons(action, f);
    // Mark-level facts (4.1, galvanising OUT) only; order-level reasons are not repeated per mark.
    const perMark = action === 'RELEASE_41' || action === 'GALV_OUT' ? (f.marks ?? []).flatMap((m) => blockReasons(action, { ...f, ...m })) : [];
    const reasons = [...own, ...perMark];
    const markOnly = !own.length && perMark.length > 0;
    return {
      action,
      label: GATE_LABEL[action],
      allowed: !reasons.length || markOnly,
      reasons,
      note: f.poAwaited && PROVISIONAL_ALLOWED.includes(action) ? `Runs against the provisional lines (${PROVISIONAL_LABEL}).` : null,
    };
  });
}
