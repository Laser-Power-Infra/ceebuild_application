// Mail -> order -> BOM / drawing sync (Puja 11-12-2026, rule 232: "Mail -> order -> BOM/drawing sync is not working").
// Pure rules shared by the server (src/modules/orderMails/server/sync.ts, files.ts, bomRevision.ts), the n8n endpoints and
// the tests (tests/orderMailSync.test.ts). No DB, no AI.
//
//  1. scoreThread   – which order a mail thread belongs to: PO no. / alias, MC no., docket no. (strong ids), thread
//                     already on an order, project / utility / place / item words, client domain (weak). One clear order
//                     with a strong id = auto-link; anything else above the minimum = "Mails to confirm".
//  2. classifyMailFile – PO / MC / approved drawing / drawing / GTP / BOM / other by file name + mail subject / text.
//                     null = the rules cannot decide (AI may be asked, cached per file hash).
//  3. compareBomToDrawing / revisedRows / revisionDelta – a newer approved drawing vs the ✓ Correct BOM.
//  4. mailJobAlert / ordersPerRun – "Mail job not run for N h"; orders per order-mail-check run.

import { poNoKey } from './poNumber';
import { CEEBUILD_DOMAIN, NOT_ORDER_SUBJECT, domainOf, isClientDomain, poPhrases, projectPhrase, words } from './mailThreads';
import { orderFileKind } from './mailCheck';

// ------------------------------------------------------------------ 1. thread -> order

/** Utilities / discoms: a word of the order's end client / project / docket utility that names the utility. */
export const UTILITY_WORDS = new Set(
  'SBPDCL NBPDCL APDCL UPCL WBSEDCL KESCO PVVNL MVVNL DVVNL PUVVNL JBVNL TPDDL CESC BSPHCL UPPCL MPPKVVCL MSEDCL TSSPDCL APSPDCL OPTCL CSPDCL HPSEB JKPDD MESCOM BESCOM GESCOM HESCOM CESCOM DHBVN UHBVN PSPCL AVVNL JVVNL JDVVNL NBPDCL MEPDCL TSECL'.split(' '),
);

/** Words that say nothing about which order a mail is for (mail wording, our names, structure words, address words). */
const NOT_PLACE = new Set(
  (
    'PURCHASE ORDER ORDERS MANUFACTURING CLEARANCE SUPPLY SUPPLIES COMPANY PRIVATE LIMITED CEEBUILD LASER POWER INFRA ' +
    'FENCING FENCE STRUCTURE STRUCTURES GALVANISED GALVANIZED FABRICATED FABRICATION MATERIAL MATERIALS DRAWING DRAWINGS ' +
    'APPROVED APPROVAL REVISED REVISION AMENDMENT DISPATCH DESPATCH INSPECTION INVOICE PAYMENT ADVANCE REGARDING SUBJECT ' +
    'PROJECT PROJECTS SCHEME PACKAGE RDSS UNDER WITH FROM THIS THAT YOUR WITHIN AGAINST TOWARDS ' +
    'ROAD NEAR DISTRICT VILLAGE POST OFFICE BLOCK TOWN CITY STATE INDIA PLOT BUILDING FLOOR STREET LANE AREA SECTOR ' +
    'STORE STORES SITE WORKS WORK DIVISION CIRCLE ZONE SUBSTATION SUB STATION ELECTRICITY ELECTRIC DISTRIBUTION ' +
    'NIGAM VIDYUT VITRAN SUPPLY BOARD CORPORATION LTD PVT POLE POLES LINE LINES FEEDER FEEDERS TRANSFORMER ' +
    'PRADESH UTTAR MADHYA ANDHRA ARUNACHAL HIMACHAL WEST BENGAL ASSAM BIHAR JHARKHAND ODISHA ORISSA GUJARAT ' +
    'MAHARASHTRA RAJASTHAN KARNATAKA KERALA TAMIL NADU TELANGANA PUNJAB HARYANA UTTARAKHAND CHHATTISGARH TRIPURA ' +
    'MEGHALAYA MANIPUR MIZORAM NAGALAND SIKKIM GOA DELHI'
  ).split(' '),
);

/** Item words of a PO line that do not tell orders apart. */
const NOT_ITEM = new Set(
  'SUPPLY SUPPLIES STRUCTURE STRUCTURES GALVANISED GALVANIZED FABRICATED FABRICATION MATERIAL MATERIALS STEEL ITEMS ITEM SETS COMPLETE AS PER DRAWING APPROVED WITH ACCESSORIES INCLUDING TYPE SIZE NUTS BOLTS WASHERS HARDWARE TOTAL'.split(
    ' ',
  ),
);

