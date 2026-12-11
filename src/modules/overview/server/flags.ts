import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { CLIENT_LABEL_SQL } from '@/modules/orders/server/query';
import { getPlanSettings, type PlanSettingsValues } from '@/modules/settings/server';
import { STALE_RATE_DAYS, staleCurrentRates, staleFreightRates, zincStaleText } from '@/lib/costing/calc';
import { allRates, zincMaxAgeDays } from '@/modules/costing/server/master';
import { refreshAllQuoteChecks } from '@/modules/costing/server/quotedVsApproved';
import type { FlagSeverity, MasterFlag, OrderFlag } from '../types';

const sql = Prisma.sql;

/** An issued RM indent with nothing received after this many days is flagged (not in plan_settings yet). */
export const INDENT_RECEIPT_ALERT_DAYS = 15;
/** PBG / LC / security expiring within this many days is flagged. */
export const SECURITY_EXPIRY_ALERT_DAYS = 30;

const LATEST_UPLOAD = sql`(SELECT max(u.id) FROM bom_uploads u WHERE u.order_id = o.id)`;

/**
 * Every red flag as rows (order_id, code, severity, title, detail, since, tab). One definition used
 * by the Control Tower, the order summary tab and the alerts API, so they always agree.
 * Thresholds come from plan_settings.
 */
