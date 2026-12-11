import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMailFile,
  compareBomToDrawing,
  diffText,
  mailJobAlert,
  orderDocKindOf,
  ordersPerRun,
  revisedRows,
  revisionDelta,
  scoreThread,
  type MatchOrder,
  type RevBomRow,
  type SyncThread,
} from '../src/lib/orders/mailSync';

// Rule 230 (Puja 11-12-2026): mail -> order -> BOM / drawing sync. Orders as on the server: 26 = KESCo Kanpur fencing
// (PO N926Y-00023, MC R826Y-063, docket CEE-000536), 29 = Assam Badarpur fencing (PO OZ26D08-001), 31 = Assam
// OZ26826-003 (Cachar / Rangia / Badarpur).

const base = { aliases: [], domains: [], since: null, linkedSubjects: [] } as const;
const ORDERS: MatchOrder[] = [
  {
    ...base,
    aliases: [],
    domains: [],
    linkedSubjects: [],
    orderId: 26,
    poNumber: 'N926Y-00023',
    mcNos: ['R826Y-063'],
    docketNo: 'CEE-000536',
    project: 'RDSS Kanpur',
    utilityText: 'KESCo Laser Power & Infra Limited RDSS Kanpur',
    placeText: 'RDSS Kanpur KESCo KESCo Store, Kanpur, Uttar Pradesh',
    state: 'Uttar Pradesh',
    itemText: 'DTR Fencing complete set as per drawing',
  },
  {
    ...base,
    aliases: [],
    domains: [],
    linkedSubjects: [],
    orderId: 29,
    poNumber: 'OZ26D08-001',
    mcNos: [],
    docketNo: 'CEE-000555',
    project: 'HT RDSS Badarpur',
    utilityText: 'APDCL Laser Power & Infra Limited HT RDSS Badarpur',
    placeText: 'HT RDSS Badarpur APDCL Badarpur, Assam',
    state: 'Assam',
    itemText: 'DTR fencing',
  },
  {
    ...base,
    aliases: ['LPIL/SO/26-27/0412'],
    domains: [],
    linkedSubjects: [],
    orderId: 31,
    poNumber: 'OZ26826-003',
    mcNos: [],
    docketNo: 'CEE-000540',
    project: 'HT RDSS Cachar Rangia',
    utilityText: 'APDCL Laser Power & Infra Limited',
    placeText: 'HT RDSS Cachar Rangia Badarpur Assam',
    state: 'Assam',
    itemText: 'DTR Fencing',
  },
];

const S1 = 'Manufacturing clearance of DTR Fencing for our RDSS Kanpur project in Uttar Pradesh under KESCo._M/s Ceebuild Company';
const S2 = 'Purchase Order & Manufacturing Clearance for supply of DTR fencing to M/s CEEBUILD COMPANY PRIVATE LIMITED';
const S3 = 'Purchase Order & Manufacturing Clearance for DTR fencing -HT RDSS Projects ( Cachar, Rangia & Badarpur) in Assam ( APDCL)';
const thread = (subject: string, x: Partial<SyncThread> = {}): SyncThread => ({
  threadId: '19b0000000000001',
  subject,
  text: '',
  fileNames: [],
  participants: ['bivas@laserpowerinfra.com', 'pujaagarwal@laserpowerinfra.com', 'info@ceebuildcompany.com'],
  lastDate: new Date('2026-12-11T10:00:00Z'),
  ...x,
});

