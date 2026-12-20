// Enquiries / offers fix 31 (Puja 06-12-2026). Pure (tests/enquiryOfferQueue.test.ts).
// (a) "Approved – not sent": an open enquiry whose offer is approved (BOM check approved, or a quotation approved)
//     but never sent (no SENT offer, no SENT quotation) – shown on top of the Enquiries page and in My tasks.
// (b) One docket = one enquiry: a docket carrying two separate ENQUIRY mails (CEE-000543) is listed for the Admin,
//     who gives one of them its own docket number or marks it the same enquiry (duplicate).
// (c) A PO booked against a docket marks its enquiry PO received (Won).
// (d) "Regret?" batch list: open enquiries past their due date (else received / offer sent), before the auto-close.

export const APPROVED_CHECK = ['APPROVED_AUTO', 'APPROVED_PUJA'] as const;

export interface OfferQueueInput {
  intakeId: number;
  docketId: number | null;
  docketNo: string | null;
  party: string | null;
  subject: string | null;
  status: string;
  outcome: string | null;
  ordered: boolean;
  /** Latest BOM check status of the docket (null = none). */
  checkStatus: string | null;
  /** yyyy-mm-dd of the latest approved quotation snapshot (status APPROVED), null = none. */
  quotationApprovedOn: string | null;
  /** A quotation snapshot or offer_sends row with status SENT exists. */
  sent: boolean;
  /** Latest offer_sends row (WOULD_SEND / HELD / FAILED / CLEARED), for the reason shown. */
  lastSend: { status: string; reason: string | null; at: string } | null;
}

export interface ApprovedNotSent {
  docketId: number;
  docketNo: string | null;
  intakeId: number;
  party: string | null;
  subject: string | null;
  approvedBy: 'BOM_CHECK' | 'QUOTATION';
  checkStatus: string | null;
  /** Send possible (the offer is generated on the latest approved BOM check). */
  canSend: boolean;
  why: string;
}

const isApprovedCheck = (s: string | null) => !!s && (APPROVED_CHECK as readonly string[]).includes(s);

/** Open enquiries with an approved offer never sent; one row per docket (first enquiry of the docket). */
export function approvedNotSent(rows: OfferQueueInput[]): ApprovedNotSent[] {
  const out = new Map<number, ApprovedNotSent>();
  for (const r of [...rows].sort((a, b) => a.intakeId - b.intakeId)) {
    if (!r.docketId || r.outcome || r.ordered || r.sent || r.status === 'ORDER_REQUEST') continue;
    const byCheck = isApprovedCheck(r.checkStatus);
    if (!byCheck && !r.quotationApprovedOn) continue;
    if (out.has(r.docketId)) continue;
    const last = r.lastSend;
    const why = last
      ? `${last.status === 'WOULD_SEND' ? 'Logged "would send" (auto-send is off)' : last.status === 'HELD' ? 'Held' : last.status === 'FAILED' ? 'Mail failed' : last.status}${last.reason ? `: ${last.reason}` : ''}`
      : byCheck
        ? 'BOM check approved – no offer generated yet'
        : `Quotation approved ${r.quotationApprovedOn!.split('-').reverse().join('-')} – BOM check ${r.checkStatus ?? 'not run'}`;
    out.set(r.docketId, {
      docketId: r.docketId,
      docketNo: r.docketNo,
      intakeId: r.intakeId,
      party: r.party,
      subject: r.subject,
      approvedBy: byCheck ? 'BOM_CHECK' : 'QUOTATION',
      checkStatus: r.checkStatus,
      canSend: byCheck,
      why: why.slice(0, 300),
    });
  }
  return [...out.values()].sort((a, b) => String(a.docketNo ?? '').localeCompare(String(b.docketNo ?? '')));
}

// ------------------------------------------------------------------ (b) one docket = one enquiry

export interface DocketIntake {
  id: number;
  docketId: number | null;
  docketNo: string | null;
  status: string;
  classification: string;
  enquiryNo: string | null;
  subject: string | null;
  party: string | null;
  mailDate: string | null;
}

export interface DocketDuplicate {
  docketId: number;
  docketNo: string | null;
  /** The enquiry that keeps the number (the one that created the docket, else the first). */
  keep: DocketIntake;
  /** The other enquiries on the same docket: each needs its own number or "same enquiry". */
  others: DocketIntake[];
}

