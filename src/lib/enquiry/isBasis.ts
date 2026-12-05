/**
 * BOM "as per IS" (user 05-12-2026): when the enquiry carries no technical specification (no SPECIFICATION / GTP /
 * DRAWING / BOM document), the BOM is listed as per the Indian Standards and the offer says so. Pure: which
 * standards apply to a line (material, sections, galvanising, fasteners, pipes) – printed on the offer as the basis.
 */

export const TECH_DOC_TYPES = ['SPECIFICATION', 'GTP', 'DRAWING', 'BOM'] as const;

/** A technical specification came with the enquiry (any spec / GTP / drawing / BOM document). */
export function specAttached(documents: { type?: string | null }[] | null | undefined): boolean {
  return (documents ?? []).some((d) => (TECH_DOC_TYPES as readonly string[]).includes(String(d.type ?? '').toUpperCase()));
}

/** Standards the BOM of a line is listed to, from its description and finish. */
export function isStandardsFor(description: string | null | undefined, finish: string | null | undefined): string[] {
  const t = String(description ?? '').toUpperCase();
  const out = ['IS 2062 E250 (structural steel)'];
  if (/ANGLE|ISA|CHANNEL|ISMC|BEAM|ISMB|JOIST|CROSS ?ARM|POLE|STRUCTURE|TOWER|FENC/.test(t)) out.push('IS 808 (rolled section dimensions and weights)');
  if (/FLAT|STRIP|CLAMP|PLATE|EARTH/.test(t)) out.push('IS 1730 / IS 2062 (flats and plates)');
  if (/PIPE|TUBE/.test(t)) out.push('IS 1239 Pt 1 (pipes)');
  if (/BOLT|NUT|WASHER|FASTENER|STAY/.test(t)) out.push('IS 1363 / IS 1367 (bolts and nuts)');
  if (/ROD|ROUND|EARTH(ING)? ?ROD/.test(t)) out.push('IS 2062 / IS 1786 (rounds)');
  if (String(finish ?? '').toUpperCase().startsWith('GALV') || /\bGI\b|GALV|HDG|HOT ?DIP/.test(t)) out.push('IS 4759 / IS 2629 (hot-dip galvanising; coating mass as per spec, 610 g/m² when not stated)');
  return [...new Set(out)];
}

export const AS_PER_IS_NOTE = 'BOM as per IS – no technical specification attached to the enquiry';
