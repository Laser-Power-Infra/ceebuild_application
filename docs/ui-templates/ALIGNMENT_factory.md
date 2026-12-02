# Alignment checklist – factory / quality screens vs Puja's UI templates rev 1

Source: `docs/ui-templates/Ceebuild_App_UI_Templates_and_Pending_02-12-2026_rev1.json` (screens SAT-01..SAT-06, FAC-01..FAC-05, QA-01 and `common_ui`). Built 02-12-2026 (r2). Status per template element: **done** / **partial** (what is missing) / **not done** (why).

## Routes

| Screen | Template route | Old route(s) – now redirect (query kept) | Sidebar |
|---|---|---|---|
| SAT-01 Summary | /factory/summary | /production/summary | Factory › Summary (Production role landing page) |
| SAT-02 Production – plan a stage | /factory/production | /production/stages | Factory › Production (stages) |
| SAT-03 Hourly production entry | /factory/entry | /factory/hourly | Factory › Hourly Machine Entry |
| SAT-04 QC | /factory/qc | /production/qc | Factory › QC |
| SAT-05 Can start now from stock | /factory/from-stock | /production/open-stock | Factory › Open stock – start now |
| SAT-06 Rework / modification | /factory/rework | /production/rework | Factory › Rework |
| FAC-01 Galvanising out / in | /factory/galvanising (+ /factory/galvanising/challans) | /execution/galvanising (+ /challans) | Factory › Galvanising Lots / Challans |
| FAC-02 RM inward | /factory/rm-inward | /stores/inward | Factory › RM Inward |
| FAC-03 Stores and issue | /factory/stores | /stores (/stores/traceability unchanged) | Factory › Stores |
| FAC-04 Maintenance | /factory/maintenance | – (same route) | Factory › Maintenance |
| FAC-05 Scrap | /factory/scrap | /stores/scrap | Factory › Scrap |
| QA-01 Lab and instruments | /quality/lab | /production/instruments | Quality › Lab & Instruments |

Route list, titles and Help text: `src/lib/ui/factoryScreens.ts` (checked against the template JSON in `tests/uiTemplate.test.ts`).

## common_ui – shared components (`src/components/ui/template/*`, rules in `src/lib/ui/template.ts`)

| common_ui element | Status | Where |
|---|---|---|
| Brand: Ceebuild logo; prints "Ceebuild Company (P) Ltd." only | done on the new prints | `/qc-print` (ITR / ITC / F-13), galvanising challan print; app shell logo unchanged |
| Units: kg and MT (1 decimal), Rs lakh on tiles, full on tables | done | `fmtKg`, `fmtMt`, `fmtKgMt`, `fmtLakh`, `fmtRs` |
| Tile: label, kg/MT, Rs (money roles), count | done | `TemplateTile` / `TemplateTiles` |
| Tile click filters the table; breadcrumb; Back resets | done | `TemplateTable` `tiles` + row `tags` (or controlled `tile`), `TemplateBreadcrumb` |
| Table: search box, column filters, sort, Export Excel, sticky header | done | `TemplateTable` (xlsx loaded on demand) |
| Table: row action button at row end | done | `TemplateTable` row `action` |
| Chat button (Ask Ceebuild) | done (existing) | `AssistantPanel` in OpsShell on every page |
| Right-click menu Read aloud / Ask about this / Explain this figure / Copy with source | existing app-wide behaviour, not changed here | `SpeakAsk` / assistant |
| Drawing links where a part / mark is shown | done where a screen shows a mark with its order | `DrawingLink` (`/api/generated-drawings/part?orderId=&mark=`) |
| Help (how-to for this page) | done | `TemplateHeader` / `PageHelp` |
| Report issue | done | `ReportIssueButton` → opens the Ask Ceebuild Report tab (`ceebuild:report-issue` event, existing feedback form) |
| Colours ok green / due amber / overdue-blocked red / info blue | done | `toneOf`, `dueTone`, `StatusPill`, tile / row tones |
| Mobile: factory screens on tablet / phone; tiles wrap; tables scroll horizontally | done | tiles `flex-wrap`, tables `overflow-auto`, headers wrap |

## SAT-01 Summary – /factory/summary