const tokens = (s: string | null | undefined) => words(s).trim().split(' ').filter(Boolean);
/** Subject without Re: / Fwd: prefixes, as words (for "same subject already on an order"). */
export const subjectKey = (s: string | null | undefined) => words(String(s ?? '').replace(/^\s*((re|fw|fwd|aw)\s*:\s*)+/i, '')).trim();

export interface MatchOrder {
  orderId: number;
  poNumber: string;
  /** Other refs of the order (order_ref_aliases: Tally order refs, revised PO nos.). */
  aliases: string[];
  /** MC nos. of the order (order MC register). */
  mcNos: string[];
  docketNo: string | null;
  project: string | null;
  /** End client / docket utility / client / scheme – where the utility word is looked for. */
  utilityText: string;
  /** Project, scheme, end client, delivery address – where place words come from. */
  placeText: string;
  state: string | null;
  /** PO line descriptions (item words: FENCING …). */
  itemText: string;
  /** Client mail domains (the PO contact's + learnt from threads mapped by PO / docket / hand). */
  domains: string[];
  /** Earliest date a domain-only thread may have. */
  since: Date | null;
  /** Subject keys (subjectKey) of threads already on the order by PO / docket / hand / confirmation. */
  linkedSubjects: string[];
}

export interface SyncThread {
  threadId: string;
  subject: string | null;
  /** Body (newest first or as stored) – read only for the strong ids (PO / MC / docket / alias). */
  text: string;
  fileNames: string[];
  /** Every address in the thread (from, to, cc). */
  participants: string[];
  lastDate: Date | null;
}

export type SyncReason = 'PO' | 'ALIAS' | 'MC' | 'DOCKET' | 'THREAD' | 'PROJECT' | 'UTILITY' | 'PLACE' | 'STATE' | 'ITEM' | 'DOMAIN';
export const SYNC_REASON_TEXT: Record<SyncReason, string> = {
  PO: 'PO no.',
  ALIAS: 'order ref',
  MC: 'MC no.',
  DOCKET: 'docket no.',
  THREAD: 'same subject already on the order',
  PROJECT: 'project name in the subject',
  UTILITY: 'utility',
  PLACE: 'place / project word',
  STATE: 'state',
  ITEM: 'item',
  DOMAIN: 'client mail domain',
};
/** Reasons that name the order (never shared by two open orders): only these can auto-link. */
export const STRONG_REASONS: SyncReason[] = ['PO', 'ALIAS', 'MC', 'DOCKET'];

/** Points per reason (rules; the thresholds that decide are settings – exec_settings MAIL_MATCH_*). */
export const POINTS: Record<SyncReason, number> = { PO: 70, ALIAS: 60, MC: 70, DOCKET: 50, THREAD: 45, PROJECT: 35, UTILITY: 15, PLACE: 15, STATE: 5, ITEM: 10, DOMAIN: 15 };
const PLACE_CAP = 2;

export interface ReasonHit {
  reason: SyncReason;
  detail: string;
  points: number;
}
export interface OrderScore {
  orderId: number;
  score: number;
  strong: boolean;
  hits: ReasonHit[];
}
export interface MatchConfig {
  /** Lowest score of an auto-link (with a strong id). */
  autoScore: number;
  /** The auto-linked order must lead the next order by this many points. */
  margin: number;
  /** Lowest score listed in "Mails to confirm". */
  minScore: number;
}
export const DEFAULT_MATCH: MatchConfig = { autoScore: 60, margin: 25, minScore: 20 };

export type MatchOutcome =
  | { kind: 'NONE'; why: string; scores: OrderScore[] }
  | { kind: 'AUTO'; link: OrderScore; scores: OrderScore[]; why: string }
  | { kind: 'CONFIRM'; candidates: OrderScore[]; why: string };

/** "PO no. N926Y-00023 · MC no. R826Y-063 · utility KESCO" */
export const hitsText = (hits: ReasonHit[]) => hits.map((h) => `${SYNC_REASON_TEXT[h.reason]} ${h.detail}`.trim()).join(' · ');

