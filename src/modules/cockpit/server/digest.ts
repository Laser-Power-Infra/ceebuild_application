import 'server-only';
import { cockpitData } from './cockpit';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fmtD = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }) : '–');

/**
 * Daily 9 am digest (Puja msg 10/12): "Actions to be taken" + red deliveries, as mail HTML and a
 * WhatsApp text. n8n calls /api/n8n/cockpit-digest and sends both (the workflow is set up in n8n).
 */
export async function cockpitDigest(baseUrl: string) {
  const data = await cockpitData({ money: true, admin: false });
  const red = data.deliveries.filter((d) => d.status === 'red');
  const overdue = data.actions.filter((a) => a.tone === 'red').length;
  const dueSoon = data.actions.filter((a) => a.tone === 'amber').length;
  const flaggedFu = data.followUps.filter((f) => f.flagged);
  // New sources (02-12-2026): mails, approval register, QA, receivables, calibration, outside job work, contractor documents.
  const by = (p: string) => data.actions.filter((a) => a.key.startsWith(p)).length;
  const fby = (p: string) => data.followUps.filter((f) => f.key.startsWith(p));
  const sections = {
    mailsAwaitingReply: by('mail:'),
    approvalCommentsToAnswer: by('regans:'),
    qaBlockingInspection: by('qa:'),
    receivablesOverdue: by('recv:') + by('flag:INVOICE_OVERDUE'),
    calibrationOverdue: by('calib:'),
    approvalsPending: fby('reg:').length,
    approvalsPendingOver3Wd: fby('reg:').filter((f) => f.flagged).length,
    outsideJobOverdue: fby('ojc:').length,
    contractorDocsExpiring: fby('comp:').length,
  };
  const kpi = Object.fromEntries(data.kpis.map((k) => [k.key, { label: k.label, value: k.value, sub: k.sub ?? null }]));
  const fmtRs = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `Rs ${Math.round(v).toLocaleString('en-IN')}`);
  const subject = `Ceebuild cockpit ${fmtD(data.today)}: ${data.actions.length} action(s) (${overdue} overdue), ${red.length} delivery(ies) at risk`;
  const link = (h: string) => (/^https?:/.test(h) ? h : `${baseUrl.replace(/\/+$/, '')}${h}`);
  const tone = (t: string) => (t === 'red' ? '#b91c1c' : t === 'amber' ? '#b45309' : '#334155');

  const actionRows = data.actions
    .map(
      (a) => `<tr>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(a.order)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0;color:${tone(a.tone)};font-weight:600">${esc(a.action)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0;color:#475569">${esc(a.detail)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0;white-space:nowrap">${fmtD(a.due)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0;text-align:right;color:${tone(a.tone)}">${a.daysOverdue || ''}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0"><a href="${esc(link(a.href))}">${esc(a.button)}</a></td>
</tr>`,
    )
    .join('');
  const riskRows = red
    .map(
      (r) => `<tr>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(r.order)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(r.lot)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${fmtD(r.due)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${fmtD(r.forecast)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0;color:#b91c1c;text-align:right">${r.slipDays ?? ''}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(r.stage ?? '–')}</td>
</tr>`,
    )
    .join('');
  const fuRows = flaggedFu
    .map(
      (f) => `<tr>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(f.who)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(f.order)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(f.what)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0;white-space:nowrap">${fmtD(f.sentOn)}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0;text-align:right">${f.daysPending ?? ''}</td>
  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0"><a href="${esc(f.threadUrl ?? link(f.href))}">Follow up</a></td>
</tr>`,
    )
    .join('');
  const th = (s: string) => `<th style="text-align:left;padding:4px 8px;background:#f1f5f9;font-size:12px">${s}</th>`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:13px;color:#0f172a">
