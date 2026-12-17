import { IndentRegisterTable } from '@/modules/rm/ui/IndentRegister';

export const metadata = { title: 'RM Indent · Ceebuild' };
export const dynamic = 'force-dynamic';

// Puja 11-12-2026: every line of every order's ISSUED indent (a draft stays on its order's RM Indent tab until issued) –
// lines met fully / partly from stock and hold lines included (tabs switch one table), with filters kept in the URL
// (?rsec=…&rlmin=… – src/lib/rm/indentRegisterFilter.ts). Tracked by the indent no. only (no party name / PO no.).
// The RM purchase plan (/planning/purchase) keeps its own open-lines list.
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  return (
    <IndentRegisterTable
      initialQuery={sp}
      title="RM Indent"
      text="Every line of every issued RM indent (primary + supplementary; a draft shows only on its order's RM Indent tab until it is issued), tracked by the indent no.: required split into from stock, already cut and to buy, status (To buy / Ordered / Received / Met from stock / Part from stock / Already cut / Hold), who it is ordered to and the stock lots used with who assigned them and when. Filter by section, length, indent, supplier, mark, hold, due date, stock lot or MT – the tab counts, totals and Excel follow the filters. Bought-out items of the BOM (bolts, fittings …) are listed under the same indent, in nos. Generate and issue indents from each order's RM Indent tab."
    />
  );
}
