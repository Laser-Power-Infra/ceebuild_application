import 'server-only';
import { prisma } from '@/lib/prisma';
import { auditUser, type AuthUser } from '@/lib/auth/server';
import { familyOf, SECTION_NOT_IN_RM_LIST, standardKgm } from '@/lib/costing/calc';
import { plainSectionOf } from '@/lib/costing/plainSection';
import { pieceKg, singlePieceOf, type SinglePiece } from '@/lib/costing/singlePiece';
import { createBomFromLines } from './itemBom';
import { previewCosting, saveCosting } from './compute';
import { productWords, sameProduct, unitFamily } from '@/lib/costing/productMatch';

export interface AutoBomResult {
  /** 0 = no BOM made (the route applies but is blocked: see note). */
  bomId: number;
  section: string;
  applied: boolean;
  note: string;
  route?: 'PLAIN' | 'SINGLE_PIECE' | 'REPEAT' | 'RECOST';
}

export interface AutoBomOpts {
  /** Part of a docket batch (autoBomDocket): only make the BOM – the batch checks once and costs afterwards. */
  batch?: boolean;
}

/**
 * Plain section supply (Puja 02-12-2026, CEE-000541): when the BOM page of an item that is just a rolled
 * section ("GI Flat 65X12 mm" per m / kg / MT) opens with no BOM, the BOM is made automatically – 1 m of the
 * section, cutting only, finish from the item – then the BOM check runs and the costing is saved; the price is
 * applied when the check passes (Approved – auto), else it waits for Puja like any other BOM.
 * A section with a standard kg/m but not yet on the RM purchase list is added to it (its family RM rate
 * applies), logged in edit_logs. Returns null when nothing was done.
 */
export async function autoPlainSectionBom(itemId: number, user: AuthUser, o: AutoBomOpts = {}): Promise<AutoBomResult | null> {
  const item = await prisma.itemTable.findUnique({ where: { id: itemId }, select: { id: true, itemNameParty: true, uom: true, docketNoQtnNo: true } });
  if (!item) return null;
  const plain = plainSectionOf(item.itemNameParty, item.uom);
  if (!plain) return null;
  // An earlier BOM stays – unless it is a draft with no costable structure line (e.g. an enquiry GTP / spec read
  // with "size not specified" that left only a bought-out line, CEE-000549 Puja 23-12-2026): the item names its
  // section, so a new plain-supply version is made over it (the old version stays in the history).
  const last = await prisma.itemBom.findFirst({ where: { itemId }, orderBy: { id: 'desc' }, select: { id: true, status: true, lines: { select: { category: true, sectionKey: true } } } });
  if (last && (last.status !== 'DRAFT' || last.lines.some((l) => l.category === 'STRUCTURE' && !!l.sectionKey))) return null;

  // Standard weight must exist – weights are never typed: the section master, or for a flat / strip width x
  // thickness x 0.00785 (CEE-000549 "38 x 3 mm GI earthing strip", Puja 23-12-2026).
  const sec = await prisma.sectionMaster.findUnique({ where: { sectionKey: plain.key }, select: { sectionKey: true, approved: true } });
  if (!sec && standardKgm(plain.key) === null) return null;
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
      note: `Made automatically: plain section supply = 1 m of the section (cutting only).${last ? ` Replaces draft BOM #${last.id} (no costable structure line).` : ''}`,
      lines: [{ description: `${item.itemNameParty} – plain supply (1 m of section)`, section: plain.section, lengthMm: 1000, qtyPerSet: 1, category: 'STRUCTURE', scope: 'IN_SCOPE' }],
    },
    user,
  );
  if (o.batch) return { bomId: bom.id, section: plain.section, applied: false, route: 'PLAIN', note: 'Plain section supply: 1 m of the section.' };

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
      select: { id: true, fileName: true, pieces: { where: { scopeRemoved: false, clientSupply: false }, orderBy: { rowNo: 'asc' } } },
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

