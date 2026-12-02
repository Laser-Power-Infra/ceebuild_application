/**
 * Admin users exempt from the auto logout (Puja 01-12-2026): Puja, Minmoy, Deepak Goel, Devesh Goel (DVG),
 * Rakhi ma'am and other Goel family members – NOT Amit Goel (normal user rules apply to him).
 * The live list is the users.is_admin_exempt flag (seeded by the migration, edited on /admin/users);
 * these rules only guard the toggle and suggest matches.
 */

/** Amit Goel is never exempt (management decision). */
export function isNeverExempt(name: string | null | undefined, email?: string | null): boolean {
  const s = `${name ?? ''} ${email ?? ''}`.toLowerCase();
  return /\bamit\b/.test(s) && /goel/.test(s);
}

const SUGGEST: RegExp[] = [/puja\s*agarwal|puja\.agarwal@/, /minmoy/, /deepak.*goel|deepakji/, /devesh|\bdvg\b/, /rakhi/];

/** True when the name / email matches one of the named admin users (suggestion only). */
export function suggestExempt(name: string | null | undefined, email?: string | null): boolean {
  if (isNeverExempt(name, email)) return false;
  const s = `${name ?? ''} ${email ?? ''}`.toLowerCase();
  return SUGGEST.some((r) => r.test(s));
}
