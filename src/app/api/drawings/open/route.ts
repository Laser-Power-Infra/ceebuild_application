import { NextResponse, type NextRequest } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { readObject, s3Configured } from '@/lib/s3';
import { driveRedirect } from '@/lib/fileLink';
import { resolveDrawing } from '@/modules/drawingmap/server/files';
import { generatedPartPagePdf, stampDrawingFile } from '@/modules/drawingValidation/server/service';
import { PDFDocument } from 'pdf-lib';
import { prisma } from '@/lib/prisma';
import { cmpRev, drawingKey } from '@/lib/drawingmap/mapping';
import { isTransientDbError } from '@/lib/db/transient';
import { isOutsideLink } from '@/lib/drawingmap/approvedRef';
import { approvedViaMap } from '@/modules/drawingmap/server/approvedRefs';

/** Latest APPROVED master row of a drawing no. (by key), for the "sheet not uploaded" page. */
async function approvedMasterFor(no: string) {
  const k = drawingKey(no);
  const all = await prisma.approvedDrawing.findMany({ where: { status: 'APPROVED' }, select: { id: true, drawingNo: true, revision: true, utility: true, itemType: true, approvalLetterNo: true, approvalDate: true, fileLink: true } });
  const r = all.filter((x) => drawingKey(x.drawingNo) === k).sort((a, b) => cmpRev(a.revision, b.revision))[0];
  if (!r) return null;
  // Approved via (item) + the approval's Drive copy (Puja 08-12-2026): own link first, else the item drawing's.
  const via = (await approvedViaMap()).get(r.id) ?? null;
  const viaRow = via ? all.filter((x) => drawingKey(x.drawingNo) === drawingKey(via)).sort((a, b) => cmpRev(a.revision, b.revision))[0] : null;
  const outside = isOutsideLink(r.fileLink) ? r.fileLink.trim() : isOutsideLink(viaRow?.fileLink) ? viaRow!.fileLink!.trim() : null;
  return { drawingNo: r.drawingNo, revision: r.revision, utility: r.utility, itemType: r.itemType, letterNo: r.approvalLetterNo, letterDate: r.approvalDate ? r.approvalDate.toISOString().slice(0, 10).split('-').reverse().join('-') : null, via, outside };
}

/** The approval's outside copy (Drive) of an APPROVED drawing link, opened when the file store has no sheet. */
async function outsideFallback(req: NextRequest): Promise<Response | null> {
  const no = req.nextUrl.searchParams.get('no');
  if (!no || (req.nextUrl.searchParams.get('kind') ?? 'APPROVED') !== 'APPROVED') return null;
  const m = await approvedMasterFor(no).catch(() => null);
  return m?.outside ? NextResponse.redirect(m.outside, { status: 302, headers: { 'Cache-Control': 'no-store' } }) : null;
}

export const dynamic = 'force-dynamic';

/** Page `pageNo` (1-based) of a PDF as its own one-page PDF; the whole file when the page does not exist. */
async function singlePage(pdf: Uint8Array, pageNo: number): Promise<Uint8Array> {
  const src = await PDFDocument.load(pdf, { ignoreEncryption: true });
  if (pageNo > src.getPageCount()) return pdf;
  const out = await PDFDocument.create();
  const [page] = await out.copyPages(src, [pageNo - 1]);
  out.addPage(page);
  return out.save();
}

