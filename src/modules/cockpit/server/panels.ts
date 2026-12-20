import 'server-only';
import { FACTORY_OWNER_NAME, OFFICE_OWNER_NAME } from '@/lib/people/owners';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { daysBetween, dueTone, followUpOverdue, riskAction, ymd } from '@/lib/cockpit/forecast';
import type { OrderFlag } from '@/modules/overview/types';
import type { ActionItem, CockpitSettingsView, DeliveryRisk, FollowUpItem } from '../types';
import type { ActionBase, FollowBase } from './extras';
import { enquiryReminders } from '@/modules/enquiry/server/intake';
import { DOCKET_NOT_CLOSED } from '@/modules/enquiry/server/autoLost';
import { erpIndentOverdue } from '@/modules/rm/server/erpLink';
import { followUpCategory } from '@/lib/cockpit/followupCategory';
import { informedRiskKeys } from './completionHistory';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';

const sql = Prisma.sql;

/** Runs one source; a failing source is reported as a warning and leaves the rest of the panel intact. */
export async function safe<T>(label: string, warnings: string[], fn: () => Promise<T[]>): Promise<T[]> {
  try {
    return await fn();
  } catch (e) {
    console.error('[cockpit]', label, e);
    warnings.push(`${label}: not loaded`);
    return [];
  }
}

const d = (v: Date | string | null | undefined) => (v ? (typeof v === 'string' ? v.slice(0, 10) : ymd(v)) : null);
const orderHref = (id: number, tab: string) => `/orders/${id}?tab=${tab}`;

type Base = Omit<ActionItem, 'daysOverdue' | 'tone'>;
function finish(items: Base[], today: string, amberDays: number): ActionItem[] {
  return items
    .map((a) => ({ ...a, daysOverdue: a.due ? Math.max(0, daysBetween(a.due, today)) : 0, tone: dueTone(a.due, today, amberDays) }))
    .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.order.localeCompare(b.order));
}

/** Flags (src/modules/overview/server/flags.ts) that are an action for Puja. */
const FLAG_ACTIONS: Record<string, { action: string; button: string; money?: boolean }> = {
  INSP_CALL_DUE: { action: 'Send inspection call', button: 'Send call' },
  INSP_OVERDUE: { action: 'Arrange inspection', button: 'Open' },
  DI_NOT_DISPATCHED: { action: 'Arrange dispatch against DI', button: 'Arrange' },
  RM_SHORT_OPEN: { action: 'Decide short RM lot', button: 'Decide' },
  BOM_NOT_CORRECT: { action: 'Confirm BOM', button: 'Confirm' },
  QUOTE_SCOPE_DIFF: { action: 'Decide scope difference with client', button: 'Decide' },
  QUOTE_PRICE_DIFF: { action: 'Decide price difference with client', button: 'Decide', money: true },
  INVOICE_OVERDUE: { action: 'Arrange collection of overdue invoice', button: 'Collect', money: true },
  SECURITY_EXPIRY: { action: 'Renew / release security', button: 'Open', money: true },
};

/** Flags that are something others owe us (follow-ups). */
const FLAG_FOLLOWUPS: Record<string, { whoType: string; what: string }> = {
  BOM_MISSING: { whoType: 'Client', what: 'BOM for the PO' },
  NO_DI_AFTER_MC: { whoType: 'Client', what: 'Dispatch instruction (DI) after MC' },
  GALV_PENDING: { whoType: 'Galvanizer', what: 'Return of galvanised pieces' },
  INDENT_NO_RECEIPT: { whoType: 'Supplier', what: 'RM supply against the issued indent' },
  PARTS_TO_VALIDATE: { whoType: 'Tanmay', what: 'Validate the part list (BOM) for the indent' },
};

