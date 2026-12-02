// Scrap (Puja 01-12-2026, spec 7B). Pure rules, unit-tested in tests/stores.test.ts.
//
//  - Scrap is booked automatically from the cuts: per production card, the cutting pattern's end pieces
//    shorter than the minimum usable offcut (plan_settings.min_offcut_mm) x bars cut so far x kg/m.
//    Longer ends are offcuts (store stock), not scrap.
//  - Square bar pieces are NEVER scrap: they go to the "Square bar – keyway (G.M. Dalui)" bin (assertNotKeyway).
//  - "Scrap ready" tile: scrap in the yard (booked − sold). A WhatsApp voice note in Hindi goes to the MD
//    weekly when there is scrap ready, or at once when the yard reaches the threshold (1.5 MT default,
//    stores_settings). n8n calls the endpoint, makes the voice note and sends it; the number is in settings
//    (pending input until Minmoy gives it).

import { isSquareBar } from '../outsideJob/rules';

export interface PatternRow {
  cuts: number[];
  bars: number;
  scrapMm: number;
}

/** Scrap kg of a card from its cutting pattern, scaled to the share of pieces cut so far. */
export function cardScrap(o: { pattern: PatternRow[]; kgPerM: number | null; minOffcutMm: number; piecesPlanned: number; piecesCut: number; sectionKey: string; sectionType?: string | null }): { kg: number; endMm: number; toKeyway: boolean; offcutMm: number } {
  const share = o.piecesPlanned > 0 ? Math.min(1, Math.max(0, o.piecesCut / o.piecesPlanned)) : 0;
  let endMm = 0;
  let offcutMm = 0;
  for (const p of o.pattern) {
    const bars = Math.max(0, Number(p.bars) || 0);
    const s = Math.max(0, Number(p.scrapMm) || 0);
    if (s < o.minOffcutMm) endMm += bars * s;
    else offcutMm += bars * s;
  }
  endMm = Math.round(endMm * share);
  offcutMm = Math.round(offcutMm * share);
  const kg = o.kgPerM ? Math.round(((endMm / 1000) * o.kgPerM) * 1000) / 1000 : 0;
  return { kg, endMm, offcutMm, toKeyway: isSquareBar(o.sectionKey, o.sectionType) };
}

/** Yard balance = booked − sold (kg), never below 0 in the tile. */
export const yardBalance = (bookedKg: number, soldKg: number) => Math.max(0, Math.round((bookedKg - soldKg) * 1000) / 1000);

export type ScrapNoticeReason = 'THRESHOLD' | 'WEEKLY' | null;

/**
 * Is a voice note due? THRESHOLD when the yard reached the threshold since the last note (or never noticed);
 * WEEKLY on the set weekday when there is scrap ready and no note in the last 6 days.
 */
export function scrapNoticeDue(o: { yardKg: number; thresholdKg: number; today: string; weekday: number; lastNoticeDate: string | null; lastNoticeKg: number | null }): ScrapNoticeReason {
  if (o.yardKg <= 0) return null;
  const days = o.lastNoticeDate ? Math.round((Date.parse(o.today) - Date.parse(o.lastNoticeDate)) / 86400000) : Infinity;
  if (o.yardKg >= o.thresholdKg && (o.lastNoticeKg === null || o.lastNoticeKg < o.thresholdKg || days >= 6)) return 'THRESHOLD';
  const dow = new Date(o.today + 'T00:00:00Z').getUTCDay();
  if (dow === o.weekday && days >= 6) return 'WEEKLY';
  return null;
}

/** Hindi text for the voice note (n8n turns it into speech). No money, no client names. */
export function scrapVoiceText(o: { yardKg: number; bySection: { label: string; kg: number }[]; reason: ScrapNoticeReason; thresholdKg: number }): string {
  const mt = (o.yardKg / 1000).toFixed(2);
  const top = o.bySection
    .slice()
    .sort((a, b) => b.kg - a.kg)
    .slice(0, 5)
    .map((s) => `${s.label} ${Math.round(s.kg)} किलो`)
    .join(', ');
  const why = o.reason === 'THRESHOLD' ? `स्क्रैप ${(o.thresholdKg / 1000).toFixed(1)} मीट्रिक टन की सीमा तक पहुँच गया है।` : 'साप्ताहिक स्क्रैप सूचना।';
  return `नमस्ते मैडम। सीबिल्ड फैक्ट्री से ${why} यार्ड में बिक्री के लिए ${mt} मीट्रिक टन स्क्रैप तैयार है।${top ? ` मुख्य: ${top}।` : ''} स्क्वेयर बार के टुकड़े स्क्रैप में नहीं हैं, वे जी.एम. दलुई को कीवे के लिए जाते हैं। कृपया बिक्री की अनुमति दें। धन्यवाद।`;
}
