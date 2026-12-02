/**
 * Lead intake (Puja 01-12-2026, 7D phase 1; WP12 r3). Pure module – no network here.
 * Leads from IndiaMART (Lead Manager "Pull API", CRM listing v2), TradeIndia (My Inquiry API) and the
 * website form become Enquiries (enquiry_intakes BACKLOG rows) tagged by source. Keys only from env:
 *   IndiaMART  INDIAMART_CRM_KEY                       (glusr_crm_key from Lead Manager > Import/Export > Pull API)
 *   TradeIndia TRADEINDIA_USER_ID, TRADEINDIA_PROFILE_ID, TRADEINDIA_KEY
 *   Website    WEBSITE_LEAD_KEY                        (shared secret the website form posts with, header x-lead-key)
 * A source runs only when its key is set AND lead_sources.enabled is on (default off).
 */

export const LEAD_SOURCES = ['INDIAMART', 'TRADEINDIA', 'WEBSITE'] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
export const LEAD_SOURCE_LABEL: Record<LeadSource, string> = { INDIAMART: 'IndiaMART', TRADEINDIA: 'TradeIndia', WEBSITE: 'Website form' };
export const isLeadSource = (v: unknown): v is LeadSource => typeof v === 'string' && (LEAD_SOURCES as readonly string[]).includes(v);

/** Env variables each source needs (names only – values never leave the server). */
export const LEAD_ENV: Record<LeadSource, string[]> = {
  INDIAMART: ['INDIAMART_CRM_KEY'],
  TRADEINDIA: ['TRADEINDIA_USER_ID', 'TRADEINDIA_PROFILE_ID', 'TRADEINDIA_KEY'],
  WEBSITE: ['WEBSITE_LEAD_KEY'],
};