| Template element | Status | Where |
|---|---|---|
| Route /factory/summary (old /production/summary redirects) | done | `src/app/(ops)/factory/summary/page.tsx` |
| Roles production, admin | done (unchanged: `pageRequires('production.view')`) | page.tsx |
| Layout: top tabs Summary \| Production \| QC | done | `SatyaTabs` (tabs + "Can start now from stock" link) |
| Layout: horizontal tile tree, then section list | done | `SummaryPage.tsx` Stock card → Section list card |
| Level 0 tile "Total stock": kg | done (kg · MT) | `TemplateTile` via `tileOf()` |
| Level 0: Rs lakh | done (money roles only) | `tileOf()` rs → `fmtLakh` |
| Level 0: weighted avg Rs/kg (lot purchase rate) | done (money roles only) | tile `sub` |
| Level 1 tiles Uncut free / Uncut assigned / Cut assigned / Ready / For modification / Cut not assigned | done (kg, MT, Rs, count of lines; colours Ready green, For modification / Cut not assigned amber, Uncut free blue) | `GROUP_TONE`, group tile row |
| Level 2 party tiles under each group (kg, Rs) | done (+ count) | party tile row |
| Level 3 order tiles (opens directly if one order); free stock / unassigned offcuts straight to section list | done | order tile row; one-order party opens /factory/production?order= |
| Tile click filters the list, breadcrumb, Back | done (Total stock › group › party; Back = one level up) | `TemplateBreadcrumb` under the tile tree |
| Cards above list: Assigned kg, Ready kg, Divertible kg, Locked kg | done (kg + MT) | Section list card |
| Column Order | done (PO link + mark) | `SECTION_COLS` |
| Column Part code | done | `SECTION_COLS` |
| Column Section · length | done | `SECTION_COLS` |
| Column Pcs | done | `SECTION_COLS` |
| Column Kg | done | `SECTION_COLS` |
| Column Stage | done | `SECTION_COLS` |
| Column Marking (done/not) | done (Done / Not done for filter + export; pill shows "Marked x/y") | `markingDone()` |
| Column Can go to (orders with same part code) | done | `SECTION_COLS` |
| Column Status | done (green divertible / amber locked / blue free) | `statusTone()` |
| Column Action | done | row action at row end |
| Filter Divertible/Locked | done (All / Divertible / Locked in the table toolbar) | `TemplateTable` toolbar |
| Filter search | done (+ column filters, sort, Export Excel, sticky header) | `TemplateTable` |
| Row action "Request reassign (needs Puja approval)" | done (CUT_ASSIGNED rows with divertible pcs and a target order; modal sends to Puja) | `ReassignModal` |
| Row action "Open drawing" | done | `DrawingLink` (in-app part drawing of the mark) |
| Also: order progress strip – per order % and MT total / fabricated / galvanised / dispatched | done (TemplateTable, ready-not-offered ≥ vehicle load = amber row) | "Order progress" card |
| Also: inspection trigger list – every 20 MT ready and not offered → auto notice to Arpan, logged in order Execution plan | done (trigger runs on page load + button; list = execution plan log TemplateTable) | "Inspection trigger list & execution plan log" card |
| Also: 'Can start now from stock' list (SAT-05) | done (summary banner "X MT across N orders" → /factory/from-stock) | page.tsx `startNowTile()` + banner |
| common_ui Help / Report issue | done | `TemplateHeader` (FACTORY_SCREENS['SAT-01']) |
| common_ui drawing links | done | Action column |
| common_ui colours | done | tiles, pills, rows |
| common_ui tablet / phone | done (tiles wrap, tables scroll horizontally, page padding p-3 on phone) | |

## SAT-02 Production tab – plan a stage – /factory/production

