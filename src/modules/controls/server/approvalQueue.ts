import 'server-only';
import { createHash, randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import {
  canDecide,
  detectPoSplitting,
  hoursBetween,
  isAway,
  monthlyApprovalsReport,
  requiredTier,
  routeItem,
  tiersFor,
  type ActionRow,
  type MatrixRow,
  type PoLike,
} from '@/lib/controls/approvals';
import { waQueue } from '@/lib/wa/outbox';
import { decideApprovalRequest } from '@/modules/approvalRequests/server';
import { decideBomCheck } from '@/modules/bomCheck/server/query';
import { reviewManualPrices } from '@/modules/costing/server/manualReview';
import { decideMakerChecker, decideUnlock } from './audit';
import { DOCKET_NOT_CLOSED } from '@/modules/enquiry/server/autoLost';
import { loadControlSettings, loadMatrix } from './settings';

const sql = Prisma.sql;

/**
 * Single approval queue (spec 7D, delegation of authority): every pending approval in the app, from
 * registered sources. A module adds its approvals by registerApprovalSource() (its own table), or simply
 * by submitForApproval() (generic `approval_queue_items`; read the decision with queueItemDecision()
 * or register an applier with registerQueueApplier()).
 */
export interface RawQueueItem {
  /** Unique within the source, e.g. the row id. */
  ref: string;
  approvalType: string;
  title: string;
  detail: string;
  orderId: number | null;
  order: string | null;
  party: string | null;
  /** Rs value for limit checks (null = no value). */
  amount: number | null;
  requestedBy: string | null;
  /** ISO */
  requestedAt: string;
  href: string;
}

export interface ApprovalSource {
  id: string;
  label: string;
  load(): Promise<RawQueueItem[]>;
  /** Decide in the queue / by WhatsApp link. Omitted = "Open" only (decided on its own screen). */
  decide?(ref: string, approve: boolean, remark: string, actor: AuthUser): Promise<string>;
}

export interface QueueItem extends RawQueueItem {
  key: string;
  source: string;
  sourceLabel: string;
  decidable: boolean;
  waitedHours: number;
  approver: string | null;
  escalated: boolean;
  escalatedWhy: string | null;
  tierLabel: string | null;
  limitNote: string | null;
  /** Escalation hours of the covering tier (null = no matrix tier) – APR-01 "Escalates at". */
  escalationHours: number | null;
}

const sources = new Map<string, ApprovalSource>();
export function registerApprovalSource(s: ApprovalSource) {
  sources.set(s.id, s);
}

type QueueApplier = (item: { id: number; refTable: string | null; refId: number | null; approve: boolean; remark: string }, actor: AuthUser) => Promise<string | void>;
const queueAppliers = new Map<string, QueueApplier>();
/** Run module code when a generic queue item of `source` is decided (e.g. release a PO). */
export function registerQueueApplier(source: string, fn: QueueApplier) {
  queueAppliers.set(source, fn);
}

const iso = (d: Date) => d.toISOString();
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

// ---------------------------------------------------------------- built-in sources

registerApprovalSource({
  id: 'apprreq',
  label: 'Production approval request',
  async load() {
    const rows = await prisma.$queryRaw<{ id: number; type: string; order_id: number | null; summary: string | null; reason: string; requested_by_name: string | null; requested_at: Date; po: string | null; client: string | null }[]>(sql`
      SELECT a.id, a.type, a.order_id, a.summary, a.reason, a.requested_by_name, a.requested_at, o.po_number AS po, o.client
      FROM approval_requests a LEFT JOIN orders o ON o.id = a.order_id WHERE a.status = 'PENDING'`);
    return rows.map((r) => ({
      ref: String(r.id),
      approvalType: 'APPROVAL_REQUEST',
      title: `${r.type.replace(/_/g, ' ').toLowerCase()}: ${r.summary ?? ''}`,
      detail: r.reason,
      orderId: r.order_id,
      order: r.po,
      party: r.client,
      amount: null,
      requestedBy: r.requested_by_name,
      requestedAt: iso(r.requested_at),
      href: '/production/approval-requests',
    }));
  },
  async decide(ref, approve, remark, actor) {
    const r = await decideApprovalRequest(Number(ref), approve, remark, actor);
    return 'result' in r && r.result ? String(r.result) : `Request ${r.status.toLowerCase()}.`;
  },
});

registerApprovalSource({
  id: 'bomcheck',
  label: 'BOM check – Pending Puja',
  async load() {
    const rows = await prisma.$queryRaw<{ id: number; docket_id: number; docket_no: string | null; party: string | null; fail_count: number; hard_fail: boolean; created_at: Date }[]>(sql`
      SELECT r.id, r.docket_id, r.docket_no, d.party_name AS party, r.fail_count, r.hard_fail, r.created_at
      FROM bom_check_runs r LEFT JOIN "docket-party-name" d ON d.id = r.docket_id
      WHERE r.status = 'PENDING_PUJA' AND r.superseded_by_id IS NULL AND ${DOCKET_NOT_CLOSED(sql`r.docket_id`)}`);
    return rows.map((r) => ({
      ref: String(r.id),
      approvalType: 'BOM_CHECK',
      title: `${r.docket_no ?? `Docket #${r.docket_id}`}: BOM check ${r.hard_fail ? '(hard fail – send back only)' : ''}`.trim(),
      detail: `${r.fail_count} failed check(s)`,
      orderId: null,
      order: r.docket_no,
      party: r.party,
      amount: null,
      requestedBy: 'BOM check (automatic)',
      requestedAt: iso(r.created_at),
      href: `/costing/docket/${r.docket_id}/bom-check/${r.id}`,
    }));
  },
  async decide(ref, approve, remark, actor) {
    const r = await decideBomCheck(Number(ref), approve ? 'APPROVE' : 'SEND_BACK', remark, actor);
    return `BOM check ${r.status === 'APPROVED_PUJA' ? 'approved' : 'sent back'}${r.offer ? ` – ${r.offer}` : ''}.`;
  },
});

registerApprovalSource({
  id: 'manualprice',
  label: 'Manual price',
  async load() {
    const rows = await prisma.$queryRaw<{ docket_id: number | null; docket_no: string | null; party: string | null; n: number; first: Date | null }[]>(sql`
      SELECT d.id AS docket_id, i.docket_no_qtn_no AS docket_no, max(d.party_name) AS party, count(*)::int AS n, min(d.created_at) AS first
      FROM "iteam-table" i LEFT JOIN "docket-party-name" d ON d.docket_no_qtn_no = i.docket_no_qtn_no
      WHERE i.price_source = 'MANUAL' AND i.price_review IS NULL AND i.price_approved_by IS NULL AND coalesce(btrim(i.price), '') <> ''
        AND (d.id IS NULL OR ${DOCKET_NOT_CLOSED(sql`d.id`)})
      GROUP BY 1, 2`);
    return rows
      .filter((r) => r.docket_no)
      .map((r) => ({
        ref: r.docket_no!,
        approvalType: 'MANUAL_PRICE',
        title: `${r.docket_no}: ${r.n} manual price line(s)`,
        detail: 'Priced by hand, not system costed',
        orderId: null,
        order: r.docket_no,
        party: r.party,
        amount: null,
        requestedBy: null,
        requestedAt: iso(r.first ?? new Date()),
        href: r.docket_id ? `/costing/docket/${r.docket_id}` : '/costing/enquiries',
      }));
  },
  async decide(ref, approve, remark, actor) {
    const ids = await prisma.$queryRaw<{ id: number }[]>(sql`
      SELECT id FROM "iteam-table" WHERE docket_no_qtn_no = ${ref} AND price_source = 'MANUAL' AND price_review IS NULL AND price_approved_by IS NULL AND coalesce(btrim(price), '') <> ''`);
    const r = await reviewManualPrices(ids.map((x) => x.id), approve ? 'APPROVED' : 'REJECTED', remark || null, actor);
    return `${r.updated} manual price line(s) ${approve ? 'approved' : 'rejected'}.`;
  },
});

registerApprovalSource({
  id: 'offer',
  label: 'Offer held',
  async load() {
    const rows = await prisma.$queryRaw<{ id: number; docket_id: number; docket_no: string | null; party_name: string | null; reason: string | null; created_at: Date; offer_value: unknown }[]>(sql`
      SELECT x.* FROM (SELECT DISTINCT ON (s.docket_id) s.id, s.docket_id, s.docket_no, s.party_name, s.reason, s.status, s.bom_check_run_id, s.created_at, s.offer_value
        FROM offer_sends s ORDER BY s.docket_id, s.id DESC) x WHERE x.status = 'HELD' AND NOT EXISTS (SELECT 1 FROM bom_check_runs b WHERE b.docket_id = x.docket_id AND b.id > COALESCE(x.bom_check_run_id, 0) AND b.status IN ('APPROVED_AUTO', 'APPROVED_PUJA'))
          AND ${DOCKET_NOT_CLOSED(sql`x.docket_id`)}`);
    return rows.map((r) => ({
      ref: String(r.id),
      approvalType: 'OFFER_HELD',
      title: `${r.docket_no ?? `Docket #${r.docket_id}`}: offer held`,
      detail: r.reason ?? 'Offer held for approval',
      orderId: null,
      order: r.docket_no,
      party: r.party_name,
      amount: num(r.offer_value),
      requestedBy: null,
      requestedAt: iso(r.created_at),
      href: `/costing/docket/${r.docket_id}`,
    }));
  },
});

registerApprovalSource({
  id: 'unlock',
  label: 'Unlock approved record',
  async load() {
    const rows = await prisma.unlockRequest.findMany({ where: { status: 'PENDING' } });
    return rows.map((r) => ({
      ref: String(r.id),
      approvalType: 'UNLOCK',
      title: `Unlock ${r.label ?? `${r.tableName} #${r.recordId}`}`,
      detail: r.reason,
      orderId: r.tableName === 'orders' ? r.recordId : null,
      order: null,
      party: null,
      amount: null,
      requestedBy: r.requestedByName,
      requestedAt: iso(r.requestedAt),
      href: r.tableName === 'orders' ? `/admin/audit?kind=order&id=${r.recordId}` : `/admin/audit?view=locks`,
    }));
  },
  decide: (ref, approve, remark, actor) => decideUnlock(Number(ref), approve, remark, actor),
});

registerApprovalSource({
  id: 'makerchecker',
  label: 'Maker-checker change',
  async load() {
    const rows = await prisma.makerCheckerChange.findMany({ where: { status: 'PENDING' } });
    return rows.map((r) => {
      const ch = Object.entries((r.changes ?? {}) as Record<string, { old: string | null; new: string | null }>)
        .map(([k, v]) => `${k}: ${v?.old ?? '–'} → ${v?.new ?? '–'}`)
        .join('; ');
      return {
        ref: String(r.id),
        approvalType: 'MAKER_CHECKER',
        title: `${r.kind.replace(/_/g, ' ').toLowerCase()} – ${r.label ?? `${r.tableName}${r.recordId ? ` #${r.recordId}` : ''}`}`,
        detail: `${ch}${r.reason ? ` (reason: ${r.reason})` : ''}`.slice(0, 500),
        orderId: null,
        order: null,
        party: null,
        amount: num(r.amount),
        requestedBy: r.makerName,
        requestedAt: iso(r.madeAt),
        href: '/admin/audit?view=maker-checker',
      };
    });
  },
  decide: (ref, approve, remark, actor) => decideMakerChecker(Number(ref), approve, remark, actor),
});

registerApprovalSource({
  id: 'queue',
  label: 'Approval (module)',
  async load() {
    const rows = await prisma.approvalQueueItem.findMany({ where: { status: 'PENDING' } });
    return rows.map((r) => ({
      ref: String(r.id),
      approvalType: r.approvalType,
      title: r.title,
      detail: r.detail ?? '',
      orderId: r.orderId,
      order: null,
      party: r.party,
      amount: num(r.amount),
      requestedBy: r.requestedByName,
      requestedAt: iso(r.requestedAt),
      href: r.href ?? '/approvals',
    }));
  },
  async decide(ref, approve, remark, actor) {
    const id = Number(ref);
    if (!approve && remark.trim().length < 3) throw new UserError('Give the reason for the rejection.');
    const claimed = await prisma.approvalQueueItem.updateMany({ where: { id, status: 'PENDING' }, data: { status: approve ? 'APPROVED' : 'REJECTED', decidedByName: actor.name, decidedAt: new Date(), remark: remark || null } });
    if (!claimed.count) throw new UserError('This item is no longer pending.');
    const it = await prisma.approvalQueueItem.findUniqueOrThrow({ where: { id } });
    await prisma.editLog.create({ data: { tableName: 'approval_queue_items', recordId: id, fieldName: 'status', oldValue: 'PENDING', newValue: `${it.status}${remark ? ` – ${remark}` : ''}`, ...auditUser(actor) } });
    const fn = queueAppliers.get(it.source);
    const res = fn ? await fn({ id, refTable: it.refTable, refId: it.refId, approve, remark }, actor) : null;
    if (res) await prisma.approvalQueueItem.update({ where: { id }, data: { result: res } });
    return res || `${approve ? 'Approved' : 'Rejected'}.`;
  },
});

// Steel offers that failed a check or moved more than RM_AUTO_MAX_MOVE_PCT (Puja 06-12-2026): Puja Approves (new RM_RATE
// QUOTE row) or Rejects (remark) – the reasons in plain words.
registerApprovalSource({
  id: 'rmquote',
  label: 'Steel rate offer',
  async load() {
    const rows = await (await import('@/modules/costing/server/rmEnquiry')).pendingQuotesForQueue();
    return rows.map((q) => ({
      ref: String(q.id),
      approvalType: 'RM_RATE_QUOTE',
      title: `Steel offer ${q.supplier}: ${q.subjectLabel ?? q.subjectKey} ${q.rateNet ?? '–'}/kg${q.lastFirm !== null ? ` (last firm ${q.lastFirm})` : ''}`,
      detail: [...q.fails, ...q.notes].join(' · '),
      orderId: null,
      order: null,
      party: q.supplier,
      amount: null,
      requestedBy: q.via === 'MANUAL' ? 'Purchase' : 'n8n (supplier reply)',
      requestedAt: q.createdAt,
      href: '/purchase/home#steel-rate',
    }));
  },
  async decide(ref, approve, remark, actor) {
    return (await import('@/modules/costing/server/rmEnquiry')).decideRmQuote(Number(ref), approve, remark, actor);
  },
});

/** Fix list key -> label for the queue (src/modules/fix/server/registry.ts). */
const FIX_LIST_LABEL: Record<string, string> = { steel: 'Tally steel item', flow: 'Tally ↔ app entry', vsize: 'Steel size per voucher', ssize: 'Sale size', smap: 'Tally sale ↔ order', jwbill: 'Job-work bill' };

// Fixes picked outside the rules (fix_records PENDING_ADMIN – the latest record of the row decides) are rule breaks
// waiting for Admin (Puja 06-12-2026, Home "Approvals waiting"); Approve / Reject stays on the Fix screen.
registerApprovalSource({
  id: 'fixrec',
  label: 'Fix outside the rules',
  async load() {
    const rows = await prisma.$queryRaw<{ id: number; list_key: string; row_key: string; target_label: string | null; rule_note: string | null; reason: string | null; owner: string | null; fixed_by_name: string; fixed_at: Date }[]>(sql`
      SELECT * FROM (
        SELECT DISTINCT ON (list_key, row_key) id, list_key, row_key, status, target_label, rule_note, reason, owner, fixed_by_name, fixed_at
        FROM fix_records ORDER BY list_key, row_key, fixed_at DESC, id DESC
      ) x WHERE x.status = 'PENDING_ADMIN'`);
    return rows.map((r) => ({
      ref: String(r.id),
      approvalType: 'FIX_RULE_BREAK',
      title: `${FIX_LIST_LABEL[r.list_key] ?? r.list_key}: ${r.target_label ?? 'fix'}`,
      detail: [r.rule_note, r.reason].filter(Boolean).join(' · '),
      orderId: null,
      order: null,
      party: null,
      amount: null,
      requestedBy: r.fixed_by_name,
      requestedAt: iso(r.fixed_at),
      href: `/fix?list=${encodeURIComponent(r.list_key)}&k=${encodeURIComponent(r.row_key)}&back=/approvals`,
    }));
  },
});

/** Approval sources that are rule breaks (Home "Approvals waiting": routine maker-checker / module sign-offs excluded). */
export const RULE_BREAK_SOURCES = ['apprreq', 'bomcheck', 'manualprice', 'offer', 'unlock', 'fixrec', 'rmquote'] as const;

// ---------------------------------------------------------------- generic registration for modules

/** Put an approval into the queue (PO, payment plan, reassignment, credit over limit, social post, ...). */
export async function submitForApproval(
  input: { source: string; approvalType: string; title: string; detail?: string | null; refTable?: string | null; refId?: number | null; orderId?: number | null; party?: string | null; amount?: number | null; href?: string | null },
  user: { id: number; name: string },
) {
  if (!input.source || !input.approvalType || !input.title) throw new UserError('source, approvalType and title are needed.');
  if (input.refTable && input.refId) {
    const open = await prisma.approvalQueueItem.findFirst({ where: { source: input.source, refTable: input.refTable, refId: input.refId, status: 'PENDING' } });
    if (open) return { id: open.id, existing: true };
  }
  const r = await prisma.approvalQueueItem.create({
    data: {
      source: input.source,
      approvalType: input.approvalType.toUpperCase(),
      title: input.title.slice(0, 300),
      detail: input.detail?.slice(0, 2000) ?? null,
      refTable: input.refTable ?? null,
      refId: input.refId ?? null,
      orderId: input.orderId ?? null,
      party: input.party ?? null,
      amount: input.amount ?? null,
      href: input.href ?? null,
      requestedById: user.id || null,
      requestedByName: user.name,
    },
  });
  await prisma.editLog.create({ data: { tableName: 'approval_queue_items', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify(input).slice(0, 4000), userId: user.id || null, userName: user.name } });
  return { id: r.id, existing: false };
}

/** Latest decision of a generic queue item for a module record (PENDING / APPROVED / REJECTED / null). */
export async function queueItemDecision(source: string, refTable: string, refId: number) {
  const r = await prisma.approvalQueueItem.findFirst({ where: { source, refTable, refId }, orderBy: { id: 'desc' } });
  return r ? { status: r.status, by: r.decidedByName, at: r.decidedAt?.toISOString() ?? null, remark: r.remark } : null;
}

// ---------------------------------------------------------------- the queue

const today = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

/** Every pending approval, routed through the matrix (approver / backup / away delegate), oldest first. */
export async function loadApprovalQueue(): Promise<{ items: QueueItem[]; warnings: string[]; away: boolean; awayDelegate: string | null }> {
  const [matrix, settings] = await Promise.all([loadMatrix(), loadControlSettings()]);
  const warnings: string[] = [];
  const now = new Date().toISOString();
  const lists = await Promise.all(
    [...sources.values()].map(async (s) => {
      try {
        return (await s.load()).map((r) => ({ ...r, source: s.id, sourceLabel: s.label, decidable: !!s.decide }));
      } catch (e) {
        console.error('[approval queue]', s.id, e);
        warnings.push(`${s.label}: not loaded`);
        return [];
      }
    }),
  );
  const items = lists.flat();
  const states = items.length ? await prisma.approvalQueueState.findMany({ where: { itemKey: { in: items.map((i) => `${i.source}:${i.ref}`) } } }).catch(() => []) : [];
  const stateBy = new Map(states.map((s) => [s.itemKey, s]));
  const t = today();
  return {
    away: isAway(settings, t),
    awayDelegate: settings.awayDelegateName,
    warnings,
    items: items
      .map((i) => {
        const key = `${i.source}:${i.ref}`;
        const tier = requiredTier(matrix, i.approvalType, i.amount);
        const waited = hoursBetween(i.requestedAt, now);
        const route = routeItem(tier, waited, settings, t);
        const st = stateBy.get(key);
        const pendingLimits = tiersFor(matrix, i.approvalType).length === 0 ? null : matrix.some((m) => m.approvalType === i.approvalType && !m.active && m.pendingInput) ? 'Some limits pending from Puja' : null;
        return {
          ...i,
          key,
          waitedHours: Math.round(waited * 10) / 10,
          approver: st?.escalatedTo ?? route.approver,
          escalated: route.escalated || !!st?.escalatedAt,
          escalatedWhy: route.why ?? (st?.escalatedAt ? 'Escalated' : null),
          tierLabel: tier?.label ?? null,
          limitNote: pendingLimits,
          escalationHours: tier?.escalationHours ?? null,
        };
      })
      .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt)),
  };
}

