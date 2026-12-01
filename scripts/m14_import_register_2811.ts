// M14 (Puja 28-11): migrate Samrat's planning register "CEEBUILD ORDER TO EXECUTION" / BOM AGAINST PLANING
// (snapshot 28-11-2026, sheet 1ERTIcO4Ogm9VsWoSGYnmVt1hsJq7-0W4hdTGx6Xx5vA) into the app DB.
// No live link to the sheet: the snapshot is read once into a JSON file ({header, rows: [{row, values}]},
// see docs/REGISTER_2811_IMPORT.md) and this script loads that file.
//
// Run (writes to DATABASE_URL):
//   node --env-file=.env --conditions=react-server --import tsx scripts/m14_import_register_2811.ts <raw.json>
//        [--po=NC26Y-00008,NC26Y-00016,O226Y-00051] [--correction] [--label=<text>] [--dry] [--report=<dir>] [--report-only]
//
// Idempotent: lots and lines are upserted on their natural keys (source REGISTER_2811), so a re-run
// changes nothing and a corrected sheet (Samrat's corrections, --correction) updates the rows in place,
// keeping the old values in register_lines.correction. Lines are never deleted.
// Existing tables: an order already in the app with a BOM keeps it; the register marks are linked to its
// pieces on PO + mark (merged, no second entry). An order in the app with no BOM gets a DRAFT BOM upload
// (source REGISTER_2811) built from the register, rebuilt on each run while it is still a draft.

import fs from 'node:fs';
import path from 'node:path';
import type { Prisma } from '@prisma/client';
import {
  REGISTER_SOURCE,
  FLAG_LABELS,
  draftPieces,
  markKey,
  poKey,
  poLabel,
  transformRegister,
  type RegisterRecord,
} from '../src/lib/register/transform';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const opt = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');
const dry = args.includes('--dry');
const correction = args.includes('--correction');
const poFilter = opt('po')?.split(',').map((s) => poKey(s.trim())).filter(Boolean) ?? null;
const label = opt('label') ?? (correction ? 'Correction import' : 'Register snapshot 28-11-2026');
const reportDir = opt('report');
if (!file) throw new Error('Usage: m14_import_register_2811.ts <raw.json> [--po=A,B] [--correction] [--label=..] [--dry] [--report=<dir>]');

const LINK_FLAGS = ['NO_APP_ORDER', 'MERGED_APP_BOM', 'MARK_NOT_IN_APP_BOM', 'DRAFT_BOM'];
const d = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null);
const chunk = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** Columns compared for a correction (what Samrat may change). */
const CORRECTABLE = [
  'markNo', 'section', 'lengthMm', 'unitWtKg', 'qtyPerSet', 'setsRequired', 'reqNos', 'reqKg', 'rmIndentWtKg', 'indentNo', 'indentKind',
  'rmOrderLengthMm', 'rmKgPerM', 'rmOrderQty', 'rmReceivedLength', 'rmReceivedQty', 'processDone', 'jobWork', 'estFinishWtKg',
  'actualFinishWtKg', 'inspectionOffer', 'inspectionDone', 'diReceived', 'anlParty', 'giParty', 'jobAllocatedTo',
] as const;

