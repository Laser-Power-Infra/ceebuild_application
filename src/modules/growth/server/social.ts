import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { putObject, s3Configured } from '@/lib/s3';
import {
  PLATFORMS,
  buildPosterRequest,
  canMove,
  complianceCheck,
  posterCostRs,
  spendCheck,
  statusAfterCheck,
  trackedLink,
  type Platform,
  type PostStatus,
} from '@/lib/growth/social';
import { getGrowthSettings, logEdit } from './settings';
import { guardedAiCall } from '@/lib/ai/guard';
import { TOKEN_ENV_OK, publishGate } from '@/lib/growth/socialChannels';

// Social media (Puja 01-12-2026, 7D): drafts per platform -> compliance check -> Puja approves ->
// publish queue. Publishing integrations (LinkedIn, GBP, WhatsApp Business, …) are stubbed behind
// growth_settings.social_publish_enabled (OFF): a queued post is never sent from the app while it is off.
// Posters: OpenAI image API (key OPENAI_API_KEY in the server env – admin "Integrations"), behind
// growth_settings.poster_api_enabled (OFF) and the monthly spend cap; every request is in ai_spend_ledger.

const thisMonth = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 7);

/** Client / party names known to the app, and those whose credential says "reference allowed". */
async function clientNames(): Promise<{ all: string[]; allowed: string[] }> {
  const [parties, orders, creds] = await Promise.all([
    prisma.partyMaster.findMany({ where: { partyTypes: { has: 'Customer' } }, select: { name: true } }),
    prisma.order.findMany({ select: { client: true, endClient: true, docket: { select: { partyName: true } } } }),
    prisma.growthCredential.findMany({ where: { referenceAllowed: true, deletedAt: null }, select: { client: true } }),
  ]);
  const all = new Set<string>();
  for (const p of parties) all.add(p.name);
  for (const o of orders) [o.client, o.endClient, o.docket.partyName].forEach((x) => x && all.add(x));
  return { all: [...all], allowed: creds.map((c) => c.client).filter((x): x is string => !!x) };
}

async function runCheck(platform: Platform, body: string) {
  const [s, names] = await Promise.all([getGrowthSettings(), clientNames()]);
  return complianceCheck({ platform, body, clientNames: names.all, referenceAllowed: names.allowed, banned: s.bannedWords, brandName: s.brandName });
}

export async function savePost(id: number | null, input: { platform?: unknown; title?: unknown; body?: unknown; linkUrl?: unknown; campaignId?: unknown; imageKey?: unknown }, user: AuthUser) {
  const platform = String(input.platform ?? '') as Platform;
  if (!PLATFORMS.includes(platform)) throw new UserError('Choose a platform.');
  const body = String(input.body ?? '').trim().slice(0, 6000);
  if (!body) throw new UserError('Write the post text.');
  const data = {
    platform,
    title: String(input.title ?? '').trim().slice(0, 200) || null,
    body,
    linkUrl: String(input.linkUrl ?? '').trim().slice(0, 500) || null,
    imageKey: String(input.imageKey ?? '').trim().slice(0, 500) || null,
    campaignId: Number(input.campaignId) > 0 ? Number(input.campaignId) : null,
  };
  // Every save re-runs the compliance check; an edited post goes back for approval.
  const issues = await runCheck(platform, body);
  const status = statusAfterCheck(issues);
  if (id === null) {
    const row = await prisma.socialPost.create({ data: { ...data, status, compliance: issues as unknown as object, checkedAt: new Date(), createdByName: user.name } });
    await logEdit('social_posts', row.id, 'created', '', `${platform} draft – ${status}`, user);
    return { id: row.id, status, issues };
  }
  const cur = await prisma.socialPost.findUnique({ where: { id } });
  if (!cur || cur.deletedAt) throw new UserError('Post not found.');
  if (cur.status === 'PUBLISHED' || cur.status === 'QUEUED') throw new UserError('A queued / published post cannot be edited.');
  await prisma.socialPost.update({ where: { id }, data: { ...data, status, compliance: issues as unknown as object, checkedAt: new Date(), approvedByName: null, approvedAt: null } });
  await logEdit('social_posts', id, 'body', cur.body, body, user);
  if (cur.status !== status) await logEdit('social_posts', id, 'status', cur.status, status, user);
  return { id, status, issues };
}

