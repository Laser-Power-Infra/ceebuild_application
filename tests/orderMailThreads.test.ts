import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  awaitingFlag,
  categorize,
  firstDateFromThreadId,
  gmailThreadIdFrom,
  matchThread,
  projectPhrase,
  threadFlag,
  type OrderKeys,
} from '../src/lib/orders/mailThreads';

const expect = (a: unknown) => ({
  toBe: (b: unknown) => assert.equal(a, b),
  toEqual: (b: unknown) => assert.deepEqual(a, b),
  toBeNull: () => assert.equal(a, null),
});

describe('gmail link', () => {
  it('reads the thread id from links and bare ids', () => {
    expect(gmailThreadIdFrom('https://mail.google.com/mail/u/0/#all/1a21121d78f1b023')).toBe('1a21121d78f1b023');
    expect(gmailThreadIdFrom('https://mail.google.com/mail/u/1/#inbox/1a21121d78f1b023?compose=new')).toBe('1a21121d78f1b023');
    expect(gmailThreadIdFrom('https://mail.google.com/mail/u/0/#search/lcc/FMfcgzQcqtWxyzABCDEFGHIJ')).toBe('FMfcgzQcqtWxyzABCDEFGHIJ');
    expect(gmailThreadIdFrom(' 19fefb73e59dc74d ')).toBe('19fefb73e59dc74d');
    expect(gmailThreadIdFrom('https://mail.google.com/mail/u/0/#inbox')).toBeNull();
    expect(gmailThreadIdFrom('hello')).toBeNull();
  });
  it('first date from a hex thread id', () => {
    expect(firstDateFromThreadId('19fefb73e59dc74d')?.toISOString().slice(0, 7)).toBe('2026-08');
    expect(firstDateFromThreadId('FMfcgzQ')).toBeNull();
  });
});

describe('flags and categories', () => {
  it('awaiting flag by last sender', () => {
    expect(awaitingFlag('Puja Agarwal <puja.agarwal@laserpowerinfra.com>')).toBe('THEIRS');
    expect(awaitingFlag('satya.nayak@ceebuildcompany.com')).toBe('THEIRS');
    expect(awaitingFlag('tridip@gmdalui.co.in')).toBe('THEIRS');
    expect(awaitingFlag('Mohan Sai <mohan@lccengineering.co.in>')).toBe('OURS');
    expect(awaitingFlag(null)).toBeNull();
    const d = new Date('2026-12-01T10:00:00Z');
    expect(threadFlag({ lastSender: 'mohan@lccengineering.co.in', lastDate: d, noReplyAt: new Date('2026-12-01T11:00:00Z') })).toBe('DONE');
    expect(threadFlag({ lastSender: 'mohan@lccengineering.co.in', lastDate: d, noReplyAt: new Date('2026-11-30T11:00:00Z') })).toBe('OURS');
  });
  it('category by subject keywords', () => {
    expect(categorize('Fwd: LCC Chheligada (PO 42008150) – QAP CB/QAP/MSDSS/001 Rev 3')).toBe('QAP');
    expect(categorize('Re: Required GS Structure for Switchyard// Chheligada Project')).toBe('Enquiry/Offer');
    expect(categorize('Fwd: Required BOM in our format GS Structure')).toBe('Drawings');
    expect(categorize('Fwd: Order Confirmation Mail for Galvanized steel structure')).toBe('PO/Order');
    expect(categorize('Factory inspection date')).toBe('Inspection');
    expect(categorize('Dispatch plan for tomorrow')).toBe('Dispatch');
    expect(categorize('Invoice no 123')).toBe('Billing');
    expect(categorize('Aanchal indent 4', [])).toBe('Supplier');
    expect(categorize('Hello', ['a@laserpowerinfra.com', 'b@ceebuildcompany.com'])).toBe('Internal');
  });
});

describe('matcher', () => {
  const orders: OrderKeys[] = [
    { orderId: 5, poNumber: '42008150', docketNo: 'CEE-000523', project: 'CHELLIGADA', domains: ['lccengineering.co.in'], since: new Date('2026-03-01') },
    { orderId: 10, poNumber: 'NC26Y-00016', docketNo: 'CEE-000414', project: 'RDSS-RISHIKESH UTTARAKHAND', domains: [], since: null },
    { orderId: 11, poNumber: 'NC26Y-00008', docketNo: 'CEE-000414', project: 'RDSS-RISHIKESH UTTARAKHAND', domains: [], since: null },
  ];
  const t = (subject: string, text = '', participants: string[] = []) => ({ threadId: 'x', subject, text, participants, lastDate: new Date('2026-11-01') });
  it('PO no. as a whole word only', () => {
    expect(matchThread(t('QAP for PO 42008150'), orders)).toEqual([{ orderId: 5, reasons: ['PO'] }]);
    expect(matchThread(t('PO 420081501'), orders)).toEqual([]);
    expect(matchThread(t('Re: M14 – Ceebuild dashboard: status check', 'order PO 42008150'), orders)).toEqual([]);
    expect(matchThread(t('Ledger copy', '', ['accounts@uicwires.com', 'info@ceebuildcompany.com']), [{ ...orders[0], domains: ['uicwires.com'] }])).toEqual([]);
    expect(matchThread(t('x', 'ref NC26Y-00016 dated'), orders).map((m) => m.orderId)).toEqual([10]);
  });
  it('docket no. maps every order of the docket', () => {
    expect(matchThread(t('x', 'docket CEE-000414'), orders).map((m) => m.orderId)).toEqual([10, 11]);
  });
  it('project in subject, ambiguous project alone is dropped', () => {
    expect(matchThread(t('Chelligada inspection', '', ['satya.nayak@ceebuildcompany.com']), orders)).toEqual([{ orderId: 5, reasons: ['PROJECT'] }]);
    // Laser-group mail on the same project without Ceebuild / the client: not ours.
    expect(matchThread(t('Chelligada cable PO', '', ['qc@laserpowerinfra.com']), orders)).toEqual([]);
    expect(matchThread(t('Rishikesh Uttarakhand poles'), orders)).toEqual([]);
    expect(projectPhrase('RDSS Project')).toBeNull();
    expect(projectPhrase('SBPDCL-RDSS')).toBeNull();
  });
  it('client domain only for its own order and window', () => {
    expect(matchThread(t('Hi', '', ['akruti@lccengineering.co.in', 'info@ceebuildcompany.com']), orders)).toEqual([{ orderId: 5, reasons: ['DOMAIN'] }]);
    expect(matchThread(t('Cable offer', '', ['akruti@lccengineering.co.in', 'qc@laserpowerinfra.com']), orders)).toEqual([]);
    expect(matchThread({ ...t('Hi', '', ['akruti@lccengineering.co.in', 'info@ceebuildcompany.com']), lastDate: new Date('2026-01-01') }, orders)).toEqual([]);
  });
});
