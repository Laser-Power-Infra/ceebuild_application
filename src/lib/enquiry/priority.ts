// Enquiry priority (Puja 25-12-2026): "Urgent ka matlab kabhi aisa nahi hoga. Purchase enquiry first priority. Second,
// tender enquiry." / "Agar kabhi hum direct tender karna chalu kar diye, to wo first priority ban jayega."
// "Auto system me set karke rakho ki koi enquiry waisi identify hogi to wo usi process me chali jayegi."
// Order by KIND, never by party name: exec_settings ENQUIRY_PRIORITY_ORDER (default DIRECT_TENDER,PURCHASE,TENDER,OTHER),
// oldest first within a kind. DIRECT_TENDER = a tender we bid ourselves straight to a utility / GeM / e-procurement portal
// (NIT / tender no. from the utility, bid portal, EMD), identified automatically – first priority. Rules only, no AI.

export type EnquiryKind = 'DIRECT_TENDER' | 'PURCHASE' | 'TENDER' | 'OTHER';

const GOV_SENDER = /@[\w.-]*(\.gov\.in|\.nic\.in|gem\.gov\.in)\b/i;
const TENDER = /\b(tender|nit|bid\s*(no|id|number)|e-?procurement|gem\s*bid|rfp)\b/i;
const DIRECT = /\b(gem\s*(bid|portal)|bid\s*(no|id|number)\s*[:.-]?\s*gem|e-?procurement|e-?tender\s*(portal|id|no)|emd|earnest\s+money|bid\s+submission\s+(end|due)\s+date|wbtenders|etenders?\.gov|eproc\w*\.\w+|tender\s+id\s*[:.-]?\s*\d{4})/i;
const PURCHASE = /\b(pur(chase)?\.?\s*enq(uiry)?|purchase\s+(enquiry|inquiry|order)|requirement\s+(of|for)|rfq|request\s+for\s+quot\w*|loi|letter\s+of\s+intent|po\s+(to\s+be|will\s+be)\s+placed|supply\s+of|urgent\s+requirement|need\s+(price|rate|quote)|require\w*\s+\d)/i;
const OTHER = /\b(budget\w*|estimat\w*|information|clarification|for\s+reference|indicative)\b/i;

export function enquiryKind(subject: string | null | undefined, text?: string | null, sender?: string | null): EnquiryKind {
  const t = `${subject ?? ''} ${(text ?? '').slice(0, 3000)}`;
  if (TENDER.test(t) && (GOV_SENDER.test(sender ?? '') || DIRECT.test(t))) return 'DIRECT_TENDER';
  if (TENDER.test(t)) return 'TENDER';
  if (OTHER.test(subject ?? '') && !PURCHASE.test(subject ?? '')) return 'OTHER';
  if (PURCHASE.test(t)) return 'PURCHASE';
  return 'OTHER';
}

/** Rank (0 = first) of a kind from the settings. */
export function kindRank(kind: EnquiryKind, settings: Partial<Record<string, string>>): number {
  const order = String(settings.ENQUIRY_PRIORITY_ORDER || 'DIRECT_TENDER,PURCHASE,TENDER,OTHER').split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
  const i = order.indexOf(kind);
  return i < 0 ? order.length : i;
}
