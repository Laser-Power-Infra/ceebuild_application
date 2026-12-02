import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeQr, qrSvg, rsDivisor, rsRemainder } from '../src/lib/qr';

// Reference matrices from the segno encoder (byte mode, level M, forced mask; spec padding), as SHA-1
// of the module rows ("1" = dark), version and mask given.
const REF: [string, number, number, string][] = [
  ['https://ceebuild.gmdalui.co.in/production/daily?line=123', 0, 4, '3ec504340209aec65aba9c54ca01c75b54bd130f'],
  ['PC-261202-001', 0, 1, 'e50f6532d30afdbf175dbd20541ba2957e92c77e'],
  ['https://ceebuild.gmdalui.co.in/production/daily?card=PC-261202-001&line=98765&x=abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz', 0, 8, 'fbbd14eae68e451bd827e544a97a368ff7d78829'],
  [`https://ceebuild.gmdalui.co.in/production/daily?card=PC-261202-001&line=98765&${'z'.repeat(120)}`, 5, 10, 'e5183d0854507878e361810be6db4535adde31a8'],
  ['A'.repeat(30), 7, 3, '353d6ea8265d4492d105bda58c4a3cdb9cd67016'],
];

test('Reed-Solomon: HELLO WORLD 1-M error correction codewords', () => {
  const d = [0x20, 0x5b, 0x0b, 0x78, 0xd1, 0x72, 0xdc, 0x4d, 0x43, 0x40, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11];
  assert.deepEqual(rsRemainder(d, rsDivisor(10)), [0xc4, 0x23, 0x27, 0x77, 0xeb, 0xd7, 0xe7, 0xe2, 0x5d, 0x17]);
});

test('QR matrices equal the reference encoder (versions 1-10, version info, several masks)', () => {
  for (const [text, mask, ver, sha] of REF) {
    const q = encodeQr(text, mask);
    assert.equal(q.version, ver, text);
    const rows = q.modules.map((r) => r.map((c) => (c ? '1' : '0')).join('')).join('');
    assert.equal(createHash('sha1').update(rows).digest('hex'), sha, `${text} mask ${mask}`);
  }
});

test('auto mask, svg, too long', () => {
  const q = encodeQr('https://ceebuild.gmdalui.co.in/production/daily?card=PC-261202-001&line=123');
  assert.ok(q.mask >= 0 && q.mask <= 7);
  assert.match(qrSvg('PC-1'), /^<svg .*<\/svg>$/);
  assert.throws(() => encodeQr('x'.repeat(400)), /too long/);
});
