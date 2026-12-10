// MAP_UNMAPPED_1012 – "not mapped" marks of the drawing validation by order and reason, auto-mapped by rules only
// (backlog 1.6, Puja 08/09-12-2026: "for the 213 'not mapped' items: list them by order and reason ('no sheet mapped to
// this item' etc.), auto-map wherever the drawing no. / sheet / mark matches, and give me the remaining list to tag
// manually"). Rule 219.
//  Reasons (src/lib/drawingmap/notMapped.ts): no drawing no. on the BOM line · drawing not in the library · mark not found
//  on the sheet · approved sheet not on file · part drawing not generated · bought-out (no drawing needed – out of the
//  not-mapped count, listed only).
//  Auto-map (autoMapMark): 1. drawing no. on the line -> library row (spelling / revision suffix); 2. approved sheet /
//  page of the order listing the mark; 3. mark + section + length on the line list of one of the order's library
//  drawings; 4. the mark read on a captured approved sheet (stored drawing capture by file – no new AI read). One library
//  drawing = mapped (raw.approvedDrawingNo on the BOM line(s) of the mark, source AUTO_MAP:<rule>, edit-logs); several =
//  left for manual tagging with the candidates; a drawing no. set by a person (Fix line / Confirm) is never replaced.
//  Sheet / page -> mark on a drawing already named and "R01" = "R1" mark text are applied live by the mapping itself.
// Dry run = the lists (nothing written). Undo: BOM lines back from the run's copy (ids from its edit-logs).
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';

export const MAP_UNMAPPED_LABEL =
  'Drawings not mapped – list by order + reason and auto-map by rules (backlog 1.6, rule 219): every not-mapped mark of the live orders with its reason (no drawing no. on the BOM line / drawing not in the library / mark not found on the sheet / sheet not on file / part drawing not generated; bought-outs = no drawing needed, out of the count); auto-map: drawing no. -> library row, approved sheet / page -> mark, mark + section + length on the order\'s library drawings, mark on a captured approved sheet (stored capture, no AI call) – one clear match = mapped (BOM line, edit-logs), several = left for manual tagging with the candidates, never guessed; dry run = the lists';
export const MAP_UNMAPPED_INPUT_HELP = 'po=<PO no.> – one order only. Empty = every live order with a BOM.';

type Row = Record<string, unknown>;

