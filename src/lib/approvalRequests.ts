// Production approval requests (Puja 28-11-2026, Satya's Production role): the approvals that stay with
// Admin; Production can only request them. Pure: types, labels and payload validation.

export const REQUEST_TYPES = ['LOT_DECISION', 'NOT_TO_BE_CUT', 'REPLAN', 'SECTION_SUBSTITUTION', 'ORDER_CANCEL', 'QTY_CUT', 'PLAN_SETTINGS', 'MACHINE_CAPACITY', 'INSTRUMENT_ADD', 'INSTRUMENT_CALIBRATION', 'INSTRUMENT_SPEC', 'STOCK_REASSIGN', 'STOCK_ALLOCATION', 'STOCK_SCRAP', 'STOCK_ASSIGN', 'ORDER_CLOSE', 'ENTRY_MAPPING', 'INDENT_CHECK', 'PLAN_EXTRA_ORDERS', 'ENTRY_DELETE', 'FIRST_OFF_BLANK', 'CUTTING_REVIEW', 'LATE_ENTRY', 'SUPPLY_RELEASE', 'ENTRY_RESTORE', 'BOM_REVISION', 'DRAWING_PACK', 'PART_DRAWINGS_RELEASE'] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

export const REQUEST_LABELS: Record<RequestType, string> = {
  LOT_DECISION: 'RM lot reject / accept above scrap limit',
  NOT_TO_BE_CUT: 'Use "Not to be cut" bars',
  REPLAN: 'Re-plan reserved bars',
  SECTION_SUBSTITUTION: 'Section substitution (vs approved drawing)',
  ORDER_CANCEL: 'Order cancellation',
  QTY_CUT: 'Order quantity reduction',
  PLAN_SETTINGS: 'Planning Settings change',
  MACHINE_CAPACITY: 'Machine capacity (section band) change',
  INSTRUMENT_ADD: 'Add instrument to the Lab & Instruments master',
  // Puja 06-12-2026: QC enters a new calibration (date, due, certificate) – in use only after Puja approves.
  INSTRUMENT_CALIBRATION: 'New calibration of an instrument (F-09)',
  // Fix 22 (Puja 06-12-2026): an instrument marked available whose spec does not meet the required spec – Puja decides.
  INSTRUMENT_SPEC: 'Instrument spec does not match the required spec',
  // Satya's app (spec 7A / 7D, Puja 02-12-2026): every reassignment and every open-stock allocation needs Puja.
  STOCK_REASSIGN: 'Reassign material to another order (same part code)',
  STOCK_ALLOCATION: 'Allocate open stock to an order (immediate start)',
  // Stock mail 01-12-2026 19:45: "Cut – not assigned" pieces are scrapped only with Puja's approval.
  STOCK_SCRAP: 'Stock out: scrap / rusted / physically not available',
  STOCK_ASSIGN: 'Assign free / unassigned stock to an order',
  // User 05-12-2026: factory manager closes / short-closes an order, or reopens a closed one for rework – management approves.
  ORDER_CLOSE: 'Close / short-close / reopen an order',
  // R95 (Puja 05-12-2026): a production entry with no match / several matches – which order / mark?
  ENTRY_MAPPING: 'Production entry: which order / mark?',
  // R96: the indent misses a drawing / BOM mark, qty or length – issue only with Puja's approval.
  INDENT_CHECK: 'Indent check failed (drawing / BOM / indent)',
  // Puja 06-12-2026: orders other than the receipt's own / offcut-use orders go on the plan from received material only with her approval (WhatsApp).
  PLAN_EXTRA_ORDERS: 'Plan other orders from received material',
  // Puja 07-12-2026: a stores / production entry is deleted only with Admin's approval (soft delete, stock reversed).
  ENTRY_DELETE: 'Delete a stores / production entry',
  // Lanarsy 08-12-2026: bent / large-radius clamps – Satya's sample blank length is the cut length only after HO approves.
  FIRST_OFF_BLANK: 'First-off sample: blank length for the batch',
  // Backlog 3.7 (Puja 08-12-2026): the 6 am cutting review proposes, Puja decides – remnant fill / drawing-tolerance fill per card.
  CUTTING_REVIEW: '6 am cutting review: remnant / drawing-tolerance fill',
  // Exceptions to clear (management 11-12-2026): the resolution paths of blocks that had no screen.
  LATE_ENTRY: 'Late production entry (older than 60 days, with proof)',
  SUPPLY_RELEASE: 'Release held (DISCLAIMER) lines – client confirmation',
  ENTRY_RESTORE: 'Restore a deleted stock entry',
  // Rule 232 (Puja 11-12-2026): a newer approved drawing (from mail) differs from the ✓ Correct BOM – Puja approves BOM Rev n+1.
  BOM_REVISION: 'Approve BOM revision – newer approved drawing differs from the ✓ Correct BOM',
  // Rule 247 (Puja 11-12-2026): part drawings + shop assembly + GA reference of an order (DRAWING_PACK_1112) – Approve =
  // Released for production (older revisions Superseded, kept); Reject = remark, nothing released.
  DRAWING_PACK: 'Release drawing pack (part drawings, shop assembly, GA) for production',
  // Rule 248 (Puja 12-12-2026): part drawings with production / assembly-stage guidelines – Approved for production only after GM validation.
  PART_DRAWINGS_RELEASE: 'Part drawings – approve for production (GM validation)',
};

