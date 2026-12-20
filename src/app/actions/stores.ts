'use server';

import { isAdminRole } from '@/lib/auth/session';
import { UserError } from '@/lib/actionResult';
import { redirect } from 'next/navigation';
import { write } from '@/lib/actionResult';
import { rolesWith } from '@/lib/auth/permissions';
import type { Role } from '@/lib/auth/session';
import type { AuthUser } from '@/lib/auth/server';
import { flushOutbox, updateStoresSettings } from '@/modules/stores/server/common';
import { addTcToReceipt, decideLotReview, queueReceiptNote, readTcCapped, reviewTc, saveChecklist, saveHeat, saveInward, savePurchaseEntry } from '@/modules/stores/server/inward';
import { isRmReceiptFileKey, TC_UPLOAD_CAP } from '@/lib/stores/tc';
import { addChallanItems, saveChallanExt, saveSample } from '@/modules/stores/server/galv';
import { addScrapSale, deleteScrapEntry, generateScrapFromCuts } from '@/modules/stores/server/scrap';
import { addComplaint, decideMinStock, deleteMove, issueItem, proposeMinStock, receiveItem, saveStoreItem, updateComplaint } from '@/modules/stores/server/storesMaster';
import { addPurchaseRef, autoMatchPurchaseRefs, closeStockTake, confirmPurchaseRef, countLines, setStockGrade, startStockTake } from '@/modules/stores/server/trace';
import * as wip from '@/modules/stores/server/wip';
import { decideSpareMoq, saveSpareRow } from '@/modules/stores/server/spares';
import { addReworkItem, addReworkItemCost, approveRework, deleteReworkItem, deleteReworkItemCost, setReworkStatus } from '@/modules/rework/server/items';

// Stores, scrap, RM inward / TC, galvanising receipt, rework tab, traceability (02-12-2026).
// Plain <form action> server actions: each runs through write() (role gate), then redirects back with ?msg=.

type Input = Record<string, unknown>;
type Fn = (user: AuthUser, input: Input, fd: FormData) => Promise<string | void>;

const ADMIN: Role[] = ['Admin'];
const EDITORS: Role[] = ['Admin', 'User'];
// Rework cost booked to the order (Admin / Management / Office, same as the Rework page shows it).
const REWORK_COST: Role[] = ['Admin', 'User', 'Execution'];

function backOf(fd: FormData) {
  const b = String(fd.get('_back') ?? '/factory/stores');
  return b.startsWith('/') && !b.startsWith('//') ? b : '/factory/stores';
}
function inputOf(fd: FormData): Input {
  const o: Input = {};
  for (const [k, v] of fd.entries()) if (typeof v === 'string') o[k] = v;
  return o;
}
async function run(fd: FormData, roles: Role[], fn: Fn) {
  const back = backOf(fd);
  const r = await write((user) => fn(user, inputOf(fd), fd), { roles });
  const msg = r.success ? (r.data || 'Saved.') : `ERR:${r.error}`;
  const u = new URL(back, 'http://x');
  u.searchParams.set('msg', msg.slice(0, 600));
  redirect(u.pathname + u.search + u.hash);
}
const id = (v: unknown) => Number(v) || 0;

// ---------------------------------------------------------------- settings / outbox
export async function saveStoresSettingsForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    await updateStoresSettings(i, u);
    return 'Stores settings saved.';
  });
}
export async function flushOutboxForm(fd: FormData) {
  await run(fd, ADMIN, async () => {
    const r = await flushOutbox();
    return r.length ? `${r.filter((x) => x.ok).length} of ${r.length} queued message(s) sent.` : 'Nothing queued (held messages are never sent while auto-send is OFF).';
  });
}

// ---------------------------------------------------------------- RM inward / TC
/** Bought-out received at the factory (user 14-12-2026): "received now" per bought-out line on Factory › RM inward. */
export async function boReceiptsFactoryForm(fd: FormData) {
  await run(fd, rolesWith('receipt.edit'), async (u, i) => {
    const rows = Object.keys(i).filter((k) => k.startsWith('rcv_') && String(i[k] ?? '').trim() !== '').map((k) => ({ id: Number(k.slice(4)), qty: Number(String(i[k]).replace(/,/g, '')) }));
    const { recordBoReceipts } = await import('@/modules/purchase/server/section');
    return recordBoReceipts(rows, String(i.rcvNote ?? ''), u);
  });
}
/** Manual bought-out receipt (item typed by hand) on Factory › RM inward. */
export async function boManualReceiveForm(fd: FormData) {
  await run(fd, rolesWith('receipt.edit'), async (u, i) => {
    const { receiveBoughtOutManualRows } = await import('@/modules/stores/server/storesMaster');
    return receiveBoughtOutManualRows(i, u);
  });
}
export async function saveInwardForm(fd: FormData) {
  await run(fd, rolesWith('receipt.edit'), async (u, i) => {
    const rows = Object.keys(i)
      .filter((k) => k.startsWith('nos_'))
      .map((k) => {
        const lineId = Number(k.slice(4));
        return { lineId, nos: Number(i[k]) || 0, measuredLengthMm: Number(i[`len_${lineId}`]) || 0, wtKg: Number(i[`kg_${lineId}`]) || null, heatNo: String(i[`heat_${lineId}`] ?? '').trim() || null, location: String(i[`loc_${lineId}`] ?? '').trim() || null };
      })
      .filter((r) => r.nos > 0);
    const done = await saveInward({ vendorId: id(i.vendorId), date: String(i.date ?? ''), receiptNo: String(i.receiptNo ?? ''), vehicleNo: String(i.vehicleNo ?? '') || null, invoiceNo: String(i.invoiceNo ?? '') || null, remarks: String(i.remarks ?? '') || null, rows }, u);
    // Kanta slips (Puja 09-12-2026): the vehicle's empty / loaded slips go with the receipt(s).
    const { linkMovement } = await import('@/modules/factory/server/kantaSlips');
    const linked = await linkMovement(i.moveKey, 'RM_RECEIPT', done.map((d) => d.receiptId), u).catch(() => 0);
    let kanta = '';
    if (linked) {
      const { movementNetKg } = await import('@/modules/factory/server/kantaSlips');
      const mv = await movementNetKg(i.moveKey);
      const typedKg = rows.every((r) => r.wtKg) ? rows.reduce((t, r) => t + (r.wtKg ?? 0), 0) : null;
      if (mv?.net.state === 'COMPLETE') {
        const { weightCheck } = await import('@/lib/factory/kantaSlip');
        const { receiptWtLimitPct } = await import('@/modules/rm/server/receiptWeight');
        kanta = ` Kanta: ${weightCheck(mv.net.netKg, typedKg, await receiptWtLimitPct(), 'lot weights typed').text}.`;
      } else kanta = ' Kanta slip pending – add the other slip on the receipt.';
    }
    return `Saved ${done.length} receipt(s). ${done.map((d) => d.warning).filter(Boolean).join(' ')}${kanta}`.trim();
  });
}
/**
 * Factory purchase entry (FAC-PUR): vendorId, sectionKey, rows len_n / pcs_n, TC or tcNot. Puja 10-12-2026: the TC and the
 * invoice are uploaded on their own when picked (one file per request, /api/rm-receipts/upload) and come here as
 * tcKey / tcName, invoiceKey / invoiceName; a file posted with the form (old page) is still taken.
 */