describe('mail thread -> order', () => {
  it('KESCo MC mail without a PO / MC no. = to confirm, order 26 first (never linked on words)', () => {
    const r = scoreThread(thread(S1), ORDERS);
    assert.equal(r.kind, 'CONFIRM');
    if (r.kind !== 'CONFIRM') return;
    assert.equal(r.candidates[0].orderId, 26);
    assert.equal(r.candidates[0].strong, false);
    assert.match(r.why, /no PO \/ MC \/ docket no\./);
  });
  it('the same mail naming the MC no. R826Y-063 = linked to order 26', () => {
    const r = scoreThread(thread(S1, { text: 'Please find attached MC No. R826Y-063 dated 10-12-2026 for 50 sets.' }), ORDERS);
    assert.equal(r.kind, 'AUTO');
    if (r.kind !== 'AUTO') return;
    assert.equal(r.link.orderId, 26);
    assert.ok(r.link.hits.some((h) => h.reason === 'MC' && h.detail === 'R826Y-063'));
  });
  it('PO no. written without its hyphen still names the order', () => {
    const r = scoreThread(thread(S1, { text: 'PO N926Y00023 – go ahead' }), ORDERS);
    assert.equal(r.kind, 'AUTO');
    if (r.kind === 'AUTO') assert.equal(r.link.orderId, 26);
  });
  it('"PO & MC for supply of DTR fencing to M/s CEEBUILD" = to confirm with every fencing order', () => {
    const r = scoreThread(thread(S2, { participants: ['dipjoysaha@laserpowerinfra.com', 'info@ceebuildcompany.com'] }), ORDERS);
    assert.equal(r.kind, 'CONFIRM');
    if (r.kind !== 'CONFIRM') return;
    assert.deepEqual(r.candidates.map((c) => c.orderId).sort(), [26, 29, 31]);
  });
  it('… with the PO copy named OZ26D08-001 attached = linked to order 29', () => {
    const r = scoreThread(thread(S2, { fileNames: ['OZ26D08-001.pdf', 'image001.png'] }), ORDERS);
    assert.equal(r.kind, 'AUTO');
    if (r.kind === 'AUTO') assert.equal(r.link.orderId, 29);
  });
  it('Assam mail for Cachar, Rangia & Badarpur (APDCL) = to confirm, orders 29 and 31 both listed', () => {
    const r = scoreThread(thread(S3), ORDERS);
    assert.equal(r.kind, 'CONFIRM');
    if (r.kind !== 'CONFIRM') return;
    const ids = r.candidates.map((c) => c.orderId);
    assert.ok(ids.includes(29) && ids.includes(31));
    assert.ok(!ids.includes(26) || r.candidates.find((c) => c.orderId === 26)!.score < r.candidates.find((c) => c.orderId === 29)!.score);
  });
  it('a mail naming two orders\' PO nos. is never auto-linked', () => {
    const r = scoreThread(thread(S3, { text: 'PO OZ26D08-001 and PO OZ26826-003 attached' }), ORDERS);
    assert.equal(r.kind, 'CONFIRM');
    if (r.kind === 'CONFIRM') assert.match(r.why, /2 orders named/);
  });
  it('order ref (alias) is a strong id', () => {
    const r = scoreThread(thread('Dispatch plan', { text: 'Ref LPIL/SO/26-27/0412' }), ORDERS);
    assert.equal(r.kind, 'AUTO');
    if (r.kind === 'AUTO') assert.equal(r.link.orderId, 31);
  });
  it('a docket shared by two open orders is weak – to confirm', () => {
    const two = [ORDERS[0], { ...ORDERS[1], docketNo: 'CEE-000536' }];
    const r = scoreThread(thread('Offer CEE-000536 revised', { participants: ['a@ceebuildcompany.com'] }), two);
    assert.notEqual(r.kind, 'AUTO');
  });
  it('words count only when Ceebuild / the client is on the thread (shared Laser mailbox)', () => {
    const r = scoreThread(thread('RDSS Kanpur cable drums – KESCo', { participants: ['x@laserpowerinfra.com', 'y@cablevendor.com'] }), ORDERS);
    assert.equal(r.kind, 'NONE');
  });
  it('mails about building this app are never order mail', () => {
    assert.equal(scoreThread(thread('M14 build N926Y-00023 status'), ORDERS).kind, 'NONE');
  });
  it('same subject already on an order counts', () => {
    const o = [{ ...ORDERS[0], linkedSubjects: ['MANUFACTURING CLEARANCE OF DTR FENCING FOR OUR RDSS KANPUR PROJECT IN UTTAR PRADESH UNDER KESCO M S CEEBUILD COMPANY'] }, ...ORDERS.slice(1)];
    const r = scoreThread(thread(`Re: ${S1}`), o);
    assert.equal(r.kind, 'CONFIRM');
    if (r.kind === 'CONFIRM') assert.ok(r.candidates[0].hits.some((h) => h.reason === 'THREAD'));
  });
});

