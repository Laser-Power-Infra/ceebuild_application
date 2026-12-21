/**
 * Delivery of scheduled-job results from the app itself (02-12-2026 r2 follow-up: n8n fully out of
 * app-side jobs). For each job that used to hand its text to n8n, this decides whether there is
 * something to send and builds the subject / text; the scheduler then mails it (the app's
 * ceebuild-send-mail helper) and / or WhatsApps it (Evolution helper). Every delivery is behind the job's
 * own `auto_send` (scheduled_jobs, default OFF) and goes to the job's `mail_to` / `whatsapp_to`
 * (default Puja's mail; "ADMINS" = every active Admin user's mail). Pure (tested).
 */

export interface DeliveryConfig {
  autoSend: boolean;
  mailTo: string[];
  whatsappTo: string[];
}

export interface DeliveryPlan {
  send: boolean;
  /** Why nothing is sent (or 'would send' while auto-send is OFF). */
  reason: string | null;
  subject: string;
  text: string;
  /** Shorter WhatsApp text (defaults to text). */
  whatsapp: string;
  /** One WhatsApp message per entry (Puja 21-12-2026: one item = one number = one message). Set: sent instead of `whatsapp`. */
  whatsappItems?: string[];
  mailTo: string[];
  whatsappTo: string[];
}

export const DELIVERABLE_JOBS = ['cash-alert', 'usage-summary-daily', 'usage-summary-weekly', 'enquiry-reminders', 'cockpit-digest', 'growth-daily', 'approvals-report', 'leakage-summary', 'mis-monthly', 'accounts-due-reminders', 'dispatch-tracking', 'pending-inputs-reminder', 'accounts-gaps-monthly'] as const;
export type DeliverableJob = (typeof DELIVERABLE_JOBS)[number];
export const isDeliverable = (k: string): k is DeliverableJob => (DELIVERABLE_JOBS as readonly string[]).includes(k);

