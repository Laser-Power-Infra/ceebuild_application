import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { parseDays } from '@/lib/growth/pipeline';

// Growth settings (one row, growth_settings id 1) + brand template + lost reason codes.
// Every threshold / flag of the Growth tab and the MIS lives here (no business numbers in code).

export interface GrowthSettingsView {
  laserPatterns: string[];
  capacityMtPerDay: number | null;
  workDaysPerMonth: number;
  annualTargetMt: number | null;
  annualTargetValueRs: number | null;
  outsideLaserSharePct: number | null;
  dormantClientDays: number;
  quoteFollowupDays: number[];
  vendorRegAlertDays: number;
  priceBandStep: number;
  brandName: string;
  bannedWords: string[];
  socialPublishEnabled: boolean;
  websiteUrl: string | null;
  posterApiEnabled: boolean;
  posterModel: string;
  posterSize: string;
  posterQuality: string;
  posterUsdPerImage: number;
  usdInr: number;
  posterMonthlyCapRs: number | null;
  /** CLAUDE (default – SVG posters with the Claude key) | OPENAI (image API, kept as an option). */
  posterProvider: 'CLAUDE' | 'OPENAI';
  /** null = the Ask Ceebuild model (assistant_settings.AI_MODEL). */
  posterClaudeModel: string | null;
  posterClaudeMaxTokens: number;
  posterClaudeUsdPerMtokIn: number;
  posterClaudeUsdPerMtokOut: number;
  tenderKeywords: string[];
  tenderRegisterEnabled: boolean;
  misDayOfMonth: number;
  updatedByName: string | null;
  updatedAt: string | null;
}

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
const n = (d: { toNumber(): number } | null | undefined) => (d ? d.toNumber() : null);

export async function getGrowthSettings(): Promise<GrowthSettingsView> {
  const r = await prisma.growthSettings.findUnique({ where: { id: 1 } });
  // Row missing (migration not applied yet): the migration defaults.
  const s = r ?? {
    laserPartyPatterns: 'laser power', capacityMtPerDay: null, workDaysPerMonth: 26, annualTargetMt: null, annualTargetValueRs: null, outsideLaserSharePct: null,
    dormantClientDays: 90, quoteFollowupDays: '3,7,15', vendorRegAlertDays: 30, priceBandStep: null, brandName: 'Ceebuild', socialBannedWords: 'laser', socialPublishEnabled: false,
    websiteUrl: null, posterApiEnabled: false, posterModel: 'gpt-image-1', posterSize: '1024x1024', posterQuality: 'medium', posterUsdPerImage: null, usdInr: null,
    posterMonthlyCapRs: null, posterProvider: 'CLAUDE', posterClaudeModel: null, posterClaudeMaxTokens: 16000, posterClaudeUsdPerMtokIn: null, posterClaudeUsdPerMtokOut: null, tenderKeywords: 'structure,tower', tenderRegisterEnabled: false, misDayOfMonth: 5, updatedByName: null, updatedAt: null,
  };
  return {
    laserPatterns: list(s.laserPartyPatterns),
    capacityMtPerDay: n(s.capacityMtPerDay),
    workDaysPerMonth: s.workDaysPerMonth,
    annualTargetMt: n(s.annualTargetMt),
    annualTargetValueRs: n(s.annualTargetValueRs),
    outsideLaserSharePct: n(s.outsideLaserSharePct),
    dormantClientDays: s.dormantClientDays,
    quoteFollowupDays: parseDays(s.quoteFollowupDays),
    vendorRegAlertDays: s.vendorRegAlertDays,
    priceBandStep: n(s.priceBandStep) ?? 5,
    brandName: s.brandName,
    bannedWords: list(s.socialBannedWords),
    socialPublishEnabled: s.socialPublishEnabled,
    websiteUrl: s.websiteUrl,
    posterApiEnabled: s.posterApiEnabled,
    posterModel: s.posterModel,
    posterSize: s.posterSize,
    posterQuality: s.posterQuality,
    posterUsdPerImage: n(s.posterUsdPerImage) ?? 0.042,
    usdInr: n(s.usdInr) ?? 85,
    posterMonthlyCapRs: n(s.posterMonthlyCapRs),
    posterProvider: s.posterProvider === 'OPENAI' ? 'OPENAI' : 'CLAUDE',
    posterClaudeModel: s.posterClaudeModel?.trim() || null,
    posterClaudeMaxTokens: s.posterClaudeMaxTokens || 16000,
    posterClaudeUsdPerMtokIn: n(s.posterClaudeUsdPerMtokIn) ?? 3,
    posterClaudeUsdPerMtokOut: n(s.posterClaudeUsdPerMtokOut) ?? 15,
    tenderKeywords: list(s.tenderKeywords),
    tenderRegisterEnabled: s.tenderRegisterEnabled,
    misDayOfMonth: s.misDayOfMonth,
    updatedByName: s.updatedByName,
    updatedAt: s.updatedAt ? s.updatedAt.toISOString() : null,
  };
}

