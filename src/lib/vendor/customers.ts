// Customer master (Puja 01-12-2026, checklist item 21 / message 6 item 8): customers are party_master rows
// of type "Customer" (one party master for customers, vendors, job workers), with contacts. Dockets and
// orders are linked by party: the party key of the name, or of any alias (old spelling). Pure helpers.

import { isLaserClient, LASER_CLIENT } from '@/lib/orders/clientRef';
import { partyKey } from '@/lib/legacy/masters';

export interface PartyKeys {
  id: number;
  name: string;
  aliases: string[];
}

/** Index party key -> party id over names and aliases (first party wins on a clash). */
export function partyIndex(parties: PartyKeys[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of parties) {
    for (const n of [p.name, ...p.aliases]) {
      const k = partyKey(n);
      if (k && !m.has(k)) m.set(k, p.id);
    }
  }
  return m;
}

/** Party of a docket / order client name; every Laser Power & Infra spelling goes to the master name. */
export function matchParty(name: string | null | undefined, index: Map<string, number>): number | null {
  const n = String(name ?? '').trim();
  if (!n) return null;
  const k = partyKey(isLaserClient(n) ? LASER_CLIENT : n);
  return k ? (index.get(k) ?? null) : null;
}

/** GSTIN check (15 characters: state code, PAN, entity, Z, check). Returns the cleaned GSTIN or an error. */
export function cleanGstin(v: unknown): { gst: string | null; error?: string } {
  const g = String(v ?? '').toUpperCase().replace(/\s/g, '');
  if (!g) return { gst: null };
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g)) return { gst: null, error: 'GSTIN must be 15 characters (e.g. 19ARJPS0782R1ZQ).' };
  return { gst: g };
}

export function cleanPan(v: unknown): { pan: string | null; error?: string } {
  const p = String(v ?? '').toUpperCase().replace(/\s/g, '');
  if (!p) return { pan: null };
  if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(p)) return { pan: null, error: 'PAN must be 10 characters (e.g. ARJPS0782R).' };
  return { pan: p };
}

/** Indian mobile / phone: digits, +, spaces and dashes; 10 digits after the country code. */
export function cleanPhone(v: unknown): { phone: string | null; error?: string } {
  const s = String(v ?? '').trim();
  if (!s) return { phone: null };
  const digits = s.replace(/[^\d]/g, '');
  if (digits.length < 10 || digits.length > 13) return { phone: null, error: `"${s}" is not a phone number.` };
  return { phone: digits.length === 12 && digits.startsWith('91') ? `+91 ${digits.slice(2)}` : s.replace(/\s+/g, ' ') };
}
