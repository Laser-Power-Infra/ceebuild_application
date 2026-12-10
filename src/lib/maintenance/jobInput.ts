/**
 * Optional input typed in a maintenance job's box (Admin › Maintenance, jobs with `input` in JOBS). One box, two
 * formats: text starting with "{" is a JSON object; anything else is "key=value; key=value" (also ":" / "," / new
 * line). key=value values become numbers / true / false when they read so, "a.b=1" nests. Checked before the run
 * starts; the raw text and the parsed object are saved with the run. Tests: tests/jobInput.test.ts.
 */
export type JobInput = Record<string, unknown>;

export function parseJobInput(text: string | null | undefined): { value: JobInput | null; error: string | null } {
  const t = String(text ?? '').trim();
  if (!t) return { value: null, error: null };
  if (t.startsWith('{')) {
    try {
      const v = JSON.parse(t) as unknown;
      if (!v || typeof v !== 'object' || Array.isArray(v)) return { value: null, error: 'JSON input must be an object { "name": value, … }' };
      return { value: v as JobInput, error: null };
    } catch (e) {
      return { value: null, error: `Input is not valid JSON: ${(e as Error).message}` };
    }
  }
  const out: JobInput = {};
  const bad: string[] = [];
  for (const part of t.split(/[;,\n]+/)) {
    const p = part.trim();
    if (!p) continue;
    const m = /^([^=:]+?)\s*[=:]\s*(.*)$/.exec(p);
    if (!m || !m[1].trim()) {
      bad.push(`"${p}"`);
      continue;
    }
    const raw = m[2].trim();
    const val: unknown = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : /^(true|yes)$/i.test(raw) ? true : /^(false|no)$/i.test(raw) ? false : raw;
    const path = m[1].trim().split('.');
    let node = out;
    for (const k of path.slice(0, -1)) {
      if (!node[k] || typeof node[k] !== 'object') node[k] = {};
      node = node[k] as JobInput;
    }
    node[path[path.length - 1]] = val;
  }
  if (bad.length) return { value: null, error: `Input: ${bad.join(', ')} – write key=value; key=value (or a JSON object)` };
  return { value: out, error: null };
}
