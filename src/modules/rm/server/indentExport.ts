import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { BarPattern, IndentLine, SectionInfo, StockUse } from '@/lib/planning/cutting';
import { buildIndentWorkbook, defaultIndentNotes, internalIndentLine, writeIndentXlsx } from '@/lib/planning/indentExcel';
import { withoutPartyPo } from '@/lib/rm/indentRegister';
import type { IndentSettingsSnapshot } from '../columns';
import type { FromStockLine } from './indents';
import type { ReceivedUse } from '@/lib/rm/receivedBars';
import type { AlreadyCutLine } from '@/lib/rm/alreadyCut';
import { buildSupplierIndentWorkbook, clientLeaks, workbookText } from '@/lib/planning/supplierCopy';
import { getPlanSettings } from '@/modules/settings/server';

const ddmmyyyy = (d: Date) => `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
const num = (v: { toNumber(): number } | null) => (v === null ? 0 : v.toNumber());

/**
 * One indent as the Rev 2 Excel workbook (INDENT, SECTION SUMMARY, CHANGES-HOLD, OFFCUT USED, NOTES).
 * INTERNAL (ordered-to / stock working, not for suppliers – they get exportIndentSupplierCopy). Tracked by the indent no.
 * only (Puja 11-12-2026: "party PO no not reqd on the RM indent sheet" / "tracking only through indent no against
 * clients"): no party name, party PO no., docket no. or project; the PO no. in stored lot words is taken out too.
 */
export async function exportIndentExcel(id: number): Promise<{ fileName: string; base64: string }> {
  const ind = await prisma.rmIndent.findUnique({
    where: { id },
    include: { lines: { orderBy: { id: 'asc' } } },
  });
  if (!ind) throw new UserError('Indent not found.');
  const settings = ind.settings as unknown as IndentSettingsSnapshot;
  const raw = (ind.plan ?? {}) as { patterns?: BarPattern[]; warnings?: string[]; stock?: StockUse[]; fromStock?: FromStockLine[]; received?: ReceivedUse[]; alreadyCut?: AlreadyCutLine[] };
  // Lot words saved on the draft read "…, indent IND-4-1 (PO <party PO>), …": the party PO no. is not printed.
  const stored = {
    ...raw,
    warnings: raw.warnings?.map((w) => withoutPartyPo(w)),
    fromStock: raw.fromStock?.map((f) => ({ ...f, source: withoutPartyPo(f.source) })),
    received: raw.received?.map((r) => ({ ...r, source: withoutPartyPo(r.source) })),
  };

  const lines: IndentLine[] = ind.lines.map((l) => ({
    sectionKey: l.sectionKey,
    sectionLabel: l.sectionLabel ?? l.sectionKey,
    barLengthMm: l.barLengthMm,
    lineType: l.lineType as IndentLine['lineType'],
    forMark: l.forMark,
    piecesPerBar: l.piecesPerBar,
    bars: l.bars,
    bufferBars: l.bufferBars,
    kgPerM: num(l.kgPerM),
    wtKg: num(l.wtKg),
  }));

  const pieces = ind.bomUploadId
    ? await prisma.bomPiece.findMany({
        where: { uploadId: ind.bomUploadId, scopeRemoved: false, clientSupply: false },
        orderBy: { rowNo: 'asc' },
        select: { rowNo: true, markNo: true, description: true, sectionKey: true, lengthMm: true, totalQty: true },
      })
    : [];
  const bom = pieces
    .filter((p) => p.sectionKey && p.lengthMm && p.totalQty && p.totalQty.toNumber() > 0)
    .map((p) => ({ markNo: (p.markNo?.trim() || `ROW ${p.rowNo}`).toUpperCase(), sectionKey: p.sectionKey!, lengthMm: p.lengthMm!, qty: p.totalQty!.toNumber(), description: p.description }));

  const keys = [...new Set([...bom.map((p) => p.sectionKey), ...lines.map((l) => l.sectionKey)])];
  const masters = await prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true, label: true, grade: true, kgPerM: true, maxBarMm: true } });
  const sections: Record<string, SectionInfo> = {};
  for (const l of lines) sections[l.sectionKey] ??= { label: l.sectionLabel, kgPerM: l.kgPerM, maxBarMm: null };
  // Section / specification column: GTP label with its grade.
  for (const m of masters) sections[m.sectionKey] = { label: m.grade ? `${m.label} (${m.grade})` : m.label, kgPerM: sections[m.sectionKey]?.kgPerM ?? m.kgPerM.toNumber(), maxBarMm: m.maxBarMm };

  const status =
    ind.status === 'CANCELLED' ? 'CANCELLED – superseded, do not order' : ind.status === 'ISSUED' ? `Issued ${ind.issuedAt ? ddmmyyyy(ind.issuedAt) : ''}`.trim() : 'DRAFT – not issued';
  const revisionLine = [
    `${ind.indentNo} (${ind.kind === 'SUPPLEMENTARY' ? 'Supplementary' : 'Primary'}, ${ind.strategy === 'STANDARD' ? '6 m only' : 'Mixed custom + 6 m'})`,
    `Indent date: ${ddmmyyyy(ind.createdAt)}`,
    status,
    ind.remarks ? `Reason: ${ind.remarks}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const notes = [
    ...defaultIndentNotes(settings),
    ...(settings.confirmed ? [] : ['Planning settings are not yet confirmed by the plant.']),
    ...(stored.warnings ?? []),
  ];

  const book = buildIndentWorkbook({
    orderLine: internalIndentLine(ind.indentNo),
    revisionLine,
    plan: { lines, patterns: stored.patterns ?? [], stock: stored.stock, fromStock: stored.fromStock, received: stored.received, alreadyCut: stored.alreadyCut },
    settings,
    sections,
    bom,
    notes,
  });
  return { fileName: `${ind.indentNo}-INTERNAL.xlsx`, base64: writeIndentXlsx(book, 'base64') };
}

