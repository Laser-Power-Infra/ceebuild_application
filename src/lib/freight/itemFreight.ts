// Freight per kg of a docket item (30-11). Pure. The applied BOM costing is the single source of
// freight: its freight per kg is shown read-only (it is inside the costed price and never added again).
// A typed freightPerKg (iteam-table.freight_per_kg) is only for an item with no costing / a manual price
// and is shown as "manual". No code adds freightPerKg to a price (checked 30-11: offer, quotation PDF,
// snapshot, autoCost draft prices).

export interface ItemFreight {
  perKg: number | null;
  source: 'COSTING' | 'MANUAL' | null;
  note: string | null;
}

export function freightOfItem(detail: unknown, typed: string | null | undefined): ItemFreight {
  const fr = (detail as { result?: { freight?: { ratePerMt?: number; perKg?: number; working?: string | null; exWorks?: boolean } } } | null)?.result?.freight;
  if (fr) {
    const perKg = fr.perKg ?? (typeof fr.ratePerMt === 'number' ? Math.round(fr.ratePerMt) / 1000 : null);
    return { perKg, source: 'COSTING', note: fr.exWorks ? 'ex-works (no freight)' : (fr.working ?? 'in the costing price') };
  }
  const t = Number(String(typed ?? '').replace(/[^0-9.]/g, ''));
  return String(typed ?? '').trim() && Number.isFinite(t) ? { perKg: t, source: 'MANUAL', note: 'manual – typed on the item (no costing)' } : { perKg: null, source: null, note: null };
}
