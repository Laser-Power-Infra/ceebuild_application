import * as XLSX from 'xlsx';

// Excel templates with dropdowns (Puja 05-12-2026: "template m prefil dropdowns hi ho to better"). SheetJS (community)
// does not write data validation, so the list validations are added to the sheet XML inside the written .xlsx (zip).

export interface ListRule {
  /** Target cells, e.g. "D2:D1000". */
  sqref: string;
  /** Source list, e.g. "Lists!$A$2:$A$13" (a sheet in the same workbook). */
  source: string;
  /** Message shown when a value outside the list is typed (null = any value allowed, list only offered). */
  strictError?: string | null;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** XML of the dataValidations block. */
export function validationsXml(rules: ListRule[]): string {
  const items = rules
    .map((r) => `<dataValidation type="list" allowBlank="1" showInputMessage="1" ${r.strictError ? `showErrorMessage="1" errorTitle="Not in the list" error="${esc(r.strictError)}" ` : 'showErrorMessage="0" '}sqref="${esc(r.sqref)}"><formula1>${esc(r.source)}</formula1></dataValidation>`)
    .join('');
  return `<dataValidations count="${rules.length}">${items}</dataValidations>`;
}

/** Insert the validations right after </sheetData> (their place in the sheet XML order). */
export function injectValidations(sheetXml: string, rules: ListRule[]): string {
  if (!rules.length || !sheetXml.includes('</sheetData>')) return sheetXml;
  return sheetXml.replace('</sheetData>', `</sheetData>${validationsXml(rules)}`);
}

/** Write `wb` as .xlsx with list dropdowns on sheet `sheetNo` (1 = first sheet). */
export function writeWithDropdowns(wb: XLSX.WorkBook, sheetNo: number, rules: ListRule[]): Buffer {
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cfb: any = XLSX.CFB.read(buf, { type: 'buffer' });
  const i = (cfb.FullPaths as string[]).findIndex((p) => p.endsWith(`xl/worksheets/sheet${sheetNo}.xml`));
  if (i < 0) return buf;
  const entry = cfb.FileIndex[i];
  const xml = injectValidations(Buffer.from(entry.content).toString('utf8'), rules);
  entry.content = Buffer.from(xml, 'utf8');
  entry.size = entry.content.length;
  return Buffer.from(XLSX.CFB.write(cfb, { type: 'buffer', fileType: 'zip' }));
}

/** "Lists!$A$2:$A$<n+1>" for a list of n values written under a header in column `col` of sheet `sheet`. */
export const listRange = (sheet: string, col: string, n: number) => `${/[^A-Za-z0-9_]/.test(sheet) ? `'${sheet}'` : sheet}!$${col}$2:$${col}$${Math.max(2, n + 1)}`;
