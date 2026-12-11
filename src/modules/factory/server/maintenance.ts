import 'server-only';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { UserError } from '@/lib/actionResult';
import { istClock } from '@/lib/factory/hourly';
import { efficiency, minutesBetween, nextTicketNo, pmDueLines } from '@/lib/factory/maintenance';
import { d10, isoDate, logEdit, obj, optInt, reqNum, str } from '@/modules/registers/server/parse';
import { getFactorySettings } from './settings';

// Maintenance (spec 7B): PM templates by machine type, a daily job card to ONE maintenance person (time per
// task recorded -> efficiency), breakdown tickets = the existing breakdown log (machine_breakdowns) extended.

const day = (s: string) => new Date(`${s}T00:00:00Z`);

/**
 * Maintenance day (user 04-12-2026): jobs from 09:00 to 18:00 with a 1-hour break. The break is taken out of a job's
 * minutes when the job runs across it. Break window 13:00 – 14:00 IST (to confirm with Puja; one place to change).
 */
export const MAINT_DAY = { start: '09:00', end: '18:00', breakFrom: '13:00', breakTo: '14:00' } as const;
function workMinutes(date: string, st: Date, en: Date): number {
  const b1 = new Date(`${date}T${MAINT_DAY.breakFrom}:00+05:30`).getTime();
  const b2 = new Date(`${date}T${MAINT_DAY.breakTo}:00+05:30`).getTime();
  const overlap = Math.max(0, Math.min(en.getTime(), b2) - Math.max(st.getTime(), b1)) / 60000;
  return Math.max(1, Math.round(minutesBetween(st, en) - overlap));
}

// ---------------------------------------------------------------- PM templates

export async function listPmTemplates() {
  return prisma.pmTemplate.findMany({ orderBy: [{ active: 'desc' }, { machineType: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }] });
}

export async function savePmTemplate(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const id = i.id ? Number(i.id) : null;
  const machineType = String(i.machineType ?? '').trim().toUpperCase().slice(0, 40);
  const task = str(i.task, 300);
  if (!machineType || !task) throw new UserError('Machine type and task are required.');
  const data = {
    machineType,
    task,
    frequencyDays: reqNum(i.frequencyDays, 'Every (days)', { min: 1, max: 366 }),
    stdMinutes: reqNum(i.stdMinutes, 'Standard minutes', { min: 1, max: 1440 }),
    sortOrder: optInt(i.sortOrder, 'Sort') ?? 0,
    active: !(i.active === false || i.active === 'false'),
    updatedByName: user.name,
  };
  if (id) {
    const before = await prisma.pmTemplate.findUnique({ where: { id } });
    if (!before) throw new UserError('Template not found.');
    await prisma.pmTemplate.update({ where: { id }, data });
    await logEdit(prisma, user, 'pm_templates', id, 'ALL_FIELDS', { machineType: before.machineType, task: before.task, frequencyDays: before.frequencyDays, stdMinutes: before.stdMinutes, active: before.active }, data);
    return { id };
  }
  const row = await prisma.pmTemplate.create({ data });
  await logEdit(prisma, user, 'pm_templates', row.id, 'ALL_FIELDS', 'NONE (New Record)', data);
  return { id: row.id };
}

// ---------------------------------------------------------------- daily job card

