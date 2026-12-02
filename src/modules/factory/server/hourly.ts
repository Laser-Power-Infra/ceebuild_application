import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { sendWhatsApp } from '@/lib/whatsapp';
import {
  alertNeeded,
  buildHourlyCheck,
  dateRange,
  dueSlots,
  istClock,
  missedSlots,
  shiftSlots,
  slotLabel,
  toolLifeUsed,
  toolStatus,
  type HourlyEntryFact,
} from '@/lib/factory/hourly';
import { d10, isoDate, logEdit, numOf, obj, optInt, optNum, reqNum, str } from '@/modules/registers/server/parse';
import { getFactorySettings, listIdleReasons, shiftConfigOf } from './settings';
import { openTicketFromHourly } from './maintenance';

// Hourly entry by Kalyan (spec 7B): one row per machine per hour slot – RUNNING, or IDLE with a reason.
// The n8n hourly check, escalations, missed-entry report and tool life all read these rows.

const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function activeMachines() {
  return prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, operation: true } });
}

async function openBreakdowns() {
  const rows = await prisma.machineBreakdown.findMany({ where: { toAt: null, deletedAt: null }, select: { id: true, machineId: true, reason: true, ticketNo: true } });
  return new Map(rows.map((r) => [r.machineId, r]));
}

const factOf = (e: { machineId: number; entryDate: Date; hourSlot: number; status: string; idleReason: string | null; reasonText: string | null; pieces: number | null }): HourlyEntryFact => ({
  machineId: e.machineId,
  date: d10(e.entryDate)!,
  hourSlot: e.hourSlot,
  status: e.status,
  idleReason: e.idleReason,
  reasonText: e.reasonText,
  pieces: e.pieces,
});

/** Grid for the hourly entry page: machines × shift slots of a date. */
export async function hourlyGrid(dateRaw?: string) {
  const s = await getFactorySettings();
  const cfg = shiftConfigOf(s);
  const now = istClock(new Date());
  const date = isoDate(dateRaw) ?? now.date;
  const [machines, entries, reasons, bds, cards] = await Promise.all([
    activeMachines(),
    prisma.machineHourlyEntry.findMany({ where: { entryDate: day(date), deletedAt: null } }),
    listIdleReasons(),
    openBreakdowns(),
    // Template SAT-03: "Card no. (dropdown of open cards on that machine)".
    prisma.stageCard.findMany({
      where: { status: 'OPEN', deletedAt: null, machineId: { not: null } },
      orderBy: { cardNo: 'asc' },
      select: { id: true, cardNo: true, machineId: true, stage: true, lines: { select: { markNo: true, sectionLabel: true, plannedPcs: true }, take: 3 } },
    }),
  ]);
  const due = new Set(dueSlots(date, cfg, now));
  return {
    date,
    today: now.date,
    nowHour: now.hour,
    slots: shiftSlots(cfg).map((h) => ({ hour: h, label: slotLabel(h), due: due.has(h) })),
    machines: machines.map((m) => ({ ...m, breakdown: bds.get(m.id) ? `${bds.get(m.id)!.ticketNo ?? ''} ${bds.get(m.id)!.reason}`.trim() : null })),
    entries: entries.map((e) => ({
      id: e.id,
      machineId: e.machineId,
      hourSlot: e.hourSlot,
      status: e.status,
      idleReason: e.idleReason,
      reasonText: e.reasonText,
      section: e.section,
      pieces: e.pieces,
      kg: numOf(e.kg),
      operatorName: e.operatorName,
      cardRef: e.cardRef,
      enteredByName: e.enteredByName,
      updatedAt: e.updatedAt.toISOString(),
    })),
    reasons: reasons.map((r) => ({ code: r.code, label: r.label })),
    openCards: cards.map((c) => ({
      id: c.id,
      cardNo: c.cardNo,
      machineId: c.machineId!,
      stage: c.stage,
      label: `${c.cardNo} · ${c.lines.map((l) => `${l.markNo}${l.sectionLabel ? ` ${l.sectionLabel}` : ''}`).join(', ')}`.slice(0, 120),
      section: c.lines[0]?.sectionLabel ?? null,
    })),
    workingDay: !cfg.offWeekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()),
    autoSend: s.hourlyAutoSend,
  };
}
export type HourlyGrid = Awaited<ReturnType<typeof hourlyGrid>>;

