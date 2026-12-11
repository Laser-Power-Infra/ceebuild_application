import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Rule 241 (Puja 11-12-2026): "The factory view will not show anything related to the party except at the inspection
// stage." Static wiring check over the Factory / Quality (QC) screens changed for it: no line renders the client PO no.,
// client / party name, project or docket. A line that still reads such a field for logic (query select / where, a
// lookup, an office-only branch, a hidden form value the server needs) carries the marker `party-ok` on the same line.

const ROOT = join(__dirname, '..');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');

/** Factory / QC screens (and what they print) that show the works order no. instead of the party. */
const FACTORY_UI = [
  // Stage entry, physical stock check, orders progress, material in (Factory entry)
  'src/app/(ops)/receive/page.tsx',
  'src/modules/factory/ui/LineItemTable.tsx',
  'src/modules/factory/ui/CardEntryTable.tsx',
  'src/modules/factory/ui/GalvReadyTable.tsx',
  'src/modules/satya/ui/CardStepEntry.tsx',
  'src/components/BomChip.tsx',
  // Top search (office branch marked)
  'src/app/(ops)/search/page.tsx',
  'src/modules/orders/ui/PoAwaitedBox.tsx',
  // Production plan & machines (orders on machines, master plan, next 5 days, BOM & drawings / Section release,
  // RM receipt & cutting plan, 6 am review), Today on the floor, production entry screens, printed cards
  'src/modules/production/ui/DailyPlanPage.tsx',
  'src/modules/production/ui/PlanBoard.tsx',
  'src/modules/production/ui/ReceiptPlan.tsx',
  'src/modules/production/ui/MachineTypeBoard.tsx',
  'src/modules/production/ui/MachineDaysPage.tsx',
  'src/modules/production/ui/ShopPlanPage.tsx',
  'src/modules/production/ui/CuttingReviewPage.tsx',
  'src/modules/production/ui/ProductionPlanView.tsx',
  'src/modules/production/ui/MarkLoadPanel.tsx',
  'src/modules/production/ui/EntriesTable.tsx',
  'src/modules/production/ui/EntryForm.tsx',
  'src/modules/production/ui/AutoEntryForm.tsx',
  'src/modules/production/ui/ProductionEntryPage.tsx',
  'src/modules/production/ui/DailyEntryPage.tsx',
  'src/modules/factory/ui/SectionReleasePage.tsx',
  'src/modules/factory/ui/BomDrawingsView.tsx',
  'src/modules/drawingmap/ui/PartDrawingsPage.tsx',
  'src/modules/drawingmap/ui/ValidationQueuePage.tsx',
  'src/modules/drawingValidation/ui/ValidationListPage.tsx',
  'src/modules/drawingValidation/ui/DrawingValidationPage.tsx',
  'src/app/(ops)/plan/page.tsx',
  'src/app/job-card/[id]/page.tsx',
  'src/app/machine-card/page.tsx',
  // Stock, start from stock, assign to an order, traceability, stores, RM inward, scrap, late entry, entry map,
  // outside job work (G.M. Dalui), galvanising OUT / IN, rework
  'src/app/(ops)/factory/stock/page.tsx',
  'src/modules/satya/ui/OpenStockPage.tsx',
  'src/modules/tmpl/ui/LineWiseApproval.tsx',
  'src/app/(ops)/stock/assign/page.tsx',
  'src/app/(ops)/stores/traceability/page.tsx',
  'src/app/(ops)/factory/stores/page.tsx',
  'src/modules/stores/ui/WipTabs.tsx',
  'src/app/(ops)/factory/rm-inward/page.tsx',
  'src/modules/rm/ui/LotAllocation.tsx',
  'src/modules/rm/ui/ReceiptTables.tsx',
  'src/modules/rm/ui/ReceiptTab.tsx',
  'src/app/(ops)/factory/scrap/page.tsx',
  'src/app/(ops)/production/late-entry/page.tsx',
  'src/app/(ops)/production/daily/map/page.tsx',
  'src/modules/production/ui/MapEntriesPage.tsx',
  'src/modules/production/ui/MapToOrder.tsx',
  'src/app/(ops)/production/outside/page.tsx',
  'src/modules/outsideJob/ui/OutsideJobPage.tsx',
  'src/app/(ops)/factory/galvanising/page.tsx',
  'src/app/(ops)/factory/galvanising/challans/page.tsx',
  'src/app/(ops)/factory/galvanising/receive/page.tsx',
  'src/modules/registers/ui/GalvLotsPage.tsx',
  'src/modules/registers/ui/GalvEntryPane.tsx',
  'src/modules/registers/ui/ZincMapParts.tsx',
  'src/modules/stores/ui/GalvReceiveDrill.tsx',
  'src/app/(ops)/factory/rework/page.tsx',
  'src/modules/rework/ui/ReworkPanel.tsx',
  // Quality (QC) section, factory summary, My tasks
  'src/app/(ops)/factory/qc/page.tsx',
  'src/modules/satya/ui/QcPage.tsx',
  'src/modules/satya/ui/SatyaTabs.tsx',
  'src/modules/qa/ui/NcrRegister.tsx',
  'src/modules/satya/ui/SummaryPage.tsx',
  'src/app/(ops)/factory/summary/page.tsx',
  'src/app/(ops)/quality/page.tsx',
  'src/app/(ops)/quality/tc/page.tsx',
  'src/modules/factory/ui/DimensionChecksPage.tsx',
  'src/modules/registers/ui/RegisterTable.tsx',
  'src/modules/registers/ui/ExecutionPage.tsx',
  'src/app/qc-print/page.tsx',
  'src/app/qa-form/[id]/page.tsx',
  'src/app/(ops)/my-tasks/page.tsx',
  'src/app/(ops)/inspection/page.tsx',
];

