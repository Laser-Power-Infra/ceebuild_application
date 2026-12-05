// Legacy history screens (Puja 30-11 steps 8–13 and 15): one read-only table per history table / new-logic
// view, shown as tabs on Administration → Legacy data. `expr` is the fixed SQL expression of each column
// (code constants, never user input); the server builds the TableSpec from it (server/history.ts).

import type { ColumnKind } from '@/components/data-table/types';

export interface HistCol {
  key: string;
  label: string;
  kind: ColumnKind;
  expr: string;
  /** Sort / range value when different from the display text (dates, numbers). */
  raw?: string;
  filter?: boolean;
  width?: number;
}

export interface HistView {
  key: string;
  label: string;
  note: string;
  from: string;
  /** Extra predicate when the view is shown for one app order (order page): $order is the orders.id. */
  orderScope?: string;
  order: string;
  cols: HistCol[];
}

const d = (key: string, label: string, e: string, width = 100): HistCol => ({ key, label, kind: 'date', expr: `to_char(${e}, 'YYYY-MM-DD')`, raw: e, width });
const n = (key: string, label: string, e: string, width = 90): HistCol => ({ key, label, kind: 'number', expr: `(${e})::text`, raw: e, width });
const t = (key: string, label: string, e: string, width = 140, filter = false): HistCol => ({ key, label, kind: 'text', expr: e, width, filter });

