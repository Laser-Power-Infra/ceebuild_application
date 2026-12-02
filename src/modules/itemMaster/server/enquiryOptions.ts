import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { toNum } from '@/lib/bom/parse';
import { enquiryOptions, roughCostPerSet, setWeight, type DrawingOption, type OptionDrawing, type UtilityRule } from '@/lib/itemMaster/rules';
import { createBomFromDrawing } from '@/modules/costing/server/itemBom';
import { allRates } from '@/modules/costing/server/master';
import { itemSettings, toMasterLines } from './items';

// Pre-approved drawing options on every enquiry (Puja 01-12-2026 §6): per enquiry item the approved
// drawings for item + utility + state with drawing / rev, approval ref, BOM wt per set, marks, orders
// supplied, complaints, rough cost per set at today's rates and the differences. The chosen option's BOM
// goes into costing (createBomFromDrawing, as the costing page does); none fits = new BOM (enters the master
// once confirmed); mandatory utility without an option = "subject to approval" or "regret".

export const CHOICES = ['DRAWING', 'NEW_BOM', 'SUBJECT_TO_APPROVAL', 'REGRET'] as const;
export type Choice = (typeof CHOICES)[number];
export const CHOICE_LABEL: Record<Choice, string> = { DRAWING: 'Approved drawing', NEW_BOM: 'New BOM (enters the item master)', SUBJECT_TO_APPROVAL: 'Quote subject to approval', REGRET: 'Regret' };

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export interface ItemOptions {
  itemId: number;
  name: string | null;
  itemType: string | null;
  qty: string | null;
  uom: string | null;
  finish: string | null;
  options: DrawingOption[];
  mandatory: UtilityRule | null;
  flag: string | null;
  choice: { choice: string; drawingId: number | null; itemBomId: number | null; note: string | null; by: string | null; at: string } | null;
  hasBom: boolean;
}

async function context(intakeId: number) {
  const intake = await prisma.enquiryIntake.findUnique({ where: { id: intakeId } });
  if (!intake) throw new UserError('Enquiry not found.');
  const docket = intake.docketId ? await prisma.dockerPartyName.findUnique({ where: { id: intake.docketId } }) : null;
  const items = intake.docketNo ? await prisma.itemTable.findMany({ where: { docketNoQtnNo: intake.docketNo }, orderBy: { id: 'asc' } }) : [];
  const meta = await prisma.enquiryMeta.findUnique({ where: { intakeId } });
  const ex = (intake.extracted ?? {}) as { utility?: string; state?: string; deliveryState?: string; items?: { libraryType?: string | null }[] };
  return {
    intake,
    docket,
    items,
    raw: ex,
    utility: docket?.utility || ex.utility || null,
    states: [meta?.stateName ?? null, docket?.deliveryState ?? null, docket?.state ?? null, ex.deliveryState ?? null, ex.state ?? null],
  };
}

async function optionDrawings(): Promise<{ drawings: (OptionDrawing & { estCostGalv: number | null })[] }> {
  const [rows, sections, rates, codes] = await Promise.all([
    prisma.approvedDrawing.findMany({ where: { status: 'APPROVED' }, include: { lines: { orderBy: { rowNo: 'asc' } } } }),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true } }),
    allRates(),
    prisma.bomItemRevision.findMany({ where: { drawingId: { not: null }, status: 'CURRENT' }, select: { drawingId: true, bomItem: { select: { itemCode: true, deletedAt: true } } } }),
  ]);
  const gtp = new Map(sections.map((s) => [s.sectionKey, s.kgPerM.toNumber()]));
  const ids = rows.map((d) => d.id);
  const boms = ids.length ? await prisma.itemBom.findMany({ where: { drawingId: { in: ids }, docketId: { not: null } }, select: { drawingId: true, docketId: true } }) : [];
  const orders = boms.length ? await prisma.order.findMany({ where: { docketId: { in: [...new Set(boms.map((b) => b.docketId!))] } }, select: { id: true, docketId: true } }) : [];
  const complaints = orders.length ? await prisma.complaint.findMany({ where: { orderId: { in: orders.map((o) => o.id) }, deletedAt: null }, select: { orderId: true } }) : [];
  const today = new Date().toISOString().slice(0, 10);
  return {
    drawings: rows.map((d) => {
      const lines = toMasterLines(d.lines);
      const dockets = new Set(boms.filter((b) => b.drawingId === d.id).map((b) => b.docketId));
      const ord = orders.filter((o) => dockets.has(o.docketId)).map((o) => o.id);
      return {
        id: d.id,
        utility: d.utility,
        state: d.state,
        itemType: d.itemType,
        status: d.status,
        drawingNo: d.drawingNo,
        revision: d.revision,
        approvalLetterNo: d.approvalLetterNo,
        approvalDate: ymd(d.approvalDate),
        setWtKg: setWeight(lines, gtp),
        marks: new Set(lines.map((l) => l.markNo).filter(Boolean)).size || lines.length,
        ordersSupplied: ord.length,
        complaints: complaints.filter((c) => c.orderId !== null && ord.includes(c.orderId)).length,
        // Black (MS) and galvanised rough cost; the enquiry item's finish picks which one is shown.
        estCostPerSet: roughCostPerSet(lines, gtp, rates, today, false),
        estCostGalv: roughCostPerSet(lines, gtp, rates, today, true),
        itemCode: codes.find((c) => c.drawingId === d.id && !c.bomItem.deletedAt)?.bomItem.itemCode ?? null,
      };
    }),
  };
}