/** Save one machine-hour (Kalyan). IDLE needs a reason; "OTHER" needs the text. Future hours are refused. */
export async function saveHourlyEntry(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const s = await getFactorySettings();
  const cfg = shiftConfigOf(s);
  const now = istClock(new Date());
  const machineId = reqNum(i.machineId, 'Machine', { min: 1 });
  const date = isoDate(i.date);
  if (!date) throw new UserError('Date is required.');
  if (date > now.date) throw new UserError('Date is in the future.');
  const hourSlot = reqNum(i.hourSlot, 'Hour', { max: 23 });
  if (!shiftSlots(cfg).includes(hourSlot)) throw new UserError(`${slotLabel(hourSlot)} is not a shift hour (Factory Settings).`);
  if (date === now.date && hourSlot > now.hour) throw new UserError('That hour has not started yet.');
  const status = String(i.status ?? '').toUpperCase();
  if (status !== 'RUNNING' && status !== 'IDLE') throw new UserError('Choose Running or Idle.');
  const idleReason = status === 'IDLE' ? str(i.idleReason, 40) : null;
  const reasonText = str(i.reasonText, 300);
  if (status === 'IDLE') {
    if (!idleReason) throw new UserError('Give the idle reason.');
    const known = (await listIdleReasons()).some((r) => r.code === idleReason);
    if (!known) throw new UserError('Unknown idle reason.');
    if (idleReason === 'OTHER' && !reasonText) throw new UserError('Write the reason for "Other".');
  }
  const data = {
    status,
    idleReason,
    reasonText,
    section: status === 'RUNNING' ? str(i.section, 60) : null,
    pieces: status === 'RUNNING' ? optInt(i.pieces, 'Pieces', 1_000_000) : null,
    kg: status === 'RUNNING' ? optNum(i.kg, 'Kg', { max: 1e7 }) : null,
    operatorName: str(i.operatorName, 100),
    cardRef: str(i.cardRef, 60),
    enteredById: user.id,
    enteredByName: user.name,
    deletedAt: null,
  };
  return prisma.$transaction(async (tx) => {
    const m = await tx.machine.findUnique({ where: { id: machineId }, select: { code: true } });
    if (!m) throw new UserError('Machine not found.');
    const key = { machineId_entryDate_hourSlot: { machineId, entryDate: day(date), hourSlot } };
    const before = await tx.machineHourlyEntry.findUnique({ where: key });
    let breakdownId: number | null = before?.breakdownId ?? null;
    if (status === 'IDLE' && idleReason === 'BREAKDOWN' && !breakdownId) {
      const fromAt = new Date(`${date}T${String(hourSlot).padStart(2, '0')}:00:00+05:30`);
      breakdownId = await openTicketFromHourly(tx, machineId, reasonText ?? 'Breakdown (hourly entry)', fromAt, user);
    }
    const row = before
      ? await tx.machineHourlyEntry.update({ where: { id: before.id }, data: { ...data, breakdownId } })
      : await tx.machineHourlyEntry.create({ data: { machineId, entryDate: day(date), hourSlot, ...data, breakdownId } });
    await logEdit(
      tx,
      user,
      'machine_hourly_entries',
      row.id,
      before ? 'ALL_FIELDS' : 'CREATED',
      before ? { status: before.status, idleReason: before.idleReason, pieces: before.pieces, deleted: !!before.deletedAt } : null,
      { machine: m.code, date, hourSlot, status, idleReason, pieces: data.pieces },
    );
    return { id: row.id, breakdownId };
  });
}

/** Soft delete of a wrong entry. */
export async function deleteHourlyEntry(id: number, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const e = await tx.machineHourlyEntry.findUnique({ where: { id } });
    if (!e || e.deletedAt) throw new UserError('Entry not found.');
    await tx.machineHourlyEntry.update({ where: { id }, data: { deletedAt: new Date() } });
    await logEdit(tx, user, 'machine_hourly_entries', id, 'DELETED', { status: e.status, date: d10(e.entryDate), hourSlot: e.hourSlot }, null);
    return { id };
  });
}

// ---------------------------------------------------------------- n8n hourly check

export interface HourlyCheckResult {
  checked: boolean;
  reason?: string;
  date?: string;
  hourSlot?: number;
  running?: string[];
  idle?: { code: string; reason: string }[];
  missing?: string[];
  noProduction?: boolean;
  message?: string;
  escalationMessage?: string | null;
  alerts?: { level: string; recipients: string[]; sent: boolean; wouldSend: boolean; duplicate: boolean; results?: unknown }[];
}

