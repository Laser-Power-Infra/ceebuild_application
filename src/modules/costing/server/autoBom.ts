import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { familyOf } from '@/lib/costing/calc';
import { plainSectionOf } from '@/lib/costing/plainSection';
import { createBomFromLines } from './itemBom';
import { previewCosting, saveCosting } from './compute';
import { productWords, sameProduct, unitFamily } from '@/lib/costing/productMatch';

export interface AutoBomResult {
  bomId: number;
  section: string;
  applied: boolean;
  note: string;
}

/**
 * Plain section supply (Puja 02-12-2026, CEE-000541): when the BOM page of an item that is just a rolled
 * section ("GI Flat 65X12 mm" per m / kg / MT) opens with no BOM, the BOM is made automatically – 1 m of the
 * section, cutting only, finish from the item – then the BOM check runs and the costing is saved; the price is
 * applied when the check passes (Approved – auto), else it waits for Puja like any other BOM.
 * A section with a standard kg/m but not yet on the RM purchase list is added to it (its family RM rate
 * applies), logged in edit_logs. Returns null when nothing was done.
 */
export async function autoPlainSectionBom(itemId: number, user: AuthUser): Promise<AutoBomResult | null> {
  const item = await prisma.itemTable.findUnique({ where: { id: itemId }, select: { id: true, itemNameParty: true, uom: true, docketNoQtnNo: true } });
  if (!item) return null;
  const plain = plainSectionOf(item.itemNameParty, item.uom);
  if (!plain) return null;
  if (await prisma.itemBom.findFirst({ where: { itemId }, select: { id: true } })) return null;

  // Standard weight must exist (section master) – weights are never typed.
  const sec = await prisma.sectionMaster.findUnique({ where: { sectionKey: plain.key }, select: { sectionKey: true, approved: true } });
  if (!sec) return null;
  const onList = await prisma.rmPurchaseItem.findUnique({ where: { sectionKey: plain.key } });
  if (!onList) {
    const fam = familyOf(plain.key);
    if (!fam) return null;
    const row = await prisma.rmPurchaseItem.create({ data: { sectionKey: plain.key, label: plain.section.replace(/^FLAT/, 'Flat'), category: fam, active: true, sortOrder: 0 } });
    await prisma.editLog.create({
      data: {
        tableName: 'rm_purchase_items',
        recordId: row.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({ sectionKey: plain.key, label: row.label, category: fam, reason: `auto: plain supply item #${itemId}` }),
        ...auditUser(user),
      },
    });
  } else if (!onList.active) return null;

  const bom = await createBomFromLines(
    itemId,
    {
      source: 'MANUAL',
      structureType: `${plain.section} – plain supply`,
      note: 'Made automatically: plain section supply = 1 m of the section (cutting only).',
      lines: [{ description: `${item.itemNameParty} – plain supply (1 m of section)`, section: plain.section, lengthMm: 1000, qtyPerSet: 1, category: 'STRUCTURE', scope: 'IN_SCOPE' }],
    },
    user,
  );

  // Run the BOM check now (not after the debounce) so the price can be applied in the same visit.
  const docket = item.docketNoQtnNo ? await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: item.docketNoQtnNo }, select: { id: true } }) : null;
  if (docket) {
    const { runBomCheck } = await import('@/modules/bomCheck/server/run');
    await runBomCheck(docket.id, { trigger: 'BOM_CREATED', triggerDetail: `auto plain-supply BOM #${bom.id} for item #${itemId}`, byName: user.name, skipOffer: true }).catch((e) =>
      console.error('auto BOM check failed', e),
    );
  }
  const fresh = await prisma.itemBom.findUnique({ where: { id: bom.id }, select: { status: true } });
  const pv = await previewCosting(bom.id, {});
  const apply = fresh?.status === 'CONFIRMED' && pv.result.checks.ok;
  await saveCosting(bom.id, { apply, note: 'Auto: plain section supply' }, user);
  return {
    bomId: bom.id,
    section: plain.section,
    applied: apply,
    note: apply ? 'BOM made and costed automatically; price applied.' : `BOM made and costed automatically; price not applied yet: ${pv.result.checks.messages.slice(0, 2).join(' ')}`,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Repeat product (Puja 03-12-2026, CEE-000542): a fabricated item with no BOM takes the BOM of the same
// product made before – an earlier item BOM (confirmed first) or the production BOM uploaded on the order of
// an earlier docket that had only this item (e.g. the CEE-000538 order: "Assam DTR Fencing BOM Rev 2",
// BOM CPL0000108). Same product = same significant words of the name (codes in brackets ignored), same unit
// family and the same finish. The copy is a new DRAFT BOM; the BOM check (C1-C12) decides pass / Puja as for
// any BOM, and the costing is saved (price applied only when the check passes).

type RepeatSource = { label: string; lines: Record<string, unknown>[]; structureType: string | null };
const dn = (v: { toNumber(): number } | null) => (v === null ? null : v.toNumber());

async function findRepeatSource(item: { id: number; itemNameParty: string | null; uom: string | null; finish: string | null; docketNoQtnNo: string | null }): Promise<RepeatSource | null> {
  const fam = unitFamily(item.uom);
  const words = [...productWords(item.itemNameParty)];
  if (words.length < 3) return null;
  // Pre-filter on the longest word, then the exact rule.
  const key = [...words].sort((x, y) => y.length - x.length)[0];
  const cands = await prisma.itemTable.findMany({
    where: { id: { not: item.id }, itemNameParty: { contains: key, mode: 'insensitive' } },
    orderBy: { id: 'desc' },
    take: 300,
    select: { id: true, itemNameParty: true, uom: true, finish: true, docketNoQtnNo: true },
  });
  const same = cands.filter(
    (c) => c.docketNoQtnNo !== item.docketNoQtnNo && sameProduct(c.itemNameParty, item.itemNameParty) && unitFamily(c.uom) === fam && (!item.finish || !c.finish || c.finish === item.finish),
  );
  if (!same.length) return null;

  // 1. Earlier item BOM: each item's CURRENT BOM only (its latest version – a corrected BOM replaces the
  //    copy it was made from, so a correction is what the next repeat learns, CEE-000542 03-12-2026);
  //    items whose current BOM is confirmed first, then newest.
  const boms = await prisma.itemBom.findMany({ where: { itemId: { in: same.map((c) => c.id) } }, orderBy: { id: 'desc' }, include: { lines: { orderBy: { rowNo: 'asc' } } } });
  const current = boms.filter((b, i) => boms.findIndex((x) => x.itemId === b.itemId) === i && b.lines.length);
  const pick = current.find((b) => b.status === 'CONFIRMED') ?? current[0];
  if (pick) {
    const src = same.find((c) => c.id === pick.itemId)!;
    return {
      label: `item BOM #${pick.id} of ${src.docketNoQtnNo ?? 'an earlier docket'}`,
      structureType: pick.structureType,
      lines: pick.lines.map((l) => ({
        markNo: l.markNo,
        description: l.description,
        section: l.section,
        lengthMm: l.lengthMm,
        qtyPerSet: dn(l.qtyPerSet),
        kgPerM: dn(l.kgPerM),
        unitWtKg: dn(l.unitWtKg),
        category: l.category,
        scope: l.scope,
        rateKey: l.rateKey,
        fabCat: l.fabCat,
        nonBillable: l.nonBillable,
      })),
    };
  }

  // 2. Production BOM uploaded on the order of an earlier docket whose only item is this product.
  for (const c of same) {
    if (!c.docketNoQtnNo) continue;
    if ((await prisma.itemTable.count({ where: { docketNoQtnNo: c.docketNoQtnNo } })) !== 1) continue;
    const d = await prisma.dockerPartyName.findUnique({ where: { docketNoQtnNo: c.docketNoQtnNo }, select: { id: true } });
    if (!d) continue;
    const up = await prisma.bomUpload.findFirst({
      where: { order: { docketId: d.id }, pieces: { some: {} } },
      orderBy: { id: 'desc' },
      select: { id: true, fileName: true, pieces: { orderBy: { rowNo: 'asc' } } },
    });
    if (!up) continue;
    return {
      label: `order BOM "${up.fileName}" of ${c.docketNoQtnNo}`,
      structureType: null,
      lines: up.pieces.map((p) => ({ markNo: p.markNo, description: p.description, section: p.section, lengthMm: p.lengthMm, qtyPerSet: dn(p.qtyPerSet), kgPerM: dn(p.kgPerM), unitWtKg: dn(p.unitWtKg) })),
    };
  }
  return null;
}

/** Line settings the line parser does not carry (fabrication category, scope, bought-out rate key), by row order. */
async function copyLineSettings(bomId: number, src: Record<string, unknown>[]) {
  const made = await prisma.itemBomLine.findMany({ where: { bomId }, orderBy: { rowNo: 'asc' }, select: { id: true, markNo: true } });
  for (let i = 0; i < made.length && i < src.length; i++) {
    const s = src[i];
    if (String(s.markNo ?? '') !== String(made[i].markNo ?? '')) continue;
    const data: Record<string, string> = {};
    if (typeof s.fabCat === 'string' && s.fabCat) data.fabCat = s.fabCat;
    if (typeof s.scope === 'string' && s.scope) data.scope = s.scope;
    if (typeof s.rateKey === 'string' && s.rateKey) data.rateKey = s.rateKey;
    if (Object.keys(data).length) await prisma.itemBomLine.update({ where: { id: made[i].id }, data });
  }
}

/** BOM check now (not after the debounce), then the costing saved; the price applied only when it passes. */
async function checkAndCost(itemId: number, bomId: number, docketNo: string | null, why: string, user: AuthUser) {
  const docket = docketNo ? await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: docketNo }, select: { id: true } }) : null;
  if (docket) {
    const { runBomCheck } = await import('@/modules/bomCheck/server/run');
    await runBomCheck(docket.id, { trigger: 'BOM_CREATED', triggerDetail: `${why}: BOM #${bomId} for item #${itemId}`, byName: user.name, skipOffer: true }).catch((e) => console.error('auto BOM check failed', e));
  }
  const fresh = await prisma.itemBom.findUnique({ where: { id: bomId }, select: { status: true } });
  const pv = await previewCosting(bomId, {});
  const apply = fresh?.status === 'CONFIRMED' && pv.result.checks.ok;
  await saveCosting(bomId, { apply, note: `Auto: ${why}` }, user);
  return { apply, messages: pv.result.checks.messages };
}