export function flagsSql(cfg: PlanSettingsValues): Prisma.Sql {
  const bomDays = cfg.bomDueDays;
  const galvDays = cfg.galvAlertDays;
  const diDays = cfg.diAlertDays;
  return sql`
  -- 1. No BOM uploaded N days after the PO.
  SELECT o.id AS order_id, 'BOM_MISSING' AS code, 'high' AS severity,
         'BOM not uploaded' AS title,
         'PO dated ' || to_char(o.po_date, 'DD-Mon-YYYY') || '; no client BOM uploaded yet.' AS detail,
         (o.po_date + ${bomDays}::int) AS since, 'bom' AS tab
  FROM orders o
  WHERE NOT EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id)
    AND CURRENT_DATE - o.po_date > ${bomDays}::int

  UNION ALL
  -- 2. BOM uploaded but not confirmed correct after N days.
  SELECT o.id, 'BOM_NOT_CORRECT', 'medium', 'BOM not confirmed',
         'Latest BOM (' || u.file_name || ') uploaded ' || to_char(u.created_at, 'DD-Mon-YYYY') || ' is still a draft.',
         (u.created_at::date + ${bomDays}::int), 'bom'
  FROM orders o JOIN bom_uploads u ON u.id = ${LATEST_UPLOAD}
  WHERE u.status <> 'CORRECT' AND CURRENT_DATE - u.created_at::date > ${bomDays}::int

  UNION ALL
  -- 3. Pieces at the galvaniser too long. Per mark, FIFO: the oldest OUT not yet covered by INs.
  SELECT x.order_id, 'GALV_PENDING', CASE WHEN CURRENT_DATE - min(x.oldest) > 2 * ${galvDays}::int THEN 'high' ELSE 'medium' END,
         'Galvanising overdue',
         sum(x.pending)::int || ' pieces of ' || count(*) || ' mark(s) out since ' || to_char(min(x.oldest), 'DD-Mon-YYYY') || ' not back',
         (min(x.oldest) + ${galvDays}::int), 'galv'
  FROM (
    SELECT m.order_id, m.mark, m.out_total - m.in_total AS pending,
           (SELECT min(r.challan_date) FROM (
              SELECT c.challan_date, sum(l.pieces) OVER (ORDER BY c.challan_date, c.id ROWS UNBOUNDED PRECEDING) AS run
              FROM galv_challans c JOIN galv_challan_lines l ON l.challan_id = c.id
              WHERE c.order_id = m.order_id AND c.direction = 'OUT' AND upper(l.mark_no) = m.mark) r
            WHERE r.run > m.in_total) AS oldest
    FROM (
      SELECT c.order_id, upper(l.mark_no) AS mark,
             coalesce(sum(l.pieces) FILTER (WHERE c.direction = 'OUT'), 0) AS out_total,
             coalesce(sum(l.pieces) FILTER (WHERE c.direction = 'IN'), 0) AS in_total
      FROM galv_challans c JOIN galv_challan_lines l ON l.challan_id = c.id
      GROUP BY 1, 2
    ) m WHERE m.out_total > m.in_total
  ) x
  WHERE CURRENT_DATE - x.oldest > ${galvDays}::int
  GROUP BY x.order_id

  UNION ALL
  -- 4. Inspection / MC done but no DI from the client.
  SELECT o.id, 'NO_DI_AFTER_MC', 'medium', 'MC received, no DI',
         'First inspection/MC ' || to_char(min(i.inspection_date), 'DD-Mon-YYYY') || '; no dispatch instruction yet.',
         (min(i.inspection_date) + ${diDays}::int), 'di'
  FROM orders o JOIN inspections i ON i.order_id = o.id
  WHERE NOT EXISTS (SELECT 1 FROM dispatch_instructions x WHERE x.order_id = o.id)
  GROUP BY o.id
  HAVING CURRENT_DATE - min(i.inspection_date) > ${diDays}::int

  UNION ALL
  -- 5. DI issued but nothing dispatched against it.
  SELECT x.order_id, 'DI_NOT_DISPATCHED', 'high', 'DI not dispatched',
         'DI ' || x.di_no || ' dated ' || to_char(x.di_date, 'DD-Mon-YYYY') || ' has no dispatch against it.',
         (x.di_date + ${diDays}::int), 'dispatch'
  FROM dispatch_instructions x
  WHERE NOT EXISTS (SELECT 1 FROM dispatches d WHERE d.di_id = x.id)
    AND CURRENT_DATE - x.di_date > ${diDays}::int

  UNION ALL
  -- 6. Contractual delivery date passed, BOM weight not fully dispatched.
  SELECT o.id, 'DELIVERY_LATE', 'high', 'Delivery overdue',
         'Delivery was due ' || to_char(o.delivery_due, 'DD-Mon-YYYY') || '; ' ||
           CASE WHEN coalesce(bw.wt, 0) = 0 THEN 'no BOM weight yet, ' || round(coalesce(dw.wt, 0) / 1000, 2) || ' MT dispatched.'
                ELSE round(coalesce(dw.wt, 0) / 1000, 2) || ' of ' || round(bw.wt / 1000, 2) || ' MT dispatched.' END,
         o.delivery_due, 'dispatch'
  FROM orders o
  LEFT JOIN LATERAL (SELECT sum(p.total_wt_kg) AS wt FROM bom_pieces p WHERE p.upload_id = ${LATEST_UPLOAD} AND NOT p.scope_removed AND NOT p.client_supply) bw ON TRUE
  LEFT JOIN LATERAL (SELECT sum(d.wt_kg) AS wt FROM dispatches d WHERE d.order_id = o.id) dw ON TRUE
  WHERE o.delivery_due < CURRENT_DATE AND (coalesce(bw.wt, 0) = 0 OR coalesce(dw.wt, 0) < bw.wt)

  UNION ALL
  -- 7. Invoice past its due date with money outstanding (retention excluded).
  SELECT iv.order_id, 'INVOICE_OVERDUE', CASE WHEN CURRENT_DATE - iv.due_date > 30 THEN 'high' ELSE 'medium' END,
         'Payment overdue',
         'Invoice ' || iv.invoice_no || ': Rs ' || to_char(iv.total_amount - ic.amt - ic.ret, 'FM99,99,99,99,990') ||
           ' outstanding, due ' || to_char(iv.due_date, 'DD-Mon-YYYY') || '.',
         iv.due_date, 'billing'
  FROM invoices iv
  LEFT JOIN LATERAL (SELECT coalesce(sum(c.amount), 0) AS amt, coalesce(sum(c.retention), 0) AS ret
                     FROM collections c WHERE c.invoice_id = iv.id) ic ON TRUE
  WHERE iv.due_date < CURRENT_DATE AND iv.total_amount - ic.amt - ic.ret > 0.5

  UNION ALL
  -- 8. PBG / LC / security expiring soon, or expired while still active.
  SELECT sc.order_id, 'SECURITY_EXPIRY', CASE WHEN sc.expiry_date < CURRENT_DATE THEN 'high' ELSE 'medium' END,
         CASE WHEN sc.expiry_date < CURRENT_DATE THEN sc.kind || ' expired' ELSE sc.kind || ' expiring' END,
         sc.kind || coalesce(' ' || sc.ref_no, '') || ' (Rs ' || to_char(sc.amount, 'FM99,99,99,99,990') || ') ' ||
           CASE WHEN sc.expiry_date < CURRENT_DATE THEN 'expired ' ELSE 'expires ' END || to_char(sc.expiry_date, 'DD-Mon-YYYY') || '.',
         sc.expiry_date, 'billing'
  FROM order_securities sc
  WHERE sc.status = 'ACTIVE' AND sc.expiry_date IS NOT NULL
    AND sc.expiry_date <= CURRENT_DATE + ${SECURITY_EXPIRY_ALERT_DAYS}::int

  UNION ALL
  -- 9. Short RM lot accepted (re-planned / debit note) without a debit note no, or still pending mapping.
  SELECT rr.order_id, 'RM_SHORT_OPEN', 'medium', 'Short RM lot not settled',
         count(*) || ' short lot(s) on GRN ' || string_agg(DISTINCT rr.receipt_no, ', ') || ' pending mapping or need the debit note no.',
         min(rr.receipt_date), 'receipt'
  FROM rm_receipts rr JOIN rm_receipt_lots rl ON rl.receipt_id = rr.id
  WHERE rl.length_status = 'SHORT'
    AND (rl.decision IN ('PENDING', 'ACCEPTED') OR (rl.decision IN ('DEBIT_NOTE', 'ACCEPTED_REPLANNED') AND coalesce(rl.debit_note_no, '') = ''))
  GROUP BY rr.order_id

  UNION ALL
  -- 10. Issued RM indent, nothing received since.
  SELECT ri.order_id, 'INDENT_NO_RECEIPT', 'medium', 'RM not received',
         'Indent ' || ri.indent_no || ' issued ' || to_char(ri.issued_at, 'DD-Mon-YYYY') || '; no RM received against it.',
         (ri.issued_at::date + ${INDENT_RECEIPT_ALERT_DAYS}::int), 'receipt'
  FROM rm_indents ri
  WHERE ri.status = 'ISSUED' AND ri.issued_at IS NOT NULL
    AND CURRENT_DATE - ri.issued_at::date > ${INDENT_RECEIPT_ALERT_DAYS}::int
    AND NOT EXISTS (SELECT 1 FROM rm_receipts rr WHERE rr.indent_id = ri.id
                    OR (rr.order_id = ri.order_id AND rr.receipt_date >= ri.issued_at::date))

  UNION ALL
  ${inspectionFlagsSql()}

  UNION ALL
  ${quoteCheckFlagsSql()}
  `;
}

