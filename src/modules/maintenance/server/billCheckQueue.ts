import 'server-only';
import type { AuthUser } from '@/lib/auth/server';

// Puja 24-12-2026 ("waha jo krna h kro"): the open points of the bill check of 17-12-2026 (galvaniser / annealer /
// fabricator / loading bills vs AD Report, legacy material movement and our challans) lived only in an Excel sent in a
// chat. They go into Approvals as one item each, with the bill, what was found, the amount in question (incl. GST) and
// who answers. An amount here is in question, not a confirmed loss.

type Item = { title: string; detail: string; party: string; amount: number | null; href: string };
const CB = '/accounts/contractor-bills';
const JW = '/accounts/jw-orders?s=PENDING';
const BM = '/accounts/bill-match';

const ITEMS: Item[] = [
  { party: 'Maa Bhagabati', amount: 20256, href: CB, title: 'Maa Bhagabati TM/2026-27/070 – GI flat 25x3 full bars charged', detail: 'Aug 2026 bill: GI-FLAT 25x3, full 6 m bars (1 and 3 Aug), charged at Rs 2.85/kg. The same item is Rs 0 in the July and September bills. Ask the party what was fabricated on full bars. Owner: Puja / party.' },
  { party: 'Maa Bhagabati', amount: 14317, href: CB, title: 'Maa Bhagabati TM/2026-27/087 and 070 – same marks at a higher rate', detail: '352DM and 50R 21 at Rs 1.60 in July, Rs 2.50 in September; 351DM Rs 1.60 in July, Rs 2.50 in August and September. Check the rate agreed for these marks. Owner: Puja / party.' },
  { party: 'Maa Bhagabati', amount: 89208, href: CB, title: 'Maa Bhagabati TM/2026-27/050 – 40 NB earthing pipe 5,400 pcs x Rs 14', detail: 'Not in the mark-wise list attached to the bill. Record: 1,603 pipes of 7.2 m came (Utkarsh, 24 and 28 June), 6,400 pcs of 1.8 m went in July, so the pipes were cut. Open: who cut them (own labour or the party – Abhijit Roy asked 23-12), why 5,400 and 1.5 m on the bill, who fixed Rs 14. Owner: Satya / Abhijit, then Puja.' },
  { party: 'Maa Bhagabati', amount: 26698, href: CB, title: 'Maa Bhagabati – 20 mm earth rod 1,500 pcs at the welding rate', detail: 'Sept 2026: 20 mm x 2.5 m earth rod, 1,500 pcs (750 rods of 5 m from Aanchal, one cut each), charged about Rs 15/pc = Rs 22,625 + GST; other rod cutting is Rs 1.50/pc. Further work was billed by Goswami (1,000) and Maa Kali (500). Ask what was welded, and which rods (20 mm 2.5 m, 16 mm 1.8 m, 16 mm 560 mm) our own labour cut – asked to Abhijit Roy 23-12. All rod lines Jun–Sep about Rs 38,385 incl. GST. Owner: Satya / Abhijit, then Puja.' },
  { party: 'Sudarshan Enterprise', amount: 1134, href: BM, title: 'Sudarshan 29/2025-26 – 310 kg not explained', detail: 'Annealing bill 16-12-2025 for 7,240 kg. Our challan 307 sent 6,050 kg; 880 kg left from bill 28 is noted on it. 310 kg is not explained; only the OUT weighbridge slip is on file. Check with the return slip. Owner: Factory (kanta record).' },
  { party: 'Shree Krishna Enterprise', amount: null, href: BM, title: 'Shree Krishna 1184 and 1184_NEW – same bill no. entered twice', detail: 'Dec 2025: Rs 70,452 (4 Dec) and Rs 62,690 (19 Dec) under the same bill no. Confirm only one was paid. Owner: Accounts.' },
  { party: 'Shree Krishna Enterprise', amount: 2857000, href: BM, title: 'Shree Krishna – 47 loading bills without weight / truck list', detail: 'May 2024 to Nov 2026, Rs 28.57 lakh (some civil / other work in it). The AD Report has no weight or truck list, so they cannot be matched to any order. Ask for a challan-wise weight with every bill. Owner: Accounts / party.' },
  { party: 'Solitare / Sudarshan / Sinha', amount: null, href: JW, title: 'Galvaniser bills whose material went out directly – which order?', detail: '5 bills, 23.9 MT, no return entry in the legacy movement sheet: Solitare 959 (30-08-26, 7.4 MT; 6.8 MT Kaimur sale 01-09) and 952 (28-08-26, 2.1 MT; 2.1 MT Kaimur sale 29-08); Solitare 572 (01-07-26, 1.7 MT, remark "Sent to Laser for KGN sales lorry" – not on KGN, Puja 17-12); Sudarshan 43 (21-01-26, 11.1 MT) went to KMC; Sinha JW/268 (20-01-26, 1.6 MT) went to Sudarshan. Owner: Puja.' },
  { party: 'Solitare', amount: null, href: JW, title: 'Solitare 965, 981, 780 – came back or went out? (24.5 MT)', detail: 'Local lorry, but a sale of similar weight a few days later. Not sure whether the material came back to the factory. Owner: Satya / Samrat.' },
  { party: 'Solitare, KMC, DC Power, Sinha, Sudarshan, Bright, Unique, Quality, Arihant', amount: null, href: JW, title: '42 galvaniser / annealer bills – return entry missing in the legacy sheet', detail: 'Dec 2025 – Nov 2026: of 50 bills (289 MT) with no return entry in the legacy movement sheet, 42 look like material that came back to the factory (the daily local lorry, shortage / excess noted on the bill); the entry was missed. Confirm they came back; their order comes from the OUT challan material, not the legacy sheet. Most in Aug 2026 (11 bills) and May 2026 (8). Owner: Satya / Samrat.' },
];

export async function billCheckToApprovals(by: AuthUser): Promise<string[]> {
  const { submitForApproval } = await import('@/modules/controls/server/approvalQueue');
  const out: string[] = [];
  for (const it of ITEMS) {
    const r = await submitForApproval({ source: 'billcheck', approvalType: 'BILL_CHECK', title: it.title, detail: `${it.detail} (Bill check 17-12-2026)`, party: it.party, amount: it.amount, href: it.href }, { id: by.id, name: by.name });
    out.push(`#${r.id} ${it.title}`);
  }
  return [`${out.length} bill check point(s) in Approvals`, ...out];
}