// Editable fields: form name -> [column, type].
const FIELDS: Record<string, ['text' | 'num' | 'int' | 'bool' | 'numOrNull', string]> = {
  laserPartyPatterns: ['text', 'laser_party_patterns'],
  capacityMtPerDay: ['numOrNull', 'capacity_mt_per_day'],
  workDaysPerMonth: ['int', 'work_days_per_month'],
  annualTargetMt: ['numOrNull', 'annual_target_mt'],
  annualTargetValueRs: ['numOrNull', 'annual_target_value_rs'],
  outsideLaserSharePct: ['numOrNull', 'outside_laser_share_pct'],
  dormantClientDays: ['int', 'dormant_client_days'],
  quoteFollowupDays: ['text', 'quote_followup_days'],
  vendorRegAlertDays: ['int', 'vendor_reg_alert_days'],
  priceBandStep: ['num', 'price_band_step'],
  brandName: ['text', 'brand_name'],
  socialBannedWords: ['text', 'social_banned_words'],
  websiteUrl: ['text', 'website_url'],
  posterModel: ['text', 'poster_model'],
  posterSize: ['text', 'poster_size'],
  posterQuality: ['text', 'poster_quality'],
  posterUsdPerImage: ['num', 'poster_usd_per_image'],
  usdInr: ['num', 'usd_inr'],
  posterMonthlyCapRs: ['numOrNull', 'poster_monthly_cap_rs'],
  posterProvider: ['text', 'poster_provider'],
  posterClaudeModel: ['text', 'poster_claude_model'],
  posterClaudeMaxTokens: ['int', 'poster_claude_max_tokens'],
  posterClaudeUsdPerMtokIn: ['num', 'poster_claude_usd_per_mtok_in'],
  posterClaudeUsdPerMtokOut: ['num', 'poster_claude_usd_per_mtok_out'],
  tenderKeywords: ['text', 'tender_keywords'],
  misDayOfMonth: ['int', 'mis_day_of_month'],
  // Integration switches (default OFF). Turning one on is logged; nothing is sent while they are off.
  socialPublishEnabled: ['bool', 'social_publish_enabled'],
  posterApiEnabled: ['bool', 'poster_api_enabled'],
  tenderRegisterEnabled: ['bool', 'tender_register_enabled'],
};