/** Puja (Admin; backup Devesh Goel) approves / rejects; approved posts can be queued. */
export async function movePost(id: number, to: PostStatus, note: string, user: AuthUser) {
  const cur = await prisma.socialPost.findUnique({ where: { id } });
  if (!cur || cur.deletedAt) throw new UserError('Post not found.');
  if (!canMove(cur.status, to)) throw new UserError(`A ${cur.status} post cannot move to ${to}.`);
  if ((to === 'APPROVED' || to === 'REJECTED') && user.role !== 'Admin') throw new UserError('Only Puja (Admin) approves posts.');
  if (to === 'REJECTED' && !note.trim()) throw new UserError('Give the reason for rejecting.');
  if (to === 'APPROVED') {
    const issues = await runCheck(cur.platform as Platform, cur.body);
    if (issues.length) throw new UserError(`Compliance check fails now: ${issues.map((i) => i.message).join(' ')}`);
  }
  const s = await getGrowthSettings();
  const data: Record<string, unknown> = { status: to };
  if (to === 'APPROVED') Object.assign(data, { approvedByName: user.name, approvedAt: new Date(), rejectNote: null });
  if (to === 'REJECTED') data.rejectNote = note.trim().slice(0, 500);
  if (to === 'QUEUED') {
    data.scheduledAt = new Date();
    if (cur.linkUrl || s.websiteUrl) data.linkUrl = trackedLink(cur.linkUrl || s.websiteUrl || '', cur.platform as Platform, id);
  }
  await prisma.socialPost.update({ where: { id }, data });
  await logEdit('social_posts', id, 'status', cur.status, `${to}${note ? `: ${note}` : ''}`, user);
  return { id, status: to };
}

/**
 * Publish queue run (button / scheduler later). Integrations are stubs (WP12 r3: settings + queue ready):
 * each queued post goes through the channel gate (global switch, channel on, account id + token env,
 * daily limit) and the outcome is logged in social_publish_attempts; nothing is ever sent – a post
 * stays QUEUED until it is marked published by hand.
 */
export async function runPublishQueue(user: AuthUser | null) {
  const s = await getGrowthSettings();
  const queued = await prisma.socialPost.findMany({ where: { status: 'QUEUED', deletedAt: null }, orderBy: { scheduledAt: 'asc' } });
  const channels = await prisma.socialChannel.findMany().catch(() => []);
  const dayStart = new Date(`${new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10)}T00:00:00+05:30`);
  const out: { id: number; platform: string; result: string }[] = [];
  for (const p of queued) {
    const ch = channels.find((c) => c.platform === p.platform) ?? null;
    const postedToday = await prisma.socialPost.count({ where: { platform: p.platform, status: 'PUBLISHED', publishedAt: { gte: dayStart } } });
    const g = publishGate(s.socialPublishEnabled, ch, process.env, postedToday);
    const result = `${g.text} – ${new Date().toISOString().slice(0, 16)}`;
    await prisma.socialPost.update({ where: { id: p.id }, data: { publishResult: result } });
    await prisma.socialPublishAttempt.create({ data: { postId: p.id, platform: p.platform, status: g.gate, result, byName: user?.name ?? 'Scheduler' } }).catch(() => null);
    if (user) await logEdit('social_posts', p.id, 'publish_result', p.publishResult, result, user);
    out.push({ id: p.id, platform: p.platform, result });
  }
  return { enabled: s.socialPublishEnabled, rows: out };
}

/** Social channels (LinkedIn page, GBP, WhatsApp Business …): account id + NAME of the token env variable. */
export async function socialChannels() {
  const rows = await prisma.socialChannel.findMany({ orderBy: [{ phase: 'asc' }, { platform: 'asc' }] }).catch(() => []);
  return rows.map((r) => ({ ...r, tokenSet: !!(r.tokenEnv && TOKEN_ENV_OK.test(r.tokenEnv) && (process.env[r.tokenEnv] ?? '').trim()), updatedAt: r.updatedAt.toISOString() }));
}

