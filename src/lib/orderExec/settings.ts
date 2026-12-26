/** exec_settings (key / value master) readers and the order "Pending" list. Pure module. */

export type SettingsMap = Record<string, string>;

/** Defaults used only when the migration has not run yet (same values as the seed). */
export const EXEC_DEFAULTS: SettingsMap = {
  STOCK_REASSIGN_MAX_SCRAP_PCT: '2', // rule 286 (Puja 21-12-2026): daily stock auto-assign / reassign only at or below this scrap %
  DELAYED_DAYS: '15',
  LD_DEFAULT_RATE_PCT_WEEK: '0.5',
  LD_DEFAULT_MAX_PCT: '10',
  DISPATCH_DUES_HOLD_DAYS: '60',
  REMINDER_DAYS: '0,7,15,30',
  ESCALATE_PUJA_DAYS: '30',
  ESCALATE_MGMT_DAYS: '60',
  RATING_A_MAX_DAYS: '45',
  RATING_B_MAX_DAYS: '75',
  CREDIT_LIMIT_PROPOSAL_MONTHS: '2',
  CREDIT_BACKUP_APPROVER: 'Deepakji',
  OWN_VEHICLE_MAX_TRIPS: '2',
  QUOTE_TOLERANCE_PCT: '5',
  TRACKING_MAIL_AUTO_SEND: 'false',
  // Dispatch intimation to the client (Puja 20-12-2026, src/modules/dispatch/server/intimationQueue.ts).
  DISPATCH_INTIMATION_AUTO_SEND: 'false',
  DISPATCH_INTIMATION_FROM: '2026-12-20',
  DISPATCH_INTIMATION_TO: '',
  DRIVE_FOLDERS_ENABLED: 'false',
  AD_DRIVE_UPLOAD_ENABLED: 'false',
  AD_LINK_MAIL_AUTO_SEND: 'false',
  PLAN_WEEKS: '8',
  // Machine plan – next 5 days (Puja 06-12-2026, src/lib/planning/machineDays.ts).
  MACHINE_PLAN_DAYS: '5',
  PLAN_STAGE_LAG_DAYS: '1',
  // Approved sheets in PO documents (Puja 07-12-2026): AI title-block readings per run. Rule 242 (Puja 11-12-2026, no
  // switch): a cap, never off – 0 or less is read as 1.
  APPROVED_DWG_AI_MAX: '20',
  // Drawing follow-ups to clients (Puja 10-12-2026, src/lib/drawingmap/drawingFollowup.ts): OFF = DRAFT / "would send";
  // reminders every day at the send time (IST) until the drawings are received / confirmed.
  DRAWING_FOLLOWUP_AUTO_SEND: 'false',
  DRAWING_FOLLOWUP_SEND_TIME: '10:00',
  // 6 am cutting review (backlog 3.7, Puja 08-12-2026): max pieces per bar (0 = no limit), machine setting step the
  // drawing tolerance is rounded down to, company holidays (YYYY-MM-DD list, skipped like Sundays) and the WhatsApp
  // sending number that is never a recipient ("never message yourself").
  CUTTING_REVIEW_MAX_PCS_PER_BAR: '0',
  CUTTING_REVIEW_STEP_MM: '1',
  CUTTING_REVIEW_HOLIDAYS: '',
  CUTTING_REVIEW_WA_FROM: '9674755238',
  CUTTING_REVIEW_TOL_AUTO: 'true',
  CUTTING_REVIEW_REMNANT_AUTO: 'true',
  TOL_CAPTURE_MAX_READS: '40',
  WA_ROUTE_OFFCUT_CUT: 'Pandeyji:6394349347',
  // Rolling, delivery & unloading plan (Puja 08-12-2026): default transit when the supplier has none, dispatch after rolling, red after.
  ROLL_TRANSIT_DAYS: '2',
  ROLL_DISPATCH_DAYS: '1',
  ROLL_DELAY_RED_DAYS: '3',
  CAP_KG_DAY_CUTTING: '5000',
  CAP_KG_DAY_PUNCHING: '3000',
  CAP_KG_DAY_NOTCHING: '2000',
  CAP_KG_DAY_BENDING: '1500',
  CAP_KG_DAY_WELDING: '1000',
  OVERTIME_HOURS_DAY: '2',
  OVERTIME_COST_HOUR: '250',
  SHIFT_HOURS: '8',
  EXTRA_SHIFT_COST: '3500',
  OUTSOURCE_COST_KG: '4',
  PO_APPROVER: 'Puja',
  VENDOR_LATE_DAYS: '3',
  // RM receipt (Puja 06-12-2026): supplier length step – ordered length rounded up before the + tolerance check.
  RM_SUPPLY_STEP_MM: '100',
  // Puja 06-12-2026 ("for the time being"): no QAP for these orders – standard MQP annexed (src/lib/qa/qapScope.ts).
  QAP_NOT_REQUIRED_FOR: 'STATE:Bihar; STATE:Assam; PARTY:KESCO; PARTY:Kanpur Electricity',
  // User 15-12-2026 ("abhi ke liye ye block hata do"): hold point 4.1 does not block galvanising OUT while false
  // (src/modules/qa/server/galv41Hold.ts); true = OUT only after the 4.1 release again.
  GALV_41_HOLD: 'false',
  // Rule 311 (Puja 25-12-2026): orders whose production started on or after this day take old material at scrap value.
  OLD_MATERIAL_SCRAP_FROM: '2026-11-20',
  // Stock earmark (rule 235, Puja 11-12-2026, src/lib/stores/earmark.ts): "<TAG>: <PO>, …; <TAG>: …". Stock flagged
  // "<TAG> – DO NOT USE FOR OTHER ORDERS", noted for a tag / listed PO or reserved to such an order is offered only to the
  // listed POs + orders naming the tag (utility / project / end client / scheme / client / PO no.).
  STOCK_EARMARK: 'UPCL: NC26Y-00008, NC26Y-00016, O226Y-00051, AKS/RNC/UPCL/Uttarakhand/PO/14(A)',
  // Mail -> order -> BOM / drawing sync (rule 232, Puja 11-12-2026, src/lib/orders/mailSync.ts).
  ORDER_MAILS_PER_RUN: '10',
  MAIL_JOB_STALE_HOURS: '2',
  MAIL_MATCH_AUTO_SCORE: '60',
  MAIL_MATCH_MARGIN: '25',
  MAIL_MATCH_MIN_SCORE: '20',
  MAIL_MATCH_DAYS: '3',
  // AI kind readings of mail files the rules cannot decide, per run (rule 242: a cap, never off – at least 1).
  ORDER_MAIL_FILE_AI_MAX: '5',
  // Drawings / approved drawings / GTP / BOM read on arrival (rule 242): new AI readings per run of the catch-up job
  // 'drawing-read-catchup' (files not read yet, AI was down); cached readings are free. At least 1 (never off).
  DRAWING_READ_CATCHUP_MAX: '10',
  // Puja 23-12-2026: new two-reader checks per hourly run (enquiry items, held offers, client drawing files – a third each).
  AI_DOUBLE_CHECK_MAX: '18',
  BOM_REV_LENGTH_TOL_MM: '2',
  // WP11 logistics extras (r3)
  DETENTION_FREE_HOURS: '24',
  DETENTION_RATE_PER_DAY: '0',
  LONG_HAUL_MIN_DAYS: '2',
  DELAY_ALERT_DAYS: '1',
  TRANSPORTER_BILL_TOL_PCT: '1',
  TRANSPORTER_BILL_TOL_RS: '100',
  // Puja 20-12-2026: biometric first in / last out vs the manual register – minutes allowed before a mismatch flag.
  BIOMETRIC_TOL_MIN: '15',
  // Puja 20-12-2026: WhatsApp outbox items go one by one, tagged, to the person's group (names as on WhatsApp).
  WA_GROUP_FACTORY: 'CEEBUILD FACTORY',
  WA_GROUP_OFFICE: 'CEEBUILD ORDERS',
  WA_PERSONAL_KINDS: 'VENDOR_NOTICE,SYNC_FAILED,AI_GUARD,SCHEDULED_JOB,OFFCUT_CUT',
  WA_BOSS_NUMBERS: '',
  // Puja 23-12-2026: from the app's (AI Team) number only in the set slot, Mon–Sat 9 am – 7 pm (was any time since
  // 20-12-2026); messages from her own number are not bound by it. Reminder of open items every N hours.
  WA_STAFF_HOURS_ONLY: 'true',
  WA_REMIND_HOURS: '24',
  // 24-12-2026 (double messages): no outbox reminder for these kinds – they remind by their own rule (pending inputs,
  // vendor notices, approval escalation) or are information nothing closes (n8n digest, stock auto-assign, machine
  // issue, RM receipt note to the vendor, a client document sent to a group by an Admin – else it goes again daily, file included).
  WA_NO_REMIND_KINDS: 'SCHEDULED_JOB,SYNC_FAILED,AI_GUARD,N8N,PENDING_INPUT,VENDOR_NOTICE,RM_RECEIPT_NOTE,APPROVAL_LINK,APPROVAL_ESCALATION,STOCK_AUTO_ASSIGN,MACHINE_ISSUE,CLIENT_DOCUMENT',
  // Puja 21-12-2026: she validates part drawings herself – no WhatsApp for them unless switched on.
  WA_PART_DRAWING_ON: 'false',
  // Puja 22-12-2026: factory-group entry questions and part drawing / factory approval messages paused (kinds, comma list; empty = none).
  // Puja 22-12-2026: client query reminders – no reminder to these clients (words in follow-up title / group).
  // 25-12-2026: one rule for all parties – a reminder goes wherever an approval is pending (the LCC hold is removed).
  CLIENT_REMIND_SKIP: '',
  // Puja 25-12-2026: the RM indent is issued only after the client's drawing approval (draft allowed before).
  INDENT_AFTER_DRAWING_APPROVAL: 'true',
  WA_PAUSED_KINDS: 'HOURLY,PART_DRAWING,FACTORY_APPROVAL',
  // Puja 24-12-2026: mails whose subject / sender / text has one of these words are always taken as enquiries (classifier
  // override only – Puja 25-12-2026: priority is never by party name, see ENQUIRY_PRIORITY_ORDER).
  ENQUIRY_FORCE_MATCH: 'universal mep,universal m.e.p,universalmep',
  // Puja 25-12-2026: enquiry order by kind – direct tender (identified automatically) first, then purchase, then tender
  // through contractors, then the rest (oldest first within a kind).
  ENQUIRY_PRIORITY_ORDER: 'DIRECT_TENDER,PURCHASE,TENDER,OTHER',
  // Puja 25-12-2026 material receipt rule (src/modules/rm/server/receiptChecks.ts): bill not booked in Tally within these
  // days -> notice to the Accounts WhatsApp group (once a day until booked); vendor debit note only after the supplier
  // notice and this wait (or the supplier's reply); TC vs our own check tolerance (% difference); switches ON / OFF.
  RECEIPT_TALLY_NOTICE_DAYS: '2',
  RECEIPT_TALLY_NOTICE_AUTO_SEND: 'ON',
  RECEIPT_KANTA_REMINDER_AUTO_SEND: 'ON',
  VENDOR_DEBIT_WAIT_DAYS: '3',
  TC_INTERNAL_TOL_PCT: '10',
  // Puja 25-12-2026: offer follow-up (src/modules/offer/server/followups.ts) – offers sent on/after OFFER_FU_FROM only;
  // texts editable ({placeholders}); party mails / WhatsApp only while OFFER_AUTO_SEND is on.
  OFFER_FU_ON: 'true',
  OFFER_FU_FROM: '2026-12-25',
  OFFER_FU_BUYER_WA: '{salutation}\nGreetings from Ceebuild Company. Our offer against {ref} has been sent to your email {to} from {from}.\nFor any query, please contact Arpan Pal: {arpan}.\nRegards, Ceebuild Company',
  OFFER_FU_MAIL1: '{salutation}\n\nHave you received our offer {docket} against {ref}, sent on {date}?\nKindly suggest if any modification or change in the enquiry is required.\n\nFor any query, please contact Arpan Pal: {arpan}.\n\nRegards,\nCeebuild Company',
  OFFER_FU_MAIL2: '{salutation}\n\nFurther to our offer {docket} against {ref}, kindly let us know:\n1. By when you plan to finalise the order\n2. The delivery schedule you require\n3. Your standard payment terms\n\nThis helps us plan material and production for your requirement.\n\nRegards,\nCeebuild Company',
  OFFER_FU_ARPAN_WA: 'Offers sent, no reply from the party yet – please follow up by phone:\n{list}',
  // Order acknowledgement on the PO thread once the contract review is approved (orders approved on/after ORDER_ACK_FROM).
  ORDER_ACK_FROM: '2026-12-25',
  ACK_USE_FORECAST: 'false',
  ORDER_ACK_MAIL: '{salutation}\n\nWe acknowledge with thanks the receipt of your Purchase Order {po} dated {podate} for {items}.\nThe order is accepted and production is being started.\nSupply will be as per the delivery schedule of your PO{delivery}.\n{deviations}\n\nRegards,\nCeebuild Company',
  // Purchase PO made in our app (Puja 25-12-2026, rule 372): mailed from Puja's Laser mailbox only when on.
  PURCHASE_PO_AUTOSEND: 'false',
  PO_RATE_MAX_AGE_DAYS: '30',
  PO_RATE_BAND_PCT: '0',
  PO_SUPPLIER_MIN_SCORE: '60',
  PO_TALLY_LINK_DAYS: '2',
  PO_DELIVERY_DAYS: '7',
  PO_ACK_DAYS: '1',
  PO_PRE_DISPATCH_DAYS: '2',
  PO_LATE_CALL_DAYS: '2',
  PO_LATE_ESCALATE_DAYS: '5',
  PO_FOLLOWUP_HOUR: '11',
  PO_DELIVERY_PLACE: 'Ceebuild Company Pvt. Ltd., Clipcon Complex, NH-6, Dhulagorh, Sankrail, Howrah-711302',
  PO_PAYMENT_TERMS: 'As agreed – against invoice with mill TC and weighbridge slip',
  PO_OTHER_TERMS: '',
  PO_TOLERANCE_TEXT: 'Each bar +20 to +30 mm over the ordered length; no negative tolerance.',
  WA_DONE_NOTE_TAG: '8820044755',
  // Doer via coordinator, tagged together: "Name:mobile | Name:mobile".
  WA_ROUTE_STOCK_CHECK: 'Abhijit:6291116483 | Pandeyji:6394349347',
  // Puja 23-12-2026: marks the lab instruments / chemicals available or not (was Satya).
  LAB_OWNER_NAME: 'Abhijit',
  WA_ROUTE_PART_DRAWING: 'Souren:9836465917 | Tanmoy:8509735514',
};