export async function savePurchaseEntryForm(fd: FormData) {
  await run(fd, rolesWith(TC_UPLOAD_CAP), async (u, i, f) => {
    const n = (v: unknown) => Number(String(v ?? '').replace(/,/g, '')) || 0;
    const rows = Object.keys(i)
      .filter((k) => k.startsWith('pcs_'))
      .map((k) => ({ lengthMm: n(i[`len_${k.slice(4)}`]), pcs: n(i[k]), actualKg: n(i[`kg_${k.slice(4)}`]) || null, sectionText: String(i[`sec_${k.slice(4)}`] ?? '').trim() || null }))
      .filter((r) => r.lengthMm || r.pcs);
    const tc = f.get('tc');
    const inv = f.get('invoice');
    const staged = (k: string) => (isRmReceiptFileKey(i[`${k}Key`]) ? { key: String(i[`${k}Key`]), name: String(i[`${k}Name`] ?? '') } : null);
    const r = await savePurchaseEntry({ vendorId: id(i.vendorId), sectionKey: String(i.sectionKey ?? ''), date: String(i.recvDate ?? '') || null, rows, tcNotReceived: i.tcNot === 'on', tcFile: tc instanceof File && tc.size > 0 ? tc : null, tcStored: staged('tc'), invoiceFile: inv instanceof File && inv.size > 0 ? inv : null, invoiceStored: staged('invoice'), manual: i.manual === '1' ? { orderId: Number(i.orderId) || null } : null }, u);
    // Rule 218 (Puja 10-12-2026): kanta slips attached next to the TC / bill photos go with the receipt(s).
    const { linkMovement, movementNetKg } = await import('@/modules/factory/server/kantaSlips');
    const linked = await linkMovement(i.moveKey, 'RM_RECEIPT', r.receiptIds, u).catch(() => 0);
    const mv = linked ? await movementNetKg(i.moveKey).catch(() => null) : null;
    const kanta = !linked ? '' : mv?.net.state === 'COMPLETE' ? ` Kanta net ${mv.net.netKg} kg kept with the receipt.` : ' Kanta slip pending – add the other slip on the receipt.';
    return `Saved ${r.receiptNo} (${r.receipts} GRN).${r.outOfTol ? ` ${r.outOfTol} row(s) outside the length tolerance – sent to Puja.` : ''}${r.notes ? ` ${r.notes}` : ''}${kanta}`;
  });
}
/** Edit a received lot from "Entries done" (user 05-12-2026): length, pcs, actual kg, heat no – logged with the editor. */
export async function editReceiptLotForm(fd: FormData) {
  await run(fd, rolesWith('receipt.edit'), async (u, i) => {
    const { editReceiptLot } = await import('@/modules/rm/server/receipts');
    const r = await editReceiptLot(id(i.lotId), i, u);
    return `${r.receiptNo} updated: ${r.changed.join(', ')}.${r.note ? ` ${r.note}` : ''}`;
  });
}
/** Factory entry stage tab: pcs done today on one card line + stage (production_entries through saveEntry). */
/** One stage entry on a card line with its sample check (shared by the stage form and the inline "+ Entry"). */
async function stageLineEntry(u: Parameters<Parameters<typeof run>[2]>[0], i: Record<string, unknown>, scrap: import('@/modules/production/server/dailyPlan').StageScrapExtra | null = null): Promise<string> {
    // User 04-12-2026: a sample check is mandatory with every stage entry – the sampled piece's measured LENGTH (never
    // auto-filled) against the cut length (Costing Master BOM_CHECK LEN_TOL_MM) + OK / Not OK; the piece weight is
    // calculated from the actual kg/m weighed at incoming (05-12). Not OK or out of tolerance raises an NCR to Puja.
    const lengthMm = Number(i.sampleLengthMm);
    // Puja 10-12-2026: never a block – no sample typed = saved, "sample check to be arranged"; no result picked = OK
    // unless the typed length is out of tolerance (sampleCheck decides).
    const sampleGiven = lengthMm > 0;
    const userResult = String(i.sampleResult ?? '') === 'FAIL' ? 'FAIL' : 'OK';
    // Pop-up form (user 04-12-2026) sends one "line" value: cardLineId|machineId|operation.
    if (i.line && !i.cardLineId) {
      const [cl, m, op] = String(i.line).split('|');
      Object.assign(i, { cardLineId: cl, machineId: m, operation: op });
    }
    // Card operation without a machine: the machine picked on the form.
    if (!(Number(i.machineId) > 0) && Number(i.machinePick) > 0) i.machineId = i.machinePick;
    const { prisma } = await import('@/lib/prisma');
    const { sampleCheck } = await import('@/lib/planning/sampleCheck');
    const { pickRate } = await import('@/lib/costing/calc');
    const { allRates } = await import('@/modules/costing/server/master');
    const line = await prisma.planCardLine.findUnique({ where: { id: Number(i.cardLineId) }, select: { orderId: true, markNo: true, cardNo: true, cutLengthMm: true, unitWtKg: true, card: { select: { sectionKey: true } } } });
    if (!line) throw new UserError('Card line not found.');
    // Piece weight = cut length × the order's actual average kg/m of the section (weighed at incoming), else standard.
    const { sectionKgPerM } = await import('@/modules/production/server/dailyPlan');
    const kpm = await sectionKgPerM(line.orderId, line.card.sectionKey).catch(() => ({ kgPerM: null, basis: null }));
    const pieceKg = kpm.kgPerM ? Math.round(((line.cutLengthMm * kpm.kgPerM) / 1000) * 1000) / 1000 : line.unitWtKg ? Number(line.unitWtKg) : null;
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const rates = await allRates().catch(() => []);
    const tol = (subject: string) => pickRate(rates, 'BOM_CHECK', subject, today, false)?.value ?? null;
    const sc = !sampleGiven
      ? { result: 'OK' as const, text: 'Sample check not entered – to be arranged' }
      : sampleCheck({ lengthMm, weightKg: null, weightBasis: kpm.basis === 'ACTUAL' ? `actual ${kpm.kgPerM} kg/m at incoming` : kpm.basis === 'STANDARD' ? `standard ${kpm.kgPerM} kg/m` : null, stdLengthMm: line.cutLengthMm || null, stdWeightKg: pieceKg, lenTolMm: tol('LEN_TOL_MM'), wtTolPct: tol('WT_TOL_PCT'), userResult, other: String(i.sampleOther ?? '').slice(0, 200) });
    // Stage tests (backlog 3.4): readings of the stage's QA check lines typed on "+ Entry" (test_<CODE>, "req / act" or the
    // actual value) against the check line limits; out of limits = Not OK = NCR to Puja, like a failed sample.
    const testIn = Object.fromEntries(Object.entries(i).filter(([k, v]) => k.startsWith('test_') && String(v ?? '').trim()).map(([k, v]) => [k.slice(5), v]));
    let tests: { fail: boolean; text: string } = { fail: false, text: '' };
    if (Object.keys(testIn).length) {
      const op = String(i.operation ?? '').toUpperCase();
      const { stageCheckLines } = await import('@/modules/factory/server/stageFlow');
      const { evaluateTests } = await import('@/lib/factory/stageFlow');
      tests = evaluateTests((await stageCheckLines([op]))[op] ?? [], testIn);
    }
    const checkText = [sc.text, tests.text].filter(Boolean).join(' · ');
    const { saveEntry } = await import('@/modules/production/server/dailyPlan');
    const rejOwn = scrap ? 0 : Number(String(i.rejectedPcs ?? '').trim() || 0);
    if (!Number.isInteger(rejOwn) || rejOwn < 0) throw new UserError('Rejected pcs must be a whole number.');
    if (rejOwn > 0 && !String(i.rejectReason ?? '').trim()) throw new UserError('Give the reason for the rejected pieces.');
    // Date / shift / who did it of the form go on the entry (the inline "+ Entry" sends them; the stage form defaults).
    const saved = await saveEntry(
      { cardLineId: i.cardLineId, machineId: i.machineId, operation: i.operation, qty: i.qty, operatorName: String(i.operatorName ?? '').trim() || u.name, date: i.date, shift: i.shift, labourBy: i.labourBy, contractorPartyId: i.contractorPartyId, remark: checkText.slice(0, 1000) },
      u,
      null,
      // Rejected pcs + reason (stage form fields, or the inline form per mark) go to the scrap row.
      scrap ?? (rejOwn > 0 ? { rejectedPcs: rejOwn, rejectReason: String(i.rejectReason ?? '') } : null),
    );
    const scrapNote = saved.scrapNote ? ` ${saved.scrapNote}` : '';
    if (sc.result === 'FAIL' || tests.fail) {
      const { raiseNcr } = await import('@/modules/qa/server/phase2');
      await raiseNcr(line.orderId, { lotType: 'ORDER', markNo: line.markNo, stage: String(i.operation ?? '').slice(0, 40), defect: `Stage ${sc.result === 'FAIL' ? 'sample check' : 'test'} NOT OK on card ${line.cardNo}, mark ${line.markNo}, ${i.operation}: ${checkText}`.slice(0, 1000) }, u);
      return `Saved ${i.qty} pcs. ${checkText} – NCR raised to Puja.${scrapNote}`;
    }
    return `Saved ${i.qty} pcs. ${checkText}${scrapNote}`;
}