async function findItem(key: string): Promise<{ source: ApprovalSource; item: RawQueueItem }> {
  const i = key.indexOf(':');
  const source = sources.get(key.slice(0, i));
  if (!source) throw new UserError('Unknown approval source.');
  const ref = key.slice(i + 1);
  const item = (await source.load()).find((x) => x.ref === ref);
  if (!item) throw new UserError('This approval is no longer pending.');
  return { source, item };
}

/** Decide one queue item: matrix limits enforced, decision logged in approval_actions + edit_logs. */
export async function decideQueueItem(key: string, approve: boolean, remarkRaw: unknown, actor: AuthUser, via: 'APP' | 'WHATSAPP_LINK' = 'APP'): Promise<string> {
  const remark = String(remarkRaw ?? '').trim().slice(0, 1000);
  const { source, item } = await findItem(key);
  if (!source.decide) throw new UserError('Decide this one on its own screen (Open).');
  const [matrix, settings] = await Promise.all([loadMatrix(), loadControlSettings()]);
  const allowed = canDecide(matrix, item.approvalType, item.amount, { id: actor.id, name: actor.name, role: actor.role }, { on: isAway(settings, today()), s: settings });
  if (!allowed.ok) throw new UserError(allowed.reason ?? 'Not allowed.');
  const result = await source.decide(item.ref, approve, remark, actor);
  const a = await prisma.approvalAction.create({
    data: { itemKey: key, source: source.id, approvalType: item.approvalType, action: approve ? 'APPROVED' : 'REJECTED', via, byUserId: actor.id || null, byName: actor.name, remark: remark || null, amount: item.amount, requestedAt: new Date(item.requestedAt) },
  });
  await prisma.editLog.create({ data: { tableName: 'approval_actions', recordId: a.id, fieldName: 'decision', oldValue: key, newValue: `${approve ? 'APPROVED' : 'REJECTED'} via ${via}: ${result}`.slice(0, 2000), ...auditUser(actor) } });
  await prisma.approvalToken.updateMany({ where: { itemKey: key, usedAt: null }, data: { usedAt: new Date(), usedAction: `CLOSED (${approve ? 'approved' : 'rejected'})` } });
  return result;
}