const INLINE: Record<string, string> ={ pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/**
 * Opens a drawing inside the app (Puja's mail 9): signed-in users with drawings.file only, never a
 * public or storage URL.
 *   ?kind=APPROVED|PRODUCTION|GTP&no=<drawing no>[&sheet=][&order=]  latest revision
 *   ?kind=FAB&no=<CB/...>                                             latest generated revision
 *   ?id=<drawing file id> | ?set=<fab set id>                          that exact revision (history)
 *   &page=N (1-based) | &mark=<mark>                                   one part drawing of a generated part-drawing file
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser(rolesWith('drawings.file'));
  if (auth.error) return auth.error;
  if (!s3Configured) return NextResponse.json({ error: 'File storage is not configured on the server.' }, { status: 503 });
  try {
    let hit = await resolveDrawing(req.nextUrl.searchParams);
    // Approved via (item) (Puja 08-12-2026): no own sheet = the item drawing's sheet, else the approval's Drive copy.
    if (!hit && (req.nextUrl.searchParams.get('kind') ?? '') === 'APPROVED' && req.nextUrl.searchParams.get('no')) {
      const m = await approvedMasterFor(req.nextUrl.searchParams.get('no')!);
      if (m?.via) hit = await resolveDrawing(new URLSearchParams({ kind: 'APPROVED', no: m.via }));
      if (!hit && m?.outside) return NextResponse.redirect(m.outside, { status: 302, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!hit) {
      const no = req.nextUrl.searchParams.get('no');
      const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
      // Approved by the client's letter, sheet not uploaded yet (Puja 07-12-2026): the link still opens – it shows the
      // approval (drawing no., revision, letter, date) and the upload link, never a bare "not available".
      const m = no && (req.nextUrl.searchParams.get('kind') ?? 'APPROVED') === 'APPROVED' ? await approvedMasterFor(no) : null;
      const upload = `/admin/drawings?upload=${encodeURIComponent(no ?? '')}`;
      const html = m
        ? `<!doctype html><meta charset="utf-8"><title>Approved drawing ${esc(m.drawingNo)}</title><body style="font:14px system-ui;margin:40px;color:#0f172a"><h3 style="color:#15803d">Approved drawing ${esc(m.drawingNo)} rev ${esc(m.revision)}</h3><p>Approved by <b>${esc(m.utility)}</b>${m.letterNo ? ` – letter <b>${esc(m.letterNo)}</b>` : ''}${m.letterDate ? ` dt <b>${esc(m.letterDate)}</b>` : ''}${m.itemType ? ` · ${esc(m.itemType)}` : ''}.</p><p style="color:#b45309"><b>Sheet not uploaded yet.</b> Work to the approval above and the production drawing; the sheet opens here once it is uploaded.</p><p><a href="${upload}">Upload the approved sheet</a> (Approved Drawing Library).</p></body>`
        : `<!doctype html><meta charset="utf-8"><title>Drawing not uploaded</title><body style="font:14px system-ui;margin:40px;color:#0f172a"><h3 style="color:#b91c1c">Approved drawing not available</h3><p>No file has been uploaded for ${no ? `drawing <b>${esc(no)}</b>` : 'this drawing'} yet.</p><p>Upload the approved sheet in the <a href="${upload}">Approved Drawing Library</a> (the "upload" link beside the drawing no.). Every link to it opens the new file after that.</p></body>`;
      return new NextResponse(html, { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    const pageNo = Number(req.nextUrl.searchParams.get('page'));
    const markQ = req.nextUrl.searchParams.get('mark');
    // Generated part drawing: re-drawn one part per page with the part's dimensional view on ~70 % of the page
    // (Puja 05-12-2026), stamped with that mark's factory validation. Uploaded files are served as stored.
    if (hit.fileId && /.pdf$/i.test(hit.fileName)) {
      const part = await generatedPartPagePdf(hit.fileId, Number.isInteger(pageNo) && pageNo > 0 ? pageNo - 1 : null, markQ).catch((e) => {
        console.error('drawings/open part page:', e);
        return null;
      });
      if (part) {
        return new Response(Buffer.from(part), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${hit.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' },
        });
      }
    }
    // Drive store: open the Drive link directly (anyone with the link), the app only checks access.
    const toDrive = await driveRedirect(hit.s3Key, req);
    if (toDrive) return toDrive;
    // A storage failure (file store not reachable) is not a database restart (08-12-2026) and not a missing file
    // (Puja 23-12-2026: "File missing – upload again" was shown while the file store was down; the file was safe).
    let object: Awaited<ReturnType<typeof readObject>>['file'] = null;
    let storeFailed = false;
    try {
      ({ file: object, failed: storeFailed } = await readObject(hit.s3Key));
    } catch (e) {
      console.error('drawings/open storage:', hit.s3Key, e);
      storeFailed = true;
    }
    if (!object) {
      const fb = await outsideFallback(req);
      if (fb) return fb;
      const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
      // A store could not be read, so the file may well be there: never "File missing", never ask for an upload.
      if (storeFailed) {
        return new NextResponse(`<!doctype html><meta charset="utf-8"><title>File store not reachable</title><body style="font:14px system-ui;margin:40px;color:#0f172a"><h3 style="color:#b45309">The file store is not reachable just now</h3><p><b>${esc(hit.fileName)}</b> could not be opened because one of the file stores did not answer – the file is most likely still there. Open the drawing again in a few minutes.</p><p><b>Do not upload the sheet again.</b> If it still does not open after 15 minutes, tell the admin before uploading anything.</p></body>`, {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '120', 'Cache-Control': 'no-store' },
        });
      }
      // Every store answered and none has the file (Puja 08-12-2026): say so with the upload link.
      const no = req.nextUrl.searchParams.get('no') ?? '';
      const html = `<!doctype html><meta charset="utf-8"><title>File missing</title><body style="font:14px system-ui;margin:40px;color:#0f172a"><h3 style="color:#b91c1c">File missing</h3><p>The drawing record${no ? ` <b>${esc(no)}</b>` : ''} points to <b>${esc(hit.fileName)}</b>, but that file is not in the file store.</p><p><a href="/admin/drawings?upload=${encodeURIComponent(no)}">Upload the sheet again</a> (Approved Drawing Library) – every link opens the new file after that.</p></body>`;
      return new NextResponse(html, { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    const ext = (hit.fileName.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
    const type = INLINE[ext];
    const safeName = hit.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    // Generated part / GA drawings carry the factory validation stamp of the moment (spec section 2).
    let body: Uint8Array = object.body;
    if (hit.fileId && ext === 'pdf') {
      try {
        body = await stampDrawingFile(hit.fileId, object.body);
      } catch (e) {
        console.error('drawings/open stamp:', e);
      }
    }
    // ?page=N (1-based): only that page, as a one-page PDF – one part drawing per part no. (Puja 05-12-2026: Satya was
    // confused by the whole multi-part sheet set opening at a page).
    if (ext === 'pdf' && Number.isInteger(pageNo) && pageNo > 0) {
      try {
        body = await singlePage(body, pageNo);
      } catch (e) {
        console.error('drawings/open page:', e);
      }
    }
    return new Response(Buffer.from(body), {
      status: 200,
      headers: {
        'Content-Type': type ?? 'application/octet-stream',
        'Content-Disposition': `${type ? 'inline' : 'attachment'}; filename="${safeName}"`,
        'X-Content-Type-Options': 'nosniff',
        // Latest-revision links must not be cached.
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    console.error('drawings/open:', error);
    // Database restarting (Puja 08-12-2026: drawings "failed to open" while the DB was restarting): say so, retry.
    if (isTransientDbError(error)) {
      return new NextResponse('<!doctype html><meta charset="utf-8"><title>Try again</title><body style="font:14px system-ui;margin:40px"><h3 style="color:#b45309">The database is restarting</h3><p>Open the drawing again in a minute.</p></body>', {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '30', 'Cache-Control': 'no-store' },
      });
    }
    return NextResponse.json({ error: `Failed to open the drawing: ${(error as Error)?.message ?? 'unknown error'}`.slice(0, 300) }, { status: 500 });
  }
}
