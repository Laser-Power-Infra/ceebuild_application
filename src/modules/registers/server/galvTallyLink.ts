import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { normNo } from '@/lib/dedupe';
import { sameParty } from '@/lib/stores/tallyIncoming';
import { splitKg } from '@/lib/factory/kantaSlip';
import { GALV_TALLY_AUTO_LABEL, isPendingChallanNo, matchGalvTallyChallan, type GalvMatch, type TallyOutVoucher } from '@/lib/registers/galvTallyChallan';
import { accSettings, sNum } from '@/modules/accounts/server/common';
import { reconSettings } from '@/modules/finance/server/reconcile';
import { movementView } from '@/modules/factory/server/kantaSlips';
import { galvOutLots, galvOutLotsReady, packingRemarks, type GalvOutLotView } from './galvOutLots';

/**
 * Challan of a galvanising OUT lot from Tally (Puja 09-12-2026): the Tally job-work OUT (tl_jobwork_movement, not IN)
 * or delivery note (tl_delivery_note) of the same galvaniser within ± acc_settings GALV_TALLY_CHALLAN_DAYS of the OUT
 * date and kg within the recon qty tolerance of the kanta net (else the RM-trail kg). One fit = auto-link
 * ("Auto – Tally challan"), several = Fix list `galvchallan`; until linked the lot is "Challan pending – from Tally"
 * (amber) and nothing else waits for it. Linking writes the Tally challan no. / date on the lot's OUT challans and
 * the Tally kg as black sent (split over the orders as before), the difference kept on the lot. An Admin may type the
 * challan no. by hand with a reason (status MANUAL). Every change in edit_logs.
 */

export const GALV_CHALLAN_LIST = 'galvchallan';
export const GALV_CHALLAN_BACK = '/factory/galvanising#galv-out-lots';
export const galvChallanFixHref = (lotId: number) => `/fix?list=${GALV_CHALLAN_LIST}&k=g${lotId}&back=${encodeURIComponent(GALV_CHALLAN_BACK)}`;
const sql = Prisma.sql;
const KG = sql`coalesce(weight_kg, CASE
  WHEN upper(regexp_replace(coalesce(uom, ''), '[^A-Za-z]', '', 'g')) IN ('KG', 'KGS', 'KILOGRAM', 'KILOGRAMS') THEN qty
  WHEN upper(regexp_replace(coalesce(uom, ''), '[^A-Za-z]', '', 'g')) IN ('MT', 'MTS', 'TON', 'TONS', 'TONNE', 'TONNES') THEN qty * 1000 END)`;

export async function galvTallySettings(): Promise<{ days: number; tolPct: number }> {
  const [s, r] = await Promise.all([accSettings().catch(() => ({}) as Awaited<ReturnType<typeof accSettings>>), reconSettings().catch(() => null)]);
  return { days: sNum(s, 'GALV_TALLY_CHALLAN_DAYS', 3) ?? 3, tolPct: r?.qtyTolPct ?? 1 };
}

/** Tally job-work OUT + delivery notes (one per voucher). A table not loaded = none from it. */
export async function tallyOutVouchers(): Promise<TallyOutVoucher[]> {
  const [jw, dn] = await Promise.all([
    prisma.$queryRaw<{ guid: string; d: Date; dir: string | null; no: string | null; challan: string | null; party: string | null; kg: number | null }[]>(sql`
      SELECT guid, min(voucher_date) AS d, min(direction) AS dir, min(voucher_no) AS no, min(challan_no) AS challan, min(party_name) AS party, sum(${KG})::float AS kg
      FROM tl_jobwork_movement GROUP BY guid`).catch(() => []),
    prisma.$queryRaw<{ guid: string; d: Date; no: string | null; party: string | null; kg: number | null }[]>(sql`
      SELECT guid, min(voucher_date) AS d, min(voucher_no) AS no, min(party_name) AS party, sum(${KG})::float AS kg FROM tl_delivery_note GROUP BY guid`).catch(() => []),
  ]);
  return [
    ...jw.filter((j) => !/^IN/i.test(j.dir ?? '')).map((j) => ({ key: `JW:${j.guid}`, source: 'JOBWORK' as const, no: j.challan ?? j.no, date: j.d.toISOString().slice(0, 10), party: j.party, kg: j.kg })),
    ...dn.map((x) => ({ key: `DN:${x.guid}`, source: 'DELIVERY_NOTE' as const, no: x.no, date: x.d.toISOString().slice(0, 10), party: x.party, kg: x.kg })),
  ];
}

