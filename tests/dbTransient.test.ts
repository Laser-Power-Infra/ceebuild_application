import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTransientDbError, retryDelays, withConnectRetry } from '../src/lib/db/transient';

test('transient DB errors: recovery mode / too many connections / unreachable', () => {
  assert.equal(isTransientDbError({ code: '57P03', message: 'the database system is in recovery mode' }), true);
  assert.equal(isTransientDbError(new Error('Invalid `prisma.user.findUnique()` invocation:\n\nDatabase error. Code: `57P03`. Message: `the database system is in recovery mode`')), true);
  assert.equal(isTransientDbError({ code: '53300' }), true);
  assert.equal(isTransientDbError({ code: 'ECONNREFUSED' }), true);
  assert.equal(isTransientDbError({ message: 'x', cause: { code: '57P01' } }), true);
  assert.equal(isTransientDbError({ code: 'P1001' }), true);
  // real query errors are not retried
  assert.equal(isTransientDbError({ code: '23505', message: 'duplicate key value violates unique constraint' }), false);
  assert.equal(isTransientDbError(new Error('relation "x" does not exist')), false);
  assert.equal(isTransientDbError(null), false);
});

test('connect retry: doubles the wait within the budget, retries only transient errors', async () => {
  const d = retryDelays(15_000);
  assert.ok(d.reduce((a, b) => a + b, 0) <= 15_000);
  assert.deepEqual(d.slice(0, 4), [500, 1000, 2000, 4000]);
  let n = 0;
  const waits: number[] = [];
  const ok = await withConnectRetry(async () => {
    n++;
    if (n < 3) throw Object.assign(new Error('the database system is in recovery mode'), { code: '57P03' });
    return 'conn';
  }, [10, 20, 40], async (ms) => void waits.push(ms));
  assert.equal(ok, 'conn');
  assert.deepEqual(waits, [10, 20]);
  // a non-transient error is thrown at once
  let m = 0;
  await assert.rejects(withConnectRetry(async () => { m++; throw Object.assign(new Error('password authentication failed'), { code: '28P01' }); }, [10, 20], async () => {}));
  assert.equal(m, 1);
  // gives up after the budget
  let k = 0;
  await assert.rejects(withConnectRetry(async () => { k++; throw Object.assign(new Error('x'), { code: '57P03' }); }, [1, 1], async () => {}));
  assert.equal(k, 3);
});

test('isReadOnlySql: only plain reads may be re-run after a dropped connection', async () => {
  const { isReadOnlySql } = await import('../src/lib/db/transient');
  assert.equal(isReadOnlySql('SELECT "public"."orders"."id", "updated_at" FROM "public"."orders" WHERE 1=1'), true);
  assert.equal(isReadOnlySql('  with x as (select 1) select * from x'), true);
  assert.equal(isReadOnlySql('INSERT INTO t VALUES (1) RETURNING id'), false);
  assert.equal(isReadOnlySql('WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d'), false);
  assert.equal(isReadOnlySql('SELECT * FROM t WHERE id = 1 FOR UPDATE'), false);
  assert.equal(isReadOnlySql("SELECT nextval('s')"), false);
  assert.equal(isReadOnlySql('UPDATE t SET a = 1'), false);
});
