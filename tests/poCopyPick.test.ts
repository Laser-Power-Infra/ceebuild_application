import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickPoCopy } from '../src/lib/orders/poCopyPick';

const pdf = (fileName: string) => ({ fileName, mimeType: 'application/pdf' });

test('PO 8100008312: the PO copy, not the inspection call letter or the invoice mail', () => {
  const p = pickPoCopy('8100008312', [
    { messageId: 'ic', subject: 'Inspection_Call_Letter_CCPL_8100008312_02_2026-27', date: '2026-08-01T00:00:00Z', attachments: [pdf('Inspection_Call_Letter_CCPL_8100008312_02.pdf')] },
    { messageId: 'inv', subject: 'Fwd: Invoice rejected by ##LEVEL##', date: '2026-09-01T00:00:00Z', attachments: [pdf('INV 8100008312.pdf')] },
    { messageId: 'po2', subject: 'Fwd: PO - HDG Fabricated Structure - PVVNL-MT', date: '2026-08-13T06:01:07Z', attachments: [pdf('CEEBUILD COMPANY PVT LTD - 8100008312.pdf')] },
    { messageId: 'po1', subject: 'PO - HDG Fabricated Structure - PVVNL-MT', date: '2026-08-13T05:07:07Z', attachments: [pdf('CEEBUILD COMPANY PVT LTD - 8100008312.pdf')] },
  ]);
  assert.equal(p?.messageId, 'po1', 'the original (oldest) mail');
});

test('a PO mail naming the no. with one PDF; nothing for short / unknown nos', () => {
  const m = [{ messageId: 'a', subject: 'Purchase Order 4500123456 – UPCL', date: '2026-01-01', attachments: [pdf('scan001.pdf'), { fileName: 'logo.gif', mimeType: 'image/gif' }] }];
  assert.equal(pickPoCopy('4500123456', m)?.fileName, 'scan001.pdf');
  assert.equal(pickPoCopy('12345', m), null);
  assert.equal(pickPoCopy('4500999999', m), null);
});
