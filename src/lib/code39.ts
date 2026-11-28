// Code 39 barcode as SVG bars (no library; readable by any handheld scanner). Pure.
// Each character = 9 elements (5 bars, 4 spaces), 3 of them wide. Start/stop = '*'.

const PATTERNS: Record<string, string> = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', A: 'wnnnnwnnw', B: 'nnwnnwnnw',
  C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn',
  I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww',
  O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn',
  U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn', $: 'nwnwnwnnn', '/': 'nwnwnnnwn',
  '+': 'nwnnnwnwn', '%': 'nnnwnwnwn',
};

/** Bars (x, width) in narrow units for `text`; unsupported characters are dropped. */
export function code39Bars(text: string): { bars: { x: number; w: number }[]; width: number } {
  const chars = ['*', ...String(text).toUpperCase().split('').filter((c) => PATTERNS[c] && c !== '*'), '*'];
  const bars: { x: number; w: number }[] = [];
  let x = 0;
  chars.forEach((c, ci) => {
    PATTERNS[c].split('').forEach((e, i) => {
      const w = e === 'w' ? 3 : 1;
      if (i % 2 === 0) bars.push({ x, w });
      x += w;
    });
    if (ci < chars.length - 1) x += 1; // inter-character gap
  });
  return { bars, width: x };
}
