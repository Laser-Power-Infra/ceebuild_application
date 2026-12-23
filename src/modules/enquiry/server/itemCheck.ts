import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { normalizeDocketNo } from '@/lib/dockets';
import { detectFinish } from '@/lib/finish';
import { decideItems, itemPrompt, ITEM_SCHEMA, type ItemReading } from '@/lib/ai/doubleValidate';
import { doubleChecksReady, inputHash, NONE, readerA, readerB, readerC, saveCheck, storedCheck, type Reading } from '@/modules/aiGuard/server/twoReaders';

// Enquiry items identified by two AI readers (Puja 23-12-2026: "enquiry m item identification bhi double ai validation rule
// use kro"). The mail reading gave a first answer; two separate readers now name each line again from its wording only
// (our item, the approved drawing it is, the section). Agreed = used for the BOM; not agreed = no drawing BOM is taken
// for the line and the offer waits. A name already on the item is never changed.

const BY = 'Auto – double check (two AI readers)';
type RawItem = { description?: string | null; ourItem?: string | null; libraryType?: string | null };
const same = (a: string | null | undefined, b: string | null | undefined) => String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase();

export async function checkEnquiryItems(intakeId: number): Promise<{ result: string; summary: string } | null> {
  if (process.env.NODE_TEST_CONTEXT || !(await doubleChecksReady())) return null;
  const intake = await prisma.enquiryIntake.findUnique({ where: { id: intakeId } });
  const docket = intake?.docketId ? await prisma.dockerPartyName.findUnique({ where: { id: intake.docketId }, select: { docketNoQtnNo: true } }) : null;
  if (!intake || !docket?.docketNoQtnNo) return null;
  const items = await prisma.itemTable.findMany({ where: { docketNoQtnNo: normalizeDocketNo(docket.docketNoQtnNo) }, orderBy: { id: 'asc' }, select: { id: true, itemNameParty: true, uom: true, qty: true, ourItemName: true, finish: true } });
  const lines = items.filter((i) => i.itemNameParty?.trim()).slice(0, 60).map((i) => ({ itemId: i.id, text: i.itemNameParty!.trim().slice(0, 600), unit: i.uom, qty: i.qty }));
  if (!lines.length) return null;
  const hash = inputHash(lines);
  const old = await storedCheck('ITEM', intakeId, hash);
  if (old) return { result: old.result, summary: old.summary ?? '' };

  const { mappingLists } = await import('./intake');
  const { ourItems, libraryTypes } = await mappingLists();
  const ask = { prompt: itemPrompt(lines, ourItems, libraryTypes), schema: ITEM_SCHEMA, purpose: 'enquiry_item_double_check', refTable: 'enquiry_intakes', refId: intakeId };
  const [a, b] = await Promise.all([readerA<ItemReading>(ask), readerB<ItemReading>(ask)]);
  let c: Reading<ItemReading> = NONE;
  let d = decideItems(lines, a.r, b.r, null, ourItems, libraryTypes);
  if (d.result === 'FAIL') {
    c = await readerC<ItemReading>(ask);
    d = decideItems(lines, a.r, b.r, c.r, ourItems, libraryTypes);
  }
  const changed: string[] = [];
  if (d.result !== 'NO_READ') {
    const raw = (intake.extracted ?? {}) as { items?: RawItem[] };
    const rawItems = (raw.items ?? []).map((x) => ({ ...x }));
    for (const x of d.items) {
      const it = items.find((i) => i.id === x.itemId)!;
      // The mail line of this item (same place in the list and the item still carries its wording).
      const idx = items.indexOf(it);
      const src = rawItems[idx]?.description && String(it.itemNameParty).startsWith(String(rawItems[idx].description).trim().slice(0, 60)) ? rawItems[idx] : null;
      // Only a blank name is filled – a name already on the item is never replaced (CEE-000550, 23-12-2026: "Fabricated
      // Structures" became "MS Sections" and the finish check read it as black); nor one whose wording names another finish.
      const finishOf = x.ourItem ? detectFinish(x.ourItem) : null;
      if (x.ourItem && !it.ourItemName?.trim() && !(finishOf && it.finish && finishOf !== it.finish)) {
        await prisma.itemTable.update({ where: { id: it.id }, data: { ourItemName: x.ourItem } });
        await prisma.editLog.create({ data: { tableName: 'item-table', recordId: it.id, fieldName: 'our_item_name', oldValue: it.ourItemName, newValue: `${x.ourItem} – ${BY}`, userName: BY } });
        changed.push(`${it.itemNameParty?.slice(0, 40)}: ${it.ourItemName ?? '–'} -> ${x.ourItem}`);
        if (src) src.ourItem = x.ourItem;
      }
      // The approved drawing decides the BOM: only one both readers name is used.
      const lib = x.libraryType ?? null;
      if (src && !same(src.libraryType, lib)) {
        changed.push(`${it.itemNameParty?.slice(0, 40)}: drawing type ${src.libraryType ?? '–'} -> ${lib ?? 'none (not agreed / none)'}`);
        src.libraryType = lib;
      }
    }
    if (changed.length) {
      await prisma.enquiryIntake.update({ where: { id: intakeId }, data: { extracted: { ...raw, items: rawItems } as unknown as Prisma.InputJsonValue } });
      await prisma.editLog.create({ data: { tableName: 'enquiry_intakes', recordId: intakeId, fieldName: 'items', oldValue: null, newValue: changed.join('; ').slice(0, 4000), userName: BY } });
    }
  }
  await saveCheck({ kind: 'ITEM', refId: intakeId, hash, result: d.result, summary: d.summary, diffs: d.items.filter((i) => i.open.length), outcome: { items: d.items, changed }, a, b, c, by: BY });
  return { result: d.result, summary: d.summary };
}

/** Why the offer waits for the item check (null = nothing against it: agreed, or the docket did not come by mail). */
export async function itemCheckBlocker(docketId: number): Promise<string | null> {
  if (process.env.NODE_TEST_CONTEXT || !(await doubleChecksReady())) return null;
  const intake = await prisma.enquiryIntake.findFirst({ where: { docketId, classification: 'ENQUIRY' }, orderBy: { id: 'desc' }, select: { id: true } });
  if (!intake) return null;
  const r = await checkEnquiryItems(intake.id);
  return r && r.result !== 'PASS' ? `Item identification: ${r.summary}` : null;
}
