// One drawing type for parts across the app (Puja 05-12-2026: "the entire app to have the common type of drawings –
// one approved copy, the other the production / part / mark drawing"). The item-level fabrication drawing set (costing
// page) no longer draws its own member bands: each member becomes the same PRODUCTION DRAWING page as the order's part
// drawings (renderGeneratedDrawingPdf). Pure.

import type { FabFeature } from './geometry';
import type { FabModel, MemberView } from './model';
import type { PartDrawingModel, PartHole } from './partAssembly';
import { featureOps, type PartFeature } from '../drawingmap/partLayout';

/** Slots / notches / welds of a mark (slot length = feature weld length field, as in the drawing features entry). */
export function partFeaturesOf(features: FabFeature[]): PartFeature[] {
  const out: PartFeature[] = [];
  for (const f of features) {
    if (f.kind !== 'SLOT' && f.kind !== 'NOTCH' && f.kind !== 'WELD') continue;
    const one: Omit<PartFeature, 'positionMm'> =
      f.kind === 'WELD'
        ? { kind: 'WELD', sizeMm: f.weldSize, lengthMm: f.weldLength, weldType: f.weldType ?? 'FILLET', weldPitchMm: f.weldPitch, face: f.face, note: f.note, toConfirm: f.toConfirm }
        : { kind: f.kind, sizeMm: f.diaMm, lengthMm: f.weldLength, gaugeMm: f.offsetMm, face: f.face, note: f.note, toConfirm: f.toConfirm };
    if (f.positionsMm.length) for (const p of f.positionsMm) out.push({ ...one, positionMm: p });
    else out.push({ ...one, positionMm: null });
  }
  return out;
}

/** The production drawing model of one member of an item fabrication set. */
export function memberPartModel(model: FabModel, m: MemberView, features: FabFeature[], opts: { finish: string; rev: number | string; status: string }): PartDrawingModel {
  const own = features.filter((f) => f.markNo.toUpperCase() === m.markNo.toUpperCase());
  const rows = model.cutting.flatMap((g) => g.rows).filter((r) => r.markNo === m.markNo && r.section === m.section && r.lengthMm === m.lengthMm);
  const qtyPerSet = rows.reduce((t, r) => t + (r.qtyPerSet ?? 0), 0);
  const totalQty = rows.reduce((t, r) => t + (r.totalQty ?? 0), 0);
  const sets = rows.find((r) => r.sets)?.sets ?? 1;
  const dia = m.holeDiaMm ?? 0;
  const holes: PartHole[] | null = m.holes ? m.holes.positionsMm.map((p) => ({ diaMm: m.holes!.diaMm ?? dia, positionMm: p, gaugeMm: m.gaugeMm })) : null;
  const bendFs = own.filter((f) => f.kind === 'BEND');
  const bends = bendFs.length ? bendFs.flatMap((f) => f.positionsMm.map((p) => ({ positionMm: p, angleDeg: f.bendAngle ?? 90 }))) : null;
  const feats = partFeaturesOf(own);
  const L = m.lengthMm;
  const ops = [
    `Cut ${m.section} to ${L ?? 'length TO CONFIRM'} mm`,
    ...(holes?.length ? [`Punch / drill ${holes.length} hole(s) Ø${holes[0].diaMm} at ${holes.map((h) => h.positionMm).join(', ')} mm from end A`] : []),
    ...(bends?.length ? [`Bend ${bends.map((b) => `${b.angleDeg}° @ ${b.positionMm}`).join(', ')} mm from end A`] : []),
    ...featureOps(feats),
    `Hard-stamp mark ${m.markNo}`,
  ];
  const h = model.header;
  return {
    kind: 'PART',
    ref: { drawingNo: `${model.drawingNoBase}/P-${m.markNo.replace(/\s+/g, '')}`, rev: opts.rev, status: opts.status },
    ctx: {
      company: h.company,
      poNumber: '– (offer / item stage)',
      client: null,
      projectRef: h.project,
      state: null,
      parent: { drawingNo: h.approved?.drawingNo ?? null, revision: h.approved?.revision ?? null, approvalRef: h.approved?.approvalRef ?? null, available: h.approved?.available },
      finish: opts.finish,
      date: h.date,
      preparedBy: h.preparedBy,
    },
    mark: m.markNo,
    member: m.description || m.markNo,
    item: h.project,
    section: m.section,
    lengthMm: L,
    qtyPerSet: qtyPerSet || (m.uses.reduce((t, u) => t + (u.qtyPerSet ?? 0), 0) ?? 0),
    sets,
    totalQty: totalQty || qtyPerSet,
    unitWtKg: null,
    operations: ops,
    basis: h.basis,
    toConfirm: m.notes.filter((n) => /to confirm/i.test(n)),
    assemblyDrawingNo: `${model.drawingNoBase} sheet 1`,
    holes,
    bends,
    features: feats,
    partCode: null,
  };
}
