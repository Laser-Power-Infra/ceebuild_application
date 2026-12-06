// Which record a copy (bill / challan / packing list scan) is attached to, from a steel-gap row's ref (Puja 06-12-2026:
// "option to upload bill against each of the sale bills and challans, packing list").
export type CopyTargetRegister = 'invoice' | 'tsale' | 'scrap' | 'tscrap';
export interface CopyTarget {
  register: CopyTargetRegister;
  entryId: number;
  label: string;
}

const MAP: Record<string, { register: CopyTargetRegister; label: string }> = {
  inv: { register: 'invoice', label: 'Our invoice' },
  ts: { register: 'tsale', label: 'Tally sales bill' },
  sc: { register: 'scrap', label: 'Scrap sale (factory)' },
  tsc: { register: 'tscrap', label: 'Tally scrap bill' },
};

export function copyTargetOf(ref: string | null | undefined): CopyTarget | null {
  const m = /^(inv|ts|sc|tsc):(\d+)$/.exec(ref ?? '');
  if (!m) return null;
  const id = Number(m[2]);
  return Number.isSafeInteger(id) && id > 0 ? { ...MAP[m[1]], entryId: id } : null;
}
