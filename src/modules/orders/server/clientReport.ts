import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';

// Weekly client execution report (user 05-12-2026): per order a mail (Monday 10:00, n8n) to the order's client
// contacts with a read-only portal link (per order, expiring, no login). Content: order no., items, stage-wise
// progress of the unexecuted balance, inspection / dispatch dates, pending from the client. NEVER rates, values,
// costs, margins, other orders or other clients' names. Ceebuild branding only.
// The first mail per order is held for Puja's approval; Puja can switch it off per order. Mails go out only when
// CLIENT_REPORT_SEND=on on the server (default: logged "would send" – never mail a real client in development).
// Tables: migration 20261205190000_client_reports (guarded raw SQL).

const LINK_DAYS = 14;

export interface ClientReport {
  poNumber: string;
  project: string | null;
  asOn: string;
  items: string[];
  unexecutedMt: number;
  dispatchedMt: number;
  orderedMt: number;
  stages: { label: string; donePct: number | null; text: string | null }[];
  inspections: { callNo: string | null; date: string | null; status: string }[];
  dispatches: { date: string; mt: number }[];
  pendingFromClient: string[];
}

/** Report data of one order – no money, no other orders / clients. */
export async function clientReportData(orderId: number): Promise<ClientReport> {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, project: true, poLines: { select: { description: true }, orderBy: { lineNo: 'asc' } } } });
  if (!o) throw new UserError('Order not found.');
  const { orderStageProgress } = await import('@/modules/production/server/dailyPlan');
  const prog = (await orderStageProgress().catch(() => [])).find((p) => p.orderId === orderId);
  const [calls, dispatches, qap] = await Promise.all([
    prisma.inspectionCall.findMany({ where: { orderId }, orderBy: { id: 'asc' }, select: { callNo: true, callDate: true, scheduledDate: true, status: true } }),
    prisma.dispatch.findMany({ where: { orderId }, orderBy: { dispatchDate: 'asc' }, select: { dispatchDate: true, wtKg: true } }),
    prisma.orderQap.findUnique({ where: { orderId }, select: { status: true, qapNo: true } }).catch(() => null),
  ]);
  const pending: string[] = [];
  if (qap && qap.status !== 'APPROVED') pending.push(`QAP ${qap.qapNo} – approval`);
  for (const c of calls) if (['SENT', 'AWAITING_REPLY', 'PENDING'].includes(String(c.status))) pending.push(`Inspection call ${c.callNo ?? ''} – inspection date / reply`);
  const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  return {
    poNumber: o.poNumber,
    project: o.project,
    asOn: new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10),
    items: o.poLines.map((l) => l.description).filter((x): x is string => !!x).slice(0, 30),
    unexecutedMt: Math.round((prog?.unexecKg ?? 0) / 100) / 10,
    dispatchedMt: Math.round((prog?.dispatchedKg ?? 0) / 100) / 10,
    orderedMt: Math.round((prog?.fabKg ?? 0) / 100) / 10,
    stages: (prog?.ux ?? []).map((s) => ({ label: s.label, donePct: s.pct >= 0 ? s.pct : null, text: s.pct === -2 ? 'in progress' : null })),
    inspections: calls.map((c) => ({ callNo: c.callNo, date: ymd(c.scheduledDate ?? c.callDate), status: String(c.status) })),
    dispatches: dispatches.map((d) => ({ date: ymd(d.dispatchDate)!, mt: Math.round((d.wtKg ? Number(d.wtKg) : 0) / 100) / 10 })),
    pendingFromClient: pending,
  };
}

export async function orderForToken(token: string): Promise<number | null> {
  try {
    const r = await prisma.$queryRaw<{ order_id: number }[]>(Prisma.sql`SELECT order_id FROM client_report_links WHERE token = ${token} AND expires_at > now()`);
    return r[0]?.order_id ?? null;
  } catch {
    return null;
  }
}

async function newLink(orderId: number): Promise<string> {
  const token = randomBytes(24).toString('base64url');
  await prisma.$executeRaw(Prisma.sql`INSERT INTO client_report_links (token, order_id, expires_at) VALUES (${token}, ${orderId}, now() + ${`${LINK_DAYS} days`}::interval)`);
  return token;
}

export interface ClientReportSetting { orderId: number; poNumber: string; enabled: boolean; contacts: string | null; firstApproved: boolean; lastStatus: string | null; lastAt: string | null }

export async function clientReportSettings(): Promise<{ rows: ClientReportSetting[]; setUp: boolean }> {
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true }, orderBy: { poNumber: 'asc' } });
  try {
    const [s, l] = await Promise.all([
      prisma.$queryRaw<{ order_id: number; enabled: boolean; contacts: string | null; first_approved_at: Date | null }[]>(Prisma.sql`SELECT order_id, enabled, contacts, first_approved_at FROM client_report_orders`),
      prisma.$queryRaw<{ order_id: number; status: string; created_at: Date }[]>(Prisma.sql`SELECT DISTINCT ON (order_id) order_id, status, created_at FROM client_report_log ORDER BY order_id, id DESC`),
    ]);
    const S = new Map(s.map((x) => [x.order_id, x]));
    const L = new Map(l.map((x) => [x.order_id, x]));
    return { setUp: true, rows: orders.map((o) => ({ orderId: o.id, poNumber: o.poNumber, enabled: S.get(o.id)?.enabled ?? true, contacts: S.get(o.id)?.contacts ?? null, firstApproved: !!S.get(o.id)?.first_approved_at, lastStatus: L.get(o.id)?.status ?? null, lastAt: L.get(o.id)?.created_at.toISOString() ?? null })) };
  } catch {
    return { setUp: false, rows: orders.map((o) => ({ orderId: o.id, poNumber: o.poNumber, enabled: true, contacts: null, firstApproved: false, lastStatus: null, lastAt: null })) };
  }
}