/**
 * Hourly check for n8n (/api/n8n/hourly-check). Looks at the latest due slot of today (or `slot`),
 * builds the WhatsApp text, logs it once per slot / level (idempotent) and sends it only when
 * Factory Settings "hourly auto-send" is ON and recipients are set – otherwise "would send" (dev default).
 */
export async function runHourlyCheck(opts: { now?: Date; slot?: number | null; dryRun?: boolean } = {}): Promise<HourlyCheckResult> {
  const s = await getFactorySettings();
  const cfg = shiftConfigOf(s);
  const now = istClock(opts.now ?? new Date());
  if (cfg.offWeekdays.includes(now.weekday)) return { checked: false, reason: 'Off day (Factory Settings).' };
  const slots = shiftSlots(cfg);
  const due = dueSlots(now.date, cfg, now);
  const slot = opts.slot !== undefined && opts.slot !== null ? opts.slot : due.length ? due[due.length - 1] : null;
  if (slot === null || !slots.includes(slot)) return { checked: false, reason: 'Outside shift hours.' };
  const [machines, entries, reasons, bds] = await Promise.all([
    activeMachines(),
    prisma.machineHourlyEntry.findMany({ where: { entryDate: day(now.date), deletedAt: null } }),
    listIdleReasons(true),
    openBreakdowns(),
  ]);
  const check = buildHourlyCheck({
    date: now.date,
    hourSlot: slot,
    machines: machines.map((m) => ({ id: m.id, code: m.code, name: m.name, breakdown: bds.get(m.id)?.reason ?? null })),
    entries: entries.map(factOf),
    slots,
    escalateAfter: s.escalateAfterSlots,
    reasonLabels: Object.fromEntries(reasons.map((r) => [r.code, r.label])),
  });
  const out: HourlyCheckResult = { checked: true, ...check, alerts: [] };
  if (opts.dryRun) return out;
  const plan: { level: string; text: string; to: string[] }[] = [];
  if (alertNeeded(check)) plan.push({ level: 'NORMAL', text: check.message, to: s.hourlyRecipients });
  if (check.escalationMessage) plan.push({ level: 'ESCALATION', text: check.escalationMessage, to: s.escalationRecipients });
  for (const p of plan) {
    const exists = await prisma.hourlyAlertLog.findUnique({ where: { entryDate_hourSlot_level: { entryDate: day(now.date), hourSlot: slot, level: p.level } } });
    if (exists) {
      out.alerts!.push({ level: p.level, recipients: exists.recipients, sent: exists.sent, wouldSend: false, duplicate: true });
      continue;
    }
    const canSend = s.hourlyAutoSend && p.to.length > 0;
    let results: unknown = null;
    let sent = false;
    if (canSend) {
      try {
        const r = await sendWhatsApp(p.to, p.text);
        results = r;
        sent = r.some((x) => x.ok);
      } catch (e) {
        results = { error: (e as Error).message };
      }
    }
    await prisma.hourlyAlertLog
      .create({ data: { entryDate: day(now.date), hourSlot: slot, level: p.level, message: p.text, recipients: p.to, sent, result: (results ?? { wouldSend: true, reason: p.to.length ? 'auto-send OFF' : 'no recipients (pending input)' }) as Prisma.InputJsonValue } })
      .catch(() => null);
    out.alerts!.push({ level: p.level, recipients: p.to, sent, wouldSend: !canSend, duplicate: false, results });
  }
  return out;
}

export async function listHourlyAlerts(limit = 50) {
  const rows = await prisma.hourlyAlertLog.findMany({ orderBy: { id: 'desc' }, take: limit });
  return rows.map((r) => ({ id: r.id, date: d10(r.entryDate)!, hourSlot: r.hourSlot, level: r.level, message: r.message, recipients: r.recipients, sent: r.sent, createdAt: r.createdAt.toISOString() }));
}

// ---------------------------------------------------------------- missed hourly entries (Users usage report)

/**
 * Missed hourly entries between two dates (inclusive): every due shift slot × active machine without an
 * entry. `responsible` = Factory Settings "hourly entry user" (Kalyan). For the Users usage report flag.
 */