export function numSetting(s: SettingsMap, key: string): number {
  const v = Number(s[key] ?? EXEC_DEFAULTS[key]);
  return Number.isFinite(v) ? v : Number(EXEC_DEFAULTS[key] ?? 0);
}
export const boolSetting = (s: SettingsMap, key: string) => String(s[key] ?? EXEC_DEFAULTS[key] ?? '').trim().toLowerCase() === 'true';
export const textSetting = (s: SettingsMap, key: string) => String(s[key] ?? EXEC_DEFAULTS[key] ?? '');

/** A setting value is valid for its kind (numbers stay numbers, flags true / false). */
export function settingProblem(key: string, value: string): string | null {
  const def = EXEC_DEFAULTS[key];
  if (def === undefined) return null;
  if (def === 'true' || def === 'false') return value === 'true' || value === 'false' ? null : 'Use true or false.';
  if (/^-?\d+(\.\d+)?$/.test(def)) return Number.isFinite(Number(value)) && value.trim() !== '' && Number(value) >= 0 ? null : 'Give a number (0 or more).';
  if (key === 'DRAWING_FOLLOWUP_SEND_TIME') return /^([01]?\d|2[0-3]):([0-5]\d)$/.test(value.trim()) ? null : 'Give the time as HH:MM (24 h, IST), e.g. 10:00.';
  if (key === 'REMINDER_DAYS') return /^\s*\d+(\s*,\s*\d+)*\s*$/.test(value) ? null : 'Give days separated by commas, e.g. 0,7,15,30.';
  return value.trim() ? null : 'Value required.';
}

