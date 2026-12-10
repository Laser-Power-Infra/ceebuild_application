'use client';

import { approvedByLetter } from '@/lib/drawingmap/approvedRef';
import { latestLink } from '@/lib/drawingmap/links';
import type { ToConfirmFile } from '@/lib/drawingmap/toConfirm';
import { DrawingLink } from './DrawingLink';
import { ConfirmDrawingButton } from './ConfirmDrawingButton';

export interface ApprovedCellData {
  drawingNo: string | null;
  revision: string | null;
  ref: string | null;
  href: string | null;
  state: 'AVAILABLE' | 'AWAITING_FILE' | 'MISSING';
  /** Older revisions on file, newest first (shown "Superseded"). */
  superseded?: { revision: string; href: string }[];
  /** Client files attached to the mark "to confirm" (drawing no. / revision not clear). */
  toConfirm?: ToConfirmFile[];
  /** A to-confirm client file approved for this mark: "confirmed by validation: <validator> <date>" (fix 10-12-2026). */
  confirmed?: string | null;
}

/** Link of the approved drawing on every line: the sheet, else the approval page (letter, date, upload) of the drawing no. */
export const approvedHref = (a: Pick<ApprovedCellData, 'href' | 'drawingNo'> | null | undefined) => a?.href ?? (a?.drawingNo ? latestLink('APPROVED', a.drawingNo) : null);

/** Upload page of the Approved Drawing Library (the "upload" link beside a drawing no.). */
export const uploadHref = (drawingNo: string | null | undefined) => `/admin/drawings?upload=${encodeURIComponent(drawingNo ?? '')}`;

/** Older revisions of the shown drawing: grey links marked "Superseded" (Puja 10-12-2026). */
function Superseded({ list }: { list?: { revision: string; href: string }[] }) {
  if (!list?.length) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
      {list.map((s) => (
        <a key={s.revision} href={s.href} target="_blank" rel="noreferrer" className="hover:underline" title="Older revision – superseded, for reference only">
          r{s.revision} Superseded
        </a>
      ))}
    </span>
  );
}

/**
 * Client files attached to the mark while their drawing no. / revision is not clear (Puja 10-12-2026): amber link
 * "Approved drawing (to confirm) – <file>" so the shop floor and QC can open it next to the part drawing, with
 * "Confirm drawing no. / rev" (Admin or BOM owner). Never counted as the approved drawing until confirmed.
 */
export function ToConfirmLinks({ files }: { files?: ToConfirmFile[] }) {
  if (!files?.length) return null;
  return (
    <span className="flex flex-col gap-0.5">
      {files.map((f) => (
        <span key={f.fileId} className="inline-flex flex-wrap items-center gap-1 text-amber-800">
          <DrawingLink href={f.href} title={`Client drawing attached to confirm: ${f.why}`}>
            <span className="text-amber-800">Approved drawing (to confirm) – {f.fileName}</span>
          </DrawingLink>
          {f.scope === 'ORDER' && <span className="text-[10px] text-amber-700">(order-level, to confirm)</span>}
          <ConfirmDrawingButton fileId={f.fileId} fileName={f.fileName} hint={f.hint} />
        </span>
      ))}
    </span>
  );
}

/**
 * "Approved drawing" link next to a production drawing (Puja 01-12-2026, message 7): drawing no., revision and
 * approval reference, older revisions marked "Superseded". Approved by the client's letter without the sheet (Puja
 * 07-12-2026) = the same link (opens the approval + upload page) with amber "sheet not uploaded"; red "Approved drawing
 * not available – upload" only when the Drawing No. is not approved at all. Files attached "to confirm" show amber below.
 */
export function ApprovedDrawingCell({ a, compact }: { a: ApprovedCellData | null; compact?: boolean }) {
  const href = approvedHref(a);
  const extra = (
    <>
      <Superseded list={a?.superseded} />
      <ToConfirmLinks files={a?.toConfirm} />
    </>
  );
  // Grandfather of rule 210 (fix 10-12-2026): the client file the mark's part drawing was validated against.
  if (a && a.state === 'AVAILABLE' && a.href && a.confirmed)
    return (
      <span className="inline-flex flex-col gap-0.5">
        <span className="inline-flex flex-wrap items-center gap-1">
          <DrawingLink href={a.href} title="Client drawing whose drawing no. is not clear from the file – approved for this mark because its part drawing was validated against it">
            Approved drawing – {a.drawingNo} r{a.revision ?? '0'}
          </DrawingLink>
          <span className="text-slate-500">({a.confirmed})</span>
        </span>
        {extra}
      </span>
    );
  if (a && a.state === 'AVAILABLE' && a.href)
    return (
      <span className="inline-flex flex-col gap-0.5">
        <span className="inline-flex flex-wrap items-center gap-1">
          <DrawingLink href={a.href} title="Approved drawing (latest approved revision)">
            Approved drawing {a.drawingNo} r{a.revision ?? '0'}
          </DrawingLink>
          {!compact && a.ref && <span className="text-slate-500">({a.ref})</span>}
        </span>
        {extra}
      </span>
    );
  if (a && approvedByLetter(a) && href)
    return (
      <span className="inline-flex flex-col gap-0.5">
        <span className="inline-flex flex-wrap items-center gap-1">
          <DrawingLink href={href} title={`Approved (${a.ref ?? 'master'}); the approved sheet is not uploaded yet – the link shows the approval and the upload link.`}>
            Approved drawing {a.drawingNo} r{a.revision ?? '0'}
          </DrawingLink>
          {!compact && a.ref && <span className="text-slate-500">({a.ref})</span>}
          <a href={uploadHref(a.drawingNo)} className="text-amber-700 underline">
            sheet not uploaded – upload
          </a>
        </span>
        {extra}
      </span>
    );
  return (
    <span className="inline-flex flex-col gap-0.5">
      <span className="font-semibold text-rose-700" title={a?.state === 'AWAITING_FILE' ? `In the approved drawing master (rev ${a.revision ?? '-'}) without an approval letter; the sheet is not uploaded.` : 'No approved drawing for this Drawing No.'}>
        {href ? (
          <a href={href} target="_blank" rel="noreferrer" className="underline">
            Approved drawing not available ({a?.drawingNo})
          </a>
        ) : (
          'Approved drawing not available'
        )}{' '}
        –{' '}
        <a href={uploadHref(a?.drawingNo)} className="underline">
          upload
        </a>
      </span>
      {extra}
    </span>
  );
}
