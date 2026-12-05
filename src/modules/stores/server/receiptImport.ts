import 'server-only';
import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { categoryOf, itemKey } from '@/lib/stores/storesMaster';
import { checkReceiptRows, checkSummary, dupKey, parseReceiptSheet, RECEIPT_KINDS, type CheckedRow, type ReceiptKind } from '@/lib/stores/receiptImport';
import { audit, todayIst, ymd } from './common';
import { listRange, writeWithDropdowns } from '@/lib/excel/dropdowns';

// Stores addition by Excel (Puja 05-12-2026). Template with Item / Type / PO dropdowns; Check = dry run with a row-by-row
// report (nothing written); Import saves the valid rows and skips (lists) the rows in error (Puja: "jo valid h wo input
// le le"); duplicates of earlier receipts are skipped, every row is logged.

export interface ImportOpts {
  kind: ReceiptKind;
  date: string;
  addMissing: boolean;
  /** Rate is imported only for roles that see money (factory screens show no rates). */
  withRate: boolean;
}

export function importOpts(input: Record<string, unknown>, withRate: boolean): ImportOpts {
  const kind = RECEIPT_KINDS.includes(String(input.kind) as ReceiptKind) ? (String(input.kind) as ReceiptKind) : 'PURCHASE';
  const d = String(input.date ?? '').trim();
  return { kind, date: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : todayIst(), addMissing: input.addMissing === 'on' || input.addMissing === '1', withRate };
}

async function readRows(file: File | null) {
  if (!file || !file.size) throw new UserError('Choose the Excel / CSV file.');
  if (file.size > 10 * 1024 * 1024) throw new UserError('File above 10 MB.');
  const wb = XLSX.read(Buffer.from(await file.arrayBuffer()), { type: 'buffer', cellDates: true });
  let lastErr = '';
  for (const name of wb.SheetNames) {
    try {
      const p = parseReceiptSheet(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, blankrows: false }));
      if (p.rows.length) return { ...p, sheet: name };
    } catch (e) {
      lastErr = (e as Error).message;
    }
  }
  throw new UserError(lastErr || 'No receipt row found in the file.');
}

export async function checkReceiptFile(file: File | null, opts: ImportOpts): Promise<{ rows: CheckedRow[]; sheet: string; fileName: string }> {
  const p = await readRows(file);
  const [items, orders, moves] = await Promise.all([
    prisma.storeItem.findMany({ where: { active: true }, select: { id: true, name: true, uom: true } }),
    prisma.order.findMany({ select: { id: true, poNumber: true } }),
    prisma.storeMove.findMany({ where: { deletedAt: null, direction: 'IN' }, select: { itemId: true, moveDate: true, qty: true, invoiceNo: true } }),
  ]);
  const existing = new Set(moves.map((m) => dupKey(m.itemId, ymd(m.moveDate)!, Number(m.qty), m.invoiceNo)));
  const rows = checkReceiptRows(p.rows, p.badKind, {
    items,
    orders: new Map(orders.map((o) => [o.poNumber.toUpperCase().trim(), o.id])),
    defaultKind: opts.kind,
    defaultDate: opts.date,
    today: todayIst(),
    addMissing: opts.addMissing,
    existing,
  });
  if (!opts.withRate) for (const r of rows) r.rate = null;
  return { rows, sheet: p.sheet, fileName: file!.name };
}

