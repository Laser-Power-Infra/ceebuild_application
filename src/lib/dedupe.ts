/**
 * No duplicate data entry (user 05-12-2026). Business numbers (challan, invoice, inspection, DI, UTR, e-way bill, PBG
 * ref) are compared normalised – case, spaces and punctuation ignored – so "CB/165/2026" and "cb-165-2026" are the
 * same. Production entries: the same entry by the same person within REPEAT_WINDOW_MIN minutes is a double tap /
 * re-submit and is refused; a genuine second lot can be entered after the window (or with confirmRepeat). Pure.
 */
export const REPEAT_WINDOW_MIN = 3;

export const normNo = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** SQL expression normalising a text column the same way (for raw checks). */
export const normSql = (col: string) => `upper(regexp_replace(coalesce(${col}, ''), '[^A-Za-z0-9]', '', 'g'))`;

export const dupMessage = (what: string, id: number | string, extra = '') => `${what} is already entered (#${id})${extra ? ` – ${extra}` : ''}. Not entered again.`;

export const repeatMessage = (what: string, id: number | string) =>
  `The same ${what} was just saved (#${id}, less than ${REPEAT_WINDOW_MIN} minutes ago) – not saved twice (double tap / re-submit). A genuine second lot can be entered after ${REPEAT_WINDOW_MIN} minutes.`;

/** Since when an identical production entry counts as a repeat. */
export const repeatSince = (now = Date.now()) => new Date(now - REPEAT_WINDOW_MIN * 60_000);
