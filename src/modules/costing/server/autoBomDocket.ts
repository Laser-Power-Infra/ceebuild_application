import 'server-only';
import { prisma } from '@/lib/prisma';
import type { AuthUser } from '@/lib/auth/server';
import { normalizeDocketNo } from '@/lib/dockets';
import { GENERAL_NOTE_FINISH, generalNoteFinish, neverHdg } from '@/lib/finish';
import { noRuleReason } from '@/lib/costing/singlePiece';
import { holdBomChecks, releaseBomChecks } from '@/modules/bomCheck/server/trigger';
import { autoItemBom, type AutoBomResult } from './autoBom';
import { previewCosting, saveCosting } from './compute';

// Auto BOM of a whole docket (Puja 07-12-2026, CEE-000545: "BOM to auto run hona tha enquiry ke against as per IS
// standards; BOM run karke uske against apni drawing bana kar propose karna"). Without anyone opening a page:
//   1. one finish stated for all items in the enquiry's general note -> lines without a finish (source ENQUIRY);
//   2. every line without a BOM: plain section / single piece by section + length / repeat product (rules only);
//   3. draft costing of each new BOM; ONE BOM check of the docket for the whole batch (check requests are held
//      meanwhile – never one run / mail per line);
//   4. all pass -> the prices are applied and the existing offer flow proposes the offer (OFFER_AUTO_SEND decides;
//      off = logged "would send");
//   5. our drawing (Ceebuild drawing set: cover + part drawing per mark + cutting list) of each new BOM, attached to
//      the offer as "Our drawing (proposal)".
// Lines no rule can make keep a plain reason ("Assembly – BOM from drawing / library needed", "Bought-out – rate needed").
// Called after the intake / docket / item creation (best effort, never failing them) and by the job `auto-bom`.

export const AUTO_BOM_USER: AuthUser = { id: 0, username: 'auto-bom', name: 'Auto BOM (rules)', role: 'User' } as AuthUser;

export interface AutoBomLine {
  itemId: number;
  name: string | null;
  bomId: number | null;
  route: AutoBomResult['route'] | null;
  /** Ceebuild drawing set made for the BOM. */
  drawing: string | null;
  note: string;
}

export interface AutoBomDocketResult {
  docketId: number;
  docketNo: string | null;
  finish: { finish: string; items: number } | null;
  made: number;
  lines: AutoBomLine[];
  check: { runId: number | null; status: string; skipped: boolean } | null;
  applied: number;
  offerQueued: boolean;
}

const excluded = (i: { ourItemNot: string | null; ourItemName: string | null }) => [i.ourItemNot, i.ourItemName].some((v) => String(v ?? '').trim().toUpperCase() === 'NO');

/** Enquiry general text of a docket: intake subject, project, terms and notes (what the AI read from the mail). */
async function generalTexts(docketId: number): Promise<string[]> {
  const intakes = await prisma.enquiryIntake.findMany({ where: { docketId }, select: { subject: true, extracted: true } });
  const out: string[] = [];
  for (const it of intakes) {
    const x = (it.extracted ?? {}) as { project?: unknown; terms?: unknown; notes?: unknown };
    out.push(String(it.subject ?? ''), String(x.project ?? ''), String(x.terms ?? ''));
    if (Array.isArray(x.notes)) out.push(...x.notes.map((n) => String(n ?? '')));
  }
  return out.filter((t) => t.trim());
}

/** Finish from the general note on every line without one; logged per item. Returns the finish set and the count. */
async function applyGeneralFinish(docketId: number, items: { id: number; finish: string | null }[], user: AuthUser) {
  const open = items.filter((i) => !i.finish);
  if (!open.length) return null;
  const texts = await generalTexts(docketId);
  const f = generalNoteFinish(texts);
  if (!f) return null;
  const note = `${GENERAL_NOTE_FINISH}`;
  const names = new Map((await prisma.itemTable.findMany({ where: { id: { in: open.map((i) => i.id) } }, select: { id: true, itemNameParty: true } })).map((r) => [r.id, r.itemNameParty]));
  for (const it of open) {
    // Never HDG items (insulators, enamel plates, aluminium …) take their IS finish, not the blanket HDG (Puja 07-12-2026).
    const isNote = f === 'HDG' ? neverHdg(names.get(it.id)) : null;
    const r = await prisma.itemTable.updateMany({ where: { id: it.id, finish: null }, data: isNote ? { finish: 'OTHER', finishSource: 'ENQUIRY', finishNote: `${isNote} (${note}: HDG not applicable)` } : { finish: f, finishSource: 'ENQUIRY', finishNote: note } });
    if (!r.count) continue;
    await prisma.editLog.create({
      data: { tableName: 'iteam-table', recordId: it.id, fieldName: 'finish', oldValue: null, newValue: isNote ? `OTHER (ENQUIRY – ${isNote})` : `${f} (ENQUIRY – ${note})`, userId: user.id || null, userName: user.name },
    });
  }
  return { finish: f, items: open.length };
}

