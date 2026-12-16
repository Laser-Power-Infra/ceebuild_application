// Satya's production-role app (spec 7A, Puja 01-12-2026): interim settings kept as key / value rows
// (`satya_settings`, defaults seeded by migration 20261203010000). Pure: defaults, parsing, validation.

export type SatyaSettingKey =
  | 'READY_DEFINITION'
  | 'INSPECTION_VEHICLE_MT'
  | 'INSPECTION_NOTICE_TO'
  | 'INSPECTION_NOTICE_MOBILE'
  | 'PUJA_NOTICE_MOBILE'
  | 'STOCK_CHECK_MOBILE'
  | 'FACTORY_APPROVAL_MOBILE'
  | 'INSPECTION_HOLD_ON_TBA'
  | 'LCC_NOTICE_PUJA_ONLY'
  | 'LCC_CLIENT_MATCH'
  | 'INSPECTION_NOTICE_AUTO_SEND'
  | 'STOCK_VALUATION'
  | 'PROCESSING_RS_PER_KG'
  | 'MACHINE_BEHIND_PCT'
  | 'CAPACITY_AMBER_PCT'
  | 'CAPACITY_RED_PCT'
  | 'STOCK_CUT_ALLOWANCE_MM'
  | 'STOCK_MATCH_SAME_GRADE'
  | 'CUT_UNASSIGNED_FLAG_DAYS';

type Kind = 'number' | 'bool' | 'text' | { choices: string[] };

/** Defaults = the migration seed (used only when a row is missing). */
export const SATYA_SETTING_DEFS: Record<SatyaSettingKey, { value: string; kind: Kind; money?: boolean }> = {
  READY_DEFINITION: { value: 'GALV_POST_CHECKED', kind: { choices: ['GALV_POST_CHECKED', 'GALVANISED'] } },
  INSPECTION_VEHICLE_MT: { value: '20', kind: 'number' },
  INSPECTION_NOTICE_TO: { value: 'Arpan', kind: 'text' },
  INSPECTION_NOTICE_MOBILE: { value: '', kind: 'text' },
  PUJA_NOTICE_MOBILE: { value: '', kind: 'text' },
  STOCK_CHECK_MOBILE: { value: '', kind: 'text' },
  FACTORY_APPROVAL_MOBILE: { value: '', kind: 'text' },
  INSPECTION_HOLD_ON_TBA: { value: 'true', kind: 'bool' },
  LCC_NOTICE_PUJA_ONLY: { value: 'true', kind: 'bool' },
  LCC_CLIENT_MATCH: { value: 'LCC', kind: 'text' },
  INSPECTION_NOTICE_AUTO_SEND: { value: 'false', kind: 'bool' },
  STOCK_VALUATION: { value: 'RM_RATE', kind: { choices: ['RM_RATE', 'RM_PLUS_PROCESSING'] }, money: true },
  PROCESSING_RS_PER_KG: { value: '0', kind: 'number', money: true },
  MACHINE_BEHIND_PCT: { value: '70', kind: 'number' },
  CAPACITY_AMBER_PCT: { value: '85', kind: 'number' },
  CAPACITY_RED_PCT: { value: '100', kind: 'number' },
  STOCK_CUT_ALLOWANCE_MM: { value: '3', kind: 'number' },
  STOCK_MATCH_SAME_GRADE: { value: 'true', kind: 'bool' },
  // Stock mail 01-12-2026 19:45: "Cut – not assigned" pieces older than this are flagged to Puja (reuse or scrap).
  CUT_UNASSIGNED_FLAG_DAYS: { value: '30', kind: 'number' },
};

export const isSatyaSettingKey = (k: unknown): k is SatyaSettingKey => typeof k === 'string' && k in SATYA_SETTING_DEFS;

