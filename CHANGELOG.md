# Changelog

Short change notes per task: what changed, which screens, how to test. Newest first.

## 2026-11-30

- **Assembly / BOM at the offer stage; quoted vs approved drawing (P2).**
  - Offer stage: docket costing BOM column and item costing "Assembly / BOM for this offer" strip show what each item is quoted on (library drawing / enquiry drawing / auto-capture / typed), kg per set, marks and the assembly drawing. Drawing capture also works on a docket item (enquiry drawing / GTP → BOM per set → assembly drawing → "Use as the item BOM").
  - Priced structure items (HSN 7308) without a BOM show "Quoted without BOM – item not confirmed" and block the freeze; Admin override with remark (logged).
  - After PO: "Quoted vs approved drawing" panel on Drawings & mapping (marks added / missing, section / length / qty changes, kg per set, price impact); "Scope difference" / "Price difference" flags on the Control Tower.
  - Migration `20261130190000_offer_bom_quoted_vs_approved`. Test: `tests/quotedVsApproved.test.ts`; live run `scripts/quoted-vs-approved.ts`.
- **Indent rules (consolidated list).** Lengths rounded up to 10 mm, no own cutting margin (end allowance 0), kerf 3 mm, max bar 7 m with "Full length > 7 m – single piece" exception; supplier routing (Aanchal quoted sections → Aanchal, rest → local purchase Avirup, never Sanjay Steel); "Supplier copy" export without client / PO names (internal exports labelled INTERNAL); ISA 65x65x6 store stock "Not to be cut – not as per drawing (Satya)". Migration `20261130184500_indent_supplier_rules`. Test: `tests/indentRules3011.test.ts`.
- **Unit rule (docket CEE-000533).** Offer in the enquiry unit; rate per set = Rs/kg × kg/set from the BOM, shown with the kg working on the docket / item costing pages and the offer PDF (new VALUE column); lines quoted in another unit are blocked. Test: docket 533 shows SET, Rs 1,839.72/set, value Rs 66,229.92.
- **Finish rule (docket CEE-000531).** Finish field per offer line (MS / painted / HDG), read from the enquiry wording, never defaulted to galvanised; galvanising cost / zinc / galv weight only for HDG; offer blocked on "Finish not specified" or "Offer differs from enquiry". CEE-000531 MS lines re-costed black as drafts (Rs 59–61/kg), offer blocked until approval.
  Screens: Dockets (Finish column), docket / item costing, offer PDF. Test: create an enquiry line without a finish → offer freeze is blocked.
- **Drawings.** PO drawing files without a drawing no. link to the order (order-level approved drawing / GTP); missing production part drawings are generated, stored in S3 and linked ("Generate missing part drawings" on Drawings & mapping).
- **AI cost.** Gemini thinking off for extraction; order mail check only on new mail (open orders, flash-lite); non-PO subjects skipped; one probe mail while Gemini is down; "mail reading stopped" banner on Orders / Enquiries.
- **Production role.** Satya Nayak's login set to Production (forced password change at first login).
- **M14 build (Puja 28-11).** Indent section-wise view, "Ordered to" per line, sort / filter / Excel, store stock tonnage; drawing mapping + Satya validation + indent gate; client name / State / project ref; costing flags, manual price review, unit of quote; planning register migration (REGISTER_2811); auto-mapped daily production entry, machine-load marks panel, combined job cards; drawing → BOM capture with part / assembly drawings; supplier comparative; order data fixes.

## 2026-11-28

- RM receipt auto-mapping per size lot, bar reservation, Not-to-be-cut, Start production + job cards; inspection call process with factory raise and auto-send; QAP per order; PO cost progress and net profit; Production role; order cancellation; costing review C1–C6.
