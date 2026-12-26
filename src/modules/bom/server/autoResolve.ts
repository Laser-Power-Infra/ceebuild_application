import 'server-only';
import { prisma } from '@/lib/prisma';
import { sectionAcceptKey, markLengthAcceptKey, markKeyOf } from '@/lib/bom/flagAccept';
import type { AuthUser } from '@/lib/auth/server';

// Puja 26-12-2026 ("purane order ki drawings mili thi, to BOM validation abhi tak kyun nahi hua?"): BOM flags are cleared by
// the app itself where two records agree (double validation), never by a person typing:
// - kg/m off the standard → the standard weight (weights are standard, never typed);
// - blank qty → qty per set from the same mark + section + length in an earlier ✓ Correct BOM (supplied before) and the
//   sets that the other rows of this BOM carry (one common set count);
// - section not in the GTP list / one mark with several lengths → accepted when an earlier ✓ Correct BOM (supplied before)
//   has the same section / the same mark with the same lengths.
// Whatever stays flagged is reported with its reason; the indent job continues by itself once nothing is left.

export async function autoResolveBomFlags(uploadId: number, user: AuthUser): Promise<{ left: number; done: string[]; leftWhy: Record<string, number> }> {
  const done: string[] = [];
  const up = await prisma.bomUpload.findUnique({ where: { id: uploadId }, select: { id: true, orderId: true, status: true } });
  if (!up || up.status === 'CORRECT') return { left: 0, done, leftWhy: {} };
  const { applyStandardKgm, acceptBomFlags } = await import('./validation');
  const { updatePiece } = await import('./mutations');
  const flagged = () => prisma.bomPiece.findMany({ where: { uploadId, scopeRemoved: false, OR: [{ flagKgm: true }, { flagBlankQty: true }, { flagSection: true }, { flagMarkLength: true }, { flagFractionalSets: true }] } });
  if ((await flagged()).some((p) => p.flagKgm)) {
    const r = await applyStandardKgm(uploadId, null, user).catch((e: Error) => e.message);
    done.push(`kg/m → standard: ${typeof r === 'string' ? r : JSON.stringify(r).slice(0, 80)}`);
  }
  let rows = await flagged();
  const earlier = await prisma.bomPiece.findMany({
    where: { upload: { status: 'CORRECT', orderId: { not: up.orderId } }, markNo: { in: [...new Set(rows.map((r) => r.markNo).filter((m): m is string => !!m))] } },
    select: { markNo: true, sectionKey: true, lengthMm: true, qtyPerSet: true, upload: { select: { orderId: true } } },
  });
  const all = await prisma.bomPiece.findMany({ where: { uploadId, scopeRemoved: false }, select: { sets: true } });
  const setCounts = new Map<string, number>();
  for (const a of all) if (a.sets !== null) setCounts.set(String(Number(a.sets)), (setCounts.get(String(Number(a.sets))) ?? 0) + 1);
  const commonSets = setCounts.size === 1 ? Number([...setCounts.keys()][0]) : null;
  let filled = 0;
  for (const p of rows.filter((r) => r.flagBlankQty)) {
    const e = earlier.find((x) => markKeyOf(x.markNo) === markKeyOf(p.markNo) && x.sectionKey === p.sectionKey && x.lengthMm === p.lengthMm && x.qtyPerSet !== null);
    if (!e) continue;
    try {
      if (p.qtyPerSet === null) await updatePiece(p.id, 'qtyPerSet', String(Number(e.qtyPerSet)), user);
      if (p.sets === null && commonSets !== null) await updatePiece(p.id, 'sets', String(commonSets), user);
      filled++;
    } catch { /* a validated line stays for a person */ }
  }
  if (filled) done.push(`qty filled from the earlier supply: ${filled}`);
  rows = await flagged();
  const items: { kind: string; key: string }[] = [];
  const seenSec = new Set(earlier.map((e) => sectionAcceptKey(e.sectionKey)));
  for (const p of rows.filter((r) => r.flagSection && r.sectionKey)) if (seenSec.has(sectionAcceptKey(p.sectionKey))) items.push({ kind: 'SECTION', key: sectionAcceptKey(p.sectionKey) });
  const lens = new Map<string, Set<number>>();
  for (const p of await prisma.bomPiece.findMany({ where: { uploadId, scopeRemoved: false }, select: { markNo: true, lengthMm: true } })) if (p.markNo && p.lengthMm !== null) { const k = markKeyOf(p.markNo); if (!lens.has(k)) lens.set(k, new Set()); lens.get(k)!.add(p.lengthMm); }
  for (const p of rows.filter((r) => r.flagMarkLength && r.markNo)) {
    const mine = lens.get(markKeyOf(p.markNo)) ?? new Set<number>();
    const theirs = new Set(earlier.filter((e) => markKeyOf(e.markNo) === markKeyOf(p.markNo) && e.lengthMm !== null).map((e) => e.lengthMm as number));
    if (mine.size > 1 && [...mine].every((l) => theirs.has(l))) items.push({ kind: 'MARK_LENGTH', key: markLengthAcceptKey(p.markNo, mine) });
  }
  const uniq = [...new Map(items.map((i) => [`${i.kind}|${i.key}`, i])).values()];
  if (uniq.length) {
    const r = await acceptBomFlags(uploadId, uniq, 'Auto – same in an earlier ✓ Correct BOM supplied before (double validation, Puja 26-12-2026)', user).catch((e: Error) => e.message);
    done.push(`accepted (${uniq.length}): ${typeof r === 'string' ? r : 'ok'}`);
  }
  rows = await flagged();
  const leftWhy: Record<string, number> = {};
  for (const p of rows) for (const [k, v] of [['blank qty', p.flagBlankQty], ['kg/m', p.flagKgm], ['section', p.flagSection], ['mark length', p.flagMarkLength], ['fractional sets', p.flagFractionalSets]] as const) if (v) leftWhy[k] = (leftWhy[k] ?? 0) + 1;
  await prisma.editLog.create({ data: { tableName: 'bom_uploads', recordId: uploadId, fieldName: 'auto_resolve_flags', oldValue: null, newValue: `${done.join(' · ') || 'nothing auto-cleared'} | left ${rows.length}: ${JSON.stringify(leftWhy)}`.slice(0, 4000), userName: user.name } });
  return { left: rows.length, done, leftWhy };
}
