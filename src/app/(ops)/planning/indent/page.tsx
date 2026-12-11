import { IndentRegisterTable } from '@/modules/rm/ui/IndentRegister';

export const metadata = { title: 'RM Indent · Ceebuild' };
export const dynamic = 'force-dynamic';

// Puja 11-12-2026: every indent line of every order – drafts, lines met fully / partly from stock and hold lines included
// (tabs switch one table). The RM purchase plan (/planning/purchase) keeps its own open-lines list.
export default function Page() {
  return (
    <IndentRegisterTable
      title="RM Indent"
      text="Every RM indent line of every order (current indent + supplementary, drafts too): required split into from stock, already cut and to buy, status (To buy / Ordered / Received / Met from stock / Part from stock / Already cut / Hold), who it is ordered to and the stock lots used with who assigned them and when. Generate and issue indents from each order's RM Indent tab."
    />
  );
}
