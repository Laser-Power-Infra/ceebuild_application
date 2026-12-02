import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import {
  INDIAMART_MAX_WINDOW_H,
  LEAD_SOURCES,
  LEAD_SOURCE_LABEL,
  contactKey,
  indiaMartUrl,
  isLeadSource,
  leadToEnquiry,
  parseIndiaMart,
  parseTradeIndia,
  postIdFromCampaign,
  pullWindow,
  sourceConfigured,
  tradeIndiaUrl,
  weeklyLeadStats,
  type Lead,
  type LeadSource,
} from '@/lib/growth/leads';
import { logEdit } from './settings';

// Lead intake (WP12 r3): IndiaMART / TradeIndia pull + website form -> lead_intakes -> enquiry_intakes
// (BACKLOG, tagged by source in subject / sender / extracted.source). Every source is OFF until its key is
// in the server env AND lead_sources.enabled is switched on by an Admin; the scheduler job 'lead-pull'
// is registered disabled. Nothing is sent anywhere – this only reads the portals.

type Actor = { id: number | null; name: string };
const SYSTEM: Actor = { id: null, name: 'Lead intake (automatic)' };
const DUP_DAYS = 7;
const clean = (v: string | undefined) => (v || '').replace(/^["']|["']$/g, '').trim();
const isTest = () => process.env.NODE_ENV === 'test' || !!process.env.NODE_TEST_CONTEXT;

export type FetchJson = (url: string) => Promise<{ status: number; body: unknown }>;

/** Real GET with a timeout; refused under tests (tests inject their own fetcher). */
const realFetch: FetchJson = async (url) => {
  if (isTest()) throw new Error('Real portal calls are blocked in tests.');
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { message: text.slice(0, 300) };
  }
  return { status: res.status, body };
};

export async function leadSources() {
  const rows = await prisma.leadSource.findMany({ orderBy: { code: 'asc' } });
  return LEAD_SOURCES.map((code) => {
    const r = rows.find((x) => x.code === code);
    const cfg = sourceConfigured(code, process.env);
    return {
      code,
      label: r?.label ?? LEAD_SOURCE_LABEL[code],
      enabled: r?.enabled ?? false,
      autoEnquiry: r?.autoEnquiry ?? true,
      firstPullHours: r?.firstPullHours ?? 24,
      maxWindowHours: r?.maxWindowHours ?? 168,
      configured: cfg.ok,
      missingEnv: cfg.missing,
      lastPulledAt: r?.lastPulledAt?.toISOString() ?? null,
      lastStatus: r?.lastStatus ?? null,
      lastError: r?.lastError ?? null,
      lastCount: r?.lastCount ?? null,
      migrated: !!r,
    };
  });
}

export async function saveLeadSource(code: string, input: Record<string, unknown>, user: AuthUser) {
  if (!isLeadSource(code)) throw new UserError('Unknown lead source.');
  const cur = await prisma.leadSource.findUnique({ where: { code } });
  if (!cur) throw new UserError('Lead sources are not set up yet (migration 20261203230000_logistics_leads).');
  const data: Prisma.LeadSourceUpdateInput = { updatedByName: user.name, updatedAt: new Date() };
  if ('enabled' in input) data.enabled = input.enabled === true;
  if ('autoEnquiry' in input) data.autoEnquiry = input.autoEnquiry === true;
  for (const k of ['firstPullHours', 'maxWindowHours'] as const) {
    if (!(k in input)) continue;
    const n = Number(input[k]);
    if (!Number.isInteger(n) || n < 0 || n > 24 * 31) throw new UserError('Hours must be a whole number from 0 to 744.');
    data[k] = code === 'INDIAMART' && k === 'maxWindowHours' ? Math.min(n, INDIAMART_MAX_WINDOW_H) : n;
  }
  if (data.enabled === true && !sourceConfigured(code, process.env).ok) throw new UserError(`Set ${sourceConfigured(code, process.env).missing.join(', ')} in the server environment first.`);
  await prisma.leadSource.update({ where: { code }, data });
  for (const k of ['enabled', 'autoEnquiry', 'firstPullHours', 'maxWindowHours'] as const) if (k in data) await logEdit('lead_sources', 0, `${code}.${k}`, (cur as Record<string, unknown>)[k], (data as Record<string, unknown>)[k], user);
}

/**
 * Store one lead (idempotent by source + external id). Same mobile / e-mail within 7 days = DUPLICATE of
 * the earlier lead (no second enquiry); otherwise, when the source has auto_enquiry, an Enquiry
 * (enquiry_intakes BACKLOG) is created – the docket number is only taken on Admin approval as for mails.
 */
export async function ingestLead(l: Lead, by: Actor = SYSTEM, opts: { autoEnquiry?: boolean } = {}) {
  const existing = await prisma.leadIntake.findUnique({ where: { source_externalId: { source: l.source, externalId: l.externalId } } });
  if (existing) return { id: existing.id, status: existing.status, duplicate: true as const };
  const ck = contactKey(l);
  const since = new Date((l.receivedAt ?? new Date()).getTime() - DUP_DAYS * 86_400_000);
  const earlier = ck ? await prisma.leadIntake.findFirst({ where: { contactKey: ck, deletedAt: null, status: { in: ['ENQUIRY', 'NEW'] }, createdAt: { gte: since } }, orderBy: { id: 'asc' } }) : null;
  const base = {
    source: l.source,
    externalId: l.externalId,
    receivedAt: l.receivedAt,
    senderName: l.senderName,
    company: l.company,
    mobile: l.mobile,
    email: l.email,
    city: l.city,
    state: l.state,
    product: l.product,
    qtyText: l.qtyText,
    message: l.message,
    utmSource: l.utmSource,
    utmCampaign: l.utmCampaign,
    socialPostId: postIdFromCampaign(l.utmCampaign),
    contactKey: ck,
    raw: (l.raw ?? null) as Prisma.InputJsonValue,
    handledByName: by.name,
  };
  let row;
  try {
    row = await prisma.leadIntake.create({ data: { ...base, status: earlier ? 'DUPLICATE' : 'NEW', duplicateOfId: earlier?.id ?? null, note: earlier ? `Same contact as lead #${earlier.id} within ${DUP_DAYS} days` : null } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { id: 0, status: 'NEW', duplicate: true as const };
    throw e;
  }
  await logEdit('lead_intakes', row.id, 'created', null, `${l.source} ${l.externalId}${earlier ? ' (duplicate)' : ''}`, by);
  if (earlier || opts.autoEnquiry === false) return { id: row.id, status: row.status, duplicate: false as const };
  const e = await enquiryFromLead(row.id, by);
  return { id: row.id, status: 'ENQUIRY', enquiryIntakeId: e.enquiryIntakeId, duplicate: false as const };
}

/** Lead -> Enquiry (BACKLOG). Used automatically and by the "Make enquiry" button. */
export async function enquiryFromLead(leadId: number, by: Actor) {
  const r = await prisma.leadIntake.findUnique({ where: { id: leadId } });
  if (!r || r.deletedAt) throw new UserError('Lead not found.');
  if (r.enquiryIntakeId) return { enquiryIntakeId: r.enquiryIntakeId };
  if (!isLeadSource(r.source)) throw new UserError('Unknown lead source.');
  const e = leadToEnquiry({
    source: r.source,
    externalId: r.externalId,
    receivedAt: r.receivedAt,
    senderName: r.senderName,
    company: r.company,
    mobile: r.mobile,
    email: r.email,
    city: r.city,
    state: r.state,
    product: r.product,
    qtyText: r.qtyText,
    message: r.message,
    utmSource: r.utmSource,
    utmCampaign: r.utmCampaign,
    raw: null,
  });
  const already = await prisma.enquiryIntake.findFirst({ where: { threadRef: e.threadRef }, select: { id: true } });
  const enq = already ?? (await prisma.enquiryIntake.create({ data: { ...e, extracted: e.extracted as Prisma.InputJsonValue } }));
  await prisma.leadIntake.update({ where: { id: leadId }, data: { status: 'ENQUIRY', enquiryIntakeId: enq.id, handledByName: by.name, updatedAt: new Date() } });
  await logEdit('lead_intakes', leadId, 'enquiry_intake_id', null, enq.id, by);
  return { enquiryIntakeId: enq.id };
}

export async function ignoreLead(leadId: number, note: string, user: AuthUser) {
  const r = await prisma.leadIntake.findUnique({ where: { id: leadId } });
  if (!r || r.deletedAt) throw new UserError('Lead not found.');
  if (r.enquiryIntakeId) throw new UserError('This lead is already an enquiry – close it there (Lost / Regret).');
  if (note.trim().length < 3) throw new UserError('Give a reason (spam, not our product, …).');
  await prisma.leadIntake.update({ where: { id: leadId }, data: { status: 'IGNORED', note: note.trim().slice(0, 500), handledByName: user.name, updatedAt: new Date() } });
  await logEdit('lead_intakes', leadId, 'status', r.status, `IGNORED – ${note.trim()}`, user);
}

/** One pull of IndiaMART or TradeIndia for the window since the last pull. */
export async function pullSource(code: LeadSource, opts: { fetchJson?: FetchJson; env?: Record<string, string | undefined>; now?: Date; by?: Actor } = {}) {
  if (code === 'WEBSITE') throw new UserError('The website form posts its leads – nothing to pull.');
  const env = opts.env ?? process.env;
  const now = opts.now ?? new Date();
  const src = await prisma.leadSource.findUnique({ where: { code } });
  if (!src) return { code, skipped: 'not migrated' };
  if (!src.enabled) return { code, skipped: 'disabled' };
  const cfg = sourceConfigured(code, env);
  if (!cfg.ok) return { code, skipped: `key not set (${cfg.missing.join(', ')})` };
  const maxH = code === 'INDIAMART' ? Math.min(src.maxWindowHours || INDIAMART_MAX_WINDOW_H, INDIAMART_MAX_WINDOW_H) : src.maxWindowHours || 168;
  const w = pullWindow(src.lastUntil, now, src.firstPullHours || 24, maxH);
  const url =
    code === 'INDIAMART'
      ? indiaMartUrl(clean(env.INDIAMART_CRM_KEY), w.from, w.to, clean(env.INDIAMART_API_URL) || undefined)
      : tradeIndiaUrl({ userId: clean(env.TRADEINDIA_USER_ID), profileId: clean(env.TRADEINDIA_PROFILE_ID), key: clean(env.TRADEINDIA_KEY) }, w.from, w.to, clean(env.TRADEINDIA_API_URL) || undefined);
  let leads: Lead[] = [];
  let error: string | null = null;
  try {
    const r = await (opts.fetchJson ?? realFetch)(url);
    const parsed = code === 'INDIAMART' ? parseIndiaMart(r.body) : parseTradeIndia(r.body);
    leads = parsed.leads;
    error = parsed.error ?? (r.status >= 400 ? `HTTP ${r.status}` : null);
  } catch (e) {
    // Never log the URL (it carries the key).
    error = (e as Error).message.replace(/https?:\/\/\S+/g, '[url]').slice(0, 300);
  }
  let created = 0;
  let duplicates = 0;
  if (!error) {
    for (const l of leads) {
      const r = await ingestLead(l, opts.by ?? SYSTEM, { autoEnquiry: src.autoEnquiry });
      if (r.duplicate || r.status === 'DUPLICATE') duplicates++;
      else created++;
    }
  }
  await prisma.leadSource.update({
    where: { code },
    data: { lastPulledAt: now, lastStatus: error ? 'ERROR' : 'OK', lastError: error, lastCount: error ? null : leads.length, ...(error ? {} : { lastUntil: w.to }), updatedAt: new Date() },
  });
  return { code, from: w.from.toISOString(), to: w.to.toISOString(), received: leads.length, created, duplicates, error };
}

/** Scheduler job 'lead-pull' (registered disabled): every enabled pull source with its key set. */
export async function runLeadPull(opts: { fetchJson?: FetchJson; env?: Record<string, string | undefined>; now?: Date } = {}) {
  const out = [];
  for (const code of ['INDIAMART', 'TRADEINDIA'] as const) out.push(await pullSource(code, opts));
  return { sources: out };
}

/** Website form lead (POST /api/n8n/lead-intake). The WEBSITE source must be enabled. */
export async function websiteLead(l: Lead) {
  const src = await prisma.leadSource.findUnique({ where: { code: 'WEBSITE' } });
  if (!src?.enabled) throw new UserError('Website leads are switched off (Growth > Leads).');
  const r = await ingestLead(l, { id: null, name: 'Website form' }, { autoEnquiry: src.autoEnquiry });
  await prisma.leadSource.update({ where: { code: 'WEBSITE' }, data: { lastPulledAt: new Date(), lastStatus: 'OK', lastError: null, lastCount: 1 } });
  return r;
}

export async function leadsData() {
  const [rows, sources] = await Promise.all([prisma.leadIntake.findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' }, take: 300 }), leadSources()]);
  const enq = await prisma.enquiryIntake.findMany({ where: { id: { in: rows.map((r) => r.enquiryIntakeId).filter((x): x is number => !!x) } }, select: { id: true, docketNo: true, status: true } });
  const all = await prisma.leadIntake.findMany({ where: { deletedAt: null, createdAt: { gte: new Date(Date.now() - 8 * 86_400_000) } }, select: { source: true, utmSource: true, receivedAt: true, createdAt: true, status: true, enquiryIntakeId: true } });
  const docketed = new Set(enq.filter((e) => e.docketNo).map((e) => e.id));
  const allEnq = await prisma.enquiryIntake.findMany({ where: { id: { in: all.map((a) => a.enquiryIntakeId).filter((x): x is number => !!x) }, docketId: { not: null } }, select: { id: true } });
  const allDocketed = new Set(allEnq.map((e) => e.id));
  return {
    sources,
    stats: weeklyLeadStats(all.map((a) => ({ source: a.source, utmSource: a.utmSource, receivedAt: a.receivedAt, createdAt: a.createdAt, status: a.status, docket: !!a.enquiryIntakeId && allDocketed.has(a.enquiryIntakeId) }))),
    leads: rows.map((r) => ({
      id: r.id,
      source: r.source,
      receivedAt: (r.receivedAt ?? r.createdAt).toISOString(),
      senderName: r.senderName,
      company: r.company,
      mobile: r.mobile,
      email: r.email,
      place: [r.city, r.state].filter(Boolean).join(', ') || null,
      product: r.product,
      qtyText: r.qtyText,
      message: r.message,
      utm: [r.utmSource, r.utmCampaign].filter(Boolean).join(' / ') || null,
      socialPostId: r.socialPostId,
      status: r.status,
      note: r.note,
      enquiryIntakeId: r.enquiryIntakeId,
      docketNo: enq.find((e) => e.id === r.enquiryIntakeId)?.docketNo ?? null,
      docketed: !!r.enquiryIntakeId && docketed.has(r.enquiryIntakeId),
    })),
  };
}
