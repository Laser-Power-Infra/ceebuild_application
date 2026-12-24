import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { normRef } from '@/lib/finance/profit';
import { daysBetween } from '@/lib/accounts/dates';
import { BILL_MATCH_LABEL, galvBasisQty, galvDeductions, matchJobBill, type BillMatchStatus, type Deduction } from '@/lib/accounts/billMatch';
import { galvOverview } from '@/modules/registers/server/galvLots';
import { resolveVendorByName } from '@/modules/vendor/server/master';
import { reconSettings } from '@/modules/finance/server/reconcile';
import { tallyHref } from '@/modules/finance/server/tally';
import { accSettings, dec, Form, logCreate, sNum, sText, today, ymd } from './common';
import { partyIdForTally } from './partyMap';
import { AUTO_LEGACY_LABEL, billChallanRefs, billQtyKg, matchBillToMoves, processLine, rateIncreases, sentFor, sourcesOf, type BillRate, type Move } from '@/lib/accounts/jwLegacyMatch';
import { GI_ABOVE_LABEL, GI_PROCESS, parseGiBasis, pickGiContract, type GiLine } from '@/lib/accounts/giContract';
import { kantaForBill } from '@/lib/accounts/kantaLegacy';
import { JW_LIST, jwLinks, loadJwMoves, partyTest } from './jwLegacy';

// Bill matching beyond PO / GRN (WP5, Puja 01-12-2026 mail 7B §6 + mail E). Every Tally T06 job-work bill
// (party + bill no.) is matched to the app's movements:
//   galvaniser: OUT challans (lots) / IN links (black returned, galv received) / bill kg + amount; pick-up above
//   norm + allowance and shortages (lot closed = no return for recon_settings.jw_wait_days) are deducted;
//   job work: outside job-work challans OUT / IN (pieces back OK, kg) / bill.
// Result Matched / Difference (debit-note task) / No receipt. Only the accountant's action is stored.

export interface BillMatchRow {
  key: string;
  kind: 'GALV' | 'JOBWORK' | 'CONTRACTOR';
  party: string;
  billNo: string;
  date: string;
  challans: string[];
  matchedChallans: string[];
  billedKg: number | null;
  billedAmount: number | null;
  sentQty: number | null;
  receivedQty: number;
  basis: string;
  contractRate: number | null;
  expectedAmount: number | null;
  billRate: number | null;
  deductions: Deduction[];
  debitNote: number | null;
  status: BillMatchStatus;
  label: string;
  notes: string[];
  action: { action: string; amount: number | null; ref: string | null; remarks: string | null; by: string | null; at: string } | null;
  href: string;
  partyId: number | null;
  /** Site names on the bill's challan field ("ARGES") – not challan nos. */
  siteTags: string[];
  /** Where Sent / Received come from (App / Gate sheet / Server / Tally). */
  sentSource: string | null;
  receivedSource: string | null;
  /** Legacy match when the app has no receipt: LINKED (auto / fixed), UNCLEAR / NONE (Fix screen). */
  legacy: { state: 'LINKED' | 'UNCLEAR' | 'NONE' | 'NO_RECEIPT_OK'; why: string; by: string | null; fixHref: string } | null;
  /** GI master contract check of a galvaniser bill (0 % tolerance), null = vendor / Costing Master rate. */
  contractCheck: { tolPct: number; label: string; source: string } | null;
  /** Rate above the GI master contract – debit note candidate. */
  aboveContract: boolean;
}

export const jwFixHref = (key: string) => `/fix?list=${JW_LIST}&k=${encodeURIComponent(key)}&back=${encodeURIComponent('/accounts/bill-match')}`;

