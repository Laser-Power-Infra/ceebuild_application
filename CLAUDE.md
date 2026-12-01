# Ceebuild app – working rules for Claude

Read `AGENTS.md` first (Next.js 16 has breaking changes).

## Stack
- Next.js 16 (App Router, server actions), TypeScript, Tailwind. Prisma 7 + PrismaPg on PostgreSQL (192.168.1.190).
- Files in S3 (`src/lib/s3.ts`). AI: Gemini through n8n (`src/lib/gemini.ts`, thinking off by default) – keep AI calls to the minimum.
- n8n (cloud) reads PO / enquiry / order mails from the MySQL mail archive and posts to `/api/n8n/*`.
- Deploy: push to `main` → GitHub Actions builds the Docker image and the self-hosted runner restarts the container on the server (`.github/workflows/deploy.yml`). There is no staging server yet: check locally (`npm run dev`, port 3001) before pushing.
- Checks before every commit: `npm run typecheck`, `npm test`.

## How to work
- One task per branch. Plan first (current code, files, tables), then implement.
- Acceptance tests from each "Done when"; test against real data (dockets 531, 533, 538, Lanarsy / UPCL POs).
- No hard-coding: rates, VA %, zinc %, galvaniser charges, freight, tolerances, scrap % come from master tables with effective dates (`cost_rates`, `plan_settings`), never constants.
- DB changes by hand-written migrations only (`prisma/migrations/<ts>_<name>/migration.sql`, additive, `IF NOT EXISTS`); take a DB backup before a migration or data import; dry-run imports with a reconciliation report first.
- Every change to business data is written to `edit_logs`.
- Never put passwords, API keys or the DB connection string in a prompt, the repo or a log. Use environment variables.
- After each task add a short change note (what changed, which screens, how to test) to `CHANGELOG.md`.

## Business rules (Puja Agarwal, GM – consolidated list 30-11-2026)

