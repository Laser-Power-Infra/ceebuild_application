import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { detectFinish, isFinish } from '@/lib/finish';
import { isStructureItem } from '@/lib/offerBom';
import { sameProduct } from '@/lib/costing/productMatch';

// Puja 25-12-2026 ("bom check fail hone pr kya krte ho" → "yes bnao"): after a BOM check that is not passed, the
// app fixes by itself what the records settle, and runs the check again:
//  - C2 finish not stated on a line: read from the enquiry wording (the item's own line first, then the
//    enquiry text) – never guessed, never defaulted to galvanised;
//  - C1 line without a BOM: the same product's earlier BOM (repeat / plain section); with no earlier BOM, a
//    BOM made on the IS basis (autoIsBom: count per set, item-wise "included" remarks on the BOM);
// What needs the party or a person (finish not in the enquiry, unit / conversion, quantities, rates) becomes a
// task in My tasks (admin_tasks, source BOM_CHECK_FIX) with the docket – one open task per docket + item + check.
// Each run is tried once (edit_logs bom_check_runs.auto_fix); a re-run only when something was fixed.

const SOURCE = 'BOM_CHECK_FIX';

export interface AutoFixResult {
  runId: number;
  fixed: string[];
  tasks: string[];
  rerun: boolean;
}

function addWorkingDays(d: Date, n: number) {
  const x = new Date(d);
  while (n > 0) {
    x.setDate(x.getDate() + 1);
    if (x.getDay() !== 0) n--;
  }
  return x;
}

async function openTaskOne(docketId: number, docketNo: string | null, title: string, details: string, user: AuthUser): Promise<boolean> {
  const has = await prisma.adminTask.findFirst({ where: { source: SOURCE, refTable: 'docket-party-name', refId: docketId, title, status: 'OPEN' }, select: { id: true } });
  if (has) return false;
  const t = await prisma.adminTask.create({
    data: { title, details, assignedToName: 'Office (docket owner)', dueDate: addWorkingDays(new Date(), 1), status: 'OPEN', source: SOURCE, refTable: 'docket-party-name', refId: docketId, createdByName: user.name },
  });
  await prisma.editLog.create({ data: { tableName: 'admin_tasks', recordId: t.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ title, docketNo, source: SOURCE }), ...auditUser(user) } });
  return true;
}

/** Enquiry wording of a docket item: its own enquiry line (best match), and the enquiry text without other lines. */
async function enquiryWords(docketId: number, itemName: string | null) {
  const intakes = await prisma.enquiryIntake.findMany({ where: { docketId }, orderBy: { id: 'desc' }, take: 3, select: { subject: true, extracted: true } });
  let line: string | null = null;
  const general: string[] = [];
  for (const it of intakes) {
    const ex = (it.extracted ?? {}) as { items?: { description?: string; remarks?: string; spec?: string }[]; notes?: string[] | string; project?: string };
    const items = Array.isArray(ex.items) ? ex.items : [];
    const own = items.find((x) => x.description && itemName && sameProduct(x.description, itemName));
    if (own && !line) line = [own.description, own.spec, own.remarks].filter(Boolean).join(' ');
    general.push(it.subject ?? '', Array.isArray(ex.notes) ? ex.notes.join(' ') : String(ex.notes ?? ''));
    // Every line of the enquiry named the same finish = the enquiry's finish.
    const fins = items.map((x) => detectFinish([x.description, x.spec, x.remarks].filter(Boolean).join(' ')));
    if (items.length && fins.every((f) => f && f === fins[0])) general.push(fins[0] === 'HDG' ? 'galvanised' : String(fins[0]));
  }
  return { line, general: general.join(' ') };
}

