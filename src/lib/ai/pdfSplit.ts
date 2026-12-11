import { PDFDocument } from 'pdf-lib';

/**
 * Split a PDF into page ranges that each stay under `maxBytes` and `maxPages`, so a large drawing set
 * (e.g. a 12.6 MB scan) is read in parts instead of being refused. Pages are never dropped.
 * Returns the original bytes when it already fits. A single page larger than the limit is an error.
 */
export async function splitPdf(bytes: Buffer, maxBytes: number, maxPages = 100): Promise<{ data: Buffer; firstPage: number; pages: number }[]> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const n = src.getPageCount();
  if (bytes.length <= maxBytes && n <= maxPages) return [{ data: bytes, firstPage: 1, pages: n }];
  const out: { data: Buffer; firstPage: number; pages: number }[] = [];
  const make = async (from: number, count: number) => {
    const doc = await PDFDocument.create();
    const pages = await doc.copyPages(src, Array.from({ length: count }, (_, i) => from + i));
    pages.forEach((p) => doc.addPage(p));
    return Buffer.from(await doc.save({ useObjectStreams: true }));
  };
  let i = 0;
  // Start from the average page size, then halve a chunk until it fits.
  const perChunk = Math.max(1, Math.min(maxPages, Math.floor((maxBytes / Math.max(1, bytes.length)) * n)));
  while (i < n) {
    let count = Math.min(perChunk, n - i);
    let data = await make(i, count);
    while (data.length > maxBytes && count > 1) {
      count = Math.max(1, Math.floor(count / 2));
      data = await make(i, count);
    }
    if (data.length > maxBytes) throw new Error(`Page ${i + 1} alone is ${(data.length / 1048576).toFixed(1)} MB (limit ${(maxBytes / 1048576).toFixed(0)} MB): scan that sheet at 150-200 dpi.`);
    out.push({ data, firstPage: i + 1, pages: count });
    i += count;
  }
  return out;
}