// ---------------------------------------------------------------- WhatsApp approval links

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const appUrl = () => (process.env.APP_BASE_URL || process.env.NEXTAUTH_URL || 'https://ceebuild.gmdalui.co.in').replace(/\/+$/, '');

/** One-tap approval link for one item and approver (only the token's hash is stored). */
export async function createApprovalLink(key: string, approverName: string | null, approverUserId: number | null, ttlHours?: number) {
  const s = await loadControlSettings();
  const token = randomBytes(24).toString('base64url');
  await prisma.approvalToken.create({ data: { tokenHash: hash(token), itemKey: key, approverName, approverUserId, expiresAt: new Date(Date.now() + (ttlHours ?? s.tokenTtlHours) * 3600000) } });
  return `${appUrl()}/approve/${token}`;
}

/** Resolve a link token: the item and who it is for, or an error text. */
export async function resolveToken(token: string): Promise<{ ok: true; key: string; item: QueueItem | null; approverName: string | null } | { ok: false; error: string }> {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return { ok: false, error: 'Invalid link.' };
  const t = await prisma.approvalToken.findUnique({ where: { tokenHash: hash(token) } });
  if (!t) return { ok: false, error: 'Invalid link.' };
  if (t.usedAt) return { ok: false, error: `This link was already used (${t.usedAction ?? 'closed'}).` };
  if (t.expiresAt < new Date()) return { ok: false, error: 'This link has expired. Open the approval queue in the app.' };
  const q = await loadApprovalQueue();
  return { ok: true, key: t.itemKey, item: q.items.find((i) => i.key === t.itemKey) ?? null, approverName: t.approverName };
}

