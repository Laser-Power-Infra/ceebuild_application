import test from 'node:test';
import assert from 'node:assert/strict';
import { sectionText } from '../src/lib/sectionText';

test('section text: a pipe key reads as a name, other sections stay as they are', () => {
  assert.equal(sectionText('GIPIPEDIA115OUTER100NB(MEDIUM/CLASSB:45)'), 'GI pipe 100 NB (OD 115, medium)');
  assert.equal(sectionText('ISMC 75x40'), 'ISMC 75x40');
});
