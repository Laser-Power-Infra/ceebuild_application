import 'server-only';
import * as XLSX from 'xlsx';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { sectionKey } from '@/lib/bom/parse';
import { FOUND_STAGES, FOUND_TEMPLATE_HEAD, foundRowProblems, parseFoundSheet, type FoundRow } from '@/lib/stores/foundStock';
import { addFoundStock } from '@/modules/satya/server/physicalStock';
import { prisma } from '@/lib/prisma';
import { listRange, writeWithDropdowns } from '@/lib/excel/dropdowns';

// Bulk upload of stock found within the premises (Puja 05-12-2026: "bulk upload feature with template download option
// bhi chahie"; "jo valid h wo input le le ya fir template m prefil dropdowns"). Template with Section / Stage dropdowns ->
// Check file (row report, nothing saved) -> Upload: valid rows are saved like the single form (Full bar / Cut = RM store
// stock, later stage = semi-finished / finished, logged), invalid rows are skipped and listed.

export interface FoundChecked extends FoundRow {
  problems: string[];
}

async function readFound(file: File | null): Promise<{ rows: FoundChecked[]; fileName: string }> {
  if (!file || !file.size) throw new UserError('Choose the Excel / CSV file.');
  if (file.size > 10 * 1024 * 1024) throw new UserError('File above 10 MB.');
  const wb = XLSX.read(Buffer.from(await file.arrayBuffer()), { type: 'buffer' });
  let lastErr = '';
  for (const name of wb.SheetNames) {
    try {
      const rows = parseFoundSheet(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, blankrows: false }));
      if (rows.length) {
        return {
          fileName: file.name,
          rows: rows.map((r) => {
            const problems = foundRowProblems(r);
            if (r.section && !sectionKey(r.section)) problems.push('Section not understood (e.g. ISA 50X50X6, FLAT 50X8)');
            return { ...r, problems };
          }),
        };
      }
    } catch (e) {
      lastErr = (e as Error).message;
    }
  }
  throw new UserError(lastErr || 'No stock row found in the file.');
}

export async function checkFoundFile(file: File | null) {
  return readFound(file);
}

const book = (aoa: unknown[][], sheet: string, widths: number[]) => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = widths.map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(wb, ws, sheet);
  return wb;
};

/** Template: Section and Stage are dropdowns (Section from the section master, Stage from the stage list). */
export async function foundTemplateXlsx(): Promise<Buffer> {
  const sections = (await prisma.sectionMaster.findMany({ where: { approved: true }, select: { label: true }, orderBy: { label: 'asc' } })).map((x) => x.label);
  const wb = book([FOUND_TEMPLATE_HEAD, ['ISA 50X50X6', 6000, 4, 'Full bar (uncut)', 'Yard rack 2', '', ''], ['FLAT 50X8', 1250, 10, 'Cut (offcut / piece)', 'Bay 1', '', ''], ['ISA 65X65X6', 2400, 6, 'Punching / drilling done', 'Bay 3', 'CB-12', 'holes done, bending left']], 'Found stock', [18, 12, 8, 26, 18, 12, 30]);
  const lists = XLSX.utils.aoa_to_sheet([['Stage', 'Section'], ...Array.from({ length: Math.max(FOUND_STAGES.length, sections.length) }, (_, i) => [FOUND_STAGES[i]?.label ?? null, sections[i] ?? null])]);
  lists['!cols'] = [{ wch: 30 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, lists, 'Lists');
  return writeWithDropdowns(wb, 1, [
    { sqref: 'D2:D2000', source: listRange('Lists', 'A', FOUND_STAGES.length), strictError: 'Pick the stage from the list.' },
    ...(sections.length ? [{ sqref: 'A2:A2000', source: listRange('Lists', 'B', sections.length), strictError: null }] : []),
  ]);
}

export function foundReportXlsx(rows: FoundChecked[]): Buffer {
  const bad = rows.filter((r) => r.problems.length).length;
  const label = (k: string | null) => FOUND_STAGES.find((s) => s.key === k)?.label ?? '';
  const wb = book(
    [
      [`Found-stock upload check – ${rows.length} row(s): ${rows.length - bad} OK, ${bad} with errors. Upload saves the OK rows and skips the rows with errors.`],
      [],
      ['Row in file', 'Status', 'Problems', 'Section', 'Length mm', 'Pcs', 'Stage (as read)', 'Where found', 'Mark', 'Remark'],
      ...rows.map((r) => [r.row, r.problems.length ? 'ERROR' : 'OK', r.problems.join('; '), r.section, r.lengthMm, r.pcs, label(r.stage) || r.stageRaw, r.location, r.markNo, r.note]),
    ],
    'Check',
    [10, 8, 50, 18, 10, 8, 26, 18, 10, 30],
  );
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export async function importFoundFile(file: File | null, user: AuthUser): Promise<string> {
  const { rows, fileName } = await readFound(file);
  const bad = rows.filter((r) => r.problems.length);
  const good = rows.filter((r) => !r.problems.length);
  if (!good.length) throw new UserError(`Nothing uploaded – none of the ${rows.length} row(s) is valid: ${bad.slice(0, 4).map((r) => `row ${r.row}: ${r.problems.join(', ')}`).join(' · ')}`);
  let rm = 0;
  let wip = 0;
  const failed: string[] = bad.map((r) => `row ${r.row}: ${r.problems.join(', ')}`);
  for (const r of good) {
    try {
      await addFoundStock({ stage: r.stage, section: r.section, lengthMm: r.lengthMm, qty: r.pcs, location: r.location ?? '', markNo: r.markNo ?? '', note: [r.note, `bulk upload ${fileName} row ${r.row}`].filter(Boolean).join(' – ') }, user);
      if (r.stage === 'UNCUT' || r.stage === 'CUT') rm++;
      else wip++;
    } catch (e) {
      failed.push(`row ${r.row}: ${(e as Error).message}`);
    }
  }
  return `Uploaded ${rm + wip} of ${rows.length} row(s) from ${fileName}: ${rm} to RM store stock (full bar / cut), ${wip} to stores semi-finished / finished.${failed.length ? ` Skipped ${failed.length} row(s) – correct and upload only those again: ${failed.slice(0, 6).join(' · ')}${failed.length > 6 ? ' …' : ''}` : ''}`;
}
