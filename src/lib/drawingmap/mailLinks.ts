// Drive links in a mail that point to an approved drawing / GTP (user 05-12-2026). Pure (tests/mailDrawings.test.ts).

const WORDS = /drawing|drg|\bgtp\b|approved|approval|\bga\b|\bdwg\b/i;

/** True when the words around the link (300 chars before, 120 after) talk about drawings / GTP / approval. */
export function drawingLinkContext(text: string, url: string): boolean {
  const i = text.indexOf(url);
  if (i < 0) return false;
  const around = text.slice(Math.max(0, i - 300), i + url.length + 120);
  return WORDS.test(around.replace(url, ' '));
}
