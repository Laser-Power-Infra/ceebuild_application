import 'server-only';
import { prisma } from '@/lib/prisma';
import { sendWhatsAppMention, waNumber } from '@/lib/whatsapp';
import { getSatyaSettings } from '@/modules/satya/server/settings';
import { cardDrawingGaps } from '@/modules/drawingmap/server/approvedRefs';
import { deadOrderIds } from '@/modules/production/server/cuttingSheet';
import { drawingFollowupText, type DrawingGap } from '@/lib/factory/drawingFollowupText';
import { groupJid } from './stagePlanWa';

// Scheduler job 'approved-drawing-followup' (09:15 Mon–Sat, Puja 20-12-2026): marks on open cutting cards without the
// client's approved drawing, by order, to the job's group (group:CEEBUILD ORDERS) tagging Arpan (Satya settings
// INSPECTION_NOTICE_MOBILE, else the inspection contact mobile). Nothing missing = nothing sent. auto_send OFF = would send.

export async function drawingGaps(): Promise<DrawingGap[]> {
  const lines = await prisma.planCardLine.findMany({ where: { status: 'OPEN', card: { status: { not: 'CLOSED' }, plan: { status: { in: ['DRAFT', 'RELEASED'] } } } }, select: { cardId: true, orderId: true, poNumber: true, client: true, markNo: true } });
  const dead = await deadOrderIds([...new Set(lines.map((l) => l.orderId))]);
  const live = lines.filter((l) => !dead.has(l.orderId));
  const gaps = await cardDrawingGaps([...new Set(live.map((l) => l.cardId))]);
  const by = new Map<string, DrawingGap>();
  for (const l of live) {
    const g = gaps.get(l.cardId) ?? [];
    if (!g.some((x) => x.toUpperCase().startsWith(l.markNo.toUpperCase()))) continue;
    const k = `${l.orderId}`;
    const row = by.get(k) ?? { client: (l.client ?? '').replace(/\s*\(.*$/, '').trim() || '–', po: l.poNumber, marks: [] };
    row.marks.push(l.markNo);
    by.set(k, row);
  }
  return [...by.values()];
}

export async function runDrawingFollowup(opts: { dryRun?: boolean } = {}) {
  const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-');
  const s = await getSatyaSettings();
  const mobile = s.noticeMobile || ((await prisma.inspectionSettings.findUnique({ where: { id: 1 }, select: { contactMobile: true } }).catch(() => null))?.contactMobile ?? '').trim();
  const num = mobile ? waNumber(mobile) : null;
  const text = drawingFollowupText(await drawingGaps(), day, num ? num.replace(/@.*$/, '') : null);
  if (!text) return { sent: 0, note: 'no approved drawing missing' };
  const j = await prisma.scheduledJob.findUnique({ where: { jobKey: 'approved-drawing-followup' }, select: { autoSend: true, whatsappTo: true } });
  const to = (j?.whatsappTo ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  if (opts.dryRun || !j?.autoSend || !to.length) return { sent: 0, wouldSend: 1, to, text };
  const errors: string[] = [];
  let sent = 0;
  for (const t of to) {
    const id = /^group:/i.test(t) ? await groupJid(t.replace(/^group:/i, '')) : t;
    if (!id) { errors.push(`${t}: group not found on the WhatsApp instance`); continue; }
    const r = await sendWhatsAppMention(id, text, num ? [num] : []);
    r.ok ? sent++ : errors.push(`${t}: ${r.error}`);
  }
  return { sent, to, errors, text };
}
