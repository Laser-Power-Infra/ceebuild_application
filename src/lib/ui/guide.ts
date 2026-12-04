import type { HubRole, HubScreen } from './hub';

/**
 * "Guide this screen" (rule 58): a short guided walk per screen. Each step highlights the element
 * with that id; steps whose element is not on the page (role, no data) are skipped.
 */
export type GuideStep = [selector: string, title: string, text: string, roles?: HubRole[]];

export const GUIDE: Record<HubScreen, GuideStep[]> = {
  inspection: [
    ['main', 'Inspection', 'Orders with pieces ready and not yet offered. Create the inspection offer on the order; the Internal TC goes with it.'],
  ],
  receive: [
    ['main', 'Material received', 'Pick the open order, then the section from the list (only that order’s BOM sections), lengths, pieces, kg and heat no. Save.'],
  ],
  home: [
    ['#home-tiles', 'Your day at a glance', 'Open orders, MT, money and alerts. Tap any tile to open the list behind it.'],
    ['#todo', 'Needs you today', 'Only the tasks for your role. Red first, then amber. One button per row.'],
    ['#home-orders', 'Order cards', 'Each order shows its stage, expected and due date. Tap to open the order.'],
    ['#home-modules', 'Modules', 'One big button per job.'],
  ],
  enquiry: [
    ['#enq-list', 'Enquiries and dockets', 'Every enquiry gets an offer. Tap a docket to open its costing.'],
    ['#bom-check', 'BOM check', 'The checks C1–C12 run on every BOM. A skipped check never counts as a pass.'],
    ['#price-card', 'Price', 'Costing and VA rule; below the floor needs Puja.'],
    ['#tender', 'Tender details', 'Tender no., RA, EMD or BG, result.'],
  ],
  order: [
    ['#order-list', 'Open orders', 'Every open order as a card with its stage bar. Tap to open.'],
    ['#order-journey', 'Where this order is', 'Steps with % per step, expected completion and due date.'],
    ['#ord-money', 'Money', 'Billed, collected and outstanding from the one source.'],
  ],
  purchase: [
    ['#pend-ind', 'Orders pending indent', 'Only orders with an approved drawing and BOM.'],
    ['#indents', 'Indents', 'Each indent with its status and PO.'],
    ['#stock-boxes', 'Stock in 4 boxes', 'Cut or uncut, for an order or free. Tap a box to filter.'],
  ],
  plan: [
    ['#machines', 'Pick your machine', 'Green is running, grey is idle, red is down.'],
    ['#cards', 'Released cards', 'Cards on each machine with pieces done out of planned.'],
    ['#checks-due', 'Checks due today', 'First-piece and stage checks waiting.'],
    ['#attend', 'Check in and out', 'One tap at the gate. No check-in, no machine.'],
  ],
  quality: [
    ['#qc-tiles', 'Checks today', 'Stage, first piece and post-galvanising checks due.'],
    ['#calib', 'Instruments', 'Overdue calibration is red and blocks the ITR and client ITC.'],
    ['#ncr', 'NCR register', 'An out-of-limit reading raises an NCR by itself.'],
  ],
  assets: [
    ['#calib', 'Instruments', 'Overdue calibration is red and blocks the ITR and client ITC.'],
    ['#assets', 'Machine register', 'Every machine with its status.'],
    ['#breakdowns', 'Breakdown log', 'Downtime and cost; capacity is 0 while a machine is down.'],
  ],
  dispatch: [['#disp-table', 'Dispatch', 'DI, challan, invoice, e-way bill and collection, all linked.']],
  money: [
    ['#money-tiles', 'Money', 'Billed, collected, receivable and overdue, from Tally.'],
    ['#receivable-client', 'Receivable by client', 'Not due, 0–30 days and 30+ days.'],
  ],
  review: [
    ['#mgmt-strip', 'Management review', 'The week in one strip.'],
    ['#risk-board', 'Risk board', 'Late orders first, LD exposure.'],
    ['#profit-centres', 'Profit per order', 'EBITDA for every order.'],
  ],
  masters: [
    ['#masters-all', 'All masters', 'Every master opens the same way.'],
    ['#masters-access', 'Users', 'Who sees what, and each user\'s language.'],
  ],
  open: [['#open-data', 'Open items', 'Data the app still needs, who gives it, and its status.']],
  rules: [['#rules-table', 'Rule book', 'Every rule the finished app must follow, with its status in the live app.']],
};