/** Enquiry mails (CREATED / LINKED, class ENQUIRY) sharing one docket. Amendments / clarifications are not duplicates. */
export function docketDuplicates(rows: DocketIntake[]): DocketDuplicate[] {
  const by = new Map<number, DocketIntake[]>();
  for (const r of rows) {
    if (!r.docketId || r.classification !== 'ENQUIRY' || (r.status !== 'CREATED' && r.status !== 'LINKED')) continue;
    by.set(r.docketId, [...(by.get(r.docketId) ?? []), r]);
  }
  const out: DocketDuplicate[] = [];
  for (const [docketId, rs] of by) {
    if (rs.length < 2) continue;
    const sorted = [...rs].sort((a, b) => Number(b.status === 'CREATED') - Number(a.status === 'CREATED') || a.id - b.id);
    out.push({ docketId, docketNo: sorted[0].docketNo, keep: sorted[0], others: sorted.slice(1) });
  }
  return out.sort((a, b) => String(a.docketNo ?? '').localeCompare(String(b.docketNo ?? '')));
}

/** Upper-case letters / digits of an enquiry no. (null when blank). */
export const enquiryNoKeyOf = (s: string | null | undefined) => {
  const k = String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return k.length >= 3 ? k : null;
};

/**
 * A new ENQUIRY mail matched to a docket only by party / utility / state must not share it when the docket's enquiry
 * has a different enquiry no. (two enquiries, two docket numbers). Same no. or no number on either = may link.
 */
export function differentEnquiryNo(newNo: string | null | undefined, docketNos: (string | null)[]): boolean {
  const k = enquiryNoKeyOf(newNo);
  if (!k) return false;
  const have = docketNos.map(enquiryNoKeyOf).filter((x): x is string => !!x);
  return have.length > 0 && !have.includes(k);
}

// ------------------------------------------------------------------ (c) PO received = Won

/** Outcome note when an order is booked against the enquiry's docket. */
export const wonNote = (poNumber: string, today: string) => `PO received – order ${poNumber} booked (auto) – ${today}`;

/** Enquiries of a docket to mark PO received: ENQUIRY mails on the docket not already PO. */
export function toMarkWon(rows: { id: number; classification: string; status: string; outcome: string | null }[]): number[] {
  return rows.filter((r) => r.outcome !== 'PO' && r.classification === 'ENQUIRY' && (r.status === 'CREATED' || r.status === 'LINKED' || r.status === 'BACKLOG')).map((r) => r.id);
}

// ------------------------------------------------------------------ (d) Regret? batch

export const BATCH_DECISIONS = ['REGRET', 'LOST', 'KEEP_OPEN'] as const;
export type BatchDecision = (typeof BATCH_DECISIONS)[number];

/** yyyy-mm-dd + n days. */
export const addDaysYmd = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** "Keep open" pauses the auto-close: the enquiry gets a full new wait of `days` from today. */
export const keepOpenUntil = (today: string, days: number) => addDaysYmd(today, days);

/** Days left before the auto-close would close it as lost (0 = closes at the next run). */
export const daysToAutoClose = (daysPast: number, limit: number) => Math.max(0, limit - daysPast + 1);

// ------------------------------------------------------------------ (e) offer sent from the mailbox (Puja 20-12-2026)

/**
 * Offers mailed by hand from the Ceebuild mailbox (not through the app's Send) still showed "Approved – not sent".
 * A mail thread proves the offer went out when it carries the app's offer PDF of that docket: a file named
 * "<docket no>_…" or "R<n>_<docket no>_…" (e.g. CEE-000531_INDIA POWER CORPORATION LIMITED.pdf). Rules only, no AI.
 */
export function offerFileInThreads(
  docketNo: string,
  threads: { threadId: string; date: string | null; subject: string | null; files: { name: string }[] }[],
): { threadId: string; date: string | null; subject: string | null; fileName: string } | null {
  const key = docketNo.trim().toUpperCase();
  if (!/^[A-Z]+-\d+$/.test(key)) return null;
  const re = new RegExp(`^(R\\d+_)?${key}(?!\\d)[ _.-]`, 'i');
  const hits = threads
    .map((t) => ({ t, f: t.files.find((f) => re.test(f.name.trim())) }))
    .filter((x) => x.f)
    .sort((a, b) => String(a.t.date ?? '').localeCompare(String(b.t.date ?? '')));
  const h = hits[0];
  return h ? { threadId: h.t.threadId, date: h.t.date, subject: h.t.subject, fileName: h.f!.name } : null;
}
