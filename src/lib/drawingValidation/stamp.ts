// Stamps on generated GA / part drawings (spec section 2, 02-12-2026 r2).
//  - Order setting "Our drawings need client approval": No = the GA prints WITHOUT the "submitted for
//    approval" stamp and the client approval box (internal production drawing); Yes (or not set) = with.
//  - Factory stamp on every generated part / GA drawing: "FOR FACTORY VALIDATION" until Satya validates,
//    then "APPROVED FOR PRODUCTION – validated by <name>, <date / time>" + his remarks.
// Choice is pure (tested); the overlay is pdf-lib on the stored PDF bytes (the stored file stays unstamped,
// so the stamp always shows the validation state at the time of printing).

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { safeText } from '@/lib/fabdrawing/primitives';

export interface GaPrintOptions {
  /** "SUBMITTED FOR APPROVAL – NOT APPROVED" stamp. */
  submittedForApproval: boolean;
  /** Blank client / department approval box in the title column. */
  clientApprovalBox: boolean;
}

/** null (setting not made yet) keeps the client-approval print: nothing is printed as internal by default. */
export function gaPrintOptions(needsClientApproval: boolean | null | undefined): GaPrintOptions {
  const yes = needsClientApproval !== false;
  return { submittedForApproval: yes, clientApprovalBox: yes };
}

export type FactoryStampKind = 'FOR_VALIDATION' | 'APPROVED' | 'VALIDATED_AWAITING_CLIENT' | 'VALIDATED_HOLES_MISSING' | 'SUPERSEDED';
export interface FactoryStamp {
  kind: FactoryStampKind;
  /** First line big, the rest small. */
  lines: string[];
}

export interface ValidationInfo {
  status: string;
  by: string | null;
  at: Date | string | null;
  remarks: string | null;
}

/** DD-MM-YYYY HH:mm in India time. */
export function istDateTime(d: Date | string): string {
  const t = new Date(typeof d === 'string' ? d : d.getTime());
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(t);
  const g = (k: string) => p.find((x) => x.type === k)?.value ?? '';
  return `${g('day')}-${g('month')}-${g('year')} ${g('hour')}:${g('minute')}`;
}

/**
 * The factory stamp of a drawing. A GA that still needs the client's approval (setting Yes / not set and
 * the client has not approved it) is never stamped "approved for production": after Satya it shows
 * "validated by factory – awaiting client approval".
 */
export function factoryStamp(i: { kind: 'PART' | 'GA'; needsClientApproval: boolean | null; clientApproved: boolean; validation: ValidationInfo | null; holesMissing?: boolean }): FactoryStamp {
  const v = i.validation;
  if (v && v.status === 'VALIDATED' && v.by && v.at) {
    const who = `validated by ${v.by}, ${istDateTime(v.at)}`;
    const remarks = v.remarks?.trim() ? [`Remarks: ${v.remarks.trim().slice(0, 160)}`] : [];
    if (i.kind === 'GA' && i.needsClientApproval !== false && !i.clientApproved) return { kind: 'VALIDATED_AWAITING_CLIENT', lines: ['VALIDATED BY FACTORY', `${who} – awaiting client approval, not for production`, ...remarks] };
    // Puja 19-12-2026 (Lanarsy PO 112): a part drawing whose holes were never captured is never "approved for
    // production" – the validation covers section / length only; punching waits for the holes.
    if (i.kind === 'PART' && i.holesMissing) return { kind: 'VALIDATED_HOLES_MISSING', lines: ['HOLES NOT ON DRAWING – HOLD PUNCHING', `${who} (section / length only) – cutting allowed, punching / drilling only after the holes are added`, ...remarks] };
    return { kind: 'APPROVED', lines: ['APPROVED FOR PRODUCTION', who, ...remarks] };
  }
  if (v?.status === 'SUPERSEDED') return { kind: 'SUPERSEDED', lines: ['SUPERSEDED', 'Not for production – a newer revision of this drawing is issued'] };
  const why = v?.status === 'CLARIFICATION_AWAITED' ? 'Clarification awaited from the client – not for production' : v?.status === 'CHANGE_REQUESTED' ? 'Change requested – next revision to follow, not for production' : 'Not for production until validated by the factory (Satya)';
  return { kind: 'FOR_VALIDATION', lines: ['FOR FACTORY VALIDATION', why] };
}

/** Stamp each page (stamp per page index; null = leave the page as is). */
export async function applyFactoryStamps(pdf: Uint8Array, stampFor: (pageIndex: number) => FactoryStamp | null): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const MM = 72 / 25.4;
  doc.getPages().forEach((page, idx) => {
    const st = stampFor(idx);
    if (!st) return;
    const { width, height } = page.getSize();
    const color = st.kind === 'APPROVED' ? rgb(0.05, 0.45, 0.15) : st.kind === 'VALIDATED_AWAITING_CLIENT' || st.kind === 'VALIDATED_HOLES_MISSING' ? rgb(0.75, 0.45, 0.0) : rgb(0.75, 0.1, 0.1);
    const boxW = Math.min(170 * MM, width * 0.5);
    const big = 14;
    const small = 7.5;
    const boxH = 6 * MM + big + (st.lines.length - 1) * (small + 3);
    const x = (width - boxW) / 2;
    const y = height - 12 * MM - boxH;
    page.drawRectangle({ x, y, width: boxW, height: boxH, color: rgb(1, 1, 1), opacity: 0.88, borderColor: color, borderWidth: 1.6 });
    page.drawRectangle({ x: x + 2, y: y + 2, width: boxW - 4, height: boxH - 4, borderColor: color, borderWidth: 0.5 });
    let ty = y + boxH - 3 * MM - big + 2;
    st.lines.forEach((raw, i) => {
      const f = i === 0 ? bold : font;
      const size = i === 0 ? big : small;
      let t = safeText(raw);
      while (t.length > 4 && f.widthOfTextAtSize(t, size) > boxW - 8) t = `${t.slice(0, -2)}…`.replace(/……$/, '…');
      t = safeText(t);
      const w = f.widthOfTextAtSize(t, size);
      page.drawText(t, { x: x + (boxW - w) / 2, y: ty, size, font: f, color });
      ty -= i === 0 ? small + 4 : small + 3;
    });
  });
  return doc.save();
}
