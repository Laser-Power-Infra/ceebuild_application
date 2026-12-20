import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { prisma } from '@/lib/prisma';
import { diIntimationData, recordDiIntimation } from '@/modules/dispatch/server/dispatchLines';

export const dynamic = 'force-dynamic';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// Dispatch intimation to the client (Puja 20-12-2026): /api/dispatch/intimation?di=<DI id> shows the mail (subject + text over every
// dispatch against the DI, "final" once the DI qty is covered) to copy into the client's DI mail thread, with the attachments link;
// "Mark sent" records where it went (dispatch_intimations, edit log). The app does not mail by itself.
export async function GET(req: Request) {
  const auth = await requireUser(rolesWith('registers.view'));
  if (auth.error) return auth.error;
  const di = Number(new URL(req.url).searchParams.get('di'));
  if (!Number.isSafeInteger(di) || di <= 0) return NextResponse.json({ error: 'DI id missing.' }, { status: 400 });
  try {
    const m = await diIntimationData(di);
    const rec = await prisma.dispatchInstruction.findUnique({ where: { id: di }, select: { intimationTo: true, intimationCc: true } });
    if (new URL(req.url).searchParams.get('format') === 'json') return NextResponse.json(m);
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Dispatch intimation – DI ${esc(m.di.diNo)}</title><style>body{font-family:Arial,sans-serif;font-size:13px;margin:24px;max-width:900px}textarea{width:100%;font:13px Arial}input{width:100%;padding:6px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px;text-align:left}.chip{display:inline-block;padding:2px 8px;border-radius:10px;background:${m.final ? '#d7f2dc' : '#fde9c8'}}</style></head><body>
<h2>Dispatch intimation – DI ${esc(m.di.diNo)} <span class="chip">${m.final ? 'Final – DI fully dispatched' : 'Part – balance pending'}</span></h2>
<p><b>Subject</b><br><input readonly value="${esc(m.subject)}" onclick="this.select()"></p>
<p><b>Mail text</b> (reply-all on the client's DI mail thread)<br><textarea rows="22" readonly onclick="this.select()">${esc(m.body)}</textarea></p>
<p>Attach the documents of each dispatch: ${m.dispatchIds.map((id) => `<a href="/api/dispatch/challan?id=${id}" target="_blank">dispatch #${id}</a> (<a href="/api/dispatch/challan?id=${id}&format=pdf" target="_blank">PDF</a>)`).join(' · ')}</p>
<form method="post"><p><b>Auto-send recipients</b> (the job mails every new dispatch from Puja's Laser mailbox; blank = people on the order's mail thread naming this DI)<br>To <input name="intimationTo" value="${esc(rec?.intimationTo ?? '')}"><br>Cc <input name="intimationCc" value="${esc(rec?.intimationCc ?? '')}"></p><button type="submit" name="action" value="recipients">Save recipients</button></form>
<form method="post"><p><b>Mark sent</b> (only for a mail sent by hand) – to (names / mail ids)<br><input name="sentTo" required placeholder="e.g. Saurav Banerjee + all on the DI thread"></p><p>Mail thread link (optional)<br><input name="mailThread"></p><button type="submit">Mark sent</button></form>
<h3>Recorded intimations</h3><table><tr><th>When</th><th>Kind</th><th>To</th><th>By / note</th></tr>${m.history.map((h) => `<tr><td>${esc(h.sentAt?.toISOString().slice(0, 16).replace('T', ' ') ?? h.createdAt.toISOString().slice(0, 10))}</td><td>${esc(h.kind)} · ${esc(h.status)}</td><td>${esc(h.sentTo)}</td><td>${esc(h.createdBy)}</td></tr>`).join('') || '<tr><td colspan="4">None yet.</td></tr>'}</table>
</body></html>`;
    return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

export async function POST(req: Request) {
  const auth = await requireUser(rolesWith('dispatch.edit'));
  if (auth.error) return auth.error;
  const url = new URL(req.url);
  const di = Number(url.searchParams.get('di'));
  if (!Number.isSafeInteger(di) || di <= 0) return NextResponse.json({ error: 'DI id missing.' }, { status: 400 });
  try {
    const f = await req.formData();
    if (f.get('action') === 'recipients') {
      const to = String(f.get('intimationTo') ?? '').trim() || null, cc = String(f.get('intimationCc') ?? '').trim() || null;
      const old = await prisma.dispatchInstruction.findUnique({ where: { id: di }, select: { intimationTo: true, intimationCc: true } });
      await prisma.dispatchInstruction.update({ where: { id: di }, data: { intimationTo: to, intimationCc: cc } });
      await prisma.editLog.create({ data: { tableName: 'dispatch_instructions', recordId: di, fieldName: 'intimation_to/cc', oldValue: JSON.stringify(old), newValue: JSON.stringify({ to, cc }), userName: auth.user.name } });
      return NextResponse.redirect(new URL(`/api/dispatch/intimation?di=${di}`, url), 303);
    }
    await recordDiIntimation(di, { sentTo: String(f.get('sentTo') ?? ''), mailThread: String(f.get('mailThread') ?? '') }, auth.user.name);
    return NextResponse.redirect(new URL(`/api/dispatch/intimation?di=${di}`, url), 303);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
