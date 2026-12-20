import 'server-only';
import { prisma } from '@/lib/prisma';
import { sendWhatsApp } from '@/lib/whatsapp';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { cuttingSheet, deadOrderIds } from '@/modules/production/server/cuttingSheet';
import { cuttingPlanMessages, hourlyQuestion, stagePlanMessages, type StagePlan } from '@/lib/factory/stagePlanText';

// Daily stage plans (08:00) and the hourly cutting question (09–19), Mon–Sat, Puja 20-12-2026. Sent through the office
// Evolution WhatsApp (both of Puja's numbers are linked there) to a group named on the scheduled job
// ("group:CEEBUILD ORDERS" / "group:CEEBUILD FACTORY"); the group id is looked up by its name. auto_send OFF = "would send".

const clean = (v: string | undefined) => (v || '').replace(/^["']|["']$/g, '').trim();
const STAGES: [string, string[]][] = [
  ['Holing / punching / drilling / notching', ['PUNCHING', 'DRILLING', 'NOTCHING']],
  ['Bending', ['BENDING']],
  ['Welding', ['WELDING']],
  ['Marking / numbering', ['NUMBERING']],
];
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** Group id ("…@g.us") of a WhatsApp group by its name, from the Evolution instance. */
export async function groupJid(name: string): Promise<string | null> {
  const key = clean(process.env.EVOLUTION_API_KEY);
  if (!key) throw new Error('WhatsApp is not set up: EVOLUTION_API_KEY missing.');
  const base = (clean(process.env.EVOLUTION_URL) || 'http://192.168.1.190:6026').replace(/\/+$/, '');
  const inst = clean(process.env.EVOLUTION_INSTANCE) || 'reminder-bot';
  const res = await fetch(`${base}/group/fetchAllGroups/${encodeURIComponent(inst)}?getParticipants=false`, { headers: { apikey: key }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`group list ${res.status}`);
  const rows = (await res.json().catch(() => [])) as { id?: string; subject?: string }[];
  const want = name.trim().toUpperCase().replace(/\s+/g, ' ');
  return rows.find((g) => (g.subject ?? '').trim().toUpperCase().replace(/\s+/g, ' ') === want)?.id ?? null;
}

async function jobTarget(jobKey: string): Promise<{ autoSend: boolean; to: string[] }> {
  const j = await prisma.scheduledJob.findUnique({ where: { jobKey }, select: { autoSend: true, whatsappTo: true } });
  return { autoSend: !!j?.autoSend, to: (j?.whatsappTo ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean) };
}

async function resolve(to: string[]): Promise<{ ids: string[]; missing: string[] }> {
  const ids: string[] = [];
  const missing: string[] = [];
  for (const t of to) {
    if (/^group:/i.test(t)) {
      const id = await groupJid(t.replace(/^group:/i, ''));
      if (id) ids.push(id);
      else missing.push(t);
    } else ids.push(t);
  }
  return { ids, missing };
}

async function send(jobKey: string, messages: string[], dryRun: boolean) {
  const t = await jobTarget(jobKey);
  if (dryRun || !t.autoSend || !t.to.length) return { sent: 0, wouldSend: messages.length, to: t.to, autoSend: t.autoSend, messages };
  const { ids, missing } = await resolve(t.to);
  let sent = 0;
  const errors: string[] = missing.map((m) => `${m}: group not found on the WhatsApp instance`);
  for (const m of messages) for (const r of await sendWhatsApp(ids, m)) r.ok ? sent++ : errors.push(`${r.to}: ${r.error}`);
  return { sent, messages: messages.length, to: t.to, errors };
}

export async function stagePlans(): Promise<StagePlan[]> {
  const { entryLines } = await import('@/modules/production/server/dailyPlan');
  const out: StagePlan[] = [];
  for (const [stage, ops] of STAGES) {
    const all = await entryLines({ operations: ops });
    const dead = await deadOrderIds([...new Set(all.map((l) => l.orderId).filter((x): x is number => typeof x === 'number'))]);
    const ls = all.filter((l) => !(typeof l.orderId === 'number' && dead.has(l.orderId)));
    out.push({ stage, lines: ls.map((l) => ({ order: worksOrderNo(l.orderId), markNo: l.markNo, cutLengthMm: l.cutLengthMm, section: l.sectionLabel, ready: l.ready, balance: l.balance, cardNo: l.cardNo })) });
  }
  return out;
}

/** 08:00 Mon–Sat: today's cutting plan (section / bar wise) + every stage's active plan, "only valid for today". */
export async function runDailyStagePlans(opts: { dryRun?: boolean } = {}) {
  const day = todayIst();
  const { sections } = await cuttingSheet();
  const base = (process.env.APP_BASE_URL || process.env.NEXTAUTH_URL || '').replace(/\/+$/, '');
  const messages = [...cuttingPlanMessages(sections, day, base ? `${base}/cutting-sheet` : null), ...stagePlanMessages(await stagePlans(), day)];
  return send('stage-plans-whatsapp', messages, !!opts.dryRun);
}

/** 09:00–19:00 hourly Mon–Sat: the question to the factory group. */
export async function runHourlyCutQuestion(opts: { dryRun?: boolean } = {}) {
  const hour = new Date(Date.now() + 5.5 * 3600_000).getUTCHours();
  const { sections } = await cuttingSheet();
  return send('hourly-cut-question', [hourlyQuestion(hour, sections, STAGES.map((s) => s[0]))], !!opts.dryRun);
}
