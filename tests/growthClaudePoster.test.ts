import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POSTER_BRAND, buildClaudePosterRequest, claudeCostRs, claudeEstimateRs, embedPhoto, generateClaudePosters, parsePosterSvgs, posterDims, sanitizeSvg, svgText, type PosterMessagesCreate } from '../src/lib/growth/posterSvg';
import { complianceCheck } from '../src/lib/growth/social';

const brand = { tagline: 'Strong steel, on time', phone: '033 1234', email: null, website: null, primaryColor: '#0f3d7a', textColor: '#fff' };
const set = { model: 'claude-sonnet-5-5', maxTokens: 16000, usdPerMTokIn: 3, usdPerMTokOut: 15, usdInr: 85 };

test('poster size maps to square / portrait / landscape canvas', () => {
  assert.deepEqual(posterDims('1024x1024'), { w: 1080, h: 1080, shape: 'square' });
  assert.equal(posterDims('1024x1536').shape, 'portrait');
  assert.equal(posterDims('1536x1024').h, 675);
  assert.equal(posterDims('weird').w, 1080);
});

test('Claude poster request: brand only Ceebuild Company (P) Ltd., options capped, cost from tokens', () => {
  const r = buildClaudePosterRequest({ purpose: 'GENERIC', brief: 'Lattice towers for RDSS', options: 7, hasPhoto: false }, brand, '1024x1024', set);
  assert.equal(r.provider, 'CLAUDE');
  assert.equal(r.options, 3);
  assert.match(r.system, /Ceebuild Company \(P\) Ltd\./);
  assert.match(r.system, /never any client/);
  assert.match(r.system, /No photographs/);
  assert.match(r.system, /width="1080" height="1080"/);
  assert.equal(claudeCostRs(1_000_000, 0, set), 255);
  assert.equal(claudeCostRs(0, 100_000, set), 127.5);
  assert.ok(claudeEstimateRs(r, set) > 0);
  const p = buildClaudePosterRequest({ purpose: 'OUR_WORK', brief: 'Dispatch of gantry', options: 2, hasPhoto: true }, brand, '1024x1536', set);
  assert.match(p.system, /href="PHOTO"/);
  assert.equal(p.dims.h, 1350);
});

test('SVG sanitiser removes script, handlers, external refs; keeps #ids and photo placeholder', () => {
  const dirty = `junk <svg width="10" onload="alert(1)"><script>alert(2)</script><style>@import url(http://x/f.css);</style>
    <foreignObject><div>x</div></foreignObject><a href="https://evil.example"><text x="1" y="2" onclick="x()">Hi &amp; bye</text></a>
    <image href="https://evil.example/a.png"/><image xlink:href="PHOTO" x="0"/><use href="#g"/><rect fill="url(#g)" style="background:url(http://x/y.png)"/>
    <animate attributeName="href" to="javascript:alert(1)"/><set attributeName="x" to="1"/></svg> trailing`;
  const s = sanitizeSvg(dirty, { w: 1080, h: 1080 })!;
  assert.ok(s.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080"'));
  assert.ok(s.endsWith('</svg>'));
  for (const bad of ['<script', 'onload', 'onclick', 'foreignObject', 'evil.example', 'http://x', '<style', '@import', 'javascript', '<animate', '<set']) assert.ok(!s.includes(bad), bad);
  assert.match(s, /href="#g"/);
  assert.match(s, /href="PHOTO"/);
  assert.match(s, /fill="url\(#g\)"/);
  assert.equal(svgText(s), 'Hi & bye');
  assert.equal(sanitizeSvg('no svg here', { w: 1, h: 1 }), null);
});

test('photo embedding: placeholder replaced by data URI, else background; removed without photo', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080"><image href="PHOTO" x="0" y="0" width="10" height="10"/><text>x</text></svg>';
  const photo = { contentType: 'image/jpeg', base64: 'QUJD' };
  assert.match(embedPhoto(svg, photo, { w: 1080, h: 1080 }), /href="data:image\/jpeg;base64,QUJD"/);
  assert.ok(!embedPhoto(svg, null, { w: 1080, h: 1080 }).includes('<image'));
  const bg = embedPhoto('<svg xmlns="http://www.w3.org/2000/svg"><text>x</text></svg>', photo, { w: 1080, h: 1080 });
  assert.match(bg, /^<svg[^>]*><image href="data:image\/jpeg/);
});

test('parse answer: JSON array, fenced JSON, or loose <svg> blocks', () => {
  assert.equal(parsePosterSvgs('["<svg>a</svg>","<svg>b</svg>"]').length, 2);
  assert.equal(parsePosterSvgs('```json\n[{"svg":"<svg>a</svg>"}]\n```').length, 1);
  assert.equal(parsePosterSvgs('Here: <svg x="1">a</svg> and <svg>b</svg>').length, 2);
  assert.deepEqual(parsePosterSvgs('nothing'), []);
});

test('generate with a mocked Messages API (no real call); compliance on the SVG text', async () => {
  const calls: unknown[] = [];
  const good = `<svg xmlns="http://www.w3.org/2000/svg"><text>Towers that last</text><text>${POSTER_BRAND}</text></svg>`;
  const bad = `<svg xmlns="http://www.w3.org/2000/svg"><text>Built for Acme Power Ltd</text><text>${POSTER_BRAND}</text></svg>`;
  const create: PosterMessagesCreate = async (p) => {
    calls.push(p);
    return { content: [{ type: 'text', text: JSON.stringify([good, bad, good]) }], usage: { input_tokens: 1200, output_tokens: 5000 }, model: 'claude-sonnet-5-5', stop_reason: 'end_turn' };
  };
  const r = buildClaudePosterRequest({ purpose: 'OUR_WORK', brief: 'Our dispatch', options: 2, hasPhoto: true }, brand, '1024x1024', set);
  const out = await generateClaudePosters(create, r, { contentType: 'image/jpeg', base64: 'QUJD' });
  assert.equal(calls.length, 1);
  const sent = calls[0] as { messages: { content: { type: string }[] }[]; max_tokens: number };
  assert.equal(sent.messages[0].content[0].type, 'image');
  assert.equal(sent.max_tokens, 16000);
  assert.equal(out.svgs.length, 2);
  assert.equal(out.outputTokens, 5000);
  const check = (svg: string) => complianceCheck({ platform: 'LINKEDIN', body: svgText(sanitizeSvg(svg, r.dims)!), clientNames: ['Acme Power Ltd'], referenceAllowed: [], banned: ['laser'], brandName: POSTER_BRAND });
  assert.deepEqual(check(out.svgs[0]), []);
  assert.equal(check(out.svgs[1])[0].code, 'CLIENT_NAME');
});