/** The job card of a date with its lines and efficiency. */
export async function getJobCard(dateRaw?: string) {
  const date = isoDate(dateRaw) ?? istClock(new Date()).date;
  const card = await prisma.maintenanceJobCard.findFirst({ where: { cardDate: day(date), deletedAt: null }, include: { lines: { orderBy: { id: 'asc' } } } });
  const machines = await prisma.machine.findMany({ select: { id: true, code: true, name: true, active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
  const code = new Map(machines.map((m) => [m.id, m.code]));
  const s = await getFactorySettings();
  // R109: the machine pick-list for "Currently working on which machine?" (asked before the card is made).
  if (!card) {
    // Machines already under work by someone (refused for another person when the card is made): named in the list.
    const running = await prisma.maintenanceJobLine.findMany({ where: { startedAt: { not: null }, finishedAt: null, done: false, machineId: { not: null }, card: { deletedAt: null } }, select: { machineId: true, card: { select: { assignee: true } } } });
    const busy = new Map(running.map((r) => [r.machineId!, r.card.assignee]));
    return { date, card: null, maintenancePerson: s.maintenancePerson, machines: machines.filter((m) => m.active).map((m) => ({ id: m.id, label: `${m.code} – ${m.name}${busy.has(m.id) ? ` (under work by ${busy.get(m.id)})` : ''}`, busyBy: busy.get(m.id) ?? null })) };
  }
  // Template FAC-04: Not done + remark, photo per line (maintenance_line_outcomes).
  const outcomes = new Map((await prisma.maintenanceLineOutcome.findMany({ where: { lineId: { in: card.lines.map((l) => l.id) } } })).map((o) => [o.lineId, o]));
  return {
    date,
    maintenancePerson: s.maintenancePerson,
    card: {
      id: card.id,
      assignee: card.assignee,
      status: card.status,
      remarks: card.remarks,
      efficiency: efficiency(card.lines),
      lines: card.lines.map((l) => ({
        id: l.id,
        machine: l.machineId ? (code.get(l.machineId) ?? `#${l.machineId}`) : '–',
        kind: l.kind,
        task: l.task,
        stdMinutes: l.stdMinutes,
        startedAt: l.startedAt?.toISOString() ?? null,
        finishedAt: l.finishedAt?.toISOString() ?? null,
        actualMinutes: l.actualMinutes,
        done: l.done,
        remarks: l.remarks,
        notDone: outcomes.get(l.id)?.notDone ?? false,
        photoKey: outcomes.get(l.id)?.photoKey ?? null,
        photoName: outcomes.get(l.id)?.photoName ?? null,
      })),
    },
  };
}

/**
 * Create the day's job card for the maintenance person: PM tasks due (by template frequency and the last
 * time each was done) + open breakdown tickets not on an open card. One card per date.
 *
 * R109 (Puja 05-12-2026): first the maintenance person answers "Currently working on which machine?" (a machine,
 * or NONE = free). The card is made only after that. The job running on the picked machine continues on the new
 * card (first line, already started); machines someone else is working on are not put on this card.
 */
export async function generateJobCard(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const cur = String(i.currentMachine ?? '').trim().toUpperCase();
  if (!cur) throw new UserError('First answer "Currently working on which machine?" – pick the machine, or "None – free".');
  const curMachineId = cur === 'NONE' ? null : Number(cur) || null;
  if (cur !== 'NONE' && !curMachineId) throw new UserError('Pick the machine you are working on, or "None – free".');
  const date = isoDate(i.date) ?? istClock(new Date()).date;
  const s = await getFactorySettings();
  const assignee = str(i.assignee, 100) ?? s.maintenancePerson;
  if (!assignee) throw new UserError('Set the maintenance person (Factory Settings) or type the name.');
  const exists = await prisma.maintenanceJobCard.findFirst({ where: { cardDate: day(date) } });
  if (exists && !exists.deletedAt) throw new UserError(`The job card for ${date} already exists.`);
  const [machines, templates, done, bds, onCards] = await Promise.all([
    prisma.machine.findMany({ where: { active: true }, select: { id: true, code: true, operation: true, eqptType: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }),
    prisma.pmTemplate.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
    prisma.maintenanceJobLine.findMany({ where: { done: true, templateId: { not: null }, card: { deletedAt: null } }, select: { machineId: true, templateId: true, card: { select: { cardDate: true } } } }),
    prisma.machineBreakdown.findMany({ where: { toAt: null, deletedAt: null }, select: { id: true, machineId: true, reason: true, ticketNo: true } }),
    prisma.maintenanceJobLine.findMany({ where: { breakdownId: { not: null }, done: false, card: { deletedAt: null } }, select: { breakdownId: true } }),
  ]);
  // Jobs under work now: started, not finished, not done, on a live card (any date).
  const running = await prisma.maintenanceJobLine.findMany({ where: { startedAt: { not: null }, finishedAt: null, done: false, machineId: { not: null }, card: { deletedAt: null } }, select: { id: true, machineId: true, templateId: true, breakdownId: true, kind: true, task: true, stdMinutes: true, startedAt: true, card: { select: { assignee: true } } } });
  if (curMachineId && !machines.some((m) => m.id === curMachineId)) throw new UserError('That machine is not active in the machine master.');
  const mine = curMachineId ? running.filter((r) => r.machineId === curMachineId) : [];
  const busyByOthers = new Set(running.filter((r) => r.machineId !== curMachineId && r.card.assignee.toLowerCase() !== assignee.toLowerCase()).map((r) => r.machineId!));
  if (curMachineId && busyByOthers.has(curMachineId)) {
    const who = running.find((r) => r.machineId === curMachineId)?.card.assignee;
    throw new UserError(`That machine is already under work by ${who ?? 'someone else'} – it is not given to anyone else. Pick your own machine or "None – free".`);
  }
  const last = new Map<string, string>();
  for (const l of done) {
    const k = `${l.machineId}|${l.templateId}`;
    const d = d10(l.card.cardDate)!;
    if (!last.has(k) || last.get(k)! < d) last.set(k, d);
  }
  const pm = pmDueLines(machines, templates, last, date);
  const code = new Map(machines.map((m) => [m.id, m.code]));
  const taken = new Set(onCards.map((x) => x.breakdownId));
  const now = new Date();
  // The current job continues on the card (first, already started); a machine with no open line gets a "continue" line.
  const carry = curMachineId
    ? mine.length
      ? mine.map((r) => ({ machineId: r.machineId, templateId: r.templateId, breakdownId: r.breakdownId, kind: r.kind, task: r.task.startsWith('(continued) ') ? r.task : `(continued) ${r.task}`, stdMinutes: r.stdMinutes, startedAt: r.startedAt ?? now }))
      : [{ machineId: curMachineId, templateId: null, breakdownId: bds.find((b) => b.machineId === curMachineId && !taken.has(b.id))?.id ?? null, kind: bds.some((b) => b.machineId === curMachineId && !taken.has(b.id)) ? 'BREAKDOWN' : 'PM', task: `${machines.find((m) => m.id === curMachineId)?.code ?? ''}: current work (continued)`.trim(), stdMinutes: null, startedAt: now }]
    : [];
  for (const c of carry) if (c.breakdownId) taken.add(c.breakdownId);
  const skip = (machineId: number | null) => !!machineId && (busyByOthers.has(machineId) || machineId === curMachineId);
  const bdLines = bds.filter((b) => !taken.has(b.id) && !busyByOthers.has(b.machineId)).map((b) => ({ machineId: b.machineId, breakdownId: b.id, kind: 'BREAKDOWN', task: `${code.get(b.machineId) ?? ''}: ${b.ticketNo ?? 'Breakdown'} – ${b.reason}`.trim(), stdMinutes: null }));
  const pmLines = pm.filter((p) => !skip(p.machineId));
  return prisma.$transaction(async (tx) => {
    if (exists?.deletedAt) await tx.maintenanceJobCard.delete({ where: { id: exists.id } });
    const card = await tx.maintenanceJobCard.create({
      data: {
        cardDate: day(date),
        assignee,
        createdByName: user.name,
        remarks: curMachineId ? `Currently working on: ${machines.find((m) => m.id === curMachineId)?.code ?? curMachineId}` : 'Currently working on: none (free)',
        lines: { create: [...carry, ...bdLines, ...pmLines.map((p) => ({ machineId: p.machineId, templateId: p.templateId, kind: 'PM', task: p.task, stdMinutes: p.stdMinutes }))] },
      },
    });
    // The carried job's old line is closed as "continued" so the machine is under work on one card only.
    if (mine.length) await tx.maintenanceJobLine.updateMany({ where: { id: { in: mine.map((r) => r.id) } }, data: { finishedAt: now, remarks: `Continued on the job card of ${date}` } });
    await logEdit(tx, user, 'maintenance_job_cards', card.id, 'CREATED', null, { date, assignee, currentMachine: curMachineId ?? 'NONE', continued: carry.length, pm: pmLines.length, breakdowns: bdLines.length, skippedBusyMachines: [...busyByOthers] });
    return { id: card.id, lines: carry.length + pmLines.length + bdLines.length, continued: carry.length, skipped: busyByOthers.size };
  });
}

/** Start / finish / done on a job card line. Finish records the actual minutes (efficiency). */
export async function updateJobLine(id: number, raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const action = String(i.action ?? '');
  const l = await prisma.maintenanceJobLine.findUnique({ where: { id }, include: { card: { select: { deletedAt: true, cardDate: true } } } });
  if (!l || l.card.deletedAt) throw new UserError('Line not found.');
  const now = new Date();
  let data: Prisma.MaintenanceJobLineUpdateInput;
  if (action === 'start') {
    if (l.startedAt) throw new UserError('Already started.');
    data = { startedAt: now };
  } else if (action === 'finish') {
    if (!l.startedAt) throw new UserError('Start the task first.');
    data = { finishedAt: now, actualMinutes: Math.max(1, minutesBetween(l.startedAt, now)), done: true, remarks: str(i.remarks, 300) ?? l.remarks };
  } else if (action === 'manual') {
    const mins = reqNum(i.actualMinutes, 'Actual minutes', { min: 1, max: 1440 });
    data = { actualMinutes: mins, done: true, finishedAt: l.finishedAt ?? now, remarks: str(i.remarks, 300) ?? l.remarks };
  } else if (action === 'times') {
    // User 04-12-2026: start / end time written on the printed day job card, entered afterwards (HH:MM, card date, IST).
    const hm = (v: unknown, label: string) => {
      const m = String(v ?? '').trim().match(/^([01]?\d|2[0-3])[:.]([0-5]\d)$/);
      if (!m) throw new UserError(`${label}: write the time as HH:MM.`);
      return new Date(`${d10(l.card.cardDate)}T${m[1].padStart(2, '0')}:${m[2]}:00+05:30`);
    };
    const st = hm(i.start, 'Start');
    const en = hm(i.end, 'End');
    if (en <= st) throw new UserError('End must be after start.');
    data = { startedAt: st, finishedAt: en, actualMinutes: workMinutes(d10(l.card.cardDate)!, st, en), done: true, remarks: str(i.remarks, 300) ?? l.remarks };
  } else if (action === 'reopen') {
    data = { done: false, finishedAt: null, actualMinutes: null };
  } else if (action === 'notdone') {
    // Template FAC-04 "Done / Not done + remark": not done needs the remark; the line stays open on the card.
    const remark = str(i.remarks, 300);
    if (!remark) throw new UserError('Give the remark (why not done).');
    data = { done: false, finishedAt: null, actualMinutes: null, remarks: remark };
  } else throw new UserError('Unknown action.');
  await prisma.maintenanceJobLine.update({ where: { id }, data });
  if (action === 'notdone' || action === 'finish' || action === 'manual' || action === 'times' || action === 'reopen') {
    const notDone = action === 'notdone';
    await prisma.maintenanceLineOutcome.upsert({
      where: { lineId: id },
      create: { lineId: id, notDone, remark: notDone ? str(i.remarks, 300) : null, updatedByName: user.name },
      update: { notDone, ...(notDone ? { remark: str(i.remarks, 300) } : {}), updatedByName: user.name, updatedAt: new Date() },
    });
  }
  await logEdit(prisma, user, 'maintenance_job_lines', id, action, { done: l.done, actualMinutes: l.actualMinutes }, { ...(data as Record<string, unknown>) });
  const open = await prisma.maintenanceJobLine.count({ where: { cardId: l.cardId, done: false } });
  await prisma.maintenanceJobCard.update({ where: { id: l.cardId }, data: { status: open ? 'OPEN' : 'DONE' } });
  return { id };
}

/** Photo of a job card line (template FAC-04 "Photo"): stored in S3 by the action, key kept per line. */
export async function saveJobLinePhoto(id: number, photo: { key: string; name: string }, user: AuthUser) {
  const l = await prisma.maintenanceJobLine.findUnique({ where: { id }, include: { card: { select: { deletedAt: true } } } });
  if (!l || l.card.deletedAt) throw new UserError('Line not found.');
  const before = await prisma.maintenanceLineOutcome.findUnique({ where: { lineId: id } });
  await prisma.maintenanceLineOutcome.upsert({
    where: { lineId: id },
    create: { lineId: id, photoKey: photo.key, photoName: photo.name, updatedByName: user.name },
    update: { photoKey: photo.key, photoName: photo.name, updatedByName: user.name, updatedAt: new Date() },
  });
  await logEdit(prisma, user, 'maintenance_line_outcomes', id, 'photo', before?.photoName ?? 'NONE', photo.name);
  return { id };
}

/** Maintenance efficiency per person over a period (Σ std / Σ actual on done lines). */
export async function maintenanceEfficiency(from: string, to: string) {
  const cards = await prisma.maintenanceJobCard.findMany({ where: { cardDate: { gte: day(from), lte: day(to) }, deletedAt: null }, include: { lines: true } });
  const by = new Map<string, { done: boolean; stdMinutes: number | null; actualMinutes: number | null }[]>();
  for (const c of cards) by.set(c.assignee, [...(by.get(c.assignee) ?? []), ...c.lines]);
  return [...by.entries()].map(([person, lines]) => ({ person, tasks: lines.length, done: lines.filter((l) => l.done).length, ...efficiency(lines) }));
}

// ---------------------------------------------------------------- breakdown tickets (machine_breakdowns)

async function newTicketNo(tx: Prisma.TransactionClient, at: Date) {
  const year = Number(istClock(at).date.slice(0, 4));
  const rows = await tx.machineBreakdown.findMany({ where: { ticketNo: { startsWith: `BD-${year}-` } }, select: { ticketNo: true } });
  return nextTicketNo(rows.map((r) => r.ticketNo), year);
}

/** Opened by an hourly entry "Idle – breakdown" when the machine has no open breakdown. */
export async function openTicketFromHourly(tx: Prisma.TransactionClient, machineId: number, reason: string, fromAt: Date, user: AuthUser): Promise<number> {
  const open = await tx.machineBreakdown.findFirst({ where: { machineId, toAt: null, deletedAt: null }, select: { id: true } });
  if (open) return open.id;
  const ticketNo = await newTicketNo(tx, fromAt);
  const b = await tx.machineBreakdown.create({ data: { machineId, fromAt, reason, ticketNo, status: 'OPEN', priority: 'HIGH', source: 'HOURLY', createdByName: user.name } });
  await logEdit(tx, user, 'machine_breakdowns', b.id, 'CREATED', null, { ticketNo, machineId, reason, source: 'HOURLY' });
  return b.id;
}

export async function listTickets(status: 'OPEN' | 'ALL' = 'OPEN') {
  const rows = await prisma.machineBreakdown.findMany({ where: { deletedAt: null, ...(status === 'OPEN' ? { toAt: null } : {}) }, orderBy: { fromAt: 'desc' }, take: 200 });
  const machines = await prisma.machine.findMany({ select: { id: true, code: true } });
  const code = new Map(machines.map((m) => [m.id, m.code]));
  const now = Date.now();
  return rows.map((b) => ({
    id: b.id,
    ticketNo: b.ticketNo ?? `#${b.id}`,
    machine: code.get(b.machineId) ?? `#${b.machineId}`,
    machineId: b.machineId,
    fromAt: b.fromAt.toISOString(),
    toAt: b.toAt?.toISOString() ?? null,
    hours: Math.round((((b.toAt?.getTime() ?? now) - b.fromAt.getTime()) / 3_600_000) * 10) / 10,
    reason: b.reason,
    status: b.toAt ? 'CLOSED' : (b.status ?? 'OPEN'),
    priority: b.priority,
    assignedTo: b.assignedTo,
    rootCause: b.rootCause,
    actionTaken: b.actionTaken,
    sparesUsed: b.sparesUsed,
    source: b.source,
    createdByName: b.createdByName,
  }));
}

/** Raise a breakdown ticket (shop floor). */
export async function raiseTicket(raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const machineId = reqNum(i.machineId, 'Machine', { min: 1 });
  const reason = str(i.reason, 300);
  if (!reason) throw new UserError('Reason is required.');
  const priority = ['HIGH', 'NORMAL', 'LOW'].includes(String(i.priority)) ? String(i.priority) : 'NORMAL';
  return prisma.$transaction(async (tx) => {
    const m = await tx.machine.findUnique({ where: { id: machineId }, select: { code: true } });
    if (!m) throw new UserError('Machine not found.');
    if (await tx.machineBreakdown.findFirst({ where: { machineId, toAt: null, deletedAt: null }, select: { id: true } })) throw new UserError(`${m.code} already has an open breakdown ticket.`);
    const fromAt = new Date();
    const ticketNo = await newTicketNo(tx, fromAt);
    const assignedTo = str(i.assignedTo, 100);
    const b = await tx.machineBreakdown.create({ data: { machineId, fromAt, reason, ticketNo, priority, assignedTo, status: assignedTo ? 'ASSIGNED' : 'OPEN', source: 'TICKET', createdByName: user.name } });
    await logEdit(tx, user, 'machine_breakdowns', b.id, 'CREATED', null, { ticketNo, machine: m.code, reason, priority, assignedTo });
    return { id: b.id, ticketNo };
  });
}

export async function assignTicket(id: number, raw: unknown, user: AuthUser) {
  const assignedTo = str(obj(raw).assignedTo, 100);
  if (!assignedTo) throw new UserError('Give the maintenance person.');
  const b = await prisma.machineBreakdown.findUnique({ where: { id } });
  if (!b || b.deletedAt) throw new UserError('Ticket not found.');
  if (b.toAt) throw new UserError('Ticket is closed.');
  await prisma.machineBreakdown.update({ where: { id }, data: { assignedTo, status: 'ASSIGNED' } });
  await logEdit(prisma, user, 'machine_breakdowns', id, 'assigned_to', b.assignedTo, assignedTo);
  return { id };
}

/** Close: machine back in service now, with root cause / action / spares. */
export async function closeTicket(id: number, raw: unknown, user: AuthUser) {
  const i = obj(raw);
  const actionTaken = str(i.actionTaken, 300);
  if (!actionTaken) throw new UserError('Write the action taken.');
  const b = await prisma.machineBreakdown.findUnique({ where: { id } });
  if (!b || b.deletedAt) throw new UserError('Ticket not found.');
  if (b.toAt) throw new UserError('Ticket is already closed.');
  const toAt = new Date();
  await prisma.machineBreakdown.update({ where: { id }, data: { toAt, actionTaken, rootCause: str(i.rootCause, 300), sparesUsed: str(i.sparesUsed, 300), status: 'CLOSED' } });
  await logEdit(prisma, user, 'machine_breakdowns', id, 'CLOSED', null, { toAt: toAt.toISOString(), actionTaken });
  return { id };
}

/**
 * Photo of the filled-in printed day job card (user 04-12-2026): AI reads each row (no., start, end, done, remark) and
 * the times are filled in automatically (action "times", break taken out). Lines already done, or rows the AI could
 * not read, are left for hand entry; the photo is kept with the card. One cached AI call per photo.
 */
export async function readJobCardPhoto(dateRaw: string | undefined, file: File, user: AuthUser): Promise<string> {
  const v = await getJobCard(dateRaw);
  if (!v.card) throw new UserError('No job card for this date.');
  const { geminiConfigured, geminiJson, geminiMimeOf } = await import('@/lib/gemini');
  const { archiveFile, s3Configured } = await import('@/lib/s3');
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = geminiMimeOf(file.name) ?? (file.type.startsWith('image/') ? file.type : null);
  if (s3Configured) await archiveFile(`maintenance/${v.date}`, file.name.slice(0, 200), buf, file.type || 'application/octet-stream').catch(() => null);
  if (!mime || !geminiConfigured()) throw new UserError('The photo is kept, but AI reading is not available – enter the times by hand.');
  type Row = { no?: number; machine?: string; start?: string; end?: string; done?: boolean; remark?: string };
  const r = await geminiJson<{ rows: Row[] }>({
    files: [{ name: file.name, mimeType: mime, data: buf }],
    prompt: 'This is a filled-in printed maintenance job card. For every row return the row number (#), the machine, the handwritten start time and end time as HH:MM (24 h), whether it is marked done, and the remark. Leave a field out when nothing is written.',
    schema: { type: 'object', properties: { rows: { type: 'array', items: { type: 'object', properties: { no: { type: 'number' }, machine: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, done: { type: 'boolean' }, remark: { type: 'string' } } } } }, required: ['rows'] },
    purpose: 'maintenance_card_read',
  });
  let filled = 0;
  const skipped: string[] = [];
  for (const row of r.data.rows ?? []) {
    const l = row.no ? v.card.lines[row.no - 1] : v.card.lines.find((x) => row.machine && x.machine.toUpperCase() === row.machine.trim().toUpperCase());
    if (!l) continue;
    if (l.done) continue;
    if (!row.start || !row.end) {
      skipped.push(`#${row.no ?? '?'}`);
      continue;
    }
    try {
      await updateJobLine(l.id, { action: 'times', start: row.start, end: row.end, remarks: row.remark }, user);
      filled++;
    } catch (e) {
      skipped.push(`#${row.no ?? '?'} (${(e as Error).message})`);
    }
  }
  return `Filled ${filled} job(s) from the photo.${skipped.length ? ` Check by hand: ${skipped.slice(0, 8).join(', ')}.` : ''}`;
}

// ---------------------------------------------------------------- machine tiles + problem record with AI causes (user 04-12-2026)

export interface MachineTile {
  id: number;
  code: string;
  name: string | null;
  operation: string | null;
  today: number;
  yesterday: number;
  dayBefore: number;
  week: number;
  prevWeek: number;
  month: number;
  prevMonth: number;
  idle: boolean;
  idleWhy: string | null;
  ticket: string | null;
}

/** Pieces made per machine (production card entries): yesterday vs day before, last 7 vs previous 7 days, 30 vs 30. */
export async function machineTiles(): Promise<MachineTile[]> {
  const now = istClock(new Date()).date;
  const at = (d: number) => new Date(new Date(`${now}T00:00:00+05:30`).getTime() - d * 86_400_000);
  const [machines, rows, open] = await Promise.all([
    prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, operation: true } }),
    prisma.$queryRaw<{ machineId: number; d: number; pcs: number }[]>`SELECT machine_id AS "machineId", (date_trunc('day', entered_at AT TIME ZONE 'Asia/Kolkata')::date - ${now}::date)::int AS d, coalesce(sum(qty_made), 0)::int AS pcs
      FROM production_entry WHERE entered_at >= ${at(60)} GROUP BY 1, 2`,
    prisma.machineBreakdown.findMany({ where: { toAt: null, deletedAt: null }, select: { machineId: true, ticketNo: true, reason: true } }),
  ]);
  const sum = (id: number, from: number, to: number) => rows.filter((r) => r.machineId === id && r.d >= from && r.d <= to).reduce((t, r) => t + r.pcs, 0);
  return machines.map((m) => {
    const t = open.find((b) => b.machineId === m.id) ?? null;
    const today = sum(m.id, 0, 0);
    const yesterday = sum(m.id, -1, -1);
    const idle = !!t || today === 0;
    return {
      id: m.id,
      code: m.code,
      name: m.name,
      operation: m.operation,
      today,
      yesterday,
      dayBefore: sum(m.id, -2, -2),
      week: sum(m.id, -6, 0),
      prevWeek: sum(m.id, -13, -7),
      month: sum(m.id, -29, 0),
      prevMonth: sum(m.id, -59, -30),
      idle,
      idleWhy: t ? `Breakdown ${t.ticketNo ?? ''}: ${t.reason}`.trim() : today === 0 ? 'No production today' : null,
      ticket: t?.ticketNo ?? null,
    };
  });
}

/**
 * Problem record of a machine (photo + what happened): raises the breakdown ticket (if none is open) and, when asked,
 * an AI reading of the likely causes and the checks to make (one cached call per photo + text). The advice is stored
 * in the edit log of the ticket; the maintenance person still decides.
 */
export async function recordMachineProblem(input: { machineId: number; problem: string; photo: File | null; askAi: boolean }, user: AuthUser): Promise<string> {
  const problem = input.problem.trim().slice(0, 500);
  if (problem.length < 3) throw new UserError('Write what is wrong with the machine.');
  const m = await prisma.machine.findUnique({ where: { id: input.machineId }, select: { code: true, name: true, operation: true, eqptType: true } });
  if (!m) throw new UserError('Machine not found.');
  let photo: { buf: Buffer; name: string; mime: string } | null = null;
  if (input.photo && input.photo.size > 0) {
    if (input.photo.size > 15 * 1024 * 1024) throw new UserError('Photo is larger than 15 MB.');
    photo = { buf: Buffer.from(await input.photo.arrayBuffer()), name: input.photo.name.slice(0, 200), mime: input.photo.type || 'image/jpeg' };
  }
  const { archiveFile, s3Configured } = await import('@/lib/s3');
  const photoKey = photo && s3Configured ? await archiveFile(`machines/${m.code}`, photo.name, photo.buf, photo.mime).catch(() => null) : null;
  const open = await prisma.machineBreakdown.findFirst({ where: { machineId: input.machineId, toAt: null, deletedAt: null }, select: { id: true, ticketNo: true } });
  const ticket = open ?? (await raiseTicket({ machineId: input.machineId, reason: problem, priority: 'HIGH' }, user));
  let advice = '';
  if (input.askAi) {
    const { geminiConfigured, geminiJson, geminiMimeOf } = await import('@/lib/gemini');
    if (geminiConfigured()) {
      const files = photo && (geminiMimeOf(photo.name) ?? (photo.mime.startsWith('image/') ? photo.mime : null)) ? [{ name: photo.name, mimeType: geminiMimeOf(photo.name) ?? photo.mime, data: photo.buf }] : [];
      const r = await geminiJson<{ causes: string[]; checks: string[]; safety?: string }>({
        files,
        prompt: `A steel fabrication shop machine has stopped or is not working well. Machine: ${m.code}${m.name ? ` (${m.name})` : ''}, type / operation: ${m.eqptType ?? m.operation ?? 'not known'}. Problem written by the operator: "${problem}". ${files.length ? 'A photo of the problem is attached.' : ''} List the most likely causes (most likely first, short) and the checks the maintenance person should make, in plain words. Add one safety line if relevant. Do not invent facts about this machine that are not given.`,
        schema: { type: 'object', properties: { causes: { type: 'array', items: { type: 'string' } }, checks: { type: 'array', items: { type: 'string' } }, safety: { type: 'string' } }, required: ['causes', 'checks'] },
        purpose: 'machine_problem_causes',
      }).catch(() => null);
      if (r) advice = `Possible causes: ${r.data.causes.slice(0, 5).join('; ')}. Check: ${r.data.checks.slice(0, 5).join('; ')}.${r.data.safety ? ` Safety: ${r.data.safety}` : ''}`;
      else advice = 'AI could not answer now.';
    } else advice = 'AI is not set up on this server.';
  }
  await prisma.editLog.create({ data: { tableName: 'machine_breakdowns', recordId: ticket.id, fieldName: 'problem record', oldValue: null, newValue: `${problem}${photoKey ? ` · photo ${photoKey}` : ''}${advice ? ` · AI: ${advice}` : ''}`.slice(0, 2000), userName: user.name } });
  return `${m.code}: ${open ? 'added to open ticket' : 'breakdown ticket raised'} ${ticket.ticketNo ?? ''}.${advice ? ` ${advice}` : ''}`;
}