export const REQUEST_STATUS = ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'FAILED'] as const;

export const isRequestType = (t: unknown): t is RequestType => typeof t === 'string' && (REQUEST_TYPES as readonly string[]).includes(t);

type P = Record<string, unknown>;
const posInt = (v: unknown) => Number.isInteger(Number(v)) && Number(v) > 0;
const txt = (v: unknown) => String(v ?? '').trim();

/** Problem with a request's payload, or null. Every type that changes an order needs orderId. */
export function payloadProblem(type: RequestType, p: P, orderId: number | null): string | null {
  const needOrder = type !== 'PLAN_SETTINGS' && type !== 'MACHINE_CAPACITY' && type !== 'INSTRUMENT_ADD' && type !== 'INSTRUMENT_CALIBRATION' && type !== 'INSTRUMENT_SPEC' && type !== 'STOCK_SCRAP' && type !== 'ENTRY_MAPPING' && type !== 'PLAN_EXTRA_ORDERS' && type !== 'ENTRY_DELETE' && type !== 'CUTTING_REVIEW' && type !== 'ENTRY_RESTORE';
  if (needOrder && !orderId) return 'The order is missing.';
  switch (type) {
    case 'LOT_DECISION':
      if (!posInt(p.lotId)) return 'The RM lot is missing.';
      if (!['ACCEPTED', 'ACCEPTED_REPLANNED', 'REJECTED'].includes(txt(p.decision))) return 'Choose the decision: accept, accept – re-planned, or reject.';
      return null;
    case 'NOT_TO_BE_CUT':
      if (!txt(p.source)) return 'Say which bars (source) should be used.';
      return null;
    case 'REPLAN':
      return null;
    case 'SECTION_SUBSTITUTION':
      if (!txt(p.markNo) || !txt(p.fromSection) || !txt(p.toSection)) return 'Give the mark, the drawing section and the substitute section.';
      return null;
    case 'ORDER_CANCEL':
      if (!txt(p.reason)) return 'Choose the cancellation reason.';
      return null;
    case 'ORDER_CLOSE':
      if (!['CLOSE', 'SHORT_CLOSE', 'REOPEN'].includes(txt(p.action))) return 'Choose close, short-close or reopen.';
      return null;
    case 'QTY_CUT': {
      const mt = Number(p.mt);
      if (!Number.isFinite(mt) || mt <= 0) return 'Give the quantity to cut (MT).';
      return null;
    }
    case 'PLAN_SETTINGS':
      if (!p.changes || typeof p.changes !== 'object' || !Object.keys(p.changes as P).length) return 'No setting changed.';
      return null;
    case 'MACHINE_CAPACITY':
      if (!posInt(p.bandId)) return 'The proposed capacity band is missing.';
      return null;
    case 'INSTRUMENT_ADD':
      if (!posInt(p.instrumentId)) return 'The instrument is missing.';
      return null;
    case 'INSTRUMENT_CALIBRATION':
      if (!posInt(p.instrumentId)) return 'The instrument is missing.';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(txt(p.calibrationDate))) return 'Give the calibration date.';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(txt(p.dueDate))) return 'Give the calibration due date.';
      return null;
    case 'INSTRUMENT_SPEC':
      if (!posInt(p.needId) || !posInt(p.instrumentId)) return 'The required instrument / instrument is missing.';
      return null;
    case 'STOCK_REASSIGN':
      if (!txt(p.markNo) || !posInt(p.toOrderId) || !txt(p.toMarkNo) || !posInt(p.pcs)) return 'Give the mark, the receiving order / mark and the pieces.';
      if (Number(p.toOrderId) === orderId) return 'The receiving order must be another order.';
      return null;
    case 'STOCK_ALLOCATION':
      if (!Array.isArray(p.allocationIds) || !p.allocationIds.length) return 'No stock allocation to approve.';
      return null;
    case 'STOCK_ASSIGN':
      if (!posInt(p.stockId) || !posInt(p.pcs)) return 'The stock row and pieces are missing.';
      return null;
    case 'STOCK_SCRAP':
      if (!['CUT_PIECE', 'STORE_OFFCUT'].includes(txt(p.source)) || !posInt(p.stockId)) return 'The stock row is missing.';
      if (!posInt(p.pcs)) return 'Give the pieces to scrap.';
      return null;
    case 'ENTRY_MAPPING':
      if (!posInt(p.entryId)) return 'The production entry is missing.';
      return null;
    case 'INDENT_CHECK':
      if (!posInt(p.indentId)) return 'The indent is missing.';
      return null;
    case 'PLAN_EXTRA_ORDERS':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(txt(p.planDate))) return 'The plan date is missing.';
      if (!Array.isArray(p.items) || !p.items.length) return 'No piece to approve.';
      return null;
    case 'FIRST_OFF_BLANK':
      if (!txt(p.markNo) || !posInt(p.blankMm)) return 'The mark and the sample blank length are missing.';
      return null;
    case 'ENTRY_DELETE':
      if (!['STORE_STOCK', 'RM_LOT', 'PROD_ENTRY'].includes(txt(p.kind)) || !posInt(p.refId)) return 'The entry to delete is missing.';
      return null;
    case 'CUTTING_REVIEW':
      if (!['REMNANT_FILL', 'TOLERANCE_FILL'].includes(txt(p.kind))) return 'Remnant fill or drawing-tolerance fill?';
      if (!posInt(p.cardId)) return 'The production card is missing.';
      if (p.kind === 'REMNANT_FILL' && (!Array.isArray(p.changes) || !p.changes.length)) return 'No piece to add.';
      if (p.kind === 'TOLERANCE_FILL' && (!Array.isArray(p.tolerance) || !p.tolerance.length)) return 'No mark to lengthen.';
      return null;
    case 'LATE_ENTRY':
      if (!posInt(p.cardLineId) || !txt(p.operation) || !posInt(p.qty) || !txt(p.date)) return 'The card line, operation, pieces and date are missing.';
      if (!txt(p.proofKey)) return 'Attach the proof (kanta slip / challan / invoice).';
      return null;
    case 'SUPPLY_RELEASE': {
      const lines = Array.isArray(p.lines) ? (p.lines as P[]) : [];
      if (!lines.length || lines.some((l) => !posInt(l.pieceId) || !(Number(l.qty) > 0))) return 'Pick the held lines and the qty released.';
      if (!txt(p.confirmRef) && !txt(p.fileKey) && !txt(p.mailThread)) return "Record the client's confirmation: upload it or link the mail thread.";
      return null;
    }
    case 'ENTRY_RESTORE':
      if (!posInt(p.deleteId) || !posInt(p.refId)) return 'The deleted entry is missing.';
      return null;
    case 'BOM_REVISION':
      if (!posInt(p.checkId)) return 'The drawing revision check is missing.';
      return null;
    case 'DRAWING_PACK':
      if (!Array.isArray(p.partFileIds) && !(p.packFileIds && typeof p.packFileIds === 'object')) return 'The drawing pack files are missing.';
      return null;
    case 'PART_DRAWINGS_RELEASE':
      if (!Array.isArray(p.fileIds) || !p.fileIds.length) return 'No part drawing to approve.';
      return null;
  }
}