/**
 * Decide through a WhatsApp link. The actor is the linked user (must be active); a matrix row without a
 * linked user acts as "<approver> (WhatsApp link)" with Admin rights for this one item only.
 */
export async function decideByToken(token: string, approve: boolean, remarkIn: unknown): Promise<string> {
  let remark: unknown = remarkIn;
  const r = await resolveToken(token);
  if (!r.ok) throw new UserError(r.error);
  const t = (await prisma.approvalToken.findUnique({ where: { tokenHash: hash(token) } }))!;
  let actor: AuthUser;
  if (t.approverUserId) {
    const u = await prisma.user.findUnique({ where: { id: t.approverUserId } });
    if (!u || !u.isActive) throw new UserError('The approver account of this link is not active.');
    actor = { id: u.id, username: u.username, name: u.name, role: u.role as AuthUser['role'] };
  } else {
    // Puja 25-12-2026: a relay link (Puja's approval entered by Arpan) is recorded in Puja's name, with who entered it.
    const relay = (await import('./arpanRelay')).parseRelayApprover(t.approverName);
    actor = relay ? { id: 0, username: 'puja-relay', name: relay.onBehalfOf, role: 'Admin' } : { id: 0, username: 'whatsapp-link', name: `${t.approverName ?? 'Approver'} (WhatsApp link)`, role: 'Admin' };
    if (relay) remark = (await import('./arpanRelay')).onBehalfRemark(String(remark ?? '').trim(), relay.enteredBy);
  }
  const claimed = await prisma.approvalToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: new Date(), usedAction: approve ? 'APPROVE' : 'REJECT' } });
  if (!claimed.count) throw new UserError('This link was already used.');
  try {
    return await decideQueueItem(r.key, approve, remark, actor, 'WHATSAPP_LINK');
  } catch (e) {
    await prisma.approvalToken.update({ where: { id: t.id }, data: { usedAt: null, usedAction: `FAILED: ${(e as Error).message.slice(0, 200)}` } });
    throw e;
  }
}