function lineData(r: RegisterRecord, lotId: number, orderId: number | null) {
  return {
    source: REGISTER_SOURCE,
    rowKey: r.rowKey,
    sheetRow: r.sheetRow,
    lotId,
    orderId,
    poNumber: r.poNumber,
    poNumberRaw: r.poNumberRaw,
    splitIndex: r.splitIndex,
    splitCount: r.splitCount,
    poDate: d(r.poDate),
    partyItemCode: r.partyItemCode,
    partyItem: r.partyItem,
    tallyOrderNo: r.tallyOrderNo,
    tallyItem: r.tallyItem,
    client: r.client,
    clientRaw: r.clientRaw,
    project: r.project,
    state: r.state,
    workType: r.workType,
    delAddress: r.delAddress,
    giType: r.giType,
    setNo: r.setNo,
    bomSlNo: r.bomSlNo,
    itemDescription: r.itemDescription,
    memberDescription: r.memberDescription,
    markNo: r.markNo,
    rmType: r.rmType,
    section: r.section,
    sectionKey: null as string | null,
    lengthMm: r.lengthMm,
    unitWtKg: r.unitWtKg,
    cuttingLengthMm: r.cuttingLengthMm,
    prodUnitWtKg: r.prodUnitWtKg,
    rmIndentWtKg: r.rmIndentWtKg,
    qtyPerSet: r.qtyPerSet,
    setsRequired: r.setsRequired,
    reqNos: r.reqNos,
    reqKg: r.reqKg,
    combinedReqNos: r.combinedReqNos,
    combinedReqKg: r.combinedReqKg,
    route: r.route,
    routeRaw: r.routeRaw,
    finalSfgStage: r.finalSfgStage,
    finalFgStage: r.finalFgStage,
    anlParty: r.anlParty,
    giParty: r.giParty,
    indentKind: r.indentKind,
    indentNo: r.indentNo,
    indentNote: r.indentNote,
    rmOrderLengthMm: r.rmOrderLengthMm,
    rmKgPerM: r.rmKgPerM,
    rmOrderQty: r.rmOrderQty,
    rmReceivedLength: r.rmReceivedLength,
    rmReceivedQty: r.rmReceivedQty,
    rmKgPerMIs: r.rmKgPerMIs,
    kgmDiffPct: r.kgmDiffPct,
    jobAllocatedDate: d(r.jobAllocatedDate),
    jobAllocatedTo: r.jobAllocatedTo,
    jobTargetDate: d(r.jobTargetDate),
    jobActualReturnDate: d(r.jobActualReturnDate),
    processDone: r.processDone as Prisma.InputJsonValue,
    jobWork: r.jobWork as Prisma.InputJsonValue,
    inspectionOffer: r.inspectionOffer,
    inspectionDone: r.inspectionDone,
    diReceived: r.diReceived,
    drawingUrl: r.drawingUrl,
    actualFinishWtKg: r.actualFinishWtKg,
    estFinishWtKg: r.estFinishWtKg,
    flags: orderId ? r.flags : [...r.flags, 'NO_APP_ORDER'],
    tbcFields: r.tbcFields,
    raw: r.raw as Prisma.InputJsonValue,
  };
}

const plain = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'object' && 'toNumber' in (v as object) ? (v as { toNumber(): number }).toNumber() : v);