describe('mail attachments', () => {
  const ctx = (subject: string, text = '') => ({ subject, text, poNumber: 'N926Y-00023', mcNos: ['R826Y-063'] });
  it('MC no. / PO no. in the name decide first', () => {
    assert.equal(classifyMailFile('R826Y-063.pdf', ctx(S1))?.kind, 'MC');
    assert.equal(classifyMailFile('N926Y-00023 signed.pdf', ctx(S2))?.kind, 'PO');
    assert.equal(classifyMailFile('PO_N926Y-00023_MC.pdf', ctx(S2))?.kind, 'PO');
  });
  it('words of the name', () => {
    assert.equal(classifyMailFile('Manufacturing Clearance KESCo.pdf', ctx(S2))?.kind, 'MC');
    assert.equal(classifyMailFile('GTP DTR fencing.pdf', ctx(S2))?.kind, 'GTP');
    assert.equal(classifyMailFile('BOM fencing.xlsx', ctx(S2))?.kind, 'BOM');
    assert.equal(classifyMailFile('Approved GA Drawing.pdf', ctx('Drawings'))?.kind, 'APPROVED_DRAWING');
    assert.equal(classifyMailFile('DRG-112 R2.pdf', ctx('Drawings for your comments'))?.kind, 'DRAWING');
    assert.equal(classifyMailFile('DRG-112 R2.pdf', ctx('Drawings', 'The drawings are approved for manufacturing.'))?.kind, 'APPROVED_DRAWING');
    assert.equal(classifyMailFile('image001.png', ctx(S1))?.kind, 'SKIP');
  });
  it('a plain name: the subject decides when it names one kind, else the rules give up (AI may read it)', () => {
    assert.equal(classifyMailFile('Scan_002.pdf', ctx(S1))?.kind, 'MC');
    assert.equal(classifyMailFile('Scan_001.pdf', ctx(S2)), null);
    assert.equal(classifyMailFile('Scan_003.pdf', ctx('Approved drawing of DTR fencing'))?.kind, 'APPROVED_DRAWING');
  });
  it('document kinds on the order', () => {
    assert.equal(orderDocKindOf('APPROVED_DRAWING'), 'DRAWING');
    assert.equal(orderDocKindOf('GTP'), 'DRAWING');
    assert.equal(orderDocKindOf('MC'), 'MC');
    assert.equal(orderDocKindOf('OTHER'), 'OTHER');
  });
});