export async function saveStageEntryForm(fd: FormData) {
  await run(fd, rolesWith('production.edit'), (u, i) => stageLineEntry(u, i));
}

/**
 * Inline "+ Entry" on a card row of Stage entry (Puja 09-12-2026): one save for every order · mark line of the card –
 * pcs per mark (each ≤ its balance on the card), machine, date / shift, done by (in-house / employee / contractor),
 * measured sample length per mark + OK / Not OK (Not OK = NCR to Puja), rejected pcs + reason, remarks. Each mark is
 * booked through the same entry path as the stage form (order · mark, never "to be mapped").
 */
export async function saveCardEntryForm(fd: FormData) {
  await run(fd, rolesWith('production.edit'), async (u, i) => {
    const lineIds = String(i.lineIds ?? '').split(',').map(Number).filter((x) => Number.isSafeInteger(x) && x > 0);
    let all = lineIds.map((id) => ({ id, qty: Number(String(i[`qty_${id}`] ?? '').trim() || 0), rej: Number(String(i[`rej_${id}`] ?? '').trim() || 0), sample: i[`sample_${id}`], balance: Number(i[`bal_${id}`] ?? 0) }));
    // Order-wise proportional booking (backlog 3.4): "split by the card" books the pcs of the bars cut to every order · mark
    // by the card's plan, never more than planned per mark (src/lib/factory/stageFlow.ts piecesFromBars).
    let splitNote = '';
    if (i.splitBy === 'bars') {
      if (!lineIds.length) throw new UserError('No open mark on this card.');
      if (all.some((r) => r.qty > 0)) throw new UserError('Either type the pcs per mark, or tick "Split by the card" with the bars cut – not both.');
      const bars = Number(String(i.barsUsed ?? '').trim());
      if (!(bars > 0) || !Number.isInteger(bars)) throw new UserError('Enter the bars cut (whole bars) to split them over the order · marks.');
      const { splitBarsOnCard } = await import('@/modules/factory/server/stageFlow');
      const sp = await splitBarsOnCard(lineIds[0], String(i.operation ?? '').toUpperCase(), bars);
      splitNote = sp.text;
      all = [...sp.pcs].map(([id, pcs]) => ({ id, qty: pcs, rej: Number(String(i[`rej_${id}`] ?? '').trim() || 0), sample: i[`sample_${id}`], balance: pcs }));
      // Puja 10-12-2026: a missing sample length never stops the save (sample check to be arranged).
    }
    // Rejected pcs are entered per mark (backlog 3.5); the old single box counts only when one mark is saved.
    const rows = all.filter((r) => r.qty > 0);
    if (!rows.length) throw new UserError('Enter the pieces done for at least one mark.');
    const oneBox = Number(i.rejectedPcs || 0);
    if (oneBox > 0) {
      if (rows.length > 1) throw new UserError('Enter the rejected pcs against each mark (Rejected column).');
      rows[0].rej += oneBox;
    }
    for (const r of all) if (r.rej > 0 && r.qty <= 0) throw new UserError(`Line ${r.id}: rejected pcs entered without pcs done – enter the good pcs of that mark too.`);
    for (const r of rows) {
      if (!Number.isInteger(r.qty) || r.qty < 0) throw new UserError('Pieces must be whole numbers.');
      if (!Number.isInteger(r.rej) || r.rej < 0) throw new UserError('Rejected pcs must be whole numbers.');
      if (r.qty > r.balance) throw new UserError(`Line ${r.id}: ${r.qty} pcs is more than the balance ${r.balance} on the card.`);
      // Checked for every mark before any is booked: else the first marks save and a later one stops the rest.
    }
    const doneBy = String(i.doneBy ?? 'INHOUSE');
    if (doneBy === 'CONTRACTOR' && !(Number(i.contractorPartyId) > 0)) throw new UserError('Choose the contractor.');
    const rejected = rows.reduce((t, r) => t + r.rej, 0);
    const rejectReason = String(i.rejectReason ?? '').trim().slice(0, 200);
    if (rejected > 0 && !rejectReason) throw new UserError('Give the reason for the rejected pieces.');
    const barsUsed = String(i.barsUsed ?? '').trim() ? Number(i.barsUsed) : null;
    if (barsUsed !== null && !(Number.isFinite(barsUsed) && barsUsed >= 0)) throw new UserError('Bars used must be a number.');
    const extra = [
      splitNote,
      barsUsed ? `bars used ${barsUsed}` : '',
      rejected > 0 ? `rejected ${rejected} pcs – ${rejectReason}` : '',
      doneBy === 'EMPLOYEE' ? 'done by employee' : '',
      String(i.remarks ?? '').trim().slice(0, 300),
    ].filter(Boolean).join(' · ');
    // Cutting on a bar card (backlog 3.4(d)): bars used, input kg, kerf / end loss and scrap of the save are split over
    // the order · marks cut from those bars in proportion to pcs × length – one split, one group for the check report.
    const op = String(i.operation ?? '').toUpperCase();
    let cut: Awaited<ReturnType<typeof import('@/modules/production/server/stageScrap').cuttingSplitForCard>> = null;
    const group = `C${Date.now().toString(36)}-${u.id}`;
    if (op === 'CROPPING' || op === 'SHEARING') {
      const { prisma } = await import('@/lib/prisma');
      const first = await prisma.planCardLine.findUnique({ where: { id: rows[0].id }, select: { cardId: true } });
      const { cuttingSplitForCard } = await import('@/modules/production/server/stageScrap');
      cut = first ? await cuttingSplitForCard(first.cardId, rows.map((r) => ({ cardLineId: r.id, pcs: r.qty, rejectedPcs: r.rej })), barsUsed).catch(() => null) : null;
    }
    const out: string[] = [];
    for (const r of rows) {
      const scrap = cut
        ? { share: cut.shares.get(r.id) ?? null, group, groupBars: cut.totals.bars, groupBasis: cut.basis, rejectedPcs: r.rej, rejectReason }
        : { rejectedPcs: r.rej, rejectReason, group };
      const msg = await stageLineEntry(u, {
        cardLineId: r.id,
        machineId: i.machineId,
        operation: i.operation,
        qty: r.qty,
        sampleLengthMm: r.sample,
        sampleResult: i.sampleResult,
        sampleOther: [String(i.sampleOther ?? ''), extra].filter(Boolean).join(' · '),
        date: i.date,
        shift: i.shift,
        operatorName: i.operatorName,
        labourBy: doneBy === 'CONTRACTOR' ? 'CONTRACTOR' : 'INHOUSE',
        contractorPartyId: doneBy === 'CONTRACTOR' ? i.contractorPartyId : null,
        // Stage test readings of the line item (test_<CODE>, backlog 3.4).
        ...Object.fromEntries(Object.entries(i).filter(([k]) => k.startsWith('test_'))),
      }, scrap).catch((e: unknown) => {
        // Marks booked before this one stay booked: say so, so they are not entered again.
        if (out.length) throw new UserError(`${e instanceof UserError ? e.message : 'Save failed'} – already saved: ${out.length} mark(s) before this one (${out.join(' | ')}); enter only the remaining marks again.`.slice(0, 900));
        throw e;
      });
      out.push(msg);
    }
    return `${rows.length} mark(s): ${out.join(' | ')}`.slice(0, 900);
  });
}
/** Stage entry "Undo" of the last entry of a line (backlog 3.4): same day, the maker or Admin, nothing later uses it. */
export async function undoStageEntryForm(fd: FormData) {
  await run(fd, rolesWith('production.edit'), async (u, i) => {
    const { undoStageEntry } = await import('@/modules/factory/server/stageFlow');
    return undoStageEntry(i.entryId, i.reason, u);
  });
}

