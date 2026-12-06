import { isAdminRole } from '@/lib/auth/session';
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { companyKey, PROSPECT_KINDS, PROSPECT_STAGES } from '@/lib/growth/social';
import { logEdit } from './settings';

// Simple Growth registers (prospects, vendor registrations, credentials, campaigns, tender bids,
// MIS review actions): one field spec per table, create / update with every changed field in
// edit_logs, soft delete only.

type FType = 'text' | 'date' | 'num' | 'int' | 'bool';
interface Spec {
  model: string;
  table: string;
  fields: Record<string, { t: FType; required?: boolean; values?: readonly string[] }>;
  /** Extra columns set on create / every save. */
  derive?: (data: Record<string, unknown>) => Record<string, unknown>;
  createdBy?: boolean;
  admin?: boolean;
}

export const RECORD_SPECS = {
  prospect: {
    model: 'growthProspect',
    table: 'growth_prospects',
    createdBy: true,
    fields: {
      name: { t: 'text', required: true },
      kind: { t: 'text', values: PROSPECT_KINDS },
      state: { t: 'text' },
      products: { t: 'text' },
      stage: { t: 'text', values: PROSPECT_STAGES },
      source: { t: 'text', values: ['MANUAL', 'AI', 'TENDER'] },
      sourceRef: { t: 'text' },
      contactPerson: { t: 'text' },
      email: { t: 'text' },
      phone: { t: 'text' },
      website: { t: 'text' },
      ownerName: { t: 'text' },
      nextAction: { t: 'text' },
      nextActionDate: { t: 'date' },
      notes: { t: 'text' },
    },
    derive: (d) => (typeof d.name === 'string' ? { nameKey: companyKey(d.name) } : {}),
  },
  registration: {
    model: 'vendorRegistration',
    table: 'vendor_registrations',
    createdBy: true,
    fields: {
      clientName: { t: 'text', required: true },
      prospectId: { t: 'int' },
      portal: { t: 'text' },
      registrationNo: { t: 'text' },
      status: { t: 'text', values: ['PLANNED', 'APPLIED', 'REGISTERED', 'APPROVED', 'REJECTED', 'EXPIRED'] },
      appliedOn: { t: 'date' },
      validFrom: { t: 'date' },
      validTo: { t: 'date' },
      documents: { t: 'text' },
      ownerName: { t: 'text' },
      notes: { t: 'text' },
    },
  },
  credential: {
    model: 'growthCredential',
    table: 'growth_credentials',
    fields: {
      status: { t: 'text', values: ['ENTERED', 'VERIFIED', 'TO_REQUEST', 'REQUESTED', 'RECEIVED', 'REFUSED'] },
      referenceAllowed: { t: 'bool' },
      requestedOn: { t: 'date' },
      receivedOn: { t: 'date' },
      fileKey: { t: 'text' },
      notes: { t: 'text' },
    },
  },
  campaign: {
    model: 'growthCampaign',
    table: 'growth_campaigns',
    createdBy: true,
    fields: {
      name: { t: 'text', required: true },
      channel: { t: 'text' },
      startDate: { t: 'date' },
      endDate: { t: 'date' },
      status: { t: 'text', values: ['PLANNED', 'RUNNING', 'DONE'] },
      leads: { t: 'int' },
      notes: { t: 'text' },
    },
  },
  tenderBid: {
    model: 'tenderBid',
    table: 'tender_bids',
    createdBy: true,
    fields: {
      tenderNo: { t: 'text', required: true },
      utility: { t: 'text' },
      title: { t: 'text' },
      dueDate: { t: 'date' },
      emdRs: { t: 'num' },
      emdMode: { t: 'text' },
      emdRef: { t: 'text' },
      emdPaidOn: { t: 'date' },
      emdReturnedOn: { t: 'date' },
      status: { t: 'text', values: ['PLANNED', 'SUBMITTED', 'WON', 'LOST', 'WITHDRAWN'] },
      notes: { t: 'text' },
    },
  },
  misAction: {
    model: 'misReviewAction',
    table: 'mis_review_actions',
    createdBy: true,
    admin: true,
    fields: {
      month: { t: 'text', required: true },
      section: { t: 'text' },
      action: { t: 'text', required: true },
      ownerName: { t: 'text' },
      dueDate: { t: 'date' },
      status: { t: 'text', values: ['OPEN', 'DONE', 'DROPPED'] },
      outcome: { t: 'text' },
    },
    derive: (d) => (d.status === 'DONE' || d.status === 'DROPPED' ? { closedAt: new Date() } : d.status === 'OPEN' ? { closedAt: null } : {}),
  },
} satisfies Record<string, Spec>;
export type RecordKind = keyof typeof RECORD_SPECS;

