// Re-booking scrap for stage entries saved before the auto-scrap went live (Maintenance job SCRAP_REBOOK_0912, Puja
// 09-12-2026). Pure helpers, tests in tests/scrapRebook.test.ts. The scrap figures themselves come from the live entry path
// (stageScrapCalc / cuttingSplitForCard) – nothing here calculates kg.
//
// - What the older entry recorded: the inline "+ Entry" (before the auto-scrap) wrote "bars used N" and
//   "rejected N pcs – reason" for the whole save into the entry remark; nothing else is read, nothing guessed.
// - Which entries were one save: a confirmed split (split_group), else entries of the same card + operation + machine +
//   person + date carrying the same "bars used / rejected" text, saved within SAVE_WINDOW_MS of each other. Entries without
//   that text are a save of their own (the bars are then estimated per entry from the card, as the live stage form does).
// - Never two scrap rows for one entry: an entry is skipped when any scrap row already covers it (its own row, a row naming
//   "entry #N", or – for cutting – the card's "Book scrap from older cuts" row).

/** Entries of one inline save are written one after another; this gap separates two saves (identification only). */
export const SAVE_WINDOW_MS = 120_000;

export interface SaveExtras {
  barsUsed: number | null;
  rejectedPcs: number;
  rejectReason: string | null;
  /** The recorded text that ties the entries of one save together ('' = nothing recorded). */
  token: string;
}

/** "bars used N" / "rejected N pcs – reason" written into the entry remark by the older inline save. */
export function parseSaveExtras(remark: string | null | undefined): SaveExtras {
  const s = String(remark ?? '');
  const b = /\bbars used (\d+(?:\.\d+)?)/i.exec(s);
  const r = /\brejected (\d+) pcs – (.+?)(?= · | – (?:OK|NOT OK)$|$)/i.exec(s);
  const barsUsed = b && Number(b[1]) > 0 ? Number(b[1]) : null;
  const rejectedPcs = r ? Number(r[1]) : 0;
  const rejectReason = r ? r[2].trim() || null : null;
  const token = barsUsed !== null || rejectedPcs > 0 ? `bars ${barsUsed ?? '–'} | rejected ${rejectedPcs} ${rejectReason ?? ''}`.trim() : '';
  return { barsUsed, rejectedPcs, rejectReason, token };
}

export interface OldEntry {
  id: number;
  cardId: number;
  operation: string;
  machineId: number;
  enteredById: number | null;
  /** Production date YYYY-MM-DD. */
  date: string;
  enteredAtMs: number;
  splitGroup: string | null;
  remark: string | null;
}

export interface OldSave {
  key: string;
  /** Group id written on the scrap rows (entry_group) when the save has several entries; null = entry alone. */
  group: string | null;
  ids: number[];
  extras: SaveExtras;
}

/** Entries → saves (see the file note). Saves in order of their first entry id; ids within a save in id order. */
export function groupOldSaves(entries: OldEntry[], windowMs = SAVE_WINDOW_MS): OldSave[] {
  const out: OldSave[] = [];
  const split = new Map<string, OldEntry[]>();
  const tagged = new Map<string, OldEntry[]>();
  for (const e of entries) {
    if (e.splitGroup) {
      split.set(e.splitGroup, [...(split.get(e.splitGroup) ?? []), e]);
      continue;
    }
    const x = parseSaveExtras(e.remark);
    if (!x.token) {
      out.push({ key: `E:${e.id}`, group: null, ids: [e.id], extras: x });
      continue;
    }
    const k = [e.cardId, e.operation.toUpperCase(), e.machineId, e.enteredById ?? '-', e.date, x.token].join('|');
    tagged.set(k, [...(tagged.get(k) ?? []), e]);
  }
  for (const [g, es] of split) {
    const ids = es.map((e) => e.id).sort((a, b) => a - b);
    out.push({ key: `S:${g}`, group: ids.length > 1 ? g : null, ids, extras: parseSaveExtras(es[0].remark) });
  }
  for (const es of tagged.values()) {
    const sorted = [...es].sort((a, b) => a.enteredAtMs - b.enteredAtMs || a.id - b.id);
    let cur: OldEntry[] = [];
    const flush = () => {
      if (!cur.length) return;
      const ids = cur.map((e) => e.id).sort((a, b) => a - b);
      out.push({ key: `T:${ids[0]}`, group: ids.length > 1 ? `RB${ids[0]}` : null, ids, extras: parseSaveExtras(cur[0].remark) });
      cur = [];
    };
    for (const e of sorted) {
      if (cur.length && e.enteredAtMs - cur[cur.length - 1].enteredAtMs > windowMs) flush();
      cur.push(e);
    }
    flush();
  }
  return out.sort((a, b) => a.ids[0] - b.ids[0]);
}

export interface ExistingScrap {
  id: number;
  source: string;
  productionEntryId: number | null;
  cardId: number | null;
  ref: string | null;
  remarks: string | null;
  kg: number;
}

export interface ScrapCover {
  byEntry: Map<number, ExistingScrap>;
  cutAutoByCard: Map<number, ExistingScrap>;
}

/** Entry nos. a scrap row names in its ref / remarks ("Card X · entry #12", a manual "entry #12"). */
export function entryNosNamed(text: string | null | undefined): number[] {
  return [...String(text ?? '').matchAll(/\bentry\s*#\s*(\d+)\b/gi)].map((m) => Number(m[1]));
}

/** Index of the scrap rows already on file (not deleted) by entry and – for "Book scrap from older cuts" – by card. */
export function scrapCover(rows: ExistingScrap[]): ScrapCover {
  const byEntry = new Map<number, ExistingScrap>();
  const cutAutoByCard = new Map<number, ExistingScrap>();
  for (const r of rows) {
    const ids = new Set<number>([...(r.productionEntryId ? [r.productionEntryId] : []), ...entryNosNamed(r.ref), ...entryNosNamed(r.remarks)]);
    for (const id of ids) if (!byEntry.has(id)) byEntry.set(id, r);
    if (r.source === 'CUT_AUTO' && r.cardId && !cutAutoByCard.has(r.cardId)) cutAutoByCard.set(r.cardId, r);
  }
  return { byEntry, cutAutoByCard };
}

const SOURCE_TEXT: Record<string, string> = { STAGE_AUTO: 'auto scrap of the entry', MANUAL: 'manual scrap entry', ADMIN_CORRECTION: 'Admin scrap correction', CUT_AUTO: '"Book scrap from older cuts"' };

/** Why an entry must not get a scrap row (already covered), or null. */
export function coveredBy(e: { id: number; cardId: number; cutting: boolean }, cover: ScrapCover): string | null {
  const own = cover.byEntry.get(e.id);
  if (own) return `already has scrap row #${own.id} (${SOURCE_TEXT[own.source] ?? own.source}, ${own.kg} kg)${own.productionEntryId === e.id ? '' : ' naming this entry'}`;
  const card = e.cutting ? cover.cutAutoByCard.get(e.cardId) : undefined;
  if (card) return `card's ${SOURCE_TEXT.CUT_AUTO} row #${card.id} (${card.kg} kg) already covers its cut pieces`;
  return null;
}
