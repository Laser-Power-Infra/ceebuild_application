import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  asksForMc,
  dedupeMcs,
  isMcText,
  mcCandidates,
  mcHeaderLine,
  mcKey,
  mcView,
  mergeMcs,
  NO_MC,
  parseMcDate,
  parseMcLot,
  parseMcNos,
  parseMcQty,
  type McEntry,
  type McSourceFacts,
} from '../src/lib/orders/mfgClearance';

const facts = (f: Partial<McSourceFacts>): McSourceFacts => ({ register: [], legacy: [], mailCheck: [], documents: [], threads: [], revisions: [], ...f });

test('MC no. pattern: issued format, labelled tokens; PO nos., dates, sections and placeholders are never an MC no.', () => {
  assert.deepEqual(parseMcNos('A126Y-033_MFG_CLEARANCE_Ceebuild_Bongaigaon-17.37 MT.pdf'), ['A126Y-033']);
  assert.deepEqual(parseMcNos('MC Ceebuild OBND RC26Y-020.PDF'), ['RC26Y-020']);
  assert.deepEqual(parseMcNos('RC26Y-018/RC26Y-019'), ['RC26Y-018', 'RC26Y-019']);
  assert.deepEqual(parseMcNos('Y725Y-023 and M926Y-101'), ['Y725Y-023', 'M926Y-101']);
  // PO no. of the same family has 5 digits – not an MC.
  assert.deepEqual(parseMcNos('PO NC26Y-00008 and MC RC26Y-009'), ['RC26Y-009']);
  assert.deepEqual(parseMcNos('MC against PO NC26Y-00008'), []);
  assert.deepEqual(parseMcNos('MC NC26Y-00008'), []);
  // Labelled tokens need a digit and 4+ characters.
  assert.deepEqual(parseMcNos('MC No. UMPESLMC1 dt 16.03.2026'), ['UMPESLMC1']);
  assert.deepEqual(parseMcNos('Manufacturing clearance no: 4500123'), ['4500123']);
  assert.deepEqual(parseMcNos('PO and MC Second Lot'), []);
  assert.deepEqual(parseMcNos('MC dt 16-05-2026'), []);
  assert.deepEqual(parseMcNos('MC 16-05-2026'), []);
  assert.deepEqual(parseMcNos('ISMC 100x50 rate'), []);
  assert.deepEqual(parseMcNos('MC YYYY'), []);
  assert.deepEqual(parseMcNos(null), []);
  assert.equal(mcKey('rc26y-009'), 'RC26Y009');
});

test('MC text: manufacturing clearance yes; material clearance, ISMC section, MC channel size no', () => {
  assert.ok(isMcText('PO and MC Second Lot – RDSS Rishikesh'));
  assert.ok(isMcText('A126Y-033_MFG_CLEARANCE_Ceebuild.pdf'));
  assert.ok(isMcText('Fwd: Purchase order & Manufacturing Clearance for supply of GI line structural items AIIB'));
  assert.ok(isMcText('MC_Ceebuild.pdf'));
  assert.ok(!isMcText('ISMC 100x50 rate enquiry'));
  assert.ok(!isMcText('MC 100 x 50 channel rate'));
  assert.ok(!isMcText('Material inspection clearance certificate (MICC)'));
  assert.ok(!isMcText('Dispatch instruction BT26Y-035'));
  assert.ok(asksForMc('Request for MC – PO NC26Y-00008'));
  assert.ok(!asksForMc('PO and MC Second Lot'));
});

test('MC date / lot / qty are read as written, else null', () => {
  assert.equal(parseMcDate('16-05-2026'), '2026-05-16');
  assert.equal(parseMcDate('2026-05-16'), '2026-05-16');
  assert.equal(parseMcDate('16.03.26'), '2026-03-16');
  assert.equal(parseMcDate('6-Feb-2026'), '2026-02-06');
  assert.equal(parseMcDate('17 September 2025'), '2025-09-17');
  assert.equal(parseMcDate('31-02-2026'), null);
  assert.equal(parseMcDate('soon'), null);
  assert.equal(parseMcDate(new Date('2026-05-16T00:00:00Z')), '2026-05-16');
  assert.equal(parseMcLot('PO and MC Second Lot'), 'Lot 2');
  assert.equal(parseMcLot('MC for 2nd lot'), 'Lot 2');
  assert.equal(parseMcLot('MC Lot-III Bongaigaon'), 'Lot 3');
  assert.equal(parseMcLot('MC lot no. 4'), 'Lot 4');
  assert.equal(parseMcLot('MC RC26Y-009'), null);
  assert.deepEqual(parseMcQty('A126Y-033_MFG_CLEARANCE_Ceebuild_Bongaigaon-17.37 MT.pdf'), { qty: 17.37, unit: 'MT' });
  assert.deepEqual(parseMcQty('MC for 33 sets'), { qty: 33, unit: 'SETS' });
  assert.equal(parseMcQty('MC RC26Y-009.pdf'), null);
});