/** Text of the WhatsApp message for an item. */
export const linkMessage = (i: QueueItem, link: string) =>
  `Approval needed – ${i.sourceLabel}\n${i.title}\n${i.detail}${i.amount !== null ? `\nValue: Rs ${i.amount.toLocaleString('en-IN')}` : ''}${i.escalatedWhy ? `\n(${i.escalatedWhy})` : ''}\nApprove / reject: ${link}`;

/**
 * "WhatsApp approve / return link" button (Admin): make the one-tap link for the routed approver and SEND it
 * on WhatsApp to the approver's number in the approval matrix. Without a number (or if the send fails) the
 * link is returned to copy and share by hand. Logged in approval_actions (LINK_SENT / LINK_MADE).
 */
export async function sendApprovalLink(key: string, actor: AuthUser): Promise<string> {
  const [settings, q, matrix] = await Promise.all([loadControlSettings(), loadApprovalQueue(), loadMatrix()]);
  const i = q.items.find((x) => x.key === key);
  if (!i) throw new UserError('This approval is no longer pending.');
  const route = routeItem(requiredTier(matrix, i.approvalType, i.amount), i.waitedHours, settings, today());
  const approver = route.approver ?? i.approver ?? null;
  const link = await createApprovalLink(key, approver, route.approverUserId ?? null);
  const text = linkMessage(i, link);
  // Number: approval matrix (approver / backup), else the employee master's WhatsApp / mobile of that name.
  let phone = route.phone?.trim() || null;
  if (!phone && approver) {
    const p = await prisma.person.findFirst({ where: { name: { equals: approver.trim(), mode: 'insensitive' }, status: 'ACTIVE' }, select: { whatsapp: true, mobile: true } });
    phone = p?.whatsapp?.trim() || p?.mobile?.trim() || null;
  }
  let result: string;
  let sent = false;
  if (!phone) {
    result = `No WhatsApp number for ${approver ?? 'the approver'} – add it in Admin › Approval powers (approver / backup phone) or the employee master. Link to share by hand: ${link}`;
  } else {
    const res = await waQueue([phone], text, { kind: 'APPROVAL_LINK', toName: approver ?? null, refTable: `approval_queue:${key}` }).catch((e: Error) => [{ ok: false, error: e.message }]);
    sent = res.every((x) => x.ok);
    const err = (res.find((x) => !x.ok) as { error?: string } | undefined)?.error;
    result = sent ? `Sent on WhatsApp to ${approver ?? ''} (${phone}).` : `WhatsApp send FAILED${err ? ` (${err})` : ''}. Link to share by hand: ${link}`;
  }
  await prisma.approvalAction.create({
    data: { itemKey: key, source: i.source, approvalType: i.approvalType, action: sent ? 'LINK_SENT' : 'LINK_MADE', via: 'APP', byUserId: actor.id || null, byName: actor.name, remark: `${approver ?? '–'}${phone ? ` ${phone}` : ''}: ${sent ? 'WhatsApp sent' : 'not sent'}`.slice(0, 1000), amount: i.amount, requestedAt: new Date(i.requestedAt) },
  });
  return result;
}

