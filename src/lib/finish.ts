// Finish of an offer line (Puja, 30-11-2026, docket CEE-000531; changed 25-12-2026): every enquiry line carries a
// finish - MS / black, primer / painted, hot-dip galvanised or other as specified - picked from the enquiry wording,
// else from the records (BOM check auto fix: earlier items of the party / product, two AI readers = RECORDS). Only
// when neither the enquiry nor the records state it is the line ASSUMED hot-dip galvanised, and the offer prints
// "Finish assumed: hot-dip galvanised. Please inform if a different finish is required." (Puja 25-12-2026). Costing adds galvanising (labour, zinc, weight addition, transport) only for HDG.
// Before the offer is frozen the enquiry line and the offer line are compared (material / finish,
// section, unit, quantity): any difference blocks it ("Offer differs from enquiry").
// Pure functions (no I/O): server, UI and tests (tests/finish.test.ts).

import { quoteUnit } from './costing/units';

export const FINISHES = ['MS_BLACK', 'PRIMER_PAINTED', 'HDG', 'OTHER'] as const;
export type Finish = (typeof FINISHES)[number];
export const isFinish = (v: unknown): v is Finish => typeof v === 'string' && (FINISHES as readonly string[]).includes(v);

/** ENQUIRY = read from the enquiry wording; MANUAL = set by staff (needs an Admin); CONFIRMED = Admin confirmed. */
export const FINISH_SOURCES = ['ENQUIRY', 'MANUAL', 'CONFIRMED', 'RECORDS', 'ASSUMED'] as const;
/** Sources that need no Admin confirmation: Admin confirmed, read from the records (double-checked) or assumed HDG (Puja 25-12-2026). */
export const finishSettled = (src: string | null | undefined) => src === 'CONFIRMED' || src === 'RECORDS' || src === 'ASSUMED';
/** Line printed on the offer for an assumed finish (Puja 25-12-2026). */
export const FINISH_ASSUMED_TEXT = 'Finish assumed: hot-dip galvanised. Please inform if a different finish is required.';
export const FINISH_ASSUMED_NOTE = `Remark: ${FINISH_ASSUMED_TEXT}`;
export type FinishSource = (typeof FINISH_SOURCES)[number];

export const FINISH_LABEL: Record<Finish, string> = {
  MS_BLACK: 'MS (black, not galvanised)',
  PRIMER_PAINTED: 'Primer / painted',
  HDG: 'Hot-dip galvanised',
  OTHER: 'Other (as specified)',
};
export const FINISH_SHORT: Record<Finish, string> = { MS_BLACK: 'MS / black', PRIMER_PAINTED: 'Primer / painted', HDG: 'HDG', OTHER: 'Other' };

export const FINISH_NOT_SPECIFIED = 'Finish not specified – confirm with party';

/**
 * Finish text printed under an offer line (Puja 07-12-2026, CEE-000545 anti-climbing device): Other = the note (what
 * the finish is); any other finish prints the note only when it starts with "Remark:" (an assumption the party must
 * see), so internal notes ("from enquiry general note") never reach the offer.
 */
export function offerFinishText(finish: string | null | undefined, note: string | null | undefined): string | null {
  if (!isFinish(finish)) return null;
  const n = String(note ?? '').trim();
  const remark = /^remark\s*:/i.test(n) ? n.replace(/^remark\s*:\s*/i, '') : null;
  if (remark && remark.startsWith('Finish assumed')) return remark;
  const tail = finish === 'OTHER' ? n : remark;
  return `Finish: ${FINISH_LABEL[finish]}${tail ? ` – ${tail}` : ''}`;
}
export const OFFER_DIFFERS = 'Offer differs from enquiry';

export const finishLabel = (f: string | null | undefined) => (isFinish(f) ? FINISH_LABEL[f] : FINISH_NOT_SPECIFIED);

/** Dotted abbreviations written solid: G.I. -> GI, M.S. -> MS, H.D.G. -> HDG. */
function solid(text: string): string {
  return ` ${text.toUpperCase()} `
    .replace(/\bH\s*\.\s*D\s*\.\s*G\b\.?/g, ' HDG ')
    .replace(/\bG\s*\.\s*I(?:\s*\.|(?![A-Z]))/g, ' GI ')
    .replace(/\bM\s*\.\s*S(?:\s*\.|(?![A-Z]))/g, ' MS ');
}