export interface SatyaSettings {
  readyDefinition: 'GALV_POST_CHECKED' | 'GALVANISED';
  vehicleMt: number;
  noticeTo: string;
  noticeMobile: string;
  pujaMobile: string;
  /** Rule 255: who gets the check message of stock assigned by the rule (empty = Puja). */
  stockCheckMobile: string;
  /** Rule 258: who gets the message of approvals waiting for the factory (Satya; empty = none). */
  factoryApprovalMobile: string;
  holdOnTba: boolean;
  lccPujaOnly: boolean;
  lccMatch: string;
  autoSend: boolean;
  valuation: 'RM_RATE' | 'RM_PLUS_PROCESSING';
  processingRsPerKg: number;
  machineBehindPct: number;
  capacityAmberPct: number;
  capacityRedPct: number;
  cutAllowanceMm: number;
  sameGrade: boolean;
  /** Days after which a "Cut – not assigned" piece is flagged for a reuse / scrap decision. */
  cutUnassignedFlagDays: number;
}

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : d;
};
const bool = (v: string | undefined, d: boolean) => (v === undefined ? d : v.trim().toLowerCase() === 'true');

/** Typed settings from the stored rows (missing / bad values fall back to the seeded defaults). */
export function parseSatyaSettings(rows: Partial<Record<string, string>>): SatyaSettings {
  const v = (k: SatyaSettingKey) => rows[k] ?? SATYA_SETTING_DEFS[k].value;
  return {
    readyDefinition: v('READY_DEFINITION') === 'GALVANISED' ? 'GALVANISED' : 'GALV_POST_CHECKED',
    vehicleMt: Math.max(0.1, num(v('INSPECTION_VEHICLE_MT'), 20)),
    noticeTo: v('INSPECTION_NOTICE_TO') || 'Arpan',
    noticeMobile: v('INSPECTION_NOTICE_MOBILE'),
    pujaMobile: v('PUJA_NOTICE_MOBILE'),
    stockCheckMobile: v('STOCK_CHECK_MOBILE'),
    factoryApprovalMobile: v('FACTORY_APPROVAL_MOBILE'),
    holdOnTba: bool(v('INSPECTION_HOLD_ON_TBA'), true),
    lccPujaOnly: bool(v('LCC_NOTICE_PUJA_ONLY'), true),
    lccMatch: v('LCC_CLIENT_MATCH'),
    autoSend: bool(v('INSPECTION_NOTICE_AUTO_SEND'), false),
    valuation: v('STOCK_VALUATION') === 'RM_PLUS_PROCESSING' ? 'RM_PLUS_PROCESSING' : 'RM_RATE',
    processingRsPerKg: Math.max(0, num(v('PROCESSING_RS_PER_KG'), 0)),
    machineBehindPct: num(v('MACHINE_BEHIND_PCT'), 70),
    capacityAmberPct: num(v('CAPACITY_AMBER_PCT'), 85),
    capacityRedPct: num(v('CAPACITY_RED_PCT'), 100),
    cutAllowanceMm: Math.max(0, num(v('STOCK_CUT_ALLOWANCE_MM'), 3)),
    sameGrade: bool(v('STOCK_MATCH_SAME_GRADE'), true),
    cutUnassignedFlagDays: Math.max(1, num(v('CUT_UNASSIGNED_FLAG_DAYS'), 30)),
  };
}

/** Normalised value for a key, or throws with a user message. */
export function validateSetting(key: SatyaSettingKey, raw: unknown): string {
  const kind = SATYA_SETTING_DEFS[key].kind;
  const s = String(raw ?? '').trim();
  if (kind === 'number') {
    const n = Number(s);
    if (s === '' || !Number.isFinite(n) || n < 0 || n > 100000) throw new Error(`${key}: enter a number between 0 and 100000.`);
    return String(n);
  }
  if (kind === 'bool') {
    if (!['true', 'false'].includes(s.toLowerCase())) throw new Error(`${key}: true or false.`);
    return s.toLowerCase();
  }
  if (kind === 'text') return s.slice(0, 200);
  if (!kind.choices.includes(s)) throw new Error(`${key}: one of ${kind.choices.join(', ')}.`);
  return s;
}
