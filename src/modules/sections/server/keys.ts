import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { sectionKeyWithMaster, sectionMasterIndex, type SectionMasterIndex } from '@/lib/bom/parse';
import { rekey } from '@/lib/bom/sectionRekey';

// Section names the same everywhere (Puja 06-12-2026, point 2): one key per section in indent, receipt, BOM and stock,
// FT / FL decided by the section master; a section that cannot be mapped is listed (unmappedSections) for
// "Flags to Puja".

/** Section master as key -> section_type (old spellings in the master also answer under their current key). */
export async function loadSectionMasterIndex(): Promise<SectionMasterIndex> {
  const rows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, sectionType: true } }).catch(() => []);
  return sectionMasterIndex(rows);
}

/** Key of a typed section text with the master deciding FT / FL. */
export async function keyWithMaster(text: string | null | undefined): Promise<string | null> {
  return sectionKeyWithMaster(text, await loadSectionMasterIndex());
}

export interface UnmappedSection {
  /** The section as written (else the stored key). */
  text: string;
  /** Stored key (null = the text gives no key). */
  key: string | null;
  /** Where it occurs: BOM / Indent / RM receipt / Store stock. */
  where: string;
  count: number;
}

/** Tables read for the list: [label, table, text column, key column]. */
const SOURCES: [string, string, string, string][] = [
  ['BOM', 'bom_pieces', 'section', 'section_key'],
  ['Indent', 'rm_indent_lines', 'section_label', 'section_key'],
  ['RM receipt', 'rm_receipt_lots', 'section_label', 'section_key'],
  ['Store stock', 'rm_store_stock', 'section', 'section_key'],
];

/**
 * "Section not mapped" (Puja 06-12-2026, point 2): texts of BOM lines, indent lines, receipt lots and store stock whose
 * key – as stored, re-keyed, or from the text with the master – is not in the section master. One row per text +
 * place, with the number of rows. Bought-outs are in the master too (type BOUGHT_OUT), so they do not show here.
 */
export async function unmappedSections(): Promise<UnmappedSection[]> {
  const idx = await loadSectionMasterIndex();
  if (!idx.size) return [];
  const out: UnmappedSection[] = [];
  for (const [where, table, textCol, keyCol] of SOURCES) {
    const rows = await prisma
      .$queryRaw<{ text: string | null; key: string | null; n: number }[]>(
        Prisma.sql`SELECT nullif(trim(${Prisma.raw(textCol)}), '') AS text, ${Prisma.raw(keyCol)} AS key, count(*)::int AS n FROM ${Prisma.raw(table)} GROUP BY 1, 2`,
      )
      .catch(() => []);
    for (const r of rows) {
      if (!r.text && !r.key) continue;
      const tries = [r.key, r.key ? rekey(r.key, idx) : null, sectionKeyWithMaster(r.text, idx)];
      if (tries.some((k) => k && idx.has(k))) continue;
      const text = r.text ?? r.key!;
      // A family / category without a size (generic Tally item "FLAT") is not a section to map.
      if (!/\d/.test(text)) continue;
      out.push({ text, key: r.key, where, count: r.n });
    }
  }
  return out.sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
}
