// Delegation of authority (spec 7D, 02-12-2026): approval matrix rules, limits, escalation, "Puja away",
// PO-splitting check and the monthly approvals report. Pure: no DB, no server imports.

export interface MatrixRow {
  id: number;
  approvalType: string;
  label: string;
  /** Rs; null = no limit (top tier). */
  valueLimit: number | null;
  approverName: string | null;
  approverUserId: number | null;
  approverPhone: string | null;
  backupName: string | null;
  backupUserId: number | null;
  backupPhone: string | null;
  escalationHours: number;
  pendingInput: string | null;
  active: boolean;
}

export interface AwaySettings {
  pujaAway: boolean;
  /** yyyy-mm-dd or null (open-ended). */
  awayFrom: string | null;
  awayTo: string | null;
  awayDelegateName: string | null;
  awayDelegateUserId: number | null;
  awayDelegatePhone: string | null;
}

export interface Actor {
  id: number;
  name: string;
  role: string;
}

const lc = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
const tierLimit = (r: MatrixRow) => (r.valueLimit === null ? Infinity : r.valueLimit);

/** Active rows of a type, lowest limit first (no-limit tier last). */
export function tiersFor(rows: MatrixRow[], type: string): MatrixRow[] {
  return rows.filter((r) => r.active && r.approvalType === type).sort((a, b) => tierLimit(a) - tierLimit(b));
}

/** The matrix row that must approve `amount` (lowest tier whose limit covers it); null = no row (Admin only). */
export function requiredTier(rows: MatrixRow[], type: string, amount: number | null): MatrixRow | null {
  const tiers = tiersFor(rows, type);
  if (!tiers.length) return null;
  if (amount === null || !Number.isFinite(amount)) return tiers[tiers.length - 1];
  return tiers.find((t) => tierLimit(t) >= amount) ?? tiers[tiers.length - 1];
}

/** True when "Puja away" is on for `today` (yyyy-mm-dd). */
export function isAway(s: AwaySettings, today: string): boolean {
  if (!s.pujaAway) return false;
  if (s.awayFrom && today < s.awayFrom) return false;
  if (s.awayTo && today > s.awayTo) return false;
  return true;
}

const matches = (a: Actor, name: string | null, userId: number | null) => (userId ? userId === a.id : !!name && lc(name) === lc(a.name));

/**
 * Limits enforced: may `actor` decide an item of `type` worth `amount`? The actor must be approver or
 * backup of the required tier or of a higher tier (or the away delegate while Puja is away). A tier
 * whose approver has no user linked is decided by an Admin. No tier for the type = Admin only.
 */
/** Admin or Management (Puja 06-12-2026: Management login has Puja's approval access). */
const approverRole = (role: string | null | undefined) => String(role ?? '').split('+').map((r) => r.trim()).some((r) => r === 'Admin' || r === 'Management');

export function canDecide(rows: MatrixRow[], type: string, amount: number | null, actor: Actor, away?: { on: boolean; s: AwaySettings }): { ok: boolean; reason: string | null } {
  const need = requiredTier(rows, type, amount);
  if (!need) return approverRole(actor.role) ? { ok: true, reason: null } : { ok: false, reason: 'Only Admin / Management can decide this (no approval-matrix row for the type).' };
  const tiers = tiersFor(rows, type).filter((t) => tierLimit(t) >= tierLimit(need));
  for (const t of tiers) {
    if (matches(actor, t.approverName, t.approverUserId) || matches(actor, t.backupName, t.backupUserId)) return { ok: true, reason: null };
    if (!t.approverUserId && approverRole(actor.role)) return { ok: true, reason: null };
  }
  if (away?.on && matches(actor, away.s.awayDelegateName, away.s.awayDelegateUserId)) return { ok: true, reason: null };
  const lim = need.valueLimit === null ? 'no limit' : `Rs ${need.valueLimit.toLocaleString('en-IN')}`;
  return { ok: false, reason: `Above your approval limit: needs ${need.approverName ?? 'the approver'} (${need.label}, ${lim}).` };
}

export interface RouteResult {
  approver: string | null;
  approverUserId: number | null;
  phone: string | null;
  escalated: boolean;
  /** Why it went to the backup / delegate. */
  why: string | null;
}

/**
 * Who should act now: the tier's approver; the backup once the item has waited longer than the tier's
 * escalation hours; the away delegate straight away while Puja is away and she is the approver.
 */