/**
 * Supplier copy of an indent (Puja 30-11): section, length to supply (supplier rule), nos, weight
 * and terms only. Refused if any client / party / PO / project string of the order would appear.
 */
export async function exportIndentSupplierCopy(id: number): Promise<{ fileName: string; base64: string }> {
  const ind = await prisma.rmIndent.findUnique({
    where: { id },
    include: {
      lines: { orderBy: { id: 'asc' } },
      order: { select: { poNumber: true, client: true, project: true, endClient: true, scheme: true, docket: { select: { partyName: true } } } },
    },
  });
  if (!ind) throw new UserError('Indent not found.');
  if (ind.status === 'CANCELLED') throw new UserError(`Indent ${ind.indentNo} is cancelled: nothing to send.`);
  // Issued indents only (Puja 11-12-2026): a draft's requirement is not sent to a supplier – issue it first.
  if (ind.status !== 'ISSUED') throw new UserError(`Indent ${ind.indentNo} is ${ind.status === 'DRAFT' ? 'a draft (not issued): issue it first –' : `${ind.status.toLowerCase()}:`} the supplier copy is made from issued indents only.`);
  const settings = ind.settings as unknown as IndentSettingsSnapshot;
  const ps = await getPlanSettings();
  const lines: IndentLine[] = ind.lines.map((l) => ({
    sectionKey: l.sectionKey,
    sectionLabel: l.sectionLabel ?? l.sectionKey,
    barLengthMm: l.barLengthMm,
    lineType: l.lineType as IndentLine['lineType'],
    forMark: l.forMark,
    piecesPerBar: l.piecesPerBar,
    bars: l.bars,
    bufferBars: l.bufferBars,
    kgPerM: num(l.kgPerM),
    wtKg: num(l.wtKg),
  }));
  const masters = await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(lines.map((l) => l.sectionKey))] } }, select: { sectionKey: true, label: true, grade: true, kgPerM: true } });
  const sections: Record<string, SectionInfo> = {};
  for (const l of lines) sections[l.sectionKey] ??= { label: l.sectionLabel, kgPerM: l.kgPerM, maxBarMm: null };
  for (const m of masters) sections[m.sectionKey] = { label: m.grade ? `${m.label} (${m.grade})` : m.label, kgPerM: sections[m.sectionKey]?.kgPerM ?? m.kgPerM.toNumber(), maxBarMm: null };
  // Approved sources / makes of the vendors the lines are ordered to (Satya 01-12-2026).
  const vendorIds = [...new Set(ind.lines.map((l) => l.vendorId).filter((v): v is number => !!v))];
  const approvedSources = vendorIds.length
    ? await prisma.vendorApprovedSource.findMany({ where: { vendorId: { in: vendorIds }, active: true }, select: { material: true, makes: true, active: true } })
    : [];
  const book = buildSupplierIndentWorkbook({
    ref: ind.indentNo,
    date: ddmmyyyy(new Date()),
    lines,
    sections,
    rule: { stepMm: ps.supplierStepMm, maxBarMm: ps.supplierMaxBarMm },
    // Old indents (no nestPlusMm in their settings) were planned on the ordered length: no note.
    settings: { stdBarMm: settings.stdBarMm ?? ps.stdBarMm, tolPlusMm: settings.tolPlusMm ?? ps.tolPlusMm, nestPlusMm: settings.nestPlusMm ?? 0 },
    approvedSources,
  });
  const o = ind.order;
  const leaks = clientLeaks(workbookText(book), [o.client, o.docket.partyName, o.poNumber, o.project, o.endClient, o.scheme]);
  if (leaks.length) throw new UserError(`Supplier copy not made: it would show ${leaks.join(', ')}.`);
  return { fileName: `${ind.indentNo}-supplier-copy.xlsx`, base64: writeIndentXlsx(book, 'base64') };
}
