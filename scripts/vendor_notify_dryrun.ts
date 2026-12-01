// Dry run of the vendor discrepancy notification (Puja 01-12-2026): a SAMPLE receipt (not saved)
// against the LCC plate lines ordered to Bineet is checked and every message is rendered – e-mail,
// WhatsApp template, 24 h reminder, GM flag, debit note mail + PDF – into a Markdown file. Nothing is
// written to the database and nothing is sent.
//
// Run: node --env-file=.env --conditions=react-server --import tsx scripts/vendor_notify_dryrun.ts <out.md>

import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../src/lib/prisma';
import { evaluateReceipt } from '../src/modules/vendor/server/notices';
import { leaksIn, renderDebitNoteEmail, renderFlagEmail, renderNoticeEmail, renderWhatsApp } from '../src/lib/vendor/messages';
import { renderDebitNotePdf } from '../src/lib/vendor/debitNotePdf';
import { notifyBlockedReason, COMPANY } from '../src/modules/vendor/server/notices';
import { getNotifySettings } from '../src/modules/vendor/server/master';

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error('output .md path required');
  const ind = await prisma.rmIndent.findFirst({ where: { remarks: { contains: 'PLATES-BINEET-30-11-2026' } }, include: { lines: true } });
  if (!ind) throw new Error('LCC plate indent not loaded');
  const vendor = await prisma.partyMaster.findFirstOrThrow({ where: { name: 'Bineet Enterprise' } });
  const line = (k: string, l: number) => ind.lines.find((x) => x.sectionKey === k && x.barLengthMm === l)!;
  let id = -1;
  const lot = (sectionKey: string, label: string, ordered: number, measured: number, nos: number, wtKg: number | null, mapping: string | null = null, lineId: number | null = null) => ({
    id: id--,
    sectionKey,
    sectionLabel: label,
    orderedLengthMm: ordered,
    measuredLengthMm: measured,
    nos,
    wtKg,
    indentLineId: lineId,
    mappingDecision: mapping,
    mappingDebit: null,
  });
  const lots = [
    lot('FLAT475X25', 'FLAT 475x25 (plate 475 x 475 x 25)', 475, 470, 14, null, 'REJECTED'),
    lot('FLAT200X8', 'FLAT 200x8 (plate 200 x 468 x 8)', 468, 510, 44, null, 'ACCEPTED'),
    lot('FLAT137X8', 'FLAT 137x8 (plate 137 x 200 x 8)', 200, 200, 60, 95, 'ACCEPTED'),
    lot('FLAT170X8', 'FLAT 170x8 (plate 170 x 220 x 8)', 220, 222, 50, null, 'ACCEPTED'),
    lot('FLAT120X10', 'FLAT 120x10', 200, 200, 10, null, 'ACCEPTED'),
    lot('FLAT120X12', 'FLAT 120x12 (12 mm received)', 160, 160, 20, null, null, line('FLAT120X10', 160).id),
  ];
  const sample = { id: null, orderId: ind.orderId, indentId: ind.id, vendorId: vendor.id, receiptNo: 'GRN-SAMPLE-01', date: '2026-12-02', vehicleNo: 'WB11D1234', invoiceNo: 'BE/26-27/118', invoiceRate: 72, millTc: false, photoCount: 2, lots };
  const { items, facts, ctx, tolPlusMm } = await evaluateReceipt(prisma, sample, 'VN-SAMPLE', 'SAMPLE_TOKEN_abcdefghijklmnopqrstuvwx');
  const s = await getNotifySettings();
  const mail = renderNoticeEmail(facts);
  const wa = renderWhatsApp(facts);
  const rem = renderNoticeEmail(facts, 'REMINDER', 1);
  const flag = renderFlagEmail(facts, `${ind.orderId} (internal)`, s.reminderHours);
  const dn = renderDebitNoteEmail(facts, 'DN-2026-SAMPLE', facts.debitTotal);
  const leaks = leaksIn([mail.subject, mail.text, wa.preview, rem.text, dn.text], ctx.forbidden);
  const pdf = await renderDebitNotePdf({ dnNo: 'DN-2026-SAMPLE', date: '2026-12-02', company: COMPANY, vendor: { name: vendor.name, address: vendor.address, gstNo: vendor.gstNo }, facts, amount: facts.debitTotal });
  const pdfPath = path.join(path.dirname(out), 'notify_dryrun_debit_note.pdf');
  fs.writeFileSync(pdfPath, pdf);
  const md = [
    '# Vendor discrepancy notification – dry run',
    '',
    `Generated ${new Date().toISOString()} – sample receipt, NOT saved, NOTHING sent.`,
    '',
    `- Send switch now: **${notifyBlockedReason(s) ?? 'ON – would send'}**`,
    `- WhatsApp Business configured: **${process.env.WHATSAPP_BUSINESS_TOKEN && process.env.WHATSAPP_BUSINESS_PHONE_ID ? 'yes' : 'no – messages would be queued as "pending – WhatsApp Business not configured"'}**`,
    `- Vendor: ${vendor.vendorCode} ${vendor.name}; quality mail ${vendor.emailQuality}; WhatsApp ${vendor.whatsapp}; agreed tolerance +${tolPlusMm} mm`,
    `- To: ${vendor.emailQuality} · cc: ${[s.purchaseCc, s.gmCc].filter(Boolean).join(', ')}`,
    `- Scrap rate (Costing Master SCRAP_RATE): Rs ${ctx.scrapRate}/kg · qty tolerance ${s.qtyTolPct} % · underweight limit ${s.underweightPct} %`,
    `- Client / project / order names checked: ${ctx.forbidden.length} names – leaks found: **${leaks.length ? leaks.join(', ') : 'none'}**`,
    '',
    '## Checks failed',
    '',
    '| Check | Section | Ordered | Received | Discrepancy | Decision | Debit Rs |',
    '|---|---|---|---|---|---|---|',
    ...items.map((i) => `| ${i.code} | ${i.sectionLabel ?? ''} | ${i.orderedLengthMm ?? ''} mm × ${i.orderedQty ?? ''} | ${i.receivedLengthMm ?? ''} mm × ${i.receivedQty ?? ''} | ${i.discrepancy} | ${i.decision} | ${i.debit || ''} ${i.debitWorking ? `(${i.debitWorking})` : ''} |`),
    '',
    `Overall: ${facts.decision}, debit Rs ${facts.debitTotal}`,
    '',
    '## E-mail to vendor',
    '',
    `**Subject:** ${mail.subject}`,
    '',
    '```',
    mail.text,
    '```',
    '',
    `## WhatsApp (template \`${s.waTemplate}\`, lang ${s.waLang})`,
    '',
    ...wa.params.map((p, i) => `- {{${i + 1}}} ${p}`),
    '',
    `Preview: ${wa.preview}`,
    '',
    '## Reminder after 24 h without acknowledgement',
    '',
    `**Subject:** ${rem.subject}`,
    '',
    '```',
    rem.text,
    '```',
    '',
    '## Flag to the GM (internal)',
    '',
    `**Subject:** ${flag.subject}`,
    '',
    '```',
    flag.text,
    '```',
    '',
    '## Debit note mail (vendor, accounts in cc)',
    '',
    `**Subject:** ${dn.subject}`,
    '',
    '```',
    dn.text,
    '```',
    '',
    `Debit note PDF: ${pdfPath}`,
  ].join('\n');
  fs.writeFileSync(out, md);
  console.log(`written ${out} (${items.length} checks failed, leaks: ${leaks.length})`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