function parse(spec: Spec, input: Record<string, unknown>, creating: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(spec.fields)) {
    if (!(k in input)) {
      if (creating && f.required) throw new UserError(`${k} is required.`);
      continue;
    }
    const raw = input[k];
    const s = typeof raw === 'string' ? raw.trim() : raw;
    if (s === '' || s === null || s === undefined) {
      if (f.required) throw new UserError(`${k} is required.`);
      out[k] = f.t === 'bool' ? false : null;
      continue;
    }
    if (f.t === 'text') {
      const v = String(s).slice(0, 2000);
      if (f.values && !f.values.includes(v)) throw new UserError(`${k}: one of ${f.values.join(', ')}.`);
      out[k] = v;
    } else if (f.t === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) throw new UserError(`${k}: date yyyy-mm-dd.`);
      out[k] = new Date(`${s}T00:00:00Z`);
    } else if (f.t === 'bool') out[k] = s === true || s === 'on' || s === 'true' || s === '1';
    else {
      const x = Number(s);
      if (!Number.isFinite(x) || x < 0) throw new UserError(`${k}: a number ≥ 0.`);
      out[k] = f.t === 'int' ? Math.round(x) : x;
    }
  }
  return out;
}

const show = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v && typeof v === 'object' && 'toNumber' in (v as object) ? String((v as { toNumber(): number }).toNumber()) : v === null || v === undefined ? '' : String(v));

// Prisma delegates are looked up by model name (same CRUD shape for every register).
type Delegate = {
  findUnique(a: unknown): Promise<Record<string, unknown> | null>;
  create(a: unknown): Promise<{ id: number }>;
  update(a: unknown): Promise<{ id: number }>;
};
const delegate = (model: string) => (prisma as unknown as Record<string, Delegate>)[model];

/** Create (id null) or update a register row; each changed field goes to edit_logs. */
export async function saveRecord(kind: RecordKind, id: number | null, input: Record<string, unknown>, user: AuthUser) {
  const spec: Spec = RECORD_SPECS[kind];
  if (!spec) throw new UserError('Unknown register.');
  if (spec.admin && !isAdminRole(user.role)) throw new UserError('Only an Admin can change this.');
  if (kind === 'tenderBid') {
    const s = await prisma.growthSettings.findUnique({ where: { id: 1 } });
    if (!s?.tenderRegisterEnabled) throw new UserError('The tender bid / EMD register is switched off (Growth settings) until direct bidding starts.');
  }
  const db = delegate(spec.model);
  const data = parse(spec, input, id === null);
  Object.assign(data, spec.derive?.(data) ?? {});
  if (id === null) {
    if (kind === 'credential') throw new UserError('Credentials are created from closed orders (Scan closed orders).');
    const row = await db.create({ data: { ...data, ...(spec.createdBy ? { createdByName: user.name } : {}) } });
    await logEdit(spec.table, row.id, 'created', '', JSON.stringify(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, show(v)]))), user);
    return { id: row.id };
  }
  const cur = await db.findUnique({ where: { id } });
  if (!cur || cur.deletedAt) throw new UserError('Record not found.');
  const changed = Object.entries(data).filter(([k, v]) => show(cur[k]) !== show(v));
  if (!changed.length) return { id, changed: 0 };
  await db.update({ where: { id }, data: Object.fromEntries(changed) });
  for (const [k, v] of changed) await logEdit(spec.table, id, k, show(cur[k]), show(v), user);
  return { id, changed: changed.length };
}

export async function deleteRecord(kind: RecordKind, id: number, reason: string, user: AuthUser) {
  const spec: Spec = RECORD_SPECS[kind];
  if (!spec) throw new UserError('Unknown register.');
  if (spec.admin && !isAdminRole(user.role)) throw new UserError('Only an Admin can change this.');
  if (!reason.trim()) throw new UserError('Give a reason for removing it.');
  const db = delegate(spec.model);
  const cur = await db.findUnique({ where: { id } });
  if (!cur || cur.deletedAt) throw new UserError('Record not found.');
  await db.update({ where: { id }, data: { deletedAt: new Date() } });
  await logEdit(spec.table, id, 'deleted_at', '', `removed: ${reason.trim().slice(0, 300)}`, user);
  return { id };
}