export async function autoRepeatBom(itemId: number, user: AuthUser, o: AutoBomOpts = {}): Promise<AutoBomResult | null> {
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
  if (o.batch) return { bomId: bom.id, section: src.label, applied: false, route: 'REPEAT', note: `BOM copied from ${src.label}.` };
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

// ---------------------------------------------------------------------------------------------------------
// Single piece by section + length (Puja 07-12-2026, CEE-000545): "Cross Arm channel ... (Section - ISMC 200x75x6.2
// and Length - 900mm)" per No. = one cut piece; BOM of one line by rule (src/lib/costing/singlePiece.ts).

export const SINGLE_PIECE_NOTE = 'Made automatically: single piece by section + length (enquiry wording, IS standard weight).';

/**
 * The section-master key of the piece with its standard kg/m. Channels: one ISMC per depth in IS 808, so a master row
 * of the same depth is the section ("ISMC 200x75x6.2" = the master's ISMC 200). A formula section (flat / plate / round /
 * square) missing from the master is added with its formula weight (locked, logged); an IS 808 / IS 1239 section
 * missing from the master is never given a weight – the line stays "Section not in RM list – cannot cost".
 */
async function pieceSection(piece: SinglePiece, itemId: number, user: AuthUser): Promise<{ key: string; section: string; kgPerM: number } | { blocked: string }> {
  let row = await prisma.sectionMaster.findUnique({ where: { sectionKey: piece.key }, select: { sectionKey: true, kgPerM: true } });
  if (!row && piece.family === 'CHANNEL') {
    const depth = piece.key.match(/^ISMC(\d+(?:\.\d+)?)/)?.[1];
    const same = depth ? await prisma.sectionMaster.findMany({ where: { sectionKey: { startsWith: `ISMC${depth}X` } }, select: { sectionKey: true, kgPerM: true } }) : [];
    if (same.length === 1) row = same[0];
  }
  if (!row && piece.formulaKgm) {
    const sectionType = piece.family === 'PLATE' ? 'FLAT' : piece.family;
    const made = await prisma.sectionMaster.create({
      data: { sectionKey: piece.key, label: piece.family === 'PLATE' ? `Flat / plate ${piece.key.replace(/^FLAT/, '').toLowerCase()}` : piece.section, kgPerM: piece.formulaKgm, approved: true, sectionType, stdBasis: piece.basis, kgLocked: true, isRawMaterial: true, source: 'auto: single-piece BOM (formula weight)' },
      select: { id: true, sectionKey: true, kgPerM: true },
    });
    row = made;
    await prisma.editLog.create({
      data: {
        tableName: 'section_master',
        recordId: made.id,
        fieldName: 'ALL_FIELDS',
        oldValue: 'NONE (New Record)',
        newValue: JSON.stringify({ sectionKey: piece.key, kgPerM: piece.formulaKgm, basis: piece.basis, reason: `auto: single-piece BOM of item #${itemId} (${piece.asWritten})` }),
        ...auditUser(user),
      },
    });
  }
  if (!row) return { blocked: `${SECTION_NOT_IN_RM_LIST}: ${piece.asWritten} is not in the section master (IS 808 / IS 1239 standard weight needed – add the section first)` };
  const key = row.sectionKey;
  const onList = await prisma.rmPurchaseItem.findUnique({ where: { sectionKey: key } });
  if (!onList) {
    const fam = familyOf(key);
    if (!fam) return { blocked: `${SECTION_NOT_IN_RM_LIST}: ${piece.asWritten} (no RM family for ${key})` };
    const label = piece.family === 'PLATE' ? `Flat / plate ${key.replace(/^FLAT/, '').toLowerCase()}` : piece.section;
    const r = await prisma.rmPurchaseItem.create({ data: { sectionKey: key, label, category: fam, active: true, sortOrder: 0 } });
    await prisma.editLog.create({
      data: { tableName: 'rm_purchase_items', recordId: r.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ sectionKey: key, label, category: fam, reason: `auto: single-piece BOM of item #${itemId}` }), ...auditUser(user) },
    });
  } else if (!onList.active) return { blocked: `${SECTION_NOT_IN_RM_LIST}: ${key} is inactive on the RM purchase list` };
  // Section text whose sectionKey() is the master key ("ISMC 200x75" / "FLAT 200x12").
  const section = key === piece.key ? piece.section : key.replace(/^([A-Z]+)/, '$1 ').toLowerCase().replace(/^([a-z]+)/, (m) => m.toUpperCase());
  return { key, section, kgPerM: row.kgPerM.toNumber() };
}