| Template element | Status | Where |
|---|---|---|
| Route /factory/production (old /production/stages redirects); ?stage= opens a stage | done | `src/app/(ops)/factory/production/page.tsx` |
| Layout: stage pipeline tiles across the top; machines today; needs attention; plan a stage panel | done | `ProductionStagesPage.tsx` |
| Tiles Cutting, Holing, Bending, Welding, Marking, Stage inspection, Galvanising, Post-galvanising, Ready | done | pipeline `TemplateTile` row (wraps on phone) |
| Tile values: kg waiting | done (kg · MT) | tile kg |
| Tile values: no. of cards | done (open cards per stage) | `cardsByStage` |
| Tile click → breadcrumb + Back | done ("All stages › Plan <stage>") | `TemplateBreadcrumb` |
| Machines today columns Machine / Plan kg / Made kg / % / Operator | done (+ Capacity bar) | `MACHINE_COLS` TemplateTable |
| Machines today: Operator | partial – derived from the open stage cards on that machine; '–' when the machine has no open card (the daily plan does not store an operator per machine) | `operatorsByMachine` |
| Rule red below 70 % | done (red row + red %; threshold from Satya settings on the server) | machine rows tone |
| Needs attention: unvalidated drawings, open flags, reassign requests awaiting Puja, machines behind plan | done (server list unchanged, pills amber / red) | Needs attention card |
| Step: click stage tile | done | |
| Step: list shows ONLY what is ready (cutting: uncut assigned stock + 'From open stock' first; later stages: done at previous stage; galvanising: lots cleared at 4.1) | done (server `stagePlanData`; From open stock block first on Cutting) | `PlanStage` |
| Step: tick rows | done (tick + pcs in a TemplateTable with search / filters / export) | `READY_COLS`, `CUT_COLS` |
| Step: Add to production card | done (panel "Add to production card") | |
| Step: select Machine (filtered to stage, capacity bar amber > 85 % red > 100 %) | done (machines for the stage; bar + coloured % pill; levels from server) | |
| Step: Operator type In-house / Contractor + name | done | |
| Step: Create card (blocked without machine and operator) | done (button "Create card" disabled until rows, machine, operator (+ contractor / galvaniser) are given; lists what is missing) | `missing` |
| Card fields Card no., Order, Part code/mark, Section·length, Pcs, Kg, Stage, Machine, Operator, Drawing link, Planned date | done | "Production cards – all open lines" TemplateTable (`CARD_COLS`) |
| Record qty moves pieces to next stage; contractor card qty builds running bill | done (unchanged action; running bill shown on contractor cards) | `StageCardBox` (row action "Record qty" jumps to the card) |
| Phase 2: app proposes cards from capacity, section suitability and labour | not done – phase 2 in the template; noted in Help | `TemplateHeader` notes |
| common_ui Help / Report issue, drawing links, colours, phone | done | |

## SAT-03 Hourly production entry (Kalyan) – /factory/entry

Was /factory/hourly (redirects, filters kept). Page: `src/app/(ops)/factory/entry/page.tsx` → `src/modules/factory/ui/HourlyEntryPage.tsx`.

| Template element | Status | Where |
|---|---|---|
| Route /factory/entry, roles production-entry / production / admin | done | page moved; writes still gated by `production.edit` (there is no separate production-entry role in the app – Kalyan uses a Production login) |
| Layout: machine-wise list, one row per machine per hour | done | machine × hour grid (machine column sticky, scrolls horizontally on phone) |
| Field: Machine | done | grid row / entry dialog title |
| Field: Card no. (dropdown of open cards on that machine) | done | entry dialog "Card no." select = open stage cards of that machine (`hourlyGrid().openCards`); "Other / not on a card" keeps the typed job ref |
| Field: Pcs done this hour | done | entry dialog, wording as template |
| Field: Status Running / Idle | done | Running / Idle toggle |
| Field: Idle reason dropdown (no material, no operator, breakdown, power, no drawing, other + text) | done | reasons from the idle-reason master (Factory Settings, seeded list); OTHER needs the text; BREAKDOWN opens a ticket |
| Trigger: WhatsApp every hour to Kalyan with link | done (existing) | n8n `/api/n8n/hourly-check`; log table "Hourly WhatsApp log"; auto-send OFF = logged only |
| Button "No ongoing production" + reason | done | header button (today, latest due hour): saves Idle + reason for every machine without an entry |
| Sampling: after qty entry show N sample pieces (IS 2500 Pt 1 level II, QAP overrides) | done | after saving a Running entry with pcs, blue banner "check N sample pieces of P (pieces no. …)" from `previewSampleAction`; link "Enter readings" → /factory/dimension-checks |
| Sampling: enter dimension readings; marker dot (sample no. in record only) | done (existing) | Random dimension checks page (readings, dot required per sample); banner states the marker-dot rule |
| Escalation: no entry by +15 min → Satya; +60 min → Puja | done (r3 template partials, 02-12-2026) | scheduler job `hourly-escalation` (every 5 min, `src/modules/tmpl/server/hourlyEscalation.ts`): machines without an entry for a slot, slot end + `tmpl_settings.hourly_satya_min` (15) → Satya, + `hourly_puja_min` (60) → Puja; numbers in Factory Settings › Template settings; once per slot / level in `hourly_alert_log` (NO_ENTRY_SATYA / NO_ENTRY_PUJA); WhatsApp only with "hourly auto-send" ON |
| Tiles (common_ui): label + count, click filters | done | Running / Idle / Not entered tiles for the latest due hour filter the grid; breadcrumb + Back |
| Tables: search, column filters, sort, Excel, sticky header, row action at end | done | Tool life and Hourly WhatsApp log → TemplateTable; the machine × hour grid stays a grid (entry surface, not a list) |
| Help / Report issue | done | TemplateHeader |
| Colours | done | running green, idle amber, missing red; tool life OK / near end / over |
| Tablet / phone | done | header wraps, grid scrolls, dialog fields stack |

