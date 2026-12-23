import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstStored } from '../src/lib/fileRead';

const has = (v: string) => async () => v;
const none = async () => null;
const down = async (): Promise<string | null> => {
  throw new Error('ETIMEDOUT');
};

test('file read: every store answered and none has the file = missing, not an outage', async () => {
  assert.deepEqual(await firstStored([none, false, none]), { file: null, failed: false });
});

test('file read: a store that could not be read and no copy elsewhere = outage (never "File missing – upload again")', async () => {
  const failedAt: number[] = [];
  assert.deepEqual(await firstStored([none, down, none], (i) => failedAt.push(i)), { file: null, failed: true });
  assert.deepEqual(failedAt, [1]);
});

test('file read: the first store that has the file wins, also after a store that is down; later stores are not asked', async () => {
  let asked = 0;
  const later = async () => (asked++, 'late');
  assert.equal((await firstStored([down, has('minio'), later])).file, 'minio');
  assert.equal((await firstStored([has('drive'), later])).failed, false);
  assert.equal(asked, 0);
});
