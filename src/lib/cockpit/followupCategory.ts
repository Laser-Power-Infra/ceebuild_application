// Home cockpit "Follow-ups required" categories (spec §2, Puja 01-12-2026): clients; vendors (RM,
// galvanizers, contractors, transporters, job workers); receivable and payable payments; internal.

export const FOLLOWUP_CATEGORIES = ['CLIENT', 'VENDOR', 'RECEIVABLE', 'PAYABLE', 'INTERNAL'] as const;
export type FollowUpCategory = (typeof FOLLOWUP_CATEGORIES)[number];
export const FOLLOWUP_CATEGORY_LABEL: Record<FollowUpCategory, string> = {
  CLIENT: 'Clients',
  VENDOR: 'Vendors',
  RECEIVABLE: 'Receivable payments',
  PAYABLE: 'Payable payments',
  INTERNAL: 'Internal',
};
export const VENDOR_SUBTYPES = ['RM supplier', 'Galvanizer', 'Contractor', 'Transporter', 'Job worker', 'Other vendor'] as const;
export const isFollowUpCategory = (c: unknown): c is FollowUpCategory => typeof c === 'string' && (FOLLOWUP_CATEGORIES as readonly string[]).includes(c);

/** Category of a follow-up line from its whoType / key (manual lines carry their own: key "fu:<id>:<CAT>"). */
export function followUpCategory(whoType: string, key = ''): FollowUpCategory {
  const m = /^fu:\d+:([A-Z]+)$/.exec(key);
  if (m && isFollowUpCategory(m[1])) return m[1];
  const w = whoType.trim().toLowerCase();
  if (w === 'client' || w === 'customer') return 'CLIENT';
  if (/receivable|collection/.test(w)) return 'RECEIVABLE';
  if (/payable|payment/.test(w)) return 'PAYABLE';
  if (/supplier|vendor|galvani[sz]er|contractor|transporter|job worker|logistics/.test(w)) return 'VENDOR';
  return 'INTERNAL';
}