### Costing / offer
- Every enquiry gets an offer. Each docket's costing is stored with its quoted date. Date-wise rates come from masters.
- Finish (MS/black, painted, hot-dip galvanised) is mandatory per line and taken from the enquiry wording. It is never defaulted to galvanised. If the enquiry does not state the finish, flag "Finish not specified – confirm with party" and block the offer. Galvanising cost, zinc pick-up and job-work charges apply only when finish = galvanised.
- The unit of quote equals the unit of the enquiry (set / no. / kg / MT / m). If costing is in kg, show kg per set (from the BOM), rate per kg × kg per set = rate per set, and the offer value in the enquiry unit. If the conversion is missing, flag "Unit mismatch – conversion missing" and block the offer.
- Before approval, compare each offer line with its enquiry line (material, finish, section, unit, qty). On any mismatch, show "Offer differs from enquiry" and block.
- Default VA is 12% on total cost including zinc; minimum VA is 8%. VA % is shown on every line, including manually costed lines.
- Zinc pick-up is by section (item 26, Puja 30-11): surface area per kg (from the section master dimensions / standard kg/m) × coating mass required by spec (610 g/m² default, ISO 1461 band by thickness when the spec says so; Costing Master COATING_GSM) × galvaniser efficiency (GALV_EFFICIENCY, 1.0 default) – `src/lib/costing/zinc.ts`, used by costing and BOM check C9. The flat 3.8% is only the fallback for sections that cannot be measured. Default galvaniser is Sinha at Rs 4.03/kg. GI transport is Rs 0.50/kg. Steel RM rates are updated daily. Zinc rate = actual UIC zinc purchase rate (Google Sheet "UIC RM RATE", Samrat) via n8n → `/api/n8n/rm-rate`, never LME / the HZL circular; flagged "Zinc rate older than 15 days" (Planning Settings). Finance: 45 days LC / MSME. Nuts and bolts are costed separately (rates from GMD / Laser purchase history).
- Freight uses the Laser vehicle-type logic, on a full-truck-tonnage basis. Bulky items (e.g. DTR fencing) are costed by sets per truck. No trailers.
- Freight (item 25, Puja 30-11): per lane (destination state + truck type) use the HIGHER of the latest actual trip rate and the highest rate paid on that lane in the last 6 months (same truck type), for Rs/MT and per trip; the master shows the source trip date. A lane with no trip in the last 6 months is flagged "Freight rate stale – confirm with logistics" (no +5 % mark-up). The despatch weight goes on the cheapest set of whole trucks (trucks up to 25 MT only); Rs/MT = trip cost / despatch MT, with the working shown.
- Freight state = the DELIVERY DESTINATION, never the party's state (CEE-000540: West Bengal party, Badarpur → Assam freight). Use the delivery state, else derive it from the delivery location / PIN; if none is found, flag "Destination state missing – freight not included" (unless the price basis is ex-works).
- Galvanised items are priced and freighted on the galvanised weight (black + zinc as per coating mass), never the black weight (e.g. 25x3 flat: black 0.589 kg/m, GI ≈ 0.61 kg/m).
- Weights are standard, never typed: channels / angles from IS 808 (section master), flats / plates = width × thickness × 0.00785 kg/m (plates L × W × t × 7.85 kg/dm³), pipes from IS 1239 Pt 1 for the class. A typed kg/m never overrides the standard (flagged if it differs).
- A section not in the RM purchase list cannot be BOM-costed: flag "Section not in RM list – cannot cost" (add it with its standard kg/m first; Flat 25x3 = 0.589 kg/m added 30-11).
- Estimates ("same item last quoted", incl. kg ↔ m conversions) have no current RM rate, zinc / galvanising or freight: the line shows "Not costed – BOM required", is never applied as the item price and blocks the offer until costed from a BOM; the estimate stays only as a grey reference.
- The applied costing is the single source of freight: an item's freight per kg shows the costing's figure (read-only, inside the price); a typed freight per kg is only for items without a costing ("manual") and is never added on top of a price.
- Manual (not system-costed) lines need Admin approval (Approve / Reject with remarks, recording who and when) before the offer is final.
- BOM confirmation per docket is automatic (Puja 01-12-2026, `src/lib/bomCheck`, `src/modules/bomCheck`): every BOM create / change (enquiry drawing / GTP capture, library drawing, typed, line / structure / finish edits, Add Item, costing saved) runs the fixed rules C1–C12 (scope, material / finish, unit, drawing match, assembly, section and weight, quantity, bought-outs, galvanising, history, supply lengths > 7 m, costing sanity) once per BOM version. Pass / Fail is decided by the rules only; AI only reads the drawing / GTP (cached per file hash, never read twice) and writes the explanation (one lite-model call per failed run). All pass = "Approved – auto"; any fail = "Pending – Puja" (mail with Approve / Send back). Hard fails (finish, unit, drawing match, section missing) cannot be approved, only corrected. AI down = C4 "Pending – AI unavailable" (never a pass). The offer (quotation PDF / freeze) is blocked until "Approved – auto" or "Approved – Puja". Tolerances: Costing Master kind BOM_CHECK (length ±2 mm, weight ±2 %, history 5 %, rate band ±5 % / 6 months), MIN_VA_PCT, zinc pick-up by section (same function as the costing); supply length from plan settings. Offer sending (amended 01-12, `src/lib/offer`, `src/modules/offer`): all pass = the offer is generated server-side and mailed to the party automatically (no Puja approval); any fail = held, Puja's Approve generates + sends it. "Hold for Puja" per docket / party; every offer logged in `offer_sends` (check report, PDF in S3, sent time); daily summary to Puja (`/api/n8n/offer-daily-summary`). Global `plan_settings.offer_auto_send` (OFFER_AUTO_SEND) defaults OFF = logged "would send", never mailed – never switch it on or mail a real party during development / tests.
- Rework order (Puja 30-11, `src/modules/rework`): an `orders` row of type REWORK against a parent order, basis = the client's return / rejection mail, Rs 0 billing; returned items are its BOM marks; its cost (job work, transport both ways) is booked against the PARENT order's cost progress / net profit.

### Masters and naming
- The client name comes from a master: "Laser Power & Infra Limited" (never "Pvt Ltd" / "Ltd."). For Laser POs, show (State – project ref.) in brackets. State is mandatory on every PO, taken from the PO / delivery address, and flagged if missing.
- Supplier lists and indents sent outside must never show our client / party names.
- The app DB is the only source of truth. Google Sheets are not linked or synced, and are retired after migration.

