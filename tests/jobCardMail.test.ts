import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ATTACH_MAX_TOTAL_BYTES, JOBCARD_MAIL_FROM, jobCardBody, jobCardSubject, mailContentHash, pickRecipient, planAttachments, type FileIn, type UserRow } from '../src/lib/mail/jobCardMail';

const u = (id: number, name: string, role: string, email: string | null, isActive = true, username = `user${id}`): UserRow => ({ id, name, username, email, role, isActive });

test('recipient: the one active Production / Factory Tanmay', () => {
  const r = pickRecipient([u(1, 'Tanmay Prakash', 'Production', 'tanmay@ceebuild.example'), u(2, 'Tanmaym', 'Accounts', 'acc@x.example'), u(3, 'Tanmay old', 'Production', 'old@x.example', false)], null);
  assert.equal(r.to, 'tanmay@ceebuild.example');
  assert.equal(r.source, 'USERS');
  assert.deepEqual(r.cc, []);
  assert.equal(r.error, null);
});

test('recipient: multi-role login and e-mail username count', () => {
  const r = pickRecipient([u(1, 'Tanmay', 'Production+QC', null, true, 'Tanmay@Ceebuild.example')], {});
  assert.equal(r.to, 'tanmay@ceebuild.example');
});

test('recipient: none or several = input to= needed', () => {
  assert.equal(pickRecipient([], null).to, null);
  assert.match(pickRecipient([], null).error ?? '', /to=<email>/);
  const two = pickRecipient([u(1, 'Tanmay A', 'Production', 'a@x.example'), u(2, 'Tanmay B', 'Factory', 'b@x.example')], null);
  assert.equal(two.to, null);
  assert.match(two.error ?? '', /2 active/);
  const noMail = pickRecipient([u(1, 'Tanmay', 'Production', null)], null);
  assert.match(noMail.error ?? '', /no mail address/);
});

test('recipient: input to= / cc= only, nothing else', () => {
  const r = pickRecipient([u(1, 'Tanmay A', 'Production', 'a@x.example'), u(2, 'Tanmay B', 'Production', 'b@x.example')], { to: 'B@x.example', cc: 'c@x.example; b@x.example' });
  assert.equal(r.to, 'b@x.example');
  assert.equal(r.source, 'INPUT');
  assert.deepEqual(r.cc, ['c@x.example']);
  assert.match(pickRecipient([], { to: 'a@x.example, b@x.example' }).error ?? '', /exactly one/);
  assert.match(pickRecipient([], { to: 'not-a-mail' }).error ?? '', /exactly one/);
  assert.match(pickRecipient([u(1, 'Tanmay', 'Production', 'a@x.example')], { cc: 'bad' }).error ?? '', /cc=/);
});

const f = (fileName: string, sizeBytes: number, kind: FileIn['kind'] = 'PART_DRAWING'): FileIn => ({ fileName, sizeBytes, kind, link: `https://app/${fileName}`, ref: fileName });

test('attachments: cards first, within the limit, rest as links, duplicates once', () => {
  const p = planAttachments([f('M1.pdf', 400), f('PC-1.pdf', 500, 'JOB_CARD'), f('m1.pdf', 400), f('BIG.pdf', 2000), f('M2.pdf', 50), f('EMPTY.pdf', 0)], 1000);
  assert.deepEqual(p.attach.map((x) => x.fileName), ['PC-1.pdf', 'M1.pdf', 'M2.pdf']);
  assert.deepEqual(p.linked.map((x) => x.fileName), ['BIG.pdf', 'EMPTY.pdf']);
  assert.equal(p.attachBytes, 950);
  assert.ok(ATTACH_MAX_TOTAL_BYTES <= 12 * 1024 * 1024, 'stays under the n8n 16 MB webhook body after base64');
});

test('body / subject: no card = said so, business refs, signed by Puja; hash stable', () => {
  const plan = planAttachments([f('PartDrawing_A1.pdf', 2048)]);
  const t = { poNumber: 'PO AWAITED – ADV-33SETS', docketNo: 'CEE-000542', orderNote: 'Assam DTR fencing, 33 sets', cards: [], marks: [{ mark: 'A1', drawing: 'CB/CEE-000542/PD rev 0', approvedDrawing: 'RDSS/ASSAM/22' }], noCardReason: 'its BOM Rev 3 is still DRAFT', plan };
  const body = jobCardBody(t);
  assert.match(body, /^Dear Tanmay,/);
  assert.match(body, /No production job card has been made yet for order PO AWAITED – ADV-33SETS \(docket CEE-000542, Assam DTR fencing, 33 sets\)/);
  assert.match(body, /A1: CB\/CEE-000542\/PD rev 0 \(approved drawing RDSS\/ASSAM\/22\)/);
  assert.match(body, /PartDrawing_A1\.pdf \(2 KB\)/);
  assert.match(body, /Regards,\nPuja Agarwal$/);
  assert.equal(jobCardSubject(t), 'Part drawings (no job card yet) – PO AWAITED – ADV-33SETS – CEE-000542');
  const withCard = jobCardBody({ ...t, cards: [{ cardNo: 'PC-0912-01', date: '10-12-2026', status: 'DRAFT', marks: 'A1 66 pcs', pcs: 66, machines: 'SH-1 (shearing)' }] });
  assert.match(withCard, /Job cards:\n- PC-0912-01 dated 10-12-2026 \(DRAFT\): A1 66 pcs – 66 pcs – machine SH-1 \(shearing\)/);
  const m = { from: JOBCARD_MAIL_FROM, to: 'a@x.example', cc: [], subject: 's', body, attach: plan.attach };
  assert.equal(mailContentHash(m), mailContentHash({ ...m, to: 'A@X.example' }));
  assert.notEqual(mailContentHash(m), mailContentHash({ ...m, cc: ['c@x.example'] }));
});