const placeWords = (s: string) => [...new Set(tokens(s).filter((w) => w.length >= 4 && !/^\d+$/.test(w) && !/\d/.test(w) && !NOT_PLACE.has(w) && !UTILITY_WORDS.has(w)))];
const itemWords = (s: string) => [...new Set(tokens(s).filter((w) => w.length >= 5 && !/\d/.test(w) && !NOT_ITEM.has(w)))];

/** Score one order for one thread. `shared` = strong keys (docket / MC / alias) that more than one open order has. */
function scoreOne(t: SyncThread, o: MatchOrder, ctx: { hay: string; subj: string; subjKey: string; ours: boolean; clientDomains: Set<string>; domainOwners: Map<string, number>; shared: Set<string> }): OrderScore {
  const hits: ReasonHit[] = [];
  const add = (reason: SyncReason, detail: string, points = POINTS[reason]) => hits.push({ reason, detail, points });
  // Strong ids: anywhere in the thread (subject, attachment names, body).
  // PO no. as written (whole words) or written without its separators ("N926Y00023").
  if (poPhrases(o.poNumber).some((p) => ctx.hay.includes(p)) || (poNoKey(o.poNumber).length >= 6 && ctx.hay.includes(` ${poNoKey(o.poNumber)} `))) add('PO', o.poNumber);
  for (const a of o.aliases) {
    const w = words(a);
    if (hits.some((h) => h.reason === 'PO') || w.trim().replace(/ /g, '').length < 6) continue;
    if (ctx.hay.includes(w)) {
      add('ALIAS', a, ctx.shared.has(`A:${poNoKey(a)}`) ? 20 : POINTS.ALIAS);
      break;
    }
  }
  for (const m of o.mcNos) {
    const w = words(m);
    if (w.trim().replace(/ /g, '').length < 5) continue;
    if (ctx.hay.includes(w)) {
      add('MC', m, ctx.shared.has(`M:${poNoKey(m)}`) ? 20 : POINTS.MC);
      break;
    }
  }
  if (o.docketNo && words(o.docketNo).trim().length >= 5 && ctx.hay.includes(words(o.docketNo))) add('DOCKET', o.docketNo, ctx.shared.has(`D:${poNoKey(o.docketNo)}`) ? 20 : POINTS.DOCKET);
  // Weak signals: subject (and attachment names) only, and only when Ceebuild / the order's client is on the thread or
  // the mail names Ceebuild – the mailbox is shared with the whole Laser group (cable / conductor jobs on the same projects).
  if (ctx.ours || o.domains.some((d) => ctx.clientDomains.has(d))) {
    if (ctx.subjKey.length >= 20 && o.linkedSubjects.includes(ctx.subjKey)) add('THREAD', '');
    const pp = projectPhrase(o.project);
    if (pp && ctx.subj.includes(pp)) add('PROJECT', pp.trim());
    const util = tokens(o.utilityText).filter((w) => UTILITY_WORDS.has(w));
    const u = util.find((w) => ctx.subj.includes(` ${w} `));
    if (u) add('UTILITY', u);
    const places = placeWords(o.placeText).filter((w) => ctx.subj.includes(` ${w} `) && !(pp && pp.includes(` ${w} `)));
    for (const p of places.slice(0, PLACE_CAP)) add('PLACE', p);
    if (o.state && tokens(o.state).length && ctx.subj.includes(words(o.state))) add('STATE', o.state);
    const it = itemWords(o.itemText).find((w) => ctx.subj.includes(` ${w} `));
    if (it) add('ITEM', it);
  }
  const ownDomain = o.domains.some((d) => ctx.clientDomains.has(d) && ctx.domainOwners.get(d) === 1);
  const ceebuild = t.participants.some((a) => domainOf(a) === CEEBUILD_DOMAIN);
  if (ownDomain && ceebuild && (!o.since || !t.lastDate || t.lastDate >= o.since)) add('DOMAIN', o.domains.find((d) => ctx.clientDomains.has(d)) ?? '');
  const strong = hits.some((h) => STRONG_REASONS.includes(h.reason) && h.points >= Math.min(POINTS.DOCKET, POINTS.ALIAS));
  return { orderId: o.orderId, score: hits.reduce((s, h) => s + h.points, 0), strong, hits };
}

/** Subjects that are order mail by their words (PO, MC, approved drawing, dispatch instruction, inspection call). */
export const ORDER_MAIL_SUBJECT = /purchase order|\bP\.?\s?O\b|work order|manufactur\w*\s*clearance|\bMC\b|approved drawing|drawing approval|dispatch instruction|inspection call/i;

