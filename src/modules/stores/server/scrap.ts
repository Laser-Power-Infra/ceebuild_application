import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { assertNotKeyway, isSquareBar } from '@/lib/outsideJob/rules';
import { cardScrap, scrapNoticeDue, scrapVoiceText, yardBalance, type PatternRow } from '@/lib/stores/scrap';
import { getPlanSettings } from '@/modules/settings/server';
import { audit, getStoresSettings, num, optNum, queueWa, reqDate, reqNum, reqStr, str, todayIst, ymd } from './common';

const CUT_OPS = ['CROPPING', 'SHEARING'];

/**
 * Scrap auto from the cuts: every production card with cutting entries gets one CUT_AUTO scrap row
 * (end pieces below the minimum usable offcut x bars cut so far x kg/m), refreshed on every run.
 * Square bar cards are skipped – their pieces go to the keyway bin, never scrap.
 */
export async function generateScrapFromCuts(byName: string) {
  const ps = await getPlanSettings();
  const cards = await prisma.planCard.findMany({ where: { status: { in: ['IN_PROGRESS', 'CLOSED', 'OPEN'] } }, select: { id: true, cardNo: true, cardDate: true, sectionKey: true, sectionLabel: true, cuttingPattern: true, pieces: true } });
  if (!cards.length) return { cards: 0, kg: 0, skippedSquare: 0 };
  // Entries that already have their own scrap row (scrap auto from stage entries, backlog 3.5) are left out – never twice.
  const made = await prisma.cardEntry.findMany({ where: { cardId: { in: cards.map((c) => c.id) }, operation: { in: CUT_OPS } }, select: { id: true, cardId: true, qtyMade: true } });
  const { scrapBookedFor } = await import('@/modules/production/server/stageScrap');
  const own = await scrapBookedFor(made.map((m) => m.id)).catch(() => new Set<number>());
  const cut = new Map<number | null, number>();
  for (const m of made) if (!own.has(m.id)) cut.set(m.cardId, (cut.get(m.cardId) ?? 0) + m.qtyMade);
  const sections = await prisma.sectionMaster.findMany({ where: { sectionKey: { in: [...new Set(cards.map((c) => c.sectionKey))] } }, select: { sectionKey: true, kgPerM: true, sectionType: true } });
  const sm = new Map(sections.map((s) => [s.sectionKey, s]));
  let n = 0;
  let kg = 0;
  let skippedSquare = 0;
  for (const c of cards) {
    const piecesCut = cut.get(c.id) ?? 0;
    if (!piecesCut) continue;
    const s = sm.get(c.sectionKey);
    const r = cardScrap({ pattern: (Array.isArray(c.cuttingPattern) ? c.cuttingPattern : []) as unknown as PatternRow[], kgPerM: num(s?.kgPerM), minOffcutMm: ps.minOffcutMm, piecesPlanned: c.pieces, piecesCut, sectionKey: c.sectionKey, sectionType: s?.sectionType });
    if (r.toKeyway) {
      skippedSquare++;
      continue;
    }
    if (r.kg <= 0) continue;
    const prev = await prisma.scrapEntry.findFirst({ where: { cardId: c.id, source: 'CUT_AUTO', deletedAt: null } });
    if (prev && Number(prev.kg) === r.kg) continue;
    if (prev) {
      await prisma.scrapEntry.update({ where: { id: prev.id }, data: { kg: r.kg, endMm: r.endMm, updatedAt: new Date() } });
      await audit(prisma, { name: byName }, 'scrap_entries', prev.id, 'kg', Number(prev.kg), r.kg);
    } else {
      const row = await prisma.scrapEntry.create({ data: { entryDate: c.cardDate, source: 'CUT_AUTO', sectionKey: c.sectionKey, sectionLabel: c.sectionLabel, cardId: c.id, ref: `Card ${c.cardNo}`, endMm: r.endMm, kg: r.kg, createdByName: byName } });
      await audit(prisma, { name: byName }, 'scrap_entries', row.id, 'ALL_FIELDS', 'NONE (New Record)', { card: c.cardNo, kg: r.kg, endMm: r.endMm });
    }
    n++;
    kg += r.kg;
  }
  return { cards: n, kg: Math.round(kg * 1000) / 1000, skippedSquare };
}