const NOT_GALV = /\b(?:NOT|NON|WITHOUT|NO|UN)[\s-]*(?:HOT[\s-]*DIP(?:PED)?[\s-]*)?GALVANI[SZ]\w*|\bUNGALVANI[SZ]\w*/g;
const HDG_RE = /\bGI\b|\bGALV\b|GALVANI[SZ]|HDG\b|HOT[\s-]*DIP|\bZINC\b/;
const PAINT_RE = /\bPAINT\w*|\bPRIMER\b|\bPRIMED\b|RED[\s-]*OXIDE|\bENAMEL\b/;
const MS_RE = /\bMS\b|MILD[\s-]*STEEL|\bBLACK\b(?![\s-]*COTTON)|\bPLAIN\b(?![\s-]*WASHER)/;

/**
 * Finish stated in an enquiry line, or null when the wording does not say. Galvanising wins over
 * the base material ("MS angle hot dip galvanised" -> HDG); painted wins over MS; "not galvanised" is MS.
 * "GI" is matched as a word only (never inside another word).
 */
export function detectFinish(text: string | null | undefined): Finish | null {
  if (!text || !String(text).trim()) return null;
  const raw = solid(String(text));
  const s = raw.replace(NOT_GALV, ' ');
  const negated = s !== raw;
  if (HDG_RE.test(s)) return 'HDG';
  if (PAINT_RE.test(s)) return 'PRIMER_PAINTED';
  if (negated || MS_RE.test(s)) return 'MS_BLACK';
  return null;
}

/**
 * BOM costing flags for a finish: galvanised only for HDG, painted for primer / painted. Billed on the
 * galvanised weight when HDG – always (Puja 30-11 item 25: galvanised items are priced on the
 * galvanised weight, black + zinc, never on the black weight); black weight otherwise. The second
 * argument is kept for older callers and ignored.
 */
export function bomFlagsFor(finish: Finish, _galvBillingBasis: 'GALV' | 'BLACK' = 'GALV'): { galvanised: boolean; painted: boolean; billingBasis: 'GALV' | 'BLACK' } {
  void _galvBillingBasis;
  if (finish === 'HDG') return { galvanised: true, painted: false, billingBasis: 'GALV' };
  if (finish === 'PRIMER_PAINTED') return { galvanised: false, painted: true, billingBasis: 'BLACK' };
  return { galvanised: false, painted: false, billingBasis: 'BLACK' };
}

/** Finish a BOM is costed on. */
export function finishOfBom(b: { galvanised: boolean; painted: boolean }): Finish {
  return b.galvanised ? 'HDG' : b.painted ? 'PRIMER_PAINTED' : 'MS_BLACK';
}

/**
 * Why a BOM's costing flags disagree with the item finish (null when they agree or the finish is
 * OTHER / not set). A galvanised BOM bills on the galvanised weight; a non-galvanised one on black weight.
 */
export function bomFinishMismatch(finish: string | null | undefined, b: { galvanised: boolean; painted: boolean; billingBasis: string }): string | null {
  if (!isFinish(finish) || finish === 'OTHER') return null;
  const want = bomFlagsFor(finish);
  if (want.galvanised !== b.galvanised || want.painted !== b.painted) return `costing BOM is ${FINISH_LABEL[finishOfBom(b)].toLowerCase()}, line is ${FINISH_LABEL[finish]}`;
  if (!want.galvanised && b.billingBasis === 'GALV') return `costing BOM bills on galvanised weight, line is ${FINISH_LABEL[finish]}`;
  if (want.galvanised && b.billingBasis !== 'GALV') return 'costing BOM bills a galvanised item on the black weight – galvanised items are priced on the galvanised weight';
  return null;
}

/** Section size in a text: "MS ANGLE ISA 5050 SIZE 50MM X 50MM X 6MM (2\" X 2\" X 1/4\")" -> "50X50X6"; inch sizes in brackets are ignored. */
export function sizeDims(text: string | null | undefined): string | null {
  const s = String(text ?? '').toUpperCase().replace(/\(.*?\)/g, ' ').replace(/[×*]/g, 'X');
  const m = s.match(/(\d+(?:\.\d+)?)\s*(?:MM)?\s*X\s*(\d+(?:\.\d+)?)(?:\s*(?:MM)?\s*X\s*(\d+(?:\.\d+)?))?/);
  if (!m) return null;
  return [m[1], m[2], m[3]].filter(Boolean).map((d) => String(Number(d))).join('X');
}