/** "a@x.com, b@y.com" / "9198..., 98..." -> list; "ADMINS" kept as a token for the server to expand. */
export function recipientList(v: string | null | undefined): string[] {
  return String(v ?? '')
    .split(/[;,\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

type Any = Record<string, unknown>;
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);

function content(jobKey: DeliverableJob, r: Any): { has: boolean; why?: string; subject: string; text: string; whatsapp?: string; items?: string[]; extraOn?: boolean } {
  switch (jobKey) {
    case 'cash-alert':
      return {
        has: r.alert === true,
        why: 'no week below minimum cash',
        subject: `Ceebuild cash alert – ${String(r.asOf ?? '')}`,
        text: String(r.message ?? '') || `Cash below minimum in ${arr(r.redWeeks).length} week(s) of the 13-week cash flow.`,
        // The Accounts setting CASH_ALERT_AUTO_SEND = 1 (n8n's old switch) also allows the send.
        extraOn: r.send === true,
      };
    case 'usage-summary-daily':
    case 'usage-summary-weekly':
      return { has: true, subject: String(r.subject ?? 'Ceebuild app usage'), text: String(r.text ?? '') };
    case 'accounts-due-reminders':
      return { has: num(r.count) > 0, why: 'nothing due', subject: `Ceebuild accounts due – ${String(r.date ?? '')} (${num(r.overdue)} overdue)`, text: String(r.text ?? '') };
    case 'enquiry-reminders':
      return { has: arr(r.rows).length > 0, why: 'no enquiry needs action', subject: `Ceebuild enquiries needing action – ${num(r.red)} red`, text: String(r.text ?? ''), items: arr(r.items).map((x) => String(x)).filter((x) => x.trim()) };
    case 'cockpit-digest':
      return { has: true, subject: String(r.subject ?? 'Ceebuild daily digest'), text: String(r.whatsapp ?? ''), whatsapp: String(r.whatsapp ?? '') };
    case 'dispatch-tracking': {
      // WP11 r3: internal delay alerts (consignee mails keep TRACKING_MAIL_AUTO_SEND).
      const al = arr(r.delayAlerts) as Any[];
      return { has: al.length > 0, why: 'no dispatch delayed', subject: `Ceebuild dispatch delay alert – ${al.length} vehicle(s)`, text: al.map((x) => String(x.text ?? '')).join('\n') };
    }
    case 'pending-inputs-reminder':
      // r4: the job sends to each owner itself; this is only the summary to Puja (job auto-send).
      return { has: num(r.sent) > 0 || arr(r.outcomes).length > 0, why: String(r.skipped ?? 'no reminder sent'), subject: `Ceebuild pending-input reminders – ${String(r.date ?? '')}`, text: String(r.text ?? '') };
    case 'growth-daily':
      return { has: num(r.quoteFollowups) + num(r.dormant) + num(r.renewals) > 0, why: 'nothing due', subject: `Ceebuild growth – ${String(r.date ?? '')}`, text: String(r.text ?? '') };
    case 'approvals-report': {
      const rows = arr(r.rows) as Any[];
      const lines = rows.map((x) => `${x.approvalType}: approved ${num(x.approved)}, rejected ${num(x.rejected)}, escalated ${num(x.escalated)}, by link ${num(x.viaLink)}${x.avgHours !== null && x.avgHours !== undefined ? `, avg ${num(x.avgHours).toFixed(1)} h` : ''}`);
      return { has: rows.length > 0, why: 'no approvals in the month', subject: `Ceebuild approvals report – ${String(r.month ?? '')}`, text: [`Approvals ${String(r.month ?? '')}`, ...lines].join('\n') };
    }
    case 'leakage-summary': {
      const by = arr(r.byCheck) as Any[];
      const rep = arr(r.repeatParties) as Any[];
      const text = [
        `Leakage & control checks ${String(r.period ?? '')}: ${num(r.total)} flags, ${num(r.open)} open, ${num(r.overdue)} overdue, ${num(r.closed)} closed, ${num(r.escalated)} escalated`,
        ...by.map((x) => `- ${x.code}: ${num(x.count)} (${num(x.open)} open)`),
        ...(rep.length ? ['Repeat parties:', ...rep.map((x) => `- ${x.party}: ${num(x.count)}`)] : []),
      ].join('\n');
      return { has: num(r.total) > 0, why: 'no flags in the month', subject: `Ceebuild leakage summary – ${String(r.period ?? '')}`, text };
    }
    case 'accounts-gaps-monthly':
      // Puja 06-12-2026: monthly Accounts gap summary with ageing / escalation (src/lib/finance/gapMarks.ts).
      return { has: num(r.open) + num(r.marked) > 0, why: 'no open gap', subject: String(r.subject ?? 'Ceebuild accounts gaps'), text: String(r.text ?? '') };
    case 'mis-monthly': {
      if (r.status === 'NOT_DUE') return { has: false, why: `MIS not due (${String(r.due ?? '')})`, subject: '', text: '' };
      if (r.sendAllowed !== true) return { has: false, why: String(r.note ?? 'MIS not locked / commentary not approved – not sent'), subject: '', text: '' };
      const head = String(r.headline ?? '');
      return {
        has: true,
        subject: `Ceebuild MIS – ${String(r.month ?? '')}`,
        text: `${head}\n\nPDF: ${String(r.pdfUrl ?? '')}\nReview: ${String(r.reviewUrl ?? '')}`,
        whatsapp: `${head}\n${String(r.reviewUrl ?? '')}`,
      };
    }
  }
}

export function planDelivery(jobKey: DeliverableJob, result: unknown, cfg: DeliveryConfig): DeliveryPlan {
  const c = content(jobKey, (result ?? {}) as Any);
  const base = { subject: c.subject, text: c.text, whatsapp: c.whatsapp ?? c.text, ...(c.items?.length ? { whatsappItems: c.items } : {}), mailTo: cfg.mailTo, whatsappTo: cfg.whatsappTo };
  if (!c.has) return { ...base, send: false, reason: c.why ?? 'nothing to send' };
  if (!c.text.trim()) return { ...base, send: false, reason: 'empty text' };
  if (!cfg.autoSend && !c.extraOn) return { ...base, send: false, reason: 'auto-send OFF – would send' };
  if (!cfg.mailTo.length && !cfg.whatsappTo.length) return { ...base, send: false, reason: 'no recipient set' };
  return { ...base, send: true, reason: null };
}

export interface DeliverySenders {
  mail(to: string[], subject: string, body: string): Promise<{ ok: boolean; error?: string }>;
  whatsapp(to: string[], text: string): Promise<{ ok: boolean; error?: string }>;
}

/** Send a plan through the given senders; never throws (the outcome goes into the run log). */
export async function executeDelivery(plan: DeliveryPlan, senders: DeliverySenders): Promise<{ status: string; mail?: string; whatsapp?: string }> {
  if (!plan.send) return { status: `not sent: ${plan.reason}` };
  const out: { status: string; mail?: string; whatsapp?: string } = { status: 'sent' };
  if (plan.mailTo.length) {
    const r = await senders.mail(plan.mailTo, plan.subject, plan.text).catch((e: Error) => ({ ok: false, error: e.message }));
    out.mail = r.ok ? `mailed to ${plan.mailTo.join(', ')}` : `mail failed: ${r.error ?? ''}`;
  }
  if (plan.whatsappTo.length) {
    // One message per entry when the job gives its items (each becomes its own outbox row and number).
    const texts = plan.whatsappItems?.length ? plan.whatsappItems : [plan.whatsapp];
    let failed = '';
    for (const t of texts) {
      const r = await senders.whatsapp(plan.whatsappTo, t).catch((e: Error) => ({ ok: false, error: e.message }));
      if (!r.ok) failed = r.error ?? 'not sent';
    }
    out.whatsapp = failed ? `WhatsApp failed: ${failed}` : `WhatsApp to ${plan.whatsappTo.join(', ')}${texts.length > 1 ? ` (${texts.length} messages)` : ''}`;
  }
  if ((out.mail ?? '').includes('failed') || (out.whatsapp ?? '').includes('failed')) out.status = 'partly failed';
  return out;
}