async function main() {
  const { prisma } = await import('../src/lib/prisma');
  const { sectionKey } = await import('../src/lib/bom/parse');
  const { checkPieces } = await import('../src/lib/bom/checks');

  const { applyRegisterDuplicates } = await import('../src/lib/legacy/planningCleanDb');
  const { s4Exclusion } = await import('../src/lib/legacy/planningClean');

  const snap = JSON.parse(fs.readFileSync(file!, 'utf8')) as { header: string[]; rows: { row: number; values: string[] }[]; spreadsheetId?: string; snapshot?: string };
  // Puja 01-12-2026: formula-residue rows / rows with no PLANING NO are excluded (same rule as the legacy load).
  const keptRows = snap.rows.filter((r) => !s4Exclusion(snap.header, r.values));
  if (keptRows.length < snap.rows.length) console.log(`Excluded ${snap.rows.length - keptRows.length} formula-residue / no-planning-no rows`);
  const result = transformRegister(keptRows, snap.header);
  const records = poFilter ? result.records.filter((r) => poFilter.includes(poKey(r.poNumber))) : result.records;
  console.log(
    `DB ${String(process.env.DATABASE_URL).replace(/\/\/[^@]+@/, '//***@')}${dry ? ' (DRY RUN)' : ''} · ${label}\n` +
      `Sheet rows ${result.sheetRows}: blank ${result.blankRows}, rejected ${result.rejected.length}, multi-PO rows ${result.multiPoRows}, records ${result.records.length}` +
      (poFilter ? ` · this run: ${records.length} records for ${poFilter.join(', ')}` : ''),
  );

  const orders = await prisma.order.findMany({ select: { id: true, poNumber: true, project: true, state: true } });
  const orderByPo = new Map(orders.map((o) => [poKey(o.poNumber), o]));
  const orderOf = (po: string) => orderByPo.get(poKey(po)) ?? null;

  if (dry) {
    const matched = new Set(records.filter((r) => orderOf(r.poNumber)).map((r) => r.poNumber));
    console.log(`Dry run: ${records.length} records, ${new Set(records.map((r) => r.poNumber)).size} POs, ${matched.size} in the app: ${[...matched].join(', ')}`);
    await prisma.$disconnect();
    return;
  }

  if (args.includes('--report-only')) {
    await writeReport(reportDir ?? '.', result, orderOf);
    await prisma.$disconnect();
    return;
  }

  // 1. Planning lots.
  const lotIds = new Map<string, number>();
  const lotRecs = new Map<string, RegisterRecord[]>();
  for (const r of records) {
    const k = `${r.lot.planningNo}|${r.poNumber}`;
    if (!lotRecs.has(k)) lotRecs.set(k, []);
    lotRecs.get(k)!.push(r);
  }
  for (const [k, rs] of lotRecs) {
    const l = rs[0].lot;
    const data = {
      orderId: orderOf(l.poNumber)?.id ?? null,
      planningDate: d(l.planningDate),
      planningQty: l.planningQty,
      uom: l.uom,
      poQty: l.poQty,
      mcNo: l.mcNo,
      mcDate: d(l.mcDate),
      mcQty: l.mcQty,
      requireDate: d(l.requireDate),
      client: l.client,
      project: l.project,
      state: l.state,
      lineCount: rs.length,
      splitUnclear: rs.some((r) => r.lot.splitUnclear),
    };
    const lot = await prisma.registerPlanningLot.upsert({
      where: { source_planningNo_poNumber: { source: REGISTER_SOURCE, planningNo: l.planningNo, poNumber: l.poNumber } },
      create: { source: REGISTER_SOURCE, planningNo: l.planningNo, poNumber: l.poNumber, ...data },
      update: data,
      select: { id: true },
    });
    lotIds.set(k, lot.id);
  }

  // 2. Lines: create new ones in bulk, update the others (a correction keeps the old values).
  const existing = new Map<string, Record<string, unknown>>();
  for (const keys of chunk(records.map((r) => r.rowKey), 1000)) {
    for (const e of await prisma.registerLine.findMany({ where: { source: REGISTER_SOURCE, rowKey: { in: keys } } })) existing.set(e.rowKey, e as unknown as Record<string, unknown>);
  }
  let created = 0;
  let updated = 0;
  let corrected = 0;
  const fresh: ReturnType<typeof lineData>[] = [];
  const now = new Date();
  for (const r of records) {
    const data = lineData(r, lotIds.get(`${r.lot.planningNo}|${r.poNumber}`)!, orderOf(r.poNumber)?.id ?? null);
    data.sectionKey = sectionKey(r.rmType && r.section && /^\d/.test(r.section) ? `${r.rmType} ${r.section}` : r.section);
    const old = existing.get(r.rowKey);
    if (!old) {
      fresh.push(data);
      continue;
    }
    // Link flags are set again in step 3; keep them until then.
    const keepLink = ((old.flags as string[]) ?? []).filter((f) => LINK_FLAGS.includes(f) && f !== 'NO_APP_ORDER');
    const upd: Record<string, unknown> = { ...data, flags: [...new Set([...data.flags, ...keepLink])], bomPieceId: old.bomPieceId ?? null };
    if (correction) {
      const changes: Record<string, [unknown, unknown]> = {};
      for (const f of CORRECTABLE) {
        const a = JSON.stringify(plain(old[f]));
        const b = JSON.stringify(plain((data as Record<string, unknown>)[f]));
        if (a !== b) changes[f] = [plain(old[f]), plain((data as Record<string, unknown>)[f])];
      }
      if (Object.keys(changes).length) {
        const prev = Array.isArray(old.correction) ? (old.correction as unknown[]) : [];
        upd.correction = [...prev, { at: now.toISOString(), label, changes }] as Prisma.InputJsonValue;
        upd.correctedAt = now;
        corrected++;
      }
    }
    await prisma.registerLine.update({ where: { id: old.id as number }, data: upd as Prisma.RegisterLineUncheckedUpdateInput });
    updated++;
  }
  for (const part of chunk(fresh, 500)) {
    await prisma.registerLine.createMany({ data: part });
    created += part.length;
  }
  console.log(`Lots ${lotIds.size} · lines created ${created}, updated ${updated}${correction ? `, corrected ${corrected}` : ''}`);

  // 2b. Repeated lines (same planning no + PO + mark + item + qty): keep the first, mark the others.
  const dups = await applyRegisterDuplicates(prisma);
  console.log(`Repeated lines marked duplicate (ignored by the screens and the draft BOM): ${dups.size}`);

  // 3. Existing tables: merge into the app BOM (PO + mark), or a draft BOM for an order with none.
  const masterRows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, kgPerM: true, approved: true } });
  const master = new Map(masterRows.map((s) => [s.sectionKey, { kgPerM: Number(s.kgPerM), approved: s.approved }]));
  const touched = [...new Set(records.map((r) => orderOf(r.poNumber)?.id).filter((x): x is number => !!x))];
  const bomSummary: string[] = [];
  for (const orderId of touched) {
    const order = orders.find((o) => o.id === orderId)!;
    const lines = await prisma.registerLine.findMany({ where: { source: REGISTER_SOURCE, orderId, duplicateOfId: null }, include: { lot: { select: { planningNo: true } } }, orderBy: [{ sheetRow: 'asc' }, { splitIndex: 'asc' }] });
    const latest = await prisma.bomUpload.findFirst({ where: { orderId }, orderBy: { id: 'desc' }, include: { pieces: { select: { id: true, markNo: true } } } });
    const setFlags = async (id: number, flags: string[], add: string | null, bomPieceId: number | null) =>
      prisma.registerLine.update({ where: { id }, data: { flags: [...flags.filter((f) => !LINK_FLAGS.includes(f)), ...(add ? [add] : [])], bomPieceId } });

    if (latest && (latest.source !== REGISTER_SOURCE || latest.status === 'CORRECT')) {
      // Merge: the app BOM stays the one entry; each register mark is linked to its piece.
      const byMark = new Map<string, number>();
      for (const p of latest.pieces) if (p.markNo && !byMark.has(markKey(p.markNo))) byMark.set(markKey(p.markNo), p.id);
      let hit = 0;
      for (const l of lines) {
        const pid = byMark.get(markKey(l.markNo)) ?? null;
        if (pid) hit++;
        await setFlags(l.id, l.flags, latest.source === REGISTER_SOURCE ? 'DRAFT_BOM' : pid ? 'MERGED_APP_BOM' : 'MARK_NOT_IN_APP_BOM', pid);
      }
      bomSummary.push(`PO ${order.poNumber}: app BOM upload #${latest.id} kept; ${hit}/${lines.length} register lines merged on mark`);
    } else {
      // Draft BOM from the register (rebuilt while it is a draft).
      const pieces = draftPieces(lines.map((l) => ({
        rowKey: l.rowKey, markNo: l.markNo, memberDescription: l.memberDescription, itemDescription: l.itemDescription, rmType: l.rmType,
        section: l.section, lengthMm: l.lengthMm === null ? null : Number(l.lengthMm), qtyPerSet: l.qtyPerSet === null ? null : Number(l.qtyPerSet),
        setsRequired: l.setsRequired === null ? null : Number(l.setsRequired), reqNos: l.reqNos === null ? null : Number(l.reqNos),
        reqKg: l.reqKg === null ? null : Number(l.reqKg), rmKgPerM: l.rmKgPerM === null ? null : Number(l.rmKgPerM),
        unitWtKg: l.unitWtKg === null ? null : Number(l.unitWtKg), flags: l.flags, planningNo: l.lot.planningNo,
      })));
      const keys = pieces.map((p) => sectionKey(p.section));
      const flags = checkPieces(pieces.map((p, i) => ({ ...p, sectionKey: keys[i] })), master);
      await prisma.$transaction(async (tx) => {
        if (latest) await tx.bomUpload.delete({ where: { id: latest.id } });
        const up = await tx.bomUpload.create({
          data: {
            orderId,
            fileName: 'Planning register 28-11-2026 (BOM AGAINST PLANING)',
            sheetName: 'BOM AGAINST PLANING',
            columnMap: { source: REGISTER_SOURCE, spreadsheetId: snap.spreadsheetId ?? null, note: 'One piece per mark; planning lots added up' } as Prisma.InputJsonValue,
            rowCount: pieces.length,
            status: 'DRAFT',
            source: REGISTER_SOURCE,
            uploadedByName: 'Register import (M14)',
          },
        });
        await tx.bomPiece.createMany({
          data: pieces.map((p, i) => {
            const issues = [flags[i].issues, p.splitUnclear ? 'Qty split between POs unclear (Samrat to confirm): that lot is not in the total' : null].filter(Boolean).join('; ');
            return {
              uploadId: up.id, orderId, rowNo: p.rowNo, markNo: p.markNo, description: p.description, section: p.section, sectionKey: keys[i],
              lengthMm: p.lengthMm, qtyPerSet: p.qtyPerSet, sets: p.sets, totalQty: p.totalQty, kgPerM: p.kgPerM, unitWtKg: p.unitWtKg,
              totalWtKg: p.totalWtKg, raw: { source: REGISTER_SOURCE, planningNos: p.planningNos, rows: p.rowKeys.length } as Prisma.InputJsonValue,
              ...flags[i], flagBlankQty: flags[i].flagBlankQty || p.totalQty === null, issues: issues || null,
            };
          }),
        });
        const made = await tx.bomPiece.findMany({ where: { uploadId: up.id }, select: { id: true, rowNo: true } });
        const idByRow = new Map(made.map((m) => [m.rowNo, m.id]));
        const lineByKey = new Map(lines.map((l) => [l.rowKey, l]));
        for (const p of pieces) for (const k of p.rowKeys) {
          const l = lineByKey.get(k)!;
          await tx.registerLine.update({ where: { id: l.id }, data: { flags: [...l.flags.filter((f) => !LINK_FLAGS.includes(f)), 'DRAFT_BOM'], bomPieceId: idByRow.get(p.rowNo) ?? null } });
        }
        await tx.editLog.create({ data: { tableName: 'bom_uploads', recordId: up.id, fieldName: 'ALL_FIELDS', oldValue: latest ? `REGISTER draft #${latest.id} replaced` : 'NONE (New Record)', newValue: JSON.stringify({ orderId, poNumber: order.poNumber, source: REGISTER_SOURCE, pieces: pieces.length, lines: lines.length }), userName: 'Register import (M14)' } });
      }, { timeout: 120_000 });
      bomSummary.push(`PO ${order.poNumber}: draft BOM (${pieces.length} pieces from ${lines.length} register lines)${latest ? ` replaced draft #${latest.id}` : ''}`);
    }

    // Project / State on the order: filled only when blank.
    const first = lines.find((l) => l.project) ?? null;
    const fill: Record<string, string> = {};
    if (!order.project && first?.project) fill.project = first.project;
    if (!order.state && first?.state) fill.state = first.state;
    if (Object.keys(fill).length) {
      await prisma.order.update({ where: { id: orderId }, data: fill });
      for (const [f, v] of Object.entries(fill)) await prisma.editLog.create({ data: { tableName: 'orders', recordId: orderId, fieldName: f, oldValue: null, newValue: v, userName: 'Register import (M14)' } });
      bomSummary.push(`PO ${order.poNumber}: ${Object.keys(fill).join(' + ')} filled from the register`);
    }
  }
  bomSummary.forEach((s) => console.log('  ' + s));

  await prisma.registerImportRun.create({
    data: {
      source: REGISTER_SOURCE, kind: correction ? 'CORRECTION' : 'LOAD', label, file: path.basename(file!), poFilter: poFilter?.join(',') ?? null,
      counts: { sheetRows: result.sheetRows, blank: result.blankRows, rejected: result.rejected.length, records: records.length, lots: lotIds.size, created, updated, corrected, orders: touched.length, bom: bomSummary } as Prisma.InputJsonValue,
    },
  });

  if (reportDir) await writeReport(reportDir, result, orderOf);
  await prisma.$disconnect();
}