export interface LotMatch {
  lot: GalvOutLotView;
  match: GalvMatch;
}

/** Pending lots with their Tally match (Tally vouchers already used by a lot or an old typed OUT challan are left out). */
export async function pendingLotMatches(): Promise<{ rows: LotMatch[]; tallyLoaded: boolean; settings: { days: number; tolPct: number } }> {
  const settings = await galvTallySettings();
  if (!(await galvOutLotsReady())) return { rows: [], tallyLoaded: false, settings };
  const [lots, vouchers, taken, typed] = await Promise.all([
    galvOutLots({ status: 'CHALLAN_PENDING' }),
    tallyOutVouchers(),
    prisma.$queryRaw<{ k: string }[]>(sql`SELECT tally_key AS k FROM galv_out_lots WHERE tally_key IS NOT NULL`).catch(() => []),
    prisma.$queryRaw<{ no: string; job_worker: string | null }[]>(sql`SELECT DISTINCT challan_no AS no, job_worker FROM galv_challans WHERE direction = 'OUT'`).catch(() => []),
  ]);
  const takenSet = new Set(taken.map((t) => t.k));
  // Old OUT challans typed in the app: a Tally voucher with the same no. of the same galvaniser is theirs.
  for (const v of vouchers) if (typed.some((t) => !isPendingChallanNo(t.no) && v.no && normNo(t.no) === normNo(v.no) && sameParty(t.job_worker, v.party))) takenSet.add(v.key);
  const rows = lots.map((lot) => ({ lot, match: matchGalvTallyChallan({ id: lot.id, date: lot.date, galvaniser: lot.galvaniser, kg: lot.slipNetKg ?? lot.rmTrailKg }, vouchers, { ...settings, sameParty, taken: takenSet }) }));
  return { rows, tallyLoaded: vouchers.length > 0, settings };
}