export async function autoFixBomCheck(runId: number, user: AuthUser): Promise<AutoFixResult> {
  const out: AutoFixResult = { runId, fixed: [], tasks: [], rerun: false };
  const run = await prisma.bomCheckRun.findUnique({ where: { id: runId }, select: { id: true, docketId: true, docketNo: true, status: true, supersededById: true } });
  if (!run || run.supersededById || /APPROVED/.test(run.status)) return out;
  if (await prisma.enquiryIntake.findFirst({ where: { docketId: run.docketId, outcome: { in: ['LOST', 'REGRET'] } }, select: { id: true } })) return out;
  // Offer stage only: a docket with an order is past the offer (its order BOM has its own checks).
  if (await prisma.order.findFirst({ where: { docketId: run.docketId }, select: { id: true } })) return out;
  const tried = await prisma.editLog.findFirst({ where: { tableName: 'bom_check_runs', recordId: runId, fieldName: 'auto_fix' }, select: { id: true } });
  if (tried) return out;
  const results = await prisma.bomCheckResult.findMany({ where: { runId, status: { in: ['FAIL', 'PENDING'] } }, select: { checkCode: true, status: true, reason: true, hardFail: true } });
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: run.docketId }, select: { id: true, docketNoQtnNo: true } });
  if (!docket?.docketNoQtnNo) return out;
  const items = await prisma.itemTable.findMany({
    where: { docketNoQtnNo: docket.docketNoQtnNo },
    select: { id: true, itemNameParty: true, uom: true, finish: true, hsn: true, ourItemName: true, ourItemNot: true },
  });
  const codes = new Set(results.map((r) => r.checkCode));
  // One task per docket (Puja 25-12-2026: not one per line) – the open points listed inside it.
  const points: string[] = [];
  const openTask = async (_d: number, _n: string | null, title: string, details: string, _u: AuthUser) => {
    points.push(`• ${title.replace(`${docket.docketNoQtnNo}: `, '')} – ${details.slice(0, 300)}`);
    return true;
  };
  const reasonOf = (code: string) => results.filter((r) => r.checkCode === code).map((r) => r.reason).join(' | ');
  const label = (i: { id: number; itemNameParty: string | null }) => `#${i.id} ${(i.itemNameParty ?? '').slice(0, 60)}`;

  // C2 – finish from the enquiry wording.
  if (codes.has('C2')) {
    for (const i of items.filter((x) => !isFinish(x.finish))) {
      const w = await enquiryWords(docket.id, i.itemNameParty);
      const f = detectFinish(i.itemNameParty) ?? detectFinish(w.line) ?? detectFinish(w.general);
      if (f) {
        await prisma.itemTable.update({ where: { id: i.id }, data: { finish: f, finishSource: 'ENQUIRY', finishNote: `Auto (BOM check fix 25-12-2026): from the enquiry wording` } });
        await prisma.editLog.create({ data: { tableName: 'item-table', recordId: i.id, fieldName: 'finish', oldValue: i.finish ?? '–', newValue: `${f} – read from the enquiry wording (BOM check C2 auto fix, run #${runId})`, ...auditUser(user) } });
        out.fixed.push(`${label(i)}: finish ${f} from the enquiry`);
      } else if (await openTask(docket.id, docket.docketNoQtnNo, `${docket.docketNoQtnNo}: confirm finish with the party – ${label(i)}`, `BOM check C2: finish not stated in the enquiry. Ask the party MS / painted / galvanised and set it on the item. ${reasonOf('C2').slice(0, 400)}`, user))
        out.tasks.push(`${label(i)}: finish – ask the party`);
    }
  }

  // C1 – a BOM for every structure line: earlier BOM of the same product, else on the IS basis.
  if (codes.has('C1')) {
    const { autoItemBom, autoIsBom } = await import('@/modules/costing/server/autoBom');
    for (const i of items.filter((x) => isStructureItem(x))) {
      if (await prisma.itemBom.findFirst({ where: { itemId: i.id }, select: { id: true } })) continue;
      const r = await autoItemBom(i.id, user, { batch: true }).catch(() => null);
      if (r?.bomId) {
        out.fixed.push(`${label(i)}: BOM from ${r.section}`);
        continue;
      }
      const is = await autoIsBom(i.id, user).catch((e: Error) => ({ bomId: 0, note: e.message }));
      if (is.bomId) out.fixed.push(`${label(i)}: BOM on the IS basis (${is.note.slice(0, 80)})`);
      else if (await openTask(docket.id, docket.docketNoQtnNo, `${docket.docketNoQtnNo}: BOM needed – ${label(i)}`, `BOM check C1: no earlier BOM of this item and no IS-basis BOM could be made (${is.note.slice(0, 200)}). Upload the drawing / GTP or enter the BOM.`, user))
        out.tasks.push(`${label(i)}: BOM – drawing / GTP needed`);
    }
  }

  // What only a person / the party can settle.
  const PERSON: Record<string, string> = {
    C3: 'unit / conversion (enquiry unit vs quote unit) – confirm with the party',
    C4: 'drawing match – check the BOM against the drawing',
    C6: 'section / weight – correct the BOM line',
    C7: 'quantity – BOM total vs enquiry quantity',
    C8: 'bought-outs – confirm scope / rate',
    C9: 'galvanising / zinc – check the costing',
    C11: 'supply length over 7 m – confirm',
    C12: 'rate outside the band of earlier offers – check the costing or approve',
  };
  for (const [code, what] of Object.entries(PERSON)) {
    if (!codes.has(code)) continue;
    if (await openTask(docket.id, docket.docketNoQtnNo, `${docket.docketNoQtnNo}: BOM check ${code} – ${what}`, reasonOf(code).slice(0, 900), user)) out.tasks.push(`${code}: ${what}`);
  }

  if (points.length) {
    const title = `${docket.docketNoQtnNo}: BOM check – ${points.length} point(s) to settle before the offer`;
    await prisma.adminTask.updateMany({ where: { source: SOURCE, refTable: 'docket-party-name', refId: docket.id, status: 'OPEN', NOT: { title } }, data: { status: 'CLOSED', closedAt: new Date(), closedByName: 'BOM check auto fix (replaced by the newer list)' } });
    await openTaskOne(docket.id, docket.docketNoQtnNo, title, points.join('\n').slice(0, 8000), user);
  }
  await prisma.editLog.create({
    data: { tableName: 'bom_check_runs', recordId: runId, fieldName: 'auto_fix', oldValue: run.status, newValue: JSON.stringify({ fixed: out.fixed, tasks: out.tasks }).slice(0, 4000), ...auditUser(user) },
  });
  if (out.fixed.length) {
    out.rerun = true;
    const { runBomCheck } = await import('./run');
    await runBomCheck(run.docketId, { trigger: 'AUTO_FIX', triggerDetail: `Auto fix after run #${runId}: ${out.fixed.join('; ')}`.slice(0, 900), byName: user.name, force: true });
  }
  return out;
}