<p>Good morning,</p>
<p><b>${data.actions.length}</b> action(s) for you today – <span style="color:#b91c1c">${overdue} overdue</span>, <span style="color:#b45309">${dueSoon} due within 2 days</span>.
${red.length ? `<b style="color:#b91c1c">${red.length}</b> delivery(ies) will miss the due date.` : 'No delivery is forecast to miss its due date.'}
${flaggedFu.length ? `${flaggedFu.length} follow-up(s) have had no response for 2 working days.` : ''}</p>
<p style="color:#475569">Receivable ${fmtRs(kpi.receivable?.value)} (${esc(kpi.receivable?.sub ?? '')}) · Payable ${fmtRs(kpi.payable?.value)} (${esc(kpi.payable?.sub ?? '')}) · Net ${fmtRs(kpi.net?.value)}<br/>
Mails awaiting our reply: ${sections.mailsAwaitingReply} · Client comments to answer: ${sections.approvalCommentsToAnswer} · QA items blocking an inspection offer: ${sections.qaBlockingInspection} order(s) · Overdue receivables: ${sections.receivablesOverdue} · Calibration overdue: ${sections.calibrationOverdue}<br/>
Documents awaiting client approval: ${sections.approvalsPending} (${sections.approvalsPendingOver3Wd} over 3 working days) · Outside job work overdue: ${sections.outsideJobOverdue} · Contractor documents expiring: ${sections.contractorDocsExpiring}</p>
<h3 style="margin:16px 0 6px">Actions to be taken</h3>
${data.actions.length ? `<table style="border-collapse:collapse;width:100%">${['Order', 'Action', 'Detail', 'Due', 'Days overdue', ''].map(th).join('')}${actionRows}</table>` : '<p>Nothing pending.</p>'}
<h3 style="margin:16px 0 6px">Deliveries at risk (red)</h3>
${red.length ? `<table style="border-collapse:collapse;width:100%">${['Order', 'Lot', 'Due', 'Forecast', 'Slip (days)', 'Delaying stage'].map(th).join('')}${riskRows}</table>` : '<p>None.</p>'}
<h3 style="margin:16px 0 6px">Follow-ups flagged (no response)</h3>
${flaggedFu.length ? `<table style="border-collapse:collapse;width:100%">${['Who', 'Order', 'What', 'Sent on', 'Days pending', ''].map(th).join('')}${fuRows}</table>` : '<p>None.</p>'}
<p style="margin-top:16px"><a href="${esc(link('/home'))}">Open the cockpit</a></p>
</div>`;

  const wa = [
    `*Ceebuild – ${fmtD(data.today)}*`,
    `${data.actions.length} action(s): ${overdue} overdue, ${dueSoon} due ≤2 days`,
    `Receivable ${fmtRs(kpi.receivable?.value)} · Payable ${fmtRs(kpi.payable?.value)} · Net ${fmtRs(kpi.net?.value)}`,
    `Mails to reply ${sections.mailsAwaitingReply} · Comments to answer ${sections.approvalCommentsToAnswer} · QA blocking offer ${sections.qaBlockingInspection} · Calibration overdue ${sections.calibrationOverdue}`,
    `Approvals pending ${sections.approvalsPending} (${sections.approvalsPendingOver3Wd} >3 wd) · Outside job overdue ${sections.outsideJobOverdue} · Contractor docs expiring ${sections.contractorDocsExpiring}`,
    ...data.actions.slice(0, 15).map((a) => `${a.tone === 'red' ? '🔴' : a.tone === 'amber' ? '🟠' : '•'} ${a.order}: ${a.action}${a.daysOverdue ? ` (${a.daysOverdue} d overdue)` : a.due ? ` (due ${fmtD(a.due)})` : ''}`),
    data.actions.length > 15 ? `…and ${data.actions.length - 15} more` : '',
    red.length ? `\n*Deliveries at risk:* ${red.length}` : '',
    ...red.slice(0, 10).map((r) => `🔴 ${r.order} ${r.lot}: due ${fmtD(r.due)}, forecast ${fmtD(r.forecast)} (+${r.slipDays} d, ${r.stage ?? '–'})`),
    flaggedFu.length ? `\n*Follow-ups flagged:* ${flaggedFu.length}` : '',
    ...flaggedFu.slice(0, 10).map((f) => `⚠ ${f.who} – ${f.order}: ${f.what}${f.daysPending !== null ? ` (${f.daysPending} d)` : ''}`),
    `\n${link('/home')}`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    date: data.today,
    counts: { actions: data.actions.length, overdue, dueSoon, deliveriesRed: red.length, followUpsFlagged: flaggedFu.length, ...sections },
    kpis: kpi,
    subject,
    html,
    whatsapp: wa,
    actions: data.actions,
    deliveriesRed: red,
    followUps: data.followUps,
    warnings: data.warnings,
  };
}