/**
 * Quoted vs approved drawing (Puja 30-11, P2), from quote_drawing_checks (refreshed on the Control
 * Tower / order panel): scope (marks added / missing, section, length, qty) and price differences.
 * The price flag carries Rs, so roles without money.view do not see it.
 */
function quoteCheckFlagsSql(): Prisma.Sql {
  return sql`
  SELECT q.order_id, 'QUOTE_SCOPE_DIFF', 'high', 'Scope difference – quoted vs approved drawing',
         q.summary || coalesce('; weight ' || CASE WHEN q.delta_kg > 0 THEN '+' ELSE '' END || round(q.delta_kg)::text || ' kg', ''),
         q.computed_at::date, 'mapping'
  FROM quote_drawing_checks q WHERE q.scope_diff

  UNION ALL
  SELECT q.order_id, 'QUOTE_PRICE_DIFF', CASE WHEN q.price_impact_rs > 0 THEN 'high' ELSE 'medium' END, 'Price difference – quoted vs approved drawing',
         'Price impact Rs ' || CASE WHEN q.price_impact_rs > 0 THEN '+' ELSE '' END || round(q.price_impact_rs)::text || ' vs the quoted BOM (weight difference x quoted rate, section rate changes).',
         q.computed_at::date, 'mapping'
  FROM quote_drawing_checks q WHERE q.price_diff
  `;
}

