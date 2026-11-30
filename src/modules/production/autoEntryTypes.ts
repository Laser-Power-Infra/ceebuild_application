// Client-safe types of the auto-mapped daily production entry.
import type { MapCandidate } from '@/lib/planning/autoMap';
import type { Operation } from '@/lib/planning/machines';

export interface AutoEntryOptions {
  machines: { id: number; code: string; name: string; operation: Operation; opLabel: string }[];
  /** Sections of the active plan with their planned cut lengths (pieces still to cut). */
  sections: { sectionKey: string; label: string; lengths: { lengthMm: number; pendingCut: number }[] }[];
}

export interface AutoEntryPreview {
  machineCode: string;
  operation: Operation;
  sectionLabel: string;
  kgPerM: number | null;
  split: (MapCandidate & { pieces: number; wtKg: number | null })[];
  allocated: number;
  excess: number;
  edited: boolean;
  totalKg: number | null;
  /** Orders whose cutting is held (fabrication drawing not confirmed). */
  cuttingHeld: string[];
}
