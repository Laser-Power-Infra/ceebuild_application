// Voltage of a drawing against the order (rule 312, Puja 25-12-2026): the same item has different 33 kV, 11 kV and LT
// drawings. Pure. Nothing named on one side = no clash (never guessed). LT and 11 kV
// share pole items (stay sets, clamps), so LT counts with 11 kV; 33 kV stands alone.
export function kvOf(text: string | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const m of String(text ?? '').matchAll(/\b(\d{1,3})(?:\.0)?\s*k\.?\s*v\b/gi)) out.add(m[1]);
  if (/\bL\.?T\.?\b(?=\s*(line|pole|psc|network))/i.test(String(text ?? ''))) out.add('LT');
  return out;
}
const grp = (x: string) => (x === 'LT' ? '11' : x);
export function kvClash(drawingText: string, orderText: string, drawingNo: string): string | null {
  const d = kvOf(drawingText);
  const o = kvOf(orderText);
  if (!d.size || !o.size || [...d].some((x) => [...o].some((y) => grp(x) === grp(y)))) return null;
  const say = (s: Set<string>) => [...s].map((x) => (x === 'LT' ? 'LT' : `${x} kV`)).join(' / ');
  return `${drawingNo} not linked: drawing is for ${say(d)}, the order is ${say(o)}`;
}
