import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { LCC_R3_RELEASE_PDF } from '../src/modules/maintenance/server/lccR3ReleaseFiles';

test('LCC R3 release: 9 PDFs open; the set has the register + 8 sheets, each mark one page', async () => {
  const keys = Object.keys(LCC_R3_RELEASE_PDF);
  assert.deepEqual(keys.sort(), ['ft400', 'ft475', 'la1', 'ls10', 'p4p1', 'p4p21', 'p4p5', 'p8p1', 'set']);
  for (const k of keys) {
    const n = (await PDFDocument.load(Buffer.from(LCC_R3_RELEASE_PDF[k], 'base64'))).getPageCount();
    assert.equal(n, k === 'set' ? 9 : 1, k);
  }
});