/** Panel 1 – Actions to be taken (by me). */
export async function listActions(
  flags: OrderFlag[],
  risks: DeliveryRisk[],
  cfg: CockpitSettingsView,
  today: string,
  warnings: string[],
  extra: ActionBase[] = [],
  opts: { tallyReceivables?: boolean } = {},
): Promise<ActionItem[]> {
  const parts = await Promise.all([
    // Client report: first weekly mail of an order held for Puja's approval (user 05-12-2026).
    safe('Client reports', warnings, async () => {
      const rows = await prisma.$queryRaw<{ order_id: number; po_number: string; created_at: Date }[]>(sql`
        SELECT x.order_id, o.po_number, x.created_at FROM (SELECT DISTINCT ON (order_id) order_id, status, created_at FROM client_report_log ORDER BY order_id, id DESC) x
        JOIN orders o ON o.id = x.order_id WHERE x.status = 'HELD_FOR_APPROVAL'`).catch(() => []);
      return rows.map<Base>((r) => ({ key: `crep:${r.order_id}`, orderId: r.order_id, order: r.po_number, client: null, action: 'Approve the first weekly client report', detail: 'Held for your approval', due: ymd(r.created_at), href: '/client-reports', button: 'Approve', source: 'Client report' }));
    }),
    // Per-order action plans (user 05-12-2026): overdue open actions.
    safe('Order action plans', warnings, async () => {
      const { listOrderActions } = await import('@/modules/orders/server/actionPlan');
      const { rows } = await listOrderActions(null);
      return rows.filter((r) => r.overdue).map<Base>((r) => ({
        key: `oact:${r.id}`,
        orderId: r.orderId,
        order: r.poNumber,
        client: null,
        action: r.action,
        detail: `Action plan · owner ${r.owner ?? '–'} · target ${r.targetDate ?? '–'}`,
        due: r.targetDate ?? today,
        href: `/action-plans?order=${r.orderId}`,
        button: 'Open',
        source: 'Action plan',
      }));
    }),
    // Held offers waiting for Puja (latest log row per docket is HELD).
    safe('Held offers', warnings, async () => {
      const rows = await prisma.$queryRaw<{ id: number; docket_id: number; docket_no: string | null; party_name: string | null; reason: string | null; created_at: Date }[]>(sql`
        SELECT x.* FROM (SELECT DISTINCT ON (s.docket_id) s.id, s.docket_id, s.docket_no, s.party_name, s.reason, s.status, s.bom_check_run_id, s.created_at
          FROM offer_sends s ORDER BY s.docket_id, s.id DESC) x WHERE x.status = 'HELD' AND NOT EXISTS (SELECT 1 FROM bom_check_runs b WHERE b.docket_id = x.docket_id AND b.id > COALESCE(x.bom_check_run_id, 0) AND b.status IN ('APPROVED_AUTO', 'APPROVED_PUJA'))
          AND ${DOCKET_NOT_CLOSED(sql`x.docket_id`)}`);
      return rows.map<Base>((r) => ({
            key: `offer:${r.id}`,
            orderId: null,
            order: r.docket_no ?? `Docket #${r.docket_id}`,
            client: r.party_name,
            action: 'Approve held offer',
            detail: r.reason ?? 'Offer held for your approval',
            due: ymd(new Date(r.created_at.getTime() + 86400000)),
            href: `/costing/docket/${r.docket_id}`,
            button: 'Approve',
            source: 'Offer',
          }));
    }),
    // BOM check "Pending – Puja" (current run).
    safe('BOM checks', warnings, async () => {
      const rows = await prisma.$queryRaw<{ id: number; docket_id: number; docket_no: string | null; party: string | null; fail_count: number; hard_fail: boolean; created_at: Date }[]>(sql`
        SELECT r.id, r.docket_id, r.docket_no, d.party_name AS party, r.fail_count, r.hard_fail, r.created_at
        FROM bom_check_runs r LEFT JOIN "docket-party-name" d ON d.id = r.docket_id
        WHERE r.status = 'PENDING_PUJA' AND r.superseded_by_id IS NULL AND ${DOCKET_NOT_CLOSED(sql`r.docket_id`)}`);
      return rows.map<Base>((r) => ({
        key: `bomcheck:${r.id}`,
        orderId: null,
        order: r.docket_no ?? `Docket #${r.docket_id}`,
        client: r.party,
        action: r.hard_fail ? 'Send BOM back for correction (hard fail)' : 'Decide BOM check (Approve / Send back)',
        detail: `${r.fail_count} failed check(s)`,
        due: ymd(new Date(r.created_at.getTime() + 86400000)),
        href: `/costing/docket/${r.docket_id}/bom-check/${r.id}`,
        button: 'Decide',
        source: 'BOM check',
      }));
    }),
    // Manual (typed) prices waiting for Admin approval, per docket.
    safe('Manual prices', warnings, async () => {
      const rows = await prisma.$queryRaw<{ docket_id: number | null; docket_no: string | null; party: string | null; n: number }[]>(sql`
        SELECT d.id AS docket_id, i.docket_no_qtn_no AS docket_no, max(d.party_name) AS party, count(*)::int AS n
        FROM "iteam-table" i LEFT JOIN "docket-party-name" d ON d.docket_no_qtn_no = i.docket_no_qtn_no
        WHERE i.price_source = 'MANUAL' AND i.price_review IS NULL AND i.price_approved_by IS NULL AND coalesce(btrim(i.price), '') <> ''
          AND (d.id IS NULL OR ${DOCKET_NOT_CLOSED(sql`d.id`)})
        GROUP BY 1, 2`);
      return rows.map<Base>((r) => ({
        key: `manualprice:${r.docket_no}`,
        orderId: null,
        order: r.docket_no ?? '–',
        client: r.party,
        action: 'Approve manual price(s)',
        detail: `${r.n} line(s) priced by hand, not system costed`,
        due: today,
        href: r.docket_id ? `/costing/docket/${r.docket_id}` : '/costing/enquiries',
        button: 'Approve',
        source: 'Manual price',
      }));
    }),
    // Production approval requests waiting for Admin (Puja 28-11-2026).
    safe('Approval requests', warnings, async () => {
      const rows = await prisma.$queryRaw<{ id: number; type: string; order_id: number | null; summary: string | null; requested_by_name: string | null; requested_at: Date; po: string | null; client: string | null }[]>(sql`
        SELECT a.id, a.type, a.order_id, a.summary, a.requested_by_name, a.requested_at, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client
        FROM approval_requests a LEFT JOIN orders o ON o.id = a.order_id
        WHERE a.status = 'PENDING' AND a.type <> 'CUTTING_REVIEW'`);
      return rows.map<Base>((r) => ({
        key: `apprreq:${r.id}`,
        orderId: r.order_id,
        order: r.po ?? '–',
        client: r.client,
        action: `Approve / reject request (${r.type.replace(/_/g, ' ').toLowerCase()})`,
        detail: `${r.summary ?? ''}${r.requested_by_name ? ` – by ${r.requested_by_name}` : ''}`,
        due: ymd(new Date(r.requested_at.getTime() + 86400000)),
        href: '/production/approval-requests',
        button: 'Decide',
        source: 'Approval request',
      }));
    }),
    // Backlog 3.7 (Puja 08-12-2026): the 6 am cutting review – one row with its summary while proposals wait for Puja
    // (the proposals themselves are approval requests, listed on the review tab / Requests to Admin).
    safe('Cutting review', warnings, async () => {
      const { cuttingReviewAction } = await import('@/modules/production/server/cuttingReview');
      const r = await cuttingReviewAction(today);
      if (!r) return [];
      return [
        {
          key: `cutreview:${r.reviewDate ?? today}`,
          orderId: null,
          order: '–',
          client: null,
          action: `Decide 6 am cutting review – ${r.pending} proposal(s)`,
          detail: `${r.text} · owner Puja`,
          due: r.reviewDate ?? today,
          href: '/factory/production-plan?tab=review',
          button: 'Decide',
          source: 'Cutting review',
        },
      ];
    }),
    // "Cut – not assigned" stock older than CUT_UNASSIGNED_FLAG_DAYS (satya_settings, default 30): Puja decides reuse or scrap
    // (stock mail 01-12-2026 19:45). Rows with a pending scrap request are already an approval request above.
    safe('Cut stock ageing', warnings, async () => {
      const { getSatyaSettings } = await import('@/modules/satya/server/settings');
      const days = (await getSatyaSettings()).cutUnassignedFlagDays;
      const rows = await prisma.$queryRaw<{ n: number; pcs: number; oldest: Date | null; keyway: number }[]>(sql`
        WITH s AS (
          SELECT c.id, 'cut_piece_stock' AS t, c.pcs, c.section_key, c.created_at FROM cut_piece_stock c WHERE c.active AND c.pcs > 0
          UNION ALL
          SELECT r.id, 'rm_store_stock', r.qty, r.section_key, r.created_at FROM rm_store_stock r
          WHERE r.active AND r.qty > 0 AND r.kind = 'OFFCUT' AND r.not_to_cut IS NULL AND r.reserved_indent_no IS NULL
        )
        SELECT count(*)::int AS n, coalesce(sum(s.pcs), 0)::int AS pcs, min(s.created_at) AS oldest,
               count(*) FILTER (WHERE upper(regexp_replace(s.section_key, '[[:space:].]', '', 'g')) ~ '^(MS)?(SQ|SQUARE|SQBAR|SQUAREBAR)[0-9]')::int AS keyway
        FROM s
        WHERE (s.created_at AT TIME ZONE 'Asia/Kolkata')::date < (now() AT TIME ZONE 'Asia/Kolkata')::date - ${days}::int
          AND NOT EXISTS (SELECT 1 FROM approval_requests a WHERE a.type = 'STOCK_SCRAP' AND a.status = 'PENDING' AND a.ref_table = s.t AND a.ref_id = s.id)`);
      const r = rows[0];
      if (!r || !r.n || !r.oldest) return [];
      return [
        {
          key: 'cutage',
          orderId: null,
          order: '–',
          client: null,
          action: 'Decide: reuse or scrap',
          detail: `${r.n} row(s), ${r.pcs} pcs in "Cut – not assigned" for more than ${days} days (oldest since ${ymd(r.oldest)})${r.keyway ? `; ${r.keyway} square bar row(s) go to the keyway bin, never scrap` : ''}`,
          due: ymd(new Date(r.oldest.getTime() + (days + 1) * 86400000)),
          href: '/factory/summary',
          button: 'Decide',
          source: 'Satya stock',
        } satisfies Base,
      ];
    }),
    // Rework orders still to be decided (where / basis).
    safe('Rework', warnings, async () => {
      const rows = await prisma.$queryRaw<{ order_id: number; rework_no: string; where_done: string; basis_kind: string; created_at: Date; target_date: Date | null; po: string }[]>(sql`
        SELECT r.order_id, r.rework_no, r.where_done, r.basis_kind, r.created_at, r.target_date, p.po_number AS po
        FROM rework_orders r JOIN orders p ON p.id = r.parent_order_id
        WHERE r.status NOT IN ('CLOSED', 'CANCELLED') AND (r.where_done = 'TO_CONFIRM' OR r.basis_kind = 'PENDING')`);
      return rows.map<Base>((r) => ({
        key: `rework:${r.order_id}`,
        orderId: r.order_id,
        order: `${r.rework_no} (${r.po})`,
        client: null,
        action: 'Approve rework (where to do it / basis)',
        detail: [r.where_done === 'TO_CONFIRM' ? 'where to do it not decided' : null, r.basis_kind === 'PENDING' ? 'client basis mail not linked' : null].filter(Boolean).join('; '),
        due: d(r.target_date) ?? ymd(new Date(r.created_at.getTime() + 2 * 86400000)),
        href: orderHref(r.order_id, 'summary'),
        button: 'Decide',
        source: 'Rework',
      }));
    }),
    // Drawings for approval prepared but not sent to the client.
    safe('Drawings to send', warnings, async () => {
      const rows = await prisma.$queryRaw<{ order_id: number; po: string; client: string | null; n: number; since: Date }[]>(sql`
        SELECT f.order_id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, count(*)::int AS n, min(f.created_at) AS since
        FROM drawing_files f JOIN orders o ON o.id = f.order_id
        WHERE f.kind = 'FOR_APPROVAL' AND f.status = 'CURRENT' AND coalesce(f.approval_status, 'DRAFT') = 'DRAFT' AND o.cancel_status IS NULL
        GROUP BY 1, o.id`);
      return rows.map<Base>((r) => ({
        key: `drawsend:${r.order_id}`,
        orderId: r.order_id,
        order: r.po,
        client: r.client,
        action: 'Send drawings for client approval',
        detail: `${r.n} drawing(s) ready, not sent`,
        due: ymd(new Date(r.since.getTime() + 2 * 86400000)),
        href: orderHref(r.order_id, 'mapping'),
        button: 'Send',
        source: 'Drawings',
      }));
    }),
    // Drawing follow-ups to clients (Puja 10-12-2026): open rows not sent today after the send time (Draft = press Send).
    safe('Drawing follow-ups', warnings, async () => {
      const { overdueFollowups } = await import('@/modules/drawingmap/server/drawingFollowups');
      const rows = await overdueFollowups();
      return rows.map<Base>((r) => ({
        key: `drgfu:${r.id}`,
        orderId: r.orderId,
        order: r.po,
        client: r.client,
        action: r.kind === 'TO_CONFIRM' ? 'Ask the client to confirm the drawing no. / rev' : 'Ask the client for the approved drawings',
        detail: `${r.status === 'DRAFT' ? 'Draft – would send' : r.status === 'FAILED' ? 'Failed' : 'Not sent today'} · pending since ${r.pendingSince.split('-').reverse().join('-')} (${r.pendingDays} days) · ${r.sendCount} reminder(s)`,
        due: r.pendingSince,
        href: '/orders/drawing-followups',
        button: 'Open',
        source: 'Drawings',
      }));
    }),
    // QAP: draft / internal review to send, or client comments to answer.
    safe('QAP', warnings, async () => {
      const rows = await prisma.$queryRaw<{ id: number; order_id: number; po: string; client: string | null; rev: number; status: string; created_at: Date; comments_date: Date | null }[]>(sql`
        SELECT x.id, q.order_id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, x.rev, x.status, x.created_at, x.comments_date
        FROM order_qaps q JOIN orders o ON o.id = q.order_id
        JOIN LATERAL (SELECT r.* FROM order_qap_revisions r WHERE r.qap_id = q.id ORDER BY r.rev DESC LIMIT 1) x ON TRUE
        WHERE x.status IN ('DRAFT', 'INTERNAL_REVIEW', 'COMMENTS_RECEIVED') AND o.cancel_status IS NULL`);
      return rows.map<Base>((r) => ({
        key: `qapsend:${r.id}`,
        orderId: r.order_id,
        order: r.po,
        client: r.client,
        action: r.status === 'COMMENTS_RECEIVED' ? `Reply to client comments on QAP Rev ${r.rev}` : `Send QAP Rev ${r.rev} to client`,
        detail: r.status === 'INTERNAL_REVIEW' ? 'In internal review' : r.status === 'DRAFT' ? 'Draft' : 'Client comments received',
        due: ymd(new Date((r.comments_date ?? r.created_at).getTime() + 2 * 86400000)),
        href: orderHref(r.order_id, 'qap'),
        button: r.status === 'COMMENTS_RECEIVED' ? 'Reply' : 'Send',
        source: 'QAP',
      }));
    }),
    // Vendor discrepancy notices acknowledged by the vendor: outcome to decide.
    safe('Vendor notices', warnings, async () => {
      const rows = await prisma.$queryRaw<{ id: number; notice_no: string; order_id: number; po: string; vendor: string | null; ack_at: Date | null; created_at: Date }[]>(sql`
        SELECT n.id, n.notice_no, n.order_id, o.po_number AS po, v.name AS vendor, n.ack_at, n.created_at
        FROM vendor_notices n JOIN orders o ON o.id = n.order_id LEFT JOIN party_master v ON v.id = n.vendor_id
        WHERE n.status = 'ACKNOWLEDGED' AND n.outcome IS NULL`);
      return rows.map<Base>((r) => ({
        key: `noticedecide:${r.id}`,
        orderId: r.order_id,
        order: r.po,
        client: r.vendor,
        action: `Decide vendor notice ${r.notice_no} (debit / accept)`,
        detail: `${r.vendor ?? 'Vendor'} acknowledged`,
        due: ymd(new Date((r.ack_at ?? r.created_at).getTime() + 86400000)),
        href: orderHref(r.order_id, 'receipt'),
        button: 'Decide',
        source: 'Vendor notice',
      }));
    }),
    // Enquiries due today / overdue without an approved or sent offer (Puja 01-12-2026, E5).
    safe('Enquiries due', warnings, async () => {
      const { rows } = await enquiryReminders({ skipMissedMails: true });
      return rows
        .filter((r) => r.daysToDue !== null && r.daysToDue <= 0 && !r.quoted)
        .map<Base>((r) => ({
          key: `enqdue:${r.id}`,
          orderId: null,
          order: r.docketNo ?? `Enquiry #${r.id}`,
          client: r.partyName,
          action: r.daysToDue! < 0 ? 'Offer overdue – approve / send the offer' : 'Offer due today – approve / send the offer',
          detail: `${String(r.subject ?? '').slice(0, 80)}${r.daysToDue! < 0 ? ` (due ${r.dueDate}, ${-r.daysToDue!} d late)` : ''}`,
          due: r.dueDate,
          href: r.docketId ? `/costing/docket/${r.docketId}` : '/costing/enquiries',
          button: r.docketId ? 'Open offer' : 'Open',
          source: 'Enquiry',
        }));
    }),
    // ERP indent (CIND) lines past their required date with a balance to PO / GRN (Puja 01-12-2026).
    safe('ERP indents overdue', warnings, async () =>
      (await erpIndentOverdue(today)).map<Base>((r) => ({
        key: `erpind:${r.indentId}:${r.item}`,
        orderId: r.orderId,
        order: r.po ?? r.indentNo,
        client: null,
        action: r.balToPo > 0 ? 'Raise PO for RM indent balance' : 'Expedite RM supply (balance to GRN)',
        detail: `${r.indentNo} / ${r.erpIndentNo}: ${r.item} – ${r.balToPo > 0 ? `balance to PO ${r.balToPo}` : `balance to GRN ${r.balToGrn}`} ${r.uom ?? ''}, required ${r.requireDate}`,
        due: r.requireDate,
        href: orderHref(r.orderId, 'indent'),
        button: 'Expedite',
        source: 'ERP indent',
      })),
    ),
    // Rule 244 (Puja 11-12-2026): a new MC whose indent / production order is not released yet (gate reasons; the task
    // is on Satya's My tasks and closes by itself once released).
    safe('MC received – not released', warnings, async () => {
      const rows = await prisma.adminTask.findMany({ where: { status: 'OPEN', source: { in: ['MC_INDENT_RELEASE', 'MC_PROD_RELEASE'] }, refTable: 'orders' }, select: { id: true, source: true, title: true, details: true, refId: true, assignedToName: true, createdAt: true } });
      const po = new Map((await prisma.order.findMany({ where: { id: { in: rows.map((r) => r.refId!).filter(Boolean) } }, select: { id: true, poNumber: true } })).map((o) => [o.id, o.poNumber]));
      return rows.map<Base>((r) => ({
        key: `mcrel:${r.id}`,
        orderId: r.refId,
        order: po.get(r.refId!) ?? '–',
        client: null,
        action: r.source === 'MC_INDENT_RELEASE' ? 'MC received – release the indent (clear the gate)' : 'MC received – validate / release production cards',
        detail: `${r.title} · owner ${r.assignedToName ?? FACTORY_OWNER_NAME}`,
        due: ymd(r.createdAt),
        href: r.source === 'MC_INDENT_RELEASE' ? orderHref(r.refId!, 'indent') : '/factory/production-plan',
        button: 'Open',
        source: 'MC received',
      }));
    }),
    // Production card lines on hold (missing approved drawing / route): override from Puja.
    safe('Production card holds', warnings, async () => {
      const rows = await prisma.$queryRaw<{ id: number; card_no: string; order_id: number; po: string; mark_no: string; route_hold: string; card_date: Date }[]>(sql`
        SELECT l.card_line_id AS id, l.card_no, l.order_id, l.po_number AS po, l.mark_no, l.route_hold, c.card_date
        FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id
        WHERE coalesce(l.route_hold, '') <> '' AND l.status = 'OPEN'`);
      return rows.map<Base>((r) => ({
        key: `cardhold:${r.id}`,
        orderId: r.order_id,
        order: r.po,
        client: null,
        action: `Override / release card ${r.card_no} – ${r.mark_no}`,
        detail: r.route_hold,
        due: d(r.card_date),
        href: '/production/plan',
        button: 'Override',
        source: 'Production card',
      }));
    }),
  ]);

  // With Tally T10 loaded the overdue receivables come from the books (extra items), not app invoices.
  const fromFlags: Base[] = flags
    .filter((f) => FLAG_ACTIONS[f.code] && !(opts.tallyReceivables && f.code === 'INVOICE_OVERDUE'))
    .map((f) => ({
      key: `flag:${f.code}:${f.orderId}:${f.since ?? ''}`,
      orderId: f.orderId,
      order: f.poNumber,
      client: f.client,
      action: FLAG_ACTIONS[f.code].action,
      detail: f.detail,
      due: f.since,
      href: orderHref(f.orderId, f.tab),
      button: FLAG_ACTIONS[f.code].button,
      source: f.title,
      money: FLAG_ACTIONS[f.code].money,
    }));

  // Red deliveries appear here too (msg 12). A revised date told to the client that covers the
  // forecast (order Overview, order_revised_dates) closes "inform client"; RM still needs expediting.
  const informed = await informedRiskKeys(risks).catch((e) => {
    console.error('[cockpit] revised dates', e);
    return new Set<string>();
  });
  const fromRisk: Base[] = risks
    .filter((r) => r.status === 'red' && (r.stage === 'RM' || !informed.has(r.key)))
    .map((r) => ({
      key: `risk:${r.key}`,
      orderId: r.orderId,
      order: r.order,
      client: r.client,
      action: r.stage === 'RM' ? 'Expedite RM' : `${riskAction(r.stage)} / inform client of revised date`,
      detail: `${r.lot}: forecast ${r.forecast} vs due ${r.due} (${r.slipDays} d late, ${r.stage ?? '–'})`,
      due: r.due,
      href: orderHref(r.orderId, r.stage === 'RM' ? 'receipt' : r.stage === 'Galvanizing' ? 'galv' : r.stage === 'Inspection' ? 'inspection' : r.stage === 'Production' ? 'production' : 'dispatch'),
      button: r.stage === 'RM' ? 'Expedite' : 'Inform',
      source: 'Delivery at risk',
    }));

  // Register QAP comments are already an action when the QAP tab has them (COMMENTS_RECEIVED).
  const own = parts.flat();
  const qapComments = new Set(own.filter((a) => a.source === 'QAP' && a.button === 'Reply').map((a) => a.orderId));
  const extras = extra.filter((a) => !(a.source === 'Approval register' && / QAP /.test(a.action) && qapComments.has(a.orderId)));
  return finish([...own, ...fromFlags, ...fromRisk, ...extras], today, cfg.actionAmberDays);
}

