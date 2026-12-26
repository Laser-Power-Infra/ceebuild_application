// Pure helpers of the card photo entry (Puja 26-12-2026), kept apart so tests run without the server.

/** Stage words (English / Hindi / Bengali shop words) → operation. Pure. */
export function stageOp(s: string): string | null {
  const t = String(s ?? '').toLowerCase();
  if (/anneal|anil|एनील|अनील/.test(t)) return 'ANNEALING';
  if (/bend|बेंड|मोड़/.test(t)) return 'BENDING';
  if (/weld|वेल्ड/.test(t)) return 'WELDING';
  if (/notch|नॉच/.test(t)) return 'NOTCHING';
  if (/mark|number|stamp|मार्क/.test(t)) return 'NUMBERING';
  if (/drill|ड्रिल/.test(t)) return 'DRILLING';
  if (/punch|hole|हो[लल]|पंच/.test(t)) return 'PUNCHING';
  if (/shear/.test(t)) return 'SHEARING';
  if (/cut|crop|कट/.test(t)) return 'CUT';
  return null;
}

/** "26-12" / "26/12/2026" / "2026-12-26" → yyyy-mm-dd (year from today when missing; never in the future). Pure. */
export function cardDate(s: string | undefined, today: string): string | null {
  const v = String(s ?? '').trim();
  if (!v) return today;
  const iso = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const m = iso ? null : v.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/);
  if (!iso && !m) return null;
  const pad = (x: string) => x.padStart(2, '0');
  let y = iso ? Number(iso[1]) : m![3] ? Number(m![3].length === 2 ? `20${m![3]}` : m![3]) : Number(today.slice(0, 4));
  const mm = pad(iso ? iso[2] : m![2]), dd = pad(iso ? iso[3] : m![1]);
  if (m && !m[3] && `${y}-${mm}-${dd}` > today) y -= 1;
  const out = `${y}-${mm}-${dd}`;
  return Number.isNaN(Date.parse(out)) || out > today ? null : out;
}


/** "1- 1-FCV-1 : 1 NOS" / "13- 4P-23- 2 NOS" / "BLACK CLAMP BELT-1 NOS" → { mark, qty }. Pure. */
export function parseCutReport(text: string): { mark: string; qty: number }[] {
  const out: { mark: string; qty: number }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    // "Mark no -022/905-229 nos cutting done": label in front and words after the count are dropped (Puja 26-12-2026)
    const l = raw.trim().replace(/^\d+\s*[-.)]\s*/, '').replace(/^mark\s*(no\.?|number|nos?)?\s*[:\-–]?\s*/i, '').replace(/(\d+\s*(?:NOS?|PCS|PC)\.?)\s+[A-Za-z ].*$/i, '$1');
    const m = l.match(/^(.+?)\s*[:\-–]?\s*(\d+)\s*(?:NOS?|PCS|PC)\.?\s*$/i);
    if (!m) continue;
    const mark = m[1].replace(/[\s:\-–]+$/, '').trim();
    if (mark && Number(m[2]) > 0) out.push({ mark, qty: Number(m[2]) });
  }
  return out;
}