export async function autoRepeatBom(itemId: number, user: AuthUser): Promise<AutoBomResult | null> {
  const item = await prisma.itemTable.findUnique({ where: { id: itemId }, select: { id: true, itemNameParty: true, uom: true, finish: true, docketNoQtnNo: true } });
  if (!item) return null;
  if (await prisma.itemBom.findFirst({ where: { itemId }, select: { id: true } })) return null;
  const src = await findRepeatSource(item);
  if (!src || !src.lines.length) return null;
  const bom = await createBomFromLines(
    itemId,
    { source: 'MANUAL', structureType: src.structureType, note: `${AUTO_NOTE} ${src.label}. Check the lines against this enquiry / PO.`.slice(0, 1000), lines: src.lines },
    user,
  );
  await copyLineSettings(bom.id, src.lines);
  await prisma.editLog.create({
    data: { tableName: 'item_boms', recordId: bom.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ itemId, auto: 'repeat product', from: src.label, lines: src.lines.length }), ...auditUser(user) },
  });
  await addMissingRmSections(bom.id, `auto: repeat-product BOM #${bom.id} of item #${itemId}`, user);
  const r = await checkAndCost(itemId, bom.id, item.docketNoQtnNo, 'repeat product', user);
  return {
    bomId: bom.id,
    section: src.label,
    applied: r.apply,
    note: r.apply ? `BOM copied from ${src.label}, checked and costed; price applied.` : `BOM copied from ${src.label} and costed; price not applied yet: ${r.messages.slice(0, 2).join(' ')}`,
  };
}