const SUBJ = (what: string, order: string) => `Follow-up: ${what}${order && order !== '–' ? ` – PO ${order}` : ''}`;

type FBase = FollowBase;

/** Panel 2 – Follow-ups required (others owe us). */
export async function listFollowUps(flags: OrderFlag[], cfg: CockpitSettingsView, workDaysPerWeek: number, today: string, warnings: string[], extra: FollowBase[] = []): Promise<FollowUpItem[]> {
  const parts = await Promise.all([
    // Drawings submitted to the client for approval.
    safe('Drawings awaiting approval', warnings, async () => {
      const rows = await prisma.$queryRaw<{ order_id: number; po: string; client: string | null; day: Date; sent_to: string | null; n: number; email: string | null; phone: string | null }[]>(sql`
        SELECT f.order_id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, f.submitted_at::date AS day,
               max(f.submitted_to) AS sent_to, count(*)::int AS n, o.contact_email AS email, o.contact_phone AS phone
        FROM drawing_files f JOIN orders o ON o.id = f.order_id JOIN "docket-party-name" dp ON dp.id = o.docket_id
        WHERE f.kind = 'FOR_APPROVAL' AND f.status = 'CURRENT' AND f.approval_status = 'SUBMITTED' AND o.cancel_status IS NULL
        GROUP BY 1, o.id, 4`);
      return rows.map<FBase>((r) => ({
        key: `drawing:${r.order_id}:${d(r.day)}`,
        orderId: r.order_id,
        order: r.po,
        who: r.client ?? 'Client',
        whoType: 'Client',
        what: `Approval of ${r.n} drawing(s)`,
        sentOn: d(r.day),
        email: r.sent_to && r.sent_to.includes('@') ? r.sent_to : r.email,
        phone: r.phone,
        threadUrl: null,
        href: orderHref(r.order_id, 'mapping'),
      }));
    }),
    // QAP sent, not approved.
    safe('QAP awaiting approval', warnings, async () => {
      const rows = await prisma.$queryRaw<{ id: number; order_id: number; po: string; client: string | null; rev: number; sent_date: Date | null; sent_to: string | null; email: string | null; phone: string | null }[]>(sql`
        SELECT x.id, q.order_id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, x.rev, x.sent_date, x.sent_to,
               o.contact_email AS email, o.contact_phone AS phone
        FROM order_qaps q JOIN orders o ON o.id = q.order_id JOIN "docket-party-name" dp ON dp.id = o.docket_id
        JOIN LATERAL (SELECT r.* FROM order_qap_revisions r WHERE r.qap_id = q.id ORDER BY r.rev DESC LIMIT 1) x ON TRUE
        WHERE x.status = 'SENT' AND o.cancel_status IS NULL`);
      return rows.map<FBase>((r) => ({
        key: `qap:${r.id}`,
        orderId: r.order_id,
        order: r.po,
        who: r.client ?? 'Client',
        whoType: 'Client',
        what: `Approval of QAP Rev ${r.rev}`,
        sentOn: d(r.sent_date),
        email: r.sent_to && r.sent_to.includes('@') ? r.sent_to : r.email,
        phone: r.phone,
        threadUrl: null,
        href: orderHref(r.order_id, 'qap'),
      }));
    }),
    // Inspection calls: date awaited (SENT) and MC / MICC awaited (ACCEPTED).
    safe('Inspection calls', warnings, async () => {
      const rows = await prisma.$queryRaw<{ id: number; call_no: string | null; status: string; order_id: number; po: string; client: string | null; sent_date: Date | null; scheduled_date: Date | null; email: string | null; phone: string | null }[]>(sql`
        SELECT c.id, c.call_no, c.status, c.order_id, o.po_number AS po, ${CLIENT_LABEL_SQL} AS client, c.sent_date, c.scheduled_date,
               coalesce(nullif(o.inspection_to, ''), o.contact_email) AS email, o.contact_phone AS phone
        FROM inspection_calls c JOIN orders o ON o.id = c.order_id JOIN "docket-party-name" dp ON dp.id = o.docket_id
        WHERE o.cancel_status IS NULL AND ((c.status = 'SENT' AND c.scheduled_date IS NULL) OR c.status IN ('ACCEPTED', 'INSPECTED'))`);
      return rows.map<FBase>((r) => ({
        key: `call:${r.id}:${r.status}`,
        orderId: r.order_id,
        order: r.po,
        who: r.client ?? 'Client',
        whoType: 'Client',
        what: r.status === 'SENT' ? `Inspection date for call ${r.call_no ?? '#' + r.id}` : `MC / MICC for call ${r.call_no ?? '#' + r.id}`,
        sentOn: r.status === 'SENT' ? d(r.sent_date) : d(r.scheduled_date),
        email: r.email,
        phone: r.phone,
        threadUrl: null,
        href: orderHref(r.order_id, 'inspection'),
      }));
    }),
    // Vendor discrepancy notices not acknowledged.
    safe('Vendor acknowledgements', warnings, async () => {
      const rows = await prisma.$queryRaw<{ id: number; notice_no: string; order_id: number; po: string; vendor: string | null; email: string | null; phone: string | null; created_at: Date; last_reminder_at: Date | null }[]>(sql`
        SELECT n.id, n.notice_no, n.order_id, o.po_number AS po, v.name AS vendor, coalesce(v.email_quality, v.email_po) AS email,
               coalesce(v.whatsapp, v.mobile) AS phone, n.created_at, n.last_reminder_at
        FROM vendor_notices n JOIN orders o ON o.id = n.order_id LEFT JOIN party_master v ON v.id = n.vendor_id
        WHERE n.status = 'OPEN' AND n.ack_at IS NULL`);
      return rows.map<FBase>((r) => ({
        key: `notice:${r.id}`,
        orderId: r.order_id,
        order: r.po,
        who: r.vendor ?? 'Vendor',
        whoType: 'Supplier',
        what: `Acknowledge discrepancy notice ${r.notice_no}`,
        sentOn: d(r.created_at),
        email: r.email,
        phone: r.phone,
        threadUrl: null,
        href: orderHref(r.order_id, 'receipt'),
        lastReminder: d(r.last_reminder_at),
      }));
    }),
    // Rework: material to come back from the client.
    safe('Rework returns', warnings, async () => {
      const rows = await prisma.$queryRaw<{ order_id: number; rework_no: string; po: string; client: string | null; created_at: Date; basis_thread_id: string | null; email: string | null; phone: string | null }[]>(sql`
        SELECT r.order_id, r.rework_no, p.po_number AS po, (SELECT ${CLIENT_LABEL_SQL} FROM orders o WHERE o.id = p.id) AS client, r.created_at, r.basis_thread_id,
               p.contact_email AS email, p.contact_phone AS phone
        FROM rework_orders r JOIN orders p ON p.id = r.parent_order_id JOIN "docket-party-name" dp ON dp.id = p.docket_id
        WHERE r.status = 'AWAITING_RETURN'`);
      return rows.map<FBase>((r) => ({
        key: `rework:${r.order_id}`,
        orderId: r.order_id,
        order: `${r.rework_no} (${r.po})`,
        who: r.client ?? 'Client',
        whoType: 'Client',
        what: 'Return of rework material',
        sentOn: d(r.created_at),
        email: r.email,
        phone: r.phone,
        threadUrl: r.basis_thread_id ? `https://mail.google.com/mail/u/0/#all/${r.basis_thread_id}` : null,
        href: orderHref(r.order_id, 'summary'),
      }));
    }),
  ]);

  // Order contacts for the flag-based follow-ups.
  const ids = [...new Set(flags.filter((f) => FLAG_FOLLOWUPS[f.code]).map((f) => f.orderId))];
  const contacts = new Map<number, { email: string | null; phone: string | null }>();
  if (ids.length) {
    const cs = await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, contactEmail: true, contactPhone: true } }).catch(() => []);
    for (const c of cs) contacts.set(c.id, { email: c.contactEmail, phone: c.contactPhone });
  }
  const fromFlags: FBase[] = flags
    .filter((f) => FLAG_FOLLOWUPS[f.code])
    .map((f) => {
      const m = FLAG_FOLLOWUPS[f.code];
      const client = m.whoType === 'Client';
      return {
        key: `flag:${f.code}:${f.orderId}`,
        orderId: f.orderId,
        order: f.poNumber,
        who: client ? (f.client ?? 'Client') : m.whoType,
        whoType: m.whoType,
        what: `${m.what} – ${f.detail}`,
        sentOn: f.since,
        email: client ? (contacts.get(f.orderId)?.email ?? null) : null,
        phone: client ? (contacts.get(f.orderId)?.phone ?? null) : null,
        threadUrl: null,
        href: orderHref(f.orderId, f.tab),
      };
    });

  // The approval register carries QAP / drawings sent (with the mail thread): the older in-app items
  // of an order with a register entry of the same kind are dropped.
  const regKinds = new Set(extra.filter((e) => e.key.startsWith('reg:')).map((e) => `${e.what.split(' ')[2]}|${e.orderId}`));
  const own = parts.flat().filter((a) => !(a.key.startsWith('qap:') && regKinds.has(`QAP|${a.orderId}`)) && !(a.key.startsWith('drawing:') && regKinds.has(`DRAWING|${a.orderId}`)));
  const all = [...own, ...fromFlags, ...extra];
  // Last follow-up per item from the log.
  const keys = all.map((a) => a.key);
  const logs = keys.length
    ? await prisma.$queryRaw<{ item_key: string; last: Date; n: number }[]>(sql`
        SELECT item_key, max(followed_up_at) AS last, count(*)::int AS n FROM cockpit_followup_log
        WHERE item_key IN (${Prisma.join(keys)}) GROUP BY 1`).catch(() => [])
    : [];
  const logBy = new Map(logs.map((l) => [l.item_key, l]));

  return all
    .map(({ lastReminder, flagOverride, ...a }) => {
      const log = logBy.get(a.key);
      const logged = log ? ymd(new Date(log.last.getTime() + 5.5 * 3600000)) : null;
      const last = [logged, lastReminder ?? null].filter(Boolean).sort().pop() ?? null;
      const subject = SUBJ(a.what.split(' – ')[0], a.order);
      return {
        ...a,
        category: followUpCategory(a.whoType, a.key),
        daysPending: a.sentOn ? Math.max(0, daysBetween(a.sentOn, today)) : null,
        lastFollowUp: last,
        followUps: log?.n ?? 0,
        flagged: flagOverride ? flagOverride(last) : followUpOverdue(a.sentOn, last, today, cfg.followupFlagWd, workDaysPerWeek),
        subject,
        message: `Dear Sir / Madam,\n\nWe are awaiting ${a.what.split(' – ')[0].toLowerCase()}${a.order && a.order !== '–' ? ` for PO ${a.order}` : ''}${a.sentOn ? `, pending since ${a.sentOn}` : ''}. Kindly arrange at the earliest.\n\nRegards,\nPuja Agarwal\nLaser Power & Infra Limited`,
      };
    })
    .sort((a, b) => Number(b.flagged) - Number(a.flagged) || (b.daysPending ?? -1) - (a.daysPending ?? -1));
}