export async function saveSocialChannel(platform: string, input: Record<string, unknown>, user: AuthUser) {
  const cur = await prisma.socialChannel.findUnique({ where: { platform } });
  if (!cur) throw new UserError('Unknown channel (run migration 20261203230000_logistics_leads).');
  const tokenEnv = input.tokenEnv === undefined ? cur.tokenEnv : String(input.tokenEnv ?? '').trim().toUpperCase() || null;
  if (tokenEnv && !TOKEN_ENV_OK.test(tokenEnv)) throw new UserError('Token env name must look like LINKEDIN_ACCESS_TOKEN / GBP_… / WHATSAPP_BUSINESS_… / META_… / YOUTUBE_… (the name only, never the token).');
  const limit = input.dailyLimit === undefined ? cur.dailyLimit : Number(input.dailyLimit);
  if (!Number.isInteger(limit) || limit < 0 || limit > 20) throw new UserError('Daily limit 0–20.');
  const data = {
    enabled: input.enabled === undefined ? cur.enabled : input.enabled === true,
    accountRef: input.accountRef === undefined ? cur.accountRef : String(input.accountRef ?? '').trim().slice(0, 200) || null,
    adminName: input.adminName === undefined ? cur.adminName : String(input.adminName ?? '').trim().slice(0, 100) || null,
    tokenEnv,
    dailyLimit: limit,
    updatedByName: user.name,
    updatedAt: new Date(),
  };
  await prisma.socialChannel.update({ where: { platform }, data });
  for (const k of ['enabled', 'accountRef', 'adminName', 'tokenEnv', 'dailyLimit'] as const) if (String(cur[k] ?? '') !== String(data[k] ?? '')) await logEdit('social_channels', 0, `${platform}.${k}`, cur[k], data[k], user);
}

/** Mark a queued post as published by hand (posted manually on the platform), with the post link. */
export async function markPublished(id: number, link: string, user: AuthUser) {
  const cur = await prisma.socialPost.findUnique({ where: { id } });
  if (!cur || cur.status !== 'QUEUED') throw new UserError('Only a queued post can be marked published.');
  await prisma.socialPost.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: new Date(), publishResult: `Posted by hand${link ? `: ${link.slice(0, 400)}` : ''}` } });
  await logEdit('social_posts', id, 'status', 'QUEUED', 'PUBLISHED (manual)', user);
  return { id };
}

// ---------------------------------------------------------------- posters

export async function posterSpend(month = thisMonth()) {
  const rows = await prisma.aiSpendLedger.findMany({ where: { provider: 'OPENAI', month, status: { in: ['RESERVED', 'SPENT'] } } });
  return Math.round(rows.reduce((a, r) => a + (r.actualCostRs ?? r.estCostRs).toNumber(), 0) * 100) / 100;
}

/** Build + cost a poster request (no API call). Blocked when the cap is not set or would be crossed. */
export async function createPosterRequest(input: { purpose?: unknown; brief?: unknown; options?: unknown; photoKey?: unknown }, user: AuthUser) {
  const purpose = input.purpose === 'OUR_WORK' ? 'OUR_WORK' : 'GENERIC';
  const brief = String(input.brief ?? '').trim();
  if (brief.length < 10) throw new UserError('Describe the poster (at least a line).');
  const photoKey = String(input.photoKey ?? '').trim() || null;
  if (purpose === 'OUR_WORK' && !photoKey) throw new UserError('"Our work" posters use a real factory / dispatch photo: give its file key.');
  const s = await getGrowthSettings();
  const ps = { model: s.posterModel, size: s.posterSize, quality: s.posterQuality, usdPerImage: s.posterUsdPerImage, usdInr: s.usdInr, monthlyCapRs: s.posterMonthlyCapRs };
  const req = buildPosterRequest({ purpose, brief, options: Number(input.options) || 2, photoKey }, ps);
  const est = posterCostRs(Number(req.body.n), ps);
  const chk = spendCheck(await posterSpend(), est, s.posterMonthlyCapRs);
  const row = await prisma.posterRequest.create({
    data: { purpose, brief: brief.slice(0, 2000), photoKey, options: Number(req.body.n), request: req as unknown as object, estCostRs: est, status: chk.ok ? 'BUILT' : 'BLOCKED', statusNote: chk.reason, createdByName: user.name },
  });
  await logEdit('poster_requests', row.id, 'created', '', `${purpose} poster, ${req.body.n} options, est Rs ${est}${chk.reason ? ` – ${chk.reason}` : ''}`, user);
  return { id: row.id, status: row.status, estCostRs: est, note: chk.reason };
}

/**
 * Send a built request to OpenAI (Admin). Refused unless poster_api_enabled is ON, OPENAI_API_KEY is
 * set and the monthly cap allows it. The cost is reserved in ai_spend_ledger before the call.
 */
