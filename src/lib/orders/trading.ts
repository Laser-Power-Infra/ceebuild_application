/**
 * Trading parties (Puja 17-12-2026, KGN): the material is bought outside and supplied, so no galvaniser, contractor,
 * fabricator or loading / unloading bill belongs to such an order – only the purchase bill. Names come from
 * acc_settings TRADING_PARTIES. Pure (tested).
 */
const plain = (s: string | null | undefined) =>
  ` ${String(s ?? '').toUpperCase().replace(/\b([A-Z])\.\s*(?=[A-Z]\b)/g, '$1').replace(/[^A-Z0-9]+/g, ' ').trim()} `;

/** Test for "one of these texts names a trading party" (whole words; "K.G.N." = KGN). */
export function tradingTest(setting: string | null | undefined): (...texts: (string | null | undefined)[]) => boolean {
  const names = String(setting ?? '').split(/[;\n]+/).map(plain).filter((x) => x.trim());
  return (...texts) => names.length > 0 && texts.some((t) => names.some((n) => plain(t).includes(n)));
}

/** Labour / job-work wording of a purchase line (never charged to a trading order by a rule). */
export const isLabourLine = (...texts: (string | null | undefined)[]) =>
  /\b(un)?loading\b|\blabou?r\b|\bjob\s*-?\s*work\b|\bgalvani[sz]|\bfabrication\b|\bcontractor\b/i.test(texts.filter(Boolean).join(' '));

export const TRADING_NOTE = 'Bought outside and supplied (trading) – no galvaniser, contractor, fabricator or loading bill is charged to this order';
