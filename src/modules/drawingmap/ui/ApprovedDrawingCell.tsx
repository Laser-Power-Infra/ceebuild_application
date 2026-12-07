'use client';

import { approvedByLetter } from '@/lib/drawingmap/approvedRef';
import { latestLink } from '@/lib/drawingmap/links';
import { DrawingLink } from './DrawingLink';

export interface ApprovedCellData {
  drawingNo: string | null;
  revision: string | null;
  ref: string | null;
  href: string | null;
  state: 'AVAILABLE' | 'AWAITING_FILE' | 'MISSING';
}

/** Link of the approved drawing on every line: the sheet, else the approval page (letter, date, upload) of the drawing no. */
export const approvedHref = (a: Pick<ApprovedCellData, 'href' | 'drawingNo'> | null | undefined) => a?.href ?? (a?.drawingNo ? latestLink('APPROVED', a.drawingNo) : null);

/**
 * "Approved drawing" link next to a production drawing (Puja 01-12-2026, message 7): drawing no., revision and
 * approval reference. Approved by the client's letter without the sheet (Puja 07-12-2026) = the same link (opens the
 * approval + upload page) with amber "sheet not uploaded"; red "Approved drawing not available" only when the
 * Drawing No. is not approved at all.
 */
export function ApprovedDrawingCell({ a, compact }: { a: ApprovedCellData | null; compact?: boolean }) {
  const href = approvedHref(a);
  if (a && a.state === 'AVAILABLE' && a.href)
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <DrawingLink href={a.href} title="Approved drawing (latest approved revision)">
          Approved drawing {a.drawingNo} r{a.revision ?? '0'}
        </DrawingLink>
        {!compact && a.ref && <span className="text-slate-500">({a.ref})</span>}
      </span>
    );
  if (a && approvedByLetter(a) && href)
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <DrawingLink href={href} title={`Approved (${a.ref ?? 'master'}); the approved sheet is not uploaded yet – the link shows the approval and the upload link.`}>
          Approved drawing {a.drawingNo} r{a.revision ?? '0'}
        </DrawingLink>
        {!compact && a.ref && <span className="text-slate-500">({a.ref})</span>}
        <a href={`/admin/drawings?upload=${encodeURIComponent(a.drawingNo ?? '')}`} className="text-amber-700 underline">
          sheet not uploaded – upload
        </a>
      </span>
    );
  return (
    <span className="font-semibold text-rose-700" title={a?.state === 'AWAITING_FILE' ? `In the approved drawing master (rev ${a.revision ?? '-'}) without an approval letter; the sheet is not uploaded.` : 'No approved drawing for this Drawing No.'}>
      {href ? <a href={href} target="_blank" rel="noreferrer" className="underline">Approved drawing not available ({a?.drawingNo})</a> : 'Approved drawing not available'}
    </span>
  );
}
