import type { IconKey } from '@/lib/ui/hub';

/** One icon set, same everywhere (App Preview). Paths are constants, never user data. */
const P: Record<IconKey, string> = {
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  enquiry: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  order: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h6M9 18h3"/>',
  drawing: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/><path d="m13 13 4 4"/>',
  purchase: '<path d="M3 21V9l9-5 9 5v12"/><path d="M7 21v-8h10v8"/><path d="M7 17h10"/>',
  plan: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  qc: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  dispatch: '<path d="M2 6h11v10H2z"/><path d="M13 9h4l4 4v3h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  money: '<circle cx="12" cy="12" r="9"/><path d="M8.5 8h7M8.5 11h7M11 8c3 0 3 6 0 6H8.5l5 4"/>',
  review: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>',
  rules: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  stock: '<rect x="3" y="7" width="18" height="13" rx="1"/><path d="M3 11h18M8 7V4h8v3"/>',
  tc: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 13h7M9 17h5"/>',
  invoice: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  galv: '<path d="M12 3c3 4 6 7 6 11a6 6 0 0 1-12 0c0-4 3-7 6-11z"/>',
  card: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h4"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 4.5a3 3 0 0 1 0 6M18 14c2 .6 3 2.6 3 6"/>',
  ask: '<path d="M4 5h16v11H9l-5 4z"/><path d="M10 9.5a2 2 0 1 1 2.5 1.9V12M12 14.2v.1"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
};

export function Icon({ k, size = 20 }: { k: IconKey; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: P[k] ?? P.order }} />
  );
}

export type SectionShape = 'angle' | 'flat' | 'sq' | 'pipe' | 'round' | 'channel' | 'mesh' | 'bought';
const SEC: Record<SectionShape, string> = {
  angle: '<path d="M5 4v15h15" stroke-width="3.2"/>',
  channel: '<path d="M18 5H6v14h12" stroke-width="3"/>',
  flat: '<rect x="3" y="10" width="18" height="4" rx="1" fill="currentColor" stroke="none"/>',
  sq: '<rect x="8" y="8" width="8" height="8" fill="currentColor" stroke="none"/>',
  pipe: '<circle cx="12" cy="12" r="6" stroke-width="3"/>',
  round: '<circle cx="12" cy="12" r="5" fill="currentColor" stroke="none"/>',
  mesh: '<path d="M4 4h16v16H4zM4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16" stroke-width="1.4"/>',
  bought: '<circle cx="12" cy="12" r="7"/><path d="M12 8v8M8 12h8"/>',
};
/** Section shape from a section name ("Angle 75x75x6", "ISMC 100", "Flat 50x6", "Pipe 20 NB" ...). */
export function shapeOf(section: string | null | undefined): SectionShape {
  const s = (section ?? '').toUpperCase();
  if (/ISA|ANGLE|\bL\s?\d/.test(s)) return 'angle';
  if (/ISMC|CHANNEL|\bC\s?\d/.test(s)) return 'channel';
  if (/PIPE|NB\b|TUBE/.test(s)) return 'pipe';
  if (/\bSQ|SQUARE/.test(s)) return 'sq';
  if (/ROUND|\bRD|ROD/.test(s)) return 'round';
  if (/MESH/.test(s)) return 'mesh';
  if (/BOLT|NUT|HINGE|WASHER/.test(s)) return 'bought';
  return 'flat';
}
export function SectionIcon({ section }: { section: string | null | undefined }) {
  return (
    <svg className="secic" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true" dangerouslySetInnerHTML={{ __html: SEC[shapeOf(section)] }} />
  );
}