/** Hold point 4.1 released inline on Stage entry › Ready for galvanising (Admin, as on the order's QA tab): one fab lot = mark + pcs. */
export async function releaseFabLotForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    const pcs = Number(i.pieces);
    if (!Number.isInteger(pcs) || pcs <= 0) throw new UserError('Pieces to release must be a whole number above 0.');
    const { addFabRelease } = await import('@/modules/qa/server/phase2');
    const r = await addFabRelease(Number(i.orderId), { releasedDate: i.releasedDate, lines: [{ markNo: i.markNo, pieces: pcs }], recordsNote: String(i.recordsNote ?? '').trim() || 'Released on Stage entry – ready for galvanising' }, u);
    return `Hold point 4.1 released: ${r.releaseNo} – ${String(i.markNo)} × ${pcs} pcs. They can go OUT for galvanising now.`;
  });
}
// ---------------------------------------------------------------- physical stock (factory, user 04-12-2026)
export async function physicalCountForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { recordPhysicalCount } = await import('@/modules/satya/server/physicalStock');
    return recordPhysicalCount(id(i.stockId), Number(i.foundQty), u);
  });
}
/** Stock check (Puja 06-12-2026): count of a row of any physical group (store / received uncut / cut pieces). */
export async function stockCountForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { recordStockCount } = await import('@/modules/satya/server/stockCheck');
    return recordStockCount(String(i.key ?? ''), Number(i.foundQty), u);
  });
}
export async function addFoundStockForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { addFoundStock } = await import('@/modules/satya/server/physicalStock');
    return addFoundStock(i, u);
  });
}
export async function stockOutForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { requestStockScrap } = await import('@/modules/satya/server/scrap');
    await requestStockScrap({ source: 'STORE_OFFCUT', stockId: i.stockId, pcs: i.pcs, outReason: i.outReason, reason: i.reason }, u);
    return 'Sent to Head Office for approval – the stock stays until approved.';
  });
}
/** Factory "who does what": entry types a person is responsible for (checkbox names duty). */
export async function setDutiesForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i, f) => {
    const { setDuties, setReportsTo } = await import('@/modules/satya/server/access');
    const r = await setDuties(id(i.personId), f.getAll('duty').map(String), u);
    const c = 'reportsToId' in i ? await setReportsTo(id(i.personId), i.reportsToId, u) : null;
    return c ? `${r} ${c}` : r;
  });
}
/** Satya adds a person to the people master (a new person waits for Puja's approval). */
export async function addFactoryPersonForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { savePerson } = await import('@/modules/admin/server/masters');
    const r = await savePerson({ name: i.name, designation: i.designation, mobile: i.mobile, department: 'Factory', location: 'Factory' }, u);
    return r.awaitingApproval.length ? "Person added – waiting for Puja's approval." : 'Person added.';
  });
}
// ---------------------------------------------------------------- maintenance day job card (factory entry tab)
export async function generateMaintCardForm(fd: FormData) {
  await run(fd, rolesWith('machines.status'), async (u, i) => {
    const { generateJobCard } = await import('@/modules/factory/server/maintenance');
    const r = await generateJobCard({ date: i.date, assignee: i.assignee, currentMachine: i.currentMachine }, u);
    return `Maintenance job card made: ${r.lines} job(s)${r.continued ? `, current job continued` : ''}${r.skipped ? `, ${r.skipped} machine(s) under work by others left off` : ''}.`;
  });
}
export async function maintPhotoForm(fd: FormData) {
  await run(fd, rolesWith('machines.status'), async (u, i, f) => {
    const file = f.get('photo');
    if (!(file instanceof File) || !file.size) throw new UserError('Choose the photo of the filled job card.');
    const { readJobCardPhoto } = await import('@/modules/factory/server/maintenance');
    return readJobCardPhoto(String(i.date ?? ''), file, u);
  });
}
export async function machineProblemForm(fd: FormData) {
  await run(fd, rolesWith('machines.status'), async (u, i, f) => {
    const { recordMachineProblem } = await import('@/modules/factory/server/maintenance');
    const photo = f.get('photo');
    return recordMachineProblem({ machineId: id(i.machineId), problem: String(i.problem ?? ''), photo: photo instanceof File && photo.size > 0 ? photo : null, askAi: i.askAi === 'on' }, u);
  });
}
export async function stockAssignForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { requestStockAssign } = await import('@/modules/satya/server/assign');
    const r = await requestStockAssign({ stockId: id(i.stockId), orderId: id(i.orderId), pcs: Number(i.pcs) || undefined, replaceIndent: i.replaceIndent === '1' }, u);
    if ('auto' in r && r.auto) return 'Approved by rule (clear case, wastage within the limit) – the bars are assigned to the order; Puja reviews it.';
    return `Sent to Puja for approval – the bars are held from plans and cards until then.${'rule' in r && r.rule ? ` ${r.rule.replace(/^To Puja: /, 'Why: ')}` : ''}`;
  });
}
export async function barsUsedForm(fd: FormData) {
  await run(fd, ['Admin'], async (u) => {
    const { barsUsedByEntries } = await import('@/modules/satya/server/physicalStock');
    const r = await barsUsedByEntries(true, u);
    return `${r.filter((x) => x.note?.startsWith('marked used now')).length} card(s) marked – bars taken off stock against their orders.`;
  });
}
export async function maintLineForm(fd: FormData) {
  await run(fd, rolesWith('machines.status'), async (u, i) => {
    const { updateJobLine } = await import('@/modules/factory/server/maintenance');
    await updateJobLine(id(i.lineId), { action: i.action, start: i.start, end: i.end, remarks: i.remarks }, u);
    return i.action === 'start' ? 'Started.' : i.action === 'finish' ? 'Finished.' : i.action === 'times' ? 'Times saved from the printed card.' : 'Saved.';
  });
}
export async function requeueNoteForm(fd: FormData) {
  await run(fd, rolesWith('receipt.edit'), async (u, i) => {
    const r = await queueReceiptNote(id(i.receiptId), u.name);
    return `Receipt note: ${r.status}${r.complaint ? ' (complaint notice handled by the vendor checks)' : ''}.`;
  });
}
export async function decideLotForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    const d = String(i.decision) === 'ACCEPT' ? 'ACCEPT' : 'REJECT';
    await decideLotReview(id(i.lotId), d, String(i.remark ?? '').trim() || null, u);
    return `Lot ${d === 'ACCEPT' ? 'accepted' : 'rejected'} (Puja).`;
  });
}
export async function saveChecklistForm(fd: FormData) {
  await run(fd, rolesWith('receipt.edit'), async (u, i) => {
    await saveChecklist(id(i.receiptId), i, u);
    return 'Incoming checklist saved.';
  });
}
/** Mill TC with the purchase line (Puja 17-12-2026): order + section, before / without an RM receipt. */
export async function addPurchaseTcForm(fd: FormData) {
  await run(fd, rolesWith(TC_UPLOAD_CAP), async (u, i, f) => {
    const file = f.get('file');
    const { addPurchaseTc } = await import('@/modules/stores/server/purchaseTc');
    return addPurchaseTc(i, file instanceof File ? file : null, u);
  });
}
/** Plain-form TC upload (kept for pages opened before 10-12-2026; the TC box uses uploadTcAction). */
export async function uploadTcForm(fd: FormData) {
  await run(fd, rolesWith(TC_UPLOAD_CAP), async (u, i, f) => {
    const file = f.get('file');
    return (await addTcToReceipt(id(i.receiptId), file instanceof File ? file : null, i, u)).message;
  });
}
/**
 * TC box (Mill TCs, RM inward "TC pending" – Puja 10-12-2026 "when the factory person adds the TC, it is not added"):
 * one file (PDF / photo, 20 MB) + the typed TC fields. The Factory login (Production) holds receipt.edit; the gate is
 * passed explicitly (write() without roles = Admin / User / Execution only). The file is stored, becomes the receipt's
 * mill TC and closes "TC not received"; the file is read in the background right after the save (Puja 11-12-2026:
 * always on, read on upload – the box never waits, a failed read never stops the save).
 */
