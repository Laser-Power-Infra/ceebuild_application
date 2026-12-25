import 'server-only';
import { prisma } from '@/lib/prisma';
import { sendWhatsAppMention, waNumber } from '@/lib/whatsapp';
import { getSatyaSettings } from '@/modules/satya/server/settings';
import { cardDrawingGaps } from '@/modules/drawingmap/server/approvedRefs';
import { deadOrderIds } from '@/modules/production/server/cuttingSheet';
import { drawingFollowupText, gapsToAsk, type GapCheck } from '@/lib/factory/drawingFollowupText';
import { groupJid } from './stagePlanWa';

// Scheduler job 'approved-drawing-followup' (09:15 Mon–Sat, Puja 20-12-2026): marks on open cutting cards without the
// client's approved drawing, by order, to the job's group (group:CEEBUILD ORDERS) tagging Arpan (Satya settings
// INSPECTION_NOTICE_MOBILE, else the inspection contact mobile). Nothing missing = nothing sent. auto_send OFF = would send.
// 25-12-2026: rules of gapsToAsk before each message; what was asked is kept in edit_logs (ASKED).
const ASKED = 'approved_drawing_followup';

export async function drawingGaps(): Promise<GapCheck[]> {
  const lines = await prisma.planCardLine.findMany({ where: { status: 'OPEN', card: { status: { not: 'CLOSED' }, plan: { status: { in: ['DRAFT', 'RELEASED'] } } } }, select: { cardId: true, orderId: true, poNumber: true, client: true, markNo: true } });
  const dead = await deadOrderIds([...new Set(lines.map((l) => l.orderId))]);
  const live = lines.filter((l) => !dead.has(l.orderId));
  const gaps = await cardDrawingGaps([...new Set(live.map((l) => l.cardId))]);
  const by = new Map<string, GapCheck>();
  for (const l of live) {
    const g = gaps.get(l.cardId) ?? [];
    if (!g.some((x) => x.toUpperCase().startsWith(l.markNo.toUpperCase()))) continue;
    const k = `${l.orderId}`;
    const row = by.get(k) ?? { client: (l.client ?? '').replace(/\s*\(.*$/, '').trim() || '–', po: l.poNumber, marks: [], orderId: l.orderId, filesOnOrder: 0, asked: [] };
    row.marks.push(l.markNo);
    by.set(k, row);
  }
  const ids = [...by.values()].map((g) => g.orderId);
  if (!ids.length) return [];
  const [files, asked] = await Promise.all([
    prisma.drawingFile.groupBy({ by: ['orderId'], where: { orderId: { in: ids }, kind: 'APPROVED', status: 'CURRENT' }, _count: { _all: true } }),
    prisma.editLog.findMany({ where: { tableName: ASKED, recordId: { in: ids } }, select: { recordId: true, newValue: true } }),
  ]);
  const { toConfirmFiles } = await import('@/modules/drawingmap/server/approvedLink');
  for (const g of by.values()) {
    g.filesOnOrder = files.find((f) => f.orderId === g.orderId)?._count._all ?? 0;
    if (!g.filesOnOrder) g.filesOnOrder = (await toConfirmFiles(g.orderId)).length;
    g.asked = asked.filter((a) => a.recordId === g.orderId).flatMap((a) => (a.newValue ?? '').split(',').map((x) => x.trim()));
  }
  return [...by.values()];
}

export async function runDrawingFollowup(opts: { dryRun?: boolean } = {}) {
  const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-');
  const s = await getSatyaSettings();
  const mobile = s.noticeMobile || ((await prisma.inspectionSettings.findUnique({ where: { id: 1 }, select: { contactMobile: true } }).catch(() => null))?.contactMobile ?? '').trim();
  const num = mobile ? waNumber(mobile) : null;
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const { ask, left } = gapsToAsk(await drawingGaps(), String((await execSettings()).CLIENT_REMIND_SKIP ?? 'LCC,Chelligada'));
  const text = drawingFollowupText(ask, day, num ? num.replace(/@.*$/, '') : null);
  if (!text) return { sent: 0, note: left.length ? 'nothing to ask' : 'no approved drawing missing', left };
  const j = await prisma.scheduledJob.findUnique({ where: { jobKey: 'approved-drawing-followup' }, select: { autoSend: true, whatsappTo: true } });
  const to = (j?.whatsappTo ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  if (opts.dryRun || !j?.autoSend || !to.length) return { sent: 0, wouldSend: 1, to, text, left };
  const errors: string[] = [];
  let sent = 0;
  for (const t of to) {
    const id = /^group:/i.test(t) ? await groupJid(t.replace(/^group:/i, '')) : t;
    if (!id) { errors.push(`${t}: group not found on the WhatsApp instance`); continue; }
    const r = await sendWhatsAppMention(id, text, num ? [num] : []);
    r.ok ? sent++ : errors.push(`${t}: ${r.error}`);
  }
  if (sent) for (const g of ask) await prisma.editLog.create({ data: { tableName: ASKED, recordId: g.orderId, fieldName: 'marks', oldValue: null, newValue: g.marks.join(', '), userId: null, userName: 'system (approved-drawing-followup)' } });
  return { sent, to, errors, text, left };
}
