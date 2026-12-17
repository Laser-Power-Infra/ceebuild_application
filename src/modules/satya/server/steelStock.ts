import 'server-only';
import { cache } from 'react';
import { stockFigures, type StockFigures } from '@/lib/factory/stockFigures';
import { summaryData } from './summary';
import type { SectionListRow } from '../types';

// Steel stock – ONE function for the Home "Steel stock" tile, its drill list and Factory › Stock (Puja 06-12-2026,
// fix list 12: Home 41.7 MT vs Stock page 39.1 MT). Rows = the Stock page section list; figures and the free /
// assigned split from src/lib/factory/stockFigures.ts. Money is never part of it (rows only).

export interface SteelStock extends StockFigures {
  rows: SectionListRow[];
}

export const steelStock = cache(async (): Promise<SteelStock> => {
  const { rows } = await summaryData('Admin');
  return { rows, ...stockFigures(rows) };
});
