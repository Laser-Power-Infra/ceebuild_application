/** Plant planning defaults (table plan_settings, single row). Client-safe type. */
export interface PlanSettingsValues {
  stdBarMm: number;
  maxCustomMm: number;
  endAllowanceMm: number;
  kerfMm: number;
  tolPlusMm: number;
  bufferPct: number;
  /** RM receipt re-plan: max extra scrap % over the planned pattern for "Accept – re-planned" (Puja 28-11: 2). */
  replanScrapLimitPct: number;
  minOffcutMm: number;
  customMinBars: number;
  /** Rev 2 §10 rule: custom bar per piece length when it needs >= this many metres (0 = per-mark rule). */
  customMinMetres: number;
  /** Puja 09-12-2026: plus supply allowance counted on when fitting pieces on a new bar (plan_settings.nest_supply_plus_mm, 20; 0 = ordered length exactly). */
  nestPlusMm: number;
  /** Puja 09-12-2026: a store stock / offcut bar is used only when its pieces use at least this % of it (plan_settings.stock_min_yield_pct, 60). */
  stockMinYieldPct: number;
  bomDueDays: number;
  galvAlertDays: number;
  diAlertDays: number;
  paymentTermsDays: number;
  workDaysPerWeek: number;
  /** M15: standard lead time (days); a PO delivery date earlier than today + this is flagged. */
  leadTimeDays: number;
  /** Item 26 (Puja 30-11): the zinc rate in force older than this many days is flagged (15). */
  zincRateMaxAgeDays: number;
  /** Supplier rule (Aanchal 28-11): custom bar lengths only in steps of this many mm; 0 = off. */
  supplierStepMm: number;
  /** Longest bar the supplier delivers (Aanchal: 7000 mm); 0 = off. */
  supplierMaxBarMm: number;
  /** Supplier routing (Puja 30-11): sections this supplier quoted are routed to it (e.g. Aanchal); '' = off. */
  rmRouteSupplier: string;
  /** Local purchase for the rest (e.g. Avirup). */
  rmLocalPurchaser: string;
  /** Comma-separated suppliers never routed to (e.g. Sanjay Steel). */
  rmBlockedSuppliers: string;
  /** Rev 4 §5 purchase split: a section below this many kg per indent is held until its cumulative need crosses it (2000); 0 = off. */
  rmSplitMinKg: number;
  /** Buys the small (below-split) sections from the local market once released (Pandeyji). */
  rmSmallLotPurchaser: string;
  /** False until the plant signs the values off; UI shows "to confirm". */
  confirmed: boolean;
  updatedByName: string | null;
  updatedAt: string | null;
}