/** Check report as Excel: every row with its status and the problems found. */
export function checkReportXlsx(rows: CheckedRow[]): Buffer {
  const s = checkSummary(rows);
  const head = ['Row in file', 'Status', 'Problems', 'Item', 'Qty', 'UOM', 'Date', 'Type', 'Vendor', 'Invoice', 'Rate', 'Size', 'Grade', 'Lot / heat', 'PO', 'Remarks'];
  const aoa: unknown[][] = [
    [`Stores import check – ${s.total} row(s): ${s.ok} OK, ${s.newItem} new item, ${s.duplicate} duplicate (skipped), ${s.error} error. Import saves the OK / new-item rows and skips the rows in error.`],
    [],
    head,
    ...rows.map((r) => [r.row, r.status, r.problems.join('; '), r.itemName, r.qty, r.uom, r.finalDate, r.finalKind, r.vendorName, r.invoiceNo, r.rate, r.fastenerSize, r.fastenerGrade, r.lotNo, r.poNo, r.remarks]),
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = head.map((h) => ({ wch: h === 'Problems' ? 60 : h === 'Item' ? 40 : 14 }));
  XLSX.utils.book_append_sheet(wb, ws, 'Check');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/** Template: Item (stores master), Type and PO (orders) are dropdowns. */
export async function templateXlsx(): Promise<Buffer> {
  const [items, orders] = await Promise.all([
    prisma.storeItem.findMany({ where: { active: true }, select: { name: true }, orderBy: { name: 'asc' } }),
    prisma.order.findMany({ select: { poNumber: true }, orderBy: { id: 'desc' }, take: 1500 }),
  ]);
  const types = ['Purchase', 'Fasteners', 'Opening'];
  const head = ['Item', 'Qty', 'UOM', 'Date', 'Type', 'Vendor', 'Invoice no', 'Size', 'Grade', 'Lot / heat', 'PO', 'Remarks'];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([head, [items[0]?.name ?? 'HEX BOLT M16 X 60', 500, 'NOS', '05-12-2026', 'Fasteners', 'Vendor name', 'INV-123', 'M16 x 60', '8.8', 'L-01', '', '']]);
  ws['!cols'] = head.map((h) => ({ wch: h === 'Item' ? 40 : 14 }));
  XLSX.utils.book_append_sheet(wb, ws, 'Stores receipts');
  const n = Math.max(items.length, orders.length, types.length);
  const lists = XLSX.utils.aoa_to_sheet([['Item', 'Type', 'PO'], ...Array.from({ length: n }, (_, i) => [items[i]?.name ?? null, types[i] ?? null, orders[i]?.poNumber ?? null])]);
  lists['!cols'] = [{ wch: 44 }, { wch: 12 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, lists, 'Lists');
  return writeWithDropdowns(wb, 1, [
    ...(items.length ? [{ sqref: 'A2:A2000', source: listRange('Lists', 'A', items.length), strictError: null }] : []),
    { sqref: 'E2:E2000', source: listRange('Lists', 'B', types.length), strictError: 'Pick Purchase, Fasteners or Opening.' },
    ...(orders.length ? [{ sqref: 'K2:K2000', source: listRange('Lists', 'C', orders.length), strictError: 'Pick the PO from the list (or leave blank).' }] : []),
  ]);
}

export async function importReceiptFile(file: File | null, opts: ImportOpts, user: AuthUser): Promise<string> {
  const { rows, fileName } = await checkReceiptFile(file, opts);
  const s = checkSummary(rows);
  const bad = rows.filter((r) => r.status === 'ERROR');
  const badTxt = bad.length ? ` Skipped ${bad.length} row(s) with errors – correct and upload only those again: ${bad.slice(0, 6).map((r) => `row ${r.row}: ${r.problems.join(', ')}`).join(' · ')}${bad.length > 6 ? ' …' : ''}` : '';
  const todo = rows.filter((r) => r.status === 'OK' || r.status === 'NEW_ITEM');
  if (!todo.length) throw new UserError(`Nothing imported – no valid new row (${s.duplicate} already in stores, ${s.error} with errors).${badTxt}`);
  let created = 0;
  await prisma.$transaction(
    async (tx) => {
      const newIds = new Map<string, number>();
      for (const r of todo) {
        let itemId = r.itemId;
        if (!itemId) {
          const key = itemKey(r.itemName);
          itemId = newIds.get(key) ?? null;
          if (!itemId) {
            const it = await tx.storeItem.create({ data: { itemKey: key, name: r.itemName.slice(0, 200), category: categoryOf(r.itemName), uom: (r.uom ?? 'NOS').slice(0, 10), source: 'EXCEL_IMPORT' } });
            await audit(tx, user, 'store_items', it.id, 'ALL_FIELDS', 'NONE (New Record)', { name: it.name, category: it.category, source: `Excel import ${fileName}` });
            newIds.set(key, it.id);
            itemId = it.id;
            created++;
          }
        }
        const data = {
          itemId,
          moveDate: new Date(`${r.finalDate}T00:00:00Z`),
          direction: 'IN',
          qty: r.qty!,
          kind: r.finalKind,
          vendorName: r.vendorName?.slice(0, 120) ?? null,
          invoiceNo: r.invoiceNo?.slice(0, 60) ?? null,
          rate: r.rate,
          fastenerSize: r.finalKind === 'FASTENER_INWARD' ? (r.fastenerSize?.slice(0, 40) ?? null) : null,
          fastenerGrade: r.finalKind === 'FASTENER_INWARD' ? (r.fastenerGrade?.slice(0, 20) ?? null) : null,
          lotNo: r.lotNo?.slice(0, 40) ?? null,
          orderId: r.orderId,
          remarks: [r.remarks, `Excel import ${fileName} row ${r.row}`].filter(Boolean).join(' · ').slice(0, 300),
          createdByName: user.name,
        };
        const m = await tx.storeMove.create({ data });
        if (r.rate || r.vendorName) await tx.storeItem.update({ where: { id: itemId }, data: { ...(r.rate ? { lastRate: r.rate } : {}), ...(r.vendorName ? { lastVendor: r.vendorName.slice(0, 120) } : {}), updatedAt: new Date() } });
        await audit(tx, user, 'store_moves', m.id, 'ALL_FIELDS', 'NONE (New Record)', { ...data, moveDate: r.finalDate, source: 'Excel import' });
      }
    },
    { timeout: 120000 },
  );
  return `Imported ${todo.length} receipt(s) from ${fileName}${created ? `, ${created} new item(s) added to the stores master` : ''}${s.duplicate ? `; ${s.duplicate} duplicate row(s) skipped` : ''}.${badTxt}`;
}