/** Strong keys shared by more than one open order (same docket on two POs …): they count as weak there. */
export function sharedKeys(orders: MatchOrder[]): Set<string> {
  const n = new Map<string, Set<number>>();
  const put = (k: string, id: number) => n.set(k, (n.get(k) ?? new Set()).add(id));
  for (const o of orders) {
    if (o.docketNo) put(`D:${poNoKey(o.docketNo)}`, o.orderId);
    for (const m of o.mcNos) put(`M:${poNoKey(m)}`, o.orderId);
    for (const a of o.aliases) put(`A:${poNoKey(a)}`, o.orderId);
  }
  return new Set([...n].filter(([, ids]) => ids.size > 1).map(([k]) => k));
}

/**
 * Which order a thread belongs to. AUTO = exactly one order has a strong id (PO / order ref / MC / docket no. of that
 * order alone), its score is at least `autoScore` and it leads the next order by `margin`. Several orders with a strong
 * id, or only weak signals (place / utility / item / subject words) = CONFIRM, listed with every candidate above
 * `minScore` – never auto-attached. Mails about building this app (M14 / M15) are never order mail.
 */
export function scoreThread(t: SyncThread, orders: MatchOrder[], cfg: MatchConfig = DEFAULT_MATCH, opts: { shared?: Set<string> } = {}): MatchOutcome {
  if (NOT_ORDER_SUBJECT.test(t.subject ?? '')) return { kind: 'NONE', why: 'app / project mail (M14 / M15)', scores: [] };
  const subjWithFiles = `${t.subject ?? ''} ${t.fileNames.join(' ')}`;
  const ctx = {
    hay: words(`${subjWithFiles} ${t.text}`),
    subj: words(subjWithFiles),
    subjKey: subjectKey(t.subject),
    ours: t.participants.some((a) => domainOf(a) === CEEBUILD_DOMAIN) || /\bCEE\s*-?\s*BUILD\b/i.test(`${subjWithFiles} ${t.text.slice(0, 4000)}`),
    clientDomains: new Set(t.participants.map(domainOf).filter(isClientDomain)),
    domainOwners: new Map<string, number>(),
    shared: opts.shared ?? sharedKeys(orders),
  };
  for (const o of orders) for (const d of new Set(o.domains)) ctx.domainOwners.set(d, (ctx.domainOwners.get(d) ?? 0) + 1);
  const scores = orders
    .map((o) => scoreOne(t, o, ctx))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.orderId - b.orderId);
  if (!scores.length) return { kind: 'NONE', why: 'nothing of an open order in the mail', scores };
  const strong = scores.filter((s) => s.strong);
  const [best, next] = scores;
  if (strong.length === 1 && strong[0] === best && best.score >= cfg.autoScore && best.score - (next?.score ?? 0) >= cfg.margin)
    return { kind: 'AUTO', link: best, scores, why: hitsText(best.hits) };
  // A PO / MC / drawing-approval mail to Ceebuild is order mail even when only the item fits ("Purchase Order &
  // Manufacturing Clearance for supply of DTR fencing to M/s CEEBUILD …"): every order that fits at all is listed.
  const min = ORDER_MAIL_SUBJECT.test(t.subject ?? '') && ctx.ours ? 1 : cfg.minScore;
  const listed = scores.filter((s) => s.strong || s.score >= min).slice(0, 6);
  if (!listed.length) return { kind: 'NONE', why: `below the minimum score (${cfg.minScore})`, scores };
  const why =
    strong.length > 1
      ? `${strong.length} orders named in the mail`
      : strong.length === 1
        ? best.strong
          ? `lead over the next order below ${cfg.margin} points`
          : 'another order scores higher on words'
        : listed.length > 1
          ? `${listed.length} orders fit the words – no PO / MC / docket no. in the mail`
          : 'only words fit (no PO / MC / docket no. in the mail)';
  return { kind: 'CONFIRM', candidates: listed, why };
}

// ------------------------------------------------------------------ 2. attachments

