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
  const subject = `Ceebuild cockpit ${fmtD(data.today)}: ${data.actions.length} action(s) (${overdue} overdue), ${red.length} delivery(ies) at risk`;
  const link = (h: string) => `${baseUrl.replace(/\/+$/, '')}${h}`;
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
  const th = (s: string) => `<th style="text-align:left;padding:4px 8px;background:#f1f5f9;font-size:12px">${s}</th>`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:13px;color:#0f172a">
<p>Good morning,</p>
<p><b>${data.actions.length}</b> action(s) for you today – <span style="color:#b91c1c">${overdue} overdue</span>, <span style="color:#b45309">${dueSoon} due within 2 days</span>.
${red.length ? `<b style="color:#b91c1c">${red.length}</b> delivery(ies) will miss the due date.` : 'No delivery is forecast to miss its due date.'}
${flaggedFu.length ? `${flaggedFu.length} follow-up(s) have had no response for 2 working days.` : ''}</p>
<h3 style="margin:16px 0 6px">Actions to be taken</h3>
${data.actions.length ? `<table style="border-collapse:collapse;width:100%">${['Order', 'Action', 'Detail', 'Due', 'Days overdue', ''].map(th).join('')}${actionRows}</table>` : '<p>Nothing pending.</p>'}
<h3 style="margin:16px 0 6px">Deliveries at risk (red)</h3>
${red.length ? `<table style="border-collapse:collapse;width:100%">${['Order', 'Lot', 'Due', 'Forecast', 'Slip (days)', 'Delaying stage'].map(th).join('')}${riskRows}</table>` : '<p>None.</p>'}
<p style="margin-top:16px"><a href="${esc(link('/home'))}">Open the cockpit</a></p>
</div>`;

  const wa = [
    `*Ceebuild – ${fmtD(data.today)}*`,
    `${data.actions.length} action(s): ${overdue} overdue, ${dueSoon} due ≤2 days`,
    ...data.actions.slice(0, 15).map((a) => `${a.tone === 'red' ? '🔴' : a.tone === 'amber' ? '🟠' : '•'} ${a.order}: ${a.action}${a.daysOverdue ? ` (${a.daysOverdue} d overdue)` : a.due ? ` (due ${fmtD(a.due)})` : ''}`),
    data.actions.length > 15 ? `…and ${data.actions.length - 15} more` : '',
    red.length ? `\n*Deliveries at risk:* ${red.length}` : '',
    ...red.slice(0, 10).map((r) => `🔴 ${r.order} ${r.lot}: due ${fmtD(r.due)}, forecast ${fmtD(r.forecast)} (+${r.slipDays} d, ${r.stage ?? '–'})`),
    `\n${link('/home')}`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    date: data.today,
    counts: { actions: data.actions.length, overdue, dueSoon, deliveriesRed: red.length, followUpsFlagged: flaggedFu.length },
    subject,
    html,
    whatsapp: wa,
    actions: data.actions,
    deliveriesRed: red,
    warnings: data.warnings,
  };
}