/** Our drawing set for an auto-made BOM (DRAFT BOM allowed: a proposal); one per BOM, never fails the batch. */
async function proposalDrawing(bomId: number, itemId: number, user: AuthUser): Promise<string | null> {
  try {
    const have = await prisma.fabDrawingSet.findFirst({ where: { itemBomId: bomId }, select: { drawingNo: true, rev: true } });
    if (have) return `${have.drawingNo} Rev ${have.rev}`;
    const { generateFabDrawings } = await import('@/modules/fabdrawings/server/generate');
    // Item code per enquiry line, so two lines of a docket never share (and overwrite) one drawing no.
    const r = await generateFabDrawings(bomId, { itemCode: `I${itemId.toString(36).toUpperCase()}`, allowDraft: true, changeNote: 'Proposal drawing of the automatic BOM (offer stage)' }, user);
    return `${r.drawingNo} Rev ${r.rev}`;
  } catch (e) {
    console.error(`[auto BOM] drawing of BOM ${bomId} failed`, (e as Error).message);
    return null;
  }
}

const runningDockets = new Set<number>();

/**
 * Auto BOM for every enquiry line of a docket (see the header). `work` runs inside the check hold after the BOMs are
 * made (the enquiry draft costing uses it); without it each new BOM gets a draft costing. Never throws.
 */
export async function autoBomDocket(
  docketId: number,
  opts: {
    user?: AuthUser;
    why?: string;
    /** Lines that take their BOM elsewhere (library drawing of the enquiry intake). */
    skipItems?: Set<number>;
    /** Runs inside the hold after the BOMs are made, with every line tried (made ones carry bomId). */
    work?: (lines: AutoBomLine[]) => Promise<void>;
    /** Wait for our drawings (job) instead of making them in the background (intake / docket creation). */
    awaitDrawings?: boolean;
  } = {},
): Promise<AutoBomDocketResult | null> {
  if (runningDockets.has(docketId)) return null;
  runningDockets.add(docketId);
  const user = opts.user ?? AUTO_BOM_USER;
  const why = opts.why ?? 'auto BOM';
  holdBomChecks(docketId);
  let held = true;
  try {
    const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { docketNoQtnNo: true } });
    const no = docket?.docketNoQtnNo ? normalizeDocketNo(docket.docketNoQtnNo) : null;
    if (!no) return null;
    const items = (await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: no, mode: 'insensitive' } }, orderBy: { id: 'asc' }, select: { id: true, itemNameParty: true, finish: true, ourItemNot: true, ourItemName: true } })).filter((i) => !excluded(i));
    const finish = await applyGeneralFinish(docketId, items, user);
    const withBom = new Set((await prisma.itemBom.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, select: { itemId: true } })).map((b) => b.itemId));
    const lines: AutoBomLine[] = [];
    for (const it of items) {
      if (withBom.has(it.id) || opts.skipItems?.has(it.id)) continue;
      const r = await autoItemBom(it.id, user, { batch: true });
      lines.push({
        itemId: it.id,
        name: it.itemNameParty,
        bomId: r?.bomId || null,
        route: r?.route ?? null,
        drawing: null,
        note: r ? r.note : noRuleReason(it.itemNameParty),
      });
    }
    const made = lines.filter((l) => l.bomId);
    if (opts.work) await opts.work(lines);
    else
      for (const l of made) {
        try {
          await saveCosting(l.bomId!, { apply: false, note: `Auto: ${why} (draft)` }, user);
        } catch (e) {
          l.note += ` Costing not saved: ${(e as Error).message.slice(0, 200)}`;
        }
      }
    held = false;
    const asked = releaseBomChecks(docketId) ?? [];
    const result: AutoBomDocketResult = { docketId, docketNo: no, finish, made: made.length, lines, check: null, applied: 0, offerQueued: false };
    if (!made.length && !finish && !asked.length) return result;

    // ONE check for the batch (skipOffer: the prices are applied first, then the offer flow runs once).
    const { runBomCheck } = await import('@/modules/bomCheck/server/run');
    const detail = [`${why}: ${made.length} BOM(s) made by rule${finish ? `, finish ${finish.finish} from the enquiry general note on ${finish.items} line(s)` : ''}`, ...asked].join(' | ').slice(0, 2000);
    const run = await runBomCheck(docketId, { trigger: made.length ? 'BOM_CREATED' : 'BOM_CHANGED', triggerDetail: detail, byName: user.name, skipOffer: true });
    result.check = { runId: run.runId, status: run.status, skipped: run.skipped };

    if (run.status === 'APPROVED_AUTO' && made.length) {
      holdBomChecks(docketId);
      held = true;
      for (const l of made) {
        try {
          const pv = await previewCosting(l.bomId!, {});
          if (!pv.result.checks.ok) {
            l.note += ` Price not applied: ${pv.result.checks.messages.slice(0, 2).join(' ')}`;
            continue;
          }
          await saveCosting(l.bomId!, { apply: true, note: `Auto: ${why} – BOM check passed` }, user);
          result.applied++;
        } catch (e) {
          l.note += ` Price not applied: ${(e as Error).message.slice(0, 200)}`;
        }
      }
      held = false;
      releaseBomChecks(docketId);
    }
    if (run.status === 'APPROVED_AUTO') {
      // The applied prices change the BOM version: the final check (passes again, no mail) starts the offer flow.
      const fin = result.applied ? await runBomCheck(docketId, { trigger: 'COSTING_APPLIED', triggerDetail: `${why}: ${result.applied} price(s) applied after the check passed`, byName: user.name }) : null;
      if (fin && !fin.skipped) result.offerQueued = true;
      else if (!run.skipped && run.runId) {
        const { queueOffer } = await import('@/modules/offer/server/send');
        queueOffer(docketId, run.runId, 'AUTO', user.name);
        result.offerQueued = true;
      }
    }
    // Our drawing for each new BOM (rules only, no AI); in the background unless the caller waits (job).
    const drawAll = async () => {
      for (const l of made) l.drawing = await proposalDrawing(l.bomId!, l.itemId, user);
    };
    if (opts.awaitDrawings) await drawAll();
    else void drawAll().catch((e) => console.error(`[auto BOM] drawings of docket ${docketId} failed`, e));
    return result;
  } catch (e) {
    console.error(`[auto BOM] docket ${docketId} failed`, e);
    return null;
  } finally {
    if (held) releaseBomChecks(docketId);
    runningDockets.delete(docketId);
  }
}

