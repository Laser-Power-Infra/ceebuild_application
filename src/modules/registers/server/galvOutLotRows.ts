import 'server-only';
import { GALV_OUT_LOT_STATUS_LABEL, placeholderChallanNo, type GalvOutLotStatus } from '@/lib/registers/galvTallyChallan';
import { movementView } from '@/modules/factory/server/kantaSlips';
import type { GalvOutLotRow } from '@/modules/registers/ui/GalvOutLotsCard';
import { galvOutLots, galvOutLotsReady } from './galvOutLots';
import { galvChallanFixHref, pendingLotMatches } from './galvTallyLink';

/** Rows of the "Galvanising OUT lots" card (Factory › Galvanising). */
export async function galvOutLotRows(): Promise<{ rows: GalvOutLotRow[]; tallyNote: string; ready: boolean }> {
  if (!(await galvOutLotsReady())) return { rows: [], tallyNote: 'Not set up on the server yet (migration 20261215090000_kanta_slips_galv_tally).', ready: false };
  const [lots, pend] = await Promise.all([galvOutLots(), pendingLotMatches()]);
  const m = new Map(pend.rows.map((r) => [r.lot.id, r.match]));
  const rows: GalvOutLotRow[] = [];
  for (const l of lots.slice(0, 100)) {
    const mv = l.moveKey ? await movementView(l.moveKey).catch(() => null) : null;
    const match = m.get(l.id) ?? null;
    rows.push({
      id: l.id,
      lotNo: placeholderChallanNo(l.id),
      galvaniser: l.galvaniser,
      date: l.date,
      vehicleNo: l.vehicleNo,
      rmTrailKg: l.rmTrailKg,
      slipNetKg: l.slipNetKg,
      blackBasis: l.blackBasis,
      status: l.status,
      statusText: GALV_OUT_LOT_STATUS_LABEL[l.status as GalvOutLotStatus] ?? l.status,
      challanNo: l.tallyChallanNo,
      challanDate: l.tallyChallanDate,
      tallyKg: l.tallyKg,
      linkSource: l.linkSource,
      linkReason: l.linkReason,
      match: match?.state ?? null,
      matchWhy: match ? (match.state === 'LINK' ? `${match.why} – links at the next Tally check` : match.why) : null,
      fixHref: match?.state === 'UNCLEAR' ? galvChallanFixHref(l.id) : null,
      moveKey: l.moveKey,
      slipComplete: mv?.net.state === 'COMPLETE',
    });
  }
  const tallyNote = pend.tallyLoaded
    ? `Tally job-work OUT / delivery notes of the galvaniser within ±${pend.settings.days} days and ±${pend.settings.tolPct} % kg link by themselves (daily Tally check, or Match Tally now); several fits = Fix. Until then black sent = the lot's black kg (kanta net or computed); after the link = the Tally challan kg, the difference shown.`
    : 'Tally job-work / delivery notes are not loaded – lots stay "Challan pending – from Tally"; IN, zinc and balance are not held up.';
  return { rows, tallyNote, ready: true };
}