/**
 * Inspection call flags (Puja 28-11-2026):
 *  11. Inspection call due: ready pieces (min of stage-accepted, galvanised IN and BOM qty per mark,
 *      less pieces offered in non-cancelled calls and less pieces cleared in the MC register without
 *      a call) not offered yet, or a draft / approved call whose readiness - lead days has come, or
 *      (02-12-2026 r3) no open call while the projected readiness (completion-forecast snapshot) - lead has come.
 *      Same rule as readyByMark in src/lib/inspection/core.ts.
 *  12. Call sent, awaiting date: SENT for 3+ days without a confirmed date (reminder at 3, high at 7).
 *  13. Inspection overdue: confirmed date later than readiness + 2 days, or the date passed with no result.
 */
function inspectionFlagsSql(): Prisma.Sql {
  return sql`
  SELECT o.id AS order_id, 'INSP_CALL_DUE' AS code,
         CASE WHEN (dc.n > 0 AND dc.ready < CURRENT_DATE) OR pj.ready - ld.lead < CURRENT_DATE THEN 'high' ELSE 'medium' END AS severity,
         'Inspection call due' AS title,
         concat_ws(' ',
           CASE WHEN ra.avail > 0 THEN ra.avail || ' ready piece(s) not offered in any inspection call.' END,
           CASE WHEN dc.n > 0 THEN dc.n || ' call(s) not sent; readiness ' || to_char(dc.ready, 'DD-Mon-YYYY') || ', lead ' || ld.lead || ' days.' END,
           CASE WHEN pj.ready IS NOT NULL THEN 'No call yet; projected readiness ' || to_char(pj.ready, 'DD-Mon-YYYY') || ' (forecast), lead ' || ld.lead || ' days.' END) AS detail,
         least(CASE WHEN dc.n > 0 THEN least(dc.ready - ld.lead, CURRENT_DATE) ELSE CURRENT_DATE END,
               coalesce(least(pj.ready - ld.lead, CURRENT_DATE), CURRENT_DATE)) AS since, 'inspection' AS tab
  FROM orders o
  CROSS JOIN LATERAL (SELECT coalesce(o.inspection_lead_days, (SELECT s.default_lead_days FROM inspection_settings s WHERE s.id = 1), 10)::int AS lead) ld
  LEFT JOIN LATERAL (
    SELECT greatest(coalesce(sum(greatest(least(coalesce(st.acc, 0), coalesce(gv.pcs, 0), m.bom_qty) - coalesce(cl.pcs, 0), 0)), 0)
             - (SELECT coalesce(sum(i.pieces_cleared), 0) FROM inspections i
                WHERE i.order_id = o.id AND NOT EXISTS (SELECT 1 FROM inspection_calls c WHERE c.inspection_id = i.id)), 0)::int AS avail
    FROM (SELECT upper(p.mark_no) AS mark, sum(coalesce(p.total_qty, 0)) AS bom_qty FROM bom_pieces p
          WHERE p.upload_id = ${LATEST_UPLOAD} AND coalesce(p.mark_no, '') <> '' AND NOT p.scope_removed AND NOT p.client_supply GROUP BY 1) m
    LEFT JOIN LATERAL (
      SELECT coalesce(max(ss.acc) FILTER (WHERE ss.fin), max(ss.acc)) AS acc
      FROM (SELECT s.stage ILIKE 'final%' AS fin, sum(s.pieces_accepted) AS acc FROM stage_inspections s
            WHERE s.order_id = o.id AND upper(s.mark_no) = m.mark GROUP BY s.stage) ss) st ON TRUE
    LEFT JOIN LATERAL (
      SELECT sum(l.pieces) AS pcs FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id
      WHERE c.order_id = o.id AND c.direction = 'IN' AND upper(l.mark_no) = m.mark) gv ON TRUE
    LEFT JOIN LATERAL (
      SELECT sum(coalesce(cl.accepted_qty, cl.insp_qty)) AS pcs FROM inspection_call_lines cl JOIN inspection_calls ic ON ic.id = cl.call_id
      WHERE ic.order_id = o.id AND ic.status <> 'CANCELLED' AND upper(cl.mark_no) = m.mark) cl ON TRUE
  ) ra ON TRUE
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS n, min(coalesce(ic.readiness_date, CURRENT_DATE)) AS ready FROM inspection_calls ic
    WHERE ic.order_id = o.id AND ic.status IN ('DRAFT', 'APPROVED')
      AND coalesce(ic.readiness_date, CURRENT_DATE) - ld.lead <= CURRENT_DATE
  ) dc ON TRUE
  -- Projected readiness (02-12-2026 r3, GAPS_m14 WP5): latest completion-forecast snapshot of the
  -- order, readiness - lead reached and no open call yet (completion_date_settings switch / staleness).
  CROSS JOIN LATERAL (SELECT coalesce((SELECT s.call_due_from_projection FROM completion_date_settings s WHERE s.id = 1), TRUE) AS proj_on,
                             coalesce((SELECT s.snapshot_stale_days FROM completion_date_settings s WHERE s.id = 1), 3) AS stale_days) cs
  LEFT JOIN LATERAL (
    SELECT min(h.ready_from) AS ready FROM order_forecast_history h
    WHERE cs.proj_on AND h.order_id = o.id AND h.ready_from IS NOT NULL
      AND h.snap_date = (SELECT max(h2.snap_date) FROM order_forecast_history h2 WHERE h2.order_id = o.id)
      AND h.snap_date >= CURRENT_DATE - cs.stale_days
      AND NOT EXISTS (SELECT 1 FROM inspection_calls c2 WHERE c2.order_id = o.id AND c2.status IN ('DRAFT', 'APPROVED', 'SENT', 'SCHEDULED'))
    HAVING min(h.ready_from) - ld.lead <= CURRENT_DATE
  ) pj ON TRUE
  WHERE o.cancel_status IS NULL AND (ra.avail > 0 OR dc.n > 0 OR pj.ready IS NOT NULL)

  UNION ALL
  SELECT ic.order_id, 'INSP_CALL_NO_DATE', CASE WHEN CURRENT_DATE - ic.sent_date >= 7 THEN 'high' ELSE 'medium' END,
         'Call sent – awaiting date',
         'Call ' || coalesce(ic.call_no, '#' || ic.id) || ' sent ' || to_char(ic.sent_date, 'DD-Mon-YYYY') || '; no inspection date confirmed. ' ||
           CASE WHEN CURRENT_DATE - ic.sent_date >= 7 THEN 'Second reminder due (7 days).' ELSE 'Reminder due (3 days).' END,
         (ic.sent_date + 3), 'inspection'
  FROM inspection_calls ic JOIN orders o ON o.id = ic.order_id
  WHERE o.cancel_status IS NULL AND ic.status = 'SENT' AND ic.sent_date IS NOT NULL AND CURRENT_DATE - ic.sent_date >= 3

  UNION ALL
  SELECT ic.order_id, 'INSP_OVERDUE', 'high', 'Inspection overdue',
         'Call ' || coalesce(ic.call_no, '#' || ic.id) || ': ' ||
           CASE WHEN ic.scheduled_date < CURRENT_DATE
                THEN 'inspection date ' || to_char(ic.scheduled_date, 'DD-Mon-YYYY') || ' passed with no result.'
                ELSE 'confirmed date ' || to_char(ic.scheduled_date, 'DD-Mon-YYYY') || ' is more than 2 days after readiness ' || to_char(ic.readiness_date, 'DD-Mon-YYYY') || '.' END,
         CASE WHEN ic.scheduled_date < CURRENT_DATE THEN ic.scheduled_date ELSE ic.readiness_date + 2 END, 'inspection'
  FROM inspection_calls ic JOIN orders o ON o.id = ic.order_id
  WHERE o.cancel_status IS NULL AND ic.status IN ('SCHEDULED', 'INSPECTED') AND ic.scheduled_date IS NOT NULL
    AND (ic.scheduled_date < CURRENT_DATE OR (ic.readiness_date IS NOT NULL AND ic.scheduled_date > ic.readiness_date + 2))

  UNION ALL
  -- Part list to validate (MD review 28-11): a draft primary indent stays Unvalidated until production
  -- (Satya) confirms every BOM line behind it. Shown to him in the Control Tower and the order summary.
  SELECT r.order_id, 'PARTS_TO_VALIDATE', 'medium', 'Part list to validate (production)',
         count(*)::int || ' BOM line(s) behind draft indent ' || r.indent_no || ' not yet validated by production.',
         r.created_at::date, 'mapping'
  FROM rm_indents r JOIN bom_pieces p ON p.upload_id = r.bom_upload_id AND NOT p.scope_removed AND NOT p.client_supply
  WHERE r.id = (SELECT max(x.id) FROM rm_indents x WHERE x.order_id = r.order_id AND x.status = 'DRAFT' AND x.kind = 'PRIMARY')
    AND NOT EXISTS (SELECT 1 FROM part_validations v WHERE v.bom_piece_id = p.id)
  GROUP BY r.order_id, r.indent_no, r.created_at
  `;
}

