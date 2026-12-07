import 'server-only';
import { UserError } from '@/lib/actionResult';
import type { FixModel } from '@/lib/fix/core';
import { AIDWG_LIST, parseAidwgTarget } from '@/lib/drawingmap/titleLink';
import { aiDrawingLinkRow, undoAiDrawingLink } from '@/modules/drawingmap/server/titleLink';
import { fixStates } from './records';
import type { FixProvider } from './types';

// AI-made approved-drawing links (Puja 07-12-2026): a PO drawing whose drawing no. was read from the title block and
// linked to the BOM's drawing no. (relabelled, or split out of a combined PDF). Applied at once, kept in Puja's AI
// review; "not OK" / Admin undo reverses it (relabel -> old drawing no.; split-out sheet -> SUPERSEDED, never deleted)
// and the job never links that row again.

async function load(rowKey: string): Promise<FixModel | null> {
  const { src, rec, order } = await aiDrawingLinkRow(rowKey);
  if (!src || !rec) return null;
  const t = parseAidwgTarget(rec.targetRef);
  return {
    listKey: AIDWG_LIST,
    rowKey,
    title: 'Approved drawing linked by AI',
    owner: 'Production',
    whatsWrong: `The drawing no. ${t?.drawingNo ?? ''} was read from the title block of "${src.fileName}" (PO documents) and linked to the BOM's drawing no. Check the sheet; if it is wrong, mark the AI fix "not OK" in the AI review (the link is undone).`,
    facts: [
      { label: 'Order', value: order ? `PO ${order.poNumber}` : '–' },
      { label: 'File', value: src.fileName },
      { label: 'Drawing no.', value: t?.drawingNo ?? '–' },
      { label: 'How', value: t?.op === 'SPLIT' ? `Pages ${t.pages.join(', ')} split into their own sheet` : 'The whole file is this drawing' },
    ],
    suggestions: [],
    creates: order ? [{ label: 'Open part & approved drawings', href: `/factory/section-release?step=order&order=${order.id}` }] : [],
    state: (await fixStates(AIDWG_LIST)).get(rowKey),
    back: order ? `/factory/section-release?step=order&order=${order.id}` : '/factory/section-release?step=order',
  };
}

export const aiDrawingProvider: FixProvider = {
  listKey: AIDWG_LIST,
  title: 'Approved drawings linked by AI',
  caps: ['production.edit'],
  load,
  apply: async () => {
    throw new UserError('This link was made by AI and is already applied – review it in the AI review list (not OK undoes it).');
  },
  onUndo: async (_rowKey, user, targetRef, action) => {
    const t = parseAidwgTarget(targetRef);
    if (action === 'LINK' && t) await undoAiDrawingLink(t, user);
  },
};
