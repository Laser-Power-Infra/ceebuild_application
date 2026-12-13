import 'server-only';
import { prisma } from '@/lib/prisma';
import { normalizeDocketNo } from '@/lib/dockets';
import { sectionKey, toNum } from '@/lib/bom/parse';
import { isStructureItem } from '@/lib/offerBom';
import { pickRate, pickupContextOn, type RateRow } from '@/lib/costing/calc';
import { getObject } from '@/lib/s3';
import { blankCapture } from '@/lib/drawingCapture/capture';
import type { CaptureResult, DraftBom } from '@/lib/drawingCapture/types';
import { fingerprintOf } from '@/lib/bomCheck/gate';
import { normMark, wtPerSet } from '@/lib/bomCheck/rules';
import type { BomIn, CostingIn, DocketCheckInput, DrawingIn, ItemIn, Tolerances } from '@/lib/bomCheck/types';
import { allRates } from '@/modules/costing/server/master';
import { docketCosting, enquiryRefs } from '@/modules/costing/server/compute';
import { aiAvailable, cachedReading, readDrawing } from './extract';
import { itemBomSaleItems, saleItemBadge, type SaleLine } from '@/lib/bom/saleItems';
import { loadSaleItemRules } from '@/modules/bom/server/saleItems';
import { resolveDrawing } from '@/modules/drawingmap/server/files';

const dec = (d: { toNumber(): number } | null) => (d === null ? null : d.toNumber());
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const norm = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
const excluded = (i: { ourItemNot: string | null; ourItemName: string | null }) => norm(i.ourItemNot) === 'NO' || norm(i.ourItemName) === 'NO';

export interface LoadedDocket {
  input: DocketCheckInput;
  fingerprint: string;
  bomIds: number[];
  aiCalls: number;
  aiModel: string | null;
  aiDown: string | null;
  /** Sale items clubbed in the structure BOMs of the docket (Puja 09-12-2026) – for the one mail per docket. */
  saleLines: SaleLine[];
}

/** Tolerances in force today (Costing Master, plan settings). */
export async function tolerances(rates: RateRow[], date: string): Promise<Tolerances> {
  const t = (subject: string) => pickRate(rates, 'BOM_CHECK', subject, date, false)?.value ?? null;
  const ps = await prisma.planSettings.findUnique({ where: { id: 1 }, select: { supplierMaxBarMm: true } });
  const hasPickup = rates.some((r) => (r.kind === 'COATING_GSM' || r.kind === 'ZINC_PCT') && r.effectiveFrom <= date);
  return {
    lenTolMm: t('LEN_TOL_MM'),
    wtTolPct: t('WT_TOL_PCT'),
    histWtPct: t('HIST_WT_PCT'),
    kgmTolPct: t('KGM_TOL_PCT'),
    rateBandPct: t('RATE_BAND_PCT'),
    rateBandMonths: t('RATE_BAND_MONTHS'),
    maxSupplyMm: ps?.supplierMaxBarMm ? ps.supplierMaxBarMm : null,
    minVaPct: pickRate(rates, 'MIN_VA_PCT', null, date)?.value ?? null,
    // Item 26: the same zinc pick-up masters as the costing (spec set per BOM in the rules).
    pickup: hasPickup ? pickupContextOn(rates, date, null, null) : null,
  };
}

/**
 * Everything the rules need for one docket. `allowAi`: a drawing not read yet may be read now (one AI
 * call per new file, cached); otherwise C4 is "Pending – AI unavailable".
 */