export async function missedHourlyEntries(from: string, to: string, now: Date = new Date()) {
  const s = await getFactorySettings();
  const cfg = shiftConfigOf(s);
  const dates = dateRange(from, to);
  const [machines, entries] = await Promise.all([
    activeMachines(),
    dates.length ? prisma.machineHourlyEntry.findMany({ where: { entryDate: { gte: day(dates[0]), lte: day(dates[dates.length - 1]) }, deletedAt: null }, select: { machineId: true, entryDate: true, hourSlot: true, status: true, idleReason: true, reasonText: true, pieces: true } }) : [],
  ]);
  const code = new Map(machines.map((m) => [m.id, m.code]));
  const rows = missedSlots(machines.map((m) => m.id), entries.map(factOf), dates, cfg, istClock(now));
  const total = rows.reduce((n, r) => n + r.machineIds.length, 0);
  const expected = dates.reduce((n, d) => n + dueSlots(d, cfg, istClock(now)).length * machines.length, 0);
  return {
    responsible: s.hourlyEntryUser,
    from,
    to,
    expected,
    missed: total,
    missedPct: expected ? Math.round((total / expected) * 1000) / 10 : 0,
    slots: rows.map((r) => ({ date: r.date, hourSlot: r.hourSlot, label: slotLabel(r.hourSlot), machines: r.machineIds.map((id) => code.get(id) ?? `#${id}`) })),
  };
}

// ---------------------------------------------------------------- tool life (from hourly entries)

export async function listTools() {
  const s = await getFactorySettings();
  const tools = await prisma.machineTool.findMany({ orderBy: [{ status: 'asc' }, { machineId: 'asc' }, { id: 'asc' }] });
  const machines = await prisma.machine.findMany({ select: { id: true, code: true } });
  const code = new Map(machines.map((m) => [m.id, m.code]));
  const minFitted = tools.length ? tools.reduce((m, t) => (t.fittedOn < m ? t.fittedOn : m), tools[0].fittedOn) : null;
  const entries = minFitted
    ? (await prisma.machineHourlyEntry.findMany({ where: { entryDate: { gte: minFitted }, deletedAt: null, status: 'RUNNING', machineId: { in: [...new Set(tools.map((t) => t.machineId))] } } })).map(factOf)
    : [];
  return tools.map((t) => {
    const fact = { machineId: t.machineId, lifeQty: numOf(t.lifeQty) ?? 0, lifeUnit: t.lifeUnit, fittedOn: d10(t.fittedOn)!, removedOn: d10(t.removedOn) };
    const u = toolLifeUsed(fact, entries);
    return { id: t.id, machineId: t.machineId, machine: code.get(t.machineId) ?? `#${t.machineId}`, toolName: t.toolName, lifeQty: fact.lifeQty, lifeUnit: t.lifeUnit, fittedOn: fact.fittedOn, removedOn: fact.removedOn, status: t.status, remarks: t.remarks, ...u, alert: t.status === 'IN_USE' ? toolStatus(u.pct, s.toolAlertPct) : 'OK' };
  });
}

export async function saveTool(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const machineId = reqNum(i.machineId, 'Machine', { min: 1 });
  const toolName = str(i.toolName, 120);
  if (!toolName) throw new UserError('Tool name is required.');
  const lifeQty = reqNum(i.lifeQty, 'Tool life', { min: 1, max: 1e9 });
  const lifeUnit = String(i.lifeUnit ?? 'PCS').toUpperCase() === 'HOURS' ? 'HOURS' : 'PCS';
  const fittedOn = isoDate(i.fittedOn);
  if (!fittedOn) throw new UserError('Fitted on (date) is required.');
  return prisma.$transaction(async (tx) => {
    const row = await tx.machineTool.create({ data: { machineId, toolName, lifeQty, lifeUnit, fittedOn: day(fittedOn), remarks: str(i.remarks, 300), updatedByName: user.name } });
    await logEdit(tx, user, 'machine_tools', row.id, 'CREATED', null, { machineId, toolName, lifeQty, lifeUnit, fittedOn });
    return { id: row.id };
  });
}

/** Tool taken off (worn / broken): REPLACED with the date. */
export async function replaceTool(id: number, raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const removedOn = isoDate(i.removedOn) ?? istClock(new Date()).date;
  return prisma.$transaction(async (tx) => {
    const t = await tx.machineTool.findUnique({ where: { id } });
    if (!t) throw new UserError('Tool not found.');
    if (t.status !== 'IN_USE') throw new UserError('Tool is already replaced.');
    await tx.machineTool.update({ where: { id }, data: { status: 'REPLACED', removedOn: day(removedOn), remarks: str(i.remarks, 300) ?? t.remarks, updatedByName: user.name } });
    await logEdit(tx, user, 'machine_tools', id, 'status', 'IN_USE', `REPLACED ${removedOn}`);
    return { id };
  });
}