describe('newer approved drawing vs ✓ Correct BOM', () => {
  const bom: RevBomRow[] = [
    { id: 1, rowNo: 1, markNo: 'P1', section: 'ISA 50x50x5', sectionKey: 'ISA50X50X5', lengthMm: 2000, qtyPerSet: 4, sets: 10, totalQty: 40, drawingNo: 'DRG-1' },
    { id: 2, rowNo: 2, markNo: 'P2', section: 'ISA 40x40x5', sectionKey: 'ISA40X40X5', lengthMm: 1500, qtyPerSet: 2, sets: 10, totalQty: 20, drawingNo: 'DRG-1' },
    { id: 3, rowNo: 3, markNo: 'P3', section: 'FLAT 50x6', sectionKey: 'FL50X6', lengthMm: 500, qtyPerSet: 8, sets: 10, totalQty: 80, drawingNo: 'DRG-1' },
    { id: 4, rowNo: 4, markNo: 'X9', section: 'ISMC 100', sectionKey: 'ISMC100X50', lengthMm: 3000, qtyPerSet: 1, sets: 10, totalQty: 10, drawingNo: 'OTHER-5' },
  ];
  const lines = [
    { mark: 'P1', section: 'ISA 50x50x5', sectionKey: 'ISA50X50X5', lengthMm: 2001, qtyPerSet: 4 },
    { mark: 'P2', section: 'ISA 45x45x5', sectionKey: 'ISA45X45X5', lengthMm: 1600, qtyPerSet: 3 },
    { mark: 'P4', section: 'FLAT 25x3', sectionKey: 'FL25X3', lengthMm: 300, qtyPerSet: 2 },
  ];
  const { diffs, compared } = compareBomToDrawing(bom, lines, { lengthTolMm: 2, drawingNo: 'DRG-1' });
  it('section / length / qty per mark, length within the tolerance is no difference', () => {
    assert.equal(compared, 2);
    assert.ok(!diffs.some((d) => d.mark === 'P1'));
    assert.deepEqual(diffs.filter((d) => d.mark === 'P2').map((d) => d.field).sort(), ['length', 'qtyPerSet', 'section']);
    assert.ok(diffs.some((d) => d.mark === 'P4' && d.kind === 'ADDED'));
    assert.ok(diffs.some((d) => d.mark === 'P3' && d.kind === 'REMOVED'));
    assert.ok(!diffs.some((d) => d.mark === 'X9'), 'rows of another drawing are never compared');
    assert.match(diffText(diffs.find((d) => d.field === 'length')!), /P2: length BOM 1500 → drawing 1600/);
  });
  it('BOM Rev n+1 rows: changes taken, added mark appended with the BOM sets, removed mark dropped', () => {
    const rows = revisedRows(bom, diffs);
    assert.deepEqual(rows.map((r) => r.markNo), ['P1', 'P2', 'X9', 'P4']);
    const p2 = rows.find((r) => r.markNo === 'P2')!;
    assert.equal(p2.lengthMm, 1600);
    assert.equal(p2.qtyPerSet, 3);
    assert.equal(p2.totalQty, 30);
    assert.equal(p2.sectionKey, 'ISA45X45X5');
    assert.equal(p2.changed, true);
    assert.equal(rows.find((r) => r.markNo === 'P1')!.changed, false);
    const p4 = rows.find((r) => r.markNo === 'P4')!;
    assert.equal(p4.fromRowId, null);
    assert.equal(p4.totalQty, 20);
  });
  it('supplementary need after an issued indent: more qty / new marks / changed length only', () => {
    const old = [
      { markNo: 'P1', sectionKey: 'ISA50X50X5', lengthMm: 2000, qty: 40 },
      { markNo: 'P2', sectionKey: 'ISA40X40X5', lengthMm: 1500, qty: 20 },
      { markNo: 'P3', sectionKey: 'FL50X6', lengthMm: 500, qty: 80 },
    ];
    const now = [
      { markNo: 'P1', sectionKey: 'ISA50X50X5', lengthMm: 2000, qty: 36 },
      { markNo: 'P2', sectionKey: 'ISA45X45X5', lengthMm: 1600, qty: 30 },
      { markNo: 'P4', sectionKey: 'FL25X3', lengthMm: 300, qty: 20 },
    ];
    assert.deepEqual(revisionDelta(old, now), [
      { markNo: 'P2', sectionKey: 'ISA45X45X5', lengthMm: 1600, qty: 30 },
      { markNo: 'P4', sectionKey: 'FL25X3', lengthMm: 300, qty: 20 },
    ]);
    assert.deepEqual(revisionDelta(old, [{ markNo: 'p1', sectionKey: 'ISA50X50X5', lengthMm: 2000, qty: 44 }]), [{ markNo: 'p1', sectionKey: 'ISA50X50X5', lengthMm: 2000, qty: 4 }]);
  });
});

describe('mail job health and run size', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const h = (x: number) => new Date(now.getTime() - x * 3600_000);
  it('red line when a job is older than the setting', () => {
    assert.equal(mailJobAlert([{ key: 'a', label: 'Order mail check (n8n)', lastRunAt: h(1) }, { key: 'b', label: 'Thread mapping', lastRunAt: h(0.5) }], 2, now), null);
    assert.match(mailJobAlert([{ key: 'a', label: 'Order mail check (n8n)', lastRunAt: h(15) }, { key: 'b', label: 'Thread mapping', lastRunAt: h(0.5) }], 2, now)!, /^Mail job not run for more than 2 h – Order mail check \(n8n\): last 15 h ago$/);
    assert.match(mailJobAlert([{ key: 'a', label: 'Order mail check (n8n)', lastRunAt: h(15) }, { key: 'b', label: 'Thread mapping', lastRunAt: null }], 2, now)!, /^Mail job not run for 15 h – .*Thread mapping: never run/);
  });
  it('orders per run: the setting when n8n asks for fewer, never above the cap', () => {
    assert.equal(ordersPerRun(3, 10, 25), 10);
    assert.equal(ordersPerRun(15, 10, 25), 15);
    assert.equal(ordersPerRun(null, 10, 25), 10);
    assert.equal(ordersPerRun(40, 10, 25), 25);
    assert.equal(ordersPerRun(3, 0, 25), 3);
  });
});