export const HIST_VIEWS: HistView[] = [
  {
    key: 'orders',
    label: 'Past orders',
    note: 'Step 8 – one record per PO ref in the legacy sheets (S4, S1, derived 21 / 30; cells with several POs split). A PO already in the app is LINKED to it (never a second order). Laser POs show (State – project).',
    from: 'lg_v_order_summary o',
    orderScope: 'o.order_id = $order',
    order: 'o.label',
    cols: [
      t('label', 'Order (PO)', 'o.label', 260),
      t('client', 'Client', 'o.client', 200, true),
      t('state', 'State', 'o.state', 110, true),
      t('linkStatus', 'Link', 'o.link_status', 140, true),
      t('appOrder', 'App order', `(CASE WHEN o.order_id IS NULL THEN '' ELSE '#' || o.order_id END)`, 80),
      t('sources', 'Sources', `array_to_string(o.sources, ', ')`, 150, true),
      t('planningNos', 'Planning nos', `array_to_string(o.planning_nos, ', ')`, 200),
      n('planningLines', 'Plan lines', 'o.planning_lines', 80),
      n('plannedMt', 'Planned MT (std)', 'o.planned_mt_std', 100),
      n('dispatchLines', 'Dispatch lines', 'o.dispatch_lines', 90),
      n('dispatchMt', 'Dispatched MT', 'o.dispatch_mt', 100),
      d('firstDispatch', 'First dispatch', 'o.first_dispatch'),
      d('lastDispatch', 'Last dispatch', 'o.last_dispatch'),
      n('mcCount', 'MC', 'o.mc_count', 60),
      t('flags', 'Flags', `array_to_string(o.flags, ', ')`, 220, true),
    ],
  },
  {
    key: 'dispatch',
    label: 'Dispatch history',
    note: 'Step 13 – S1 SALE lines (= derived tab 6). Matched to the order by the PO on the line; a line without PO is "PO to be updated" (the planning line PO is only a suggestion) until its PO is confirmed on Legacy Dispatch – Confirm PO (status PO_CONFIRMED, the legacy row is never changed). PI value and freight wait for S6 / S7.',
    from: 'lg_v_dispatch x LEFT JOIN lg_order o ON o.id = x.eff_lg_order_id LEFT JOIN party_master pm ON pm.id = x.customer_party_id LEFT JOIN item_master i ON i.id = x.item_id',
    orderScope: 'x.eff_order_id = $order',
    order: 'x.dispatch_date DESC, x.challan_no, x.lg_row_id',
    cols: [
      d('date', 'Date', 'x.dispatch_date'),
      t('challan', 'Challan', 'x.challan_no', 120),
      t('customer', 'Customer', 'coalesce(pm.name, x.customer_raw)', 190, true),
      t('po', 'PO on line (legacy)', 'x.po_raw', 170),
      t('status', 'Status', 'x.eff_status', 160, true),
      t('confirmedPo', 'Confirmed PO', 'x.confirmed_po', 160),
      t('order', 'Order', 'o.label', 240),
      t('suggestedPo', 'Planning PO (suggestion)', 'x.suggested_po', 170),
      t('planningKey', 'Planning line', 'x.planning_key', 130),
      t('mark', 'Mark', 'i.mark_no', 100),
      t('itemCode', 'Item', 'i.item_code', 90),
      t('store', 'Store', 'x.store', 110, true),
      t('consignee', 'Consignee', 'x.consignee', 110, true),
      n('pcs', 'Pcs', 'x.pcs', 80),
      n('kg', 'Kg (legacy)', 'x.kg_legacy', 90),
      n('kgStd', 'Kg (std)', 'x.kg_std', 90),
      t('pi', 'PI', 'x.pi_status', 100),
      t('freight', 'Freight', 'x.freight_status', 100),
    ],
  },
  {
    key: 'stage',
    label: 'Order status by stage',
    note: 'Step 15 – per planning line: requirement, production done (S4) and movement stages recomputed from S1 (pcs).',
    from: 'lg_v_order_stage x',
    orderScope: 'x.order_id = $order',
    order: 'x.planning_key',
    cols: [
      t('planningKey', 'Planning line', 'x.planning_key', 130),
      t('order', 'Order', 'x.order_label', 240, true),
      t('mark', 'Mark', 'x.mark_no', 100),
      t('finish', 'Finish', 'x.finish', 100, true),
      n('req', 'Req pcs', 'x.req_pcs', 80),
      n('reqKg', 'Req kg (std)', 'x.req_kg_std', 90),
      n('cut', 'Cut', 'x.cut_pcs', 70),
      n('packed', 'Packed', 'x.packed_pcs', 70),
      n('anlOut', 'Annealing out (ANIL)', 'x.anl_out_pcs', 70),
      n('anlIn', 'Annealing in (ANIL)', 'x.anl_in_pcs', 70),
      n('galOut', 'GAL out', 'x.gal_out_pcs', 70),
      n('galIn', 'GAL in', 'x.gal_in_pcs', 70),
      n('seg', 'Segregated', 'x.seg_pcs', 80),
      n('sale', 'Dispatched', 'x.sale_pcs', 80),
      n('bal', 'Bal to dispatch', 'x.bal_to_dispatch_pcs', 90),
      t('stage', 'Stage', 'x.stage', 140, true),
    ],
  },
  {
    key: 'jwBalance',
    label: 'Job worker balances',
    note: 'Step 15 – per process and party from the S1 movements (out − in), legacy kg and kg recomputed from standard weights (app logic; replaces derived tabs 7-17 / 15-16). The opening-balance columns are empty while the derived workbook is EXCLUDED.',
    from: 'lg_v_jw_balance x',
    order: 'x.process, x.party',
    cols: [
      t('process', 'Process', 'x.process', 130, true),
      t('party', 'Party', 'x.party', 220, true),
      n('outPcs', 'Out pcs', 'x.out_pcs'),
      n('inPcs', 'In pcs', 'x.in_pcs'),
      n('balPcs', 'Balance pcs', 'x.balance_pcs'),
      n('balKg', 'Balance kg (legacy)', 'x.balance_kg', 110),
      n('balKgStd', 'Balance kg (std)', 'x.balance_kg_std', 110),
      d('lastMove', 'Last movement', 'x.last_move'),
      n('moves', 'Movements', 'x.movements', 80),
      n('obPcs', 'Opening pcs (20-11, prov.)', 'x.ob_pcs', 120),
      n('obKg', 'Opening kg (20-11, prov.)', 'x.ob_kg', 120),
      n('obLines', 'Opening lines', 'x.ob_lines', 90),
    ],
  },
  {
    key: 'jwOpening',
    label: 'Job-work opening balance',
    note: 'Derived tab 17, mark-wise as on 20-11-2026. Puja 01-12-2026: the derived workbook is EXCLUDED (a calculation, not source data), so these lines are no longer shown or counted – the job worker balance is computed from the S1 movements (tab "Job worker balances").',
    from: '(SELECT b.* FROM lg_jw_opening_balance b WHERE lg_row_active(b.lg_row_id)) x LEFT JOIN party_master pm ON pm.id = x.party_id LEFT JOIN lg_order o ON o.id = x.lg_order_id LEFT JOIN item_master i ON i.id = x.item_id',
    orderScope: 'o.order_id = $order',
    order: 'x.process, pm.name, x.planning_no, x.mark_no',
    cols: [
      t('process', 'Process', 'x.process', 90, true),
      t('party', 'Party', 'coalesce(pm.name, x.party_raw)', 200, true),
      t('planningNo', 'Planning no', 'x.planning_no', 110, true),
      t('order', 'Order', 'coalesce(o.label, x.po_raw)', 220),
      t('mark', 'Mark', 'x.mark_no', 100),
      t('itemCode', 'Item', 'i.item_code', 90),
      t('section', 'Section', 'x.section', 90),
      n('length', 'Length mm', 'x.length_mm', 80),
      n('pcs', 'Balance pcs', 'x.balance_pcs'),
      n('kg', 'Balance kg', 'x.balance_kg'),
      t('status', 'Status', 'x.status', 120, true),
      t('remarks', 'Remarks', 'x.remarks', 220),
      t('confirmedBy', 'Confirmed', `(x.confirmed_by || ' ' || to_char(x.confirmed_at AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY'))`, 150),
    ],
  },
  {
    key: 'planningStatus',
    label: 'Planning-wise status kg',
    note: 'App logic (replaces derived tab 30): per planning no from the planning lines (repeated lines counted once) and the S1 movements – required, dispatched, at galvaniser / ANIL now and balance, kg pro-rata on standard weight.',
    from: 'lg_v_planning_status x',
    order: 'x.planning_no',
    cols: [
      t('planningNo', 'Planning no', 'x.planning_no', 110, true),
      t('order', 'Order', 'x.order_label', 220, true),
      n('lines', 'Lines', 'x.lines', 70),
      n('reqKg', 'Required kg (std)', 'x.req_kg_std', 110),
      n('dispKg', 'Dispatched kg', 'x.dispatched_kg_std', 110),
      n('galKg', 'At galvaniser kg', 'x.at_galvaniser_kg_std', 110),
      n('anlKg', 'At ANIL kg', 'x.at_anil_kg_std', 100),
      n('balKg', 'Balance kg', 'x.balance_kg_std', 110),
      n('done', 'Lines dispatched', 'x.lines_dispatched', 100),
      n('notStarted', 'Lines not started', 'x.lines_not_started', 100),
    ],
  },
  {
    key: 'dayMovement',
    label: 'Day-wise movement kg',
    note: 'App logic (replaces derived tab 9): S1 movements per day and movement type, legacy kg and kg on standard weight.',
    from: 'lg_v_day_movement x',
    order: 'x.move_date DESC, x.move_type',
    cols: [
      d('date', 'Date', 'x.move_date'),
      t('type', 'Movement', 'x.move_type', 140, true),
      n('moves', 'Entries', 'x.movements', 70),
      n('pcs', 'Pcs', 'x.pcs'),
      n('kg', 'Kg (legacy)', 'x.kg_legacy', 100),
      n('kgStd', 'Kg (std)', 'x.kg_std', 100),
    ],
  },
  {
    key: 'jobCards',
    label: 'Job cards',
    note: 'Step 10 – S4 job columns per planning line (party, allocated / target / return date, job card PDF). Status as of the S4 snapshot. Job orders (job PO, rate) wait for S5.',
    from: 'lg_job_card x LEFT JOIN party_master pm ON pm.id = x.party_id LEFT JOIN lg_planning_line pl ON pl.lg_row_id = x.planning_lg_row_id LEFT JOIN lg_order o ON o.id = pl.lg_order_id',
    orderScope: 'o.order_id = $order',
    order: 'x.issue_date DESC NULLS LAST, x.planning_key',
    cols: [
      t('planningKey', 'Planning line', 'x.planning_key', 130),
      t('order', 'Order', 'o.label', 220, true),
      t('party', 'Job worker', 'coalesce(pm.name, x.party_raw)', 150, true),
      d('issue', 'Allocated', 'x.issue_date'),
      d('target', 'Target', 'x.target_date'),
      d('returned', 'Returned', 'x.return_date'),
      t('status', 'Status', 'x.status', 150, true),
      n('turnaround', 'Turnaround days', 'x.turnaround_days', 100),
      n('late', 'Late days', 'x.late_days', 80),
      t('cardLink', 'Job card PDF', 'x.card_link', 120),
    ],
  },
  {
    key: 'turnaround',
    label: 'Job turnaround',
    note: 'Step 15 – per job worker from the S4 job cards (S5 job return schedule added when loaded).',
    from: 'lg_v_job_turnaround x',
    order: 'x.cards DESC',
    cols: [
      t('party', 'Job worker', 'x.party', 200),
      n('cards', 'Cards', 'x.cards', 70),
      n('returned', 'Returned', 'x.returned', 80),
      n('late', 'Returned late', 'x.returned_late', 90),
      n('open', 'Open', 'x.open', 70),
      n('openPast', 'Open past target', 'x.open_past_target', 100),
      n('avg', 'Avg turnaround days', 'x.avg_turnaround_days', 120),
      n('max', 'Max days', 'x.max_turnaround_days', 80),
      n('avgLate', 'Avg late days', 'x.avg_late_days', 90),
      d('first', 'First issue', 'x.first_issue'),
      d('last', 'Last issue', 'x.last_issue'),
    ],
  },
  {
    key: 'rm',
    label: 'RM received vs ordered',
    note: 'Step 9 / 15 – per CIND indent (and stock category) from S4 RM ORDER QTY / RM RECEIVED QTY. Supplier, PO, rate, receipt date and debit come with S5 / S7 / S10 (pending source).',
    from: 'lg_v_rm_vs_ordered x',
    order: 'x.indent',
    cols: [
      t('indent', 'Indent / category', 'x.indent', 150),
      t('category', 'Category', 'x.stock_category', 110, true),
      t('indentStatus', 'Indent source', 'x.indent_status', 110, true),
      n('lines', 'Lines', 'x.lines', 70),
      n('orderKg', 'Ordered kg', 'x.order_kg', 100),
      n('receivedKg', 'Received kg', 'x.received_kg', 100),
      n('diffKg', 'Diff kg', 'x.diff_kg', 90),
      n('diffPct', 'Diff %', 'x.diff_pct', 80),
    ],
  },
  {
    key: 'movements',
    label: 'Movements',
    note: 'Step 11 – every S1 movement linked to its planning line, item, party, order and challan (history only; legacy kg and kg = pcs × standard weight).',
    from: 'lg_movement_link x LEFT JOIN party_master pm ON pm.id = x.party_id LEFT JOIN item_master i ON i.id = x.item_id LEFT JOIN lg_order o ON o.id = x.lg_order_id',
    orderScope: 'o.order_id = $order',
    order: 'x.move_date DESC NULLS LAST, x.lg_row_id DESC',
    cols: [
      d('date', 'Date', 'x.move_date'),
      t('challan', 'Challan', 'x.challan_no', 120),
      t('type', 'Movement', 'x.move_type', 110, true),
      t('party', 'Party', `coalesce(pm.name, nullif(x.party_raw, '0'))`, 200, true),
      t('planningKey', 'Planning line', 'x.planning_key', 130),
      t('itemCode', 'Item', 'i.item_code', 90),
      t('mark', 'Mark', 'i.mark_no', 100),
      t('order', 'Order', 'o.label', 220),
      n('pcs', 'Pcs', 'x.pcs', 80),
      n('kg', 'Kg (legacy)', 'x.kg_legacy', 90),
      n('kgStd', 'Kg (std)', 'x.kg_std', 90),
      t('legacyId', 'S1 ID', 'x.legacy_id', 80),
    ],
  },
  {
    key: 'std',
    label: 'Std weights',
    note: 'Step 15 – standard unit weight (section kg/m × length, never typed) vs the legacy recorded weight per item.',
    from: 'lg_v_std_weights x',
    order: 'x.item_code',
    cols: [
      t('itemCode', 'Item', 'x.item_code', 90),
      t('mark', 'Mark', 'x.mark_no', 110),
      t('rmType', 'RM type', 'x.rm_type', 90, true),
      t('section', 'Section', 'x.section_label', 120, true),
      n('length', 'Length mm', 'x.length_mm', 80),
      n('kgm', 'Std kg/m', 'x.std_kg_per_m', 80),
      n('std', 'Std unit wt', 'x.std_unit_wt_kg', 90),
      n('legacy', 'Legacy unit wt', 'x.legacy_unit_wt_kg', 100),
      n('diffPct', 'Diff %', 'x.diff_pct', 80),
      t('status', 'Status', 'x.status', 110, true),
    ],
  },
];

export const histView = (key: string) => HIST_VIEWS.find((v) => v.key === key);
export const JW_OPENING_STATUSES = ['PROVISIONAL', 'CONFIRMED', 'DIFFERS'] as const;
