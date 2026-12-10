import { approvalRefText, approvedByLetter, type ApprovedRef } from './approvedRef';
import { latestLink } from './links';
import type { ToConfirmFile } from './toConfirm';
import type { JobCardApproved } from '@/modules/production/jobTypes';

// Approved drawing of a mark as printed on the factory job card next to its part drawing (Puja 10-12-2026). Pure.

const upload = (no: string | null | undefined) => `/admin/drawings?upload=${encodeURIComponent(no ?? '')}`;

export function jobCardApproved(m: { drawingNo: string | null; ref: ApprovedRef | null; toConfirm: ToConfirmFile[] } | null): JobCardApproved | null {
  if (!m) return null;
  const r = m.ref;
  const toConfirm = m.toConfirm.map((f) => ({ fileName: f.fileName, href: f.href, orderLevel: f.scope === 'ORDER' }));
  const superseded = r?.superseded ?? [];
  // A client file confirmed for the mark by the validation of its part drawing (grandfather of rule 210, fix 10-12-2026).
  if (r && r.state === 'AVAILABLE' && r.href && r.confirmed)
    return { label: `Approved drawing – ${r.drawingNo} r${r.revision ?? '0'} (${r.confirmed})`, href: r.href, state: 'AVAILABLE', uploadHref: upload(r.drawingNo), superseded, toConfirm };
  if (r && r.state === 'AVAILABLE' && r.href) {
    const ref = approvalRefText(r);
    return { label: `Approved drawing ${r.drawingNo} r${r.revision ?? '0'}${ref ? ` (${ref})` : ''}`, href: r.href, state: 'AVAILABLE', uploadHref: upload(r.drawingNo), superseded, toConfirm };
  }
  if (r && approvedByLetter({ ...r, ref: approvalRefText(r) })) {
    return { label: `Approved drawing ${r.drawingNo} r${r.revision ?? '0'} (${approvalRefText(r) ?? 'letter'}) – sheet not uploaded`, href: latestLink('APPROVED', r.drawingNo), state: 'LETTER', uploadHref: upload(r.drawingNo), superseded, toConfirm };
  }
  const no = r?.drawingNo || m.drawingNo;
  return { label: `Approved drawing not available${no ? ` (${no})` : ''}`, href: no ? latestLink('APPROVED', no) : null, state: 'MISSING', uploadHref: upload(no), superseded, toConfirm };
}