/** Reconciliation: sheet vs imported by PO, rejected and flagged rows (markdown + xlsx). */
async function writeReport(dir: string, result: ReturnType<typeof transformRegister>, orderOf: (po: string) => { id: number; poNumber: string } | null) {
  const { prisma } = await import('../src/lib/prisma');
  const XLSX = await import('xlsx');
  const db = await prisma.registerLine.findMany({ where: { source: REGISTER_SOURCE }, select: { rowKey: true, poNumber: true, flags: true, reqKg: true, orderId: true, markNo: true } });
  const dbKeys = new Set(db.map((l) => l.rowKey));
  const pos = [...new Set(result.records.map((r) => r.poNumber))];
  const appBomMarks = await prisma.bomPiece.findMany({ where: { upload: { OR: [{ source: null }, { source: { not: REGISTER_SOURCE } }] } }, select: { orderId: true, markNo: true, order: { select: { poNumber: true } } } });
  const marksByOrder = new Map<string, Set<string>>();
  for (const p of appBomMarks) {
    if (!p.markNo) continue;
    if (!marksByOrder.has(p.order.poNumber)) marksByOrder.set(p.order.poNumber, new Set());
    marksByOrder.get(p.order.poNumber)!.add(markKey(p.markNo));
  }
  const cnt = (rs: RegisterRecord[], f: string) => rs.filter((r) => r.flags.includes(f)).length;
  const byPo = pos.map((po) => {
    const rs = result.records.filter((r) => r.poNumber === po);
    const imported = rs.filter((r) => dbKeys.has(r.rowKey)).length;
    const lines = db.filter((l) => l.poNumber === po);
    const order = orderOf(po);
    // A PO not in the app whose marks mostly appear in an app order's BOM: possible duplicate under another PO no.
    let possibleDup = '';
    if (!order) {
      const marks = new Set(rs.map((r) => markKey(r.markNo)).filter(Boolean));
      for (const [appPo, set] of marksByOrder) {
        const hit = [...marks].filter((m) => set.has(m)).length;
        if (hit >= 3 && hit / marks.size >= 0.5) possibleDup += `${appPo} (${hit}/${marks.size} marks) `;
      }
    }
    return {
      PO: po,
      Label: poLabel(po, rs[0].client, rs[0].project, rs[0].state),
      Client: rs[0].client ?? '',
      State: rs[0].state ?? '',
      'Sheet rows': new Set(rs.map((r) => r.sheetRow)).size,
      'Records (after split)': rs.length,
      Imported: imported,
      'Not imported': rs.length - imported,
      'Required kg': Math.round(rs.reduce((a, r) => a + (r.reqKg ?? 0), 0)),
      'App order': order ? `#${order.id}` : 'not in app',
      'Merged with app BOM': lines.filter((l) => l.flags.includes('MERGED_APP_BOM')).length,
      'Mark not in app BOM': lines.filter((l) => l.flags.includes('MARK_NOT_IN_APP_BOM')).length,
      'In draft BOM': lines.filter((l) => l.flags.includes('DRAFT_BOM')).length,
      'To be confirmed': cnt(rs, 'TBC'),
      'Qty split unclear': cnt(rs, 'QTY_SPLIT_UNCLEAR'),
      'kg/m differs from IS': cnt(rs, 'KGM_DIFF_IS'),
      'PO ref not a PO no': cnt(rs, 'PO_REF_NOT_PO'),
      'Possible duplicate of': possibleDup.trim(),
    };
  });
  byPo.sort((a, b) => String(a.PO).localeCompare(String(b.PO)));
  const flagged = result.records
    .filter((r) => r.flags.some((f) => ['QTY_SPLIT_UNCLEAR', 'QTY_SPLIT_FROM_SETS', 'KGM_DIFF_IS', 'PO_REF_NOT_PO', 'DRAWING_PENDING', 'NO_MARK', 'REPEAT_KEY'].includes(f)))
    .map((r) => ({
      'Sheet row': r.sheetRow, PO: r.poNumber, 'PO cell': r.poNumberRaw.replace(/\n/g, ' / '), Planning: r.lot.planningNo, Mark: r.markNo ?? '', Section: r.section ?? '',
      'Req nos': r.reqNos ?? '', 'Req kg': r.reqKg ?? '', 'Combined nos': r.combinedReqNos ?? '', 'Combined kg': r.combinedReqKg ?? '',
      'kg/m': r.rmKgPerM ?? '', 'kg/m IS': r.rmKgPerMIs ?? '', 'Diff %': r.kgmDiffPct ?? '',
      Flags: r.flags.filter((f) => f !== 'TBC').map((f) => FLAG_LABELS[f] ?? f).join('; '),
    }));
  const tbcByField = new Map<string, number>();
  for (const r of result.records) for (const f of r.tbcFields) tbcByField.set(f, (tbcByField.get(f) ?? 0) + 1);
  const rejected = result.rejected.map((r) => ({ 'Sheet row': r.sheetRow, Reason: r.reason, PO: r.poNumberRaw, Planning: r.planningNo ?? '', Mark: r.markNo ?? '' }));

  const totalImported = byPo.reduce((a, r) => a + r.Imported, 0);
  const md: string[] = [];
  md.push(`# Planning register migration – reconciliation`);
  md.push('');
  md.push(`Source: "CEEBUILD ORDER TO EXECUTION – BOM AGAINST PLANNING" snapshot 28-11-2026 (sheet BOM AGAINST PLANING), loaded into the Ceebuild app DB (source REGISTER_2811). Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC.`);
  md.push('');
  md.push(`| | Rows |`);
  md.push(`|---|---|`);
  md.push(`| Sheet data rows (row 4 to ${3 + result.sheetRows}) | ${result.sheetRows} |`);
  md.push(`| Blank formula rows skipped | ${result.blankRows} |`);
  md.push(`| Rejected | ${result.rejected.length} |`);
  md.push(`| Rows with data | ${result.sheetRows - result.blankRows - result.rejected.length} |`);
  md.push(`| Rows with several POs in one cell (split into one record per PO) | ${result.multiPoRows} |`);
  md.push(`| Records after the split | ${result.records.length} |`);
  md.push(`| Imported (in the app DB) | ${totalImported} |`);
  md.push(`| POs / planning refs | ${pos.length} (in the app: ${byPo.filter((r) => r['App order'] !== 'not in app').length}) |`);
  md.push('');
  md.push(`Flags (records): To be confirmed ${result.records.filter((r) => r.flags.includes('TBC')).length} · Qty split unclear ${result.records.filter((r) => r.flags.includes('QTY_SPLIT_UNCLEAR')).length} · Qty split from sets ${result.records.filter((r) => r.flags.includes('QTY_SPLIT_FROM_SETS')).length} · kg/m differs from IS ${result.records.filter((r) => r.flags.includes('KGM_DIFF_IS')).length} · PO ref not a PO no ${result.records.filter((r) => r.flags.includes('PO_REF_NOT_PO')).length}`);
  md.push('');
  md.push('## By PO');
  md.push('');
  const cols = Object.keys(byPo[0]);
  md.push(`| ${cols.join(' | ')} |`);
  md.push(`|${cols.map(() => '---').join('|')}|`);
  for (const r of byPo) md.push(`| ${cols.map((c) => String((r as Record<string, unknown>)[c]).replace(/\|/g, '/').replace(/\n/g, ' ')).join(' | ')} |`);
  md.push('');
  md.push('## Rejected rows');
  md.push('');
  md.push('| Sheet row | Reason | PO | Planning | Mark |');
  md.push('|---|---|---|---|---|');
  for (const r of rejected) md.push(`| ${r['Sheet row']} | ${r.Reason} | ${r.PO || '–'} | ${r.Planning || '–'} | ${r.Mark || '–'} |`);
  md.push('');
  md.push('## "To be confirmed" columns (error cells in the sheet, not imported as zero)');
  md.push('');
  md.push('| Column | Records |');
  md.push('|---|---|');
  for (const [f, n] of [...tbcByField].sort((a, b) => b[1] - a[1])) md.push(`| ${f} | ${n} |`);
  md.push('');
  md.push(`## Flagged rows (${flagged.length}; full list in the xlsx)`);
  md.push('');
  const fcols = Object.keys(flagged[0] ?? {});
  md.push(`| ${fcols.join(' | ')} |`);
  md.push(`|${fcols.map(() => '---').join('|')}|`);
  for (const r of flagged.filter((x) => !/^kg\/m differs from IS$/.test(x.Flags))) md.push(`| ${fcols.map((c) => String((r as Record<string, unknown>)[c]).replace(/\|/g, '/')).join(' | ')} |`);
  md.push('');
  md.push(`Rows flagged only "kg/m differs from IS": ${flagged.filter((x) => /^kg\/m differs from IS$/.test(x.Flags)).length} (listed in the xlsx, sheet Flagged).`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'register_reconciliation.md'), md.join('\n'));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(byPo), 'By PO');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rejected.length ? rejected : [{ 'Sheet row': '', Reason: 'none' }]), 'Rejected');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(flagged), 'Flagged');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([...tbcByField].map(([c, n]) => ({ Column: c, Records: n }))), 'To be confirmed');
  fs.writeFileSync(path.join(dir, 'register_reconciliation.xlsx'), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer);
  console.log(`Reconciliation written to ${dir}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