export async function loadDocket(docketId: number, opts: { allowAi: boolean; by: string }): Promise<LoadedDocket> {
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId } });
  if (!docket) throw new Error(`Docket ${docketId} not found`);
  const no = docket.docketNoQtnNo ? normalizeDocketNo(docket.docketNoQtnNo) : '';
  const all = no ? await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: no, mode: 'insensitive' } }, orderBy: { id: 'asc' } }) : [];
  const items = all.filter((i) => !excluded(i));
  const ids = items.map((i) => i.id);
  const date = ymd(new Date());
  const [rates, sectionRows, allBoms, costings, captures, refs] = await Promise.all([
    allRates(),
    prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, kgLocked: true } }),
    prisma.itemBom.findMany({ where: { OR: [{ itemId: { in: ids } }, { docketId }] }, orderBy: { id: 'desc' }, include: { lines: { orderBy: { rowNo: 'asc' } }, groups: { orderBy: { seq: 'asc' } } } }),
    ids.length ? prisma.itemCosting.findMany({ where: { itemId: { in: ids } }, orderBy: { id: 'desc' } }) : Promise.resolve([]),
    ids.length ? prisma.drawingCapture.findMany({ where: { itemId: { in: ids }, status: { not: 'SUPERSEDED' } }, orderBy: { id: 'desc' } }) : Promise.resolve([]),
    enquiryRefs(docket.id, items),
  ]);
  const saleRules = await loadSaleItemRules();
  const saleLines: SaleLine[] = [];
  const sections = Object.fromEntries(sectionRows.map((s) => [s.sectionKey, { kgPerM: s.kgPerM.toNumber(), locked: s.kgLocked }]));
  const tol = await tolerances(rates, date);
  const latestBom = new Map<number, (typeof allBoms)[number]>();
  for (const b of allBoms) if (!latestBom.has(b.itemId)) latestBom.set(b.itemId, b);
  const orphanBoms = [...latestBom.values()].filter((b) => !ids.includes(b.itemId) && b.docketId === docketId && !all.some((i) => i.id === b.itemId && excluded(i))).map((b) => ({ bomId: b.id, itemId: b.itemId, lines: b.lines.length }));
  // Manual prices: VA vs cost from the docket costing (same figures as the costing page).
  let manual: Record<number, { vaPct: number | null; ratePerKg: number | null }> = {};
  try {
    const dc = await docketCosting(docketId);
    manual = Object.fromEntries(dc.rows.filter((r) => r.manual && r.manualVa).map((r) => [r.itemId, { vaPct: r.manualVa!.vaPct, ratePerKg: r.unit.ratePerKg }]));
  } catch {
    /* costing summary not available: C12 uses the BOM costing only */
  }
  const ai = opts.allowAi ? await aiAvailable() : { ok: false, reason: 'dry run – no new AI reading' };
  let aiCalls = 0;
  let aiModel: string | null = null;
  const drawingCaps = captures.length ? await prisma.generatedDrawing.findMany({ where: { captureId: { in: captures.map((c) => c.id) }, kind: 'PART', status: { not: 'SUPERSEDED' } }, select: { captureId: true, markNo: true } }) : [];

  const fromCapture = (file: string, cap: CaptureResult, draft: DraftBom | null, template: string | null, partMarks: string[] | null): DrawingIn => {
    // Parametric templates (DTR fencing) derive the members from the drawing's dimensions: the draft BOM is the reading.
    const members =
      template === 'DTR_FENCING' && draft
        ? draft.lines.filter((l) => l.category === 'STRUCTURE').map((l) => ({ mark: l.mark, name: l.member, section: l.section, sectionKey: sectionKey(l.section), lengthMm: l.lengthMm, qtyPerSet: l.qtyPerSet, page: null }))
        : cap.members.map((m) => ({ mark: m.mark ?? null, name: m.name, section: m.section, sectionKey: sectionKey(m.section), lengthMm: m.lengthMm, qtyPerSet: m.qtyPerSet, page: m.page ?? null }));
    return {
      status: 'OK',
      file,
      members,
      gtp: cap.gtp.map((g) => ({ item: g.item, section: g.section, specification: g.specification, page: g.page ?? null })),
      weightKg: cap.drawingWeightKg?.value ? { value: cap.drawingWeightKg.value, page: cap.drawingWeightKg.page } : null,
      assembly: draft ? draft.lines.filter((l) => l.category === 'STRUCTURE').map((l) => ({ mark: l.mark, sectionKey: sectionKey(l.section), lengthMm: l.lengthMm, qtyPerSet: l.qtyPerSet ?? 0 })) : null,
      partMarks,
    };
  };

  /** The uploaded sheet of an approved library drawing (latest revision of its drawing no.), or null. */
  const sheets = new Map<number, { s3Key: string; fileName: string } | null>();
  async function approvedSheet(drawingId: number) {
    if (!sheets.has(drawingId)) {
      const d = await prisma.approvedDrawing.findUnique({ where: { id: drawingId }, select: { drawingNo: true } });
      sheets.set(drawingId, d ? await resolveDrawing(new URLSearchParams({ kind: 'APPROVED', no: d.drawingNo })).catch(() => null) : null);
    }
    return sheets.get(drawingId) ?? null;
  }

  async function readFile(name: string, s3Key: string | null, mime: string | null, sha: string | null): Promise<CaptureResult | 'MISS' | 'NO_FILE'> {
    if (sha) {
      const hit = await cachedReading(sha);
      if (hit) return hit.capture;
    }
    if (!s3Key) return 'NO_FILE';
    let obj: { body: Uint8Array } | null = null;
    try {
      obj = await getObject(s3Key);
    } catch {
      obj = null;
    }
    if (!obj) return 'NO_FILE';
    const r = await readDrawing({ name, mimeType: mime, bytes: Buffer.from(obj.body), s3Key }, opts.by, { allowAi: ai.ok }).catch((e: Error) => {
      ai.ok = false;
      ai.reason = `AI reading failed: ${e.message.slice(0, 200)}`;
      return null;
    });
    if (!r) return 'MISS';
    if (!r.cached) {
      aiCalls++;
      aiModel = r.model;
    }
    return r.capture;
  }

  const outItems: ItemIn[] = [];
  for (const i of items) {
    const b = latestBom.get(i.id) ?? null;
    // Sale items clubbed in the structure BOM: Not in scope for every rule, noted on C1 (Puja 09-12-2026).
    const sale = b ? itemBomSaleItems({ ...b, quoteUnit: (i as { uom?: string | null }).uom ?? null }, saleRules) : new Map<number, never>();
    if (b) for (const [k, h] of sale) saleLines.push({ rowNo: b.lines[k].rowNo, markNo: b.lines[k].markNo, description: b.lines[k].description, qty: dec(b.lines[k].qtyPerSet), unit: h.unit, reason: `${i.itemNameParty ?? `item #${i.id}`}: ${h.reason} (qty per set)` });
    const bom: BomIn | null = b
      ? {
          id: b.id,
          itemId: b.itemId,
          source: b.source,
          drawingRef: b.drawingRef,
          fileName: b.fileName,
          galvanised: b.galvanised,
          painted: b.painted,
          billingBasis: b.billingBasis,
          galvSpec: b.galvSpec,
          status: b.status,
          lines: b.lines.map((l, k) => {
            const h = sale.get(k);
            return { id: l.id, rowNo: l.rowNo, markNo: l.markNo, description: l.description, section: l.section, sectionKey: l.sectionKey, lengthMm: l.lengthMm, qtyPerSet: dec(l.qtyPerSet), kgPerM: dec(l.kgPerM), unitWtKg: dec(l.unitWtKg), category: l.category, scope: h ? 'NOT_IN_SCOPE' : l.scope, rateKey: l.rateKey, groupId: l.groupId, saleItem: h ? `${saleItemBadge(h.unit)} – ${h.reason}` : null };
          }),
          groups: b.groups.map((g) => ({ id: g.id, name: g.name, sets: dec(g.sets), siteSets: (g.siteSets as Record<string, number> | null) ?? null })),
        }
      : null;
    // Drawing / GTP of the enquiry: the item's drawing capture, else the file the BOM was made from.
    let drawing: DrawingIn;
    const cap = captures.find((c) => c.itemId === i.id) ?? null;
    if (cap) {
      let reading = (cap.capture as unknown as CaptureResult | null) ?? blankCapture();
      const draft = (cap.bom as unknown as DraftBom | null) ?? null;
      if (!reading.members.length && !draft) {
        const r = await readFile(cap.fileName, cap.s3Key, cap.mimeType, cap.fileSha256);
        if (r === 'NO_FILE') reading = blankCapture();
        else if (r === 'MISS') reading = null as unknown as CaptureResult;
        else reading = r;
      }
      if (!reading) drawing = { status: 'PENDING_AI', reason: ai.reason ?? 'drawing not read', file: cap.fileName };
      else if (!reading.members.length && !draft) drawing = cap.status === 'AI_FAILED' ? { status: 'PENDING_AI', reason: cap.aiError ?? 'AI reading failed', file: cap.fileName } : { status: 'NONE', reason: `drawing ${cap.fileName} has no members read yet` };
      else drawing = fromCapture(cap.fileName, reading, draft, cap.template, drawingCaps.filter((d) => d.captureId === cap.id && d.markNo).map((d) => d.markNo!));
    } else if (b?.s3Key && b.source === 'ENQUIRY_DRAWING') {
      const r = await readFile(b.fileName ?? `BOM ${b.id} drawing`, b.s3Key, null, null);
      const file = b.fileName ?? b.s3Key;
      drawing = r === 'NO_FILE' ? { status: 'NONE', reason: 'enquiry drawing file not found in storage' } : r === 'MISS' ? { status: 'PENDING_AI', reason: ai.reason ?? 'drawing not read', file } : fromCapture(file, r, null, null, null);
    } else if (b?.source === 'APPROVED_DRAWING' && b.drawingId && (await approvedSheet(b.drawingId))) {
      // Approved library drawing (Minmoy 11-12-2026): the sheet is read by AI too (cached per file) and matched in C4.
      const sh = (await approvedSheet(b.drawingId))!;
      const r = await readFile(sh.fileName, sh.s3Key, null, null);
      drawing = r === 'NO_FILE' ? { status: 'NONE', reason: `approved drawing ${b.drawingRef ?? ''} – sheet not in the file store (history C10 applies)` } : r === 'MISS' ? { status: 'PENDING_AI', reason: ai.reason ?? 'approved sheet not read', file: sh.fileName } : fromCapture(sh.fileName, r, null, null, null);
    } else {
      drawing = {
        status: 'NONE',
        reason: !b
          ? 'no BOM and no enquiry drawing'
          : b.source === 'APPROVED_DRAWING'
            ? `BOM from the approved library drawing ${b.drawingRef ?? ''} – no enquiry drawing / GTP uploaded (history C10 applies)`.replace(/\s+–/, ' –')
            : 'no enquiry drawing / GTP uploaded for this item (typed BOM)',
      };
    }
    const lc = costings.find((c) => c.itemId === i.id) ?? null;
    const costing: CostingIn | null = lc
      ? { id: lc.id, sets: lc.sets.toNumber(), blackWtKg: lc.blackWtKg.toNumber(), galvWtKg: lc.galvWtKg.toNumber(), billingBasis: lc.billingBasis, vaPct: lc.vaPct.toNumber(), sellPerKg: lc.sellPerKg.toNumber(), applied: lc.applied }
      : null;
    outItems.push({
      id: i.id,
      label: `#${i.id} ${(i.itemNameParty ?? i.ourItemName ?? '').slice(0, 50)}`,
      itemNameParty: i.itemNameParty,
      ourItemName: i.ourItemName,
      size: i.size,
      uom: i.uom,
      qty: toNum(i.qty),
      price: toNum(i.price),
      uomOfQtn: i.uomOfQtn,
      finish: i.finish,
      finishSource: i.finishSource,
      weightPerPiece: i.weightPerPiece,
      sqmPerSet: toNum(i.sqmPerSet),
      structure: isStructureItem(i),
      enquiryLine: refs[i.id]?.enquiryLine ?? null,
      uomRevision: refs[i.id]?.uomRevision ?? null,
      bom,
      drawing,
      costing,
      manualVa: manual[i.id] ?? null,
      history: null,
      rateBand: null,
    });
  }
  // History (C10) and rate band (C12): other dockets, same item name.
  await addHistory(outItems, docket, sections, tol, new Map([...latestBom.values()].map((b) => [b.itemId, b.structureType])));

  const input: DocketCheckInput = { docketId, docketNo: docket.docketNoQtnNo, items: outItems, orphanBoms, sections, tol };
  const fingerprint = fingerprintFrom(items, [...latestBom.values()], captures, costings);
  return { input, fingerprint, bomIds: [...latestBom.values()].filter((b) => ids.includes(b.itemId)).map((b) => b.id), aiCalls, aiModel, aiDown: ai.ok ? null : ai.reason, saleLines };
}

type FpItem = { id: number; itemNameParty: string | null; ourItemName: string | null; ourItemNot: string | null; hsn: string | null; size: string | null; qty: string | null; uom: string | null; price: string | null; uomOfQtn: string | null; finish: string | null; finishSource: string | null; weightPerPiece: string | null };
type FpBom = {
  id: number;
  itemId: number;
  source: string;
  galvanised: boolean;
  painted: boolean;
  billingBasis: string;
  lines: { markNo: string | null; description: string | null; section: string | null; sectionKey: string | null; lengthMm: number | null; qtyPerSet: unknown; kgPerM: unknown; unitWtKg: unknown; category: string; scope: string; rateKey: string | null; groupId: number | null }[];
  groups: { id: number; name: string; sets: unknown; siteSets: unknown }[];
};

/** The BOM version of a docket: items, latest BOM per item, enquiry drawings, latest / applied costings. Status fields (set by the check itself) are left out. */
function fingerprintFrom(items: FpItem[], boms: FpBom[], captures: { id: number; itemId: number | null; status: string; updatedAt: Date }[], costings: { id: number; itemId: number; applied: boolean }[]) {
  const ids = new Set(items.map((i) => i.id));
  return fingerprintOf({
    items: items.map((i) => ({ id: i.id, n: i.itemNameParty, o: i.ourItemName, not: i.ourItemNot, hsn: i.hsn, size: i.size, qty: i.qty, uom: i.uom, price: i.price, q: i.uomOfQtn, f: i.finish, fs: i.finishSource, w: i.weightPerPiece })),
    boms: boms.map((b) => ({
      id: b.id,
      item: b.itemId,
      own: ids.has(b.itemId),
      src: b.source,
      g: b.galvanised,
      p: b.painted,
      bb: b.billingBasis,
      lines: b.lines.map((l) => [l.markNo, l.description, l.section, l.sectionKey, l.lengthMm, String(l.qtyPerSet), String(l.kgPerM), String(l.unitWtKg), l.category, l.scope, l.rateKey, l.groupId]),
      groups: b.groups.map((g) => [g.id, g.name, String(g.sets), g.siteSets ?? null]),
    })),
    drawings: captures.map((c) => [c.id, c.itemId, c.status, c.updatedAt.toISOString()]),
    costings: [...new Set(costings.map((c) => c.itemId))].map((itemId) => costings.find((c) => c.itemId === itemId)!.id),
    applied: costings.filter((c) => c.applied).map((c) => c.id),
  });
}

/** Current BOM version of a docket (cheap: no drawing reading, no costing summary) – for the offer gate. */
export async function currentFingerprint(docketId: number): Promise<string | null> {
  const docket = await prisma.dockerPartyName.findUnique({ where: { id: docketId }, select: { docketNoQtnNo: true } });
  if (!docket) return null;
  const no = docket.docketNoQtnNo ? normalizeDocketNo(docket.docketNoQtnNo) : '';
  const all = no ? await prisma.itemTable.findMany({ where: { docketNoQtnNo: { equals: no, mode: 'insensitive' } }, orderBy: { id: 'asc' } }) : [];
  const items = all.filter((i) => !excluded(i));
  const ids = items.map((i) => i.id);
  const [allBoms, costings, captures] = await Promise.all([
    prisma.itemBom.findMany({ where: { OR: [{ itemId: { in: ids } }, { docketId }] }, orderBy: { id: 'desc' }, include: { lines: { orderBy: { rowNo: 'asc' } }, groups: { orderBy: { seq: 'asc' } } } }),
    ids.length ? prisma.itemCosting.findMany({ where: { itemId: { in: ids } }, orderBy: { id: 'desc' }, select: { id: true, itemId: true, applied: true } }) : Promise.resolve([]),
    ids.length ? prisma.drawingCapture.findMany({ where: { itemId: { in: ids }, status: { not: 'SUPERSEDED' } }, orderBy: { id: 'desc' }, select: { id: true, itemId: true, status: true, updatedAt: true } }) : Promise.resolve([]),
  ]);
  const latest = new Map<number, (typeof allBoms)[number]>();
  for (const b of allBoms) if (!latest.has(b.itemId)) latest.set(b.itemId, b);
  return fingerprintFrom(items, [...latest.values()], captures, costings);
}

/** Last approved BOM of the same item for the same utility / state, and the sell-rate band of recent offers. */
async function addHistory(
  items: ItemIn[],
  docket: { id: number; utility: string | null; state: string | null; deliveryState: string | null; docketNoQtnNo: string | null },
  sections: DocketCheckInput['sections'],
  tol: Tolerances,
  structureTypes: Map<number, string | null>,
) {
  const names = [...new Set(items.map((i) => norm(i.ourItemName)).filter(Boolean))];
  if (!names.length) return;
  const own = new Set(items.map((i) => i.id));
  const others = (await prisma.itemTable.findMany({ where: { OR: names.map((n) => ({ ourItemName: { equals: n, mode: 'insensitive' as const } })) }, select: { id: true, ourItemName: true, docketNoQtnNo: true } })).filter((o) => !own.has(o.id));
  if (!others.length) return;
  const oIds = others.map((o) => o.id);
  const months = tol.rateBandMonths ?? 6;
  const since = new Date();
  since.setMonth(since.getMonth() - months);
  const [boms, costs, dockets] = await Promise.all([
    prisma.itemBom.findMany({ where: { itemId: { in: oIds }, status: 'CONFIRMED' }, orderBy: { id: 'desc' }, include: { lines: true, _count: { select: { groups: true } } } }),
    prisma.itemCosting.findMany({ where: { itemId: { in: oIds }, applied: true, quoteDate: { gte: since } }, select: { itemId: true, sellPerKg: true } }),
    prisma.dockerPartyName.findMany({ where: { docketNoQtnNo: { in: [...new Set(others.map((o) => normalizeDocketNo(o.docketNoQtnNo)).filter(Boolean))] } }, select: { docketNoQtnNo: true, utility: true, state: true, deliveryState: true } }),
  ]);
  const stateOf = (d: { state: string | null; deliveryState: string | null }) => norm(d.deliveryState || d.state);
  for (const it of items) {
    const n = norm(it.ourItemName);
    if (!n) continue;
    const same = others.filter((o) => norm(o.ourItemName) === n);
    // C10: utility + state, then utility, then state (never another utility AND another state).
    let best: { b: (typeof boms)[number]; level: string; rank: number; docketNo: string | null } | null = null;
    for (const b of boms) {
      const o = same.find((x) => x.id === b.itemId);
      if (!o) continue;
      // Same item = same item name AND, when both BOMs name it, the same structure type (generic
      // names such as "11 KV GI Fabricated Structures" cover different structures).
      const st = norm(structureTypes.get(it.id));
      if (st && norm(b.structureType) && norm(b.structureType) !== st) continue;
      const d = dockets.find((x) => normalizeDocketNo(x.docketNoQtnNo) === normalizeDocketNo(o.docketNoQtnNo));
      if (!d) continue;
      const u = !!docket.utility && norm(d.utility) === norm(docket.utility);
      const s = !!stateOf(docket) && stateOf(d) === stateOf(docket);
      const rank = u && s ? 3 : u ? 2 : s ? 1 : 0;
      if (!rank) continue;
      if (!best || rank > best.rank) best = { b, level: u && s ? 'same utility + state' : u ? 'same utility' : 'same state', rank, docketNo: o.docketNoQtnNo };
    }
    if (best) {
      const lines = best.b.lines.map((l) => ({ id: l.id, rowNo: l.rowNo, markNo: l.markNo, description: l.description, section: l.section, sectionKey: l.sectionKey, lengthMm: l.lengthMm, qtyPerSet: dec(l.qtyPerSet), kgPerM: dec(l.kgPerM), unitWtKg: dec(l.unitWtKg), category: l.category, scope: l.scope, rateKey: l.rateKey, groupId: l.groupId }));
      const bomIn = { id: best.b.id, itemId: best.b.itemId, source: best.b.source, drawingRef: null, fileName: null, galvanised: best.b.galvanised, painted: best.b.painted, billingBasis: best.b.billingBasis, status: best.b.status, lines, groups: [] };
      it.history = {
        bomId: best.b.id,
        docketNo: best.docketNo,
        level: best.level,
        wtPerSetKg: wtPerSet(bomIn, sections),
        marks: lines.filter((l) => l.category === 'STRUCTURE' && l.scope === 'IN_SCOPE').map((l) => l.markNo ?? '').filter((m) => normMark(m)),
        structures: best.b._count.groups,
      };
    }
    const rates = costs.filter((c) => same.some((o) => o.id === c.itemId)).map((c) => c.sellPerKg.toNumber()).filter((v) => v > 0);
    if (rates.length) it.rateBand = { n: rates.length, min: Math.min(...rates), max: Math.max(...rates) };
  }
}