/**
 * Sections of an auto-made BOM that have a standard kg/m (section master) but are not on the RM purchase list are
 * added to it (family RM rate applies), as for plain-section supply; logged in edit_logs. Returns the keys added.
 */
async function addMissingRmSections(bomId: number, reason: string, user: AuthUser): Promise<string[]> {
  const lines = await prisma.itemBomLine.findMany({ where: { bomId, category: 'STRUCTURE', NOT: { sectionKey: null } }, select: { sectionKey: true, section: true } });
  const keys = [...new Set(lines.map((l) => l.sectionKey!))];
  if (!keys.length) return [];
  const [onList, std] = await Promise.all([
    prisma.rmPurchaseItem.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true } }),
    prisma.sectionMaster.findMany({ where: { sectionKey: { in: keys } }, select: { sectionKey: true } }),
  ]);
  const have = new Set(onList.map((r) => r.sectionKey));
  const hasStd = new Set(std.map((r) => r.sectionKey));
  const added: string[] = [];
  for (const key of keys) {
    const fam = familyOf(key);
    if (have.has(key) || !hasStd.has(key) || !fam) continue;
    const label = lines.find((l) => l.sectionKey === key)?.section ?? key;
    const row = await prisma.rmPurchaseItem.create({ data: { sectionKey: key, label, category: fam, active: true, sortOrder: 0 } });
    await prisma.editLog.create({
      data: { tableName: 'rm_purchase_items', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ sectionKey: key, label, category: fam, reason }), ...auditUser(user) },
    });
    added.push(key);
  }
  return added;
}