/** One-line summary for lists / cockpit. */
export function requestSummary(type: RequestType, p: P): string {
  switch (type) {
    case 'LOT_DECISION':
      return `${txt(p.lotLabel) || `Lot #${p.lotId}`}: ${txt(p.decision).replace('_', ' ').toLowerCase()}`;
    case 'NOT_TO_BE_CUT':
      return `Use ${txt(p.nos) || ''} bar(s) ${txt(p.section)} ${txt(p.lengthMm) ? `${txt(p.lengthMm)} mm` : ''} from ${txt(p.source)}`.replace(/\s+/g, ' ').trim();
    case 'REPLAN':
      return 'Re-plan reserved bars of the order';
    case 'SECTION_SUBSTITUTION':
      return `${txt(p.markNo)}: ${txt(p.fromSection)} → ${txt(p.toSection)}`;
    case 'ORDER_CANCEL':
      return `Cancel order (${txt(p.reason)})`;
    case 'ORDER_CLOSE':
      return `${txt(p.action) === 'CLOSE' ? 'Close' : txt(p.action) === 'SHORT_CLOSE' ? 'Short-close' : 'Reopen (rework)'} order ${txt(p.poNumber)}`.slice(0, 300);
    case 'QTY_CUT':
      return `Set cancelled (not to be supplied) qty to ${txt(p.mt)} MT`;
    case 'STOCK_REASSIGN':
      return `${txt(p.pcs)} pcs ${txt(p.markNo)}${txt(p.partCode) ? ` (${txt(p.partCode)})` : ''} → ${txt(p.toPoNumber) || `order #${txt(p.toOrderId)}`} ${txt(p.toMarkNo)}`;
    case 'STOCK_ASSIGN':
      // Backlog 3.10: part of an indent line from stock.
      if (posInt(p.indentLineId)) return `Indent ${txt(p.indentNo)} line split: ${txt(p.pcs)} of ${txt(p.lineBars)} bar(s) ${txt(p.section)} ${txt(p.lengthMm)} mm From stock (store row #${txt(p.stockId)}) for ${txt(p.poNumber)}`.slice(0, 300);
      return `${txt(p.fromIndent) ? `Reassign (from ${txt(p.fromIndent)})` : 'Assign'} ${txt(p.pcs)} bar(s) ${txt(p.section)} ${txt(p.lengthMm)} mm to ${txt(p.poNumber)} – ${txt(p.piecesPerBar)} pcs/bar, scrap ${txt(p.scrapPct)} %`.slice(0, 300);
    case 'STOCK_SCRAP':
      return `${txt(p.outReason) === 'NOT_FOUND' ? 'Write off (not physically available)' : txt(p.outReason) === 'RUSTED' ? 'Scrap (rusted)' : 'Scrap'} ${txt(p.pcs)} pcs ${txt(p.section)}${txt(p.lengthMm) ? ` · ${txt(p.lengthMm)} mm` : ''}${txt(p.markNo) ? ` (${txt(p.markNo)})` : ''} – ${txt(p.kg)} kg, ${p.source === 'CUT_PIECE' ? 'cut piece' : 'store offcut'} #${txt(p.stockId)}${txt(p.ageDays) ? `, ${txt(p.ageDays)} d unassigned` : ''}`.slice(0, 300);
    case 'STOCK_ALLOCATION':
      return `From stock: ${txt(p.pcs)} pcs / ${txt(p.kg)} kg in ${(p.allocationIds as unknown[]).length} line(s) – physical verification pending`;
    case 'PLAN_SETTINGS':
      return `Settings: ${Object.entries((p.changes ?? {}) as P)
        .map(([k, v]) => `${k} = ${String(v)}`)
        .join(', ')}`.slice(0, 300);
    case 'MACHINE_CAPACITY':
      return `${txt(p.machine)} · ${txt(p.band)}: ${txt(p.capacity)}${txt(p.previous) ? ` (was ${txt(p.previous)})` : ' (new band)'}`.slice(0, 300);
    case 'INSTRUMENT_ADD':
      return `${txt(p.instrumentNo)} ${txt(p.name)}${txt(p.slNo) ? ` (Sl. ${txt(p.slNo)})` : ''}`.trim().slice(0, 300);
    case 'INSTRUMENT_CALIBRATION':
      return `${txt(p.instrumentNo)} ${txt(p.name)}: calibrated ${txt(p.calibrationDate)}, due ${txt(p.dueDate)}${txt(p.agency) ? ` (${txt(p.agency)})` : ''}${txt(p.certName) ? ` – certificate ${txt(p.certName)}` : ''}`.trim().slice(0, 300);
    case 'INSTRUMENT_SPEC':
      return `${txt(p.needLabel)}: ${txt(p.instrumentNo)} ${txt(p.name)} – ${txt(p.notes) || 'spec does not match'}`.trim().slice(0, 300);
    case 'ENTRY_MAPPING':
      return `Entry #${txt(p.entryId)} ${txt(p.section)} × ${txt(p.lengthMm)} mm, ${txt(p.pcs)} pcs – ${txt(p.proposal) || 'which order / mark?'}`.slice(0, 300);
    case 'INDENT_CHECK':
      return `Indent ${txt(p.indentNo)}: ${(Array.isArray(p.misses) ? (p.misses as unknown[]).length : 0)} miss(es) – ${(Array.isArray(p.misses) ? (p.misses as unknown[]).slice(0, 2).map(String).join('; ') : '')}`.slice(0, 300);
    case 'PLAN_EXTRA_ORDERS': {
      const items = Array.isArray(p.items) ? (p.items as P[]) : [];
      const pos = [...new Set(items.map((i) => txt(i.poNumber)))];
      return `Plan ${txt(p.planDate)}: ${items.reduce((a, i) => a + (Number(i.pcs) || 0), 0)} pcs / ${txt(p.kg)} kg of ${pos.slice(0, 3).join(', ')}${pos.length > 3 ? ' …' : ''} from received material (${txt(p.bars)} bar(s))`.slice(0, 300);
    }
    case 'FIRST_OFF_BLANK':
      return `${txt(p.markNo)}: first-off sample blank ${txt(p.blankMm)} mm (BOM ${txt(p.bomLengthMm) || '–'} mm) by ${txt(p.sampleBy) || 'factory'} – approve = cut length for the batch`.slice(0, 300);
    case 'LATE_ENTRY':
      return `${txt(p.cardNo)} · ${txt(p.poNumber)} ${txt(p.markNo)} · ${txt(p.operation).toLowerCase()} ${txt(p.qty)} pcs on ${txt(p.date)} – proof: ${txt(p.proofKind).replace('_', ' ').toLowerCase()}`.slice(0, 300);
    case 'SUPPLY_RELEASE': {
      const lines = Array.isArray(p.lines) ? (p.lines as P[]) : [];
      return `Release ${lines.map((l) => `${txt(l.markNo)} ${txt(l.qty)}${l.of ? `/${txt(l.of)}` : ''}`).slice(0, 4).join(', ')}${lines.length > 4 ? ' …' : ''} – client: ${txt(p.confirmRef) || (txt(p.mailThread) ? 'mail thread' : 'upload')}`.slice(0, 300);
    }
    case 'ENTRY_RESTORE':
      return `Restore stock #${txt(p.refId)} – ${txt(p.details)}`.slice(0, 300);
    case 'DRAWING_PACK': {
      // Same text as packRequestSummary (src/lib/fabdrawing/drawingPack.ts), kept here so this file stays light.
      const holds = Array.isArray(p.holdMarks) ? p.holdMarks.length : Number(p.holdMarks) || 0;
      return `PO ${txt(p.poNumber)}${txt(p.docketNo) ? ` (${txt(p.docketNo)})` : ''}: drawing pack r${txt(p.rev) || '?'} – ${Number(p.parts) || 0} part page(s), ${Number(p.sa) || 0} shop assembly sheet(s), ${Number(p.ga) || 0} GA sheet(s); ${Number(p.openCount) || 0} open point(s) TO CONFIRM; ${holds} mark(s) on hold – drawing${p.advance ? ' · ADVANCE (no MC / PO)' : ''}`.slice(0, 300);
    }
    case 'BOM_REVISION': {
      const d = Array.isArray(p.diffs) ? (p.diffs as unknown[]).map(String) : [];
      return `PO ${txt(p.poNumber)}: drawing ${txt(p.drawingNo)} rev ${txt(p.revision)} – ${txt(p.count) || d.length} BOM difference(s): ${d.slice(0, 3).join('; ')}${d.length > 3 ? ' …' : ''}`.slice(0, 300);
    }
    case 'PART_DRAWINGS_RELEASE':
      return `PO ${txt(p.poNumber)}: ${txt(p.count)} part sheet(s) with production / assembly-stage guidelines – approve for production`.slice(0, 300);
    case 'ENTRY_DELETE':
      return `Delete #${txt(p.refId)} – ${txt(p.details)} · ${txt(p.uses) || 'not used anywhere (checked at request)'}`.slice(0, 300);
    case 'CUTTING_REVIEW': {
      const head = `${txt(p.cardNo)} (${txt(p.planNo)}) ${txt(p.section)} × ${txt(p.barLengthMm)}`;
      if (p.kind === 'TOLERANCE_FILL') {
        const rows = Array.isArray(p.tolerance) ? (p.tolerance as P[]) : [];
        return `${head}: drawing tolerance fill – ${rows.map((r) => `${txt(r.poNumber)} ${txt(r.markNo)} ${txt(r.nominalMm)}→${txt(r.cutMm)}`).join(', ')} – ${txt(p.kg)} kg billable`.slice(0, 300);
      }
      const pcs = Array.isArray(p.pieces) ? (p.pieces as P[]) : [];
      const pos = [...new Set(pcs.map((x) => txt(x.poNumber)))];
      return `${head}: +${pcs.reduce((a, x) => a + (Number(x.pcs) || 0), 0)} pcs on ${txt(p.bars)} bar(s) from remnants – ${pcs.slice(0, 3).map((x) => `${txt(x.markNo)} ${txt(x.lengthMm)} ×${txt(x.pcs)}`).join(', ')}${pcs.length > 3 ? ' …' : ''} (${pos.slice(0, 2).join(', ')}${pos.length > 2 ? ' …' : ''}) – ${txt(p.kg)} kg saved`.slice(0, 300);
    }
  }
}