export async function autoSinglePieceBom(itemId: number, user: AuthUser, o: AutoBomOpts = {}): Promise<AutoBomResult | null> {
  const item = await prisma.itemTable.findUnique({ where: { id: itemId }, select: { id: true, itemNameParty: true, uom: true, docketNoQtnNo: true } });
  if (!item) return null;
  const piece = singlePieceOf(item.itemNameParty, item.uom);
  if (!piece) return null;
  if (await prisma.itemBom.findFirst({ where: { itemId }, select: { id: true } })) return null;
  const sec = await pieceSection(piece, itemId, user);
  if ('blocked' in sec) return { bomId: 0, section: piece.section, applied: false, route: 'SINGLE_PIECE', note: sec.blocked };
  const kg = pieceKg(sec.kgPerM, piece.lengthMm);
  const name = String(item.itemNameParty ?? '').replace(/\s*\(.*$/, '').trim() || 'Piece';
  const bom = await createBomFromLines(
    itemId,
    {
      source: 'MANUAL',
      structureType: `${name} – single piece`.slice(0, 200),
      note: `${SINGLE_PIECE_NOTE} ${piece.asWritten} x ${piece.lengthMm} mm = ${kg} kg (${sec.kgPerM} kg/m${piece.formulaKgm ? `, ${piece.basis}` : ', section master'}).`,
      lines: [{ description: `${name} – ${piece.asWritten} x ${piece.lengthMm} mm (one piece)`.slice(0, 500), section: sec.section, lengthMm: piece.lengthMm, qtyPerSet: 1, category: 'STRUCTURE', scope: 'IN_SCOPE' }],
    },
    user,
  );
  await prisma.editLog.create({
    data: { tableName: 'item_boms', recordId: bom.id, fieldName: 'AUTO_SINGLE_PIECE', oldValue: null, newValue: JSON.stringify({ itemId, section: sec.key, asWritten: piece.asWritten, lengthMm: piece.lengthMm, kgPerM: sec.kgPerM, kg }), ...auditUser(user) },
  });
  if (o.batch) return { bomId: bom.id, section: sec.section, applied: false, route: 'SINGLE_PIECE', note: `Single piece ${piece.asWritten} x ${piece.lengthMm} mm (${kg} kg).` };
  const r = await checkAndCost(itemId, bom.id, item.docketNoQtnNo, 'single piece by section + length', user);
  return { bomId: bom.id, section: sec.section, applied: r.apply, route: 'SINGLE_PIECE', note: r.apply ? 'BOM made by rule, checked and costed; price applied.' : `BOM made by rule and costed; price not applied yet: ${r.messages.slice(0, 2).join(' ')}` };
}

const running = new Set<number>();
/**
 * Every automatic BOM route for one item: plain section (per m / kg / MT), single piece by section + length (per No. /
 * Set), repeat product. Never throws; one run per item at a time. `batch` = only make the BOM (autoBomDocket checks
 * and costs the docket once).
 */
export async function autoItemBom(itemId: number, user: AuthUser, o: AutoBomOpts = {}): Promise<AutoBomResult | null> {
  if (running.has(itemId)) return null;
  running.add(itemId);
  try {
    // The line names its section and length: that piece or nothing (a blocked piece – section not in the master – is
    // never replaced by a "same product" BOM of another section).
    const single = await autoSinglePieceBom(itemId, user, o);
    if (single) return single;
    return (await autoPlainSectionBom(itemId, user, o)) ?? (await autoRepeatBom(itemId, user, o)) ?? (o.batch ? null : await recostAutoBom(itemId, user));
  } catch (e) {
    console.error(`auto BOM for item ${itemId} failed`, e);
    return null;
  } finally {
    running.delete(itemId);
  }
}

/**
 * BOM on the IS basis (Puja 25-12-2026: "agar purana BOM nahi hai to tum khud uska BOM banaoge IS ke basis pr, us case
 * me BOM me only count, remarks me item wise"): an enquiry line with no earlier BOM (no repeat, not a plain section)
 * gets a BOM made from the IS standard that governs the item – one lite AI call, text only (item wording + unit),
 * cached by the AI guard. The BOM carries the components with their count per set (section / length only where the
 * standard fixes them); what is included is written item-wise in the BOM note. Weights still come from the section
 * master (never typed); the BOM check and costing then run as for any BOM. Nothing is made when the AI is not sure
 * which standard applies, or names no component – the caller raises a task instead.
 */
export async function autoIsBom(itemId: number, user: AuthUser): Promise<{ bomId: number; note: string }> {
  const item = await prisma.itemTable.findUnique({ where: { id: itemId }, select: { id: true, itemNameParty: true, uom: true, qty: true, finish: true, docketNoQtnNo: true } });
  if (!item) return { bomId: 0, note: 'item not found' };
  if (await prisma.itemBom.findFirst({ where: { itemId }, select: { id: true } })) return { bomId: 0, note: 'item already has a BOM' };
  const { geminiJson, getGeminiLiteModel } = await import('@/lib/gemini');
  type Ans = { standard: string; sure: boolean; components: { name: string; section?: string | null; lengthMm?: number | null; countPerSet: number; included: string }[] };
  const prompt = [
    'You make the bill of materials of one steel line-hardware / structure item quoted by an Indian fabricator, from the Indian Standard (IS) or the utility standard (REC / CEA) that governs it.',
    `Item as written in the enquiry: "${item.itemNameParty ?? ''}". Unit: ${item.uom ?? '-'}. Finish: ${item.finish ?? 'not stated'}.`,
    'Return: standard = the IS / standard number and title you used; sure = true only when that standard clearly covers this item;',
    'components = every part of ONE unit of the item as the standard defines it (bolts, nuts, washers, plates, rods, clamps …), each with countPerSet (number per unit), section (e.g. "Flat 50x6", "ISA 50x50x6", "RB 16", "M16x40 bolt") and lengthMm only where the standard fixes them (else null), and included = one short remark of what this part is / does as per the standard.',
    'Do not invent sizes the standard does not give. If you are not sure which standard applies, set sure=false and components=[].',
  ].join('\n');
  const schema = {
    type: 'object',
    properties: {
      standard: { type: 'string' },
      sure: { type: 'boolean' },
      components: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, section: { type: 'string', nullable: true }, lengthMm: { type: 'number', nullable: true }, countPerSet: { type: 'number' }, included: { type: 'string' } }, required: ['name', 'countPerSet', 'included'] } },
    },
    required: ['standard', 'sure', 'components'],
  };
  const { data } = await geminiJson<Ans>({ files: [], prompt, schema, model: getGeminiLiteModel(), maxOutputTokens: 4096, timeoutMs: 90_000, purpose: 'bom_is_standard', refTable: 'item-table', refId: itemId });
  const comps = (data?.components ?? []).filter((c) => c?.name && Number(c.countPerSet) > 0);
  if (!data?.sure || !comps.length) return { bomId: 0, note: `no IS basis found${data?.standard ? ` (${data.standard})` : ''}` };
  const remarks = comps.map((c, i) => `${i + 1}) ${c.name} – ${c.countPerSet} no./set: ${c.included}`).join('; ');
  const note = `BOM made by the app on the IS basis – ${data.standard} (no earlier BOM of this item). Count per set only; included item-wise: ${remarks}`.slice(0, 1000);
  const bom = await createBomFromLines(
    itemId,
    {
      source: 'MANUAL',
      structureType: `${(item.itemNameParty ?? '').slice(0, 60)} – IS basis`,
      note,
      lines: comps.map((c, i) => ({ markNo: `IS-${i + 1}`, description: `${c.name} (${data.standard})`.slice(0, 200), section: c.section ?? null, lengthMm: c.lengthMm ? Math.round(c.lengthMm) : null, qtyPerSet: Number(c.countPerSet) })),
    },
    user,
  );
  await prisma.editLog.create({
    data: { tableName: 'item_boms', recordId: bom.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ itemId, auto: 'IS basis', standard: data.standard, components: comps.length }).slice(0, 4000), ...auditUser(user) },
  });
  await addMissingRmSections(bom.id, `auto: IS-basis BOM #${bom.id} of item #${itemId}`, user);
  await checkAndCost(itemId, bom.id, item.docketNoQtnNo, `IS-basis BOM (${data.standard})`, user).catch((e) => console.error('IS BOM costing failed', e));
  return { bomId: bom.id, note: data.standard };
}