export async function uploadTcAction(fd: FormData) {
  return write(
    async (u) => {
      const file = fd.get('file');
      return addTcToReceipt(id(fd.get('receiptId')), file instanceof File && file.size > 0 ? file : null, inputOf(fd), u);
    },
    { roles: rolesWith(TC_UPLOAD_CAP), fallback: 'Could not save the TC – try again; the TC no. and heat nos can also be typed without a file' },
  );
}
export async function saveHeatForm(fd: FormData) {
  await run(fd, rolesWith('receipt.edit'), async (u, i) => {
    const r = await saveHeat(id(i.heatId), i, u);
    return r.clear ? 'Heat saved – clear.' : `Heat saved – ${r.flags.length} internal flag(s).`;
  });
}
export async function reviewTcForm(fd: FormData) {
  // Same roles as the Approve / Reject buttons on /quality/tc (lot.decide).
  await run(fd, rolesWith('lot.decide'), async (u, i) => {
    await reviewTc(id(i.tcId), String(i.status) === 'REJECTED' ? 'REJECTED' : 'APPROVED', u);
    return 'TC review saved.';
  });
}
export async function readTcAiForm(fd: FormData) {
  await run(fd, rolesWith(TC_UPLOAD_CAP), async (u, i) => {
    // Puja 10-12-2026: at most 20 s – no answer = type the heat nos (the hourly TC reading tries the file again).
    const r = await readTcCapped(id(i.tcId), u);
    if (!r.heats) return r.note ?? 'No heat no. found on the TC – type the heat nos.';
    return `${r.heats} heat(s) read${r.cached ? " (from cache – file not sent again)" : ""}${r.lotsFilled ? `; heat no. filled on ${r.lotsFilled} inward lot(s)` : ""}.`;
  });
}

// ---------------------------------------------------------------- galvanising
export async function saveChallanExtForm(fd: FormData) {
  await run(fd, rolesWith('galv.edit'), async (u, i) => {
    await saveChallanExt(id(i.challanId), i, u);
    // Zinc on the OUT lot (user 04-12-2026): keep the norm version used and flag short / excess beyond tolerance.
    const { keepLotZinc, lotZinc } = await import('@/modules/stores/server/zincNorms');
    await keepLotZinc(id(i.challanId), u).catch(() => null);
    const z = await lotZinc(id(i.challanId)).catch(() => null);
    return `Challan details saved.${z?.check.flag ? ` Zinc ${z.check.kind === 'SHORT' ? 'SHORT' : 'EXCESS'} ${z.check.diffKg} kg (${z.check.diffPct} %) – flagged to Admin.` : ''}${z?.warning ? ` ${z.warning}.` : ''}`;
  });
}
export async function addOutItemsForm(fd: FormData) {
  await run(fd, rolesWith('galv.edit'), async (u, i) => {
    const rows = Array.from({ length: 10 }, (_, n) => ({ sectionType: i[`st_${n}`], size: i[`size_${n}`], lengthMm: i[`len_${n}`], markNo: i[`mark_${n}`], pieces: i[`pcs_${n}`], weightKg: i[`kg_${n}`] }));
    await addChallanItems(id(i.challanId), rows, u);
    return 'Items added.';
  });
}
export async function addInItemsForm(fd: FormData) {
  await run(fd, rolesWith('galv.edit'), async (u, i) => {
    const rows = Object.keys(i)
      .filter((k) => k.startsWith('pcs_'))
      .map((k) => ({ outItemId: k.slice(4), pieces: i[k], weightKg: i[`kg_${k.slice(4)}`] }));
    await addChallanItems(id(i.challanId), rows, u);
    return 'Received items saved.';
  });
}
export async function saveSampleForm(fd: FormData) {
  await run(fd, rolesWith('galv.edit'), async (u, i) => {
    const r = await saveSample(id(i.challanId), i, u);
    return `Sample: ${r.result}${r.reasons.length ? ` – ${r.reasons.join('; ')}` : ''}`;
  });
}
export async function addZincNormForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    // Galvaniser-wise slab, saved PENDING until approved (user 04-12-2026).
    const { addZincSlab } = await import('@/modules/stores/server/zincNorms');
    return addZincSlab(i, u);
  });
}
export async function decideZincSlabForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    const { decideZincSlab } = await import('@/modules/stores/server/zincNorms');
    return decideZincSlab(id(i.slabId), i.decision === 'APPROVE', i.remark, u);
  });
}

