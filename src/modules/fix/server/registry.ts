import 'server-only';
import { can } from '@/lib/auth/permissions';
import { steelProvider } from './steelProvider';
import { flowProvider } from './flowProvider';
import { vsizeProvider } from './voucherSize';
import { ssizeProvider } from './saleSize';
import { smapProvider } from './salesMapProvider';
import { jwBillProvider } from './jwBillProvider';
import { jwOrderProvider } from './jwOrderProvider';
import { unbilledProvider } from './unbilledProvider';
import { rmReplyProvider } from './rmReplyProvider';
import { receiptOrderProvider } from './receiptOrderProvider';
import { draftReceiptProvider } from './draftReceiptProvider';
import { dnOrderProvider } from './dnOrderProvider';
import { aiDrawingProvider } from './aiDrawingProvider';
import { stockAutoProvider } from './stockAutoProvider';
import { galvChallanProvider } from './galvChallanProvider';
import { gmdStockProvider } from './gmdStockProvider';
import type { FixProvider } from './types';

// Every list that uses the shared Fix screen (Puja 06-12-2026). Add a provider here to give a list its Fix button.
export const FIX_PROVIDERS: Record<string, FixProvider> = {
  steel: steelProvider,
  flow: flowProvider,
  vsize: vsizeProvider,
  ssize: ssizeProvider,
  smap: smapProvider,
  jwbill: jwBillProvider,
  jworder: jwOrderProvider,
  unbilled: unbilledProvider,
  rmreply: rmReplyProvider,
  rcptorder: receiptOrderProvider,
  rcptdraft: draftReceiptProvider,
  dnorder: dnOrderProvider,
  aidwg: aiDrawingProvider,
  stockauto: stockAutoProvider,
  galvchallan: galvChallanProvider,
  gmdstock: gmdStockProvider,
};

export const providerOf = (list: string | null | undefined): FixProvider | null => (list ? (FIX_PROVIDERS[list] ?? null) : null);
export const canFix = (role: string | null | undefined, p: FixProvider) => p.caps.some((c) => can(role, c));