/** Manual scrap (e.g. rejected pieces written off). Square bar refused (keyway bin). */
export async function addManualScrap(input: Record<string, unknown>, user: AuthUser) {
  const sectionKey = str(input.sectionKey, 40)?.toUpperCase().replace(/\s+/g, '') ?? null;
  const sec = sectionKey ? await prisma.sectionMaster.findUnique({ where: { sectionKey }, select: { sectionType: true, label: true } }) : null;
  try {
    assertNotKeyway(sectionKey, sec?.sectionType);
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  const row = await prisma.scrapEntry.create({ data: { entryDate: reqDate(input.date, 'Date'), source: 'MANUAL', sectionKey, sectionLabel: sec?.label ?? str(input.sectionLabel, 60), ref: str(input.ref, 100), kg: reqNum(input.kg, 'Scrap kg', 0.001, 1e6), remarks: str(input.remarks, 300), createdByName: user.name } });
  await audit(prisma, user, 'scrap_entries', row.id, 'ALL_FIELDS', 'NONE (New Record)', input);
}

/** Remove a scrap row – an Admin correction, the reason is logged (Puja 08-12-2026). */
export async function deleteScrapEntry(id: number, user: AuthUser, reason: string) {
  const why = reason.trim().slice(0, 300);
  if (why.length < 5) throw new UserError('Give the reason for removing the scrap entry.');
  const r = await prisma.scrapEntry.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit(prisma, user, 'scrap_entries', id, 'deleted_at', null, { at: r.deletedAt, kg: Number(r.kg), reason: why });
}

/** Scrap sale (office). The sale is mixed MS scrap: square bar pieces are never in it (keyway bin). */
export async function addScrapSale(input: Record<string, unknown>, user: AuthUser) {
  if (input.squareConfirm !== 'on') throw new UserError('Confirm that no square bar pieces are in this sale (they go to G.M. Dalui for keyways).');
  const kg = reqNum(input.kg, 'Sold kg', 0.001, 1e7);
  const yard = (await scrapYard()).yardKg;
  if (kg > yard + 1e-6) throw new UserError(`Only ${yard} kg scrap is booked in the yard.`);
  // No duplicate entry (05-12-2026): one scrap sale per challan no.
  if (str(input.challanNo, 60)) {
    const { normNo, normSql, dupMessage } = await import('@/lib/dedupe');
    const d = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM scrap_sales WHERE ${Prisma.raw(normSql('challan_no'))} = ${normNo(String(input.challanNo))}`);
    if (d.length) throw new UserError(dupMessage(`Scrap sale challan ${String(input.challanNo)}`, d[0].id));
  }
  const row = await prisma.scrapSale.create({ data: { saleDate: reqDate(input.date, 'Date'), buyer: reqStr(input.buyer, 'Buyer', 120), challanNo: str(input.challanNo, 60), kg, rate: optNum(input.rate, 'Rate', 0, 1e6), weighbridgeSlip: str(input.weighbridgeSlip, 60), remarks: str(input.remarks, 300), createdByName: user.name } });
  await audit(prisma, user, 'scrap_sales', row.id, 'ALL_FIELDS', 'NONE (New Record)', input);
  return { id: row.id };
}

/** Yard tile: booked − sold, by section, threshold and the next voice note. */
export async function scrapYard() {
  const [entries, sales, s, last, ps] = await Promise.all([
    prisma.scrapEntry.findMany({ where: { deletedAt: null }, select: { sectionKey: true, sectionLabel: true, kg: true } }),
    prisma.scrapSale.aggregate({ where: { deletedAt: null }, _sum: { kg: true } }),
    getStoresSettings(),
    prisma.scrapNotice.findFirst({ orderBy: { id: 'desc' } }),
    getPlanSettings(),
  ]);
  const booked = entries.reduce((t, e) => t + Number(e.kg), 0);
  const sold = Number(sales._sum.kg ?? 0);
  const by = new Map<string, number>();
  for (const e of entries) {
    if (isSquareBar(e.sectionKey)) continue;
    const k = e.sectionLabel ?? e.sectionKey ?? 'Mixed';
    by.set(k, (by.get(k) ?? 0) + Number(e.kg));
  }
  const yardKg = yardBalance(booked, sold);
  const thresholdKg = Number(s.scrapReadyThresholdKg);
  const due = scrapNoticeDue({ yardKg, thresholdKg, today: todayIst(), weekday: s.scrapVoiceWeekday, lastNoticeDate: ymd(last?.noticeDate), lastNoticeKg: num(last?.yardKg) });
  return { bookedKg: Math.round(booked * 1000) / 1000, soldKg: sold, yardKg, thresholdKg, ready: yardKg >= thresholdKg, bySection: [...by.entries()].map(([label, kg]) => ({ label, kg: Math.round(kg * 1000) / 1000 })), due, lastNotice: last, settings: s, minOffcutMm: ps.minOffcutMm };
}

/**
 * n8n (weekly / daily schedule): is a Hindi voice note to the MD due? Returns the text + number; n8n makes the
 * voice note and sends it, then confirms with markScrapNotice. Auto-send OFF or no number = due false + reason.
 */
export async function scrapVoiceForN8n() {
  const y = await scrapYard();
  const s = y.settings;
  if (!y.due) return { due: false as const, reason: 'Not due (no scrap ready, or a note went out in the last 6 days).', yardKg: y.yardKg };
  const text = scrapVoiceText({ yardKg: y.yardKg, bySection: y.bySection, reason: y.due, thresholdKg: y.thresholdKg });
  if (!s.scrapVoiceAutoSend) return { due: false as const, reason: 'Scrap voice note auto-send is OFF (Stores settings) – would send.', wouldSend: { text, to: s.mdWhatsapp }, yardKg: y.yardKg };
  if (!s.mdWhatsapp) return { due: false as const, reason: "MD's WhatsApp number is pending input (Stores settings).", yardKg: y.yardKg };
  const notice = await prisma.scrapNotice.create({ data: { noticeDate: new Date(todayIst() + 'T00:00:00Z'), reason: y.due, yardKg: y.yardKg, textHi: text, toNumber: s.mdWhatsapp } });
  const ob = await queueWa(prisma, { kind: 'SCRAP_VOICE', to: s.mdWhatsapp, toName: s.mdName, body: text, lang: 'hi', refTable: 'scrap_notices', refId: notice.id, autoSend: true, byName: 'n8n (automatic)' });
  await prisma.scrapNotice.update({ where: { id: notice.id }, data: { outboxId: ob.id } });
  await audit(prisma, { name: 'n8n (automatic)' }, 'scrap_notices', notice.id, 'ALL_FIELDS', 'NONE (New Record)', { reason: y.due, yardKg: y.yardKg });
  return { due: true as const, noticeId: notice.id, reason: y.due, to: s.mdWhatsapp, toName: s.mdName, lang: 'hi', text, yardKg: y.yardKg };
}

export async function markScrapNotice(noticeId: number, ok: boolean, error: string | null) {
  const n = await prisma.scrapNotice.findUnique({ where: { id: noticeId } });
  if (!n) throw new UserError('Notice not found.');
  await prisma.scrapNotice.update({ where: { id: noticeId }, data: { status: ok ? 'SENT' : 'FAILED' } });
  if (n.outboxId) await prisma.waOutbox.update({ where: { id: n.outboxId }, data: ok ? { status: 'SENT', sentAt: new Date() } : { status: 'FAILED', error: (error ?? '').slice(0, 500) } });
  await audit(prisma, { name: 'n8n (automatic)' }, 'scrap_notices', noticeId, 'status', n.status, ok ? 'SENT' : `FAILED ${error ?? ''}`);
}

export async function scrapLists() {
  const [entries, sales, notices] = await Promise.all([
    prisma.scrapEntry.findMany({ where: { deletedAt: null }, orderBy: [{ entryDate: 'desc' }, { id: 'desc' }], take: 150 }),
    prisma.scrapSale.findMany({ where: { deletedAt: null }, orderBy: { saleDate: 'desc' }, take: 50 }),
    prisma.scrapNotice.findMany({ orderBy: { id: 'desc' }, take: 20 }),
  ]);
  return { entries, sales, notices };
}