// ---------------------------------------------------------------- escalation (n8n hourly)

/**
 * Items pending longer than their tier's escalation hours (or any item while Puja is away) are escalated
 * to the backup / delegate once: state + approval_actions ESCALATED + a one-tap link. WhatsApp is sent
 * only when approval_settings.escalation_whatsapp_on (default OFF) – otherwise "WOULD_SEND".
 */
export async function runEscalations(opts: { dryRun?: boolean } = {}) {
  const settings = await loadControlSettings();
  const q = await loadApprovalQueue();
  const out: { key: string; to: string | null; why: string | null; whatsapp: string; link: string | null }[] = [];
  const existing = await prisma.approvalQueueState.findMany({ where: { itemKey: { in: q.items.map((i) => i.key) } } }).catch(() => []);
  const done = new Set(existing.filter((s) => s.escalatedAt).map((s) => s.itemKey));
  const matrix = await loadMatrix();
  for (const i of q.items) {
    if (!i.escalated || done.has(i.key)) continue;
    const tier = requiredTier(matrix, i.approvalType, i.amount);
    const route = routeItem(tier, i.waitedHours, settings, today());
    if (opts.dryRun) {
      out.push({ key: i.key, to: route.approver, why: route.why, whatsapp: 'DRY_RUN', link: null });
      continue;
    }
    const link = await createApprovalLink(i.key, route.approver, route.approverUserId);
    let whatsapp = 'WOULD_SEND (escalation_whatsapp_on is OFF)';
    if (settings.escalationWhatsappOn) {
      if (!route.phone) whatsapp = 'NO PHONE in the approval matrix';
      else {
        const res = await waQueue([route.phone], linkMessage(i, link), { kind: 'APPROVAL_ESCALATION', refTable: `approval_queue:${i.key}` }).catch((e: Error) => [{ ok: false, error: e.message }]);
        whatsapp = res.every((x) => x.ok) ? 'SENT' : 'FAILED';
      }
    }
    await prisma.approvalQueueState.upsert({
      where: { itemKey: i.key },
      create: { itemKey: i.key, approvalType: i.approvalType, firstSeenAt: new Date(i.requestedAt), escalatedAt: new Date(), escalatedTo: route.approver, lastNotifiedAt: whatsapp === 'SENT' ? new Date() : null, notifyCount: whatsapp === 'SENT' ? 1 : 0 },
      update: { escalatedAt: new Date(), escalatedTo: route.approver, ...(whatsapp === 'SENT' ? { lastNotifiedAt: new Date(), notifyCount: { increment: 1 } } : {}) },
    });
    await prisma.approvalAction.create({ data: { itemKey: i.key, source: i.source, approvalType: i.approvalType, action: 'ESCALATED', via: 'N8N', byName: 'n8n (automatic)', remark: `${route.why ?? ''} → ${route.approver ?? '–'}; WhatsApp ${whatsapp}`, amount: i.amount, requestedAt: new Date(i.requestedAt) } });
    out.push({ key: i.key, to: route.approver, why: route.why, whatsapp, link: whatsapp === 'SENT' ? null : link });
  }
  return { checked: q.items.length, escalated: out.length, items: out };
}