### Drawings and BOM
- Uploaded drawings and GTPs are auto-captured (OCR and AI vision, including scans): drawing no., revision, sheet, GTP table, member dimensions. The app auto-generates the BOM, part drawings (one per mark) and the item-wise assembly drawing, assigns marks, and shows a confidence flag on each value. The BOM stays a draft until Satya validates it.
- Each BOM line is mapped to the PO item, the approved drawing, the production (part) drawing and the indent line. There is no indent for an unmapped line ("Drawing mapping missing").
- Drawings show as links, attached automatically. There is no manual "add link" field. The PO copy, GTP, approved drawings and production drawings sit under PO documents. A link always opens the latest revision; older revisions are marked "Superseded".
- The party / department approved drawing is the client's document: it is linked, never generated.
- Every part drawing shows its approved drawing (Puja 01-12-2026, `src/lib/drawingmap/approvedRef.ts`): link key = the BOM line's Drawing No., master = Approved Drawing Library (one row per drawing no. + revision, sheet in S3; a newer revision supersedes the older, links show the latest approved only). No sheet = red "Approved drawing not available" on the part drawing / production card, and the daily plan is not released while a card has such an item unless an Admin overrides that card (reason, who, when logged). Forming items (flats, clamps, bent, large-radius; per-mark "needs forming" flag) get one first-off sample piece only; the verified blank length unlocks the batch and becomes the mark's cut length in the cutting plan.
- Common part codes (item 24, Puja 30-11): when part drawings are auto-created, the app compares geometry across all marks and orders. A part is identical only if section, steel grade, cut length, end cuts / notches, every hole (dia, position, pitch, edge distance), bends and weld preparation all match exactly. Identical parts get one part code and one part drawing; each mark refers to its part code (e.g. P-0231 used by SC-1 on the Lanarsy PO and CL-12 on the UPCL PO). The app only suggests the match; Satya confirms before parts are merged.
- A part code covers geometry only: finish (MS / galvanised), client mark and special stamping stay on the mark. If the drawing behind a mark is revised, that mark moves to a new part code; the others stay unchanged. Satya can undo a merge (split back to marks), with a log.

### Indent and RM
- Indent lengths are rounded up to the nearest 10 mm, with no own cutting margin. Aanchal supplies +20 to +30 mm; saw kerf is 3 mm per cut. Maximum bar length is 7 m, except full-length structural members over 7 m (single piece, no joints).
- No negative tolerance is accepted on any size. Standard bar length is 6 m.
- Supplier routing: any section Aanchal has quoted goes to Aanchal for all lengths (Rs 49.80/kg). Sections not quoted by Aanchal are local purchase through Avirup. Nothing is ordered to Sanjay Steel.
- RM receipt: enter the lots (section, length, nos). The app auto-maps them to the required pieces. Rejection is per size lot in totality, never individual bars. The scrap limit for accepting a re-planned short lot is 2%.
- Bars are reserved against BOM items at receipt. Unplanned bars show "Not to be cut".

### Production, inspection, dispatch
- Process steps per mark come from its drawing. Production starts by selecting section / bar length. Parallel job cards are allowed.
- Cutting, punching, drilling and bending are planned by part code, combining all marks and orders (one setup, better nesting, less scrap); the cutting plan and job card show the part code with the mark / PO split under it. From marking / stamping onwards it is by mark no.: pieces are allocated to marks and POs in delivery-date priority and stamped with the mark no.; galvanising, segregation, inspection, packing, dispatch and invoicing are tracked by mark and PO. Done / pending is shown at both levels (part code and mark).
- A daily production entry needs only machine name, section, cut length and pieces. Everything else is auto-mapped. No entry is allowed outside the cutting plan.
- Inspection call: a letter to the client plus the BOM, raised by Satya from the app, with Soumitra (techsupport@laserpowerinfra.com) and Puja always in cc.
- Home cockpit (Puja 01-12-2026, `/home`, `src/modules/cockpit`, forecast in `src/lib/cockpit/forecast.ts`): forecast completion = today + RM (supplier promised date on the issued indent, else default lead) + balance kg / actual average daily cutting output + galvanizing turnaround (average of past lots, else default) + inspection (3 working days' notice + visit) + dispatch; red if after the due date (PO delivery due, or DI date + DI alert days), amber within 3 days; red deliveries also become actions. Follow-ups are flagged after 2 working days without response since the last logged follow-up (`cockpit_followup_log`). Defaults in `cockpit_settings`, never constants. Legacy planned MT is summed after removing repeated planning lines (loader flags + same planning no / mark / pcs).
- QAP / QA (Puja 01-12-2026, `src/lib/qa`, `src/modules/qa`): steel make is "standard makes as per IS 2062" in every QAP. No QUARANTINE: a missing TC / NABL report / record / calibration is a "TO BE ARRANGED" flag (lot, job cards, order compliance view), never a production block; only hold points 4.1 (galvanising OUT) and 7.1 (dispatch) block. An inspection call cannot be raised while a flag is open on a lot holding a called mark or on the order; uploading the matching record closes the flag.

### Roles
- Production (Satya): shop-floor edits only; no money, rates, billing or dockets. Forced password change at first login.
- Admin: approvals (manual prices, finish confirmation, lot overrides, re-plan, gate overrides).