## SAT-04 QC tab – /factory/qc

Was /production/qc (redirects). Page: `src/app/(ops)/factory/qc/page.tsx` → `src/modules/satya/ui/QcPage.tsx`; data `src/modules/satya/server/qc.ts` (`qcOverview`); prints `src/app/qc-print/page.tsx`.

| Template element | Status | Where |
|---|---|---|
| Top tabs Summary / Production / QC | done | SatyaTabs (template routes) |
| Layout: order / project-wise and item / section-type-wise summary of checks and internal tests | done | order picker (All orders / one order) + "Summary of checks" table |
| Tile: Checks due | done | sampling check lines with checked < required (click filters the summary) |
| Tile: Checks done | done | sampling check lines complete (click filters) |
| Tile: NCRs open | done | open NCRs (F-10) of the live orders (click filters rows with NCR) |
| Tile: Flags 'TO BE ARRANGED' | done | all open flags (click filters rows with a flag) |
| Tile: Lots awaiting 4.1 release | partial | counts QAP orders whose 4.1 checkpoint is not released (order level – per fab lot release is on the compliance view); tile links there |
| Tile: Ready for inspection offer | partial | orders whose latest inspection notice is SENT / WOULD_SEND (+ kg); links to Summary progress |
| Table summary: Order, Item/section type, Stage, Samples required, Checked, Pass, NCR, Flag | done | TemplateTable; Item = sampled lot, Stage = check line; Pass = checked − open NCRs on that lot (readings-level pass/fail is in each record) |
| Table lots: RM lot/heat, TC route (mill/ref mill/NABL), Grade A/B/C, Chemical, Mechanical, Status | done | "RM lots – TC route and grade" TemplateTable (heats from mill TC, NABL when a NABL record exists, grade from `gradeLot` / manual grade) |
| Print: Internal Test Report (incl. chemical) PDF | done | `/qc-print?kind=itr&order=` print page (browser Save as PDF), calibrated instrument list included |
| Print: Client Internal TC PDF (only IS-conforming; flags never printed) | done | `/qc-print?kind=itc` – refused unless `itcStatus` allows; only clear heats; no flags |
| Print: F-13 inspection report page → PDF (auto-filled, inspector confirms; unverified lines omitted; no 'auto-filled' / 'not witnessed' text) | done | `/qc-print?kind=f13` – only checked lines, "Inspector (confirmed)" signature, no such wording |
| Action: Raise NCR | done | button → NCR register (Raise NCR) on the page |
| Action: Release 4.1 (hold point) | done (existing) | button → order compliance view (4.1 release per fab lot) |
| Action: Raise inspection call (blocked while any flag open; QAP orders only after client QAP approval) | partial | red "blocked (n flags open)" while flags are open, else link to the order's inspection calls; the QAP-approval block is enforced in the existing inspection-call flow, not re-checked here |
| Action: Email PDF | done (r3 template partials, 02-12-2026) | "QC summary (PDF)" (server-side pdf-lib, `/api/production/qc-summary-pdf?order=`) + "Email PDF" (`src/modules/tmpl/server/qcEmail.ts`): mail through the app helper n8n `ceebuild-send-mail`; `tmpl_settings.qc_email_auto_send` OFF by default = draft only, logged in `qc_email_sends` (PDF in S3) |
| Table common_ui (search, filters, sort, Excel, sticky header) | done | both tables |
| Help / Report issue | done | TemplateHeader |
| Colours | done | due amber, NCR red, grade A green / B amber / C red |