export function routeItem(tier: MatrixRow | null, waitedHours: number, away: AwaySettings, today: string): RouteResult {
  if (!tier) return { approver: 'Admin', approverUserId: null, phone: null, escalated: false, why: null };
  const pujaIsApprover = /puja/i.test(tier.approverName ?? '');
  if (pujaIsApprover && isAway(away, today)) {
    return { approver: away.awayDelegateName ?? tier.backupName, approverUserId: away.awayDelegateUserId ?? tier.backupUserId, phone: away.awayDelegatePhone ?? tier.backupPhone, escalated: true, why: 'Puja away' };
  }
  if (waitedHours > tier.escalationHours && tier.backupName) {
    return { approver: tier.backupName, approverUserId: tier.backupUserId, phone: tier.backupPhone, escalated: true, why: `Pending over ${tier.escalationHours} h` };
  }
  return { approver: tier.approverName, approverUserId: tier.approverUserId, phone: tier.approverPhone, escalated: false, why: null };
}

export interface PoLike {
  key: string;
  party: string;
  amount: number;
  /** yyyy-mm-dd */
  date: string;
}

export interface SplitGroup {
  party: string;
  keys: string[];
  total: number;
  from: string;
  to: string;
}

const dayNo = (s: string) => Math.floor(Date.parse(`${s.slice(0, 10)}T00:00:00Z`) / 86400000);

/**
 * No PO splitting: POs to the same party within `windowDays`, each within `limit` but together above it,
 * look like one purchase split to stay under the limit. Returns the suspicious groups (largest first).
 */
export function detectPoSplitting(pos: PoLike[], limit: number | null, windowDays: number): SplitGroup[] {
  if (limit === null || !(limit > 0)) return [];
  const byParty = new Map<string, PoLike[]>();
  for (const p of pos) {
    if (!(p.amount > 0) || p.amount > limit) continue;
    const k = lc(p.party);
    if (!k) continue;
    byParty.set(k, [...(byParty.get(k) ?? []), p]);
  }
  const out: SplitGroup[] = [];
  for (const list of byParty.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    let best: SplitGroup | null = null;
    for (let i = 0; i < list.length; i++) {
      const win = list.filter((q) => dayNo(q.date) >= dayNo(list[i].date) && dayNo(q.date) - dayNo(list[i].date) <= windowDays);
      const total = win.reduce((s, q) => s + q.amount, 0);
      if (win.length >= 2 && total > limit && (!best || total > best.total)) {
        best = { party: list[i].party, keys: win.map((q) => q.key), total: Math.round(total * 100) / 100, from: win[0].date, to: win[win.length - 1].date };
      }
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.total - a.total);
}

export interface ActionRow {
  approvalType: string | null;
  action: string;
  via: string;
  byName: string | null;
  /** ISO */
  createdAt: string;
  requestedAt: string | null;
}

export interface MonthlyReportRow {
  approvalType: string;
  approved: number;
  rejected: number;
  escalated: number;
  viaLink: number;
  avgHours: number | null;
  byApprover: Record<string, number>;
}

/** Monthly approvals report: per type – approved / rejected / escalated, decided by link, average hours to decide. */
export function monthlyApprovalsReport(rows: ActionRow[], month: string): MonthlyReportRow[] {
  const by = new Map<string, MonthlyReportRow & { hours: number[] }>();
  for (const r of rows) {
    if (r.createdAt.slice(0, 7) !== month) continue;
    const t = r.approvalType ?? 'OTHER';
    const x = by.get(t) ?? { approvalType: t, approved: 0, rejected: 0, escalated: 0, viaLink: 0, avgHours: null, byApprover: {}, hours: [] };
    if (r.action === 'APPROVED' || r.action === 'REJECTED') {
      if (r.action === 'APPROVED') x.approved++;
      else x.rejected++;
      if (r.via === 'WHATSAPP_LINK') x.viaLink++;
      const who = r.byName ?? '–';
      x.byApprover[who] = (x.byApprover[who] ?? 0) + 1;
      if (r.requestedAt) x.hours.push((Date.parse(r.createdAt) - Date.parse(r.requestedAt)) / 3600000);
    } else if (r.action === 'ESCALATED') x.escalated++;
    by.set(t, x);
  }
  return [...by.values()]
    .map(({ hours, ...x }) => ({ ...x, avgHours: hours.length ? Math.round((hours.reduce((s, h) => s + h, 0) / hours.length) * 10) / 10 : null }))
    .sort((a, b) => a.approvalType.localeCompare(b.approvalType));
}

/** Hours between two ISO times (>= 0). */
export const hoursBetween = (fromIso: string, toIso: string) => Math.max(0, (Date.parse(toIso) - Date.parse(fromIso)) / 3600000);
