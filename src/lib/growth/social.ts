// Growth – social media drafts, compliance check, posters (OpenAI image API request builder,
// spend ledger, brand overlay), vendor registration validity, tender awards.
// Puja 01-12-2026 (7D, final mail 02-12-2026). Pure module: no server imports, no network.

export const PLATFORMS = ['LINKEDIN', 'FACEBOOK', 'INSTAGRAM', 'GBP', 'WHATSAPP', 'YOUTUBE'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_LABEL: Record<Platform, string> = {
  LINKEDIN: 'LinkedIn page',
  FACEBOOK: 'Facebook (phase 2)',
  INSTAGRAM: 'Instagram (phase 2)',
  GBP: 'Google Business Profile',
  WHATSAPP: 'WhatsApp Business',
  YOUTUBE: 'YouTube (phase 2)',
};
/** Max characters per platform (drafts longer than this fail the check). */
export const PLATFORM_MAX: Record<Platform, number> = { LINKEDIN: 3000, FACEBOOK: 5000, INSTAGRAM: 2200, GBP: 1500, WHATSAPP: 1000, YOUTUBE: 5000 };

export const POST_STATUSES = ['DRAFT', 'CHECK_FAILED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'QUEUED', 'PUBLISHED'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export interface ComplianceInput {
  platform: Platform;
  body: string;
  /** Client / party names known to the app (customer master, order clients). */
  clientNames: string[];
  /** Clients whose name may be used ("reference allowed" on the credential). */
  referenceAllowed: string[];
  /** Words that must never appear (growth_settings.social_banned_words, default "laser"). */
  banned: string[];
  /** The post must carry our own brand (growth_settings.brand_name). */
  brandName: string;
}
export interface ComplianceIssue {
  code: 'BANNED_WORD' | 'CLIENT_NAME' | 'NO_BRAND' | 'DRAWING_NO' | 'VEHICLE_NO' | 'TOO_LONG' | 'EMPTY';
  message: string;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (w: string) => new RegExp(`(^|[^a-z0-9])${esc(w.toLowerCase())}([^a-z0-9]|$)`, 'i');

// Drawing numbers (e.g. "Dwg No. CB/531/AD-01", "DRG-1234") and Indian vehicle numbers (WB 23 AB 1234).
const DRAWING_RE = /\b(dwg|drg|drawing)\s*(no\.?|number|#)?\s*[:\-]?\s*[a-z0-9/\-]{3,}/i;
const DOCKET_DRAWING_RE = /\bCB\/\d+\/[A-Z]{1,3}-\d+/i;
const VEHICLE_RE = /\b[A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{1,3}[\s-]?\d{4}\b/;

/**
 * Compliance check before Puja's approval: Ceebuild only (our brand present, no "Laser"), no client
 * name unless reference allowed, no drawing / vehicle numbers in the text (photos are blurred by hand).
 */
export function complianceCheck(x: ComplianceInput): ComplianceIssue[] {
  const out: ComplianceIssue[] = [];
  const body = x.body.trim();
  if (!body) return [{ code: 'EMPTY', message: 'The post has no text.' }];
  for (const b of x.banned.map((s) => s.trim()).filter(Boolean)) {
    if (word(b).test(body)) out.push({ code: 'BANNED_WORD', message: `"${b}" must not appear in a Ceebuild post.` });
  }
  const allowed = new Set(x.referenceAllowed.map((s) => s.trim().toLowerCase()));
  const seen = new Set<string>();
  for (const c of x.clientNames.map((s) => s.trim()).filter((s) => s.length >= 4)) {
    const k = c.toLowerCase();
    if (seen.has(k) || allowed.has(k)) continue;
    seen.add(k);
    if (x.banned.some((b) => b.trim() && k.includes(b.trim().toLowerCase()))) continue; // already flagged as banned
    if (word(c).test(body)) out.push({ code: 'CLIENT_NAME', message: `Client name "${c}" is not marked "reference allowed".` });
  }
  if (x.brandName.trim() && !body.toLowerCase().includes(x.brandName.trim().toLowerCase())) out.push({ code: 'NO_BRAND', message: `The post must name ${x.brandName.trim()}.` });
  if (DRAWING_RE.test(body) || DOCKET_DRAWING_RE.test(body)) out.push({ code: 'DRAWING_NO', message: 'Drawing number in the text – remove it.' });
  if (VEHICLE_RE.test(body)) out.push({ code: 'VEHICLE_NO', message: 'Vehicle number in the text – remove it.' });
  if (body.length > PLATFORM_MAX[x.platform]) out.push({ code: 'TOO_LONG', message: `Longer than ${PLATFORM_MAX[x.platform]} characters for ${PLATFORM_LABEL[x.platform]}.` });
  return out;
}

/** Status a draft moves to after the check: failed -> CHECK_FAILED (edit and re-check), else PENDING_APPROVAL (Puja). */
export const statusAfterCheck = (issues: ComplianceIssue[]): PostStatus => (issues.length ? 'CHECK_FAILED' : 'PENDING_APPROVAL');

/** Allowed status moves (approval by Puja / backup; publishing only through the queue). */
export function canMove(from: string, to: PostStatus): boolean {
  const next: Record<string, PostStatus[]> = {
    DRAFT: ['CHECK_FAILED', 'PENDING_APPROVAL'],
    CHECK_FAILED: ['CHECK_FAILED', 'PENDING_APPROVAL'],
    PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'CHECK_FAILED'],
    REJECTED: ['CHECK_FAILED', 'PENDING_APPROVAL'],
    APPROVED: ['QUEUED'],
    QUEUED: ['PUBLISHED', 'APPROVED'],
    PUBLISHED: [],
  };
  return (next[from] ?? []).includes(to);
}

/** Tracked link: our URL + utm tags per platform / post (leads come back tagged by source). */
export function trackedLink(url: string, platform: Platform, postId: number): string {
  if (!url.trim()) return '';
  const u = url.trim();
  const sep = u.includes('?') ? '&' : '?';
  return `${u}${sep}utm_source=${platform.toLowerCase()}&utm_medium=social&utm_campaign=post-${postId}`;
}

// ---------------------------------------------------------------- posters (OpenAI image API)

export interface PosterSettings {
  model: string; // growth_settings.poster_model (gpt-image-1)
  size: string; // 1024x1024
  quality: string; // low | medium | high
  usdPerImage: number; // growth_settings.poster_usd_per_image
  usdInr: number; // growth_settings.usd_inr
  monthlyCapRs: number | null; // null = cap not set (pending input) -> posters blocked
}
export interface PosterBrief {
  purpose: 'OUR_WORK' | 'GENERIC';
  brief: string;
  options: number;
  /** "Our work" posters: real factory / dispatch photo to enhance (S3 key). */
  photoKey?: string | null;
}

/**
 * Request body for POST https://api.openai.com/v1/images/generations (or /images/edits for an
 * "our work" photo). Logo, name, contact and tagline are NEVER asked from the AI: the prompt says
 * "no text, no logos" and the brand template is overlaid afterwards.
 */
export function buildPosterRequest(b: PosterBrief, s: PosterSettings): { endpoint: 'generations' | 'edits'; body: Record<string, unknown> } {
  const n = Math.min(3, Math.max(1, Math.round(b.options || 2)));
  const guard =
    b.purpose === 'OUR_WORK'
      ? 'Enhance the supplied real factory / dispatch photograph only (lighting, sharpness, background clean-up). Do not add, remove or invent any structure, product, person or vehicle. Blur any drawing number or vehicle number plate.'
      : 'Industrial steel fabrication / hot-dip galvanised structures for power utilities, realistic photographic style. Do not show any company name, client name or vehicle number.';
  const prompt = `${guard} No text, no letters, no logos (the brand strip is added separately). Leave the bottom 18% of the image plain for the brand strip. Brief: ${b.brief.trim().slice(0, 800)}`;
  const body: Record<string, unknown> = { model: s.model, prompt, n, size: s.size, quality: s.quality };
  return { endpoint: b.purpose === 'OUR_WORK' && b.photoKey ? 'edits' : 'generations', body };
}

export const posterCostRs = (images: number, s: Pick<PosterSettings, 'usdPerImage' | 'usdInr'>) => Math.round(images * s.usdPerImage * s.usdInr * 100) / 100;

/** Spend cap: allowed only when a cap is set and this month's spend + this request stays within it. */
export function spendCheck(monthSpentRs: number, requestRs: number, capRs: number | null): { ok: boolean; reason: string | null; leftRs: number | null } {
  if (capRs === null || capRs <= 0) return { ok: false, reason: 'Monthly poster spend cap not set (pending input – Admin → Growth settings).', leftRs: null };
  const left = Math.round((capRs - monthSpentRs) * 100) / 100;
  if (monthSpentRs + requestRs > capRs) return { ok: false, reason: `Monthly cap Rs ${capRs} would be crossed (spent Rs ${monthSpentRs}, this request Rs ${requestRs}).`, leftRs: left };
  return { ok: true, reason: null, leftRs: left };
}

export interface BrandTemplate {
  companyName: string;
  tagline: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  primaryColor: string;
  textColor: string;
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Brand overlay (SVG) drawn over the AI image: a strip at the bottom with the company name, tagline
 * and contact; the logo image (S3) is placed at `logoBox` by the renderer. Missing fields show
 * "(pending)" so an incomplete template is visible, never invented.
 */
export function brandOverlaySvg(t: BrandTemplate, width: number, height: number, imageHref: string | null = null): { svg: string; logoBox: { x: number; y: number; w: number; h: number } } {
  const stripH = Math.round(height * 0.18);
  const y0 = height - stripH;
  const pad = Math.round(width * 0.03);
  const logoBox = { x: pad, y: y0 + Math.round(stripH * 0.15), w: Math.round(stripH * 0.7), h: Math.round(stripH * 0.7) };
  const tx = logoBox.x + logoBox.w + pad;
  const contact = [t.phone, t.email, t.website].filter(Boolean).join('  |  ') || '(contact pending)';
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    imageHref ? `<image href="${xml(imageHref)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>` : '',
    `<rect x="0" y="${y0}" width="${width}" height="${stripH}" fill="${xml(t.primaryColor)}" opacity="0.92"/>`,
    `<rect data-slot="logo" x="${logoBox.x}" y="${logoBox.y}" width="${logoBox.w}" height="${logoBox.h}" fill="#ffffff" opacity="0.15"/>`,
    `<text x="${tx}" y="${y0 + Math.round(stripH * 0.38)}" font-family="Helvetica, Arial, sans-serif" font-size="${Math.round(stripH * 0.24)}" font-weight="700" fill="${xml(t.textColor)}">${xml(t.companyName)}</text>`,
    `<text x="${tx}" y="${y0 + Math.round(stripH * 0.62)}" font-family="Helvetica, Arial, sans-serif" font-size="${Math.round(stripH * 0.15)}" fill="${xml(t.textColor)}">${xml(t.tagline ?? '(tagline pending)')}</text>`,
    `<text x="${tx}" y="${y0 + Math.round(stripH * 0.86)}" font-family="Helvetica, Arial, sans-serif" font-size="${Math.round(stripH * 0.12)}" fill="${xml(t.textColor)}">${xml(contact)}</text>`,
    `</svg>`,
  ].join('');
  return { svg, logoBox };
}

// ---------------------------------------------------------------- vendor registration validity

export type ValidityState = 'NO_DATE' | 'VALID' | 'DUE' | 'EXPIRED';
export function validityState(validTo: string | null, today: string, alertDays: number): { state: ValidityState; daysLeft: number | null } {
  if (!validTo) return { state: 'NO_DATE', daysLeft: null };
  const d = Math.round((Date.parse(`${validTo}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return { state: d < 0 ? 'EXPIRED' : d <= alertDays ? 'DUE' : 'VALID', daysLeft: d };
}

// ---------------------------------------------------------------- prospects

export const PROSPECT_STAGES = ['IDENTIFIED', 'CONTACTED', 'VENDOR_REGISTRATION', 'APPROVED_VENDOR', 'FIRST_ENQUIRY', 'FIRST_ORDER'] as const;
export type ProspectStage = (typeof PROSPECT_STAGES)[number];
export const PROSPECT_STAGE_LABEL: Record<ProspectStage, string> = {
  IDENTIFIED: 'Identified',
  CONTACTED: 'Contacted',
  VENDOR_REGISTRATION: 'Vendor registration',
  APPROVED_VENDOR: 'Approved vendor',
  FIRST_ENQUIRY: 'First enquiry',
  FIRST_ORDER: 'First order',
};
export const PROSPECT_KINDS = ['EPC', 'UTILITY', 'OEM', 'OTHER'] as const;

/** Normalised key for de-duplicating prospects / tender winners ("M/s ABC Infra Pvt. Ltd." = "abc infra"). */
export function companyKey(name: string | null | undefined): string {
  return String(name ?? '')
    .toLowerCase()
    .replace(/^m\/s\.?\s*/, '')
    .replace(/\b(private|pvt|limited|ltd|llp|co|company|corporation|corp|inc)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------- tender awards (n8n AI scan)

export interface TenderAwardIn {
  source?: unknown;
  tenderNo?: unknown;
  utility?: unknown;
  state?: unknown;
  title?: unknown;
  awardedTo?: unknown;
  value?: unknown;
  awardDate?: unknown;
  url?: unknown;
  summary?: unknown;
}
export interface TenderAward {
  source: string;
  tenderNo: string;
  utility: string | null;
  state: string | null;
  title: string;
  awardedTo: string;
  valueRs: number | null;
  awardDate: string | null;
  url: string | null;
  structureHeavy: boolean;
}

const s = (v: unknown, max = 500) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');

/** Structure-heavy work keywords (growth_settings.tender_keywords). */
export function isStructureHeavy(text: string, keywords: string[]): boolean {
  const t = text.toLowerCase();
  return keywords.some((k) => k.trim() && t.includes(k.trim().toLowerCase()));
}

/** Validate one award posted by n8n; null = rejected (no tender no. / winner / title). */
export function normaliseAward(x: TenderAwardIn, keywords: string[]): TenderAward | null {
  const tenderNo = s(x.tenderNo, 200);
  const awardedTo = s(x.awardedTo, 300);
  const title = s(x.title, 1000);
  if (!tenderNo || !awardedTo || !title) return null;
  const v = typeof x.value === 'number' ? x.value : Number(String(x.value ?? '').replace(/[^0-9.]/g, ''));
  const d = s(x.awardDate, 10);
  return {
    source: s(x.source, 100) || 'n8n',
    tenderNo,
    utility: s(x.utility, 200) || null,
    state: s(x.state, 100) || null,
    title,
    awardedTo,
    valueRs: Number.isFinite(v) && v > 0 ? v : null,
    awardDate: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null,
    url: /^https?:\/\//.test(s(x.url, 1000)) ? s(x.url, 1000) : null,
    structureHeavy: isStructureHeavy(`${title} ${s(x.summary, 2000)}`, keywords),
  };
}