// ---------------------------------------------------------------- scrap
export async function generateScrapForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u) => {
    const r = await generateScrapFromCuts(u.name);
    return `Scrap from cuts: ${r.cards} card(s) updated, ${r.kg} kg${r.skippedSquare ? `; ${r.skippedSquare} square bar card(s) skipped (keyway bin)` : ''}.`;
  });
}
/** Manual scrap only as an Admin correction with a reason (Puja 08-12-2026; edit_logs). Scrap is otherwise booked from the stage entries. */
export async function addManualScrapForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    const { adminScrapCorrection } = await import('@/modules/production/server/stageScrap');
    await adminScrapCorrection(i, u);
    return 'Scrap correction saved (logged with the reason).';
  });
}
export async function deleteScrapForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    await deleteScrapEntry(id(i.entryId), u, String(i.reason ?? ''));
    return 'Scrap entry removed (logged with the reason).';
  });
}
export async function addScrapSaleForm(fd: FormData) {
  await run(fd, EDITORS, async (u, i) => {
    const s = await addScrapSale(i, u);
    // Rule 218 (Puja 10-12-2026): the buyer's vehicle kanta slips attached in the form go with the sale.
    const { linkMovement, movementNetKg } = await import('@/modules/factory/server/kantaSlips');
    const linked = await linkMovement(i.moveKey, 'SCRAP_SALE', [s.id], u).catch(() => 0);
    const mv = linked ? await movementNetKg(i.moveKey).catch(() => null) : null;
    return `Scrap sale saved.${!linked ? '' : mv?.net.state === 'COMPLETE' ? ` Kanta net ${mv.net.netKg} kg kept with the sale.` : ' Kanta slip pending – add the other slip on the sale.'}`;
  });
}

// ---------------------------------------------------------------- stores master / issue / fasteners / complaints
export async function saveStoreItemForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    await saveStoreItem(i, u);
    return 'Item added.';
  });
}
export async function proposeMinForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    await proposeMinStock(id(i.itemId), i, u);
    return 'Min stock proposed – awaiting Puja.';
  });
}
export async function decideMinForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    await decideMinStock(id(i.itemId), String(i.decision) === 'APPROVE', u);
    return 'Min stock decision saved.';
  });
}
export async function issueItemForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    await issueItem(i, u);
    return 'Issued.';
  });
}
export async function receiveItemForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const kind = i.kind === 'FASTENER_INWARD' ? 'FASTENER_INWARD' : i.kind === 'OPENING' ? 'OPENING' : 'PURCHASE';
    await receiveItem(i, u, kind);
    return 'Received into stores.';
  });
}
export async function deleteMoveForm(fd: FormData) {
  // Same roles as the "remove" link on the stores Inward / Issue lists (stock.edit).
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    await deleteMove(id(i.moveId), u);
    return 'Entry removed.';
  });
}
export async function addComplaintForm(fd: FormData) {
  await run(fd, rolesWith('production.edit'), async (u, i) => {
    await addComplaint(i, u);
    return 'Complaint registered.';
  });
}
export async function updateComplaintForm(fd: FormData) {
  await run(fd, rolesWith('production.edit'), async (u, i) => {
    await updateComplaint(id(i.complaintId), i, u);
    return 'Complaint updated.';
  });
}

// ---------------------------------------------------------------- traceability / stock take
export async function setGradeForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    await setStockGrade(id(i.lotId), i, u);
    return 'Grade saved.';
  });
}
export async function addPurchaseRefForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    await addPurchaseRef(i, u);
    return 'Purchase reference added.';
  });
}
export async function autoMatchRefsForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u) => {
    const r = await autoMatchPurchaseRefs(u);
    return `${r.matched} proposed (confirm each), ${r.unmatched} still without a PO.`;
  });
}
export async function confirmRefForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    await confirmPurchaseRef(id(i.refId), u);
    return 'Confirmed.';
  });
}
export async function startTakeForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    await startStockTake(i.scope === 'STORES' ? 'STORES' : 'RM', u);
    return 'Stock take started.';
  });
}
export async function countTakeForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    await countLines(id(i.takeId), i, u);
    return 'Counts saved.';
  });
}
export async function closeTakeForm(fd: FormData) {
  await run(fd, EDITORS, async (u, i) => {
    await closeStockTake(id(i.takeId), u);
    return 'Stock take closed.';
  });
}

// ---------------------------------------------------------------- rework tab
export async function addReworkItemForm(fd: FormData) {
  await run(fd, rolesWith('production.edit'), async (u, i) => {
    await addReworkItem(i, u);
    return 'Rework item added.';
  });
}
export async function setReworkStatusForm(fd: FormData) {
  await run(fd, rolesWith('production.edit'), async (u, i) => {
    await setReworkStatus(id(i.itemId), String(i.status), u);
    return 'Status saved.';
  });
}
export async function approveReworkForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    await approveRework(id(i.itemId), u);
    return 'Approved.';
  });
}
export async function deleteReworkItemForm(fd: FormData) {
  await run(fd, EDITORS, async (u, i) => {
    await deleteReworkItem(id(i.itemId), u);
    return 'Removed.';
  });
}
export async function addReworkCostForm(fd: FormData) {
  await run(fd, REWORK_COST, async (u, i) => {
    await addReworkItemCost(id(i.itemId), i, u);
    return 'Cost booked to the order.';
  });
}
export async function deleteReworkCostForm(fd: FormData) {
  await run(fd, REWORK_COST, async (u, i) => {
    await deleteReworkItemCost(id(i.costId), u);
    return 'Cost removed.';
  });
}

/** Factory attendance / overtime for one person and day (user 04-12-2026). */
export async function saveAttendanceForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { saveAttendance } = await import('@/modules/factory/server/attendance');
    return saveAttendance(i as Record<string, string>, u);
  });
}

/** Admin: delete a trial receipt and reverse what it added; the typed receipt no. must match (user 04-12-2026). */
export async function deleteTrialReceiptForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    const { deleteReceipt, receiptDeletePreview } = await import('@/modules/rm/server/receipts');
    const p = await receiptDeletePreview(id(i.receiptId));
    if (String(i.confirmNo ?? '').trim().toUpperCase() !== p.receiptNo.toUpperCase()) throw new UserError(`Type the receipt no. ${p.receiptNo} exactly to confirm.`);
    if (p.blocked) throw new UserError(`Receipt ${p.receiptNo} is in use (${p.blocked}) – it cannot be deleted.`);
    const r = await deleteReceipt(p.id, u);
    const x = r.reversed;
    return `Receipt ${r.receiptNo} deleted (PO ${p.poNumber}): ${x.lots} lot(s) / ${x.bars} bar(s) out of stock and indent mapping, ${x.tcDocs} TC doc(s) / ${x.heats} heat(s), ${x.nabl} TC-pending flag, ${x.checks} check(s), ${x.notice} vendor notice, ${x.messagesCancelled} unsent message(s) cancelled${x.messagesAlreadySent ? `, ${x.messagesAlreadySent} message(s) already sent (kept)` : ''}.${r.note ? ` ${r.note}` : ' Reservation re-run.'}`;
  });
}