// ---------------------------------------------------------------- follow-ups

export async function logFollowup(kind: 'QUOTE' | 'DORMANT', refKey: string, step: number, channel: string, note: string, user: AuthUser) {
  if (!refKey) throw new UserError('Missing reference.');
  const row = await prisma.growthFollowup.create({ data: { kind, refKey: refKey.slice(0, 200), step: Math.max(0, Math.round(step) || 0), channel: (channel || 'CALL').slice(0, 20), note: note.trim().slice(0, 500) || null, byName: user.name } });
  await logEdit('growth_followups', row.id, 'created', '', `${kind} ${refKey} step ${step} ${channel}${note ? `: ${note}` : ''}`, user);
  return { id: row.id };
}

// ---------------------------------------------------------------- credentials from closed orders

/**
 * Reference entry on order closure (fully dispatched or short-closed) and a performance-certificate
 * request after final payment (collections ≥ contract value). Idempotent: one row per order + kind.
 */
export async function scanCredentials(user: { id: number | null; name: string } | null) {
  const orders = await prisma.order.findMany({
    where: { orderType: { not: 'REWORK' }, OR: [{ cancelStatus: null }, { cancelStatus: 'SHORT_CLOSED' }] },
    select: {
      id: true, poNumber: true, client: true, project: true, state: true, contractValue: true, cancelStatus: true, cancelDate: true,
      docket: { select: { partyName: true } },
      lines: { select: { qty: true, uom: true, weightPerPiece: true } },
      dispatches: { select: { wtKg: true, dispatchDate: true } },
      collections: { select: { amount: true, receiptDate: true } },
    },
  });
  const existing = await prisma.growthCredential.findMany({ select: { orderId: true, kind: true } });
  const has = (orderId: number, kind: string) => existing.some((e) => e.orderId === orderId && e.kind === kind);
  let refs = 0;
  let certs = 0;
  for (const o of orders) {
    const dispKg = o.dispatches.reduce((a, d) => a + (d.wtKg ? d.wtKg.toNumber() : 0), 0);
    // Ordered kg: kg / MT lines, else qty × weight per piece (order_lines, the quotation snapshot).
    let orderedKg = 0;
    for (const l of o.lines) {
      const q = Number(String(l.qty ?? '').replace(/,/g, ''));
      if (!Number.isFinite(q)) continue;
      const u = String(l.uom ?? '').toLowerCase();
      const w = Number(String(l.weightPerPiece ?? '').replace(/,/g, ''));
      orderedKg += /^(kg|kgs)$/.test(u) ? q : /^(mt|t|ton|tonne)$/.test(u) ? q * 1000 : Number.isFinite(w) ? q * w : 0;
    }
    const lastDisp = o.dispatches.map((d) => d.dispatchDate).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const closed = o.cancelStatus === 'SHORT_CLOSED' || (orderedKg > 0 && dispKg >= orderedKg * 0.999);
    const client = o.client || o.docket.partyName;
    const base = { client, project: o.project, state: o.state, valueRs: o.contractValue, mt: Math.round(dispKg) / 1000, completedOn: o.cancelStatus === 'SHORT_CLOSED' ? (o.cancelDate ?? lastDisp) : lastDisp };
    if (closed && !has(o.id, 'REFERENCE')) {
      const row = await prisma.growthCredential.create({ data: { orderId: o.id, kind: 'REFERENCE', status: 'ENTERED', ...base } });
      if (user) await logEdit('growth_credentials', row.id, 'created', '', `REFERENCE auto on closure of ${o.poNumber}`, user);
      refs++;
    }
    const collected = o.collections.reduce((a, c) => a + c.amount.toNumber(), 0);
    const value = o.contractValue ? o.contractValue.toNumber() : null;
    if (closed && value && collected >= value * 0.999 && !has(o.id, 'PERFORMANCE_CERT')) {
      const row = await prisma.growthCredential.create({ data: { orderId: o.id, kind: 'PERFORMANCE_CERT', status: 'TO_REQUEST', ...base } });
      if (user) await logEdit('growth_credentials', row.id, 'created', '', `Performance certificate to request – final payment received on ${o.poNumber}`, user);
      certs++;
    }
  }
  return { references: refs, certificateRequests: certs, ordersChecked: orders.length };
}
