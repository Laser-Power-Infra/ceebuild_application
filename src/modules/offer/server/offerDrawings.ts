import 'server-only';
import { prisma } from '@/lib/prisma';
import { normalizeDocketNo } from '@/lib/dockets';
import type { AuthUser } from '@/lib/auth/server';

// Puja 24-12-2026: "offer ke saath hamesha hamare drawings jaenge – title block laga hua, logo ke saath, unke project
// ke title entry karke – drawing repository mein se uthaoge ref wali; nayi drawing banne par wahi database mein
// recorded rahegi; same dobara required hone par only title block edit hokar jaega."
// Before an offer goes out, every item of the docket that has a BOM gets a Ceebuild drawing set (logo, title block with
// this docket's utility / party / item = the project title):
//   - the BOM already has a set -> nothing to do;
//   - a set with the SAME cutting list exists in the repository (another docket / enquiry) -> the same drawing is
//     issued again for this docket, only the title block changes (the set records "same drawing as <no> Rev n");
//   - otherwise a new drawing set is made from the BOM and recorded (fab_drawing_sets + S3), for reuse next time.
// Never fails the offer: a line whose drawing cannot be made is reported and the offer goes without it.
const OFFER_DRAWING_USER: AuthUser = { id: 0, username: 'offer-drawings', name: 'Offer drawings (auto)', role: 'User' } as AuthUser;

export async function ensureOfferDrawings(docketId: number): Promise<string[]> {
  const notes: string[] = [];
  const d = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { docketNoQtnNo: true } });
  if (!d?.docketNoQtnNo) return notes;
  const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: normalizeDocketNo(d.docketNoQtnNo) }, select: { id: true } });
  const { currentCuttingHash, generateFabDrawings } = await import('@/modules/fabdrawings/server/generate');
  for (const it of items) {
    const bom = await prisma.itemBom.findFirst({ where: { itemId: it.id }, orderBy: { id: 'desc' }, select: { id: true } });
    if (!bom) continue;
    if (await prisma.fabDrawingSet.findFirst({ where: { itemBomId: bom.id }, select: { id: true } })) continue;
    const itemCode = `I${it.id.toString(36).toUpperCase()}`;
    try {
      const hash = await currentCuttingHash(bom.id, itemCode).catch(() => null);
      const same = hash ? await prisma.fabDrawingSet.findFirst({ where: { cuttingHash: hash, NOT: { itemBomId: bom.id } }, orderBy: { id: 'desc' }, select: { drawingNo: true, rev: true } }) : null;
      const changeNote = same
        ? `Same drawing as ${same.drawingNo} Rev ${same.rev} (repository) – only the title block changed for this project (offer)`
        : 'New drawing for the offer – recorded in the repository for reuse';
      const r = await generateFabDrawings(bom.id, { itemCode, allowDraft: true, changeNote }, OFFER_DRAWING_USER);
      notes.push(`${r.drawingNo} Rev ${r.rev}${same ? ` (= ${same.drawingNo} Rev ${same.rev}, title block only)` : ' (new)'}`);
    } catch (e) {
      notes.push(`item #${it.id}: drawing not made – ${(e as Error).message.slice(0, 120)}`);
    }
  }
  return notes;
}