// ---------------------------------------------------------------- PO splitting

/** Purchases to one party inside the window that are each under the lowest PO limit but together above it. */
export async function poSplittingCheck(matrix?: MatrixRow[]) {
  const [m, settings] = await Promise.all([matrix ? Promise.resolve(matrix) : loadMatrix(), loadControlSettings()]);
  const limits = m.filter((r) => r.approvalType === 'PO' && r.valueLimit !== null && r.active).map((r) => r.valueLimit!);
  const limit = limits.length ? Math.min(...limits) : null;
  if (limit === null) return { limit, groups: [], note: 'PO approval limits are pending from Puja (approval matrix) – the splitting check starts when a limit is set.' };
  const [queue, erp] = await Promise.all([
    prisma.approvalQueueItem.findMany({ where: { approvalType: 'PO', requestedAt: { gte: new Date(Date.now() - 120 * 86400000) } } }).catch(() => []),
    prisma.$queryRaw<{ po_no: string; party: string | null; amt: number | null; d: Date | null }[]>(sql`
      SELECT po_no, max(party) AS party, sum(coalesce(rate, 0) * coalesce(po_qty, 0))::float8 AS amt, min(order_date) AS d
      FROM erp_po_lines WHERE po_no IS NOT NULL AND order_date >= current_date - 120 GROUP BY po_no`).catch(() => []),
  ]);
  const pos: PoLike[] = [
    ...queue.filter((q) => q.amount !== null && q.party).map((q) => ({ key: `App PO #${q.id} ${q.title}`, party: q.party!, amount: Number(q.amount), date: q.requestedAt.toISOString().slice(0, 10) })),
    ...erp.filter((e) => e.party && e.amt && e.d).map((e) => ({ key: `ERP ${e.po_no}`, party: e.party!, amount: e.amt!, date: e.d!.toISOString().slice(0, 10) })),
  ];
  return { limit, groups: detectPoSplitting(pos, limit, settings.poSplitWindowDays), note: null };
}

