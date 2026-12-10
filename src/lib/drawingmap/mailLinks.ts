// Drive links in a mail that point to an approved drawing / GTP (user 05-12-2026). Pure (tests/mailDrawings.test.ts).

const WORDS = /drawing|drg|\bgtp\b|approved|approval|\bga\b|\bdwg\b/i;

const fileKey = (s: string) => s.toUpperCase().replace(/\.[A-Z0-9]+$/, '').replace(/[^A-Z0-9]/g, '');

/**
 * An attachment of an order's mail thread taken as a client drawing (Puja 10-12-2026, UPCL NC26Y-00008: "attached GA
 * Drawings and BOM" – the PDFs were named without the word drawing, read as "PO" and never stored): a DRAWING-named
 * file, or a PDF / image read as PO / Other on a mail whose subject / text speaks of drawings / GA / GTP / approval –
 * never the PO copy (name with the PO no., "PO" / purchase / work order / invoice, or a file already stored on the order).
 */
export function mailAttachmentIsDrawing(file: { name: string; kind: string }, mailText: string, poNumber: string | null, storedNames: string[] = []): boolean {
  if (file.kind === 'DRAWING') return true;
  if (file.kind !== 'PO' && file.kind !== 'OTHER') return false;
  if (!/\.(pdf|png|jpe?g|tiff?|webp)$/i.test(file.name)) return false;
  const k = fileKey(file.name);
  if (poNumber && fileKey(poNumber).length >= 4 && k.includes(fileKey(poNumber))) return false;
  if (storedNames.some((n) => fileKey(n) === k)) return false;
  if (/(?<![a-z])p\.?o(?![a-z])|purchase|work order|invoice|(?<![a-z])loa(?![a-z])|amend/i.test(file.name)) return false;
  return WORDS.test(mailText);
}

/** True when the words around the link (300 chars before, 120 after) talk about drawings / GTP / approval. */
export function drawingLinkContext(text: string, url: string): boolean {
  const i = text.indexOf(url);
  if (i < 0) return false;
  const around = text.slice(Math.max(0, i - 300), i + url.length + 120);
  return WORDS.test(around.replace(url, ' '));
}