const clean = (v: string | undefined) => (v || '').replace(/^["']|["']$/g, '').trim();
export function sourceConfigured(src: LeadSource, env: Record<string, string | undefined>): { ok: boolean; missing: string[] } {
  const missing = LEAD_ENV[src].filter((k) => !clean(env[k]));
  return { ok: !missing.length, missing };
}

export interface Lead {
  source: LeadSource;
  externalId: string;
  receivedAt: Date | null;
  senderName: string | null;
  company: string | null;
  mobile: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  product: string | null;
  qtyText: string | null;
  message: string | null;
  utmSource: string | null;
  utmCampaign: string | null;
  raw: unknown;
}

const s = (v: unknown, max = 500): string | null => {
  if (v === null || v === undefined) return null;
  const t = String(v).replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};

// ------------------------------------------------------------------ IndiaMART

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** IndiaMART time parameter, IST: "DD-Mon-YYYYHH:MM:SS" (format of the Pull API documentation). */
export function indiaMartTime(d: Date): string {
  const i = new Date(d.getTime() + 5.5 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(i.getUTCDate())}-${MON[i.getUTCMonth()]}-${i.getUTCFullYear()}${p(i.getUTCHours())}:${p(i.getUTCMinutes())}:${p(i.getUTCSeconds())}`;
}

/** IndiaMART allows at most a 7-day window per call (and one call per 5 minutes). */
export const INDIAMART_MAX_WINDOW_H = 7 * 24;

export function indiaMartUrl(key: string, from: Date, to: Date, base = 'https://mapi.indiamart.com/wservce/crm/crmListing/v2/'): string {
  const q = new URLSearchParams({ glusr_crm_key: key, start_time: indiaMartTime(from), end_time: indiaMartTime(to) });
  return `${base}?${q.toString()}`;
}

/** "2026-12-02 10:15:00" (IST) -> Date. */
function istDate(v: unknown): Date | null {
  const t = s(v, 40);
  if (!t) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(t);
  if (m) return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? '00'}+05:30`);
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** IndiaMART response { CODE, STATUS, MESSAGE, TOTAL_RECORDS, RESPONSE: [...] } -> leads, or an error text. */
export function parseIndiaMart(body: unknown): { leads: Lead[]; error: string | null } {
  const b = (body ?? {}) as { CODE?: number | string; STATUS?: string; MESSAGE?: string; RESPONSE?: unknown };
  const code = Number(b.CODE);
  if (code && code !== 200) return { leads: [], error: `IndiaMART ${code}: ${s(b.MESSAGE, 300) ?? b.STATUS ?? 'error'}` };
  if (b.STATUS && String(b.STATUS).toUpperCase() === 'FAILURE') return { leads: [], error: `IndiaMART: ${s(b.MESSAGE, 300) ?? 'failure'}` };
  const rows = Array.isArray(b.RESPONSE) ? (b.RESPONSE as Record<string, unknown>[]) : [];
  const leads: Lead[] = [];
  for (const r of rows) {
    const id = s(r.UNIQUE_QUERY_ID, 100);
    if (!id) continue;
    leads.push({
      source: 'INDIAMART',
      externalId: id,
      receivedAt: istDate(r.QUERY_TIME),
      senderName: s(r.SENDER_NAME, 200),
      company: s(r.SENDER_COMPANY, 300),
      mobile: s(r.SENDER_MOBILE, 40) ?? s(r.SENDER_MOBILE_ALT, 40) ?? s(r.SENDER_PHONE, 40),
      email: s(r.SENDER_EMAIL, 200) ?? s(r.SENDER_EMAIL_ALT, 200),
      city: s(r.SENDER_CITY, 100),
      state: s(r.SENDER_STATE, 100),
      product: s(r.QUERY_PRODUCT_NAME, 300) ?? s(r.QUERY_MCAT_NAME, 300) ?? s(r.SUBJECT, 300),
      qtyText: null,
      message: s(r.QUERY_MESSAGE, 4000),
      utmSource: 'indiamart',
      utmCampaign: s(r.QUERY_TYPE, 20),
      raw: r,
    });
  }
  return { leads, error: null };
}

// ------------------------------------------------------------------ TradeIndia

const ymdIst = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

export function tradeIndiaUrl(cfg: { userId: string; profileId: string; key: string }, from: Date, to: Date, base = 'https://www.tradeindia.com/utils/my_inquiry.html'): string {
  const q = new URLSearchParams({ userid: cfg.userId, profile_id: cfg.profileId, key: cfg.key, from_date: ymdIst(from), to_date: ymdIst(to) });
  return `${base}?${q.toString()}`;
}

/** TradeIndia returns an array of inquiries (or { error / message }). */
export function parseTradeIndia(body: unknown): { leads: Lead[]; error: string | null } {
  if (!Array.isArray(body)) {
    const b = (body ?? {}) as Record<string, unknown>;
    const msg = s(b.error, 300) ?? s(b.message, 300) ?? s(b.Error, 300);
    return { leads: [], error: msg ? `TradeIndia: ${msg}` : null };
  }
  const leads: Lead[] = [];
  for (const r of body as Record<string, unknown>[]) {
    const id = s(r.rfi_id, 100) ?? s(r.inquiry_id, 100);
    if (!id) continue;
    const when = s(r.generated_date, 20) ? istDate(`${s(r.generated_date, 20)} ${s(r.generated_time, 20) ?? '00:00:00'}`) : istDate(r.generated);
    leads.push({
      source: 'TRADEINDIA',
      externalId: id,
      receivedAt: when,
      senderName: s(r.sender_name, 200),
      company: s(r.sender_co, 300),
      mobile: s(r.sender_mobile, 40) ?? s(r.landline_number, 40),
      email: s(r.sender_email, 200),
      city: s(r.sender_city, 100),
      state: s(r.sender_state, 100),
      product: s(r.product_name, 300) ?? s(r.subject, 300),
      qtyText: s(r.quantity, 100),
      message: s(r.message, 4000),
      utmSource: 'tradeindia',
      utmCampaign: s(r.inquiry_type, 30),
      raw: r,
    });
  }
  return { leads, error: null };
}

// ------------------------------------------------------------------ Website form

/**
 * Website form post: { id?, name, company?, mobile?, email?, city?, state?, product?, qty?, message?,
 * utm_source?, utm_campaign? }. Needs a name and a mobile or an email. id = the form's own entry id
 * (else a hash of the contents, so a re-post is not a second lead).
 */
export function parseWebsiteLead(body: unknown, now = new Date()): { lead: Lead | null; error: string | null } {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = s(b.name, 200);
  const mobile = s(b.mobile, 40) ?? s(b.phone, 40);
  const email = s(b.email, 200);
  if (!name) return { lead: null, error: 'name is required' };
  if (!mobile && !email) return { lead: null, error: 'mobile or email is required' };
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { lead: null, error: 'email is not valid' };
  const message = s(b.message, 4000);
  const product = s(b.product, 300);
  const id = s(b.id, 100) ?? `h${simpleHash([name, mobile, email, product, message].join('|'))}`;
  return {
    lead: {
      source: 'WEBSITE',
      externalId: id,
      receivedAt: now,
      senderName: name,
      company: s(b.company, 300),
      mobile,
      email,
      city: s(b.city, 100),
      state: s(b.state, 100),
      product,
      qtyText: s(b.qty, 100),
      message,
      utmSource: s(b.utm_source, 60),
      utmCampaign: s(b.utm_campaign, 100),
      raw: b,
    },
    error: null,
  };
}

function simpleHash(t: string): string {
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// ------------------------------------------------------------------ common

/** Pull window: from the last successful pull (minus a small overlap) to now, at most maxHours. */
export function pullWindow(lastUntil: Date | null, now: Date, firstHours: number, maxHours: number): { from: Date; to: Date } {
  const overlap = 10 * 60_000;
  const earliest = now.getTime() - maxHours * 3600_000;
  const from = lastUntil ? Math.max(lastUntil.getTime() - overlap, earliest) : now.getTime() - Math.min(firstHours, maxHours) * 3600_000;
  return { from: new Date(from), to: now };
}

/** Same person asking again: mobile (last 10 digits) or e-mail. */
export function contactKey(l: Pick<Lead, 'mobile' | 'email'>): string | null {
  const m = (l.mobile ?? '').replace(/\D/g, '').slice(-10);
  if (m.length === 10) return `m:${m}`;
  const e = (l.email ?? '').trim().toLowerCase();
  return e ? `e:${e}` : null;
}

/** Social post id from a tracked link campaign "post-<id>" (see trackedLink). */
export function postIdFromCampaign(c: string | null): number | null {
  const m = /^post-(\d+)$/.exec((c ?? '').trim());
  return m ? Number(m[1]) : null;
}

/** The enquiry row a lead becomes (BACKLOG – the docket number is only taken on Admin approval). */
export function leadToEnquiry(l: Lead) {
  const label = LEAD_SOURCE_LABEL[l.source];
  const who = [l.senderName, l.mobile, l.email].filter(Boolean).join(' · ');
  return {
    threadRef: `lead:${l.source}:${l.externalId}`.slice(0, 200),
    classification: 'ENQUIRY',
    status: 'BACKLOG',
    subject: `[${label}] ${l.product ?? 'Enquiry'}`.slice(0, 500),
    sender: `${label} – ${who}`.slice(0, 300),
    mailDate: l.receivedAt,
    partyName: (l.company ?? l.senderName)?.slice(0, 300) ?? null,
    extracted: {
      source: l.source,
      party: l.company ?? l.senderName,
      contact: { name: l.senderName, mobile: l.mobile, email: l.email, city: l.city, state: l.state },
      deliveryState: l.state,
      items: l.product ? [{ description: l.product, qty: l.qtyText }] : [],
      notes: l.message,
    },
    error: l.product ? null : 'No item list in the lead – call the party for the BOQ',
  };
}

/** Weekly channel stats: leads per source / per utm source in the last 7 days, and how many became dockets. */
export function weeklyLeadStats(rows: { source: string; utmSource: string | null; receivedAt: Date | null; createdAt: Date; docket: boolean; status: string }[], now = new Date()) {
  const since = now.getTime() - 7 * 86_400_000;
  const recent = rows.filter((r) => (r.receivedAt ?? r.createdAt).getTime() >= since && r.status !== 'DUPLICATE');
  const by = new Map<string, { leads: number; dockets: number }>();
  for (const r of recent) {
    const k = r.source === 'WEBSITE' && r.utmSource ? `WEBSITE/${r.utmSource.toLowerCase()}` : r.source;
    const x = by.get(k) ?? { leads: 0, dockets: 0 };
    x.leads++;
    if (r.docket) x.dockets++;
    by.set(k, x);
  }
  return { total: recent.length, channels: [...by.entries()].map(([channel, v]) => ({ channel, ...v })).sort((a, b) => b.leads - a.leads) };
}
