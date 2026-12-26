import 'server-only';
import { prisma } from '@/lib/prisma';
import { sendWhatsApp, sendWhatsAppDocument } from '@/lib/whatsapp';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import { cuttingSheet, deadOrderIds } from '@/modules/production/server/cuttingSheet';
import { hourlyQuestion, type StagePlan } from '@/lib/factory/stagePlanText';

// Daily stage plans (08:00) and the hourly cutting question (09–19), Mon–Sat, Puja 20-12-2026. Sent through the office
// Evolution WhatsApp (both of Puja's numbers are linked there) to a group named on the scheduled job
// ("group:CEEBUILD ORDERS" / "group:CEEBUILD FACTORY"); the group id is looked up by its name. auto_send OFF = "would send".

const clean = (v: string | undefined) => (v || '').replace(/^["']|["']$/g, '').trim();
// In the working order of the marks (prodStages STAGE_ORDER, annealing before bending since 26-12-2026).
const STAGES: [string, string[]][] = [
  ['Holing / punching / drilling', ['PUNCHING', 'DRILLING']],
  ['Marking / numbering', ['NUMBERING']],
  ['Notching', ['NOTCHING']],
  ['Annealing', ['ANNEALING']],
  ['Bending', ['BENDING']],
  ['Welding', ['WELDING']],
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

type PlanFile = { name: string; fileName: string; bytes: Uint8Array; line: string };

/** One PDF per stage (cutting, holing, marking, notching, annealing, bending, welding); a stage with nothing to do has no file, only its name in `empty`. */
export async function stagePlanFiles(): Promise<{ files: PlanFile[]; empty: string[]; dd: string }> {
  const dd = todayIst().split('-').reverse().join('-');
  const { sections } = await cuttingSheet();
  const { stagePlanPdf } = await import('@/lib/factory/stagePlanPdf');
  const files: PlanFile[] = [];
  const empty: string[] = [];
  const bars = sections.reduce((s, x) => s + x.barsLeft, 0);
  const { kgPerMOf } = await import('@/modules/rm/server/receiptWeight');
  const kgPerM = await kgPerMOf(sections.map((x) => x.sectionKey)).catch(() => new Map<string, number>());
  if (sections.length) files.push({ name: 'Cutting', fileName: `Ceebuild_1_Cutting_Plan_${dd}.pdf`, bytes: await stagePlanPdf(sections, [], dd, { cutting: true, name: 'Cutting', kgPerM }), line: `${bars} bar(s) in ${sections.length} section(s)` });
  else empty.push('Cutting');
  for (const [i, p] of (await stagePlans()).entries()) {
    const name = p.stage.split(' / ')[0];
    const ready = p.lines.filter((l) => l.ready > 0);
    if (!ready.length) { empty.push(name); continue; }
    files.push({ name, fileName: `Ceebuild_${i + 2}_${name}_Plan_${dd}.pdf`, bytes: await stagePlanPdf([], [p], dd, { name }), line: `${ready.reduce((s, l) => s + l.ready, 0)} pcs ready in ${ready.length} line(s)` });
  }
  return { files, empty, dd };
}

const DRAWINGS_SENT_KEY = 'LIVE_DRAWINGS_LAST_SENT';

/**
 * 08:00 Mon–Sat, Puja 24-12-2026 ("har category ka plan alag hoga aur ek combined mark no wise part drawings ki copy bhi
 * jaegi"): one portrait A4 PDF per stage instead of one file for all, "only valid for today"; then the combined PDF of all
 * live marks with drawings (first page = summary of all sections) – to a group only when a mark or a drawing changed since
 * the copy it last got.
 */
export async function runDailyStagePlans(opts: { dryRun?: boolean } = {}) {
  const { files, empty, dd } = await stagePlanFiles();
  const caption = (x: PlanFile, i: number) => [`*Ceebuild – ${x.name} plan ${dd}* (${i + 1}/${files.length}, print on A4 portrait)`, x.line, i === 0 && empty.length ? `Nothing ready today: ${empty.join(', ')}` : '', '*NOTE: This plan is only valid for today.*'].filter(Boolean).join('\n');
  const t = await jobTarget('stage-plans-whatsapp');
  if (opts.dryRun || !t.autoSend || !t.to.length) return { sent: 0, wouldSend: files.length, to: t.to, autoSend: t.autoSend, files: files.map((x) => x.fileName), empty };
  const { ids, missing } = await resolve(t.to);
  let sent = 0;
  const errors: string[] = missing.map((m) => `${m}: group not found on the WhatsApp instance`);
  for (const [i, x] of files.entries()) {
    const base64 = Buffer.from(x.bytes).toString('base64');
    for (const id of ids) {
      const r = await sendWhatsAppDocument(id, { base64, fileName: x.fileName, mimetype: 'application/pdf' }, caption(x, i));
      r.ok ? sent++ : errors.push(`${x.name} plan, ${r.to}: ${r.error}`);
    }
  }
  const drawings = await sendLiveDrawings(ids, dd).catch((e: Error) => ({ sent: 0, errors: [`Part drawings: ${e.message}`] }));
  errors.push(...drawings.errors);
  // Any file that did not reach a group = the job shows as failed, with what did go (22-12-2026: a refused file went unnoticed).
  if (errors.length) throw new Error(`Plans sent ${sent} of ${files.length * t.to.length}, drawings sent ${drawings.sent}. Not sent: ${errors.join('; ').slice(0, 900)}`);
  return { sent, files: files.map((x) => x.fileName), empty, to: t.to, drawings };
}

async function sendLiveDrawings(ids: string[], dd: string) {
  const { liveMarks, liveDrawingsPdf } = await import('./liveDrawings');
  const { liveMarksHash } = await import('@/lib/factory/liveDrawings');
  const live = await liveMarks();
  const errors = live.failed.map((x) => `Part drawings, ${x}`);
  if (!live.marks.length) return { sent: 0, note: 'no live mark', errors };
  const hash = liveMarksHash(live.marks);
  const row = await prisma.execSetting.findUnique({ where: { key: DRAWINGS_SENT_KEY }, select: { value: true } });
  let last: Record<string, string> = {};
  try { last = JSON.parse(row?.value || '{}') as Record<string, string>; } catch { /* unreadable = send again */ }
  const due = ids.filter((id) => last[id] !== hash);
  if (!due.length) return { sent: 0, note: 'no mark or drawing changed since the last copy', errors };
  const pdf = await liveDrawingsPdf(dd, live);
  const text = [`*Ceebuild – All live marks with part drawings, ${dd}*`, `${pdf.marks} marks, ${pdf.drawings} drawings, section wise. Page 1: summary of all sections.`, pdf.missing ? `${pdf.missing} mark(s) without a drawing: see the list.` : '', 'Use this copy in place of the earlier one.'].filter(Boolean).join('\n');
  const base64 = Buffer.from(pdf.bytes).toString('base64');
  let sent = 0;
  for (const id of due) {
    const r = await sendWhatsAppDocument(id, { base64, fileName: pdf.fileName, mimetype: 'application/pdf' }, text);
    if (r.ok) { sent++; last[id] = hash; } else errors.push(`Part drawings, ${r.to}: ${r.error}`);
  }
  if (sent) {
    const value = JSON.stringify(last);
    await prisma.execSetting.upsert({ where: { key: DRAWINGS_SENT_KEY }, update: { value, updatedByName: 'Scheduler (automatic)', updatedAt: new Date() }, create: { key: DRAWINGS_SENT_KEY, value, label: 'Live marks + part drawings PDF: last copy sent per WhatsApp group (set by the app)', grp: 'WhatsApp', updatedByName: 'Scheduler (automatic)' } });
  }
  return { sent, marks: pdf.marks, drawings: pdf.drawings, missing: pdf.missing, mb: Math.round(pdf.bytes.length / 1e5) / 10, errors };
}

/** All stages in one PDF for download / preview (Factory, Admin). */
export async function dailyPlanPdf(): Promise<{ bytes: Uint8Array; fileName: string }> {
  const dd = todayIst().split('-').reverse().join('-');
  const { sections } = await cuttingSheet();
  const { stagePlanPdf } = await import('@/lib/factory/stagePlanPdf');
  return { bytes: await stagePlanPdf(sections, await stagePlans(), dd), fileName: `Ceebuild_Daily_Plan_${dd}.pdf` };
}

/** 09:00–19:00 hourly Mon–Sat: the question to the factory group. */
export async function runHourlyCutQuestion(opts: { dryRun?: boolean } = {}) {
  const hour = new Date(Date.now() + 5.5 * 3600_000).getUTCHours();
  const { sections } = await cuttingSheet();
  return send('hourly-cut-question', [hourlyQuestion(hour, sections, STAGES.map((s) => s[0]))], !!opts.dryRun);
}
