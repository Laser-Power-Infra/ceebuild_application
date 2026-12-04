import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';

// "What is in the store" pop-ups (user 05-12-2026): "+ Add section found" (several rows: section from the master,
// length, qty, cut / uncut) and "Scrap / not available" (tick the stock lines to be marked as scrap, or add a
// section that is scrap: section, length, qty, weight). Book stock lines go to Head Office for approval as before;
// added scrap rows are booked in the scrap yard (weight = typed, else qty × length × kg/m).

export interface StoreLine { source: 'STORE_OFFCUT' | 'CUT_PIECE'; id: number; section: string; lengthMm: number; pcs: number; kind: string; location: string | null }

export async function storePopupData(): Promise<{ sections: { key: string; label: string; kgPerM: number }[]; lines: StoreLine[] }> {
  const { heldStockIds } = await import('./assign');
  const held = await heldStockIds().catch(() => [] as number[]);
  const [sections, store, cuts] = await Promise.all([
    prisma.sectionMaster.findMany({ orderBy: { label: 'asc' }, select: { sectionKey: true, label: true, kgPerM: true } }),
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: null, id: { notIn: held } }, orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }], select: { id: true, section: true, sectionKey: true, lengthMm: true, qty: true, kind: true, location: true } }),
    prisma.cutPieceStock.findMany({ where: { active: true, pcs: { gt: 0 } }, orderBy: [{ sectionKey: 'asc' }, { lengthMm: 'desc' }], select: { id: true, sectionKey: true, sectionLabel: true, lengthMm: true, pcs: true } }).catch(() => []),
  ]);
  return {
    sections: sections.map((s) => ({ key: s.sectionKey, label: s.label, kgPerM: Number(s.kgPerM) })),
    lines: [
      ...store.map((s) => ({ source: 'STORE_OFFCUT' as const, id: s.id, section: s.section || s.sectionKey, lengthMm: s.lengthMm, pcs: s.qty, kind: s.kind === 'FULL' ? 'Uncut' : 'Offcut', location: s.location })),
      ...cuts.map((c) => ({ source: 'CUT_PIECE' as const, id: c.id, section: c.sectionLabel || c.sectionKey, lengthMm: c.lengthMm, pcs: c.pcs, kind: 'Cut piece', location: null })),
    ],
  };
}

const rowsOf = (i: Record<string, string>, prefix: string) =>
  [...new Set(Object.keys(i).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)))];

/** Several "found" rows in one save. */
export async function addFoundMany(i: Record<string, string>, user: AuthUser): Promise<string> {
  const { addFoundStock } = await import('./physicalStock');
  const idx = rowsOf(i, 'sec_').filter((n) => i[`sec_${n}`]);
  if (!idx.length) throw new UserError('Add at least one section with length and qty.');
  const done: string[] = [];
  for (const n of idx) {
    const label = (await prisma.sectionMaster.findUnique({ where: { sectionKey: i[`sec_${n}`] }, select: { label: true } }))?.label ?? i[`sec_${n}`];
    await addFoundStock({ section: label, lengthMm: i[`len_${n}`], qty: i[`qty_${n}`], kind: i[`kind_${n}`] === 'UNCUT' ? 'UNCUT' : 'CUT', location: i[`loc_${n}`], note: i.note }, user);
    done.push(`${label} ${i[`len_${n}`]} mm × ${i[`qty_${n}`]}`);
  }
  return `Added ${done.length} row(s) found: ${done.join('; ')}.`;
}

/** Ticked stock lines → Head Office approval (scrap / not available / rusted); added scrap rows → scrap yard. */
export async function scrapMany(i: Record<string, string>, user: AuthUser): Promise<string> {
  const { requestStockScrap } = await import('./scrap');
  const { addManualScrap } = await import('@/modules/stores/server/scrap');
  const picked = Object.keys(i).filter((k) => k.startsWith('pick_') && i[k] === 'on').map((k) => k.slice(5));
  const extra = rowsOf(i, 'msec_').filter((n) => i[`msec_${n}`]);
  if (!picked.length && !extra.length) throw new UserError('Tick a stock line "to be marked as scrap", or add a section.');
  const reason = String(i.reason ?? '').trim();
  const out: string[] = [];
  for (const k of picked) {
    const [source, id] = k.split('-');
    await requestStockScrap({ source, stockId: id, pcs: i[`pcs_${k}`] || undefined, outReason: i.outReason, reason }, user);
  }
  if (picked.length) out.push(`${picked.length} stock line(s) sent to Head Office for approval (stock stays until approved)`);
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  for (const n of extra) {
    const key = i[`msec_${n}`];
    const len = Number(i[`mlen_${n}`]) || 0;
    const qty = Number(i[`mqty_${n}`]) || 0;
    let kg = Number(i[`mkg_${n}`]) || 0;
    if (!kg) {
      const s = await prisma.sectionMaster.findUnique({ where: { sectionKey: key }, select: { kgPerM: true } });
      kg = s && len && qty ? Math.round(((len * qty) / 1000) * Number(s.kgPerM) * 1000) / 1000 : 0;
    }
    if (!(kg > 0)) throw new UserError(`${key}: give the weight, or the length and qty.`);
    await addManualScrap({ sectionKey: key, kg, date: today, ref: `${len ? `${len} mm` : ''}${qty ? ` × ${qty}` : ''}`.trim() || null, remarks: [i.outReason, reason].filter(Boolean).join(' – ') || 'Scrap found in store' }, user);
  }
  if (extra.length) out.push(`${extra.length} scrap row(s) booked in the scrap yard`);
  return `${out.join('; ')}.`;
}
