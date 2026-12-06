// Maintenance page uploads (user 06-12-2026: "upload is not working"): a file chosen in the browser often does not carry
// the exact expected name – a second download is "GI master (1).xlsx", Drive / WhatsApp change spaces, case or "_".
// The upload is matched to the expected name by its letters and digits only. Pure (tests/maintFileName.test.ts).

const key = (s: string) =>
  s
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, '') // extension
    .replace(/\s*\(\d+\)\s*$/, '') // " (1)" of a repeated download
    .replace(/\s+copy$/, '') // "… copy"
    .replace(/[^a-z0-9]/g, '');

/** The expected file name this upload stands for, or null when it matches none (or more than one). */
export function matchMaintFile(uploaded: string, expected: readonly string[]): string | null {
  if (expected.includes(uploaded)) return uploaded;
  if (!/\.xlsx$/i.test(uploaded)) return null;
  const k = key(uploaded);
  if (!k) return null;
  const same = expected.filter((e) => key(e) === k);
  if (same.length === 1) return same[0];
  // e.g. "powerbi_progress_report_06-12.xlsx": one expected name inside the upload name
  const inside = expected.filter((e) => key(e).length >= 6 && k.includes(key(e)));
  return inside.length === 1 ? inside[0] : null;
}