test('candidates per source: recorded with a no. / date, unclear = MC to confirm, never invented', () => {
  const c = mcCandidates(
    facts({
      register: [
        { orderId: 1, planningNo: 'P-12', mcNo: 'RC26Y-009', mcDate: '2026-05-16', mcQty: 22.9, uom: 'MT' },
        { orderId: 1, planningNo: 'P-13', mcNo: 'YYYY', mcDate: null, mcQty: null },
        { orderId: 2, planningNo: 'P-20', mcNo: null, mcDate: '2026-06-01', mcQty: null },
      ],
      mailCheck: [
        { orderId: 1, status: 'DONE', date: '16-05-2026', ref: 'RC26Y-009', note: null },
        { orderId: 3, status: 'DONE', date: '02-07-2026', ref: null, note: 'Laser said go ahead' },
        { orderId: 4, status: 'PENDING', date: null, ref: null, note: 'MC awaited' },
      ],
      documents: [
        { orderId: 5, id: 7, kind: 'OTHER', fileName: 'A126Y-033_MFG_CLEARANCE_Ceebuild_Bongaigaon-17.37 MT.pdf', link: '/doc/7' },
        { orderId: 5, id: 8, kind: 'MC', fileName: 'scan0001.pdf', link: '/doc/8' },
        { orderId: 5, id: 9, kind: 'OTHER', fileName: 'Drawing GA.pdf', link: '/doc/9' },
      ],
      threads: [
        { orderId: 6, threadId: 't1', subject: 'PO and MC Second Lot – RDSS', firstDate: '2026-08-01', link: 'gmail/t1' },
        { orderId: 6, threadId: 't2', subject: 'Request for MC – PO NC26Y-00016', firstDate: '2026-07-20', link: 'gmail/t2' },
        { orderId: 6, threadId: 't3', subject: 'MC RC26Y-018 issued', firstDate: '2026-08-02', link: 'gmail/t3' },
      ],
      revisions: [{ orderId: 7, id: 1, freshMcNo: 'M926Y-101', freshPoNo: 'OZ26826-004' }],
    }),
  );
  const of = (id: number) => c.filter((e) => e.orderId === id);
  // Register: MC no. + date (basis MC) + qty; placeholder "YYYY" without a date = nothing.
  assert.deepEqual(of(1).filter((e) => e.source === 'REGISTER').map((e) => [e.mcNo, e.mcDate, e.dateBasis, e.qty, e.qtyUnit]), [['RC26Y-009', '2026-05-16', 'MC', 22.9, 'MT']]);
  // A register date without a no. is recorded (typed on the register).
  assert.deepEqual(of(2).map((e) => [e.mcNo, e.mcDate, e.status]), [[null, '2026-06-01', 'RECORDED']]);
  // Mail check: the reference is the no.; the date is the mail's (basis MAIL); no ref = to confirm; PENDING = nothing.
  assert.deepEqual(of(1).filter((e) => e.source === 'MAIL_CHECK').map((e) => [e.mcNo, e.mcDate, e.dateBasis]), [['RC26Y-009', '2026-05-16', 'MAIL']]);
  assert.deepEqual(of(3).map((e) => [e.status, e.sourceKey]), [['TO_CONFIRM', 'MAILCHECK']]);
  assert.equal(of(4).length, 0);
  // Documents: no. from the file name (lot qty too); an MC-kind file without a no. = to confirm; a drawing is not an MC.
  assert.deepEqual(of(5).map((e) => [e.mcNo, e.status, e.sourceKey, e.qty]), [['A126Y-033', 'RECORDED', 'MC:A126Y033', 17.37], [null, 'TO_CONFIRM', 'DOC:8', null]]);
  // Threads: "Second Lot" without a no. = to confirm (lot kept); a request for an MC is not an MC; a no. in the subject = recorded.
  assert.deepEqual(of(6).map((e) => [e.mcNo, e.status, e.lot]), [[null, 'TO_CONFIRM', 'Lot 2'], ['RC26Y-018', 'RECORDED', null]]);
  assert.deepEqual(of(7).map((e) => [e.mcNo, e.source]), [['M926Y-101', 'AWAITED_REVISION']]);
});