/** Flag count per order, joinable as `fc` (order_id, n, high). */
export function flagCountsSql(cfg: PlanSettingsValues): Prisma.Sql {
  return sql`(SELECT f.order_id, count(*)::int AS n, count(*) FILTER (WHERE f.severity = 'high')::int AS high
    FROM (${flagsSql(cfg)}) f JOIN orders co ON co.id = f.order_id AND co.cancel_status IS NULL GROUP BY f.order_id)`;
}

// One refresh at a time; repeated Control Tower loads within a minute reuse the last one.
let quoteRefresh: { at: number; p: Promise<unknown> } | null = null;
async function refreshQuoteChecksThrottled() {
  if (!quoteRefresh || Date.now() - quoteRefresh.at > 60_000) quoteRefresh = { at: Date.now(), p: refreshAllQuoteChecks().catch((e) => console.error('quote checks', e)) };
  await quoteRefresh.p;
}

const SEVERITY_RANK: Record<FlagSeverity, number> = { high: 0, medium: 1, low: 2 };

/** All flags (optionally for some orders), most severe and oldest first. */
export async function listFlags(orderIds?: number[]): Promise<OrderFlag[]> {
  const cfg = await getPlanSettings();
  // Quoted vs approved drawing checks are refreshed with the Control Tower list (all orders).
  if (!orderIds?.length) await refreshQuoteChecksThrottled();
  // A cancelled / superseded order raises no flag (nor the daily alert).
  const where = orderIds?.length ? sql`WHERE o.cancel_status IS NULL AND f.order_id IN (${Prisma.join(orderIds)})` : sql`WHERE o.cancel_status IS NULL`;
  const rows = await prisma.$queryRaw<
    { orderId: number; poNumber: string; client: string | null; code: string; severity: FlagSeverity; title: string; detail: string; since: Date | null; tab: string; days: number | null }[]
  >(sql`SELECT f.order_id AS "orderId", o.po_number AS "poNumber", ${CLIENT_LABEL_SQL} AS client,
      f.code, f.severity, f.title, f.detail, f.since, f.tab, (CURRENT_DATE - f.since)::int AS days
    FROM (${flagsSql(cfg)}) f JOIN orders o ON o.id = f.order_id JOIN "docket-party-name" d ON d.id = o.docket_id
    ${where}`);
  return rows
    .map((r) => ({ ...r, since: r.since ? r.since.toISOString().slice(0, 10) : null, days: r.days === null ? null : Math.max(0, r.days) }))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (a.since ?? '').localeCompare(b.since ?? '') || a.poNumber.localeCompare(b.poNumber));
}

