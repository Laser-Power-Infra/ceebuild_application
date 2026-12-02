// Maintenance (spec 7B): PM templates by machine type, one daily job card to one maintenance person with the
// time recorded for efficiency, breakdown tickets. Machine capacity by section band. Pure module.

export interface PmMachine {
  id: number;
  code: string;
  operation: string;
  eqptType?: string | null;
}
export interface PmTemplateFact {
  id: number;
  machineType: string;
  task: string;
  frequencyDays: number;
  stdMinutes: number;
}
export interface PmLine {
  machineId: number;
  templateId: number;
  task: string;
  stdMinutes: number;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Template applies to a machine: ALL, its operation, or its equipment type (case-insensitive). */
export const templateApplies = (t: PmTemplateFact, m: PmMachine) => {
  const k = t.machineType.trim().toUpperCase();
  return k === 'ALL' || k === m.operation.trim().toUpperCase() || (!!m.eqptType && k === m.eqptType.trim().toUpperCase());
};

/** PM tasks due on `date`: never done, or last done ≥ frequency days ago. `lastDone` key = machineId|templateId. */
export function pmDueLines(machines: PmMachine[], templates: PmTemplateFact[], lastDone: Map<string, string>, date: string): PmLine[] {
  const out: PmLine[] = [];
  for (const m of machines)
    for (const t of templates) {
      if (!templateApplies(t, m)) continue;
      const last = lastDone.get(`${m.id}|${t.id}`);
      if (!last || daysBetween(last, date) >= Math.max(1, t.frequencyDays)) out.push({ machineId: m.id, templateId: t.id, task: `${m.code}: ${t.task}`, stdMinutes: t.stdMinutes });
    }
  return out;
}

/** Minutes between two instants (rounded, ≥ 0). */
export const minutesBetween = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));

/** Efficiency of done lines with a standard and an actual time: Σ std / Σ actual (%). */
export function efficiency(lines: { done: boolean; stdMinutes: number | null; actualMinutes: number | null }[]): { stdMinutes: number; actualMinutes: number; pct: number | null } {
  const d = lines.filter((l) => l.done && l.stdMinutes && l.actualMinutes);
  const std = d.reduce((s, l) => s + (l.stdMinutes ?? 0), 0);
  const act = d.reduce((s, l) => s + (l.actualMinutes ?? 0), 0);
  return { stdMinutes: std, actualMinutes: act, pct: act > 0 ? Math.round((std / act) * 1000) / 10 : null };
}

/** Next breakdown ticket no. BD-<yyyy>-<nnn> from the numbers already used. */
export function nextTicketNo(existing: (string | null)[], year: number): string {
  const re = new RegExp(`^BD-${year}-(\\d+)$`);
  const max = existing.reduce((m, x) => {
    const r = x ? re.exec(x) : null;
    return r ? Math.max(m, Number(r[1])) : m;
  }, 0);
  return `BD-${year}-${String(max + 1).padStart(3, '0')}`;
}

// ---------------------------------------------------------------- machine capacity by section band

export interface SectionSize {
  family: string;
  sizeMm: number | null;
  thicknessMm: number | null;
}

/** "ISA 50x50x6" -> ISA, 50, 6; "FLAT 50X6" -> FLAT, 50, 6; "ISMC 100" -> ISMC, 100. */
export function parseSection(section: string): SectionSize {
  const s = section.trim().toUpperCase().replace(/\s+/g, ' ');
  const fam = /^([A-Z]+)/.exec(s.replace(/^(MS|GI)\s+/, ''));
  const nums = [...s.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  const family = fam ? fam[1] : s;
  return { family, sizeMm: nums.length ? nums[0] : null, thicknessMm: nums.length > 1 ? nums[nums.length - 1] : null };
}

export interface BandFact {
  id: number;
  machineId: number;
  sectionFamily: string;
  sizeFromMm: number | null;
  sizeToMm: number | null;
  thicknessMaxMm: number | null;
  capacityQty: number;
  capacityUnit: string;
  status: string;
}

/** ACTIVE band of a machine covering the section (family + size range + max thickness), or null. */
export function bandFor(bands: BandFact[], machineId: number, section: string): BandFact | null {
  const p = parseSection(section);
  return (
    bands.find(
      (b) =>
        b.machineId === machineId &&
        b.status === 'ACTIVE' &&
        (b.sectionFamily.toUpperCase() === 'ALL' || b.sectionFamily.toUpperCase() === p.family) &&
        (b.sizeFromMm === null || (p.sizeMm !== null && p.sizeMm >= b.sizeFromMm)) &&
        (b.sizeToMm === null || (p.sizeMm !== null && p.sizeMm <= b.sizeToMm)) &&
        (b.thicknessMaxMm === null || p.thicknessMm === null || p.thicknessMm <= b.thicknessMaxMm),
    ) ?? null
  );
}

export const bandLabel = (b: Pick<BandFact, 'sectionFamily' | 'sizeFromMm' | 'sizeToMm' | 'thicknessMaxMm'>) =>
  `${b.sectionFamily}${b.sizeFromMm !== null || b.sizeToMm !== null ? ` ${b.sizeFromMm ?? 0}–${b.sizeToMm ?? '…'} mm` : ''}${b.thicknessMaxMm !== null ? `, t ≤ ${b.thicknessMaxMm}` : ''}`;