export type MailFileKind = 'PO' | 'MC' | 'APPROVED_DRAWING' | 'DRAWING' | 'GTP' | 'BOM' | 'OTHER' | 'SKIP';
export const MAIL_FILE_KINDS: MailFileKind[] = ['PO', 'MC', 'APPROVED_DRAWING', 'DRAWING', 'GTP', 'BOM', 'OTHER'];
export const MAIL_FILE_KIND_TEXT: Record<MailFileKind, string> = {
  PO: 'PO / amendment',
  MC: 'Manufacturing clearance (MC)',
  APPROVED_DRAWING: 'Approved drawing',
  DRAWING: 'Drawing (approval not stated)',
  GTP: 'GTP',
  BOM: 'BOM',
  OTHER: 'Other',
  SKIP: 'Not a document',
};
/** Order document kind (order_documents.kind) a mail file is filed under; drawings / GTP go to the drawing flow (DRAWING). */
export const orderDocKindOf = (k: MailFileKind): 'PO' | 'MC' | 'DRAWING' | 'BOM' | 'OTHER' => (k === 'APPROVED_DRAWING' || k === 'DRAWING' || k === 'GTP' ? 'DRAWING' : k === 'PO' || k === 'MC' || k === 'BOM' ? k : 'OTHER');

const APPROVAL = /approv|for (manufactur|fabricat|construction|production)|\bGFC\b|released for|manufacturing clearance|\bMC\b/i;
const fileKey = (s: string) => s.toUpperCase().replace(/\.[A-Z0-9]+$/, '').replace(/[^A-Z0-9]/g, '');

export interface FileCtx {
  subject: string | null;
  text: string;
  poNumber: string | null;
  mcNos: string[];
}

/**
 * What an attachment of an order mail is, by rules on its name and the mail subject / text. null = the rules cannot
 * decide (a "Scan_001.pdf" on a "Purchase Order & Manufacturing Clearance" mail): the AI may be asked once (cached per
 * file hash). The PO no. / MC no. in the name decide first; then the words of the name; then the mail's subject.
 */
export function classifyMailFile(name: string, c: FileCtx): { kind: MailFileKind; basis: string } | null {
  const base = orderFileKind(name);
  if (base === 'SKIP') return { kind: 'SKIP', basis: 'not a document (image / calendar / web file)' };
  const n = name.toLowerCase();
  const k = fileKey(name);
  const isDoc = /\.(pdf|png|jpe?g|tiff?|webp)$/i.test(name);
  const mc = c.mcNos.find((m) => fileKey(m).length >= 5 && k.includes(fileKey(m)));
  if (mc) return { kind: 'MC', basis: `MC no. ${mc} in the file name` };
  if (c.poNumber && poNoKey(c.poNumber).length >= 5 && k.includes(poNoKey(c.poNumber)) && !/drg|drawing|dwg|gtp|bom/i.test(n)) return { kind: 'PO', basis: `PO no. ${c.poNumber} in the file name` };
  if (/\bgtp\b|guaranteed[\s_-]*tech/i.test(n.replace(/[_-]/g, ' '))) return { kind: 'GTP', basis: 'GTP in the file name' };
  if (base === 'MC') return { kind: 'MC', basis: 'manufacturing clearance / MC in the file name' };
  if (base === 'BOM') return { kind: 'BOM', basis: 'BOM / bill of material / cutting list in the file name' };
  const mailText = `${c.subject ?? ''}\n${c.text.slice(0, 6000)}`;
  if (base === 'DRAWING') {
    if (/approv|\bgfc\b/i.test(n) || APPROVAL.test(mailText)) return { kind: 'APPROVED_DRAWING', basis: `drawing in the file name; approval named in ${/approv|\bgfc\b/i.test(n) ? 'the file name' : 'the mail'}` };
    return { kind: 'DRAWING', basis: 'drawing in the file name; approval not stated in the mail' };
  }
  if (base === 'PO') return { kind: 'PO', basis: 'PO / purchase order / amendment in the file name' };
  if (base === 'DI' || base === 'INSPECTION' || base === 'OFFER') return { kind: 'OTHER', basis: `${base === 'DI' ? 'dispatch instruction' : base === 'OFFER' ? 'offer / price' : 'inspection'} in the file name` };
  // Name says nothing: the mail's subject decides when it names one kind only.
  const subj = String(c.subject ?? '');
  const subjDrawing = /drawing|\bdrg\b|\bGA\b|\bgtp\b/i.test(subj);
  const subjMc = /manufactur\w*\s*clearance|\bMC\b|mfg\.?\s*clearance/i.test(subj);
  const subjPo = /purchase order|\bP\.?O\b|work order|\bLOA\b|amendment/i.test(subj);
  const subjBom = /\bBOM\b|bill of material/i.test(subj);
  if (/\.(xlsx|xlsm|xls|csv)$/i.test(name)) return subjBom || subjDrawing ? { kind: 'BOM', basis: 'spreadsheet on a mail about the BOM / drawings' } : null;
  if (!isDoc) return { kind: 'OTHER', basis: 'not a PDF / image / spreadsheet' };
  const named = [subjDrawing, subjMc, subjPo, subjBom].filter(Boolean).length;
  if (named === 1 && subjDrawing) return APPROVAL.test(mailText) ? { kind: 'APPROVED_DRAWING', basis: 'PDF on a mail about approved drawings' } : { kind: 'DRAWING', basis: 'PDF on a mail about drawings (approval not stated)' };
  if (named === 1 && subjMc) return { kind: 'MC', basis: 'PDF on a mail about the manufacturing clearance only' };
  if (named === 1 && subjPo) return { kind: 'PO', basis: 'PDF on a mail about the purchase order only' };
  if (named === 1 && subjBom) return { kind: 'BOM', basis: 'PDF on a mail about the BOM only' };
  return null;
}

