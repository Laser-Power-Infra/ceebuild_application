import 'server-only';
import { prisma } from '@/lib/prisma';
import { isBoughtOut } from '@/lib/bom/checks';
import { currentIndentIds } from '@/lib/rm/indentRegister';
import { indentCheckFor } from './indents';

// Indent mapping check (Puja 17-12-2026 "indent ki mapping check kro firse"). Read only: every issued indent against the
// order's BOM of today (R96 check mark by mark), its lines without a mark, receipts not tied to an indent line, and the
// orders whose BOM has bolts / fittings that are not marked bought-out (they would be on no list).

const BOLT_WORD = /\b(bolt|nut|washer|padlock|insulator|danger board|thimble|turn ?buckle|mesh|split pin|latch)s?\b/i;

export async function indentMappingCheck(): Promise<string[]> {
  const out: string[] = [];
  const heads = await prisma.rmIndent.findMany({ where: { status: 'ISSUED', order: { cancelStatus: null } }, select: { id: true, orderId: true, kind: true, status: true, indentNo: true, bomUploadId: true, lines: { select: { id: true, sectionKey: true, sectionLabel: true, barLengthMm: true, lineType: true, forMark: true, bars: true, orderRef: true } }, plan: true } });
  const keep = new Set(currentIndentIds(heads));
  const inds = heads.filter((h) => keep.has(h.id)).sort((a, b) => a.orderId - b.orderId || a.id - b.id);
  const orderIds = [...new Set(inds.map((i) => i.orderId))];
  for (const i of inds) {
    const up = await prisma.bomUpload.findFirst({ where: { orderId: i.orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
    const parts: string[] = [];
    if (i.kind === 'PRIMARY') {
      if (up && i.bomUploadId !== up.id) parts.push(`made on BOM #${i.bomUploadId}, now #${up.id} ${up.status}`);
      const chk = await indentCheckFor(i.id);
      parts.push(!chk ? 'NOT CHECKED – no BOM saved on the indent' : chk.misses.length ? `${chk.misses.length} miss: ${chk.misses.slice(0, 25).map((m) => `${m.markNo} ${m.kind} ${m.detail}`.slice(0, 120)).join('; ')}` : 'every mark matches the BOM');
    }
    const patterns = new Set((((i.plan as { patterns?: { sectionKey: string; barLengthMm: number }[] } | null)?.patterns ?? [])).map((p) => `${p.sectionKey}|${p.barLengthMm}`));
    const bare = i.lines.filter((l) => l.lineType !== 'STOCK' && !l.forMark?.trim() && !patterns.has(`${l.sectionKey}|${l.barLengthMm}`));
    if (bare.length) parts.push(`no mark on ${bare.map((l) => `${l.sectionLabel ?? l.sectionKey} ${l.barLengthMm} x ${l.bars}`).join(', ')}`);
    out.push(`${i.indentNo} (WO-${i.orderId}, ${i.kind.toLowerCase()}): ${parts.join(' / ') || 'ok'}`);
  }
  const lots = await prisma.rmReceiptLot.findMany({ where: { decision: { not: 'REJECTED' }, receipt: { orderId: { in: orderIds } } }, select: { sectionLabel: true, sectionKey: true, orderedLengthMm: true, measuredLengthMm: true, nos: true, indentLineId: true, receipt: { select: { orderId: true, receiptNo: true } } } });
  const lineOf = new Map(heads.flatMap((h) => h.lines.map((l) => [l.id, l] as const)));
  const loose = lots.filter((l) => !l.indentLineId || !lineOf.has(l.indentLineId));
  const wrong = lots.filter((l) => l.indentLineId && lineOf.has(l.indentLineId) && lineOf.get(l.indentLineId)!.sectionKey !== l.sectionKey);
  const text = (l: (typeof lots)[number]) => `${l.receipt.receiptNo} ${l.sectionLabel ?? l.sectionKey} ${l.measuredLengthMm} x ${l.nos}`;
  out.push(`receipts: ${lots.length} entries, ${loose.length} without an indent line${loose.length ? ` (${loose.slice(0, 20).map(text).join('; ')})` : ''}, ${wrong.length} on a line of another section${wrong.length ? ` (${wrong.slice(0, 10).map(text).join('; ')})` : ''}`);
  // Bought-outs: marked on the BOM, and bolt / fitting wording not marked.
  const ups = await prisma.bomUpload.findMany({ where: { order: { cancelStatus: null } }, orderBy: { id: 'desc' }, distinct: ['orderId'], select: { id: true, orderId: true } });
  const pcs = await prisma.bomPiece.findMany({ where: { uploadId: { in: ups.map((u) => u.id) }, scopeRemoved: false, clientSupply: false }, select: { orderId: true, markNo: true, description: true, section: true, sectionKey: true, raw: true } });
  for (const o of [...new Set(pcs.map((p) => p.orderId))].sort((a, b) => a - b)) {
    const mine = pcs.filter((p) => p.orderId === o);
    const bo = mine.filter((p) => isBoughtOut(p.raw));
    const un = mine.filter((p) => !isBoughtOut(p.raw) && BOLT_WORD.test(`${p.description ?? ''} ${p.section ?? ''}`) && !p.sectionKey);
    if (bo.length || un.length) out.push(`WO-${o} BOM: ${bo.length} bought-out${un.length ? `, ${un.length} look bought-out but are not marked: ${un.slice(0, 8).map((p) => `${p.markNo ?? '–'} ${(p.description ?? p.section ?? '').slice(0, 40)}`).join('; ')}` : ''}`);
  }
  return out;
}
