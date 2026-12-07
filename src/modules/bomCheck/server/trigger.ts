import 'server-only';
import { prisma } from '@/lib/prisma';
import { normalizeDocketNo } from '@/lib/dockets';

// Automatic BOM check trigger (Puja 01-12-2026): every BOM create / change of a docket (item BOM made
// from the enquiry drawing / GTP, from a library drawing, typed, line / structure / finish edits,
// drawing capture, Add Item, costing saved) asks for a check. Debounced per docket (a burst of edits =
// one run) and idempotent (runBomCheck skips a BOM version that already has a run).

export type BomCheckTarget = { docketId: number } | { itemId: number } | { bomId: number } | { docketNo: string | null | undefined };
type Who = { name: string } | null | undefined;

const DEBOUNCE_MS = 8_000;
type Pending = { timer: ReturnType<typeof setTimeout>; triggers: string[]; by: string | null };
const g = globalThis as unknown as { __bomCheckPending?: Map<number, Pending> };
const pending = (g.__bomCheckPending ??= new Map());

export async function docketIdFor(t: BomCheckTarget): Promise<number | null> {
  if ('docketId' in t) return t.docketId;
  let no: string | null | undefined = null;
  if ('docketNo' in t) no = t.docketNo;
  else {
    let itemId: number | null = 'itemId' in t ? t.itemId : null;
    if ('bomId' in t) {
      const b = await prisma.itemBom.findUnique({ where: { id: t.bomId }, select: { itemId: true, docketId: true } });
      if (b?.docketId) return b.docketId;
      itemId = b?.itemId ?? null;
    }
    if (itemId === null) return null;
    no = (await prisma.itemTable.findUnique({ where: { id: itemId }, select: { docketNoQtnNo: true } }))?.docketNoQtnNo;
  }
  if (!no) return null;
  const d = await prisma.dockerPartyName.findFirst({ where: { docketNoQtnNo: { equals: normalizeDocketNo(no), mode: 'insensitive' } }, select: { id: true } });
  return d?.id ?? null;
}

/** Ask for a check of the docket behind `target` (never throws; the BOM change itself is already saved). */
export function requestBomCheck(target: BomCheckTarget, trigger: string, detail: string | null, user: Who) {
  void (async () => {
    try {
      const docketId = await docketIdFor(target);
      if (!docketId) return;
      // An automatic batch holds the docket: its changes are collected and checked once at the end.
      const h = held.get(docketId);
      if (h) {
        h.triggers = [...h.triggers, detail ? `${trigger}: ${detail}` : trigger].slice(-20);
        return;
      }
      const p = pending.get(docketId);
      if (p) clearTimeout(p.timer);
      const triggers = [...(p?.triggers ?? []), detail ? `${trigger}: ${detail}` : trigger].slice(-20);
      const by = user?.name ?? p?.by ?? null;
      const timer = setTimeout(() => {
        pending.delete(docketId);
        void import('./run')
          .then(({ runBomCheck }) => runBomCheck(docketId, { trigger: triggers.length > 1 ? 'BOM_CHANGED' : trigger, triggerDetail: triggers.join(' | ').slice(0, 2000), byName: by }))
          .catch((e) => console.error(`BOM check of docket ${docketId} failed`, e));
      }, DEBOUNCE_MS);
      if (typeof timer === 'object' && timer && 'unref' in timer) timer.unref();
      pending.set(docketId, { timer, triggers, by });
    } catch (e) {
      console.error('BOM check trigger failed', e);
    }
  })();
}

/** A check is queued (debounce window) for this docket. */
export const checkQueued = (docketId: number) => pending.has(docketId) || held.has(docketId);

// Batch hold (Puja 07-12-2026: ~20 mails in 20 minutes from per-edit check runs): while an automatic batch (auto BOM of
// every enquiry line, costing drafts) works on a docket, check requests are only collected; the batch runs ONE check
// at the end (releaseBomChecks returns what was asked meanwhile). Nested holds count; a queued debounced check of the
// docket is cancelled by the hold (the batch's own check covers it).
const gh = globalThis as unknown as { __bomCheckHeld?: Map<number, { depth: number; triggers: string[] }> };
const held = (gh.__bomCheckHeld ??= new Map());

export function holdBomChecks(docketId: number) {
  const h = held.get(docketId);
  if (h) {
    h.depth++;
    return;
  }
  const p = pending.get(docketId);
  if (p) {
    clearTimeout(p.timer);
    pending.delete(docketId);
  }
  held.set(docketId, { depth: 1, triggers: p?.triggers ?? [] });
}

/** End a hold; the outermost release returns the requests collected during the hold (else null). */
export function releaseBomChecks(docketId: number): string[] | null {
  const h = held.get(docketId);
  if (!h) return null;
  if (--h.depth > 0) return null;
  held.delete(docketId);
  return h.triggers;
}

export const bomChecksHeld = (docketId: number) => held.has(docketId);
