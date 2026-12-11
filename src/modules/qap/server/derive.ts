import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { QapRecord } from '@/lib/qap/fill';
import { dmy } from '@/lib/qap/rules';

type Db = Prisma.TransactionClient | typeof prisma;

const MANUFACTURER =
  'Ceebuild Company Private Limited, 307 Swaika Centre, Pollock Street, Kolkata 700001. Factory: Clipcon Complex, NH-6, Dhulagarh, Sankrail, Howrah 711302';

/** Generic defaults (Ceebuild practice, same for every order). Anything order-specific is NOT here. */
export const QAP_DEFAULTS: Record<string, string> = {
  galvaniser: 'M/s Sinha',
  notice_days: '3',
  welding_process: 'SMAW, or MIG/FCAW if the approved WPS covers it',
  // Puja 01-12-2026 (LCC Rev 3): all QAP templates say "standard makes as per IS 2062".
  approved_make_clause: 'standard makes as per IS 2062',
  fastener_coating: 'IS 1573 / ASTM B633, Fe/Zn 8 (min. 8 µm) unless the Purchaser asks for hot-dip galvanized fasteners',
  has_jb_post: 'no',
};

const kgFmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyFmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });
const num = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? null : typeof v === 'number' ? v : v.toNumber());
const s = (v: string | null | undefined) => (v ?? '').trim();

const FASTENER = /\b(BOLT|NUT|WASHER|SCREW|FASTENER)S?\b/i;
const FOUNDATION = /\b(FOUNDATION|ANCHOR)\b/i;
const PIPE = /\bNB\b|\bPIPE\b/i;

export interface QapIdentity {
  qapNo: string;
  rev: number;
  clientFormat: boolean;
  clientFormatNote: string | null;
}

/**
 * The QAP record of an order, from the dashboard only: order + docket + PO lines + the latest
 * "Correct" BOM. Values that cannot be read from the data are left blank; the fill step lists them
 * as missing (never guessed). Revision history, status and date are set by the caller.
 */