export async function billMatchView(filter: { status?: string | null; kind?: string | null; key?: string | null; above?: boolean } = {}) {
  const s = await accSettings();
  const tol = { qtyPct: sNum(s, 'JOB_BILL_QTY_TOL_PCT', 1) ?? 1, ratePct: sNum(s, 'JOB_BILL_RATE_TOL_PCT', 1) ?? 1 };
  const basis = (sText(s, 'GALV_BILL_BASIS', 'GALV') ?? 'GALV').toUpperCase();
  const lossPct = sNum(s, 'GALV_ZINC_LOSS_PCT', 0) ?? 0;
  const shortRate = sNum(s, 'GALV_SHORTAGE_RATE_PER_KG', null);
  const t = today();
  const [bills, galv, recon, outCh, actions] = await Promise.all([
    prisma.tlJobwork.findMany({ omit: { raw: true }, orderBy: [{ voucherDate: 'desc' }, { id: 'asc' }], take: 3000 }),
    galvOverview(true),
    reconSettings(),
    prisma.outsideChallan.findMany({ where: { kind: 'JOB_WORK' }, include: { lines: { include: { card: { select: { unitWtKg: true } } } } } }),
    prisma.accBillMatchAction.findMany({ orderBy: { id: 'desc' } }),
  ]);
  const lastAction = new Map<string, (typeof actions)[number]>();
  for (const a of actions) if (!lastAction.has(a.billKey)) lastAction.set(a.billKey, a);

  // Index the galvanising lots by OUT challan and by IN challan no.
  const lotByOut = new Map<string, (typeof galv.lots)[number][]>();
  const linksByIn = new Map<string, { lot: (typeof galv.lots)[number]; link: (typeof galv.lots)[number]['links'][number] }[]>();
  for (const l of galv.lots) {
    lotByOut.set(normRef(l.challanNo), [...(lotByOut.get(normRef(l.challanNo)) ?? []), l]);
    for (const k of l.links) linksByIn.set(normRef(k.inChallanNo), [...(linksByIn.get(normRef(k.inChallanNo)) ?? []), { lot: l, link: k }]);
  }
  const ocBy = new Map<string, (typeof outCh)[number]>();
  for (const c of outCh) {
    ocBy.set(normRef(c.challanNo), c);
    if (c.partyRef) ocBy.set(normRef(c.partyRef), c);
  }

  // Group T06 lines into bills. A line qty of up to JW_BILL_MIN_QTY_KG (1 = a lump-sum line) is "no qty in Tally bill".
  type Line = { process: string; kg: number | null; amount: number };
  const groups = new Map<string, { party: string; gstin: string | null; billNo: string; date: string; challans: Set<string>; narrations: Set<string>; texts: Set<string>; kg: number; amount: number; hasKg: boolean; process: string; firstId: bigint; lines: Line[] }>();
  const windowDays = sNum(s, 'JW_LEGACY_WINDOW_DAYS', 60) ?? 60;
  const riseTol = sNum(s, 'JW_RATE_RISE_TOL_PCT', 1) ?? 1;
  const minQtyKg = sNum(s, 'JW_BILL_MIN_QTY_KG', 1) ?? 1;
  const giTol = sNum(s, 'GI_CONTRACT_TOL_PCT', 0) ?? 0;
  for (const b of bills) {
    const billNo = b.supplierInvoiceNo ?? b.voucherNo ?? b.guid;
    const key = `${String(b.partyName ?? '').toUpperCase().trim()}|${normRef(billNo)}`;
    const g = groups.get(key) ?? { party: b.partyName ?? '–', gstin: b.partyGstin ?? null, billNo, date: ymd(b.voucherDate)!, challans: new Set<string>(), narrations: new Set<string>(), texts: new Set<string>(), kg: 0, amount: 0, hasKg: false, process: '', firstId: b.id, lines: [] };
    if (b.challanNo) g.challans.add(b.challanNo);
    if (b.narration) g.narrations.add(b.narration);
    for (const t of [b.process, b.itemName]) if (t) g.texts.add(t);
    const kg = billQtyKg(dec(b.qtyKg), minQtyKg);
    const amt = dec(b.amount) ?? 0;
    g.lines.push({ process: processLine(`${b.process ?? ''} ${b.itemName ?? ''}`), kg, amount: amt });
    g.amount += amt;
    g.process = g.process || String(b.process ?? b.itemName ?? '');
    groups.set(key, g);
  }
  // A bill has a qty only when every line with an amount has one (else amount ÷ kg would mix lump sums in).
  for (const g of groups.values()) {
    const priced = g.lines.filter((l) => l.amount !== 0);
    g.hasKg = priced.length > 0 && priced.every((l) => l.kg !== null);
    g.kg = g.hasKg ? priced.reduce((a, l) => a + (l.kg ?? 0), 0) : 0;
  }
  // GI master = galvaniser rate contract (vendor_rate_contracts, process GALVANISING), per party.
  const giRows = await prisma.vendorRateContract.findMany({ where: { process: GI_PROCESS } }).catch(() => []);
  const giBy = new Map<number, GiLine[]>();
  for (const c of giRows) {
    const b = parseGiBasis(c.basis);
    giBy.set(c.partyId, [...(giBy.get(c.partyId) ?? []), { item: c.item, spec: b.spec, zincPct: b.zincPct, rate: c.rate.toNumber(), effectiveFrom: ymd(c.effectiveFrom)!, validTo: c.validTo ? ymd(c.validTo) : null }]);
  }

  // Vendor of a Tally bill (Puja 06-12-2026: bills were not mapped with the master): the Tally party map (Accounts),
  // else the same GSTIN on the party master, else the name / alias match.
  const vendorCache = new Map<string, number | null>();
  const vendorId = async (name: string, gstin: string | null = null) => {
    if (!vendorCache.has(name)) vendorCache.set(name, (await partyIdForTally(name, gstin).catch(() => null)) ?? (await resolveVendorByName(prisma, name).catch(() => null)));
    return vendorCache.get(name) ?? null;
  };
  const vendors = new Map((await prisma.partyMaster.findMany({ select: { id: true, name: true, vendorTypes: true } })).map((p) => [p.id, p]));
  const isContractor = (pid: number | null) => !!pid && (vendors.get(pid)?.vendorTypes ?? []).some((t) => t === 'FAB_CONTRACTOR' || t === 'LOADING_CONTRACTOR');
  // Galvaniser labour from the Costing Master (GALV_RATE per galvaniser | class, Satya's GI master 01-12-2026) when the
  // galvaniser has no vendor rate contract.
  const galvRates = await prisma.costRate.findMany({ where: { kind: 'GALV_RATE' }, select: { subject: true, value: true, effectiveFrom: true }, orderBy: { effectiveFrom: 'desc' } }).catch(() => []);
  const galvRateOf = (partyId: number | null, partyName: string, process: string, date: string): { rate: number; subject: string } | null => {
    const names = [vendors.get(partyId ?? -1)?.name, partyName].filter(Boolean).map((n) => String(n).toUpperCase());
    const cls = /pipe|tube/i.test(process) ? 'PIPE' : /re.?gi|re.?galv/i.test(process) ? 'RE_GI' : /thin/i.test(process) ? 'THIN' : 'STRUCTURAL';
    const heads = [...new Set(galvRates.map((r) => r.subject.split('|')[0]).filter((h) => h !== 'DEFAULT'))];
    const head = heads.find((h) => names.some((n) => n.replace(/[^A-Z]/g, '').includes(h.replace(/[^A-Z]/g, ''))));
    if (!head) return null;
    const pick = (subject: string) => galvRates.find((r) => r.subject === subject && ymd(r.effectiveFrom)! <= date);
    const r = pick(`${head}|${cls}`) ?? pick(head);
    return r ? { rate: r.value.toNumber(), subject: r.subject } : null;
  };
  const contractorBills = await prisma.accContractorBill.findMany({ where: { deletedAt: null }, select: { id: true, partyId: true, billNo: true, billDate: true, amount: true, status: true } }).catch(() => []);
  // Speed 24-12-2026: all rate contracts read once (was one query per bill, ~85 ms each on Neon); same rule as rateContractOn.
  const allContracts = await prisma.vendorRateContract.findMany({ orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }] });
  const contractsBy = new Map<number, typeof allContracts>();
  for (const c of allContracts) contractsBy.set(c.partyId, [...(contractsBy.get(c.partyId) ?? []), c]);
  const rateOn = async (partyId: number | null, date: string) => {
    if (!partyId) return null;
    const live = (contractsBy.get(partyId) ?? []).filter((r) => ymd(r.effectiveFrom)! <= date && (!r.validTo || ymd(r.validTo)! >= date));
    return live.find((r) => !r.sectionKey)?.rate?.toNumber() ?? null;
  };

  const rows: BillMatchRow[] = [];
  for (const [key, g] of groups) {
    const { refs, siteTags } = billChallanRefs([...g.challans], [...g.narrations]);
    const extra = { siteTags, sentSource: null as string | null, receivedSource: null as string | null, legacy: null, contractCheck: null as BillMatchRow['contractCheck'], aboveContract: false };
    // Contractor bills (Maa Bhagabati production job work, Shree Krishna loading – Satya 03-12 / Puja's file 05-12) come
    // through Tally job-work charges: matched to the app's contractor bill (same party + bill no., else nearest date).
    const cpid = await vendorId(g.party, g.gstin);
    if (isContractor(cpid)) {
      const a0 = lastAction.get(key);
      const own = contractorBills.filter((c) => c.partyId === cpid);
      const app = own.find((c) => normRef(c.billNo) === normRef(g.billNo)) ?? own.filter((c) => Math.abs(daysBetween(ymd(c.billDate)!, g.date)) <= 31).sort((x, y) => Math.abs(daysBetween(ymd(x.billDate)!, g.date)) - Math.abs(daysBetween(ymd(y.billDate)!, g.date)))[0];
      const rate = await rateOn(cpid, g.date);
      const appAmt = app ? app.amount.toNumber() : null;
      const diff = appAmt === null ? null : Math.round((g.amount - appAmt) * 100) / 100;
      const status: BillMatchStatus = appAmt === null ? 'NO_RECEIPT' : Math.abs(diff!) <= Math.max(1, (Math.abs(appAmt) * tol.ratePct) / 100) ? 'MATCHED' : 'DIFFERENCE';
      const notes = [appAmt === null ? 'No contractor bill entered in the app for this bill (Accounts → Contractor bills)' : `App contractor bill ${app!.billNo} (${app!.status}) ₹${appAmt.toLocaleString('en-IN')}`];
      if (diff) notes.push(`Tally − app = ₹${diff.toLocaleString('en-IN')}`);
      if (rate === null) notes.push('No rate contract on the vendor master for the bill date');
      rows.push({ key, kind: 'CONTRACTOR', party: g.party, billNo: g.billNo, date: g.date, challans: refs, matchedChallans: app ? [app.billNo] : [], billedKg: g.hasKg ? Math.round(g.kg * 1000) / 1000 : null, billedAmount: Math.round(g.amount * 100) / 100, sentQty: null, receivedQty: 0, basis: 'app contractor bill', contractRate: rate, expectedAmount: appAmt, billRate: g.hasKg && g.kg ? Math.round((g.amount / g.kg) * 100) / 100 : null, deductions: [], debitNote: status === 'DIFFERENCE' && diff && diff > 0 ? diff : null, status, label: BILL_MATCH_LABEL[status], notes, partyId: cpid, ...extra, action: a0 ? { action: a0.action, amount: dec(a0.debitNoteAmount), ref: a0.debitNoteRef, remarks: a0.remarks, by: a0.createdByName, at: a0.createdAt.toISOString().slice(0, 10) } : null, href: tallyHref('tl_jobwork', g.firstId) });
      continue;
    }
    const outLots = refs.flatMap((c) => lotByOut.get(normRef(c)) ?? []);
    const inLinks = refs.flatMap((c) => linksByIn.get(normRef(c)) ?? []);
    const isGalv = /galv/i.test(g.process) || outLots.length > 0 || inLinks.length > 0;
    const a = lastAction.get(key);
    const action = a ? { action: a.action, amount: dec(a.debitNoteAmount), ref: a.debitNoteRef, remarks: a.remarks, by: a.createdByName, at: a.createdAt.toISOString().slice(0, 10) } : null;
    const base = { key, party: g.party, billNo: g.billNo, date: g.date, challans: refs, billedKg: g.hasKg ? Math.round(g.kg * 1000) / 1000 : null, billedAmount: Math.round(g.amount * 100) / 100, action, href: tallyHref('tl_jobwork', g.firstId) };
    if (isGalv) {
      // Lots behind the bill: OUT challans directly, else the lots of the IN challans (only those links).
      const lots = new Map<number, (typeof galv.lots)[number]>();
      outLots.forEach((l) => lots.set(l.id, l));
      inLinks.forEach((x) => lots.set(x.lot.id, x.lot));
      let blackSent = 0;
      let blackRet = 0;
      let galvRec = 0;
      for (const l of lots.values()) blackSent += l.figures.blackSentKg;
      if (outLots.length) for (const l of lots.values()) {
        blackRet += l.figures.blackReturnedKg;
        galvRec += l.figures.galvReceivedKg;
      }
      else for (const x of inLinks) {
        blackRet += x.link.blackKg;
        galvRec += x.link.galvKg ?? 0;
      }
      const pcts = [...lots.values()].map((l) => l.figures.contractZincPct).filter((p): p is number => p !== null);
      const lastIn = [...lots.values()].flatMap((l) => l.links.map((k) => k.inDate)).sort().pop() ?? null;
      const closed = outLots.length > 0 && [...lots.values()].every((l) => l.figures.status !== 'AT_GALVANISER') && !!lastIn && daysBetween(lastIn, t) > recon.jwWaitDays;
      const pid = [...lots.values()][0]?.partyId ?? (await vendorId(g.party, g.gstin));
      // GI master contract first (0 % tolerance), else the vendor rate contract, else the Costing Master GALV_RATE.
      const gi = pid ? pickGiContract(giBy.get(pid) ?? [], g.date, [...g.texts, ...g.narrations].join(' ')) : null;
      const contract = gi ? null : await rateOn(pid, g.date);
      const cm = !gi && contract === null ? galvRateOf(pid, g.party, g.process, g.date) : null;
      const rate = gi?.rate ?? contract ?? cm?.rate ?? null;
      const check = gi ? { tolPct: giTol, label: GI_ABOVE_LABEL, source: 'GI master' } : null;
      const ded = galvDeductions({ blackSentKg: outLots.length ? blackSent : blackRet, blackReturnedKg: blackRet, galvReceivedKg: galvRec, normPct: pcts.length ? Math.max(...pcts) : null, lossPct, lotsClosed: closed }, rate, shortRate);
      const recv = galvBasisQty(basis, { blackReturnedKg: blackRet, galvReceivedKg: galvRec });
      const m = matchJobBill({ receivedQty: Math.round(recv * 1000) / 1000, sentQty: outLots.length ? blackSent : null, billedQty: base.billedKg, billedAmount: base.billedAmount, contractRate: rate, deductions: ded, tol, contract: check });
      if (gi) m.notes.push(gi.why);
      if (!pcts.length && lots.size) m.notes.push('Contract zinc % not set on the lot / Costing Master – pick-up not checked');
      if (cm) m.notes.push(`Rate from Costing Master GALV_RATE ${cm.subject} (no vendor rate contract)`);
      if (rate === null) m.notes.push(pid ? 'No rate: no vendor rate contract and no Costing Master GALV_RATE for this galvaniser' : 'Galvaniser not found in the vendor master – link the Tally name on Accounts → Party names');
      if (!lots.size) m.notes.push(refs.length ? `Challan(s) ${refs.join(', ')} not found among galvanising challans` : siteTags.length ? `No challan no. on the Tally bill (site ${siteTags.join(', ')})` : 'No challan no. on the Tally bill');
      rows.push({ ...base, ...extra, contractCheck: check, aboveContract: m.deductions.some((d) => d.code === 'RATE' && d.label === GI_ABOVE_LABEL), partyId: pid, sentSource: outLots.length ? 'App' : null, receivedSource: lots.size ? 'App' : null, kind: 'GALV', matchedChallans: [...lots.values()].map((l) => l.challanNo), sentQty: outLots.length ? Math.round(blackSent * 1000) / 1000 : null, receivedQty: Math.round(recv * 1000) / 1000, basis: basis === 'BLACK' ? 'black kg returned' : 'galvanised kg received', contractRate: rate, expectedAmount: m.expectedAmount, billRate: m.billRate, deductions: m.deductions, debitNote: m.debitNote, status: m.status, label: BILL_MATCH_LABEL[m.status], notes: m.notes });
    } else {
      const chs = [...new Set(refs.map((c) => ocBy.get(normRef(c))).filter((c): c is (typeof outCh)[number] => !!c))];
      const cardIds = new Set(chs.flatMap((c) => c.lines.map((l) => l.cardId).filter((x): x is number => !!x)));
      const related = outCh.filter((c) => c.lines.some((l) => l.cardId && cardIds.has(l.cardId)));
      let sentKg = 0;
      let backKg = 0;
      let rejected = 0;
      for (const c of related)
        for (const l of c.lines) {
          if (!l.cardId || !cardIds.has(l.cardId)) continue;
          const unit = dec(l.card?.unitWtKg) ?? 0;
          const kg = dec(l.weightKg) ?? l.qty * unit;
          if (c.direction === 'OUT') sentKg += kg;
          else {
            const okQty = l.qty - l.qtyRejected;
            backKg += l.qty ? (kg * okQty) / l.qty : 0;
            rejected += l.qtyRejected;
          }
        }
      const pid = chs[0]?.partyId ?? (await vendorId(g.party, g.gstin));
      const rate = await rateOn(pid, g.date);
      const ded: Deduction[] = rejected ? [{ code: 'REJECTED', label: 'Pieces failed the check on return', kg: null, amount: null, note: `${rejected} pc(s) rejected – not payable` }] : [];
      const m = matchJobBill({ receivedQty: Math.round(backKg * 1000) / 1000, sentQty: Math.round(sentKg * 1000) / 1000, billedQty: base.billedKg, billedAmount: base.billedAmount, contractRate: rate, deductions: ded, tol });
      if (!chs.length) m.notes.push(refs.length ? `Challan(s) ${refs.join(', ')} not found among job-work challans` : siteTags.length ? `No challan no. on the Tally bill (site ${siteTags.join(', ')})` : 'No challan no. on the Tally bill');
      if (!pid) m.notes.push('Job worker not found in the vendor master – link the Tally name on Accounts → Party names');
      rows.push({ ...base, ...extra, partyId: pid, sentSource: chs.length ? 'App' : null, receivedSource: backKg > 0 ? 'App' : null, kind: 'JOBWORK', matchedChallans: related.map((c) => c.challanNo), sentQty: Math.round(sentKg * 1000) / 1000, receivedQty: Math.round(backKg * 1000) / 1000, basis: 'kg returned OK', contractRate: rate, expectedAmount: m.expectedAmount, billRate: m.billRate, deductions: m.deductions, debitNote: m.debitNote, status: m.status, label: BILL_MATCH_LABEL[m.status], notes: m.notes });
    }
  }
  // ---- legacy data (Puja 06-12-2026): bills with no app receipt get Sent / Received from the gate sheet / server /
  // Tally records – linked ones (auto "Auto - legacy match" or from the Fix screen) count, unclear ones go to Fix.
  const [mv, links] = await Promise.all([loadJwMoves(), jwLinks()]);
  const used = new Set<string>();
  for (const l of links.values()) l.ids.forEach((i) => used.add(i));
  for (const r of rows) {
    if (r.kind === 'CONTRACTOR' || r.receivedQty > 0) continue;
    const ptest = partyTest(r.partyId, r.party);
    const link = links.get(r.key);
    if (link?.noReceipt) {
      r.legacy = { state: 'NO_RECEIPT_OK', why: `No receipt confirmed${link.label ? ` – ${link.label}` : ''}`, by: `${link.by} ${link.at}`, fixHref: jwFixHref(r.key) };
      continue;
    }
    // The galvaniser's own bill no. is on the kanta list (Puja 16-12-2026): the weighbridge weight is the receipt. A
    // link chosen on the Fix screen still wins.
    const kanta = link ? null : kantaForBill(r.billNo, mv.moves, ptest);
    const linked = kanta ? [kanta] : (link?.ids ?? []).map((i) => mv.byId.get(i)).filter((m): m is Move => !!m);
    if (linked.length) {
      const recv = Math.round(linked.reduce((a, m) => a + m.kg, 0) * 1000) / 1000;
      const sent = sentFor(linked, mv.moves, { windowDays, partyOk: ptest, receivedBlackKg: recv });
      const sentKg = sent.length ? Math.round(sent.reduce((a, m) => a + m.kg, 0) * 1000) / 1000 : null;
      // No qty in the Tally bill: the kg of the paper bill (kanta list) is compared, so a short weight shows.
      const paperKg = r.billedKg === null ? (kanta?.docKg ?? null) : null;
      const m = matchJobBill({ receivedQty: recv, sentQty: r.kind === 'GALV' ? null : sentKg, kanta: !!kanta, billedQty: r.billedKg ?? paperKg, billedAmount: r.billedAmount, contractRate: r.contractRate, deductions: [], tol, contract: r.contractCheck });
      r.aboveContract = m.deductions.some((d) => d.code === 'RATE' && d.label === GI_ABOVE_LABEL);
      Object.assign(r, { receivedQty: recv, sentQty: sentKg, receivedSource: sourcesOf(linked), sentSource: sent.length ? sourcesOf(sent) : null, expectedAmount: m.expectedAmount, billRate: m.billRate, deductions: m.deductions, debitNote: m.debitNote, status: m.status, label: BILL_MATCH_LABEL[m.status], basis: 'legacy receipt weight (as recorded)' });
      r.matchedChallans = linked.map((x) => x.challanNo ?? x.id);
      r.notes = [...m.notes, ...r.notes.filter((n) => !/not found among|No challan no\./.test(n)), `Receipts: ${linked.map((x) => `${x.challanNo ?? '–'} ${x.date} ${x.kg} kg (${sourcesOf([x])})`).join('; ')}`];
      if (paperKg) r.notes.push(`Billed ${paperKg} kg as per the bill copy (no qty in Tally bill)`);
      if (sent.length) r.notes.push(`Sent = out challans of the party in the window (${sent.length}), not challan-linked`);
      r.legacy = { state: 'LINKED', why: link?.label ?? 'Kanta slip of this bill no.', by: link ? `${link.by} ${link.at}` : 'Kanta slip', fixHref: jwFixHref(r.key) };
      continue;
    }
    const res = matchBillToMoves({ partyId: r.partyId, party: r.party, date: r.date, kg: r.billedKg ?? 0, kind: r.kind === 'GALV' ? 'GALV' : 'JOBWORK' }, mv.moves, { windowDays, tolPct: tol.qtyPct, used, partyOk: ptest });
    r.legacy = { state: res.state === 'AUTO' ? 'UNCLEAR' : res.state, why: res.state === 'AUTO' ? `One fit found – ${res.why} (re-run the legacy match to link it)` : res.why, by: null, fixHref: jwFixHref(r.key) };
  }

  // ---- rate increases between bill dates: per party + process line (galvanising, straightening …), bill Rs / kg of
  // that line only; a line without a qty is "no qty in Tally bill", never compared (Puja 06-12-2026).
  const billRates: BillRate[] = [];
  for (const g of groups.values()) {
    const byLine = new Map<string, { kg: number; amount: number; noQty: boolean }>();
    for (const l of g.lines) {
      if (l.amount <= 0) continue;
      const x = byLine.get(l.process) ?? { kg: 0, amount: 0, noQty: false };
      x.amount += l.amount;
      if (l.kg === null) x.noQty = true;
      else x.kg += l.kg;
      byLine.set(l.process, x);
    }
    for (const [process, x] of byLine) billRates.push({ party: g.party, process, date: g.date, rate: x.noQty || !(x.kg > 0) ? null : Math.round((x.amount / x.kg) * 100) / 100, billNo: g.billNo });
  }
  const rateUp = rateIncreases(billRates, riseTol);

  const order: Record<BillMatchStatus, number> = { DIFFERENCE: 0, NO_RECEIPT: 1, MATCHED: 2 };
  rows.sort((a, b) => Number(!!a.action) - Number(!!b.action) || order[a.status] - order[b.status] || b.date.localeCompare(a.date));
  const counts = { MATCHED: 0, DIFFERENCE: 0, NO_RECEIPT: 0, open: 0 };
  for (const r of rows) {
    counts[r.status]++;
    if (r.status !== 'MATCHED' && !r.action) counts.open++;
  }
  return {
    loaded: bills.length > 0,
    basis,
    basisPending: !!s.GALV_BILL_BASIS?.pending,
    tol,
    counts,
    rateUp,
    riseTol,
    windowDays,
    notLoaded: [...mv.notLoaded, ...(giRows.length ? [] : ['GI master rate contract'])],
    giTol,
    aboveContract: rows.filter((r) => r.aboveContract).length,
    legacyCounts: { linked: rows.filter((r) => r.legacy?.state === 'LINKED').length, toFix: rows.filter((r) => r.legacy && (r.legacy.state === 'UNCLEAR' || r.legacy.state === 'NONE')).length },
    rows: rows.filter((r) => (!filter.key || r.key === filter.key) && (!filter.above || r.aboveContract) && (!filter.status || r.status === filter.status) && (!filter.kind || r.kind === filter.kind)),
  };
}