export async function runPosterRequest(id: number, user: AuthUser) {
  if (user.role !== 'Admin') throw new UserError('Only an Admin can send a poster request (paid API).');
  const r = await prisma.posterRequest.findUnique({ where: { id } });
  if (!r || r.deletedAt) throw new UserError('Poster request not found.');
  if (r.status !== 'BUILT' && r.status !== 'BLOCKED' && r.status !== 'FAILED') throw new UserError(`Request is ${r.status}.`);
  const s = await getGrowthSettings();
  if (!s.posterApiEnabled) throw new UserError('Poster API is switched off (Growth settings → poster_api_enabled). The request is built and costed only.');
  const key = (process.env.OPENAI_API_KEY ?? '').trim();
  if (!key) throw new UserError('OPENAI_API_KEY is not set on the server (admin Integrations – pending from Minmoy).');
  const est = r.estCostRs ? r.estCostRs.toNumber() : 0;
  const chk = spendCheck(await posterSpend(), est, s.posterMonthlyCapRs);
  if (!chk.ok) {
    await prisma.posterRequest.update({ where: { id }, data: { status: 'BLOCKED', statusNote: chk.reason } });
    throw new UserError(chk.reason ?? 'Spend cap.');
  }
  const ledger = await prisma.aiSpendLedger.create({ data: { provider: 'OPENAI', purpose: 'POSTER', refTable: 'poster_requests', refId: id, month: thisMonth(), units: r.options, estCostRs: est, status: 'RESERVED', byName: user.name } });
  await prisma.posterRequest.update({ where: { id }, data: { status: 'SENT', statusNote: null } });
  await logEdit('poster_requests', id, 'status', r.status, 'SENT', user);
  const req = r.request as { endpoint: 'generations' | 'edits'; body: Record<string, unknown> };
  try {
    if (req.endpoint === 'edits') throw new UserError('"Our work" photo enhancement (images/edits with the S3 photo) is not wired yet – use a generic poster or edit the photo outside.');
    // Through the AI spend guard (ai_calls, budget pause, alerts); images are never deduped (cacheKey null).
    const json = await guardedAiCall({ purpose: 'poster_image', provider: 'openai', model: String((req.body as { model?: unknown }).model ?? 'gpt-image'), cacheKey: null, estCostInr: est, userId: user.id, userName: user.name, refTable: 'poster_requests', refId: id }, async (ctx) => {
      const res = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(180_000),
      });
      const j = (await res.json().catch(() => ({}))) as { data?: { b64_json?: string; url?: string }[]; error?: { message?: string } };
      if (!res.ok) throw new Error(j.error?.message ?? `OpenAI error ${res.status}`);
      ctx.reportUsage({ costInr: est, units: j.data?.length ?? 0 });
      return j;
    });
    const keys: string[] = [];
    for (const [i, d] of (json.data ?? []).entries()) {
      if (!d.b64_json || !s3Configured) continue;
      const k = `growth/posters/${id}/option-${i + 1}.png`;
      await putObject(k, Buffer.from(d.b64_json, 'base64'), 'image/png');
      keys.push(k);
    }
    await prisma.aiSpendLedger.update({ where: { id: ledger.id }, data: { status: 'SPENT', actualCostRs: est } });
    await prisma.posterRequest.update({ where: { id }, data: { status: 'DONE', imageKeys: keys } });
    await logEdit('poster_requests', id, 'status', 'SENT', `DONE (${keys.length} images)`, user);
    return { id, images: keys.length };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 400);
    await prisma.aiSpendLedger.update({ where: { id: ledger.id }, data: { status: 'RELEASED' } });
    await prisma.posterRequest.update({ where: { id }, data: { status: 'FAILED', statusNote: msg } });
    await logEdit('poster_requests', id, 'status', 'SENT', `FAILED: ${msg}`, user);
    throw new UserError(`Poster request failed: ${msg}`);
  }
}

/** Puja picks one of the 2–3 options and approves it. */
export async function approvePoster(id: number, chosen: number, user: AuthUser) {
  if (user.role !== 'Admin') throw new UserError('Only Puja (Admin) approves posters.');
  const r = await prisma.posterRequest.findUnique({ where: { id } });
  if (!r || r.status !== 'DONE') throw new UserError('Only a finished poster request can be approved.');
  const keys = (r.imageKeys as string[]) ?? [];
  if (!(chosen >= 0 && chosen < keys.length)) throw new UserError('Pick one of the options.');
  await prisma.posterRequest.update({ where: { id }, data: { status: 'APPROVED', chosenIndex: chosen, approvedByName: user.name, approvedAt: new Date() } });
  await logEdit('poster_requests', id, 'status', 'DONE', `APPROVED option ${chosen + 1}`, user);
  return { id };
}

export async function socialData() {
  const [posts, posters, campaigns, spend, s] = await Promise.all([
    prisma.socialPost.findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' }, take: 200 }),
    prisma.posterRequest.findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' }, take: 100 }),
    prisma.growthCampaign.findMany({ where: { deletedAt: null }, orderBy: { id: 'desc' } }),
    posterSpend(),
    getGrowthSettings(),
  ]);
  return { posts, posters, campaigns, spendThisMonth: spend, settings: s };
}