// ---------------------------------------------------------------- monthly approvals report

/** Monthly approvals report (month yyyy-mm): queue decisions + decisions made on the source screens. */
export async function approvalsReport(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new UserError('Month as yyyy-mm.');
  const from = new Date(`${month}-01T00:00:00+05:30`);
  const to = new Date(from.getTime());
  to.setUTCMonth(to.getUTCMonth() + 1);
  const [acts, reqs, boms, manual] = await Promise.all([
    prisma.approvalAction.findMany({ where: { createdAt: { gte: from, lt: to } } }).catch(() => []),
    prisma.approvalRequest.findMany({ where: { decidedAt: { gte: from, lt: to }, status: { in: ['APPROVED', 'REJECTED'] } } }).catch(() => []),
    prisma.bomCheckRun.findMany({ where: { decidedAt: { gte: from, lt: to }, status: { in: ['APPROVED_PUJA', 'SENT_BACK'] } } }).catch(() => []),
    prisma.$queryRaw<{ id: number; r: string; by: string | null; at: Date }[]>(sql`
      SELECT id, price_review AS r, price_approved_by AS by, price_approved_at AS at FROM "iteam-table"
      WHERE price_approved_at >= ${from} AND price_approved_at < ${to} AND price_review IN ('APPROVED', 'REJECTED')`).catch(() => []),
  ]);
  const viaQueue = new Set(acts.map((a) => a.itemKey));
  const rows: ActionRow[] = acts.map((a) => ({ approvalType: a.approvalType, action: a.action, via: a.via, byName: a.byName, createdAt: a.createdAt.toISOString(), requestedAt: a.requestedAt?.toISOString() ?? null }));
  for (const r of reqs) if (!viaQueue.has(`apprreq:${r.id}`)) rows.push({ approvalType: 'APPROVAL_REQUEST', action: r.status, via: 'APP', byName: r.decidedByName, createdAt: r.decidedAt!.toISOString(), requestedAt: r.requestedAt.toISOString() });
  for (const b of boms) if (!viaQueue.has(`bomcheck:${b.id}`)) rows.push({ approvalType: 'BOM_CHECK', action: b.status === 'APPROVED_PUJA' ? 'APPROVED' : 'REJECTED', via: 'APP', byName: b.decidedByName, createdAt: b.decidedAt!.toISOString(), requestedAt: b.createdAt.toISOString() });
  for (const m of manual) rows.push({ approvalType: 'MANUAL_PRICE', action: m.r, via: 'APP', byName: m.by, createdAt: m.at.toISOString(), requestedAt: null });
  // Report month is computed in IST.
  const ist = rows.map((r) => ({ ...r, createdAt: new Date(Date.parse(r.createdAt) + 5.5 * 3600000).toISOString() }));
  return monthlyApprovalsReport(
    ist.map((r, k) => ({ ...r, requestedAt: r.requestedAt ? new Date(Date.parse(r.requestedAt) + 5.5 * 3600000).toISOString() : rows[k].requestedAt })),
    month,
  );
}