## SAT-05 Can start now from stock – /factory/from-stock

| Template element | Status | Where |
|---|---|---|
| Route /factory/from-stock (old /production/open-stock redirects) | done | `src/app/(ops)/factory/from-stock/page.tsx` |
| Layout: open (free) stock matched to open orders' uncovered BOM pieces | done | `OpenStockPage.tsx` |
| Home tile "Can start now from stock – X MT across N orders" | done (existing `StartNowTile` on Home, link now /factory/from-stock; also banner on SAT-01 and tab link in SatyaTabs) | |
| Column Order (priority) | done (High / Normal / Low from production priority, carried from the matcher) | `computeOpenStock()` priorityRank |
| Column Part/mark | done (+ drawing link) | `MATCH_COLS` |
| Column Section | done | |
| Column Required length × pcs | done | |
| Column Stock bar (line, length, pcs) | done (source kind + stock line label, length × bars) | |
| Column Cutting pattern | done (pcs per bar × cut length, + allowance per cut from Satya settings) | `piecesPerBar()` |
| Column Offcut | done (unused mm per bar) | |
| Column Kg | done | |
| Column Traceability grade | done (grade · heat + verification pending) | |
| Column TC/NABL flag | done (amber "NABL TEST TO BE ARRANGED" / green OK) | |
| Tiles (common_ui) | done – Free bars / Offcuts / Cut pieces / High priority / NABL to be arranged / Verification pending (kg, MT, count; click filters with breadcrumb + Back) | `TemplateTable` tiles |
| Action "Approve allocation (Puja: whole order or line-wise)" | done (r3 template partials, 02-12-2026) | whole order = the approval request (Approvals); line-wise = box "Approve allocation – whole order or line-wise" on /factory/from-stock (Admin): ticked lines applied via `applyAllocation`, the others rejected with the remark, request closed with "Line-wise" result (`src/modules/tmpl/server/openStockLines.ts`) |
| Action "Send to cutting plan" | done (opens /factory/production?stage=CUTTING&order=…, From open stock shown first) | row action |
| Rule: same section & grade; length ≥ cut + 3 mm per cut; best fit; common part codes | done (server matcher; allowance from settings, shown in text) | `lib/satya/openStock.ts` |
| Rule: re-run on every inward / new order / BOM revision / production entry | done (computed live on every visit) | |
| Rule: indent netted – covered lines show 'From stock' | done (existing approval flow) | |
| Rule: banner 'Stock as per app – physical verification pending' | done (shown while any matched line / cut piece is unverified) | top of page |
| Allocations waiting / approved, unassigned cut pieces | done (TemplateTables; verify action at row end) | |
| common_ui Help / Report issue, drawing links, colours, phone | done | |

## SAT-06 Rework / modification – /factory/rework

| Template element | Status | Where |
|---|---|---|
| Route /factory/rework (old /production/rework redirects) | done | `src/app/(ops)/factory/rework/page.tsx` |
| Layout: three lists Reassign-modify, Internal NCR rework, Client return | done | tabs worded as the template (`TEMPLATE_LIST`) |
| Column Ref | done | item no. (RWK-nnnn) + created by |
| Column Order | done | order link; reassign target + "awaiting Puja" under it |
| Column Mark | done | mark + part drawing link (`DrawingLink`) |
| Column Reason | done | derived: NCR no. + defect / client return order + reason / "Reassign to …" (`reworkTab` in `src/modules/rework/server/items.ts`); no separate reason field exists for reassign-modify (no schema change) |
| Column Qty | done | pieces |
| Column Kg | done | weight kg |
| Column Action | done | "What is to be done" (description) |
| Column Cost to order | done | money roles only; cost lines + total + Book cost form |
| Column Status | done | StatusPill (open amber, in progress blue, done green) |
| Row action at row end | done | Update column: status set, Approve reassignment (Admin), remove |
| Tiles (label + kg + Rs + count), click filters, breadcrumb + Back | done | TemplateTable tiles Open / In progress / Done / Awaiting Puja (kg, Rs money roles, count) |
| Search, column filters, sort, Export Excel, sticky header | done | TemplateTable (also the client-return orders table) |
| Help + Report issue | done | TemplateHeader (FACTORY_SCREENS SAT-06) |
| Colours ok/due/blocked/info | done | StatusPill + amber rows awaiting Puja |
| Tablet / phone | done | tiles wrap, table scrolls horizontally |