export interface PendingItem {
  key: string;
  area: 'Set-up' | 'Documents' | 'Material' | 'Production' | 'Inspection' | 'Dispatch' | 'Billing' | 'LD & credit';
  text: string;
  tone: 'red' | 'amber' | 'grey';
  tab: string | null;
}

export interface PendingFacts {
  reviewStatus: string | null;
  kickoff: boolean;
  setupMissing: string[];
  driveMissing: number;
  outsideEdits: number;
  qapRequired: boolean | null;
  qapApproved: boolean;
  approvalsPending: number;
  indentsIssued: number;
  bomPieces: number;
  openVehicleIndents: number;
  dispatchesWithoutInvoice: number;
  packageMismatches: number;
  unpaidOverdue: number;
  creditHolds: number;
  delay: 'ON_TIME' | 'AT_RISK' | 'DELAYED' | 'NO_DATE' | null;
  delayDays: number;
  money: boolean;
}

/** The order's open points, in process order. */
export function pendingItems(f: PendingFacts): PendingItem[] {
  const out: PendingItem[] = [];
  const add = (p: PendingItem) => out.push(p);
  if (f.reviewStatus !== 'APPROVED') add({ key: 'review', area: 'Set-up', tone: 'red', tab: 'setup', text: f.reviewStatus === 'SUBMITTED' ? 'Contract review awaiting Puja’s approval' : 'Contract review not done / not submitted' });
  else if (!f.kickoff) add({ key: 'kickoff', area: 'Set-up', tone: 'amber', tab: 'setup', text: 'Contract review approved – kick-off not held' });
  if (f.setupMissing.length) add({ key: 'settings', area: 'Set-up', tone: 'amber', tab: 'setup', text: `Order settings not set: ${f.setupMissing.join(', ')}` });
  if (f.driveMissing) add({ key: 'drive', area: 'Documents', tone: 'grey', tab: 'drive', text: `${f.driveMissing} Drive sub-folder(s) not created` });
  if (f.outsideEdits) add({ key: 'outside', area: 'Documents', tone: 'amber', tab: 'drive', text: `${f.outsideEdits} Drive folder(s) edited outside the app` });
  if (f.qapRequired && !f.qapApproved) add({ key: 'qap', area: 'Inspection', tone: 'amber', tab: 'qap', text: 'QAP required – not approved yet' });
  if (f.approvalsPending) add({ key: 'approvals', area: 'Documents', tone: 'amber', tab: 'approvals', text: `${f.approvalsPending} document(s) awaiting client approval` });
  if (f.bomPieces === 0) add({ key: 'bom', area: 'Material', tone: 'red', tab: 'bom', text: 'BOM not uploaded' });
  else if (f.indentsIssued === 0) add({ key: 'indent', area: 'Material', tone: 'amber', tab: 'indent', text: 'RM indent not issued' });
  if (f.delay === 'DELAYED') add({ key: 'delay', area: 'LD & credit', tone: 'red', tab: 'ldcredit', text: `DELAYED – forecast ${f.delayDays} days after the contract date` });
  else if (f.delay === 'AT_RISK') add({ key: 'delay', area: 'LD & credit', tone: 'amber', tab: 'ldcredit', text: `Forecast ${f.delayDays} days after the contract date` });
  if (f.openVehicleIndents) add({ key: 'vehicles', area: 'Dispatch', tone: 'grey', tab: 'logistics', text: `${f.openVehicleIndents} vehicle indent(s) open` });
  if (f.dispatchesWithoutInvoice) add({ key: 'noinv', area: 'Dispatch', tone: 'red', tab: 'logistics', text: `${f.dispatchesWithoutInvoice} dispatch(es) without invoice` });
  if (f.packageMismatches) add({ key: 'pkgs', area: 'Dispatch', tone: 'red', tab: 'logistics', text: `${f.packageMismatches} dispatch(es): packages count differs on invoice / challan / LR / e-way` });
  if (f.money && f.unpaidOverdue) add({ key: 'overdue', area: 'Billing', tone: 'amber', tab: 'billing', text: `${f.unpaidOverdue} invoice(s) overdue` });
  if (f.money && f.creditHolds) add({ key: 'credit', area: 'LD & credit', tone: 'red', tab: 'ldcredit', text: `${f.creditHolds} credit hold(s) awaiting approval` });
  return out;
}
