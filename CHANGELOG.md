# Changelog

Short change notes per task: what changed, which screens, how to test. Newest first.

## 2026-11-30

- **Finish rule (docket CEE-000531).** Finish field per offer line (MS / painted / HDG), read from the enquiry wording, never defaulted to galvanised; galvanising cost / zinc / galv weight only for HDG; offer blocked on "Finish not specified" or "Offer differs from enquiry". CEE-000531 MS lines re-costed black as drafts (Rs 59–61/kg), offer blocked until approval.
  Screens: Dockets (Finish column), docket / item costing, offer PDF. Test: create an enquiry line without a finish → offer freeze is blocked.
- **Drawings.** PO drawing files without a drawing no. link to the order (order-level approved drawing / GTP); missing production part drawings are generated, stored in S3 and linked ("Generate missing part drawings" on Drawings & mapping).
- **AI cost.** Gemini thinking off for extraction; order mail check only on new mail (open orders, flash-lite); non-PO subjects skipped; one probe mail while Gemini is down; "mail reading stopped" banner on Orders / Enquiries.
- **Production role.** Satya Nayak's login set to Production (forced password change at first login).
- **M14 build (Puja 28-11).** Indent section-wise view, "Ordered to" per line, sort / filter / Excel, store stock tonnage; drawing mapping + Satya validation + indent gate; client name / State / project ref; costing flags, manual price review, unit of quote; planning register migration (REGISTER_2811); auto-mapped daily production entry, machine-load marks panel, combined job cards; drawing → BOM capture with part / assembly drawings; supplier comparative; order data fixes.

## 2026-11-28

- RM receipt auto-mapping per size lot, bar reservation, Not-to-be-cut, Start production + job cards; inspection call process with factory raise and auto-send; QAP per order; PO cost progress and net profit; Production role; order cancellation; costing review C1–C6.
