import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  CONTEXT_MENU_ITEMS,
  breadcrumb,
  copyWithSource,
  distinctValues,
  dueTone,
  explainPrompt,
  exportFileName,
  exportMatrix,
  fmtKgMt,
  fmtLakh,
  fmtMt,
  fmtRsFull,
  tileLines,
  toneFor,
  viewRows,
  type TableColumnDef,
} from '../src/lib/ui/template';
import { GENERIC_HELP, PAGE_HELP, helpFor } from '../src/lib/ui/pageHelp';
import { ACC_STRIP, ADMIN_TEMPLATE_LINKS, accStripKey, ageText, escalatesAt, fmtUsd, heldUpFor, orderProgress, pendingInputTone } from '../src/lib/ui/officeTemplates';
import { aiCheck } from '../src/lib/orderExec/contractReview';
import { ORDER_GROUPS } from '../src/lib/orders/orderLayout';
import { NAV_HREFS } from '../src/lib/navigation';
import { pathCapability } from '../src/lib/auth/permissions';

const APP = join('src', 'app', '(ops)');

test('common_ui units: MT 1 decimal, Rs in lakh on tiles, full on tables', () => {
  assert.equal(fmtMt(12345), '12.3 MT');
  assert.equal(fmtKgMt(850), '850 kg');
  assert.equal(fmtKgMt(2500), '2.5 MT');
  assert.equal(fmtLakh(1234567), 'Rs 12.35 lakh');
  assert.equal(fmtRsFull(1234567.4), 'Rs 12,34,567');
  assert.equal(fmtLakh(null), '–');
});

test('common_ui colours: ok green, due/warn amber, overdue/blocked red, info blue', () => {
  assert.equal(toneFor('ok'), 'green');
  assert.equal(toneFor('due'), 'amber');
  assert.equal(toneFor('blocked'), 'red');
  assert.equal(toneFor('info'), 'blue');
  assert.equal(dueTone('2026-12-01', '2026-12-02'), 'red');
  assert.equal(dueTone('2026-12-04', '2026-12-02'), 'amber');
  assert.equal(dueTone('2026-12-20', '2026-12-02'), 'green');
  assert.equal(dueTone(null, '2026-12-02'), 'grey');
});

test('tile shows value, count, kg/MT and Rs only for money roles; breadcrumb', () => {
  const t = { key: 'a', label: 'Dispatch', count: 3, kg: 12500, rs: 250000 };
  assert.deepEqual(tileLines(t, true), ['3', '12.5 MT', 'Rs 2.50 lakh']);
  assert.deepEqual(tileLines(t, false), ['3', '12.5 MT']);
  assert.deepEqual(tileLines({ key: 'p', label: 'Progress', value: '62.5 %' }, false), ['62.5 %']);
  assert.deepEqual(breadcrumb('Logistics', [t], 'a'), ['Logistics', 'Dispatch']);
  assert.deepEqual(breadcrumb('Logistics', [t], null), ['Logistics']);
});

test('template table: search, column filters, sort (blanks last), export matrix', () => {
  const cols: TableColumnDef[] = [
    { key: 'po', label: 'PO' },
    { key: 'client', label: 'Client', filter: 'select' },
    { key: 'mt', label: 'MT', align: 'right' },
  ];
  const rows = [
    { key: '1', values: { po: 'LPIL/23', client: 'Laser', mt: 12.5 } },
    { key: '2', values: { po: 'UPCL/7', client: 'UPCL', mt: null } },
    { key: '3', values: { po: 'LPIL/101', client: 'Laser', mt: 3 } },
  ];
  assert.deepEqual(viewRows(rows, { q: 'lpil', filters: {}, sortKey: null, sortDir: 'asc', columns: cols }).map((r) => r.key), ['1', '3']);
  assert.deepEqual(viewRows(rows, { q: '', filters: { client: 'UPCL' }, sortKey: null, sortDir: 'asc', columns: cols }).map((r) => r.key), ['2']);
  assert.deepEqual(viewRows(rows, { q: '', filters: {}, sortKey: 'mt', sortDir: 'asc', columns: cols }).map((r) => r.key), ['3', '1', '2']);
  assert.deepEqual(viewRows(rows, { q: '', filters: {}, sortKey: 'mt', sortDir: 'desc', columns: cols }).map((r) => r.key), ['1', '3', '2']);
  assert.deepEqual(viewRows(rows, { q: '', filters: {}, sortKey: 'po', sortDir: 'asc', columns: cols }).map((r) => r.key), ['1', '3', '2']); // numeric: 23 before 101
  assert.deepEqual(distinctValues(rows, 'client'), ['Laser', 'UPCL']);
  assert.deepEqual(exportMatrix(cols, rows.slice(1, 2)), [['PO', 'Client', 'MT'], ['UPCL/7', 'UPCL', '']]);
  assert.equal(exportFileName('approval queue!', '2026-12-02T10:00'), 'approval_queue_2026-12-02.xlsx');
});

