// Capability profile PDF (Puja 01-12-2026, 7D credentials): Ceebuild only – never "Laser", client
// names only where the credential says "reference allowed", otherwise "EPC / utility, <state>".
// Pure module (pdf-lib).

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { pdfSafe } from '../management/mis';
import type { BrandTemplate } from './social';

export interface CapabilityInput {
  brand: BrandTemplate;
  machines: { name: string; operation: string; units: number; capacity: string | null }[];
  references: { client: string | null; referenceAllowed: boolean; state: string | null; project: string | null; mt: number | null; completedOn: string | null }[];
  capacityMtPerMonth: number | null;
  /** Words that must never appear (growth_settings.social_banned_words). */
  banned: string[];
}

/** Reference line as printed: client only when reference allowed; banned words removed. */
export function referenceLine(r: CapabilityInput['references'][number], banned: string[]): string {
  const clean = (s: string | null) => {
    let x = s ?? '';
    for (const b of banned.filter((w) => w.trim())) x = x.replace(new RegExp(b.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '').trim();
    return x;
  };
  const who = r.referenceAllowed && r.client && !banned.some((b) => b.trim() && r.client!.toLowerCase().includes(b.trim().toLowerCase())) ? r.client : `EPC / utility${r.state ? `, ${r.state}` : ''}`;
  const parts = [who, clean(r.project) || null, r.mt ? `${r.mt.toFixed(1)} MT` : null, r.completedOn ? `completed ${r.completedOn.slice(0, 7)}` : null].filter(Boolean);
  return parts.join(' – ');
}

export async function capabilityPdf(x: CapabilityInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${x.brand.companyName} – capability profile`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28;
  const H = 841.89;
  const M = 48;
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const hex = (h: string) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
    const n = m ? parseInt(m[1], 16) : 0x0f3d7a;
    return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  };
  const line = (t: string, size = 10, f = font) => {
    if (y - size < M) {
      page = pdf.addPage([W, H]);
      y = H - M;
    }
    page.drawText(pdfSafe(t).slice(0, 110), { x: M, y: y - size, size, font: f, color: rgb(0.1, 0.1, 0.12) });
    y -= size + 5;
  };
  page.drawRectangle({ x: 0, y: H - 90, width: W, height: 90, color: hex(x.brand.primaryColor) });
  page.drawText(pdfSafe(x.brand.companyName), { x: M, y: H - 50, size: 20, font: bold, color: rgb(1, 1, 1) });
  page.drawText(pdfSafe(x.brand.tagline ?? 'Fabricated and hot-dip galvanised steel structures'), { x: M, y: H - 72, size: 11, font, color: rgb(1, 1, 1) });
  y = H - 110;
  line('Capability profile', 14, bold);
  y -= 4;
  line('What we make', 11, bold);
  line('Fabricated steel structures for power distribution and transmission: channels, angles, flats, plates, cross-arms, clamps, earthing and danger plates – black, painted or hot-dip galvanised.', 9);
  y -= 4;
  line('Capacity', 11, bold);
  line(x.capacityMtPerMonth ? `About ${Math.round(x.capacityMtPerMonth)} MT per month (fabrication).` : 'Monthly capacity: to be confirmed.', 9);
  y -= 4;
  line('Plant and machines', 11, bold);
  if (!x.machines.length) line('Machine list to be added (machine master).', 9);
  for (const m of x.machines) line(`• ${m.name} (${m.operation.toLowerCase()})${m.units > 1 ? ` × ${m.units}` : ''}${m.capacity ? ` – ${m.capacity}` : ''}`, 9);
  y -= 4;
  line('Completed supplies (references)', 11, bold);
  if (!x.references.length) line('References are added automatically when orders close.', 9);
  for (const r of x.references.slice(0, 30)) line(`• ${referenceLine(r, x.banned)}`, 9);
  y -= 8;
  line([x.brand.phone, x.brand.email, x.brand.website].filter(Boolean).join('  |  ') || 'Contact details: to be added (brand template).', 9, bold);
  return pdf.save();
}
