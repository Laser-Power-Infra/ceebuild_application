// Contractor bill statement lines -> orders (Puja 19-12-2026, "har item ka order ke saath mapping"). Pure, rules only:
//  1. candidates = orders whose BOM (bom_pieces) or planning register has the same mark, same size and the length within
//     BOM_CHECK LEN_TOL_MM; cancelled / superseded orders never count;
//  2. one candidate = AUTO ("mark + size + length, one order");
//  3. several = the ones with cutting of that section + length (production entry / register job date) within
//     CONTRACTOR_BILL_CUT_DAYS before the line date; exactly one = AUTO ("cut on <date>"), else FIX with all candidates;
//  4. none = NOT_IN_BOM (e.g. outsourced earth rods – checked by hand, never guessed).

export interface CbLine { lineNo: number; date: string | null; mark: string; size: string | null; lengthMm: number | null; nos?: number | null }
export interface CbCandidate {
  orderId: number;
  label: string;
  mark: string;
  sectionKey: string | null;
  lengthMm: number | null;
  /** Dates (YYYY-MM-DD) this order cut the same section + length. */
  cutDates: string[];
}
export type CbState = 'AUTO' | 'FIX' | 'NOT_IN_BOM';
/** A GI-out of a mark on an order (app galvanising OUT challan line, or legacy GAL OUT movement of a planning line). */
export interface CbGiOut { orderId: number; label: string; mark: string; date: string; pcs: number | null; source: string }
export interface CbResult { state: CbState; orderId: number | null; rule: string; candidates: { orderId: number; label: string; cut: string | null }[] }

/** "8 ABCL-1" / "8abcl 1" -> "8ABCL-1"; "G-1 KIT-3" -> "G-1KIT-3". */
export const markKey = (m: string) =>
  m.toUpperCase().replace(/\s+/g, '').replace(/_/g, '-').replace(/–/g, '-').replace(/\.+$/, '').replace(/(^|[^0-9])0+(?=[0-9])/g, '$1');

/** Numbers of a size / section key: "100X50" -> [100, 50]; "ISMC100X50" -> [100, 50]; "Ø20MM" -> [20]. */
export const sizeNums = (s: string | null) => (s ? (s.toUpperCase().match(/\d+(?:\.\d+)?/g) ?? []).map(Number) : []);

/** Statement size fits the section key when its numbers are the key's leading numbers (thickness may be missing). */
export function sizeFits(size: string | null, sectionKey: string | null): boolean {
  const a = sizeNums(size);
  const b = sizeNums(sectionKey);
  if (!a.length || !b.length) return true; // nothing to compare – the mark decides
  if (a.length > b.length) return a.slice(0, b.length).every((n, i) => n === b[i]);
  return a.every((n, i) => n === b[i]);
}