const PARTY_FIELD = /\.(poNumber|client|clientName|partyName|docketNo|project)\b/;

test('factory / QC screens: no party field rendered (logic lines marked party-ok)', () => {
  const bad: string[] = [];
  for (const f of FACTORY_UI) {
    read(f)
      .split(/\r?\n/)
      .forEach((line, i) => {
        if (PARTY_FIELD.test(line) && !line.includes('party-ok')) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 140)}`);
      });
  }
  assert.deepEqual(bad, []);
});

test('mixed files: only the factory component is free of party fields', () => {
  // Master plan (Production plan & machines › Master plan) and RM receipt & cutting plan (LotsPage) share a file with
  // office / purchase pages – the factory component's body is checked.
  const body = (f: string, start: string) => {
    const s = read(f);
    const at = s.indexOf(start);
    assert.ok(at >= 0, `${f}: ${start}`);
    const next = s.indexOf('\nexport function', at + start.length);
    return s.slice(at, next < 0 ? undefined : next);
  };
  for (const [f, start] of [['src/modules/orderExec/ui/Pages.tsx', 'export function MasterPlanPage'], ['src/modules/rm/ui/CrossOrderPages.tsx', 'export function LotsPage']]) {
    const bad = body(f, start).split(/\r?\n/).filter((l) => PARTY_FIELD.test(l) && !l.includes('party-ok'));
    assert.deepEqual(bad, [], f);
  }
});

test('factory screens use the works order no. helper', () => {
  for (const f of ['src/app/(ops)/receive/page.tsx', 'src/modules/factory/ui/LineItemTable.tsx', 'src/modules/factory/ui/CardEntryTable.tsx', 'src/modules/factory/ui/GalvReadyTable.tsx', 'src/modules/satya/ui/CardStepEntry.tsx']) {
    assert.match(read(f), /from '@\/lib\/orders\/worksOrder'/, f);
  }
  // Orders progress (Factory › Orders progress): links go to the factory-side page of the order, not /orders/<id>.
  const recv = read('src/app/(ops)/receive/page.tsx');
  assert.ok(!/href=\{`\/orders\/\$\{o\.orderId\}`\}/.test(recv), 'orders progress links the factory-side page');
  assert.match(recv, /factoryOrderHref\(o\.orderId\)/);
});

test('order page: Factory / QC login gets the works order view (header) – Admin / Office unchanged', () => {
  const page = read('src/app/(ops)/orders/[id]/page.tsx');
  assert.match(page, /const factory = isFactoryLogin\(role\)/);
  assert.match(page, /factory \? factoryOrderView\(/);
  assert.match(page, /!factory && <McRegisterBox/);
  const ui = read('src/modules/orders/ui/OrderPage.tsx');
  // The factory header branch (between `{factory ? (` and the office branch) carries no party field.
  const start = ui.indexOf('{factory ? (');
  const end = ui.indexOf(') : (', start);
  assert.ok(start > 0 && end > start, 'factory header branch');
  const branch = ui.slice(start, end);
  assert.match(branch, /factoryOrderLabel\(/);
  assert.ok(!PARTY_FIELD.test(branch) && !/clientLabel|projectRef|poCopy/.test(branch), branch);
  // Tabs through canOpenOrderTab (mails / folders / PO hidden for factory logins).
  assert.match(ui, /TABS\.filter\(\(t\) => canOpenOrderTab\(role, t\.key\)\)/);
  // The reload keeps the works order view.
  assert.match(read('src/app/actions/orders.ts'), /isFactoryLogin\(await currentRole\(\)\) \? factoryOrderView\(o\) : o/);
});

test('top search: WO-29 finds order 29; a factory login sees only the works order no.', () => {
  const s = read('src/app/(ops)/search/page.tsx');
  assert.match(s, /parseWorksOrderNo\(q\)/);
  assert.match(s, /woId \? \[\{ id: woId \}\] : \[\]/);
  const start = s.indexOf('{factory ? (');
  const branch = s.slice(start, s.indexOf(') : (', start));
  assert.match(branch, /worksOrderNo\(o\.id\)/);
  assert.ok(!PARTY_FIELD.test(branch), branch);
});

test('server labels of factory-only lists: works order no., no PO / client', () => {
  const ho = read('src/modules/satya/server/physicalStock.ts');
  const at = ho.indexOf('export async function hoOrderList');
  const fn = ho.slice(at, ho.indexOf('\n}', at) + 2);
  assert.match(fn, /label: `\$\{worksOrderNo\(o\.id\)\}/);
  assert.ok(!/clientLabel|o\.client/.test(fn), fn);
  const log = read('src/modules/production/server/entryList.ts');
  const pel = log.slice(log.indexOf('export async function productionEntryLog'), log.indexOf('export async function', log.indexOf('export async function productionEntryLog') + 10));
  assert.ok(!/\$\{l\.poNumber\}|\$\{c\.poNumber\}|l\?\.poNumber/.test(pel), 'stage entry log by works order no.');
  assert.match(read('src/lib/orders/inHand.ts'), /worksOrderNo\(r\.orderId\)/);
  assert.match(read('src/modules/satya/server/stockCheck.ts'), /factoryOrder: /);
});

test('inspection-stage and dispatch screens keep the party (not in the factory list)', () => {
  for (const f of FACTORY_UI) assert.ok(!/\/(dispatch|execution\/packing|inspection\/ui)\//.test(f), f);
  // The inspection page is listed only for its QC test views; its offer / report / TC branches keep the party (marked).
  const insp = read('src/app/(ops)/inspection/page.tsx');
  assert.ok(insp.includes('party-ok'));
});
