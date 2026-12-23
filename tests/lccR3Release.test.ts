import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { LCC_R3_RELEASE_PDF } from '../src/modules/maintenance/server/lccR3ReleaseFiles';
import { LCC_R3_REV2_PDF } from '../src/modules/maintenance/server/lccR3Rev2Files';

test('LCC R3 release: 9 PDFs open; the set has the register + 8 sheets, each mark one page', async () => {
  const keys = Object.keys(LCC_R3_RELEASE_PDF);
  assert.deepEqual(keys.sort(), ['ft400', 'ft475', 'la1', 'ls10', 'p4p1', 'p4p21', 'p4p5', 'p8p1', 'set']);
  for (const k of keys) {
    const n = (await PDFDocument.load(Buffer.from(LCC_R3_RELEASE_PDF[k], 'base64'))).getPageCount();
    assert.equal(n, k === 'set' ? 9 : 1, k);
  }
});

test('LCC R3 release rev 2: the 9 PDFs + 4 gussets; the set has 13 sheets', async () => {
  assert.deepEqual(Object.keys(LCC_R3_REV2_PDF).sort(), [...Object.keys(LCC_R3_RELEASE_PDF), 'p4p2', 'p4p37', 'p8p2', 'p8p3'].sort());
  for (const k of Object.keys(LCC_R3_REV2_PDF)) {
    const n = (await PDFDocument.load(Buffer.from(LCC_R3_REV2_PDF[k], 'base64'))).getPageCount();
    assert.equal(n, k === 'set' ? 13 : 1, k);
  }
});