test('same MC from several sources = one entry; the MC date wins over a mail date; saved rows and dismissals win', () => {
  const found = mcCandidates(
    facts({
      register: [{ orderId: 1, planningNo: 'P-12', mcNo: 'RC26Y-009', mcDate: '2026-05-15', mcQty: null }],
      mailCheck: [{ orderId: 1, status: 'DONE', date: '16-05-2026', ref: 'MC RC26Y-009', note: null }],
      threads: [{ orderId: 1, threadId: 't9', subject: 'PO and MC Second Lot', firstDate: '2026-08-01', link: null }],
    }),
  );
  const one = dedupeMcs(found);
  const rc = one.filter((e) => e.mcNo === 'RC26Y-009');
  assert.equal(rc.length, 1);
  assert.equal(rc[0].source, 'REGISTER');
  assert.equal(rc[0].mcDate, '2026-05-15');
  assert.equal(rc[0].dateBasis, 'MC');
  assert.match(rc[0].note ?? '', /also in: Order mail check/);

  const saved: McEntry = { id: 11, orderId: 1, mcNo: null, mcDate: null, dateBasis: null, lot: 'Lot 2', qty: null, qtyUnit: null, status: 'DISMISSED', source: 'MAIL_THREAD', sourceKey: 'THREAD:t9', sourceRef: 'PO and MC Second Lot', link: null, recordedBy: null, note: 'Dismissed: same as RC26Y-009' };
  const merged = mergeMcs([saved], found);
  // The dismissed thread is not raised again; RC26Y-009 is listed once (found, not saved yet).
  assert.deepEqual(merged.map((e) => [e.id, e.sourceKey, e.status]), [[11, 'THREAD:t9', 'DISMISSED'], [null, 'MC:RC26Y009', 'RECORDED']]);
  // A saved RC26Y-009 (any source key) hides the found one.
  const savedMc: McEntry = { ...saved, id: 12, mcNo: 'rc26y-009', status: 'RECORDED', source: 'MANUAL', sourceKey: 'MC:RC26Y009', note: null };
  assert.equal(mergeMcs([savedMc], found).filter((e) => e.id === null && e.mcNo).length, 0);
  // "Mail says MC issued" without a no. is dropped once the order has a recorded MC.
  const m2 = mergeMcs([], mcCandidates(facts({ register: [{ orderId: 2, planningNo: 'P', mcNo: 'AU25Y-012', mcDate: null, mcQty: null }], mailCheck: [{ orderId: 2, status: 'DONE', date: null, ref: null, note: null }] })));
  assert.deepEqual(m2.map((e) => e.sourceKey), ['MC:AU25Y012']);
});

test('planning view + the one header line of the card / job card', () => {
  const e = (no: string | null, date: string | null, status: McEntry['status'] = 'RECORDED'): McEntry => ({ id: 1, orderId: 1, mcNo: no, mcDate: date, dateBasis: 'MC', lot: null, qty: null, qtyUnit: null, status, source: 'MANUAL', sourceKey: `MC:${no}`, sourceRef: null, link: null, recordedBy: null, note: null });
  const v = mcView([e('RC26Y-018', '2026-07-02'), e('RC26Y-009', '2026-05-16'), e(null, null, 'TO_CONFIRM'), e('X', null, 'DISMISSED')]);
  assert.equal(v.state, 'MC');
  assert.equal(v.text, 'RC26Y-009 dt 16-05-2026, RC26Y-018 dt 02-07-2026');
  assert.equal(v.toConfirm, 1);
  assert.deepEqual(mcView([]), NO_MC);
  assert.equal(mcView([e(null, null, 'TO_CONFIRM')]).state, 'TO_CONFIRM');
  assert.equal(mcView([e(null, null, 'TO_CONFIRM')]).text, 'MC pending – 1 to confirm');
  assert.equal(mcView([e(null, '2026-06-01')]).text, 'no. – dt 01-06-2026');

  assert.equal(mcHeaderLine([{ po: 'NC26Y-00008', view: mcView([e('RC26Y-009', '2026-05-16')]) }]), 'MC: RC26Y-009 dt 16-05-2026');
  assert.equal(mcHeaderLine([{ po: 'BG26Y-00007', view: NO_MC }]), 'MC pending');
  assert.equal(mcHeaderLine([{ po: 'BG26Y-00007', view: undefined }]), 'MC pending');
  assert.equal(mcHeaderLine([]), 'MC pending');
  assert.equal(
    mcHeaderLine([
      { po: 'NC26Y-00008', view: mcView([e('RC26Y-009', '2026-05-16')]) },
      { po: 'NC26Y-00008', view: mcView([e('RC26Y-009', '2026-05-16')]) },
      { po: 'BG26Y-00007', view: NO_MC },
    ]),
    'MC: NC26Y-00008 RC26Y-009 dt 16-05-2026 | BG26Y-00007 MC pending',
  );
  assert.ok(mcHeaderLine([{ po: 'A', view: mcView(Array.from({ length: 20 }, (_, i) => e(`RC26Y-0${10 + i}`, '2026-05-16'))) }], 60).endsWith('...'));
});