/** Write the Tally (or Admin-typed) challan on the lot and its OUT challans. */
export async function linkLotChallan(lotId: number, c: { key: string | null; no: string; date: string; kg: number | null }, how: { status: 'LINKED' | 'MANUAL'; source: string; reason: string | null }, user: AuthUser): Promise<string> {
  const [lot] = await galvOutLots({ ids: [lotId] });
  if (!lot) throw new UserError('Galvanising OUT lot not found.');
  if (lot.status !== 'CHALLAN_PENDING' && how.status === 'LINKED') throw new UserError(`Lot TP-G${lotId} already has its challan (${lot.tallyChallanNo}).`);
  const no = c.no.trim().slice(0, 60);
  if (!no) throw new UserError('The Tally voucher has no challan / voucher no.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date)) throw new UserError('Challan date is required.');
  const chs = await prisma.galvChallan.findMany({ where: { id: { in: lot.challanIds } }, select: { id: true, orderId: true, challanNo: true, challanDate: true, blackWtKg: true } });
  const clash = await prisma.galvChallan.findFirst({ where: { direction: 'OUT', challanNo: no, orderId: { in: chs.map((x) => x.orderId) }, id: { notIn: chs.map((x) => x.id) } }, select: { id: true } });
  if (clash) throw new UserError(`Challan ${no} is already on another galvanising OUT of the same order – check the Tally voucher.`);
  const before = chs.map((x) => (x.blackWtKg === null ? 0 : Number(x.blackWtKg)));
  const newKg = c.kg !== null && c.kg > 0 ? splitKg(c.kg, before.some((b) => b > 0) ? before : chs.map(() => 1)) : null;
  await prisma.$transaction(async (tx) => {
    for (const [i, ch] of chs.entries()) {
      await tx.galvChallan.update({ where: { id: ch.id }, data: { challanNo: no, challanDate: new Date(`${c.date}T00:00:00Z`), ...(newKg ? { blackWtKg: newKg[i] } : {}) } });
      await tx.editLog.create({ data: { tableName: 'galv_challans', recordId: ch.id, fieldName: 'challan from Tally', oldValue: JSON.stringify({ challanNo: ch.challanNo, date: ch.challanDate.toISOString().slice(0, 10), blackKg: before[i] }), newValue: JSON.stringify({ challanNo: no, date: c.date, blackKg: newKg?.[i] ?? before[i], how: how.source, reason: how.reason }), ...auditUser(user) } });
    }
    await tx.$executeRaw(sql`UPDATE galv_out_lots SET status = ${how.status}, tally_key = ${c.key}, tally_challan_no = ${no}, tally_challan_date = ${new Date(`${c.date}T00:00:00Z`)}, tally_kg = ${c.kg}, link_source = ${how.source}, link_reason = ${how.reason}, linked_by = ${user.name}, linked_at = now() WHERE id = ${lotId}`);
    await tx.editLog.create({ data: { tableName: 'galv_out_lots', recordId: lotId, fieldName: 'challan', oldValue: `TP-G${lotId} (challan pending – from Tally)`, newValue: `${no} dt ${c.date}${c.kg !== null ? `, Tally ${c.kg} kg (kanta ${lot.slipNetKg ?? '–'} kg, RM trail ${lot.rmTrailKg ?? '–'} kg)` : ''} · ${how.source}${how.reason ? ` · ${how.reason}` : ''}`, ...auditUser(user) } });
  });
  // Zinc issued -> lots (09-12-2026): black kg / OUT date of the lot changed – the galvaniser's zinc mapping follows.
  if (chs.length) await import('./galvLots').then((m) => m.remapZincForChallan(chs[0].id, user.name)).catch(() => undefined);
  if (lot.packingListIds.length) {
    const mv = lot.moveKey ? await movementView(lot.moveKey) : null;
    await prisma.packingList.updateMany({ where: { id: { in: lot.packingListIds } }, data: { remarks: packingRemarks({ galvaniser: lot.galvaniser, vehicle: lot.vehicleNo, date: lot.date, net: mv?.net ?? null, challanNo: no }) } }).catch(() => null);
  }
  return `Lot TP-G${lotId} → challan ${no} dt ${c.date}${c.kg !== null ? ` (Tally ${c.kg} kg)` : ''}.`;
}

/** Scheduler (job unbilled-dispatch) / "Match Tally now": one fit = linked "Auto – Tally challan", the rest on Fix. */
export async function runGalvTallyChallanMatch(user: AuthUser): Promise<{ linked: number; unclear: number; none: number; tallyLoaded: boolean }> {
  const { rows, tallyLoaded } = await pendingLotMatches();
  const { saveFix } = await import('@/modules/fix/server/records');
  let linked = 0;
  const used = new Set<string>();
  for (const r of rows) {
    const v = r.match.state === 'LINK' ? r.match.candidates[0].voucher : null;
    if (!v || used.has(v.key)) continue;
    used.add(v.key);
    await linkLotChallan(r.lot.id, { key: v.key, no: v.no ?? '', date: v.date, kg: v.kg }, { status: 'LINKED', source: GALV_TALLY_AUTO_LABEL, reason: r.match.why }, user).then(
      async () => {
        linked++;
        await saveFix({ listKey: GALV_CHALLAN_LIST, rowKey: `g${r.lot.id}`, action: 'LINK', ruleOk: true, ruleNote: r.match.why.slice(0, 300), targetRef: v.key, targetLabel: `Tally ${v.source === 'JOBWORK' ? 'job-work OUT' : 'delivery note'} ${v.no ?? ''}`, owner: 'Factory + Accounts' }, { ...user, name: `${GALV_TALLY_AUTO_LABEL} (${user.name})` }).catch(() => null);
      },
      () => null,
    );
  }
  const rest = rows.length - linked;
  return { linked, unclear: rows.filter((r) => r.match.state === 'UNCLEAR').length, none: Math.max(0, rest - rows.filter((r) => r.match.state === 'UNCLEAR').length), tallyLoaded };
}
