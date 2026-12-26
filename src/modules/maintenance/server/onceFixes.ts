import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { Prisma } from '@prisma/client';
import { GALV_29, isTheMisbookedOut } from '@/lib/registers/galv29Fix';
import { A1375, GI_NOTE, rows1375, rowsFor, YARD_1612 } from '@/lib/stores/aanchal1375';

// One-time data corrections run by the app at start (Puja 16-12-2026 "backend se code ke through update karna hai").
// Each has a name claimed once in app_maintenance_migrations; every step checks the data first, skips when it is already
// right, and writes edit_logs. The record names Satya as the source and says that the system entered it for Puja.

const BY = { id: 0, username: 'system', name: 'Satya Nayak report 16-12-2026 (entered by system for Puja)', role: 'Admin' } as AuthUser;
const BY_SYS_CB = { id: 0, username: 'system', name: 'system – contractor bill loader fix 21-12-2026', role: 'Admin' } as AuthUser;
const BY_PUJA = { id: 0, username: 'system', name: 'Puja Agarwal instruction 18-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 400);

async function once(name: string, title: string, run: () => Promise<string[]>, opts: { by?: AuthUser; refId?: number | null } = {}) {
  const by = opts.by ?? BY;
  const n = await prisma.$executeRaw`INSERT INTO app_maintenance_migrations (name, applied_by, how) VALUES (${name}, ${by.name}, 'one-time data correction') ON CONFLICT (name) DO NOTHING`;
  if (!n) return;
  const out = await run().catch((e: unknown) => [`stopped: ${msg(e)}`]);
  await prisma.editLog.create({ data: { tableName: 'app_maintenance', recordId: 0, fieldName: name.slice(0, 100), oldValue: null, newValue: out.join(' | ').slice(0, 4000), ...auditUser(by) } }).catch(() => null);
  await prisma.adminTask.create({ data: { title, details: out.join(' | ').slice(0, 2000), status: 'CLOSED', source: 'ONCE_FIX', refTable: opts.refId === null ? null : 'orders', refId: opts.refId === null ? null : (opts.refId ?? GALV_29.order), createdByName: by.name, closedAt: new Date(), closedByName: by.name } }).catch(() => null);
  console.log(`[once] ${name}:`, out.join(' | '));
}

export async function runOnceFixes() {
  await once('once_20261226_souren_drawing_set', 'Puja 26-12 (voice): Lanarsy master list (all marks + lengths) with latest part drawings – fresh set from the app (2344 corner cut revised) sent to Souren on WhatsApp as a PDF (no sign-in link)', async () => {
    const { orderDrawingSetPdf } = await import('@/modules/drawingValidation/server/drawingSet');
    const { sendWhatsAppDocument } = await import('@/lib/whatsapp');
    const p = await prisma.person.findFirst({ where: { name: { contains: 'Souren', mode: 'insensitive' }, status: { not: 'EXITED' } }, select: { name: true, whatsapp: true, mobile: true } });
    const to = p?.whatsapp || p?.mobile;
    if (!to) return ['Souren has no WhatsApp number in the person master – not sent'];
    const r = await orderDrawingSetPdf(2);
    const cap = 'Souren – Lanarsy (PO 112) ka naya master list + part drawings set. Pehle wala (18-12 ka) cancel – 2344 ka corner cut badla hai. Isi set ke hisaab se kaam karo. – Puja';
    const s = await sendWhatsAppDocument(to, { base64: Buffer.from(r.bytes).toString('base64'), fileName: r.fileName, mimetype: 'application/pdf' }, cap);
    const { addInstruction } = await import('@/modules/instructions/server/tracker');
    await addInstruction(`Lanarsy master list + part drawings (fresh set) to Souren – ${s.ok ? 'sent' : 'NOT sent: ' + s.error}`, { area: 'Drawings', owner: 'Claude', evidenceKind: 'MANUAL' }).catch(() => null);
    return [`${p?.name} ${to}: ${s.ok ? 'sent' : 'failed ' + s.error}`, `${r.fileName} ${(r.bytes.length / 1e6).toFixed(1)} MB`];
  }, { refId: null });
  await once('once_20261226_satya_empty_kanta', 'Puja 26-12 (voice "Satya ko bolo, message karega"): Satya asked on WhatsApp for the EMPTY-vehicle kanta slip of Aanchal AIL/P/26-27/1417 (WB15C8277, loaded 15,170 kg)', async () => {
    const { waQueue } = await import('@/lib/wa/outbox');
    const p = await prisma.person.findFirst({ where: { name: { contains: 'Satya', mode: 'insensitive' }, status: { not: 'EXITED' } }, select: { name: true, whatsapp: true, mobile: true } });
    const r = await waQueue([p?.whatsapp || p?.mobile], 'Satya – Aanchal invoice AIL/P/26-27/1417 (gaadi WB15C8277) ki KHAALI gaadi ki kanta slip bhejo. Bhari gaadi 15,170 kg (slip 018016) mil gayi hai, net wajan khaali slip se niklega. – Puja', { kind: 'STAFF_REQUEST', toName: p?.name ?? 'Satya', refTable: 'rm_receipt_kanta', by: 'Puja (voice 26-12)' });
    return [`${p?.name}: ${JSON.stringify(r).slice(0, 200)}`];
  }, { refId: null });
  await once('once_20261226_bright_contract_zinc', 'Puja 26-12 (voice): Bright galvaniser gets the zinc % of its rate contract (not the register % Satya used); renegotiation of the contract kept OPEN', async () => {
    const out: string[] = [];
    const parties = await prisma.partyMaster.findMany({ where: { name: { contains: 'bright', mode: 'insensitive' } }, select: { id: true, name: true } });
    if (!parties.length) return ['no party named Bright'];
    const { parseGiBasis } = await import('@/lib/accounts/giContract');
    for (const party of parties) {
      const lines = await prisma.vendorRateContract.findMany({ where: { partyId: party.id, process: 'GALVANISING' }, orderBy: { effectiveFrom: 'desc' } });
      const zinc = lines.map((l) => parseGiBasis(l.basis).zincPct).find((z) => z !== null) ?? null;
      out.push(`${party.name} (#${party.id}): contract lines ${lines.length}, ${lines.map((l) => `${l.item} Rs ${l.rate}/kg ${l.basis ?? ''}`).join('; ').slice(0, 300)}`);
      if (zinc === null) { out.push('no zinc % on the contract – lots left as they are'); continue; }
      const lots = await prisma.galvChallan.findMany({ where: { vendorId: party.id, direction: 'OUT' }, select: { id: true, challanNo: true, contractZincPct: true } });
      let fixed = 0;
      for (const l of lots) {
        if (l.contractZincPct !== null && Math.abs(Number(l.contractZincPct) - zinc) < 0.001) continue;
        await prisma.galvChallan.update({ where: { id: l.id }, data: { contractZincPct: zinc } });
        await prisma.editLog.create({ data: { tableName: 'galv_challans', recordId: l.id, fieldName: 'contract_zinc_pct', oldValue: l.contractZincPct === null ? null : String(l.contractZincPct), newValue: `${zinc} (Bright rate contract – Puja 26-12)`, userName: BY_PUJA.name } });
        fixed++;
      }
      const dec = lots.length ? await prisma.$queryRaw<{ id: number; pct: number; by: string | null }[]>(Prisma.sql`SELECT out_challan_id AS id, zinc_pct::float8 AS pct, set_by_name AS by FROM galv_lot_zinc_ratio WHERE out_challan_id = ANY(${lots.map((l) => l.id)}::int[])`).catch(() => []) : [];
      for (const d of dec) {
        if (Math.abs(d.pct - zinc) < 0.001) continue;
        await prisma.$executeRaw`DELETE FROM galv_lot_zinc_ratio WHERE out_challan_id = ${d.id}`;
        await prisma.editLog.create({ data: { tableName: 'galv_challans', recordId: d.id, fieldName: 'zinc_ratio_decided', oldValue: `${d.pct}% by ${d.by ?? '?'}`, newValue: `removed – contract ${zinc}% applies (Puja 26-12)`, userName: BY_PUJA.name } });
      }
      const { remapZinc } = await import('@/modules/registers/server/zincMap');
      const r = await remapZinc([party.id], 'system: Bright contract zinc (Puja 26-12)').catch((e: Error) => ({ error: e.message }));
      out.push(`contract zinc ${zinc}%: ${fixed} lot(s) set, ${dec.length} lot ratio(s) checked; re-map ${JSON.stringify(r).slice(0, 160)}`);
    }
    const { addInstruction } = await import('@/modules/instructions/server/tracker');
    await addInstruction('Bright galvaniser: zinc % as per rate contract (applied); renegotiate the contract – OPEN', { area: 'Galvanising', owner: 'Puja + Claude', evidenceKind: 'MANUAL' }).catch(() => null);
    return out;
  }, { refId: null });
  await once('once_20261226_galv_compare_data', 'Puja 26-12 (voice): data for the galvaniser comparative (rate contract lines, zinc %, kg sent / received and actual zinc gain last 6 months, transport routes)', async () => {
    const out: string[] = [];
    const lines = await prisma.vendorRateContract.findMany({ where: { process: 'GALVANISING' }, include: { party: { select: { name: true } } }, orderBy: [{ partyId: 'asc' }, { effectiveFrom: 'desc' }] });
    for (const l of lines) out.push(`C|${l.party.name}|${l.item}|${l.rate}|${l.unit}|${l.basis ?? ''}|${l.effectiveFrom.toISOString().slice(0, 10)}|${l.validTo?.toISOString().slice(0, 10) ?? ''}|${(l.remarks ?? '').slice(0, 80)}`);
    const mv = await prisma.$queryRaw<{ name: string; dir: string; n: number; black: number; galv: number }[]>(Prisma.sql`SELECT p.name, c.direction AS dir, count(*)::int AS n, COALESCE(sum(c.black_wt_kg),0)::float8 AS black, COALESCE(sum(c.galv_wt_kg),0)::float8 AS galv FROM galv_challans c JOIN party_master p ON p.id = c.vendor_id WHERE c.challan_date >= CURRENT_DATE - 183 GROUP BY 1,2 ORDER BY 1,2`).catch((e: Error) => { out.push('moves: ' + e.message); return []; });
    for (const m of mv) out.push(`M|${m.name}|${m.dir}|${m.n}|${Math.round(m.black)}|${Math.round(m.galv)}`);
    const tr = await prisma.$queryRaw<{ subject: string; value: number; unit: string }[]>(Prisma.sql`SELECT subject, value::float8, unit FROM cost_rates WHERE kind IN ('GALV_TRANSPORT_ROUTE','GALV_RATE','GALV_ZINC_PCT','ZINC_RATE','GI_TRANSPORT') ORDER BY kind, subject, effective_from DESC`).catch(() => []);
    for (const t of tr.slice(0, 40)) out.push(`R|${t.subject}|${t.value}|${t.unit}`);
    return out.length ? out : ['no galvanising data'];
  }, { refId: null });
  await once('once_20261226_courier_master_find', 'Puja 26-12 (voice "master mein location-wise kg rate diya hua hai"): search the app DB for a courier / location-wise per-kg rate master to load FREIGHT_COURIER', async () => {
    const out: string[] = [];
    const cols = await prisma.$queryRaw<{ t: string; c: string }[]>(Prisma.sql`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND (table_name ILIKE '%courier%' OR table_name ILIKE '%parcel%' OR table_name ILIKE '%delhivery%' OR column_name ILIKE '%courier%' OR column_name ILIKE '%per_kg%') ORDER BY 1,2`);
    out.push(`columns: ${cols.map((x) => `${x.t}.${x.c}`).join(', ').slice(0, 1200) || 'none'}`);
    const cr = await prisma.$queryRaw<{ kind: string; subject: string; value: number; unit: string; source: string | null }[]>(Prisma.sql`SELECT kind, subject, value::float8, unit, source FROM cost_rates WHERE kind ILIKE '%COURIER%' OR subject ILIKE '%courier%' OR source ILIKE '%courier%' OR source ILIKE '%delhivery%' LIMIT 40`).catch(() => []);
    out.push(`cost_rates: ${cr.map((x) => `${x.kind}/${x.subject}=${x.value} ${x.unit} (${(x.source ?? '').slice(0, 40)})`).join('; ') || 'none'}`);
    return out;
  }, { refId: null });
  await once('once_20261226_ail1417_inward', 'Puja 26-12 (chat): Aanchal invoice AIL/P/26-27/1417 on CB-PO/128/2026-27 received – Channel 100x50x6: 6600→6640 ×106, 5670→5730 ×2, 4500→4560 ×16, 4250→4280 ×1 booked as RM inward against the issued indent lines of that PO (per order), auto-mapped', async () => {
    const { addReceipt } = await import('@/modules/rm/server/receipts');
    const { samePoNo } = await import('@/lib/purchase/mailPo');
    const got: [number, number, number][] = [[6600, 6640, 106], [5670, 5730, 2], [4500, 4560, 16], [4250, 4280, 1]];
    const lines = (await prisma.rmIndentLine.findMany({ where: { indent: { status: 'ISSUED' } , orderRef: { contains: '128' } }, include: { indent: { select: { id: true, orderId: true, indentNo: true } } } }))
      .filter((l) => samePoNo(l.orderRef, 'CB-PO/128/2026-27') && /100\s*X\s*50/i.test(`${l.sectionKey} ${l.sectionLabel}`) && /MC|CHANNEL|ISMC|^C/i.test(`${l.sectionKey} ${l.sectionLabel}`));
    const vendor = await prisma.partyMaster.findFirst({ where: { name: { startsWith: 'Aanchal', mode: 'insensitive' }, vendorCode: { not: null } }, select: { id: true } });
    if (!vendor) return ['Aanchal not in the vendor master'];
    const out: string[] = [];
    const left = new Map(got.map(([o, m, n]) => [o, { m, n }]));
    const byIndent = new Map<number, { orderId: number; indentNo: string; lots: object[] }>();
    for (const [ordered, v] of left) {
      const cand = lines.filter((l) => l.barLengthMm === ordered);
      if (!cand.length) { out.push(`${ordered} mm × ${v.n}: no issued line of CB-PO/128 for Channel 100x50 at this length – left for Stores`); continue; }
      let nos = v.n;
      for (const l of cand) {
        if (nos <= 0) break;
        const open = Math.max(0, (l.orderedBars ?? l.bars) - 0);
        const take = cand.length === 1 ? nos : Math.min(nos, open || nos);
        nos -= take;
        const g = byIndent.get(l.indent.id) ?? { orderId: l.indent.orderId, indentNo: l.indent.indentNo, lots: [] };
        g.lots.push({ section: l.sectionKey, orderedLengthMm: ordered, measuredLengthMm: v.m, nos: take, indentLineId: l.id, heatNo: 'AI/CH/006', remarks: `Aanchal AIL/P/26-27/1417 – supplied ${v.m} mm against ${ordered} mm (Satya's receiving note 26-12-2026); mill TC AIL/S/2627/01667 dt 25-12-2026, cast AI/CH/006, E250A, 7.710 MT` });
        byIndent.set(l.indent.id, g);
      }
      if (nos > 0) out.push(`${ordered} mm: ${nos} bars more than the open lines – put on the first line`);
    }
    const user = { ...BY_PUJA, name: 'Satya (receiving note 26-12-2026, entered for Puja)' } as AuthUser;
    let n = 0;
    for (const [indentId, g] of byIndent) {
      n++;
      const receiptNo = byIndent.size > 1 ? `AIL/P/26-27/1417-${n}` : 'AIL/P/26-27/1417';
      try {
        await addReceipt(g.orderId, { receiptNo, indentId, vendorId: vendor.id, date: '2026-12-26', invoiceNo: 'AIL/P/26-27/1417', vehicleNo: 'WB15C8277', millTcMake: 'Aanchal Ispat Limited – TC AIL/S/2627/01667 (E250A, cast AI/CH/006)', lots: g.lots } as never, user);
        out.push(`${receiptNo}: ${g.lots.length} lot(s) on ${g.indentNo} (order #${g.orderId})`);
      } catch (e) { out.push(`${g.indentNo}: ${(e as Error).message}`); }
    }
    return out.length ? out : ['nothing booked'];
  }, { refId: null });
  await once('once_20261226_ail1417_kanta_loaded', 'Puja 26-12 (chat): kanta slip LOADED of Aanchal AIL/P/26-27/1417 – WB15C8277, sr 018016, gross 15,170 kg, 26-12-2026 09:02 – on its RM receipt(s); empty slip still to come', async () => {
    const { addManualSlip, linkRecordMovement } = await import('@/modules/factory/server/kantaSlips');
    const recs = await prisma.rmReceipt.findMany({ where: { invoiceNo: 'AIL/P/26-27/1417' }, select: { id: true, receiptNo: true } });
    if (!recs.length) return ['receipt AIL/P/26-27/1417 not booked yet'];
    const user = { ...BY_PUJA, name: 'Kanta slip photo 26-12-2026 (entered for Puja)' } as AuthUser;
    const moveKey = 'mv:ail1417-loaded';
    await addManualSlip(moveKey, 'RM_INWARD', 'LOADED', { slipNo: '018016', vehicleNo: 'WB15C8277', weightKg: 15170, slipTime: '2026-12-26T09:02' }, user);
    const out: string[] = [];
    for (const r of recs) { await linkRecordMovement('RM_INWARD', moveKey, 'RM_RECEIPT', r.id, user); out.push(`linked to ${r.receiptNo}`); }
    return [...out, 'empty slip missing – net not known yet'];
  }, { refId: null });
  await once('once_20261226_stale_relays', 'Puja 26-12 ("ye to already chala gaya"): stock allocations of stock no longer in store withdrawn (38 pipes 300 NB sent to Assam); relay WhatsApp items no longer waiting for Puja closed (#61 etc.)', async () => {
    const { withdrawStaleStockAllocations, runPujaApprovalRelay } = await import('@/modules/controls/server/arpanRelay');
    const w = await withdrawStaleStockAllocations();
    const closedOld = await prisma.$queryRaw<{ ref_table: string }[]>(Prisma.sql`SELECT ref_table FROM wa_outbox w WHERE kind = 'PUJA_APPROVAL_RELAY' AND status NOT IN ('DONE','CANCELLED','REPLIED') AND NOT EXISTS (SELECT 1 FROM puja_approval_relay r WHERE 'approval_queue:' || r.item_key = w.ref_table AND r.closed_at IS NULL)`).catch(() => []);
    const n = closedOld.length ? await prisma.waOutbox.updateMany({ where: { kind: 'PUJA_APPROVAL_RELAY', refTable: { in: closedOld.map((x) => x.ref_table) }, status: { notIn: ['DONE', 'CANCELLED', 'REPLIED'] } }, data: { status: 'DONE', error: 'Closed – no longer waiting for Puja' } }) : { count: 0 };
    const r = await runPujaApprovalRelay({ dryRun: true }).catch((e: Error) => ({ status: e.message }));
    return [`withdrawn: ${w.join('; ') || 'none'}`, `relay items closed: ${n.count}`, `relay now: ${JSON.stringify(r).slice(0, 200)}`];
  }, { refId: null });
  await once('once_20261226_satya_cut_suffix', 'Puja 26-12 (voice "905 last ka match karo"): Satya\'s marks written short are matched by the end of the full mark – 022/905 (450 + 229 at 18:07), 011/R01, 013/R10, 014/R10 (EPC-PD-2023-HT-…), BLACK CLAMP BELT (= BACK-CLAMP-BELT) booked; the query for them cancelled', async () => {
    const { bookCutReport } = await import('@/modules/factory/server/cardPhoto');
    const u = { ...BY_PUJA, name: 'Satya Nayak (WhatsApp 26-12, booked for Puja)' } as AuthUser;
    const a = await bookCutReport('BLACK CLAMP BELT-1 NOS\n011/R01 : 2 NOS\n013/R10-3 NOS\n014/R10-10 NOS\n022/905-450 NOS', '2026-12-26', u, 'WhatsApp CEEBUILD FACTORY 26-12-2026 15:01 – Satya (short marks)');
    const b = await bookCutReport('022/905-229 NOS', '2026-12-26', u, 'WhatsApp CEEBUILD FACTORY 26-12-2026 18:07 – Satya');
    const q = await prisma.waOutbox.updateMany({ where: { kind: 'CUT_REPORT_QUERY', status: { in: ['QUEUED', 'PENDING', 'HELD_OFFICE_HOURS', 'HELD_AUTO_SEND_OFF'] } }, data: { status: 'CANCELLED', error: 'Marks matched by the end of the full mark – booked (Puja 26-12-2026)' } });
    await prisma.adminTask.updateMany({ where: { source: 'CUT_REPORT_QUERY', status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date(), closedByName: 'system: marks matched' } });
    return [`15:01: ${a.booked.join('; ')} | not found: ${a.notFound.join(', ') || 'none'}`, `18:07: ${b.booked.join('; ')} | not found: ${b.notFound.join(', ') || 'none'}`, `queries cancelled: ${q.count}`];
  }, { refId: null });
  await once('once_20261226_satya_cut_report', 'Puja 26-12 (chat): Satya\'s WhatsApp 26-12 15:01 "Following Mark no\'s cutting completed" (reply to the 26-12 cutting plan) booked as cutting entries of 26-12-2026 against the open cards; duplicates skipped, marks not on a card listed', async () => {
    const { bookCutReport } = await import('@/modules/factory/server/cardPhoto');
    const text = `1- 1-FCV-1 : 1 NOS
2- 3-FCV-1 : 1 NOS
3- 1-FCV-2 : 1 NOS
4- 3-FCV-2 : 1 NOS
5- L1 KIT-2 : 1 NOS
6- 3-FCH-3 : 2 NOS
7- BLACK CLAMP BELT-1 NOS
8- 011/R01 : 2 NOS
9- LA-9A : 2 NOS
10- LA-9B : 4 NOS
11- 013/R10-3 NOS
12- 014/R10-10 NOS
13- 4P-23- 2 NOS
14- 4P-20-4 NOS
15- 8P-21-16 NOS
16- 4P-25-12 NOS
17- 4P-44-12 NOS
18- 8P-18- 8 NOS
19- 8P-18A-8 NOS
20- 8P-19- 8 NOS
21- LA-9A-2 NOS
22- LA-9B- 4 NOS
23- 8P-20- 24 NOS
24- 4P-24- 8 NOS
25- 022/905-450 NOS`;
    const r = await bookCutReport(text, '2026-12-26', { ...BY_PUJA, name: 'Satya Nayak (WhatsApp 26-12 15:01, booked for Puja)' } as never, 'WhatsApp CEEBUILD FACTORY 26-12-2026 15:01 – Satya');
    return [`parsed ${r.parsed}`, `booked: ${r.booked.join('; ').slice(0, 1500)}`, `not on a card: ${r.notFound.join(', ') || 'none'}`];
  }, { refId: null });
  await once('once_20261226_bom_rev_summaries', 'Puja 26-12 (voice): drawing vs BOM requests show the re-compared count – summaries of open BOM_REVISION requests rebuilt from their checks', async () => {
    const { requestSummary } = await import('@/lib/approvalRequests');
    const rows = await prisma.$queryRaw<{ id: number; approval_request_id: number | null; diffs: unknown }[]>(Prisma.sql`SELECT id, approval_request_id, diffs FROM bom_revision_checks WHERE status = 'DIFFERS' AND approval_request_id IS NOT NULL`);
    const { diffText } = await import('@/lib/orders/mailSync');
    let n = 0;
    for (const c of rows) {
      const req = await prisma.approvalRequest.findUnique({ where: { id: c.approval_request_id! }, select: { payload: true, status: true } });
      if (req?.status !== 'PENDING' || !Array.isArray(c.diffs)) continue;
      const d = c.diffs as Parameters<typeof diffText>[0][];
      const payload = { ...((req.payload as Record<string, unknown>) ?? {}), count: d.length, diffs: d.slice(0, 40).map(diffText) };
      await prisma.approvalRequest.update({ where: { id: c.approval_request_id! }, data: { payload, summary: requestSummary('BOM_REVISION', payload) } });
      n++;
    }
    return [`summaries rebuilt: ${n}`];
  }, { refId: null });
  await once('once_20261226_bom_flags_auto', 'Puja 26-12 (voice): BOM flags cleared by double validation (standard kg/m, earlier supply) – WB #167 and every order stopped on BOM flags; their indent jobs continue', async () => {
    const { continueOrderJob } = await import('@/modules/poIntake/server/job');
    const orders = await prisma.order.findMany({ where: { jobStatus: 'BOM_FLAGS', cancelStatus: null }, select: { id: true, poNumber: true }, take: 40 });
    const out: string[] = [];
    for (const o of orders) {
      const r = await continueOrderJob(o.id, 'BOM flags auto-cleared by double validation (Puja 26-12-2026)').catch((e: Error) => ({ error: e.message }));
      const after = await prisma.order.findUnique({ where: { id: o.id }, select: { jobStatus: true, jobNote: true } });
      out.push(`#${o.id}: ${after?.jobStatus} – ${(after?.jobNote ?? JSON.stringify(r)).split('\n')[0].slice(0, 140)}`);
    }
    const log = await prisma.editLog.findFirst({ where: { tableName: 'bom_uploads', fieldName: 'auto_resolve_flags' }, orderBy: { id: 'desc' }, select: { recordId: true, newValue: true } });
    if (log) out.push(`last: upload ${log.recordId}: ${log.newValue?.slice(0, 300)}`);
    return out.length ? out : ['no order stopped on BOM flags'];
  }, { refId: null });
  await once('once_20261226_tanmoy_number_card_dates', 'Puja 26-12 (chat): Tanmoy Das WhatsApp +91 85097 35514 in the person master; WhatsApp to him – fill date-wise pcs on the job cards (entries not done / done) and upload the card photo; annealing dry run reminder', async () => {
    const out: string[] = [];
    const num = '918509735514';
    let p = await prisma.person.findFirst({ where: { OR: [{ name: { contains: 'tanmoy', mode: 'insensitive' } }, { name: { contains: 'tanmay', mode: 'insensitive' } }] }, select: { id: true, name: true, whatsapp: true, mobile: true } });
    if (p) {
      await prisma.person.update({ where: { id: p.id }, data: { whatsapp: num, mobile: p.mobile || num, status: 'ACTIVE' } });
      await prisma.editLog.create({ data: { tableName: 'people', recordId: p.id, fieldName: 'whatsapp', oldValue: p.whatsapp ?? null, newValue: `${num} – given by Puja 26-12-2026`, userName: BY_PUJA.name } });
      out.push(`${p.name}: number set`);
    } else {
      const c = await prisma.person.create({ data: { name: 'Tanmoy Das', designation: 'Executive', department: 'Ceebuild factory', mobile: num, whatsapp: num, status: 'ACTIVE', remarks: 'Added on Puja\'s instruction 26-12-2026' }, select: { id: true, name: true } });
      await prisma.editLog.create({ data: { tableName: 'people', recordId: c.id, fieldName: 'create', oldValue: null, newValue: `Tanmoy Das ${num} – given by Puja 26-12-2026`, userName: BY_PUJA.name } });
      p = { id: c.id, name: c.name, whatsapp: num, mobile: num };
      out.push('Tanmoy Das added to the person master');
    }
    const msg = "Tanmoy, Puja ma'am ka nirdesh: jo cutting / annealing / baaki stage ki entry app mein nahi hui hai (ya jo aapne ki hai), unke job card par har step ke saamne date-wise kitne pcs hue woh haath se bhar dijiye (Done qty + Date). Phir us card ki photo app mein Stage entry › 'Card photo entry' mein upload kar dijiye – app khud padh lega, supervisor Confirm karega. Purane din ka bhi aaj hi bhar dein. Saath mein annealing machine ka dry run karke bata dijiye – machine chali ya nahi, temperature kitna pahuncha.";
    const { waQueue } = await import('@/lib/wa/outbox');
    await waQueue([num], msg, { kind: 'PUJA_INSTRUCTION', toName: p.name, urgent: true });
    out.push('WhatsApp queued (urgent)');
    return out;
  }, { refId: null });
  await once('once_20261226_anneal_open_cards', 'Puja 26-12 (voice): annealing missing in cutting / stage plans – open card lines with bending get annealing before bending (none entered at bending yet)', async () => {
    const { orderRoute, stageLabel, CUT_STAGES } = await import('@/lib/planning/prodStages');
    const lines = await prisma.planCardLine.findMany({ where: { status: { not: 'CLOSED' }, card: { plan: { status: { in: ['DRAFT', 'RELEASED'] } } } }, select: { id: true, poNumber: true, markNo: true, processRoute: true } });
    let added = 0, skipped = 0;
    const sample: string[] = [];
    for (const l of lines) {
      const route = Array.isArray(l.processRoute) ? (l.processRoute as { op: string; label?: string | null }[]) : [];
      if (!route.some((r) => r.op === 'BENDING') || route.some((r) => r.op === 'ANNEALING')) continue;
      const bentAlready = await prisma.cardEntry.count({ where: { cardLineId: l.id, operation: 'BENDING' } }).catch(() => 0);
      if (bentAlready) { skipped++; continue; }
      const labels = new Map(route.map((r) => [r.op, r.label ?? stageLabel(r.op)]));
      const cut = (route.find((r) => CUT_STAGES.includes(r.op))?.op ?? 'CROPPING') as Parameters<typeof orderRoute>[1];
      const next = orderRoute([...route.map((r) => r.op), 'ANNEALING'], cut).map((op) => ({ op, label: labels.get(op) ?? stageLabel(op) }));
      await prisma.planCardLine.update({ where: { id: l.id }, data: { processRoute: next as unknown as object } });
      await prisma.editLog.create({ data: { tableName: 'production_card_line', recordId: l.id, fieldName: 'process_route', oldValue: JSON.stringify(route).slice(0, 4000), newValue: JSON.stringify({ route: next, why: 'annealing before bending (Puja 26-12-2026)' }).slice(0, 4000), userName: BY_PUJA.name } });
      added++;
      if (sample.length < 12) sample.push(`${l.poNumber} ${l.markNo}`);
    }
    return [`card lines with annealing added: ${added}`, `left (bending already entered): ${skipped}`, sample.join(', ')];
  }, { refId: null });
  await once('once_20261225_continue_verified_orders', 'Puja 25-12 (voice): orders whose indent stopped on "To verify" items (WB #166 etc.) continue now that 17 items are confirmed by double validation', async () => {
    const { continueOrderJob } = await import('@/modules/poIntake/server/job');
    const out: string[] = [];
    const rows = await prisma.order.findMany({ where: { cancelStatus: null, jobStatus: { not: 'INDENT_DRAFTED' }, OR: [{ id: { in: [166, 167] } }, { jobNote: { contains: 'To verify' } }] }, select: { id: true, poNumber: true }, take: 40 }).catch(() => prisma.order.findMany({ where: { id: { in: [166, 167] } }, select: { id: true, poNumber: true } }));
    for (const o of rows) {
      const r = await continueOrderJob(o.id, 'items confirmed by double validation (Puja 25-12-2026)');
      out.push(`#${o.id} ${o.poNumber}: ${r ? JSON.stringify(r).slice(0, 160) : 'no change'}`);
    }
    return out.length ? out : ['no order waiting'];
  }, { refId: null });
  await once('once_20261225_wb_old_approved_drawing', 'Puja 25-12 (voice): WB #166 / #167 – old approved drawing (earlier supply AJ26Y-00002) fetched from the mailbox and attached as APPROVED_DRAWING, read on arrival', async () => {
    const out: string[] = [];
    const { mailboxConfigured, searchMailbox, downloadAttachmentByName } = await import('@/lib/mailbox');
    if (!mailboxConfigured()) return ['mailbox not connected'];
    const { archiveFile } = await import('@/lib/s3');
    const { readOnArrival } = await import('@/modules/drawingCapture/server/autoReadHook');
    const orders = await prisma.order.findMany({ where: { id: { in: [166, 167] } }, select: { id: true, poNumber: true } });
    const terms = ['AJ26Y-00002', ...orders.map((o) => o.poNumber)];
    const seen = new Set<string>();
    for (const t of terms) {
      const mails = await searchMailbox(`"${t}" has:attachment`).catch(() => []);
      for (const m of mails) {
        const approvedMail = /approv/i.test(`${m.subject} ${m.snippet}`);
        for (const a of m.attachments) {
          if (!/\.(pdf|dwg|dxf|jpe?g|png|tiff?)$/i.test(a.fileName)) continue;
          if (!(/approv/i.test(a.fileName) || (approvedMail && /dr(g|awing)|dwg/i.test(a.fileName)))) continue;
          if (/invoice|challan|\bdi\b|mc\b|po[_ -]?copy|test.?cert|\btc\b/i.test(a.fileName)) continue;
          const k = a.fileName.toLowerCase();
          if (seen.has(k)) continue;
          seen.add(k);
          const f = await downloadAttachmentByName(m.id, a.fileName).catch(() => null);
          if (!f) continue;
          for (const o of orders) {
            if (await prisma.orderDocument.findFirst({ where: { orderId: o.id, fileName: f.fileName }, select: { id: true } })) continue;
            const s3Key = await archiveFile(`orders/${o.id}/drawings`, f.fileName, f.data, f.mimeType);
            if (!s3Key) return [...out, 'S3 not configured'];
            const doc = await prisma.orderDocument.create({ data: { orderId: o.id, kind: 'APPROVED_DRAWING', fileName: f.fileName, s3Key, mimeType: f.mimeType, sizeBytes: f.data.length, source: 'MAILBOX', gmailMessageId: m.id, uploadedByName: BY_PUJA.name } });
            await prisma.editLog.create({ data: { tableName: 'order_documents', recordId: doc.id, fieldName: 'APPROVED_DRAWING', oldValue: null, newValue: `from mail "${f.subject}" (${t}) – old approved drawing of the earlier supply, Puja 25-12-2026`.slice(0, 1000), userName: BY_PUJA.name } });
            readOnArrival({ kind: 'ORDER_DOCUMENT', documentId: doc.id, why: 'old approved drawing from the mailbox (Puja 25-12-2026)' });
            out.push(`#${o.id}: ${f.fileName} (mail: ${f.subject.slice(0, 60)})`);
          }
        }
      }
    }
    return out.length ? out : [`no approved drawing attachment found in the mailbox for ${terms.join(', ')}`];
  }, { refId: null });
  await once('once_20261225_items_auto_verify', 'Puja 25-12 (voice): item master "To verify" rows supplied before are confirmed when the standard weight and the earlier supply agree (double validation) – e.g. WB #166 CB-0396 / CB-0400', async () => {
    const keys = (await prisma.itemMaster.findMany({ where: { status: 'TO_VERIFY' }, select: { itemKey: true } })).map((x) => x.itemKey);
    const r = await (await import('@/modules/rm/server/itemAutoVerify')).autoVerifyItems(keys);
    return [`verified ${r.verified.length}: ${r.verified.slice(0, 15).join('; ')}`, `left ${r.left.length}: ${r.left.filter((x) => /CB-0396|CB-0400/.test(x)).join('; ') || r.left.slice(0, 5).join('; ')}`];
  }, { refId: null });
  await once('once_20261225_bom_rev_recompare', 'Puja 25-12 (voice): drawing vs BOM differences re-compared – same steel written two ways (FLAT 475x25 = PL 475×475×25 / PL 25, ISMC ×2 back to back) is no difference; older revisions of the same drawing set superseded', async () => {
    const { recheckOpenDifferences } = await import('@/modules/orderMails/server/bomRevision');
    const r = await recheckOpenDifferences();
    return r.length ? r : ['nothing changed'];
  }, { refId: null });
  await once('once_20261225_annealing_dry_run', 'Puja 25-12 17:27 (voice, "abhi"): WhatsApp to the factory – annealing machine dry run; sent at once (office-hours queue skipped on her instruction)', async () => {
    const out: string[] = [];
    const msg = "Puja ma'am ka nirdesh: factory ki annealing machine ka aaj/kal dry run karke batayein – machine chalu hui ya nahi, temperature kitna pahuncha, koi problem ho to photo ke saath reply karein.";
    const { sendWhatsApp } = await import('@/lib/whatsapp');
    const { groupJid } = await import('@/modules/factory/server/stagePlanWa');
    const job = await prisma.scheduledJob.findUnique({ where: { jobKey: 'stage-plans-whatsapp' }, select: { whatsappTo: true } }).catch(() => null);
    const groups = new Set<string>((job?.whatsappTo ?? '').split(/[,;]/).map((x) => x.trim()).filter((x) => /^group:/i.test(x)).map((x) => x.replace(/^group:/i, '')));
    const { execSettings } = await import('@/modules/orderExec/server/common');
    const ex = (await execSettings().catch(() => ({}))) as Record<string, string>;
    groups.add(String(ex.WA_GROUP_FACTORY || 'CEEBUILD FACTORY'));
    const to: { label: string; id: string }[] = [];
    for (const g of groups) {
      const id = await groupJid(g).catch(() => null);
      if (id) to.push({ label: `group ${g}`, id });
      else out.push(`group "${g}" not found`);
    }
    const t = await prisma.person.findFirst({ where: { name: { startsWith: 'Tanmay', mode: 'insensitive' }, status: 'ACTIVE' }, select: { name: true, whatsapp: true, mobile: true } }).catch(() => null);
    const tn = t?.whatsapp?.trim() || t?.mobile?.trim() || '';
    if (tn) to.push({ label: `${t!.name} (…${tn.replace(/\D/g, '').slice(-4)})`, id: tn });
    else out.push('Tanmay: no number in the person master');
    if (!to.length) return [...out, 'nothing sent'];
    for (const x of to) {
      const [r] = await sendWhatsApp([x.id], msg);
      out.push(`${x.label}: ${r?.ok ? 'SENT' : `FAILED ${r?.error ?? ''}`}`);
      await prisma.editLog.create({ data: { tableName: 'wa_outbox', recordId: 0, fieldName: 'annealing_dry_run', oldValue: null, newValue: `${x.label}: ${r?.ok ? 'sent now' : 'failed'} – Puja 25-12-2026 17:27 voice: send now (office-hours queue skipped)`, userName: BY_PUJA.name } }).catch(() => null);
    }
    const machines = await prisma.machine.findMany({ select: { code: true, name: true, operation: true, active: true } });
    const ann = machines.filter((m) => /anneal/i.test(`${m.name} ${m.operation} ${m.code}`));
    out.push(ann.length ? `machine master: ${ann.map((m) => `${m.code} ${m.name} op=${m.operation} active=${m.active}`).join('; ')}` : `machine master: NO annealing machine (operations: ${[...new Set(machines.map((m) => m.operation))].join(',')})`);
    return out;
  }, { refId: null });
  await once('once_20261216_wo29_galv', 'Assam 33 sets (OZ26D08-001): galvanising and L1 KIT-2 entries corrected', async () => {
    const out: string[] = [];
    for (const [label, step] of [['Solitare OUT', moveSolitareOut], ['L1 KIT-2 cutting', bookL1Kit2], ['Unique OUT', uniqueOut], ['Unique IN', uniqueIn]] as const) out.push(`${label}: ${await step().catch((e: unknown) => `NOT done – ${msg(e)}`)}`);
    return out;
  });
  await once('once_20261216_wo29_labour', 'Assam 33 sets (OZ26D08-001): L1 KIT-2 cutting is in-house labour', async () => [await l1Kit2InHouse()]);
  await once('once_20261216_aanchal_1375', 'Aanchal invoice AIL/P/26-27/1375: receipt and kanta slips entered', async () => [await receipt1375()]);
  await once('once_20261216_yard_check', 'Old cut pieces: yard check by Satya (STOCK_VERIFICATION.xlsx) put on the stock', yardCheck1612);
  // Puja 17-12-2026 ("sabhi ki"): stage checks of all production entries so far, on her statement (as per drawing, no ±).
  await once('once_20261217_stage_qc_statement', 'All orders: stage inspection / sample check of past production entries recorded on Puja\'s statement', async () => {
    const { stageQcStatement } = await import('./stageQcStatement');
    return stageQcStatement();
  }, { by: { id: 0, username: 'system', name: 'Puja Agarwal statement 16-12-2026 (entered by system)', role: 'Admin' } as AuthUser, refId: null });
  // Puja 17-12-2026 ("ni tum mapping krdo", month-wise on the legacy material movement).
  await once('once_20261217_backward_mapping', 'Backward mapping: old dispatch lines to their PO and galvaniser bills to orders', async () => {
    const { backwardMapping } = await import('./backwardMapping');
    return backwardMapping();
  }, { by: { id: 0, username: 'system', name: 'Backward mapping 17-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  // Puja 17-12-2026: again with the AD Report's real receipt day / kg, and no bill on a trading party's order (KGN).
  await once('once_20261217_backward_mapping_2', 'Backward mapping 2: galvaniser bills by the day and kg that really came (AD Report)', async () => {
    const { runJwOrderAutoLink, loadJwoData } = await import('@/modules/accounts/server/jwOrders');
    const r = await runJwOrderAutoLink({ id: 0, username: 'system', name: 'AD Report receipt 17-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser);
    const d = await loadJwoData();
    const t = [...d.orders.values()].filter((o) => o.trading);
    return [
      `linked ${r.linked} ${JSON.stringify(r.byRule)}; unclear ${r.unclear}, none ${r.none}`,
      `bills with a receipt in the AD Report: ${d.rows.filter((x) => x.receipt).length} of ${d.rows.length}`,
      `trading orders ${t.length} (${t.map((o) => o.po).join(', ')}); bills on them: ${d.onTrading.map((x) => `${x.party} ${x.billNo} ${x.kg ?? '-'} kg Rs ${Math.round(x.amount)} -> ${x.parts.map((p) => d.orders.get(p.orderId)?.po).join('+')} by ${x.linkedBy}`).join(' | ') || 'none'}`,
      `saved links the sheet disagrees with: ${d.differs.map((x) => `${x.party} ${x.billNo}`).join(' | ') || 'none'}; agrees ${d.agree}`,
    ];
  }, { by: { id: 0, username: 'system', name: 'Backward mapping 17-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  // Puja 17-12-2026 ("check karke update karo"): four old guesses by sold kg, checked on the bill scan, our challan and the docket.
  await once('once_20261217_jw_relink', 'Four galvaniser / annealing bills put on the order of their challan', async () => {
    const { relinkToMovement } = await import('@/modules/accounts/server/jwOrders');
    const by = { id: 0, username: 'system', name: 'Checked on challan 17-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser;
    const out: string[] = [];
    for (const [bill, docket, why] of [
      ['26/2025-26', 'MTOUTNO156', 'bill names CB/CHALLAN/25-26/292 = OUT docket MTOUTNO144, only planning CPL0000048'],
      ['27/2025-26', 'MTOUTNO174', 'bill names CB/CHALLAN/25-26/299 = OUT docket MTOUTNO153, only planning CPL0000048'],
      ['JW/265/2025-26', 'MTOUTNO290', 'bill names CB/CHALLAN/25-26/326 + 333, clamps of CPL0000053 / CPL0000048; IN docket MTOUTNO290 on the weighbridge day 19-01-2026'],
      ['252660492', 'MTOUTNO112', 'no challan on the bill (verbal); the truck of 22-11-2025, 6,890 kg = IN docket MTOUTNO112'],
    ]) out.push(await relinkToMovement(bill, docket, why, by).catch((e: unknown) => `${bill}: NOT changed – ${msg(e)}`));
    return out;
  }, { by: { id: 0, username: 'system', name: 'Checked on challan 17-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  // Puja 16/17-12-2026: Bihar UA25Y-00013 pipe earthing call (600 sets, 22-12-2026) – bought-out bolts, GI pipe, drilling accepted.
  await once('once_20261217_bihar_pipe_call', 'Bihar UA25Y-00013: HBN / PW / SW bought-out, PI from GI pipe, 600 PI accepted at drilling', async () => {
    const { biharPipeCall } = await import('./biharPipeCall');
    return biharPipeCall();
  }, { by: { id: 0, username: 'system', name: 'Puja Agarwal statement 16/17-12-2026 (entered by system)', role: 'Admin' } as AuthUser, refId: 17 });
  // Puja 17-12-2026: lab register from Satya's mail of 02-12-2026 + every instrument our work needs (chemical and mechanical).
  await once('once_20261217_lab_instruments', 'QC lab: instruments of Satya\'s list loaded, required instruments (dimensional, mechanical, chemical) marked available / not available', async () => {
    const { labInstruments } = await import('./labInstruments');
    return labInstruments();
  }, { by: { id: 0, username: 'system', name: 'Satya list 02-12-2026 (entered by system on Puja\'s instruction)', role: 'Admin' } as AuthUser, refId: null });
  // Laser 17-12-2026 (Arpan): contact person on inspection calls = Mr. Soumitra Dey.
  await once('once_20261217_call_contact_soumitra', 'Inspection calls: contact person Mr. Soumitra Dey (Laser mail 17-12-2026)', async () => {
    const { callContactSoumitra } = await import('./callContact');
    return callContactSoumitra();
  }, { by: { id: 0, username: 'system', name: 'Laser mail 17-12-2026 (Arpan) – entered by system for Puja', role: 'Admin' } as AuthUser, refId: null });
  // Puja 17-12-2026 ("in sabko hold se hatao", "hold bolkar koi stock nahi hoga").
  const holdBy = { id: 0, username: 'system', name: 'Puja Agarwal instruction 17-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
  await once('once_20261217_stock_hold_off', 'Stock: every row taken off "on hold" – to its order or free', async () => {
    const { stockHoldOff } = await import('./stockHoldOff');
    return stockHoldOff(holdBy);
  }, { by: holdBy, refId: null });
  // Puja 17-12-2026 ("indent ki mapping check kro firse"): read only, the result is the audit entry (one line each).
  await once('once_20261217_indent_mapping_check', 'Indent mapping check: issued indents against BOM, marks and receipts (read only)', async () => {
    const { indentMappingCheck } = await import('@/modules/rm/server/indentMappingCheck');
    return indentMappingCheck();
  }, { by: { id: 0, username: 'system', name: 'Indent mapping check 17-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  const linkBy = { id: 0, username: 'system', name: 'Indent mapping 17-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser;
  await once('once_20261217_receipt_indent_line', 'Received rows without an indent line tied to their line', async () => {
    const { linkLooseReceipts } = await import('@/modules/rm/server/indentMappingCheck');
    return linkLooseReceipts(linkBy);
  }, { by: linkBy, refId: null });
  // Puja 17-12-2026: LCC – Shiw Shakti entered twice ("thik kro"), JB-1 / BO-17 "humara PO m h hi ni", foundation bolts "GMD se kharide gae".
  const lccBy = { id: 0, username: 'system', name: 'Puja Agarwal instruction 17-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
  await once('once_20261217_lcc_corrections', 'LCC 42008150: double Shiw Shakti entry removed, items not in the PO removed, foundation bolts bought from GMD', async () => {
    const { lccCorrections } = await import('./lccCorrections1712');
    return lccCorrections(lccBy);
  }, { by: lccBy, refId: 5 });
  await once('once_20261218_lcc_jb3_off', 'LCC 42008150: junction box (JB-3) removed – not in the party PO', async () => {
    const { lccJb3Off } = await import('./lccCorrections1712');
    return lccJb3Off({ ...lccBy, name: 'Puja Agarwal instruction 18-12-2026 (entered by system)' } as AuthUser);
  }, { by: lccBy, refId: 5 });
  // Puja 18-12-2026 (rule 264): default drawing details / legacy drawings for marks without a part drawing, all live orders.
  await once('once_20261218_default_drawings', 'All live orders: marks without a part drawing take the same part\'s drawing details (same docket / client / legacy) and part drawings are generated', async () => {
    const { defaultDrawingsAll } = await import('@/modules/drawingmap/server/defaultDrawings');
    return (await defaultDrawingsAll({ apply: true })).lines;
  }, { refId: 10 });
  // Puja 18-12-2026 (rule 265): drawing missing = the order's sender is mailed at once; a drawing never holds the indent.
  await once('once_20261218_drawing_mail_indent', 'Drawing follow-up mails switched on (sent at once from Puja\'s Laser mailbox); indents waiting only for drawings released', async () => {
    const out: string[] = [];
    const { runDrawingFollowups, holdFollowup } = await import('@/modules/drawingmap/server/drawingFollowups');
    const admin = { id: 0, username: 'system', name: 'Puja Agarwal instruction 18-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
    // 1. rows built with the switch still off (Draft), so the UPCL rows can be held before anything goes out
    const first = await runDrawingFollowups(admin.name).catch((e: unknown) => ({ error: msg(e) }));
    out.push(`built: ${JSON.stringify(first).slice(0, 300)}`);
    // 2. UPCL (docket of NC26Y-00016): the line-formation drawings came on 16-12 – the base-channel question is with Saurav
    const upcl = await prisma.$queryRawUnsafe<{ id: number; po: string }[]>(
      `SELECT f.id, o.po_number AS po FROM drawing_followups f JOIN orders o ON o.id = f.order_id WHERE f.status NOT IN ('CLOSED','HELD') AND o.docket_id = (SELECT docket_id FROM orders WHERE id = 10)`,
    ).catch(() => []);
    for (const r of upcl) out.push(`held ${r.po} #${r.id}: ${await holdFollowup(r.id, 'UPCL line formation drawings received 16-12-2026 (Saurav) – base channel = UK-STP-DP-6 / DP-4 being confirmed with Saurav', admin).catch((e: unknown) => msg(e))}`);
    // 3. switch on + every 30 minutes
    const cur = await prisma.execSetting.findUnique({ where: { key: 'DRAWING_FOLLOWUP_AUTO_SEND' } });
    if (cur) {
      await prisma.execSetting.update({ where: { key: 'DRAWING_FOLLOWUP_AUTO_SEND' }, data: { value: 'true', pendingInput: false, updatedByName: admin.name, updatedAt: new Date() } });
      await prisma.editLog.create({ data: { tableName: 'exec_settings', recordId: 0, fieldName: 'DRAWING_FOLLOWUP_AUTO_SEND', oldValue: cur.value, newValue: 'true (rule 265)', userId: null, userName: admin.name } });
      out.push('DRAWING_FOLLOWUP_AUTO_SEND = true');
    } else out.push('DRAWING_FOLLOWUP_AUTO_SEND setting not found');
    const n = await prisma.$executeRawUnsafe(`UPDATE scheduled_jobs SET schedule = '*/30 * * * *', label = 'Drawing follow-ups to clients (every 30 min; first mail at once, reminders daily 10:00)' WHERE job_key = 'drawing-followups'`).catch(() => 0);
    out.push(`schedule every 30 min: ${n ? 'set' : 'not found'}`);
    // 4. queue + send now
    const second = await runDrawingFollowups(admin.name).catch((e: unknown) => ({ error: msg(e) }));
    out.push(`sent: ${JSON.stringify(second).slice(0, 1500)}`);
    // 5. indents that waited only for drawings: the MC release runs again (issues through the remaining gates)
    const { retryMcRelease } = await import('@/modules/orders/server/mcRelease');
    const ids = (await prisma.rmIndent.findMany({ where: { kind: 'PRIMARY', status: 'DRAFT' }, select: { orderId: true }, distinct: ['orderId'] })).map((x) => x.orderId);
    const r = await retryMcRelease({ orderIds: ids, why: 'rule 265 – drawing flags no longer hold the indent' }).catch((e: unknown) => ({ error: msg(e) }));
    out.push(`indents: ${JSON.stringify(r)}`);
    const issued = await prisma.rmIndent.findMany({ where: { orderId: { in: ids }, kind: 'PRIMARY', status: 'ISSUED', issuedAt: { gte: new Date(Date.now() - 3600_000) } }, select: { indentNo: true } });
    out.push(`issued now: ${issued.map((x) => x.indentNo).join(', ') || 'none'}`);
    return out;
  }, { refId: 10 });
  // Puja 18-12-2026 ("drawing ko approved drawings ke according match karke do … internal inspection ke waqt available ho"):
  // Lanarsy L50x50x6 part drawings re-made with the holes / slots / end cuts of the SBPDCL approved drawings
  // (LANARSY_L50_HOLES_1812, values checked by hand); new revisions wait for Satya's validation, old ones superseded.
  await once('once_20261218_lanarsy_l50_holes_v2', 'Lanarsy PO …/112: L50x50x6 part drawings re-made as per the SBPDCL approved drawings (holes / slots / end cuts) – validate', async () => {
    const { runLanarsyL50Holes1812 } = await import('./jobLanarsyL50Holes1812');
    const by = { id: 0, name: 'Puja Agarwal instruction 18-12-2026 (entered by system)' };
    const rep = await runLanarsyL50Holes1812({ apply: true, user: by, files: {}, input: null });
    return [...(rep.Summary ?? []).map((r) => `${r.Item}: ${r.Value}`), ...(rep.Marks ?? []).map((r) => `${r.Mark}: ${r.Result}${r.Reason ? ` (${r.Reason})` : ''}`), ...(rep.Errors ?? []).map((r) => `error ${r.PO}: ${r.Error}`)];
  }, { by: { id: 0, username: 'system', name: 'Puja Agarwal instruction 18-12-2026 (entered by system)', role: 'Admin' } as AuthUser, refId: 2 });
  // Puja 18-12-2026 ("forget Satya from the rule"): the Lanarsy L50x50x6 revisions made from the SBPDCL approved drawings
  // are final on Puja's word – validated in her name, no Satya validation; his task gets a closing line for these marks.
  await once('once_20261218_lanarsy_l50_validated', 'Lanarsy PO …/112: L50x50x6 part drawings (as per approved drawings) validated by Puja – no Satya validation', async () => {
    const { LANARSY_L50_FROM } = await import('@/lib/drawingmap/lanarsyL50Holes');
    const who = 'Puja Agarwal (Admin) – as per SBPDCL approved drawing, no Satya validation (18-12-2026)';
    const files = await prisma.$queryRaw<{ id: number }[]>`SELECT id FROM drawing_files WHERE status = 'CURRENT' AND meta->'holesFrom'->>'from' = ${LANARSY_L50_FROM}`;
    const refs = files.map((f) => `DF:${f.id}`);
    const rows = refs.length ? await prisma.drawingValidation.findMany({ where: { unitKind: 'PART', deletedAt: null, status: 'PENDING', drawingRef: { in: refs } }, select: { id: true, orderId: true, markNo: true, drawingNo: true, revision: true } }) : [];
    const out = [`sheets: ${files.length}`, `pending validations: ${rows.length}`];
    const now = new Date();
    for (const r of rows) {
      await prisma.drawingValidation.update({ where: { id: r.id }, data: { status: 'VALIDATED', validatedById: null, validatedByName: who, validatedAt: now, remarks: 'Validated by Puja – holes / slots / end cuts as per the SBPDCL approved drawing (no Satya validation, Puja 18-12-2026)', updatedAt: now } });
      await prisma.editLog.create({ data: { tableName: 'drawing_validations', recordId: r.id, fieldName: 'status', oldValue: 'PENDING', newValue: `VALIDATED – ${who}`, userId: null, userName: BY_PUJA.name } });
      out.push(`${r.markNo} ${r.drawingNo} r${r.revision}: validated`);
    }
    const orderIds = [...new Set(rows.map((r) => r.orderId))];
    for (const oid of orderIds) {
      const t = await prisma.adminTask.findFirst({ where: { status: 'OPEN', source: 'PART_DRAWING_VALIDATE', refTable: 'orders', refId: oid }, orderBy: { id: 'asc' } });
      if (!t) continue;
      const line = `18-12-2026: L50x50x6 marks (${rows.filter((r) => r.orderId === oid).map((r) => r.markNo).join(', ')}) validated by Puja as per the approved drawings – no action needed.`;
      const details = `${(t.details ?? '').slice(0, Math.max(0, 3990 - line.length))}\n${line}`.slice(0, 4000);
      await prisma.adminTask.update({ where: { id: t.id }, data: { details } });
      await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: t.id, fieldName: 'details', oldValue: t.details, newValue: details, userId: null, userName: BY_PUJA.name } });
      out.push(`task #${t.id}: line added`);
    }
    return out;
  }, { by: BY_PUJA, refId: 2 });
  // Puja 19-12-2026 ("drawing ni padh pae to dimag to lagaoge … yes"): Lanarsy 2344 bracing angle (R08 / R09-2344 on
  // HT-010/011/013/014/015) gets the Detail 'A' end corner cut BC 14x28 at both ends (toe to gauge line 28, ~14 along
  // the length, as the sister bracings 2296 / 2234). New revisions re-made and validated in Puja's name (no Satya).
  await once('once_20261219_lanarsy_2344_endcut', 'Lanarsy PO …/112: 2344 bracing angle part drawings – Detail A end corner cut BC 14x28 both ends added, validated by Puja', async () => {
    const { runLanarsyL50Holes1812 } = await import('./jobLanarsyL50Holes1812');
    const { LANARSY_L50_FROM } = await import('@/lib/drawingmap/lanarsyL50Holes');
    const rep = await runLanarsyL50Holes1812({ apply: true, user: { id: 0, name: BY_PUJA.name }, files: {}, input: { kinds: 'B2344' } });
    const out = [...(rep.Summary ?? []).map((r) => `${r.Item}: ${r.Value}`), ...(rep.Marks ?? []).map((r) => `${r.Mark}: ${r.Result}${r.Reason ? ` (${r.Reason})` : ''}`), ...(rep.Errors ?? []).map((r) => `error ${r.PO}: ${r.Error}`)];
    const who = 'Puja Agarwal (Admin) – end cut as per SBPDCL approved drawing Detail A, no Satya validation (19-12-2026)';
    const files = await prisma.$queryRaw<{ id: number }[]>`SELECT id FROM drawing_files WHERE status = 'CURRENT' AND meta->'holesFrom'->>'from' = ${LANARSY_L50_FROM}`;
    const rows = files.length ? await prisma.drawingValidation.findMany({ where: { unitKind: 'PART', deletedAt: null, status: 'PENDING', drawingRef: { in: files.map((f) => `DF:${f.id}`) } }, select: { id: true, markNo: true, drawingNo: true, revision: true } }) : [];
    const now = new Date();
    for (const r of rows) {
      await prisma.drawingValidation.update({ where: { id: r.id }, data: { status: 'VALIDATED', validatedById: null, validatedByName: who, validatedAt: now, remarks: 'Validated by Puja – 2344 bracing: holes / slots + Detail A end corner cut BC 14x28 both ends (Puja 19-12-2026)', updatedAt: now } });
      await prisma.editLog.create({ data: { tableName: 'drawing_validations', recordId: r.id, fieldName: 'status', oldValue: 'PENDING', newValue: `VALIDATED – ${who}`, userId: null, userName: BY_PUJA.name } });
      out.push(`${r.markNo} ${r.drawingNo} r${r.revision}: validated`);
    }
    return out;
  }, { by: BY_PUJA, refId: 2 });
  // 20-12-2026: Detail A re-read at 600 dpi – the cut is 16 (not 14) along the length x 28; sheets re-made again.
  await once('once_20261220_lanarsy_2344_endcut_16x28', 'Lanarsy PO …/112: 2344 bracing angle part drawings – Detail A end corner cut corrected to BC 16x28 both ends, validated by Puja', async () => {
    const { runLanarsyL50Holes1812 } = await import('./jobLanarsyL50Holes1812');
    const { LANARSY_L50_FROM } = await import('@/lib/drawingmap/lanarsyL50Holes');
    const rep = await runLanarsyL50Holes1812({ apply: true, user: { id: 0, name: BY_PUJA.name }, files: {}, input: { kinds: 'B2344' } });
    const out = [...(rep.Summary ?? []).map((r) => `${r.Item}: ${r.Value}`), ...(rep.Marks ?? []).map((r) => `${r.Mark}: ${r.Result}${r.Reason ? ` (${r.Reason})` : ''}`), ...(rep.Errors ?? []).map((r) => `error ${r.PO}: ${r.Error}`)];
    const who = 'Puja Agarwal (Admin) – end cut as per SBPDCL approved drawing Detail A, no Satya validation (20-12-2026)';
    const files = await prisma.$queryRaw<{ id: number }[]>`SELECT id FROM drawing_files WHERE status = 'CURRENT' AND meta->'holesFrom'->>'from' = ${LANARSY_L50_FROM}`;
    const rows = files.length ? await prisma.drawingValidation.findMany({ where: { unitKind: 'PART', deletedAt: null, status: 'PENDING', drawingRef: { in: files.map((f) => `DF:${f.id}`) } }, select: { id: true, markNo: true, drawingNo: true, revision: true } }) : [];
    const now = new Date();
    for (const r of rows) {
      await prisma.drawingValidation.update({ where: { id: r.id }, data: { status: 'VALIDATED', validatedById: null, validatedByName: who, validatedAt: now, remarks: 'Validated by Puja – 2344 bracing: holes / slots + Detail A end corner cut BC 16x28 both ends (re-read at 600 dpi, Puja 20-12-2026)', updatedAt: now } });
      await prisma.editLog.create({ data: { tableName: 'drawing_validations', recordId: r.id, fieldName: 'status', oldValue: 'PENDING', newValue: `VALIDATED – ${who}`, userId: null, userName: BY_PUJA.name } });
      out.push(`${r.markNo} ${r.drawingNo} r${r.revision}: validated`);
    }
    return out;
  }, { by: BY_PUJA, refId: 2 });
  // Puja 20-12-2026 ("khud kro" + "against the other matching parts too"): V-cross arm ISMC 75x40 / 1476 – the old
  // annexure sheet showed a straight bar. New part drawings (notch-and-bend, 4 V-notches 63 x 68 deep at 80 / 545 /
  // 931 / 1396, bend 49.5 deg, calculated from the approved V 80/302/386/302/80; scripts/drawings/
  // lanarsy_v_cross_arm_1476.py) were uploaded for all 5 Lanarsy marks (HT-007 / 007A R04, HT-022 / 022A / 022C 905).
  // Validated here in Puja's name; other orders' V-cross arms (75x40) are listed for the follow-up.
  await once('once_20261220_lanarsy_v_cross_arm_notch', 'Lanarsy PO …/112: V-cross arm 75x40 / 1476 part drawings (notch-and-bend) validated by Puja; other orders\' V-cross arms listed', async () => {
    const out: string[] = [];
    const files = await prisma.drawingFile.findMany({ where: { kind: 'PRODUCTION', status: 'CURRENT', fileName: { startsWith: 'VCA_HT-0' } }, select: { id: true, drawingNo: true, revision: true, marks: true } });
    const who = 'Puja Agarwal (Admin) – V-cross arm notch-and-bend calculated from the SBPDCL approved V, no Satya validation (20-12-2026)';
    const now = new Date();
    const rows = files.length ? await prisma.drawingValidation.findMany({ where: { unitKind: 'PART', deletedAt: null, status: { not: 'VALIDATED' }, drawingRef: { in: files.map((f) => `DF:${f.id}`) } }, select: { id: true, markNo: true, drawingNo: true, revision: true, status: true } }) : [];
    for (const r of rows) {
      await prisma.drawingValidation.update({ where: { id: r.id }, data: { status: 'VALIDATED', validatedById: null, validatedByName: who, validatedAt: now, remarks: 'Validated by Puja – V-cross arm: 4 V-notches + 4 bends 49.5 deg, Ø22 flange holes, web slots (Puja 20-12-2026)', updatedAt: now } });
      await prisma.editLog.create({ data: { tableName: 'drawing_validations', recordId: r.id, fieldName: 'status', oldValue: r.status, newValue: `VALIDATED – ${who}`, userId: null, userName: BY_PUJA.name } });
      out.push(`${r.markNo} ${r.drawingNo} r${r.revision}: validated`);
    }
    out.unshift(`V-cross arm sheets found: ${files.length} (${files.map((f) => f.drawingNo).join(', ')}); validations set: ${rows.length}`);
    const others = await prisma.$queryRaw<{ order_id: number; mark_no: string; length_mm: number | null; total_qty: number | null }[]>`SELECT order_id, mark_no, length_mm, total_qty FROM bom_pieces WHERE order_id <> 2 AND upper(coalesce(section_key, '')) LIKE '%75%40%' AND (upper(coalesce(description, '')) LIKE '%V%CROSS%' OR upper(mark_no) LIKE '%V%CROSS%') ORDER BY order_id, mark_no LIMIT 60`.catch(() => []);
    out.push(`Other orders – V-cross arm 75x40 marks: ${others.length}`, ...others.map((o) => `order ${o.order_id} ${o.mark_no} ${o.length_mm ?? '–'} mm x ${o.total_qty ?? '–'}`));
    return out;
  }, { by: BY_PUJA, refId: 2 });
  // v2: an uploaded sheet has no validation row until one is made – create the VALIDATED row per mark (Puja's name).
  await once('once_20261220_lanarsy_v_cross_arm_validate_v2', 'Lanarsy V-cross arm part drawings (notch-and-bend) – validation rows created, validated by Puja', async () => {
    const out: string[] = [];
    const files = await prisma.drawingFile.findMany({ where: { kind: 'PRODUCTION', status: 'CURRENT', fileName: { startsWith: 'VCA_HT-0' } }, select: { id: true, orderId: true, drawingNo: true, revision: true, marks: true, basisDrawingNo: true } });
    const who = 'Puja Agarwal (Admin) – V-cross arm notch-and-bend calculated from the SBPDCL approved V, no Satya validation (20-12-2026)';
    const remarks = 'Validated by Puja – V-cross arm: 4 V-notches 63 x 68 + 4 bends 49.5 deg, Ø22 flange holes, web slots, 4 plates (Puja 20-12-2026)';
    const now = new Date();
    for (const f of files) {
      const marks = (Array.isArray(f.marks) ? (f.marks as string[]) : String(f.marks ?? '').split(/[,;]/)).map((m) => String(m).trim()).filter(Boolean);
      for (const m of marks) {
        const ref = `DF:${f.id}`;
        const has = await prisma.drawingValidation.findFirst({ where: { orderId: f.orderId ?? 2, unitKind: 'PART', deletedAt: null, markNo: m, drawingRef: ref }, select: { id: true, status: true } });
        if (has?.status === 'VALIDATED') { out.push(`${m}: already validated`); continue; }
        const row = has
          ? await prisma.drawingValidation.update({ where: { id: has.id }, data: { status: 'VALIDATED', validatedById: null, validatedByName: who, validatedAt: now, remarks, updatedAt: now } })
          : await prisma.drawingValidation.create({ data: { orderId: f.orderId ?? 2, unitKind: 'PART', markNo: m, drawingRef: ref, drawingNo: f.drawingNo, revision: f.revision, approvedDrawingNo: f.basisDrawingNo ?? null, status: 'VALIDATED', remarks, validatedById: null, validatedByName: who, validatedAt: now, createdByName: BY_PUJA.name } });
        await prisma.editLog.create({ data: { tableName: 'drawing_validations', recordId: row.id, fieldName: 'status', oldValue: has?.status ?? 'NONE', newValue: `VALIDATED – ${who}`, userId: null, userName: BY_PUJA.name } });
        out.push(`${m} ${f.drawingNo} r${f.revision}: validated`);
      }
    }
    return out.length ? out : ['no V-cross arm sheet found'];
  }, { by: BY_PUJA, refId: 2 });
  // Puja 20-12-2026 (complete set): back clamps of the V-cross arm / guarding cross arm – sheets from scripts/drawings/lanarsy_back_clamps.py.
  await once('once_20261220_lanarsy_back_clamps_validate', 'Lanarsy back clamps (R18 / 922 / 919 / 918 / 920 / BC-022C-B) – holes + bends from the approved drawings, validated by Puja', async () => {
    const out: string[] = [];
    const files = await prisma.drawingFile.findMany({ where: { kind: 'PRODUCTION', status: 'CURRENT', fileName: { startsWith: 'CLP_HT-0' } }, select: { id: true, orderId: true, drawingNo: true, revision: true, marks: true, basisDrawingNo: true } });
    const who = 'Puja Agarwal (Admin) – back clamp holes + bends from the SBPDCL approved drawing, no Satya validation (20-12-2026)';
    const remarks = 'Validated by Puja – back clamp: Ø18 holes matching the V-cross arm / guarding cross arm, 4 bends as approved (Puja 20-12-2026)';
    const now = new Date();
    for (const f of files) {
      const marks = (Array.isArray(f.marks) ? (f.marks as string[]) : String(f.marks ?? '').split(/[,;]/)).map((m) => String(m).trim()).filter(Boolean);
      for (const m of marks) {
        const ref = `DF:${f.id}`;
        const has = await prisma.drawingValidation.findFirst({ where: { orderId: f.orderId ?? 2, unitKind: 'PART', deletedAt: null, markNo: m, drawingRef: ref }, select: { id: true, status: true } });
        if (has?.status === 'VALIDATED') { out.push(`${m}: already validated`); continue; }
        const row = has
          ? await prisma.drawingValidation.update({ where: { id: has.id }, data: { status: 'VALIDATED', validatedById: null, validatedByName: who, validatedAt: now, remarks, updatedAt: now } })
          : await prisma.drawingValidation.create({ data: { orderId: f.orderId ?? 2, unitKind: 'PART', markNo: m, drawingRef: ref, drawingNo: f.drawingNo, revision: f.revision, approvedDrawingNo: f.basisDrawingNo ?? null, status: 'VALIDATED', remarks, validatedById: null, validatedByName: who, validatedAt: now, createdByName: BY_PUJA.name } });
        await prisma.editLog.create({ data: { tableName: 'drawing_validations', recordId: row.id, fieldName: 'status', oldValue: has?.status ?? 'NONE', newValue: `VALIDATED – ${who}`, userId: null, userName: BY_PUJA.name } });
        out.push(`${m} ${f.drawingNo} r${f.revision}: validated`);
      }
    }
    return out.length ? out : ['no back clamp sheet found'];
  }, { by: BY_PUJA, refId: 2 });
  // Puja 18-12-2026 ("Satya ko hata do, sab ko mere behalf par validate kar do, ek bar check karke"): every live order's
  // pending part drawings checked once by the rules (autoValidateForPuja) – pass = validated in Puja's name; Satya's open
  // "Validate part drawings" tasks move to Puja with what is still held and why.
  await once('once_20261218_puja_validate_all', 'All live orders: pending part drawings checked and validated on Puja\'s behalf (no Satya validation); held ones listed', async () => {
    const { autoValidateForPuja } = await import('@/modules/drawingValidation/server/service');
    const orders = await prisma.$queryRaw<{ id: number; po: string }[]>`SELECT DISTINCT o.id, o.po_number AS po FROM orders o JOIN drawing_files f ON f.order_id = o.id AND f.status = 'CURRENT' AND f.kind = 'PRODUCTION' WHERE o.cancel_status IS NULL ORDER BY o.id`;
    const puja = await prisma.user.findFirst({ where: { name: { contains: 'Puja', mode: 'insensitive' }, isActive: true }, select: { id: true, name: true } });
    const out: string[] = [];
    let v = 0;
    let h = 0;
    for (const o of orders) {
      try {
        const r = await autoValidateForPuja(o.id);
        v += r.validated.length;
        h += r.held.length;
        if (r.validated.length || r.held.length) out.push(`${o.po}: validated ${r.validated.length}, held ${r.held.length}${r.held.length ? ` (${r.held.slice(0, 8).map((x) => `${x.mark}: ${x.why.join('; ')}`).join(' | ')}${r.held.length > 8 ? ' …' : ''})` : ''}`);
        const t = await prisma.adminTask.findFirst({ where: { status: 'OPEN', source: 'PART_DRAWING_VALIDATE', refTable: 'orders', refId: o.id }, orderBy: { id: 'asc' } });
        if (t) {
          const line = `18-12-2026: Satya removed from validation (Puja). ${r.validated.length} validated on Puja's behalf after the rule check; ${r.held.length ? `still to check: ${r.held.map((x) => `${x.mark} (${x.why.join('; ')})`).join(', ')}` : 'nothing left'}.`;
          const details = `${(t.details ?? '').slice(0, Math.max(0, 3990 - line.length))}\n${line}`.slice(0, 4000);
          const done = !r.held.length;
          await prisma.adminTask.update({ where: { id: t.id }, data: { details, assignedToUserId: puja?.id ?? null, assignedToName: puja?.name ?? 'Puja Agarwal', ...(done ? { status: 'CLOSED', closedAt: new Date(), closedByName: BY_PUJA.name } : {}) } });
          await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: t.id, fieldName: 'assigned_to / details', oldValue: `${t.assignedToName ?? ''} · ${t.status}`, newValue: `${puja?.name ?? 'Puja Agarwal'} · ${done ? 'DONE' : 'OPEN'} · ${line}`.slice(0, 4000), userId: null, userName: BY_PUJA.name } });
        }
      } catch (e) {
        out.push(`${o.po}: error ${(e as Error).message}`);
      }
    }
    return [`orders: ${orders.length}`, `validated on Puja's behalf: ${v}`, `held (rule check failed): ${h}`, ...out];
  }, { by: BY_PUJA, refId: null });
  // Puja 19-12-2026 ("jo aa chuka hai uske hisaab se code m data update kro provider k naam se"): Satya's WhatsApp data of 18-12.
  const { SATYA_1812, ssis121Lengths, lanarsyCutCount, lanarsyDoubleBooking, lanarsy1737On1812, oldCardReport, cards1812Report, closeOrMergeOldCard, closeDeadOrderCardLines, validateCheckedCards, mergeDoublePlanned, fixMergeDoublePlanned, labLocateInstruments, upclLot1Inspection } = await import('./satyaData1812');
  await once('once_20261219_ssis121_lengths', 'Shiw Shakti GRN RCV-261210-SSIS121: bar lengths as measured by Satya (18-12-2026)', () => ssis121Lengths(), { by: SATYA_1812, refId: 5 });
  // Puja 19-12-2026 "tum code m fix kro": the double booking goes first, then the count compares with the corrected book.
  await once('once_20261219_lanarsy_double', 'Lanarsy L50x50x6: old-stock cutting of 01-12 entered twice (1940 x 36, 1737 x 69) – second booking removed as per Satya\'s count', () => lanarsyDoubleBooking(), { by: SATYA_1812, refId: 2 });
  // Read-only check (Puja 20-12-2026): who booked the 1737 mm pieces on 18-12 and from which card.
  await once('once_20261220_lanarsy_1737_check', 'Lanarsy L50x50x6 1737 mm rows of 18-12-2026 – who / card / bars (read only)', async () => {
    const out = await lanarsy1737On1812();
    await prisma.adminTask.create({ data: { title: 'Lanarsy 1737 mm – 18-12-2026 cutting rows (check)', details: out.join(' | ').slice(0, 4000), status: 'OPEN', source: 'ONCE_FIX', refTable: 'orders', refId: 2, createdByName: 'system (Claude for Puja)', assignedToName: 'Puja Agarwal' } }).catch(() => null);
    return out;
  }, { by: SATYA_1812, refId: 2 });
  // Read-only (Puja 20-12-2026 "phle dekhna hoga"): card PC-261202-001 and Lanarsy orders, one audit row per line.
  await once('once_20261220_old_card_report', 'Card PC-261202-001 + Lanarsy orders – report (read only)', async () => {
    const out = await oldCardReport();
    for (const [i, l] of out.entries()) await prisma.editLog.create({ data: { tableName: 'app_maintenance', recordId: i + 1, fieldName: `old_card_report ${String(i + 1).padStart(3, '0')}`, oldValue: null, newValue: l.slice(0, 4000), ...auditUser(SATYA_1812) } }).catch(() => null);
    return [`${out.length} lines – see audit rows "old_card_report"`];
  }, { by: SATYA_1812, refId: 2 });
  await once('once_20261220_cards_1812_report', 'WO-2 cutting rows of 18-12-2026 by card – report (read only)', async () => {
    const out = await cards1812Report();
    for (const [i, l] of out.entries()) await prisma.editLog.create({ data: { tableName: 'app_maintenance', recordId: i + 1, fieldName: `cards_1812_report ${String(i + 1).padStart(3, '0')}`, oldValue: null, newValue: l.slice(0, 4000), ...auditUser(SATYA_1812) } }).catch(() => null);
    return [`${out.length} lines – see audit rows "cards_1812_report"`];
  }, { by: SATYA_1812, refId: 2 });
  // Puja 20-12-2026 8:52 pm: cancelled-contract lines closed, live balances back to the open need for the new cutting plan.
  await once('once_20261220_old_card_close_merge', 'Card PC-261202-001: cancelled-contract lines closed, live balances merged into the new cutting plan (Puja 20-12-2026)', () => closeOrMergeOldCard({ ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser), { by: { ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser, refId: 2 });
  await once('once_20261220_close_dead_order_card_lines', 'Open card lines of cancelled / superseded / short-closed orders closed (Puja 20-12-2026 rule)', () => closeDeadOrderCardLines({ ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser), { by: { ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser, refId: null });
  await once('once_20261220_validate_checked_cards', 'Cards checked and validated for Puja (no FAIL only) – 20-12-2026', () => validateCheckedCards({ ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (system check)' } as AuthUser), { by: { ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (system check)' } as AuthUser, refId: null });
  await once('once_20261220_merge_double_planned', 'Double-planned marks merged to one balance line (Puja 20-12-2026)', () => mergeDoublePlanned({ ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser), { by: { ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser, refId: null });
  await once('once_20261220_merge_double_planned_fix', 'Merge corrected: plan never raised above planned qty (20-12-2026)', () => fixMergeDoublePlanned({ ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser), { by: { ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser, refId: null });
  await once('once_20261220_validate_checked_cards_2', 'Cards re-checked after merge + approved substitutions (20-12-2026)', () => validateCheckedCards({ ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (system check)' } as AuthUser), { by: { ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (system check)' } as AuthUser, refId: null });
  await once('once_20261220_lab_locate', 'Lab instruments to locate in the factory (Puja 20-12-2026)', () => labLocateInstruments(), { by: { ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser, refId: null });
  await once('once_20261220_upcl_lot1_inspection', 'UPCL Lot 1 joint inspection 02-12 + DA 1583 recorded on NC26Y-00008 (Puja 20-12-2026)', () => upclLot1Inspection({ ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser), { by: { ...BY_PUJA, name: 'Puja Agarwal instruction 20-12-2026 (entered by system)' } as AuthUser, refId: null });
  await once('once_20261221_cpl14_15_fix', 'CPL0000014 / 15 moved from PT25Y-00006 to AJ24Y-00026 / BW25Y-00006; PT25Y-00006 details (Puja 21-12-2026)', async () => (await import('./arpanLegacyAnswers')).fixCpl14And15('Puja Agarwal instruction 21-12-2026 (entered by system)'), { refId: null });
  await once('once_20261221_avirup_zinc_tc_fix', 'Zinc TC message: wrong Avirup (9038597447) unsent, sent to Avirup Bhattacherjee 9147412674 (Puja 21-12-2026)', async () => {
    const out: string[] = [];
    const wrong = await prisma.waOutbox.findFirst({ where: { refTable: 'puja_msgs_2112', kind: 'PURCHASE_ZINC_TC', toNumber: { contains: '9038597447' } }, select: { id: true, body: true } });
    let body = 'Avirup, zinc ingot purchase ke TC (IS 209, 99.95% Zn) – purani saari zinc purchases ke TC app mein upload / update kar do (jaise steel mill TC), aur aage har zinc purchase ke saath. – Puja';
    if (wrong) {
      body = wrong.body;
      const { outboxAction } = await import('@/modules/stores/server/common');
      out.push(await outboxAction(wrong.id, 'UNSEND', 'Puja Agarwal instruction 21-12-2026 (wrong contact)').catch((e: Error) => `unsend #${wrong.id} failed: ${e.message}`));
    }
    const { waQueue } = await import('@/lib/wa/outbox');
    const r = await waQueue(['919147412674'], body, { kind: 'PURCHASE_ZINC_TC', toName: 'Avirup Bhattacherjee', refTable: 'puja_msgs_2112', refId: 2, by: 'Puja Agarwal instruction 21-12-2026', urgent: true });
    out.push(`queued to 919147412674: ${r.map((x) => (x.ok ? x.id : x.error)).join(', ')}`);
    const { flushOutbox } = await import('@/modules/stores/server/common');
    await flushOutbox().catch((e: Error) => out.push(`flush: ${e.message}`));
    return out;
  }, { by: { ...BY_PUJA, name: 'Puja Agarwal instruction 21-12-2026 (entered by system)' } as AuthUser, refId: null });
  await once('once_20261219_lanarsy_cut_count', 'Lanarsy L50x50x6 cut pieces: Satya\'s count of 18-12-2026 (2296 x 36, 1940 x 36, 1737 x 69)', async () => {
    const out = await lanarsyCutCount();
    const gaps = out.filter((l) => /less|short|Head Office/.test(l));
    if (gaps.length) {
      const puja = await prisma.user.findFirst({ where: { name: { contains: 'Puja', mode: 'insensitive' }, isActive: true }, select: { id: true, name: true } });
      await prisma.adminTask.create({ data: { title: 'Lanarsy L50x50x6: Satya\'s count is less than the app (18-12-2026) – check the production entries', details: `${gaps.join(' | ')} | Note: Souren started cutting 1737 mm from 5240 bars after Satya's count (18-12, 3:04 pm).`.slice(0, 2000), status: 'OPEN', source: 'ONCE_FIX', refTable: 'orders', refId: 2, createdByName: SATYA_1812.name, assignedToUserId: puja?.id ?? null, assignedToName: puja?.name ?? 'Puja Agarwal' } }).catch(() => null);
    }
    return out;
  }, { by: SATYA_1812, refId: 2 });
  // Puja 19-12-2026 ("krdo"): "drawing to confirm" mails go out by themselves too; LCC's client mails go through Arpan
  // (he forwards), so the LCC rows are held and sent to Arpan on WhatsApp instead.
  await once('once_20261219_followup_to_confirm', 'Drawing "to confirm" follow-ups switched to automatic; LCC rows held (client mails go through Arpan)', async () => {
    const out: string[] = [];
    const { runDrawingFollowups, holdFollowup } = await import('@/modules/drawingmap/server/drawingFollowups');
    const admin = { id: 0, username: 'system', name: 'Puja Agarwal instruction 19-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
    const lcc = await prisma.$queryRawUnsafe<{ id: number; po: string }[]>(
      `SELECT f.id, o.po_number AS po FROM drawing_followups f JOIN orders o ON o.id = f.order_id WHERE f.status NOT IN ('CLOSED','HELD','SENT') AND (o.client ILIKE '%LCC%' OR f.to_emails ILIKE '%lccengineering%')`,
    ).catch(() => []);
    for (const r of lcc) out.push(`held ${r.po} #${r.id}: ${await holdFollowup(r.id, 'LCC client mails go through Arpan (he forwards) – sent to Arpan on WhatsApp', admin).catch((e: unknown) => msg(e))}`);
    const res = await runDrawingFollowups(admin.name).catch((e: unknown) => ({ error: msg(e) }));
    out.push(`run: ${JSON.stringify(res).slice(0, 1500)}`);
    return out;
  }, { refId: 5 });
  // Puja 20-12-2026: planning nos. 104 / 105 were against Sasaram (UA26Y-00011).
  await once('once_20261220_sasaram_planning_104_105', 'Planning nos. 104 and 105 → Sasaram PO UA26Y-00011 (legacy planning lines, register lots, legacy dispatch lines), then backward mapping again', async () => (await import('./sasaramPlanning')).sasaramPlanning(), { refId: null });
  // Second run: the planning nos. are only on the movement / dispatch lines (planning_key 104@ / 105@).
  await once('once_20261220_sasaram_planning_moves', 'Planning 104 / 105 movement + dispatch lines → Sasaram UA26Y-00011', async () => (await import('./sasaramPlanning')).sasaramPlanning(), { refId: null });
  // Puja 20-12-2026: "last digits check kro" – planning nos. whose digits end in 104 / 105.
  await once('once_20261220_sasaram_planning_digits', 'Planning nos. ending in 104 / 105 (any prefix) → Sasaram UA26Y-00011 where on no order; others reported', async () => (await import('./sasaramPlanningDigits')).sasaramPlanningDigits(), { refId: null });
  // Puja 20-12-2026: "usi k sath map krna" (bills of planning 104 / 105) + "117 bhi shyd wahi tha" (117 reported only).
  await once('once_20261220_sasaram_bills_117', 'Job-work bills of planning 104 / 105 → Sasaram UA26Y-00011 (rule, one-to-one); planning 117 reported', async () => (await import('./sasaramBills')).sasaramBills(BY_PUJA), { refId: null });
  await once('once_20261220_sasaram_planning_list', 'Report: every planning no. on Sasaram UA26Y-00011 (nothing changed)', async () => (await import('./sasaramPlanningList')).sasaramPlanningList(), { refId: null });
  await once('once_20261220_sasaram_planning_list2', 'Report: every planning no. on Sasaram UA26Y-00011 incl. legacy orders of the same PO no. (nothing changed)', async () => (await import('./sasaramPlanningList')).sasaramPlanningList(), { refId: null });
  // Puja 20-12-2026 "usi k sath map krna": legacy order #80 "UA26Y-00011" (planning CPL0000104 / 105) was on no app order.
  await once('once_20261220_sasaram_lg_order_link', 'Legacy order with PO no. UA26Y-00011 → Sasaram order; bills + backward mapping re-run', async () => (await import('./sasaramPlanningList')).linkSasaramLegacyOrder(BY_PUJA), { refId: null });
  // Rule 280 (Puja 20-12-2026 "planning wise order k against sare matches complete kro"): all legacy orders on no app order whose PO no. is one app order.
  await once('once_20261220_lg_orders_by_po', 'Legacy orders on no app order → the app order with the same PO no. (rule 280); backward mapping re-run', async () => {
    const r = await (await import('@/modules/legacy/server/lgOrderLink')).linkLegacyOrdersByPo(BY_PUJA.name);
    const out = [`linked ${r.linked.length}: ${r.linked.join('; ').slice(0, 1500)}`, `two app orders (not linked) ${r.twoOrders.length}: ${r.twoOrders.join('; ').slice(0, 600)}`, `legacy orders still on no app order: ${r.noOrder}`];
    if (r.linked.length) {
      const { backwardMapping } = await import('./backwardMapping');
      out.push(...(await backwardMapping().catch((e: Error) => [`backward mapping: ${e.message}`])).slice(-6));
    }
    return out;
  }, { refId: null });
  await once('once_20261220_lg_orders_report', 'Report: legacy orders linked by rule 280 + those still on no app order (nothing changed)', async () => (await import('@/modules/legacy/server/lgOrderLink')).lgOrderLinkReport(), { refId: null });
  await once('once_20261220_lg_orders_report2', 'Report: legacy orders linked by rule 280 + those still on no app order (nothing changed)', async () => (await import('@/modules/legacy/server/lgOrderLink')).lgOrderLinkReport(), { refId: null });
  await once('once_20261220_lg_orders_report3', 'Report: legacy orders linked by rule 280 + those still on no app order (nothing changed)', async () => (await import('@/modules/legacy/server/lgOrderLink')).lgOrderLinkReport(), { refId: null });
  // Puja 20-12-2026 "ni abhi phle fix kro": legacy order OZ25302-001 (planning CPL0000067) – its Tally ref is saved on UA25Y-00005 (order_ref_aliases).
  await once('once_20261220_lg_order_oz25302', 'Legacy order OZ25302-001 → UA25Y-00005 (Tally order ref alias on that order); backward mapping', async () => {
    const o = await prisma.$queryRaw<{ id: number; po: string }[]>`SELECT o.id, o.po_number AS po FROM orders o JOIN order_ref_aliases a ON a.order_id = o.id WHERE regexp_replace(upper(a.alias_key), '[^A-Z0-9]', '', 'g') = 'OZ25302001' GROUP BY 1, 2`;
    if (o.length !== 1) return [`alias OZ25302-001 names ${o.length} app orders (${o.map((x) => x.po).join(', ')}) – not linked`];
    const l = await prisma.$queryRaw<{ id: number }[]>`SELECT id FROM lg_order WHERE order_id IS NULL AND regexp_replace(upper(po_no), '[^A-Z0-9]', '', 'g') = 'OZ25302001'`;
    for (const x of l) {
      await prisma.$executeRaw`UPDATE lg_order SET order_id = ${o[0].id}, link_status = 'LINKED_APP_ORDER', updated_at = now() WHERE id = ${x.id}`;
      await prisma.editLog.create({ data: { tableName: 'lg_order', recordId: x.id, fieldName: 'order_id', oldValue: null, newValue: `${o[0].id} (${o[0].po}) – Tally order ref OZ25302-001 saved on this order (Puja 20-12-2026)`, userId: null, userName: BY_PUJA.name } });
    }
    const out = [`legacy OZ25302-001 → ${o[0].po}: ${l.length} legacy order(s)`];
    if (l.length) { const { backwardMapping } = await import('./backwardMapping'); out.push(...(await backwardMapping().catch((e: Error) => [`backward mapping: ${e.message}`])).slice(-6)); }
    return out;
  }, { refId: null });
  // Puja 20-12-2026: "line items se match krk map krdo, 117/118 to Sasaram ka hi tha".
  await once('once_20261220_kgn_117_118_sasaram', 'Legacy "117, 118/123/PR/NBPDCL/2025" (CPL0000081): lines matching Sasaram BOM → UA26Y-00011, rest → 123/PR/NBPDCL/2025', async () => (await import('./kgnSplit')).kgnSplit(BY_PUJA.name), { refId: null });
  await once('once_20261220_kgn_117_118_sasaram2', 'Legacy "117, 118/123/PR/NBPDCL/2025" (CPL0000081): lines matching Sasaram BOM / Sasaram legacy planning lines → UA26Y-00011, rest → 123/PR/NBPDCL/2025', async () => (await import('./kgnSplit')).kgnSplit(BY_PUJA.name), { refId: null });
  // Puja 20-12-2026: Lanarsy PO 72 – find it in the info@ mailbox (read-only), keep the copies; nothing booked.
  await once('once_20261220_lanarsy_072_mail', 'Search info@ mailbox for Lanarsy PO 72 (2025-26/072) and keep the PO copies in S3', async () => (await import('./lanarsy072')).lanarsy072(), { refId: null });
  await once('once_20261220_lanarsy_072_mail2', 'Search info@ mailbox for Lanarsy PO 72 (2025-26/072) and keep the PO copies in S3', async () => (await import('./lanarsy072')).lanarsy072(), { refId: null });
  await once('once_20261220_cpl81_report', 'Report: every legacy place of planning CPL0000081 (117 / 118 / 123)', async () => (await import('./cpl81Report')).cpl81Report(), { refId: null });
  await once('once_20261220_cpl81_link_rows', 'Report: planning register (link sheet) rows of CPL0000081', async () => (await import('./cpl81Report')).cpl81LinkRows(), { refId: null });
  await once('once_20261220_kgn_purchase', 'Report: KGN Trading – Tally sales vs outside purchases (stay set / earthing) vs app order', async () => (await import('./kgnPurchase')).kgnPurchase(), { refId: null });
  await once('once_20261220_kgn_fab_purchase', 'Report: fabricated / structural material bought from outside, Jan–Aug 2026 (KGN check)', async () => (await import('./kgnPurchase')).kgnFabPurchase(), { refId: null });
  await once('once_20261220_purchases_around_2605', 'Report: all Tally purchases 15-05..10-06-2026 (KGN check)', async () => (await import('./kgnPurchase')).purchasesAround2605(), { refId: null });
  await once('once_20261220_clamp_recheck', 'Report: Professional India clamp bill vs S.K. Industries (Tally purchase / job work)', async () => (await import('./kgnPurchase')).clampRecheck(), { refId: null });
  // Puja 20-12-2026: "ise KGN ke order se jodo … balance ghar pe bana hoga, V-cross arm bahar se liye the".
  await once('once_20261220_kgn_link', 'KGN 123/PR/NBPDCL/2025: bought-out purchases + legacy planning CPL0000081 linked; balance made at Ceebuild reported', async () => (await import('./kgnLink')).kgnLink(), { refId: null });
  // Puja 20-12-2026 "map kro" + "2.50 kahan se aaya tha?": contractor bill lines re-mapped with the GI-out records;
  // where the Maa Bhagabati rate lines (RT-005 / RT-006) came from.
  await once('once_20261220_cb_remap', 'Contractor bills: lines re-mapped to orders with the GI-out records (app GI challans + legacy GI-out register)', async () => {
    const { remapContractorBills } = await import('@/modules/accounts/server/contractorBillMarks');
    const r = await remapContractorBills('system: once-fix 20-12-2026');
    return [`${r.changed} of ${r.lines} rule-mapped lines changed`];
  }, { refId: null });
  await once('once_20261220_rt006_origin_v2', 'Report: where the Maa Bhagabati V-bracket rates (RT-005 / RT-006) in the vendor rate contracts came from', async () => {
    const rows = await prisma.$queryRaw<{ id: number; item: string; rate: number; ef: string; vt: string | null; by: string | null; at: string; rem: string | null }[]>`
      SELECT v.id, v.item, v.rate::float AS rate, to_char(v.effective_from, 'YYYY-MM-DD') AS ef, to_char(v.valid_to, 'YYYY-MM-DD') AS vt, v.created_by_name AS by,
             to_char(v.created_at, 'YYYY-MM-DD HH24:MI') AS at, left(v.remarks, 160) AS rem
        FROM vendor_rate_contracts v JOIN party_master p ON p.id = v.party_id WHERE p.name ILIKE '%bhagabati%' ORDER BY v.id`;
    const out = rows.map((r) => `#${r.id} ${r.item.slice(0, 50)} Rs ${r.rate} from ${r.ef}${r.vt ? ` to ${r.vt}` : ''} – made by ${r.by ?? '?'} on ${r.at}; ${r.rem ?? ''}`);
    const logs = await prisma.$queryRaw<{ rid: number; f: string; o: string | null; n: string | null; u: string | null; at: string }[]>`
      SELECT record_id AS rid, field_name AS f, left(old_value, 80) AS o, left(new_value, 200) AS n, user_name AS u, to_char(created_at, 'YYYY-MM-DD HH24:MI') AS at
        FROM "edit-logs" WHERE table_name = 'vendor_rate_contracts' AND record_id = ANY(${rows.map((r) => r.id)}) ORDER BY id`;
    return [...out, ...logs.map((l) => `log #${l.rid} ${l.f} by ${l.u ?? '?'} ${l.at}: ${l.o ?? ''} -> ${l.n ?? ''}`)];
  }, { refId: null });
  // RT-005 (welding 2.50) was closed by the loader's rate-id match ("RT-006" found in RT-005's remarks): valid_to before
  // its own start. Reopened (only when valid_to < effective_from), logged; contractor bill checks re-run.
  await once('once_20261221_rt005_reopen', 'Maa Bhagabati RT-005 welding rate (Rs 2.50) reopened – closed by mistake by the loader (valid_to before its own start)', async () => {
    const rows = await prisma.$queryRaw<{ id: number; vt: string }[]>`
      SELECT v.id, to_char(v.valid_to, 'YYYY-MM-DD') AS vt FROM vendor_rate_contracts v JOIN party_master p ON p.id = v.party_id
       WHERE p.name ILIKE '%bhagabati%' AND v.remarks LIKE '%(RT-005)%' AND v.valid_to IS NOT NULL AND v.valid_to < v.effective_from`;
    for (const r of rows) {
      await prisma.$executeRaw`UPDATE vendor_rate_contracts SET valid_to = NULL WHERE id = ${r.id}`;
      await prisma.editLog.create({ data: { tableName: 'vendor_rate_contracts', recordId: r.id, fieldName: 'valid_to', oldValue: r.vt, newValue: null, userName: BY_SYS_CB.name } });
    }
    const { recheckContractorBills } = await import('@/modules/accounts/server/contractorBillMarks');
    const n = await recheckContractorBills().catch(() => 0);
    return [`${rows.length} rate line(s) reopened`, `contractor bill checks re-run on ${n} lines`];
  }, { refId: null, by: BY_SYS_CB });
  await once('once_20261221_cb_trail', 'Contractor bills: re-mapped with later stages (GI in, segregation, sale) and trail with gate / kanta records', async () => {
    const { remapContractorBills } = await import('@/modules/accounts/server/contractorBillMarks');
    const r = await remapContractorBills('system: contractor bill trail 21-12-2026');
    return [`${r.changed} of ${r.lines} rule-mapped lines changed; trail and checks re-run`];
  }, { refId: null, by: BY_SYS_CB });
  // Puja 21-12-2026 "k": old daily operation sheet rows -> orders through their GI challans.
  // Puja 23-12-2026 "code ke through mapping fix karo, according to the rules": kg-guessed job-work links through the rules again.
  // Puja 25-12-2026 "Shree Krishna ke 47 bills thik se check kro" – report only.
  await once('once_20261225_vendor_po_emails', 'Puja 25-12 (voice): supplier PO emails filled in the vendor master from records; purchase PO auto-send switched on', async () => (await import('./vendorPoEmails')).fillVendorPoEmails(), { refId: null });
  await once('once_20261225_shree_krishna_check', 'Report: Shree Krishna loading bills – Tally, AD Report, app bills, rate contract, payments, Rs per MT by month', async () => (await import('./shreeKrishnaCheck')).shreeKrishnaCheck(), { refId: null });
  await once('once_20261225_shree_krishna_pay', 'Report: Shree Krishna – payments vs AD Report bills', async () => (await import('./shreeKrishnaCheck')).shreeKrishnaPayments(), { refId: null });
  await once('once_20261225_shree_krishna_months', 'Report: steel moved per month (RM in, GI back, gate OUT, Tally sales)', async () => (await import('./shreeKrishnaCheck')).shreeKrishnaMonths(), { refId: null });
  // Puja 25-12-2026 "teenon chaaron milaakar bhi koi aisa dispatch nahi gaya?" – report only.
  await once('once_20261225_solitare_direct', 'Report: Solitare 965 / 981 / 780 / 959 / 952 – sales and delivery notes after each bill, combinations of up to 4 within 3 %', async () => (await import('./solitareDirect')).solitareDirect(), { refId: null });
  // Puja 25-12-2026 "sab saath mein run karo": the whole connected mapping chain once now (repeats while it links more).
  await once('once_20261225_connected_mapping', 'All mappings in one connected run (Tally, indent, legacy, job-work, contractor, daily ops)', async () => [(await (await import('@/modules/finance/server/tallyMapping')).runTallyMapping({ trigger: 'Puja 25-12-2026 connected run', by: 'Connected mapping 25-12 (system, for Puja)' })).line], { refId: null });
  // Puja 25-12-2026 "BRS complete kro, clarity aayegi": bank auto-match (existing rules) + Shree Krishna payments vs Tally and bank.
  await once('once_20261225_brs_shree_krishna', 'BRS auto-match run + Shree Krishna payments checked in Tally (vouchers, payables, notes, ledgers) and the bank statement', async () => (await import('./shreeKrishnaCheck')).shreeKrishnaBrs({ id: 0, username: 'system', name: 'BRS check 25-12 (system, for Puja)', role: 'Admin' } as AuthUser), { by: { id: 0, username: 'system', name: 'BRS check 25-12 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  // Puja 24-12-2026 "waha jo krna h kro": open points of the 17-12 bill check into Approvals (were only in a chat Excel).
  await once('once_20261224_bill_check_queue', 'Bill check 17-12-2026: open points (Maa Bhagabati, Sudarshan, Shree Krishna, galvaniser bills without return entry) into Approvals', async () => (await import('./billCheckQueue')).billCheckToApprovals({ id: 0, username: 'system', name: 'Bill check 17-12 (system, for Puja)', role: 'Admin' } as AuthUser), { by: { id: 0, username: 'system', name: 'Bill check 17-12 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  await once('once_20261223_jw_guess_recheck', 'Job-work bill links guessed from kg (sales / running) checked again by Tally ref > challan > material movement', async () => (await import('@/modules/accounts/server/jwOrders')).recheckGuessedLinks({ id: 0, username: 'system', name: 'Rules recheck 23-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser), { by: { id: 0, username: 'system', name: 'Rules recheck 23-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  // Puja 23-12-2026 "AI hi assess kare aur double validate aur justify karke fix kare" (after the rules recheck below).
  await once('once_20261223_jw_ai_fix', 'Job-work bills: kg-guessed links and unclear bills assessed by AI twice, linked only when both agree (AI review list)', async () => (await import('@/modules/accounts/server/jwOrders')).runJwOrderAi({ id: 0, username: 'system', name: 'AI double check 23-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser), { by: { id: 0, username: 'system', name: 'AI double check 23-12-2026 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  // Puja 21-12-2026 "ok": PO series O2nnY = OBND (direct dispatch) – flag those orders.
  await once('once_20261221_obnd_series', 'OBND PO series O2nnY → orders flagged direct dispatch (no indent / purchase / contractor bill)', async () => (await import('@/modules/orders/server/directDispatch')).flagObndSeriesOrders(), { refId: null });
  // v2: also the SALE BILL NO column -> Tally sales invoice -> its mapped order (the GI challans are in no order record).
  await once('once_20261221_dailyops_challan_link_v2', 'Legacy daily operations 2025 → orders by sale bill (Tally invoice mapped to one order) or GI challan', async () => (await import('./dailyOpsChallanLink')).linkDailyOpsByChallan(), { refId: null });
  await once('once_20261221_dailyops_challan_report', 'Report: legacy daily operations GI challans – same challan in legacy movements / app GI challans / gate OUT', async () => (await import('./dailyOpsChallanLink')).dailyOpsChallanReport(), { refId: null });
  await once('once_20261221_dailyops_challan_link', 'Legacy daily operations 2025 → orders by GI challan (app GI challan / legacy GAL movement, one order only)', async () => (await import('./dailyOpsChallanLink')).linkDailyOpsByChallan(), { refId: null });
  await once('once_20261221_cb_trail_v2', 'Contractor bills: trail re-run (GI-outs only around the statement date, pcs compared)', async () => {
    const { recheckContractorBills } = await import('@/modules/accounts/server/contractorBillMarks');
    return [`${await recheckContractorBills()} lines checked`];
  }, { refId: null, by: BY_SYS_CB });
  await once('once_20261220_kgn_recheck', 'Report: KGN – Ceebuild planning / movement / dispatch vs Tally invoices', async () => (await import('./kgnLink')).kgnRecheck(), { refId: null });
  await once('once_20261220_kgn_trace', 'Report: KGN – source of the 4,760 kg (bill CB/40) and where the rest of the galvanised CPL0000081 material went', async () => (await import('./kgnLink')).kgnTrace(), { refId: null });
  await once('once_20261221_kgn_bill_items', 'Report: every line of the KGN bills (Tally sales, delivery notes, e-way) + legacy rows around 30/31-05', async () => (await import('./kgnLink')).kgnBillItems(), { refId: null });
  await once('once_20261221_kgn_leftover_lanarsy', 'Report: CPL0000081 material made but not sent to KGN, and same section + length in Lanarsy BOMs', async () => (await import('./kgnLink')).kgnLeftoverLanarsy(), { refId: null });
  await once('once_20261221_kgn_leftover_lanarsy2', 'Report: CPL0000081 material made but not sent to KGN, and same section + length in Lanarsy BOMs', async () => (await import('./kgnLink')).kgnLeftoverLanarsy(), { refId: null });
  // Puja 21-12-2026 "krdo": CPL0000081 galvanised pieces not dispatched → store stock (count pending) + matches in live orders.
  await once('once_20261221_kgn_leftover_stock', 'KGN CPL0000081 galvanised pieces (not dispatched) → store stock, count pending; same section + length in live orders reported', async () => (await import('./kgnLink')).kgnLeftoverToStock(), { refId: null });
  // Puja 21-12-2026 09:31 "abhi krdo send": today's daily plan PDF to the WhatsApp groups now (same job as 08:00).
  await once('once_20261225_bomcheck_autofix_backlog', 'Puja 25-12: BOM check auto fix run on the pending dockets now (finish from enquiry, BOM earlier / IS basis, tasks)', async () => {
    const { N8N_USER } = await import('@/lib/n8n');
    const r = await (await import('@/modules/bomCheck/server/autoFix')).autoFixBacklog({ ...N8N_USER, username: 'auto-fix', name: 'BOM check auto fix (Puja 25-12-2026)' });
    const out = [`runs ${r.runs}, fixed ${r.fixed}, tasks ${r.tasks}`];
    for (const d of r.detail) {
      const run = await prisma.bomCheckRun.findUnique({ where: { id: d.runId }, select: { docketNo: true } });
      out.push(`${run?.docketNo} #${d.runId}: FIXED ${d.fixed.join('; ').slice(0, 220) || '-'} | TASKS ${d.tasks.join('; ').slice(0, 200) || '-'}`);
    }
    return out;
  }, { refId: null });
  await once('once_20261225_bomcheck_tasks_grouped', 'Puja 25-12: BOM check tasks one per docket (not one per line); dockets with an order left out', async () => {
    const t = await prisma.adminTask.findMany({ where: { source: 'BOM_CHECK_FIX', status: 'OPEN' }, select: { id: true, refId: true, title: true, details: true } });
    const by = new Map<number, typeof t>();
    for (const x of t) by.set(x.refId ?? 0, [...(by.get(x.refId ?? 0) ?? []), x]);
    let made = 0;
    let closed = 0;
    for (const [docketId, list] of by) {
      const d = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { docketNoQtnNo: true } });
      const hasOrder = await prisma.order.findFirst({ where: { docketId }, select: { id: true } });
      await prisma.adminTask.updateMany({ where: { id: { in: list.map((x) => x.id) } }, data: { status: 'CLOSED', closedAt: new Date(), closedByName: 'Grouped into one task per docket (Puja 25-12-2026)' } });
      closed += list.length;
      if (hasOrder || !d) continue;
      const pts = list.map((x) => `• ${x.title.replace(`${d.docketNoQtnNo}: `, '')} – ${(x.details ?? '').slice(0, 300)}`);
      const task = await prisma.adminTask.create({ data: { title: `${d.docketNoQtnNo}: BOM check – ${pts.length} point(s) to settle before the offer`, details: pts.join('\n').slice(0, 8000), assignedToName: 'Office (docket owner)', status: 'OPEN', source: 'BOM_CHECK_FIX', refTable: 'docket-party-name', refId: docketId, createdByName: BY_PUJA.name, dueDate: new Date(Date.now() + 86400000) } });
      await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: task.id, fieldName: 'ALL_FIELDS', oldValue: `${list.length} task(s) closed`, newValue: task.title, userName: BY_PUJA.name } });
      made++;
    }
    return [`closed ${closed} line tasks, made ${made} docket tasks`];
  }, { refId: null });
  await once('once_20261225_wb_sets_read', 'Puja 25-12 ("mail me nahi likha tha kya? BOM hamesha PO / MC ke saath aata hai"): #166 / #167 – PO lines, MC and BOM documents read for sets per type', async () => {
    const out: string[] = [];
    const { getS3Object } = await import('@/lib/s3');
    const { geminiJson } = await import('@/lib/gemini');
    for (const id of [166, 167]) {
      try {
        const pl = await prisma.orderPoLine.findMany({ where: { orderId: id }, orderBy: { lineNo: 'asc' } });
        out.push(`#${id} PO lines ${pl.length}`);
        for (const l of pl) out.push(`  L${l.lineNo} ${l.description.slice(0, 90)} | ${l.qty ?? '-'} ${l.unit ?? ''} @ ${l.unitRate ?? '-'} = ${l.lineValue ?? '-'}`);
        const docs = await prisma.orderDocument.findMany({ where: { orderId: id }, select: { id: true, kind: true, fileName: true, s3Key: true, mimeType: true } });
        out.push(`  docs: ${docs.map((d) => `${d.kind}:${d.fileName.slice(0, 50)}`).join(' ; ')}`);
        const files: { mimeType: string; data: Buffer; name: string }[] = [];
        for (const d of docs) {
          if (!d.s3Key || !/pdf|image/i.test(`${d.mimeType ?? ''} ${d.fileName}`)) continue;
          if (/GA Drawing|GTP/i.test(d.fileName)) continue;
          const o = await getS3Object(d.s3Key).catch(() => null);
          if (o) files.push({ mimeType: /pdf/i.test(d.fileName) ? 'application/pdf' : o.contentType, data: Buffer.from(o.body), name: d.fileName });
        }
        type R = { poLines: { text: string; qty: string; unit: string }[]; mc: { text: string; qty: string; unit: string }[]; types: { type: string; sets: string; source: string; marks: string }[]; bomRows: { type: string; mark: string; section: string; lengthMm: string; qtyPerSet: string; totalQty: string; kg: string }[]; note: string };
        const S = { type: 'string' };
        const { data } = await geminiJson<R>({ files, purpose: 'wb_sets_read', provider: 'direct', prompt: 'These are a customer PO, its manufacturing clearance (MC) and the BOM given with them, for GI fabricated LT pole clamps. Report exactly what is printed: poLines = every PO schedule line (text, qty, unit); mc = every quantity line of the MC (text, qty, unit); types = each structure / clamp type (e.g. Type-I, Type-II) with the number of sets ordered or cleared and where that number is printed (source = file + table / line), and which BOM marks belong to it; bomRows = every BOM row as printed (type, mark, section, length mm, qty per set, total qty, kg). Do not invent numbers: leave a field empty when it is not printed. note = anything about quantities that is unclear.', schema: { type: 'object', properties: { poLines: { type: 'array', items: { type: 'object', properties: { text: S, qty: S, unit: S } } }, mc: { type: 'array', items: { type: 'object', properties: { text: S, qty: S, unit: S } } }, types: { type: 'array', items: { type: 'object', properties: { type: S, sets: S, source: S, marks: S } } }, bomRows: { type: 'array', items: { type: 'object', properties: { type: S, mark: S, section: S, lengthMm: S, qtyPerSet: S, totalQty: S, kg: S } } }, note: S } } as never });
        out.push(`  AI read of ${files.length} file(s):`);
        for (const l of data.poLines ?? []) out.push(`   PO: ${l.text.slice(0, 80)} | ${l.qty} ${l.unit}`);
        for (const l of data.mc ?? []) out.push(`   MC: ${l.text.slice(0, 80)} | ${l.qty} ${l.unit}`);
        for (const t of data.types ?? []) out.push(`   TYPE ${t.type}: sets ${t.sets} (${t.source.slice(0, 60)}) marks ${t.marks}`);
        for (const b of (data.bomRows ?? []).slice(0, 20)) out.push(`   BOM ${b.type} ${b.mark} ${b.section} L${b.lengthMm} q/set ${b.qtyPerSet} tot ${b.totalQty} ${b.kg}kg`);
        if (data.note) out.push(`   note: ${data.note.slice(0, 300)}`);
      } catch (e) { out.push(`#${id}: ERROR ${(e as Error).message.slice(0, 200)}`); }
    }
    return out;
  }, { refId: null });
  await once('once_20261225_enq_553_543_cause', 'Puja 25-12 ("kyun? mujhe batana padega, permanent fix"): why the CEE-000553 / CEE-000543 enquiry mails were not read properly – intake rows, files, AI answer', async () => {
    const out: string[] = [];
    const rows = await prisma.enquiryIntake.findMany({ where: { OR: [{ docketNo: { in: ['CEE-000553', 'CEE-000543'] } }, { subject: { contains: 'Chelligada', mode: 'insensitive' } }, { subject: { contains: 'H-Beam', mode: 'insensitive' } }, { subject: { contains: 'H Beam', mode: 'insensitive' } }] }, orderBy: { id: 'asc' }, take: 12 });
    for (const r of rows) {
      const x = (r.extracted ?? {}) as { items?: unknown[]; party?: string; mailClass?: string; notes?: string };
      out.push(`#${r.id} ${r.docketNo ?? '-'} ${r.status} ${r.classification} | ${(r.subject ?? '').slice(0, 70)} | from ${(r.sender ?? '').slice(0, 40)} | party "${x.party ?? ''}" items ${Array.isArray(x.items) ? x.items.length : 0} | model ${r.model ?? '-'}`);
      out.push(`   files: ${JSON.stringify(r.files).slice(0, 300)}`);
      if (r.error) out.push(`   error: ${r.error.slice(0, 200)}`);
      if (x.notes) out.push(`   notes: ${String(x.notes).slice(0, 200)}`);
    }
    return out;
  }, { refId: null });
  await once('once_20261225_wb_sets_read2', 'Puja 25-12: #166 / #167 – the BOM sheet / MC / PO read again (storage reader that also finds moved files); the sheet that came with the PO mail becomes the BOM; job re-run with the stock check', async () => {
    const out: string[] = [];
    const { getObject } = await import('@/lib/s3');
    const XLSX = await import('xlsx');
    const { geminiJson } = await import('@/lib/gemini');
    const { runIndentJob } = await import('@/modules/poIntake/server/job');
    for (const id of [166, 167]) {
      try {
        const docs = await prisma.orderDocument.findMany({ where: { orderId: id }, orderBy: { id: 'asc' }, select: { kind: true, fileName: true, s3Key: true } });
        const seen = new Set<string>();
        const files: { mimeType: string; data: Buffer; name: string }[] = [];
        for (const d of docs) {
          if (seen.has(d.fileName) || !d.s3Key) continue;
          seen.add(d.fileName);
          const o = await getObject(d.s3Key).catch(() => null);
          out.push(`#${id} ${d.kind} ${d.fileName.slice(0, 50)}: ${o ? `${o.body.length} bytes` : 'NOT in storage'}`);
          if (!o) continue;
          if (/\.(xlsx|xls|xlsm|csv)$/i.test(d.fileName)) {
            const wb = XLSX.read(Buffer.from(o.body), { type: 'buffer' });
            for (const sn of wb.SheetNames.slice(0, 4)) {
              const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sn], { header: 1, blankrows: false }) as unknown[][];
              out.push(`  sheet "${sn}" ${rows.length} rows`);
              for (const r of rows.slice(0, 30)) out.push(`   ${r.map((c) => String(c ?? '')).join(' ; ').slice(0, 160)}`);
            }
          } else if (/MC|PO/i.test(d.kind) && /pdf/i.test(d.fileName)) files.push({ mimeType: 'application/pdf', data: Buffer.from(o.body), name: d.fileName });
        }
        if (files.length) {
          const S = { type: 'string' };
          const { data } = await geminiJson<{ lines: { file: string; text: string; qty: string; unit: string }[]; note: string }>({ files, purpose: 'wb_sets_read', provider: 'direct', prompt: 'Customer PO and manufacturing clearance (MC) for GI LT pole clamps. List every quantity line exactly as printed (file, text, qty, unit) – sets / nos / poles / MT per item or type, and any BOM rows with quantities. Do not invent numbers. note = anything unclear.', schema: { type: 'object', properties: { lines: { type: 'array', items: { type: 'object', properties: { file: S, text: S, qty: S, unit: S } } }, note: S } } as never });
          for (const l of (data.lines ?? []).slice(0, 25)) out.push(`  READ ${l.file.slice(0, 20)}: ${l.text.slice(0, 90)} | ${l.qty} ${l.unit}`);
          if (data.note) out.push(`  note: ${data.note.slice(0, 200)}`);
        }
        const res = await runIndentJob(id, BY_PUJA);
        out.push(`  job ${res.status} – ${res.note.slice(0, 200)} | ${res.steps.join(' / ').slice(0, 300)}`);
      } catch (e) { out.push(`#${id}: ERROR ${(e as Error).message.slice(0, 200)}`); }
    }
    return out;
  }, { refId: null });
  await once('once_20261225_wb_sets_read3', 'Puja 25-12: #166 / #167 – PO / MC / BOM sheet read from the store or the mail archive (Drive), BOM versions listed, job re-run (stock first); enquiry dockets repaired (CEE-000543 shared number, CEE-000553 without items)', async () => {
    const out: string[] = [];
    const { readObject } = await import('@/lib/s3');
    const XLSX = await import('xlsx');
    const { geminiJson } = await import('@/lib/gemini');
    const { runIndentJob, readOrderDoc } = await import('@/modules/poIntake/server/job');
    for (const id of [166, 167]) {
      try {
        const ups = await prisma.bomUpload.findMany({ where: { orderId: id }, orderBy: { id: 'asc' }, select: { id: true, source: true, status: true, fileName: true } });
        out.push(`#${id} BOMs: ${ups.map((u) => `${u.id}:${u.source}/${u.status}`).join(', ')}`);
        const docs = await prisma.orderDocument.findMany({ where: { orderId: id }, orderBy: { id: 'asc' }, select: { id: true, kind: true, fileName: true, s3Key: true, mimeType: true } });
        const seen = new Set<string>();
        const files: { mimeType: string; data: Buffer; name: string }[] = [];
        for (const d of docs) {
          if (seen.has(d.fileName)) continue;
          seen.add(d.fileName);
          const st = d.s3Key ? await readObject(d.s3Key).catch((e) => ({ file: null, failed: `err ${(e as Error).message.slice(0, 60)}` })) : { file: null, failed: 'no key' };
          const o = await readOrderDoc(d);
          out.push(` doc ${d.id} ${d.kind} ${d.fileName.slice(0, 45)} key ${d.s3Key ? d.s3Key.slice(0, 40) : '-'} store ${st.file ? 'ok' : `miss (failed ${String(st.failed)})`} -> ${o ? `${o.body.length} B` : 'NOT FOUND'}`);
          if (!o) continue;
          if (/\.(xlsx|xls|xlsm|csv)$/i.test(d.fileName)) {
            const wb = XLSX.read(Buffer.from(o.body), { type: 'buffer' });
            for (const sn of wb.SheetNames.slice(0, 4)) {
              const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sn], { header: 1, blankrows: false }) as unknown[][];
              out.push(`  sheet "${sn}" ${rows.length} rows`);
              for (const r of rows.slice(0, 35)) out.push(`   ${r.map((c) => String(c ?? '')).join(' ; ').slice(0, 170)}`);
            }
          } else if (d.kind !== 'DRAWING' && /pdf/i.test(d.fileName)) files.push({ mimeType: 'application/pdf', data: Buffer.from(o.body), name: d.fileName });
        }
        if (files.length) {
          const S = { type: 'string' };
          const { data } = await geminiJson<{ lines: { file: string; text: string; qty: string; unit: string }[]; note: string }>({ files, purpose: 'wb_sets_read', provider: 'direct', prompt: 'Customer PO and manufacturing clearance (MC) for GI LT pole clamps. List every quantity line exactly as printed (file, text, qty, unit): sets / nos / poles / MT per item or type, MC lot quantities, and any BOM rows with quantities. Do not invent numbers. note = anything unclear.', schema: { type: 'object', properties: { lines: { type: 'array', items: { type: 'object', properties: { file: S, text: S, qty: S, unit: S } } }, note: S } } as never });
          for (const l of (data.lines ?? []).slice(0, 30)) out.push(`  READ ${l.file.slice(0, 18)}: ${l.text.slice(0, 100)} | ${l.qty} ${l.unit}`);
          if (data.note) out.push(`  note: ${data.note.slice(0, 250)}`);
        }
        const res = await runIndentJob(id, BY_PUJA);
        out.push(`  job ${res.status} – ${res.note.slice(0, 220)} | ${res.steps.join(' / ').slice(0, 400)}`);
      } catch (e) { out.push(`#${id}: ERROR ${(e as Error).message.slice(0, 200)}`); }
    }
    try {
      const { repairIntakeDockets } = await import('@/modules/enquiry/server/intake');
      const r = await repairIntakeDockets('Puja 25-12-2026 – enquiry docket repair');
      out.push(`docket repair: ${r.length ? r.join(' ; ') : 'nothing to repair'}`);
      const i553 = await prisma.enquiryIntake.findFirst({ where: { docketNo: 'CEE-000553' } });
      if (i553) {
        const note = 'No item list – the party was asked for the BOM / drawings (our reply in the thread); the offer follows once they send them (H-Beam RSJ pole structures).';
        await prisma.enquiryIntake.update({ where: { id: i553.id }, data: { error: note } });
        await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: i553.id, fieldName: 'error', oldValue: i553.error ?? '', newValue: note, userName: BY_PUJA.name } });
        const items = await prisma.itemTable.count({ where: { docketNoQtnNo: 'CEE-000553' } });
        out.push(`CEE-000553: intake #${i553.id}, items on docket ${items}, party "${i553.partyName ?? ''}" – marked awaiting the party's BOM / drawings`);
      }
    } catch (e) { out.push(`enquiry repair ERROR ${(e as Error).message.slice(0, 200)}`); }
    return out;
  }, { refId: null });
  await once('once_20261225_wb_sets_read4', 'Puja 25-12: #166 / #167 – PO / MC / BOM sheet fetched again from the mail archive (store copies were lost), BOM sheet loaded, job re-run (stock first); CEE-000557 status', async () => {
    const out: string[] = [];
    const XLSX = await import('xlsx');
    const { geminiJson } = await import('@/lib/gemini');
    const { runIndentJob, readOrderDoc } = await import('@/modules/poIntake/server/job');
    for (const id of [166, 167]) {
      try {
        const docs = await prisma.orderDocument.findMany({ where: { orderId: id }, orderBy: { id: 'asc' }, select: { id: true, kind: true, fileName: true, s3Key: true, mimeType: true } });
        const seen = new Set<string>();
        const files: { mimeType: string; data: Buffer; name: string }[] = [];
        for (const d of docs) {
          if (seen.has(d.fileName)) continue;
          seen.add(d.fileName);
          const o = await readOrderDoc(d);
          out.push(`#${id} doc ${d.id} ${d.kind} ${d.fileName.slice(0, 45)} -> ${o ? `${o.body.length} B` : 'NOT FOUND'}`);
          if (!o) continue;
          if (/\.(xlsx|xls|xlsm|csv)$/i.test(d.fileName)) {
            const wb = XLSX.read(Buffer.from(o.body), { type: 'buffer' });
            for (const sn of wb.SheetNames.slice(0, 4)) {
              const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sn], { header: 1, blankrows: false }) as unknown[][];
              out.push(`  sheet "${sn}" ${rows.length} rows`);
              for (const r of rows.slice(0, 35)) out.push(`   ${r.map((c) => String(c ?? '')).join(' ; ').slice(0, 170)}`);
            }
          } else if (d.kind !== 'DRAWING' && /pdf/i.test(d.fileName)) files.push({ mimeType: 'application/pdf', data: Buffer.from(o.body), name: d.fileName });
        }
        if (files.length) {
          const S = { type: 'string' };
          const { data } = await geminiJson<{ lines: { file: string; text: string; qty: string; unit: string }[]; note: string }>({ files, purpose: 'wb_sets_read', provider: 'direct', prompt: 'Customer PO and manufacturing clearance (MC) for GI LT pole clamps. List every quantity line exactly as printed (file, text, qty, unit): sets / nos / poles / MT per item or type, MC lot quantities, and any BOM rows with quantities. Do not invent numbers. note = anything unclear.', schema: { type: 'object', properties: { lines: { type: 'array', items: { type: 'object', properties: { file: S, text: S, qty: S, unit: S } } }, note: S } } as never });
          for (const l of (data.lines ?? []).slice(0, 30)) out.push(`  READ ${l.file.slice(0, 18)}: ${l.text.slice(0, 100)} | ${l.qty} ${l.unit}`);
          if (data.note) out.push(`  note: ${data.note.slice(0, 250)}`);
        }
        const res = await runIndentJob(id, BY_PUJA);
        out.push(`  job ${res.status} – ${res.note.slice(0, 220)} | ${res.steps.join(' / ').slice(0, 400)}`);
      } catch (e) { out.push(`#${id}: ERROR ${(e as Error).message.slice(0, 200)}`); }
    }
    const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: 'CEE-000557' }, select: { id: true, itemNameParty: true, finish: true } });
    const run = await prisma.bomCheckRun.findFirst({ where: { docketNo: 'CEE-000557' }, orderBy: { id: 'desc' }, select: { id: true, status: true } }).catch(() => null);
    const send = await prisma.offerSend.findFirst({ where: { docketNo: 'CEE-000557' }, orderBy: { id: 'desc' }, select: { id: true, status: true } }).catch(() => null);
    out.push(`CEE-000557: ${items.length} items (finish set ${items.filter((i) => i.finish).length}); BOM check ${run ? `#${run.id} ${run.status}` : 'not run yet'}; offer ${send ? `#${send.id} ${send.status}` : 'none yet'}`);
    return out;
  }, { refId: null });
  await once('once_20261225_wb_bom_scope_sets', 'Puja 25-12 ("BOM PO / MC ke saath aata hai – mujhse mat poochho"): #167 – marks with qty 0 / blank in the PM PK-09 sheet set out of scope; #166 – PO-read BOM de-duplicated, sets derived from the PO weight (none printed); jobs re-run with the stock check', async () => {
    const out: string[] = [];
    const { outOfScopeRows, SHEET_SCOPE_NOTE, dedupePieces } = await import('@/lib/bom/sheetScope');
    const { runIndentJob, saveBomPieces, withPoSets } = await import('@/modules/poIntake/server/job');
    const n = (d: { toNumber(): number } | null) => (d ? d.toNumber() : null);
    for (const id of [167, 166]) {
      try {
        const up = await prisma.bomUpload.findFirst({ where: { orderId: id }, orderBy: { id: 'desc' }, select: { id: true, source: true, fileName: true, s3Key: true } });
        if (!up) { out.push(`#${id}: no BOM`); continue; }
        const pcs = await prisma.bomPiece.findMany({ where: { uploadId: up.id }, orderBy: { rowNo: 'asc' } });
        if (id === 167) {
          const off = outOfScopeRows(pcs.map((p) => ({ markNo: p.markNo, totalQty: n(p.totalQty), qtyPerSet: n(p.qtyPerSet), sets: n(p.sets) })));
          for (const i of off) {
            const p = pcs[i];
            await prisma.bomPiece.update({ where: { id: p.id }, data: { scopeRemoved: true, flagMarkLength: false, flagBlankQty: false, flagKgm: false, flagFractionalSets: false, flagSection: false, raw: { ...((p.raw ?? {}) as Record<string, unknown>), scopeNote: SHEET_SCOPE_NOTE } } });
          }
          await prisma.editLog.create({ data: { tableName: 'bom_uploads', recordId: up.id, fieldName: 'scope_removed', oldValue: '', newValue: `${off.size} of ${pcs.length} rows: ${SHEET_SCOPE_NOTE} (Puja 25-12-2026)`, userName: BY_PUJA.name } });
          const keep = pcs.filter((_, i) => !off.has(i));
          const kg = keep.reduce((a, p) => a + (n(p.totalWtKg) ?? 0), 0);
          out.push(`#167 BOM #${up.id}: ${off.size} rows out of scope, ${keep.length} in this order (${Math.round(kg)} kg): ${keep.filter((p) => p.markNo).slice(0, 25).map((p) => `${p.markNo} x${n(p.totalQty) ?? '-'}`).join(', ')}`);
        } else if (up.source === 'PO_COPY') {
          const steps: string[] = [];
          const base = dedupePieces(pcs.map((p) => ({ markNo: p.markNo, description: p.description, section: p.section, lengthMm: p.lengthMm, qtyPerSet: n(p.qtyPerSet), sets: null as number | null, totalQty: null as number | null, unitWtKg: n(p.unitWtKg), structure: null as string | null })));
          const withSets = await withPoSets(id, base, steps);
          const r = await saveBomPieces(id, withSets, { fileName: `${up.fileName}`.slice(0, 250), source: 'PO_COPY', s3Key: up.s3Key, note: `Puja 25-12-2026: rows read twice kept once (${pcs.length} -> ${base.length}); ${steps.join(' ') || 'sets not derivable'}` }, BY_PUJA);
          out.push(`#166 BOM rows ${pcs.length} -> ${base.length}; ${steps.join(' ') || 'sets not derivable'}; saved ${r.rows} rows, ${r.flagged} flagged`);
        }
        const res = await runIndentJob(id, BY_PUJA);
        out.push(`  #${id} job ${res.status} – ${res.note.slice(0, 300)} | ${res.steps.join(' / ').slice(0, 400)}`);
      } catch (e) { out.push(`#${id}: ERROR ${(e as Error).message.slice(0, 200)}`); }
    }
    const items = await prisma.itemTable.count({ where: { docketNoQtnNo: 'CEE-000557' } });
    const run = await prisma.bomCheckRun.findFirst({ where: { docketNo: 'CEE-000557' }, orderBy: { id: 'desc' }, select: { id: true, status: true } }).catch(() => null);
    const send = await prisma.offerSend.findFirst({ where: { docketNo: 'CEE-000557' }, orderBy: { id: 'desc' }, select: { id: true, status: true } }).catch(() => null);
    out.unshift(`CEE-000557 (Laser 33 kV line, own docket): ${items} items; BOM check ${run ? `#${run.id} ${run.status}` : 'not run yet'}; offer ${send ? `#${send.id} ${send.status}` : 'none yet'}`);
    return out;
  }, { refId: null });
  await once('once_20261225_avirup_amazon_setup', 'Puja 25-12 (voice): Avirup asked on WhatsApp to set up the Amazon Business account for Ceebuild; Arpan owns the follow-up (task + WhatsApp)', async () => {
    const out: string[] = [];
    const { waQueue } = await import('@/lib/wa/outbox');
    await prisma.editLog.create({ data: { tableName: 'wa_outbox', recordId: 0, fieldName: 'office_hours_override', oldValue: 'office hours / holiday hold', newValue: 'Puja 25-12-2026 17:14 voice "abhi bhej do": Amazon Business setup messages to Avirup and Arpan sent now (urgent)', userName: BY_PUJA.name } });
    const last4 = (n: string | null | undefined) => (n ? `…${String(n).replace(/\D/g, '').slice(-4)}` : 'none');
    const av = await prisma.person.findFirst({ where: { name: { startsWith: 'Avirup', mode: 'insensitive' } }, select: { name: true, whatsapp: true, mobile: true } }).catch(() => null);
    const avNo = av?.whatsapp?.trim() || av?.mobile?.trim() || null;
    const avText = [
      "Avirup, Puja ma'am's instruction: please set up an Amazon Business account for Ceebuild so our app can place orders for items available on Amazon.",
      "1. Register at business.amazon.in with Ceebuild's GSTIN, company PAN and the company email (not a personal account).",
      '2. Add the delivery address: Ceebuild factory; billing as per GST.',
      '3. Set the payment method (company card / pay-later / invoice terms) as approved by Accounts.',
      "4. In Business Settings add users: you (purchase) and Puja ma'am as admin; set an approval rule if offered.",
      "5. In Business Settings > Systems integration, note the details for 'Ordering API' / Punchout – we will connect it to the Ceebuild app.",
      'Once done, reply here with the account email and the integration screen details (no passwords).',
    ].join('\n');
    if (!avNo) out.push(`Avirup: no number in the person master (${av?.name ?? 'not found'}) – nothing sent`);
    else {
      const r = await waQueue([avNo], avText, { kind: 'PURCHASE_SETUP', toName: av?.name ?? 'Avirup', urgent: true });
      out.push(`Avirup ${last4(avNo)}: ${r.map((x) => (x.ok ? 'queued urgent – sent now' : `failed: ${x.error ?? ''}`)).join('; ')}`);
    }
    const { relayPerson } = await import('@/modules/controls/server/arpanRelay');
    const ar = await relayPerson();
    const arUser = await prisma.user.findFirst({ where: { name: { startsWith: 'Arpan', mode: 'insensitive' } }, select: { id: true, name: true } }).catch(() => null);
    const task = await prisma.adminTask.create({ data: {
      title: 'Amazon Business account for Ceebuild – follow up with Avirup until set up',
      details: 'Puja 25-12-2026: Avirup has been asked (WhatsApp) to register Ceebuild on Amazon Business (GSTIN, PAN, company email, factory address, payment method, users, Systems integration – Ordering API / Punchout). Track and follow up until he replies with the account email and the integration details (no passwords), then update this task.',
      assignedToUserId: arUser?.id ?? null, assignedToName: arUser?.name ?? ar.name, status: 'OPEN', source: 'AMAZON_SETUP', createdByName: BY_PUJA.name,
    } });
    out.push(`task #${task.id} for ${arUser?.name ?? ar.name}`);
    if (!ar.mobile) out.push('Arpan: no number – WhatsApp not sent');
    else {
      const t = `Arpan, Puja ma'am's instruction: Avirup has been asked to set up the Amazon Business account for Ceebuild (so the app can order items available on Amazon). Please track it and follow up with him until it is done – account email and integration details received (no passwords) – then update the task "Amazon Business account for Ceebuild" in My tasks.`;
      const r = await waQueue([ar.mobile], t, { kind: 'PURCHASE_SETUP', toName: ar.name, refTable: 'admin_tasks', refId: task.id, urgent: true });
      out.push(`Arpan ${last4(ar.mobile)}: ${r.map((x) => (x.ok ? 'queued urgent – sent now' : `failed: ${x.error ?? ''}`)).join('; ')}`);
    }
    return out;
  }, { refId: null });
  await once('once_20261225_fab_category_backfill', 'Puja 25-12 (voice): every docket item (old offers too) given its fabrication category DISTRIBUTION / SUBSTATION_TX from the wording – substation / transmission structures carry Rs 10/kg extra fabrication', async () => {
    const { classifyFabCategory } = await import('@/lib/costing/fabCategory');
    const items = await prisma.itemTable.findMany({ where: { fabCategory: null }, select: { id: true, itemNameParty: true, docketNoQtnNo: true } });
    const dks = await prisma.dockerPartyName.findMany({ select: { docketNoQtnNo: true, utility: true, deliveryLocation: true } });
    const dk = new Map(dks.map((d) => [d.docketNoQtnNo, d]));
    const sub: string[] = [];
    let n = 0;
    for (const i of items) {
      const d = dk.get(i.docketNoQtnNo ?? '');
      const c = classifyFabCategory(i.itemNameParty, d?.utility, d?.deliveryLocation);
      await prisma.itemTable.update({ where: { id: i.id }, data: { fabCategory: c, fabCategorySource: 'AUTO (wording)' } });
      n++;
      if (c === 'SUBSTATION_TX') sub.push(`${i.docketNoQtnNo} #${i.id} ${(i.itemNameParty ?? '').slice(0, 50)}`);
    }
    await prisma.editLog.create({ data: { tableName: 'iteam-table', recordId: 0, fieldName: 'fab_category', oldValue: 'none', newValue: `${n} items classified; SUBSTATION_TX ${sub.length} (Puja 25-12-2026)`, userName: BY_PUJA.name } });
    return [`items classified ${n}; DISTRIBUTION ${n - sub.length}; SUBSTATION_TX ${sub.length}`, ...sub.slice(0, 40)];
  }, { refId: null });
  await once('once_20261225_pending_offers_fix', 'Puja 25-12 ("fix krk sabko send krwao"): CEE-000550 / 553 / 543 – BOM, finish, costing fixed from the records, BOM check re-run, offer by the offer rules', async () => {
    const out: string[] = [];
    const { N8N_USER } = await import('@/lib/n8n');
    const by = { ...N8N_USER, username: 'auto-fix', name: 'BOM check auto fix (Puja 25-12-2026)' };
    const { runBomCheck } = await import('@/modules/bomCheck/server/run');
    const { autoFixBomCheck } = await import('@/modules/bomCheck/server/autoFix');
    for (const no of ['CEE-000550', 'CEE-000553', 'CEE-000543']) {
      try {
        const d = await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: no }, select: { id: true, partyName: true, offerEmail: true } });
        if (!d) { out.push(`${no}: not found`); continue; }
        const ints = await prisma.enquiryIntake.findMany({ where: { docketId: d.id }, select: { id: true, partyName: true, subject: true, status: true } });
        out.push(`== ${no} ${d.partyName ?? ''} mail ${d.offerEmail ?? '-'} | enquiries: ${ints.map((x) => `#${x.id} ${x.status} ${(x.partyName ?? '').slice(0, 20)} "${(x.subject ?? '').slice(0, 50)}"`).join(' ; ')}`);
        const run = await runBomCheck(d.id, { trigger: 'MANUAL', triggerDetail: 'Puja 25-12-2026: fix and send the pending offers', byName: by.name, force: true });
        out.push(`  check #${run.runId} ${run.status}`);
        if (run.runId && !/APPROVED/.test(run.status)) {
          const f = await autoFixBomCheck(run.runId, by, { force: true });
          out.push(`  fixed: ${f.fixed.join('; ').slice(0, 300) || '-'} | open: ${f.tasks.join('; ').slice(0, 300) || '-'}`);
        }
        const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: no }, select: { id: true, itemNameParty: true, uom: true, qty: true, finish: true } });
        for (const i of items.slice(0, 12)) {
          const b = await prisma.itemBom.findFirst({ where: { itemId: i.id }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
          out.push(`  #${i.id} ${(i.itemNameParty ?? '').slice(0, 45)} | ${i.qty ?? ''} ${i.uom ?? ''} | finish ${i.finish ?? '-'} | BOM ${b ? `${b.id} ${b.status}` : 'none'}`);
        }
      } catch (e) { out.push(`${no}: ERROR ${(e as Error).message.slice(0, 200)}`); }
    }
    await new Promise((r) => setTimeout(r, 150_000));
    for (const no of ['CEE-000550', 'CEE-000553', 'CEE-000543']) {
      const d = await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: no }, select: { id: true } });
      if (!d) continue;
      const lr = await prisma.bomCheckRun.findFirst({ where: { docketId: d.id }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
      const res = lr ? await prisma.bomCheckResult.findMany({ where: { runId: lr.id, status: { in: ['FAIL', 'PENDING'] } }, select: { checkCode: true, reason: true } }) : [];
      const os = await prisma.offerSend.findFirst({ where: { docketId: d.id }, orderBy: { id: 'desc' }, select: { id: true, status: true, reason: true } });
      out.push(`>> ${no}: last check #${lr?.id} ${lr?.status} ${res.map((x) => `${x.checkCode}: ${x.reason.slice(0, 90)}`).join(' || ').slice(0, 400)} | offer ${os ? `#${os.id} ${os.status} ${(os.reason ?? '').slice(0, 160)}` : 'none'}`);
    }
    return out;
  }, { refId: null });
  await once('once_20261225_bomfix_doublecheck', 'Puja 25-12 ("ni puchna jab tak thik se double check ni krte"): BOM check fix tasks redone with the records double-checked first; pending enquiries listed', async () => {
    const out: string[] = [];
    const closed = await prisma.adminTask.updateMany({ where: { source: 'BOM_CHECK_FIX', status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date(), closedByName: 'Redone after double-checking the records (Puja 25-12-2026)' } });
    out.push(`old tasks closed ${closed.count}`);
    const { N8N_USER } = await import('@/lib/n8n');
    const r = await (await import('@/modules/bomCheck/server/autoFix')).autoFixBacklog({ ...N8N_USER, username: 'auto-fix', name: 'BOM check auto fix' }, 40, { force: true });
    out.push(`runs ${r.runs}, fixed ${r.fixed}, open points ${r.tasks}`);
    for (const d of r.detail) {
      const run = await prisma.bomCheckRun.findUnique({ where: { id: d.runId }, select: { docketNo: true } });
      out.push(`${run?.docketNo}: FIXED ${d.fixed.join('; ').slice(0, 160) || '-'} | OPEN ${d.tasks.length}`);
    }
    const { DOCKET_NOT_CLOSED } = await import('@/modules/enquiry/server/autoLost');
    const pend = await prisma.$queryRaw<{ dk: string | null; party: string | null; subj: string | null; due: Date | null; st: string | null }[]>(Prisma.sql`
      SELECT e.docket_no AS dk, e.party_name AS party, e.subject AS subj, e.due_date AS due,
        (SELECT s.status FROM offer_sends s WHERE s.docket_id = e.docket_id ORDER BY s.id DESC LIMIT 1) AS st
      FROM enquiry_intakes e
      WHERE e.docket_id IS NOT NULL AND coalesce(e.outcome, '') NOT IN ('LOST', 'REGRET', 'WON') AND ${DOCKET_NOT_CLOSED(Prisma.sql`e.docket_id`)}
        AND NOT EXISTS (SELECT 1 FROM offer_sends s WHERE s.docket_id = e.docket_id AND s.status = 'SENT')
        AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.docket_id = e.docket_id)
      ORDER BY e.due_date NULLS LAST`);
    out.push(`pending enquiries (no offer sent, no order, not lost): ${pend.length}`);
    for (const p of pend.slice(0, 25)) out.push(`${p.dk} | ${(p.party ?? '').slice(0, 25)} | due ${p.due ? p.due.toISOString().slice(0, 10) : '-'} | offer ${p.st ?? 'none'} | ${(p.subj ?? '').slice(0, 60)}`);
    return out;
  }, { refId: null });
  await once('once_20261225_bomcheck_issues', 'Puja 25-12 ("bom check m issue kya h"): latest BOM check of every open docket not approved – failed checks and reasons', async () => {
    const out: string[] = [];
    const runs = await prisma.$queryRaw<{ id: number; dk: string | null; st: string; hard: boolean; at: Date }[]>`
      SELECT DISTINCT ON (r.docket_id) r.id, r.docket_no AS dk, r.status AS st, r.hard_fail AS hard, r.created_at AS at
      FROM bom_check_runs r JOIN "docket-party-name" d ON d.id = r.docket_id
      WHERE r.superseded_by_id IS NULL ORDER BY r.docket_id, r.id DESC`;
    const open = runs.filter((r) => !/APPROVED/.test(r.st));
    out.push(`dockets with a check: ${runs.length}; not approved: ${open.length}`);
    const tally = new Map<string, number>();
    for (const r of open) {
      const res = await prisma.bomCheckResult.findMany({ where: { runId: r.id, status: { in: ['FAIL', 'PENDING'] } }, select: { checkCode: true, status: true, hardFail: true, reason: true } });
      for (const x of res) tally.set(x.checkCode, (tally.get(x.checkCode) ?? 0) + 1);
      out.push(`${r.dk} run#${r.id} ${r.st}${r.hard ? ' HARD' : ''} ${r.at.toISOString().slice(0, 10)}: ${res.map((x) => `${x.checkCode}${x.hardFail ? '!' : ''} ${x.status === 'PENDING' ? '(pending) ' : ''}${x.reason.replace(/\s+/g, ' ').slice(0, 110)}`).join(' || ')}`);
    }
    out.splice(1, 0, `by check: ${[...tally].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    return out;
  }, { refId: null });
  await once('once_20261224_umpesl_recost_nofab', 'Puja 24-12 ("GI flat me fabrication cost nahi"): CEE-000556 re-costed at today\'s rates without fabrication, BOM check re-run, offer by the offer rules; auto-send status', async () => {
    const out: string[] = [];
    const set = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { offerAutoSend: true } });
    const { offerMailGuard } = await import('@/modules/offer/server/send');
    out.push(`OFFER_AUTO_SEND=${set?.offerAutoSend} mailGuard=${offerMailGuard() ?? 'none'}`);
    const sent = await prisma.$queryRaw<{ s: string; n: number }[]>`SELECT status AS s, count(*)::int AS n FROM offer_sends WHERE created_at > now() - interval '1 day' GROUP BY 1`;
    out.push(`offer_sends 24h: ${sent.map((x) => `${x.s} ${x.n}`).join(', ')}`);
    const d = await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: 'CEE-000556' }, select: { id: true } });
    const it = await prisma.itemTable.findFirst({ where: { docketNoQtnNo: 'CEE-000556' }, select: { id: true } });
    const bom = it ? await prisma.itemBom.findFirst({ where: { itemId: it.id }, orderBy: { id: 'desc' }, select: { id: true } }) : null;
    if (!d || !bom) return [...out, 'CEE-000556 / BOM not found'];
    try {
      const today = new Date().toISOString().slice(0, 10);
      const { previewCosting, saveCosting } = await import('@/modules/costing/server/compute');
      const pv = await previewCosting(bom.id, { quoteDate: today });
      out.push(`cost/kg ${pv.result.structure.costPerKg.toFixed(2)} sell/kg ${pv.result.structure.sellPerKg.toFixed(2)} | ${pv.offer.working ?? ''} | rates: ${pv.result.ratesUsed.map((r) => `${r.kind}${r.subject ? ` ${r.subject}` : ''} ${r.value} (${r.effectiveFrom})`).join('; ').slice(0, 400)}`);
      await saveCosting(bom.id, { apply: true, quoteDate: today, note: 'Puja 24-12-2026: plain GI strip – no fabrication; costed at today\'s rates' }, BY_PUJA);
      const { runBomCheck } = await import('@/modules/bomCheck/server/run');
      const run = await runBomCheck(d.id, { trigger: 'COSTING_SAVED', triggerDetail: 'Puja 24-12-2026: re-costed without fabrication', byName: BY_PUJA.name, force: true });
      out.push(`BOM check #${run.runId} ${run.status}`);
      await new Promise((res) => setTimeout(res, 150_000));
      const os = await prisma.offerSend.findMany({ where: { docketId: d.id }, orderBy: { id: 'desc' }, take: 1, select: { id: true, status: true, reason: true } });
      out.push(`offer: ${os.map((o) => `#${o.id} ${o.status} ${(o.reason ?? '').slice(0, 250)}`).join(' | ')}`);
    } catch (e) { out.push(`ERROR ${(e as Error).message.slice(0, 300)}`); }
    return out;
  }, { refId: null });
  await once('once_20261224_umpesl_enquiry_row', 'Puja 24-12: CEE-000556 (Universal MEP GI strip) shown on the Enquiry page – enquiry row for the info@ceebuild mail of Abhisek Bagchi', async () => {
    const d = await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: 'CEE-000556' }, select: { id: true, partyName: true } });
    if (!d) return ['CEE-000556 not found'];
    const has = await prisma.enquiryIntake.findFirst({ where: { docketId: d.id }, select: { id: true } });
    if (has) return [`already enquiry #${has.id}`];
    const e = await prisma.enquiryIntake.create({ data: { threadRef: 'thread:1a2a2629c863d101', classification: 'ENQUIRY', status: 'CREATED', subject: 'Pur Enq for GI Strip - PVVNL-MT - RDSS-MOD - Noida Town of Uttar Pradesh.', sender: 'Abhisek Bagchi <abhisekbagchi_tl@umpesl.com>', mailDate: new Date('2026-12-23T10:11:03Z'), partyName: d.partyName, dueDate: new Date('2026-12-24T00:00:00Z'), docketId: d.id, docketNo: 'CEE-000556', extracted: { party: d.partyName, contactName: 'Abhisek Bagchi', contactEmail: 'abhisekbagchi_tl@umpesl.com', project: 'PVVNL-MT RDSS-MOD Noida Town', utility: 'PVVNL', deliveryState: 'Uttar Pradesh', items: [{ description: 'G.I. Strip of size 50x6mm', unit: 'MT', qty: '15' }], notes: ['Entered from the info@ceebuild mail on Puja\'s instruction 24-12-2026 (mail not in the mail archive)'] } } });
    await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: e.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: 'CEE-000556 – Universal MEP GI strip enquiry (Puja 24-12-2026)', userName: BY_PUJA.name } });
    return [`enquiry #${e.id} -> CEE-000556`];
  }, { refId: null });
  await once('once_20261224_umpesl_bom_offer', 'Puja 24-12 (urgent): CEE-000556 UMPESL GI strip 50x6 – plain-supply BOM ("Strip of size 50x6" now read), costing, BOM check and offer', async () => {
    const out: string[] = [];
    const d = await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: 'CEE-000556' }, select: { id: true } });
    const it = await prisma.itemTable.findFirst({ where: { docketNoQtnNo: 'CEE-000556' }, select: { id: true } });
    if (!d || !it) return ['CEE-000556 not found'];
    try {
      const { autoItemBom } = await import('@/modules/costing/server/autoBom');
      const r = await autoItemBom(it.id, BY_PUJA);
      out.push(`auto BOM: ${r ? JSON.stringify(r).slice(0, 300) : 'none made'}`);
      const bom = await prisma.itemBom.findFirst({ where: { itemId: it.id }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
      if (bom) {
        const { previewCosting } = await import('@/modules/costing/server/compute');
        const pv = await previewCosting(bom.id, { quoteDate: new Date().toISOString().slice(0, 10) });
        out.push(`BOM ${bom.id} ${bom.status} | cost/kg ${pv.result.structure.costPerKg.toFixed(2)} sell/kg ${pv.result.structure.sellPerKg.toFixed(2)} VA ${pv.result.vaPct}% | offer ${JSON.stringify(pv.offer).slice(0, 200)} | checks ${pv.result.checks.messages.slice(0, 3).join('; ').slice(0, 200)}`);
      }
      const { runBomCheck } = await import('@/modules/bomCheck/server/run');
      const run = await runBomCheck(d.id, { trigger: 'BOM_CREATED', triggerDetail: 'Puja 24-12-2026: urgent enquiry, offer to the party', byName: BY_PUJA.name, force: true });
      out.push(`BOM check run #${run.runId} ${run.status}${run.hardFail ? ' HARD FAIL' : ''}: ${JSON.stringify(run.results.filter((x) => x.status !== 'PASS' && x.status !== 'NA')).slice(0, 400)}`);
      await new Promise((res) => setTimeout(res, 120_000));
      const os = await prisma.offerSend.findMany({ where: { docketId: d.id }, orderBy: { id: 'desc' }, take: 2, select: { id: true, status: true, reason: true } });
      out.push(`offer: ${os.map((o) => `#${o.id} ${o.status} ${(o.reason ?? '').slice(0, 250)}`).join(' | ')}`);
    } catch (e) { out.push(`ERROR ${(e as Error).message.slice(0, 300)}`); }
    return out;
  }, { refId: null });
  await once('once_20261224_wb_po_bom_current', 'Puja 24-12 ("WB order ka BOM toh mail pe hi diya hai"): #166 / #167 – the BOM from the PO mail is the current BOM again (over the earlier-order copy); its flagged rows listed', async () => {
    const out: string[] = [];
    const { saveBomPieces, runIndentJob } = await import('@/modules/poIntake/server/job');
    const n = (d: { toNumber(): number } | null) => (d ? d.toNumber() : null);
    for (const id of [166, 167]) {
      try {
        const po = await prisma.bomUpload.findFirst({ where: { orderId: id, source: 'PO_COPY' }, orderBy: { id: 'desc' }, select: { id: true, fileName: true, s3Key: true } });
        if (!po) { out.push(`#${id}: no PO BOM`); continue; }
        const pcs = await prisma.bomPiece.findMany({ where: { uploadId: po.id }, orderBy: { rowNo: 'asc' } });
        const kg = pcs.reduce((a, p) => a + (n(p.totalWtKg) ?? 0), 0);
        out.push(`#${id}: PO BOM #${po.id} ${pcs.length} rows ${Math.round(kg)} kg`);
        for (const p of pcs.slice(0, 30)) out.push(`  ${p.rowNo} ${p.markNo ?? ''} | ${(p.description ?? '').slice(0, 40)} | ${p.section ?? ''} | L ${p.lengthMm ?? '-'} | q/set ${n(p.qtyPerSet) ?? '-'} sets ${n(p.sets) ?? '-'} tot ${n(p.totalQty) ?? '-'} | ${n(p.totalWtKg) ?? '-'} kg${p.issues ? ` | FLAG ${p.issues.slice(0, 80)}` : ''}`);
        const latest = await prisma.bomUpload.findFirst({ where: { orderId: id }, orderBy: { id: 'desc' }, select: { id: true, source: true } });
        if (latest?.source === 'PREV_ORDER') {
          const r = await saveBomPieces(id, pcs.map((p) => ({ markNo: p.markNo, description: p.description, section: p.section, lengthMm: p.lengthMm, qtyPerSet: n(p.qtyPerSet), sets: n(p.sets), totalQty: n(p.totalQty), unitWtKg: n(p.unitWtKg), structure: null })), { fileName: `${po.fileName}`.slice(0, 250), source: 'PO_COPY', s3Key: po.s3Key, note: `Puja 24-12-2026: the BOM given with the PO mail is the order's BOM (copy of upload #${po.id}); earlier-order BOM #${latest.id} set aside.` }, BY_PUJA);
          out.push(`  made current: ${r.rows} rows, ${r.flagged} flagged`);
          const stale = await prisma.rmIndent.findMany({ where: { orderId: id, bomUploadId: latest.id, status: 'DRAFT' }, select: { id: true, indentNo: true } });
          for (const ind of stale) {
            await prisma.rmIndent.update({ where: { id: ind.id }, data: { status: 'CANCELLED' } });
            await prisma.editLog.create({ data: { tableName: 'rm_indents', recordId: ind.id, fieldName: 'status', oldValue: 'DRAFT', newValue: 'CANCELLED – made from the earlier-order BOM; the PO mail BOM is the order BOM (Puja 24-12-2026)', userName: BY_PUJA.name } });
            out.push(`  draft ${ind.indentNo} (earlier-order BOM) cancelled`);
          }
        }
        const res = await runIndentJob(id, BY_PUJA);
        out.push(`  job ${res.status} – ${res.note.slice(0, 160)}`);
      } catch (e) { out.push(`#${id}: ERROR ${(e as Error).message.slice(0, 200)}`); }
    }
    return out;
  }, { refId: null });
  await once('once_20261224_umpesl_gi_strip', 'Puja 24-12 (urgent): Universal MEP (UMPESL) enquiry – GI strip 50x6 mm 15 MT, PVVNL Noida – docket, BOM, costing, BOM check, offer', async () => {
    const out: string[] = [];
    const { lockDocketNumbers, nextDocketNumber } = await import('@/lib/docketNumber');
    const base = await prisma.dockerPartyName.findFirst({ where: { partyName: { contains: 'UNIVERSAL', mode: 'insensitive' } }, orderBy: { id: 'desc' } });
    out.push(`base docket: ${base?.docketNoQtnNo ?? 'none'} "${base?.partyName ?? ''}"`);
    const dk = await prisma.$transaction(async (tx) => {
      await lockDocketNumbers(tx);
      const { nextDocketNo } = await nextDocketNumber(tx);
      const d = await tx.dockerPartyName.create({ data: { docketNoQtnNo: nextDocketNo, partyName: base?.partyName ?? 'Universal MEP Projects & Engineering Services Limited', address: base?.address ?? null, state: base?.state ?? null, utility: 'PVVNL', deliveryLocation: 'Noida Town – PVVNL-MT RDSS-MOD (Uttar Pradesh)', deliveryState: 'Uttar Pradesh', type: 'Purchase', price: base?.price ?? null, payment: base?.payment ?? null, delivery: base?.delivery ?? null, warranty: base?.warranty ?? null, approval: base?.approval ?? null, inspection: base?.inspection ?? null, customerPartyId: base?.customerPartyId ?? null, offerEmail: 'abhisekbagchi_tl@umpesl.com, tapassaha@umpesl.com' } });
      const it = await tx.itemTable.create({ data: { docketNoQtnNo: nextDocketNo, itemNameParty: 'G.I. Strip of size 50x6mm', uom: 'MT', qty: '15', finish: 'HDG', finishSource: 'ENQUIRY', finishNote: 'Enquiry: "G.I. Strip"' } });
      await tx.editLog.create({ data: { tableName: 'docket-party-name', recordId: d.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ docketNo: nextDocketNo, source: 'Enquiry mail info@ceebuild 23-12-2026 "Pur Enq for GI Strip - PVVNL-MT - RDSS-MOD - Noida Town" from Abhisek Bagchi (UMPESL), due 24-12-2026; Puja 24-12-2026: urgent', item: it.id }), userName: BY_PUJA.name } });
      return { id: d.id, no: nextDocketNo, itemId: it.id };
    });
    out.push(`docket ${dk.no} (#${dk.id}) item ${dk.itemId}`);
    try {
      const { autoItemBom } = await import('@/modules/costing/server/autoBom');
      const r = await autoItemBom(dk.itemId, BY_PUJA);
      out.push(`auto BOM: ${r ? JSON.stringify(r).slice(0, 300) : 'none made'}`);
      const bom = await prisma.itemBom.findFirst({ where: { itemId: dk.itemId }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
      if (bom) {
        const { previewCosting } = await import('@/modules/costing/server/compute');
        const pv = await previewCosting(bom.id, { quoteDate: new Date().toISOString().slice(0, 10) });
        out.push(`BOM ${bom.id} ${bom.status} | cost/kg ${pv.result.structure.costPerKg.toFixed(2)} sell/kg ${pv.result.structure.sellPerKg.toFixed(2)} VA ${pv.result.vaPct}% | offer ${JSON.stringify(pv.offer).slice(0, 160)}`);
      }
      const { runBomCheck } = await import('@/modules/bomCheck/server/run');
      const run = await runBomCheck(dk.id, { trigger: 'BOM_CREATED', triggerDetail: 'Puja 24-12-2026: urgent enquiry, offer to the party', byName: BY_PUJA.name, force: true });
      out.push(`BOM check run #${run.runId} ${run.status}${run.hardFail ? ' HARD FAIL' : ''}: ${JSON.stringify(run.results.filter((x) => x.status !== 'PASS' && x.status !== 'NA')).slice(0, 300)}`);
      await new Promise((r) => setTimeout(r, 90_000));
      const os = await prisma.offerSend.findMany({ where: { docketId: dk.id }, orderBy: { id: 'desc' }, take: 3, select: { id: true, status: true, reason: true } });
      out.push(`offer: ${os.map((o) => `#${o.id} ${o.status} ${(o.reason ?? '').slice(0, 200)}`).join(' | ') || 'not yet'}`);
    } catch (e) { out.push(`ERROR ${(e as Error).message.slice(0, 300)}`); }
    return out;
  }, { refId: null });
  await once('once_20261224_universal_mep_find', 'Puja 24-12 (urgent): Universal MEP enquiry in the Ceebuild mail – where it is', async () => {
    const out: string[] = [];
    const { recentCeebuildThreads } = await import('@/lib/mailDb');
    const { classifyMail, enquiryCandidate } = await import('@/lib/enquiry/classify');
    const all = await recentCeebuildThreads(10);
    out.push(`archive threads 10d: ${all.length}, newest ${all.map((t) => t.date ?? '').sort().pop()}`);
    for (const t of all.filter((x) => /universal|\bmep\b/i.test(`${x.subject} ${x.sender} ${x.text}`)).slice(0, 6)) {
      const ints = await prisma.enquiryIntake.findMany({ where: { threadRef: { endsWith: t.threadId } }, select: { id: true, status: true, docketNo: true, error: true } });
      out.push(`${t.date} "${(t.subject ?? '').slice(0, 80)}" from ${(t.sender ?? '').slice(0, 50)} files ${t.files.length} cand ${enquiryCandidate(t.subject, t.sender, t.files.map((f) => f.name).join(', '))} cls ${classifyMail(t.subject, t.text)} intakes ${ints.map((i) => `#${i.id} ${i.status} ${i.docketNo ?? ''} ${(i.error ?? '').slice(0, 60)}`).join('; ') || 'none'}`);
    }
    const ei = await prisma.enquiryIntake.findMany({ where: { OR: [{ subject: { contains: 'Universal', mode: 'insensitive' } }, { sender: { contains: 'universal', mode: 'insensitive' } }] }, orderBy: { id: 'desc' }, take: 5, select: { id: true, status: true, subject: true, docketNo: true, createdAt: true } }).catch(() => []);
    for (const i of ei) out.push(`intake #${i.id} ${i.status} ${i.docketNo ?? ''} ${i.createdAt.toISOString().slice(0, 10)} ${(i.subject ?? '').slice(0, 70)}`);
    return out;
  }, { refId: null });
  await once('once_20261224_wb_bom_prev', 'Puja 24-12: #166 / #167 – the earlier order\'s validated BOM (same project) made the current BOM over the AI-read PO BOM with 8 flags; indent job re-run', async () => {
    const out: string[] = [];
    const { saveBomPieces, runIndentJob } = await import('@/modules/poIntake/server/job');
    for (const [id, prevPo] of [[166, 'AJ26Y-00002'], [167, 'AH26Y-00002']] as const) {
      try {
        const latest = await prisma.bomUpload.findFirst({ where: { orderId: id }, orderBy: { id: 'desc' }, select: { id: true, source: true, status: true } });
        if (latest?.source !== 'PREV_ORDER') {
          const prev = await prisma.order.findFirst({ where: { poNumber: prevPo }, select: { id: true } });
          const up = prev ? await prisma.bomUpload.findFirst({ where: { orderId: prev.id, status: 'CORRECT' }, orderBy: { id: 'desc' }, select: { id: true, fileName: true, s3Key: true } }) : null;
          const pcs = up ? await prisma.bomPiece.findMany({ where: { uploadId: up.id, scopeRemoved: false }, orderBy: { rowNo: 'asc' } }) : [];
          if (!pcs.length) { out.push(`#${id}: no validated BOM on ${prevPo}`); continue; }
          const n = (d: { toNumber(): number } | null) => (d ? d.toNumber() : null);
          const r = await saveBomPieces(id, pcs.map((p) => ({ markNo: p.markNo, description: p.description, section: p.section, lengthMm: p.lengthMm, qtyPerSet: n(p.qtyPerSet), sets: n(p.sets), totalQty: n(p.totalQty), unitWtKg: n(p.unitWtKg), structure: null })), { fileName: `BOM of earlier order ${prevPo} (same project, validated)`, source: 'PREV_ORDER', s3Key: up?.s3Key ?? null, note: `Puja 24-12-2026: validated BOM of ${prevPo} (upload #${up?.id}) used; the AI-read PO BOM #${latest?.id} had flagged rows.` }, BY_PUJA);
          out.push(`#${id}: BOM from ${prevPo} #${up?.id}: ${r.rows} rows, ${r.flagged} flagged (over PO-read #${latest?.id})`);
        }
        const res = await runIndentJob(id, BY_PUJA);
        out.push(`#${id}: job ${res.status} – ${res.note.slice(0, 160)}`);
      } catch (e) { out.push(`#${id}: ERROR ${(e as Error).message.slice(0, 200)}`); }
    }
    return out;
  }, { refId: null });
  await once('once_20261224_wb_orders_process', 'Puja 24-12 ("dono order book karo aur baki sab process karwao … indent sab kuch"): #166 / #167 – BOM from the earlier order of the same project, hold released, indent job run', async () => {
    const out: string[] = [];
    const { saveBomPieces, setHold, runIndentJob } = await import('@/modules/poIntake/server/job');
    for (const [id, prevPo] of [[166, 'AJ26Y-00002'], [167, 'AH26Y-00002']] as const) {
      try {
        const has = await prisma.bomUpload.findFirst({ where: { orderId: id }, select: { id: true } });
        if (!has) {
          const prev = await prisma.order.findFirst({ where: { poNumber: prevPo }, select: { id: true } });
          const up = prev ? await prisma.bomUpload.findFirst({ where: { orderId: prev.id, status: 'CORRECT' }, orderBy: { id: 'desc' }, select: { id: true, fileName: true, s3Key: true } }) ?? await prisma.bomUpload.findFirst({ where: { orderId: prev.id }, orderBy: { id: 'desc' }, select: { id: true, fileName: true, s3Key: true } }) : null;
          const pcs = up ? await prisma.bomPiece.findMany({ where: { uploadId: up.id, scopeRemoved: false }, orderBy: { rowNo: 'asc' } }) : [];
          if (!pcs.length) { out.push(`#${id}: no BOM on ${prevPo}`); continue; }
          const n = (d: { toNumber(): number } | null) => (d ? d.toNumber() : null);
          const r = await saveBomPieces(id, pcs.map((p) => ({ markNo: p.markNo, description: p.description, section: p.section, lengthMm: p.lengthMm, qtyPerSet: n(p.qtyPerSet), sets: n(p.sets), totalQty: n(p.totalQty), unitWtKg: n(p.unitWtKg), structure: null })), { fileName: `BOM of earlier order ${prevPo} (same project) – ${up?.fileName ?? ''}`.slice(0, 250), source: 'PREV_ORDER', s3Key: up?.s3Key ?? null, note: `Copied on Puja's instruction 24-12-2026 from ${prevPo} (upload #${up?.id}); check qty against the PO / MC.` }, BY_PUJA);
          const kg = pcs.reduce((a, p) => a + (n(p.totalWtKg) ?? 0), 0);
          out.push(`#${id}: BOM copied from ${prevPo} upload #${up?.id}: ${r.rows} rows, ${r.flagged} flagged, ${Math.round(kg)} kg`);
        }
        const o = await prisma.order.findUnique({ where: { id }, select: { onHold: true } });
        const res = o?.onHold ? await setHold(id, false, 'Puja 24-12-2026: process the order (BOM, mapping, indent)', BY_PUJA) : await runIndentJob(id, BY_PUJA);
        out.push(`#${id}: job ${res.status} – ${res.note.slice(0, 200)} | ${res.steps.join(' / ').slice(0, 200)}`);
      } catch (e) { out.push(`#${id}: ERROR ${(e as Error).message.slice(0, 200)}`); }
    }
    return out;
  }, { refId: null });
  await once('once_20261224_wb_orders_status', 'Puja 24-12: WBSEDCL orders #166 / #167 (and earlier #18 / #14) – job, BOM, MC, drawings, indents', async () => {
    const out: string[] = [];
    for (const id of [166, 167, 18, 14]) {
      const o = await prisma.order.findUnique({ where: { id }, select: { poNumber: true, jobStatus: true, jobNote: true, onHold: true, holdReason: true, drawingStatus: true, mailStatus: true, docketNo: true } });
      if (!o) { out.push(`#${id}: none`); continue; }
      const docs = await prisma.orderDocument.findMany({ where: { orderId: id }, select: { kind: true, fileName: true } });
      const ups = await prisma.bomUpload.findMany({ where: { orderId: id }, select: { id: true, status: true, source: true, fileName: true } });
      const ind = await prisma.rmIndent.findMany({ where: { orderId: id }, select: { indentNo: true, status: true, kind: true } });
      const mc = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM order_mfg_clearances WHERE order_id = ${id}`.catch(() => [{ n: -1 }]);
      const t = (o.mailStatus as { topics?: Record<string, { status?: string }> } | null)?.topics ?? {};
      out.push(`#${id} ${o.poNumber} ${o.docketNo} job=${o.jobStatus} hold=${o.onHold ? o.holdReason?.slice(0, 60) : 'no'} drg=${o.drawingStatus} mail=${Object.entries(t).map(([k, v]) => `${k}:${v?.status}`).join(',')} MC rows=${mc[0]?.n}`);
      out.push(`  note: ${(o.jobNote ?? '').replace(/\n/g, ' / ').slice(0, 220)}`);
      out.push(`  docs: ${docs.map((d) => `${d.kind}:${d.fileName.slice(0, 40)}`).join(' | ').slice(0, 300)}`);
      out.push(`  BOM: ${ups.map((u) => `#${u.id} ${u.status} ${u.source} ${u.fileName.slice(0, 30)}`).join(' | ')} | indents: ${ind.map((i) => `${i.indentNo} ${i.status} ${i.kind}`).join(', ')}`);
    }
    return out;
  }, { refId: null });
  await once('once_20261224_wb_docket_book', 'Puja 24-12: WBSEDCL POs AJ26Y-00011 / AH26Y-00009 – docket created, BOM from the earlier order of the same project, costed at today\'s rates; VA within limit = order booked', async () => {
    const out: string[] = [];
    const { lockDocketNumbers, nextDocketNumber } = await import('@/lib/docketNumber');
    const { createBomFromLines } = await import('@/modules/costing/server/itemBom');
    const { previewCosting } = await import('@/modules/costing/server/compute');
    const { getIntakeReview, confirmIntake } = await import('@/modules/poIntake/server/intake');
    const { PO_FIELDS } = await import('@/lib/po/fields');
    const base = await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: 'CEE-000338' } });
    const jobs = [
      { intakeId: 63, po: 'AJ26Y-00011', prevPo: 'AJ26Y-00002', place: 'Howrah – WBSEDCL RDSS PK-07 (HWH07)' },
      { intakeId: 62, po: 'AH26Y-00009', prevPo: 'AH26Y-00002', place: 'Paschim Midnapur – WBSEDCL RDSS PK-09 (PMPK9)' },
    ];
    const today = new Date().toISOString().slice(0, 10);
    for (const j of jobs) {
      try {
        const rv = await getIntakeReview(j.intakeId);
        if (rv.status !== 'EXTRACTED') { out.push(`${j.po}: intake ${rv.status}`); continue; }
        const line = rv.extraction.lines[0] as unknown as { description?: string; qty?: number; unit?: string; unitRate?: number };
        const prev = await prisma.order.findFirst({ where: { poNumber: j.prevPo }, select: { id: true, project: true } });
        const up = prev ? await prisma.bomUpload.findFirst({ where: { orderId: prev.id }, orderBy: { id: 'desc' }, select: { id: true, fileName: true } }) : null;
        const pieces = up ? await prisma.bomPiece.findMany({ where: { uploadId: up.id }, orderBy: { rowNo: 'asc' } }) : [];
        out.push(`${j.po}: line ${line.qty} ${line.unit} @ ${line.unitRate} | prev order ${j.prevPo} #${prev?.id} BOM upload #${up?.id} ${pieces.length} pcs`);
        if (!pieces.length) { out.push('  no BOM of the earlier order – stop'); continue; }
        const dk = await prisma.$transaction(async (tx) => {
          await lockDocketNumbers(tx);
          const { nextDocketNo } = await nextDocketNumber(tx);
          const d = await tx.dockerPartyName.create({ data: { docketNoQtnNo: nextDocketNo, partyName: 'Laser Power & Infra Limited', address: base?.address ?? null, state: 'West Bengal', utility: 'WBSEDCL', deliveryLocation: j.place, deliveryState: 'West Bengal', type: 'Purchase', price: base?.price ?? null, payment: base?.payment ?? null, delivery: base?.delivery ?? null, warranty: base?.warranty ?? null, approval: base?.approval ?? null, inspection: base?.inspection ?? null, customerPartyId: base?.customerPartyId ?? null } });
          const it = await tx.itemTable.create({ data: { docketNoQtnNo: nextDocketNo, itemNameParty: String(line.description ?? 'GALVANIZED FABRICATED STRUCTURAL MATERIALS').slice(0, 600), uom: 'MT', qty: String(line.qty ?? ''), finish: 'HDG', finishSource: 'PO', finishNote: `PO ${j.po}: "GALVANIZED"` } });
          await tx.editLog.create({ data: { tableName: 'docket-party-name', recordId: d.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ docketNo: nextDocketNo, source: `PO ${j.po} (Puja 24-12-2026: docket against the PO)`, item: it.id }), userName: BY_PUJA.name } });
          return { id: d.id, no: nextDocketNo, itemId: it.id };
        });
        const bom = await createBomFromLines(dk.itemId, { source: 'MANUAL', structureType: prev?.project ?? 'GI structure', note: `BOM of the earlier order ${j.prevPo} (same project, file ${up?.fileName}) – for PO ${j.po}`, lines: pieces.map((p) => ({ markNo: p.markNo, description: p.description, section: p.section, lengthMm: p.lengthMm, qtyPerSet: p.totalQty?.toNumber() ?? p.qtyPerSet?.toNumber() ?? null, kgPerM: p.kgPerM?.toNumber() ?? null, unitWtKg: p.unitWtKg?.toNumber() ?? null })) }, BY_PUJA);
        const pv = await previewCosting(bom.id, { quoteDate: today });
        const c = pv.result.structure.costPerKg;
        const rate = Number(line.unitRate ?? 0) / (String(line.unit ?? '').toUpperCase().startsWith('MT') ? 1000 : 1);
        const va = c > 0 ? ((rate - c) / c) * 100 : null;
        const minVa = pv.result.minVaPct ?? 8;
        out.push(`  docket ${dk.no} item ${dk.itemId} BOM ${bom.id} ${Math.round(pv.netKg)} kg | cost/kg ${c.toFixed(2)} (freight ${JSON.stringify(pv.result.freight).slice(0, 60)}) | PO Rs/kg ${rate} | VA ${va?.toFixed(1)}% vs min ${minVa}% | sell@12% ${pv.result.structure.sellPerKg.toFixed(2)} | rates: ${pv.rateAge ? JSON.stringify(pv.rateAge).slice(0, 120) : '-'} | checks: ${pv.result.checks.messages.slice(0, 3).join('; ').slice(0, 200)}`);
        if (va === null || va < minVa) { out.push(`  NOT booked – VA below ${minVa}%: revised quotation needed`); continue; }
        if (!pv.result.checks.ok) { out.push(`  NOT booked – costing checks open: ${pv.result.checks.messages.join('; ').slice(0, 300)}`); continue; }
        const f = rv.extraction.fields as Record<string, { value: string | null } | undefined>;
        const fields = Object.fromEntries(PO_FIELDS.map((fd) => [fd.key, f[fd.key]?.value ?? null])) as never;
        const r = await confirmIntake(j.intakeId, { docketId: dk.id, fields, lines: rv.extraction.lines, hold: rv.suggestedHold, remarks: `Booked on Puja's instruction 24-12-2026: rate validated at today's rates – cost Rs ${c.toFixed(2)}/kg, PO Rs ${rate}/kg, VA ${va.toFixed(1)}% (min ${minVa}%). Docket ${dk.no} made against the PO; BOM from earlier order ${j.prevPo}.` }, BY_PUJA);
        out.push(`  BOOKED order #${r.id}${r.jobError ? ` (job: ${r.jobError.slice(0, 80)})` : ''}`);
      } catch (e) { out.push(`${j.po}: ERROR ${(e as Error).message.slice(0, 200)}`); }
    }
    return out;
  }, { refId: null });
  await once('once_20261224_wb_recost', 'Puja 24-12: WBSEDCL PK-07 / PK-09 – earlier dockets and orders, their BOMs re-costed at today\'s rates vs PO Rs 85/kg', async () => {
    const out: string[] = [];
    const { previewCosting } = await import('@/modules/costing/server/compute');
    const ords = await prisma.$queryRaw<{ id: number; po: string | null; dk: string | null; did: number | null; st: string | null }[]>`
      SELECT o.id, o.po_number AS po, d.docket_no_qtn_no AS dk, d.id AS did, o.state AS st FROM orders o LEFT JOIN "docket-party-name" d ON d.id = o.docket_id
      WHERE (o.project ILIKE ANY (ARRAY['%PK-07%','%PK-7%','%PK-09%','%PK-9%','%HOWRAH%','%MIDNAPUR%','%WBSEDCL%']) OR coalesce(o.end_client,'') ILIKE '%WBSEDCL%') ORDER BY o.id DESC LIMIT 12`.catch((e) => [{ id: 0, po: String(e).slice(0, 120), dk: null, did: null, st: null }]);
    for (const o of ords) out.push(`order #${o.id} ${o.po} docket ${o.dk} (${o.did}) ${o.st}`);
    const dids = [...new Set([...ords.map((o) => o.did).filter((x): x is number => !!x)])];
    const more = await prisma.$queryRaw<{ id: number }[]>`SELECT id FROM "docket-party-name" WHERE docket_no_qtn_no IN ('CEE-000338','CEE-000535') OR coalesce(utility,'') ILIKE '%WBSEDCL%' OR coalesce(delivery_location,'') ILIKE ANY (ARRAY['%HOWRAH%','%MIDNAPUR%'])`.catch(() => []);
    for (const m of more) if (!dids.includes(m.id)) dids.push(m.id);
    const today = new Date().toISOString().slice(0, 10);
    for (const did of dids.slice(0, 10)) {
      const boms = await prisma.itemBom.findMany({ where: { docketId: did }, orderBy: { id: 'desc' }, select: { id: true, itemId: true, status: true, structureType: true, galvanised: true } });
      const seen = new Set<number>();
      for (const b of boms) {
        if (seen.has(b.itemId)) continue;
        seen.add(b.itemId);
        try {
          const p = await previewCosting(b.id, { quoteDate: today });
          const c = p.result.structure.costPerKg;
          const va85 = c > 0 ? ((85 - c) / c) * 100 : null;
          out.push(`dk ${did} bom ${b.id} ${b.status} ${(b.structureType ?? '').slice(0, 30)} galv ${b.galvanised} dest ${p.destState} kg ${Math.round(p.netKg)} cost/kg ${c.toFixed(2)} sell/kg@${p.result.vaPct}% ${p.result.structure.sellPerKg.toFixed(2)} VA@85 ${va85?.toFixed(1)}% fr ${JSON.stringify(p.result.freight).slice(0, 80)}`);
        } catch (e) { out.push(`dk ${did} bom ${b.id}: ${(e as Error).message.slice(0, 100)}`); }
        if (seen.size >= 4) break;
      }
    }
    return out;
  }, { refId: null });
  await once('once_20261224_wb_po_report', 'Puja 24-12: two WBSEDCL POs (AJ26Y-00011 Howrah PK-07, AH26Y-00009 P. Midnapur PK-09) – lines, rates, dockets, why not booked', async () => {
    const out: string[] = [];
    const { getIntakeReview, receivedPosNotOrders } = await import('@/modules/poIntake/server/intake');
    const rec = await receivedPosNotOrders();
    for (const po of ['AJ26Y-00011', 'AH26Y-00009']) {
      const r = rec.find((x) => (x.poNumber ?? '').includes(po));
      if (!r) { out.push(`${po}: no pending intake`); continue; }
      out.push(`== ${po} intake #${r.intakeId} dt ${r.poDate} val ${r.totalValue} | not booked: ${r.reason.slice(0, 160)}`);
      const rv = await getIntakeReview(r.intakeId);
      const f = rv.extraction.fields as Record<string, { value: string | null } | undefined>;
      out.push(`project=${f.project?.value ?? ''} | deliv=${(f.deliveryAddress?.value ?? '').slice(0, 80)} | endClient=${f.endClient?.value ?? ''} | price=${(f.priceBasis?.value ?? '').slice(0, 40)}`);
      for (const l of rv.extraction.lines.slice(0, 25) as unknown as Record<string, unknown>[]) out.push(`  L: ${JSON.stringify(l).slice(0, 230)}`);
      for (const d of rv.dockets.slice(0, 5) as unknown as Record<string, unknown>[]) out.push(`  D: ${JSON.stringify(d).slice(0, 230)}`);
    }
    return out;
  }, { refId: null });
  await once('once_20261224_offer_held_report', 'Puja 24-12: why offers are held and not sent – latest offer per open docket, by reason', async () => {
    const out: string[] = [];
    const set = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { offerAutoSend: true } });
    const { offerMailGuard } = await import('@/modules/offer/server/send');
    out.push(`OFFER_AUTO_SEND=${set?.offerAutoSend} mailGuard=${offerMailGuard() ?? 'none'}`);
    const today = await prisma.$queryRaw<{ s: string; n: number }[]>`SELECT status AS s, count(*)::int AS n FROM offer_sends WHERE created_at > now() - interval '1 day' GROUP BY 1`;
    out.push(`24h: ${today.map((x) => `${x.s} ${x.n}`).join(', ') || 'none'}`);
    const rows = await prisma.$queryRaw<{ no: string; st: string; r: string; d: string }[]>`
      SELECT DISTINCT ON (s.docket_id) d.docket_no_qtn_no AS no, s.status AS st, coalesce(s.reason,'') AS r, to_char(s.created_at,'DD-MM') AS d
      FROM offer_sends s JOIN "docket-party-name" d ON d.id = s.docket_id
      WHERE s.created_at > now() - interval '30 days' ORDER BY s.docket_id, s.id DESC`;
    const cat = (r: string) => r.replace(/#\d+/g, '#').replace(/CEE-\d+/g, 'CEE').slice(0, 70);
    const byStatus = new Map<string, number>();
    const byReason = new Map<string, string[]>();
    for (const x of rows) {
      byStatus.set(x.st, (byStatus.get(x.st) ?? 0) + 1);
      if (x.st === 'HELD') { const k = cat(x.r); byReason.set(k, [...(byReason.get(k) ?? []), x.no]); }
    }
    out.push(`latest per docket (30d): ${[...byStatus].map(([k, v]) => `${k} ${v}`).join(', ')}`);
    for (const [k, v] of [...byReason].sort((a, b) => b[1].length - a[1].length).slice(0, 12)) out.push(`${v.length}× ${k} [${v.slice(0, 4).join(' ')}]`);
    return out;
  }, { refId: null });
  await once('once_20261224_offer_auto_send_on', 'Puja 24-12-2026 ("haan on karo"): OFFER_AUTO_SEND ON – offers whose BOM check passed are mailed to the party', async () => {
    const before = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { offerAutoSend: true } });
    await prisma.planSettings.update({ where: { id: 1 }, data: { offerAutoSend: true } });
    await prisma.editLog.create({ data: { tableName: 'plan_settings', recordId: 1, fieldName: 'offer_auto_send', oldValue: String(before?.offerAutoSend ?? false), newValue: 'true – Puja 24-12-2026 in chat: "haan on karo"', userId: null, userName: 'system:once (Puja)' } });
    return [`offer_auto_send ${before?.offerAutoSend} -> true`];
  }, { refId: null });
  await once('once_20261223_enquiry_offer_report', 'Puja 23-12: enquiries picked up and quotations sent – what is pending and why', async () => {
    const out: string[] = [];
    const set = await prisma.$queryRaw<{ v: string | null }[]>`SELECT offer_auto_send::text AS v FROM plan_settings LIMIT 1`.catch(() => []);
    out.push(`OFFER_AUTO_SEND = ${set[0]?.v ?? '?'}`);
    const st = await prisma.$queryRaw<{ s: string; n: number }[]>`SELECT status AS s, count(*)::int AS n FROM enquiry_intakes WHERE created_at > now() - interval '15 days' GROUP BY 1`;
    out.push(`intakes 15d: ${st.map((x) => `${x.s} ${x.n}`).join(', ')}`);
    const fl = await prisma.$queryRaw<{ id: number; subj: string | null; err: string | null; d: string }[]>`SELECT id, left(subject, 50) AS subj, left(error, 110) AS err, to_char(created_at, 'DD-MM') AS d FROM enquiry_intakes WHERE status = 'FAILED' AND created_at > now() - interval '15 days' ORDER BY id DESC LIMIT 8`;
    for (const x of fl) out.push(`FAILED #${x.id} ${x.d} "${x.subj}": ${x.err}`);
    const os = await prisma.$queryRaw<{ s: string; n: number }[]>`SELECT mode || '/' || status AS s, count(*)::int AS n FROM offer_sends WHERE created_at > now() - interval '15 days' GROUP BY 1`.catch(() => []);
    out.push(`offer_sends 15d: ${os.map((x) => `${x.s} ${x.n}`).join(', ') || 'none'}`);
    const dk = await prisma.$queryRaw<{ no: string; party: string | null; st: string | null; os: string | null; r: string | null }[]>`
      SELECT d.docket_no_qtn_no AS no, left(d.party_name, 22) AS party, NULL::text AS st,
        (SELECT s.mode || '/' || s.status FROM offer_sends s WHERE s.docket_id = d.id ORDER BY s.id DESC LIMIT 1) AS os,
        (SELECT left(s.reason, 90) FROM offer_sends s WHERE s.docket_id = d.id ORDER BY s.id DESC LIMIT 1) AS r
      FROM "docket-party-name" d WHERE d.created_at > now() - interval '15 days' ORDER BY d.id DESC LIMIT 14`.catch((e) => [{ no: 'ERR', party: String(e).slice(0, 80), st: null, os: null, r: null }]);
    for (const x of dk) out.push(`${x.no} [${x.party}] ${x.st ?? ''} offer: ${x.os ?? 'none'} ${x.r ?? ''}`);
    return out;
  }, { refId: null });
  await once('once_20261222_rod16_indent_mc', 'Puja 22-12: 16 mm rod – open indent lines of orders with MC received (bar lengths, bars)', async () => {
    const re = '(^|[^0-9])(RB|ROD|RD|ROUND|RND|DIA|M)\\s*-?\\s*16([^0-9]|$)|(^|[^0-9.])16\\s*(MM)?\\s*(DIA|ROD|RB|ROUND|RD)';
    const r = await prisma.$queryRaw<{ po: string; ino: string; st: string; sk: string; bar: number; lt: string; mark: string | null; ppb: number | null; bars: number; buf: number; ob: number | null; to: string; mc: string }[]>`
      SELECT o.po_number AS po, i.indent_no AS ino, i.status AS st, l.section_key AS sk, l.bar_length_mm AS bar, l.line_type AS lt, l.for_mark AS mark, l.pieces_per_bar AS ppb, l.bars, l.buffer_bars AS buf, l.ordered_bars AS ob, coalesce(l.ordered_to_name, l.ordered_to_kind) AS to,
        (SELECT string_agg(coalesce(c.mc_no, '?') || ' ' || coalesce(to_char(c.mc_date, 'DD-MM'), ''), ', ') FROM order_mfg_clearances c WHERE c.order_id = o.id AND c.status = 'RECORDED') AS mc
      FROM rm_indent_lines l JOIN rm_indents i ON i.id = l.indent_id JOIN orders o ON o.id = i.order_id
      WHERE l.section_key ~* ${re} AND i.status NOT IN ('CLOSED', 'CANCELLED', 'LEGACY', 'SUPERSEDED')
        AND coalesce(o.cancel_status, '') NOT IN ('CANCELLED', 'SUPERSEDED', 'SHORT_CLOSED', 'SUPPLY_HISTORY', 'CLOSED')
        AND EXISTS (SELECT 1 FROM order_mfg_clearances c WHERE c.order_id = o.id AND c.status = 'RECORDED')
      ORDER BY o.po_number, l.bar_length_mm DESC`;
    const out = r.map((x) => `${x.po} [MC ${x.mc}] ${x.ino} ${x.st} · ${x.sk} bar ${x.bar} mm × ${x.bars}${x.buf ? `+${x.buf}` : ''} bars${x.mark ? ` · ${x.mark}` : ''}${x.ppb ? ` (${x.ppb}/bar)` : ''} · ${x.lt}${x.ob ? ` · ordered ${x.ob} to ${x.to}` : ''}`);
    const tot = new Map<number, number>();
    for (const x of r) tot.set(x.bar, (tot.get(x.bar) ?? 0) + x.bars + x.buf);
    out.unshift(`TOTAL by bar length: ${[...tot].sort((a, b) => b[0] - a[0]).map(([b, n]) => `${b} mm × ${n}`).join(', ') || 'none'}`);
    const nomc = await prisma.$queryRaw<{ po: string; n: number }[]>`
      SELECT o.po_number AS po, count(*)::int AS n FROM rm_indent_lines l JOIN rm_indents i ON i.id = l.indent_id JOIN orders o ON o.id = i.order_id
      WHERE l.section_key ~* ${re} AND i.status NOT IN ('CLOSED', 'CANCELLED', 'LEGACY', 'SUPERSEDED') AND coalesce(o.cancel_status, '') NOT IN ('CANCELLED', 'SUPERSEDED', 'SHORT_CLOSED', 'SUPPLY_HISTORY', 'CLOSED')
        AND NOT EXISTS (SELECT 1 FROM order_mfg_clearances c WHERE c.order_id = o.id AND c.status = 'RECORDED') GROUP BY 1`;
    out.push(`(left out – no MC: ${nomc.map((x) => `${x.po} ${x.n} lines`).join('; ') || 'none'})`);
    return out;
  }, { refId: null });
  await once('once_20261222_rod16_report', 'Puja 22-12: where is the 16 mm rod used (live orders BOM, open indent, stock)', async () => {
    const re = '(^|[^0-9])(RB|ROD|RD|ROUND|RND|DIA|Ø|M)\\s*-?\\s*16([^0-9]|$)|(^|[^0-9.])16\\s*(MM)?\\s*(DIA|Ø|ROD|RB|ROUND|RD)';
    const out: string[] = [];
    const b = await prisma.$queryRaw<{ po: string; mark: string; sk: string; len: number; qty: number; cs: string | null }[]>`
      SELECT o.po_number AS po, p.mark_no AS mark, p.section_key AS sk, p.length_mm::float AS len, p.total_qty::float AS qty, o.cancel_status AS cs
      FROM bom_pieces p JOIN orders o ON o.id = p.order_id
      WHERE p.section_key ~* ${re} AND coalesce(o.cancel_status, '') NOT IN ('CANCELLED', 'SUPERSEDED', 'SHORT_CLOSED', 'SUPPLY_HISTORY', 'CLOSED')
      ORDER BY o.po_number, p.mark_no LIMIT 40`;
    for (const x of b) out.push(`BOM ${x.po} · ${x.mark} · ${x.sk} · ${x.len} mm · ${x.qty} pcs`);
    const st = await prisma.$queryRaw<{ sk: string; len: number; pcs: number; mark: string | null }[]>`
      SELECT section_key AS sk, length_mm::float AS len, pcs::float AS pcs, mark_no AS mark FROM cut_piece_stock WHERE section_key ~* ${re} AND pcs > 0 LIMIT 15`.catch(() => []);
    for (const x of st) out.push(`STOCK ${x.sk} ${x.len} mm × ${x.pcs}${x.mark ? ` (${x.mark})` : ''}`);
    return out.length ? out : ['No 16 mm rod in live BOMs or stock'];
  }, { refId: null });
  // Puja 23-12-2026: "Ceebuild m booking kro … koi production entry ni krna h direct dispatch hoga" – GI pipe to Laser MFG, Rs 56/kg.
  await once('once_20261223_laser_mfg_pipe', 'Laser MFG: GI pipe 40 NB x 3.2 x 1200 mm, 243 pcs / 990 kg @ Rs 56/kg booked on the PO-awaited order, direct dispatch', async () => {
    const PO = 'PO AWAITED – LASER-SCRAP-GI-PIPE-40NB';
    const os = await prisma.order.findMany({ where: { poNumber: PO }, select: { id: true, remarks: true, poLines: { select: { id: true } } } });
    if (os.length !== 1) return [`${PO}: ${os.length} orders found – nothing done`];
    const o = os[0];
    if (o.poLines.length) return [`order #${o.id} already has ${o.poLines.length} line(s) – nothing done`];
    const line = { orderId: o.id, lineNo: 1, description: 'GI pipe 40 NB x 3.2 mm x 1200 mm – 243 pcs, on weight basis', unit: 'KG', qty: 990, unitRate: 56, lineValue: 55440 };
    const note = 'Booking (Puja 23-12-2026): 243 pcs, 990 kg as per her sheet @ Rs 56/kg = Rs 55,440, GST not included. Supply to Laser MFG. No production entry – direct dispatch from stock. Bill on actual kanta weight. Laser PO no. awaited.';
    const reason = 'Supply from stock to Laser MFG – no indent, no production (Puja 23-12-2026)';
    await prisma.$transaction(async (tx) => {
      const l = await tx.orderPoLine.create({ data: line });
      await tx.order.update({ where: { id: o.id }, data: { remarks: [note, o.remarks].filter(Boolean).join(' | ').slice(0, 5000) } });
      await tx.$executeRaw`UPDATE orders SET direct_dispatch = true, direct_dispatch_reason = ${reason} WHERE id = ${o.id}`;
      await tx.editLog.createMany({
        data: [
          { tableName: 'order_po_lines', recordId: l.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify(line), ...auditUser(BY_PUJA) },
          { tableName: 'orders', recordId: o.id, fieldName: 'remarks', oldValue: o.remarks, newValue: note, ...auditUser(BY_PUJA) },
          { tableName: 'orders', recordId: o.id, fieldName: 'direct_dispatch', oldValue: 'false', newValue: `true – ${reason}`, ...auditUser(BY_PUJA) },
        ],
      });
    });
    return [`order #${o.id}: line 990 KG @ 56 = 55,440 added (243 pcs); direct dispatch set; PO no. still awaited`];
  }, { by: BY_PUJA, refId: null });
  await once('once_20261222_client_daily_no_lcc', 'Puja 22-12: client reminders once a day; no reminder to LCC', async () => {
    const a = await prisma.$executeRaw`UPDATE client_query_followups SET interval_hours = 24, updated_at = now() WHERE interval_hours < 24`;
    await prisma.$executeRaw`ALTER TABLE client_query_followups ALTER COLUMN interval_hours SET DEFAULT 24`;
    const lcc = await prisma.$queryRaw<{ id: number; title: string; status: string }[]>`
      SELECT f.id, f.title, f.status FROM client_query_followups f LEFT JOIN orders o ON o.id = f.order_id
      WHERE f.status IN ('OPEN', 'ANSWERED') AND (f.title ~* 'LCC|Chelligada' OR f.group_name ~* 'LCC|Chelligada' OR o.po_number ~* '42008150' OR o.client ~* 'LCC')`;
    for (const f of lcc) {
      await prisma.$executeRaw`UPDATE client_query_followups SET status = 'HELD', hold_reason = 'Puja 22-12-2026: no reminders to LCC', updated_at = now() WHERE id = ${f.id}`;
      await prisma.editLog.create({ data: { tableName: 'client_query_followups', recordId: f.id, fieldName: 'status', oldValue: f.status, newValue: 'HELD – Puja 22-12-2026: no reminders to LCC', userId: null, userName: 'system:once' } });
    }
    const df = await prisma.$queryRaw<{ id: number; kind: string; status: string }[]>`
      SELECT d.id, d.kind, d.status FROM drawing_followups d JOIN orders o ON o.id = d.order_id
      WHERE d.status NOT IN ('CLOSED', 'HELD') AND (o.po_number ~* '42008150' OR o.client ~* 'LCC')`.catch(() => []);
    for (const d of df) {
      await prisma.$executeRaw`UPDATE drawing_followups SET status = 'HELD', hold_reason = 'Puja 22-12-2026: no reminders to LCC', held_by_name = 'system:once', held_at = now(), updated_at = now() WHERE id = ${d.id}`;
      await prisma.editLog.create({ data: { tableName: 'drawing_followups', recordId: d.id, fieldName: 'status', oldValue: d.status, newValue: 'HELD – Puja 22-12-2026: no reminders to LCC', userId: null, userName: 'system:once' } });
    }
    return [`interval 24 h: ${a}`, `LCC query follow-ups held: ${lcc.map((f) => `#${f.id} ${f.title.slice(0, 40)}`).join('; ') || 'none'}`, `LCC drawing follow-ups held: ${df.map((d) => `#${d.id} ${d.kind}`).join('; ') || 'none'}`];
  }, { refId: null });
  await once('once_20261222_pause_factory_msgs', 'Puja 22-12: stop factory-group entry questions and part drawing approval messages for now', async () => {
    const j = await prisma.$executeRaw`UPDATE scheduled_jobs SET enabled = FALSE, updated_by_name = 'Puja 22-12-2026: stop for now' WHERE job_key = 'hourly-cut-question' AND enabled`;
    await prisma.editLog.create({ data: { tableName: 'scheduled_jobs', recordId: 0, fieldName: 'hourly-cut-question.enabled', oldValue: 'true', newValue: 'false – Puja 22-12-2026', userId: null, userName: 'system:once' } });
    const r = await prisma.$queryRaw<{ kind: string; n: number }[]>`SELECT kind, count(*)::int AS n FROM wa_outbox WHERE status IN ('QUEUED','QUEUED_URGENT','HELD_HOURS','SENT') AND kind ~* '(HOURLY|PART_DRAWING|FACTORY_APPROVAL)' GROUP BY kind`;
    await prisma.$executeRaw`UPDATE wa_outbox SET status = 'PAUSED', error = 'paused – Puja 22-12-2026' WHERE status IN ('QUEUED','QUEUED_URGENT','HELD_HOURS','SENT') AND kind ~* '(HOURLY|PART_DRAWING|FACTORY_APPROVAL)'`;
    return [`hourly-cut-question disabled: ${j}`, `paused: ${r.map((x) => `${x.kind} ${x.n}`).join(', ') || 'none open'}`];
  }, { refId: null });
  await once('once_20261221_ua13_rework_report', 'Puja 21-12: UA25Y-00013 booked twice – which is the rework order and on what basis', async () => {
    const o = await prisma.$queryRaw<{ id: number; po: string; t: string; par: number | null; cl: string | null; cs: string | null; cr: string | null; by: string | null; at: string; rem: string | null }[]>`
      SELECT id, po_number AS po, order_type AS t, parent_order_id AS par, left(client, 25) AS cl, cancel_status AS cs, created_by_name AS by, created_at::text AS at, left(coalesce(remarks, ''), 150) AS rem, NULL AS cr
      FROM orders WHERE po_number ILIKE '%UA25Y-00013%' OR po_number ILIKE '%UA25Y00013%' ORDER BY id`;
    const out = o.map((x) => `ORDER #${x.id} "${x.po}" type ${x.t} parent ${x.par ?? '-'} [${x.cl}] ${x.cs ?? 'live'} by ${x.by} ${x.at.slice(0, 16)} rem: ${x.rem}`);
    const ids = o.map((x) => x.id);
    if (ids.length) {
      const rw = await prisma.$queryRaw<{ id: number; oid: number; par: number; no: string; reason: string; kg: string | null; st: string; bk: string; bt: string | null; items: string; at: string; by: string | null }[]>`
        SELECT id, order_id AS oid, parent_order_id AS par, rework_no AS no, left(reason, 250) AS reason, total_wt_kg::text AS kg, status AS st, basis_kind AS bk, basis_thread_id AS bt, left(items::text, 250) AS items, created_at::text AS at, created_by_name AS by
        FROM rework_orders WHERE order_id = ANY(${ids}) OR parent_order_id = ANY(${ids})`.catch(() => []);
      for (const r of rw) out.push(`REWORK ${r.no} order #${r.oid} parent #${r.par} status ${r.st} basis ${r.bk} ${r.bt ?? ''} kg ${r.kg} by ${r.by} ${r.at.slice(0, 16)} reason: ${r.reason} items: ${r.items}`);
      const logs = await prisma.$queryRaw<{ rid: number; f: string; v: string | null; u: string | null; at: string }[]>`
        SELECT record_id AS rid, field_name AS f, left(new_value, 120) AS v, user_name AS u, created_at::text AS at FROM "edit-logs" WHERE table_name = 'orders' AND record_id = ANY(${ids}) ORDER BY id LIMIT 8`.catch(() => []);
      for (const l of logs) out.push(`LOG #${l.rid} ${l.f}: ${l.v} (${l.u} ${l.at.slice(0, 16)})`);
    }
    return out.length ? out : ['no order UA25Y-00013'];
  }, { refId: null });
  await once('once_20261221_cpl81_count', 'Puja 21-12 14:45: factory count of CPL0000081 leftovers in store (rows #389-397)', async () => {
    const cnt: Record<string, number> = { '33 V': 19, '3K2': 144, '3K7': 87, '3K3': 15, '3K4': 3, '654DM': 82, 'EYE ROD': 8 };
    const rows = await prisma.cutPieceStock.findMany({ where: { id: { gte: 389, lte: 397 } } });
    const out: string[] = [];
    for (const r of rows) {
      const k = Object.keys(cnt).find((x) => (r.markNo ?? '').toUpperCase().replace(/\s+/g, ' ') === x);
      if (k) {
        await prisma.cutPieceStock.update({ where: { id: r.id }, data: { pcs: cnt[k], physicalVerificationPending: false, location: 'Ceebuild store', note: `${r.note ?? ''} | Counted 21-12-2026 (Puja): ${cnt[k]} pcs galvanised`.slice(0, 1000) } });
        await prisma.editLog.create({ data: { tableName: 'cut_piece_stock', recordId: r.id, fieldName: 'pcs', oldValue: String(r.pcs), newValue: `${cnt[k]} – physical count 21-12-2026`, userId: null, userName: 'system:once (Puja 21-12)' } });
        out.push(`#${r.id} ${r.markNo}: ${r.pcs} -> ${cnt[k]}`);
      } else {
        await prisma.cutPieceStock.update({ where: { id: r.id }, data: { note: `${r.note ?? ''} | Not in the 21-12-2026 count – still to check`.slice(0, 1000) } });
        out.push(`#${r.id} ${r.markNo}: not in count (still pending)`);
      }
      if (k === '33 V') {
        const ex = await prisma.cutPieceStock.findFirst({ where: { markNo: '33 V', note: { contains: 'BLACK – dimension to verify' } } });
        if (!ex) {
          const b = await prisma.cutPieceStock.create({ data: { sectionKey: r.sectionKey, sectionLabel: r.sectionLabel, grade: r.grade, lengthMm: r.lengthMm, pcs: 6, markNo: '33 V', fromOrderId: r.fromOrderId, nablOpen: false, physicalVerificationPending: true, location: 'Ceebuild store', note: 'BLACK – dimension to verify (Puja 21-12-2026: 6 pcs black V cross arm, not sure the dimension matches 33 V) | KGN-CPL0000081 leftover', createdByName: 'system:once (Puja 21-12)' } });
          out.push(`#${b.id} 33 V black 6 pcs – dimension to verify`);
        }
      }
    }
    return out;
  }, { refId: null });
  await once('once_20261221_find_meghdoot', 'Puja 21-12: where is Meghdoot named (party / contacts / orders / docket / mail threads)', async () => {
    const out: string[] = [];
    const tabs = await prisma.$queryRaw<{ t: string; c: string }[]>`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND data_type IN ('text', 'character varying') AND table_name NOT LIKE 'bk_%' AND table_name NOT IN ('edit-logs', 'lg_row') AND table_name IN ('party_master', 'party_contacts', 'orders', 'dockets', 'enquiries', 'order_mail_threads', 'inspection_calls', 'vendors', 'client_query_followups', 'lg_order', 'tl_sales', 'order_lines', 'exec_settings', 'wa_outbox')`;
    for (const x of tabs) {
      const r = await prisma.$queryRawUnsafe<{ id: unknown; v: string }[]>(`SELECT ${x.t === 'exec_settings' ? 'key' : 'id'}::text AS id, left("${x.c}", 120) AS v FROM "${x.t}" WHERE "${x.c}" ~* 'megh' LIMIT 5`).catch(() => []);
      for (const y of r) out.push(`${x.t}.${x.c} #${y.id}: ${y.v}`);
    }
    return out.length ? out : ['Meghdoot not found'];
  }, { refId: null });
  await once('once_20261221_no_meghdoot', 'Puja 21-12: Meghdoot was a temporary intermediary – out of client follow-ups; report where else named', async () => {
    const out: string[] = [];
    const fs = await prisma.$queryRaw<{ id: number; title: string; group_name: string; mention_numbers: string | null; greeting: string | null; closing_note: string | null; items: string }[]>`
      SELECT id, title, group_name, mention_numbers, greeting, closing_note, items::text AS items FROM client_query_followups
      WHERE concat_ws(' ', title, group_name, mention_numbers, greeting, closing_note, items::text) ~* 'megh'`;
    const strip = (t: string | null) => t == null ? t : t.split(/\n/).map((ln) => ln.split(/([,;])/).filter((p) => !/megh/i.test(p)).join('').replace(/^[,;\s]+|[,;\s]+$/g, '')).filter((ln, k, a) => ln.trim() || a.length === 1).join('\n').replace(/@?\s*Meghdoot\w*\s*(ji|sir)?/gi, '').trim();
    for (const f of fs) {
      const items = JSON.parse(f.items) as Array<Record<string, unknown>>;
      const items2 = Array.isArray(items) ? items.map((it) => (typeof it.askedTo === 'string' && /megh/i.test(it.askedTo) ? { ...it, askedTo: strip(it.askedTo as string) || null } : it)) : items;
      await prisma.$executeRaw`UPDATE client_query_followups SET mention_numbers = ${strip(f.mention_numbers) || null}, greeting = ${strip(f.greeting) || null}, closing_note = ${strip(f.closing_note) || null}, items = ${JSON.stringify(items2)}::jsonb, updated_at = now() WHERE id = ${f.id}`;
      await prisma.editLog.create({ data: { tableName: 'client_query_followups', recordId: f.id, fieldName: 'meghdoot_removed', oldValue: JSON.stringify({ m: f.mention_numbers, g: f.greeting, c: f.closing_note }).slice(0, 1000), newValue: 'Meghdoot removed – temporary intermediary (Puja 21-12)', userId: null, userName: 'system:once' } });
      out.push(`FU #${f.id} ${f.title.slice(0, 40)} [${f.group_name}] cleaned`);
    }
    const os = await prisma.$queryRaw<{ id: number; po: string; hit: string }[]>`
      SELECT id, po_number AS po, left(regexp_replace(concat_ws(' | ', contact_person, contact_email, contact_phone, inspection_to, inspection_cc, inspection_addressee, remarks, end_client), '\s+', ' ', 'g'), 200) AS hit
      FROM orders WHERE concat_ws(' ', contact_person, contact_email, contact_phone, inspection_to, inspection_cc, inspection_addressee, remarks, end_client) ~* 'megh'`;
    for (const o of os) out.push(`ORDER ${o.po}: ${o.hit}`);
    return out.length ? out : ['Meghdoot not found in follow-ups / orders'];
  }, { refId: null });
  await once('once_20261221_client_followup_6h', 'Puja 21-12: client reminders at least 6 hours apart (clients getting irritated)', async () => {
    const r = await prisma.$queryRaw<{ id: number; title: string; h: number }[]>`SELECT id, title, interval_hours AS h FROM client_query_followups WHERE interval_hours < 6`;
    const n = await prisma.$executeRaw`UPDATE client_query_followups SET interval_hours = 6 WHERE interval_hours < 6`;
    await prisma.$executeRaw`ALTER TABLE client_query_followups ALTER COLUMN interval_hours SET DEFAULT 6`;
    for (const x of r) await prisma.editLog.create({ data: { tableName: 'client_query_followups', recordId: x.id, fieldName: 'interval_hours', oldValue: String(x.h), newValue: '6', userId: null, userName: 'system:once (Puja 21-12)' } });
    return [`${n} follow-ups set to 6 h: ${r.map((x) => `#${x.id} ${x.title.slice(0, 40)} (${x.h}h)`).join('; ').slice(0, 800)}`];
  }, { refId: null });
  await once('once_20261221_planning97_sasaram', 'Puja 21-12: planning 97 (GI complete, 4.155 MT ready) -> Sasaram order UA26Y-00011', async () => (await import('./arpanLegacyAnswers')).planning97ToSasaram('system:once'), { refId: null });
  await once('once_20261221_arpan_legacy_v2', 'Arpan 21-12 v2: undo BW26Y-00001 link to another PO; UMPESL PO nos.', async () => (await import('./arpanLegacyAnswers')).arpanLegacyV2('system:once'), { refId: null });
  await once('once_20261221_arpan_legacy_answers', 'Arpan 21-12: answers on legacy orders without app order – store, link where one app order', async () => (await import('./arpanLegacyAnswers')).applyArpanLegacyAnswers('system:once'), { refId: null });
  await once('once_20261221_daily_plan_pdf_now', 'Send today\'s daily plan PDF (portrait) to the WhatsApp groups now', async () => { const r = await (await import('@/modules/factory/server/stagePlanWa')).runDailyStagePlans(); return [JSON.stringify(r).slice(0, 900)]; }, { refId: null });
  // Puja 20-12-2026 ("app me update kr dia kro", no maintenance job): KESCo sample pieces cut on the old BOM → Type B marks;
  // LCC 4P-45 booking with no cutting entry taken off (only when exactly that is found).
  await once('once_20261220_kesco_sample_lcc_4p45', 'KESCo N926Y-00023: sample 1-FCH-2 (2000) / 1-FCH-3 (900) on card PC-261205-002 → 3-FCH-2 / 3-FCH-3 (Type B, no trim); LCC 42008150 4P-45 made = 6', async () => {
    const { runKescoSampleRemap2012 } = await import('./jobKescoSampleRemap2012');
    const r = await runKescoSampleRemap2012({ apply: true, user: { id: 0, name: BY_PUJA.name.replace('18-12-2026', '20-12-2026') }, files: {} });
    return [...r.Summary.map((x) => `${x.item}: ${x.value}`), ...r.Changes.map((x) => `${x.area} ${x.record}: ${x.from} → ${x.to} [${x.status}]`)];
  }, { refId: null });
  // Second run: the 900 mm 1-FCH-3 sample is on card PC-261205-006 (the first run looked on -002 only).
  await once('once_20261220_kesco_1fch3_card006', 'KESCo N926Y-00023: sample 1-FCH-3 (900 mm, card PC-261205-006) → 3-FCH-3 (Type B, no trim)', async () => {
    const { runKescoSampleRemap2012 } = await import('./jobKescoSampleRemap2012');
    const r = await runKescoSampleRemap2012({ apply: true, user: { id: 0, name: BY_PUJA.name.replace('18-12-2026', '20-12-2026') }, files: {} });
    return [...r.Summary.map((x) => `${x.item}: ${x.value}`), ...r.Changes.map((x) => `${x.area} ${x.record}: ${x.from} → ${x.to} [${x.status}]`)];
  }, { refId: null });

  // Puja 21-12-2026: Souren + Pandeyji mobiles (from her WhatsApp contacts) for the weekly cut pieces register tags.
  await once('once_20261221_cut_register_mobiles', 'Cut pieces register: Souren 9836465917 + Pandeyji 6394349347 tagged (WA_ROUTE_CUT_REGISTER)', async () => {
    const val = 'Souren:9836465917 | Pandeyji:6394349347';
    const old = await prisma.$queryRaw<{ value: string | null }[]>`SELECT value FROM exec_settings WHERE key = 'WA_ROUTE_CUT_REGISTER'`;
    await prisma.$executeRaw`INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES ('WA_ROUTE_CUT_REGISTER', ${val}, 'Cut pieces register (weekly, factory group): people tagged to validate – Name:mobile | Name:mobile', 'WhatsApp', FALSE) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    return [`WA_ROUTE_CUT_REGISTER: ${old[0]?.value ?? '(none)'} → ${val}`];
  }, { refId: null });

  // Puja 21-12-2026 ("mark no - top length x height ko mark no bna lo, easy ho jaega"): every Lanarsy bent clamp gets a
  // Part No. = mark-top x height (e.g. 925-104x85 vs 925-207x40 on HT-022A), shown in front of the mark on every shop /
  // inspection / dispatch screen, so clamps with the same client code but another shape are never mixed.
  await once('once_20261221_lanarsy_clamp_part_nos', 'Lanarsy clamps: Part No. = mark-top x height (96 BOM marks)', async () => {
    const map: Record<string, string> = {"EPC-PD-2023-HT-011/R19": "R19-159x142", "EPC-PD-2023-HT-011/R14": "R14-159x71", "EPC-PD-2023-HT-011/R15": "R15-166x67", "EPC-PD-2023-HT-011/R16": "R16-159x71", "EPC-PD-2023-HT-011/R07": "R07-159x71", "EPC-PD-2023-HT-013/R19": "R19-159x142", "EPC-PD-2023-HT-013/R14": "R14-159x71", "EPC-PD-2023-HT-013/R15": "R15-166x67", "EPC-PD-2023-HT-013/R07": "R07-159x71", "EPC-PD-2023-HT-010/R19": "R19-159x142", "EPC-PD-2023-HT-010/R14": "R14-159x71", "EPC-PD-2023-HT-010/R15": "R15-166x67", "EPC-PD-2023-HT-010/R07": "R07-159x71", "EPC-PD-2023-HT-014/R19": "R19-159x142", "EPC-PD-2023-HT-014/R17": "R17-166x135", "EPC-PD-2023-HT-014/R14": "R14-159x71", "EPC-PD-2023-HT-014/R15": "R15-166x67", "EPC-PD-2023-HT-014/R16": "R16-159x71", "EPC-PD-2023-HT-014/R07": "R07-159x71", "EPC-PD-2023-HT-007A/R18": "R18-182x135", "EPC-PD-2023-HT-007A/R14": "R14-159x71", "EPC-PD-2023-HT-007A/R15": "R15-166x67", "EPC-PD-2023-HT-007A/R06": "R06-159x142", "EPC-PD-2023-HT-008/R18": "R18-182x135", "EPC-PD-2023-HT-008/R14": "R14-159x71", "EPC-PD-2023-HT-007/R18": "R18-182x135", "EPC-PD-2023-HT-007/R14": "R14-159x71", "EPC-PD-2023-HT-007/R07": "R07-159x71", "EPC-PD-2023-HT-007/R06": "R06-159x142", "EPC-PD-2023-HT-009/R14": "R14-159x71", "EPC-PD-2023-HT-009/R19": "R19-159x142", "EPC-PD-2023-HT-009/R15": "R15-166x67", "EPC-PD-2023-HT-015/R18": "R18-182x135", "EPC-PD-2023-HT-015/R14": "R14-159x71", "EPC-PD-2023-HT-015/R17": "R17-166x135", "EPC-PD-2023-HT-015/R15": "R15-166x67", "EPC-PD-2023-HT-015/R07": "R07-159x71", "PIL-RDSS-11KV-LINE 9/8 MTR PSC-001/839": "839-165x70", "PIL-RDSS-11KV-LINE 9/8 MTR PSC-001/938": "938-206x80", "PIL-RDSS-11KV-LINE 9/8 MTR PSC-001/830": "830-94x64", "PIL-RDSS-11KV-LINE 9/8 MTR PSC-001/925": "925-104x85", "PIL-RDSS-11KV-LINE 9/8 MTR PSC-001/926": "926-207x40", "EPC-PD-2023-HT-029/914": "914-105x222", "EPC-PD-2023-HT-029/915": "915-105x260", "EPC-PD-2023-HT-029/916": "916-248x80", "EPC-PD-2023-HT-029/917": "917-284x30", "EPC-PD-2023-HT-029/924": "924-196x40", "EPC-PD-2023-HT-029/923": "923-196x40", "EPC-PD-2023-HT-029/925": "925-104x85", "EPC-PD-2023-HT-029/912": "912-260x40", "EPC-PD-2023-HT-029/913": "913-278x40", "EPC-PD-2023-HT-028/914": "914-105x222", "EPC-PD-2023-HT-028/915": "915-105x260", "EPC-PD-2023-HT-028/916": "916-248x80", "EPC-PD-2023-HT-028/924": "924-196x40", "EPC-PD-2023-HT-028/923": "923-196x40", "EPC-PD-2023-HT-028/925": "925-104x85", "EPC-PD-2023-HT-028/912": "912-260x40", "EPC-PD-2023-HT-028/913": "913-278x40", "EPC-PD-2023-HT-027/914": "914-105x222", "EPC-PD-2023-HT-027/915": "915-105x260", "EPC-PD-2023-HT-027/923": "923-196x40", "EPC-PD-2023-HT-027/912": "912-260x40", "EPC-PD-2023-HT-027/913": "913-278x40", "EPC-PD-2023-HT-026/914": "914-105x222", "EPC-PD-2023-HT-026/915": "915-105x260", "EPC-PD-2023-HT-026/923": "923-196x40", "EPC-PD-2023-HT-026/925": "925-104x85", "EPC-PD-2023-HT-026/912": "912-260x40", "EPC-PD-2023-HT-026/913": "913-278x40", "EPC-PD-2023-HT-025/914": "914-105x222", "EPC-PD-2023-HT-025/915": "915-105x260", "EPC-PD-2023-HT-025/923": "923-196x40", "EPC-PD-2023-HT-025/912": "912-260x40", "EPC-PD-2023-HT-025/913": "913-278x40", "EPC-PD-2023-HT-024/918A": "918A-105x182", "EPC-PD-2023-HT-024/926": "926-207x40", "EPC-PD-2023-HT-024/911": "911-105x200", "EPC-PD-2023-HT-024/912": "912-260x40", "EPC-PD-2023-HT-024/913": "913-278x40", "EPC-PD-2023-HT-023/919": "919-202x80", "EPC-PD-2023-HT-022C/918": "918-104x40", "EPC-PD-2023-HT-022C/920": "920-224x72", "EPC-PD-2023-HT-022C/BC-022C-B": "BC-022C-B-210x72", "EPC-PD-2023-HT-022C/911": "911-104x252", "EPC-PD-2023-HT-022C/912": "912-260x40", "EPC-PD-2023-HT-022C/913": "913-278x40", "EPC-PD-2023-HT-022A/922": "922-206x80", "EPC-PD-2023-HT-022A/925": "925-207x40", "EPC-PD-2023-HT-022A/911": "911-104x252", "EPC-PD-2023-HT-022A/912": "912-260x40", "EPC-PD-2023-HT-022A/913": "913-278x40", "EPC-PD-2023-HT-022/922": "922-206x80", "EPC-PD-2023-HT-022/911": "911-104x252", "EPC-PD-2023-HT-022/912": "912-260x40", "EPC-PD-2023-HT-022/913": "913-278x40"};
    const rows = await prisma.bomPiece.findMany({ where: { orderId: 2, markNo: { in: Object.keys(map) } }, select: { id: true, markNo: true, partNo: true } });
    const out: string[] = [];
    for (const r of rows) {
      const want = map[r.markNo ?? ''];
      if (!want || r.partNo === want) continue;
      await prisma.bomPiece.update({ where: { id: r.id }, data: { partNo: want } });
      await prisma.editLog.create({ data: { tableName: 'bom_pieces', recordId: r.id, fieldName: 'part_no', oldValue: r.partNo ?? '', newValue: want, userId: null, userName: BY_PUJA.name } });
      out.push(`${r.markNo}: ${r.partNo ?? '–'} → ${want}`);
    }
    const missing = Object.keys(map).filter((k) => !rows.some((r) => r.markNo === k));
    return [...out, ...(missing.length ? [`not in BOM: ${missing.join(', ')}`] : []), `${out.length} BOM lines updated`];
  }, { by: BY_PUJA, refId: 2 });

  // Puja 21-12-2026: store rows without a location – list to the factory group (Souren + Pandeyji) to fill.
  await once('once_20261221_store_location_list', 'Store stock without location: xlsx to the factory group, Souren + Pandeyji tagged', async () => {
    const r = await import('@/modules/factory/server/cutRegister').then((m) => m.queueStoreLocationList());
    return [JSON.stringify(r)];
  }, { refId: null });

  // Puja 22-12-2026: Abhijit's physical count of Sasaram planning CPL0000105 matched with the app and added.
  await once('once_20261222_sasaram_105_count', 'Sasaram CPL0000105: Abhijit count – 8ACL marks verified, 8DCL-1 3500 pcs added', async () => {
    const { runSasaram105Count } = await import('./sasaram105Count');
    return runSasaram105Count({ id: BY_PUJA.id ?? 0, name: `${BY_PUJA.name} 22-12-2026`, username: 'maintenance', role: 'Admin' } as never);
  }, { refId: null });

  // Puja 21-12-2026: material / location / received-from column on cards – filled on the cards still open.
  await once('once_20261221_card_material_backfill', 'Production cards: material / location / received from filled on open cards', async () => {
    const { cardMaterial } = await import('@/modules/production/server/dailyPlan');
    const cards = await prisma.planCard.findMany({ where: { status: { not: 'CLOSED' }, materialSource: null }, select: { id: true, cardNo: true, sectionKey: true, barLengthMm: true, planLine: { select: { source: true } } } });
    const out: string[] = [];
    for (const c of cards) {
      const m = await cardMaterial(prisma, c.sectionKey, c.barLengthMm, c.planLine.source);
      await prisma.planCard.update({ where: { id: c.id }, data: { materialSource: m.material, materialLocation: m.location, materialFrom: m.receivedFrom } });
      out.push(`${c.cardNo}: ${m.material} | ${m.location} | ${m.receivedFrom}`.slice(0, 200));
    }
    return out.length ? out : ['no open card'];
  }, { refId: null });
  // Puja 21-12-2026 ("ind m hold ni h check krlo taki purchase ho jae" / "code se kro"): KESCo N926Y-00023 (order 26)
  // hold of 28-11-2026 (drawing re-approval / MC) released so IND-26-2 goes to purchase; the indent job continues.
  // Puja 21-12-2026 (chat, LCC Chheligada): R3 – BOM + drawings to her decisions (A–B 5,303, column 6,400, 8P splices, templates).
  await once('once_20261221_lcc_r3', 'LCC PO 42008150 (CEE-000523): R3 – BOM updated (4P-5 6,369, 4P-21 ×3, 8P splices, templates) and R3 drawings filed', async () => (await import('./jobLccR3')).runLccR3({ id: 0, username: 'system', name: 'Puja Agarwal decision 21-12-2026 (entered by system)', role: 'Admin' } as AuthUser), { refId: null });
  await once('once_20261221_lcc_r3_sheets', 'LCC PO 42008150: R3 drawing set + 8P splice end detail filed on the order', async () => (await import('./jobLccR3')).fileLccR3Sheets({ id: 0, username: 'system', name: 'Puja Agarwal decision 21-12-2026 (entered by system)', role: 'Admin' } as AuthUser), { refId: null });
  await once('once_20261221_lcc_r3_desc', 'LCC PO 42008150: 4P-5 description corrected to the R3 length', async () => (await import('./jobLccR3')).fixLccR3Desc({ id: 0, username: 'system', name: 'Puja Agarwal decision 21-12-2026 (entered by system)', role: 'Admin' } as AuthUser), { refId: null });
  // Puja 22-12-2026: LCC approved drawing copy missing on the marks + splice bolts under a free BO no.
  await once('once_20261222_lcc_approved_bolts', 'LCC PO 42008150: approved drawing CV-23-2/7-2026 confirmed on all marks; 8P splice bolts added', async () => (await import('./jobLccR3')).lccApprovedAndBolts({ id: 0, username: 'system', name: 'Puja Agarwal decision 22-12-2026 (entered by system)', role: 'Admin' } as AuthUser), { refId: null });
  await once('once_20261222_lcc_approved_pass2', 'LCC PO 42008150: approved drawing CV-23-2/7-2026 confirmed (2nd pass); non-drawing documents taken out of to-confirm', async () => (await import('./jobLccR3')).lccApprovedPass2({ id: 0, username: 'system', name: 'Puja Agarwal decision 22-12-2026 (entered by system)', role: 'Admin' } as AuthUser), { refId: null });
  // Puja 23-12-2026: LCC R3 production release (validated marks only, paint instruction for the templates).
  await once('once_20261223_lcc_r3_release', 'LCC PO 42008150: R3 production drawings of 23-12-2026 filed (released marks); 21-12 splice sheets withdrawn', async () => (await import('./jobLccR3Release')).fileLccR3Release({ id: 0, username: 'system', name: 'Puja Agarwal decision 23-12-2026 (entered by system)', role: 'Admin' } as AuthUser), { refId: 5 });
  // Puja 23-12-2026: app number (AI Team) sends only in the set slot; lab marking is with Abhijit (was Satya / Pandeyji).
  await once('once_20261223_wa_slot_lab_owner', 'App WhatsApp only Mon–Sat 9 am – 7 pm; lab instruments to be marked by Abhijit', async () => {
    const by = { id: 0, username: 'system', name: 'Puja Agarwal instruction 23-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
    const out: string[] = [];
    const cur = await prisma.execSetting.findUnique({ where: { key: 'WA_STAFF_HOURS_ONLY' } });
    if (cur && cur.value !== 'true') {
      await prisma.execSetting.update({ where: { key: 'WA_STAFF_HOURS_ONLY' }, data: { value: 'true', updatedByName: by.name, updatedAt: new Date() } });
      await prisma.editLog.create({ data: { tableName: 'exec_settings', recordId: 0, fieldName: 'WA_STAFF_HOURS_ONLY', oldValue: cur.value, newValue: 'true', ...auditUser(by) } });
      out.push(`WA_STAFF_HOURS_ONLY ${cur.value} -> true`);
    } else out.push(`WA_STAFF_HOURS_ONLY ${cur ? 'already true' : 'default true'}`);
    const note = 'Puja 23-12-2026: Abhijit dekh kar available / not available mark karein.';
    const n = await prisma.$executeRaw(Prisma.sql`UPDATE lab_instrument_needs SET remarks = left(concat_ws(' | ', ${note}::text, remarks), 500), updated_by_name = ${by.name}, updated_at = now()
      WHERE active AND (availability <> 'AVAILABLE' OR spec_approval = 'PENDING') AND coalesce(remarks, '') NOT LIKE ${`${note}%`}`);
    await prisma.editLog.create({ data: { tableName: 'lab_instrument_needs', recordId: 0, fieldName: 'remarks', oldValue: null, newValue: `${n} open row(s): ${note}`, ...auditUser(by) } });
    const rows = await prisma.$queryRaw<{ label: string; availability: string; spec_approval: string | null }[]>(Prisma.sql`SELECT label, availability, spec_approval FROM lab_instrument_needs WHERE active ORDER BY sort_order`);
    out.push(`lab rows noted for Abhijit: ${n}`, ...rows.map((r) => `${r.label}: ${r.availability}${r.spec_approval ? ` / spec ${r.spec_approval}` : ''}`));
    const people = await prisma.user.findMany({ where: { OR: [{ name: { contains: 'abhijit', mode: 'insensitive' } }, { username: { contains: 'abhijit', mode: 'insensitive' } }] }, select: { name: true, role: true, isActive: true } });
    out.push(`Abhijit login: ${people.map((x) => `${x.name} (${x.role}${x.isActive ? '' : ', inactive'})`).join(', ') || 'none found'}`);
    return out;
  }, { by: { id: 0, username: 'system', name: 'Puja Agarwal instruction 23-12-2026 (entered by system)', role: 'Admin' } as AuthUser, refId: null });
  // Puja 23-12-2026: Abhijit Roy (Supervisor) – WhatsApp no. for the stock-check route.
  await once('once_20261223_abhijit_no', 'Stock-check WhatsApp route: Abhijit Roy (Supervisor) number added', async () => {
    const by = { id: 0, username: 'system', name: 'Puja Agarwal instruction 23-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
    const cur = await prisma.execSetting.findUnique({ where: { key: 'WA_ROUTE_STOCK_CHECK' } });
    if (!cur) return ['no saved setting – the default already carries the number'];
    const next = cur.value.replace(/Abhijit(?: Roy)?\s*:\s*\d*/i, 'Abhijit:6291116483');
    if (next === cur.value) return [/6291116483/.test(cur.value) ? 'already set' : 'Abhijit is not in the saved route – not changed'];
    await prisma.execSetting.update({ where: { key: 'WA_ROUTE_STOCK_CHECK' }, data: { value: next, updatedByName: by.name, updatedAt: new Date() } });
    await prisma.editLog.create({ data: { tableName: 'exec_settings', recordId: 0, fieldName: 'WA_ROUTE_STOCK_CHECK', oldValue: cur.value, newValue: next, ...auditUser(by) } });
    return ['Abhijit number set'];
  }, { refId: null });
  // Puja 23-12-2026: 20 NB pipe (medium) = 1.56 kg/m (1.58 since 11-12-2026). Draft BOM lines re-weighed, ✓ Correct ones listed.
  await once('once_20261223_pipe20nb_156', '20 NB pipe standard 1.56 kg/m', async () => {
    const by = { id: 0, username: 'system', name: 'Puja Agarwal decision 23-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
    const row = await prisma.sectionMaster.findUnique({ where: { sectionKey: 'PIPE20NB' }, select: { id: true, kgPerM: true, kgLocked: true } });
    if (!row) return ['PIPE20NB is not in the section master'];
    if (Math.abs(Number(row.kgPerM) - 1.56) < 1e-6) return ['already 1.56'];
    if (!row.kgLocked) return [`PIPE20NB is ${row.kgPerM} and not locked – not changed`];
    const { changeLockedSectionKg } = await import('@/modules/sections/server');
    const r = await changeLockedSectionKg(row.id, { kgPerM: 1.56, reason: 'Puja confirmed 1.56 on 23-12-2026', standardRef: 'IS 1239 Pt 1 medium 20 NB (2.6 mm wall)' }, by);
    return [`PIPE20NB ${row.kgPerM} -> 1.56`, JSON.stringify(r).slice(0, 3000)];
  }, { refId: null });
  // Puja 23-12-2026 evening: plates re-checked, tolerance rule, Tanmay instead of Satya, no reminder to LCC.
  await once('once_20261223_lcc_r3_rev2', 'LCC PO 42008150: R3 production drawings rev 2 filed (gussets 4P-2, 4P-37, 8P-2, 8P-3 added; tolerances only from the approved drawing / QAP)', async () => (await import('./jobLccR3Release')).fileLccR3Rev2({ id: 0, username: 'system', name: 'Puja Agarwal decision 23-12-2026 (entered by system)', role: 'Admin' } as AuthUser), { refId: 5 });
  await once('once_20261223_lcc_owner_reminders', 'LCC PO 42008150: factory tasks from Satya to Tanmay; LCC reminders held', async () => (await import('./jobLccR3Release')).lccOwnerAndReminders({ id: 0, username: 'system', name: 'Puja Agarwal decision 23-12-2026 (entered by system)', role: 'Admin' } as AuthUser), { refId: 5 });
  // Puja 23-12-2026 ("yes"): old galvanising OUT packing lists lose the BOM weights (rule of 22-12: mark no., qty, kanta weight only).
  await once('once_20261223_galv_pack_no_bom_wt', 'Old galvanising OUT packing lists: BOM weights removed (mark no., qty and kanta weight stay)', async () => {
    const by = { id: 0, username: 'system', name: 'Puja Agarwal instruction 23-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
    const lists = await prisma.packingList.findMany({ where: { sourceType: 'GALV_OUT' }, select: { id: true, listNo: true, lines: { select: { id: true, markNo: true, pieces: true, unitWtKg: true, blackKg: true, galvKg: true } } } });
    const out: string[] = [];
    for (const l of lists) {
      const w = l.lines.filter((x) => x.unitWtKg !== null || x.blackKg !== null || x.galvKg !== null);
      if (!w.length) continue;
      await prisma.$transaction([
        prisma.packingListLine.updateMany({ where: { id: { in: w.map((x) => x.id) } }, data: { unitWtKg: null, blackKg: null, galvKg: null } }),
        prisma.editLog.create({ data: { tableName: 'packing_lists', recordId: l.id, fieldName: 'line weights', oldValue: JSON.stringify(w.map((x) => [x.id, x.markNo, x.pieces, Number(x.unitWtKg), Number(x.blackKg), Number(x.galvKg)])), newValue: 'removed – galvanising OUT list shows mark no., qty and kanta weight only', ...auditUser(by) } }),
      ]);
      out.push(`${l.listNo}: ${w.length} line(s)`);
    }
    return [`${lists.length} galvanising OUT list(s) checked`, ...(out.length ? out : ['no BOM weight found on any'])];
  }, { refId: null });
  // Puja 23-12-2026 ("fix kro"): assembly drawings missing on many orders. Every open order with a BOM gets its AD-00 index and
  // a sheet per assembly (views only where the client's sheet is tagged, else the parts list – rule 217); after this the daily
  // run keeps them up to date.
  await once('once_20261223_assembly_annex_all', 'Assembly drawings: missing sheets made for every open order with a BOM', async () => {
    const by = { id: 0, username: 'system', name: 'Puja Agarwal instruction 23-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
    const { openOrders } = await import('@/modules/orderExec/server/common');
    const { syncAssemblyAnnex } = await import('@/modules/assembly/server/annex');
    const out: string[] = [];
    for (const o of await openOrders()) {
      if (!(await prisma.bomPiece.findFirst({ where: { orderId: o.id }, select: { id: true } }))) {
        out.push(`${o.po}: no BOM`);
        continue;
      }
      try {
        const r = await syncAssemblyAnnex(o.id, by, { apply: true, task: false });
        out.push(`${o.po}: ${r.made.length ? `made ${r.made.map((x) => `${x.drawingNo} ${x.revision}`).join(', ')}` : 'nothing missing'}`);
      } catch (e) {
        out.push(`${o.po}: not made – ${(e as Error).message.slice(0, 200)}`);
      }
    }
    return out;
  }, { refId: null });
  // 23-12-2026: the first run of the two AI readers took our own drawings off the "to confirm" list although the client's
  // approval may be on them ("CEEBUILD APPROVED DRAWING.pdf"). Put back; the corrected rule reads them again.
  await once('once_20261223_ai_own_drawings_back', 'Own drawings taken off the approved-drawing list by AI on 23-12-2026 put back', async () => {
    const rows = await prisma.$queryRaw<{ ref_id: number; summary: string | null }[]>(Prisma.sql`SELECT DISTINCT ON (ref_id) ref_id, summary FROM ai_double_checks WHERE kind = 'DRAWING_FILE' AND outcome->>'action' = 'NOT_DRAWING' AND summary LIKE '%our own%' ORDER BY ref_id, id DESC`);
    const out: string[] = [];
    for (const r of rows) {
      const f = await prisma.drawingFile.findUnique({ where: { id: r.ref_id }, select: { kind: true, fileName: true } });
      const was = await prisma.editLog.findFirst({ where: { tableName: 'drawing_files', recordId: r.ref_id, fieldName: 'kind', newValue: { startsWith: 'DOCUMENT' } }, orderBy: { id: 'desc' }, select: { oldValue: true } });
      if (!f || f.kind !== 'DOCUMENT' || !was?.oldValue) continue;
      await prisma.drawingFile.update({ where: { id: r.ref_id }, data: { kind: was.oldValue } });
      await prisma.editLog.create({ data: { tableName: 'drawing_files', recordId: r.ref_id, fieldName: 'kind', oldValue: 'DOCUMENT', newValue: `${was.oldValue} – put back, client approval to be checked`, userName: 'system (AI rule corrected 23-12-2026)' } });
      out.push(`#${r.ref_id} ${f.fileName} -> ${was.oldValue}`);
    }
    return out.length ? out : ['none to put back'];
  }, { refId: null });
  // 23-12-2026: item names the two AI readers replaced on their first run (CEE-000550) put back; the BOM check runs again.
  await once('once_20261223_item_name_back', 'Item names replaced by the AI readers on 23-12-2026 put back', async () => {
    const logs = await prisma.editLog.findMany({ where: { tableName: 'item-table', fieldName: 'our_item_name', userName: 'Auto – double check (two AI readers)', oldValue: { not: null } }, orderBy: { id: 'asc' } });
    const out: string[] = [];
    for (const l of logs) {
      const it = await prisma.itemTable.findUnique({ where: { id: l.recordId }, select: { id: true, ourItemName: true, docketNoQtnNo: true } });
      if (!it || !l.oldValue || !String(l.newValue ?? '').startsWith(`${it.ourItemName} – `)) continue;
      await prisma.itemTable.update({ where: { id: it.id }, data: { ourItemName: l.oldValue } });
      await prisma.editLog.create({ data: { tableName: 'item-table', recordId: it.id, fieldName: 'our_item_name', oldValue: it.ourItemName, newValue: `${l.oldValue} – put back`, userName: 'system (AI rule corrected 23-12-2026)' } });
      const { requestBomCheck } = await import('@/modules/bomCheck/server/trigger');
      requestBomCheck({ itemId: it.id }, 'ITEM_CHANGED', 'item name put back (23-12-2026)', { name: 'system' });
      out.push(`${it.docketNoQtnNo ?? ''} item #${it.id}: ${it.ourItemName} -> ${l.oldValue}`);
    }
    return out.length ? out : ['none to put back'];
  }, { refId: null });
  // Puja 24-12-2026: "aks ko reminders continue ja rhe h … unse drawings a chuki h, bhejne se phle to khud verify kroge, same for lcc".
  await once('once_20261224_drawing_reminders_stop', 'Drawing reminders stopped where the client has already sent / confirmed (AKS, KESCo, Nagaon B)', async () => {
    const { holdFollowup } = await import('@/modules/drawingmap/server/drawingFollowups');
    const admin = { id: 0, username: 'system', name: 'Puja Agarwal instruction 24-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
    const rows = await prisma.$queryRaw<{ id: number; po: string; kind: string }[]>`SELECT f.id, o.po_number AS po, f.kind FROM drawing_followups f JOIN orders o ON o.id = f.order_id WHERE f.status NOT IN ('CLOSED', 'HELD')`;
    const why: Record<string, string> = {
      'AKS/RNC/UPCL/Uttarakhand/PO/14(A)|TO_CONFIRM': 'AKS confirmed by mail on 17-12-2026 (Chandan Kumar Singh) that the approved drawing and GTP shared are acceptable – drawing to be read by us, no reminder',
      'N926Y-00023|TO_CONFIRM': 'The approved drawing is with us (Revised Approved drawing ms fencing, 04-12-2026) – to be read by us, no reminder',
      'O226Y-00088|NOT_AVAILABLE': 'Bivas Mondal sent the approval letter by mail on 24-12-2026, 10:32 am – to be put on the order, no reminder',
    };
    const out: string[] = [];
    for (const r of rows) {
      const w = why[`${r.po}|${r.kind}`];
      if (w) out.push(`${r.po} #${r.id}: ${await holdFollowup(r.id, w, admin).catch((e: unknown) => msg(e))}`);
    }
    return out.length ? out : ['none open'];
  }, { refId: null });
  // Puja 24-12-2026: UA26Y-00011 – the three GA drawings came with the PO mail of 09-09-2026; approved by SBPDCL letter 1013 dt 21-09-2026.
  await once('once_20261224_ua26y11_drawings', 'UA26Y-00011: 13 marks linked to the three approved GA drawings (SBPDCL letter 1013 dt 21-09-2026)', async () => {
    const { ensureLibraryRow, libraryHeaderFor, linkMarks } = await import('@/modules/drawingmap/server/approvedLink');
    const who = { userId: null, userName: 'Puja Agarwal instruction 24-12-2026 (entered by system)' };
    const o = await prisma.order.findFirst({ where: { poNumber: 'UA26Y-00011', cancelStatus: null }, select: { id: true } });
    if (!o) return ['order UA26Y-00011 not found'];
    const head = await libraryHeaderFor(o.id);
    const D = 'SASARAM/RDSS/SBPDCL/LPIPL/';
    const sets = [
      { no: `${D}HT-STP/01`, rev: '01', marks: ['DP-4', 'DP-6', 'SC-8', 'CL-1C', 'STP-SC-2', 'STP-CL-2', 'JSC-1', 'JCL-1'] },
      { no: `${D}LT-STP/03`, rev: '00', marks: ['STP-8DCL-1', 'STP-8ACL-1'] },
      { no: `${D}LT-PSC/06`, rev: '00', marks: ['8DCL-1', '8ACL-1', '8ACL-2'] },
    ];
    const out: string[] = [];
    for (const x of sets) {
      const file = await prisma.drawingFile.findFirst({ where: { orderId: o.id, kind: 'APPROVED', drawingNo: x.no, status: 'CURRENT' }, orderBy: { id: 'desc' }, select: { id: true } });
      if (!file) {
        out.push(`${x.no}: file not on the order – not linked`);
        continue;
      }
      out.push(
        await prisma.$transaction(async (tx) => {
          const lib = await ensureLibraryRow(tx, { drawingNo: x.no, revision: x.rev, utility: head.utility, state: head.state, itemType: head.itemType, letterNo: 'SBPDCL 1013', letterDate: new Date('2026-09-21T00:00:00Z'), remarks: 'SBPDCL (CE Project-II) letter 1013 dt 21-09-2026; drawing from the PO mail of 09-09-2026 (Sourav Datta)' }, who);
          await tx.drawingFile.update({ where: { id: file.id }, data: { approvedDrawingId: lib.id } });
          const m = await linkMarks(tx, o.id, x.marks, x.no, 'UPLOAD', who);
          return `${x.no} rev ${x.rev}: library ${lib.note}; linked ${m.linked.join(', ') || 'none'}${m.kept.length ? `; kept ${m.kept.join(', ')}` : ''}`;
        }),
      );
    }
    return out;
  }, { refId: null });
  // Puja 25-12-2026 ("ye whatsapp kyun ja rha h"): Arpan was asked for drawings that are on record.
  await once('once_20261225_drawing_gaps', 'Approved drawings already received: BD26Y-00023 sheet put on the order, AKS approval letter no. filled; gaps after', async () => {
    const who = 'Puja Agarwal instruction 25-12-2026 (entered by system)';
    const out: string[] = [];
    const NO = 'RDSS/ASSAM/20';
    const bd = await prisma.order.findFirst({ where: { poNumber: 'BD26Y-00023', cancelStatus: null }, select: { id: true } });
    const have = bd ? await prisma.drawingFile.findFirst({ where: { orderId: bd.id, kind: 'APPROVED', status: 'CURRENT', drawingNo: NO }, select: { id: true } }) : null;
    const bb = await prisma.order.findMany({ where: { poNumber: 'BB26Y-00017' }, select: { id: true } });
    const src = await prisma.drawingFile.findFirst({ where: { kind: 'APPROVED', status: 'CURRENT', drawingNo: NO, orderId: { in: bb.map((o) => o.id) } }, orderBy: { id: 'desc' } });
    if (!bd || have || !src) out.push(`BD26Y-00023: ${!bd ? 'order not found' : have ? `sheet already on the order (#${have.id})` : `no ${NO} sheet on BB26Y-00017`}`);
    else {
      const { id: _id, createdAt: _c, ...rest } = src;
      void _id; void _c;
      const f = await prisma.drawingFile.create({ data: { ...rest, meta: (rest.meta ?? undefined) as Prisma.InputJsonValue | undefined, orderId: bd.id, orderDocumentId: null, marks: null } });
      await prisma.editLog.create({ data: { tableName: 'drawing_files', recordId: f.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${NO} rev ${f.revision}: same sheet as on BB26Y-00017 (#${src.id}); came with the PO mail of 05-10-2026 (Bivas Mondal)`, userId: null, userName: who } });
      out.push(`BD26Y-00023: ${NO} sheet on the order (#${f.id} from #${src.id})`);
    }
    for (const d of await prisma.approvedDrawing.findMany({ where: { drawingNo: { startsWith: '68/UPCL/CCP-II/8/2025-2026' }, status: 'APPROVED' }, select: { id: true, drawingNo: true, approvalLetterNo: true, approvalDate: true } })) {
      if (d.approvalLetterNo || d.approvalDate) { out.push(`AKS #${d.id}: letter already there`); continue; }
      await prisma.approvedDrawing.update({ where: { id: d.id }, data: { approvalLetterNo: d.drawingNo.replace(/\s*dt .*$/, ''), approvalDate: new Date('2026-04-22T00:00:00Z') } });
      await prisma.editLog.create({ data: { tableName: 'approved_drawings', recordId: d.id, fieldName: 'approval_letter', oldValue: null, newValue: `${d.drawingNo} (the row's no. is the UPCL approval letter)`, userId: null, userName: who } });
      out.push(`AKS #${d.id}: UPCL letter no. / date filled`);
    }
    const { drawingGaps } = await import('@/modules/factory/server/drawingFollowup');
    out.push(`still without a drawing: ${(await drawingGaps()).map((g) => `${g.po}: ${g.marks.join(', ')}`).join(' | ') || 'none'}`);
    return out;
  }, { refId: null });
  await once('once_20261225_ai_hourly_limit_off', 'Puja 25-12-2026 "limit hata do": no alert on the number of AI calls in an hour', async () => {
    const r = await prisma.aiGuardSetting.findUnique({ where: { key: 'ai_burst_max_per_hour' } });
    if (r) await prisma.aiGuardSetting.update({ where: { key: r.key }, data: { value: '0' } });
    await prisma.editLog.create({ data: { tableName: 'ai_guard_settings', recordId: 0, fieldName: 'ai_burst_max_per_hour', oldValue: r?.value ?? null, newValue: '0 (no limit)', ...auditUser(BY_PUJA) } });
    return [`AI calls per hour: ${r?.value ?? 'default'} -> no limit`];
  }, { by: BY_PUJA, refId: null });
  // 25-12-2026: offers since 07-12 whose bolts / bought-out were added on top of a rate that already had them (report only).
  await once('once_20261225_offer_double_boughtout', 'Offers printed with bolts / bought-out counted twice (CEE-000550) – list only', async () => {
    const { loadOfferData } = await import('@/modules/offer/server/data');
    const rows = await prisma.offerSend.findMany({ where: { createdAt: { gte: new Date('2026-12-07T12:00:00Z') }, status: { in: ['SENT', 'WOULD_SEND'] } }, orderBy: { id: 'asc' }, select: { id: true, docketId: true, docketNo: true, status: true, offerValue: true, sentAt: true, createdAt: true, toEmails: true } });
    const out: string[] = [];
    let checked = 0;
    const cache = new Map<number, { now: number; costed: Date | null; extra: number }>();
    for (const r of rows) {
      let v = cache.get(r.docketId);
      if (!v) {
        const d = await loadOfferData(r.docketId);
        const cs = await prisma.itemCosting.findMany({ where: { docketId: r.docketId, applied: true }, select: { nbSellTotal: true, boSellTotal: true, appliedAt: true } });
        v = { now: Math.round((d?.items ?? []).reduce((t, i) => t + (i.offer?.value ?? 0), 0)), extra: Math.round(cs.reduce((t, c) => t + Number(c.nbSellTotal) + Number(c.boSellTotal), 0)), costed: cs.map((c) => c.appliedAt).filter((x): x is Date => !!x).sort((x, y) => y.getTime() - x.getTime())[0] ?? null };
        cache.set(r.docketId, v);
      }
      checked++;
      const was = Math.round(Number(r.offerValue ?? 0));
      if (v.extra > 0 && was - v.now > 1) out.push(`${r.docketNo ?? r.docketId} #${r.id} ${r.status} ${r.createdAt.toISOString().slice(0, 10)}: Rs ${was} -> now Rs ${v.now} (bolts / bought-out Rs ${v.extra})${v.costed && v.costed > r.createdAt ? ' – re-costed since' : ''}`);
    }
    return [`${checked} offers checked`, ...(out.length ? out : ['none counted twice'])];
  }, { refId: null });
  // Puja 25-12-2026: messages that came in since 22-12 read back from the WhatsApp server; stock origin with the indents.
  await once('once_20261225_wa_catchup', 'WhatsApp record: messages missed since 22-12-2026 read back', async () => {
    const m = await import('@/modules/stores/server/waLog');
    const r = await m.catchUpMessages(40);
    const last = await prisma.$queryRaw<{ n: number; at: string | null }[]>`SELECT count(*)::int AS n, to_char(max(sent_at) AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY HH24:MI') AS at FROM wa_messages WHERE NOT from_me AND sent_at > '2026-12-22 15:30+05:30'`;
    const hook = await m.connectWebhook('').catch((e: Error) => `webhook: ${e.message}`);
    return [`${r.stored} messages added from ${r.pages} page(s), ${r.replies} item(s) closed by a reply`, `incoming since 22-12 15:30: ${last[0]?.n ?? 0}, latest ${last[0]?.at ?? '–'}`, hook];
  }, { refId: null });
  await once('once_20261225_stock_origin_indent', 'Stock origin: lines not traced looked up in the indents too', async () => {
    const m = await import('@/modules/stores/server/stockOrigin');
    const before = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM stock_origin WHERE basis = 'NOT_TRACED'`;
    const rows = await m.computeStockOrigins();
    await m.saveStockOrigins(rows, 'once 25-12-2026 (indents)');
    const act = rows.filter((r) => r.active && r.pcs > 0);
    const left = act.filter((r) => r.basis === 'NOT_TRACED');
    const by = new Map<string, number>();
    for (const r of left) by.set(r.section, (by.get(r.section) ?? 0) + 1);
    return [`not traced before ${before[0]?.n ?? '?'} (all rows), now ${left.length} active of ${act.length}`, `found by indent: ${act.filter((r) => /^(From indent|Assumed – last indent)/.test(r.how)).length}`, `left: ${[...by].sort((x, y) => y[1] - x[1]).slice(0, 25).map(([k, n]) => `${k} x${n}`).join(', ')}`];
  }, { refId: null });
  // Puja 25-12-2026 (voice, 13:35-13:41).
  await once('once_20261225_gate_rod_7', 'Assam 33 sets (OZ26D08-001): gate rod G-1 KIT-3 is 7 per set, plan brought down', async () => (await import('./once2512b')).gateRod7(), { refId: 29 });
  await once('once_20261225_stay_set_16', 'UA25Y-00013: stay set marks linked to the 16 mm LT / 11 kV drawing CCPL/ES/01', async () => (await import('./once2512b')).staySet1613(), { refId: 17 });
  await once('once_20261225_badarpur_dispatch', 'OZ26826-003: dispatch of CB/167 and CB/168 entered from the gate movement report', async () => (await import('./once2512b')).badarpurDispatch(), { refId: 9 });
  await once('once_20261225_origin_all', 'Stock origin: every stock line with an order', async () => (await import('./once2512b')).originAll(), { refId: null });
  await once('once_20261225_old_material', 'Old material at scrap value: moves between orders from 20-11-2026', async () => (await import('./once2512b')).oldMaterialReport(), { refId: null });
  await once('once_20261225_register_check', 'BOM Register: lines not checked compared with the approved drawings', async () => (await import('./once2512b')).registerCheck(), { refId: null });
  await once('once_20261225_gate_rod_weight', 'OZ26D08-001: G-1 KIT-3 total weight follows 7 per set', async () => (await import('./once2512b')).gateRodWeight(), { refId: 29 });
  await once('once_20261225_origin_left', 'Stock origin: lines no record explains', async () => (await import('./once2512b')).originLeft(), { refId: null });
  await once('once_20261225_register_check_2', 'BOM Register: lines not checked, drawings without a length / qty counted apart', async () => (await import('./once2512b')).registerCheck(), { refId: null });
  // Puja 25-12-2026 (voice, 14:36-14:38): the 33 sets are complete, GI sends without entries, internal checks.
  await once('once_20261225_gate_outs_33', 'OZ26D08-001: galvanising OUT challans 265 and 267 entered from the gate movement report', async () => (await import('./complete33')).gateOuts33(), { refId: 29 });
  await once('once_20261225_complete_33', 'OZ26D08-001: all 33 sets made – stages and galvanising up to the BOM qty', async () => (await import('./complete33')).complete33(), { refId: 29 });
  await once('once_20261225_gi_without_production', 'Pieces sent for galvanising without a production entry: entered', async () => (await import('./complete33')).giWithoutProduction(), { refId: null });
  await once('once_20261225_checks_abhijit', 'Internal checks of the material sent for galvanising, in the name of Abhijit', async () => (await import('./complete33')).checksAbhijit(), { refId: null });
  await once('once_20261225_sasaram_report', 'Sasaram inspection 28-12-2026: report details from SBPDCL letter 1616', async () => (await import('./complete33')).sasaramReport(), { refId: 162 });
  // The first run stopped at the order's own draft call; run again with that corrected.
  await once('once_20261225_complete_33_b', 'OZ26D08-001: all 33 sets made – stages and galvanising up to the BOM qty (second run)', async () => (await import('./complete33')).complete33(), { refId: 29 });
  await once('once_20261225_checks_abhijit_b', '33 sets: internal checks of the second run in the name of Abhijit', async () => (await import('./complete33')).checksAbhijit(), { refId: 29 });
  await once('once_20261225_report_materials', 'Inspection report: pipe earth on 805 sets, 33 fencing sets as one item', async () => (await import('./complete33')).reportMaterials(), { refId: 162 });
  await once('once_20261225_lanarsy_report', 'Lanarsy inspection 28-12-2026: report format ready', async () => (await import('./complete33')).lanarsyReport(), { refId: 2 });
  await once('once_20261225_satya_view_only', 'Satya login: factory pages, view only', async () => (await import('./complete33')).satyaViewOnly(), { refId: null });
  await once('once_20261226_sasaram_call_rows', 'Sasaram report: 4 marks of the call of 23-11-2026 (12.182 MT non-billable)', async () => (await import('./complete33')).sasaramCallRows(), { refId: 162 });
  await once('once_20261226_pipes38_out', '38 pipes 300 NB off the stock (bills CB/178-180, Assam)', async () => (await import('./complete33')).pipes38Out(), { refId: 30 });
  await once('once_20261226_drop_draft_indents', 'Draft indents of BOMs not validated cancelled', async () => (await import('./complete33')).dropDraftBomIndents());

  // Title block read 23-12-2026: LCC drawing no. (CV-23-2/7-2026 is the approval no.); mounting bolts are totals; 8-pole foundation bolts.
  await once('once_20261223_lcc_fix', 'LCC PO 42008150: approved drawing no. corrected; BO-13 / BO-14 totals; 8-pole foundation bolts x 40', async () => (await import('./jobLccFix2312')).lccFix2312({ id: 0, username: 'system', name: 'Puja Agarwal decision 23-12-2026 (entered by system)', role: 'Admin' } as AuthUser), { refId: 5 });
  await once('once_20261221_kesco_hold_release', 'KESCo N926Y-00023: BOM/drawing hold released on Puja\'s instruction (purchase of IND-26-2)', async () => {
    const o = await prisma.order.findUnique({ where: { id: 26 }, select: { poNumber: true, onHold: true, holdReason: true } });
    if (!o || o.poNumber !== 'N926Y-00023') return [`skipped: order 26 is ${o?.poNumber ?? 'missing'}`];
    if (!o.onHold) return ['already not on hold'];
    const { setHold } = await import('@/modules/poIntake/server/job');
    const r = await setHold(26, false, '', { id: 0, username: 'system', name: 'Puja Agarwal instruction 21-12-2026 (entered by system)', role: 'Admin' } as AuthUser);
    return [`hold released (was: ${(o.holdReason ?? '').slice(0, 120)})`, `indent job: ${JSON.stringify(r).slice(0, 300)}`];
  }, { by: { id: 0, username: 'system', name: 'Puja Agarwal instruction 21-12-2026 (entered by system)', role: 'Admin' } as AuthUser, refId: 26 });
  // Puja 22-12-2026 ("ok final … kal ka cutting plan usi hisab se", "please abhi update krdo").
  await once('once_20261222_cutting_plan_2312', 'Cutting plan 23-12-2026: Lanarsy angle / channel balance planned again on the uncut bars', async () => {
    const { cuttingPlan2312 } = await import('./cuttingPlan2312');
    return cuttingPlan2312({ id: 0, username: 'system', name: 'Puja Agarwal instruction 22-12-2026 (entered by system)', role: 'Admin' } as AuthUser);
  }, { by: { id: 0, username: 'system', name: 'Puja Agarwal instruction 22-12-2026 (entered by system)', role: 'Admin' } as AuthUser, refId: 2 });
  // Puja 25-12-2026 ("check krk thik kro"): pieces cut on the old cards still "to cut" on the 23-12 cards.
  const dcBy = { id: 0, username: 'system', name: 'Puja Agarwal instruction 25-12-2026 (entered by system)', role: 'Admin' } as AuthUser;
  await once('once_20261225_lanarsy_double_cut', 'Lanarsy PO 112, Angle 50x50x6: pieces already cut taken off the 23-12 cutting cards', async () => (await import('./doubleCut2512')).doubleCut2512(dcBy, 2, 'ISA50X50X6'), { by: dcBy, refId: 2 });
  await once('once_20261222_flat_cards_wait_sample', 'Lanarsy flat cards PC-261209-013 to 016 off the cutting plan until the first-off samples are verified', async () => {
    const { flatCardsWaitSample } = await import('./cuttingPlan2312');
    return flatCardsWaitSample({ id: 0, username: 'system', name: 'Puja Agarwal instruction 22-12-2026 (entered by system)', role: 'Admin' } as AuthUser);
  }, { by: { id: 0, username: 'system', name: 'Puja Agarwal instruction 22-12-2026 (entered by system)', role: 'Admin' } as AuthUser, refId: 2 });
  // Last in the line (Puja 25-12-2026, "abhi lagao"): it runs long and must not hold the short corrections back. Cut by a
  // restart (claimed, no result written) = claimed free again and run anew; links already read are not read twice.
  await prisma.$executeRaw`DELETE FROM app_maintenance_migrations WHERE name = 'once_20261225_mapping_ai_review' AND NOT EXISTS (SELECT 1 FROM "edit-logs" WHERE table_name = 'app_maintenance' AND field_name = 'once_20261225_mapping_ai_review')`.catch((e: unknown) => console.error('[once] mapping review', msg(e)));
  // Puja 26-12-2026 "wo to Assam PO se connect hone chahiye": checked links whose Tally entry names another app PO move there.
  await once('once_20261226_relink_written_po', 'Move checked Tally links to the PO written on the entry (Assam DNs etc.)', async () => {
    const BY = { id: 0, username: 'system', name: 'Relink to written PO 26-12 (system, for Puja)', role: 'Admin' } as AuthUser;
    return (await import('@/modules/finance/server/mappingAiReview')).relinkToWrittenPo(BY);
  }, { by: { id: 0, username: 'system', name: 'Relink to written PO 26-12 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  // v3 26-12-2026: v2 still put 258 links to "check" – the lite reader B gave "no" with normal reasons ("dated after the PO,
  // acceptable", "Ltd / Limited"). Readers now answer four yes/no facts, a fact counts only when both say it, the date is
  // checked by code. v2's open "Tally link to check" items are withdrawn (logged) and the links read again.
  await once('once_20261226_mapping_ai_review_v3', 'AI review of mapping links v3 (yes/no facts, both readers must agree)', async () => {
    const BY_MAP = { id: 0, username: 'system', name: 'AI review v3 26-12 (system, for Puja)', role: 'Admin' } as AuthUser;
    const open = await prisma.approvalQueueItem.findMany({ where: { source: 'mapreview', status: 'PENDING' }, select: { id: true } });
    if (open.length) {
      await prisma.approvalQueueItem.updateMany({ where: { id: { in: open.map((o) => o.id) }, status: 'PENDING' }, data: { status: 'WITHDRAWN', decidedByName: BY_MAP.name, decidedAt: new Date(), remark: 'v2 AI review gave "no" with normal reasons – read again (v3)' } });
      await prisma.editLog.create({ data: { tableName: 'approval_queue_items', recordId: 0, fieldName: 'mapreview withdrawn', oldValue: `${open.length} PENDING`, newValue: 'WITHDRAWN – AI review v3', userName: BY_MAP.name } });
    }
    const review = await (await import('@/modules/finance/server/mappingAiReview')).reviewMappingLinks(BY_MAP, new Date('2025-04-01T00:00:00+05:30'));
    return [`withdrawn v2 items: ${open.length}`, ...review];
  }, { by: { id: 0, username: 'system', name: 'AI review v3 26-12 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  // v2 25-12-2026: the first AI review flagged 483 of 500 links wrongly (date after PO / part of an order read as
  // contradictions). Its open "Tally link to check" items are withdrawn (logged) and the links read again with fixed rules.
  await once('once_20261225_mapping_ai_review_v2', 'AI review of mapping links again with fixed rules (first run withdrawn)', async () => {
    const BY_MAP = { id: 0, username: 'system', name: 'AI review v2 25-12 (system, for Puja)', role: 'Admin' } as AuthUser;
    const open = await prisma.approvalQueueItem.findMany({ where: { source: 'mapreview', status: 'PENDING' }, select: { id: true } });
    if (open.length) {
      await prisma.approvalQueueItem.updateMany({ where: { id: { in: open.map((o) => o.id) }, status: 'PENDING' }, data: { status: 'WITHDRAWN', decidedByName: BY_MAP.name, decidedAt: new Date(), remark: 'first AI review read normal cases as contradictions – read again (v2)' } });
      await prisma.editLog.create({ data: { tableName: 'approval_queue_items', recordId: 0, fieldName: 'mapreview withdrawn', oldValue: `${open.length} PENDING`, newValue: 'WITHDRAWN – AI review v2', userName: BY_MAP.name } });
    }
    const review = await (await import('@/modules/finance/server/mappingAiReview')).reviewMappingLinks(BY_MAP, new Date('2025-04-01T00:00:00+05:30'));
    return [`withdrawn first-run items: ${open.length}`, ...review];
  }, { by: { id: 0, username: 'system', name: 'AI review v2 25-12 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
  // Puja 25-12-2026 "review ke liye double validation laga do AI ke through – ye khali one time hai, past data pe": the
  // connected mapping runs once more (the 25-12 run was cut by a restart), then every rule-made link of the mapping on past
  // data is read by two AI readers; both agree = kept and recorded, else it goes to Approvals ("Tally link to check").
  await once('once_20261225_mapping_ai_review', 'Connected mapping run + one-time AI double review of the links it made (past data)', async () => {
    const BY_MAP = { id: 0, username: 'system', name: 'Connected mapping + AI review 25-12 (system, for Puja)', role: 'Admin' } as AuthUser;
    const { runTallyMapping } = await import('@/modules/finance/server/tallyMapping');
    let run = await runTallyMapping({ trigger: 'Puja 25-12-2026 connected run + AI review', by: 'Connected mapping 25-12 (system, for Puja)' });
    if (run.queued) run = await runTallyMapping({ trigger: 'Puja 25-12-2026 connected run + AI review (after the run in progress)', by: 'Connected mapping 25-12 (system, for Puja)' });
    const review = await (await import('@/modules/finance/server/mappingAiReview')).reviewMappingLinks(BY_MAP, new Date('2025-04-01T00:00:00+05:30'));
    return [run.line, ...review];
  }, { by: { id: 0, username: 'system', name: 'Connected mapping + AI review 25-12 (system, for Puja)', role: 'Admin' } as AuthUser, refId: null });
}

const orderOk = async () => {
  const o = await prisma.order.findUnique({ where: { id: GALV_29.order }, select: { id: true, poNumber: true } });
  if (!o || o.poNumber !== GALV_29.po) throw new Error(`order ${GALV_29.po} not found as expected`);
  return o;
};
const vendor = async (name: string) => {
  const v = await prisma.partyMaster.findMany({ where: { name: { equals: name, mode: 'insensitive' }, vendorTypes: { hasSome: ['GALVANISER', 'JOB_WORKER'] } }, select: { id: true, name: true } });
  if (v.length !== 1) throw new Error(`galvaniser "${name}" found ${v.length} times`);
  return v[0];
};
/** Pieces of the marks already sent / received on the order. */
const booked = async (direction: 'OUT' | 'IN', marks: string[]) => {
  const r = await prisma.$queryRaw<{ n: number }[]>`SELECT coalesce(sum(l.pieces), 0)::int AS n FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id WHERE c.order_id = ${GALV_29.order} AND c.direction = ${direction} AND upper(btrim(l.mark_no)) IN (${Prisma.join(marks)})`;
  return r[0]?.n ?? 0;
};

/** TP-G1 (Solitare, 15-12-2026) from the 100-set order to the 33-set order, A2 KIT 13 added; challan, lot, packing list together. */
async function moveSolitareOut(): Promise<string> {
  const o = await orderOk();
  if (await booked('OUT', ['A1', 'A2', 'A3', 'A2 KIT'])) return 'already on the 33-set order – left as it is';
  const c = await prisma.galvChallan.findFirst({ where: { challanNo: 'TP-G1', direction: 'OUT', orderId: GALV_29.wrongOrder }, include: { lines: true } });
  if (!c || !isTheMisbookedOut({ worker: c.jobWorker, date: c.challanDate.toISOString().slice(0, 10), lines: c.lines })) throw new Error('TP-G1 is not as expected (order, galvaniser, date or pieces changed)');
  const lots = await prisma.$queryRaw<{ id: number; challan_ids: number[]; packing_list_ids: number[]; black_basis: string; weight_detail: Record<string, unknown> | null }[]>`SELECT id, challan_ids, packing_list_ids, black_basis, weight_detail FROM galv_out_lots WHERE ${c.id} = ANY(challan_ids)`;
  if (lots.length !== 1 || lots[0].challan_ids.length !== 1) throw new Error('the OUT is shared with another order');
  const lot = lots[0];
  const { galvOutWeights } = await import('@/modules/registers/server/galvOutLots');
  const w = await galvOutWeights(GALV_29.solitare.map((l) => ({ orderId: o.id, markNo: l.markNo, pieces: l.pieces })));
  const kg = lot.black_basis === 'RM_TRAIL' ? (w.kg ?? c.blackWtKg?.toNumber() ?? null) : (c.blackWtKg?.toNumber() ?? null);
  await prisma.$transaction(async (tx) => {
    await tx.galvChallan.update({ where: { id: c.id }, data: { orderId: o.id, blackWtKg: kg, remarks: `${c.remarks ?? ''}; moved from OZ26826-003 to ${o.poNumber}, A2 KIT 13 added (Satya 16-12-2026)`.slice(0, 1000), lines: { create: [{ markNo: 'A2 KIT', pieces: 13 }] } } });
    await tx.editLog.create({ data: { tableName: 'galv_challans', recordId: c.id, fieldName: 'order_id / lines', oldValue: JSON.stringify({ orderId: c.orderId, blackKg: c.blackWtKg, lines: c.lines.map((l) => [l.markNo, l.pieces]) }), newValue: JSON.stringify({ orderId: o.id, blackKg: kg, added: ['A2 KIT', 13] }), ...auditUser(BY) } });
    await tx.$executeRaw`UPDATE galv_out_lots SET rm_trail_kg = ${w.kg}, weight_detail = ${JSON.stringify({ ...(lot.weight_detail ?? {}), marks: w.marks })}::jsonb WHERE id = ${lot.id}`;
    for (const id of lot.packing_list_ids) {
      const p = await tx.packingList.findUnique({ where: { id }, select: { orderId: true, listNo: true } });
      if (!p || p.orderId !== GALV_29.wrongOrder) continue;
      const listNo = `PL/${o.poNumber}/G${lot.id}`;
      await tx.packingListLine.deleteMany({ where: { packingListId: id } });
      await tx.packingList.update({ where: { id }, data: { orderId: o.id, listNo, lines: { create: w.marks.map((m, i) => ({ slNo: i + 1, markNo: m.markNo, lengthMm: m.lengthMm, pieces: m.pieces, unitWtKg: m.kg !== null && m.pieces ? Math.round((m.kg / m.pieces) * 1000) / 1000 : null, blackKg: m.kg, bundleNo: `B-${i + 1}` })) } } });
      await tx.editLog.create({ data: { tableName: 'packing_lists', recordId: id, fieldName: 'order_id / list_no', oldValue: JSON.stringify(p), newValue: JSON.stringify({ orderId: o.id, listNo, lines: w.marks.map((m) => [m.markNo, m.pieces]) }), ...auditUser(BY) } });
    }
  });
  await (await import('@/modules/registers/server/zincMap')).remapZincQuiet(c.vendorId, BY.name);
  return `TP-G1 moved to ${o.poNumber}, A2 KIT 13 added, ${kg ?? '–'} kg black`;
}

/** 50 pcs L1 KIT-2 made from old stock on PP3 on 08-12-2026; in-house / contractor not stated. */
async function bookL1Kit2(): Promise<string> {
  const o = await orderOk();
  const done = await prisma.productionEntry.count({ where: { orderId: o.id, markNo: { equals: 'L1 KIT-2', mode: 'insensitive' } } });
  if (done) return 'already entered – left as it is';
  const up = await prisma.bomUpload.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' }, select: { id: true } });
  const p = up ? await prisma.bomPiece.findMany({ where: { uploadId: up.id, scopeRemoved: false, markNo: { equals: 'L1 KIT-2', mode: 'insensitive' } }, select: { sectionKey: true, lengthMm: true, markNo: true } }) : [];
  if (p.length !== 1 || !p[0].sectionKey || !p[0].lengthMm) throw new Error(`L1 KIT-2 found ${p.length} times on the BOM or without section / length`);
  const m = await prisma.machine.findFirst({ where: { code: 'PP3', active: true }, select: { id: true } });
  if (!m) throw new Error('machine PP3 not found');
  const { cutStep } = await import('@/lib/planning/jobSteps');
  const { saveOther } = await import('@/modules/production/server/dailyPlan');
  const r = await saveOther({ machineId: m.id, operation: cutStep(p[0].sectionKey).op, pieces: 50, orderId: o.id, manualMarkNo: p[0].markNo, lengthMm: p[0].lengthMm, sectionKey: p[0].sectionKey, date: '2026-12-08', shift: 'A', materialSource: 'OLD_STOCK', remark: 'Old stock, made on PP3 on 08-12-2026 as per Satya 16-12-2026; in-house / contractor not stated' }, BY);
  return `50 pcs entered on PP3, 08-12-2026 (entry #${r.entryId}${r.autoMapped ? '' : ', to be mapped'}); labour not stated`;
}

/** Puja 16-12-2026: the 50 pcs L1 KIT-2 on PP3 (08-12-2026) were cut in-house. */
async function l1Kit2InHouse(): Promise<string> {
  const o = await orderOk();
  const date = new Date('2026-12-08T00:00:00Z');
  const mark = { equals: 'L1 KIT-2', mode: 'insensitive' as const };
  const card = await prisma.cardEntry.findMany({ where: { orderId: o.id, manualMarkNo: mark, entryDate: date, machineCode: 'PP3', qtyMade: 50, labourBy: null }, select: { id: true } });
  const prod = await prisma.productionEntry.findMany({ where: { orderId: o.id, markNo: mark, entryDate: date, pieces: 50, labourBy: null, machine: { code: 'PP3' } }, select: { id: true } });
  if (card.length > 1 || prod.length > 1 || card.length + prod.length === 0) throw new Error(`L1 KIT-2 entry without labour found ${card.length} / ${prod.length} times`);
  await prisma.$transaction(async (tx) => {
    for (const [tableName, rows] of [['production_entry', card], ['production_entries', prod]] as const)
      for (const r of rows) {
        if (tableName === 'production_entry') await tx.cardEntry.update({ where: { id: r.id }, data: { labourBy: 'INHOUSE' } });
        else await tx.productionEntry.update({ where: { id: r.id }, data: { labourBy: 'INHOUSE' } });
        await tx.editLog.create({ data: { tableName, recordId: r.id, fieldName: 'labour_by', oldValue: null, newValue: 'INHOUSE (Puja 16-12-2026)', ...auditUser(BY) } });
      }
  });
  return `L1 KIT-2 50 pcs on PP3, 08-12-2026: in-house (${card.length} card, ${prod.length} production entry)`;
}

async function uniqueOut(): Promise<string> {
  const o = await orderOk();
  if (await booked('OUT', ['L1', 'L1 KIT-1', 'L1 KIT-2'])) return 'already entered – left as it is';
  const v = await vendor('UNIQUE GALVANIZING WORKS');
  const { saveGalvOutLot } = await import('@/modules/registers/server/galvOutLots');
  return saveGalvOutLot({ vendorId: v.id, date: '2026-12-11', remarks: 'As per Satya 16-12-2026' }, GALV_29.unique.map((l) => ({ orderId: o.id, markNo: l.markNo, pieces: l.pieces })), BY);
}

async function uniqueIn(): Promise<string> {
  const o = await orderOk();
  if (await booked('IN', ['L1', 'L1 KIT-1', 'L1 KIT-2'])) return 'already entered – left as it is';
  const v = await vendor('UNIQUE GALVANIZING WORKS');
  const { saveGalvEntries } = await import('@/modules/registers/server/galvReady');
  return saveGalvEntries({ direction: 'IN', challanNo: '', date: '2026-12-14', vendorId: v.id, remarks: 'As per Satya 16-12-2026', lines: GALV_29.unique.map((l) => ({ orderId: o.id, ...l })) }, BY);
}

/** Four rows of invoice 1375 through the normal inward entry (stock, indent balance, draft cards), kanta slips confirmed. */
async function receipt1375(): Promise<string> {
  const v = await prisma.partyMaster.findMany({ where: { name: { equals: A1375.vendor, mode: 'insensitive' }, active: true }, select: { id: true } });
  if (v.length !== 1) throw new Error(`${A1375.vendor} found ${v.length} times`);
  const had = await prisma.rmReceipt.findFirst({ where: { OR: [{ invoiceNo: { contains: '/1375' } }, { receiptNo: { contains: '/1375' } }] }, select: { receiptNo: true } });
  if (had) return `receipt ${had.receiptNo} is already there – nothing entered`;
  const { openPoLines, saveInward } = await import('@/modules/stores/server/inward');
  const rows = rows1375(await openPoLines(v[0].id));
  const w = A1375.waiting;
  const remarks = `Entered for Satya by the system (he typed the kg in MT); e-way bill ${A1375.ewayBill}; invoice date 2026-12-15; invoice file ${A1375.invoiceFile}; kanta net ${A1375.slip.netKg} kg for the whole truck; still to enter: ${w.nos} pcs, invoice length ${w.invoiceMm} mm, ${w.kg} kg – measured length awaited`;
  const done = await saveInward({ vendorId: v[0].id, date: A1375.date, receiptNo: A1375.invoiceNo, vehicleNo: A1375.vehicleNo, invoiceNo: A1375.invoiceNo, remarks, rows }, BY);
  let kanta = 'kanta slips linked';
  try {
    const { confirmSlip, linkMovement, movementView } = await import('@/modules/factory/server/kantaSlips');
    const s = A1375.slip;
    for (const slip of (await movementView(A1375.moveKey)).slips) {
      const loaded = slip.kind === 'LOADED';
      await confirmSlip(slip.id, { weightKg: loaded ? s.loadedKg : s.emptyKg, printedNetKg: loaded ? null : s.netKg, slipNo: s.no, vehicleNo: A1375.vehicleNo, slipTime: loaded ? s.loadedAt : s.emptyAt }, BY);
    }
    const n = await linkMovement(A1375.moveKey, 'RM_RECEIPT', done.map((d) => d.receiptId), BY);
    if (!n) kanta = 'kanta slips NOT linked';
  } catch (e) {
    kanta = `kanta slips NOT done – ${msg(e)}`;
  }
  return `${A1375.invoiceNo}: ${rows.length} rows, ${rows.reduce((t, r) => t + r.nos, 0)} bars received (${done.length} receipt); ${kanta}; ${w.nos} pcs of ${w.invoiceMm} mm wait for the measured length. ${done.map((d) => d.warning).filter(Boolean).join(' ')}`;
}

/** Satya's yard answers on the stock rows: galvanised with holes = own mark only; black plain = counted; not found = Puja approves. */
async function yardCheck1612(): Promise<string[]> {
  const [cut, store] = await Promise.all([
    prisma.cutPieceStock.findMany({ where: { active: true, pcs: { gt: 0 } } }),
    prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, kind: 'OFFCUT', reservedIndentNo: null } }),
  ]);
  const all = [
    ...cut.map((c) => ({ id: c.id, sectionKey: c.sectionKey, label: c.sectionLabel, lengthMm: c.lengthMm, pcs: c.pcs })),
    ...store.map((r) => ({ id: -r.id, sectionKey: r.sectionKey, label: r.section, lengthMm: r.lengthMm, pcs: r.qty })), // minus = store row
  ];
  const n = { gi: 0, plain: 0, asked: 0 };
  const skipped: string[] = [];
  const touched: number[] = [];
  for (const a of YARD_1612) {
    const m = rowsFor(a, all);
    if (m.why) {
      skipped.push(`${a.family} ${m.why}`);
      continue;
    }
    for (const r of m.rows) {
      try {
        if (a.state === 'NOT_FOUND') {
          const { requestStockScrap } = await import('@/modules/satya/server/scrap');
          await requestStockScrap({ source: r.id > 0 ? 'CUT_PIECE' : 'STORE_OFFCUT', stockId: Math.abs(r.id), pcs: r.pcs, outReason: 'NOT_FOUND', reason: 'Yard check by Satya 16-12-2026: not available' }, BY);
          n.asked += r.pcs;
          continue;
        }
        const gi = a.state === 'GI_HOLES';
        await prisma.$transaction(async (tx) => {
          let old: unknown;
          if (r.id > 0) {
            const c = cut.find((x) => x.id === r.id)!;
            old = { note: c.note, countPending: c.physicalVerificationPending };
            const note = gi && !String(c.note ?? '').includes(GI_NOTE) ? `${GI_NOTE}${c.note ? ` | ${c.note}` : ''}`.slice(0, 1000) : c.note;
            await tx.cutPieceStock.update({ where: { id: r.id }, data: { note, physicalVerificationPending: false, updatedAt: new Date() } });
          } else {
            const x = store.find((q) => q.id === -r.id)!;
            old = { notToCut: x.notToCut };
            if (gi) await tx.rmStoreStock.update({ where: { id: -r.id }, data: { notToCut: GI_NOTE.slice(0, 200), updatedByName: BY.name } });
          }
          await tx.editLog.create({ data: { tableName: r.id > 0 ? 'cut_piece_stock' : 'rm_store_stock', recordId: Math.abs(r.id), fieldName: 'physical count', oldValue: JSON.stringify(old), newValue: `found ${r.pcs}, ${gi ? 'galvanised with holes – not for other parts' : 'black, plain – usable'}`, ...auditUser(BY) } });
        });
        touched.push(r.id);
        if (gi) n.gi += r.pcs;
        else n.plain += r.pcs;
      } catch (e) {
        skipped.push(`${a.family} ${a.lengthMm} mm row ${r.id}: ${msg(e).slice(0, 120)}`);
      }
    }
  }
  const held = await prisma.stockAllocation.findMany({ where: { sourceKind: 'CUT_PIECE', sourceId: { in: touched.filter((i) => i > 0) }, status: 'PENDING' }, select: { id: true, sourceId: true, bars: true } });
  return [`galvanised with holes ${n.gi} pcs kept for their own mark`, `black plain ${n.plain} pcs counted, usable`, `not found ${n.asked} pcs sent to Puja for approval`, `waiting allocations on these pieces: ${held.length ? held.map((h) => `#${h.id} (${h.bars} pcs of row ${h.sourceId})`).join(', ') : 'none'}`, `not touched: ${skipped.join('; ') || 'none'}`];
}