export async function saveClientReportSetting(i: Record<string, unknown>, user: AuthUser): Promise<string> {
  if (!isAdminRole(user.role)) throw new UserError('Only an Admin sets the client report.');
  const orderId = Number(i.orderId) || 0;
  const enabled = i.enabled === 'on' || i.enabled === 'true';
  const contacts = String(i.contacts ?? '').split(/[,;\s]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).join(', ') || null;
  const approve = i.approveFirst === 'on';
  try {
    await prisma.$executeRaw(Prisma.sql`INSERT INTO client_report_orders (order_id, enabled, contacts, first_approved_by, first_approved_at, updated_by)
      VALUES (${orderId}, ${enabled}, ${contacts}, ${approve ? user.name : null}, ${approve ? new Date() : null}, ${user.name})
      ON CONFLICT (order_id) DO UPDATE SET enabled = EXCLUDED.enabled, contacts = EXCLUDED.contacts,
        first_approved_by = coalesce(client_report_orders.first_approved_by, EXCLUDED.first_approved_by), first_approved_at = coalesce(client_report_orders.first_approved_at, EXCLUDED.first_approved_at),
        updated_by = EXCLUDED.updated_by, updated_at = now()`);
  } catch {
    throw new UserError('Client reports are not set up on the server yet (migration 20261205190000_client_reports).');
  }
  await prisma.editLog.create({ data: { tableName: 'client_report_orders', recordId: orderId, fieldName: 'settings', oldValue: null, newValue: JSON.stringify({ enabled, contacts, approve }), ...auditUser(user) } });
  return 'Client report settings saved.';
}

/** Weekly run (n8n, Monday 10:00): held for approval / would send / sent, logged per order. */
export async function weeklyClientReports(baseUrl: string): Promise<{ held: number; wouldSend: number; sent: number; noContact: number; failed: number }> {
  const { rows, setUp } = await clientReportSettings();
  if (!setUp) return { held: 0, wouldSend: 0, sent: 0, noContact: 0, failed: 0 };
  const sendOn = String(process.env.CLIENT_REPORT_SEND ?? '').toLowerCase() === 'on';
  const res = { held: 0, wouldSend: 0, sent: 0, noContact: 0, failed: 0 };
  const log = (orderId: number, status: string, to: string | null, token: string | null, note: string | null) => prisma.$executeRaw(Prisma.sql`INSERT INTO client_report_log (order_id, status, to_mails, token, note) VALUES (${orderId}, ${status}, ${to}, ${token}, ${note})`);
  // No duplicate mail (05-12-2026): an order already mailed (or logged "would send") in the last 6 days is skipped.
  const recent = new Set(
    (await prisma.$queryRaw<{ order_id: number }[]>(Prisma.sql`SELECT DISTINCT order_id FROM client_report_log WHERE status IN ('SENT', 'WOULD_SEND') AND created_at >= now() - interval '6 days'`).catch(() => [])).map((x) => x.order_id),
  );
  for (const r of rows.filter((x) => x.enabled && !recent.has(x.orderId))) {
    if (!r.contacts) {
      res.noContact++;
      await log(r.orderId, 'NO_CONTACT', null, null, 'no client contact set');
      continue;
    }
    if (!r.firstApproved) {
      res.held++;
      await log(r.orderId, 'HELD_FOR_APPROVAL', r.contacts, null, 'first mail – Puja approves');
      continue;
    }
    const token = await newLink(r.orderId);
    const link = `${baseUrl.replace(/\/+$/, '')}/client-report/${token}`;
    if (!sendOn) {
      res.wouldSend++;
      await log(r.orderId, 'WOULD_SEND', r.contacts, token, 'CLIENT_REPORT_SEND is off');
      continue;
    }
    try {
      const d = await clientReportData(r.orderId);
      const { callN8n } = await import('@/lib/n8n');
      const { MAIL_FROM } = await import('@/modules/inspection/server/calls');
      const body = `Dear Sir / Madam,\n\nWeekly execution status of your order ${d.poNumber}${d.project ? ` (${d.project})` : ''} as on ${d.asOn}:\nOrdered ${d.orderedMt} MT · dispatched ${d.dispatchedMt} MT · balance ${d.unexecutedMt} MT.\n${d.pendingFromClient.length ? `\nPending from your side:\n- ${d.pendingFromClient.join('\n- ')}\n` : ''}\nDetails (read-only, valid ${LINK_DAYS} days): ${link}\n\nRegards,\nCeebuild Company (P) Ltd.`;
      const out = await callN8n<{ ok?: boolean; error?: string }>('ceebuild-send-mail', { from: MAIL_FROM, to: r.contacts.split(/,\s*/), cc: [], subject: `Ceebuild – weekly execution status – ${d.poNumber}`, body, attachments: [], ref: { kind: 'CLIENT_REPORT', orderId: r.orderId } }, AbortSignal.timeout(60_000));
      if (out?.ok === false) throw new Error(out.error ?? 'n8n did not send');
      res.sent++;
      await log(r.orderId, 'SENT', r.contacts, token, null);
    } catch (e) {
      res.failed++;
      await log(r.orderId, 'FAILED', r.contacts, token, (e as Error).message.slice(0, 300));
    }
  }
  return res;
}