## FAC-01 Galvanising out / in – /factory/galvanising (+ /factory/galvanising/challans)

| Template element | Status | Where |
|---|---|---|
| Route /factory/galvanising (old /execution/galvanising and /challans redirect) | done | `src/app/(ops)/factory/galvanising/page.tsx`, `challans/page.tsx` |
| Layout: Out = lot from items cleared at 4.1; In = receipt against lot | done (r3 template partials, 02-12-2026) | one OUT challan = one lot G-nn; OUT items typed on the challan page are now checked against the 4.1 release (order-level, else fab-lot releases; marks required) – `assertOutItemsReleased` |
| Out: Lot G-nn (auto) | done (r3 template partials, 02-12-2026) | `galv_lot_nos`: OUT challans dated from `tmpl_settings.galv_lot_from` get prefix + running no. (G-01, G-02 …) in date order; shown on the lots table, challan list / header, Ask Ceebuild `@lot G-12` |
| Out: Orders in lot | done | "Orders in lot" column (lots table), Order column (challans) |
| Out: Items (section type → size → length or mark) | done | "Items" table on the OUT challan (type, size, length, mark + drawing link, pcs, kg) and the add-items grid |
| Out: Pcs | done | items table / print |
| Out: Black weight (outside weighbridge slip) | done | Weighbridge (outside) tile + form (weighbridge, slip no.) |
| Out: Zinc issued (zinc norm by thickness) | done | Zinc norm tile, "Zinc sent on this challan" (zinc ledger), zinc norm master table |
| Out: Vehicle (own V-01 1.5 MT, max 2 trips/day, or hired) | done (r3 template partials, 02-12-2026) | own vehicle tick refused above `tmpl_settings.own_vehicle_max_trips_day` (2) own trips that day; pill "Own vehicle n/2 trip(s)" on the challan |
| Out: Challan print (material + zinc on same challan) | done | "Print challan (material + zinc)" on the OUT challan (`src/modules/stores/ui/ChallanPrintButton.tsx`, Ceebuild Company (P) Ltd. only, no client names) |
| In: Select lot | done | "Link a trip (IN challan) to its lot(s)" + Propose split |
| In: section type → size → length; OR search by mark; mixed allowed | partial | "Still at the galvaniser" tree (type → size → length, only items sent) + search by mark + mixed tick; the receive grid lists all open lines of the galvaniser rather than drilling level by level |
| In: Enter pcs received (sent vs received) | done | Receive grid (balance vs pcs received), tree shows sent / received / balance |
| In: Galvanised weight (weighbridge) | done | weighbridge form on the IN challan; galv kg per lot link |
| In: Sampled DFT / adhesion / visual on auto sample size; marker dot | done (r3 template partials, 02-12-2026) | sample checks card + "Marker dot put on every sampled piece" (pcs, colour; sample no. only in the record) in `galv_sample_markers`; pill on the IN challan |
| In: Auto segregation by order | done (existing) | IN items carry the order of their OUT item; "mixed" set automatically |
| Flag: piece short | done | flag pill on the IN challan (pieces sent not yet received) |
| Flag: weight outside pick-up band | done (r3 template partials, 02-12-2026) | weighbridge pill as before + "Pick-up x % (band a–b %)" from linked trips (galv − black) / black vs norm % (lot contract %, else zinc norm / black) ± `tmpl_settings.galv_pickup_band_pct` (1.0 seeded – Puja to confirm) – red outside |
| Flag: zinc vs norm > 0.5 % | done (r3 template partials, 02-12-2026) | pill red above `tmpl_settings.zinc_norm_tol_pct` (0.5) |
| Tiles (kg + count) with click filter, breadcrumb + Back | done | lots: Open / At galvaniser / Part returned / Returned / Over returned / Zinc above contract %; challans: Out / In / Weighbridge not entered / Own vehicle |
| Table common_ui (search, filters, sort, Excel, sticky header, row action at end) | done | lots table (Trips action), challans list (Open / print, Receive / sample), OUT items |
| Help + Report issue | done | TemplateHeader on both pages |
| Colours | done | Badge / StatusPill, red rows for over-returned / zinc above contract |