/** Accountant's action on a bill: debit note raised (task), accepted, or explained. Logged, never deleted. */
export async function saveBillMatchAction(f: Form, user: AuthUser) {
  const action = f.oneOf('action', ['DEBIT_NOTE', 'ACCEPTED', 'EXPLAINED'] as const);
  const data = {
    billKey: f.req('key', 'Bill', 300),
    kind: f.oneOf('kind', ['GALV', 'JOBWORK'] as const),
    statusAtAction: f.oneOf('status', ['MATCHED', 'DIFFERENCE', 'NO_RECEIPT'] as const),
    action,
    debitNoteAmount: f.num('amount', 'Debit note amount'),
    debitNoteRef: f.str('ref', 80),
    remarks: f.str('remarks', 500),
    closedAt: action === 'DEBIT_NOTE' && !f.str('ref') ? null : new Date(),
    createdByName: user.name,
  };
  if (action === 'DEBIT_NOTE' && (data.debitNoteAmount === null || data.debitNoteAmount <= 0)) throw new UserError('Give the debit note amount.');
  if (action !== 'DEBIT_NOTE' && !data.remarks) throw new UserError('A remark is required.');
  const r = await prisma.accBillMatchAction.create({ data });
  await logCreate('acc_bill_match_actions', r.id, data, user);
}