/** "What is in the store" pop-ups (user 05-12-2026): several found rows / scrap & not available in one save. */
export async function addFoundManyForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { addFoundMany } = await import('@/modules/satya/server/storePopups');
    return addFoundMany(i as Record<string, string>, u);
  });
}
export async function scrapManyForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { scrapMany } = await import('@/modules/satya/server/storePopups');
    return scrapMany(i as Record<string, string>, u);
  });
}

// ---------------------------------------------------------------- lab tests on weekly production lots (05-12-2026)
export async function saveLabSampleForm(fd: FormData) {
  await run(fd, rolesWith('production.edit'), async (u, i) => {
    const { saveLabSample } = await import('@/modules/qa/server/labLots');
    return saveLabSample(i.kind === 'MECH' ? 'MECH' : 'CHEM', String(i.lotNo ?? ''), String(i.sampleNo ?? ''), i, u);
  });
}
export async function addParamRowForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    const { addParamRow } = await import('@/modules/qa/server/labLots');
    return addParamRow(i, u);
  });
}
export async function decideParamRowForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    const { decideParamRow } = await import('@/modules/qa/server/labLots');
    return decideParamRow(id(i.rowId), i.decision === 'APPROVE', u);
  });
}
/** Admin: OCR of every uploaded mill TC not read yet (cached per file); results wait for Admin confirmation. */
export async function readAllTcsForm(fd: FormData) {
  await run(fd, ADMIN, async (u) => {
    const { readAllTcs } = await import('@/modules/qa/server/labLots');
    const r = await readAllTcs(u);
    return `Read ${r.read} mill TC(s)${r.left ? `, ${r.left} more – run again` : ''}${r.failed.length ? `; not read: ${r.failed.slice(0, 5).join('; ')}` : ''}. Confirm the values on Mill TCs (Approve; corrections allowed).`;
  });
}

/** Factory manager: close / short-close / reopen-for-rework an order – an approval request to management (user 05-12-2026). */
export async function orderCloseRequestForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { createApprovalRequest, decideApprovalRequest } = await import('@/modules/approvalRequests/server');
    // Admin (Puja 05-12-2026): her own close / short-close / reopen applies at once – recorded as an approved request
    // (approval_requests + edit_logs); the order status drives every section (cancel_status). Others: sent for approval.
    const admin = isAdminRole(u.role);
    const note = String(i.note ?? '').trim();
    const reason = note.length >= 5 ? note : admin ? `Admin decision${note ? ` – ${note}` : ''}` : note;
    // Rule 241 (Puja 11-12-2026): the factory form carries only the order id (works order no.) – the PO no. for the
    // approval is read here.
    const { prisma } = await import('@/lib/prisma');
    const po = i.poNumber || (await prisma.order.findUnique({ where: { id: id(i.orderId) }, select: { poNumber: true } }))?.poNumber || null;
    const r = await createApprovalRequest({ type: 'ORDER_CLOSE', orderId: id(i.orderId), reason, payload: { action: i.action, poNumber: po, note: i.note } }, u);
    if (!admin) return 'Sent to management for approval.';
    const d = await decideApprovalRequest(r.id, true, 'Direct – Admin', u);
    return d.result ?? 'Done.';
  });
}
export async function setQapMillTcForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    const { setQapAcceptsMillTc } = await import('@/modules/qa/server/labLots');
    return setQapAcceptsMillTc(id(i.orderId), i.accepts === 'YES', u);
  });
}

/** Stage screen: set the machine of a card operation (draft plans; released only where none was set). */
export async function setCardMachineForm(fd: FormData) {
  await run(fd, rolesWith('production.edit'), async (u, i) => {
    const { setOperationMachine } = await import('@/modules/production/server/dailyPlan');
    const r = await setOperationMachine(id(i.opId), id(i.machineId), u);
    return `Machine ${r.machineCode} set on the card.`;
  });
}

/**
 * Stage entry for cut pieces in stock that are not on a card (user 05-12-2026): booked to the order + mark (auto-mapped
 * to its BOM line), never more than the pieces cut and waiting, with the sample length check.
 */
export async function stageFromStockForm(fd: FormData) {
  await run(fd, rolesWith('productionEntry.edit'), async (u, i) => {
    const { cutWaiting, saveOther } = await import('@/modules/production/server/dailyPlan');
    const ops = String(i.ops ?? '').split(',').filter(Boolean);
    const row = (await cutWaiting(ops)).find((r) => r.orderId === Number(i.orderId) && r.markNo === String(i.markNo ?? ''));
    if (!row) throw new UserError('Nothing cut and waiting for this mark at this stage.');
    const pcs = Number(i.pieces);
    if (!(pcs > 0) || pcs > row.waiting) throw new UserError(`Pieces 1–${row.waiting} (cut and waiting).`);
    const len = Number(i.sampleLengthMm);
    if (!(len > 0)) throw new UserError('Enter the sample length checked (mm).');
    const { sampleCheck } = await import('@/lib/planning/sampleCheck');
    const sc = sampleCheck({ lengthMm: len, weightKg: null, stdLengthMm: row.lengthMm, stdWeightKg: null, lenTolMm: null, wtTolPct: null, userResult: i.sampleResult === 'FAIL' ? 'FAIL' : 'OK' });
    await saveOther({ machineId: i.machineId, operation: i.operation, pieces: pcs, orderId: row.orderId, manualMarkNo: row.markNo, lengthMm: row.lengthMm, sectionKey: row.sectionKey, remark: `cut stock (no card) – ${sc.text}` }, u);
    const { autoMapManualEntries } = await import('@/modules/production/server/entryList');
    const m = await autoMapManualEntries(u, row.orderId).catch(() => null);
    return `Saved ${pcs} pcs ${row.poNumber} ${row.markNo}${m?.mapped ? ' – mapped to the BOM mark' : ' – to be mapped (see the log)'}. ${sc.text}`;
  });
}

/** My tasks › Stock for your approval (rule 258): Satya / Admin approve or reject the pieces taken against an indent. */
export async function yardApprovalForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { decideYardApproval } = await import('@/modules/satya/server/yardApprovals');
    return decideYardApproval(id(i.id), i.decision === 'APPROVE', i.remark, u);
  });
}

/** Merged plan over all indents without a PO (rule 260, Puja 16-12-2026). */
export async function createMergedPlanForm(fd: FormData) {
  await run(fd, rolesWith('indent.approve'), async (u) => {
    const { createMergedPlan } = await import('@/modules/rm/server/mergedPlans');
    return createMergedPlan('BUTTON', u);
  });
}

