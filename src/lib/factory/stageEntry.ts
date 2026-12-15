/**
 * "Stage entry" (Puja 06-12-2026, Factory menu restructure): one screen replaces the seven stage menu items (Cutting,
 * Holing / punching, Notching, Bending, Welding / assembly, Annealing, Marking / numbering, Rework). The user picks the stage, then enters
 * lot by lot (each released card line / cut-stock lot) with the sample check; first piece inspection per setup is to be
 * arranged and never blocks the entry (10-12-2026). Pure and client-safe.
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

/** Stages in shop order (cutting -> punching / drilling -> notching -> marking -> bending -> welding), then the rest. */
export const ENTRY_STAGES: EntryStage[] = [
  { key: 'cut', en: 'Cutting', hi: 'कटिंग', ops: ['CROPPING', 'SHEARING'] },
  { key: 'hole', en: 'Holing / punching', hi: 'होल / पंचिंग', ops: ['PUNCHING', 'DRILLING'] },
  // Fix 23 (Puja 06-12-2026): Notching is its own stage in the picker (BULL), in shop order after punching / drilling.
  { key: 'notch', en: 'Notching', hi: 'नॉचिंग', ops: ['NOTCHING'] },
  // One name (Fix 23): "Marking / numbering" – the stage picker, menu and cards use the same label; before bending (15-12-2026).
  { key: 'mark', en: 'Marking / numbering', hi: 'मार्किंग / नंबरिंग', ops: ['NUMBERING'] },
  { key: 'bend', en: 'Bending', hi: 'बेंडिंग', ops: ['BENDING'] },
  { key: 'weld', en: 'Welding / assembly', hi: 'वेल्डिंग', ops: ['WELDING'] },
  // R108 (Puja 05-12-2026): annealing is done in-house – same lot entry as the other stages.
  { key: 'anneal', en: 'Annealing', hi: 'एनीलिंग', ops: ['ANNEALING'] },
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

/** Link of the stage that books plan-card operation `op` (PUNCHING -> Holing / punching), else the Stage entry screen. */
export function stageHrefOfOp(op: string | null | undefined): string {
  // `op` is an operation key (PUNCHING) or its label (Punching / Cutting).
  const k = String(op ?? '').trim().toUpperCase();
  const s = ENTRY_STAGES.find((x) => x.ops.includes(k) || x.en.toUpperCase() === k);
  return s ? stageHref(s) : STAGE_ENTRY_HREF;
}

/** Stages entered lot by lot on the Stage entry screen (with plan-card operations). */
export const LOT_STAGES = ENTRY_STAGES.filter((s) => s.ops.length > 0);

/** Note under the stage picker (10-12-2026: the first-piece check no longer blocks an entry). */
export const FIRST_PIECE_NOTE = 'First piece inspection is to be arranged per setup (never blocks the entry)';

/** Route editor (Daily Plan card line › edit route, mark_route_override) and the Maintenance page. */
export const ROUTE_EDITOR_HREF = '/factory/production-plan';
export const MAINTENANCE_HREF = '/admin/maintenance';

/**
 * Why a stage after cutting lists nothing (rule 221, Puja 10-12-2026 "Welding stage data – why not showing?"): no
 * released (or draft) card line has the stage in its route. Points to the route editor; for Welding also to the
 * Maintenance job WELD_ROUTE_1012 (welded marks found by rules). Null for cutting / stages with their own screen.
 */
export function emptyStageHelp(stage: EntryStage): { text: string; links: { label: string; href: string }[] } | null {
  if (!stage.ops.length || stage.key === 'cut') return null;
  const weld = stage.ops.includes('WELDING');
  const links = [{ label: 'Route editor (Production plan & machines › card line › edit route)', href: ROUTE_EDITOR_HREF }];
  if (weld) links.push({ label: 'Admin › Maintenance › WELD_ROUTE_1012', href: MAINTENANCE_HREF });
  return {
    text: `No released mark has ${stage.en.toLowerCase()} in its route – add it in the route editor${weld ? ' or run WELD_ROUTE_1012 (welded marks found from the drawing features, planning register and BOM columns)' : ''}. Lines come here once a card line's route has this stage and its previous stage is entered.`,
    links,
  };
}