test('right-click menu: the four template items; explain + copy with source', () => {
  assert.deepEqual([...CONTEXT_MENU_ITEMS], ['Read aloud', 'Ask about this', 'Explain this figure', 'Copy with source']);
  assert.match(explainPrompt(' Rs 12.35 lakh '), /^Explain this figure.*Rs 12\.35 lakh$/);
  const c = copyWithSource('Receivables Rs 4.2 lakh', { title: 'Accounts · Ceebuild', url: 'https://app/accounts', at: new Date('2026-12-02T06:30:00Z') });
  assert.ok(c.startsWith('Receivables Rs 4.2 lakh\n\nSource: Accounts – https://app/accounts'), c);
  assert.ok(c.includes('Ceebuild Company (P) Ltd.') && !/Laser/.test(c));
});

test('Help: an entry for every office template screen, route patterns match', () => {
  for (const id of ['ORD-01', 'ORD-02', 'LOG-01', 'ACC-01', 'PIN-01', 'APR-01', 'GRO-01', 'MGT-01', 'ADM-00', 'ADM-01']) assert.ok(PAGE_HELP.some((h) => h.screen === id), id);
  assert.equal(helpFor('/orders/531').screen, 'ORD-01');
  assert.equal(helpFor('/orders/531/setup').screen, 'ORD-02');
  assert.equal(helpFor('/orders/setup?x=1').route, '/orders/setup');
  assert.equal(helpFor('/approvals').screen, 'APR-01');
  assert.equal(helpFor('/factory/qc'), GENERIC_HELP);
});

test('template routes exist; old routes kept (redirect) and in the sidebar', () => {
  for (const p of ['orders/[id]/page.tsx', 'orders/[id]/setup/page.tsx', 'logistics/page.tsx', 'accounts/page.tsx', 'home/pending-inputs/page.tsx', 'approvals/page.tsx', 'growth/page.tsx', 'management/page.tsx', 'admin/page.tsx', 'admin/usage/page.tsx'])
    assert.ok(existsSync(join(APP, p)), p);
  assert.ok(existsSync(join(APP, 'home/approvals/page.tsx')) && existsSync(join(APP, 'execution/logistics/page.tsx')), 'old routes redirect');
  assert.ok(NAV_HREFS.includes('/logistics') && NAV_HREFS.includes('/approvals'));
  assert.equal(pathCapability('/approvals'), 'approvals.view');
});

test('ORD-01: the 9 template tabs in order; progress % with MT', () => {
  assert.deepEqual(ORDER_GROUPS.map((g) => g.label), ['Overview', 'Financial status', 'Documents', 'Indents', 'Production', 'Inspection plan', 'Dispatch & billing', 'Pending', 'Mail threads']);
  assert.deepEqual(orderProgress({ quotedMt: 20, bomMt: 18, dispatchedMt: 5 }), { pct: 25, doneMt: 5, totalMt: 20, basis: 'dispatched' });
  assert.equal(orderProgress({ quotedMt: null, bomMt: 10, dispatchedMt: 0, producedMt: 4 }).pct, 40);
  assert.equal(orderProgress({ quotedMt: 0, bomMt: 0, dispatchedMt: 0 }).pct, null);
});

