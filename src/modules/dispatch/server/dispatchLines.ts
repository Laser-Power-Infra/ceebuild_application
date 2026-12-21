import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { itemOfMark } from '@/lib/planning/indentView';
import { fyOf, markItem, planDispatchLines, type MarkBalance, type DispatchLineIn } from '@/lib/dispatch/markLines';

// Mark-wise dispatch (Puja 18-12-2026, UPCL): item -> mark -> pieces on this truck, balance per mark,
// and a delivery challan no. made by the app on save.

type Db = Prisma.TransactionClient | typeof prisma;
const sql = Prisma.sql;

/** Per mark of the order's latest BOM: item, BOM qty, accepted in inspection, dispatched so far, ready to load. */
export async function markBalances(orderId: number, db: Db = prisma): Promise<MarkBalance[]> {
  const latest = await db.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, select: { id: true, status: true, confirmedAt: true } });
  if (!latest) return [];
  const bom = await db.$queryRaw<{ mark: string; partNo: string | null; prefix: string | null; descr: string | null; section: string | null; lengthMm: number | null; unitWtKg: number | null; qty: number; hold: boolean }[]>(sql`
    SELECT max(btrim(mark_no)) AS mark, max(nullif(btrim(part_no), '')) AS "partNo", max(nullif(btrim(assembly_prefix), '')) AS prefix,
      max(nullif(btrim(description), '')) AS descr, max(section) AS section, max(length_mm) AS "lengthMm",
      max(unit_wt_kg)::float AS "unitWtKg", coalesce(sum(total_qty), 0)::float AS qty, bool_and(supply_hold) AS hold
    FROM bom_pieces WHERE upload_id = ${latest.id} AND btrim(coalesce(mark_no, '')) <> '' AND NOT scope_removed AND NOT client_supply
    GROUP BY upper(btrim(mark_no)), upper(coalesce(section, '')) ORDER BY 1, 5 LIMIT 3000`);
  const sections = new Map<string, number>();
  for (const b of bom) sections.set(b.mark.toUpperCase(), (sections.get(b.mark.toUpperCase()) ?? 0) + 1);
  const bomConfirmed = !!latest.confirmedAt || /CONFIRM|APPROV|CORRECT|VALID/i.test(latest.status);
  const [accepted, sent] = await Promise.all([
    db.$queryRaw<{ k: string; n: number }[]>(sql`SELECT upper(btrim(l.mark_no)) AS k, coalesce(sum(l.accepted_qty), 0)::int AS n
      FROM inspection_call_lines l JOIN inspection_calls c ON c.id = l.call_id
      WHERE c.order_id = ${orderId} AND c.status IN ('ACCEPTED', 'REWORK', 'MICC_RECEIVED') GROUP BY 1`).catch(() => []),
    db.$queryRaw<{ k: string; s: string; n: number }[]>(sql`SELECT upper(btrim(l.mark_no)) AS k, upper(coalesce(l.section, '')) AS s, coalesce(sum(l.pieces), 0)::int AS n
      FROM dispatch_lines l JOIN dispatches d ON d.id = l.dispatch_id WHERE d.order_id = ${orderId} GROUP BY 1, 2`).catch(() => []),
  ]);
  const acc = new Map(accepted.map((r) => [r.k, Number(r.n)]));
  const dis = new Map<string, number>();
  for (const r of sent) {
    dis.set(r.k, (dis.get(r.k) ?? 0) + Number(r.n));
    dis.set(`${r.k}|${r.s}`, (dis.get(`${r.k}|${r.s}`) ?? 0) + Number(r.n));
  }
  return bom.map((b) => {
    const k = b.mark.toUpperCase();
    const key = (sections.get(k) ?? 1) > 1 && b.section ? `${b.mark} · ${b.section}` : b.mark;
    const bomQty = Math.round(b.qty);
    const dispatched = ((sections.get(k) ?? 1) > 1 ? dis.get(`${k}|${(b.section ?? '').toUpperCase()}`) : dis.get(k)) ?? 0;
    const acceptedQty = acc.has(k) ? acc.get(k)! : null;
    return {
      key,
      bomConfirmed,
      item: markItem({ mark: b.mark, prefix: b.prefix, description: b.descr, itemOfMark }),
      markNo: b.mark,
      partNo: b.partNo,
      section: b.section,
      lengthMm: b.lengthMm,
      unitWtKg: b.unitWtKg,
      bomQty,
      accepted: acceptedQty,
      dispatched,
      balance: Math.max(0, bomQty - dispatched),
      ready: acceptedQty === null ? null : Math.max(0, acceptedQty - dispatched),
      hold: b.hold,
    };
  });
}

/**
 * Next delivery challan no. of the financial year of the date: DC/2026-27/0001. Call inside a transaction: the advisory
 * lock (held until commit) keeps two saves / document opens at the same moment from taking the same number
 * (21-12-2026: "Unique constraint failed on dispatches_challan_no_key").
 */