const days = (a: string, b: string) => (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

export function mapLine(line: CbLine, all: CbCandidate[], opt: { lenTolMm: number; cutDays: number; giDays?: number; laterDays?: number }, giOut: CbGiOut[] = [], later: CbGiOut[] = []): CbResult {
  const mk = markKey(line.mark);
  // 0. The statement is a GI-out statement: the same mark sent to GI on our records within giDays of the line date.
  if (line.date && giOut.length) {
    const near = giOut.filter((g) => markKey(g.mark) === mk && Math.abs(days(line.date!, g.date)) <= (opt.giDays ?? 3));
    const ords = [...new Map(near.map((g) => [g.orderId, g])).values()];
    const pick = ords.length === 1 ? ords[0] : (() => {
      const samePcs = ords.filter((g) => near.some((n) => n.orderId === g.orderId && n.pcs != null && line.nos != null && n.pcs === line.nos));
      return samePcs.length === 1 ? samePcs[0] : null;
    })();
    if (pick) {
      const g = near.filter((n) => n.orderId === pick.orderId).sort((a, b) => Math.abs(days(line.date!, a.date)) - Math.abs(days(line.date!, b.date)))[0];
      return { state: 'AUTO', orderId: pick.orderId, rule: `Auto – mark sent to GI on ${g.date}${g.pcs != null ? ` (${g.pcs} pcs)` : ''} on this order (${g.source})`, candidates: ords.map((o) => ({ orderId: o.orderId, label: o.label, cut: null })) };
    }
  }
  // 0b. No GI-out on our records: a later stage of the mark (GI in, segregation, sale) on exactly one order.
  if (line.date && later.length) {
    const near = later.filter((g) => markKey(g.mark) === mk && days(g.date, line.date!) >= 0 && days(g.date, line.date!) <= (opt.laterDays ?? 60));
    const ords = [...new Map(near.map((g) => [g.orderId, g])).values()];
    if (ords.length === 1) {
      const g = near.sort((a, b) => a.date.localeCompare(b.date))[0];
      return { state: 'AUTO', orderId: g.orderId, rule: `Auto – mark ${g.source} on ${g.date} on this order only`, candidates: [{ orderId: g.orderId, label: g.label, cut: null }] };
    }
  }
  const byMark = all.filter((c) => markKey(c.mark) === mk && sizeFits(line.size, c.sectionKey));
  const lenOk = (c: CbCandidate) => line.lengthMm == null || c.lengthMm == null || Math.abs(c.lengthMm - line.lengthMm) <= opt.lenTolMm;
  const fit = byMark.filter(lenOk);
  // One row per order (a mark can sit on the BOM and on the register of the same order).
  const orders = new Map<number, CbCandidate>();
  for (const c of fit) {
    const o = orders.get(c.orderId);
    orders.set(c.orderId, o ? { ...o, cutDates: [...o.cutDates, ...c.cutDates] } : { ...c, cutDates: [...c.cutDates] });
  }
  const lastCut = (c: CbCandidate) => {
    if (!line.date) return null;
    const ok = c.cutDates.filter((d) => days(line.date!, d) >= 0 && days(line.date!, d) <= opt.cutDays).sort();
    return ok.length ? ok[ok.length - 1] : null;
  };
  const cands = [...orders.values()].map((c) => ({ orderId: c.orderId, label: c.label, cut: lastCut(c) }));
  if (!cands.length && byMark.length) {
    // Same mark + size, length differs from the BOM: never linked by itself – Fix with those orders.
    const seen = new Map<number, CbCandidate>();
    for (const c of byMark) if (!seen.has(c.orderId)) seen.set(c.orderId, c);
    return {
      state: 'FIX',
      orderId: null,
      rule: `Fix – mark ${line.mark} (${line.size ?? 'no size'}) is in ${seen.size} order(s) but the BOM length differs (${[...new Set(byMark.map((c) => c.lengthMm))].join(' / ')} mm vs ${line.lengthMm} mm)`,
      candidates: [...seen.values()].map((c) => ({ orderId: c.orderId, label: c.label, cut: null })),
    };
  }
  if (!cands.length) {
    const why = `mark ${line.mark} (${line.size ?? 'no size'}) is in no BOM / register`;
    return { state: 'NOT_IN_BOM', orderId: null, rule: `Not in BOM – ${why}`, candidates: [] };
  }
  if (cands.length === 1) return { state: 'AUTO', orderId: cands[0].orderId, rule: 'Auto – mark + size + length, one order', candidates: cands };
  const cut = cands.filter((c) => c.cut);
  if (cut.length === 1) return { state: 'AUTO', orderId: cut[0].orderId, rule: `Auto – only order that cut it (${cut[0].cut}, within ${opt.cutDays} days)`, candidates: cands };
  return {
    state: 'FIX',
    orderId: null,
    rule: cut.length ? `Fix – ${cut.length} orders cut this mark within ${opt.cutDays} days` : `Fix – ${cands.length} orders have this mark, none cut it within ${opt.cutDays} days`,
    candidates: cands,
  };
}