/** Clubbed indent from the merged plan (rule 260, Puja 16-12-2026): Admin approves / undoes. */
export async function approveClubbedIndentForm(fd: FormData) {
  await run(fd, ['Admin'], async (u) => (await import('@/modules/rm/server/mergedPlans')).approveClubbedIndent(Number(fd.get('planId')), u));
}
export async function undoClubbedIndentForm(fd: FormData) {
  await run(fd, ['Admin'], async (u) => (await import('@/modules/rm/server/mergedPlans')).undoClubbedIndent(Number(fd.get('clubId')), u));
}

/** Zinc received at the factory (user 05-12-2026). */
export async function addZincReceiptForm(fd: FormData) {
  await run(fd, rolesWith('galv.edit'), async (u, i) => {
    const { addZincReceipt } = await import('@/modules/stores/server/zincStock');
    return addZincReceipt(i, u);
  });
}

/** Per-order action plan: add / update an action (user 05-12-2026). */
export async function saveOrderActionForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => {
    const { saveOrderAction } = await import('@/modules/orders/server/actionPlan');
    return saveOrderAction(i, u);
  });
}

/** Client execution report settings per order (Admin). */
export async function saveClientReportSettingForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => {
    const { saveClientReportSetting } = await import('@/modules/orders/server/clientReport');
    return saveClientReportSetting(i, u);
  });
}

// ---------------------------------------------------------------- stores additions (Puja 05-12-2026)
// Items from every indent, semi-finished / finished receipt with stage done + work left, counts (Satya confirms).
export async function syncIndentItemsForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), (u) => wip.syncItemsFromIndents(u));
}
export async function receiveWipForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), (u, i) => wip.receiveWip(i, u));
}
export async function enterCountForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), (u, i) => wip.enterCount(i, u));
}
export async function decideCountForm(fd: FormData) {
  // Satya (Production) or Admin confirms the count.
  await run(fd, ['Admin', 'Production'], (u, i) => wip.decideCount(id(i.countId), i.decision === 'confirm', u));
}

// ---------------------------------------------------------------- stores addition by Excel (Puja 05-12-2026)
export async function importReceiptsForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i, f) => {
    const { importReceiptFile, importOpts } = await import('@/modules/stores/server/receiptImport');
    const file = f.get('file');
    // Factory screens show no rates (User 04-12-2026): a rate column in the file is not imported here.
    return importReceiptFile(file instanceof File ? file : null, importOpts(i, false), u);
  });
}
/** Found-stock bulk upload (Puja 05-12-2026): valid rows saved, invalid rows skipped and listed. */
export async function importFoundStockForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, _i, f) => {
    const { importFoundFile } = await import('@/modules/stores/server/foundImport');
    const file = f.get('file');
    return importFoundFile(file instanceof File ? file : null, u);
  });
}

// ---------------------------------------------------------------- machine stages (Puja 05-12-2026)
// Order / names of the "pick your machine" stages; Satya or Admin (checked in the module).
const STAGE_ROLES: Role[] = ['Admin', 'Production'];
export async function moveMachineStageForm(fd: FormData) {
  await run(fd, STAGE_ROLES, async (u, i) => (await import('@/modules/factory/server/machineStages')).reorderStage(id(i.stageId), i.dir === 'up' ? -1 : 1, u));
}
export async function renameMachineStageForm(fd: FormData) {
  await run(fd, STAGE_ROLES, async (u, i) => (await import('@/modules/factory/server/machineStages')).renameStage(id(i.stageId), i.name, i.hiName, u));
}
export async function addMachineStageForm(fd: FormData) {
  await run(fd, STAGE_ROLES, async (u, i) => (await import('@/modules/factory/server/machineStages')).addStage(i.name, i.hiName, u));
}
export async function setMachineStageForm(fd: FormData) {
  await run(fd, STAGE_ROLES, async (u, i) => (await import('@/modules/factory/server/machineStages')).setMachineStage(id(i.machineId), Number(i.stageId) || null, u));
}

// ---------------------------------------------------------------- common spares list (Puja 05-12-2026)
export async function saveSpareRowForm(fd: FormData) {
  const machineIds = fd.getAll('machineIds').map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);
  await run(fd, rolesWith('stock.edit'), (u, i) => saveSpareRow(i, machineIds, u));
}
export async function decideSpareMoqForm(fd: FormData) {
  await run(fd, ADMIN, (u, i) => decideSpareMoq(id(i.itemId), String(i.decision) === 'APPROVE', u));
}
/** Auto-assign free store stock to the lowest-scrap orders (Puja 07-12-2026) – Admin, after the preview. */
export async function autoAssignStockForm(fd: FormData) {
  await run(fd, ['Admin'], async (u, i) => {
    if (i.checked !== 'on') throw new UserError('Tick "checked the list" first.');
    const { autoAssignFreeStock } = await import('@/modules/satya/server/assign');
    const r = await autoAssignFreeStock(u, { dry: false });
    const ok = r.filter((x) => x.bars > 0 && !x.note.startsWith('Not assigned'));
    const bad = r.filter((x) => x.note.startsWith('Not assigned'));
    return `${ok.reduce((t, x) => t + x.bars, 0)} bar(s) from ${new Set(ok.map((x) => x.stockId)).size} stock row(s) assigned to orders.${bad.length ? ` ${bad.length} not assigned: ${bad.map((x) => `#${x.stockId} ${x.note}`).join('; ')}` : ''}`;
  });
}

/** Biometric punch export (CSV) uploaded on Attendance (Puja 20-12-2026): saved once per user + time, validated against the register. */
export async function importBiometricForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, _i, f) => {
    const file = f.get('file');
    const text = file && typeof file === 'object' && 'text' in file ? await (file as File).text() : String(f.get('csv') ?? '');
    if (!text.trim()) throw new UserError('Choose the biometric export file (CSV) first.');
    const { importPunchFile } = await import('@/modules/factory/server/biometric');
    return importPunchFile(text, u);
  });
}

/** Factory cash voucher (Puja 20-12-2026): cash expenses at the factory, logged; Admin voids with a reason. */
export async function addCashVoucherForm(fd: FormData) {
  await run(fd, rolesWith('stock.edit'), async (u, i) => (await import('@/modules/factory/server/cashVoucher')).addCashVoucher(i as Record<string, string>, u));
}
export async function voidCashVoucherForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => (await import('@/modules/factory/server/cashVoucher')).voidCashVoucher(id(i.id), String(i.reason ?? ''), u));
}

/** Admin › WhatsApp outbox row actions (Puja 20-12-2026). */
export async function outboxActionForm(fd: FormData) {
  await run(fd, ADMIN, async (u, i) => (await import('@/modules/stores/server/common')).outboxAction(id(i.id), String(i.action) as 'DONE' | 'RELEASE' | 'CANCEL' | 'RETRY' | 'RESEND' | 'UNSEND' | 'NOTE_DONE', u.name ?? u.username));
}

/** Admin › WhatsApp: point the WhatsApp instance's webhook at the app so every message in / out is recorded (Puja 21-12-2026). */
export async function connectWaRecordForm(fd: FormData) {
  await run(fd, ADMIN, async () => {
    const base = process.env.APP_BASE_URL || process.env.NEXTAUTH_URL || 'https://ceebuild.gmdalui.co.in';
    const m = await import('@/modules/stores/server/waLog');
    const msg = await m.connectWebhook(base);
    const named = await m.nameGroups().catch(() => 0);
    return `${msg}${named ? ` (${named} group name(s) filled)` : ''}`;
  });
}