/** Daily backlog: the latest not-approved run of every docket (not lost / regret) gets its one auto-fix try. */
export async function autoFixBacklog(user: AuthUser, limit = 40) {
  const { DOCKET_NOT_CLOSED } = await import('@/modules/enquiry/server/autoLost');
  const runs = await prisma.$queryRaw<{ id: number; status: string }[]>(Prisma.sql`
    SELECT * FROM (SELECT DISTINCT ON (r.docket_id) r.id, r.status FROM bom_check_runs r
      WHERE r.superseded_by_id IS NULL AND ${DOCKET_NOT_CLOSED(Prisma.sql`r.docket_id`)} ORDER BY r.docket_id, r.id DESC) x
    WHERE x.status NOT LIKE 'APPROVED%'`);
  const out: AutoFixResult[] = [];
  for (const r of runs) {
    if (out.length >= limit) break;
    const res = await autoFixBomCheck(r.id, user).catch((e: Error) => ({ runId: r.id, fixed: [], tasks: [`error: ${e.message.slice(0, 100)}`], rerun: false }));
    if (res.fixed.length || res.tasks.length) out.push(res);
  }
  return { runs: out.length, fixed: out.reduce((a, r) => a + r.fixed.length, 0), tasks: out.reduce((a, r) => a + r.tasks.length, 0), detail: out };
}