export async function runMapUnmapped1012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { Prisma } = await import('@prisma/client');
  const { cmpRev, drawingKey, norm } = await import('@/lib/drawingmap/mapping');
  const { AUTO_MAP_RULE_TEXT, NOT_MAPPED_FIX, NOT_MAPPED_REASONS, NOT_MAPPED_TEXT, autoMapMark, capturedMarks, notMappedReason, reasonCounts } = await import('@/lib/drawingmap/notMapped');
  const { clientNo } = await import('@/lib/drawingmap/approvedLink');
  const { loadMapping } = await import('@/modules/drawingmap/server/load');
  const { orderLinkCtx, logRow } = await import('@/modules/drawingmap/server/approvedLink');
  const { currentPartDrawings } = await import('@/modules/drawingValidation/server/service');
  const who = user ? { userId: user.id, userName: user.name } : { userId: null, userName: 'dry run' };

  const onlyPo = String(ctx.input?.po ?? '').trim().toUpperCase();
  const orders = (
    await prisma.$queryRaw<{ id: number; po: string }[]>(Prisma.sql`
      SELECT o.id, o.po_number AS po FROM orders o
      WHERE o.cancel_status IS NULL AND EXISTS (SELECT 1 FROM bom_uploads u WHERE u.order_id = o.id)
      ORDER BY o.delivery_due NULLS LAST, o.id`)
  ).filter((o) => !onlyPo || o.po.toUpperCase().includes(onlyPo));

  // Library: latest APPROVED revision per drawing no. with its line list.
  const lib = new Map<string, { drawingNo: string; revision: string; lines: { markNo: string | null; sectionKey: string | null; lengthMm: number | null }[] }>();
  for (const d of (await prisma.approvedDrawing.findMany({ where: { status: 'APPROVED' }, select: { drawingNo: true, revision: true, lines: { select: { markNo: true, sectionKey: true, lengthMm: true } } } })).sort((a, b) => cmpRev(a.revision, b.revision)))
    if (!lib.has(drawingKey(d.drawingNo))) lib.set(drawingKey(d.drawingNo), d);
  const library = [...lib.values()];

  // Approved sheets (order + library files) and their stored captures (by file key – read once before, never again here).
  const files = await prisma.drawingFile.findMany({ where: { kind: 'APPROVED', status: 'CURRENT' }, select: { id: true, orderId: true, drawingNo: true, marks: true, meta: true, s3Key: true } });
  const caps = files.length ? await prisma.drawingAiExtract.findMany({ where: { s3Key: { in: [...new Set(files.map((f) => f.s3Key))] } }, select: { sha256: true, s3Key: true, capture: true } }).catch(() => []) : [];
  const full = new Map<string, unknown>();
  const title = new Map<string, unknown>();
  for (const c of caps) {
    if (!c.s3Key) continue;
    if (/^[0-9a-f]{64}$/i.test(c.sha256)) full.set(c.s3Key, c.capture);
    else if (c.sha256.startsWith('title1:')) title.set(c.s3Key, c.capture);
  }
  const fileMarks = (f: (typeof files)[number]) => {
    const pm = (f.meta && typeof f.meta === 'object' ? (f.meta as { pageMarks?: unknown }).pageMarks : null) as unknown;
    return [...(f.marks ?? '').split(',').map(norm).filter(Boolean), ...(Array.isArray(pm) ? pm.map((x) => norm(String(x ?? ''))).filter(Boolean) : [])];
  };

  const summary: Row[] = [];
  const byOrderSheet: Row[] = [];
  const marksSheet: Row[] = [];
  const mappedSheet: Row[] = [];
  const manualSheet: Row[] = [];
  const boughtSheet: Row[] = [];
  const errors: Row[] = [];
  let mappedMarks = 0;
  let mappedLines = 0;
  const all: { reason: (typeof NOT_MAPPED_REASONS)[number] }[] = [];

  for (const o of orders) {
    try {
      const mapping = await loadMapping(o.id, { sync: false });
      if (!mapping.rows.length) continue;
      const [current, link, pieces] = await Promise.all([
        currentPartDrawings([o.id], prisma, { light: true }),
        orderLinkCtx(o.id).catch(() => ({ sheetsByPrefix: new Map(), orderSets: [] as string[] })),
        prisma.bomPiece.findMany({ where: { id: { in: mapping.rows.map((r) => r.pieceId) } }, select: { id: true, raw: true } }),
      ]);
      const rawById = new Map(pieces.map((p) => [p.id, (p.raw ?? {}) as Record<string, unknown>]));
      const orderNos = [...mapping.rows.map((r) => r.approved?.drawingNo ?? null), ...link.orderSets, ...files.filter((f) => f.orderId === o.id).map((f) => clientNo(f.drawingNo))].filter((x): x is string => !!x);
      const orderKeys = new Set(orderNos.map(drawingKey));
      const own = files.filter((f) => f.orderId === o.id || (f.orderId === null && orderKeys.has(drawingKey(f.drawingNo))));
      const ctxMap = {
        library,
        orderNos,
        sheets: own.map((f) => ({ drawingNo: f.drawingNo, marks: fileMarks(f) })).filter((s) => s.marks.length),
        captured: own.flatMap((f) => capturedMarks(f, (full.get(f.s3Key) ?? null) as Parameters<typeof capturedMarks>[1], (title.get(f.s3Key) ?? null) as Parameters<typeof capturedMarks>[2])),
      };

      const byMark = new Map<string, typeof mapping.rows>();
      for (const r of mapping.rows) {
        const m = norm(r.markNo);
        if (m) byMark.set(m, [...(byMark.get(m) ?? []), r]);
      }
      const orderRows: { reason: (typeof NOT_MAPPED_REASONS)[number] }[] = [];
      for (const [m, rows] of byMark) {
        const r0 = rows[0];
        const boughtOut = rows.every((x) => x.boughtOut);
        const reason = notMappedReason({ boughtOut, approvedMiss: r0.approvedMiss, sheetOnFile: !!r0.approved?.file, partDrawing: current.has(`${o.id}|${m}`) });
        if (!reason) continue;
        all.push({ reason });
        orderRows.push({ reason });
        const base = { PO: o.po, mark: r0.markNo, 'drawing mark': r0.drawingMark ?? m, item: r0.itemLabel, 'drawing no. on the line': r0.approvedNo ?? '–', section: r0.section ?? r0.sectionKey ?? '–', 'length mm': r0.lengthMm ?? '–', reason: NOT_MAPPED_TEXT[reason] };
        if (reason === 'BOUGHT_OUT') {
          boughtSheet.push({ ...base, status: 'no drawing needed – out of the not-mapped count' });
          continue;
        }
        const personFixed = rows.some((x) => {
          const raw = rawById.get(x.pieceId) ?? {};
          const src = String(raw.approvedDrawingSource ?? '');
          return !!clientNo(raw.fixDrawingNo) || (!!clientNo(raw.approvedDrawingNo) && !!src && !/^(LINE|ASSEMBLY|ORDER_SET|AUTO_MAP)/.test(src));
        });
        const res = autoMapMark({ mark: r0.drawingMark ?? m, drawingNo: r0.approvedNo, sectionKey: r0.sectionKey, lengthMm: r0.lengthMm, reason, personFixed }, ctxMap);
        if (res.status === 'MAPPED') {
          mappedMarks++;
          mappedSheet.push({ ...base, 'mapped to': res.drawingNo, rule: AUTO_MAP_RULE_TEXT[res.rule], why: res.why, lines: rows.length, action: apply ? 'mapped (BOM line, edit-logs)' : 'would be mapped' });
          if (apply) {
            for (const x of rows) {
              const raw = rawById.get(x.pieceId) ?? {};
              const next = { ...raw, approvedDrawingNo: res.drawingNo, approvedDrawingSource: `AUTO_MAP:${res.rule}`, approvedDrawingSetBy: who.userName };
              await prisma.bomPiece.update({ where: { id: x.pieceId }, data: { raw: next as import('@prisma/client').Prisma.InputJsonValue } });
              await logRow(prisma, who, 'bom_pieces', x.pieceId, 'raw.approvedDrawingNo', raw.approvedDrawingNo ?? null, { drawingNo: res.drawingNo, rule: res.rule, why: res.why, job: 'MAP_UNMAPPED_1012' });
              mappedLines++;
            }
          }
        } else if (res.status === 'MANUAL') {
          manualSheet.push({ ...base, candidates: res.candidates.join(', ') || '–', why: res.why, fix: NOT_MAPPED_FIX[reason] });
        }
        marksSheet.push({ ...base, outcome: res.status === 'MAPPED' ? `auto-map → ${res.drawingNo}` : res.status === 'MANUAL' ? 'tag manually' : res.why, fix: NOT_MAPPED_FIX[reason] });
      }
      if (orderRows.length) {
        const c = reasonCounts(orderRows);
        byOrderSheet.push({ PO: o.po, 'not mapped': orderRows.length - c.BOUGHT_OUT, ...Object.fromEntries(NOT_MAPPED_REASONS.map((k) => [NOT_MAPPED_TEXT[k], c[k]])) });
      }
    } catch (e) {
      errors.push({ PO: o.po, error: (e as Error).message });
    }
  }

  const c = reasonCounts(all);
  summary.push(
    { item: apply ? 'APPLIED – clear matches mapped on the BOM lines (edit-logs; Undo restores them)' : 'DRY RUN – nothing written', value: `${orders.length} order(s) checked` },
    { item: 'Not mapped (bought-outs left out)', value: all.length - c.BOUGHT_OUT },
    ...NOT_MAPPED_REASONS.map((k) => ({ item: `  ${NOT_MAPPED_TEXT[k]}`, value: c[k] })),
    { item: apply ? 'Auto-mapped (one clear match)' : 'Would be auto-mapped (one clear match)', value: `${mappedMarks} mark(s)${apply ? ` · ${mappedLines} BOM line(s)` : ''}` },
    { item: 'Left for manual tagging (several / no match, or set by a person)', value: manualSheet.length },
    { item: 'Bought-out – no drawing needed (out of the count)', value: boughtSheet.length },
    { item: 'Live already (no job needed)', value: 'mark on an approved sheet / page of its drawing and "R01" = "R1" mark text are linked by the mapping itself' },
  );
  if (errors.length) summary.push({ item: 'Orders not read', value: errors.length });
  return {
    Summary: summary,
    'By order': byOrderSheet,
    'Auto-mapped': mappedSheet,
    'Tag manually': manualSheet,
    'All not mapped': marksSheet,
    'Bought-out': boughtSheet,
    ...(errors.length ? { Errors: errors } : {}),
  };
}