test('ORD-02: AI check column', () => {
  assert.deepEqual(aiCheck({ poValue: null, aiComment: 'Not stated in the PO. We propose: 45 days.' }), { label: 'Not stated in PO', tone: 'amber' });
  assert.equal(aiCheck({ poValue: '90 days', aiComment: 'Payment in 90 days; our standard is 45 days (LC / MSME). We request payment within 45 days.' }).label, 'Differs from standard');
  assert.equal(aiCheck({ poValue: 'Ex-works', aiComment: 'Ex-works: freight not in price – transport arranged by client.' }).label, 'Matches standard');
  assert.equal(aiCheck({ poValue: 'LD as applicable', aiComment: 'LD clause not readable – rate / cap to be confirmed.' }).label, 'Check wording');
});

test('APR-01: escalates at, age, what is held up', () => {
  assert.equal(escalatesAt('2026-12-02T04:00:00.000Z', 24), '2026-12-03T04:00:00.000Z');
  assert.equal(escalatesAt('2026-12-02T04:00:00.000Z', null), null);
  assert.equal(ageText(5.7), '5 h');
  assert.equal(ageText(50), '2 d 2 h');
  assert.equal(heldUpFor('BOM_CHECK', 'BOM check'), 'Offer to the party (BOM check)');
  assert.equal(heldUpFor('PO', 'Sent for approval'), 'Purchase order release');
  assert.equal(heldUpFor('XYZ'), 'The requested change');
});

test('PIN-01: row colours', () => {
  assert.equal(pendingInputTone({ status: 'OPEN', dueDate: '2026-12-01' }, '2026-12-02'), 'red');
  assert.equal(pendingInputTone({ status: 'ANSWERED', dueDate: '2026-12-01' }, '2026-12-02'), 'blue');
  assert.equal(pendingInputTone({ status: 'ACCEPTED', dueDate: null }, '2026-12-02'), 'green');
  assert.equal(pendingInputTone({ status: 'OPEN', dueDate: null }, '2026-12-02'), 'amber');
});

test('ACC-01: due dates strip chips', () => {
  assert.deepEqual([...ACC_STRIP], ['GST', 'TDS', 'PF/ESI', 'e-way', 'LC/BOE', 'BG expiry', 'loan EMI']);
  assert.equal(accStripKey({ kind: 'STATUTORY', title: 'GSTR-3B for Nov' }), 'GST');
  assert.equal(accStripKey({ kind: 'STATUTORY', title: 'TDS deposit' }), 'TDS');
  assert.equal(accStripKey({ kind: 'STATUTORY', title: 'PF / ESI challan' }), 'PF/ESI');
  assert.equal(accStripKey({ kind: 'BANK', title: 'BG 123 expiry' }), 'BG expiry');
  assert.equal(accStripKey({ kind: 'BANK', title: 'LC 77 BOE due' }), 'LC/BOE');
  assert.equal(accStripKey({ kind: 'LOAN', title: 'Car' }), 'loan EMI');
  assert.equal(accStripKey({ kind: 'INSURANCE', title: 'Fire policy' }), null);
});

test('ADM-00: all 24 template links, each to a built page; ADM-01 AI cost', () => {
  assert.equal(ADMIN_TEMPLATE_LINKS.length, 24);
  for (const l of ADMIN_TEMPLATE_LINKS) {
    const path = l.href.split(/[?#]/)[0];
    assert.ok(existsSync(join(APP, path, 'page.tsx')), `${l.label} -> ${path}`);
  }
  assert.equal(fmtUsd(0), '–');
  assert.equal(fmtUsd(0.4234), '$0.423');
  assert.equal(fmtUsd(12.5), '$12.50');
});

test('Admin panel: one index, every page once (template links merged into the registry groups)', async () => {
  const { ADMIN_REGISTRY, mergedIndex } = await import('../src/lib/admin/registry');
  const all = mergedIndex(ADMIN_REGISTRY, ADMIN_TEMPLATE_LINKS);
  const paths = all.map((e) => e.href.split(/[?#]/)[0]);
  assert.equal(new Set(paths).size, paths.length);
  for (const l of ADMIN_TEMPLATE_LINKS) assert.ok(paths.includes(l.href.split(/[?#]/)[0]), l.label);
});