// ------------------------------------------------------------------ 3. newer approved drawing vs the ✓ Correct BOM

export const markOf = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9/.-]/g, '');
const secOf = (key: string | null | undefined, text: string | null | undefined) => (key ? key.toUpperCase().replace(/[^A-Z0-9.]/g, '') : String(text ?? '').toUpperCase().replace(/[^A-Z0-9.]/g, '')) || null;

export interface RevBomRow {
  id: number;
  rowNo: number;
  markNo: string | null;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  /** Client drawing no. the line is on (lineApprovedNo), null = not known. */
  drawingNo: string | null;
}
export interface RevDrawingLine {
  mark: string;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
}
export type RevField = 'section' | 'length' | 'qtyPerSet';
export interface RevDiff {
  mark: string;
  kind: 'ADDED' | 'REMOVED' | 'CHANGED';
  field?: RevField;
  bom?: string | number | null;
  drawing?: string | number | null;
  bomRowId?: number;
  line?: RevDrawingLine;
}

/**
 * Puja 25-12-2026 ("ek jaisi cheez ko fark na maane"): the same steel written two ways is not a difference –
 * FLAT 475x25 = PL 475×475×25 = PL 25 (same thickness, the drawing's width matches or is not given; plate length
 * is the cut length); ISMC 200 = ISMC 200 ×2 back to back / B/B (the pair is the quantity, compared on its own).
 */
