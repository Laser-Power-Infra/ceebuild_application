// Holes entered by hand on a part drawing whose holes were never captured (Puja 19-12-2026, rule 271). The typed
// holes / slots are kept on the order (drawing_features.order_id, source REFERENCE, TO CONFIRM, "entered by <name> –
// <basis> – FOR APPROVAL"), for the mark and – when asked – the same part on the order's other drawings (same mark,
// section, cut length). Then the per-mark sheets get a NEW revision with them at once (HOLES_CAPTURE re-make: waits
// for validation, old revision superseded). A mark that already has holes / slots on its drawing is refused – that
// is a change, made through "Request change". Every row in edit_logs.
import 'server-only';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { norm } from '@/lib/drawingmap/mapping';
import { holeEntryText, parseHoleEntry } from '@/lib/drawingmap/holeEntry';

export interface AddHolesInput {
  orderId: number;
  mark: string;
  text: string;
  face: string | null;
  /** Where the holes come from (client drawing, old part drawing, site measurement …) – printed as the source. */
  basis: string;
  samePart: boolean;
}

export interface AddHolesResult {
  marks: string[];
  holes: string;
  remade: string[];
  notes: string[];
}

export async function addHolesForMark(i: AddHolesInput, user: AuthUser): Promise<AddHolesResult> {
  const basis = String(i.basis ?? '').trim();
  if (basis.length < 3) throw new UserError('Write where the holes come from (e.g. "Lanarsy drawing HT-025 rev 0", "old part drawing 354DM").');
  const { loadMapping } = await import('./load');
  const m = await loadMapping(i.orderId, { sync: false });
  const mk = norm(i.mark);
  const row = m.rows.find((r) => norm(r.markNo) === mk);
  if (!row) throw new UserError(`Mark ${i.mark} is not on this order's BOM.`);
  const parsed = parseHoleEntry(i.text, row.lengthMm ?? null);
  if (parsed.errors.length) throw new UserError(parsed.errors.join(' · '));

  // The mark + the same part (same approved mark, section, cut length) on the order's other drawings.
  const dmark = norm(row.approved?.mark ?? row.markNo);
  const targets = m.rows.filter((r) => norm(r.markNo) === mk || (i.samePart && norm(r.approved?.mark ?? r.markNo) === dmark && r.sectionKey === row.sectionKey && r.lengthMm === row.lengthMm && !r.boughtOut));
  const { markCaptured } = await import('@/modules/drawingValidation/server/service');
  const cap = await markCaptured(i.orderId);
  const marks: string[] = [];
  const skipped: string[] = [];
  for (const r of targets) {
    const k = norm(r.markNo);
    if (marks.includes(k) || skipped.includes(k)) continue;
    const c = cap.get(k)?.sheet;
    const has = (c?.holes?.length ?? 0) > 0 || (c?.features ?? []).some((f) => f.kind === 'SLOT');
    if (has) skipped.push(k);
    else marks.push(k);
  }
  if (!marks.length) throw new UserError(`Mark ${i.mark} already has holes on its drawing – use "Request change" to change them.`);

  const when = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('-');
  const note = `Entered by ${user.name} ${when} – ${basis.slice(0, 160)} – FOR APPROVAL, to confirm on the first-off`;
  const face = String(i.face ?? '').trim() || null;
  await prisma.$transaction(async (tx) => {
    for (const k of marks) {
      const r = m.rows.find((x) => norm(x.markNo) === k)!;
      const key = norm(r.approved?.mark ?? r.markNo);
      for (const h of parsed.rows) {
        const f = await tx.drawingFeature.create({
          data: {
            orderId: i.orderId,
            markNo: key,
            kind: h.kind,
            positions: h.positionsMm.join(', '),
            diaMm: h.diaMm,
            offsetMm: h.gaugeMm,
            face,
            count: h.positionsMm.length,
            weldLength: h.slotMm, // slot: dia = width, weld length = slot length (partFeaturesFrom)
            source: 'REFERENCE',
            toConfirm: true,
            note: `${h.kind === 'SLOT' ? `${h.diaMm}x${h.slotMm} slot · ` : ''}${note}`.slice(0, 500),
            createdByName: user.name,
          },
        });
        await tx.editLog.create({ data: { tableName: 'drawing_features', recordId: f.id, fieldName: 'ADD_HOLES (rule 271)', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ order: i.orderId, mark: k, drawingMark: key, holes: holeEntryText([h]), face, basis }).slice(0, 4000), userId: user.id, userName: user.name } });
      }
    }
  });

  // New revision of the per-mark sheets now (waits for validation; old revision superseded).
  const { holesRemakeForOrder } = await import('./holesRemake');
  const hr = await holesRemakeForOrder(i.orderId, { id: user.id, name: user.name }, { apply: true, marks });
  const notes = [...hr.errors];
  if (skipped.length) notes.push(`not added on ${skipped.join(', ')} – holes already on its drawing`);
  const notMade = marks.filter((x) => !hr.made.includes(x));
  if (notMade.length) notes.push(`${notMade.join(', ')}: holes saved; sheet re-made on the next part-drawing run (${hr.rows.filter((r) => notMade.includes(r.mark)).map((r) => r.reason).join('; ') || 'no per-mark sheet yet'})`);
  return { marks, holes: holeEntryText(parsed.rows), remade: hr.made, notes };
}