/**
 * Re-run of the legacy match over every bill (Puja 06-12-2026): a bill with no app receipt and exactly one fitting set
 * of receipts (party, bill date − window, weight within tolerance) is linked and recorded "Auto - legacy match";
 * the rest stay for the Fix screen (Accounts). Returns the counts before / after.
 */
export async function runJwLegacyMatch(user: AuthUser): Promise<string> {
  const before = await billMatchView();
  const [mv, links] = await Promise.all([loadJwMoves(), jwLinks()]);
  const used = new Set<string>();
  for (const l of links.values()) l.ids.forEach((i) => used.add(i));
  const { saveFix } = await import('@/modules/fix/server/records');
  let linked = 0;
  // Oldest bills first, so each receipt goes to the first bill it fits.
  for (const r of [...before.rows].sort((a, b) => a.date.localeCompare(b.date))) {
    if (r.kind === 'CONTRACTOR' || r.receivedQty > 0 || links.has(r.key) || !r.billedKg) continue;
    const res = matchBillToMoves({ partyId: r.partyId, party: r.party, date: r.date, kg: r.billedKg, kind: r.kind === 'GALV' ? 'GALV' : 'JOBWORK' }, mv.moves, { windowDays: before.windowDays, tolPct: before.tol.qtyPct, used, partyOk: partyTest(r.partyId, r.party) });
    if (res.state !== 'AUTO') continue;
    res.set.moves.forEach((m) => used.add(m.id));
    await saveFix({ listKey: JW_LIST, rowKey: r.key, action: 'LINK', ruleOk: true, targetRef: res.set.moves.map((m) => m.id).join('+'), targetLabel: `${AUTO_LEGACY_LABEL}: ${res.why}`.slice(0, 300), owner: 'Accounts' }, { ...user, name: `${AUTO_LEGACY_LABEL} (${user.name})` });
    linked++;
  }
  const after = await billMatchView();
  const c = (v: typeof before) => `Matched ${v.counts.MATCHED} / Difference ${v.counts.DIFFERENCE} / No receipt ${v.counts.NO_RECEIPT}`;
  return `${before.rows.length} bills re-run: ${linked} auto-linked from legacy records. Before: ${c(before)}. Now: ${c(after)}; ${after.legacyCounts.toFix} to fix.`;
}
