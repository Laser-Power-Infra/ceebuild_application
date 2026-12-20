// Home "Needs you today" (Puja 06-12-2026): actions grouped by type (Approve / Collect / Decide / Fix), sorted by
// amount within a group, the owner on each row, and Hold = the due date is paused while the action is on hold.
import type { ActionItem } from '@/modules/cockpit/types';

export type ActionGroup = 'Approve' | 'Collect' | 'Decide' | 'Fix';
export const ACTION_GROUPS: readonly ActionGroup[] = ['Approve', 'Collect', 'Decide', 'Fix'];
export const GROUP_HINT: Record<ActionGroup, string> = {
  Approve: 'Sign-offs only you can give',
  Collect: 'Money due to us',
  Decide: 'A choice is needed (scope, price, lot, rework, notice)',
  Fix: 'Send / arrange / correct something',
};

type A = Pick<ActionItem, 'action' | 'button' | 'source' | 'detail'>;

export function actionGroup(a: A): ActionGroup {
  const v = `${a.action} ${a.button}`.toLowerCase();
  if (/\bcollect|collection|receivable|security\b/.test(v) || a.source === 'Receivables') return 'Collect';
  if (/^approve|\bapprove\b|override/.test(v)) return 'Approve';
  if (/\bdecide\b/.test(v)) return 'Decide';
  return 'Fix';
}

/** Who does it. Source-specific first, then by group (Approve / Decide = Puja, Collect = Accounts). */
const OWNER_BY_SOURCE: Record<string, string> = {
  'Production card': 'Arpan', // Puja 20-12-2026: drawing-missing card holds go to Arpan
  'Satya stock': 'Tanmay',
  'Calibration (F-09)': 'Tanmay',
  'QA – TO BE ARRANGED': 'Tanmay',
  'ERP indent': 'Purchase',
  Drawings: 'Office',
  'Approval register': 'Office',
  Enquiry: 'Office',
  QAP: 'Office',
  'Delivery at risk': 'Office',
  Receivables: 'Accounts',
};

export function actionOwner(a: A): string {
  const own = /owner ([A-Za-z][\w .]*?)(?: ·|$)/.exec(a.detail)?.[1];
  if (own && own !== '–') return own.trim();
  if (OWNER_BY_SOURCE[a.source]) return OWNER_BY_SOURCE[a.source];
  const g = actionGroup(a);
  return g === 'Collect' ? 'Accounts' : g === 'Fix' ? 'Office' : 'Puja';
}

/** Rs amount of an action: the item's own amount, else the first "Rs 1,23,456" / "₹1,23,456" in its text. */
export function actionAmount(a: Pick<ActionItem, 'detail' | 'action'> & { amount?: number | null }): number | null {
  if (a.amount != null) return a.amount;
  const m = /(?:Rs\.?|₹)\s?([\d,]+(?:\.\d+)?)/.exec(`${a.action} ${a.detail}`);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

export interface HoldRow {
  actionKey: string;
  reason: string;
  heldByName: string;
  heldAt: string;
  releasedAt: string | null;
}

const day = (s: string) => s.slice(0, 10);
const diff = (a: string, b: string) => Math.max(0, Math.round((Date.parse(`${day(b)}T00:00:00Z`) - Date.parse(`${day(a)}T00:00:00Z`)) / 86_400_000));
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface HomeAction extends ActionItem {
  group: ActionGroup;
  owner: string;
  amount: number | null;
  /** Active hold (the due date is paused). */
  hold: { reason: string; by: string; since: string } | null;
  /** Days the due date was pushed by holds (ended and running). */
  heldDays: number;
}

/**
 * Holds pause the due date: the due moves by the held days (ended holds + the running one up to today), so an action
 * on hold never turns later; on release it carries on from where it stopped.
 */
export function homeActions(items: ActionItem[], holds: HoldRow[], today: string, amberDays: number): HomeAction[] {
  const byKey = new Map<string, HoldRow[]>();
  for (const h of holds) byKey.set(h.actionKey, [...(byKey.get(h.actionKey) ?? []), h]);
  return items.map((a) => {
    const hs = byKey.get(a.key) ?? [];
    const active = hs.find((h) => !h.releasedAt) ?? null;
    const heldDays = hs.reduce((s, h) => s + diff(h.heldAt, h.releasedAt ?? today), 0);
    const due = a.due && heldDays ? addDays(a.due, heldDays) : a.due;
    const daysOverdue = due ? diff(due, today) : 0;
    const dueIn = due ? -diff(today, due) : null;
    const tone: ActionItem['tone'] = active ? 'grey' : !due ? a.tone : daysOverdue > 0 ? 'red' : dueIn !== null && -dueIn <= amberDays ? 'amber' : 'grey';
    return {
      ...a,
      due,
      daysOverdue,
      tone: heldDays || active ? tone : a.tone,
      group: actionGroup(a),
      owner: actionOwner(a),
      amount: actionAmount(a),
      hold: active ? { reason: active.reason, by: active.heldByName, since: day(active.heldAt) } : null,
      heldDays,
    };
  });
}

/** Groups in the fixed order; within a group: the biggest amount first, then red, then the most overdue. Held last. */
export function groupActions(xs: HomeAction[]): { group: ActionGroup; items: HomeAction[]; total: number }[] {
  const rank = (t: ActionItem['tone']) => (t === 'red' ? 0 : t === 'amber' ? 1 : 2);
  return ACTION_GROUPS.map((group) => {
    const items = xs
      .filter((x) => x.group === group)
      .sort((a, b) => Number(!!a.hold) - Number(!!b.hold) || (b.amount ?? -1) - (a.amount ?? -1) || rank(a.tone) - rank(b.tone) || b.daysOverdue - a.daysOverdue);
    return { group, items, total: items.reduce((s, x) => s + (x.amount ?? 0), 0) };
  }).filter((g) => g.items.length);
}
