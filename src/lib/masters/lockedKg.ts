// Locked standard kg/m of a section (Puja 11-12-2026: "GI pipe 20 NB" PIPE20NB 1.56 -> 1.58, IS 1239 Pt 1 medium).
// A locked kg/m (IS / formula standard) is never typed over – not in the table, "Add section" or the import. Only an
// Admin (Admin or Management login) changes it, through "Change locked standard" on Admin › Sections, giving the
// reason and the standard reference; the change is a dated master version from today (the old value stays for
// history / costing "as on" an earlier date), it is in edit_logs and the row stays locked at the new value.
// Lines of the current BOM of each order that carried the old standard are re-weighed when the BOM is a draft; a
// validated (✓ Correct) BOM is never changed silently – its lines are listed.
// Pure (no DB) – tests/lockedSectionKg.test.ts.

import { isAdminRole } from '@/lib/auth/session';
import { IS1239_PT1_KGM, pieceWeights, pipeClassOf } from '@/lib/bom/itemStdWeight';

/** Two kg/m values are the same standard when within this (the master keeps 3 decimals). */
export const KGM_SAME_TOL = 0.0005;

export type KgEditPath = 'TYPED' | 'CHANGE_STANDARD';

export interface LockedKgInput {
  /** Typed = table cell / Add section / import; CHANGE_STANDARD = the Admin's "Change locked standard". */
  path: KgEditPath;
  label: string;
  locked: boolean;
  currentKgPerM: number;
  newKgPerM: number;
  role: string | null | undefined;
  reason?: string | null;
  standardRef?: string | null;
}

export type LockedKgDecision = { ok: true; changed: boolean; reason: string; standardRef: string } | { ok: false; error: string };

const clean = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim();
const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * May this kg/m be saved? Typed: an unlocked kg/m (or the same value) is fine, a locked one is refused (an Admin is
 * pointed to "Change locked standard"). Change locked standard: Admin only, the row must be locked, the value must
 * change, a reason and the standard reference are required.
 */
export function lockedKgDecision(i: LockedKgInput): LockedKgDecision {
  if (!Number.isFinite(i.newKgPerM) || i.newKgPerM <= 0) return { ok: false, error: 'kg/m must be a positive number.' };
  const changed = Math.abs(i.currentKgPerM - i.newKgPerM) > 1e-9;
  const reason = clean(i.reason).slice(0, 300);
  const standardRef = clean(i.standardRef).slice(0, 200);
  const admin = isAdminRole(i.role);
  const lockedText = `${i.label}: the standard kg/m ${fmt(i.currentKgPerM)} is locked (IS / formula standard)`;
  if (i.path === 'TYPED') {
    if (!i.locked || !changed) return { ok: true, changed, reason, standardRef };
    return {
      ok: false,
      error: admin
        ? `${lockedText} and cannot be typed over – use "Change locked standard" on the row (reason + standard reference).`
        : `${lockedText} and cannot be typed over – only an Admin can change a locked standard.`,
    };
  }
  if (!admin) return { ok: false, error: `${lockedText} – only an Admin can change a locked standard.` };
  if (!i.locked) return { ok: false, error: `${i.label}: the kg/m is not locked – edit it in the table.` };
  if (!changed) return { ok: false, error: `${i.label}: the standard kg/m is already ${fmt(i.newKgPerM)}.` };
  if (reason.length < 5) return { ok: false, error: 'Give the reason for changing the locked standard kg/m (e.g. "Puja confirmed 1.58 on 11-12-2026").' };
  if (standardRef.length < 3) return { ok: false, error: 'Give the standard reference (e.g. "IS 1239 Pt 1 medium 20 NB").' };
  return { ok: true, changed, reason, standardRef };
}

/** What the change does to one BOM line of the section. */
export type ReweighAction =
  /** Draft BOM, line had the old standard: kg/m, kg / pc and total kg set from the new standard. */
  | 'REWEIGH'
  /** Validated (✓ Correct) BOM, line had the old standard: NOT changed, listed (reopen the BOM to re-weigh). */
  | 'VALIDATED'
  /** Line already at the new standard. */
  | 'ALREADY'
  /** Line has another kg/m (e.g. another pipe class under the same key, or typed): NOT changed, listed. */
  | 'OTHER_KG'
  /** Pipe line whose written class has another IS 1239 weight: NOT changed, listed. */
  | 'CLASS_DIFFERS'
  /** No kg/m and no unit weight on the line: NOT changed, listed. */
  | 'NO_WEIGHT';

export interface ReweighLineInput {
  /** BOM status of the line's upload: DRAFT | CORRECT. */
  bomStatus: string;
  kgPerM: number | null;
  unitWtKg: number | null;
  lengthMm: number | null;
  totalQty: number | null;
  /** Section / description texts of the line (pipe class "(B)" / medium …). */
  texts: (string | null | undefined)[];
}

export interface ReweighResult {
  action: ReweighAction;
  /** kg/m the line carries now (kg/m, else unit weight / length). */
  givenKgPerM: number | null;
  /** New weights (REWEIGH / VALIDATED – what it would become). */
  kgPerM: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
  note: string;
}

/**
 * One BOM line when a section's standard kg/m changes old -> new (pure; the same weights as ORDER29_DRAWINGS_0912:
 * unit = kg/m × length / 1000, total = unit × total qty). Only a line that carried the old standard follows it.
 */
export function reweighLine(line: ReweighLineInput, sectionKey: string, oldKgPerM: number, newKgPerM: number): ReweighResult {
  const given = line.kgPerM ?? (line.unitWtKg !== null && line.lengthMm ? (line.unitWtKg * 1000) / line.lengthMm : null);
  const none = { kgPerM: null, unitWtKg: null, totalWtKg: null };
  if (given === null) return { action: 'NO_WEIGHT', givenKgPerM: null, ...none, note: 'no kg/m on the line – set it on the BOM tab' };
  if (Math.abs(given - newKgPerM) <= KGM_SAME_TOL) return { action: 'ALREADY', givenKgPerM: given, ...none, note: 'already at the new standard' };
  if (Math.abs(given - oldKgPerM) > KGM_SAME_TOL) return { action: 'OTHER_KG', givenKgPerM: given, ...none, note: `kg/m ${fmt(given)} is not the old standard ${fmt(oldKgPerM)} – kept (check the line / class)` };
  const nb = Number(String(sectionKey).toUpperCase().match(/^PIPE(\d+)NB$/)?.[1]);
  if (nb) {
    const cls = pipeClassOf(...line.texts);
    const isKg = cls ? (IS1239_PT1_KGM[nb]?.[cls] ?? null) : null;
    if (cls && isKg !== null && Math.abs(isKg - newKgPerM) > KGM_SAME_TOL) {
      return { action: 'CLASS_DIFFERS', givenKgPerM: given, ...none, note: `line says ${cls.toLowerCase()} (IS 1239 ${fmt(isKg)} kg/m) – kept, confirm the class` };
    }
  }
  const w = pieceWeights(newKgPerM, line.lengthMm, line.totalQty);
  const validated = String(line.bomStatus).toUpperCase() === 'CORRECT';
  return {
    action: validated ? 'VALIDATED' : 'REWEIGH',
    givenKgPerM: given,
    kgPerM: newKgPerM,
    unitWtKg: w.unitWtKg,
    totalWtKg: w.totalWtKg,
    note: validated ? `BOM validated – not changed; reopen it and set kg/m ${fmt(newKgPerM)}` : `${fmt(oldKgPerM)} → ${fmt(newKgPerM)} kg/m`,
  };
}
