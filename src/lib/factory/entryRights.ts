/**
 * Factory "who does what" (user 04-12-2026): every type of entry at the factory. Satya ticks, per person in the people
 * master, which entries that person is RESPONSIBLE for (multi-select). Nobody is blocked from an entry; the list fixes
 * responsibility and the tracker shows missing entries against the responsible people. Pure, client-safe.
 */
export const ENTRY_RIGHTS = [
  { key: 'INDENT_APPROVAL', group: 'Indent & drawings', label: 'Indent approval (part list lines)' },
  { key: 'PART_DRAWING_APPROVAL', group: 'Indent & drawings', label: 'Production drawing approval / comment / modify / ask client' },
  { key: 'PURCHASE_ENTRY', group: 'Material in', label: 'Purchase entry (material received)' },
  { key: 'TC_UPLOAD', group: 'Material in', label: 'TC upload / attach TC' },
  { key: 'KANTA_SLIP', group: 'Material in', label: 'Kanta (weighbridge) slip entry' },
  { key: 'STAGE_CUTTING', group: 'Production', label: 'Cutting entry' },
  { key: 'STAGE_HOLING', group: 'Production', label: 'Holing / punching / notching entry' },
  { key: 'STAGE_BENDING', group: 'Production', label: 'Bending entry' },
  { key: 'STAGE_WELDING', group: 'Production', label: 'Welding / assembly entry' },
  { key: 'STAGE_ANNEALING', group: 'Production', label: 'Annealing entry' },
  { key: 'STAGE_MARKING', group: 'Production', label: 'Marking / numbering entry' },
  { key: 'SAMPLE_CHECK', group: 'Quality', label: 'Sample check with a stage entry' },
  { key: 'STAGE_INSPECTION', group: 'Quality', label: 'Stage inspection' },
  { key: 'LAB_TESTS', group: 'Quality', label: 'Chemical / mechanical test results' },
  { key: 'TEST_LIMITS_CONFIRM', group: 'Quality', label: 'Confirm IS test limits' },
  { key: 'INSPECTION_CALL', group: 'Quality', label: 'Inspection offer / report' },
  { key: 'GALV_OUT', group: 'Galvanising', label: 'Galvanising OUT' },
  { key: 'GALV_IN', group: 'Galvanising', label: 'Galvanising IN' },
  { key: 'STOCK_COUNT', group: 'Stock', label: 'Physical stock check' },
  { key: 'STOCK_ADD', group: 'Stock', label: 'Add found stock' },
  { key: 'STOCK_OUT', group: 'Stock', label: 'Scrap / rusted / not available request' },
  { key: 'SCRAP_ENTRY', group: 'Stock', label: 'Scrap yard entry' },
  { key: 'MAINTENANCE', group: 'Machines', label: 'Maintenance job cards' },
  { key: 'MACHINE_CHECKS', group: 'Machines', label: 'Hourly machine checks / problems' },
  { key: 'LAB_STATUS', group: 'Machines', label: 'Lab instruments / chemicals status' },
  { key: 'DISPATCH_PACKING', group: 'Dispatch', label: 'Packing list / dispatch loading' },
  { key: 'PEOPLE_ACCESS', group: 'People', label: 'Add people and set their access (Satya)' },
] as const;

export type EntryRight = (typeof ENTRY_RIGHTS)[number]['key'];
export const isEntryRight = (k: unknown): k is EntryRight => typeof k === 'string' && ENTRY_RIGHTS.some((r) => r.key === k);

/** Production stage operations → the right that covers them. */
export const STAGE_RIGHT: Record<string, EntryRight> = {
  CROPPING: 'STAGE_CUTTING',
  SHEARING: 'STAGE_CUTTING',
  PUNCHING: 'STAGE_HOLING',
  DRILLING: 'STAGE_HOLING',
  NOTCHING: 'STAGE_HOLING',
  BENDING: 'STAGE_BENDING',
  WELDING: 'STAGE_WELDING',
  ANNEALING: 'STAGE_ANNEALING',
  NUMBERING: 'STAGE_MARKING',
};
