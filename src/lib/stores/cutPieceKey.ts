// Cut-piece stock keys without a section family (Puja 20-12-2026, KESCo N926Y-00023: free "50X6" cut pieces never
// matched the BOM's FLAT50X6). The cut-piece register (AD Report / legacy loads) stores the bare size: "50X6" = flat,
// "100X50X6" = channel ISMC100X50, "50X50X6" = angle ISA50X50X6. For matching only – the stored row is not changed.
// The family is taken only when that key exists in the section master; anything else stays as stored.
export function canonicalStockKey(key: string, masterKeys: Set<string>): string {
  const k = String(key ?? '').toUpperCase().replace(/\s+/g, '');
  if (masterKeys.has(k) && !/^\d/.test(k)) return k;
  let m = /^(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/.exec(k);
  if (m) {
    const flat = `FLAT${m[1]}X${m[2]}`;
    return masterKeys.has(flat) ? flat : k;
  }
  m = /^(\d+)X(\d+)X(\d+(?:\.\d+)?)$/.exec(k);
  if (m) {
    const angle = `ISA${m[1]}X${m[2]}X${m[3]}`;
    const channel = `ISMC${m[1]}X${m[2]}`;
    if (m[1] === m[2] && masterKeys.has(angle)) return angle;
    if (m[1] !== m[2] && masterKeys.has(channel)) return channel;
  }
  return k;
}
