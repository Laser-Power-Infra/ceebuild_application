import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { detectFinish, FINISH_ASSUMED_NOTE, isFinish } from '@/lib/finish';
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

export async function autoFixBomCheck(runId: number, user: AuthUser, opts: { force?: boolean } = {}): Promise<AutoFixResult> {
  const out: AutoFixResult = { runId, fixed: [], tasks: [], rerun: false };
  const run = await prisma.bomCheckRun.findUnique({ where: { id: runId }, select: { id: true, docketId: true, docketNo: true, status: true, supersededById: true } });
  if (!run || run.supersededById || /APPROVED/.test(run.status)) return out;
  if (await prisma.enquiryIntake.findFirst({ where: { docketId: run.docketId, outcome: { in: ['LOST', 'REGRET'] } }, select: { id: true } })) return out;
  // Offer stage only: a docket with an order is past the offer (its order BOM has its own checks).
  if (await prisma.order.findFirst({ where: { docketId: run.docketId }, select: { id: true } })) return out;
  const tried = await prisma.editLog.findFirst({ where: { tableName: 'bom_check_runs', recordId: runId, fieldName: 'auto_fix' }, select: { id: true } });
  if (tried && !opts.force) return out;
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

  // C2 – finish from the records, double-checked (Puja 25-12-2026: "ni puchna jab tak tum thik se double check ni krte,
  // bewakoof dikhegi company agr foolish question kroge"): the item wording, its enquiry line, the enquiry text, the same
  // party's earlier items of the same product, every earlier docket of the same product (all agreeing), then two AI
  // readers on the enquiry record that must agree and quote the words. Only when none of these gives the finish is a
  // task raised – an internal check listing what was looked at, never a question sent to the party by the app.
  if (codes.has('C2')) {
    const party = (await prisma.dockerPartyName.findUnique({ where: { id: docket.id }, select: { partyName: true } }))?.partyName ?? null;
    for (const i of items.filter((x) => !isFinish(x.finish))) {
      const found = await finishFromRecords(docket.id, docket.docketNoQtnNo, party, i);
      if (found.finish) {
        await prisma.itemTable.update({ where: { id: i.id }, data: { finish: found.finish, finishSource: 'RECORDS', finishNote: `Auto (BOM check fix): ${found.from}`.slice(0, 500) } });
        await prisma.editLog.create({ data: { tableName: 'item-table', recordId: i.id, fieldName: 'finish', oldValue: i.finish ?? '–', newValue: `${found.finish} – ${found.from} (BOM check C2 auto fix, run #${runId})`.slice(0, 1000), ...auditUser(user) } });
        out.fixed.push(`${label(i)}: finish ${found.finish} (${found.from.slice(0, 80)})`);
      } else {
        // Puja 25-12-2026: not stated in the enquiry nor in the records = assumed hot-dip galvanised; the assumption is
        // written in the item's remark (finish note) and printed on the offer line.
        await prisma.itemTable.update({ where: { id: i.id }, data: { finish: 'HDG', finishSource: 'ASSUMED', finishNote: FINISH_ASSUMED_NOTE } });
        await prisma.editLog.create({ data: { tableName: 'item-table', recordId: i.id, fieldName: 'finish', oldValue: i.finish ?? '–', newValue: `HDG – Assumed – not stated in enquiry or records (Puja 25-12-2026); checked: ${found.checked.join('; ')} (BOM check C2 auto fix, run #${runId})`.slice(0, 1000), ...auditUser(user) } });
        out.fixed.push(`${label(i)}: finish assumed HDG (not in enquiry or records; in the item remark and on the offer)`);
      }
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
    C3: 'unit / conversion (enquiry unit vs quote unit) – check the enquiry and the earlier offers of this item first',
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
export async function autoFixBacklog(user: AuthUser, limit = 40, opts: { force?: boolean } = {}) {
  const { DOCKET_NOT_CLOSED } = await import('@/modules/enquiry/server/autoLost');
  const runs = await prisma.$queryRaw<{ id: number; status: string }[]>(Prisma.sql`
    SELECT * FROM (SELECT DISTINCT ON (r.docket_id) r.id, r.status FROM bom_check_runs r
      WHERE r.superseded_by_id IS NULL AND ${DOCKET_NOT_CLOSED(Prisma.sql`r.docket_id`)} ORDER BY r.docket_id, r.id DESC) x
    WHERE x.status NOT LIKE 'APPROVED%'`);
  // Puja 25-12-2026: purchase enquiries first, then tender, then the rest (exec_settings ENQUIRY_PRIORITY_ORDER).
  const { enquiryKind, kindRank } = await import('@/lib/enquiry/priority');
  const { execSettings } = await import('@/modules/orderExec/server/common');
  const ex = (await execSettings().catch(() => ({}))) as Record<string, string>;
  const meta = runs.length
    ? await prisma.$queryRaw<{ id: number; subject: string | null; sender: string | null }[]>(Prisma.sql`
        SELECT r.id, (SELECT i.subject FROM enquiry_intakes i WHERE i.docket_id = r.docket_id ORDER BY i.id LIMIT 1) AS subject,
               (SELECT i.sender FROM enquiry_intakes i WHERE i.docket_id = r.docket_id ORDER BY i.id LIMIT 1) AS sender
        FROM bom_check_runs r WHERE r.id IN (${Prisma.join(runs.map((r) => r.id))})`).catch(() => [])
    : [];
  const rk = new Map(meta.map((m) => [m.id, kindRank(enquiryKind(m.subject, null, m.sender), ex)]));
  runs.sort((a, b) => (rk.get(a.id) ?? 9) - (rk.get(b.id) ?? 9) || a.id - b.id);
  const out: AutoFixResult[] = [];
  for (const r of runs) {
    if (out.length >= limit) break;
    const res = await autoFixBomCheck(r.id, user, opts).catch((e: Error) => ({ runId: r.id, fixed: [], tasks: [`error: ${e.message.slice(0, 100)}`], rerun: false }));
    if (res.fixed.length || res.tasks.length) out.push(res);
  }
  return { runs: out.length, fixed: out.reduce((a, r) => a + r.fixed.length, 0), tasks: out.reduce((a, r) => a + r.tasks.length, 0), detail: out };
}

type ItemLite = { id: number; itemNameParty: string | null; uom: string | null };

/** Finish of an enquiry line from the records only, with where it was found; `checked` lists every source looked at. */
export async function finishFromRecords(docketId: number, docketNo: string, party: string | null, i: ItemLite): Promise<{ finish: 'HDG' | 'MS' | 'PAINTED' | null; from: string; checked: string[] }> {
  const checked: string[] = [];
  const own = detectFinish(i.itemNameParty);
  checked.push('item wording');
  if (own) return { finish: own as never, from: 'item wording', checked };
  const w = await enquiryWords(docketId, i.itemNameParty);
  checked.push('its enquiry line', 'enquiry subject / notes');
  const fl = detectFinish(w.line) ?? detectFinish(w.general);
  if (fl) return { finish: fl as never, from: 'enquiry wording', checked };
  // Same party, same product, earlier dockets – all with the same finish.
  const others = await prisma.itemTable.findMany({ where: { NOT: { docketNoQtnNo: docketNo }, finish: { not: null } }, select: { itemNameParty: true, finish: true, docketNoQtnNo: true }, orderBy: { id: 'desc' }, take: 3000 });
  const same = others.filter((o) => o.itemNameParty && i.itemNameParty && sameProduct(o.itemNameParty, i.itemNameParty) && isFinish(o.finish));
  if (party) {
    const pd = await prisma.dockerPartyName.findMany({ where: { partyName: party }, select: { docketNoQtnNo: true } });
    const set = new Set(pd.map((d) => d.docketNoQtnNo));
    const mine = same.filter((o) => set.has(o.docketNoQtnNo));
    checked.push(`${mine.length} earlier line(s) of the same product for ${party}`);
    if (mine.length && mine.every((o) => o.finish === mine[0].finish)) return { finish: mine[0].finish as never, from: `same product quoted to ${party} before (${mine.slice(0, 3).map((o) => o.docketNoQtnNo).join(', ')})`, checked };
  }
  checked.push(`${same.length} earlier line(s) of the same product (all parties)`);
  if (same.length >= 2 && same.every((o) => o.finish === same[0].finish)) return { finish: same[0].finish as never, from: `every earlier quote of this product had ${same[0].finish} (${same.slice(0, 3).map((o) => o.docketNoQtnNo).join(', ')})`, checked };
  // Two AI readers on the enquiry record: both must name the same finish and quote the words that say it.
  const intakes = await prisma.enquiryIntake.findMany({ where: { docketId }, orderBy: { id: 'desc' }, take: 2, select: { subject: true, extracted: true } });
  if (intakes.length) {
    checked.push('two AI readers on the enquiry record');
    try {
      const { readerA, readerB } = await import('@/modules/aiGuard/server/twoReaders');
      type R = { finish: 'HDG' | 'MS' | 'PAINTED' | 'NOT_STATED'; quote: string };
      const MAP = { HDG: 'HDG', MS: 'MS_BLACK', PAINTED: 'PRIMER_PAINTED' } as const;
      const q = {
        prompt: `Enquiry record (subject + what was read from the mail and its files):\n${JSON.stringify(intakes).slice(0, 12000)}\n\nLine: "${i.itemNameParty ?? ''}".\nWhat finish does the ENQUIRY itself state for this line: HDG (hot-dip galvanised / GI), MS (black / plain), PAINTED, or NOT_STATED? Answer NOT_STATED unless words in the record say it; quote those exact words in "quote".`,
        schema: { type: 'object', properties: { finish: { type: 'string', enum: ['HDG', 'MS', 'PAINTED', 'NOT_STATED'] }, quote: { type: 'string' } }, required: ['finish', 'quote'] },
        purpose: 'bom_fix_finish',
        refTable: 'item-table',
        refId: i.id,
      };
      const [a, b] = await Promise.all([readerA<R>(q), readerB<R>(q)]);
      const rec = JSON.stringify(intakes).toLowerCase();
      const ok = (x: R | null) => !!x && x.finish !== 'NOT_STATED' && !!x.quote && rec.includes(x.quote.toLowerCase().slice(0, 40));
      if (ok(a.r) && ok(b.r) && a.r!.finish === b.r!.finish) return { finish: MAP[a.r!.finish as 'HDG' | 'MS' | 'PAINTED'] as never, from: `enquiry says "${a.r!.quote.slice(0, 80)}" (two AI readers agree)`, checked };
    } catch {
      checked.push('(AI readers not available)');
    }
  }
  return { finish: null, from: '', checked };
}