const AUTO_NOTE = 'Made automatically: same product as';

/** An auto-made repeat BOM whose price is not applied yet: add missing RM-list sections and re-cost once. */
async function recostAutoBom(itemId: number, user: AuthUser): Promise<AutoBomResult | null> {
  const bom = await prisma.itemBom.findFirst({ where: { itemId }, orderBy: { id: 'desc' }, select: { id: true, extractNote: true } });
  if (!bom || !String(bom.extractNote ?? '').startsWith(AUTO_NOTE)) return null;
  if (await prisma.itemCosting.findFirst({ where: { itemId, applied: true }, select: { id: true } })) return null;
  const added = await addMissingRmSections(bom.id, `auto: repeat-product BOM #${bom.id} of item #${itemId}`, user);
  if (!added.length) return null;
  const item = await prisma.itemTable.findUnique({ where: { id: itemId }, select: { docketNoQtnNo: true } });
  const r = await checkAndCost(itemId, bom.id, item?.docketNoQtnNo ?? null, `repeat product, sections added to the RM list (${added.join(', ')})`, user);
  return { bomId: bom.id, section: added.join(', '), applied: r.apply, note: r.apply ? 'Re-costed; price applied.' : `Re-costed; price not applied yet: ${r.messages.slice(0, 2).join(' ')}` };
}

const running = new Set<number>();
/** Every automatic BOM route for one item (plain section, then repeat product). Never throws; one run per item at a time. */
export async function autoItemBom(itemId: number, user: AuthUser): Promise<AutoBomResult | null> {
  if (running.has(itemId)) return null;
  running.add(itemId);
  try {
    return (await autoPlainSectionBom(itemId, user)) ?? (await autoRepeatBom(itemId, user)) ?? (await recostAutoBom(itemId, user));
  } catch (e) {
    console.error(`auto BOM for item ${itemId} failed`, e);
    return null;
  } finally {
    running.delete(itemId);
  }
}
