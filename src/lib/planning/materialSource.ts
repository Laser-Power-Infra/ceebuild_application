// Material column on production cards (Puja 21-12-2026: "ek column add kro material kaun sa h / location / recvd from"):
// which bars the card cuts – old stock / offcut rows from the store (with their location) or new bars of received lots
// (supplier, receipt no. / date, heat no.). Pure text builder; the server reads the rows (cardMaterial in dailyPlan).

export interface MatStoreRow {
  kind: string;
  lengthMm: number;
  qty: number;
  location: string | null;
  reservedIndentNo: string | null;
}

export interface MatLotRow {
  supplier: string | null;
  receiptNo: string;
  receiptDate: string; // YYYY-MM-DD
  heatNo: string | null;
  nos: number;
  lengthMm: number;
  /** Yard / rack typed at inward (null = not recorded). */
  location?: string | null;
}

export interface MaterialInfo {
  /** "New bar" / "Old stock" / "Offcut" (joined with " + " when the card's bars can come from more than one). */
  material: string;
  location: string;
  receivedFrom: string;
}

const dmy = (d: string) => d.split('-').reverse().join('-');
const near = (a: number, b: number, mm: number) => Math.abs(a - b) <= mm;

/**
 * Material / location / received-from of a card's bar (section + bar length; bars within `nearMm` count as the same).
 * `source` = the plan line's bar source ("reserved new bar", "old stock …", "offcut"); null = both kinds considered.
 */
export function materialInfo(barLengthMm: number, source: string | null, store: MatStoreRow[], lots: MatLotRow[], nearMm = 0): MaterialInfo {
  const src = (source ?? '').toLowerCase();
  const wantNew = !src || src.includes('new bar');
  const wantOld = !src || src.includes('old stock') || src.includes('offcut');
  const st = wantOld ? store.filter((s) => s.qty > 0 && near(s.lengthMm, barLengthMm, nearMm)) : [];
  const lt = wantNew ? lots.filter((l) => l.nos > 0 && near(l.lengthMm, barLengthMm, nearMm)).sort((a, b) => b.receiptDate.localeCompare(a.receiptDate) || b.receiptNo.localeCompare(a.receiptNo)) : [];
  const kinds: string[] = [];
  if (lt.length) kinds.push('New bar');
  if (st.some((s) => s.kind !== 'OFFCUT')) kinds.push('Old stock');
  if (st.some((s) => s.kind === 'OFFCUT')) kinds.push('Offcut');
  const locs = st.map((s) => (s.location ?? '').trim() || 'store – location not set');
  for (const l of lt) locs.push((l.location ?? '').trim() || 'RM yard (inward) – location not recorded');
  const from = [
    ...lt.slice(0, 3).map((l) => `${l.supplier?.trim() || 'supplier not recorded'} · ${l.receiptNo} ${dmy(l.receiptDate)}${l.heatNo ? ` · heat ${l.heatNo}` : ''} · ${l.nos} bar(s)`),
    ...(lt.length > 3 ? [`+${lt.length - 3} more receipt(s)`] : []),
    ...(st.length ? [`store stock ${st.reduce((a, s) => a + s.qty, 0)} pc(s)${st.some((s) => s.reservedIndentNo) ? ` (reserved ${[...new Set(st.map((s) => s.reservedIndentNo).filter(Boolean))].join(', ')})` : ''}`] : []),
  ];
  return {
    material: kinds.join(' + ') || (source ?? '–'),
    location: [...new Set(locs)].join(' · ') || '–',
    receivedFrom: from.join(' ; ') || '–',
  };
}

/** One line for the card header / PDF. */
export const materialLine = (m: MaterialInfo) => `Material: ${m.material} | Location: ${m.location} | Received from: ${m.receivedFrom}`;