/** Admin saves Growth settings (only the fields given); each change in edit_logs. */
export async function saveGrowthSettings(input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can change Growth settings.');
  const cur = await prisma.growthSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  const data: Record<string, unknown> = {};
  const logs: { field: string; old: string; now: string }[] = [];
  for (const [k, v] of Object.entries(input)) {
    const f = FIELDS[k];
    if (!f) continue;
    let val: unknown;
    const raw = typeof v === 'string' ? v.trim() : v;
    if (f[0] === 'bool') val = raw === true || raw === 'on' || raw === 'true' || raw === '1';
    else if (f[0] === 'text') val = raw === '' || raw === null || raw === undefined ? (k === 'websiteUrl' || k === 'posterClaudeModel' ? null : undefined) : String(raw).slice(0, 2000);
    else if (f[0] === 'numOrNull') {
      if (raw === '' || raw === null || raw === undefined) val = null;
      else {
        const x = Number(raw);
        if (!Number.isFinite(x) || x < 0) throw new UserError(`${k}: give a number ≥ 0 or leave blank (pending input).`);
        val = x;
      }
    } else {
      const x = Number(raw);
      if (!Number.isFinite(x) || x <= 0) throw new UserError(`${k}: give a number > 0.`);
      val = f[0] === 'int' ? Math.round(x) : x;
    }
    if (k === 'posterProvider' && val !== undefined) {
      val = String(val).toUpperCase();
      if (val !== 'CLAUDE' && val !== 'OPENAI') throw new UserError('Poster provider: CLAUDE or OPENAI.');
    }
    if (k === 'posterClaudeModel' && typeof val === 'string' && !/^[a-z0-9][a-z0-9.\-]{2,60}$/.test(val)) throw new UserError('Poster Claude model: a model id (lower-case letters, digits, dots and dashes), blank = Ask Ceebuild model.');
    if (val === undefined) continue;
    const old = (cur as Record<string, unknown>)[k];
    const oldS = old === null || old === undefined ? '' : String(old);
    const newS = val === null ? '' : String(val);
    if (oldS === newS) continue;
    data[k] = val;
    logs.push({ field: f[1], old: oldS, now: newS });
  }
  if (!logs.length) return { changed: 0 };
  await prisma.$transaction([
    prisma.growthSettings.update({ where: { id: 1 }, data: { ...data, updatedByName: user.name, updatedAt: new Date() } }),
    ...logs.map((l) => prisma.editLog.create({ data: { tableName: 'growth_settings', recordId: 1, fieldName: l.field, oldValue: l.old, newValue: l.now, userId: user.id, userName: user.name } })),
  ]);
  return { changed: logs.length };
}

export async function getBrandTemplate() {
  const b = await prisma.brandTemplate.findUnique({ where: { id: 1 } });
  return b ?? { id: 1, companyName: 'Ceebuild Company Pvt. Ltd.', tagline: null, phone: null, email: null, website: null, logoKey: null, primaryColor: '#0f3d7a', textColor: '#ffffff', updatedByName: null, updatedAt: new Date(0) };
}

const BRAND_FIELDS = ['companyName', 'tagline', 'phone', 'email', 'website', 'logoKey', 'primaryColor', 'textColor'] as const;
export async function saveBrandTemplate(input: Record<string, unknown>, user: AuthUser) {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can change the brand template.');
  const cur = await prisma.brandTemplate.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  const data: Record<string, string | null> = {};
  for (const k of BRAND_FIELDS) {
    if (!(k in input)) continue;
    const v = String(input[k] ?? '').trim().slice(0, 300) || null;
    if ((k === 'companyName' || k === 'primaryColor' || k === 'textColor') && !v) continue;
    if ((cur[k] ?? null) !== v) data[k] = v;
  }
  if (!Object.keys(data).length) return { changed: 0 };
  await prisma.$transaction([
    prisma.brandTemplate.update({ where: { id: 1 }, data: { ...data, updatedByName: user.name, updatedAt: new Date() } }),
    ...Object.entries(data).map(([k, v]) =>
      prisma.editLog.create({ data: { tableName: 'brand_template', recordId: 1, fieldName: k, oldValue: String((cur as Record<string, unknown>)[k] ?? ''), newValue: v ?? '', userId: user.id, userName: user.name } }),
    ),
  ]);
  return { changed: Object.keys(data).length };
}

export async function lostReasonCodes() {
  const rows = await prisma.lostReasonCode.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } }).catch(() => []);
  return rows.map((r) => ({ code: r.code, label: r.label }));
}

/** One edit_logs row (growth / management tables). */
export async function logEdit(tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown, user: { id: number | null; name: string }) {
  await prisma.editLog.create({
    data: { tableName, recordId, fieldName, oldValue: oldValue === null || oldValue === undefined ? '' : String(oldValue).slice(0, 2000), newValue: newValue === null || newValue === undefined ? '' : String(newValue).slice(0, 2000), userId: user.id, userName: user.name },
  });
}