/** Text normalised for matching an item line to the enquiry reading (letters and digits only). */
export const normLine = (t: string | null | undefined) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The enquiry-reading line for an item: same text (an intake line may carry " – note" after the description). */
export function matchEnquiryLine<T extends { description?: string | null }>(itemText: string | null | undefined, lines: T[]): T | null {
  const n = normLine(itemText);
  if (!n) return null;
  return lines.find((l) => normLine(l.description) === n) ?? lines.find((l) => { const d = normLine(l.description); return d.length > 10 && n.startsWith(d); }) ?? null;
}

const num = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/,/g, '').trim());
  return String(v ?? '').trim() && Number.isFinite(n) ? n : null;
};

export interface OfferCheckInput {
  /** Enquiry line: the party's text. */
  enquiryText: string | null;
  /** Offer line. */
  finish: string | null;
  finishSource: string | null;
  ourItemName: string | null;
  size: string | null;
  qty: string | null;
  uom: string | null;
  /** Latest BOM the line is costed on, if any. */
  bom: { galvanised: boolean; painted: boolean; billingBasis: string } | null;
  /** The line as read from the enquiry mail, if found (qty / unit as the party asked). */
  enquiryLine: { qty: string | null; unit: string | null } | null;
  /** Latest logged qty / unit edit of the item (a deliberate revision, e.g. a later mail), if any. */
  qtyRevision: { to: string | null; by: string | null } | null;
  /** Latest logged unit edit of the item; the line's unit equal to it = a deliberate unit revision. */
  uomRevision?: { to: string | null; by: string | null } | null;
  /** Unit of quote that cannot be converted to the enquiry's unit (existing unit check). */
  unitMismatch: string | null;
}

/** Everything that stops this line being offered (empty = OK). */
export function offerLineBlockers(i: OfferCheckInput): string[] {
  const out: string[] = [];
  const diff = (field: string, detail: string) => out.push(`${OFFER_DIFFERS}: ${field} (${detail})`);
  const f = isFinish(i.finish) ? i.finish : null;
  const said = detectFinish(i.enquiryText);
  const confirmed = finishSettled(i.finishSource);
  if (!f) out.push(FINISH_NOT_SPECIFIED);
  else if (!confirmed) {
    if (!said) out.push(`${FINISH_NOT_SPECIFIED} (set to ${FINISH_LABEL[f]} – not stated in the enquiry; Admin to confirm)`);
    else if (said !== f) diff('finish', `enquiry says ${FINISH_LABEL[said]}, offer says ${FINISH_LABEL[f]}`);
  }
  if (f) {
    // Material / finish in our description (e.g. "GI Pipe" for an MS line).
    const ours = detectFinish(`${i.ourItemName ?? ''} ${i.size ?? ''}`);
    if (ours && ours !== f) diff('material', `our description "${[i.ourItemName, i.size].filter(Boolean).join(' ')}" is ${FINISH_LABEL[ours]}, line is ${FINISH_LABEL[f]}`);
    if (i.bom) {
      const m = bomFinishMismatch(f, i.bom);
      if (m) diff('finish', m);
    }
  }
  const ed = sizeDims(i.enquiryText);
  const od = sizeDims(i.size);
  if (ed && od && ed !== od) diff('section / size', `enquiry ${ed}, offer ${od}`);
  if (i.unitMismatch) diff('unit', i.unitMismatch);
  if (i.enquiryLine) {
    const revised = !!i.qtyRevision && String(i.qtyRevision.to ?? '').trim() === String(i.qty ?? '').trim();
    const eu = quoteUnit(i.enquiryLine.unit);
    const ou = quoteUnit(i.uom);
    const unitRevised = !!i.uomRevision && quoteUnit(i.uomRevision.to) === ou;
    // User 04-12: the enquiry mail's unit differing from the docket line's unit does not block the offer (the docket unit is quoted).
    void unitRevised;
    const eq = num(i.enquiryLine.qty);
    const oq = num(i.qty);
    // Quantities in different units (mail per Mtr, docket per KG) are not comparable: no quantity diff then.
    if (eq !== null && oq !== null && Math.abs(eq - oq) > 1e-6 && !revised && !(eu && ou && eu !== ou)) diff('quantity', `enquiry ${eq} ${i.enquiryLine.unit ?? ''}, offer ${oq} ${i.uom ?? ''}`.replace(/\s+\)/g, ')'));
  }
  return out;
}