/** Same, by docket no. (intake / docket / item creation). */
export async function autoBomDocketNo(docketNo: string | null | undefined, opts: Parameters<typeof autoBomDocket>[1] = {}) {
  const no = docketNo ? normalizeDocketNo(docketNo) : null;
  if (!no) return null;
  const d = await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: { equals: no, mode: 'insensitive' } }, select: { id: true } });
  return d ? autoBomDocket(d.id, opts) : null;
}

/**
 * Job `auto-bom`: open enquiries (no outcome yet – PO / Lost / Regret close them) whose docket has a line without a BOM,
 * or a line without a finish; the batch above per docket. Rules only, no AI; one check per docket that changed.
 */
export async function runAutoBomJob(): Promise<{ dockets: number; made: number; checks: number; results: { docketNo: string | null; made: number; status: string | null }[] }> {
  const intakes = await prisma.enquiryIntake.findMany({ where: { outcome: null, docketId: { not: null } }, select: { docketId: true }, distinct: ['docketId'], orderBy: { docketId: 'desc' } });
  const ids = intakes.map((i) => i.docketId!).filter(Boolean);
  const results: { docketNo: string | null; made: number; status: string | null }[] = [];
  let made = 0;
  let checks = 0;
  for (const id of ids) {
    const d = await prisma.dockerPartyName.findUnique({ where: { id }, select: { docketNoQtnNo: true } });
    if (!d?.docketNoQtnNo) continue;
    const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: normalizeDocketNo(d.docketNoQtnNo), mode: 'insensitive' } }, select: { id: true, finish: true } });
    if (!items.length) continue;
    const bomItems = new Set((await prisma.itemBom.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, select: { itemId: true } })).map((b) => b.itemId));
    if (bomItems.size === items.length && items.every((i) => i.finish)) continue;
    const r = await autoBomDocket(id, { why: 'job auto-bom', awaitDrawings: true });
    if (!r) continue;
    made += r.made;
    if (r.check) checks++;
    if (r.made || r.check) results.push({ docketNo: r.docketNo, made: r.made, status: r.check?.status ?? null });
  }
  return { dockets: ids.length, made, checks, results };
}
