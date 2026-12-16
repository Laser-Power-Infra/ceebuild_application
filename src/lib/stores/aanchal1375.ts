// Aanchal invoice AIL/P/26-27/1375 and Satya's answers on the old cut pieces, both 16-12-2026: entered by the app once for
// Puja ("whatsapp pr jo attachments dia h wo app m satya k behalf pr push krdo"). Figures from the invoice, the two kanta
// slips, his entry on the RM inward screen and STOCK_VERIFICATION.xlsx. Pure part – tests/aanchal1375.test.ts.

export const A1375 = {
  vendor: 'Aanchal Ispat Limited',
  invoiceNo: 'AIL/P/26-27/1375',
  date: '2026-12-16',
  vehicleNo: 'WB19H2224',
  ewayBill: '821783114690',
  invoiceFile: 'rm-receipts/55f9eaa9540210d0_mxq9ll6b_CEEBUILD_COMAPNY__1375.pdf',
  moveKey: 'mv:a8165d106c104a7ab684c287',
  slip: { no: '017098', loadedKg: 14490, emptyKg: 7420, netKg: 7070, loadedAt: '2026-12-16T09:12', emptyAt: '2026-12-16T15:34' },
  indentNo: 'IND-2-4',
  sectionKey: /^(L|ISA)?50X50X6$/,
  /** Measured by Satya; he typed the kg in MT (0.12 …). `ordered` = the indent line each belongs to. */
  rows: [
    { ordered: 4480, measured: 4500, nos: 6, kg: 120 },
    { ordered: 4600, measured: 4615, nos: 104, kg: 2100 },
    { ordered: 4700, measured: 4710, nos: 23, kg: 470 },
    { ordered: 5220, measured: 5240, nos: 133, kg: 3050 },
  ],
  /** On the invoice, measured length not known yet: never entered from the invoice length (5820 is below the ordered 5830). */
  waiting: { ordered: 5830, invoiceMm: 5820, nos: 53, kg: 1350 },
} as const;

export interface LineLite { lineId: number; indentNo: string; sectionKey: string; barLengthMm: number; orderedBars: number; receivedBars: number }
/** The four measured rows on their indent lines; any doubt stops the whole entry. */
export function rows1375(lines: LineLite[]): { lineId: number; measuredLengthMm: number; nos: number; wtKg: number }[] {
  return A1375.rows.map((r) => {
    const l = lines.filter((x) => x.indentNo === A1375.indentNo && A1375.sectionKey.test(x.sectionKey.toUpperCase()) && x.barLengthMm === r.ordered);
    if (l.length !== 1) throw new Error(`${A1375.indentNo} line ${r.ordered} mm found ${l.length} times`);
    const left = l[0].orderedBars - l[0].receivedBars;
    if (left < r.nos) throw new Error(`line ${r.ordered} mm has only ${left} bar(s) open, ${r.nos} received`);
    return { lineId: l[0].lineId, measuredLengthMm: r.measured, nos: r.nos, wtKg: r.kg };
  });
}

export type YardState = 'GI_HOLES' | 'BLACK_PLAIN' | 'NOT_FOUND';
export interface YardAnswer { family: 'C75X40' | 'F75X6' | 'A75X75X6'; lengthMm: number; pcs: number; state: YardState }
const y = (family: YardAnswer['family'], state: YardState, list: [number, number][]): YardAnswer[] => list.map(([lengthMm, pcs]) => ({ family, state, lengthMm, pcs }));
/** His sheet, less what needs a question first: flat 75x6 1870 mm, angle 75x75x6 2000 mm (1 of 4 answered), flats 50x8. */
export const YARD_1612: YardAnswer[] = [
  ...y('C75X40', 'GI_HOLES', [[1490, 130], [1510, 40], [1530, 1], [1640, 2], [2200, 63], [2350, 97], [2400, 1], [2430, 20], [2700, 6], [2800, 20], [3000, 8], [3050, 2], [390, 2], [430, 115], [460, 1], [480, 73], [500, 3], [580, 6], [1020, 2], [1170, 1], [220, 1], [250, 8], [265, 108], [270, 7], [330, 19]]),
  ...y('F75X6', 'GI_HOLES', [[1350, 100]]),
  ...y('F75X6', 'BLACK_PLAIN', [[2920, 14]]),
  ...y('F75X6', 'NOT_FOUND', [[2800, 1], [2680, 1], [2370, 3]]),
  ...y('A75X75X6', 'BLACK_PLAIN', [[1400, 407]]),
];

const FAMILY: Record<YardAnswer['family'], RegExp> = { C75X40: /^(ISMC|C|FT)?75X40$/, F75X6: /^(FLAT|FLATPLATE|PLATE|FL)?75X6$/, A75X75X6: /^(ANGLE|ISA|L)?75X75X6$/ };
export const inFamily = (f: YardAnswer['family'], ...names: (string | null | undefined)[]) => names.some((n) => FAMILY[f].test(String(n ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')));

export interface StockLite { id: number; sectionKey: string; label: string | null; lengthMm: number; pcs: number }
/** Stock rows an answer is about – only when their pieces add up to the pieces he was asked about. */
export function rowsFor(a: YardAnswer, rows: StockLite[]): { rows: StockLite[]; why: string | null } {
  const own = rows.filter((r) => r.lengthMm === a.lengthMm && inFamily(a.family, r.sectionKey, r.label));
  const n = own.reduce((t, r) => t + r.pcs, 0);
  return n === a.pcs ? { rows: own, why: null } : { rows: [], why: `${a.lengthMm} mm: stock ${n} pcs, asked ${a.pcs}` };
}
export const GI_NOTE = '[GALVANISED] with holes – not for any other part (Satya, yard check 16-12-2026)';
