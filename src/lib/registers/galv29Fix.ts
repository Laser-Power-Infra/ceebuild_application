// Facts of the Assam 33-set galvanising correction (Satya 16-12-2026, Puja "ye thik kro") – tests/galv29Fix.test.ts.
export const GALV_29 = {
  order: 29,
  po: 'OZ26D08-001',
  wrongOrder: 9,
  solitare: [{ markNo: 'A1', pieces: 13 }, { markNo: 'A2', pieces: 13 }, { markNo: 'A3', pieces: 58 }, { markNo: 'A2 KIT', pieces: 13 }],
  unique: [{ markNo: 'L1', pieces: 8 }, { markNo: 'L1 KIT-1', pieces: 8 }, { markNo: 'L1 KIT-2', pieces: 50 }],
};

/** The OUT to move: Solitare, 15-12-2026, exactly A1 13, A2 13, A3 58 – anything else is left alone. */
export function isTheMisbookedOut(c: { worker: string | null; date: string; lines: { markNo: string; pieces: number }[] }): boolean {
  const key = c.lines.map((l) => `${l.markNo.trim().toUpperCase()}:${l.pieces}`).sort().join(',');
  return /SOLITARE/i.test(c.worker ?? '') && c.date === '2026-12-15' && key === 'A1:13,A2:13,A3:58';
}

/** Receipt without the galvaniser's challan no. yet: a name that says so (one per galvaniser and day). */
export const awaitedChallanNo = (vendorId: number, date: string) => `AWAITED-IN-${vendorId}-${date.replace(/-/g, '')}`;
