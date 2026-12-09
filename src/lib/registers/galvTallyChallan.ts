/**
 * Galvanising OUT without a challan no. (Puja 09-12-2026: "kanta slip attachment instead of challan no. entry …
 * the challan will be issued from the Tally entry"). The OUT lot is saved with a placeholder challan no.
 * ("TP-G<lot>") and status "Challan pending – from Tally"; its challan no. / date / weight come later from the Tally
 * job-work OUT / delivery note of the galvaniser. Pure – tests/galvTallyChallan.test.ts.
 *
 * Match rule: same galvaniser party, Tally date within ±days of the OUT date, Tally kg within ±tolPct of the slip net
 * (else the standard kg); Tally vouchers already linked to another lot are never offered. One fit = auto-link
 * ("Auto – Tally challan"); several = Fix list; none = stays pending.
 */

export const PENDING_PREFIX = 'TP-G';
export const placeholderChallanNo = (lotId: number) => `${PENDING_PREFIX}${lotId}`;
export const isPendingChallanNo = (no: string | null | undefined) => /^TP-G\d+$/i.test(String(no ?? '').trim());
/** What the screens show for a challan no. (placeholder = "Challan pending – from Tally"). */
export const challanLabel = (no: string | null | undefined) => (isPendingChallanNo(no) ? `Challan pending – from Tally (lot ${String(no).toUpperCase()})` : String(no ?? ''));
export const GALV_TALLY_AUTO_LABEL = 'Auto – Tally challan';

export type GalvOutLotStatus = 'CHALLAN_PENDING' | 'LINKED' | 'MANUAL';
export const GALV_OUT_LOT_STATUS_LABEL: Record<GalvOutLotStatus, string> = {
  CHALLAN_PENDING: 'Challan pending – from Tally',
  LINKED: 'Challan from Tally',
  MANUAL: 'Challan typed by Admin',
};

export interface GalvLotForMatch {
  id: number;
  date: string;
  galvaniser: string;
  /** Slip net kg (else standard black kg) – the weight to compare. */
  kg: number | null;
}
export interface TallyOutVoucher {
  key: string;
  source: 'JOBWORK' | 'DELIVERY_NOTE';
  no: string | null;
  date: string;
  party: string | null;
  kg: number | null;
}
export interface GalvMatchOpts {
  days: number;
  tolPct: number;
  sameParty: (a: string | null | undefined, b: string | null | undefined) => boolean;
  /** Tally voucher keys already linked to another lot. */
  taken: Set<string>;
}
export interface GalvMatchCandidate {
  voucher: TallyOutVoucher;
  days: number;
  kgDiffPct: number | null;
  score: number;
}
export interface GalvMatch {
  state: 'LINK' | 'UNCLEAR' | 'NONE';
  candidates: GalvMatchCandidate[];
  why: string;
}

const dayDiff = (a: string, b: string) => Math.abs(Date.parse(`${a.slice(0, 10)}T00:00:00Z`) - Date.parse(`${b.slice(0, 10)}T00:00:00Z`)) / 86_400_000;

export function matchGalvTallyChallan(lot: GalvLotForMatch, vouchers: TallyOutVoucher[], o: GalvMatchOpts): GalvMatch {
  const cands: GalvMatchCandidate[] = [];
  for (const v of vouchers) {
    if (o.taken.has(v.key)) continue;
    if (!o.sameParty(lot.galvaniser, v.party)) continue;
    const days = dayDiff(lot.date, v.date);
    if (days > o.days) continue;
    let kgDiffPct: number | null = null;
    if (lot.kg !== null && lot.kg > 0 && v.kg !== null && v.kg > 0) {
      kgDiffPct = Math.round((Math.abs(v.kg - lot.kg) / lot.kg) * 10000) / 100;
      if (kgDiffPct > o.tolPct) continue;
    } else continue; // no weight on either side = cannot be decided by the rule
    const score = Math.round((1 - days / (o.days + 1)) * 50 + (1 - kgDiffPct / (o.tolPct || 1)) * 50);
    cands.push({ voucher: v, days, kgDiffPct, score });
  }
  cands.sort((a, b) => b.score - a.score || a.days - b.days);
  if (!cands.length) return { state: 'NONE', candidates: [], why: `No Tally job-work OUT / delivery note of ${lot.galvaniser} within ±${o.days} days and ±${o.tolPct} % of ${lot.kg ?? '–'} kg` };
  if (cands.length === 1) return { state: 'LINK', candidates: cands, why: `One Tally challan fits: same galvaniser, ${cands[0].days} day(s) apart, kg ${cands[0].kgDiffPct} % apart` };
  return { state: 'UNCLEAR', candidates: cands, why: `${cands.length} Tally challans fit – pick one on the Fix screen` };
}
