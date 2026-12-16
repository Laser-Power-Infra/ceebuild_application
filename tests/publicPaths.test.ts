import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicPath } from '../src/lib/auth/publicPaths';

test('token links, n8n, sign-in and health stay open', () => {
  for (const p of ['/login', '/login/', '/signup', '/api/health', '/api/auth/session', '/api/n8n/po-mails', '/approve/abc', '/client-report/abc', '/vendor-ack/abc', '/api/vendor-ack/abc/photo/1', '/api/session-user']) assert.ok(isPublicPath(p), p);
});
test('every page and file needs a sign-in', () => {
  for (const p of ['/', '/home', '/orders', '/orders/26', '/api/quotation/5', '/api/attachments/x.png', '/api/offers/1/pdf', '/api/drawings/open', '/job-card/1', '/approve', '/approve-x', '/loginx', '/api/healthx', '/client-reports']) assert.ok(!isPublicPath(p), p);
});
