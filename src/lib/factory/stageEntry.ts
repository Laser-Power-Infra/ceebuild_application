/**
 * "Stage entry" (Puja 06-12-2026, Factory menu restructure): one screen replaces the seven stage menu items (Cutting,
 * Holing / punching, Notching, Bending, Welding / assembly, Annealing, Marking / numbering, Rework). The user picks the stage, then enters
 * lot by lot (each released card line / cut-stock lot) with the sample check; the first piece of a mark per setup must
 * pass the stage inspection (QA phase 2, enforced in saveEntry). Pure and client-safe.
 */

export interface EntryStage {
  key: string;
  en: string;
  hi: string;
  /** Plan-card operations booked at this stage (empty = the stage has its own screen, `href`). */
  ops: string[];
  /** Stage with its own screen (Rework, job work). */
  href?: string;
  /** A list on the Stage entry screen without plan-card operations: 'galvReady' = pieces ready for galvanising OUT (4.1). */
  view?: 'galvReady';
}

/** Stages in shop order (cutting -> punching / drilling -> notching -> bending -> welding -> marking), then the rest. */
export const ENTRY_STAGES: EntryStage[] = [
  { key: 'cut', en: 'Cutting', hi: 'कटिंग', ops: ['CROPPING', 'SHEARING'] },
  { key: 'hole', en: 'Holing / punching', hi: 'होल / पंचिंग', ops: ['PUNCHING', 'DRILLING'] },
  // Fix 23 (Puja 06-12-2026): Notching is its own stage in the picker (BULL), in shop order after punching / drilling.
  { key: 'notch', en: 'Notching', hi: 'नॉचिंग', ops: ['NOTCHING'] },
  { key: 'bend', en: 'Bending', hi: 'बेंडिंग', ops: ['BENDING'] },
  { key: 'weld', en: 'Welding / assembly', hi: 'वेल्डिंग', ops: ['WELDING'] },
  // R108 (Puja 05-12-2026): annealing is done in-house – same lot entry as the other stages.
  { key: 'anneal', en: 'Annealing', hi: 'एनीलिंग', ops: ['ANNEALING'] },
  // One name (Fix 23): "Marking / numbering" – the stage picker, menu and cards use the same label.
  { key: 'mark', en: 'Marking / numbering', hi: 'मार्किंग / नंबरिंग', ops: ['NUMBERING'] },
  // Backlog 3.4 (Puja 08-12-2026): after the last in-house stage the order · mark line items wait for galvanising OUT –
  // hold point 4.1 shown inline ("Waiting 4.1" until released); the OUT challan is made on Galvanising job work.
  { key: 'galvout', en: 'Ready for galvanising (4.1)', hi: 'गैल्वनाइजिंग के लिए तैयार (4.1)', ops: [], view: 'galvReady' },
  { key: 'rework', en: 'Rework', hi: 'रीवर्क', ops: [], href: '/factory/rework' },
  { key: 'fabjw', en: 'Fabrication job work', hi: 'फैब्रिकेशन जॉब वर्क', ops: [], href: '/production/outside' },
  { key: 'galv', en: 'Galvanising job work', hi: 'गैल्वनाइजिंग जॉब वर्क', ops: [], href: '/factory/galvanising' },
];

/** The Stage entry screen (menu item; the old stage URLs `/receive?home=production&stage=<key>` open it). */
export const STAGE_ENTRY_HREF = '/receive?home=production';

/** Link of a stage in the picker: own screen, else the Stage entry screen with the stage picked. */
export const stageHref = (s: EntryStage) => s.href ?? `${STAGE_ENTRY_HREF}&stage=${s.key}`;

/** The picked stage (unknown / missing key = Cutting, the first stage). */
export function pickStage(key: string | null | undefined): EntryStage {
  return ENTRY_STAGES.find((s) => s.key === key && !s.href) ?? ENTRY_STAGES[0];
}

/** Stages entered lot by lot on the Stage entry screen (with plan-card operations). */
export const LOT_STAGES = ENTRY_STAGES.filter((s) => s.ops.length > 0);