export function sameSection(a: string | null | undefined, b: string | null | undefined): boolean {
  const clean = (x: string) =>
    x.toUpperCase().replace(/[×*]/g, 'X').replace(/\(.*?\)/g, ' ').replace(/\bX\s*\d+\s*(NOS?\.?\s*)?(BACK\s*TO\s*BACK|B\s*\/\s*B|BTB)\b.*$/, '').replace(/\b(BACK\s*TO\s*BACK|B\s*\/\s*B)\b.*$/, '').trim();
  const A = clean(String(a ?? '')), B = clean(String(b ?? ''));
  if (!A || !B) return false;
  const key = (x: string) => x.replace(/[^A-Z0-9.]/g, '');
  if (key(A) === key(B)) return true;
  const fam = (x: string) => (/^(FLAT|FL|FT|PL|PLATE|PLT|MS\s*PLATE|MS\s*FLAT)\b/.test(x) ? 'FLATPLATE' : (x.match(/^[A-Z]+/)?.[0] ?? ''));
  const nums = (x: string) => (x.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (fam(A) === 'FLATPLATE' && fam(B) === 'FLATPLATE') {
    const na = nums(A), nb = nums(B);
    if (!na.length || !nb.length) return false;
    const ta = na[na.length - 1], tb = nb[nb.length - 1];
    if (Math.abs(ta - tb) > 0.01) return false;
    const wa = na.slice(0, -1), wb = nb.slice(0, -1);
    if (!wa.length || !wb.length) return true;
    return wa.some((w) => wb.some((v) => Math.abs(w - v) < 0.5));
  }
  return fam(A) !== '' && fam(A) === fam(B) && key(A) === key(B);
}

/**
 * Mark by mark: section (key), length (beyond ±tol mm) and qty / set of the drawing's captured lines vs the BOM rows.
 * Marks only on the drawing = ADDED; BOM rows of this drawing no. whose mark is not on the drawing = REMOVED (rows of
 * other drawings are never compared). Values the drawing does not give are not compared.
 */
export function compareBomToDrawing(bom: RevBomRow[], lines: RevDrawingLine[], opts: { lengthTolMm: number; drawingNo: string | null }): { diffs: RevDiff[]; compared: number } {
  const byMark = new Map<string, RevBomRow[]>();
  for (const r of bom) if (r.markNo) byMark.set(markOf(r.markNo), [...(byMark.get(markOf(r.markNo)) ?? []), r]);
  const diffs: RevDiff[] = [];
  const seen = new Set<string>();
  let compared = 0;
  for (const l of lines) {
    const m = markOf(l.mark);
    if (!m || seen.has(m)) continue;
    seen.add(m);
    const rows = byMark.get(m);
    if (!rows?.length) {
      diffs.push({ mark: l.mark, kind: 'ADDED', line: l, drawing: `${l.section ?? '?'} × ${l.lengthMm ?? '?'} mm × ${l.qtyPerSet ?? '?'}/set` });
      continue;
    }
    compared++;
    // Several BOM rows of one mark: the one that fits best is compared.
    const r = rows.find((x) => x.lengthMm !== null && l.lengthMm !== null && Math.abs(x.lengthMm - l.lengthMm) <= opts.lengthTolMm) ?? rows[0];
    const bs = secOf(r.sectionKey, r.section);
    const ds = secOf(l.sectionKey, l.section);
    if (bs && ds && bs !== ds && !sameSection(r.section ?? r.sectionKey, l.section ?? l.sectionKey)) diffs.push({ mark: l.mark, kind: 'CHANGED', field: 'section', bom: r.section ?? r.sectionKey, drawing: l.section ?? l.sectionKey, bomRowId: r.id, line: l });
    if (r.lengthMm !== null && l.lengthMm !== null && Math.abs(r.lengthMm - l.lengthMm) > opts.lengthTolMm) diffs.push({ mark: l.mark, kind: 'CHANGED', field: 'length', bom: r.lengthMm, drawing: l.lengthMm, bomRowId: r.id, line: l });
    if (r.qtyPerSet !== null && l.qtyPerSet !== null && Math.abs(r.qtyPerSet - l.qtyPerSet) > 0.001) diffs.push({ mark: l.mark, kind: 'CHANGED', field: 'qtyPerSet', bom: r.qtyPerSet, drawing: l.qtyPerSet, bomRowId: r.id, line: l });
  }
  const dk = opts.drawingNo ? opts.drawingNo.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
  if (dk)
    for (const r of bom)
      if (r.markNo && !seen.has(markOf(r.markNo)) && r.drawingNo && r.drawingNo.toUpperCase().replace(/[^A-Z0-9]/g, '') === dk) {
        seen.add(markOf(r.markNo));
        diffs.push({ mark: r.markNo, kind: 'REMOVED', bomRowId: r.id, bom: `${r.section ?? '?'} × ${r.lengthMm ?? '?'} mm × ${r.qtyPerSet ?? '?'}/set` });
      }
  return { diffs, compared };
}

export const diffText = (d: RevDiff) =>
  d.kind === 'ADDED'
    ? `${d.mark}: new on the drawing (${d.drawing})`
    : d.kind === 'REMOVED'
      ? `${d.mark}: not on the drawing any more (BOM ${d.bom})`
      : `${d.mark}: ${d.field === 'qtyPerSet' ? 'qty / set' : d.field} BOM ${d.bom ?? '–'} → drawing ${d.drawing ?? '–'}`;

export interface RevRow {
  /** Source BOM row (null = added from the drawing). */
  fromRowId: number | null;
  markNo: string;
  section: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  /** True when section / length / qty changed (weights / flags recomputed). */
  changed: boolean;
}

/** Most common sets value of the BOM (an added mark takes it). */
const commonSets = (bom: RevBomRow[]) => {
  const n = new Map<number, number>();
  for (const r of bom) if (r.sets !== null && r.sets > 0) n.set(r.sets, (n.get(r.sets) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/** The confirmed BOM rows with the approved differences applied (BOM Rev n+1): changed fields taken, added marks appended, removed marks dropped. */
export function revisedRows(bom: RevBomRow[], diffs: RevDiff[]): RevRow[] {
  const byRow = new Map<number, RevDiff[]>();
  for (const d of diffs) if (d.kind === 'CHANGED' && d.bomRowId) byRow.set(d.bomRowId, [...(byRow.get(d.bomRowId) ?? []), d]);
  const removed = new Set(diffs.filter((d) => d.kind === 'REMOVED' && d.bomRowId).map((d) => d.bomRowId!));
  const out: RevRow[] = [];
  for (const r of bom) {
    if (removed.has(r.id)) continue;
    const ch = byRow.get(r.id) ?? [];
    const sec = ch.find((d) => d.field === 'section');
    const len = ch.find((d) => d.field === 'length');
    const qty = ch.find((d) => d.field === 'qtyPerSet');
    const qtyPerSet = qty ? Number(qty.drawing) : r.qtyPerSet;
    const totalQty = qty && r.sets !== null ? Math.round(qtyPerSet! * r.sets * 1000) / 1000 : r.totalQty;
    out.push({
      fromRowId: r.id,
      markNo: r.markNo ?? `ROW ${r.rowNo}`,
      section: sec ? (sec.line?.section ?? String(sec.drawing)) : r.section,
      sectionKey: sec ? (sec.line?.sectionKey ?? null) : r.sectionKey,
      lengthMm: len ? Number(len.drawing) : r.lengthMm,
      qtyPerSet,
      sets: r.sets,
      totalQty,
      changed: ch.length > 0,
    });
  }
  const sets = commonSets(bom);
  for (const d of diffs)
    if (d.kind === 'ADDED' && d.line)
      out.push({
        fromRowId: null,
        markNo: d.line.mark,
        section: d.line.section,
        sectionKey: d.line.sectionKey,
        lengthMm: d.line.lengthMm,
        qtyPerSet: d.line.qtyPerSet,
        sets,
        totalQty: d.line.qtyPerSet !== null && sets !== null ? Math.round(d.line.qtyPerSet * sets * 1000) / 1000 : null,
        changed: true,
      });
  return out;
}

export interface DeltaPiece {
  markNo: string;
  sectionKey: string;
  lengthMm: number;
  qty: number;
}
/**
 * Pieces the issued indent does not cover after a BOM revision: new BOM qty less old BOM qty for the same mark + section
 * + length (a changed section / length = the whole new qty; a reduced qty orders nothing – the extra stays as stock).
 */
export function revisionDelta(oldPieces: DeltaPiece[], newPieces: DeltaPiece[]): DeltaPiece[] {
  const k = (p: DeltaPiece) => `${markOf(p.markNo)}|${p.sectionKey}|${p.lengthMm}`;
  const old = new Map<string, number>();
  for (const p of oldPieces) old.set(k(p), (old.get(k(p)) ?? 0) + p.qty);
  const out: DeltaPiece[] = [];
  for (const p of newPieces) {
    const have = old.get(k(p)) ?? 0;
    const need = p.qty - have;
    old.set(k(p), Math.max(0, have - p.qty));
    if (need > 0) out.push({ ...p, qty: need });
  }
  return out;
}

// ------------------------------------------------------------------ 4. mail job health / run size

export interface MailJobRun {
  key: string;
  label: string;
  lastRunAt: Date | null;
}
/**
 * Red alert when the order-mail jobs have not run: the newest run of the given jobs older than `staleHours` (or none).
 * Each job's own age is named so Puja knows which n8n workflow to look at.
 */
export function mailJobAlert(runs: MailJobRun[], staleHours: number, now: Date = new Date()): string | null {
  if (!runs.length || staleHours <= 0) return null;
  const age = (d: Date | null) => (d ? Math.floor((now.getTime() - d.getTime()) / 3600_000) : null);
  const late = runs.filter((r) => r.lastRunAt === null || now.getTime() - r.lastRunAt.getTime() > staleHours * 3600_000);
  if (!late.length) return null;
  const newest = Math.min(...runs.map((r) => age(r.lastRunAt) ?? Number.POSITIVE_INFINITY));
  const parts = late.map((r) => `${r.label}: ${r.lastRunAt ? `last ${age(r.lastRunAt)} h ago` : 'never run'}`);
  return `Mail job not run for ${Number.isFinite(newest) && late.length === runs.length ? `${newest} h` : `more than ${staleHours} h`} – ${parts.join('; ')}`;
}

/** Orders per order-mail-check run: the caller's limit, raised to the setting when lower, never above `cap`. */
export function ordersPerRun(callerLimit: number | null, setting: number, cap: number): number {
  const c = callerLimit !== null && Number.isFinite(callerLimit) && callerLimit > 0 ? Math.floor(callerLimit) : 0;
  const s = Number.isFinite(setting) && setting > 0 ? Math.floor(setting) : 1;
  return Math.max(1, Math.min(Math.max(c, s), cap));
}