/**
 * C2 (Puja 28-11): zinc and steel RM rates in force today that are older than 7 days - one red flag
 * for zinc and one for the steel rates (each rate named), shown on the Control Tower.
 */
/** Latest steel rate enquiry per family ("enquiry sent 06-12") – empty until the enquiry table exists. */
async function rmEnquiryStatus(): Promise<Map<string, string>> {
  const rows = await prisma.$queryRaw<{ family: string; status: string; sent_at: Date | null; created_at: Date }[]>`
    SELECT DISTINCT ON (f) f AS family, e.status, e.sent_at, e.created_at
    FROM rm_rate_enquiries e, unnest(e.families) AS f ORDER BY f, e.id DESC`.catch(() => []);
  const dm = (d: Date) => d.toISOString().slice(5, 10).split('-').reverse().join('-');
  return new Map(rows.map((r) => [r.family, r.status === 'SENT' && r.sent_at ? `enquiry sent ${dm(r.sent_at)}` : r.status === 'DRAFT' ? `enquiry drafted ${dm(r.created_at)} (not sent)` : `enquiry ${r.status.toLowerCase()}`]));
}

export async function masterFlags(today = new Date().toISOString().slice(0, 10)): Promise<MasterFlag[]> {
  const [rates, zincAge] = await Promise.all([allRates(), zincMaxAgeDays()]);
  // Item 26: zinc = actual UIC purchase rate (UIC RM RATE sheet via n8n); age limit from plan settings (15 days).
  const stale = staleCurrentRates(rates, today, zincAge);
  const out: MasterFlag[] = [];
  const zinc = stale.filter((r) => r.kind === 'ZINC_RATE');
  if (zinc.length)
    out.push({
      code: 'ZINC_RATE_STALE',
      severity: 'high',
      title: zincStaleText(zincAge),
      detail: zinc.map((r) => `Rs ${r.value}/kg dated ${r.effectiveFrom} (${r.days} days old) – latest ZINC row of the UIC RM RATE sheet (Samrat) not received; check the n8n zinc-rate workflow`).join('; '),
      href: '/admin/costing',
    });
  // Steel rate logic (Puja 06-12-2026): per family, firm rate older than RM_FIRM_MAX_DAYS (30), with what is used
  // instead (provisional by index, else the old rate) and the enquiry status.
  const { staleSteelFamilies, RM_FIRM_MAX_DAYS_DEFAULT } = await import('@/lib/costing/rmRate');
  const { rmPlanSettings } = await import('@/modules/costing/server/rmSettings');
  const { pickRate } = await import('@/lib/costing/calc');
  const maxDays = pickRate(rates, 'RM_FIRM_MAX_DAYS', null, today)?.value ?? RM_FIRM_MAX_DAYS_DEFAULT;
  const steel = staleSteelFamilies(rates, today, { regulars: (await rmPlanSettings()).regulars, maxDays });
  const enq = await rmEnquiryStatus();
  for (const s of steel)
    out.push({
      code: 'RM_RATE_STALE',
      severity: s.base.basis === 'PROVISIONAL' ? 'medium' : 'high',
      title: `Steel rate for ${s.family} is ${s.base.ageDays} days old – ${enq.get(s.family) ?? 'no enquiry yet'}, ${s.base.basis === 'PROVISIONAL' ? `provisional ${s.base.value.toFixed(2)} in use` : `old rate ${s.base.value.toFixed(2)} in use`}`,
      detail: `${s.base.label}; firm rate ${s.base.row.value} (${s.base.row.rateType ?? '–'} ${s.base.row.effectiveFrom}) – limit ${maxDays} days (Costing Master RM_FIRM_MAX_DAYS)`,
      href: `/admin/costing?rm=${s.family}#raw-material`,
    });
  // Steel enquiry sent, no offer from a regular supplier within RM_REPLY_WAIT_DAYS – Fix: resend / enter by hand.
  const overdue = await (await import('@/modules/costing/server/rmEnquiry')).overdueSteelReplies().catch(() => ({ rows: [], waitDays: 0 }));
  for (const r of overdue.rows)
    out.push({
      code: `RM_NO_OFFER_${r.mailId}`,
      severity: 'medium',
      title: `No steel offer from ${r.supplier} for ${r.days} days`,
      detail: `Rate enquiry CB-RATE-${r.enquiryId} sent ${r.sentOn.split('-').reverse().join('-')}; reply expected within ${overdue.waitDays} days (Costing Master RM_REPLY_WAIT_DAYS). Fix: send again or enter the offer by hand.`,
      href: `/fix?list=rmreply&k=${encodeURIComponent(`${r.mailId}:${r.sentOn}`)}&back=${encodeURIComponent('/purchase/home#steel-rate')}`,
      action: 'Fix',
    });
  void STALE_RATE_DAYS;
  // 30-11: freight rates older than their update frequency (30 days when none is set).
  const freight = staleFreightRates(rates, today);
  if (freight.length)
    out.push({
      code: 'FREIGHT_RATE_STALE',
      severity: 'high',
      title: `${freight.length} freight rate(s) older than their update frequency`,
      detail: `${freight
        .slice(0, 8)
        .map((r) => `${r.kind === 'FREIGHT_LANE' ? 'lane' : r.kind === 'FREIGHT_MT' ? 'Rs/MT' : 'trip'} ${r.subject} (${r.effectiveFrom}, ${r.days} d > ${r.freq})`)
        .join('; ')}${freight.length > 8 ? ' …' : ''} – rebuild the freight lanes from the freight history`,
      href: '/admin/costing',
    });
  return out;
}