## FAC-02 RM inward – /factory/rm-inward

| Template element | Status | Where |
|---|---|---|
| Route /factory/rm-inward (old /stores/inward redirects) | done | `src/app/(ops)/factory/rm-inward/page.tsx` |
| Layout: Vendor → open PO → section/length rows | done (existing) | Inward entry tab: vendor pick → one card per open PO → rows |
| Field Vendor | done | |
| Field PO (open) | done | open PO cards (issued indent lines ordered to the vendor with a balance) |
| Field Section | done | |
| Field Length | done | "Length (ordered)" + "Length measured (mm)" |
| Field Pcs | done | "Pcs received" |
| Field Weight (weighbridge) | done | "Weight (weighbridge) kg"; receipts list shows weight kg per receipt |
| Field Heat no. (read by AI from TC upload) | done (r3 template partials, 02-12-2026) | after "Read with AI" on a TC the heat nos go into the receipt lots without one (matched by section, or the only heat on the TC; ambiguous lots left) – `fillHeatsFromTc`; "Fill from TC" link on Receipts & notes; never overwrites a typed heat no. |
| Field TC upload | done | "TC upload / Mill TCs" button in the header + TC column per receipt (Add TC) |
| Field Incoming checklist (IS auto check boxes) | done (existing) | Incoming checklist tab per receipt |
| Rule: no rejection at factory – Puja decides | done | rules banner + "Puja decides (lots)" tab |
| Rule: WhatsApp to vendor on every receipt, no client names | done (existing) | receipt note per receipt (Receipt note column, Queue note) |
| Rule: TC flags internal; corrected mill TC auto-approves if clerical only | done (existing) | Mill TCs (`src/modules/stores/server/inward.ts` corrected TC); rule shown in the banner |
| Rule: open-market purchase – arrange NABL TC attached to order | done (r3 template partials, 02-12-2026) | Receipts & notes column "Open market / NABL TC" (tick + status to be arranged / attached / not needed + report no.), tile "Open market – NABL TC to be arranged" (`rm_receipt_nabl`) |
| Tiles with click filter | done | receipts: Lots – Puja decides / TC not uploaded / Checklist open / Complaint (count + kg) |
| Table common_ui | done | Receipts & notes and Puja decides lists as TemplateTable (row action at end) |
| Help + Report issue | done | TemplateHeader |
| Colours | done | note / complaint / Puja pills, amber rows awaiting Puja |

## FAC-03 Stores and issue – /factory/stores

| Template element | Status | Where |
|---|---|---|
| Route /factory/stores (old /stores redirects; /stores/traceability unchanged) | done | `src/app/(ops)/factory/stores/page.tsx` |
| Layout: stores master (248 items) | done (existing) | Items & min stock tab (all active items, TemplateTable) |
| Min stock proposed by Satya → Puja approves | done (existing) | Propose / Approve / Reject at the row end; tile "Min proposed – awaiting Puja" |
| Issue against machine / card | done | Issue tab |
| Tile Below min | done | page tile (count, red) → Reorder list; also an Items tile filter |
| Tile Issued today | done | page tile (count + item names) → Issue tab |
| Tile Pending indents | done (r3 template partials, 02-12-2026) | stores indent register `stores_indents` (tab "Stores indents (pending)"): raise from the Reorder list (suggested qty net of open indents) or by hand, RAISED → ORDERED → RECEIVED / CANCELLED, received = stores purchase inward since raised, past required date red; tile = open indents |
| Issue field Item | done | |
| Issue field Qty | done | |
| Issue field Machine | done | machine shown by code in the moves list |
| Issue field Card | done | open stage cards offered as a list (`openCardChoices`), free text allowed |
| Issue field Issued to | done | |
| Table common_ui | done | items, moves (issue / inward), reorder, complaints as TemplateTable; Admin outbox stays a plain table |
| Help + Report issue | done | TemplateHeader |
| Colours | done | below-min rows red, proposals amber, complaints overdue red |
| Money | done | last rate only for money roles (value not sent to the browser otherwise) |

