import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyTargetOf } from '../src/lib/registers/copyTarget';

test('copy target from steel-gap refs', () => {
  assert.deepEqual(copyTargetOf('inv:12'), { register: 'invoice', label: 'Our invoice', entryId: 12 });
  assert.equal(copyTargetOf('ts:9')?.register, 'tsale');
  assert.equal(copyTargetOf('sc:3')?.register, 'scrap');
  assert.equal(copyTargetOf('tsc:4')?.register, 'tscrap');
  assert.equal(copyTargetOf('rc:4'), null);
  assert.equal(copyTargetOf(null), null);
  assert.equal(copyTargetOf('ts:0'), null);
});