export async function enquiryDrawingOptions(intakeId: number): Promise<{ utility: string | null; states: string[]; items: ItemOptions[] }> {
  const ctx = await context(intakeId);
  const [{ drawings }, rules, s, choices, boms] = await Promise.all([
    optionDrawings(),
    prisma.utilityDrawingRule.findMany({ where: { deletedAt: null } }),
    itemSettings(),
    prisma.enquiryDrawingChoice.findMany({ where: { intakeId } }),
    ctx.items.length ? prisma.itemBom.findMany({ where: { itemId: { in: ctx.items.map((i) => i.id) } }, select: { itemId: true } }) : [],
  ]);
  const ur: UtilityRule[] = rules.map((r) => ({ utility: r.utility, stateName: r.stateName, mandatory: r.mandatory, active: r.active }));
  return {
    utility: ctx.utility,
    states: [...new Set(ctx.states.filter((x): x is string => !!x))],
    items: ctx.items.map((it, i) => {
      const itemType = ctx.raw.items?.[i]?.libraryType?.trim() || it.ourItemName || it.typeOfItem || null;
      const perSet = /^(set|sets|no|nos|no\.|each)$/i.test(String(it.uom ?? '').trim());
      const enquiryWtKg = perSet ? toNum(it.unitWtOfMemberKg) ?? toNum(it.weightPerPiece) : null;
      const galv = it.finish === 'HDG';
      const r = enquiryOptions(drawings, { itemType, name: it.itemNameParty, utility: ctx.utility, states: ctx.states, enquiryWtKg }, ur, s.optionWtDiffPct);
      const c = choices.find((x) => x.itemId === it.id);
      return {
        itemId: it.id,
        name: it.itemNameParty || it.ourItemName,
        itemType,
        qty: it.qty,
        uom: it.uom,
        finish: it.finish,
        options: r.options.slice(0, 10).map((o) => {
          const { estCostGalv, ...d } = o.drawing;
          return { ...o, drawing: { ...d, estCostPerSet: galv ? estCostGalv : d.estCostPerSet } };
        }),
        mandatory: r.mandatory,
        flag: r.flag,
        choice: c ? { choice: c.choice, drawingId: c.drawingId, itemBomId: c.itemBomId, note: c.note, by: c.chosenByName, at: c.chosenAt.toISOString() } : null,
        hasBom: boms.some((b) => b.itemId === it.id),
      };
    }),
  };
}

/**
 * Records the option for one enquiry item. DRAWING: must be one of the listed options (mandatory utility
 * respected); its BOM is created on the item (DRAFT, to be checked) and goes into costing. NEW_BOM: a new
 * BOM is made on the costing page and enters the master when confirmed. SUBJECT_TO_APPROVAL / REGRET: only
 * where the utility is mandatory and no approved drawing exists; a note is required.
 */
export async function chooseEnquiryOption(intakeId: number, itemId: number, choice: string, drawingId: number | null, note: string, user: AuthUser) {
  if (!(CHOICES as readonly string[]).includes(choice)) throw new UserError('Unknown choice.');
  const data = await enquiryDrawingOptions(intakeId);
  const it = data.items.find((x) => x.itemId === itemId);
  if (!it) throw new UserError('Item not on this enquiry.');
  let itemBomId: number | null = null;
  let bomItemId: number | null = null;
  let revId: number | null = null;
  if (choice === 'DRAWING') {
    const opt = it.options.find((o) => o.drawing.id === drawingId);
    if (!opt) throw new UserError(it.mandatory ? `${it.mandatory.utility} is state-specific mandatory: only its own approved drawings can be used.` : 'Pick one of the listed drawings.');
    const r = await createBomFromDrawing(itemId, opt.drawing.id, it.itemType, user);
    itemBomId = r.id;
    const rev = await prisma.bomItemRevision.findFirst({ where: { drawingId: opt.drawing.id, status: 'CURRENT', bomItem: { deletedAt: null } }, orderBy: { id: 'desc' } });
    if (rev) {
      bomItemId = rev.bomItemId;
      revId = rev.id;
      const intake = await prisma.enquiryIntake.findUnique({ where: { id: intakeId }, select: { docketId: true } });
      await prisma.bomItemUse.upsert({
        where: { bomItemId_itemId: { bomItemId: rev.bomItemId, itemId } },
        create: { bomItemId: rev.bomItemId, revId: rev.id, itemId, docketId: intake?.docketId ?? null, itemBomId, source: 'ENQUIRY_OPTION', createdByName: user.name },
        update: { revId: rev.id, itemBomId },
      });
    }
  } else if (choice === 'SUBJECT_TO_APPROVAL' || choice === 'REGRET') {
    if (!it.flag) throw new UserError('"Subject to approval" / "Regret" is only for a mandatory utility without an approved drawing.');
    if (!note.trim()) throw new UserError('Give the note for the offer (what is subject to approval / why regret).');
  }
  const old = await prisma.enquiryDrawingChoice.findUnique({ where: { intakeId_itemId: { intakeId, itemId } } });
  const row = { choice, drawingId: choice === 'DRAWING' ? drawingId : null, bomItemId, revId, itemBomId, note: note.trim().slice(0, 500) || null, chosenByName: user.name, chosenAt: new Date() };
  const saved = await prisma.enquiryDrawingChoice.upsert({ where: { intakeId_itemId: { intakeId, itemId } }, create: { intakeId, itemId, ...row }, update: row });
  await prisma.editLog.create({
    data: { tableName: 'enquiry_drawing_choices', recordId: saved.id, fieldName: 'choice', oldValue: old ? JSON.stringify({ choice: old.choice, drawingId: old.drawingId }) : null, newValue: JSON.stringify({ choice, drawingId, itemBomId, note: row.note }), ...auditUser(user) },
  });
  return { itemBomId };
}
