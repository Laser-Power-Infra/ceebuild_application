import 'server-only';
// Every offer carries copies of all its linked documents (user 05-12-2026): the docket uploads, the enquiry mail's
// files (BOQ, drawings, GTP, spec), the item BOM files, the drawing / GTP captures and the enquiry mail itself.
// Stored files (S3) go as mail attachments up to the size the mail can carry; the rest and every Google Drive / mail
// link are listed in the mail as enclosures, so nothing linked is left out.
import { prisma } from '@/lib/prisma';
import { normalizeDocketNo } from '@/lib/dockets';

export interface OfferDoc { name: string; kind: string; s3Key?: string | null; link?: string | null }
export interface OfferAttachment { fileName: string; mimeType: string; base64: string }

/** n8n accepts ~16 MB per call (~11 MB of files once base64-encoded); the offer PDF goes first. */
export const OFFER_ATTACH_LIMIT = 9 * 1024 * 1024;

const keyOfUrl = (u: string) => {
  const m = u.match(/\/api\/attachments\/([^/?#]+)/);
  return m ? decodeURIComponent(m[1]) : null;
};
const nameOfKey = (k: string) => k.split('/').pop()!.replace(/^[0-9a-f]{12}_[0-9a-z]+_/, '').replace(/^[0-9a-z]+_/, '');

/** All documents linked to the docket (deduplicated by S3 key / link). */
export async function offerDocuments(docketId: number): Promise<OfferDoc[]> {
  const d = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { docketNoQtnNo: true, attachments: true } });
  if (!d) return [];
  const out: OfferDoc[] = [];
  // Docket uploads: JSON list of /api/attachments/<key> URLs.
  let urls: unknown = [];
  try {
    urls = JSON.parse(d.attachments ?? '[]');
  } catch {
    urls = String(d.attachments ?? '').split(/[\s,]+/);
  }
  for (const u of Array.isArray(urls) ? urls : []) {
    const url = typeof u === 'string' ? u : String((u as { url?: string })?.url ?? '');
    const key = keyOfUrl(url);
    if (key) out.push({ name: nameOfKey(key), kind: 'Docket document', s3Key: key });
    else if (/^https?:\/\//.test(url)) out.push({ name: url.split('/').pop() || 'Document', kind: 'Docket link', link: url });
  }
  const items = d.docketNoQtnNo ? await prisma.itemTable.findMany({ where: { docketNoQtnNo: normalizeDocketNo(d.docketNoQtnNo) }, select: { id: true } }) : [];
  const itemIds = items.map((i) => i.id);
  const [boms, caps, intakes] = await Promise.all([
    itemIds.length ? prisma.itemBom.findMany({ where: { itemId: { in: itemIds }, s3Key: { not: null } }, orderBy: { id: 'desc' }, select: { itemId: true, s3Key: true, fileName: true } }).catch(() => []) : Promise.resolve([]),
    itemIds.length ? prisma.drawingCapture.findMany({ where: { itemId: { in: itemIds }, s3Key: { not: null }, status: { not: 'SUPERSEDED' } }, select: { s3Key: true, fileName: true } }).catch(() => []) : Promise.resolve([]),
    prisma.enquiryIntake.findMany({ where: { docketId, status: { not: 'FAILED' } }, select: { threadRef: true, subject: true, files: true } }),
  ]);
  const seenItem = new Set<number>();
  for (const b of boms) {
    if (seenItem.has(b.itemId)) continue; // latest BOM file per item
    seenItem.add(b.itemId);
    out.push({ name: b.fileName ?? nameOfKey(b.s3Key!), kind: 'BOM', s3Key: b.s3Key });
  }
  for (const c of caps) out.push({ name: c.fileName, kind: 'Drawing / GTP', s3Key: c.s3Key });
  // Our own drawing proposed with the offer (Puja 07-12-2026): the latest Ceebuild drawing set of each item's BOM.
  const sets = itemIds.length
    ? await prisma.fabDrawingSet.findMany({ where: { itemId: { in: itemIds }, s3Key: { not: null } }, orderBy: { id: 'desc' }, select: { itemId: true, drawingNo: true, rev: true, s3Key: true } }).catch(() => [])
    : [];
  const seenSet = new Set<number>();
  for (const s of sets) {
    if (s.itemId === null || seenSet.has(s.itemId)) continue;
    seenSet.add(s.itemId);
    out.push({ name: `${s.drawingNo.replace(/\//g, '_')}_Rev${s.rev}.pdf`, kind: 'Our drawing (proposal)', s3Key: s.s3Key });
  }
  for (const it of intakes) {
    // Mail link only for mailed enquiries (logged by hand = "manual:…", leads = "lead:…" have no mail thread).
    if (/^(puja:)?thread:/.test(it.threadRef)) {
      const tid = it.threadRef.replace(/^(puja:)?thread:/, '');
      out.push({ name: `Enquiry mail – ${it.subject ?? tid}`, kind: 'Enquiry mail', link: `https://mail.google.com/mail/#all/${tid}` });
    }
    for (const f of Array.isArray(it.files) ? (it.files as { name?: string | null; kind?: string | null; link?: string | null; key?: string | null }[]) : []) {
      // Annexure uploaded in the app (user 05-12-2026): stored in S3, goes with the offer like the other files.
      if (f?.key) out.push({ name: f.name ?? 'Enquiry annexure', kind: 'Enquiry annexure', s3Key: f.key });
      else if (f?.link) out.push({ name: f.name ?? 'Enquiry document', kind: `Enquiry ${String(f.kind ?? 'document').toLowerCase()}`, link: f.link });
    }
  }
  const seen = new Set<string>();
  return out.filter((x) => {
    const k = x.s3Key ?? x.link ?? x.name;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Stored files as attachments within the limit (offer PDF size counted), the rest listed as enclosures. */
export async function offerAttachments(docs: OfferDoc[], usedBytes: number): Promise<{ attachments: OfferAttachment[]; enclosures: string[] }> {
  const { getObject } = await import('@/lib/s3');
  const attachments: OfferAttachment[] = [];
  const enclosures: string[] = [];
  let used = usedBytes;
  for (const d of docs) {
    if (d.s3Key) {
      const o = await getObject(d.s3Key).catch(() => null);
      if (o && used + o.body.length <= OFFER_ATTACH_LIMIT) {
        attachments.push({ fileName: d.name.slice(0, 150), mimeType: o.contentType || 'application/octet-stream', base64: Buffer.from(o.body).toString('base64') });
        used += o.body.length;
        enclosures.push(`${d.kind}: ${d.name} (attached)`);
        continue;
      }
      enclosures.push(`${d.kind}: ${d.name}${o ? ' (too large to attach – available on request)' : ' (file not found in storage)'}`);
      continue;
    }
    if (d.link) enclosures.push(`${d.kind}: ${d.name} – ${d.link}`);
  }
  return { attachments, enclosures };
}