/**
 * One finish stated for ALL items in the enquiry's general text (Puja 07-12-2026, CEE-000545): the intake notes /
 * terms / project / subject, read sentence by sentence. Returns the finish only when every sentence that names one
 * names the same one; mixed finishes or an option ("galvanised vs painted") = null (left unset, never defaulted).
 * A bare "MS" is the base material, not a finish; MS / black counts only when it says black or not galvanised.
 */
export function generalNoteFinish(texts: (string | null | undefined)[]): Finish | null {
  const seen = new Set<Finish>();
  for (const t of texts) {
    for (const seg of String(t ?? '').split(/[.;\n\r]+|,\s*(?=[A-Za-z])/)) {
      if (!seg.trim()) continue;
      const raw = solid(seg);
      const f = detectFinish(seg);
      if (!f) continue;
      if (f === 'HDG') {
        // Galvanised and painted in the same sentence = an option / two finishes.
        if (PAINT_RE.test(raw.replace(NOT_GALV, ' '))) return null;
        seen.add('HDG');
      } else if (f === 'MS_BLACK') {
        if (/\bBLACK\b|\b(?:NOT|NON|WITHOUT|UN)[\s-]*GALVANI|\bUNGALVANI/.test(raw)) seen.add('MS_BLACK');
      } else seen.add(f);
    }
  }
  return seen.size === 1 ? [...seen][0] : null;
}

export const GENERAL_NOTE_FINISH = 'from enquiry general note';

/**
 * Items that are never hot-dip galvanised (Puja 07-12-2026, CEE-000545: "jo HDG likh rahe ho agar wo kabhi HDG hoga hi
 * nahi to wo mat karna – as per IS consider karo"). A blanket HDG (general note / bulk set) skips them; their finish is
 * Other with the IS basis as the note. null = the item can be galvanised.
 */
const NEVER_HDG: { re: RegExp; note: string }[] = [
  { re: /INSULATOR/, note: 'Insulator (IS 731 / IEC 60383): porcelain / polymer – not HDG' },
  { re: /DANGER[\s-]*(?:BOARD|PLATE|NOTICE)/, note: 'Danger notice plate (IS 2551): vitreous enamelled – not HDG' },
  { re: /\bPA[\s-]*RODS?\b|ARMOU?R[\s-]*RODS?\b|PREFORMED/, note: 'Armour / PA rods: aluminium alloy – not HDG' },
  { re: /\bALUMINI?UM\b|\bCONDUCTOR\b|\bACSR\b|\bAAAC\b|\bAECC\b|\bCABLE\b/, note: 'Aluminium / conductor / cable – not HDG' },
  { re: /\bPORCELAIN\b|\bPOLYMER\b|\bPVC\b|\bHDPE\b|\bFRP\b|\bRUBBER\b|\bNEOPRENE\b/, note: 'Non-metallic – not HDG' },
  { re: /\bBENTONITE\b|\bBATONITE\b|\bCHARCOAL\b|\bBRICK\b|\bCEMENT\b|\bCONCRETE\b/, note: 'Civil / earthing fill – not HDG' },
  { re: /\bSTAINLESS\b|\bSS[\s-]*\d{3}\b|\bCOPPER\b|\bBRASS\b|\bBRONZE\b/, note: 'Stainless / copper alloy – not HDG' },
];
export function neverHdg(text: string | null | undefined): string | null {
  const s = String(text ?? '').toUpperCase();
  // A galvanised steel item that merely mentions earthing fill ("GI pipe … with bentonite") stays galvanisable.
  if (/\bGI\b|GALVANI[SZ]|\bHDG\b/.test(solid(s)) && !/INSULATOR|DANGER/.test(s)) return null;
  return NEVER_HDG.find((n) => n.re.test(s))?.note ?? null;
}
