import 'server-only';
import { prisma } from '@/lib/prisma';
import { orderClientLabel } from '@/lib/orders/clientRef';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { callN8n } from '@/lib/n8n';
import { putObject, s3Configured } from '@/lib/s3';
import { mailGuard } from '@/modules/bomCheck/server/mail';
import { MAIL_FROM } from '@/modules/inspection/server/calls';
import { qcOverview } from '@/modules/satya/server/qc';
import { qcPdfFileName, renderQcPdf, type QcPdfData } from '@/lib/tmpl/qcPdf';
import { getTmplSettings } from './settings';

/**
 * SAT-04 "Email PDF": the QC summary of an order rendered server-side (pdf-lib) and mailed through the
 * app's send-mail helper (n8n "ceebuild-send-mail", same as inspection calls). tmpl_settings.qc_email_auto_send
 * is OFF by default: the mail is then only a DRAFT (logged in qc_email_sends with the PDF), never sent.
 * Tests / dev never mail (mailGuard).
 */

const istNow = () => new Date(Date.now() + 330 * 60_000).toISOString().replace('T', ' ').slice(0, 16);

export async function qcPdfData(orderId: number): Promise<QcPdfData> {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { poNumber: true, client: true, state: true, project: true, endClient: true, scheme: true, poDate: true, docket: { select: { partyName: true } } } });
  if (!o) throw new UserError('Order not found.');
  const ov = await qcOverview(orderId);
  const t = ov.tiles;
  return {
    poNumber: o.poNumber,
    client: orderClientLabel(o),
    generatedAt: istNow(),
    tiles: [
      { label: 'Checks due', value: String(t.checksDue) },
      { label: 'Checks done', value: String(t.checksDone) },
      { label: 'NCRs open', value: String(t.ncrsOpen) },
      { label: "Flags 'TO BE ARRANGED'", value: String(t.flags) },
      { label: 'Lots awaiting 4.1 release', value: String(t.awaiting41) },
      { label: 'Ready for inspection offer', value: String(t.readyOffer) },
    ],
    summary: ov.summary.map((s) => [s.poNumber, s.item, s.stage, s.required, s.checked, s.pass, s.ncr, s.flags]),
    lots: ov.lots.map((l) => [`${l.lot}${l.heatNo ? ` / ${l.heatNo}` : ''}`, l.tcRoute, l.grade, l.chemical, l.mechanical, l.status]),
  };
}

export async function qcPdf(orderId: number): Promise<{ fileName: string; bytes: Uint8Array }> {
  const d = await qcPdfData(orderId);
  return { fileName: qcPdfFileName(d.poNumber, d.generatedAt.slice(0, 10)), bytes: await renderQcPdf(d) };
}

const emails = (v: unknown) =>
  String(v ?? '')
    .split(/[;,\s]+/)
    .map((x) => x.trim().toLowerCase())
    .filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));

/** Email PDF: always a logged draft with the PDF; sent only when auto-send is ON and mail is set up. */
export async function emailQcPdf(orderId: number, input: Record<string, unknown>, user: AuthUser) {
  const s = await getTmplSettings();
  const to = emails(input.to).length ? emails(input.to) : emails(s.qcEmailTo);
  const { fileName, bytes } = await qcPdf(orderId);
  const o = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { poNumber: true } });
  const subject = `CEEBUILD : QC summary – ${o.poNumber}`;
  const body = ['Dear Sir / Madam,', '', `Please find attached the QC summary (checks, NCRs and RM lots) for PO ${o.poNumber}.`, '', 'Thanking you,', 'For Ceebuild Company Private Limited'].join('\n');
  let fileKey: string | null = null;
  if (s3Configured) {
    fileKey = `qc-email/${orderId}/${Date.now().toString(36)}_${fileName}`;
    try {
      await putObject(fileKey, Buffer.from(bytes), 'application/pdf');
    } catch {
      fileKey = null;
    }
  }
  let status = 'DRAFT';
  let error: string | null = s.qcEmailAutoSend ? null : 'auto-send OFF (tmpl_settings) – draft only';
  if (s.qcEmailAutoSend) {
    const guard = mailGuard();
    if (guard) error = guard;
    else if (!to.length) error = 'no recipient (QC Email PDF recipients in settings)';
    else {
      try {
        const res = await callN8n<{ ok?: boolean; error?: string }>(
          'ceebuild-send-mail',
          { from: MAIL_FROM, to, cc: [], subject, body, attachments: [{ fileName, mimeType: 'application/pdf', base64: Buffer.from(bytes).toString('base64') }], ref: { kind: 'QC_SUMMARY', orderId, poNumber: o.poNumber } },
          AbortSignal.timeout(60_000),
        );
        if (res && res.ok !== false) status = 'SENT';
        else {
          status = 'FAILED';
          error = res?.error ?? 'mail refused';
        }
      } catch (e) {
        status = 'FAILED';
        error = (e as Error).message.slice(0, 300);
      }
    }
  }
  const row = await prisma.qcEmailSend.create({ data: { orderId, toEmails: to.join(', ') || null, subject, body, fileName, fileKey, status, error, createdByName: user.name, sentAt: status === 'SENT' ? new Date() : null } });
  await prisma.editLog.create({ data: { tableName: 'qc_email_sends', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, to, status, error }), ...auditUser(user) } });
  return { id: row.id, status, error, to };
}

export async function qcEmailLog(orderId: number) {
  const rows = await prisma.qcEmailSend.findMany({ where: { orderId }, orderBy: { id: 'desc' }, take: 10 });
  return rows.map((r) => ({ id: r.id, to: r.toEmails, status: r.status, error: r.error, fileName: r.fileName, by: r.createdByName, at: r.createdAt.toISOString() }));
}