export async function nextChallanNo(tx: Db, date: Date): Promise<string> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('dispatch_challan_no'))::text AS l`;
  const fy = fyOf(date);
  const prefix = `DC/${fy}/`;
  const rows = await tx.$queryRaw<{ n: number | null }[]>(sql`SELECT max(substring(challan_no FROM ${prefix.length + 1})::int) AS n
    FROM dispatches WHERE challan_no LIKE ${`${prefix}%`} AND substring(challan_no FROM ${prefix.length + 1}) ~ '^[0-9]+$'`);
  // Never a number already on a dispatch (any spelling the max above does not read, e.g. typed with spaces / lower case).
  for (let n = (rows[0]?.n ?? 0) + 1; ; n++) {
    const no = `${prefix}${String(n).padStart(4, '0')}`;
    const taken = await tx.$queryRaw<{ id: number }[]>(sql`SELECT id FROM dispatches WHERE upper(btrim(challan_no)) = ${no} LIMIT 1`);
    if (!taken.length) return no;
  }
}

/** Validates the typed lines against the order's marks and saves them on the dispatch. Returns totals + warnings. */
export async function saveDispatchLines(tx: Prisma.TransactionClient, orderId: number, dispatchId: number, raw: unknown) {
  const input = (Array.isArray(raw) ? raw : []) as DispatchLineIn[];
  if (!input.length) return { pieces: 0, kg: 0, warnings: [] as string[], count: 0 };
  const plan = planDispatchLines(input, await markBalances(orderId, tx));
  if (plan.error) throw new UserError(plan.error);
  if (plan.lines.length) {
    await tx.dispatchLine.createMany({
      data: plan.lines.map((l) => ({ dispatchId, item: l.item, markNo: l.markNo, partNo: l.partNo, section: l.section, lengthMm: l.lengthMm, pieces: l.pieces, unitWtKg: l.unitWtKg, wtKg: l.wtKg })),
    });
  }
  return { pieces: plan.pieces, kg: plan.kg, warnings: plan.warnings, count: plan.lines.length };
}

/**
 * Give a dispatch without a challan no. its number (once): under the challan-no. lock, only while it still has none – a
 * second open of the same dispatch at the same time gets the number the first one saved, never a new one. A clash with
 * a number saved outside the lock is retried with the next number.
 */
async function assignChallanNo(dispatchId: number, date: Date): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const no = await nextChallanNo(tx, date);
        const r = await tx.dispatch.updateMany({ where: { id: dispatchId, OR: [{ challanNo: null }, { challanNo: '' }] }, data: { challanNo: no } });
        if (r.count) return no;
        const cur = await tx.dispatch.findUnique({ where: { id: dispatchId }, select: { challanNo: true } });
        if (!cur?.challanNo?.trim()) throw new UserError('Dispatch not found.');
        return cur.challanNo;
      });
    } catch (e) {
      if (attempt < 3 && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
      throw e;
    }
  }
}

/** Delivery challan data of a saved dispatch (challan no. made now for an older dispatch without one). */
export async function deliveryChallanData(dispatchId: number) {
  const d = await prisma.dispatch.findUnique({
    where: { id: dispatchId },
    include: { lines: { orderBy: { id: 'asc' } }, di: { select: { diNo: true, clientDiNo: true, consignee: true, deliveryTo: true, billingAddress: true, contactPersons: true, projectName: true, lines: { orderBy: { lineNo: 'asc' } } } }, order: { select: { poNumber: true, poDate: true, client: true, customerGstin: true, deliveryAddress: true, project: true, state: true } } },
  });
  if (!d) throw new UserError('Dispatch not found.');
  const challanNo = d.challanNo?.trim() || (await assignChallanNo(d.id, d.dispatchDate));
  const { movementsOf } = await import('@/modules/factory/server/kantaSlips');
  const moves = await movementsOf('DISPATCH', [d.id]).catch(() => new Map());
  const nets = ((moves.get(d.id) ?? []) as { net: { netKg: number | null } }[]).map((m) => m.net.netKg).filter((x): x is number => x !== null);
  const { COMPANY, COMPANY_ADDRESS, COMPANY_EMAIL } = await import('@/lib/inspection/callLetter');
  const n = (v: Prisma.Decimal | null) => (v === null ? null : v.toNumber());
  const dmy = (x: Date) => x.toISOString().slice(0, 10).split('-').reverse().join('-');
  return {
    company: COMPANY,
    companyAddress: COMPANY_ADDRESS,
    companyEmail: COMPANY_EMAIL,
    challanNo,
    date: dmy(d.dispatchDate),
    buyer: d.order.client,
    diConsignee: d.di?.consignee ?? null,
    buyerGstin: d.order.customerGstin,
    poNumber: d.order.poNumber,
    poDate: d.order.poDate ? dmy(d.order.poDate) : null,
    project: [d.order.state, d.order.project].filter(Boolean).join(' – ') || null,
    deliveryAddress: d.di?.deliveryTo ?? d.order.deliveryAddress,
    diNo: d.di ? [d.di.diNo, d.di.clientDiNo ? `client DI ${d.di.clientDiNo}` : null].filter(Boolean).join(' · ') : null,
    vehicleNo: d.vehicleNo,
    lrNo: d.lrNo,
    invoiceNo: d.invoiceNo,
    ewayBillNo: d.ewayBillNo,
    kantaNetKg: nets.length ? nets.reduce((t, x) => t + x, 0) : null,
    kantaGroups: ((moves.get(d.id) ?? []) as { net: { stages?: { label: string | null; slipNo: string | null; netKg: number }[] } }[]).flatMap((m) => (m.net.stages && m.net.stages.length > 1 ? m.net.stages : [])),
    pieces: d.pieces,
    wtKg: n(d.wtKg),
    remarks: d.remarks,
    billingAddress: d.di?.billingAddress ?? null,
    contactPersons: d.di?.contactPersons ?? null,
    projectName: d.di?.projectName ?? null,
    transporter: d.transporter,
    driverMobile: d.driverMobile,
    logoUrl: '/ceebuild-logo.png',
    diLines: (d.di?.lines ?? []).map((l) => ({ lineNo: l.lineNo, description: l.description, uom: l.uom, qty: l.qty.toNumber() })),
    lines: d.lines.map((l) => ({ diLineNo: l.diLineNo, item: l.item, markNo: l.markNo, partNo: l.partNo, section: l.section, lengthMm: l.lengthMm, pieces: l.pieces, unitWtKg: n(l.unitWtKg), wtKg: n(l.wtKg), clientQty: n(l.clientQty), clientUom: l.clientUom, inspQty: n(l.inspQty), inspRef: l.inspRef })),
  };
}

/** Dispatch intimation for a DI (Puja 20-12-2026): mail text over every dispatch against the DI + intimations already recorded. */
export async function diIntimationData(diId: number) {
  const di = await prisma.dispatchInstruction.findUnique({
    where: { id: diId },
    include: {
      lines: { orderBy: { lineNo: 'asc' } },
      order: { select: { poNumber: true, poDate: true } },
      dispatches: { orderBy: [{ dispatchDate: 'asc' }, { id: 'asc' }], include: { lines: { orderBy: { id: 'asc' } } } },
      intimations: { orderBy: { createdAt: 'desc' } },
    },
  });
  if (!di) throw new UserError('DI not found.');
  const dmy = (x: Date) => x.toISOString().slice(0, 10).split('-').reverse().join('-');
  const insp = di.dispatches.flatMap((d) => d.lines.map((l) => l.inspRef)).find(Boolean) ?? null;
  const { dispatchIntimation } = await import('@/lib/dispatch/challanHtml');
  const mail = dispatchIntimation(
    { diNo: di.diNo, clientDiNo: di.clientDiNo, poNumber: di.order.poNumber, poDate: di.order.poDate ? dmy(di.order.poDate) : null, projectName: di.projectName, consignee: di.consignee, deliveryTo: di.deliveryTo, inspRef: insp ? insp.replace(/\s*\([A-Z]+\)$/, '') : null, lines: di.lines.map((l) => ({ lineNo: l.lineNo, description: l.description, uom: l.uom, qty: l.qty.toNumber() })) },
    di.dispatches.map((d) => ({ date: dmy(d.dispatchDate), vehicleNo: d.vehicleNo, challanNo: d.challanNo, transporter: d.transporter, lrNo: d.lrNo, driverMobile: d.driverMobile, wtKg: d.wtKg?.toNumber() ?? null, lines: d.lines.map((l) => ({ diLineNo: l.diLineNo, item: l.item, clientQty: l.clientQty?.toNumber() ?? null, clientUom: l.clientUom, pieces: l.pieces })) })),
  );
  return { di: { id: di.id, diNo: di.diNo, orderId: di.orderId }, dispatchIds: di.dispatches.map((d) => d.id), ...mail, history: di.intimations };
}

/** Records an intimation as sent (where it went, mail thread), logged. */
export async function recordDiIntimation(diId: number, input: { sentTo: string; mailThread?: string | null }, userName: string) {
  const sentTo = input.sentTo.trim();
  if (!sentTo) throw new UserError('Sent to is required.');
  const m = await diIntimationData(diId);
  const row = await prisma.dispatchIntimation.create({
    data: { diId, kind: m.final ? 'FINAL' : 'PART', dispatchIds: m.dispatchIds, subject: m.subject, body: m.body, sentTo, mailThread: input.mailThread?.trim() || null, status: 'SENT', sentAt: new Date(), createdBy: userName },
  });
  await prisma.editLog.create({ data: { tableName: 'dispatch_intimations', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `${row.kind} intimation for DI ${m.di.diNo} to ${sentTo}`, userName } });
  return row;
}