export async function deriveRecord(db: Db, orderId: number, id: QapIdentity): Promise<QapRecord> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    include: { docket: { select: { utility: true, partyName: true } }, poLines: { orderBy: { lineNo: 'asc' } } },
  });
  if (!order) throw new UserError('Order not found.');

  const upload = await db.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, fileName: true, status: true } });
  const bom = upload?.status === 'CORRECT' ? upload : null;
  const pieces = bom
    ? await db.bomPiece.findMany({
        where: { uploadId: bom.id, scopeRemoved: false, clientSupply: false },
        select: { section: true, sectionKey: true, description: true, kgPerM: true, totalQty: true, totalWtKg: true },
      })
    : [];

  const label = (p: (typeof pieces)[number]) => s(p.section) || s(p.sectionKey) || s(p.description);
  const isFastener = (p: (typeof pieces)[number]) => FASTENER.test(`${p.section ?? ''} ${p.description ?? ''}`) || /^M\d+/i.test(s(p.sectionKey));
  const isFoundation = (p: (typeof pieces)[number]) => FOUNDATION.test(`${p.section ?? ''} ${p.description ?? ''}`);

  const steel = pieces.filter((p) => !isFastener(p) && !isFoundation(p));
  const fasteners = pieces.filter((p) => isFastener(p) && !isFoundation(p));
  const foundation = pieces.filter(isFoundation);

  // Steel weight by section (heaviest first).
  const bySection = new Map<string, number>();
  const kgm = new Map<string, number>();
  for (const p of steel) {
    const l = label(p);
    if (!l) continue;
    bySection.set(l, (bySection.get(l) ?? 0) + (num(p.totalWtKg) ?? 0));
    const k = num(p.kgPerM);
    if (k && !kgm.has(l)) kgm.set(l, k);
  }
  const sections = [...bySection.entries()].sort((a, b) => b[1] - a[1]);
  const totalKg = sections.reduce((a, [, w]) => a + w, 0);
  const pipes = sections.map(([l]) => l).filter((l) => PIPE.test(l));

  const countBy = (list: typeof pieces) => {
    const m = new Map<string, number>();
    for (const p of list) {
      const l = label(p);
      if (l) m.set(l, (m.get(l) ?? 0) + (num(p.totalQty) ?? 0));
    }
    return [...m.entries()];
  };
  const fastenerCounts = countBy(fasteners);
  const foundationCounts = countBy(foundation);
  const listCounts = (rows: [string, number][]) => rows.map(([l, q]) => `${l} (${qtyFmt(q)} nos)`).join(', ');
  const sumCounts = (rows: [string, number][]) => rows.reduce((a, [, q]) => a + q, 0);

  const poLines = order.poLines.map((l) => ({
    desc: s(l.description),
    qty: num(l.qty),
    unit: s(l.unit),
  }));
  const purchaser = s(order.client) || s(order.docket.partyName);
  const endClient = s(order.endClient) || s(order.docket.utility);
  const project = s(order.project);
  const drawingRef = s(order.drawingRef);
  const bomRef = s(order.bomRef) || (bom ? `BOM ${bom.fileName}` : '');

  const fill: Record<string, string> = {
    ...QAP_DEFAULTS,
    steel_sections: sections.map(([l]) => l).join(', '),
    unit_weights: [...kgm.entries()].map(([l, k]) => `${l} = ${k}`).join(', ') + (kgm.size ? ' kg/m' : ''),
    has_pipes: pipes.length ? 'yes' : 'no',
    pipe_sizes: pipes.join(', '),
    has_foundation_bolts: foundation.length ? 'yes' : 'no',
    foundation_bolts: listCounts(foundationCounts),
    drawing_no: drawingRef ? `Drawing ${drawingRef}` : '',
    bom_ref: bomRef,
    assembly_list: poLines.map((l) => l.desc).filter((d) => d && !FASTENER.test(d)).join(', '),
    coating_mean: s(order.galvSpec),
    fastener_counts: fastenerCounts.length || foundationCounts.length
      ? `BOM: ${[listCounts(fastenerCounts), listCounts(foundationCounts)].filter(Boolean).join(', ')} (total ${qtyFmt(sumCounts(fastenerCounts) + sumCounts(foundationCounts))} nos)`
      : '',
    po_quantities: poLines.length
      ? `PO items: ${poLines.map((l) => `${l.desc}${l.qty !== null ? ` ${qtyFmt(l.qty)}${l.unit ? ` ${l.unit}` : ''}` : ''}`).join('; ')}`
      : '',
  };

  const docControl: [string, string, boolean][] = [
    ['QAP No. / Rev.', `${id.qapNo} · Rev. ${id.rev}`, true],
    ['Project', project, false],
    ['Client', endClient, false],
    ['Purchaser (PO issuer)', `${purchaser} – PO No. ${order.poNumber} dated ${dmy(order.poDate)}${s(order.amendmentNo) ? `, Amendment ${s(order.amendmentNo)}` : ''}`, true],
    ['Manufacturer / Supplier', MANUFACTURER, true],
    ['Item', poLines.map((l) => l.desc).filter(Boolean).slice(0, 8).join('; '), true],
    ['Reference drawing', drawingRef, true],
    ['Reference BOM', bomRef, true],
  ];

  const subtitleTail = project || endClient || `PO ${order.poNumber}`;
  const boughtouts: string[] = [];
  if (fastenerCounts.length) boughtouts.push(`Fasteners per BOM: ${listCounts(fastenerCounts)}. Total ${qtyFmt(sumCounts(fastenerCounts))} nos.`);
  if (foundationCounts.length) boughtouts.push(`Foundation bolts per BOM: ${listCounts(foundationCounts)}.`);

  return {
    qap_no: id.qapNo,
    rev: String(id.rev),
    date: dmy(new Date()),
    status: '',
    header_subtitle: `Hot-dip galvanized steel structures – ${subtitleTail}`,
    // Optional rows are dropped when blank; required rows stay (blank = listed as missing).
    document_control: docControl.filter(([, v, req]) => req || v).map(([l, v]) => [l, v]),
    revision_history: [],
    scope_intro: bom
      ? `The scope covers ${kgFmt(totalKg)} kg (${(totalKg / 1000).toFixed(3)} MT) of hot-dip galvanized structural steel per the order BOM (${bom.fileName}). Weight by section: ${sections.map(([l, w]) => `${l} ${kgFmt(w)} kg`).join(', ')}.`
      : '',
    assemblies: bom ? [[`Structures per BOM (${bom.fileName})`, drawingRef, sections.map(([l]) => l).join(', '), kgFmt(totalKg)]] : [],
    assembly_total: bom ? kgFmt(totalKg) : '',
    boughtouts_intro: 'Bought-out items in scope:',
    boughtouts,
    fill,
    clarifications_intro: 'Unless advised within {notice_days} working days of this QAP, Ceebuild will proceed on the assumptions stated below.',
    clarifications: [
      [
        'QAP format',
        id.clientFormat
          ? `The Purchaser has asked for its own QAP format${id.clientFormatNote ? ` (${id.clientFormatNote})` : ''}. Ceebuild will transpose this plan into it.`
          : 'If the Purchaser has its own QAP format, Ceebuild will transpose this plan into it.',
      ],
    ],
    approval: { prepared: 'Ceebuild (Manufacturer)', reviewed: `${purchaser || 'Purchaser'} (Purchaser)`, approved: 'Client / Consultant' },
  };
}