## FAC-04 Maintenance – /factory/maintenance

Same route as before. `src/modules/factory/ui/MaintenancePage.tsx`; outcome table `maintenance_line_outcomes` (migration 20261203140000_factory_ui_templates).

| Template element | Status | Where |
|---|---|---|
| Layout: daily job card to maintenance person from PM templates; breakdown tickets | done | job card (generated from PM templates + open tickets), ticket list, PM templates |
| Job card: Task | done | column Task |
| Job card: Machine | done | column Machine |
| Job card: Planned time | done | column "Planned time (min)" (= PM template standard minutes) |
| Job card: Start | done | Start button / column |
| Job card: End (time taken → efficiency) | done | "End – done" button; columns Time taken + Efficiency % (red < 70 %, amber < 100 %); card and month efficiency line |
| Job card: Done / Not done + remark | done | new "Not done" action (remark required) + remark on End; status pill Done / Not done / In progress / Open |
| Job card: Photo | done | "add" (camera on phone) per line → S3, link "photo" (`jobLinePhotoAction`) |
| Tiles + click filter | done | Open / Done / Not done / Breakdown tasks with counts, breadcrumb + Back |
| Tables common_ui | done | job card, tickets, PM templates → TemplateTable |
| Help / Report issue | done | TemplateHeader |
| Tablet / phone | done | tiles wrap, tables scroll |

## FAC-05 Scrap – /factory/scrap

| Template element | Status | Where |
|---|---|---|
| Route /factory/scrap (old /stores/scrap redirects) | done | `src/app/(ops)/factory/scrap/page.tsx` |
| Layout: auto from cuts (remnant < 300 mm) | done | "Book scrap from cuts"; the limit is Planning Settings min. usable offcut (shown in the sub line, not a constant) |
| Square bar pieces never scrap → GMD keyway bin | done (existing) | auto booking skips square bar; manual scrap / sale refuse it; rule in the sub line |
| Trigger: weekly or at 1.5 MT – Hindi WhatsApp voice note to Rakhi ma'am "X kg ready for sale" | done (existing) | n8n /api/n8n/scrap-voice; trigger banner + "Voice note to Rakhi ma'am" tile (due / auto-send / number), threshold from Stores settings |
| Tiles (kg / MT, Rs for money, count) | done | Scrap ready (yard), Booked, Auto from cuts, Sold (Rs for money roles), Voice note |
| Tile click filters | done | entries table tiles Auto from cuts / Manual |
| Table common_ui | done | entries, sales, voice-note log as TemplateTable |
| Help + Report issue | done | TemplateHeader |
| Colours | done | yard tile amber when threshold reached, sold green |

## QA-01 Lab and instruments – /quality/lab

Was /production/instruments (redirects). `src/modules/factory/ui/LabInstrumentsPage.tsx`.

| Template element | Status | Where |
|---|---|---|
| Layout: instrument master + calibration | done | table + add / edit dialog (existing) |
| Column Ceebuild Sl. No. | done | |
| Column Instrument | done | name (ID no.) |
| Column Make | done | |
| Column Maker serial | done | |
| Column Range/least count (type-specific) | done | type specs in the dialog |
| Column Last calibrated | done | |
| Column Next due | done | with "alert from" date |
| Column Certificate (validated vs spec) | done | certificate link + "matches / does NOT meet specs / incomplete" |
| Column Status | done | Calibrated / Due / Overdue / Awaiting Puja / Not in use |
| Rule: due-date trigger with lead time | done (existing) | lead days per instrument / Factory Settings |
| Rule: expired instrument cannot be selected in any test | done (existing) | QA record + dimension-check instrument pickers refuse out-of-calibration instruments (Admin override logged) |
| Rule: add instrument needs Puja approval | done (existing) | new instrument = PENDING until approved (Approval Requests); button reads "Add instrument (Puja approves)" |
| Rule: calibrated instrument list prints in every test report | done | CalibratedInstrumentsBlock on QA formats and the new QC prints |
| Test manual: lot-wise EN / HI / BN with read-aloud | done (existing) | header link → /factory/lot-test-manual |
| Tiles + click filter | done | Calibrated / Due / Expired / Awaiting Puja / Certificate not matching spec |
| Table common_ui | done | TemplateTable |
| Help / Report issue | done | TemplateHeader |
