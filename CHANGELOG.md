# Changelog

Short change notes per task: what changed, which screens, how to test. Newest first.

### BOM chip on every page with an order (10-12-2026)
- Puja: "The BOM visibility and link on all pages of the app is mandatory." Every screen that names an order or its work now shows one chip with the order's latest BOM: **No BOM** (red) · **BOM draft – N issues** (amber; "to validate" when 0) · **BOM ✓ validated by <name> <date>** (green) · **BOM ✓ override (Admin)** (green with an "A" mark). Hover = revision (R0 = first upload …) + file / sheet / uploaded by; click = `/orders/<id>?tab=bom` (the latest BOM). Issues = rows with a check flag, the same count as "Rows with issues" on the BOM tab.
- One read for all orders on a screen: server pages call `bomStatusFor(ids)`; client lists batch every chip shown at the same moment into one `bomStatusAction` call (cached 1 min, re-read after a validation on the order page / receipt plan). A failed read shows "BOM –", never "No BOM". No money in the chip.
- Screens: Orders (cards + table column), order page header, Pending orders, Home order board, Full cockpit (deliveries at risk, red orders, order board), Production plan & machines (Orders on machines / release cards, Master plan, Next 5 days + shop plan, BOM & drawings, Section release steps 1–3, RM receipt & cutting plan lots, receipt plan), Today on the floor (/plan), job card print (`/job-card/<id>`: text "BOM: <status> (<rev>)" right after the MC line in print, chip on screen), production card PDF (one text line right after the MC line), Stage entry (lines, waiting cut pieces, entry log), Production entry (/production/daily), Indent lines to approve, RM indents, RM inward (receipts, draft-indent reasons), Stock (rows reserved to an order), Galvanising lots + entry log, Inspection (offer, TC, QAP, report), Packing & weight lists, Dispatch & billing, Dispatch / execution / billing registers, Drawing & QAP approvals, Order set-up list, Orders overview, Factory summary, QC (order-wise), Start from stock, Outside job work, Order trace.
- Code: src/lib/bom/chip.ts, src/lib/bom/statusDb.ts, src/components/BomChip.tsx, src/app/actions/bomStatus.ts; job card print data carries the order id; entry lines carry `orderId`. Tests: tests/bomChip.test.ts. Rule book 203. No migration.
- How to test: open Orders – each card / row shows its chip; an order without an upload is red "No BOM"; a draft with flagged rows amber "BOM draft – N issues"; validate it on the BOM tab → the header chip turns green "BOM ✓ validated by <you> <today>"; an Admin validation with a note shows "BOM ✓ override (Admin)". Click any chip → the order's BOM tab. Print a job card → "BOM: …" line, no link; download a production card PDF → "BOM: OK validated …" line under the "MC: …" line.

### Stage-wise priority – P1 marks first at every stage, up to dispatch (10-12-2026, Puja – backlog 3.9)
- Puja 08-12-2026: "against the offer already submitted to lanarsy the priority will be marked as 1"; "stage wise priority marking will also be reqd". The mark priority (P1 … P5, order page › Mark priority) now covers every stage: cutting, punching / drilling (holing), notching, bending, welding, annealing, threading, marking / numbering, **galvanising OUT, inspection call, packing, dispatch**. Admin sets it for all stages or one stage, with a reason (edit_logs, unchanged).
- One rule everywhere (`stagePriority` / `sortStageRows`): the mark's priority for this stage, else its all-stages priority (marks offered to the client in the first supply = P1, e.g. Lanarsy PO 112), else the order priority set by Admin (High / Normal / Low), else the order priority from the delivery forecast; then the due date; the list's own order last. A stage priority beats the all-stages one at that stage, also when it is lower (P1 everywhere but P3 at packing).
- Screens sorted, with a red "P1" badge next to the mark (tooltip says why): Daily plan / cutting optimizer (unchanged rule, now the shared comparator), Machine plan – next 5 days (orders of a cell with P1 marks first, badge per mark), Stage entry (lines, cards, cut pieces waiting for the stage), Galvanising OUT pick list (Factory › Galvanising, "+ Add entry"), new inspection call mark list (P1 first; the call lines keep the BOM order), packing lists made from a DI / dispatch (inspected marks P1 first; badge on every packing / dispatch list line). Least wastage still rules the bars: priority decides which pieces go first, the left-over of each bar is best-filled across orders (planBars, test added).
- The order priority forecast is kept 5 minutes on the server (the lists read it on every load).
- No migration (mark_stage_priority.stage is free text; 20261214140000_mark_stage_priority must be applied as before).
- Code: src/lib/planning/stagePriority.ts (new, pure), src/lib/planning/markPriority.ts (stages + aliases), src/modules/production/server/stagePriority.ts (stagePriorityCtx), src/modules/production/server/priority.ts (forecast cache), dailyPlan.ts (sortOpen), machineDays.ts (sortItems, cell prio), production/server/dailyPlan.ts (entryLines, stageCards, cutWaiting), registers/server/galvReady.ts + GalvEntryPane, inspection/server/calls.ts + InspectionCallsPanel, packing/server.ts + PackingListsPage, MarkPriorityBadge (PriorityBadge title, MarksWithPriority), MarkPriorityBox text. Rule book #204. Tests: tests/stagePriority.test.ts, tests/markPriority.test.ts.
- How to test: order Lanarsy PO 112 › Mark priority – the first-supply marks show P1 (All stages); set CL-12 on a UPCL order to P2 at "Galvanising OUT". Factory › Galvanising › + Add entry: the Lanarsy P1 marks are on top with the badge, CL-12 next, then the other orders by High / Normal / Low. Order › Inspection › New call: P1 marks first. Make a packing list from a DI: P1 marks first. Next 5 days: click a cell – P1 marks carry the badge.

### Traceability / Audit trail 404 – every menu link checked, material trail (10-12-2026, backlog 3.2)
- Root cause of the 404: both pages exist (/stores/traceability, /admin/audit) but were on the spec-only HIDE list (src/lib/moduleVisibility.ts), so the proxy rewrote them to the hidden-module 404 on the server. Taken off the list on 09-12-2026 (commit 2d7ebe0e, live with that deploy); the backlog row was not updated.
- New check tests/menuRoutes.test.ts: walks every link of the left panel (screen buttons, SUB_NAV items, page tabs) and asserts a src/app page serves it (route groups, [id] / catch-all segments, query strings handled); then, per login role (Admin, Management, User, Viewer, Execution, Factory, QC, Purchase, Accounts), that every link the role sees opens for it: not on the HIDE list, no page `pageRequires` the role lacks (404), not sent home by the proxy (page capability, role view, role menu). No missing route was found; one role link was broken: Purchase › Indents › RM purchase plan (/planning/purchase + its 6 tabs) needed po.view, which the Purchase role does not have, so the proxy sent the purchaser home. New capability purchasePlan.view (office roles + Purchase; client PO money still behind money.view) on the page, the proxy rule and its three read actions.
- Page search (header search): lists only pages the login can open (hrefOpensFor in src/lib/ui/menuAccess.ts) – e.g. the Factory login searching "audit" gets "Who entered what", not the Admin "Audit trail" it cannot open.
- Factory › Stock › Traceability: new tab "Material trail (heat no. / lot / mark / PO)" (/stores/traceability?tab=trail; the header search's heat-no. link opens it). Search a heat no., "lot #12", receipt / invoice no., mark or PO no. → 1 RM lots received (receipt, supplier / invoice, order, section, heat no., bars × length, kg, decision, mill TC on file / TO BE ARRANGED) → 2 bars to orders (lot allocations) → 3 marks with pieces made per stage (cutting first, cards, entry dates) → 4 galvanising challan lines → 5 inspection call lines (offered / accepted, MICC) → 6 dispatches by mark (dispatch packing lists). A mark comes from the cutting entry naming the lot (green), else "Assumed – lot allocated / received on the order (same section)" (amber). Existing tables only, no migration.
- Audit trail (/admin/audit) unchanged: change log of edit_logs filterable by table / record / field / user / dates (old → new, who, when), logs.view.
- Code: tests/menuRoutes.test.ts, src/lib/ui/menuAccess.ts (hrefOpensFor), src/app/(ops)/search/page.tsx, src/lib/auth/permissions.ts (purchasePlan.view), src/app/(ops)/planning/purchase/page.tsx, src/app/actions/orderExec.ts + purchaseExtras.ts, src/lib/stores/materialTrail.ts (pure, tests/materialTrail.test.ts), src/modules/stores/server/materialTrail.ts, src/app/(ops)/stores/traceability/page.tsx, PAGE_TABS in src/lib/ui/hubNav.ts. Rule book 205 (rule 103 note updated). No migration.
- How to test: Admin → Factory › Stock › Traceability and Admin › Audit trail open; Traceability › Material trail, type a heat no. of a received lot (or "lot #<id>", or a mark like SC-1, or a Lanarsy / UPCL PO no.) → the six parts fill; Purchase login → Indents › RM purchase plan opens (no "denied" redirect); Factory login → search "audit" lists only "Who entered what".

### Part drawings made by themselves once RM is indented / received (10-12-2026, backlog 1.9, Puja 08/09-12-2026)
- Triggers (after the save has committed, in the background – a failure never breaks the indent / PO / receipt / stock / BOM save): indent issued; PO placed on indent lines (Tally PO no., mail PO, "Ordered to" a supplier / local purchase by a person); a received lot allocated to an order (lot allocation rebuild or re-allocation by hand); stock allocated (request), approved, or store bars assigned to an order; BOM confirmed (✓ Correct); RM received. Each runs only the order(s) it is about. Daily safety net: scheduler job `part-drawings-auto` (06:50) for every order in the RM scope.
- Same rules and generators as the Maintenance job PART_DRAWINGS_1012: order live and in the RM scope (`loadRmScope`); item-wise assembly drawings only where views are tagged on the client's approved sheets; part drawings wait for the client's approval of the assembly drawing; a mark with a current drawing is never drawn again; section / cut length / hole pattern missing = "cannot generate" with the reason (standard IS end holes never assumed here); no AI. One order at a time, never the same order twice at once.
- Each run that makes a drawing writes edit_logs by `system:auto-part-drawings`; the one "Validate part drawings of <PO>: N marks" task for Satya is created when none is open or refreshed (count) – never a second. A repeat run makes and writes nothing.
- Order › Drawings & mapping: one status line "Auto part drawings: last run <date> (trigger) · generated N · cannot generate M (reasons)". The manual "Generate missing production drawings" button is unchanged. The RM receipt hook of 09-12 (rule 177) now goes through this path.
- Migration 20261216130500_part_drawings_auto (additive, IF NOT EXISTS; Admin › Maintenance): table order_auto_part_drawings (status line) + scheduled_jobs row part-drawings-auto. Before it the triggers already work; the status line says the migration is pending.
- Code: src/lib/drawingmap/autoPartDrawings.ts (pure), src/modules/drawingmap/server/autoPartDrawings.ts + autoPartDrawingsHook.ts, hooks in rm/server/indents.ts, purchase/server/section.ts + mailPo.ts, rm/server/lotAllocations.ts, satya/server/openStock.ts + assign.ts, bom/server/mutations.ts, rm/server/receiptDrawings.ts; `loadRmScope({ orderIds })`; scheduler jobs.ts; AutoPartDrawingsLine on MappingTab. Tests: tests/autoPartDrawings.test.ts. Rule book 206.
- How to test: apply the migration; issue the indent of a Lanarsy / UPCL order (or record its Tally PO) → after a few seconds the order's Drawings & mapping tab shows "Auto part drawings: last run … (indent issued) · generated N · cannot generate M (…)", the new part drawings are in Drawing Validation and Satya's My tasks has one "Validate part drawings of <PO>" task; issue / save again → nothing new, still one task. Admin › Scheduler → part-drawings-auto "Run now" gives the per-order summary.

### Part drawings copied from OZ26826-003 to the 33-set order – "the updated one" (10-12-2026, Puja)
- Admin › Maintenance job PART_DRG_COPY_1012, box `from=<PO>; to=<PO>` (orders matched by PO key, any spelling; empty = from=OZ26826-003; to=PO AWAITED – ADV-33SETS). Generic: any two orders of the same design.
- "The updated one" (source): only the source mark's CURRENT part drawing (newest CURRENT file / drawing-capture drawing, not superseded) and only when the mark's newest factory validation is VALIDATED on that drawing (the production gate's rule), no change request / client query is open on it, and its validated cut length / section equal the source's latest BOM line (a drawing still at Rev 1 – M1 1150 – against a Rev 2 BOM at 1450 is not). Geometry = Satya's validated drawing data (section, length, holes, bends), else the validated sheet's stored model. Anything else = sheet "Source not final" with the reason (not validated / pending / change requested, the validated drawing superseded on <date> – "after the target BOM date" when so, older BOM length, no drawing data).
- Per mark of the target's latest BOM (bought-out left out): copied only when the same mark is on the source's latest BOM with the same section key, the same cut length (exact; "length differs: source X / target Y"), the same drawing no. when both lines carry one, nothing open on the target mark and the assembly-drawing gate free. A target mark with its own current validated drawing is never overwritten; a target mark without a source (Rev 3 hinge parts) = "no source – generate / capture holes", left alone.
- Apply, per copied mark: (1) a part drawing CB/<target docket>/PD/P-<mark> (rev 0, else the next) re-drawn for the target order – target PO / client / project in the title block, target BOM line qty / sets, source geometry + slots / notches / welds; the model is checked before filing and a sheet naming the source PO anywhere is not filed (report says why); (2) a VALIDATED factory validation on it with the copied data, remark "Validated via OZ26826-003 <drawing no.> rev <r> (copy) – by <validator> <date>", by "<validator> (copy)" – the production card releases and the cards print hole count + dia (part drawing data); (3) feature rows of the source's item BOM copied to the target's item BOM (approved-drawing rows are shared by drawing no.; a target item BOM with its own rows is kept); (4) a target client-BOM line without a drawing no. gets the source's approved drawing no. (RDSS/ASSAM/22); title block shows it by the approved-drawing rules (sheet / letter / red "not available"); (5) the target's draft drawing of the mark – or a sheet linked from another PO (ORDER29_DRAWINGS_0912 links name OZ26826-003) – is superseded and kept (a batch sheet only when every mark on it got a copy; its other marks keep it); older validations of the mark superseded; (6) the marks go into Satya's single open "Validate part drawings of <PO>" task as "Confirm copies …" (a task is created only when none is open – never a second).
- Report sheets: Summary, Copied (mark, section, length, source drawing no. / rev / validated by / on, holes, target drawing no. / rev, approved drawing, BOM line drawing no., feature rows, supersedes), Not copied (reason), Source not final, No source in from-order, Tasks (+ Target files superseded, Errors). No AI call.
- Undo: copied drawing files, copy validations and copied feature rows deleted; drawing files / drawing-capture drawings / validations the run superseded current again (from the run's copy); BOM line drawing nos. back; the run's task deleted or the task text it extended restored. PDFs stay in S3.
- Code: src/lib/drawingmap/partDrawingCopy.ts (pure: sourceVerdict, matchMark, copyPartModel, titleBlockCheck, nextCopyRevision, copyRemark), src/modules/maintenance/server/jobPartDrawingCopy.ts, JOBS + Undo in src/modules/maintenance/server/maintenance.ts. Tests: tests/partDrawingCopy.test.ts. Rule book 207. No migration.
- How to test: dry run PART_DRG_COPY_1012 with the box empty → Summary names both orders / BOMs; Copied lists the marks of BOM #52 with the OZ26826-003 drawing they come from; M1 / M2 appear under Copied only if OZ26826-003's validated drawings carry 1450 (else "Source not final – validated cut length 1150 ≠ …"); A1-KIT / A1-KIT2 / K1 under "No source" or "Source not final". Apply → order PO AWAITED – ADV-33SETS › Drawing Validation shows the marks "Validated" with the copy remark; open a copy – title block PO AWAITED – ADV-33SETS, holes as on OZ26826-003; Satya's My tasks has one "Validate part drawings of PO AWAITED – ADV-33SETS" with the "Confirm copies" line. Undo → back as before.

### Assam 300 NB pipe order – search report, then book (10-12-2026, Puja 08/09-12-2026, backlog 4.1)
- Admin › Maintenance job ASSAM_PIPE_REPORT_1012 (AIIB BA26Y-00001 / BD26Y-00001, balance 38 nos GI pipe 300 NB × 5,500 mm, 38 pipes in store).
- Dry run = search report only, nothing written. Sheets: Summary · Orders (PO no., party, state, project, docket, status, how found, 300 NB pipe lines, ordered / billed / open Nos) · Tally sales (invoice no., date, ref, item, qty, unit, Nos, kg billed or standard kg, rate, value, linked order) · Tally DN SO receipts · Documents and mail (PO copies, PO intakes, order mail threads, enquiries, dockets with a GI pipe line, offers sent, past register orders / dispatches, planning register lines) · Supplied & balance (PO qty − Tally invoices, Tally SO pending, Puja's 38, verdict) · Store stock (300 NB rows: free / reserved / held / other length, what would be allocated) · Book preview · To confirm.
- Apply only with `book=true` in the box and one clear target: the live order holding the balance, else a new order "PO AWAITED – ADV-300NB-38" on the offer docket (the one Laser · Assam docket with a GI pipe line, or `docket=CEE-…` in the box; CEE-000547 is the duplicate draft of 08-12 and is never picked) – item / rate from the offer line (rate blank when none), state Assam from the docket / the ref orders, qty 38 – plus ONE STOCK_ALLOCATION request for the 38 pipes, reason "Puja decides – …" (never auto-approved; her Approve reserves the pipes to IND-<order>-STOCK). Several orders / dockets, a balance other than 38, no state, fewer than 38 free pipes = "To confirm", nothing written for it. Inspection offered / ready is not marked by the job.
- Undo: the pending request, its allocation lines and plan log, and the booked order (kept if Puja decided the allocation since); an enquiry marked Won by the booking stays.
- Code: src/lib/orders/assamPipe.ts (pure), src/modules/maintenance/server/jobAssamPipe1012.ts, JOBS + Undo in src/modules/maintenance/server/maintenance.ts. Tests: tests/assamPipe.test.ts. Rule book 208. No migration.
- How to test: Admin › Maintenance › ASSAM_PIPE_REPORT_1012 › Dry run → read Orders / Supplied & balance / Store stock / To confirm; if the offer docket is not found, type `docket=CEE-…`; then Apply with `book=true` → the order (or the existing one) and Approvals shows "Allocate open stock to an order" for 38 pipes, "Puja decides".

### Production card: no QR codes on the printed card (10-12-2026, Puja)
- Card PDF (Factory › Daily Plan › print / Print cards): the card QR next to the card no. and the QR sheet (one QR per mark) are removed; the card no. stays in large type. Approved-by-letter note now says "see the approval register".
- Code: src/modules/production/server/cardPdf.ts. The on-screen card keeps its per-line QR button.
- How to test: print a card – page 1 has no QR, no QR page follows; part drawings / approved drawings still appended.

### Part drawings for every order with RM ordered / in stock (10-12-2026, Puja)
- Admin › Maintenance job PART_DRAWINGS_1012. Scope: live orders (not cancelled / superseded / short-closed / closed / supply history) with (a) RM ordered – an ISSUED indent line or a PO on an indent line (LEGACY / CANCELLED indents left out), (b) received lots allocated to them (rm_lot_allocations, lot not rejected) or (c) stock reserved / allocated (stock_allocations PENDING / APPROVED – free bars, offcuts, cut pieces – and store bars reserved for one of their indents). Sheet "Orders in scope (why)" gives the reason per order.
- Dry run (nothing written), per mark of the latest BOM (draft or validated): part drawing on file (drawing no. / rev / page; older ones counted as superseded), validated vs the approved sheet (factory validation of the CURRENT drawing), approved drawing link (library row with sheet, approved by letter – sheet not uploaded, or not available), assembly drawing (AD-<prefix> approved / not, drawing capture, item drawing), common part code (suggested = Satya to confirm, never merged), action.
- Apply, with the app's own generators only: (1) item-wise assembly drawings where missing AND views are tagged on the client's approved sheets (generateAssemblyDrawings – a prefix without tagged views = "cannot generate"); (2) the missing part drawings, one per mark (generateMissingPartDrawings, one sheet per order – the assembly-drawing approval gate applies); a mark with a current drawing is never drawn again; a mark without section / cut length / mark no., or a bolted mark whose holes are not captured, = "cannot generate – <what is missing>" (box `standardHoles=true` allows Puja's 08-12-2026 standard IS end holes, FOR APPROVAL); (3) one task per order for Satya "Validate part drawings of <PO>: N marks" (admin_tasks source PART_DRAWING_VALIDATE, My tasks › To do – Open goes to the order's part drawings to validate), never a second open one. No AI call (the generation path makes none); the AI calls logged in the app during the run are counted in the Summary.
- Box: `po=<PO>|<PO>` limits the run to those orders; `standardHoles=true` as above.
- Report sheets: Summary, Orders in scope (why), Per order (marks / with part drg / generated or to generate / cannot / waits / validated / to validate / approved drg missing / assembly drawings / task), Marks, Generated (PO, mark, drawing no.), Cannot generate (reason), Approved drawing missing, Assembly drawings, Tasks created (+ Errors).
- Undo: drawing files made by the run deleted (rows they superseded current again), BOM line assembly prefix / part no. / supply hold set by the assembly step back from the run's copy, open tasks of the run deleted; PDFs stay in S3.
- Code: src/lib/drawingmap/partDrawingsJob.ts (pure), src/modules/maintenance/server/jobPartDrawings1012.ts, JOBS + Undo in src/modules/maintenance/server/maintenance.ts, My tasks link (src/app/(ops)/my-tasks/page.tsx). Tests: tests/partDrawingsJob.test.ts. Rule book 198. No migration.
- How to test: dry run PART_DRAWINGS_1012 (or `po=` one Lanarsy / UPCL PO) → Orders in scope lists the reason; Marks shows each mark's drawing / validation / approved link; apply → Generated lists the new drawing nos., the order's Drawing Validation shows them "FOR FACTORY VALIDATION", Satya's My tasks has one "Validate part drawings of <PO>" per order; a second apply generates nothing and adds no task.

### Next step (hole count / dia) against every bar cut on the printed cards (10-12-2026, Puja)
- Daily production card (Factory › Daily Plan, card PDF "print" / "Print cards" and the card on the screen): the cutting pattern is printed bar by bar ("Bar 1 (6000)", repeated identical bars "Bars 2–5 (6000)" + scrap), one row per distinct cut: cut length × pcs per bar, [PO + mark] with the Part No. in front when set, and → the next step after cutting from the mark's route on the card (edited > drawing steps > register > cutting only) with the rest in short form, e.g. "1870 × 2 [PO-A 4P-5 · SC-1] → Punch 2 × Ø18, then Bend → Marking"; "Marking only", "Cut only – no further step", "Threading – outside job work (G.M. Dalui)", "Route not on record – see part drawing". Long rows wrap to the right margin (A4 landscape), page breaks keep a bar head with its first cut; "Ø" / "°" now print in the PDF (WinAnsi), other symbols as before.
- Hole count and dia only from stored data, in this order: the mark's current part drawing data as validated / revised by Satya (drawing_validations) > drawing features of the approved drawing + mark (drawing_features HOLE rows) > job line steps (job card) > the dia in the card's stored route label > holes per piece on the mark's routing (count only). No dia = "Punch 2 holes – dia: see part drawing", nothing on record = "Punch – holes: see part drawing"; a standard / to-confirm feature value says "(to confirm)". Punching and drilling both on the route: up to 26 mm punched, larger drilled. Plans without order tags (before 06-12-2026) keep "[–]"; the next step shows only where one mark on the card has that length.
- Factory job card (/job-card/<id>): one row per job portion (job, PO, bars to pull, its own pattern / cuts / remnant) and a "Bar by bar" block with the same rows (PO + mark per cut from the job lines in line order, next step). Fix: a combined card (several cards under one combined no.) printed only the selected card's job pattern against the total bars – now every job's pattern is printed with its own bar count (bars numbered on across the card, total bars shown).
- Code: src/lib/planning/cutNextStep.ts (pure: nextStep, holeStepText, hole sources, barGroups, cardBarGroups, allocateJobBars, jobCardBarGroups), src/modules/production/server/cutHoles.ts (reads part drawing / features / routing holes), cardPdf.ts, dailyPlan.ts (CardLineView.holeSources), jobs.ts (jobCardPrint jobs), DailyPlanPage.tsx, src/app/job-card/[id]/page.tsx. Tests: tests/cutNextStep.test.ts. Rule book 198. No migration.
- How to test: Factory › Daily Plan, open a date with cards → "Pattern bar by bar" shows each cut with [PO mark] → next step; print a card → same rows in the PDF with Ø; a mark with drawing features HOLE 2 × 18 shows "Punch 2 × Ø18", a mark without hole data "Punch – holes: see part drawing". Start production for a section + bar length that covers two orders (combined card), open /job-card/<id> → one row per job with its own pattern and bars, bar-by-bar rows per job.

### BOM validation that can be done – "To validate this BOM" checklist (10-12-2026, Puja: "BOM shows validation but nothing can be validated")
- What blocked it (UPCL NC26Y-00008, "Planning register 28-11-2026"): "✓ Correct BOM" refused every non-Admin while any row had a flag; Satya (Factory, bom.validate) could not edit a single BOM cell (cell edits were Office / Admin only), "Section not in GTP" could only be cleared in the Admin-only GTP section master, "same mark, different length" / "fractional sets" that are right could not be cleared at all, and "Validate BOM" on Plan from received material was a disabled button. Blank qty missed Qty/set given with Sets and Total qty blank (TOP-CHNL-11KV / BELTING-ANGLE / BRACING-ANGLE showed "Blank qty 0") – the register draft set it but the next re-check cleared it.
- Order › BOM tab: new box "To validate this BOM" above the rows – steps 1 Quantity missing · 2 Same mark, different length · 3 Fractional sets · 4 Section not in the approved GTP list · 5 kg/m off ±5%, each with its count, ✓ when none, "Show these rows" (filters the table) and the fix in place: type Sets / Total qty / length / qty/set in the box; "Lengths differ on purpose…", "Accept with reason…", "Accept for this order…" / "Accept all N sections…" (lists them first, one reason); "Use standard kg/m" per row / all rows. Blank qty is never accepted (type the sets or total qty, 0 if not supplied – not even an Admin override). "Accepted with a reason (N)" lists who / when / why with Withdraw. "✓ Correct BOM" in the box and on top: once every step is ✓, Satya / Office confirm without an Admin; otherwise an Admin overrides with a note (as before).
- Satya / Office / Admin (bom.validate) edit the draft BOM rows (cells and the box); uploading a new version stays Office / Admin. A row whose part drawing is validated still cannot be changed, except filling a quantity that was never given.
- Acceptances are per order (stay on a new BOM version): section key; mark + its lengths (a new length flags again); fractional row numbers (any change flags again). Stored in the new table bom_flag_acceptances (withdrawn rows kept with revoked_at); every accept / withdraw / standard kg/m / confirm in edit_logs (the confirm log names the accepted items).
- Plan from received material / daily plan: "Validate BOM" for non-Admins with open rows is a link "Resolve N row(s) on the BOM tab →".
- Migration 20261216110000_bom_flag_acceptances (additive, IF NOT EXISTS; apply in Admin › Maintenance). Before it the BOM tab and the new blank-qty rule work, accepting says which migration to apply.
- Code: src/lib/bom/flagAccept.ts (keys, groups, confirmBomDecision), checkPieces(…, accepted) in src/lib/bom/checks.ts, src/modules/bom/server/validation.ts + acceptances.ts, mutations.ts (recheckUpload / importBom / confirmBom / updatePiece), src/modules/bom/ui/BomValidationPanel.tsx + BomTab.tsx, src/app/actions/bom.ts, ValidateBom in src/modules/production/ui/ReceiptPlan.tsx. Tests: tests/bomValidation.test.ts. Rule book 198.
- How to test: apply the migration; log in as Satya (Factory), open UPCL NC26Y-00008 › BOM: step 1 shows TOP-CHNL-11KV / BELTING-ANGLE / BRACING-ANGLE (Qty/set 1, Sets blank) – type the sets → the row leaves the list; step 2 shows both rows of the mark – "Lengths differ on purpose" with a reason → ✓; step 3 accept or correct; step 4 "Accept all N sections…" lists the sections of the 26 rows, give one reason → ✓; press ✓ Correct BOM → confirmed by Satya, edit log names the acceptances. With a row still without qty, Confirm stays disabled for Admin too.

### BOM update – orders with RM ordered / in stock (10-12-2026, Puja)
- Admin › Maintenance BOM_UPDATE_1012 (optional box `po=<PO no.>`, several `po=A|B`). Scope (one definition, `src/lib/bom/rmScope.ts` + `loadRmScope`): live orders (no cancel status; stage not Closed / Rework closed) with an ISSUED indent, a PO on an indent line (PO no., or marked ordered by a person – not the supplier routing / purchase split rule; LEGACY / CANCELLED indents left out), an active RM lot allocation (lot not rejected), stock_allocations PENDING / APPROVED (bars / offcuts, cut pieces) or an rm_store_stock row reserved for one of their indents. A condition whose table is not on the server is named in the Summary.
- Dry run report: Summary · Orders in scope (why – one column per condition) · BOM status per order (file, revision = upload no., source, DRAFT / CORRECT / none, uploaded / validated by + date, newer BOM source) · Issues per order (fresh BOM checks: same mark different length, qty blank, kg/m off, fractional sets, section not in GTP; quantity not set before / left; no drawing no.; marks on cutting jobs / indents not in the BOM; newer BOM sources) · Issue lines · Qty filled (blank → new, rule, basis) · Qty not set (for Satya, with why) · Missing BOM · Tasks created · Left out – not live.
- Quantity not set = Qty/set given, Sets AND Total qty blank (UPCL NC26Y-00008 TOP-CHNL-11KV / BELTING-ANGLE / BRACING-ANGLE) – the BOM "Qty is blank" flag does not catch these.
- Apply: (1) an order without a BOM gets a DRAFT from the planning register, else the docket's confirmed quotation item BOMs (BOM_BACKFILL_0612 writers; no Tally-sales BOM, no indent); (2) Sets filled on not-set lines by rule only – every other line of the BOM that states its sets (Sets, or Total ÷ Qty/set) states the same whole number, else the order's only PO line in set / no. when the PO has no kg / MT line and no other line of the BOM states a different set count; Total qty = Qty/set × Sets, weight as a BOM cell edit; never on a BOM marked correct or a mark whose part drawing is validated (listed instead); edit_logs per line; (3) the BOM re-check of "✓ Correct BOM" on every DRAFT latest BOM in scope; (4) one task per order on Satya's My tasks (source BOM_VALIDATE, link to the BOM tab, closed by itself on "✓ Correct BOM") listing exactly what to fix / validate; an open BOM task of the order is re-written (its earlier note kept), never a second one. No BOM is marked correct – Satya validates. No mail / WhatsApp.
- Undo: the run's open tasks deleted, re-written tasks get their text back, filled lines (sets / total / weight / flags) and register lines restored from the run's copy, the run's draft BOMs deleted.
- Code: src/lib/bom/rmScope.ts, src/modules/orders/server/rmScope.ts, src/lib/bom/bomUpdate1012.ts, src/modules/maintenance/server/jobBomUpdate1012.ts (registered in maintenance.ts with backups bom_uploads / bom_pieces / admin_tasks / register_lines + Undo). Tests: tests/bomUpdate1012.test.ts. Rule book 198. No migration.
- How to test: Admin › Maintenance › BOM_UPDATE_1012 Dry run (or `po=NC26Y-00008`) → Orders in scope shows why each order is in; Qty not set lists the UPCL lines with the rule that could not fill them (or Qty filled shows the sets the other lines carry); Tasks created shows the text Satya will get. Apply → Satya's My tasks has one "BOM update – <PO>: fix and validate" per order; the BOM tab shows the filled Sets and fresh flags; Undo restores them.

### Every manufacturing clearance against the production plan (10-12-2026, Puja)
- Before: an order's MC sat in up to five places, at most one per place – the order mail check (orders.mail_status › mc: status, mail date, ref – shown on the order page as "Manufacturing clearance (16-05-2026, RC26Y-009)"), planning register lots (register_planning_lots mc_no / mc_date / mc_qty), the past register S4 (lg_order_mc), MC documents (order_documents kind MC, or mail attachments named …MFG_CLEARANCE… filed as OTHER) and mail thread subjects; the receipt plan's "orders with MC" read only the register date or an MC-kind document.
- MC register per order (new table order_mfg_clearances, migration 20261215121000_order_mfg_clearances, additive): every MC with MC no., date (+ basis: on the MC / date of the mail), lot / qty covered, status Recorded / MC to confirm / Dismissed, source with its link (document, Gmail thread, register) and who recorded it; several MCs per order (lots). Order page › "Manufacturing clearance (MC)" box: all MCs (saved + found in the app's records, "found – not saved yet"), Add MC (MC no. and / or date required – orders.edit), and for an MC to confirm Puja's Confirm (no. / date read from the source) or Dismiss with a reason (Admin; never raised again). edit_logs on every change.
- Rules only, never guessed: MC no. = the issued format (RC26Y-009, A126Y-033, Y725Y-023 – a 5-digit PO no. NC26Y-00008, a date, a section size or "YYYY" never) or the token after "MC no." / "Manufacturing clearance"; "Request for MC" subjects are not MCs; an MC named without a readable no. / date = "MC to confirm"; the same MC from several sources = one entry (the MC / register date wins over a mail date).
- Planning screens (one shared batch read `orderMcMap`, one chip `McTag`: green "MC <no> · <date>", amber "MC to confirm", red "MC pending" – shown only, nothing is blocked): Production plan & machines › Orders on machines (machine-type rows, order priority list, card lines of the day's plans), Master plan (under the PO), Next 5 days (orders of a cell + "in this load without MC" line; machine plan open orders), receipt plan (orders of the plan from received material), BOM & drawings tab (section release: picked order's MC or the list of live orders with a BOM, part validation queue; BOM & drawings list), the order's Production tab (cutting jobs). Production card PDF and factory job card: one header line "MC: <no> dt <date>" / "MC pending" (a combined card names each PO).
- Receipt plan offcut use ("orders with MC received") now reads the same register (recorded or to confirm).
- Home "Needs you today": "Get / record the manufacturing clearance (MC) – production planned without it" per live order with cards / cutting jobs / production entries and no recorded MC (source "Manufacturing clearance", Fix).
- Admin › Maintenance job MC_BACKFILL_1012 (live orders): dry run = report – Summary (MC found / to confirm / already in register / to add / orders without MC / planned without MC / AI reads 0), sheets MC found, MC to confirm (with links), Orders without MC, Planned without MC, To add; apply = register rows (created by the run, edit_logs per row); Undo deletes the run's rows Puja has not confirmed / dismissed. Apply needs the migration (dry run works without it; the screens read the sources live before it too).
- Code: src/lib/orders/mfgClearance.ts (pure), src/modules/orders/server/mfgClearance.ts, src/app/actions/mfgClearance.ts, src/modules/orders/ui/McTag.tsx / useOrderMc.ts / McRegisterBox.tsx, src/modules/maintenance/server/jobMcBackfill.ts. Tests: tests/mfgClearance.test.ts. Rule book 198.
- How to test: Admin › Maintenance → apply migration 20261215121000, dry run MC_BACKFILL_1012 → UPCL NC26Y-00008 shows RC26Y-009 (mail check / register), "MC to confirm" lists MC documents / threads without a no.; apply; order page NC26Y-00008 › Manufacturing clearance lists it; Production plan & machines tabs show the chip; print a production card / open a job card → "MC: RC26Y-009 dt 16-05-2026"; an order on a card without MC shows "MC pending" and a Home action.

### Galvanised parts reuse: a blank BOM quantity is never taken as 1 (09-12-2026, fix)
- Admin › Maintenance ABS_PARTS_REUSE_0912: dry run #67 assigned 1 pc each of TOP-CHNL-11KV / BELTING-ANGLE / BRACING-ANGLE to UPCL NC26Y-00008 / NC26Y-00016 because their BOM lines (DRAFT "Planning register 28-11-2026 (BOM AGAINST PLANING)") have Qty/set 1 but Sets and Total qty blank, and a blank Sets was taken as 1. Now the BOM qty = Total qty, else Qty/set × Sets; both blank = "not set": nothing assigned, Flag "<PO> <mark>: BOM quantity not set (Qty/set 1, Sets blank) – nothing assigned; set the sets / total qty on the BOM tab and validate, then run this job again"; Balance per mark shows BOM qty "not set", Assigned 0, Note "BOM qty not set"; the pieces stay free in store. Summary: "Assigned (pending Puja)" counts only marks with a BOM qty, new line "Not assigned – BOM qty not set".
- Later runs (after the first apply): the pieces still free in the job's store rows (store pcs − pieces of pending requests; approved ones are already off the row) go to marks still open (pending / approved allocations count as done) – one new stock allocation request per PO + rework items for those pieces only; no second store row, request or rework item; decided requests are not touched; a PO + mark Puja rejected is not proposed again (flagged). New sheets in the later-run report: New assignment (request), Balance per mark, Free offcut left, New requests, New rework - QC items (+ Applied on apply); Store stock (job rows) shows free before the run and the new assignment.
- OZ26826-003 unchanged: B2 10 (J-9-10 532 → 522), A3 2 (J-9-9 399 → 397), A1 1 (J-9-7 132 → 131), 2324 mm pieces 16 mm short with the QC flag.
- Code: src/lib/factory/absPartsReuse.ts (bomLineQty, absStorePieces, takeFromRows, rejectedMarks, planAbsReuse), src/modules/maintenance/server/jobAbsPartsReuse.ts. Tests: tests/absPartsReuse.test.ts (blank qty, re-run safety). Rule book 197. No migration.
- How to test: dry run ABS_PARTS_REUSE_0912 → Flags list the six UPCL lines "BOM quantity not set", Assignment shows only OZ26826-003 (B2 10, A3 2, A1 1). After apply, set Sets on the UPCL BOM tab, validate, dry run again → only the still-free UPCL pieces are assigned (OZ nothing new); apply → one new request per UPCL PO; a further dry run assigns nothing.

### Galvanised "absolute parts" from store reused for open marks (09-12-2026, Puja)
- Admin › Maintenance job ABS_PARTS_REUSE_0912 (box: `short=free` keeps the pieces shorter than the BOM length free; empty = assign them with a QC flag). Figures from Puja's brief (the GALV sheet "Absolute Parts Details" is scrambled – row nos. reference only): OZ26826-003 108-B2 → B2 (Flat 75x6 × 1870 × 10), 108 A3 / 108A3 → A3 (2340 / 2324), 65A1 → A1 (2324 – 16 mm short, QC vs RDSS/ASSAM/22); UPCL NC26Y-00008 / NC26Y-00016: ISMC 100x50 × 2200 × 28 → TOP-CHNL-11KV, Angle 50x50x6 × 1780 × 11 → BELTING-ANGLE, 2380 × 1 / 2370 × 2 → BRACING-ANGLE (BOM length checked – brief 2372).
- First apply: every brief line into store stock (Factory › Stock, cut pieces) as "OFFCUT – ready, galvanised, unallocated", tag [GALVANISED] (never re-cut / matched to another mark by the open-stock match; stage shown "Finished part (galvanised)"), old mark on the row, location "verify at count", kg = standard kg/m × length (presumptive); old mark → new mark up to the open qty of the mark (BOM − cut − allocated), UPCL by priority then due date, least wastage (BOM length first, longer = trim, shorter = flagged); one stock allocation request per PO for Puja (no auto rule; payload "Puja decides"); one rework item per PO + mark (Factory › Rework, Reassign · modify) with the steps QC hole pattern vs the new drawing → re-drill if modified → zinc-rich touch-up → marking by metal tag / paint (no punching on galvanised).
- Apply again after Puja decides: approved = cutting job lines (J-9-10, J-9-7 / J-9-9 first) and daily-plan card lines of the mark made before her approval reduced by the pieces, never below what is cut / entered (released cards too; card operations / pieces follow, bars not re-nested); Draft indent lines reduced (issued / on a PO = flagged, not changed); hold point 4.1 released for the pieces (already galvanised; orders with a QAP 4.1 hold only) "on Puja's instruction"; rework items marked approved. Rejected = rework items cancelled. Each step once per request (re-run safe).
- Old mark → new mark: packing lists (screen + PDF footnote) and inspection calls (screen + Annexure-A) show "new mark (ex old mark)"; reused galvanised pieces count as galvanised on the inspection call checklist.
- Dry run sheets (OLD vs NEW): Store stock (new), Assignment (request), Balance per mark, Free offcut left, Requests, Rework - QC items, After approval - jobs / cards / indent / 4.1, Flags; later run: Requests, Store stock (job rows), Cutting jobs, Cards, Indent, Hold point 4.1, Rework - QC items. Undo = pending requests / allocations / store rows / open rework items deleted (approved kept), job / card / indent lines, operations, rework approvals back from the run's copy, 4.1 releases deleted.
- Code: src/lib/factory/absPartsReuse.ts (pure), GALV_TAG in src/lib/factory/readyParts.ts, src/modules/satya/server/exMarks.ts, src/modules/maintenance/server/jobAbsPartsReuse.ts. Tests: tests/absPartsReuse.test.ts. Rule book 197. No migration.
- How to test: dry run ABS_PARTS_REUSE_0912 → check the open qty per mark and the UPCL split; apply → Factory › Stock shows the galvanised pieces, Approvals shows one request per PO, Factory › Rework the items; approve one request, run the job again → J-9-10 / cards / Draft indent reduced, 4.1 released; packing list / inspection call of the PO show "B2 (ex 108-B2 x10)".

### Zinc issued auto-mapped to the galvanising lots (09-12-2026, Puja)
- Zinc ratio per lot: decided on the lot by Admin with a reason (new table galv_lot_zinc_ratio) > the galvaniser's GI rate contract (vendor_rate_contracts, GALVANISING, "zinc x %" in the basis) in force on the OUT date – the line of the lot's item type (OUT challan items, else its marks' BOM sections; several types = weighted by kg), else the default line (a line without an item type / the one % all lines share / the structural line) > the % stored on the lot > Costing Master GALV_ZINC_PCT. Ratio + source shown on every lot. Zinc required = black kg sent × ratio.
- Mapping (zinc_issue_allocations): every zinc issue is put on its galvaniser's lots – the lot named on the issue (zinc sent on the same OUT challan) first, then oldest OUT first, each lot up to required − mapped; the rest = advance with the galvaniser, taken by the next lots as they go OUT. A zinc return reduces the advance first. AUTO rows are rebuilt after every zinc issue (add / delete / zinc sent on the challan), OUT lot add / delete (incl. kanta lots TP-G<n> "Challan pending", black kg = RM trail or kanta net as chosen), Tally challan linked to a kanta lot (black kg / date from Tally), lot ratio and manual change; MANUAL re-allocations (Admin, reason) are never touched. One function (galvOverview) gives the figures to Galvanising, Job-worker stock, Zinc stock ("lying" = advance, "due" = short on the lots) and the bill check.
- Screens: Factory › Galvanising – per galvaniser: zinc required, issued, mapped to lots, advance, due; per lot: ratio % + source (Admin: Decide / Change lot ratio), zinc required / mapped / short or excess, "Trips / zinc" shows the issues on the lot; zinc issues: mapped to lots + advance; "Zinc mapping to lots" card (Admin: Re-map now, manual re-allocation; stored-vs-rule difference flagged). Typed "contract zinc %" input on the lot removed (Admin ratio with reason instead).
- Migration 20261215100000_zinc_issue_allocations (zinc_issue_allocations, galv_lot_zinc_ratio; additive; after 20261215090000_kanta_slips_galv_tally). Admin › Maintenance job ZINC_MAP_0912: dry run = By galvaniser / Lots (ratio + source) / Allocations / Issues – advance; apply writes the AUTO rows (edit_logs); Undo = back to the rows before the run.
- Code: src/lib/registers/zincMap.ts (pure: pickLotZincRatio, allocateZinc), src/modules/registers/server/zincMap.ts, galvOverview in src/modules/registers/server/galvLots.ts, src/modules/registers/ui/ZincMapParts.tsx, src/modules/maintenance/server/jobZincMap.ts. Tests: tests/zincMap.test.ts. Rule book 196.
- How to test: apply the migration (Admin › Maintenance), dry run ZINC_MAP_0912 → By galvaniser (required / issued / mapped / advance / due) and Lots (ratio source); apply; Factory › Galvanising shows the same figures; add a zinc issue → it lands on the oldest short lot, the rest as advance; add an OUT lot for that galvaniser → it takes the advance; a kanta OUT lot TP-G<n> ("Challan pending – from Tally") takes zinc the same way.

### Kanta slips at every vehicle stage + galvanising OUT challan from Tally (09-12-2026, Puja)
- One "Kanta slips (empty / loaded vehicle)" box (same table weighbridge_slips) on: Factory › Galvanising Send OUT and Receive IN (IN: net fills Galv kg – check it), order register Add galvanising / dispatch entry (net fills Black / Galv kg or Dispatch Wt, vehicle when empty), Factory › RM inward (net + slip nos. into the remarks, vehicle when empty; on save the net is compared with the typed lot weights vs BOM_CHECK RECEIPT_WT_PCT), Outside job work (pop-up and challan box, Send out / Received back). The slips are linked to the saved record (weighbridge_slip_refs).
- Packing lists: galvanising OUT and dispatch lists show "Kanta: empty / loaded / net, slip nos." (screen and PDF remarks).
- Factory › Galvanising: new card "Galvanising OUT lots – kanta slips, challan from Tally": lot TP-G<n>, galvaniser, vehicle, computed kg, kanta net (diff %), Tally kg (diff %), status amber "Challan pending – from Tally" / green Tally challan / blue Admin-typed; "Match Tally now"; Fix button when several Tally challans fit (Fix list galvchallan); "Kanta slips" per lot (add / confirm later – the lot's net, challan weighbridge fields and packing list update); Admin "Type challan" with a reason.
- Tally match: Tally job-work OUT (tl_jobwork_movement, not IN) or delivery note of the same galvaniser, date within ± acc_settings GALV_TALLY_CHALLAN_DAYS (3), kg within the recon qty tolerance of the kanta net (else computed kg); vouchers used by another lot or matching an old typed OUT challan are never offered. One fit = linked "Auto – Tally challan" (daily scheduler job unbilled-dispatch, or the button); the link writes the Tally challan no. / date on the lot's OUT challans and the Tally kg as black sent (split over the orders), old values in edit_logs. IN / zinc / balance never wait for it.
- Code: src/modules/registers/server/galvTallyLink.ts, galvOutLotRows.ts, src/modules/registers/ui/GalvOutLotsCard.tsx, src/modules/fix/server/galvChallanProvider.ts, KantaSlipsFormField in src/modules/factory/ui/KantaSlips.tsx. Rule book 195 (now Done).
- How to test: with Tally T06 / delivery notes loaded, save a galvanising OUT (no challan), then Match Tally now → lot shows the Tally challan; RM inward / dispatch / outside job work: attach an empty and a loaded slip, confirm → weight field filled, save → slips listed with the record (packing list of the dispatch shows the kanta line).

### Galvanising OUT with kanta slips – no challan no., RM-trail kg, packing list (09-12-2026, Puja)
- Factory › Galvanising (job-work pane / "+ Add entry – galvanising"), Send OUT: no challan no. any more. Galvaniser (GI rate contract only), date, marks / pcs from the ready list, vehicle (optional) and the box "Kanta slips (empty / loaded vehicle)": attach the slip of the vehicle without load and with load (photo / PDF, either first); each is stored in S3 and read once by AI (cached per file) – slip no., vehicle, weight, date are pre-filled, check and Confirm. Net = loaded − empty; a printed net that differs or two different vehicle nos. are flagged; "Slip pending" until both are confirmed.
- Weight: the picked pieces' black kg by RM inward backward mapping – per mark the receipt lot(s) named on its cutting entries ("lot #…"), else the order's lot allocations of that section, × the lot's actual kg/m (lot kg ÷ bars × length) × BOM piece length; no trail = standard kg/m ("std (no RM trail)"). Table per mark (pcs, length, kg/m, kg, source lots) + total; kanta net vs computed kg, difference % red over Costing Master BOM_CHECK RECEIPT_WT_PCT. Lot black kg = computed (default) or the kanta net (radio); both kept.
- Save = OUT lot TP-G<n> "Challan pending – from Tally" (one OUT challan per order under that no., black kg split by the orders' computed kg; vehicle / kanta net / slip nos. on the challan's weighbridge fields) + a packing list per order (Execution › Packing lists, source "Galvanising OUT lot TP-G<n> …", PDF as usual; remarks carry galvaniser, vehicle, empty / loaded / net and slip nos., refreshed when a slip is confirmed later). Order register "Add galvanising entry": OUT with a blank challan no. does the same. IN is unchanged (challan no. required). Old OUT challans keep their no.
- Migration 20261215090000_kanta_slips_galv_tally (weighbridge_slips, weighbridge_slip_refs, galv_out_lots, acc_settings GALV_TALLY_CHALLAN_DAYS = 3). Before it is applied the OUT without challan no. is refused with that message.
- Code: src/lib/factory/kantaSlip.ts, src/lib/registers/galvRmTrail.ts, src/lib/registers/galvTallyChallan.ts (pure), src/modules/factory/server/kantaSlips.ts, src/modules/factory/ui/KantaSlips.tsx, src/app/actions/kantaSlips.ts, src/modules/registers/server/galvOutLots.ts. Tests: tests/kantaSlip.test.ts, tests/galvRmTrail.test.ts, tests/galvTallyChallan.test.ts. Rule book 195.
- How to test: apply the migration; Factory › Galvanising › Send OUT – pick OZ26826-003 M1 / M2 (Aanchal 1340 lots → "RM trail" kg), attach an empty and a loaded slip, confirm both → net + difference %; Save → message "lot TP-G… challan pending from Tally", Execution › Packing lists shows the list with the kanta figures.
### Factory screens: saves that failed or did not show (09-12-2026)
- Galvanising OUT / IN challan for marks of several orders (lots page pane, and a galvanising job card): the 2nd order was refused as "already entered" by the 1st order's row of the same challan, and every retry was refused too. Later orders of the same save are now checked against their own order only (`addRegisterEntry(…, galvBatch)`).
- Galvanising page: the zinc receipt form now shows its result (saved / why refused); after a save on the page the entries log, zinc stock and G-nn lot nos. refresh; zinc issue date defaults to the IST date; saving challan details no longer fails when its zinc issue was deleted (a new issue is booked).
- Stage entry: a multi-mark "+ Entry" checks every mark's sample before booking any (before, the first marks saved and a later mark stopped the rest – the retry was then refused as a repeat); if a later mark still fails, the message names the marks already saved. A card operation without a machine can now be booked (pick the machine) – before it failed with "Machine not found".
- Production plan: after save / generate / validate / release the machine-type board refreshes too; "Release selected cards" on the board updates the plan list below; cards generated from received material show in the plan list.
- Stores: "remove" on Inward / Issue works for the roles that see it (stock.edit); stores indents count fasteners inward as received; Inward / Issue lists show the 100 last entered (a back-dated / imported entry shows after saving); a complaint moved to In progress / Closed stays in view; physical count Confirm for combined Factory logins. TC Approve / Reject works for the roles that see it (lot.decide). Stock page store register takes the fresh data after a form on the page saves.
- Screens with server-read first data reload by themselves when any of those reads failed.
- prisma.$transaction put back (only) on the saves whose half-save blocked the retry: new lab instrument + its approval request (`saveLabInstrument`), maintenance job card (`generateJobCard`), breakdown ticket (`raiseTicket`) and hourly entry with a breakdown ticket (`saveHourlyEntry`).
- Stores › Inward form opens on "Purchase receipt" (it opened on "Fasteners inward", which refused every other item for the missing fastener size).
- Factory settings: a failed read shows the error and no Save button (before: the defaults were shown and Save wrote them over the real settings).
- Factory › Rework: the "Cost to order" column with Book / remove cost is shown to Admin / Management / Office (money.view) and their actions allow the same roles; Factory logins still see no money (Puja's 04-12 rule).
- Stage entry "Cut pieces waiting": pieces entered here but not yet mapped to the BOM count as done (before: the figure did not drop and the pieces were entered again).
- How to test: galvanising pane – tick marks of 2 orders, save one OUT challan → both orders saved; Stage entry – fill pcs of 2 marks, sample of one only → refused before anything is saved; Production plan – Release selected cards on the board → plan list shows Released; Stores › Inward – back-dated receipt shows in the list.

### Factory screens: first data read on the server (09-12-2026)
- What: these screens used to open empty and then fetch their data from the browser (one to six server-action calls after the page loaded). The page now reads the same read actions on the server and hands the result to the screen (`initial` prop, `src/lib/ui/initial.ts`), so it paints with its data. Reloads after a save / date change are unchanged, and so are permissions and money redaction (the same actions are called).
- Screens: Factory › Hourly machine entry, Machine capacity, Dimension checks, Maintenance, Lab basics checklist, Lot test manual, Factory settings, Galvanising job work, Stock (store register), Production plan & machines (Orders on machines, Master plan, Next 5 days); Quality › Lab & instruments. The shell (`src/app/(ops)/layout.tsx`) and the Stock / Galvanising pages run their independent reads together instead of one after another.
- Not changed: RM receipt & cutting plan tab (paged table), QAP stage checks (opened per order), the sample-size preview and file uploads (user actions).
- prisma.$transaction removed from the Factory module (src/modules/factory/server: capacity, dimension, hourly, instrumentNeeds, lab, machineStages, maintenance, settings – 29 blocks): the same statements now run one by one on prisma, in the same order. Consequence: if a later statement fails, the earlier ones stay saved (e.g. a change without its edit_logs row, a capacity band without its approval request, a re-generated job card with the old one already deleted). Unique indexes still refuse duplicates.
- After the browser's Back / Forward the screen reloads by itself as before (the browser re-shows its earlier copy of the page, so a row saved since would be missing).
- Measured (read-only session, 09-12-2026, loaders run twice): the 69 loaders timed (Factory pages, Stage entry, Today on the floor, shell) answer in 0–230 ms warm, except Orders progress (graphs) 442 ms / 412 queries. Next: Start from stock 227 ms / 65 queries, plan options 194 ms / 71, Lot sampling 104 ms / 132, bar-split check on Scrap 130 ms / 122. The built app served the changed pages in 0.02–0.2 s (first hit of Production plan 1.1 s) with the rows in the HTML.
- How to test: open each screen above – the table is there at first paint, no "Loading…" flash; change the date on Hourly entry / Maintenance (reloads), save an entry (list refreshes); go to another page and press Back (list is current). `npm run typecheck`, `npm test` (tests/initial.test.ts).

### "PO AWAITED – ADV-33SETS": drawings, item weights, mapping tab + validate button (09-12-2026, Puja)
- Admin › Maintenance job ORDER29_DRAWINGS_0912 (input optional: library=create). Dry run sheets: Diagnosis (Drawings & mapping and BOM tab loaded on the server for both orders – time / exact error / answer size), Correct BOM needs (latest BOM, status, rows with issues, where the button is), 1 Approved drawing + 1 File search (RDSS/ASSAM/22 searched in approved drawing files, order / PO documents, approval register, drawing captures / AI reads, item BOMs, BOM uploads, Drive store by "RDSS" / "ASSAM" / "CPL0000108"; not found = "upload it on Orders › OZ26826-003 › Documents › Drawings & mapping"), Drawing missing hold (what clears the route hold), 2 Marks, 2 Part drawings, 3 Items, 3 Section master, 3 BOM weights, Flags.
- Apply: RDSS/ASSAM/22 linked to both orders from the same stored file (library row only with library=create and a file); every Rev 3 mark gets drawing RDSS/ASSAM/22 (a library line list is respected); the CB/CEE-000538/PD part drawings of OZ26826-003 linked to the same marks of this order; items CB-0444 / CB-0875 / CB-0878 / CB-0879: standard kg/m (Flat 50x6 2.355, RD 16 1.58, pipe 20 NB by IS 1239 class – "(B)" = medium 1.56, no class = "class to confirm", nothing changed), placeholder section-master kg/m replaced, item ACTIVE (verified), draft BOM lines re-weighed (old vs new kg/m, kg/pc, total). Undo restores everything; edit_logs.
- Code fix: Drawings & mapping / BOM tabs show the reason + Retry instead of an endless "Loading…" (src/lib/ui/loadGuard.ts); the mapping no longer waits over 10 s for the PO-document pick-up. "✓ Correct BOM" now for Satya (Factory), Office and combined logins (capability bom.validate, server and button alike).
- Test: tests/order29Drawings.test.ts. Rule book 194. How to test: dry run ORDER29_DRAWINGS_0912 → Summary + Diagnosis; open the order › Documents › Drawings & mapping (loads or shows the error with Retry); BOM tab shows "Correct BOM" for Satya's login.

### Stock waiting for a BOM – Satya's BOM tasks + stock re-match after validation (09-12-2026, Puja)
- Admin › Maintenance job BOM_VALIDATE_TASKS_0912. Dry run: the brief requests (#15 / #24 UA25Y-00013, #26 BG26Y-00007, #22 BB26Y-00017 – found, rejected, reason in the remark or not) and every order with a stock-assign request rejected "BOM not validated" (latest BOM, decision). Apply: (1) a brief request whose remark does not say why gets "BOM not validated (Puja 09-12-2026)" in edit_logs (field reject_reason); (2) one "Validate the BOM – <PO>" task per order with a draft / no BOM (admin_tasks, source BOM_VALIDATE, assigned to Satya's login, note "stock waiting – Puja 09-12-2026"); (3) an order whose BOM is already validated gets the stock re-match at once. No mail / WhatsApp. Undo: the run's open tasks and pending requests deleted.
- My tasks: the one "To do" card (admin_tasks) now lists tasks assigned to me or my team, plus unassigned factory tasks (AIL1340_COUNT, BOM_VALIDATE) for Factory / Admin; Open → order BOM tab for a BOM task, the order page for other order tasks, RM inward receipts for a receipt-lot task.
- "✓ Correct BOM" (confirmBom): after the commit, in the background, the order's BOM tasks close and – when a stock-assign request of the order was rejected for the draft BOM after its last re-match – the STOCK_TO_INDENTS_0912 matching re-runs (priority + least wastage over all orders' open indent pieces) and fresh stock-assign requests are raised for this order only (auto rule as usual, else Puja). Once per validation (edit_logs orders.stock_rematch_after_bom); failures in edit_logs (…_error), never blocking the confirm. Reserved / held rows are never offered; the GI pipe row is not added by the re-match.
- Code: src/lib/satya/bomValidatedRematch.ts (pure), src/modules/satya/server/bomValidatedRematch.ts, runStockToIndents(ctx, { onlyOrderId }) in src/modules/maintenance/server/jobStockToIndents.ts, src/modules/maintenance/server/jobBomValidateTasks.ts. Test: tests/bomValidatedRematch.test.ts. Rule book 192.
- How to test: Dry run BOM_VALIDATE_TASKS_0912 → sheets Brief requests / Orders; Apply; Satya's My tasks shows three "Validate the BOM" tasks; validate one BOM (order › BOM › ✓ Correct BOM) → task closed, Approvals shows new stock-assign request(s) for that order (or edit_logs orders "stock_rematch_after_bom: no free stock fits").
### Job cards + part drawings of "PO AWAITED – ADV-33SETS" mailed to Satya (09-12-2026, Puja)
- Admin › Maintenance job MAIL_JOBCARDS_33SETS_0912 (order PO AWAITED – ADV-33SETS, Assam DTR fencing, 33 sets, docket CEE-000542). Input box: to=<email> (only when Satya's login is not found once), cc=<email> (none by default), resend=true.
- Dry run (sends nothing): the order's job cards = daily-plan cards with a line of the order (card no., date, plan / card status, validated by, marks + pcs, machines; a combined card carrying other orders is flagged), older production_jobs listed only; BOM (latest upload, Rev / status); part drawing per mark (current PRODUCTION file – same link as on the card – with the approved drawing ref). No card = said so ("its BOM Rev 3 is still DRAFT …") and the part drawings per mark are what goes – no card is created. Shows To (the one active Production / Factory login whose name starts with "Satya"; 0 / several / no mail = to= needed), From, Cc, subject, the full body (sheet Body), attachments with sizes (card PDF with its part drawings appended, part-drawing PDF per mark without a card) – over 10 MB in total the rest go as app links – and the content hash.
- Apply: sends exactly the latest dry run's mail (same content hash, else "run the dry run again"), once – the same content again only with resend=true; never from tests. Logged in edit_logs (orders / mail_jobcards_33sets: hash, to, cc, subject, files, n8n message id) and, when n8n returns the Gmail thread id, the order's mail threads (category Internal). A sent mail cannot be undone.
- From: the app's n8n workflow "ceebuild-send-mail" always sends from info@ceebuild (its Gmail credential; `from` is ignored), so it is NOT used. The job posts to the n8n webhook **`ceebuild-send-mail-laser`** (same payload + `mailbox: "laser"`) – to be made in n8n as a copy of "ceebuild-send-mail" with Puja's Laser Gmail credential (puja.agarwal@laserpowerinfra.com) and activated; until then Apply stops with "n8n workflow … is not active (404)" and nothing is sent or logged.
- Code: src/lib/mail/jobCardMail.ts (pure: recipient, attachment plan, subject / body, hash), src/modules/maintenance/server/jobMailJobCards33.ts. Test: tests/jobCardMail.test.ts. Rule book 193.
- How to test: Dry run MAIL_JOBCARDS_33SETS_0912 – Summary (Job cards / To / From / hash), sheets Body, Attachments, Job cards, Part drawings, Flags; after the n8n workflow is active, Apply; a second Apply is refused ("already sent").

### Aanchal invoice 1340 – after apply #58 (09-12-2026, Puja)
- AANCHAL_1340_0912 length corrections: a lot weight typed in MT (1.25 for 1,250 kg) goes in × 1000 in the same lot edit, logged "weight was typed in MT" (receipt weight limit, same rule as SECTION_REKEY / RM_FIX_0612); any other implausible typed weight is dropped (standard kg). Lots 6 / 7 / 8 (5700 → 5680, 5550 → 5525, ISMC 5940 → 5910) are corrected on the re-run; everything else already done is left alone.
- 6100 lots: the plan (M1 / M2 bars → OZ26826-003, ADV-33SETS by need, rest free) is written as MANUAL allocations, own order first on each lot; a re-run compares lot by lot ("4 6100 allocation per lot": before / after) and rewrites only lots that differ. Cutting entries posted by ORDER9_M1M2_0912 are not netted from the M1 / M2 need again (stable plan).
### Aanchal invoice 1340 – fixes after dry run #54 (09-12-2026, Puja)
- AANCHAL_1340_0912: every receipt carrying invoice AIL/P/26-27/1340 (or vehicle WB19J5093, no other invoice, 04–06-12) is the GRN of the invoice (listed) – no stop on "more than one GRN"; receiptNo input only overrides. Lengths booked at other than the invoice length are corrected and listed in OLD vs NEW (ISMC 5940 → 5910 for the 227, Flat 50x8 5700 → 5680, 5550 → 5525).
- CB-PO/128 had no Flat 75x6 indent line: a new ISSUED indent "by mail" per order (OZ26826-003, ADV-33SETS) with Puja's revision 5500 × 15, 5700 × 31, 5900 × 5 split by the orders' open 75x6 need (6000 × 34 cancelled = not created), PO no. CB-PO/128/2026-27 dt 30-11-2026 Aanchal on every line; the 6100 bars are received on them (shown in the dry run as "WILL CREATE"). Undo deletes them.
- M1 / M2 need = Puja's short supply (M1 225 without hole, M2 90 with hole) less pieces cut – not the BOM total; M1 / M2 bars = ceil(open ÷ 4), the rest → ADV-33SETS (cutting optimizer), balance free. PO balance on the revision itself (51 bars) vs received kg.
### Aanchal invoice 1340 follow-up – provisional 75x6, ISMC from data, M1/M2 1450 (09-12-2026, Puja)
- AANCHAL_1340_0912 input flat75x6Provisional=true: Flat 75x6 × 6100 not counted yet – booked on the invoice weight (4250 kg ÷ 21.55 kg/bar = 197 bars), lots and GRN marked "COUNT TO CONFIRM – provisional on invoice weight (Puja 09-12-2026)", no vendor checks / claim / debit note on those receipts; one factory to-do "Physical count Flat 75x6 × 6100 – Aanchal inv AIL/P/26-27/1340 – enter count; GRN corrected" (admin_tasks, shown on My tasks for Satya / Factory / Admin – no mail / WhatsApp). Re-run with flat75x6Pcs=<count>: the SAME lots corrected (no duplicate), allocation re-done, status cleared, task closed.
- ISMC 75x40 5910 × 227 decided from the data: the receipts behind the ISMC on IND-2-4 (545 at 5920) are listed with invoice / vehicle / date; invoice 1340 or vehicle WB19J5093 on 04-12-2026 among them = inside – only 5920 → 5910 corrected for those 227 (a bigger lot is split), else 227 added at 5910 to the GRN. ismcAlreadyEntered only overrides.
- M1 / M2 = 1450 mm (BOM CPL0000108 Rev 2 / drg RDSS/ASSAM/22); a BOM line of another length and OZ26826-003 Flat 75x6 cutting entries at another length are listed only. Store row #27 (Flat 75x6 6000 × 7) reported as kept for M1 / M2. Report shows how many 6100 bars M1 / M2 take.
- My tasks: new "To do" card (open admin_tasks assigned to me; unassigned factory tasks for Factory / Admin). Undo also deletes / reopens the run's task. Tests: tests/ail1340.test.ts (provisional bars, same-lot re-spread, ISMC evidence).
- How to test: dry run AANCHAL_1340_0912 with flat75x6Provisional=true – sheets "2 ISMC evidence", Summary (197 bars × 21.55 kg, status, M1 / M2 bars); apply; My tasks (Satya) shows the count task; dry run with flat75x6Pcs=<n> shows the same lots corrected.

### Aanchal invoice AIL/P/26-27/1340 – incomplete RM inward completed (09-12-2026, Puja)
- Admin › Maintenance job AANCHAL_1340_0912 (invoice dt 04-12-2026, PO CB-PO/128/2026-27, 17.460 MT, vehicle WB19J5093). Nothing is mailed to Aanchal, no vendor message.
- (1) PO placed: CB-PO/128/2026-27 booked on the Flat 75x6 indent lines of OZ26826-003 (M1 / M2 short supply) and "PO AWAITED – ADV-33SETS" with Puja's revision (5500 × 15, 5700 × 31, 5900 × 5; 6000 / other lengths cancelled = 0 bars); IND-2-4 lines carrying this invoice get the PO no. when they have none. (2) Invoice lines vs entered on the GRN, line by line. (3) The SAME GRN completed with the missing lines only: Flat 50x8 5770 × 106 on the IND-2-4 5760 line (over-supply listed – Puja decides), Flat 75x6 × 6100 × the counted pcs on the CB-PO/128 75x6 lines (length substitution approved by Puja – Admin override on the lot), ISMC 75x40 5910 × 227 only when surely not inside the 545 at 5920 (else flag / input); lots booked at the indent length (5560 / 5720 / 5920) get the actual invoice length through the app's lot edit (standard kg, mapping re-run). (4) 6100 bars: M1 / M2 of OZ26826-003 first (cut on the receipt day from these bars), then ADV-33SETS open pieces (BOM less cut / allocated incl. planning 65, less stock already given) with the cutting optimizer, rest free stock – MANUAL lot allocations; the lots are listed for the M1 / M2 cutting entries of ORDER9_M1M2_0912 (ail1340Flat75x6Lots). (5) 75x6 balance on CB-PO/128 in kg / bar-equivalents. (6) Bill: invoice no., vehicle, Rs/kg (49.80) and the amounts (remark) on the GRN, receipt date 04-12-2026.
- Maintenance page: ONE optional input box per job that takes inputs (merged with ORDER9_M1M2_0912's box) – JSON when the text starts with "{", else key=value; key=value; checked before the run starts, saved with the run (src/lib/maintenance/jobInput.ts, tests/jobInput.test.ts). This job: {"flat75x6Pcs": <counted bars>, "receiptNo": "<GRN no.>", "ismcAlreadyEntered": true|false, "m1m2Pcs": {"M1": n, "M2": n}, "lengthTolMm": 100}).
- Undo: allocations, added lots / receipts deleted; lots of the touched orders, GRN headers and indent lines restored from the run's copy (press Re-plan for the reservation).
- Code: src/lib/rm/ail1340.ts (pure), src/modules/maintenance/server/jobAil1340.ts, input plumbing in maintenance.ts / route / page. Test: tests/ail1340.test.ts. Rule book 191.
- How to test: Dry run AANCHAL_1340_0912 without input – sheets "2 Invoice vs entered", "1 PO lines CB-PO-128", "4 Need from 6100", "OLD vs NEW", Flags (count of 75x6 asked, hint ≈ 197 bars); then dry run with {"flat75x6Pcs": N} and Apply; RM inward for Aanchal shows the 75x6 lines with PO CB-PO/128, Receipts shows the GRN with all five lines.

### LCC_PLATES_STOCK_0912 re-apply fix (09-12-2026, after Puja approved #29 / #30 / #31)
- Re-apply after the job's requests exist: no new nesting, bars or requests – the approved bars (reserved to the order) cover the marks at their full open pcs (BOM − cut / allocated; the job's own Provisional cards are no longer netted). Report: Store stock = the requests' rows and where their bars are reserved now, Cutting plan = the approved plan, Cards (job plan) per mark (on the card now → after; first-off sample limit explained per mark: one sample until the verified blank length is entered, the rest stays on the reserved bar for the next card).
- IND-5-1: a line already From stock is reported "already off the To order list"; a line on a PO is flagged "amend the PO with the supplier" (never changed).
- Apply rebuilds the job's own draft plan in place with the full pcs (card nos. may change; Satya validates the new cards) and tries release without override, reporting card nos. and the block. Undo of the re-apply puts the plan's earlier cards back from the run's copy.

### LCC Chelligada PO 42008150 – IND-5-1 plate lines from stock (09-12-2026, Puja)
- Admin › Maintenance job LCC_PLATES_STOCK_0912. Covers 4P-32 (Flat 10 × 150 × 608), 4P-26 (10 × 120 × 608), 4P-42 (10 × 90 × 180) and LS-20 (6 × 40 × 260) from store stock, cut / ripped from a wider flat of the same thickness (substitution approved by Puja): 4P-32 + 4P-26 on Flat/plate 150x10 × 5700 (rip 150 → 120), 4P-42 on 150x10 or 100x10 × 5000 – whichever gives less scrap kg, LS-20 on a 6 mm offcut ≥ 40 × 260 first, else 100x6 × 5000 ripped to 40. The 150x10 bar kept for IND-5-LOT1 is never used (only free rows). Sizes / open qty from the BOM (BOM − cut / allocated − on open cards); brief differences are flagged and the BOM is used.
- Dry run report: Marks brief vs BOM, Store stock (used / not needed / kept), Cutting plan per bar (segments, rip strips width × length × kg → offcut store or scrap, end left-over ≥ minimum offcut back to store, scrap kg / %), Stock choice (4P-42 and LS-20 options with scrap kg), Substitutions, Stock-assign requests (would auto-approve or goes to Puja, with the reason), IND-5-1 lines old vs new (pcs, bars, kg, status), Flags.
- Apply: (1) substitutions recorded for this order in section_substitutions; (2) one stock-assign request per store row with payload.substitutionApproved – the auto rule no longer holds it for the substitution when the substitution is on record for the order, every other check stays (wastage above the limit → Puja); (3) IND-5-1 lines not on a PO reduced / From stock for the pieces of approved requests (a line on a PO is flagged, never changed); (4) cutting card(s) through the normal card writer on a daily plan dated today – the release is tried when the stock is assigned (blocks such as Satya's validation are reported, never overridden); stock still waiting for Puja = Provisional plan, not released. After Puja approves, Apply again: no new request, the indent lines are finished and the Provisional plan is released (rules permitting).
- Undo: auto-approved bars back to free (same as Puja's "not OK"), pending requests deleted, the run's plans / cards deleted (kept when production is entered), substitutions deleted, IND-5-1 lines restored from the run's copy.
- Code: src/lib/rm/ripNest.ts (pure), src/modules/maintenance/server/jobLccPlatesStock.ts, substitutionApproved / orderRank in src/lib/satya/stockAssignAuto.ts, decideStockAssignFor (dry-run decision) in src/modules/satya/server/stockAssignAuto.ts. Tests: tests/ripNest.test.ts, tests/stockAssignAuto.test.ts. Rule book 189.
- How to test: Dry run LCC_PLATES_STOCK_0912 – check Marks brief vs BOM (4P-32 open 3 after 1 cut), the Cutting plan (150x10 bar: 4P-32 ×3 + rip 150→120 4P-26 ×3, left-over back to store), Stock choice (4P-42 100x10 vs 150x10), Stock-assign requests and IND-5-1 lines; Apply, then Approvals (request(s) auto / pending with reasons), Daily plan of today (card no.), Purchase › Indents IND-5-1.
### OZ26826-003 M1 / M2 short supply – galvanising OUT not showing (09-12-2026, Puja)
- Why M1 / M2 were missing on the galvanising OUT list: the list offers only marks on a production card of a RELEASED / CLOSED plan and counts only entries made on card lines. M1 / M2 had no card line, and Satya's entry #10 (20 M1 + 8 M2, cut 04-12) was mapped straight to the BOM marks, so it was never counted. Code fix: the OUT list (galvReady → orderMarkStages forGalv) now also counts draft-plan cards and manual entries mapped to a BOM mark (cut entry at the route's cutting stage). A mark still needs a card line (route) to be offered; a mark with holes needs its punching entries. Hold point 4.1 is still checked when the challan is saved.
- Admin › Maintenance job ORDER9_M1M2_0912 (M1 / M2 only – the other 13 marks are listed, never changed). No second cut: entry #10 IS the M1 / M2 cutting. Dry run sheets: Old vs new (PO no. / mark / drawing no. / store row / card no.), Entries found (every Flat 75x6 × ~1450 cutting entry of OZ26826-003 – any mark, card / BOM-mapped / unmapped – plus unmapped / other-order ones from 04-12-2026, with date, machine, card, order / mark as booked, pcs, material source and the action), Punching (per cutting entry: cut pcs → punching pcs to post, machine, note), Galvanising OUT – per mark (short supply, pcs per stage before → after, ready for OUT before → after, balance open, flag when done > short supply), Inputs.
- Apply (refused while approval #27 is pending): RDSS/ASSAM/22 on the M1 / M2 BOM lines; entry #10 and the entries found go onto M1 / M2 card lines through the mapping path (/production/daily/map) – an entry booked to another mark / BOM mark is first put back to "to be mapped" (logged); an entry without M1 / M2 needs E<no>=M1 / M2 in the box, never guessed. Entry #10's card is from store row #27 only when records (or row27=used) show it was cut from it – then the row is consumed through the card (normal cutting path, 188 mm per bar left = scrap / offcut by the rule); unproven = row untouched, "Satya to confirm". The other pieces go on a card from the Aanchal Flat 75x6 × 6100 lot of invoice AIL/P/26-27/1340 (material source set to it). A new back-dated entry (date=; M1=; M2=) only when nothing was found and the lot is on record ("Aanchal 1340 inward first" otherwise). Punching stage entries for the cut pieces through the normal entry path, dated as each cutting entry, machine of the card's punching operation (none = flagged), never more than cut; M1 (Rangia record "without holes") = "punching not required – passed (Puja 09-12-2026)", M2 = "Punching entry on Puja's instruction 09-12-2026". Then the cards are closed, 4.1 released for the ready pieces. Old 133-set job lines of M1 / M2 with nothing cut → 0; the short-supply balance stays open. No challan – Puja makes it. Flag: the M1 / M2 part drawing CB/CEE-000538/PD sheet 3 shows standard IS end holes "FOR APPROVAL" (not changed).
- All 225 M1 (without hole) + 90 M2 (with hole) go to Unique for galvanising on 09-12-2026 (Puja): the entries found count first; the balance (225 / 90 − found) is posted as cutting entries with `fill=true` (dated today) or `date=…; M1=…; M2=…` (shown in the dry run: short − found = balance). Material of the new pieces: Aanchal 1340 Flat 75x6 × 6100 lot when on record, else store row #27 when proven, else "source to confirm" – flagged, the entry is not refused. Punching: M2 punched, M1 "punching not required – passed", same date. Dry run also says whether galvaniser Unique is on the OUT challan list (GALVANISING rate contract in force; else Admin-only "other" or not a galvaniser vendor).
- After run #59: the balance pieces' material = all Aanchal 1340 Flat 75x6 × 6100 lots holding OZ26826-003's bars (AANCHAL_1340_0912 spreads the 72 bars over several lots as MANUAL allocations), split lot by lot by allocated bars × 4 pcs (sheet "Material by lot"); a re-run apply posts no new entry (the run #59 entries count as found) and only rewrites the material of those entries where it differs (logged, Undo from the copy).
- Undo: new entries (cutting / punching), scrap rows, cards, 4.1 release deleted; moved entries (entry #10 …) with their production rows, store row #27, BOM lines and job lines back from the run's copy.
- How to test: Dry run ORDER9_M1M2_0912 with an empty box → check Entries found / Punching / Galvanising OUT – per mark; then e.g. "row27=used; E123=M2" and Apply; Galvanising job work → "+ Add entry" OUT lists OZ26826-003 M1 / M2. tests/m1m2Short.test.ts.

### Flat 50x6 surplus of Lanarsy PO 112 → KESCo / Badarpur (09-12-2026, Puja)
- Admin › Maintenance job FLAT50X6_SURPLUS_0912. Dry run report: (1) Flat 50x6 bars held for Lanarsy PO 112 by store row and source (kept for IND-2-4 / assigned through approval #14); (2) Lanarsy's open Flat 50x6 pieces per mark (validated BOM, else latest, less cut / allocated) and the bars they need by the cutting optimizer (pattern per bar); (3) surplus = held − needed, never negative; (4) proposed stock-assign requests: KESCo PO N926Y-00023 (FH-1, FLP-1, FLP-2, FTB-1) first, then Badarpur "PO AWAITED – ADV-33SETS" (A1-KIT, L3), K1 listed as held back (after K1 length confirmation); store row #23 history (what happened to it); (5) KESCo IND-26-1 Flat 50x6: as it is, regenerated now without store row #23, and if Puja approves the requests (requirement, from stock, to buy bars / kg).
- Apply: the requests are created PENDING for Puja with payload.pujaDecides – the stock-assign auto rule never approves them (new reason "Puja decides: …"); no stock moves until she approves. KESCo's draft indent is replaced by a new draft from the indent planner without store row #23 (issued indents are never touched). Undo: pending requests deleted, new draft deleted, old draft restored from the run's copy.
- Code: src/lib/rm/surplusTransfer.ts (pure), src/modules/maintenance/server/jobFlat50x6Surplus.ts, planOrderIndent split out of generateIndent (src/modules/rm/server/indents.ts, same behaviour), pujaOnly in src/lib/satya/stockAssignAuto.ts. Rule book 188.
- Fix after run #43 / #44: KESCo's Flat 50x6 demand is taken from what the indent planner uses (pieces of IND-26-1 regenerated), else the draft's own cut plan, else the BOM; marks matched loosely (case / spaces / hyphens, "<drawing>/<mark>"); every BOM line of FH-1 / FLP-1 / FLP-2 / FTB-1 is listed in Flags (mark, section, key, normalised key, length, qty) with any section substitution to 50x6. Badarpur: validated BOM, else the latest (draft) BOM line; a mark on neither (e.g. L3) is "not on the BOM – not raised (Satya to add)" – the brief is never used for pieces.
- Fix after run #46: KESCo stores the marks with the assembly prefix ("1-FH-1", "3-FH-1" …) – a mark now also matches after a leading "<digits>-" prefix (both 1- and 3- counted; FCH and FH-10 never); Flags show what the indent planner and the draft cut plan gave for the four marks.
- Change after run #48 (Puja: least wastage with priority allocation): the surplus is no longer filled order by order. All receiving orders' open pieces are nested together on the surplus bars (planBars – production priority / forecast High > Normal > Low, due date; best fill of left-overs mixing lengths and orders, order tag per cut); each bar is requested for the order with the most steel on it, pieces of another order on it are listed as "shared bar" (request sheet + payload sharedPieces). Compared with "own bars only" (whole bars per order, left-overs within the order) – the way that places more steel, then less scrap, is used; new sheet "Mixed vs own bars vs old" (bars, pcs placed / not covered, scrap kg / %, incl. the old KESCo-first way). K1 still held back (nested on the bars left for information only), L3 not raised.
- How to test: Dry run FLAT50X6_SURPLUS_0912 and check the sheets Held for Lanarsy (171 = 154 + 17), Lanarsy open need / Nesting, Requests proposed, Store row 23, KESCo indent Flat 50x6; after apply the requests show in Approvals as pending with "Puja decides".

### Stock assign requests auto-approved on rules (09-12-2026, Puja: "if confusion it comes to me, or wastage more than 5 % comes to me")
- Every new stock-assign request (Stock › Assign "Ask Puja", STOCK_TO_INDENTS_0912, any other proposal – all through the approval request) is decided at once by a fixed rule. Auto-approved only when ALL hold: wastage ≤ plan_settings.stock_assign_auto_max_scrap_pct (5 %); same section (no substitution); live order with a validated (✓ Correct) BOM and no BOM line of the section on supply hold; bars asked ≤ bars the order's open pieces still need (open pieces from the ungated open demand, less bars already reserved to the order and other pending requests); the row still free (not assigned / Not to be cut, enough bars – a reassignment always goes to Puja); not a kept row (Flat 75x6 6000 kept for OZ26826-003); no other pending request on the row and no other order fitting the same bars within plan_settings.stock_assign_tie_pct (1 pt) of scrap at an equal or higher priority.
- Auto-approval runs the same approve path as Puja's button (applyStockAssign unchanged), decided by "Auto (rule)" with the rule text, edit_logs, and is kept in Puja's review (Fix list "stockauto"): not OK / undo puts the bars back to free (split rows merged back, else released), the request becomes Rejected with the remark, plan refreshed. Everything else stays Pending with the reasons on the request ("Wastage 8.2 % > 5 %", "Confusion: BD26Y-00023 also fits at 6.8 %", "Over-assignment …", "Substitution …"). No AI.
- Screens: Approval requests (Approved view shows an "Auto" badge + "Review" link for Admin), Stock › Assign message (approved by rule / sent to Puja with the reason), STOCK_TO_INDENTS_0912 apply report.
- Admin › Maintenance job STOCK_ASSIGN_AUTO_0912: dry run = decision per pending request with reasons; apply = approves the clear ones (same path), the rest keep their reasons.
- Migration 20261214210000_stock_assign_auto (plan_settings.stock_assign_auto_max_scrap_pct, stock_assign_tie_pct) – until applied 5 % / 1 pt are used.
- Code: src/lib/satya/stockAssignAuto.ts (pure), src/modules/satya/server/stockAssignAuto.ts, hook in createApprovalRequest (src/modules/approvalRequests/server.ts), src/modules/fix/server/stockAutoProvider.ts, src/modules/maintenance/server/jobStockAssignAuto.ts. Test: tests/stockAssignAuto.test.ts. Rule book 185.
- How to test: Dry run STOCK_ASSIGN_AUTO_0912 and check the reasons of the pending requests; Stock › Assign a free bar to the only order that uses it at low scrap → Approved / Auto; review it "not OK" → the bars are free again.
### Planning 65 finished parts → 33-set Badarpur order – FENCING_READY_65_0912 (09-12-2026, Puja)
- Admin › Maintenance job FENCING_READY_65_0912: Satya's "Fencing - planning 65" finished parts (Cachar planning CPL0000065, PO OZ25120-001, mail 03-12-2026) loaded mark-wise as finished-part stock in the cut-piece stock (Factory › Stock, stage "Finished part"), kg = standard section kg/m × length × pcs of the mark's BOM line (latest BOM of "PO AWAITED – ADV-33SETS": Rev 3 with hinge parts, else Rev 2). A3 41, A2 20, A1 20, A1-KIT2 40, A1-KIT 49, B1 66, B2 40, B3 39, H1 66, V1 46, R1 158, L1 25, L3 25 allocated; B1 +14 kept FREE ("recut to B2 only after Puja's OK"); L2 20 ON HOLD (cut 50 mm, BOM 65 mm); MW (bought-out) / marks not on the BOM flagged, not loaded; above the open qty = free + flagged.
- Allocation = ONE approval request (STOCK_ALLOCATION – the request type that carries many mark lines; STOCK_ASSIGN is one store bar) for Puja. Approve: pieces leave the stock row, a "from stock" cutting entry per mark (daily plan / cutting plan count them done), the approved allocation nets the RM indent ("From stock"). Indents / POs not changed. Undo deletes the pending request, its allocations and the stock rows.
- Finished parts ([FINISHED] in the note) are offered by "Open stock" only for the same mark at the same length (never re-cut); [ON HOLD] rows never, and they show "On hold" on the Stock page; cut pieces held by a pending allocation show "On hold – allocation pending Puja". Open stock no longer counts an approved cut-piece allocation twice.
- Dry run also compares Satya's "Assam_DTR_Fencing_BOM_Rev1_27-11-2026 (2).xlsx" ("Correct BOM", embedded) with the order's BOM Rev 2 mark by mark (added / missing / section, length, qty/set, kg/m, description, sets) – flag only, not applied.
- Code: src/lib/factory/readyParts.ts, src/modules/maintenance/server/jobFencingReady65.ts, src/lib/satya/openStock.ts, src/modules/satya/server/openStock.ts / summary.ts. Test: tests/readyParts.test.ts. Rule book 185.
- How to test: Dry run FENCING_READY_65_0912 – sheets Ready stock to load, Request payload, Open qty before → after, Rev1(2) vs Rev 2 differences, Flags. Apply, then Approvals › the request; after Approve the 33-set order's open pieces drop for those marks.

### Free stock against open indents – STOCK_TO_INDENTS_0912 / INDENT_BALANCE_0912 (09-12-2026, Puja)
- Admin › Maintenance job STOCK_TO_INDENTS_0912. Open demand = indent lines of live orders (Issued / Draft; LEGACY only for a live order with open pieces and no Draft / Issued indent of the section – listed on their own sheet) whose qty is not on a PO: PO no. on the line (app / Tally / mail POs incl. Aanchal R-PO-138 + amendments, at ordered bars), ordered / local purchase marked by a person, From stock, purchase desk closed / received, bars received, ERP PO kg of the CIND indent. A line only routed by rule (no PO placed), Held or Quote awaited is open. Pieces per line from the indent's bar patterns, else the line's marks in the BOM; pieces already cut and pieces in pending stock-assign requests are taken off.
- Supply: offcuts (store register) → free uncut stock (Stock page "Free": not reserved, not Not to be cut, no pending request) → GI pipe 40 NB × 1200 × 248 at store Q (added on apply when it is not a store row). Flat 75x6 6000 × 7 is kept for OZ26826-003 only. Same section, or the order's approved substitution (new table section_substitutions, seeded for Lanarsy PO 112: Flat 45x5 → 40x5, Angle 75x75x6 → 65x65x6, one way). One order per bar, nested with the cutting optimizer (planBars), kerf from Planning Settings; left-over ≥ minimum offcut back to store, shorter = scrap; scrap above plan_settings.stock_match_max_scrap_pct (15 %) = option only; a bar is never used twice.
- Dry run report: Per indent line (required → offcut → free stock → balance pcs / bars / kg), Final indent to buy (section + length, bars, MT, split by the existing routing: Aanchal / local Avirup / small lot Pandeyji / held; Sanjay Steel column kept empty – blocked), Stock used, Options not taken, Stock left unused (incl. not-offered rows and cut pieces), Substitutions used, Legacy indent lines. Apply = one STOCK_ASSIGN request per stock row → order (pending Puja, same request as Stock › Assign "Ask Puja") + the GI pipe row; indents / POs unchanged. Undo deletes the pending requests and the pipe row (if nothing was assigned from it).
- INDENT_BALANCE_0912 (after Puja approves): new balance per indent line and "PO amendments needed" per supplier (cancel / reduce – listed only, no mail). Apply reduces only Draft / not-ordered lines (fully covered = From stock), edit_logs; Undo restores them.
- Migration 20261214200000_stock_to_indents (section_substitutions + plan_settings.stock_match_max_scrap_pct) – apply first from Maintenance; without it 15 % and no substitution.
- Code: src/lib/rm/stockToIndents.ts, src/modules/maintenance/server/jobStockToIndents.ts, maintenance.ts. Test: tests/stockToIndents.test.ts. Rule book 184.
- How to test: apply the migration, Dry run STOCK_TO_INDENTS_0912, check the Lanarsy PO 112 lines and Flat 75x8 / GI pipe rows in "Stock left unused"; Apply, approve requests in Approvals, then Dry run INDENT_BALANCE_0912.
### Assigned store stock shown on Factory › Stock and netted off the RM indent (09-12-2026, Puja)
- Why: KESCo N926Y-00023 – store row Flat 40x5 × 6000 × 10 bars assigned through Stock assign (approved, reserved to the order) was shown nowhere on Factory › Stock and the RM indent still bought those bars.
- Stock page / Home steel stock (one function, steelStock): every store row reserved to an order is now its own line under "Assigned (uncut, on an order)" with the order's PO no., section, length, bars, kg and "Assigned from store stock (approved)" + a "Reassign (Puja approves)" link; a reserved row on hold (reassign / delete pending) is under "On hold". The per-order estimate line is now "RM lots − cut kg" only (before: lots + reserved bars − cut, so cutting from other material hid the reserved bars, and orders without a ✓ Correct BOM never showed them).
- RM indent (Generate indent): the order's assigned bars are used FIRST, whatever the store-stock minimum yield (Puja's decision), shown as "From stock (assigned)" lines / "Store #id – assigned to this order"; on issue they stay reserved to the order (not reserved again). Rows reserved to another order are never offered (before, the indent planner could take any reserved row); bars of an approved open-stock allocation are not used twice (already netted by mark).
- Also: Stock assign candidates net the order's already-assigned bars (no double cover, auto-assign too); RM lot allocation counts assigned bars as covering the order's demand; production job stock pick never takes a row reserved to another order.
- Code: src/lib/stores/stockReservation.ts (pure), src/modules/satya/server/summary.ts, src/modules/rm/server/storeStock.ts, src/modules/rm/server/indents.ts, src/lib/planning/cutting.ts, src/lib/planning/indentView.ts, src/modules/satya/server/assign.ts, src/modules/rm/server/lotAllocations.ts, src/modules/production/server/jobs.ts, src/lib/factory/stockFilter.ts. Test: tests/stockReservation.test.ts. Rule book 184.
- How to test: Factory › Stock › "Assigned (uncut, on an order)" – Flat 40x5 6000 × 10 with PO N926Y-00023; Home steel stock tile = list total. KESCo › RM indent › Generate indent: a "From stock (assigned)" Flat 40x5 6000 line with 10 bars and 10 fewer Flat 40x5 bars to buy (if the BOM has Flat 40x5 pieces that fit); issue it – row #63 stays reserved to the order with 10 bars.

### RM indent nesting – plus supply tolerance + store stock minimum yield (09-12-2026, Puja)
- Why: KESCo N926Y-00023 draft IND-26-1 came to 99.6 MT for an 83 MT BOM – mark 1-FCH-1 (Flat 50x6 × 3000 mm, 2358 pcs) got 1 piece per 6 m bar (3000 + 3 kerf + 3000 = 6003 > 6000) = 2358 bars (~33 MT for 16.7 MT of pieces), and whole 6 m store bars were taken for 20 mm plates (1-FLP-1, 1 % used) and 130 mm pieces.
- A. Pieces per bar (standard and custom) are now decided on the ordered length + the new Planning Settings value "Bar plus allowance used for nesting" (default 20 mm; the supplier gives +20 to +30; 0 = old behaviour). 1-FCH-1: 2 per 6 m bar = 1179 bars (~16.7 MT). A custom bar is never ordered above the max length; its pieces may need up to the allowance more (ISMC 100x50 2200 mm: 3 per 6600 bar). Store bars are measured, so no allowance on them. The indent shows "N bar(s) are cut on the + supply tolerance …", the indent Excel notes and the supplier copy terms say every bar must be at least +20 mm over the ordered length – never a negative tolerance.
- B. A store stock / offcut bar is used only when the pieces placed on it use at least the new Planning Settings value "Store stock used from yield" (default 60 %); below it the bar stays free stock (not reserved on issue) and the pieces go to new bars, with a warning per store row. Same for store rows kept for one piece length (a low-yield last bar is left out).
- Migration 20261214190000_nest_plus_stock_yield (plan_settings.nest_supply_plus_mm, stock_min_yield_pct) – apply from Admin › Maintenance; until then the defaults 20 mm / 60 % are used and the two fields cannot be saved.
- Screens: Planning Settings (two new fields), order › RM indent (text + warnings), indent Excel / supplier copy. Existing indents are not changed – regenerate the KESCo draft.
- Code: src/lib/planning/cutting.ts, src/modules/settings/server.ts, src/modules/rm/server/common.ts. Test: tests/nestPlusStockYield.test.ts. Rule book 182.
- How to test: KESCo N926Y-00023 › RM indent › Generate indent (Mixed): 1-FCH-1 on 6000 bars with 2 cuts each, total near the BOM tonnage; no STOCK pattern with a few small pieces on a whole store bar.
### Drawing no. printed as "client (ours)" on offer, order marks and inspection call (09-12-2026, Puja – to avoid inspection issues)
- Every mark / item line printed for the client now shows the client's approved drawing no. with our production / part drawing no. in brackets, e.g. "EPC-PD-2023-HT-011 (CB/CEE-000532/PD-2)". Our no. = the current PRODUCTION drawing file of the mark + its sheet ("CB/CEE-000532/PD" sheet 2 = "CB/CEE-000532/PD-2"). Our drawing not made yet = the client's no. alone (never invented); client's no. missing = ours alone. Nothing stored changes.
- Inspection call: letter Annexure-A PDF (Drg No. / Rev column, ours on a second line in the cell; column widened), Annexure-A Excel and the call panel lines on the order's Inspection plan tab. The client no. is the call line's drawing no. / rev as before.
- Offer: quotation page and the server offer PDF print "Drg: <client> (<ours>)" under each item (not on N&B / bought-out / freight lines). Client = the library approved drawing of the item's BOM (applied costing, else latest BOM; enquiry drawing no. for an enquiry-drawing BOM). Ours = our part drawing sheets of the docket's order for that drawing when the order exists, else our proposal drawing set of the item. The printed drawing is left out of the offer content hash (already-sent offers are not "changed").
- Order page › Documents › BOM: the Drawing column shows the same "client (ours)" line above the drawing links.
- Code: src/lib/drawings/drawingRef.ts (pure), src/modules/drawingmap/server/drawingRefs.ts (loader), src/modules/offer/server/drawingRefs.ts. Test: tests/drawingRef.test.ts. Rule book 182.
- How to test: order CEE-000532 – Inspection plan › a call: the panel and the letter PDF / Excel show "EPC-PD-2023-HT-011 / R.. (CB/CEE-000532/PD-n)" for marks with a part drawing, the client's no. alone for marks without. Quotation page of a docket whose item BOM is from a library drawing shows "Drg: …" under the item; the offer PDF the same.
### Scrap re-booked for stage entries saved before the auto-scrap (09-12-2026, Puja "OK")
- New Admin › Maintenance job SCRAP_REBOOK_0912: every card entry (pcs > 0) saved before the first STAGE_AUTO scrap row and still without a scrap row gets one through the live entry path (stageScrapCalc + writeStageScrap, split out of bookStageScrap – one calculation): cutting = bars in − pieces out, split per bar card save over its order · marks (cuttingSplitForCard), holing / notching from the approved drawing features ("size missing" kept, never guessed), rejected pcs only when the entry recorded them.
- Older saves: a confirmed split (split_group) is one save; entries of one inline "+ Entry" (same card / operation / machine / person / date with the same "bars used / rejected" text in the remark, saved within 2 min) are one save with the bars used entered; other entries are booked alone (bars estimated from the card, as the stage form). A "rejected N pcs" total of a save over several marks is not spread – reported, not booked.
- Never two scrap rows for one entry: an entry with its own row, a manual / Admin row naming "entry #N", or (cutting) a card already in "Book scrap from older cuts" (CUT_AUTO) is reported and skipped, and the rest of its save with it.
- Dry run = report per entry (order · mark, stage, bars, input kg, pieces kg, offcut, kerf / end loss, rejected, scrap kg, basis, size missing, skipped + why) with totals by stage and by order. Apply writes the rows (edit_logs), table copy bk_maint<run>_scrap_entries, Undo deletes the run's rows. Apply refused until migration 20261214130000_scrap_from_stage_entries is applied.
- Code: src/lib/production/scrapRebook.ts (pure), src/modules/maintenance/server/jobScrapRebook.ts, src/modules/production/server/stageScrap.ts. Test: tests/scrapRebook.test.ts. Rule book 180 note, Scrap page hint.
- How to test: Maintenance › SCRAP_REBOOK_0912 Dry run – check the per-entry sheet; Apply; then BAR_SPLIT_CHECK_0912 Dry run – the re-booked cutting saves show OK (skipped ones stay NOT BOOKED); Scrap page totals include them; Undo removes them.
### Sale items master (Admin) + sale items apart on inspection, packing and dispatch lists (09-12-2026, Puja)
- New Admin page Masters › Sale items master (/admin/sale-items, Admin only): the categories of sale_item_categories (name, match words / phrases, unit Set / Nos, active) – add, edit, deactivate / make active again, never deleted – and the length rule (a single piece longer than N mm quoted per nos / set; 0 = off). Every change in edit_logs. Without migration 20261214180000_sale_item_categories the page says "apply migration … first" and saves nothing. A change applies to BOMs saved from then on.
- Inspection call (order › Inspection): in "New inspection call" the sale-item marks are listed apart under "Sale items – supplied separately (per set / nos)" (not ticked by default, no fabricated / stage / galvanised / ready figures); the call's kg is structure kg only, the header shows the sale-item pcs separately; a sale-item line carries the badge "Sale item – supplied separately"; the stage / heat / galvanising checks skip sale-item lines (named in the detail). Call letter Annexure-A prints "(sale item)" after the mark and leaves their kg out of the totals.
- Packing & weight lists (/execution/packing): sale-item lines come after the structure marks under the same heading (screen and PDF), no zinc added to their weight, never in the structure black / galvanised kg (shown as sale-item pcs / kg). A DI / dispatch list takes the sale items of the BOM at BOM qty less what earlier DI / dispatch lists packed – they need no inspection, so they are never blocked from dispatch.
- One shared filter: the "Sale item" tag on the BOM row (saleItemOfRaw) – src/lib/bom/saleItems.ts (splitSaleItems, structureKg, saleItemsToPack, SALE_ITEMS_HEADING), src/modules/bom/server/saleItems.ts (saleBomMarksOfOrder / saleMarksOfOrders). Rule book 181 note updated. Tests: tests/saleItemScreens.test.ts.
- How to test: Admin › Masters › Sale items master – add "Earthing strip" (EARTHING STRIP; EARTH STRIP, Nos), edit, deactivate; Change log shows each step. On an order whose BOM has a Stay set / GI pipe row: New inspection call lists it under the sale-items heading and the kg does not change when it is ticked; make a packing list for a DI – the sale item is there at BOM qty, the structure kg leaves it out.

### Sale items clubbed in a structure BOM – never part of the fabricated structure (09-12-2026, Puja)
- A BOM line is a per-piece sale item when its drawing no. is an Approved Drawing Library row with sale_unit (stay set CCPL/ES/01, earthing coil CB/2025/COIL-ER-24, GI pipe earthing CCPL/EP/01 / CB/2025/GI-PIP-ER-40x3M-24), its description / bought-out name has a term of the new master sale_item_categories (seeded: GI PIPE · STAY SET · DANGER BOARD, DANGER PLATE · EARTHING COIL, COIL EARTH) or a library item-type phrase, or it is a single piece longer than plan_settings.sale_item_max_len_mm (6000). A BOM that is only the sale item (an enquiry line for GI pipe earthing) is left alone.
- Order BOM (xlsx upload, PO intake BOM, drawing-capture release, quotation copy): the row stays on the BOM with the column "Sale item (not in structure)", its total weight is 0 (original kg kept in the row data), and it is left out of the RM indent / indent check, lot allocation demand, daily plan, machine plan, outside job, production entry options and mark facts (isNotFabricated). Docket item BOM: the line is set Not in scope (edit_logs) with a badge on the costing page; the costing never takes it (RM, VA, zinc, freight) whatever scope it is given, and scope cannot be set back to In scope.
- BOM check C1 (Scope) names the sale items in its result (pass, never a fail).
- One mail per order BOM upload / per docket to plan_settings.bom_check_approver_email (Puja), never the client or the factory: "CEEBUILD : <PO / docket> – sale item(s) in the structure BOM – not part of fabricated structure" with mark, description, qty, unit. Claimed in sale_item_notices (one row per BOM, never repeated), logged in edit_logs; not sent from tests or when n8n mail is off (BOM_CHECK_MAIL=off).
- Migration 20261214180000_sale_item_categories (sale_item_categories + seed, plan_settings.sale_item_max_len_mm, sale_item_notices) – apply from Admin › Maintenance; before it only the library rows match and no mail is sent. No Admin screen for the categories yet (edit the table).
- Code: src/lib/bom/saleItems.ts (pure), src/modules/bom/server/saleItems.ts. Test: tests/saleItems.test.ts. Rule book 181.
- How to test: upload an order BOM with a "Stay set" / "GI pipe 40 NB" line among structure lines – the row shows the sale-item column, total weight 0, it is not in the RM indent; Puja gets one mail. Docket item BOM with a danger plate line: Not in scope with the badge, costing weight without it, C1 notes it.

### Assam DTR fencing – hinge parts added to the BOM (Rev 3) + their part drawings (09-12-2026, Satya planning 65 / mail 03-12-2026)
- Admin › Maintenance job HINGE_PARTS_OZ26826 for OZ26826-003 (100 sets – the hinge parts of those supplied sets are marked "Added later – short supply (not yet supplied)") and the 33-set order "PO AWAITED – ADV-33SETS". Per set: A1-KIT2 hinge pin (MS RD 20 × 90, 2 – welded to A1 post), A1-KIT hinge washer (Flat 50x6 × 50, 2 – welded with A1), K1 hinge plate / kabja (Flat 50x6 × 300, 2 – welded with V1 & H1, "Length TO CONFIRM BY PRODUCTION", not dimensioned on approved GTP RDSS/ASSAM/22).
- Apply writes BOM Rev 3 = a new BOM upload (DRAFT – Satya validates it with ✓ Correct BOM) with every Rev 2 line copied unchanged + the 3 parts; Rev 2 stays as history (the latest upload is the order's BOM). Line validations of the unchanged lines follow their copies; the new lines wait in the approval queue. Weights are standard (formula W × t × 0.00785 / d² × 0.00617), never the typed kg/pc: typed 0.153 for A1-KIT ≠ standard 0.118 is a flag, section not changed. Then the part drawings of the 3 marks are generated (annexure format, not validated – Satya's queue) with "TO BE CONFIRMED": hinge hole Ø21–22 and K1 length. No indent, no production card.
- Dry run report: BOM diff Rev 2 → Rev 3 per order, Set weight (Rev 2 vs Rev 3 kg/set and order total), Flags. Apply adds Applied (Rev 3 upload, drawing file id + /api/drawings/open?id=…&page=… per mark). Undo deletes the Rev 3 uploads (Rev 2 is current again).
- Code: src/lib/bom/revisionAdd.ts (pure), src/modules/maintenance/server/jobHingeParts.ts, generateMissingPartDrawings option `toConfirm` (src/modules/drawingmap/server/autoDrawings.ts). Test: tests/bomRevisionAdd.test.ts.
- How to test: Maintenance › HINGE_PARTS_OZ26826 dry run, check the three sheets; apply, open both orders' BOM tab (Rev 3 DRAFT, 18 lines) and the drawing links in the Applied sheet.

### Traceability / Audit trail open again + part drawings after RM receipt (09-12-2026, backlog 3.2 / 1.9)
- Left panel Factory › Traceability (/stores/traceability) and Admin › Audit trail (/admin/audit) answered 404: both were on the spec-only HIDE list (src/lib/moduleVisibility.ts, CEEBUILD_SPEC_ONLY on by default), so src/proxy.ts rewrote every visit to the hidden-page 404. Both removed from the list (docs/module-visibility.md updated). Still hidden but linked from the left panel: /admin/legacy, /finance/tally-coverage, /growth/pricing, /growth/tenders (listed in tests/railHidden.test.ts).
- RM receipt (order RM receipt form and Stores › Inward): when the order has an issued indent, its missing part drawings are generated automatically after the receipt is saved (once per order per save; a failure is logged and the receipt stands). The note "N part drawing(s) generated automatically (material received)" shows with the receipt. The manual "Generate missing production drawings" button stays. Rule book 177.
- How to test: open both left-panel links (no 404). Enter an RM receipt on an order with an issued indent and BOM lines without part drawings – the order's Drawings tab lists the new part drawing sheet.


### Orders on machines: machine-type tiles, section → machine, release selected cards (09-12-2026, backlog 3.3)
- Factory › Production plan & machines › Orders on machines: above the release-cards screen, one tile per machine type of the machines master (Cropping, Shearing, Punching …): machines, production orders with open card lines of that type, pcs open, load of the next 5 working days (same machine plan as the Next 5 days tab; "–" when it cannot be worked out).
- Tile (?type=cropping) lists every open card line of the type, one row per card + order: PO, client, section, marks, pcs open, plan date, card / status, machine on the card, and a dropdown "Section → machine" (machines of that type). Badges "PO awaited – advance processing" (PO no. starts with "PO AWAITED") and "Short supply" (BOM description), with filter chips.
- Box "Sections not mapped to a machine": open sections (open BOM work + open cards) whose stages have no machine chosen, with a machine type → machine dropdown. Every change is in edit_logs (section_machine_map). Generating cards now takes the mapped machine of the section for each stage first, else the least-loaded machine as before.
- Checkbox per line + "Release selected cards" (Admin): the existing plan release for every draft plan holding a ticked card (a plan is released as a whole – the other cards are named in the message); same checks (machines, approved drawings, Satya's validation; reason field for the override).
- Migration 20261214120000_section_machine_map (table section_machine_map). Before it is applied the tiles, lines, badges and release work; the mapping dropdowns are read-only with a note and cards keep the old machine choice.
- Code: src/lib/factory/machineTypeBoard.ts, src/modules/production/server/machineTypes.ts, sectionMachines.ts, machineDays.ts (openSections), dailyPlan.ts (writeCard), src/modules/production/ui/MachineTypeBoard.tsx, src/app/actions/machineTypes.ts. Test: tests/machineTypeBoard.test.ts. How to test: open /factory/production-plan, click the Cropping tile, map a section, regenerate a draft plan's cards – the card operation shows the mapped machine; tick a draft card line and Release selected cards.
### Mark priority, stage-wise – P1 for marks offered to the client (09-12-2026, Puja – backlog 3.9)
- Order page: new box "Mark priority" (under the journey card). Admin picks a mark, P1 (first) … P5, All stages or one stage (Cutting, Punching, Drilling, Notching, Bending, Welding, Threading, Marking / numbering) and a reason; Clear removes it. "Priority 1 for the marks of this inspection call / offer" gives every mark of the chosen call P1 (reason defaults to "Offered to the client – inspection call <no.>"). Every change is in edit_logs (table mark_stage_priority). Other roles see the list read-only.
- Where it is used: Daily plan / cutting optimizer (open pieces: reserved bars first, then mark priority, then the order priority High / Normal / Low, due date …; P1 marks of an order are cut in their own set rounds before its other marks); Stage entry (cards with P1 marks first, P1 marks first inside the "+ Entry" panel, the "pcs done today" list and the line picker, with a small red "P1" badge); Machine plan – next 5 days (P1 marks take the machines first; a stage priority moves only that stage). A stage priority beats the all-stages one at that stage.
- Migration 20261214140000_mark_stage_priority (table mark_stage_priority: order_id, mark_no, stage NULL = all stages, priority 1 = highest, reason, set_by_name, set_at; one row per order + mark + stage). Until it is applied nothing changes and the box says to apply it (Admin › Maintenance).
- Code: src/lib/planning/markPriority.ts (pure rules), src/modules/production/server/markPriority.ts, src/app/actions/markPriority.ts, src/modules/orders/ui/MarkPriorityBox.tsx, src/modules/production/ui/MarkPriorityBadge.tsx; sorting in src/lib/planning/dailyPlan.ts (sortOpen, setRoundSequence), src/lib/planning/machineDays.ts, src/modules/production/server/dailyPlan.ts (openDemand, entryLines, stageCards), src/modules/production/server/machineDays.ts, src/modules/factory/ui/CardEntryTable.tsx, /receive stage lists. Rule book #177. Test: tests/markPriority.test.ts.
- How to test: apply the migration, open the Lanarsy PO 112 order, "Priority 1 for the marks of this inspection call / offer" on its first call; the Daily plan for those sections puts those marks first, Stage entry shows them first with P1, the machine plan loads them on day 1.


### Scrap auto from stage entries + bar card → orders split (09-12-2026, Puja – backlog 3.5 + 3.4(d))
- Every stage entry (Stage entry form, inline "+ Entry", Production Entry, split entries, manual entries mapped to a card line) writes one scrap row right after the entry is booked (source "Auto from stage entry"): stage, order · mark, machine, done by, input kg, pieces kg, rejected pcs + reason, how the figure was made.
  - Cutting: bar kg in − pieces kg out (standard kg/m of the section master); offcuts of the minimum usable length (Planning Settings) and longer go back to stock (offcut kg shown, never scrap); the rest = kerf / end loss. Bars used = the "Bars used" box, else estimated from the card plan (shown as estimated).
  - Holing (punching / drilling): hole slug kg = holes per piece × π d²/4 × thickness × 7.85 g/cm³ × pcs from the mark's approved drawing features; booked once at the first holing stage of the route.
  - Notching: notches × width × depth × thickness × 7.85 g/cm³ × pcs; the notch size is read as "W x D" from the drawing feature note. Dia / size / thickness missing = "size missing" (0 kg, never guessed; channels: thickness not in the name).
  - Every stage: rejected pcs × piece kg + reason. Square bar pieces never scrap (keyway bin).
- Bar card → orders split: the bars used, input kg, kerf / end loss and scrap of a cutting save on a bar card are split over the order · marks cut from those bars by pcs × length (shares always add up to the card). Check "Bar card → orders split" on the Scrap page (non-OK rows) and Admin › Maintenance BAR_SPLIT_CHECK_0912 (report only: MISMATCH / NOT BOOKED / OVER CARD).
- Inline "+ Entry": "Rejected pcs" per mark (one reason box); Stage entry form: rejected pcs + reason. The inline form's date / shift / name / contractor now go on the entry (they were dropped before).
- Scrap page (/factory/scrap): tiles Auto from entries, Scrap % of input, Size missing; totals by stage / section / order / machine / date with scrap % of input; entries list with stage, order · mark, machine, done by, input / pieces / offcut kg, rejected pcs, reason. Manual scrap only as an Admin correction (+ / − kg, reason, edit_logs); removing a row = Admin with a reason. "Book scrap from older cuts" now skips entries that have their own scrap row (never twice).
- Migration 20261214130000_scrap_from_stage_entries (additive columns on scrap_entries). Before it is applied rows are still written (kg, card, ref, details in the remarks); totals by stage / order / machine start after it.
- Code: src/lib/production/barSplit.ts, src/lib/production/stageScrap.ts, src/modules/production/server/stageScrap.ts, dailyPlan.ts (saveEntry / saveSplit / mapManualEntry), src/app/actions/stores.ts, CardEntryTable.tsx, receive/page.tsx, factory/scrap/page.tsx, jobBarSplitCheck.ts. Tests: tests/stageScrap.test.ts.
- How to test: apply the migration; Stage entry › Cutting › "+ Entry" on a bar card with two marks, bars used 3, one rejected pc → two scrap rows whose bars / input kg add up to 3 bars × bar length × kg/m; Scrap page totals by order; Maintenance BAR_SPLIT_CHECK_0912 dry run = OK. A punching entry on a mark with hole features (dia) on an angle books slug kg; without dia = "size missing".


### Badarpur OZ26826-003 split job + one-file part drawings (09-12-2026, Puja)
- Admin › Maintenance: ORDER9_REPORT_0912 (read-only report, run #21) and OZ26826_SPLIT_0912 (dry run, then apply with table copies): Cachar MTOUTNO1273 / Rangia MTOUTNO1270 old-register challans off OZ26826-003 (dispatched = real 21,951 kg); OZ26826-003 = 100 sets (Tally order 100 SET @ 19,012.40), M1 / M2 "Added later – short supply"; 33-set revision rejected; new order "PO AWAITED – ADV-33SETS" 33 sets @ Rs 25,500 (offer CEE-000542, BOM Rev 2 × 33, fresh PO applied there); pending stock-assign requests (not approved) and allocated bars moved to it; Satya's entry #10 split 20 M1 + 8 M2 and mapped; part drawings generated for OZ26826-003 (M1 / M2). The 13 cutting jobs of 08-12 are listed for re-planning.
- Part drawings: one uploaded PDF holding several marks with as many pages as marks typed = page n is mark n; each mark opens its own page (Lanarsy PO 112 annexure, 58 part drawings).

### File store: Neon unreachable no longer blocks uploads / opening files (09-12-2026, Puja)
- Uploads failed with "Could not store the drawing" and stored drawings did not open ("could not be read from the file store") while the Neon file database (FILE_DB_URL) was unreachable. Now a failed Neon write stores the file in Google Drive (service account, anyone with the link) – else MinIO – under the same key, and a failed Neon read looks in Drive, then MinIO. Errors are logged "[file store] …" for Minmoy to fix the Neon connection.
- Code: src/lib/s3.ts (putObject, getObject). How to test: upload a drawing in the Approved Drawing Library / order Drawings & mapping – it saves; Open works.

### Factory menu: Production plan & machines (one page with tabs), Scrap under Production entry (08-12-2026, Puja – Part A)
- Factory › Plan & job cards: Release cards (daily plan), Master production plan, Machine plan – next 5 days, Machine plan, Section release, BOM & drawings (orders) and RM receipt & cutting plan are one item "Production plan & machines" (/factory/production-plan) with tabs Orders on machines (release cards) · Master plan · Next 5 days (machine × 5 days + machine plan) · BOM & drawings (Section release steps + orders' BOM) · RM receipt & cutting plan. The existing screens are reused as the tabs; the old routes redirect to their tab with their query (?step=order&order=2 …); old names found by search.
- Production entry: "Production entries list" and "Stage-wise production" removed (redirect to Stage entry /receive?home=production); "Scrap" moved there after Stage entry (out of Machines & maintenance).
- Still to come (Parts B–F): machine-type tiles + section → machine mapping, Stage entry redesign with per-entry tests, "lot" removed everywhere (survey docs/lot-survey-2026-12-08.md), scrap from stage entries (cutting, holing, notching, rejects), Traceability / Audit trail 404.
- Code: src/app/(ops)/factory/production-plan/page.tsx, src/lib/factory/productionPlanTabs.ts, src/modules/factory/ui/BomDrawingsView.tsx, old page files (redirects), src/lib/ui/hubNav.ts (menu + PAGE_TABS), src/lib/workflow/stages.ts. Tests: factoryMenu, uxSimplify.

### Order: Revision awaited – fresh PO / MC (08-12-2026, Puja, Laser DTR fencing Badarpur 33 sets)
- Assam DTR fencing: PO OZ26826-003 = 133 sets (100 + amendment / MC M926Y-101 for 33); 100 sets supplied (DN 167 / 168 dt 18-11-2026, billed Rs 19,01,240 = 75.2 %); the balance 33 sets are the sets of offer CEE-000542 – processed as order 9, never a second order.
- New provision on the order page (Admin / orders.cancel): "Revision awaited – fresh PO / MC" – balance qty, revised rate, basis (offer / rate mail), counter-offers with their decision; work goes ahead before the client's fresh PO. "Apply fresh PO to this order": same PO no. = amendment no. / date on the order; another PO no. = saved on the order (order_ref_aliases source FRESH_PO, refused when it is already another order); the revised line is added to the PO lines, the order remark notes it, edit_logs. "Cancel revision" needs a reason.
- Migration 20261213110000_order_awaited_revision (table order_awaited_revisions + seed for OZ26826-003: 33 sets @ Rs 25,500, basis offer CEE-000542 dt 03-12-2026 + rate mail 05-12-2026, Laser counter-offer Rs 22,500/set FORD 07-12-2026 (Dipjoy Saha) REJECTED 08-12-2026).
- Code: src/lib/orders/awaitedRevision.ts, src/modules/orders/server/awaitedRevision.ts, src/app/actions/awaitedRevision.ts, src/modules/orders/ui/AwaitedRevisionBox.tsx, orders/[id]/page.tsx. Test: tests/awaitedRevision.test.ts. How to test: apply the migration, open order 9 – amber box under the journey card.

### Part drawing format = Lanarsy annexure format (08-12-2026, Puja)
- Every generated part drawing (one A3 page per mark, also inside the production card PDF) now has: the front / top face views with each hole, slot and notch dimensioned from end A and its gauge, the enlarged section (end view), a FINAL VIEW of the part as finished (bends, holes, welded pieces, mark on face A) across the bottom of the view, the process stages, and in the notes a HOLE / FEATURE SCHEDULE that names the source of every value.
- Sources: Approved drg (this order) / Earlier approved drg <no.> / IS / drawing standard / Typed. Drawing features (Fabrication geometry) take a new source "Earlier approved drawing" – write its no. in the note (e.g. 351DM).
- Never on hold (Puja: "it should not be on hold as already preapproved drawings have been referred"): a part whose values are not all from this order's approved sheet shows a red FOR APPROVAL tag; its stages are released and the holes / notch / bend / weld checks add "first-off piece checked by QC against this drawing before the batch". A bolted part (clamp, brace, belting, tie, cross arm, bracket, cleat, strip, stay, support) with no holes captured gets standard end holes (bolt + IS 800 clearance, IS SP:6 gauge, end distance max(1.5 d, half the face) rounded up to 5 mm), source IS / drawing standard.
- Rule checks on every sheet before use (AI validation rule): section = BOM, length = BOM (±2), holes inside the part, edge / end distance >= 1.5 d (unless the approved drawing shows less), gauge inside the leg / web, bends / slots / welds inside the length; a failure prints red.
- Data table: new "Production card" row (filled when printed with the card).
- DB: migration 20261213100100_feature_source_reference (widens the drawing_features source check to allow REFERENCE; idempotent – apply on Admin > Maintenance after a backup). Code: src/lib/fabdrawing/featureBasis.ts, finalView.ts (new), partAssembly.ts, stageTable.ts, geometry.ts, model.ts, drawingmap/partLayout.ts, drawingValidation/data.ts + server/service.ts (source on holes / features), drawingmap/server/autoDrawings.ts (BOM for the checks), FabGeometry.tsx. Test: tests/partDrawingFormat.test.ts. How to test: Factory > Section release > part drawings of order 2 (Lanarsy) – open a mark: final view at the bottom, schedule with sources, FOR APPROVAL tag.
### Approved Drawing Library: Approved via (item) – SBPDCL letter 2333 mapped by item name (08-12-2026, Puja, Lanarsy CEE-000532)
- New field "Approved via (item)" (approved_drawings.approved_via, migration 20261213100000_approved_via_item, Admin › Maintenance): the drawing no. stays the row's own, the approval reference shows separately. A row without its own sheet opens the item drawing's sheet, else the approval's Drive copy (file_link, http only) – it counts as an available approved drawing (part-drawing alert, card release, job-card links). Own sheet uploaded later wins.
- Migration data: the 20 SBPDCL structure drawings (EPC-PD-2023-HT-007/007A/008/009/010/011/013/014/015/022/022A/022C/023–029, PIL-RDSS-11KV-LINE ... PSC-001) -> CB/2025/CHN-ANG-FLT-24 (letter 2333 + GTP; remark: section substitutions accepted by Lanarsy mail 21-11-2026 FL 40x5 -> 45x5, ANG 65x65x6 -> 75x75x6); CCPL/EP/01 -> CB/2025/GI-PIP-ER-40x3M-24; CB/2025/CHN-ANG-FLT-24, ST-SET-20x1800-24, GI-PIP-ER-40x3M-24 get letter 2333 + the Drive copy (https://drive.google.com/file/d/1vODUsbWEbCrtiVNh1EcV_60w6JcREeF8/view, 8 pages: letter, GTP + drawing per item); CCPL/ES/01 and CB/2025/COIL-ER-24 flagged "File missing – letter 375 sheet awaited". Only blank fields are filled.
- Open: approved-via row = item drawing sheet; file store has no sheet / fails = redirect to the Drive copy. Library: column "Approved via (item)" (Admin edit, must be a library drawing, edit_logs), Open "via …" / "Drive copy".
- The file store (Neon) refused uploads on 08-12-2026 ("Could not store the drawing"): the split item sheets are uploaded once it works; until then Open uses the Drive copy (viewers need access to the Drive file).
- Code: src/lib/drawingmap/approvedRef.ts (pickApprovedRef, isOutsideLink), src/modules/drawingmap/server/approvedRefs.ts (approvedViaMap), src/app/api/drawings/open/route.ts, src/modules/costing/server/drawings.ts, DrawingLibraryPage, production/server/jobs.ts. Test: tests/approvedRef.test.ts.

### Approved Drawing Library: open errors, File missing + Fix, validate before linking (08-12-2026, Puja, Lanarsy CEE-000532)
- Open: a file the record points to that is not in the file store (S3 "no such key", Drive file deleted / not shared, 404 / 403) is now "not found" – the drawing link shows a plain "File missing" page with the upload link instead of "Failed to open the drawing"; a database restart shows "The database is restarting – open again in a minute" (503); any other error names its cause.
- Library File column: a plain "Open" button on every drawing with a sheet (rev / sheets beside it, replace); no sheet = red "File missing" with Fix – Upload and Link from mail (searches the PO / mail documents of the live orders whose BOM uses the drawing no., same rules as Find sheets in PO docs).
- Validate before linking: a PO / mail file read as a library drawing no. is linked only when its revision matches the library row (Rev R0 = R0 = 0); otherwise it is NOT linked and goes to "Needs check" on the library (drawing no. | file | why | found | Fix – upload the right sheet). Both the file-name rule and the title-block reading check it. Fix list key dwgcheck (noted, never auto-approved).
- Lanarsy order 2: no approved sheet found besides HT-015 (not on this laptop – no server_242 folder; not in Gmail; not in the connected Drive; the letter 2333 mail holds the 33 kV GTPs). The 19 rows stay "File missing" until the sheets are uploaded or come by mail.
- Code: src/lib/s3.ts (s3Get), src/lib/driveStore.ts (driveGet), src/app/api/drawings/open/route.ts, src/lib/drawingmap/titleLink.ts (normRevision, linkProblem), src/modules/drawingmap/server/titleLink.ts + titleRules.ts (recordDwgCheck), src/modules/costing/server/drawings.ts (drawingChecks, linkDrawingFromMail), DrawingLibraryPage. Test: tests/drawingTitleLink.test.ts.

### Rolling, delivery & unloading plan (08-12-2026, Puja)
- Purchase > Purchase orders > "Rolling, delivery & unloading plan" (/purchase/rolling): Purchase enters the mill's expected rolling of placed RM orders – supplier (default Aanchal), section & size, rolling date, expected dispatch (rolling + ROLL_DISPATCH_DAYS), delivery / arrival (rolling + the supplier's transit days, else ROLL_TRANSIT_DAYS), unloading date + unloading plan note, Qty MT, note; every date editable. First entries (migration): Flat 100x5 rolls 09-12, Flat 50x6 / 50x8 10-12, Channel 100x50 11-12-2026.
- Each row links to that supplier's open PO lines of the section (same lines and supplier-name matching as RM inward, "Aanchal" = "Aanchal Ispat Limited"); the orders waiting on them are listed with RM expected = arrival and earliest start = the day after unloading. Purchase home > Inwards pending shows "Expected on <date>" instead of "Pending".
- Production forecast: those orders take the plan as their RM date (a later indent promised date still wins), so the completion forecast, the order page and the Inspection offer readiness (e.g. Lanarsy PO 112 Lot 2) move with it; saving a row re-takes today's forecast snapshot.
- RM inward: when the RM of a planned supplier + section comes in, the row is marked received and the draft cards from received material are made for today's receipts (OK lots first, measured bars, order priority) – Draft, for approval / release.
- Home tile "RM due this week: N sections · X MT" -> the list filtered (?f=week, Back). Rolling date passed with no inward = "Rolling delayed" (amber, red after ROLL_DELAY_RED_DAYS) with New date / Mark received / Cancel. Every change in edit_logs.
- DB: migration 20261213090000_rm_rolling_plan (table rm_rolling_plan, party_master.transit_days, exec_settings ROLL_*; additive, idempotent – apply on Admin > Maintenance after a backup). Plain SQL in the module (guarded: nothing shows until the migration is applied).
- Code: src/lib/rm/rolling.ts (pure), src/modules/purchase/server/rolling.ts, src/app/actions/rolling.ts, src/app/(ops)/purchase/rolling/page.tsx; hooks in cockpit/server/deliveries.ts, lib/cockpit/forecast.ts (rmNote), stores/server/inward.ts (inwardsPending expected, saveInward), home page tile, hubNav, tileInventory. Test: tests/rolling.test.ts.
### RM inward – Aanchal showed "No open PO lines" (08-12-2026, Puja)
- Factory > RM inward: lines routed to a supplier by its short name ("Aanchal" from the supplier routing setting) now show under the vendor master name ("Aanchal Ispat Limited"); the name is matched by party key, one name the start of the other, never a guess (same for the "issue the indent first" check on Purchase entry).
- When a vendor still has nothing to receive, the page says why in plain words, each with a Fix button: indent still Draft (Fix – issue indent), lines already received in full (See receipts), same sections with no supplier / PO no. yet (Fix – record Tally PO), nothing ordered at all (Fix – purchase entry, open market).
- Code: vendorNameMatches in src/lib/stores/inward.ts; vendorLineOr / keepVendorLine / inwardEmptyReason in src/modules/stores/server/inward.ts; WhyEmpty in src/app/(ops)/factory/rm-inward/page.tsx. Test: RM inward, vendor Aanchal Ispat Limited, Show open POs.

### First-off sample: HO approves the blank length before the batch (08-12-2026, Puja, Lanarsy)
- Part & approved drawings: for a forming item (bent / large-radius clamp) the factory enters the actual blank length of the one sample piece; it goes to Approvals as "First-off sample: blank length for the batch" (FIRST_OFF_BLANK) and the batch stays locked until HO (Admin) approves. On approval the length is the verified blank = the cut length on the production card. Admin entering it applies at once. Logged in edit_logs.
- Handover for Minmoy: docs/handover-minmoy-2026-12-08.md (pending items).
- Code: src/lib/approvalRequests.ts, src/modules/approvalRequests/server.ts, recordFirstOff / applyFirstOffBlank in src/modules/drawingmap/server/approvedRefs.ts, PartDrawingsPage. Test: tests/firstOffBlank.test.ts.

### Part drawing stage instructions: "Feature data missing – sheet needed" (08-12-2026, Puja, Lanarsy)
- Part drawings: the Process stages table gives each stage its instruction (holes Ø × count @ positions + gauge, notches, bends with angle / position and the first-off sample, welds, threading at G.M. Dalui, marking, galvanising). When the approved sheet is not on file (approved by letter only, or missing), a stage without captured geometry now says in red "Feature data missing – sheet needed (approved drawing <no> not on file) – no dimension assumed", and so does the part view; before it read "As per route / approved drawing". New part-model flag ctx.parent.sheet (sheet on file).
- Lanarsy order 2: 19 of the 20 approved drawings have no sheet (only EPC-PD-2023-HT-015); none are in the mailbox (letter 2333 mail = 33 kV GTPs).
- Code: src/lib/fabdrawing/stageTable.ts (FEATURE_MISSING), partAssembly.ts; parent.sheet in drawingValidation service, fabdrawings generate, autoDrawings. Test: tests/stageTable.test.ts.

### Auto-assign free stock + mapping dropdown for unmapped entries (07-12-2026, Puja)
- Factory > Stock: "Auto-assign free stock" (/stock/assign?auto=1) lists every free store row (not assigned, not "Not to be cut", not on hold) with the order that uses it at the lowest scrap and the bars it needs (open pieces / pieces per bar); the rest goes to the next order, else stays free. Admin ticks "I checked the list" and "Assign all as listed" = reserved to the orders (IND-<order>-STOCK, edit_logs, production plan refreshed). Admin applying = approved (no separate STOCK_ASSIGN request).
- Production entry mapping (/production/daily/map): the dropdown now also offers draft-plan card lines, and when nothing matches the typed mark / length it still lists the order's card lines and BOM lines of the same section (else all of the order's BOM lines). Auto-map stays strict (mark + length only).
- Code: autoAssignFreeStock in src/modules/satya/server/assign.ts, autoAssignStockForm, src/app/(ops)/stock/assign/page.tsx; unmappedEntries in src/modules/production/server/entryList.ts.
### Production cards – entry per step on Stage-wise production (07-12-2026, Puja)
- /factory/production: "Production cards – entry per step" lists every open card (draft and released plans) by card -> mark (part drawing link) -> every step of its route; a step with pieces ready takes machine + qty right there, with date / shift / Production done by / labour set once on top. Cutting also asks where the material came from: card bar / new bar / old stock / offcut (offcut = old stock, remark "Cut from offcut"). Same saveEntry as Production Entry (same checks, log). Steps not ready show "after <previous step>".
- Code: src/modules/satya/ui/CardStepEntry.tsx; entryLinesAction takes operations.

### Stage-wise production: next step per stage (07-12-2026, Puja)
- /factory/production: every stage tile and the "Open orders by shop stage" table now show what comes next – MT ready now ("Make <stage> card") or MT on cards still to reach the stage and the stage they wait for ("make the <previous stage> card first"); Not in production yet = make the cutting card. Before, a stage showed only pieces ready now, so everything read 0 MT before the first cutting entry. Draft-plan cards count too (entries are allowed on them).
- Code: src/lib/satya/stageNext.ts (comingByStage), src/modules/satya/server/stages.ts, ProductionStagesPage. Test: tests/stageNext.test.ts.

### Stage entry: no "Draft – to validate" label (07-12-2026, Puja)
- /receive (Factory stage entry) card list: a card of a plan not yet released shows no status label instead of "Draft – to validate" (draft cards take entries). Test: /receive?home=production.

### Nuts & bolts quote rate, entry on the production card (07-12-2026, Puja)
- Nuts & bolts: selling price = Costing Master NB_QUOTE_RATE per kg of the finish (GI 120, MS 100 – add the two rows on the Costing Master); cost stays the purchase cost. An item quoted in kg / MT now carries its nuts & bolts and bought-outs in the rate (CEE-000545 #5817 had no rate).
- Production card (Daily plan): "Production entry →" on each card and "Entry" on each line open Production Entry pre-filled (who did it + machine as before).
- A draft plan's card (drawing / card validation pending, not released) also takes entries, noted "before release – validation pending"; its cards can no longer be regenerated once production is entered.
- Test: tests/costing.test.ts; /production/plan → card → Entry.

### Section keys keep the decimal point (07-12-2026)
- What: the section key dropped every dot, so "Flat 50x1.6" / "Sheet 1219x1.6" became FLAT50X16 / SHEET1219X16 (a 16 mm size, ten times the weight by formula). A decimal point between two digits is now kept (1.6 stays 1.6, 6.0 = 6); other dots ("PL.10", "M.S.") still go (`keepDecimals`, `src/lib/bom/parse.ts`). Found in the SECTION_REKEY_0612 dry run, which would have renamed FLAT50X1.6 to FLAT50X16: run the dry run again before applying.
- Test: tests/supplierComparative.test.ts.

### GST / TDS uploads: portal Excel read, empty AI reads not cached, failed uploads kept (07-12-2026)
- What: (1) GSTR-2B / GSTR-1 portal Excel has two header rows ("Invoice details" over "Invoice number / Invoice date", "Tax Amount" over IGST / CGST / SGST / cess) – they are joined, so the invoices are read (before: every row dropped as "invoice no. missing", nothing saved). (2) An empty AI read of a PDF is no longer kept in the AI guard cache (24 h) – the next upload reads again; stored empty answers are not served. (3) The uploaded file is archived and logged (edit_logs acc_stat_import_failed) even when nothing could be read.
- Note: portal GSTR-2B / GSTR-1 PDFs are summaries without invoice rows – upload the Excel / JSON for those.

### ISMC 200 = 200x75 (07-12-2026, Puja)
- What: the section key of ISMC 200 is ISMC200X75 (IS 808). "ISMC 200x100" was a wrong old name: "ISMC 200", "ISMC 200x100" and "ISMC 200x75x6" all key to ISMC200X75 (`sectionKey`, `src/lib/bom/parse.ts`).
- Old stored keys: run Admin > Maintenance job SECTION_REKEY_0612 (dry run, then apply). It re-keys ISMC200X100 everywhere and merges the section master row into ISMC 200x75x6 (22.3 kg/m). Costing Master rates on ISMC200X100 (RM_RATE / RM_SIZE_EXTRA) are only listed: add them again under ISMC 200x75.
- Test: tests/supplierComparative.test.ts; /admin/sections shows one ISMC 200 row after the job.

### Offer rate per set / no. / m / sqm includes bolts + bought-outs (07-12-2026, CEE-000545)
- What: an item quoted in any unit other than kg / MT is supplied complete, so its offer rate = steel kg per unit x Rs/kg + (nuts & bolts + bought-out selling value) / sets (per m: / quantity). Before, the rate was the structure steel only: the anti-climbing barbed wire and bolts were left out, and a pure bought-out item (danger board, earthing pipe) was blocked as "unit mismatch – conversion missing". kg / MT rates are unchanged. The working shows "+ Rs x bolts / bought-out" (`offerRate` otherSell, `src/lib/costing/units.ts`; costing preview / apply and the costing sheet PDF).
- Test: /costing/5813 (anti-climbing) rate per set now includes the barbed wire; /costing/5812 (danger board, bought-out only) prices Rs per set instead of unit mismatch; tests/costingUnits.test.ts.

### BOM from attachments: steel parts never left as unpriced bought-outs (07-12-2026, CEE-000545)
- What: a line that is a steel part (clamp, cleat, bracket, cross arm, channel, angle, plate, stiffener, eye bolt, hook) is always a structure BOM. When the attachments do not detail it (CEE-000545 "Stay clamps for Stay Set (4 stay per pole)"), the standard piece from the Approved Drawing Library is used (e.g. stay clamp-A FT 50x8 x 436, 2 per clamp) x the count in the line ("4 stay per pole"), with a "confirm the size with the client" note – instead of a bought-out line with no rate ("no bought-out rate for STAY CLAMP …").

### Create BOM from attachments (07-12-2026)
- What: docket costing page "Create BOMs from attachments" (+ "Redo all"), and on the item page "Create BOM from attachments": AI reads ALL docket attachments (mail PDF, drawings, BOQ Excel) in ONE call together with the docket lines, makes a draft BOM per line (structure / nuts & bolts by size / bought-out) with the files as reference, saves draft costings (price shown in grey) and runs ONE BOM check. Prices apply only via the normal check / approval.
- AI: Gemini (GEMINI_MODEL, default gemini-2.5-flash), thinking off, guard purpose costing_bom_extract; answer cached by file + line hash in drawing_ai_cache (same files never read twice; empty answers not cached). Excel goes as CSV text.
- Test: /costing/docket/415 → Create BOMs from attachments (lines with a BOM are skipped; Redo all makes new versions).

### BOM page: reference documents (07-12-2026)
- What: the item BOM & costing page now lists "Reference documents" – the file the BOM was made from plus every enquiry document on the docket (mail PDF, drawings), each opening in a new tab.
- Test: open /costing/<itemId> of any CEE-000545 item → links to the 3 enquiry PDFs under the drawing line.

### Bought-out rate from the last purchase (Puja 07-12-2026, CEE-000545 danger board)
- What: Admin › Costing Master has a new panel "Bought-out rate from the last purchase": type the item name (e.g. danger) → the latest Tally purchase vouchers (tl_purchase) and Tally purchase orders (tl_po_lines) with that name, newest first (date, voucher, supplier, item, qty, rate or amount / qty). "Use" (Admin) saves the rate as the BOUGHT_OUT rate (Rs/no, from today) of the name typed in "Save as bought-out item", rate type ACTUAL (purchase) / PO, supplier and the voucher in the source; a line not per no. / set cannot be used (type the rate yourself). Normal Costing Master audit (edit_logs).
- Files: src/lib/costing/lastPurchase.ts, src/modules/costing/server/lastPurchase.ts, src/modules/costing/ui/LastPurchasePanel.tsx, actions lastPurchasesAction / applyLastPurchaseAction.
- Test: tests/lastPurchase.test.ts. Live: search "danger" on the Costing Master; Tally purchases must be loaded.

### Default VA 25 % for items not quoted per kg / MT (Puja 07-12-2026)
- What: an item quoted per set / pc / no. / m / sqm takes the new Costing Master value VA_PCT_NON_KG ("Default VA % – items quoted per set / pc / no. / m", 25 %) as its default VA; kg / MT quotes keep VA_PCT (12 %). No VA_PCT_NON_KG row = VA_PCT as before. The VA approval band (below the default needs an Admin reason) follows the same default; the minimum VA and the rule-39 floor are unchanged. Docket VA overrides still win.
- Screens: Admin › Costing Master (Finance and VA: new row), item / docket costing.
- Test: tests/costing.test.ts. Data: add VA_PCT_NON_KG = 25 % from 07-12-2026 in the Costing Master after deploy.

### Offer line remark through the finish note (Puja 07-12-2026, CEE-000545 anti-climbing device)
- What: an assumption the party must see (e.g. anti-climbing device: "8 turns assumed – drawing NTS") now prints under the offer line: finish Other prints its note as before; any other finish (HDG / MS / painted) prints the note only when it starts with "Remark:", so internal notes ("from enquiry general note") never reach the offer (`offerFinishText` in `src/lib/finish.ts`, used by the offer PDF and the quotation page).
- Screens: Quotation page / offer PDF (line "Finish: … – <remark>"); set the note on the item (finish note).
- Test: tests/singlePieceBom.test.ts (offerFinishText).

### BOM check: general arrangement drawing shared by several lines, standard flat weights (Puja 07-12-2026, CEE-000545)
- What: CEE-000545 stayed blocked because its one enquiry drawing (whole 13 m WPB pole top: channel, plates, cleat) is attached to every line, so C4 compared each single-piece line with ALL members of the pole ("5–6 differences" on every line) and C6 compared each line with the whole pole weight (241.98 kg). Now (`src/lib/bomCheck/rules.ts`): a drawing shared by more than one checked line is a general arrangement – C4 matches a line only with the drawing members of its own marks / sections (length still ± LEN_TOL_MM; the GA's qty per set is per structure, so qty and section-paired marks are not compared; quantity stays with C7), a line with no member on it is N/A "not detailed on the general arrangement"; C6 does not compare a line with the GA weight. C6 / C3 / C9 / C12 weights: a stored key is normalised again (ISMC200X75X6.2 = ISMC200X75, a plate "PL 200x12" = FLAT200X12; the same drawing stored with spaces or underscores counts once) and a flat / round / square not in the section master takes its standard formula (W x t x 0.00785, d² x 0.00617) instead of "not in the section master". Channels / angles / pipes still need the master row.
- Screens: docket costing › BOM check (Run check now).
- Test: tests/bomCheck.test.ts (GA shared by three lines; flat formula + ISMC key). On CEE-000545 run the check: C4 / C6 no longer fail on GA members.

### Auto BOM of every enquiry line by rule + our proposal drawing (Puja 07-12-2026, CEE-000545)
- What: CEE-000545 (16 lines) got no BOM, no costing and offer value Rs 0 because the automatic routes only ran when someone opened the item costing page, and a line like "Cross Arm channel for Single Pole (Section - ISMC 200x75x6.2 and Length - 900mm)" per No. had no rule. Now:
  - New route "single piece by section + length" (`src/lib/costing/singlePiece.ts`): a line sold per No. / Set that names ONE section (ISMC / ISMB / ISA / angle / channel / flat / plate "PL." / pipe NB / round / square) and ONE length = BOM of one line (section, cut length, qty per set 1). Plate W x t = the flat key (FLAT200X12, W x t x 0.00785 kg/m x length). Weights stay standard: a formula section (flat / plate / round / square) missing from the section master is added with its formula weight (locked) and to the RM purchase list, logged in edit_logs; channels: IS 808 has one ISMC per depth, so a master row of the same depth is used; an IS 808 / IS 1239 section missing from the master gets NO weight – the line stays "Section not in RM list – cannot cost … add the section first" and the job makes the BOM once the section is in the master. Assemblies / kits / bought-outs (with, complete, bolt, earthing, insulator, danger board …) are never one piece.
  - Whole docket in one batch (`src/modules/costing/server/autoBomDocket.ts`): at enquiry intake (autoCostEnquiry), docket / item creation (autoPriceDocket) and the new job `auto-bom` (every 30 min, open enquiries only): finish from the general note → BOMs by rule (single piece, plain section, repeat product) → draft costing → ONE BOM check for the docket (check requests are held during the batch: `holdBomChecks` / `releaseBomChecks` in `src/modules/bomCheck/server/trigger.ts`, so at most one Puja mail per batch instead of one per line) → when all pass the prices are applied and the existing offer flow runs (OFFER_AUTO_SEND stays OFF = logged "would send") → our drawing (Ceebuild drawing set: cover + part drawing per mark + cutting list, drawing no. CB/<client>/I<item>) of each new BOM, also from a DRAFT BOM (proposal), attached to the offer as "Our drawing (proposal)". No AI for rule-made BOMs.
  - Lines no rule can make keep their state with a reason on the enquiry draft: "Assembly – BOM from drawing / library needed" or "Bought-out – rate needed"; the repeat-product route still applies to them first.
  - Finish (`generalNoteFinish` in `src/lib/finish.ts`): when the enquiry's general text (intake subject, project, terms, notes) states ONE finish for all items (HDG / GI / galvanised / hot dip, painted, or black / not galvanised), lines without a finish get it with source ENQUIRY and note "from enquiry general note" (edit_logs). Mixed finishes or an option ("galvanised vs painted") = left unset (still blocks the offer). A bare "MS" is material, not a finish.
- Screens: Quotation › Enquiries (draft per line with the reason), docket costing page (BOM check run "auto BOM: n BOM(s) made by rule"), item costing page (auto BOM note), Admin › Scheduler (`auto-bom`), offer log / documents ("Our drawing (proposal)").
- Migration: `20261212090400_auto_bom_job` (data only: scheduler row). Before it is applied the intake / docket / item triggers work; only the 30-min catch-up job does not run (or run it from Admin › Scheduler once registered).
- Files: `src/lib/costing/singlePiece.ts`, `src/modules/costing/server/autoBom.ts` (single-piece route, batch mode), `src/modules/costing/server/autoBomDocket.ts`, `src/modules/enquiry/server/autoCost.ts`, `src/modules/bomCheck/server/trigger.ts`, `src/modules/fabdrawings/server/generate.ts` (allowDraft for proposals), `src/modules/offer/server/documents.ts`, `src/modules/scheduler/server/jobs.ts`, `src/lib/finish.ts`; rule 162; test `tests/singlePieceBom.test.ts`.
- Test: CEE-000545 after deploy (job, or open any line's costing page): lines #5820–#5826 get a one-line BOM each (ISMC 200 900 mm; plates 200x12x330, 80x15x235, 70x8x200, 100x8x200, 65x8x200; ISA 110x110x16 x 90 mm) – unless that ISMC depth / ISA 110x110x16 is missing from the section master, then the line says so; plates are added to the section master / RM list by formula (edit_logs). One BOM check run for the batch (not one per line). Stay set, stay clamps, danger board, earthing = "Assembly – BOM from drawing / library needed"; eye bolt, nuts & bolts, anti-climbing device, H/W fittings, insulators = "Bought-out – rate needed". The offer is still blocked while those lines have no BOM / price and while finish is not specified (unless the enquiry note states one finish).

### GST / TDS statement PDF upload: "No rows could be read" fixed (07-12-2026)
- What: a PDF read that came back empty was cached, so the same file never got read again; long statements were cut at 8k output tokens; deductor TAN printed once as a heading (26AS) was dropped. Now empty reads are not cached (new cache key, old empties ignored), the read allows 64k tokens, the prompt repeats the party id per line, and the message says why: password-protected PDF (save without password / upload Excel), wrong statement type, or no rows.
- Test: Accounts › Statutory checks › Uploads › pick the statement + period › upload the PDF again → rows imported; a TRACES 26AS PDF with password → clear password message.

### Cost calculation only for Costing access, Management and Admin (Puja 07-12-2026)
- What: costing (item / docket costing, costing master, costing sheet PDFs, offer working under /costing, BOM check / offer actions that need costing) is now seen only by Admin, Management and logins given the new add-on role "Costing access (cost calculation)" – for Tanmay and Arpan. Other office logins (User / Viewer / Accounts / Office) and guests no longer open it. The enquiry list `/costing/enquiries` stays open to the office; its offer page needs costing access.
- How to give it: Admin › Users › role picker › tick "Costing access (cost calculation)" next to the person's department role (stored e.g. "User+Costing"; no menu of its own).
- Also: pages that checked role === 'User' now accept combined roles (User+Costing, User+Purchase …).
- Files: `src/lib/auth/session.ts`, `src/lib/auth/permissions.ts`, `src/lib/ui/hub.ts`; tests `tests/permissions.test.ts`, `tests/costingSheetPdf.test.ts`. No migration.
- Test: tick Costing access for Tanmay → he opens /costing/docket/415; an office login without it gets the no-access page.

### Entry-level delete with Admin approval – stores and production entries (Puja 07-12-2026)
- What: every store stock entry (found / opening / offcut / spare bars, `rm_store_stock`), RM inward lot (`rm_receipt_lots`) and card-based production entry (`production_entry`) has "Request delete" for the person who made it (or Admin; there is no department-head field, Management counts as Admin). A reason is mandatory. The request deletes nothing: the row shows "Delete pending approval (#n)" and its pcs / kg are On hold – never free, assigned, allocated, planned, cut or issued (held in `heldStockIds`, the indent stock pick / issue, card bar use, cutting jobs, daily-plan bar stock, plan from received material; a production entry's pieces are not "ready" for the next stage). The request goes to Admin › Approvals (approval_requests type ENTRY_DELETE) with the entry details, who asked, the reason and whether the entry is used now. Approve = soft delete (store row inactive, lot decision DELETED with 0 bars / kg, production entry 0 pieces + its order / mark booking 0, closed card line reopened), allocations / cutting jobs rebuilt, record in `entry_deletes` (snapshot of the old values) + edit_logs (requested by, approved by, time, reason). Reject needs a remark; the row is back to normal and shows "Delete rejected by …: remark". An entry already used (assigned, allocated, on a cutting job with a card / bookings, re-allocated by hand, bars taken by a card, earlier production entry, a later stage made from it, another pending request) cannot be requested: "Used in … – reverse that first". Only Admin has a direct "Delete (Admin)" (reason, same checks, logged; a pending request of the entry is approved with it). The old hard "Delete trial entry" in the production entry log is replaced by this soft delete.
- Screens: Factory › Stock › Offcut stock (store register) `/factory/stock?f=store` and the stock list `/factory/stock` (store rows); Stores › Stock › Scrap / wrong stock `/receive?home=stock&stage=out` (column "Wrong entry"); order › RM receipt lots (column "Delete"); Production entry log `/receive` (production) and `/production/daily/list`; Admin › Approvals / `/production/approval-requests`.
- Migration: `prisma/migrations/20261212090300_entry_delete_requests` (table `entry_deletes`, index on approval_requests(ref_table, ref_id); additive, IF NOT EXISTS) – apply from Admin › Maintenance. Before it, the buttons are disabled with "Entry delete not set up on the server yet".
- Files: `src/lib/stores/entryDelete.ts` (rules), `src/modules/stores/server/entryDelete.ts`, `src/app/actions/entryDelete.ts`, `src/modules/stores/ui/EntryDelete.tsx`, `src/modules/approvalRequests/server.ts`, `src/lib/approvalRequests.ts`, hooks in `satya/server/assign.ts`, `summary.ts`, `physicalStock.ts`, `rm/server/storeStock.ts`, `receipts.ts`, `lotAllocations.ts`, `production/server/jobs.ts`, `dailyPlan.ts`, `receiptPlan.ts`; rule 156; test `tests/entryDelete.test.ts`.
- Test: as Satya add a found-stock row (Angle 50x50x6, 6000 mm, 7 pcs) → Request delete with a reason → the row is On hold ("Delete pending approval"), not in Free stock, not offered for Assign / cutting; Admin › Approvals shows the request with "Not used anywhere (checked now)" → Reject with a remark → the row is free again and shows the rejection; request again → Approve → the row leaves stock (kept, "Deleted"), edit_logs has requested by / approved by / reason. Admin: Factory › Stock › Offcut stock (store register) → "Delete (Admin)" on a row → reason → deleted. A row assigned to an order answers "Used in order … – reverse that first".

### Approved by the client's letter = approved; approved drawing link on every factory line (Puja 07-12-2026)
- What: every Lanarsy part showed red "Approved drawing not available" because the 21 SBPDCL sheets (letter 2333 dt 28-07-2025) are in the master without a PDF. A master row with its approval letter no. / date is now treated as approved: shown as "Approved drawing <no> r<rev> (letter …)" + amber "sheet not uploaded – upload", the part drawing title block prints the approval, and the production card release is no longer held for it (red + Admin override stays only for drawings not approved at all / in the master without a letter). Section release step 3 lists them in an amber table "Approved by the client's letter – sheet to upload".
- Link on every line: Stage entry lines (all stages), Production Entry lines, Release cards, production plan view and the card PDF carry the part drawing and the approved drawing link. Without a sheet the link opens a page with the drawing no., revision, client, letter no. / date and "Upload the approved sheet"; once uploaded the same link opens the sheet.
- Process stages on every PART drawing: a PROCESS STAGES table (all stages of the part in shop order) on each part sheet.
- Files: `src/lib/drawingmap/approvedRef.ts` (approvedByLetter / isApprovedForProduction), `src/modules/drawingmap/ui/ApprovedDrawingCell.tsx`, `src/app/api/drawings/open/route.ts`, `src/modules/production/server/dailyPlan.ts` (entryLines), `src/app/(ops)/receive/page.tsx`, `src/lib/fabdrawing/stageTable.ts`. No migration.
- Test: CEE-000532 Section release step 3 – amber table, no red; Stage entry › Cutting – each line has Part drawing + Approved drawing link.

### Approved sheets from the PO documents (rules first, AI title read second) (Puja 07-12-2026)
- What: drawings that came with the PO were linked only when their file name carried a drawing no. of the approved-drawing master, so "CEEBUILD APPROVED DRAWING.pdf" or one combined PDF of 20 sheets never cleared "sheet awaited". Now (1) the file name is matched against the master AND the order's own BOM drawing nos, and old rows stored under their file name are re-checked (relabel logged in edit_logs); (2) files still unmatched get ONE lite AI title-block reading per file (stored by file hash, never read twice; cap exec_settings APPROVED_DWG_AI_MAX, default 20); a page links only on an exact drawing-key match (HT-007A never = HT-007); a combined PDF is split per drawing. Every AI link is applied at once and listed in Puja's AI review (Fix list `aidwg`); "not OK" undoes it (old label back / split sheet superseded, never deleted).
- Triggers: opening mapping / PO documents (rules only), daily job `approved-drawing-link` (07:30), button "Find sheets in PO documents" above the red alert on Section release step 3.
- Migration: `20261212090200_approved_drawing_link` (data only: AI purpose, setting, scheduler row). Before it is applied the button works; the daily job does not run.
- Note for Lanarsy (CEE-000532): the 21 SBPDCL Bihar drawings are in the library but every one is "awaiting file" – there is no PDF anywhere yet; upload them (or they are found automatically once they are in the PO documents).

### Alerts that list drawings / marks / items are tables (Puja 07-12-2026)
- What: display only. "Approved drawing not available" (Section release step 3) is a table # | Drawing No. | Status badge | Marks | Upload sheet, with total, sort (Drawing No. / Marks), first 10 + Show all, collapsible, Copy table, Download Excel. Upload sheet opens Approved Drawing Library with the drawing no. pre-filled (`/admin/drawings?upload=…`). Same table on the supply-hold notes (indent, dispatch) and the machine plan "No unit weight" list.
- Files: `src/components/ui/AlertTable.tsx`, `src/lib/ui/alertTable.ts`; test `tests/alertTable.test.ts`.

### Production card: job to In-house / Contractor per stage (Puja 07-12-2026)
- What: Satya (Production with the Drawing editor tick) or Admin sets per card stage "Job to: In-house / Contractor" (All stages shortcut) before work starts; amber "not set" never blocks release; locked once the card / plan is closed; every change in edit_logs. Printed on the card PDF; Production Entry pre-fills "Production done by" from it, and a different choice is noted in edit_logs.
- Screens: Release cards (`/production/plan`), card PDF, Production Entry (`/production/daily`).
- Migration: `20261212090100_card_job_allocation` (4 columns on card_operation). Before it is applied the cards show "Job allocation not set up on the server yet".
- Test: `tests/jobAllocation.test.ts`.

### Factory menu: Satya sees what Puja sees (Puja 07-12-2026)
- What: "practically Satya should get what Puja got on the factory page". The "Factory records" group (Indent lines to approve, Who entered what, Attendance & overtime, Tally book stock, Stores (all tabs), Stock other than RM, Common consumables · MOQ, Common spares, Semi-finished / finished, Complaints register) is back in the Factory login's menu – it was Admin / Management only since 06-12-2026. "Stores settings & WhatsApp outbox" stays Admin only. Each page keeps its own edit rights (e.g. Stock edit, Indent approve).
- Screens: left panel › Factory › Factory records (Factory login).
- Files: `src/lib/ui/hubNav.ts`; tests `tests/factoryMenu.test.ts`, `tests/uxSimplify.test.ts`. No migration.
- Test: Admin → "See the Factory menu": the Factory records group shows; log in as Satya and open Attendance / Stores.

### Factory: BOM & drawings of the orders (Puja 07-12-2026)
- What: the Factory menu had no way to an order page, so Satya / Kalyan / Avijit could not see an order's BOM and drawings ("Full mapping: BOM → approved drawing → production drawing → indent / job card, GA and assembly drawings"). New Factory menu item "BOM & drawings (orders)" lists the live orders with a BOM, orders under production (card lines or production entries) first, each with links to the order's Drawings & mapping tab and to Section release step 3. View only – edits on those screens keep their own permission checks.
- Screens: Factory › Plan & job cards › BOM & drawings (orders) (`/factory/bom-drawings`).
- Files: `src/app/(ops)/factory/bom-drawings/page.tsx`, `src/lib/ui/hubNav.ts`. No migration.
- Test: log in as Factory (or Admin → "See the Factory menu"), open the item, open "BOM & drawings" for CEE-000532 – the Drawings & mapping tab opens.

### 07-12-2026 – Master dropdowns and Audit log open again (were 404)

`src/lib/moduleVisibility.ts`: the dashboard tabs `/?tab=master` (Master Dropdowns – Party names, States, Utilities, Addresses, Statuses) and `/?tab=logs` (Audit log) were still on the spec-only hidden list, so the Admin left-panel links (Settings › Master dropdowns / Audit log (costing)) answered 404. Both rules removed.
- **Test:** Admin › Settings › Master dropdowns opens the option manager; add / enable / disable an option.

## 2026-12-09 – Approved Drawing Library: remarks on screen, PC / set items
- Every library row: "+ remark" / "edit remark" opens a text box (no browser prompt); the remark shows who changed it and when (edit_logs).
- New flag per row: PC / set item (set / nos) – badge + dropdown; migration 20261214160000_approved_drawing_sale_unit (sale_unit).
- Maintenance job PC_SET_ITEMS_0912: remark on CCPL/ES/01, CB/2025/COIL-ER-24, CCPL/EP/01 (+ letter 375 PDF awaited) and CB/2025/GI-PIP-ER-40x3M-24, unit set / nos; existing remarks kept.

## 2026-12-09 – Lanarsy PO 112 Lot 1 call in the app, sent copy, P1; section → machine from entries
- Maintenance job LOT1_PRIORITY_PO112: records the Lot 1 inspection call (letter CCPL/LANARSY-SBPDCL/2026-27 of 08-12-2026, 58 lines, 7868 nos, 31958.9 kg, ready 18-12-2026) as Sent by hand – no mail, reminders marked done; links the letter on the order as the call's "Sent copy"; sets Priority 1 (all stages) on every matched BOM mark (drawing no. + mark + length; unmatched listed, never guessed).
- Migration 20261214150000_inspection_call_sent_copy: inspection_calls.sent_copy_key / sent_copy_name; the call shows "Sent copy" (link).
- Maintenance job SECTION_MACHINE_FROM_ENTRIES: section → machine from the machine most pieces were entered on; fills only unmapped sections.
- Test: Admin › Maintenance – apply the migration, dry run the jobs, check, apply; order PO 112 › Inspection plan shows the call with Sent copy; Mark priority lists the P1 marks.

## 2026-12-09 – Stage entry: entries shown under their own line
- Stage entry (Cutting cards and later-stage line items): every saved entry (date, shift, pcs, machine, name) is listed right under its own order · mark line; a finished line stays in its place marked "Done ✓" instead of moving to a separate Completed list.
- Test: Factory › Stage entry › any stage › + Entry on a line, save – the entry appears under that same line.

## 07-12-2026 – Drawing approvals open to Satya (Production)

New capability `drawings.approve` (Admin, User, Execution, Production; `src/lib/auth/permissions.ts`): drawings are approved by Satya.
- Drawing for approval (order Drawings & mapping tab, PO documents, docket item costing): generate / regenerate, submit to client, record client comments, record client approval with the signed copy.
- Approval register (QAP / drawing / AD sent): add and update entries.
- Uploading drawings, BOM edits and assembly drawings stay office-only (`drawings.edit`); Fix line unchanged.
- **Test:** log in as Satya (Production) → an order's Drawings & mapping tab → Drawings for approval buttons are active; approval register entries can be updated.

## 07-12-2026 – GST / TDS checks: statement upload with PDF, period picker, GSTR-1 / TDS return fix

**Screen:** Accounts › GST / TDS checks (`/accounts/statutory-checks`), Uploads section (`StatementUploadFields.tsx`).
- File accepts PDF (plus Excel / CSV, JSON for 2B). A PDF is read once by AI into the same rows (cached per file hash in acc_ai_cache, purpose `stat_pdf_read`, migration `20261212090000_stat_pdf_read` adds it to the AI allow-list); the checks stay rule-based.
- Period follows the statement: month picker for GSTR-2B / GSTR-1 / GST-TDS, FY dropdown for 26AS / TDS return; checked on the server (month 01-12, FY = yyyy-yy+1). Top FY filter is a dropdown.
- Statement fixes: GSTR-1 and TDS return header patterns had `s*` for `\s*` (invoice no. / value / amount / TDS columns not found); IGST ("Integrated Tax") was skipped as a "rate" column – now only a "Rate" column is skipped.
- **Test:** upload a GSTR-2B PDF for a month and a 26AS PDF for FY 2026-27; Rows count = rows in the PDF. `tests/statementUpload.test.ts`.

## Job-work bills → orders (Puja 06-12-2026)
- What: every galvanising / job-work bill in Tally (T06, `tl_jobwork`) is linked to its order. The rules are tried in order: (1) the Tally order ref on the bill, which is never overridden; a ref that is not in the app is flagged and no order is ever created twice. (2) A challan / DC no. on the bill = our OUT challan (app galvanising challans, gate sheet, Tally job-work movements / delivery notes) → that order. (3) Our sales to the client within JW_ORDER_SALES_DAYS (30) after the bill, with the same item and the kg within JW_ORDER_KG_TOL_PCT (5 %). (4) Galvaniser + kg + JW_LEGACY_WINDOW_DAYS window against the orders running then. One order = auto-linked (`tl_order_links`, "Auto – …", edit_logs). Unclear = Fix list `jworder` with the candidates. "No order – repairs, trials, own use" needs a reason. A linked bill is never re-matched.
- Back-mapping: galvanising / job-work cost per order; per galvaniser Rs/kg vs today's rate contract ("above contract" in red), weight gain % (galvanised billed vs black sent) and the P10–P90 gain band.
- Screens: Accounts › Tally checks › Job-work bills → orders (`/accounts/jw-orders`), with a "Run auto-link now" button. The scheduler job `jw-bill-legacy` also runs the auto-link.
- Files: `src/lib/accounts/jwOrderMatch.ts`, `src/modules/accounts/server/jwOrders.ts`, `src/modules/fix/server/jwOrderProvider.ts`. No migration.
- Test: `tests/jwOrderMatch.test.ts`. On the server, open the page, run the auto-link and check a few auto-linked bills against their challans.
### Duplicate-PO warnings: same items and quantities only (Puja 06-12-2026)
- What: the "another PO for the same party and project" check now needs both POs to have the same items and quantities. Lines are compared regardless of their order, and units like MT / MTS and NO / NOS count as the same. The PO lines as printed are used, else the order lines. A PO without lines is never flagged. Laser issues separate POs per project / package, so the 13 warnings on the Laser Assam POs were false alarms.
- Old open checks that no longer qualify are closed on the next scan, never deleted. They get status Dismissed, remark "Auto – items / quantities differ", decided by "system", and an edit_logs entry.
- Screens: Orders → PO checks box, and the PO checks on the order page.
- Test: `tests/poLifecycle.test.ts`. On the server, open Orders; the Laser Assam pairs should be gone after the scan runs.
### QC instruments (F-09) entry; Home steel "No physical check yet" (Puja 06-12-2026)
- **Lab & Instruments (`/quality/lab`):**
  - QC can add several instruments in one table, with a certificate upload on each row. Each instrument goes to Puja for approval.
  - A new calibration of an approved instrument (date, due date, lab, certificate) also goes to Puja (INSTRUMENT_CALIBRATION) and applies once she approves. The old calibration stays until then.
  - Approved instruments that have a certificate and a due date not yet passed clear the "CALIBRATION F-09 TO BE ARRANGED" flag that blocks inspection calls.
- **QC page:** shows "Instruments: N active · M awaiting approval · K calibration due". Each figure opens the filtered list with a Back link.
- **Steel stock:** Home, the Stock page and Management Review now show "No physical check yet" instead of "0% verified". Only counts on or after acc_settings STEEL_STOCK_FROM (24-11-2026, migration 20261210160000) count as verified.
- **Test:**
  - As QC, add 2 instruments in the table and check both show as awaiting approval.
  - Approve them, then check the QC page counts move and the order's QA tab no longer shows the F-09 flag.
### Job-work Bill Check fixes + GI master as galvaniser rate contract (Puja 06-12-2026)
- **Challan / site on the bill:** read from the Tally bill narration by whole words. "site: ARGES" (cut from "JOB WORK CHARGES") no longer appears, and "/" stays inside a challan no.
- **Bills with no qty:** bills with no qty, or qty ≤ JW_BILL_MIN_QTY_KG (1), show "no qty in Tally bill". Their rate is checked on the challan weight, and they are kept out of the rate-increase tile.
- **Rate increases:** compared only within the same process line.
- **New Maintenance job JW_LEGACY:** loads the AD Report gate sheet (OUT / IN-OUT) and the server 242 job-work challans from xlsx / csv into `jw_legacy_moves` (dry run, apply, undo), then re-runs the legacy match.
- **GI master as rate contract:** the Galvanising masters job now also writes the GI master as galvaniser rate-contract lines (item, IS/CS, zinc %, labour Rs/kg). Every galvaniser bill is checked against them with GI_CONTRACT_TOL_PCT (0 %). A bill above contract shows "above contract – debit note candidate", and a new tile opens those bills.
- **Migration:** 20261210110000_jw_legacy_moves.
- **Test:**
  1. Apply the migration and re-run Galvanising masters. A DC Power bill at Rs 10/kg against the Rs 6 contract should be flagged.
  2. Upload the AD Report and/or the server 242 export to JW_LEGACY. Run the dry run, then apply.
### Executed orders + Unbilled dispatch check (Puja 06-12-2026)
- **Executed qty / value:** an order's executed qty and value are now the Tally sales invoices mapped to it, plus dispatches dated before Tally data starts. App dispatch entries alone count only as "material out". This shows on Pending orders (Executed MT with its source, and Material out MT) and on the order page card "Where this order is".
- **New page `/dispatch/unbilled`:** Dispatch → Unbilled dispatch; for Accounts, under Accounts → Tally checks.
  - Every OUT from the app, the gate sheet or Tally is checked. Server 242 is shown as "not loaded".
  - Each OUT is matched against a Tally invoice within 15 days, or a return / job-work receipt within 60 days.
  - A match needs the same party and size, and the weight within ±1 %. A galvanised return may weigh up to 10 % more.
  - Unmatched lots: 0–7 days = amber "Awaiting bill", older = red "Unbilled dispatch – check".
- **Fix button on each row:** Link invoice, Link return, or Mark as sample / replacement / inter-company. Marks and links outside the rules need Admin.
- **Home tile:** "Unbilled dispatch: N lots · X MT · ₹Y". The red lots are also counted in "Gaps to fix".
- **Auto-linking:** the daily job `unbilled-dispatch` and the "Run check now" button record the rule matches.
- **Migration:** 20261210100000_unbilled_dispatch (settings + scheduler job).
- **Test:**
  1. Tap the Home tile.
  2. On each row, check the source, vehicle and weight, and the amber / red states.
  3. Use Fix → Link invoice on one row.
  4. Compare the executed MT on Pending orders with the sales map for dockets 531 / 538.
### Steel RM rate stage B; enquiry auto-close; /workflow; Tally receipts → orders; tile drill-down; rate banner + welding basis (Puja 06-12-2026)
- **Steel rate (stage B), migration 20261210120000_rm_rate_enquiry:**
  - **Costing Master:** the RM purchase list has new columns "Rate used today", "Firm / Provisional", "Age (days)" and "Enquiry status". Count tiles filter the table (`?rm=`). The Qty slabs and Size extras tables are Admin only.
  - **Enquiry job `rm-rate-enquiry`:** one enquiry for the stale steel families, one mail per regular supplier, subject tag `[CB-RATE-id]`. n8n sends it from the Laser mailbox via GET / POST `/api/n8n/rm-enquiries`; the app never mails.
  - **Enquiries stay DRAFT for now:** the enquiry text has not been approved yet. Each draft has a Send button on Purchase home.
  - **Supplier replies** come in through `/api/n8n/rm-quote` or the hand entry on Purchase home. Replies that pass the checks become QUOTE rates; the others wait in Approvals as "Steel rate offer".
  - **No reply:** the flag "No steel offer from <supplier>" has a Fix button. `/api/n8n/rm-rate` also takes RM_INDEX.
- **Enquiry auto-close, migration 20261210150000:**
  - The daily job `enquiry-auto-lost` closes an open enquiry once it is more than plan_settings.enquiry_auto_lost_days (30) past its due date. It is closed as "Lost – no response (auto)", logged, and can be reopened.
  - The days, a dry run and "Close these now" are on Admin › Planning Settings.
  - Lost / regret dockets drop out of Approvals, My tasks and the cockpit.
- **New page `/workflow` ("How the app works"):** a graphical flow from enquiry to collections, showing for each step who does it, the rules and the page links. Every role can open it.
- **Tally receipts → orders, `/accounts/receipts-map`, Fix list `rcptorder`:**
  - Rules, in order: invoice ref → that invoice's order; order ref; advance / on account; party + amount = one open invoice.
  - One fit = auto-linked, and the order gets a collection (reference TALLY-RCPT:id). A collection already typed in the app is reused, never doubled.
  - Runs in the daily job `tally-receipt-link`.
- **Tile drill-down:**
  - Home, Control Tower, Accounts dashboard and Money tiles open `/drill/<key>`, the exact records behind the number.
  - The heading shows the tile name, figure and count, and "List total = tile ✓/✗". Back keeps the page's filters. A 0 tile shows "why 0".
  - Admin → "Tiles without a list" (`/admin/tiles`) lists the tiles that do not drill down yet.
  - A note on Control Tower explains Outstanding tile vs the table line.
- **Costing rate banner + welding basis, migration 20261210130000:**
  - **Rate banner:** one-line banner, "Update rates" (opens the Costing Master filtered, with Back) and a table of only the rates the costing uses. Amber above RATE_AGE_DAYS OK_DAYS (7), red above RED_DAYS (30).
  - **Offer blocked:** a red rate blocks the offer PDF / auto-send unless an Admin overrides with a reason.
  - **Welding basis per docket:** welded %, weld-m and joints per MT, taken from the client's usual ratio, else past orders ("Assumed – from N past orders"), else the safe slab. Only a saved basis is costed (WELD_COST, ESTIMATE defaults – Puja to confirm). The offer then prints Assumptions and Variation (welding) terms.
  - **Re-price:** the BOM welded % vs the priced % over 5 points shows "Re-price", and contract review approval then needs a remark.
- **Test:** apply the migrations on /admin/maintenance, then:
  1. Run the dry runs on Planning Settings and the receipts page.
  2. Tap each Home tile.
  3. Open a docket costing with old rates.
### Tile drill-down – the remaining tiles (Puja 06-12-2026 tile rule)
- **Money / management / accounts** (`src/modules/drill/server/moneySources.ts`, `src/components/hub/FilterHead.tsx`):
  - Pages: Control Tower PO profit, Home VA vs floor, Management review, MIS strip, Accounts dashboard (bank, cash red weeks, BG/LC alerts, licences, payment plan), Money Billed FY, Finance → Profit, Receivables / Payables ageing, Approvals, Pending inputs, and every Accounts sub-page (bill check, job-work orders, sales map, party map, LC/BG, mapping, short payments, GST/TDS).
  - Each tile opens `/drill/<key>`, or filters the list on its own page with a heading line (Back · tile · figure · rows · list = tile check).
  - A ratio tile (VA %) opens its parts.
  - EBITDA, Net profit and Cash open with "not loaded", never 0.
- **Factory / quality / sales / admin / record pages** (`src/modules/drill/server/opsSources.ts`, `src/components/hub/TileFilter.tsx`):
  - Quality / QC, Enquiry, Growth (8 of 13), Assets, Scrap and the vendor page open `/drill/<key>` lists.
  - Stock grades, Vendors, Machines, Asset register, Usage, Legacy data, Legacy dispatch PO, the order page and the galvanising challan filter their own list. The filter is kept in the URL, with a heading and "Why 0".
  - Shared-table tiles show "tile · kg · N rows".
- **Left without a list:** statuses, dates, ratios and averages (e.g. Growth utilisation / funnel, vendor score, order dates), order ledger "Out (MT)", and a few order-page tab totals. Each is listed with its reason on Admin → Tiles without a list.
- **Test:** open each tile on these pages. The heading should repeat tile + figure, "List total = tile ✓" should show, a row should open its record, and Back should return with the filters kept.
### PO no. booked without the "PO NO-" label (Puja 06-12-2026)
- **What changed:** "PO NO-PF25Y-00267" (also "P.O. No.:", "PO Number", "PO #") is now saved as PF25Y-00267 when an order is booked. This applies to PO intake confirm, a PO no. edited on the order, new orders, and Create order from Tally. The duplicate check compares the numbers without the label, so both spellings land on one order and never create a second one. A bare "PO-1234" is kept as written. Code: `src/lib/orders/poNumber.ts`.
- **Test:** confirm a PO whose number reads "PO NO-PF25Y-00267" while PF25Y-00267 is already an order. It is refused as a duplicate of that order. Booked fresh, it is saved as PF25Y-00267 (`tests/poNumberLabel.test.ts`).
### Menus for every role except Factory; left panel hide / show; Rule book statuses (Puja 06-12-2026)
- **Every role:** starts with Today / My tasks. No section heading is repeated over a screen of the same name, and Sales no longer has a "Sales" heading nested inside it.
- **Accounts:**
  - The Accounts button opens the Accounts dashboard. The rest is grouped as Billing · Collections · Payments & bank · Tally checks.
  - "Sales not mapped" is renamed "Tally sales ↔ orders".
  - Order cost mapping and Inter-company moved to Management; Accounts settings moved to Admin.
- **QC:** "Lot sampling / stage inspection" (`/factory/qc`) is at the top. The NCR, instruments and calibration registers are lower down.
- **Management:** about 10 review items; everything else is under a collapsible "More (view only)". Management can still open every page.
- **Admin:** the ADMIN block holds Settings, Masters and Data imports, plus "Open items · data pending" and the Rule book.
- **Left panel:** "« Hide panel" at the top of the panel and a "»" tab on the window edge to reopen it (desktop only, remembered).
- **Rule book (`/rules`):** every rule was checked against the code and now notes where it is built, or "Pending – …". Rules R110–R154 were added. Counts: Done 90, Partly 55, Not done 10.
- **How to test:**
  - Use Admin's role buttons to view each role's menu.
  - Open `/rules`.
  - On desktop, click « and », then reload: the panel should stay as you left it.
### Factory menu restructure (Puja 06-12-2026)
- **Factory starts with Today** (My tasks, Today on the floor).
- **One "Stage entry" screen** replaces the 7 stage items. Pick the stage, then enter lot by lot with the sample check. Old stage links open this screen.
- **One Stock page** (`/factory/stock`) replaces the 6 stock views. It has filter chips with totals, and the filter is kept in the URL. Old `/purchase?t=` links redirect here.
- **One "Section release" screen** (`/factory/section-release`) has three steps: part list & bar lengths, part drawings to validate, and the production order with both drawings. The old URLs open their step.
- **Stores** is cut to Issue, Inward and Physical count.
- **Moved out of the Factory menu:**
  - Who entered what, Attendance, Tally book stock and the other stores pages are now under "Factory records (Admin)" for Admin / Management, and are found by search.
  - Indent lines to approve has its own page, `/planning/indent/approve` (Purchase › Indents; Office can open it).
  - The QC lab belongs to the QC role.
- **"Add photos"** on RM inward and on galvanising OUT / IN challans. Each photo goes to S3 and gets one lite AI read, cached by the file's hash. The read only pre-fills the form (in yellow) for the user to confirm.
- **Migration:** 20261210190000_factory_photos.
- **How to test:**
  1. Log in as Production and check the menu.
  2. Open `/receive?home=production&stage=bend`: the stage picker shows with Bending picked.
  3. Open `/purchase?t=of`: it goes to `/factory/stock?f=of`.
  4. Open `/planning/validation`: Section release opens on step 1.
  5. On RM inward, add a slip photo and check the yellow fields.
### Purchase screen counts Draft and legacy indents (Puja 06-12-2026)
- **`/purchase` card "Raw material on indents · N MT"** (was "Section needs over open indents", issued only = 2.1 MT LCC plates):
  - Per section: Issued · Received · Ordered · To order · Draft · Legacy · Orders.
  - A footer line gives the totals by status.
- **Counting rules:**
  - Only issued indents count in To order.
  - Draft = not issued yet.
  - Legacy = old indents of closed contracts. They are a record only and are never pending; the purchase is traced via Tally.
  - Legacy lines are counted whatever the order's state.
- **Purchase home:** new tile "Raw material on indents (MT)" showing Issued / Draft / Legacy. It opens the card above.
- **How to test:** open `/purchase/home` and `/purchase`. The tile total must equal the card total.
### Home fixes 11–14: Collected, steel stock, stock on hold, steel gaps (Puja 06-12-2026)
- **(11) Collected (month):**
  - Home and Money show the Tally T09 customer receipts dated this month, whether or not they are matched to an order. Last month shows under the figure.
  - Receipts marked OTHER on Receipts → orders are left out.
  - The drill `/drill/collected-month` lists the same lines, so list total = tile. Add `?m=yyyy-mm` for another month.
- **(12) Steel stock:** the Home tile shows the same figure as Factory › Stock "All stock" (one function, `steelStock()`). The drill lists the same rows.
- **(13) On hold:**
  - Store rows marked "Not to be cut" (wrong material / to return), or proposed for an order, are "On hold". They count in total stock but never in Free.
  - New chip "On hold (not free)" on `/factory/stock`.
  - Home shows free · assigned · on hold.
- **(14) Accounts steel gaps:**
  - Steel stock and kg-flow gaps are compared only from acc_settings STEEL_STOCK_FROM (24-11-2026).
  - Older gaps are not listed, aged or mailed, and show "Before opening stock – not a gap".
  - The monthly gap mail stays OFF.
- **How to test:**
  - Home Collected = the sum of the Dec T09 receipts on the drill.
  - Home steel MT = `/factory/stock` "All stock".
  - Set "Not to be cut" on a free store row: it moves from Free to On hold.
### Fix list 06-12-2026: items 1–10, 15–25, 31 (Puja)
- **Supply history (1–5):**
  - "Supply history (from Tally)" is a closed status. Mapped Tally invoices count as dispatched: supplied = the higher of app dispatches and Tally kg, and Nos / Mtr / Set orders close when Tally covers every PO line.
  - TALLY_HISTORY tags orders already made from Tally (PF25Y-00267).
  - Create order from Tally defaults the docket to one dated on or before the PO, else "No offer – supply history". The order lines are the Tally lines in the Tally unit; no BOM or quotation lines are copied.
  - CB-SO/… refs are never an order.
  - Migration 20261211100000_tally_supplied_index.
- **Tally mapping (6–10):**
  - Saved sales links are never undone: lost ones are put back from edit_logs, and rule matches are saved as "Rule – …".
  - Same-party, same-state POs are offered on Fix.
  - Job-work bill matching gaps are closed.
  - New `/accounts/dn-orders` matches Tally delivery notes to orders (Fix list `dnorder`).
  - Receipts link as collections even before the receipts migration, and the auto-link runs after every Tally load.
- **E-way, vendors, settings, users (15, 20, 21, 29):**
  - The e-way bill no. is read under every Tally name, and "not loaded" is no longer shown as "missing".
  - Vendor "To fill in" column and duplicate-vendor merge (Admin, preview, Undo).
  - Galvaniser dropdowns list GI-contract galvanisers only.
  - New field "Puja's mobile (LCC notices)".
  - Duplicate / demo logins are flagged with Deactivate.
  - Migration 20261211140000_vendor_merges.
- **RM receipts / indents (16–19):**
  - A typed lot weight more than RECEIPT_WT_PCT (25 %) from length × nos × kg/m is refused, with a "Looks like MT" hint.
  - The purchase entry has a "Material received on" date.
  - Maintenance job RM_FIX_0612 corrects lot weights, recomputes vendor scores and legacy bars, and reports received MT by receipt date vs entry date.
  - No receipt on Draft / Legacy indents; existing ones are in Fix list `rcptdraft`.
  - "All open MT" leaves legacy out.
  - New Purchase home tile: Inwards pending.
  - Migration 20261211130000_receipt_weight_limit.
- **Factory / QC (22–25):**
  - "Required instruments" on `/quality/lab`; spec mismatches go to Puja.
  - "Marking / numbering" is one stage name, and Notching is its own stage.
  - Drawings to validate shows one count with a due date, plus "Validate whole sheet".
  - Stores menu items are hidden while the item master is empty.
  - Screen codes (SAT-01 …) are no longer shown.
  - Migration 20261211150000_lab_instrument_needs.
- **Enquiries (31):**
  - "Approved – not sent" list.
  - Docket numbers are allocated under a lock, one docket per enquiry; shared dockets are listed for Admin.
  - A PO booked marks the enquiry Won.
  - "Regret?" batch list.
  - Migration 20261211160000_enquiry_offer_fix31.
- **How to test:** apply the migrations on `/admin/maintenance`, then do dry runs of TALLY_HISTORY (expect 130 to create, 2 CB-SO skipped) and RM_FIX_0612. Then open `/accounts/sales-map` (Run auto-link), `/accounts/dn-orders`, `/accounts/receipts-map`, `/quality/lab` and `/costing/enquiries`.
### Database restart / recovery handled (Puja 06-12-2026, after "the database system is in recovery mode" on login)
- **Connection retry** (`src/lib/prisma.ts`, `src/lib/db/transient.ts`):
  - While PostgreSQL restarts or recovers (57P03), refuses new connections (53300 too many connections) or cannot be reached, the app retries opening the connection: 0.5 s, 1 s, 2 s, 4 s … within DB_CONNECT_RETRY_MS (default 15 s).
  - Only the connect step is retried. No SQL has run at that point, so a save is never done twice.
  - An idle connection dropped by a DB restart no longer crashes the app.
- **Sign-in:** a database error during login (password, Google, Cloudflare silent sign-in) shows "The database is restarting…" instead of the raw Prisma text. The login page checks every 10 s and reloads itself when the database is back.
- **Every app page:** a new error screen asks `/api/health?db=1`.
  - Database restarting = "Database restarting", and the page reloads by itself when it is back.
  - Any other error = "Something went wrong" + Try again, with the reference for the administrator.
- **`/api/health?db=1`:** reports db ok / restarting / error, always with status 200, so the deploy check is unchanged.
- **How to test:**
  1. Stop PostgreSQL for a minute and open the login page: "database is restarting" shows, and it signs in again once PostgreSQL is back.
  2. Open `/api/health?db=1`.
### Mill TC reading runs in the background (Puja 06-12-2026)
- **New scheduler job `tc-read`**, hourly at :20:
  - A mill TC attached directly on a receipt first gets a TC record.
  - Then every uploaded TC file not read yet, new or old, is read once: one cached AI call per file hash, 40 files per run.
  - It saves heat no., grade, C, Mn, S, P, Si, CE, yield, UTS and elongation per heat. The values wait for Admin confirmation on Mill TCs.
  - A file that fails 3 times is skipped (logged in edit_logs).
  - With AI reading off in Stores settings, nothing is read.
- **Inspection › Chemical / Mechanical:** the old button becomes "Read now (Admin – also runs by itself every hour)".
- **Migration:** 20261211190000_tc_read_job (registers the job).
- **How to test:** apply the migration, wait for the next :20 run (or run `tc-read` from the scheduler), then open Mill TCs: read files show their heats and values.
### Uploads saved in Google Drive (Puja 06-12-2026: Drive only, service account, anyone with the link)
- **Where uploads go:** `src/lib/s3.ts` is the one file store for all uploads (PO copies, drawings, TCs, photos, challans …).
  - With `FILE_STORE=drive`, every upload goes to Google Drive (`src/lib/driveStore.ts`), in a sub-folder per kind (rm-receipts, drawings …) under the Ceebuild uploads folder.
  - Each file is shared "anyone with the link can view" (view only).
  - The app finds a file by its key (sha1 in appProperties, full key in the description).
- **Reads:** Drive first. During the move, the app falls back to S3 for files not moved yet.
- **Job `drive-move`** (every 30 min, 300 files per run): copies every old S3 file to Drive under the same key and records it in `drive_moves`. S3 is never deleted by the app; once the job reports 0 left, S3_* can be removed from the server.
- **Server environment** (never in the repo):
  - `FILE_STORE=drive`
  - `GOOGLE_DRIVE_SA_KEY` (the service-account JSON, raw or base64)
  - `DRIVE_ROOT_FOLDER_ID` (a folder in a SHARED drive, with the service account as Content manager, and sharing outside the organisation allowed for "anyone with the link")
- **Migration:** 20261211200000_drive_file_store.
- **How to test:**
  1. Set the three variables and restart.
  2. Upload a TC: it appears in Drive › Ceebuild uploads › rm-receipts, shared by link.
  3. Open an old file: it still opens (from S3) until `drive-move` has copied it.
### File links open on Google Drive directly (Puja 06-12-2026)
- **Drive store on:** with FILE_STORE=drive, every file link in the app (attachments, drawings, order documents, QA records, record files, register copies, vendor docs, legacy files, posters, receipt photos, screenshots) first checks access in the app, then sends the browser straight to the Drive link. The link is "anyone with the link can view", so no Google sign-in is needed. The file then loads from Google, not through the app.
- **Images** use Drive's direct image link, so they still show inside the page.
- **Bytes from the app:** `?raw=1` keeps the bytes coming from the app (used by the drawing tagger, AI reads and PDF building).
- **Not moved yet:** a file not on Drive yet is served by the app as before.
- **Code:** `src/lib/fileLink.ts` (`driveRedirect`).
- **How to test:** with Drive on, open a TC or drawing link: the browser lands on drive.google.com. Then open the same link with `?raw=1`: the app serves the file.
### Purchase position, PO placed by mail, Aanchal receipts 04/05-12 (Puja 06-12-2026)
- **Purchase position (`/purchase` card, Purchase home tile)**, per order × section:
  - Required (Issued + Draft indents)
  - Not indented (BOM of live orders without an indent; supply-hold lines shown as "BOM on hold")
  - Ordered (indent lines with a PO, Draft indents too, plus POs placed by mail)
  - Received (standard kg)
  - To order = required − ordered, Draft included
  - Legacy, record only
- **PO placed by mail (`/purchase/mail-po`, Purchase › Purchase orders):**
  - Header: PO no., supplier from the vendor master, date, Rs/kg, tolerance.
  - Lines: order, section, length, bars. Each line is booked on the indent line it covers (Draft too), else an extra indent line is made.
  - Logged. Nothing is ordered to Sanjay Steel.
- **Supplier length step:** exec_settings RM_SUPPLY_STEP_MM (100). The ordered length is rounded up to the step before the + tolerance check (5496 → 5500; 5510 = OK).
- **Receipt lot kg** = measured length × nos × section master kg/m. A typed weighbridge figure is kept in `weighed_kg` and shown with its difference.
- **Maintenance job AIL_REMAP_0612** (dry run first), for invoices AIL/P/26-27/1340 and 1344:
  - R-PO-138 line: ISA 75x75x6 × 4700 × 84 for OZ26826-003.
  - RCV-261205-191833: the 5000 mm × 84 lot moves to that line as "Over length +300 mm". The offcut (25.2 m ≈ 171 kg) stays pending the vendor's reply.
  - The 4270 mm × 1 lot is accepted and goes to LCC 42008150 mark 4P-6.
  - RCV-261205-153513: Flat 50x8 5550 mm accepted.
  - Lengths are re-judged with the step, and weights are set to standard. Vendor checks re-run without messaging the vendor, which removes the false "Excess 154 vs 84".
  - Anything not found is reported, never guessed.
- **Migration:** 20261211170000_rm_supply_step_weighed_kg.
- **How to test:**
  1. Apply the migration and dry-run AIL_REMAP_0612. Check the Summary sheet: every step should be found.
  2. Apply.
  3. Open `/purchase`: Lanarsy, AKS and the Uttarakhand orders show their required / ordered / to-order figures.
### Open orders by shop stage – share of open MT (Puja 06-12-2026)
- **Factory › Production (`/factory/production`)**: new card above the Stage pipeline – one stacked bar + table of stage / MT / % of the open MT.
  - Open MT = BOM kg − dispatched of live orders with a BOM (orders without a BOM are counted in a note).
  - Each stage = kg waiting at that stage (same figures as the Stage pipeline; Ready = made, not dispatched); the rest = "Not in production yet (steel to buy / receive / plan)".
  - If the stages add up to more than the open BOM MT, the shares are of the stages' total and the card says so. With `?order=` it shows that order only.
- **Code:** `src/lib/satya/stageShare.ts` (pure), `productionData` in `src/modules/satya/server/stages.ts`; test `tests/stageShare.test.ts`.
- **How to test:** open `/factory/production`; the % column adds to 100 and the heading MT = open BOM MT.
### BOM backfill + legacy cycle (Maintenance job BOM_BACKFILL_0612, Puja 06-12-2026)
- **Every order without a BOM** (Cancelled skipped) gets a DRAFT BOM – "Draft – not validated (backward mapping)". Source, first that gives pieces: planning register lines (lines without an order linked by PO key / saved Tally ref) > the docket's confirmed quotation item BOMs > Tally sales mapped to the order (one piece per Tally item, no marks, "No mark / drawing – from Tally invoice …"). No source = listed "BOM needed".
- **Indent for orders without one:** sale effected / closed / supply history = LEGACY from the register (LG-<order>-<old indent> / -STOCK), else LG-<order>-BOM (one line per section); live orders = DRAFT IND-<order>-n from the draft pieces (length rounded up to the supplier step, never issued, no supplier routing – review before issuing).
- **Old cycle closed** for every LEGACY indent line (new and existing): PO (line PO no. confirmed by the Tally purchase, else the one Tally purchase of the section before the first sale; several = "PO to confirm") → received → assigned to order + mark → sold (Tally sales, FIFO). Kept only in `legacy_cycle_entries`, never in live stock / open indent MT / RM pending / cockpit / cash flow. Order cycle CLOSED when purchased ≈ assigned ≈ sold; else bought-not-sold = accumulated stock (never scrap), sold more = from old stock.
- **Screens:** Admin › Maintenance (sheets Summary / Orders / No source / Cycle per order / PO to confirm / Cycle lines / Cancelled / Ambiguous PO key). Migration 20261211210000_legacy_cycle_entries.
- **How to test:** apply the migration, dry run, check dockets 531 / 533 / 538 and the Lanarsy / UPCL orders, apply with "checked the report"; the order's BOM tab shows the draft BOM, RM indent the LG- / DRAFT indent; Undo removes BOMs, indents and cycle entries and restores the register lines.
### No QAP for Bihar, KESCo and Assam orders – standard MQP annexed (Puja 06-12-2026, "for the time being")
- exec_settings **QAP_NOT_REQUIRED_FOR** (Inspection group, editable; default "STATE:Bihar; STATE:Assam; PARTY:KESCO; PARTY:Kanpur Electricity"; empty = QAP everywhere as before). STATE = the order's state; PARTY = a word in client / end client / project.
- A matching order: QAP required = No (no "QAP required – not approved" open point, not in "Order settings not set"), the inspection call has no QAP gate (the checklist says "QAP not required – … (standard MQP annexed for reference)").
- **Standard MQP** (`/orders/<id>/standard-mqp`, link on the order's Inspection plan): one short table – RM, cutting, punching / drilling, bending / welding, marking, galvanising, final, packing – reference only, no hold points; browser Print to annex as PDF.
- Code: `src/lib/qa/qapScope.ts`, `src/modules/qa/server/qapScope.ts`, `qapStatusForOrder`, `orderPending`, `orderInspectionPlan`. Migration 20261211220000_qap_scope. Test `tests/qapScope.test.ts`.
- How to test: apply the migration; open a Bihar / Assam / KESCo order – Inspection plan shows QAP required = No and "Standard MQP (annexed)"; raise an inspection call – no QAP red item. A UPCL / Uttarakhand order still needs its QAP.
### Production planning from received material (Puja 06-12-2026 – Aanchal Ispat 4–5 Dec receipts)
- **Run on the server first (Admin › Maintenance, dry run → check → apply):** migrations 20261211230000_rm_lot_allocations, 20261211233000_machine_day_plan_settings, 20261211234000_kerf_default_3; then jobs SECTION_REKEY_0612 (one key per section + MT-typed lot weights → kg), LOT_ALLOC_0612 (lots → orders), AIL_REMAP_0612 again (5000 mm lot → On hold – vendor's reply).
- **Lots → orders (`rm_lot_allocations`):** each received lot is split – the indent line's order first, then other live orders by priority (High > Normal > Low, due date), the rest Free stock. Re-runs after every receipt, lot decision, re-plan and BOM ✓ Correct. /planning/receipt and order › RM Receipt show "Allocated to" (PO, bars, kg, basis) + Re-allocate (reason, total = lot bars, logged). Pending lots show why ("Pending – BOM draft (validate BOM)"); validating the BOM maps them. New status VENDOR_HOLD ("On hold – vendor's reply"), kept by re-mapping.
- **Section names:** "FT 75X40" = "ISMC 75x40", "FL / FT 50X8" = "Flat 50x8", "L75X75X6" = "ISA75X75X6" everywhere; FT / FL decided by the section master. Old stored keys re-keyed by SECTION_REKEY_0612 (copy + Undo); `unmappedSections()` lists the rest.
- **Weights:** lot kg always standard kg; MT-typed lots (13.62 / 9.55 / 2.56) fixed by the job → the "Usable wt (MT)" card shows the real MT.
- **Plan from received material** (/production/plan › Plan & cards): vendor + receipt dates (default last 2 days) → one combined plan for every order the material came for (lot shares, priority, measured bars; OK lots first, then Use / Debit-note lots; waiting / rejected lots never). Leftovers take pieces of orders with manufacturing clearance but no indent ("Offcut use – <PO> <mark> (no indent yet)"). Any other order = "Needs Puja's approval" → "Ask Puja" (approval request + WhatsApp link). Draft-BOM orders = Provisional with issue rows + Validate BOM inline. "Generate cards (tomorrow)" = order-wise cards for the next working day.
- **BOM not validated tab:** reason, issue rows, Validate BOM (flagged rows need Admin + note; never auto-fixed). **Flags to Puja:** received lots waiting for a decision – Use / Debit note / Reject + short-bar suggestion.
- **Cutting optimizer:** mixed bar patterns across orders in BOM set rounds, best-fill leftovers, kerf from settings (default now 3 mm); every cut tagged on the card ("Bar 1 (5940): 1476 [PO-A SC-1] ×3 + 385 [PO-B CL-12] ×3 + …").
- **Machine plan – next 5 days** (/factory/machine-plan): machines × next 5 working days (Day 1 = tomorrow), load vs capacity %, overflow rolls on, red > 100 %. **Master plan:** "Overdue backlog" and "No due date" rows apart (no more 1278 %); this week counts only the working days left.
- **Known limits:** cards built after the offcut fill lose the per-bar order tags for those bars (the offcut line keeps its own tag); the 5-day plan is an assessment only (nothing saved).
- **How to test:** after the jobs, /planning/receipt → Aanchal lots show "Allocated to" and ~32 MT usable; /production/plan → Plan from received material, Aanchal Ispat 04-12 – 05-12 → validate any Draft BOM inline → Generate cards (tomorrow) → the 07-12 plan has one card per order + section + bar.
## Indent job: no new draft when the BOM is already fully dispatched (Puja 06-12-2026)
- **What the job checks now:** before the indent job makes a draft indent, it compares the current BOM weight with what the order has already dispatched.
- **Dispatched weight:** the highest of app dispatches, the legacy dispatch register and the Tally sales linked to the order. These are the same sources as Pending orders.
- **When it stops:** if the dispatched weight covers the BOM within the reconciliation qty tolerance (recon_settings, default 1 %), the job:
  - stops with "BOM fully dispatched – no new indent: BOM … kg, dispatched … kg (source)";
  - makes no draft.
  - This is logged in edit_logs as job_status DISPATCHED.
- **Unchanged:** an order not fully dispatched behaves as before.
- **How to test:** re-run the indent job on an old order whose supply is complete. The PO tab shows "BOM fully dispatched – no new indent", and no new draft appears on the RM Indent tab.
- Tests: `tests/dispatchDone.test.ts`.
## Drawings to validate: one count, sheet-wise validation (Puja 06-12-2026)
- **Top strip on Factory (`/receive`) and QC (`/quality`):**
  - Shows "Drawings to validate: N", with the number of approved sheets and orders, how many are ready to validate sheet-wise, and the earliest due date (red when past). It opens the list.
  - Nothing to validate = no strip.
  - The figure is kept for 10 minutes and refreshed after a validation.
- **Validation list, To validate tab (`/factory/drawing-validation`):**
  - Grouped by order → client-approved sheet.
  - "Validate sheet (n)" validates in one click every mark on the sheet that matches it: part drawing generated, no section / length / qty / mapping / revision flag.
  - Only the marks that do not match are listed, each with its reasons and Comment / Client query / Open.
  - "Show every mark" gives the old mark-by-mark list.
- **Daily plan, Generate cards:** marks held for validation are one line ("Drawings to validate: N mark(s) …"), not one warning per mark. The Admin override per mark is still on the mark's page for exceptions.
- **How to test:**
  1. Open Factory: the strip shows the count and due date.
  2. Open the list: on a sheet whose marks all match, "Validate sheet" validates them together, and mismatched marks stay listed with their reasons.
- Tests: `tests/sheetValidation.test.ts`.
## Seven roles and role menus (Puja 06-12-2026)
- **Roles:** 8 → 7: Admin, Office, Factory, QC, Purchase, Accounts, Management.
  - Marketing / Execution is merged into Office. A login still stored as "Execution" already gets the Office menu.
  - The Users screen no longer offers "Execution".
  - Maintenance job **ROLES_7** moves those logins to Office ("Execution+Purchase" → Office + Purchase). It has a dry run, a users table copy, edit_logs per login and Undo.
- **Office menu:**
  - Today: My tasks, Approvals
  - Sales: Enquiries, Costing & offers, Sales pipeline
  - Orders: Orders, New order, Drawing & QAP approvals, Pending orders, Order trace, Client reports
  - Client inspection: Inspection offer, Inspection report, Internal TC
  - Dispatch: Dispatch & documents (registers under it), Vehicles, Packing & weight lists
  - No purchase pages.
- **Purchase menu:**
  - Today: My tasks
  - Indents: RM indent, RM purchase plan, Indents for consumables
  - Purchase orders: Purchase orders, Suppliers & rates
  - Inward follow-up: Material inwards pending, Purchase / fasteners inward
  - Purchase opens on `/purchase/home`, with two tiles:
    - "Indents to place" opens the indent lines list (all groups, to order) with the same count.
    - "Open POs" opens Pending as on today with the same count.
    - Both lists have "← Back" (browser back, so filters and scroll stay).
- **Admin only:** Terms & conditions, Audit log (costing) and Master dropdowns.
- **One head per page:**
  - "Dispatch & documents" shows once (the button); its registers are listed under it.
  - Material inwards pending, consumable indents and fasteners inward moved from Factory to Purchase.
  - QAP moved from Orders to Inspections (Factory / QC).
  - Orders overview, Things to fix and Action plans stay for Admin / Management.
- **Access follows the menu** (`src/lib/ui/menuAccess.ts`, checked in `src/proxy.ts`):
  - A role opens only its menu pages, plus the record pages its lists open (order page, docket / costing pages…). Anything else goes to the role's home.
  - Admin and Management open everything.
  - API reads and server actions keep their capability checks.
  - Nothing is deleted: every page is still found by the top search and opens for Admin.
- **How to test:**
  1. Admin → view as Office / Purchase: check the menus above.
  2. As Office, open `/planning/indent`: you land on Today.
  3. As Purchase, open Purchase: the two tiles; each list count = the tile figure; Back returns to the tiles.
  4. `/admin/maintenance` → ROLES_7 dry run → check the report → Apply.
- Tests: `tests/roleMenus7.test.ts`.
## Home numbers, Tally sales candidates, Purchase home (Puja 06-12-2026 review)
- **Home "Collected (Dec)":**
  - Now only receipts dated this month (Tally T09). If there are none yet this month it shows 0; it never falls back to the all-time collection total.
  - "last month ₹…" shows under it.
- **Home "Approvals waiting":** the same count as the "Approve" list below it, with "N rule breaks" as a sub-line.
- **Receivables overdue:**
  - A Tally due date on or before the bill date is Tally's default when no credit period is set, so it is no longer read as the due date.
  - The order's credit days are used, else the default terms (45 days). Credit days 0 = not given. Payables keep Tally's due date.
- **Home "Steel stock":** process scrap in the yard is no longer counted as steel stock.
- **Tally sales ↔ orders:**
  - A PO dated after the invoice is never a candidate, in the party + kg + date rule or in the Fix screen list.
  - Same party = same name AND same state (GSTIN of the Tally party), so the Laser state units are different parties. Other-state orders are listed lower, marked "other state".
- **Purchase:** the Purchase button opens the Purchase desk (indents to place, open POs, inwards), not Stock.
- **How to test:**
  1. Home: Collected shows December only.
  2. Approvals waiting = the Approve count.
  3. On `/fix`, a Tally sale (e.g. CB/542) no longer offers a PO dated after it.
- Tests: `tests/finance.test.ts` (due date).
## Steel stock from the opening stock; bank / GST / TDS "not loaded" (Puja 06-12-2026)
- **Steel stock Tally ↔ factory:**
  - Compared from the opening-stock date, 24-11-2026. The date is Accounts settings `STEEL_STOCK_FROM` (YYYY-MM-DD) and defaults to 24-11-2026.
  - Documents dated before it are listed at the end as "Before app – for information", greyed.
  - These older lines are not gaps. They are left out of the explained difference, the gap counts, the Home "Gaps to fix" tile, the monthly gap mail, the accounts daily mail and the Fix list.
- **Bank statement, GSTR-1 / 2B / 7, 26AS and TDS return:**
  - Until the file is uploaded they show grey "Not loaded – no gaps counted".
  - The gap register already listed them under "not loaded", never as gaps.
- **Tally orders job (`TALLY_HISTORY`):** the report now ends with a "Gap check" sheet, re-run after the orders and links, plus the open / escalated / not-loaded counts in the Summary.
- **How to test:** open `/accounts/tally?t=steel`. October lines show "Before app – for information" and are not counted; the Gaps tile count drops.
- Files: `src/lib/finance/steelRecon.ts`, `src/modules/finance/server/steelRecon.ts`, `src/modules/finance/ui/SteelReconPanel.tsx`, `src/modules/finance/ui/PortalGaps.tsx`, `src/modules/accounts/server/gapRegister.ts`. Tests: `tests/steelRecon.test.ts`.
## Orders from Tally – supply history + wrong links fixed (Puja 06-12-2026)
- **New Maintenance job `TALLY_HISTORY`** on `/admin/maintenance`. Run the dry run first, then Apply with the tick. Undo works per run.
  1. Unlinks the wrong links: BT26Y-00003 (on UA25Y-00005), and OZ26515-001/002/003 + BA/BB/BC/BD/BF26Y-00001 (on AJ26Y-00002).
  2. Removes those refs from both orders' "Tally order ref saved on the order" list. OZ25302-001 on UA25Y-00005 and the Lanarsy vouchers on LIL/073 are not touched.
  3. Creates one order per Tally order ref from Puja's sheet, all statuses (snapshot in `src/data/tallyHistory0612.ts`).
     - Never created when the PO no. is already an app order (no spaces / symbols, case ignored, "PO NO-" dropped).
     - "PO NO-PF25Y-00267" = PF25Y-00267.
     - AJ25Y-00002, OZ26826-001 and OZ26826-002 are created as separate POs.
  4. Party, state (GSTIN), items, qty and rate come from the Tally invoices. PO date, project, Tally SO no., MC no. and MC date come from the sheet where given; with no PO date, the first invoice date is used and the order says so.
  5. Links every voucher to the order of its Tally ref, re-runs auto-link (rules only, no AI) and reports mapped / pending / no-order.
- **Report sheets:** Created, Skipped (duplicates), Wrong links, Refs removed, Relinked, PO copy pending, Sheet vs Tally, Still pending.
- **Docket "No offer – supply history (old PO)":**
  - Orders created by the job use it.
  - It is also offered on "Create order from Tally", where an order created on it is tagged the same way.
- **Tag "Supply history (from Tally)"** (cancel_status SUPPLY_HISTORY): these orders never show in live pending orders, delivery risk, pipeline or flags. The order page shows the tag, ref, Tally SO and MC.
- **"PO copy pending – upload gradually"**:
  - Shown on the order header with an **Upload PO copy** slot (any order without a PO copy gets the slot).
  - The flag clears when the copy is attached; the upload is logged.
- **Migration `20261209130000_supply_history`** (order_supply_history): apply it before the job's Apply.
- **How to test:**
  1. Dry run the job: about 132 orders to create, 9+ wrong links.
  2. Apply.
  3. Open `/accounts/sales-map`: BT26Y-00003 should be on its own order, not UA25Y-00005.
  4. Open an order with "PO copy pending" and upload a PDF.
- Files:
  - `src/lib/finance/tallyHistory.ts`, `src/modules/finance/server/tallyHistoryOrders.ts`
  - `src/modules/maintenance/server/maintenance.ts`, `src/modules/orders/server/poCopyUpload.ts`, `src/modules/orders/ui/OrderPage.tsx`
  - Tests: `tests/tallyHistory.test.ts`
## Steel RM rate – firm vs provisional, quantity slab, size extras (Puja 06-12-2026, stage A)
- **Firm rate:** the latest PO / GRN / ACTUAL row for the size, else for its family. A QUOTE counts as firm only if it is from a regular supplier or "approved by Puja".
  - Regular suppliers: plan_settings `rm_regular_suppliers`, default Aanchal Ispat and Sanjay Steel.
  - A newer family PO / GRN beats an older size quote.
- **Firm rate older than RM_FIRM_MAX_DAYS (30):**
  - Index available: provisional rate = firm + RM_INDEX move of the family since the firm date, shown grey "Provisional – index".
  - No index: the old rate, shown amber "Old rate – enquiry pending".
  - No firm row at all: "Estimate – no firm rate", amber.
- **Quantity slab:** the whole costing's steel kg chooses the slab (RM_LOT_SLAB_KG: 10 MT truck / 5–10 MT / 1–5 MT / under 1 MT). RM_LOT_EXTRA of that slab is added to every steel line, and the costing messages show it (e.g. "Steel 3.2 MT → 1–5 MT slab +3.50/kg").
  - In a full-truck costing, a cut-length line (length ≠ the standard bar) under the 5 MT slab kg gets RM_LOT_EXTRA SHORT_CUT_LINE on that line only.
- **Size extras:** RM_SIZE_EXTRA (e.g. Flat 30x3, ISA ≥ 90) is added only when the rate came from the family row.
- **ERP / Power BI PO import:** only PO lines of 5 MT and above (RM_LOT_SLAB_KG PART_5MT) set the family RM_RATE. The source shows the PO nos., date and MT.
- **Control Tower:** RM_RATE_STALE is now raised per family ("Steel rate for ANGLE is N days old – <enquiry status>, provisional X in use").
- **Migration `20261209120000_steel_rate`:**
  - New plan_settings columns.
  - Seeded Costing Master rows: lot extras, slab kg, size extras, FIRM_MAX_DAYS 30, AUTO_MAX_MOVE 5 %, ENQUIRY_MIN_MT 10, REPLY_WAIT_DAYS 3. All rate type ESTIMATE, owner Purchase – Baptu; edit them in the Costing Master.
  - Run it on `/admin/maintenance`.
- **Still to come:**
  - Costing Master columns: Firm / Provisional, Age, Enquiry status.
  - Auto rate enquiry to suppliers and `/api/n8n/rm-quote`.
- **How to test:** cost a docket of about 3 MT steel. Every steel line should show +slab, and the line detail should say Firm / Provisional.
- Files: `src/lib/costing/rmRate.ts`, `src/lib/costing/calc.ts`, `src/modules/costing/server/rmSettings.ts`, `src/modules/erp/server/import.ts`, `src/modules/overview/server/flags.ts`. Tests: `tests/rmRate.test.ts`.
## Tally sales ↔ orders: matching rule tightened (Puja 06-12-2026)
- **Tally invoice with an order ref:**
  - It links only to the app order with that PO no. / Tally SO no., or a ref saved on that order.
  - If there is no such order, the row offers "Create order from Tally".
  - There is no more "best candidate" from party name, item words, kg or another PO suffix: the old PARTY_ITEM and REF_SIBLING suggestions are gone.
- **Invoices already linked:** left as they are; they are never matched again.
- **Party + kg matching:**
  - Used only for invoices with no order ref ("–", blank, NA).
  - Used only for orders in the same state. The Tally party's state comes from its GSTIN; the order's state from the PO. An unknown state is never matched.
- **Ref saved on the wrong order** (another party, another state, or the PO no. names another order):
  - It is not followed. The auto-link run puts it in Approvals as "Tally order ref … saved on the wrong order?", raised once.
  - Approve = the ref is right and is followed again. Reject = it stays ignored.
- Files: `src/lib/finance/salesOrderMatch.ts` (hasOrderRef, sameState, aliasProblem), `src/modules/finance/server/salesOrderMap.ts`. Tests: `tests/salesOrderMatch.test.ts`.

## Offer: party mail taken on its own, old "held" entries cleared (Puja 06-12-2026)
- **No party mail on the docket:** the offer takes the first address it finds, in this order:
  1. the enquiry mail sender;
  2. the PO mail sender;
  3. other mails of the docket (amendment / clarification);
  4. the order's mail threads.
- Our own domain never counts. The offer log shows the source ("PO mail sender" …). It is held only when none of these has an address.
- **Old "held" entries:** when a newer BOM check passes and the offer is no longer held, older HELD entries of the docket become CLEARED. They show as "Was held – cleared (newer check passed)", with the reason kept and the change in edit_logs. They no longer show under Approvals / Home.
- This fixes CEE-000541 still showing as held. The old entry clears at the docket's next offer run, e.g. when the BOM check runs again.
- `offer_auto_send` stays OFF: still "would send", nothing mailed.
- Tests: `tests/fixLine.test.ts` (pickPartyEmails).

## M14 Fix line – part 2: the screen (Puja 06-12-2026)
- **Where:** Factory › Approve indent lines. "Correction" is replaced by **Fix line**: "Fix line" on a flagged line, "Fix / view" on the rest.
- **The panel shows:**
  - the BOM line against the drawing record;
  - the flags and auto-check reasons;
  - the weight explanation, with "Use master kg/m" and "Set section <other>" when the kg/m belongs to another section;
  - the indent re-check: Covered, or Short by X pcs / Y m;
  - mark suggestions for a blank mark (drawing + section + cut length + qty per set);
  - the history.
- **Fixing a line:**
  - Mark, drawing no., section, cut length, qty per set, sets and kg/m can be edited.
  - A reason is required; a reference document is optional (S3 `bom-fixes/<order>`).
  - "Check the fix" previews the changes, then "Save". "Apply to N similar lines" lets you tick which lines to include.
- **BOM vs drawing difference:** two buttons.
  - **BOM is right – update drawing record:** changes `approved_drawing_lines`; the old value is kept in `approved_drawing_line_history`.
  - **Drawing is right – update BOM.**
- **After saving:**
  - Every change goes into `edit_logs` and `bom_line_fixes`.
  - A line accepted before goes to Re-check, and the auto rules run again. The result shows per line ("Ready to accept" / still flagged).
  - On the draft indent, renamed marks follow on the bar plan, so the indent stays issuable.
  - A qty shortfall adds draft extra lines ("Extra – Fix line …", route before issue).
  - A section / length change asks you to generate the draft again.
- **Access:** Admin, or the BOM owner who uploaded the BOM. Production sees the panel read-only. Nothing can be fixed once the indent on the BOM is issued.
- **Migration:** `20261209110000_fix_line` (Admin › Maintenance).
- **How to test (IND-2-3, LANARSY):**
  1. Fix the blank marks to HT-008 (eye bolt 16 dia 355), HT-023 (eye hook 16 dia 236) and HT-022C (back clamp FL 50X8 500).
  2. On HT-014 R07, click "BOM is right" with reason "Lanarsy mail 21-11"; the drawing record becomes FL 45X5.
  3. All 4 lines show Ready to accept. Accept them and issue IND-2-3.

## Left panel slides open / closed (Puja 06-12-2026)
- On a desktop window, the menu button (☰, top left) hides or shows the left panel. The choice is remembered per browser. Phones keep the menu drawer.

## M14 Fix line – part 1: rules and tables (Puja 06-12-2026)
- `src/lib/drawingmap/fixLine.ts` (pure, tests `tests/fixLine.test.ts`) does five things:
  - **New line values.** Works out a BOM line's new values from Fix line: mark, drawing no., section, cut length, qty per set, sets and a kg/m override. Total = qty per set × sets; weights come from kg/m.
  - **Blank-mark suggestion.** Matches on drawing no. + section + cut length (± BOM_CHECK LEN_TOL_MM) + qty per set. Marks already on the BOM are not offered.
  - **Weight-flag explanation.** Line kg/m vs the section master. Also says when the kg/m belongs to another section.
  - **Indent re-check.** Shows "Covered" or "Short by X pcs / Y m".
  - **Similar lines.** Finds the same drawing with the same difference or the same old value, for "Apply to N similar lines".
- Migration `20261209110000_fix_line` adds two tables:
  - `bom_line_fixes`: before / after, reason, reference document.
  - `approved_drawing_line_history`: drawing record changes with the old value.
- The drawing map loader now uses a drawing no. set by Fix line (`raw.fixDrawingNo`).
- The screen (the Fix line dialog that replaces Correction) comes in part 2. Nothing changes on screen yet.
- How to test: `node --import tsx --test tests/fixLine.test.ts` (IND-2-3 cases HT-008 / HT-023 / HT-022C / HT-014).

## 06-12-2026 – Left panel regrouped: one head per page, old names searchable

**Left panel** (`src/lib/ui/hubNav.ts`). The heads in order:

| Head | Items |
|---|---|
| Home | Today (was Home), Orders overview (was Control Tower), Approvals (was Approval Queue), Things to fix (`/home/gaps`, all Fix lists), My pending tasks, Business review (was Management review: MIS, EBITDA, profitability), Open items |
| Sales | Enquiries, Costing & offers, Sales pipeline, Terms |
| Orders | Orders, New order (Order set-up / Contract review), Drawings & QAP, Order status (Pending orders, Order trace, Action plans), Client reports |
| Purchase | Indents (RM indent, RM purchase plan), Purchase orders (Purchase desk), Suppliers & rates (Vendor master) |
| Factory | Material in, Stock (incl. consumables / stores), Plan & job cards (incl. part drawings, summary, attendance), Production entry, Machines & maintenance, Scrap, Job work & galvanising |
| Quality (QC) | Tests & lab, Inspections |
| Dispatch | Dispatch & documents, Vehicles, Packing & weight lists |
| Accounts | Bills to clients, Money to collect, Money to pay (+ bank & cash), Tally checks (Tally entries & gaps, Job-work bill check, Sales not mapped, reconciliation, party names), GST / TDS & statutory, Budget |
| Admin | Users & masters, Data imports, Rule book, Audit trail, Maintenance |

- Every old menu link is still in the menu, each once (checked old vs new).
- **Old names stay searchable:** the top search now lists "Pages" by new or old name, e.g. "Control Tower" finds Orders overview.
- **Production** (Satya) now sees Factory + Quality (QC) + Dispatch. The QC pages moved out of Factory entry into Quality.
- **Management login** keeps Users & masters and Rule book under Business review. It does not get the Admin section.

**How to test:** log in as Admin and check the heads. Search "Control Tower", "Vendor Master" and "Management review": each opens the right page. Log in as Production: Factory shows its 7 items, and Quality and Dispatch are there.

## 06-12-2026 – Control Tower: one money source, stages that add up, rework as a flag

**Screen:** `/overview` (Control Tower).

**Money: one source, Tally first** (`src/modules/overview/server/moneySource.ts`).
- Before, the Outstanding tile (Rs 5,15,88,724) added up every app invoice ever with no app collections, so Collected showed 0. The table line (Rs 2,57,66,199) covered only the orders listed.
- Now, when Tally is loaded:
  - Outstanding / Overdue = Tally T10 as on its date.
  - Billed = T01 sales, now with its MT (sales lines in kg / MT).
  - Collected = T09 receipts.
  - The table line = T10 per order for the orders listed, "on N of these orders".
- When Tally is not loaded, both use app invoices and say so.
- A note under the tiles states the source and dates. It shows the Tally receivable not matched to any app order. The rest of any difference is orders not in the list.
- Tapping Outstanding opens `/accounts/receivables`.

**Orders by stage:**
- Each order is in exactly one stage, its latest. Balance MT is counted per order, never below 0.
- Every stage present is shown, so the stage counts add up to Open orders and the stage MT to the pipeline MT.
- Closed / short-closed / cancelled / superseded stages show only with "Include closed orders".
- Every tile says "balance MT". The pipeline tile reads "balance of ordered". The table footer shows ordered, dispatched and balance MT.
- Check line under the stages: "Stages total = Open orders ✓". If it fails, it is red and lists the orders causing it.
- Rework orders are no longer a stage. They show as a "Rework" / "Has rework" flag next to the PO no., and their count is in the check line.

**How to test:** open the Control Tower. The check line shows ✓. Outstanding and the note give the Tally date. With no filter, open orders + their balance MT equal the stage totals.
## 06-12-2026 – Home "What needs you today": as-of dates, "i" toggle on every tile, new tiles, grouped actions with hold, data health

**Screen:** `/home`.
- **Every tile has an "i" toggle** (top right) with a short summary of what it counts and from where. Tiles without their own summary show their source line. This covers all tiles in the app (shared `Tile`).
- **No false 0:**
  - A source that did not load shows "–" and is listed under "Not loaded".
  - Each tile shows "as of <date>". It turns amber when the data is older than the Cockpit setting "Home tiles: data older than (days)" (`cockpit_settings.data_stale_days`, default 2).
- **Receivable:** Customers and Group cos apart, each with its overdue amount. Tap opens `/accounts/receivables`.
- **New tiles** (tap opens the list):
  - Order book: open MT + value + late orders (`/home/pending-orders`).
  - Steel stock: MT, verified %, free vs assigned; as of = last physical count (`/receive?home=stock`).
  - Production: today's MT cut vs plan; the "i" shows today and this week, cut and marked vs released cards (`/production/plan`).
  - Gaps to fix: open Tally gaps + unmapped Tally sales + unmatched job-work bills; escalated in red (`/home/gaps`, new).
  - Approvals waiting (Admin): rule breaks only. These are approval requests, BOM check fails, manual prices, held offers, unlocks, and fixes done outside the rules. Fixes outside the rules are now also in `/approvals` (source "Fix outside the rules").
  - Payables due this week: Tally T11, due in 7 days (`/accounts/payments`).
- **Needs you today:**
  - Grouped Approve / Collect / Decide / Fix.
  - Within a group: biggest amount first, then red, then most overdue.
  - The owner is on each row (action plan owner, else by source / type).
  - **Hold** (reason required) pauses the due date: held days push it, held rows show grey and last. **Release** carries on. Both steps go to `edit_logs`.
- **Orders panel:** a legend of the 10 progress-bar steps, and "Next: <step> · <owner>" on each order.
- **Data health strip** at the bottom: Tally last updated, gate sheet last synced, mail last read, stock last counted. Amber when stale, red when never.

**Migration:** `20261209100000_home_tiles` (`cockpit_settings.data_stale_days`, `cockpit_action_holds`). Additive. Until it is applied, the stale days are 2 and Hold shows an error.

**Code:**
- `src/lib/cockpit/homeGroups.ts`
- `src/lib/ui/asOf.ts` (tests `tests/homeGroups.test.ts`)
- `src/modules/cockpit/server/homeTiles.ts`
- `holdActionForm` in `src/app/actions/cockpit.ts`
- `TileBox` / `Tile` `info` / `asOf` in `src/components/hub/ui.tsx`

**How to test:** apply the migration, then open Home as Admin.
- Each tile shows "as of" and an "i".
- Tiles open their lists.
- Put an action on hold with a reason: it goes grey to the bottom of its group. Release it: the due date has moved by the held days.
- The health strip shows the four dates.
## 06-12-2026 – Home "VA vs floor" tile in plain words + below-floor list

**Screen:** Home → tile "VA vs floor – open orders" (Admin). It now reads e.g. "Avg VA 34.3% on 12 open orders · floor 20% (per set) / 8% (per kg) · 2 below floor". Tap opens `/money/va-floor`: the orders below their floor (worst first), "show all open orders", and a short explanation.

**How the figure is built (unchanged, now written on the screen):**
- Records: open orders (won POs, not cancelled / closed, no rework). Not quotes, not invoices. No period: as of today.
- Average: value-weighted (total net ÷ total projected cost + interest). Orders with no cost basis are left out and counted.
- Material: cost to date at actual rates; the balance at today's Costing Master rates, not the quote-day rate.

**Floor from the master, no constants:**
- Orders priced per kg / MT use MIN_VA_PCT.
- Per set / no. / m orders use the new Costing Master kind VA_FLOOR_PCT (20 %, rule 39).
- The old hard-coded 20 % ring mark and the 8 % red limit are removed.
- Migration `20261209090000_va_floor` (additive).

**Code:** `src/lib/costing/vaFloor.ts` (tests `tests/vaFloor.test.ts`), `src/modules/poIntake/server/vaFloor.ts`, `PoProfitRow.weightBasis`. Rule book 39 is now "Partly": the quote-time block is not built yet.

**How to test:** apply the migration on `/admin/maintenance`. Open Home as Admin: the tile line shows the count, floors and below-floor count. Tap it: the list's below-floor count must equal the tile's. Change VA_FLOOR_PCT in the Costing Master: the floor and the count change.

## 06-12-2026 – Sales "Pending fix": Action column (Link best, FIFO, split, no order, create order from Tally)

**Screen:** `/accounts/sales-map` → Pending fix. Every row has an **Action** column (Billing / Office or Accounts):
- **Fix**: the shared Fix screen.
  - All candidates are listed, best first: the AI's pick of unclear vouchers on top (one lite call, cached), then the rules' order.
  - Each candidate shows PO, client, balance kg, items, rule and score.
  - Picking the AI's suggestion is applied but stays in Puja's AI review.
- **Link best · PO …**: one tap. Shown only when the top candidate is clear: only one candidate, or score ≥ 0.8 and 0.2 above the next. Never for a different-suffix candidate.
- **FIFO (assumed)**: Laser sales, old data. Only orders of the same state are used. The first order (PO date) takes the voucher kg up to its balance, the rest goes to the next order. Recorded "Assumed – first order executed first". Different states = not offered.
- **Split by kg**: up to 4 orders with kg each. The total must equal the voucher kg (qty tolerance). Saved as shares in `tl_order_links`, so the order's billed / dispatched qty updates.
- **Mark no order** with a reason. A scrap item applies at once; a misc sale waits for Admin.
- **Create order … from Tally** (nothing found, or the exact ref is missing):
  - Opens `/accounts/sales-map/create`, pre-filled with the party, the PO no. (exact Tally ref), PO date, and items + qty + rate of every pending invoice of the party with the same ref.
  - Office picks the docket (offer) and the state (mandatory) and confirms.
  - The order is created (PO lines from Tally, source TALLY) and every listed invoice links to it.
- The row shows the best candidate and "+N more – all listed on Fix" (no more "10 candidates" with one visible).

**Ranking (`src/lib/finance/salesOrderMatch.ts`, tests in `tests/salesOrderMatch.test.ts`)**
- The exact Tally ref comes first: OZ26826-001 links to the -001 order even when -002 / -003 exist.
- When only another suffix exists (Tally -001, app -003), that order is only a "check" candidate (REF_SIBLING): never auto, never AI, never one-tap. The row offers "Create order OZ26826-001".

**Recording:** every action writes `tl_order_links` (linked by = the user, time), `edit_logs`, and a fix record on the `smap` list (who / when). Undo on the Fix screen opens the voucher again.

**How to test:** open Pending fix, use Link best on a clear row. It moves to Mapped and the order's pending qty drops. For a Laser row with two orders in one state, use FIFO and check the split note. On a "nothing found" row, open Create order, confirm, and check the order and the linked invoices.

## 06-12-2026 – Ask Ceebuild: minimise button

- The Ask Ceebuild panel header has a **Minimise** button (–) next to Close (`src/modules/assistant/ui/AssistantPanel.tsx`).
- Minimised, the panel shrinks to a small bar at the bottom right, so the page behind stays usable. The conversation and any typed text are kept. While an answer is coming, the bar says "answering…".
- Click the bar, the restore icon or the Ask button to open the panel again. × closes it.
- How to test: open Ask, type something, minimise, use the page, restore – the text and messages are still there.

## 06-12-2026 – Server searches and updates by itself: PO copy finder + job-work bill legacy match (scheduler)

- No connection from a laptop is needed. Two new jobs in the in-app scheduler (`/admin/scheduler`, can also be run by hand there); migration `20261208220000_auto_finders`, applied from `/admin/maintenance`:
  - **po-copy-finder** (daily 07:15, `src/modules/orders/server/poCopyFinder.ts`, rules `src/lib/orders/poCopyPick.ts`, tests `tests/poCopyPick.test.ts`):
    - Takes every live order without a PO copy and searches the info@ mailbox by PO no. and its Tally order-ref aliases.
    - Rules only, no AI. It attaches the file whose name carries the PO no. but is not an inspection call / invoice / DI / MC / challan / drawing. Else it takes a PO mail naming the no. with exactly one PDF. The oldest mail wins (the original copy).
    - The copy is stored in S3 as the order's PO document (source MAILBOX), with an `edit_logs` line.
    - Up to 60 searches a day; the start rotates so every order gets its turn.
    - Example: PO 8100008312 (Universal MEP, 13-08-2026) → "CEEBUILD COMPANY PVT LTD - 8100008312.pdf", not the inspection call letter.
  - **jw-bill-legacy** (daily 07:45): the Job-work Bill Check legacy match re-run (same as the button), so new Tally bills link by themselves.

## 06-12-2026 – Job-work Bill Check from legacy records + rate increase tile; galvanising masters on the Maintenance page

**Job-work Bill Check (`/accounts/bill-match`)**
- A bill with no app challan behind it now takes Sent / Received from the older records, in this order: app challans → AD Report gate sheet (`lg_s6_movement`: OUT = sent, IN-OUT = back) → server 242 job-work challans → Tally job-work movements / delivery notes. The same challan in several records counts once (App first).
- "ARGES" / "arges" (any challan field without a digit) is a site tag, shown as "site: ARGES", never a challan no.
- Match rule (`src/lib/accounts/jwLegacyMatch.ts`, tests `tests/jwLegacyMatch.test.ts`):
  - same party;
  - receipts dated bill date − `JW_LEGACY_WINDOW_DAYS` (60) to the bill date;
  - total weight within `JOB_BILL_QTY_TOL_PCT` (1 %);
  - one challan or a run of consecutive challans.
- Exactly one fit = auto-linked by "Re-run legacy match (all bills)" and recorded "Auto - legacy match" (fix record, list `jwbill`). Several fits or none = **Fix** link on the row.
- The Fix screen is for Accounts. It shows the rule candidates with the AI's pick on top (one lite call, cached), or one receipt from a dropdown, or "No receipt" (Admin confirms). A pick outside the tolerance waits for Admin. The AI's own pick stays in Puja's AI review. Undo / reject frees the receipts.
- Sent / Received show their source under the figure (App / Gate sheet / Server / Tally). Legacy Sent = the out challans of the party in the window, not challan-linked (said on the row).
- The re-run message gives the Matched / Difference / No receipt counts before and after.
- New tile **Rate increased (party + process)**: the bill rate (Rs/kg) of every party + process, earliest vs latest bill, with the highest % rise. Clicking it lists every rise between two bill dates (earlier bill, rate → later bill, rate, % increase) above `JW_RATE_RISE_TOL_PCT` (1 %).
- Migration `20261208210000_jw_bill_legacy` adds the two acc_settings rows. It is additive; apply it from `/admin/maintenance`.
- Not loaded yet: AD Report Sheet13/14/15 (older challan lists) and the server 242 job-work challans. The page names them under the tiles.

**Galvanising masters (Satya's mail 01-12-2026: Solitare / Unique / DC Power)**
- The loader is now a Maintenance job, "Galvanising masters" (`src/modules/maintenance/server/jobGalvMasters.ts`; `scripts/item26_galv_masters.ts` is a thin wrapper). It loads:
  - galvaniser labour by class from the bills and GI master.xlsx;
  - 95 contractual zinc % rows (galvaniser | item | IS / CS);
  - 50 GI transporter routes (chart from 01-04-2026);
  - UIC zinc rates;
  - coating mass and efficiency.
- Upload "GI master.xlsx" and "TRANSPORTER RATE CHART EFFCT FROM 01-04-26.xlsx" on the page, run the dry run (report lists every rate: would add / already present), then apply.
- The load is idempotent. `cost_rates` is copied before apply. Undo deletes the run's rows and restores the withdrawn LME zinc estimate. Every row is in `edit_logs`.

## 06-12-2026 – LC copy read automatically from mail

- New n8n endpoint `POST /api/n8n/lc-copy?name=&subject=&from=&date=&mailId=`. The body is the attachment (raw bytes).
- Logic in `ingestLcMail` (`src/modules/accounts/server/lcbg.ts`) and `ordersNamedIn` / `looksLikeLc` (`src/lib/accounts/lcbg.ts`); tests in `tests/lcMail.test.ts`.
- The first step is always the AI read, once per file (cached by hash).
  - The same file sent again is skipped.
  - If it is not an LC, nothing is stored.
  - If the LC no. is already in the list, the copy is attached to that LC and only empty fields are filled.
  - Otherwise a new LC is created in Accounts › LC / BG, unconfirmed, with a note naming the mail.
- The order comes from the PO no. or saved order ref in the mail subject / LC text, only if exactly one order matches. Otherwise the note says "pick the PO".
- Manual upload on the LC screen stays as the alternate way.
- The n8n workflow (Gmail search for LC mails → post each attachment) is still to be set up, after Puja confirms.
- **How to test:** POST an LC PDF with the n8n key. Check the new LC row (terms, note, PO). Post the same file again: the answer is DUPLICATE_FILE.

## 06-12-2026 – Admin Maintenance page: migrations and legacy jobs from the app

- **New screen** `/admin/maintenance` (Admin only; menu Admin > Data imports > Maintenance). The server DB cannot be reached from outside, so these steps now run from the app.
  1. **Migrations** from 20261207210000 are listed as applied / pending.
     - "Apply" runs one migration in a transaction (in order). "Mark applied" records one that was already applied by hand.
     - Both are recorded in `app_maintenance_migrations`.
  2. **Input files**: the 3 Power BI exports are uploaded and kept in `app_maintenance_files`.
  3. **Jobs**: Power BI legacy files, old indents of closed contracts, supplied backfill.
     - Dry run gives a report (xlsx).
     - Apply needs the "checked the report" tick and copies `register_lines`, `register_planning_lots`, `production_entries`, `rm_indents` and `rm_indent_lines` to `bk_maint<run>_…` first.
     - Runs go in the background, one at a time; the page refreshes itself while a run is going on.
  4. **Undo** per apply run:
     - deletes the production entries and indents the run made (`created_by_name = system:maint#<run> …`), new Power BI register lines and lots;
     - restores the register lines it completed from the copy.
     - Legacy store rows, `supplied_trace` and `edit_logs` stay.
- The tables are created by the page itself on first use. Every action is in `edit_logs` (table `app_maintenance`).
- The job logic moved to `src/modules/maintenance/server/job*.ts`. The scripts (`m14_import_pbi_0612.ts`, `legacy_indents_closed.ts`, `backfill_supplied.ts`) are thin wrappers (`scripts/_jobcli.ts`) and work as before.
- **How to test:**
  1. Log in as Admin and open `/admin/maintenance`.
  2. Apply the pending migrations.
  3. Upload the 3 files.
  4. Run the dry run of each job and download its report.
  5. Apply.
  6. Run the dry run again: it must show 0 new.
  7. Undo one run and check the summary.

## 06-12-2026 – Supplied backfill follows the old-work rule (no scrap, legacy labour)

- `scripts/backfill_supplied.ts` now dates backward production entries with `backfillDateOf` (`src/lib/legacy/supplyBackfill.ts`):
  - a job card with an actual return date uses that date;
  - before job cards, the entry goes on the order's first dispatch date with labour `LEGACY` (no contractor labour cost);
  - a job card without a return date is not dated, so nothing is booked.
- This replaces the 05-12 rule "very old stock – nothing booked".
- No scrap is booked by any backward entry.
- Report sheets: "Before job cards – no labour" and "Not dated – nothing booked".
- How to test: run the dry run and check the Summary and those two sheets.

## 06-12-2026 – Old indents of closed contracts (sale effected), linked to the marks

- Script `scripts/legacy_indents_closed.ts` (rules in `src/lib/legacy/legacyIndent.ts`, tests in `tests/legacyIndent.test.ts`).
  - DRY RUN by default; it writes `reports/legacy-indents-<date>.xlsx`.
  - `--apply --by <admin>` writes the data, only after the DB backup and migration `20261208190000_legacy_indent_link`.
- Which orders: only orders where a sale has been made – a linked Tally sale, an app invoice / dispatch, or a legacy dispatch.
- What it creates for each order:
  - one app indent `LG-<order>-<CIND…>` per old indent;
  - one indent `LG-<order>-STOCK` for marks supplied from old stock;
  - one line per register mark. The mark is linked through the new column `register_lines.app_indent_line_id` and the line's `for_mark`.
- New indent status `LEGACY` = record only:
  - never pending in RM, cockpit or cash-flow;
  - no receipt is created and no stock is added (that steel was bought, cut and sold long ago).
- Purchase: the Power BI PO lines of the indent fill supplier, PO no., rate and date. The PO no. links the Tally purchase (T05 recon, voucher size rule).
- `edit_logs` are written for every new indent and every link. Re-runs add nothing.
- **How to test:**
  1. Run the dry run and check the sheets Indents, Lines (mark mapping) and Not indented.
  2. Run with `--apply`.
  3. Open the order's Indent tab: the LG- indent shows with status "legacy".
  4. Run again: it must add 0.

## 06-12-2026 – Power BI export files loaded as legacy data; old work entered by backward mapping (no scrap)

**What changed**
- `scripts/m14_import_pbi_0612.ts` loads `legacy_import/powerbi_{progress_report,po_details,indent_details}.xlsx`.
  - DRY RUN by default: it writes `reports/pbi-0612-reconciliation-<date>.xlsx` and nothing else.
  - `--apply --by <admin>` writes the data, only after the DB backup.
  - A re-run adds nothing.
- **Progress Report** (99 job cards, 2,537 lines):
  - Lines already in the migrated register (planning no + BOM sl + mark) are **not loaded again**.
    - The register line only gets what it lacks (blank / "TBC"). A value already there is never overwritten; differences are listed.
    - The line gets flag `LEGACY_PBI_0612`. Old values are kept in `register_lines.correction` and `edit_logs`, with the remark "Legacy – Power BI Progress Report export 06-12-2026".
  - New lines go to the legacy store (S11 "Progress Report", as-is) and become new register lines (source `PBI_0612`).
  - Flags on these lines:
    - `NO_JOB_CARD`: no job issue date. This is work from before job cards, so no job or scrap figures are made up.
    - `NO_APP_ORDER`
    - `PO_REF_NOT_PO`
    - `QTY_SPLIT_UNCLEAR`
- **Old work** is entered by backward mapping: production entries = register process nos − app nos, per order + mark.
  - Job card line: the entry is dated on the job's actual return date.
  - Before job cards: the entry is dated on the order's first dispatch date, with the new labour type `LEGACY` ("Legacy – before job cards (no labour cost)"). There is no contractor labour cost on these entries (`contractorLabourDue`, finance labour counts).
  - No date found: the line is listed only.
  - **No scrap is declared and no cut length is written.** RM − pieces made stays as accumulated stock in the Tally book stock.
- **PO / indent details** ("erp ni h only tally"):
  - Loaded only as legacy reference (S11 "Power BI PO details" / "Power BI indent details"). Nothing goes into `erp_*`; purchases, GRN and stock come from Tally.
  - Rows already in the app (25-11 seed) are skipped.
  - The same line with other GRN / PO figures is listed, not loaded.

**How to test**
1. Copy the 3 files to `legacy_import/`.
2. Run the dry run and check the report sheets:
   - Summary
   - Progress_filled / Progress_differs_kept
   - Progress_new_lines
   - Old_work_entries
   - PO / INDENT reference sheets
3. Take the DB backup.
4. Run `--apply --by <admin>`.
5. Run it again: it must add 0.

## 2026-12-06 – Tally sales ↔ app orders (mapping, Fix screen, aliases, tile)

- **What changed.** New page Accounts → **Tally sales ↔ orders** (`/accounts/sales-map`). Every Tally sales voucher from 01-04-2025 gets one of four states: Mapped, Auto-linked, Pending fix, or No order.
- **Rules** (`src/lib/finance/salesOrderMatch.ts`), tried in this order:
  1. Tally order ref saved on an order earlier.
  2. Order ref = PO no. / Tally SO no. "PO No." and "CB-SO/" are ignored, and tokens such as O225Y-00062 or 42008150 are read out of the ref.
  3. Voucher no. = app invoice no. (else the number part within ± `SALES_MAP_DAYS`).
  4. Dispatch ref = an app dispatch's invoice / LR / e-way bill no.
  5. Same party + same kg (recon qty tolerance) + an app invoice / dispatch within ± days.
  - One order found = auto-linked (`tl_order_links`, "Auto – …") and recorded as a fix.
  - A ref of another party never auto-links.
- **Unclear vouchers** go to the Fix screen (list `smap`, Billing). It shows the rules' candidates, the same party's orders first, and "No order – scrap / misc sale".
  - Scrap items are marked "no order" automatically. A misc sale waits for Admin.
- **AI** ranks only the candidates of unclear vouchers, at most `SALES_MAP_AI_MAX` (20) per run.
  - Its links are applied but stay in the **AI review list for Puja**. "Not OK" undoes the link.
- **Fix framework:** Admin reject / undo / AI "not OK" now reverses the effect through the provider's new `onUndo`.
- **Aliases.** Each link saves the Tally order ref on the order (`order_ref_aliases`). The finance matching (order P&L, receivables, backward profit) then maps later invoices with that ref by itself.
- **Reverse side.**
  - The page lists open app orders with a balance whose party has unmapped Tally sales.
  - Pending orders now count the Tally kg linked to an order as dispatched, so linking closes the pending qty.
- **Tile.** Management Review shows "Tally sales ↔ orders": pending fix / mapped / auto-linked (AI in review) / no order. No-order vouchers drop out of the "not mapped" list.
- **Runs** after every Tally T01 load from n8n, and with the "Run auto-link now" button.
- **Server.** Migration `20261208180000_sales_order_map` (DB backup first) is needed for aliases and no-order marks. Links work without it.
- **How to test.**
  1. Open `/accounts/sales-map` → Pending fix → Fix a Laser voucher → choose the PO → it moves to Mapped.
  2. The order now shows the Tally sale. The next voucher with the same order ref maps by itself.
  3. Run auto-link: rule matches move to Auto-linked, scrap moves to No order.

## 2026-12-06 – LCC Chheligada PO rates (order #5, PO 42008150, docket CEE-000523)

- **What changed** (Puja: "LCC ka PO rate theek karo"; the docket was correct, but the PO tab had wrong lines mapped): new one-off script `scripts/lcc_po_lines_fix.ts`. It resets the order's PO lines and values to the approved PO copy (mail 06-10-2026):
  1. GI Fabricated Structures 11,605.82 kg @ 95
  2. GI Pipe 50NB Medium 61 kg @ 80
  3. GI Pipe 25NB Medium 98 kg @ 55
  4. GI Foundation bolt M20 x 615 46 kg @ 95
  5. Fasteners 33 kg @ 130
  - Totals: Basic 11,21,482.90, GST 18 % 2,01,866.92, Total 13,23,350.
  - Our quoted rate per line is matched again from the docket.
  - The old lines and values are kept in `edit_logs`.
- **Run (server).**
  1. Dry run: `node --env-file=.env --conditions=react-server --import tsx scripts/lcc_po_lines_fix.ts --dry`
  2. Apply: the same command without `--dry`.
  - Running it again does nothing once the lines match.
- **How to test.** Open order #5 → PO tab: 5 lines with the rates above, total ₹13,23,350, and a quoted rate next to each line.

## 2026-12-06 – No values on factory screens (Fix screen + Stores)

- **What changed** (Puja: "factory part again showing values … wo backend pr rkho only"):
  - **Fix screen for roles without money.view (Production / Stores):** value / rate facts are removed, ₹ amounts are blanked in every text (notes, suggestions, history), and the bill copies are hidden (`moneySafeFix` in `src/lib/fix/core.ts`).
  - **Stores → Stock:** the "Steel – size pending" totals box is removed from the factory screen. It stays only in the backend (Accounts → Tally entries & gaps → steel), and the size Fix returns there.
- **How to test.** Log in as Production, open a steel gap Fix: no ₹ / rate. Stores → Stock shows no Tally totals.

## 2026-12-06 – Tally sales of generic steel items: list + Fix screen

- **What changed.** Every Tally sale voucher with a generic steel item ("MS FLAT", "MS Angle" …) is mapped like a purchase, but on the sales route:
  1. **App invoice:** the same no., else the number part within 7 days, or a link made by hand.
  2. **Dispatch / DI.**
  3. **Packing & weight list:** by drawing / mark of the order, else the order items by weight.
  - Fabricated items never map to a raw section size. Scrap stays by weight only.
  - No invoice found = "Size pending – link the invoice" with Billing / Dispatch. The kg is still counted in the MT totals.
- **Fix screen** (list `ssize`):
  - shows Category (auto), voucher, party, item, kg;
  - choose the app invoice (dated within 30 days, the rule's match preselected), or "Enter the invoice / dispatch";
  - the link is logged in `edit_logs`.
- **Screens.** Billing & Collection and Accounts → Tally entries & gaps → steel: box "Tally sales of generic steel items – order item / drawing" with pending rows first and Fix / Change per row.
- **Server.** Migration `20261208170000_tally_sale_map` (DB backup first) is needed only for links made by hand; matching by invoice no. works without it.
- **How to test.** Billing: a Tally sale "MS FLAT" whose voucher no. is an app invoice shows "PO … · Dwg … (marks)"; one without a matching invoice shows pending → Fix → choose the invoice → mapped.

## 2026-12-06 – Generic steel items: purchase routing order, sale mapping rule

- **Purchases** (Puja 06-12-2026, "routed same as for purchases"). The size per voucher now follows the purchase route:
  1. GRN with the same supplier bill no. (split by its lines);
  2. Tally PO / our PO ref → indent line;
  3. GRN of the same supplier within the PO wait days, kg within tolerance;
  4. AD Report gate inward;
  5. else "size pending" with Stores.
- **Sales – rule only, not yet on any screen.** `saleItems` in `src/lib/fix/genericSteel.ts`: a Tally sale of a generic steel item maps app invoice → dispatch / DI → packing & weight list. Finished fabricated items go by drawing / mark of the order, else to the order items by weight, never to a raw section size. Scrap stays by weight (kg), no size.
- **Not built yet.** The sales list, its Fix screen (Billing / Dispatch) and the hand link to an invoice are not built.
- **How to test.** Stores → Stock "Steel – size pending": a voucher with our PO ref now takes the indent size before a GRN found only by supplier + kg.

## 2026-12-06 – Accounts daily mailer (one combined mail a day)

- **What changed.** One combined accounts mail a day (Puja 06-12-2026: "material received at factory – arrange to collect bills and book to accounts, on email daily until booked; once a day club all emails related to accounts"). The mail lists each item with how many days it is pending (red after 7 days):
  1. **Material received at the factory, bill not booked in Tally**, e.g. an Aanchal receipt. It carries the "vendor paid in Tally" note when one exists.
  2. **App entries not in Tally**, per step: POs, job-work challans / bills, dispatches, e-way bills, invoices, collections.
  3. **Billing differences** above the limit.
  4. **Collection reminders** due.
  5. **LC / BG actions.**
  6. **Cash-flow alert.**
- **How an item drops out.** The list is rebuilt from the data every day, so an item leaves the mail by itself once it is booked / entered.
- **Server.**
  - n8n endpoint `/api/n8n/accounts-daily`, GET / POST with x-api-key. It returns `{ to, cc, subject, html, text, sections, send, wouldSend }`. It is read only; n8n sends the mail.
  - Migration `20261208160000_accounts_daily_mail` adds the acc_settings `ACCOUNTS_DAILY_MAIL_TO`, `ACCOUNTS_DAILY_MAIL_CC` and `ACCOUNTS_DAILY_AUTO_SEND`. Auto-send is 0 = off by default, which means "would send" only, nothing mailed.
- **To do on n8n.** Schedule one daily run of this endpoint and stop the separate accounts mails, so accounts get one combined mail.
- **How to test.** Call the endpoint: the Aanchal receipt that is not in Tally is in section 1 with its days pending; once it is booked and Tally is loaded again it is gone the next day.

## 2026-12-06 – Generic Tally steel items: size per voucher (step 2)

- **What changed.** Every Tally purchase of a generic steel item ("MS FLAT", "MS Angle" …) gets its size per voucher:
  - **Rules, applied automatically:**
    1. the GRN with the same supplier bill no., split by its lines when the bill has several sizes;
    2. else the GRN of the same supplier within the PO wait days, kg within tolerance;
    3. else the AD Report gate inward (Souvik);
    4. else the indent / our PO ref.
  - **Nothing found = "Steel – size pending".** Still counted in steel MT. Stores fills it from the GRN on the Fix screen.
  - **AI.** It suggests one size of the category only when the rules find nothing (lite model, cached per voucher). An AI-applied size is kept for Puja's review with a remark.
- **Fix screen** (list `vsize`):
  - shows Category (auto), voucher, supplier, bill no., kg;
  - "Sizes from GRN …" (split), the AI suggestion, or a size of that category for the whole voucher;
  - no mapping of the item name to one size.
- **Totals.** Re-run of the past vouchers: steel bought in Tally and Tally steel stock, old rule → new rule, kg per category, sizes saved / found / pending.
- **Screens.** Stores → Stock (`/receive?home=stock`) and Accounts → Tally entries & gaps → steel: "Steel – size pending" box (kg only, no money).
- **Server.** Migration `20261208150000_tally_voucher_size` (DB backup first). Before it, sizes found by the rules are shown but cannot be saved.
- **How to test.** Stores → Stock: the box lists MS FLAT vouchers without a GRN; Fix → choose the size → the row leaves the pending list, and the totals show the saved kg.

## 2026-12-06 – Tally bill / invoice no. matching: purchase, sale and scrap

- **Problem (Puja: "Tally invoice no. should have matched – sirf purchase ni sale?").** App ↔ Tally matched only when the no. was written exactly the same, and a purchase voucher without a steel-looking item name was not looked at.
- **New rule** (`src/lib/finance/docMatch.ts`):
  - same no. as written first;
  - else the same number part without the financial year ("AS/123/26-27" ↔ "123", "CB/26-27/045" ↔ "45");
  - purchases need the same supplier and at least 3 digits;
  - sales invoices and scrap sales need the Tally voucher within 7 days, and exactly one candidate.
- **Purchases.** A Tally voucher whose supplier bill no. is on a factory receipt is always taken, whatever its item / ledger name. A slightly different party spelling ("Aanchal Steel" / "Aanchal Steels") still matches.
- **Screens.** Accounts → Tally entries & gaps (steel lines a, b, d, e), Finance reconciliation (sales ↔ invoices), Management Review steel stock.
- **How to test.** The Aanchal receipt whose bill is in Tally no longer shows as "Purchase entry pending in Tally"; an app invoice "CB/26-27/045" pairs with Tally voucher "45" of the same week.

## 2026-12-06 – Generic Tally steel items = category only (step 1)

- **What changed.** A generic Tally item without a size ("MS FLAT", "MS Angle", "MS Channel", Beam, Plate, Pipe …) is no longer mapped to one size. It maps to its category ("Steel / RM – Flat", shown as "Category (auto)" on the Fix screen). These purchases now count as steel bought (kg / MT) and as Tally steel stock, not as consumables, unless the item is saved as "not steel".
- **Removed.** Saving a generic item to a single size is refused. The section dropdown is not offered for such items.
- **Rules.** The size per voucher rules are ready in `src/lib/fix/genericSteel.ts` with tests:
  1. GRN with the same supplier bill no., split by its lines;
  2. else a GRN of the same supplier within the PO wait days and kg tolerance;
  3. else the AD Report gate inward;
  4. else the indent / our PO ref;
  5. else "Steel – size pending".
- **Not built yet.** The per-voucher size screen (AI suggestion, Stores filling the pending sizes) and the before / after totals follow in the next push.
- **How to test.** Accounts → Tally entries & gaps → steel: "MS FLAT" vouchers no longer show as "item not mapped"; steel bought MT goes up by their kg.

## 2026-12-06 – PO checks: rejected / draft / revised PO, same project (rule book)

- **What changed.** An order booked automatically from a PO mail is now checked against later mails (Puja 06-12-2026: LCC 42008150 booked from the first copy; a Lanarsy PO rejected but still open). A "PO check" is raised – never applied by itself – when:
  - a mail of the order (subject or body, sent by n8n) or a PO mail says the PO is rejected / cancelled / withdrawn;
  - the order was booked from a Draft copy ("PO Status: Draft");
  - the same PO no. arrives again (revised / amended / corrected copy);
  - another PO of the same party + project / site arrives within 60 days (`plan_settings.po_same_project_days`).
- **Puja's decision.** Cancel (new reason "PO rejected / withdrawn by client"), Book as revision "<PO> R1" / Later PO supersedes (open indents, stock reservations, drawings move; BOM / production move only when nothing of the earlier order is dispatched and the later has no BOM; dispatches / invoices stay and show as "supplied against the earlier PO"), or Keep open with a remark. Everything in `edit_logs`; both orders stay in the repository.
- **Screens.** Orders page and order page: red "PO checks – confirm before work continues" box (Admin buttons; "Check mails now"). The PO reader also tags "PO STATUS: Draft / Rejected / Cancelled / Revised".
- **Server.** Migration `20261208140000_order_status_watch` (DB backup first). Until it is applied the box says so and nothing else changes. n8n `/api/n8n/po-mails` and `/api/n8n/order-mail-threads` run the checks.
- **How to test.** After the migration: Orders → "Check mails now"; LCC order #5 should show a "same PO again" check if the approved copy is waiting; a Lanarsy thread with "PO … cancelled / rejected" shows "Client mail says the PO is rejected / cancelled" → "Cancel order".

## 2026-12-06 – AI-applied fixes reviewed by Puja; old AD Report → app entries (server part)

- **AI fixes for review.** Any fix that uses the AI's suggestion is recorded as "AI applied – for Puja's review". This covers the Tally steel gap links and the Tally item → section mapping when the AI's pick is taken as it is.
  - The Fix screen shows a violet box. Admin (Puja) gives a remark and picks **OK**, or **Not OK – undo**, which needs a remark and reopens the row.
  - Review and remark are kept on the fix and logged in `edit_logs`.
  - New migration `20261208130000_fix_ai_review` (additive). Before it runs, the AI note still shows in the fix's rule note.
- **Old AD Report → app entries, server part** (`src/modules/legacy/server/adReport.ts`). It reads the AD Report rows, the old movement sheet (S1) lines and the old dispatch register for the same challan, and every app entry that may already hold the row.
  - Creates the app entry: galvanising challan out / in with marks per order, dispatch, job-work challan, scrap sale or zinc issue.
  - Every created entry carries `[AD Report row N]` in its remarks.
  - No double entries. A row is never created again when any of these already has it: an app entry with the same challan no. (any source), the old dispatch register, or an entry made from that row before (even after an undo).
  - S1 lines are only the detail of their AD challan, never created on their own.
  - AI suggests the order only when the rules cannot tell. The answer is cached, and a fix using it goes to Puja's review.
  - The screen ("Old AD Report – entries to map") comes next.

## 2026-12-06 – Old AD Report → app entries: matching rules (step 1 of 3)

- Rules for mapping every old AD Report row (galvanising out / in, job work out / in, dispatch, scrap sale, zinc issue, purchase) to an app entry (`src/lib/legacy/adMap.ts`).
- Each row is cross-checked with the other old sheet data for the same challan:
  - the old movement sheet (S1): weight, date, party and order;
  - the old dispatch register;
  - the same challan appearing twice in the AD Report.
- Any conflict waits for Puja (Admin). A clean row with its order known is created at once.
- Not on any screen yet. Next steps: the "Old AD Report – entries to map" screen with Fix buttons and "map all within rules" (step 2), then production derived from the challans for Satya to confirm (step 3).
- To test: `tests/adMap.test.ts`.

## 2026-12-06 – Upload bill / challan / packing list copies against each sale bill, challan and packing list

- Every sale bill, challan and packing list now has "+ attach", with a type choice. The copy is stored in S3, logged in `edit_logs`, and opens from the link.
- Newly attachable:
  - **Packing lists** (`/execution/packing`, next to PDF): signed packing list, weighment slip.
  - **Factory scrap sales** (`/factory/scrap`, row end): scrap bill, scrap challan, weighment slip.
  - **Tally sales and scrap bills** on the Tally steel gaps (d / e rows): bill copy, weighment slip, delivery challan, packing list.
  - **Our invoices** (invoice register and steel gap rows): now also take a weighment slip, packing list or delivery challan, not only the invoice copy.
- The Fix screen for a d / e row has a "Bill / challan copies" box to upload the bill while fixing the billing difference.
- Copies on packing lists, Tally bills and scrap sales are stored only. There is no OCR, so no AI call.
- Who can attach:
  - Packing list: `packing.edit`.
  - Tally bills: `accounts.edit`.
  - Scrap sale: `stock.edit`.
  - Invoice: `billing.edit`.
- Copies with prices (bills) need `billing.view` to open.
- Dispatch, galvanising and job-work challan copies work as before.
- No migration needed (uses `order_documents.ref_table` / `ref_id` from 20261205220000_dispatch_docs).
- To test: attach a PDF on a packing list, a scrap sale and a steel gap d row, then open it from the link. `tests/copyTarget.test.ts`.

## 2026-12-06 – Billing difference above 5 % flagged

- New Accounts setting `BILLING_DIFF_FLAG_PCT`, 5 %. It is editable on Accounts › Settings.
- Migration: `20261208120000_billing_diff_flag`. It only inserts the setting. Until it runs, the code uses 5 %.
- Tally steel gaps d (sales) and e (scrap), when there is a bill on both sides:
  - If billed kg and actual kg differ by up to 5 %, the difference is a profit adjustment only (monthly auto line).
  - If they differ by more than 5 %, it is flagged as a gap row with a Fix button: "Billing differs by more than 5 %: sent X kg, billed in Tally Y kg – check the bill / weighment".
  - A bill on only one side is still a gap, as before.
- GST check "Sales vs dispatch" (Accounts › Statutory) flags a quantity difference at the same limit. It falls back to `GST_SALES_QTY_TOL_PCT`.
- Purchases keep the ±1 % recon tolerance (`recon_settings`).
- To test: `tests/steelRecon.test.ts`. A 6 % difference is flagged; a 3 % difference is a profit adjustment.

## 2026-12-06 – Tally steel gaps: billed vs actual weight shown as a profit adjustment only

- Example: Tally bills a sale of 5 MT, but 4.98 MT actually left the factory. Stock goes down by 4.98 in the factory and by 5 in Tally.
- Differences like this, within the recon tolerance (±1 %, `recon_settings`), are no longer a stock gap and no longer land in "f. Unexplained".
- They are summed per month and type (sales, scrap, purchases) into one line, "Profit adjustment – billed vs actual weight". It is marked "✓ Auto – within Puja rules" and has no Fix button.
- Rupee sign of the adjustment:
  - Sales or scrap billed for more than was sent = gain (+).
  - Purchases billed for more than was received = loss (−).
- A green box on the steel gaps panel shows the total profit adjustment. The a–e gap chips count only real gaps.
- Screens: Accounts › Tally entries › Steel stock (`/accounts/tally?t=steel`), Management Review › Steel stock reco.
- To test: `tests/steelRecon.test.ts`, "sale 5 MT in Tally, 4.98 MT out of the factory".

## 2026-12-06 – Fix button + Fix screen (Tally steel gaps a–e, Tally ↔ app entries)

- **Shared Fix screen** `/fix` (one component for every list): what is wrong in plain words, the suggested match (best first, rule check shown), one-tap **Link / Confirm**, **Save mapping**, **Create the entry** (goes to the right screen), **To be booked in Tally** (note – closes after the next Tally load), **Mark as not applicable + reason**. Within Puja rules = applied at once ("Auto – within Puja rules"); a rule break waits for Admin (Approve / Reject with remark on the same screen). History of every fix; undo (owner while waiting, Admin always). Never shows tables, ids or SQL.
- **Tally steel gaps a–e** (Accounts > Tally entries & gaps > Steel stock, Management Review): "open" replaced by **Fix**. a receipt ↔ Tally purchase link (same party via party map, PO wait days, recon tolerance); b map the Tally item to a section (best match from the size in the name, AI only when none – saved once, applies to the same / similar item names) or link / enter the receipt; d sales bill ↔ invoice (same party, ±3 days, ±1 %), "Create dispatch entry", "Non-steel / service sale" (auto when the bill items are not steel, else Admin); e scrap sale link / enter / inter-company (Admin). Linked rows close on both sides and drop out of the explained difference. Each owner sees only their rows (Accounts a–e, Stores b, Billing d; Admin / Management / User all). Admin keeps a small "record" link.
- **Tally ↔ app entries** (Accounts > Tally entries & gaps, every flow; the "pending entry" boxes on Billing, Orders, Dispatch, Receive, Purchase desk, Outside job work, Galvanising challans, Bill check, Accounts): Fix on every row – link to the matching entry on the other side, create the entry, to be booked in Tally, not applicable (Admin).
- Needs migration `20261208090000_fix_framework`; until applied the screen says so.
- Test: Accounts > Tally entries & gaps > Steel stock → Fix on a receipt row → Link the suggested Tally purchase → both rows show "✓ Linked … Auto – within Puja rules · <name>, <date>".

## 2026-12-06 – Stock check over all stock; Steel stock now on Management Review; Tally books no production

- **Factory entry > Stock > Physical check** is now a stock check over everything we hold, one table per group with pcs and kg: store bars and offcuts, received steel on orders not yet cut, loose cut pieces (counted physically – "found pcs" + OK), fabricated pieces not dispatched and the scrap yard (from entries), steel at galvanisers / job workers (challan balance – confirm with the party's statement). Short counts: store rows and cut pieces go to Head Office as "not physically available" (also on an order); received lots stay in the gap "short N pcs – Head Office to decide". Rows not counted for over 30 days are amber.
- **Management Review "Steel stock now"**: total MT, "physically verified X MT (Y %) of Z MT countable · last count <date>", split by group (amber when old rows are uncounted).
- **Tally rule (Puja 06-12-2026):** Tally books only purchases, sales and scrap sales – all other steel is still stock in Tally. The Tally vs factory check now compares Tally stock with all steel not yet sold (same figures as the stock check); the "consumption not booked in Tally" line (c) is gone.
- Test: count a received lot short → stays in the gap; Management Review shows the verified share and the group split; Tally vs factory "Factory stock" tile lists the same groups.

## 2026-12-06 – Physical count on assigned rows, PO no. + party instead of IND codes, party names auto-apply, Fix framework (base)

- **Physical check flaw fixed** (Factory entry > Stock > Book stock vs physical): a short count on a row assigned to an order now also raises "Wrong stock – not physically available" to Head Office, flagged "On order PO <no.> · <party>". The row stays in the gap count until Admin approves. On approval the bars leave the stock, the order's reservation of them is released and the order's plan is re-run.
- **Plain words for reservations:** IND-<order>-… codes now show as "PO <no.> · <party>" on the physical check, Assign / Reassign, store stock, daily entry stock list, daily plan stock and Ask Ceebuild.
- **Tally party names:** confirming one name (or "Not an app party") applies the same decision to every waiting name with the same normalised name or GSTIN, now and in later Tally loads – status "Auto – same as a name Accounts fixed", recorded with who fixed the first one. Looser look-alikes still wait.
- **Fix framework (base, no screen yet):** tables `fix_records` (who / when, Auto within rules vs waiting for Admin, rows closed) and `tally_item_map` (Tally item name -> section, applies to the same / similar names); steel gap lines a–e carry a stable key and close when fixed; steel stock check uses saved item mappings. AI best-match for an unread item name only when the rules find none (purpose fix_suggest, cached).
- Needs migration `20261208090000_fix_framework` on the server (after a DB backup); without it nothing changes.
- Test: count fewer pieces on an assigned store row → request shows "On order PO …", gap count keeps the row; approve in Approval requests → row reduced, order plan re-run.

## 2026-12-06 – Gap checks use the Tally party names map

- Tally ↔ app flow gaps (SO, PO, GRN, job-work out / bills, delivery notes, e-way, invoices, collections): a Tally party name linked on Accounts > Tally party names is compared as its app party, so spelling differences no longer leave both sides "pending".
- Tally reconciliation: purchases (T05) match indent vendors by the linked name; job-work bills (T06) take the linked party id before the name-spelling match. Steel stock and bill checks already used the map.
- Unlinked names behave as before. Needs migration `20261207210000_tally_party_map` (without it nothing changes).
- Test: confirm a Tally name whose spelling differs from the app party, then check the pair disappears from both "pending" lists on Accounts > Tally entries & gaps.

## 2026-12-06 – Accounts: Tally party names (confirm page)

- New page **Accounts > Other > Tally party names** (`/accounts/party-map`): every Tally party name with its app party link. Tiles: To confirm / Auto – same GSTIN / Auto – same name / Confirmed by Accounts / Not an app party; search box; opens on "To confirm".
- Per row: pick a suggestion (or the current link), or type the app party (party master name, alias or order client – list offered), optional remark; **Confirm link**, **Not an app party**, **Reopen**. Who / when shown; every decision in edit_logs. A typed name wins over the suggestion list.
- **Run auto-link** (accounts.edit): re-checks all Tally names; never overwrites Accounts' decisions.
- Needs migration `20261207210000_tally_party_map` on the server (page says so until applied).
- Test: open the page, Run auto-link, confirm one pending name, check it moves to "Confirmed by Accounts" and appears in the audit trail.

## 2026-12-06 – Steel stock: Tally (book) vs factory with gap lines; stock at job workers; fit-to-window view

- **Why (Puja 06-12-2026):** Management Review "Steel stock now" / "Steel bought" must use Tally as the book figure and show the difference from the factory as gaps; "validate and show line by line gaps against each purchase at factory level not accounted in Tally – all vendors are already paid so why stock should not be in books"; billed vs actual can differ (billed in pcs instead of sets) – review the mapping; stock at job workers as a tab under Factory > Stock; view fit to the window with an option to expand.
- **Rules (`src/lib/finance/steelRecon.ts`, tests `tests/steelRecon.test.ts`):** Tally stock (T13 last date, RM steel items) vs factory stock (uncut bars free + on orders + offcuts + our steel with galvanisers / outside job workers), split into gap lines with qty, value, doc no., owner and links:
  - a. purchase entry pending in Tally – every factory receipt matched to a Tally purchase voucher by invoice no., else same party (party map) + kg within the recon tolerance within the PO wait days; unmatched receipts are listed one by one and say "Vendor PAID in Tally against this invoice … purchase not booked" when a Tally payment (T19) exists against the invoice (owner Accounts);
  - b. Tally purchase with no factory receipt, or an item / party name that does not map (owner Stores + Accounts);
  - c. consumption not booked – factory cut kg per month vs Tally stock journal (T14) (owner Accounts);
  - d. dispatch / sales not matched – app invoice kg vs Tally sales qty (owner Billing). Invoices billed in PCS / SET / NOS are listed for the kg-per-set mapping review and never counted as a kg difference;
  - e. scrap sold on one side only (factory scrap sales vs Tally T15);
  - f. unexplained = what is left; escalated to Puja above `acc_settings.STEEL_GAP_ESCALATE_PCT` (2 %, seeded by migration 20261207210000).
  - No "–": without Tally stock it says "Tally stock not loaded – last data up to <date>".
- **Screens:** Management Review – the two steel tiles are replaced by the panel (Tally / factory / difference / bought Tally vs received factory, a–f summary, largest 30 lines). Accounts → Tally entries & gaps → "Steel stock – Tally vs factory" (all lines with age / "Fixed in Tally" tick; also in the gap register and monthly gap mail). Links to one Tally voucher open read-only for billing / accounts roles (the Tally data page itself stays Admin only).
- **Stock at job workers (`/factory/job-worker-stock`, Factory > Stock):** per galvaniser black sent / returned / GI received / black due / zinc due; per outside job worker section / length pcs sent − returned (kg where the challan has weight). No money.
- **Fit to window (`src/components/hub/FitView.tsx`):** wide tables in the right panel are scaled down (not below 60 %) to fit the window – no sideways scroll; "⤢ Expand view" in the header shows full size with scrolling; the choice is kept per browser.
- **How to test:** /finance/review → steel panel; /accounts/tally?t=steel → lines with links; /factory/job-worker-stock; narrow the browser on a wide table page → table shrinks; Expand view → scrollbar.
- **Server:** migration 20261207210000 (after a DB backup) adds the setting; until then 2 % is used.

## 2026-12-06 – No tab bars inside pages: every page tab is a left-panel sub-item; Tally data line; bill check linked to the masters

- **Why (Puja 06-12-2026):** "Remove all in-page tab bars … each tab becomes a sub-item in the left panel, nested under its head"; "Remove Tally figures from the Accounts menu … Admin > Data imports, Admin only"; "On every Accounts page that uses Tally data, show one small line under the title"; "why is the galvanisers bill / job workers bill not mapped with the master?"
- **Left panel (`src/lib/ui/hubNav.ts` PAGE_TABS, `src/components/hub/HubShell.tsx`):**
  - Page tabs are sub-items nested under their menu item, each with its own URL. Clicking the head opens the first sub-item; the head stays expanded (›) and the open sub-item is highlighted. Long lists have small sub-headings (Accounts: Payables & receivables / Bank & cash / Statutory / Other; Growth: Pipeline / Marketing / Pricing & settings). Every link still appears once.
  - Moved in: Accounts (Dashboard … Settings, LC / BG tabs one level deeper), Billing registers (`/billing?reg=`), Dispatch and Quality registers (`/execution?reg=`), Sales pipeline (Growth pages), RM inward, Rework, Stores (remaining tabs under 4 · Others), Traceability, Physical stock check, RM purchase plan extras (`?x=`), costing Audit log / Master dropdowns (Admin only), Admin > Audit trail and Ask Ceebuild admin.
  - Tab rows removed from the pages (Accounts header, Accounts dashboard links, LC / BG, Finance header, Growth header, Satya tabs – only the order filter chip stays, stores-kit tabs, Audit, Ask Ceebuild admin, Execution / Billing registers, Purchase extras, costing page, Factory entry rows). The page shows the open tab's name as a small heading instead. The costing page now follows `?tab=` on every navigation.
  - Kept on purpose: one order's own tabs (order page, its billing / production tabs), status filters with counts (inspection lots, drawing validation, part approval, purchase desk) and the PO intake upload / mail switch.
  - **Phones:** the left panel is a menu drawer (☰ top left) with the same nesting; the old bottom bar is gone.
- **Tally figures → Admin > Data imports:** Tally data (imports) and Tally coverage are Admin / Management only and no longer in the Accounts menu.
- **Tally data line:** "Tally data: 01-Apr-2026 to 30-Nov-2026 · last updated 05-Dec-2026 6:10 PM" under the title of every Accounts / finance page that uses Tally (period = loaded voucher dates, last import = last non-dry-run `tl_load_run`). Amber when the last import is older than `acc_settings.TALLY_STALE_DAYS` (7, seeded by migration 20261207210000).
- **Bill check (`/accounts/bill-match`) linked to the masters:** vendor = the Tally party map (Accounts), else the same GSTIN on the party master, else name / alias. A galvaniser without a vendor rate contract is checked at the Costing Master GALV_RATE (galvaniser | class) of the bill date, noted on the line. Contractor bills (vendor type FAB / LOADING contractor) are a separate "Contractor" group matched to the app's contractor bill by bill no. (else nearest date ≤ 31 days) instead of showing "No challan no.".
- **Party-name map (step 4, in progress):** table `tally_party_map` (migration 20261207210000), auto-link rules in `src/lib/finance/partyMap.ts`, server in `src/modules/accounts/server/partyMap.ts`. The Accounts page to confirm unclear names is not built yet.
- **How to test:** open Accounts → the Accounts item expands; click Budget – highlighted, head stays open, URL /accounts/budget. LC / BG → its tabs nest below. Dispatch → Galvanising (`/execution?reg=galv`). Phone width: ☰ opens the drawer. Accounts login: no Tally figures item; /finance/tally says Admin only. Each Accounts page shows the Tally data line (amber if the last import is > 7 days old). Tests: `tests/pageTabs.test.ts`.
- **Server:** apply migration 20261207210000_tally_party_map after a DB backup (table + TALLY_STALE_DAYS setting).

## 2026-12-06 – Left panel: Accounts = accounts pages only; Order under Office, Dispatch under Factory; Open items to Management

What changed (Puja 06-12-2026), in `src/lib/ui/hub.ts` and `hubNav.ts`:

- **Accounts tab** shows accounts pages only:
  - Tally entries & gaps
  - Billing:
    - Billing & collection (invoices)
    - Dispatch & billing register
    - Credit control & LD
  - Payments & receivables:
    - Payment plan
    - Receivables (Tally)
    - Payables (Tally)
    - Short payments & deductions
  - Tally figures:
    - Tally data
    - coverage
- **Accounts login** sees only the Accounts tab (no more Dispatch, Order or Open items).
- **Office section** (was "Sales & Execution") holds:
  - Enquiry & offer
  - Order: Order set-up, Drawing & QAP approvals, Action plans, Client execution reports, Order trace
- **Factory section** (was "Production") adds:
  - Inspection
  - **Dispatch**: Inspection, DI & Dispatch / Vehicle indents / Packing & weight lists. It opens /execution and shows no money.
- **Factory login** also gets Dispatch.
- **"Open items · data pending"** is Management only (removed from Admin, Office and Accounts).
- **One section per page**: every page sits in one section only. A role that also uses a page sees it under that page's own section, never as a copy.

How to test:
1. Log in (or use "view as") as Accounts, Office, Factory, Management and Admin.
2. Check each left panel: no link should repeat.

## 2026-12-06 – Accounts: Tally payments (T19), gap ageing / escalation, "Fixed in Tally" tick, monthly gap mail

What changed (Puja 06-12-2026, "include all u suggested"):

- **T19 Payments (bank / cash)**
  - New Tally report `tl_payments`. It holds party, bill ref, amount, TDS and mode (CASH / BANK + instrument).
  - The bank ledger name / account no. is never stored.
  - It loads like the other reports:
    - from the sync DB `tl_payments` (skipped while the sync tool does not export it);
    - from a file (`scripts/tally_import.ts T19`);
    - from n8n (`/api/n8n/tally-import`).
  - Once T19 is loaded, the bank statement vs books check and the auto-match use the Tally bank payments. The payment plan is used only while T19 has none, so nothing is counted twice.
  - Cash triggers include the Tally cash payment vouchers: above the cash limit, and matched with the app's cash buys.
  - Party ledger reco uses the Tally payments, including TDS.

- **Gap ageing / escalation**
  - Every gap row on Accounts › Tally entries & gaps shows its age in days.
  - A gap is amber after GAP_WARN_DAYS (7 days) and red "escalated" after GAP_ESCALATE_DAYS (30 days); both are Accounts settings.
  - A strip on top shows:
    - the open gaps by age bucket;
    - the escalated gaps;
    - the ticked gaps, and the ticked gaps still in Tally;
    - the open gaps per check.

- **"Fixed in Tally" tick with a remark**
  - It is on every gap row: Tally ↔ execution, stock, GSTR-1 / 2B / 7, 26AS, TDS return, bank, wrong head, cash and party reco.
  - A ticked gap is set aside until the next load of its Tally reports.
  - If the gap is still there after that load, it shows red "Marked fixed – still in Tally".
  - A tick can be undone. Every tick and undo goes to edit_logs.

- **Monthly gap mail**
  - Scheduler job `accounts-gaps-monthly`, on the 5th at 09:30, to Admin + Management (ADMINS).
  - It lists the totals, the ageing, each check, every escalated gap, and the checks whose data is not loaded.
  - Auto-send is OFF: the run is only logged as "would send" until it is switched on in the scheduler.

Migration `20261207200000_tally_payments_gap_marks`:
- New tables `tl_payments` and `acc_gap_marks`.
- Settings GAP_WARN_DAYS and GAP_ESCALATE_DAYS.
- The scheduler row for the monthly mail.
- Take a DB backup first. Until the migration is applied, the page works but the tick shows "needs migration".

How to test:
1. Open Accounts › Tally entries & gaps and check the ageing strip.
2. Open a gap tile, enter a remark and click "Fixed in Tally". The row turns green.
3. Load Tally again. The gap clears, or turns red if it is still there.
4. In the scheduler, run accounts-gaps-monthly. The result shows "auto-send OFF – would send".

## 06-12-2026 – Management login = all Admin rights (Puja); Management menu
- A Management login now holds every Admin right (approvals, overrides, masters, settings, users) – `isAdminRole` / `hasAnyRole` / `can()` treat Management as Admin; 230 direct "role is Admin" checks in 141 files now read "Admin or Management"; approval queue and approval-matrix decisions likewise; "notify all admins" mails also reach Management logins. Minmoy stays the only Admin login; Puja's login moves to Management on Admin → Users (not done by the app).
- Management left panel: Management tab first (Home, Control Tower, Pending orders, Approval queue, MIS, Management review, EBITDA / stock / order profit, Profitability, Masters & rules), then every other section with its own pages (Purchase, Accounts, Sales & Execution, Production); every link once (checked – no duplicate links; "Management Review" finance page renamed "EBITDA, stock & order profit" so it is not confused with the Management review screen).
- Tests: tests/managementRights.test.ts.

## 06-12-2026 – Accounts = Tally entries and their gaps; tax portals, bank, checks, LC / BG triggers; login at top right
- Accounts menu now has one screen, **Tally entries & gaps** (`/accounts/tally`; Accounts login lands here). Other accounts pages are off the menu but still open by URL.
- **1 · Tally entries by type:** one tile per Tally report (entries, from → to) with a summary under it (this month / last month / total: entries, ₹, MT; latest as-on for snapshots; top 3 parties) and its gap from execution both ways (sales orders, POs, GRN, job work out / bills, delivery notes, e-way, invoices, receipts via the Tally ↔ app check; stock by section; purchases via Reconciliation). A tile opens its gap list.
- **2 · Tax portals and bank:** GSTR-1 vs Tally sales (new upload type), GSTR-2B vs purchases / job work, GSTR-7 GST-TDS, 26AS vs receipts, TDS return filed (new upload type 24Q / 26Q) vs TDS due on Tally bills, bank statement vs bank entries (Tally receipts + paid payment-plan lines; read only). Files are uploaded on Statutory checks / Banking as before.
- **3 · Checks:** wrong head (capital item on an expense / purchase ledger, repair on a fixed-asset ledger, steel on expense, consumable on RM purchase, job work as purchase; CAPITAL_MIN_RS); cash (bill not received, Tally entry pending, vendor advance not adjusted after CASH_BILL_WAIT_DAYS, cash expense above SMALL_CASH_MAX_RS 5,000); party ledger reco for audit (upload the party's statement, compared with our Tally sales / receipts / purchases / job work / notes / payments – theirs only, ours only, amount differs; migration `20261207190000_party_statements`); LC / BG / BOE triggers (BG required by the PO – PBG % / ABG against advance – not submitted, BG preparation pending with missing pack items, validity not entered, issued not sent, expiry / release / return, LC expiry vs balance to dispatch, BOE / presentation / acceptance, dispatches on an LC without documents, **LC reinstatement** awaited).
- LC requests have a new kind **Reinstatement** (Accounts › LC / BG → request on the LC) for an LC that lapsed before the BOE was lodged; an open one shows "Waiting for LC reinstatement – payment pending".
- Login / Sign out moved from the bottom of the left menu to the top-right corner (name menu with Change password / Sign out).
- Tests: tests/accountChecks.test.ts.

## 05-12-2026 – Common spares list from past purchases (Stores)
- Factory → Stores → **Common spares (from purchases)** (menu 4 · Others (consumables)): items bought 2+ times in the last 30 months (stores purchase inward + Tally T05 lines; steel, zinc, fasteners, tax / freight lines left out), window and "bought at least" adjustable.
- Per row: times / qty bought, last purchase (date, vendor), book stock, box for **current stock** (goes as a physical count – Satya confirms), use per 100 MT and formula MOQ / reorder level (R82, Costing Master CONSUMABLE_MOQ, load = average dispatched MT/month), **MOQ** box (within DEVIATION_PCT of the formula = applied, beyond = to Puja; Admin approves / rejects on the same tab), **machines used on** (multi-select), "used for" note; Save adds the item to the stores master if it came only from Tally and marks it on the spares master (rows saved stay on the list). At / below reorder = red row with "Indent MOQ" (raises a stores indent).
- Consumable cost per machine (issues to a machine, else split over the item's tagged machines) is computed (`sparesMachineCost`); hidden on the factory page (no money on factory screens).
- Migration `20261207180000_store_item_spares` (new table only; list shows before it, saving needs it). Test: tests/sparesList.test.ts.

## 2026-12-05 – Stage tiles on the order (% complete per head, times, expected delivery mapped)
- Order → Summary (top) and Overview → Execution plan: one tile per head – RM received, Cutting / fabrication, Galvanising, Inspection, Dispatch – with % complete (kg done of kg required, bar), started date and days taken, days still needed and the expected end of the stage (same forecast as Home); not-galvanised / no-inspection orders show the head as not applicable. Done stages show their finish date; a stage ending after the due date is red, the delaying stage amber.
- Last tile: expected delivery date vs due date (days late / early), % dispatched, days since PO and PO → delivery days. Orders without a due date are now forecast too (grey).
- Test: open docket 531 / 533 / 538 order → Summary → tiles; compare with Home → Deliveries at risk.

## 2026-12-05 – Contract document repository (all documents of an order in folders / tiles)
- Order → Documents → "All documents (folders)" (first sub-tab): 11 tiles (same folders as the order's Drive folder: PO, contract review, approved drawings, production drawings, QAP, indents, RM / TC, inspection, dispatch, billing, correspondence) with counts and latest date; a tile opens its nested sub-folders (e.g. Approved drawings › drawing no. › Rev n, Call › MICC, Receipt › TC).
- Collected from where the app already keeps them – nothing copied: PO copy / order documents, our offers sent, deviation letter, BOM uploads, approved / GTP / production drawings and item drawing sets, approval register (as sent + client approved), QAP PDFs, QA records, stage inspection records, RM TCs, inspection call letters, MICC, nominations, QC mails, LC bill packs, order mail threads (Gmail links, by category).
- Older revisions are grey "Superseded" (tick "Hide superseded revisions"). PO / contract folders need PO view, billing needs money view; files open through /api/orders/<id>/docs (row must belong to the order). No migration.
- Test: open order (Lanarsy / UPCL) → Documents → All documents → click "03 Client approved drawings & GTP" → drawing › Rev folders; open a file.

## 2026-12-05 – Contract review against the offer (additional points for Puja, "AI recommends") + receivable party-wise
- Order → Set-up → Contract review: every row is prefilled from the order copy and checked against our offer (latest frozen quotation of the docket – its terms as printed and the quoted items) and our standard. New columns: Our offer · Offer check (Same as offer / Differs / PO silent – offer applies / Additional – not in offer / Wording differs) · AI recommends (logic): accept the PO term, send the deviation proposed, or Puja to decide – with an "Accept AI" button per row and "Accept AI on all undecided".
- Rows now include one row per PO line (PO qty / unit / rate vs the offer item; rate below the offer = deviation) and every other PO condition (read in the same PO reading as "CLAUSE:" lines – no extra AI call; manual "Add other term" still works).
- Additional points (PO lines for items not in our offer, PO terms our offer is silent on, other PO conditions) are flagged red "Additional – Puja": only an Admin (Puja) sets their decision; the review can be submitted with them open, but Puja's approval is blocked until each is decided. Not accepted (Reject / Deviation) points go into the deviation letter. All decisions in edit_logs. No migration.
- Home: "Receivable – party-wise (Tally T10)" – every ledger on its own line, group companies (each Laser state ledger, GMD …) apart from customers, with sub-totals; the Total receivable tile shows overdue split customers / group companies.
- Test: open an order with a frozen quotation → Set-up → "Re-read PO (replace rows)" → PO lines and terms show the offer column; a term not in the offer shows "Additional – Puja"; as Execution its decision is locked; as Admin Accept AI / decide, then Approve.

## 2026-12-05 – Map to order on Flags to Puja (cut pieces are short supply, never excess)
- Production → Daily Plan → "Flags to Puja": every Other / beyond-the-card row has **Map to order**. Search by order no., client or state (e.g. Assam); suggested lines first (same section + cut length with a pending balance, short-supply / rework orders on top). Pcs default to the flagged qty and can be split over several orders.
- Same section, same cut length and within the line's pending balance = booked at once as "cut – assigned" on the order's production ("Auto – within Puja rules"); anything else waits for Admin (Approve / Reject with remark). Pcs not mapped stay "cut – free" and are listed below the flags with their own Map to order button. The flag closes when nothing is free or pending.
- Production Entry → Other: "Against order: ___" – pick the order and, within the rules, it is booked straight away with no flag.
- Every mapping / decision is in edit_logs. New table `flag_allocations` – migration `20261207170000_flag_allocations` to apply on the server (until then the button shows "Not set up").
- Test: flag an Other entry (FLAT 75x6, 1450 mm, 30 pcs) → Map to order → search "Assam" → the rework order line shows first → save 30 → order progress +30, flag cleared.

## 2026-12-05 – Machine screen grouped by stage, plant workflow order

- "Pick your machine" (/plan): machines grouped by function, the stages left to right like a flow chart with an arrow between them, each headed "Punching (9) – 1 running, 3 down"; Running / Idle / Down colours kept; on a phone the stages stack top to bottom with down arrows.
- Stage order and names come from the new master **Machine stages** (Masters → Machine stages, also Factory → Maintenance; `/factory/machine-stages`): Satya or an Admin moves a stage up / down, renames it (English / Hindi), adds one, and sets each machine's stage; every change in edit_logs. Machines with no stage show last as "Not assigned".
- Migration `20261207160000_machine_stages` (table machine_stages + machines.stage_id, seeded: Cutting UP-1 / PP1 / PP11 / SH1 → Notching BULL → Punching PP4 / PP5 / PP8 / PP9 / PP12 / PP14–PP17 → Bending PP3 / PP13 → Numbering PP6 / HYD-PRESS → Welding W1–W3 / ARC1 / 201I → Annealing ANN1). Apply on the server after a DB backup; before that the screen groups by machine operation.
- Test: `tests/machineStages.test.ts`; open /plan on a desktop and a phone.

## 2026-12-05 – Two drawing types across the app

- Only two kinds of drawing: the client's **Approved drawing** (linked, never generated) and our **Production drawing** (one page per part / mark, same layout everywhere: holes, slots, notches, bends, welds, marking, chain dimensions).
- Item costing page: "Generate production drawings" (was "fabrication drawings") now makes sheet 1 (notes, decisions, to confirm) + one production drawing page per mark (`src/lib/fabdrawing/memberPart.ts`) + the cutting list; the old four-members-per-sheet bands are no longer printed.
- Wording: "part drawing" / "fabrication drawing" read "production drawing" on every screen and menu (e.g. Factory → Production & Approved Drawings). Assembly drawings (AD) and the GA sent for client approval are unchanged.
- Test: `tests/productionDrawing.test.ts`; item costing page → Generate production drawings.

## 2026-12-05 – Part drawings are production drawings

- Every part / mark drawing is titled PRODUCTION DRAWING and now draws, besides holes (dia, position, gauge, chain edge – pitch – edge) and bends: slots (true width × length, gauge), notches (cut from the edge, depth × width), welds (weld symbol with type, size, length, pitch) – all from drawing_features (approved-drawing capture / entered per mark), slots and notches in the chain dimension.
- Marking on each part: the part no. / mark is shown where to hard-stamp it (middle of the longest clear stretch of face A, off holes / slots / bends) with its position from end A; the PART DATA table lists slots / notches, welds and marking. Feature operations are added to the shop OPERATIONS list.
- Existing part drawings show it when opened (pages are re-drawn from the model with the mark's current features). A feature not captured still prints "NOT CAPTURED – to confirm" in red.
- Test: `tests/productionDrawing.test.ts`; open any part drawing from the order's Drawings tab.

## 2026-12-05 – Indent auto-approve (automation item 1)

- A part-list line of a draft indent is accepted automatically ("Auto – rules", part_validations + edit_logs) when every rule holds: drawing match (no drawing flag, approved drawing on the line); weight within ± Costing Master BOM_CHECK AUTO_APPROVE_WT_PCT (3 %) of the LOCKED standard kg/m × length × qty (section master stays Admin-only and locked); mark once on the BOM; client PO on the order. A line changed after validation (re-check) always goes to Satya. Rules: `src/lib/drawingmap/autoApprove.ts`.
- Runs right after an indent is generated, hourly (scheduler job `indent-auto-approve`) and by the "Run auto-approve" button on Factory → Approve indent lines; the queue shows "Why not auto" per line.
- Migration `20261207150000_indent_auto_approve` (seeds the 3 % tolerance and the job) – apply on the server after a DB backup; until then the button says the tolerance is not set and nothing is auto-approved.
- Test: `tests/indentAutoApprove.test.ts`; on the server, generate an indent on a live order and check the queue.

## 2026-12-05 – Fixes: bulk accept, vendor notices, Who does what

- Bulk accept of part-list / indent lines (Factory → Approve indent lines, order Drawing mapping tab): saved in a few batched statements instead of two writes per line inside one transaction (which ran past the 5 s limit on large BOMs and saved nothing); the buttons are never left greyed out – a failed call shows "Not saved – …". Same records and edit_logs as before.
- Vendor notices: WhatsApp now goes through the office WhatsApp (Evolution API, EVOLUTION_API_KEY) when WhatsApp Business is not set up; queued messages are sent on the next reminder run. The vendor settings page lists exactly what is still off (server VENDOR_NOTIFY, settings switch, WhatsApp). Nothing is sent until both switches are on. Deploy key check now also reports VENDOR_NOTIFY / WHATSAPP_BUSINESS_TOKEN (yes / no only).
- Who does what (Factory → Reports): the people list no longer disappears when a newer people column is missing on the server (falls back to the base columns); a read error is shown with its reason; an empty people master and logins not yet in it are listed.
- Test: accept 100+ lines at once on a large order; Admin → Vendors → settings banner; /receive?home=people.

## 2026-12-05 – Six roles, several roles per login

- New roles: Management, Marketing / Execution (`Execution`), QC; Production is shown as Factory; Accounts and Purchase stay. Admin sees everything.
- One login may hold several roles (Admin → Users: tick more than one), stored as "Accounts+Execution" in `users.role` (no migration). The login may do what any of its roles may do; the left panel shows all its roles' menus, each link once.
- Per-role menus in the left panel: Accounts (Accounts / Tally / Statutory), Marketing / Execution (Sales, Orders, Dispatch), Management (Control Tower, Pending Orders, Approval Queue, MIS, Management Review, Profitability), Factory (Planning, Production, Store incl. RM Inward, Machines, Drawings, Summary), QC (Lab, Registers, Inward & order-wise), Purchase.
- Each role opens on its own work (QC → /quality, Execution → /orders, Accounts → /money, Management → /home); other pages via "More (view only)".
- Test: create a user with Accounts + Marketing / Execution, sign in, check the menu and landing page; `tests/multiRole.test.ts`.

## 2026-12-05 – Left panel in the six sections, every link once

- **Why (Puja 05-12-2026):** "admin sidebar mein bhi duplicates check kro".
- **Cause:** the left panel on every page is the hub menu (`src/lib/ui/hub.ts` + `hubNav.ts`), not the older sidebar component. The earlier six-section change only reached "All pages". On this panel, Admin saw "Daily plan & production" repeating the first links of Factory entry.
- **Change** (`railLayout` in `src/lib/ui/hubNav.ts`, used by `HubShell`):
  - The panel is grouped under the six section headers: Admin, Management, Purchase, Accounts, Sales & Execution, Production.
  - A header shows only when the role sees more than one section.
  - Every link shows once. A sub-link already shown is dropped, and so is a screen that has nothing new. For Admin, "Daily plan & production" is dropped because its links are under Factory entry.
  - Production still sees its one section with the 8 functions. Office, Accounts and Purchase see only their own screens under their headers.
- **No migration.**
- **Test:**
  - As Admin, the left panel shows six headers and no link twice.
  - As Production, the 8 functions are unchanged.
  - Tests: `tests/uxSimplify.test.ts`.

## 2026-12-05 – Admin panel: one index, no duplicated entries

- **Why (Puja 05-12-2026):** "i still see duplicated segments in the main admin panel".
- **Admin Home** (`/admin`):
  - The separate "Admin index" link row is gone. It repeated 19 of the entries already in the group panels.
  - The template links that had no panel entry are now in their groups:
    - Items/BOM and Stores → Masters;
    - Lab instruments → Assets & compliance;
    - Budget → Money & approvals;
    - Quick-question master → Access & usage.
  - Every page shows once (`mergedIndex` in `src/lib/admin/registry.ts`).
  - Statutory licences and the insurance register were two entries for the same page. They are now one entry: "Statutory licences, compliance calendar & insurance".
- **No migration.**
- **Test:** open `/admin`; no link appears twice. Tests: `tests/officeTemplates.test.ts`.

## 2026-12-05 – Tally ↔ app, both ways, over the whole process flow: missing entries pending in their own section

- **Why (Puja 05-12-2026):**
  - "both way mapping krna h"
  - "gap page separate ni chahie – koi missing entry reflect as a pending entry under the respective sections"
  - "jo entries yha h wo tally m ni wo pending marked dikhenge and vice versa"
  - "sirf production kyun – complete process flow se"
- **One matcher** for every stage (`src/lib/factory/tallyGaps.ts`):
  - A Tally voucher and an app entry are the same when an invoice / challan / voucher / PO no. matches and the party is the same; else the same party within a few days.
  - Several app entries on one Tally voucher are summed.
  - kg is compared with the Reconciliation tolerance.
  - Tally is compared only from the first app entry of that stage, so older Tally is not pending.
  - An app entry younger than the wait days (Reconciliation settings) is "waiting", not pending.
- **Flow stages** (`src/modules/finance/server/flowGaps.ts`): where an entry that is in Tally but not in the app shows as pending (red, with kg differences).

  | Step | Stage | Tally source | App source | Pending under |
  |---|---|---|---|---|
  | 1 | Sales orders | tl_so_lines | orders | Orders |
  | 2 | Purchase orders | tl_po_lines | PO annexures / indent PO nos. | Purchase Desk |
  | 3 | Material receipts | tl_grn | RM receipts | Receive → Material inwards |
  | 4 | Job-work out | tl_jobwork_movement | GI / outside challans | Galvanising Challans + Outside Job Work |
  | 5 | Job-work bills | T06 | challans | Job-work Bill Check |
  | 6 | Delivery notes | tl_delivery_note | dispatches | Inspection, DI & Dispatch |
  | 7 | E-way bills | tl_eway | dispatch e-way nos. | Inspection, DI & Dispatch |
  | 8 | Invoices | T01 | invoices | Billing & Collection |
  | 9 | Collections | tl_receipts | collections | Billing & Collection |

  - Material receipts short vs Tally show "Short received – debit note".
  - **Stock:** Tally T13 month-end steel by section vs store stock (full bars + offcuts), both ways, on Offcut Stock.
- **Accounts Dashboard:** "In the app, not in Tally – pending Tally entry" for every stage, step-wise, with links to each section for the other direction. Collections (₹) only for money roles.
- Read only. Nothing is entered; a pending entry clears when the missing entry is made (in Tally or the app). Factory screens show kg only.
- **No migration.**
- **Test:**
  - After a Tally load, a GRN not entered in the app shows under Receive → Material inwards.
  - An app dispatch with no Tally delivery note shows on the Accounts Dashboard.
  - Tests: `tests/tallyGaps.test.ts`.

## 2026-12-05 – Order cost-centre ledger (every Tally transaction per order, with its effect and the gaps)

- **Why (Puja 05-12-2026):**
  - "accounts will show a detailed view of all transactions and effect on the respective order cost, order wise cost centers"
  - "entry yha kuch ni hoga only gaps highlight honge for matching data at all levels"
- **Accounts → Order Cost Ledger** (`/finance/review/order`), also the "Ledger" link on each order of Management Review.
  - With no order chosen, it lists every order with Tally sales / cost in the period. "No sale mapped" is red.
  - **Per order:**
    - Tiles: sales, cost, profit, VA %, direct %, out MT, gaps.
    - Cost by head, direct vs lot-wise.
    - One line per transaction:
      - **Sources:** T01 sales, T05 purchases, T06 job work, contractor bills.
      - **Columns:** voucher, party, item, ref, voucher ₹, share and ₹ on this order.
      - **Basis:**
        - **Direct:** our PO no. split by that PO's indent kg / GI challan split by challan kg / order ref on the invoice.
        - **Lot-wise:** the month's untied cost over the orders whose lots went out that month, by kg. A month with no lot out is carried to the next.
  - **Gaps for the order** (red, nothing is entered here – fix in Tally or the app entry):
    - lots out but no sale mapped;
    - sales but no out kg;
    - indent PO nos. not found in Tally purchases;
    - no steel tied by PO;
    - GI-out challans without a job-work bill.
  - The ledger total is checked against the order's profit row (same calculation as Management Review).
  - Read only; needs money view.
- **No migration.**
- **Test:**
  - Open Management Review, then "Ledger" on an order: the ledger total equals that row.
  - Lot-wise lines show the month and the kg share.
  - Tests: `tests/backwardProfit.test.ts`.

## 2026-12-05 – TC pending: all incoming steel as per Tally, section back-mapped through the indent

- **Why (Puja 05-12-2026):** "for pending tc's why did the list of incoming materials as against tally data not reflect under the production view … the item mentioned is only angle, how if we have backward mapping of indent done for section identification".
- **Cause:** the TC pending list read only receipts entered in the app (`rm_receipt_nabl` TO_BE_ARRANGED). It never read Tally, so material received in Tally but not entered in the app never showed.
- **Receive → Material inwards → TC pending** (`/receive?home=purchase&tab=tc`) now has a second list: **all incoming steel as per Tally (last 120 days)**.
  - **Source:** Tally receipt notes (`tl_grn`), plus purchase lines (`tl_purchase`) where no receipt note of the same party + PO covers them. Steel items only.
  - **Section:**
    - From the Tally item name when it has the size; grade words such as IS 2062 / E250 are ignored.
    - Else **back-mapped through our PO no.** to the indent lines of that PO (app indents + legacy indents, flagged legacy rows left out), same family only: "ANGLE" takes only the angles on that PO.
    - One size = that size. Several sizes = split by indent kg, marked "confirm with the GRN".
    - The order(s) of those indent lines are shown.
  - **TC status:** matched to the app receipt by the same supplier and invoice / challan no., else the same supplier and section within 7 days.
    - **TC received:** TC uploaded, or NABL attached / not needed.
    - **TC pending.**
    - **Not in app – TC pending** (red gap): received as per Tally but not entered in the app.
  - The TC pending tile counts the app receipts without TC plus the Tally-only gaps.
  - Read only, no money. Tally stays the source.
- **No migration.**
- **Test:**
  - Open the TC pending tab after a Tally GRN / purchase load.
  - A line "ANGLE" with our PO no. shows the angle size(s) from that PO's indent.
  - A receipt not entered in the app is red.
  - Tests: `tests/tallyIncoming.test.ts`.

## 2026-12-05 – Six sidebar views, one design, sort / filter / view on every list, clearer page names

- **Why (Puja 05-12-2026):**
  - "ui k design ko thoda similarity pr lao na har section alag sa dikh rha h"; the model is the order page Overview / Production.
  - Six views: Admin, Management, Purchase, Accounts, Marketing / Execution, Production.
  - Pages two sections need are listed in both, but never duplicated for one user.
  - "every segment to have sort view filters as and where applicable"
  - Page naming suggestions, all applied.
- **Sidebar** (`src/lib/navigation.ts`): six sections.
  - Admin, Management, Purchase, Accounts, Sales & Execution (was "Marketing / Execution"), Production.
  - Billing, credit control, packing lists, vendors, RM inward and quality registers appear in each section that needs them.
  - A user who sees several sections (Admin) gets each page once (`dedupeNav`).
  - Role views (`permissions.ts`):
    - Production: Production only.
    - User / Viewer: Sales & Execution + Management first.
    - Accounts: Accounts.
    - Purchase: Purchase.
- **One design** (`src/components/ui/ds.tsx` tokens + components).
  - Applied to the shared kits: stores, factory (templateF), office template table, accounts, finance and the hub CSS (`cb-ui.css`).
  - The look: breadcrumb + semibold title, rounded white panels, grey table heads with roomy cells, segmented tabs, mini KPI tiles, blue buttons.
- **Sort / filter / view on every list** (`src/components/hub/TableSort.tsx`, `src/lib/ui/tableTools.ts`):
  - Click any column heading to sort (numbers, dates, text; blanks last). Click again to reverse.
  - Above a list of 5+ rows, only what applies:
    - From / To on its date column;
    - a drop-down per column with a few repeating values;
    - "Columns" to hide / show columns (remembered per page);
    - "Clear filters" and an "n of m" count.
  - Works together with the search box.
  - Lists with their own tools (template tables, dockets grid, server tables) are left alone. Grouped tables (merged rows) are not sorted.
- **Renamed pages** (sidebar + browser tab / heading):
  - Purchase Desk, Indents & Stock, RM Purchase Plan, RM Inward
  - MIS Dashboard, Management Review, Profitability
  - Accounts Dashboard, Short Payments & Deductions, Receivables (Tally), Payment Plan, Payables (Tally), Job-work Bill Check, Order Cost Mapping, Tally Imports, Tally Coverage
  - Sales Pipeline, Costing & Offers, Drawing & QAP Approvals, Vehicle Indents, Quality Registers
  - Factory Summary, Stage-wise Production, Production Dashboard, Production Entries (list / Excel), Start from Stock, Offcut Stock, Drawing Validation, Requests to Admin, Lot Test Manual
  - Admin Home, Audit Settings & Locks, Edit Log, Dropdown Lists, Setup Checklist, Legacy Planning Register, Assistant Settings
- **No migration.**
- **Test:**
  - Log in as Production: only the Production section shows.
  - As Admin: Billing shows once.
  - On any list of 5+ rows:
    - click a heading to sort;
    - pick a status in a drop-down;
    - hide a column, reload, and it stays hidden.
  - Tests: `tests/tableTools.test.ts`, `tests/uxSimplify.test.ts`.

## 2026-12-05 – Stores: Excel import of receipts; found stock by production stage + bulk upload; templates with dropdowns

- **Why (Puja 05-12-2026):**
  - "add provision for direct excel import in the system against stores addition entry"
  - "section type m only full bar, off stock as option h – instead kis production stage pr h wo mention hone se btr hoga"
  - "bulk upload feature with template download option bhi chahie"
  - "jo valid h wo input le le ya fir template m prefil dropdowns hi ho"
- **Stores → Purchase / fasteners inward → Excel import** (`/factory/stores?tab=inward`)
  - **Download template:** Item, Type and PO are dropdowns, filled from the stores master and the orders.
  - **Check file:** a row-by-row Excel report (OK / new item / duplicate / error and why). Nothing is saved.
  - **Import:**
    - Saves every valid row; rows with a mistake are skipped and listed.
    - Receipts already in stores (same item + date + qty + invoice) are skipped.
    - "Add missing items to the master" creates the new items.
  - Blank Type / Date take the values chosen on the form. Rates are not imported on this factory screen.
  - Each row is written to edit_logs, and its remark says "Excel import <file> row n".
- **Add stock found within the premises** (`/receive?home=stock&stage=found`)
  - The Cut / Uncut choice is replaced by the **production stage**: Full bar (uncut), Cut (offcut / piece), Punching / drilling done, Notching done, Bending done, Welding done, Threading done, Marking done, Galvanising done, Painting done, Inspection done, Packing done, Finished product.
  - Full bar / Cut go to RM store stock as before.
  - Any later stage goes to stores as **semi-finished** (stage done + stages left) or **finished**, shown in Stores → Semi-finished / finished.
  - New optional "Mark" field.
  - Choosing an order stays a proposal (Puja approves).
- **Bulk upload (Excel)** on the same tab:
  - The template has Section and Stage dropdowns (section master, stage list).
  - Check file gives the report.
  - Upload saves the valid rows and lists the skipped ones.
- **No migration.** Uses the stores tables of 20261207130000 (applied).
- **Test:**
  - Download both templates; the dropdowns should show in Excel.
  - Upload a file with one bad row: the other rows are saved, and the message lists the bad row.
  - "Check file" downloads the report.
  - Add a found piece with stage "Welding done": it shows under Stores → Semi-finished / finished.
  - Tests: `tests/storesImport.test.ts`.

## 2026-12-05 – Fix: stock section back on /purchase, Purchase section on its own page

- **Why (Puja 05-12-2026):** "purchase section humare stock section m hi changes krdia h – error ko fix kro phle". The purchase section (e2a46bd) had taken over `/purchase`, so office users no longer saw the stock section there.
- `/purchase` again shows the stock section for everyone: indents, stock boxes, offcuts / assigned / unassigned / ready / semi-finished.
- **Purchase section is now `/purchase/section`.**
  - It has its own sidebar entry: "Purchase section (enquiries, POs, pending)".
  - The stock page links to it, and it links back.
  - Its forms return to it.
  - The Purchase role lands there after login.
- **Test:**
  - Open /purchase: the stock section shows.
  - Open /purchase/section: the 8 purchase views show, and a save there returns to the same view.

## 2026-12-05 – Management review: EBITDA, steel stock movement, order-wise profit from the Tally history

- **Why (Puja 05-12-2026):** "tally ka last 2 yrs ka data agya h usko backward mapping krk order wise profit assesment dikhao – ek lot production k waqt ek hi part ka lot bnta h to us period ka cost usi order k against lot hoga"; "overview management perspective review k lie – EBITDA, stock movement".
- **New page `/finance/review`** (Finance → Management review; money.view only). Default period = the last 2 financial years to today, with From / To.
  - **Tiles:** revenue, EBITDA (operating) and %, output MT, steel bought, steel stock now (MT + value at the average rate), and sales not mapped to an order.
  - **FY summary and month by month:** sales, scrap, then steel stock movement (opening + bought − scrap − closing = consumed, Tally T13 month end). The stock change is valued at the month's average steel purchase rate. Then material, galvanising / zinc, job work, consumables, contractor labour, EBITDA, EBITDA %, sales and cost Rs/kg.
  - **EBITDA is before fixed overheads.** Salaries, power, rent and admin are not in the loaded Tally reports, because the P&L is never loaded. The page says this.
  - A month without its Tally stock is flagged "material = purchases", never estimated.
- **Order-wise profit (backward mapping):**
  - **Sales:** Tally T01 is matched to an order through the Tally order link, else the order / SO reference, else the dispatch challan. Anything left over is listed as "not mapped".
  - **Direct cost:**
    - Steel purchases go to orders through our PO no. on the legacy / app indent lines, split by kg.
    - Galvanising / job-work charges go through the challan of the GI-out movement, else the order reference.
  - **Lot-wise period cost:** one lot = one part of one order. So a month's untied cost (steel, zinc, consumables, unmatched job work, contractor labour) goes to the orders whose lots went out that month, by kg.
    - A month with no lot out carries its cost forward.
    - Cost after the last output is shown as "not allocated".
  - **Columns:** sales, cost by head, profit, VA % (red below Costing Master MIN_VA_PCT) and direct %.
  - Legacy excluded / duplicate rows (lg_row_flags) are ignored.
- **No migration.** The page only reads data and writes nothing.
- **Test:** open /finance/review.
  - The FY rows should add up to the month rows.
  - Consumed MT = opening + bought − scrap − closing.
  - Search for an order and check its sales against Tally.
  - Tests: `tests/backwardProfit.test.ts`.

## 2026-12-05 – Takeover date + ready-stock list; mass balance and contractor bill check page

- **Why (Puja 05-12-2026):** "Takeover date is not known. Use 01-04-2025 (earliest Tally data) as the provisional start date … mark all results provisional … Add a field in Admin → Company profile for Takeover date and an upload for the takeover ready-stock list; when I fill them, re-run the mass balance and the contractor bill checks automatically."
- **Admin → Company profile → "Takeover date & ready stock":** takeover date (blank = not known → start 01-04-2025) and upload of the takeover ready-stock list (Excel / CSV with Mark, Section, Length, Pcs, kg, PO; a new upload replaces the list, the old one is kept inactive; file kept in S3). Saving the date or uploading the list **re-runs the monthly mass balance and the contractor bill checks** and stores the run (ready_stock_runs). "Provisional" banner while the date or the list is missing.
- **New page `/finance/ready-stock`:** month by month from the start: RM purchased (Tally T05, steel items, kg / MT), scrap sold, RM closing (Tally T13 month end), RM consumed, output (black kg to the galvaniser / dispatched black: legacy S6 report + app GI-out challans, a challan counted once), GI-out matched to the ready-stock list (FIFO by mark), ready stock and labour-due kg; then each contractor bill (acc_contractor_bills from the start month) claimed vs payable – the per-kg lines lose the ready-stock kg of the bill period at the bill's own Rs/kg. No entry in the app (Puja 05-12: accounts entries stay in Tally, the app only highlights gaps): a bill whose kg lines are not in the Tally data shows the red GAP "bill lines (kg) not in the Tally data – bill cannot be checked". Every figure says "Provisional – takeover date and ready-stock list pending" until both are filled. "Re-run & store" by hand too.
- A month without Tally stock / purchases loaded shows its status (NO_OPENING / NO_CLOSING) – never an estimate.
- **Migration `20261207140000_takeover_ready_stock` – apply on the server after a DB backup.** New tables only (takeover_settings, ready_stock_lots, contractor_bill_lines, ready_stock_runs).
- **Test:** Admin → Company profile → upload a list with Mark / kg → message shows lines + kg and "re-run"; set a takeover date → run again from that date, banner goes once both are in; /finance/ready-stock → a bill without kg lines shows the red GAP. Tests: `tests/takeover.test.ts` (+ `tests/readyStock.test.ts`).

## 2026-12-05 – Stores: items from all indents, semi-finished / finished products with stage done + work left, physical count, issue to employee

- **Why (Puja 05-12-2026):** "kuch items jo store m add krne k h wo to other than just available sections honge – jis bhi trh k indents aj tak bane h unk sabhi sections include krne h"; "alternate option reqd to input finished product"; "jo store m add hoga usme specify hona chahie ki kitna kaam baki h ya current production stage completed till"; earlier: physical stock entry (Satya confirms), issue against machine or employee code mapped back to client orders.
- **Screen `/factory/stores`:**
  - **Items & min stock → "Add items from all indents":** every section / item of every indent made so far – RM bar indents (sections, category RM_SECTION, kg), bought-out BOM lines (after the purchase migration), ERP indents (CIND…) – that is not yet in the master is added (by item key, no duplicates; logged). New categories RM_SECTION, BOUGHT_OUT, SEMI_FINISHED, FINISHED.
  - **New tab "Semi-finished / finished":** choose the order → mark (from its BOM) → Semi-finished or Finished product, pieces, kg, rack; for semi-finished the **stage completed till** (Cutting … Packing) and the **work still to be done** (tick the stages; none ticked = every stage after the one completed) + work left in words. One store item per order + mark (WIP … / FG …); the list shows pcs in store, stage completed and work left per order + mark.
  - **New tab "Physical count":** count entered per item (book vs physical, difference); Satya (Production) or Admin confirms → the book is adjusted by the difference (COUNT_ADJ move, logged) or sends it back for a recount.
  - **Issue:** new "Employee code" (people master) – an issue may be against a machine, a card or an employee; "Issues by employee code → client orders" lists the orders that employee worked on that day (production entries as operator), else "not mapped".
- **Migration `20261207130000_stores_wip_counts` – apply on the server after a DB backup.** New tables only (store_move_details, store_counts); store_items / store_moves unchanged, so the screens work before it – only the new tabs say "apply migration".
- **Test:** Stores → Items → Add items from all indents (count by source); Semi-finished / finished → order → mark → Welding done, tick Galvanising + Inspection → Receive → listed with "Welding done · left: Galvanising, Inspection"; Physical count → save → log in as Satya → Confirm → item balance = physical. Tests: `tests/storesWip.test.ts`, `tests/stores.test.ts`.

## 2026-12-05 – Purchase section (purchase side of the indents, not the sale orders)

- **Why (Puja 05-12-2026):** "purchase section jo organise krne bole the wo kyun ni hua h" / "purchase section ka ni h ye to open orders ka h – sale orders ka h". The Purchase page showed the open sale orders' indents and stock; the purchaser needs the buying side.
- **Screen `/purchase`** (office, Admin, Purchase role; Production keeps its stock tiles): left panel of functions, work on the right –
  - **Indent lines to buy** in 3 groups: standard sections (standard bar length, nested), differential lengths, non-RM / bought-out (BOM lines with category Bought-out – never in the RM bar indent; "Refresh bought-out lines from the BOMs" lists them, a line dropped from a newer BOM is marked "BOM changed"). Plates / flats show thickness as the section, width and length as dimensions. Tick lines → (1) one enquiry to all ticked vendors at once, (2) record the Tally PO no. + vendor + date + rate + delivery, (3) close / short-close.
  - **Enquiries & comparative:** quotes per vendor, comparative statement L1 / L2 …, value at the line qty, % against the target price (latest approved PO rate of the section, else the Costing Master rate of the day).
  - **Tally PO & annexure:** Tally makes the PO; the app makes the PO annexure per Tally PO + supplier (sizes, lengths, bars, kg, rate, value, delivery, the 4 supply conditions, approved makes; checked so no client / order name goes out), PDF, "Send to supplier". The Tally PO itself is never sent.
  - **Pending as on date** per Tally PO (overdue / due soon / on time), with **follow-up** notes (what the supplier said, promised date, next follow-up); follow-up due after the set days without news.
  - **Alternate sizes:** purchaser proposes (kg/m from the section master), Admin approves – the indent line then carries the new section and weight (old section kept in the log).
  - **Close / short-close:** within Puja's rules (balance within the tolerance %, indent / client order cancelled, replaced by an approved alternate) the line closes at once "Auto - within Puja rules"; anything else waits for Admin (approve / reject with remark).
  - **Indent ↔ client order:** kg indented / ordered / received and purchase value per client order (internal only).
  - **Settings** (Admin): auto-close tolerance % (2), enquiry reply days (3), follow-up days (2) – table `purchase_settings`, never constants.
- The old "Purchase & stock" overview is at `/purchase?v=stock`.
- Mails to vendors (enquiry, annexure) go only when vendor messages are switched on (env VENDOR_NOTIFY=on + vendor notification settings); otherwise they are logged as BLOCKED and the PDF is downloaded. Nothing is ordered to Sanjay Steel (refused). Every change is in edit_logs.
- **Migration `20261207090000_purchase_section` – apply on the server after a DB backup.** New tables only (purchase_settings, bo_indent_lines, purchase_line_state, purchase_annexures, purchase_enquiries / _lines / _vendors, purchase_quotes, purchase_line_followups); no column added to rm_indent_lines or any other table, so the rest of the app works before it is applied – only the Purchase section shows "apply migration" until then.
- **Test:** `/purchase` → Standard group → tick 2 lines → tick vendors → Send enquiry → Enquiries: enter 2 quotes → comparative L1 + target; tick the lines → Record Tally PO → Tally PO & annexure → Make annexure → PDF (no client name); Pending → follow-up; propose alternate → Admin approves → line section / kg changed. Tests: `tests/purchaseSection.test.ts`.

## 2026-12-05 – Rework: stages required as a multiple selection; short-supply rework script

- **Why (user 05-12-2026):** "under rework entry creation … stages reqd for rework be added as a multiple selection option of the multiple stages to define what is to be done instead"; "assam short supply 100 sets k against jo 75 x 6 ka flat h uska rework request create krk indent create krk auto approve krdo – assam ka jo previous order h wo identify krk usi k against marking krna h".
- **Stages:** New rework and the rework panel on the order page tick the stages needed – Cutting, Holing, Notching, Bending, Welding, Threading (outside), Marking, De-galvanising, Re-galvanising, Painting, Inspection, Packing, Dispatch – plus an optional detail line. At least one stage is required on a new rework. Stored in `rework_orders.operation` as "Stages: Cutting + Holing + Re-galvanising — detail" (no schema change); the fabrication stages set the production routing of the rework marks (cutting = cropping; only non-fabrication stages = marking pass). Older free-text operations keep working.
- **Script `scripts/short_supply_rework.ts`** (run on the server, dry run first): finds the earlier order by state (default Assam) whose current BOM has the section (default FLAT 75x6), lists every candidate with its marks; with one candidate (or `--po`) and `--apply --by <Admin>`: rework order RW-<PO>-n (Rs 0) with the marks × sets (default 100), the parent's section / length / kg/m / routing on them, stages from the routing + galvanising / inspection / packing / dispatch, indent job (draft) and the indent issued "auto-approved by <Admin>" (logged). Take a DB backup before --apply.
- **Test:** `tests/rework.test.ts` (stages text ↔ stages, routing).

## 2026-12-05 – Search box on every list, for every user

- **Why (user 05-12-2026):** "search option for all users on all possible lists".
- **What:** `src/components/hub/TableSearch.tsx`, mounted in the app shell next to TableSort, so it works on every page and for every role. Every table in the page with 5+ rows gets a "Search this list…" box above it; card lists marked `data-searchlist` (Orders in hand) get one too. Several words = all must appear (any column); "n of m" shows the rows left; Esc clears. It works together with the date From / To filter (a row shows only when both let it through). Rows added later (expand, tabs) follow the current search.
- Skipped: the server-paged tables (DataTable – they already have their own search over all pages), anything marked `data-no-autosearch`, and print / PDF.
- Note: the box searches the rows on the page. A list that shows only its first N rows (e.g. "latest 200") is searched within those.
- **Test:** open any list (enquiries, receipts, orders in hand, vendors …) → type part of a PO no. / party / section → only matching rows stay, "n of m" shown; with a date filter set, both apply.

## 2026-12-05 – Part drawing: one part no. = one page, the part's dimensioned view on ~70 % of the page

- **Why (Puja 05-12-2026):** "drawing wasla fix bhi ni hua ab tak each part no one drawing with 70 % of the page covering the dimensional view of the part". The page-cut of 05-12 (f96780b) only took one page out of the batch file; that page itself drew the bar at most 300 mm × 5–14 mm in the top-left corner (scale capped at 0.2, no holes drawn), the rest was text – the part view was ~3 % of the A3 sheet.
- **New layout** (`src/lib/drawingmap/partLayout.ts`, pure; drawn by `renderPart` in `src/lib/fabdrawing/partAssembly.ts`): A3 landscape, the **dimensional view = 400 × 221 mm = 71 % of the page** (header strip with Part No. / mark on top; part data table | operations / to confirm | title block in a 46 mm bottom band). The part is fitted to the view keeping its shape; a slender member is drawn to scale on its length and only its depth is enlarged (max 20×) – the sheet then says in red "NOT TO SCALE – depth enlarged n× … dimension figures are true (mm)", else "Scale n:1 / 1:n". Angle = leg A + leg B views, channel = web + flange, flat / round / pipe = one view, plus an enlarged cross-section with its sizes. Holes are drawn at their position / gauge and dimensioned end A → hole → hole → end B (edge distance, pitch, edge distance), with gauge dims and "n holes Ø d" per dia; bends dashed with angle and position; overall cut length below. Holes not captured = red "NOT CAPTURED – take from the approved drawing (TO CONFIRM)", never guessed.
- **Holes on the drawing** come from the mark's validated drawing data / captured drawing features (Generate missing part drawings, new revisions) and from the part code's geometry (part code drawing CB/PC/…, part code shown in front of the mark).
- **Stored files are re-drawn when opened:** generated part drawings now store their page model (`drawing_files.meta.pageModels` / `partModel`, JSON – no migration); `/api/drawings/open?id=…&page=…|&mark=…` re-draws that one page with the new layout and the mark's factory stamp. Files made before today are re-drawn from the mark's current (validated) drawing data while they are the mark's current drawing; older revisions open as stored. Uploaded files are never re-drawn or cropped.
- **One part per page everywhere:** the part drawing links (order Drawing Validation, mark load, Daily Plan "part drg", Production Entry "drawing"), the production card print and the outside job-work card print (no client name on that copy) attach only the mark's own page instead of the whole batch file.
- **Multi-part sheets:** an uploaded production file that holds several marks with no page per mark is no longer preferred over a single-part drawing of the mark (generated or per-mark file); it is used only when nothing else exists, and is never cropped. The client's approved drawing stays the "Approved drawing" link on the part drawing. Note: a mark whose current drawing switches this way needs validation again on the new drawing (rare: only marks with both such an upload and a generated drawing).
- **Test:** order → Drawing Validation → open a part drawing: one A3 page, the part across the page with its hole chain; a 6 m angle shows "NOT TO SCALE – depth enlarged"; print a production card – only the card's marks' pages are attached. Tests: `tests/partLayout.test.ts` (view 65–80 % of the page on A3 / A4, fit, hole chain, one-page render).

## 2026-12-05 – Enquiry: annexure / BOQ upload fills the items; enquiry logged by hand

- **Why (user 05-12-2026):** "enquiry jo log hui h unke against items auto populate ni hua, attachment annexure ka provision ni arha h". Items were only taken from the AI read of the mail; an annexure in Excel cannot be read by the AI, so such enquiries stayed without items, and there was no way to attach the annexure in the app ("New enquiry" only opened the tracker).
- **Attach annexure** on every enquiry row of `/costing/enquiries` (red when the enquiry has no items yet): Excel / CSV read directly (header row with Description + Qty / Unit found below title rows; section headings and totals skipped; no header = nothing guessed), PDF / photo / scan read by one AI call per file (purpose `enquiry_annexure`, cached, AI budget guard). Only new lines (same description + qty already on the docket are skipped) go onto the docket through the same Add Item path (finish from the wording, grey draft prices, BOM check). Enquiry without a docket: the items are kept on it; an Admin's upload makes the docket at once, others wait for the Admin's Approve (docket no. = Quotation No.). The file is stored in S3 on the enquiry and goes with the offer as "Enquiry annexure".
- **Log enquiry (with annexure)** at the top of `/costing/enquiries` ("New enquiry" on `/enquiry` opens it): party, contact, subject, enquiry no., received / due dates, utility, delivery state / location, terms, notes, annexure file(s) and / or items pasted from Excel. Saved as a normal enquiry (thread `manual:…`), so tracker, reminders, costing and offer work the same; Admin = docket at once.
- Offer enclosures: no Gmail link for enquiries logged by hand or leads (was a broken link).
- **Migration (data only):** `20261207120000_enquiry_annexure_ai` adds `enquiry_annexure` to the AI guard allow-list.
- **Test:** an enquiry with 0 items → Attach annexure (an Excel BOQ) → items appear on its docket; attach again → "already there"; Log enquiry with a PDF annexure as Admin → docket made with the items. Tests: `tests/enquiryAnnexure.test.ts`.

## 2026-12-05 – Orders in hand: coloured PDF and Excel

- **Why (user 05-12-2026):** "order in hands shall have an option to print the template summary in pdf in coloured version as is available on the main ui view or in excel".
- **PDF (colour) / Print:** prints only the Orders in hand card, A4 landscape, with the same colours as the screen (progress bars, date chips) – choose "Save as PDF" in the print dialog. The heading shows the date / time, the sort and the number of orders; the sort bar and the close forms do not print.
- **Excel:** `/api/production/orders-in-hand/export` (button next to it), in the order shown on the screen. Sheet "Orders in hand": PO, client, PO date, MC received (+ source), indent (issued / draft), production start, due, BOM / fabricated / dispatched / unexecuted kg, bought-outs ready, stage % in flow order (– = not applicable). Sheet "Stage details": the detail text of every stage. Excel cells are not coloured (the free Excel writer has no cell styles); the PDF is the coloured copy. No money in either.
- **Shared rules:** `src/lib/orders/inHand.ts` (sort + sheet layout, tests in `tests/inHand.test.ts`).
- **Test:** /receive?home=summary → sort by MC received → Excel: same order; PDF (colour): landscape, bars coloured.

## 2026-12-05 – Production entry: in-house or contractor labour

- **Why (user 05-12-2026):** "against each production entry two options to be given: production done by in-house labour or the contractor labour".
- **What:** every production entry screen has a required choice "Production done by: In-house labour / Contractor labour". With contractor labour, the contractor is picked from the active party master rows of type Fabrication contractor (chosen by itself when there is only one). Screens: Production Entry (card / QR, split, Other – remembered on the phone), Daily production entry, Add production entry (order), Auto entry, job-line Book.
- **Stored:** `labour_by` (INHOUSE / CONTRACTOR) + `contractor_party_id` on `production_entry`, `daily_production_entries`, `production_logs` and the `production_entries` rows booked from them. Older and system rows (stock allocation, reassign) stay empty = "Not stated". Logged in edit_logs with the entry.
- **Finance:** in-house entries carry no contractor labour – order profit fabrication labour shows them at Rs 0 ("in-house labour – no contractor labour"; overhead still applies), and per piece / hole / cut / weld contractor lines skip them. "Not stated" entries are charged as before.
- **Lists:** the daily entry list and its Excel show "Production done by".
- **Migration (apply BEFORE deploying this code, after a DB backup):** `prisma/migrations/20261207110000_production_labour_by/migration.sql` (additive, IF NOT EXISTS). Without it the production entry screens fail, because the new columns are read and written on every entry.
- **Test:** /factory/production entry → save without choosing = "Choose who did the work…"; choose In-house, save, check the daily list shows "In-house labour"; order → Profit: that entry is Rs 0 under fabrication labour.

## 2026-12-05 – Orders in hand: key dates + date sort; sideways scroll when zoomed

- **Why (user 05-12-2026):** "orders in hand should be visible with date sorting option with marking of mc recvd date, indent recvd date, production start date"; "screen zoom krne pr right scroll ka provision ni h".
- **What:** Home → Summary → Orders in hand shows on every order: PO dt, MC recd (earliest of the client mail check, the MC document or the past register; the source shows on hover), Indent (issued date, else the drafted date marked "draft"), Prod start (first production entry) and Due. A missing date shows "–" in amber.
- **Sort bar:** Due date (default), PO date, MC received, Indent, Production start. Click again to reverse; orders without that date go last. Dates come from `orderStageProgress` (`src/modules/production/server/dailyPlan.ts`).
- **Zoom:** the app shell no longer clips sideways overflow (`src/app/cb-ui.css`), so a zoomed screen gets a horizontal scrollbar. The Orders in hand list also scrolls sideways inside its card.
- **Test:** /receive?home=summary → click each sort chip and check the order; zoom the browser to 200 % and scroll right.

## 2026-12-05 – Backward mapping of the S6 AD report (weighed challans → marks, orders, sections)

- **Why (Puja 05-12-2026):** "backward mapping has to be done, only then we shall be able to identify the difference". Bill check 9 (old ready stock) needs every GI-out / dispatch kg section by section, and Tally's job-work lines carry no section.
- **What:** `scripts/legacy_history.ts` step 11b, with rules in `src/lib/legacy/s6Map.ts`, builds `lg_s6_movement`: one row per S6 OUT / IN-OUT row (AD report, 2024-25 to 30-08-2025).
  - **Type:** GI-out (party = galvaniser), job out, dispatch black / GI (to the client), scrap sale, zinc issue, purchase, GI in, job in. The party type comes from the party master; an unknown party is listed so its type can be set.
  - **Tied back to S1:** the S1 movement lines of the same challan (normalised challan no., else same date + serial) give marks, orders and sections (item master). The weighed kg S1 does not explain is split by the sections named in the description, e.g. "MS FLAT 45X5 & 50X10" → FLAT 45x5, FLAT 50x10; evenly when several, flagged MIXED.
  - **Status per row:** MAPPED_S1 / PARTLY_S1 / SECTION_FROM_TEXT / MIXED_TEXT / UNMAPPED.
  - **Consumption tab:** the sheet's RM weight and scrap per challan, from 01-04-2025, are joined by challan no. as a cross-check.
- **DB:** new table `lg_s6_movement`, migration `20261207100000_lg_s6_movement` (additive). Only the script uses it; no screen reads it yet. Legacy rows are never changed.
- How to run on the server:
  1. Take a DB backup and apply the migration.
  2. Load S6 with the legacy loader if not loaded.
  3. Dry run: `node --env-file=.env --conditions=react-server --import tsx scripts/legacy_history.ts`. Step 11b of the report shows the counts per status and the exceptions, e.g. parties without a type.
  4. Re-run with `--apply`.

## 2026-12-05 – Contractor bill check 9 (old ready stock): rules module

- **Rules (Puja 05-12-2026), no screen yet:** `src/lib/finance/readyStock.ts`, tests in `tests/readyStock.test.ts`.
  - **Monthly mass balance per section:** RM consumed = opening RM + purchases − closing RM − scrap sold, cumulative from the start date, so work in progress carries to the next month. Output (GI-out / dispatch kg) above it = "From ready stock".
  - **Ready-stock list:** FIFO matching by mark / section = "Supplied from ready stock – no labour due".
  - **Claimed vs payable per contractor bill:** per-kg lines lose the period's ready kg at the bill's own average Rs/kg; per-piece lines are not touched.
  - Every result is "Provisional – takeover date and ready-stock list pending" until both are filled in. Provisional start: 01-04-2025.
- **Next:** backward mapping of every GI-out / dispatch to order → mark → BOM section, which the per-section balance needs; then the Takeover date field and ready-stock upload under Admin → Company profile, and the report.
- No DB change.

## 2026-12-05 – Contractor master, rate chart and last bills loader

- **Loader (Puja's mail to Minmoy 05-12-2026):** `scripts/contractor_load.ts <file.json>` with the JSON attached to that mail (`ceebuild_contractor_master_and_rates.json`). The file holds PAN / GSTIN / phones, so it is NOT in the repo: copy it to the server for the run. Planning logic and rules in `src/lib/vendor/contractorFile.ts`. Dry run by default: writes nothing and makes the reconciliation report `reports/contractor-load-<date>.xlsx` (Summary, Parties, Workers, Rates, Bills, Issues).
- **What it loads:**
  - **Contractors → vendor master (`party_master`):** matched by GSTIN, else by name / alias. The existing vendor code is kept, else a new V-nnnn. Maa Bhagabati = FAB_CONTRACTOR; Shree Krishna = LOADING_CONTRACTOR, kept out of the fabrication labour cost. All name spellings are stored as aliases. Bank name, branch and IFSC, the billing rules (incl. BR-02 kanta difference at Rs 1.60/kg), GST and compliance status go in the vendor remarks.
  - **Workers → `contractor_workers`:** 17 (role and phone in the remarks).
  - **Rates → `vendor_rate_contracts`:**
    - Only LOAD rows: 17 of 19. RT-008 and RT-015 (40 NB tube drilling Rs 16 / Rs 100) wait for confirmation (OI-01).
    - RT-005, -006, -011, -013 and -016 carry "TO CONFIRM" in the remarks.
    - Only RT-001 (plain fabrication, Rs 1.60/kg) is the general per-kg labour rate used by the finance labour cost. Item rates load as KG_ITEM / PCS_ITEM and are never added together or picked by mark name until Satya confirms the mark-to-rate split (OI-03 / OI-12). Loading / unloading rates are per MT.
    - The chart has no dates (OI-09), so rates run from the earliest bill period in the file (01-09-2026). Pass `--effective-from YYYY-MM-DD` to use another date.
    - A changed rate on re-run closes the old line the day before and opens a new one.
  - **Bills → `acc_contractor_bills`:** 4 bills, as reference history only, not new payables. Status "approved" (already passed); the bill lines are in the remarks.
  - **Never loaded:** bank account numbers (vendor master maker-checker step only).
- Every insert / change is written to `edit_logs`; re-running keeps what is already there. No DB schema change.
- How to run on the server (after a DB backup for the apply):
  - Dry run: `node --env-file=.env --conditions=react-server --import tsx scripts/contractor_load.ts /path/to/ceebuild_contractor_master_and_rates.json`
  - Check the report, then re-run with `--apply`.

## 2026-12-05 – Order BOM -> indent continues by itself when MC and the approved drawing arrive

- **Why (KESCo fencing):** the order was put on hold at PO confirm (drawing approval / MC pending). The later mails only updated the order's checklist, so the BOM → indent job never ran again.
- **Now:**
  - When the n8n order-mail check saves MC = done and drawing = approved (or the drawing status is APPROVED), a hold for the drawing / BOM / MC / pending mails is released by itself and the job continues: BOM → confirm → draft RM indent. The rule is `autoReleaseHold`, run by `continueOrderJob` in `src/modules/poIntake/server/job.ts`.
  - A drawing pulled from mail also re-runs the job for an order that is not on hold and has no indent yet.
  - The release and the job result are logged in `edit_logs` as "System (auto: MC + drawing received)".
  - A hold for any other reason (e.g. payment) stays until released by hand. The job's own gates still apply: BOM flags, drawing mapping, Satya's validation before the indent is issued.
- No DB change.
- How to test: run "Check mails now" on the KESCo fencing order. The hold is released and the PO tab's job note shows the draft indent, or which gate still stops it (e.g. "No BOM yet" when only a drawing PDF came and no BOM workbook).

## 2026-12-05 – PO date on every order; Admin close / short-close applies at once

- **PO date everywhere (Puja 05-12-2026):** every client label now reads "Client (PO dt dd-mm-yyyy)", not only Laser orders: `clientLabel` and `CLIENT_LABEL_SQL`. Laser keeps its bracket "(State – project ref · PO dt …)".
- **Close / short-close / reopen (Orders in hand, `/receive?home=summary`):**
  - When an Admin (Puja) does it, the change applies at once. The button reads "Apply now" / "Reopen now" and the reason is optional. It is still recorded as an approved request (`approval_requests` + `edit_logs`).
  - The order's status (`cancel_status`) takes it off every section's open lists.
  - Others still send it for Admin approval, with a reason of 5+ characters. Before this fix, a short reason made the request fail.
- No DB change.
- How to test:
  - As Admin, short-close a test order on Orders in hand. It leaves the open list at once and shows under Closed, and the approvals page shows it as approved.
  - As Production, the same action shows "Sent to management for approval".
  - Any non-Laser order list shows "(PO dt …)" after the client.

## 2026-12-05 – Unexecuted orders: tonnage per production stage includes marks not yet on cards

- **Orders in hand → "Unexecuted as on" chart (`/receive`):** the Cutting / Holing / Bending / Welding / Marking rows were empty for orders without released production cards, because only carded marks were counted. Every fabricated BOM mark not yet on a card now counts with its planned route (`plannedRoute` in `src/lib/planning/prodStages.ts`). The route uses the same order as card generation: edited route, else the approved drawing's steps, else the planning register's PROCESS ROUTE, else cutting only. Nothing is counted as done for these marks until production is entered, so each stage shows the total MT still to cut / hole / bend.
- No DB change.
- How to test: open Orders in hand on an order with a BOM but no production card. The Cutting row shows the order's full unexecuted MT, and Holing / Bending show the MT of the marks whose drawing or register route has those steps. Click a bar for the order-wise break-up.

## 2026-12-05 – Supplied-data backfill: production date rule and old-stock fallback

- **Production date (Puja 05-12-2026):** `scripts/backfill_supplied.ts` books a legacy production entry only on the job's recorded actual return date (`productionDateOf` in `src/lib/legacy/supplyBackfill.ts`). It no longer uses the planning date, the dispatch date or today.
- **No date given = very old stock (Puja's fallback):** the mark is treated as supplied from very old stock. No production entry is booked for it, and no contractor labour cost is charged to it against any contractor bill. The report has a new sheet "Old stock – no labour cost" and a count in the summary. The status reads "Very old stock – no production date; no contractor labour cost (Puja 05-12-2026)".
- No DB change.
- How to test: run `npx tsx scripts/backfill_supplied.ts` (a dry run) on the server. Check that the "Production to backfill" dates match the register's job actual return dates, and that undated marks appear only on the "Old stock – no labour cost" sheet.

## 2026-12-05 – Purchase role

- **New role "Purchase"** (the purchaser, Puja 05-12-2026): Admin → Users → role "Purchase". Lands on Purchase & stock (`/purchase`); the left rail shows only Purchase. Can view indents, stock, vendors, orders (without money) and edit purchasing ("Ordered to" on indent lines, PO proposals, delivery follow-up; new capabilities `purchase.view` / `purchase.edit` for the coming Purchase section). No client money, client PO copies, dockets, costing, billing, audit log or approvals; Home cockpit, factory entry and plan pages redirect to `/purchase`. No DB change (users.role is free text).
- How to test: Admin → Users → set a test user to Purchase → sign in as that user → lands on Purchase & stock, rail shows only Purchase; opening /home or /money returns to /purchase.

## 2026-12-05 – Laser client label with PO date everywhere; client name links to the PO copy

- **Client label:** Laser orders read "LASER POWER & INFRA LIMITED (State – project ref · PO dt dd-mm-yyyy)" on every screen, register, print, drawing title block and export that names the client (`clientLabel` / `orderClientLabel` in `src/lib/orders/clientRef.ts`, `CLIENT_LABEL_SQL` in `src/modules/orders/server/query.ts` for SQL lists / registers). Other clients unchanged. Not changed: Drive folder names, AI prompts, audit JSON, stored values, name matching, supplier-facing documents (no party names there).
- **PO copy link:** new `/api/orders/<id>/po-copy` opens the latest client PO copy of the order (signed-in, `po.view` only; 404 note when none). The client label on the order page header and in the Orders list is that link. Order header shows an amber "PO copy not attached" tag when there is none; Production gets no link (stripped server-side in `moneySafeOrder`).
- How to test: Orders list → click a Laser client label → the PO PDF opens; the label shows State, project ref and PO date. Open the same order's registers (galvanising, dispatch), cockpit, daily plan / job card → same label. Typed-in order without a PO copy → amber tag. Log in as Production → label without link.

## 2026-12-05 – Enquiries from both mailboxes, BOM as per IS, offers with all linked documents, entry rights, order tiles, mail copies

- **Enquiries from two mailboxes** (migration `20261206090000_enquiry_mailboxes`): the Ceebuild mailbox (as today, n8n `GET /api/n8n/enquiry-mails`) and Puja's mailbox (n8n reads it with its own Gmail credential: `POST /api/n8n/enquiry-threads-check` {mailbox:"puja", threads:[{threadId, messageId, subject, date}]} → toRead + prompt / schema, then `/api/n8n/enquiry-intake` with mailbox:"puja", messageId). One enquiry per unique thread: the same thread again returns the existing row; the same enquiry seen in the other mailbox (same Message-ID, else same subject within 3 days) is kept only as a DUPLICATE row linked to the first – never a second docket. Items come from the AI read of the mail as before; nothing waits for a BOM.
- **BOM as per IS** (no SPECIFICATION / GTP / DRAWING / BOM document with the enquiry): auto-costing makes the standard BOM (plain sections with IS weights, or the same product made before) and marks the line "BOM as per IS" with the standards (IS 2062 E250, IS 808, IS 1730, IS 1239, IS 1363 / 1367, IS 4759 / 2629 for galvanised); the draft offer page and the offer mail state it.
- **Offers carry all linked documents:** docket uploads, item BOM files, drawing / GTP captures go as mail attachments (up to the mail size; the rest listed), enquiry mail and Drive links listed as enclosures; the list is kept on the offer log (offer_sends check report).
- **No production entry at office level:** new right `productionEntry.edit` (Production + Admin only) on every entry path (daily entry, card entry, other / not planned, stage from stock, order entry, auto entry); office User / Viewer see the screens read-only.
- **Orders page:** tiles only for live pending orders (not closed / cancelled, not fully dispatched / billed); completed orders are in the table below.
- Mail copies batch (pushed e4106c3): runbook steps added below.
- **No duplicate data entry** (audit of every create path): business numbers compared without case / spaces / punctuation (`src/lib/dedupe.ts`). Refused when already entered: galvanising challan (same no. + direction on the order or galvaniser), inspection no., DI no., dispatch by invoice no. / e-way bill no., stage inspection (same date, stage, mark, pieces), receipt by UTR / reference (or same amount + date without reference), PBG / LC ref no., zinc receipt invoice, a second zinc issue on the same lot, RM purchase entry with the same invoice + section, scrap sale challan, PO no. written differently, the same copy file uploaded again, and a second weekly client mail in the same week. Production entries (daily, card, other, order, auto): the same entry by the same person within 3 minutes is a double tap / re-submit and is not saved twice (a genuine second lot can follow).

## 2026-12-05 – Invoice / dispatch / galvanising / annealing copies with OCR, order trace, supplied backfill

- **Copies + OCR** (migration `20261205220000_dispatch_docs`): Dispatch, Invoice and Galvanising registers get "Attach copy" in the entry form (invoice copy, e-way bill, LR, weighment slip, packing list, loading photo, POD; galvanising: our challan / galvaniser's return challan). OCR (Gemini via n8n, one call per file – cached by SHA-256, never read twice) proposes the fields (invoice no., date, e-way bill, LR, vehicle, pieces, kg, amounts; challan no., IN / OUT, black / galv kg, marks) and the **section-wise lines**; the user checks before saving. Saved rows show their copies with "+ attach" (Copies column). Outside job-work challans (annealing / threading, out and party's return) get the same on Production → Outside job work → Challans. Invoice / dispatch copies open only for billing roles.
- **"ANIL" = annealing:** legacy movements ANIL OUT / IN, the register reader and Tally job-work matching treat ANIL as annealing.
- **Order trace** (`/execution/order-trace`, Orders menu; "BOM → dispatch" link on dispatch / invoice rows): per order, section-wise BOM → indent → received (incoming invoices) → produced (cut) → dispatched kg with the first gap, and every dispatched section traced back FIFO to the supplier invoices it came from (actual invoice rate; RM cost shown to money roles only). Default window: last 2 years.
- **Backward record of everything supplied** (`scripts/backfill_supplied.ts`, table `supplied_trace`): dry run → `reports/supplied-backfill-<date>.xlsx` (orders supplied, marks with BOM / indent / app indent / purchase in / gaps, production to backfill, #N/A not backfilled, ERP PO / GRN + Tally vouchers, legacy dispatches without an app order). `--apply --by <admin>` after Puja approves: backfills app production entries where the register shows more done (locked, never re-mapped) and writes one supplied_trace row per register mark.
- Test: `npm test` (dispatchTrace: FIFO to supplier invoices, execution-map gaps; supplyBackfill: register vs app per operation, purchase by indent + section).

## 2026-12-05 – Old stock cut 01-12 loader (R102), mapping fix R93–R96, Tally link table

- **R102 – old stock already cut (Puja mail 04-12):** `scripts/load_oldstock_cut_0112.ts` with `scripts/data/oldstock_cut_0112.json` (the mail's 25 DONE + 6 PENDING lines). Dry run (default) writes nothing and makes `scratch/oldstock_cut_0112_dryrun.xlsx` (Summary, Bookings with the BOM marks each would go to, Stock bars to take / offcuts / scrap kg, Pending not cut). `--apply --by <admin>` books each line through the app's own Production Entry save (OLD_STOCK, 01-12-2026, shift A, operator Satya, remark "… locked, never re-mapped"), takes the bars off the store line, adds "→ store" remnants as offcuts and logs scrap kg; a second run adds nothing. Lines that cannot be booked as written (LCC cleats "150–350, ≈120 pcs") are reported, never guessed; two-order lines are split by open BOM balance and marked "confirm".
- **R93–R96 mapping fix:** schema map `docs/mapping-fix-schema.md`; `scripts/mapping_fix.ts` dry run → `reports/mapping-fix-<date>.xlsx` (auto-mapped, multiple matches, no match to Puja, locked 02-12, daily entries, shortages found, instruction mails, additional-supply lots, BOM revisions to apply, cost lines, balance check); `--apply --by <admin>` only after Puja approves. Short supplies in `scripts/data/shortages.json` (Assam OZ26826 / CB/165/2026: M1 225 + M2 90 flat 75x6 × 1450; entry #10 → the lot, mark as Satya confirms).
  - Additional-supply lot on the original order (new tables, migration `20261205200000_mapping_fix_additional_supply`): pieces booked as `<mark>/<lot no>` (never against the order's own BOM balance), loss lines at Costing Master rates shown on the order cost, lots with "done of short" on Production → Entries to be mapped.
  - Puja's approval list: new request types "Production entry: which order / mark?" (Approve maps it; no proposal = write bom:<id> / lot:<id> / card:<id> in the remark) and "Indent check failed"; entries waiting on Puja leave the factory unmapped list.
  - **R96:** issuing a primary indent runs the check (drawing marks ↔ BOM ↔ indent pieces, qty per set × sets, section, length +0 / +20 mm, approved stock netted); a miss blocks the issue and goes to Puja; her Approve issues it with the override logged. No drawing captured = that part skipped and noted.
- **Tally link table** (migration `20261205210000_tally_links`): the reconciliation's matches (purchase ↔ indent / PO line, job work ↔ galv / outside challan, sales ↔ invoice) are saved with voucher no. and date – after every Tally import and with "Save matched vouchers" on Finance → Reconciliation; Admin confirms or rejects (a rejected match is never re-linked). Order cost lines show "Tally <voucher> (auto / confirmed)" in the note. Read-only towards Tally; the app cost never comes from Tally.
- Test: `npm test` (oldStockCutLoad, mappingFix incl. the Assam 28 of 315 case and the R96 one-mark-removed block, finance links). On the server after the migrations: run both scripts in dry-run mode and send the reports to Puja.

## 2026-12-05 – Batch: approval queue, order cost, Tally sales, action plans, client reports

- Indent / part-drawing approval queue (Material in → Indent lines to approve): every pending line of the draft indents in one list, sections with free stock first, then due date; tick + Accept, Correction in a pop-up. R97 → Built.
- Daily plan: rows already added to a plan (New plan lines / today's draft plans) are no longer offered again.
- Zinc stock on the Galvanising screen: zinc receipts (new table `zinc_receipts`) minus issues to galvanisers.
- Production entry log shows the open indent line each entry maps to, or "no open indent line".
- Order cost: RM at the receipt's actual invoice rate first; new Job work line (outside challans OUT × vendor rate contract) and Zinc line split out of galvanising (same total).
- Finance → Reconciliation: Tally T01 sales vs app invoices ("Tally mismatch – sales": amount, qty, not in Tally, not in app). Read only.
- Action plans (/action-plans): per order action, owner, target, status, link; standard actions created automatically; overdue ones go to the cockpit.
- Client execution reports (/client-reports, /client-report/<token>, n8n /api/n8n/client-report-weekly): weekly per order, no rates / values; first mail per order held for Puja's approval; mails only when CLIENT_REPORT_SEND=on; switch off per order.
- Migrations to apply (runbook docs/MIGRATIONS_2026-12-05.md): 20261205170000_zinc_receipts, 20261205180000_order_actions, 20261205190000_client_reports.
- Test: open each screen above; until the migrations run they show "not set up on the server yet".

## 2026-12-05 – Printable job card per machine

- /machine-card?m=<machine>: every open card operation on the machine (card / plan, section × bar, order, mark / part code, cut length, planned / made / balance, blank boxes for pcs done and sample length, QR to Production Entry per line, operator / supervisor sign). Linked from each stage screen (per card and per machine).

## 2026-12-05 – Summary: work waiting per stage

- Summary opens with one tile per production stage: pieces ready now (released card lines + cut stock waiting outside cards); a stage with nothing is red "No work – plan work for this stage"; tap opens that stage.

## 2026-12-05 – Cards on every stage with their machine; cut stock moves on to the next stage

- Every production stage screen lists its cards (card no., plan, status draft / validated / released, section × bar, orders · marks, planned / made, machine, print / QR). A card operation without a machine shows red and can be given one (also on released cards where none was set). Card generation picks the least-loaded machine of the stage in the plan (warning when the master has none).
- Cut pieces assigned to an order but not on a card (old stock / catch-up / manual cutting) move on their own to the next stage they need (card route, else the next stage with a working machine) and show there as "Cut pieces in stock waiting for this stage" with pcs + sample length entry; each entry is booked to the order + mark (BOM line) and appears in the log; never more than waiting.

## 2026-12-05 – Stage chart: base per stage from the parts' routing, two colours, tonnage axis

- Each production stage's base = unexecuted kg of the parts whose routing needs it (parts on production cards); parts without a routing are shown apart as "Routing not defined: z MT". Label "done / base MT (x %) · y % of balance". Bars in two colours (green done, amber not done) against a tonnage axis; stock-covered kg in the label. Indent counts issued indents plus lines whose order is placed (PO no. / marked ordered).
- Causes: BOM validated 253.2 / 237.6 was "done / pending" (sum 490.8 = base), not done > base. Indent / Material inward were low because only ISSUED indents counted, dispatched kg is taken off, inward reads only app receipts since go-live (Aanchal R-PO-138 / legacy supplies not linked to orders as receipts) and old stock counts only when reserved against the order's indent.

## 2026-12-05 – Rule book: R93–R107

- Rule book: R93–R96 (mapping fix: short supply from a wrong indent, stock reuse as a mapping source, matching order for unmapped entries, indent check before issue) and R97–R107 (production gaps: approval queue, drawings for cards, stage lot entries, Not OK hold + rework, remnants to offcut / scrap, as-on-date card, TC → heat → part, sample checks into the internal TC, machine plan / hours, machine stopped + check-in, galvanising weights by OCR). R86 / R87 now Partly (weekly test lots built).

## 2026-12-05 – Daily plan: what the bars actually give (nesting, scrap %, split rows)

- Plan now: each order's open piece lengths are nested into the bars offered (its indented lengths, else free bars; kerf and minimum offcut from Planning Settings), bars shared across orders by due date. Columns "Bars to plan from (what they give)" e.g. "6000 × 1 → 16 pcs of 355, scrap 2.1%", Scrap % (green ≤ 3, amber ≤ 8, red > 8, sortable), Pcs from these bars, Remnant to offcut (mm). A row the bars cover only partly is split: covered part in Plan now, balance in Ordered – awaiting (indent / PO) or Missing; rows with no usable bar never show in Plan now. Awaiting / Missing tabs show "No bar: N sections = x awaiting + y missing" (matches the old Stock missing count). New plan line shows the scrap of the picked bar.
- Data notes: Flat 65x6 showed all 27 free bars against 1 pc (bars were not nested or shared); Flat 50x6 0 kg = no kg/m in the section master and no BOM unit weight (add FLAT 50X6 = 2.355 kg/m); ISMC 75x40 39.7 MT sat in Plan now on one bar (no split).

## 2026-12-05 – Stage chart: unexecuted balance only

- Summary stage chart: base = fabricated BOM − dispatched of the open orders (header "Unexecuted as on <date>: X MT (ordered Y · dispatched Z)"); each row = undispatched kg that reached at least that stage (green done, blue from stock on Indent / Material inward, grey pending), label "done / pending MT (done %)"; rows BOM validated … DI, Ready to dispatch (packing list prepared), no Dispatch row; Testing keeps "Limits pending approval"; click = order-wise unexecuted / done / pending / due.

## 2026-12-05 – Entry logs: galvanising, job work, inspection

- Same columns, filters, count and sorting as the production log on /factory/galvanising (OUT / IN challan lines, section / length / kg from the BOM mark), /production/outside (job-work challan lines with card, check and rejects) and Inspection → Entries log (call lines with inspected / accepted / rework).

## 2026-12-05 – Entry logs (production, receipts): full columns, filters, sort, Map now, trial-entry delete; migration runbook

- Production stages "Entries done and what the app mapped them to" and Purchase entry → Received (history): one row per entry – When, By, Order, Section, Length, Mark / part code, Stage, Pcs, Kg, Card no., Auto-mapped to, Sample / remark, Status; never blank (red "Not mapped"); filters in one row (dates, order, section, mark / part, stage, entered by, status, search) with "x of y entries · pcs · kg"; headers re-sort, newest first. To-be-mapped rows: [Map now] (order → part / mark, logged). Admin: Delete trial entry (typed pcs, stage quantities reversed, kept in the audit log; card cutting entries refused).
- docs/MIGRATIONS_2026-12-05.md: backup, apply the 7 pending migrations, check, roll back.

## 2026-12-05 – Summary fixed (same source as order pages, "reached at least"), order close / reopen with approval, audit by login, reports-to chain, mill-TC switch, zinc tolerance per galvaniser

- Summary stage chart: every row against the total fabricated BOM kg of the open orders (bought-outs apart, "Bought-outs: x of y ready" per order); produced / galvanised / dispatched kg from the PO progress (the order page's source, incl. legacy dispatch / DI / invoice – opening balance before go-live); "reached at least this stage" (a stage = MAX of itself and every later stage; stages a part does not need count as done); stock-covered kg as a blue segment on Indent / Material inward; "0 / x MT" with an empty bar, "–" only when no order needs the stage; Testing "Limits pending approval" until approved; click a bar = order-wise break-up by due date; mismatch with the order page logged; red note for unmapped entries (map now). The three charts side by side in one row. Material inward without an indent = received vs BOM MT.
  Why it was wrong: Cutting–Marking came only from released production cards (legacy orders had none, so "–"), and Dispatch read only the dispatch register pieces, not the order page's dispatched kg (legacy dispatch / invoices) – so AJ26Y-00002's 98 % was missing.
- Summary: factory manager requests Close / Short-close per order and Reopen (rework) of closed orders – ORDER_CLOSE approval request to management (bulk approval on the approvals page).
- Who entered what: matched on the exact login user ID; shown as name · login · mail · mobile. My pending tasks: own + people under me (reports-to chain); "Reports to" column on Who does what (no loops, logged).
- Per order "QAP accepts mill TC: Yes / No" on Inspection → QAP (Admin; default Yes); No = a mill TC never satisfies a lot.
- Zinc tolerance ± % per galvaniser slab (default 2 %, through the slab approval).
- Migration 20261205150000_mill_tc_switch_zinc_tol (additive).

## 2026-12-05 – Summary: section-wise pie and stage-wise tonnage chart

- Summary: second pie = each section's share of the BOM weight in hand; stage chart = horizontal bars per stage (BOM → … → Dispatch), tonnage on x, green done / amber pending.

## 2026-12-05 – Summary: order flow progress + share of orders pie

- Factory entry → Summary: each order's progress in flow order BOM → Indent → Material inward → Cutting / Holing / Bending / Welding / Marking → Galvanising → Testing → Inspection → DI → Dispatch (% of the order's BOM); pie of each order's share of the total orders in hand (BOM weight) as on date.

## 2026-12-05 – Who entered what: own entries only

- Factory entry → Summary → Who entered what: each user sees only their own entries; Admin sees everyone (person filter).

## 2026-12-05 – Chemical / mechanical tests on weekly production lots; test parameter master; internal TC feed

- Inspection → Chemical tests / Mechanical tests: weekly lots per order + section (+ heats) from the cutting entries by ISO week (Monday 00:00), lot no. CL- / ML-<yyyy>-W<ww>-<order>-<section>, marks with pcs + kg; past weeks back to the first entry (backward traceability) and the running week as "Current lot – as on <date>", open at once. Tabs Open lots | Mark-wise pending | Test results | Failed / NCR; filters order, section, week, status; oldest week first.
- Samples: default chemical 1 per heat per section (a heat already passed is not repeated), mechanical 1 per heat per section per lot. Entry boxes never prefilled; grey remark under each with the specified limit + permitted tolerance + IS no. / clause. Per parameter "Pass (within limit)", "Pass (within tolerance)" or "Fail"; sample / lot overall with name + time; Fail = NCR to Admin (open NCR blocks the inspection offer). Mill TC values of a heat appear as results with source Mill TC.
- Admin → Masters → Test parameters (/admin/test-params): grade, section type, thickness, parameter, unit, limit, tolerance +/−, IS no., clause / table, effective, status; changes pending until Admin approves. IS 2062 E250 BR pre-fill is PENDING (CLAUDE.md R86: Kalyan verifies values / tolerances / clause first) – nothing is judged until approved.
- Mill TC per heat traced backward (production → order's own receipt lot → heat → mill TC): under each entry box the mill TC value of THIS heat (heat, supplier, TC no. / date); no TC = "No mill TC for this lot – NABL test to be arranged" + the latest confirmed value of the same section from a previous purchase as REFERENCE only (never a result, never satisfies the lot, never on the TC). Only Admin-confirmed TCs satisfy a lot ("Satisfied by mill TC", source Mill TC). New tab "No mill TC / NABL pending" and source filter. "Read uploaded mill TCs (OCR)" (Admin) reads every uploaded TC not read yet (cached per file); values are confirmed / corrected on Mill TCs.
- Internal TC: Pass lab results lot-wise / heat-wise (lot no., values, date, tested by, source); marks with untested lots make it "DRAFT – not a final TC".
- Migration 20261205120000_lab_tests (new tables only; backup first).

## 2026-12-05 – Zinc norm per galvaniser with approval + zinc on every OUT lot; store pop-ups; QAP list

- Zinc norm (/factory/galvanising/challans): galvaniser-wise slabs (thickness from–to, zinc % of steel, min coating µm, effective from / to, note, status) with tabs All | <galvaniser> | Pending confirmation (n). New / changed slabs are pending; Admin Approve (who + when; the previous approved slab of the same range ends the day before) / Reject (remark). Others view only. Existing 4 rows become Sinha's, pending (migration 20261204190000 – take a backup, then apply).
- Galvanising OUT lot: "Zinc to send" table (part / section, thickness, pcs, steel kg, zinc %, zinc kg, total) from the latest approved slab of that galvaniser on the dispatch date ("Zinc norm not approved for <galvaniser>" = warning, continues); zinc sent vs required (short / excess; beyond the tmpl tolerance flagged to Admin in Flags to Puja); zinc already lying with the galvaniser (issued − required, unadjusted) on every OUT; the norm version is kept on the lot on save; printed on the challan.
- Galvanising IN: per linked lot zinc sent vs actual pick-up (galv − black) / black vs the norm %.
- Store ("What is in the store"): "+ Add section found" pop-up (section dropdown, length, qty, cut / uncut, + Add section rows) and "Scrap / not available" pop-up (tick stock lines "to be marked as scrap" → Head Office approval; add scrap sections with length / qty / weight → scrap yard). Physical check / Add found stock / Scrap removed from the left panel.
- Inspection → QAP lists only the QAPs on file (QAP no., rev, order, template, status, open PDF).

## 2026-12-05 – Add-entry pop-ups, job-work material picker, sample length + weight, auto-mapping, pending receipts basis, trial receipt reversal

- Production entry: every sub-screen has "+ Add entry" (pop-up). In-house stages: pick the line (pieces ready), pcs, sample check. Rework: the add form is the pop-up. Fabrication and galvanising job work: pane on the page + pop-up with the material live to send out / receive back – searchable multi-select list with pcs per row (blank row when nothing is live); galvanising saves one challan per order (4.1 release and IN ≤ OUT checked as before).
- Sample check = measured LENGTH (mm) and WEIGHT (kg) of the sampled piece (+ optional other checks) against the mark's cut length and piece weight; tolerances from Costing Master BOM_CHECK LEN_TOL_MM / WT_TOL_PCT; short length (no negative tolerance), over tolerance or "Not OK" = NCR to Puja. Working kept on the entry.
- Manual ("to be mapped") entries are auto-mapped in the backend when one confident match exists (same order card line with mark + length, else the single BOM line); "Auto-map all confident" on /production/daily/map for the backlog. Entries book production only – never billing, costing or money.
- Purchase entry pending receipts (never dependent on Tally): indent lines with a PO no., "Ordered to" marked in the office / admin (draft indents too), an order mail naming the indent, or routed by rule; local purchases (Avirup / Pandeyji) show for whichever party delivers. New column "Order placed (basis)".
- Admin "Delete trial receipt" on Purchase entry → Received (history): type the receipt no. to confirm; reverses its lots (stock + indent mapping), TC docs / heats, TC-pending flag, checks, vendor notice, unsent receipt note, re-runs the reservation; refused when its lots have QA records / NCRs; snapshot in edit_logs. Also used by the order page's delete.
- Zinc norm per galvaniser (server + migration 20261204190000, not applied; screens follow).

## 2026-12-04 – Daily plan: one filter bar + one table with 4 tabs; chemical / mechanical tests as on date

- Daily plan (/production/plan): one filter bar (Order, Client, Section type, Ordered to / proposed vendor, search, "x of y rows", Clear filters) filters the whole page. "New plan", "Not planned – BOM draft" and "Stock missing" are replaced by ONE table with 4 tabs (counts + kg): Plan now (bars available; "+ Add to today's plan" pre-fills section, bar length from the order's indented lengths, bars to cover the open kg), Ordered – awaiting (indent no. / date, status, ordered to + PO no. / date, expected date, View PO), Missing – raise indent (proposed vendor by the routing rule: Aanchal if quoted, below 2 MT Pandeyji, else last vendor, else Avirup; Admin can change it – saved per order + section), BOM not validated (Open BOM). Default sort: due date, then open kg; headers re-sort.
- New plan box: section list = Plan now sections only; bar length = bars of the order's indented lengths; "No bar – see Missing tab" when none.
- Migration 20261204180000_proposed_vendor_overrides (additive, not applied yet – Admin's vendor change says "not set up" until then).
- Inspection → Chemical tests / Mechanical tests (separate links): provisional, from the open production cards as on date – section-wise pending, mark-wise pending, test results per heat (mill TC values until the in-house lab register exists).
- Test: /production/plan as Admin – filter by order, switch tabs, "+ Add to today's plan"; /inspection?view=chem&by=mark.

## 2026-12-04 – Factory left panel = 8 main functions, Inspection hub, attendance, my tasks, drawing validation list

- Left panel (Production): only the 8 main functions, each with its sub-functions nested in the panel and opening on the right: 1 Production entry (today on the floor, release cards, in-house stages, rework, fabrication job work, galvanising job work), 2 Stock (inwards pending, offcuts, assigned, unassigned, ready, semi-finished, checks), 3 Inspection (Internal TC, QAP, drawings, offer, report / signed copy, chemical / mechanical tests, instruments, calibration), 4 Others (stock other than RM, consumables MOQ, consumable indents, issue), 5 Maintenance (machines & job card, print), 6 Attendance & overtime, 7 Summary, 8 My pending tasks. On phones the pages keep their own tab rows. QC tab removed from production; duplicates removed from /plan.
- /inspection: tiles + lists – offer (orders ready, Internal TC annexed), Internal TC / internal test report, QAP per order, calls with F-13 report and signed-copy upload, calibration due / expired.
- Stock tiles: offcuts / assigned / unassigned / ready / semi-finished.
- /attendance: status, in / out, OT per person per day, month totals (migration 20261204170000_attendance_days – not applied yet; screen shows "not set up" until then).
- /my-tasks: missing entries of the logged-in person (Who does what) with an Update link each, plus their approval requests waiting.
- Part drawing approval list (/factory/drawing-validation): tabs To validate / Validated / Comments / Client query / Not mapped, grouped Order → Item, side-by-side viewer.
- Test: log in as Production; check the left panel, each link opens its screen; /inspection?view=report; /attendance (after the migration).

## 2026-12-04 – Stock reassignment + bulk approval, incoming material by order (MC) sequence, factory tabs

- Maintenance tab (machine tiles day / week / month, idle in blood red, problem record with photo + AI causes; day job card 09:00–18:00 with start / end, printed card, photo auto-fill, 1-hour break); order Production tab always visible; no money on factory screens.
- Part drawings: one validation PDF per item (1 or 5 per A3 page), side-by-side view with the approved drawing, AI check per item.
- Stock: five-tile factory view; assign free stock or REASSIGN assigned stock to another order (candidates with pcs / bar and scrap %) – STOCK_ASSIGN request, management approves (bulk approval on the approvals page); held from plans / cards / entries until decided.
- Cutting entries take their bars off stock against the order (old stock / offcut cards); opening stock 27-11 = opening of 01-12; Admin catch-up "bars used by entries" since 01-12.
- Incoming material by order sequence: received bars matching the same section + indented length on several orders go first to the order whose MC (manufacturing clearance) came first (planning register MC date / first MC document), whichever order raised the indent (`orderMcRank`, `mapReceivedRows`).
- Factory entry: "Who entered what" audit trail; Summary shows orders in hand with % per stage (graph), clickable for management.

## 2026-12-04 – Order Production tab always visible; Maintenance as its own factory tab with the day job card

- Order page: "Production cards" tab always shown (was hidden when the order had no cards).
- Factory entry → Maintenance (separate subject): today's maintenance job card, 09:00 – 18:00, for the maintenance person – preventive jobs due per machine from the PM template master + open breakdowns; Start / End on the spot, or the times written on the printed card entered afterwards by a supervisor / factory manager (HH:MM, `updateJobLine` action "times"); make the day's card if missing.
- /maintenance-print?date=: printed day job card with blank Start / End / Done / Remark / Sign boxes; standard time never printed (R85).

## 2026-12-04 – Factory "who does what" + missing-entries tracker

- Factory entry → Who does what: the people master list (Satya adds people; a new person waits for Puja's approval); per person Satya ticks the entry types they are RESPONSIBLE for (26 types: indent / drawing approval, purchase entry, TC, kanta slip, each production stage, sample check, stage inspection, lab tests, test-limit confirmation, inspection, galvanising out / in, stock check / add / out, scrap, maintenance, machine checks, lab status, packing, people). Nobody is blocked from an entry.
- Tracker of missing entries with the responsible people: draft-indent lines not approved, receipts without TC, released lines with pieces ready and no stage entry today, opening-stock rows not counted. Each person sees "Needs your attention" for their own duties on Factory entry.
- DB: migration `20261204150000_people_entry_duties` (people.entry_duties text[] NULL, additive) – NOT applied yet (DB unreachable); the code reads / writes it with guarded SQL, so until applied the list shows and saving says "not set up yet".

## 2026-12-04 – Part drawing approval tab (order), sort + date filter on every page, factory entries with auto-mapping, Summary

- Order → Documents → Drawings & mapping: first view = part drawings to approve, item-wise, tabs To approve | Approved | Comments pending | Not mapped (counts); columns Part code | Part drawing | Client approved / pre-approved sheet of that item | Qty | Status | Actions (Approve / Comment / Modify / Ask client; group "Approve all parts of this item"). Approve = drawing validation (production gate) + part-list accept; Comment = change request (text always kept); Modify = proposal to edit the auto-generated part drawing; Ask client = Route B query to Puja's approval queue. Not mapped = no approved sheet linked (never blank). Approvers: Admin, or Production user with the Drawing editor tick (Satya); others view. "Quoted vs approved" moved into the collapsed "Full mapping" section; "Quoted without item BOM" note at the bottom.
- Every screen table: click a header to sort; tables with a date column get a From / To date filter (`TableSort`).
- The hover read-aloud / ask button on every tile removed (still on the right-click menu).
- Factory entry: entries done with what the app mapped them to, at the bottom of Enter receipt and each stage tab; new last tab Summary (operations in progress per stage, pending indents / TCs / stock gap).

## 2026-12-04 – Factory stock rules, item-wise planning, frozen drawings / BOM, invoice OCR

- Part drawings: a validated part drawing is never regenerated (generateDrawings keeps it, no new revision); the BOM line of a validated mark is fixed (updatePiece refuses – change via drawing revision, Puja approves).
- Daily plan: when a draft plan has a line for one section of an item (order + assembly prefix), the item's other open sections are added as "Auto:" lines (their machines get them on card generation) if bars long enough are in stock, else listed as waiting and added after the next material receipt (`addCompanionLines`, run after savePlan and saveInward).
- Factory entry → Stock tab: physical check of the opening stock as on 28-11 (book vs physical gap stays until counted; fewer found = "not physically available" request to HO); add found stock Cut / Uncut (logged; propose for an order = Puja approves); Scrap / Rusted / Wrong stock – not physically available, all with HO approval (STOCK_SCRAP now any free row + reason; NOT_FOUND = write-off without scrap kg). The factory can no longer deactivate (delete) stock rows. Order list = orders placed by HO after the cut-off + past open orders (Tally gap handled by Accounts).
- Purchase entry: GRN no. auto; invoice / e-way bill photo or PDF read by AI (invoice no., date, e-way bill, vehicle) and saved on the receipt.
- Purchase & stock (HO): stock value by order (reservation traced to the order; Costing Master RM rate until PO rates of old stock are loaded).

## 2026-12-04 – Part drawing validated once for an approved drawing = auto-approved after that

- Rule (user 04-12): a part drawing validated for an approved drawing is never sent for validation again – it is set "auto-approved".
- `autoApproveFromPrior(orderId)` (src/modules/drawingValidation/server/service.ts): a mark whose current part drawing is not validated gets a VALIDATED record by "Auto (validated before)" when an earlier human validation (any order, any revision) has the same approved drawing no. and the same geometry (`sameGeometry`: section, length, every hole, every bend). Skipped while a change request / client query is open. Logged in edit_logs with the validation it relies on. Runs on the validation screen and in the production gate (markGates).
- Test: `tests/drawingAutoApprove.test.ts`.

## 2026-12-04 – Factory entry: Indent approval first, party items on order, stage-wise production tabs with mandatory sample check

- Tabs (Satya, /receive): 1 Indent approval (draft indents, lines approved x / y) | 2 Part drawing approval | 3 Purchase entry (party dropdown shows its sections on order; picking a party lists everything on order: section, length, indent, ordered / received / balance) | 4 Production | 5 Sampling.
- Production: one tab per stage – Cutting | Holing / punching | Bending | Welding / assembly | Marking (+ Stage inspection, Galvanising open their screens). Rows = released card lines of that stage (any machine, `entryLines({ operations })`), ready = previous stage made; only pcs done today, capped at ready; booked through saveEntry (production_entries, order / mark auto).
- Sample check mandatory with every stage entry: actual measured value(s) (never pre-filled) + OK / Not OK, kept on the entry; Not OK raises an NCR to Puja (raiseNcr).
- Test: log in as Production – /receive tabs; save a stage entry without a sample = refused.

## 2026-12-04 – Factory entry: Purchase entry (Puja's spec "Factory entry section – simplified redesign" rev0, FAC-PUR / MAP-AUTO)

- What: new first tab for Production (`/receive`, PRODUCTION_HOME): home tabs Purchase entry | Drawings | Production | Sampling (pending); Purchase entry tabs Enter receipt | Length check | TC pending | Received – one table per tab. Entry = party (only with open PO) -> section (that party's open PO sections) -> rows length received + pcs -> TC file or "TC not received". No PO / client order picked.
- Backend (independent entry, auto-mapped): `mapReceivedRows` (src/lib/stores/inward.ts) maps each row to the open PO line with the same indented length within +0 / +vendor tolerance, oldest indent first, weight = length x pcs x kg/m; out of tolerance -> nearest line, flagged, "Proposed reject – Puja decides". Saved through saveInward (GRN per indent, reservation, vendor checks / note). No TC = rm_receipt_nabl TO_BE_ARRANGED (TC pending tab).
- Not built yet from the spec: role "Factory entry" with Kalyan / Avijit logins (details awaited), Drawings / Production stage grid / Sampling / Galvanising OUT-IN redesign (tabs link to the current screens), TC row-per-heat pick, 2-hour edit window, "who entered what" view, global tabs-not-stacked layout.
- Test: `tests/purchaseEntry.test.ts`; log in as Production – lands on /receive.

## 2026-12-04 – Daily plan: all live orders with their indent status (Satya saw only 2)

- Cause: the Daily plan card listed only orders with a DRAFT primary indent built from an uploaded BOM (validation queue) – 2-3 of 23 live orders.
- Fix: `orderIndentStatus()` (src/modules/drawingmap/server/validation.ts) – every live order with its latest indent: Draft (validated x / y, Validate →), Issued (incl. supplementary, e.g. IND-5-1), or "Not made yet". Card "Orders and their indents" on /plan (EN / HI labels).
- Test: open /plan as Production – 23 orders listed.

## 2026-12-04 – CEE-000536 offer: freight line treated as a service, not a steel item

- Cause: line 7 "Freight to KESCo (Kanpur) – space basis, 14 sets per truck" (Rs 43,745 / TRIP) was handled like a structure: "Finish not specified – confirm with party", "Subject to approval of drawing / QAP by KESCo", HSN 7308, and counted as "not quoted in the enquiry unit" (TRIP is not a conversion unit) – the red internal check on the quotation page and an auto-send blocker.
- Fix: `src/lib/offer/serviceLine.ts` – a line whose our-item / party name starts with Freight / Transport(ation) / Cartage / Loading / Unloading / Packing & forwarding, or whose unit is TRIP / TRUCK / VEHICLE / LOAD, is a service line: no finish, no approval mark, rate in its own unit, SAC 9965 (unless the item has its own HSN / SAC), value = qty x rate only when a qty is given; a per-trip rate without qty does not block the auto-send (`offerBlockers`). Structure lines unchanged.
- Test: `tests/offerUnit.test.ts`; quotation page of CEE-000536 – no red internal check, line 7 Freight · 9965 · TRIP · 43745.

## 2026-12-04 – Production plan: "Approved drawing not available" instead of a dead drawing link

- Cause: the Mark / drawing column linked every drawing no. to /api/drawings/open, which answered a bare "No file has been uploaded for this drawing yet." when the approved drawing has no sheet (CEE-000532 / J-2-29: EPC-PD-2023-HT-028 rev 0 is in the library, no file uploaded).
- Fix: the plan carries the approved drawings that have an uploaded sheet (`generatedDrawingLinks().approvedFiles`); without one the line shows red "Approved drawing not available – upload" (to the Approved Drawing Library) on screen and on the printed job card; the open route answers a short page with the upload place instead of plain text.
- Data still needed (not invented): SBPDCL approved drawing sheets for CEE-000532 (none in the app, mail or Drive) and the operations of 172 held marks ("Drawing detail missing – enter from approved drawing"), entered from those sheets.
- Test: Production plan of the CEE-000532 order – drawing no. with the red link; upload a sheet in /admin/drawings – the link opens it.

## 2026-12-04 – CEE-000540 offer PDF: quoted in KG but printed "Mtr" with no amount

- Cause: item 5777 (GI earthing strip 25x3) enquiry unit was changed Mtr -> KG (qty 12,400, Rs 86.14/kg) but its unit of quote stayed "Mtr" – unit mismatch, so the value was blank and the UNIT OF QTN column printed Mtr.
- Fix: changing an item's enquiry unit now moves a quote unit that matched the old enquiry unit to the new one (`quoteUnitAfterUomChange`, PUT /api/items, logged); the offer page and PDF print the enquiry unit whenever the rate shown is converted into it (`offerUnitOfQtn`, `src/lib/offer/offerUnit.ts`). Data: item 5777 uom_of_qtn Mtr -> KG (edit_logs).
- Test: `tests/offerUnit.test.ts`; open docket 540 quotation / offer PDF – KG, rate 86.14, value 10,68,136.00.

## 2026-12-04 – Lab basics checklist shown again (`/factory/lab`)

- What: `/factory/lab` was on the spec-only HIDE list (`src/lib/moduleVisibility.ts`), so it answered 404 although the new Assets screen links to it ("Lab basics checklist"). Removed from the HIDE list; `docs/module-visibility.md` row set to KEEP.
- Test: open Assets → Lab basics checklist, or `/factory/lab` directly – the checklist page opens (no 404).

## 2026-12-04 – Puja's decisions of 04-12 (M14 R44–R92 mail): R51, R82, R84 rules + Costing Master values

- What: `src/lib/rules/puja0412.ts` – old stock without an indent charged at the lower of today's cost and the old PO rate, difference to the first order (scrap) or the current order (saving) (R51); machine problem deadlines P1 / P2 / P3 and late steps (R84); consumable MOQ, reorder level and the 20 % approval rule (R82). Values are Costing Master rows (new kinds MACHINE_ISSUE, CONSUMABLE_MOQ), dated 04-12-2026, logged in edit_logs.
- DB: migrations `20261204120000_user_ui_prefs` and `20261204130000_puja_decisions_04_12` applied to the live DB on 04-12 after backup `backups/pre_puja0412_ui_20261204_1307.dump`.
- Not loaded yet (need field check / dry run, and Puja's approval of the build plan and 2–3 screens): hourly machine check master, job card print layout, steel grade limits (Kalyan to verify), inspection template, purchase master + MOQ, capacity assessment, lab master; old part drawings (2–3 samples first); Server 242 map and no-PO dispatch link sheets.
- Test: `node --import tsx --test tests/puja0412.test.ts`; Admin → Costing Master shows MACHINE_ISSUE and CONSUMABLE_MOQ.

## 2026-12-04 – New UI from the App Preview (Puja 03-12-2026): role shell + 13 screens

- What: the app shell and screens now follow the "CEEBUILD App Preview" artifact and section 12 of the review and fix list. Role-coloured header (Admin blue, Office teal, Production orange, Accounts purple), logo, search, Ask Ceebuild, language (English / Hindi / Bengali / Odia, saved per user) and "Guide this screen". Each role sees only its own screens in the left rail (bottom bar on phones); every older page stays reachable from "All pages" (`/all`).
- Screens (real data only; a missing source shows "–" with the reason, never example figures): Home `/home` (tiles, "Needs you today" red then amber, order cards, modules; old cockpit at `/home/cockpit`), Enquiry & offer `/enquiry`, Orders `/orders` (cards + table) and the order page's 10-step journey with expected completion vs due and the money strip, Purchase & stock `/purchase` (stock in 4 boxes, rule 44), Daily plan & production `/plan` (machine tiles, card on the machine, checks due, validation; Production now lands here), Quality `/quality`, Assets `/assets`, Dispatch & billing `/dispatch`, Money `/money`, Management review `/review`, Masters & access `/masters`, Open items `/open`, Rule book `/rules`, search `/search`.
- Also: Ask Ceebuild answers in Odia; order tabs follow `?tab=` changes; Home "Collected" uses Tally T09 for the month when loaded.
- DB: migration `20261204120000_user_ui_prefs` (user language + guide log; additive). Until it is applied the language is kept in the browser cookie; nothing else depends on it.
- Not yet (shown as "–" / empty states, listed in the Rule book): attendance (R49), catch-up card (R37), rejected-piece count, EBITDA, rule-book data per rule beyond status, order page in 5 tabs.
- Test: sign in as each role and check the rail (Admin 13 screens, Office 6, Production 6 landing on /plan, Accounts 4); switch language; "Guide this screen" on Home; open an order and tap a journey step (opens that tab); `/purchase?box=cut-0` filters the stock list.

## 2026-12-03 – Spec-only view, strict pass 2 (UI templates only)

- What: 16 more extra screens / tabs hidden from the menu, admin index and links (direct visit = 404); data untouched, APIs / n8n / jobs unaffected. List and reasons in `docs/module-visibility.md` ("strict 2"). New: `*` segment rules (`/orders/*/legacy`) and `?tab=` rules (dashboard Audit Log / Master Dropdowns tabs).
- Switch: `CEEBUILD_SPEC_ONLY=false` shows all; `CEEBUILD_SHOW_MODULES=/admin/audit,/?tab=logs` brings back chosen ones (restart only).
- Test: `node --import tsx --test tests/moduleVisibility.test.ts`; live: `/admin/capex`, `/?tab=logs` → 404, `/orders`, `/?tab=dockets` → 200.

## 2026-12-03 – CEE-000542 correct BOM (Rev 1) + repeat BOM learns corrections

- CEE-000542 item 5788: BOM Rev 1 (Assam_DTR_Fencing_BOM_Rev1_27-11-2026.xlsx: M1 1150 / M2 1165 mm, hinge + chain-link mesh) loaded as BOM #21, BOM check run 23 Approved – auto, costing #58 Rs 18,053.60 / set (213.45 kg / set). Not applied yet: no bought-out rate for the hinge.
- Repeat BOM now copies each earlier item's CURRENT (latest) BOM, with fabrication category / scope / bought-out key, so a corrected BOM is what the next repeat order gets.
- Fabrication category: a fencing line that matches no other category is WELDED (`src/lib/costing/fab.ts`).
- Mesh rate added: BOUGHT_OUT "CHAIN-LINK MESH 4 MM, 75X75, 1500 HIGH (8.8 M PER SET)" Rs 2,613.60 / set (WIRE_MESH Rs 66/kg x 39.6 kg, ESTIMATE).

## 2026-12-03 – Automatic BOM for a repeat product (CEE-000542)

- What: a fabricated item with no BOM now copies the BOM of the same product made before: an earlier item BOM (confirmed first), else the production BOM uploaded on the order of an earlier docket that had only that item. "Same product" means the same significant words of the name (codes, bracketed BOM / drawing refs and trailing "– POs …" are ignored), the same unit family and the same finish (`src/lib/costing/productMatch.ts`). The copy is a new DRAFT BOM (logged in edit_logs). The BOM check runs at once, the costing is saved, and the price is applied only when the check passes, as for plain-section supply.
- Sections of the copied BOM that have a standard kg/m but are not on the RM purchase list (e.g. Flat 75x6, SQ bar 12, Pipe 20 NB) are added to it, with the family RM rate and an edit_logs entry, as for plain-section supply. An auto BOM made before this rule is re-costed once on the next page open.
- When: on opening the item's BOM page, and right after a docket or item is created (`autoPriceDocket` → `autoItemBom`).
- Example: CEE-000542 "(MCS040056) GOAT PROOF SECURITY GI FENCING FOR DTR" takes the CEE-000538 order BOM "Assam_DTR_Fencing_BOM_Rev2" (CPL0000108 Rev 2, 15 marks).
- Test: `node --import tsx --test tests/productMatch.test.ts`. Live: open Costing → item 5788 BOM; the BOM and costing are there and the BOM check run is listed.

## 2026-12-03 r4 – Growth posters with Claude (no OpenAI key)

- **What** (company does not want an OpenAI key): Growth posters now use the Claude key that is already on the server (CLAUDE_API_KEY / ANTHROPIC_API_KEY, same as Ask Ceebuild). Claude cannot draw raster images, so one Messages API call returns the 2–3 options as self-contained SVG (headline, 2–4 lines, CTA, "Ceebuild Company (P) Ltd.", brand colours / tagline / contact from the brand template). Server sanitises each SVG (`src/lib/growth/posterSvg.ts`: no script, on* handlers, foreignObject, animation, <style>, external href / url()), forces the size (1024x1024 → 1080x1080, portrait 1080x1350, landscape 1200x675), runs the social compliance check on the SVG text (brand, banned words, client names not "reference allowed", drawing / vehicle nos – failing options are dropped and noted) and stores `growth/posters/<id>/option-n.svg` (same imageKeys flow). "Our work": the S3 photo is fetched server-side, shown to Claude for layout and embedded unchanged as a data URI.
- **Settings** (`growth_settings`, Admin on /growth/settings): `poster_provider` CLAUDE (default) / OPENAI (old image-API path kept), `poster_claude_model` (blank = assistant_settings.AI_MODEL, else claude-sonnet-5-5), `poster_claude_max_tokens` 16000, USD per million tokens in / out 3 / 15. Same `poster_api_enabled` switch (OFF) and monthly cap; ledger provider `ANTHROPIC` (cap counts ANTHROPIC + OPENAI posters); call through `guardedAiCall` (provider anthropic, purpose poster_image, cost from tokens).
- **Screens**: /growth/social shows the options as images with "Download PNG" (SVG drawn on a canvas in the browser), "Send to Claude" button; new route `GET /api/growth/posters/[id]/[n]` (growth.view, only stored keys, CSP sandbox). Admin Integrations / AI guard text: posters use the Claude key, OpenAI not required.
- **Migration** `20261204110000_growth_claude_posters` (ADD COLUMN IF NOT EXISTS on growth_settings, defaults seeded).
- **Test**: `node --import tsx --test tests/growthClaudePoster.test.ts` (mocked Messages API, no real call). Live: run the migration, Growth settings → set the poster monthly cap and tick Poster API ON → /growth/social build a request → Send to Claude → Download PNG.

## 2026-12-03 r4 – Spec-only view: screens outside Puja's guidelines hidden (env switch, nothing deleted)

- **What** (user 03-12-2026: "keep only what is in Puja ma'am's guideline mails, switch OFF everything else, do not delete, on/off switch in env"): every page route and menu entry checked against the UI templates rev 1, the final design reference, the M14 mails / specs + gap notes, process-and-decisions and the CHANGELOG mail entries – table in `docs/module-visibility.md` (route, nav label, KEEP / HIDE, source). When in doubt KEEP; old-URL redirect aliases stay (they open kept screens).
- **HIDE list** (registry `src/lib/moduleVisibility.ts` `HIDDEN_MODULES`): `/production` (exact; "Daily Production" pre-mail list, duplicated by Production Entry List & Excel) and `/production/daily/old` (old order-first entry, replaced by Production Entry per Puja build guide 01-12-2026).
- **Switch**: `CEEBUILD_SPEC_ONLY` (unset = ON; `false` / `0` / `off` / `no` = everything as before) and `CEEBUILD_SHOW_MODULES` (comma list of route prefixes shown anyway). Read on the server at request time – edit `.env.production`, restart the container, no rebuild. Added to `.env.example`.
- **How**: `src/proxy.ts` rewrites a GET of a hidden page to a 404 (never `/api/*`, n8n, server actions, prints); sidebar / drawer filter hidden items (`AppSidebar` gets the list from `OpsShell`; the client dashboard `/` asks `GET /api/ui/hidden-modules`); admin index filters its links; in-page "old entry list" links on Production Entry and Manual entries – to be mapped show only when the route is visible. No DB change.
- **Test**: `node --import tsx --test tests/moduleVisibility.test.ts`. Locally: open `/production` → 404 and "Daily Production" gone from Factory › Entry; set `CEEBUILD_SPEC_ONLY=false`, restart → back.

## 2026-12-03 r4 – QAP checks at the point of work (receipt, fabrication, galvanising) + rule-only limits

- **What** (Puja 01-12-2026 QAP mail: "test parameters are recorded at the receipt and production stages against every QAP line"): a **QAP checks** panel – only the order's QAP lines of that stage, each with its status on the lot in hand (**Pending / OK / Out of limit (NCR)**, done / required from the sampling counter) and **Record** opening the QA tab's own entry form pre-filled with the lot. Same server actions as the QA tab (`addQapInspectionAction`: limits checked on save, out of limit = automatic NCR F-10, F-09 instrument check, evidence flag).
  - **RM inward** `/factory/rm-inward?tab=receipts`: new column "QAP checks (receipt)" per receipt → RM-lot lines (1.1–1.4, 1.6, 1.10, 6.1, 6.2) + receipt-stage order lines (1.5 consumables), lot picker = the receipt's lots.
  - **Production** `/factory/production?order=…` (Satya): fabrication lines (QAP stages 2–4: cutting / drilling, fit-up, weld, dimensional) for the whole order (per piece / joint / mark or fab lot).
  - **Galvanising challan** `/factory/galvanising/challans?id=…`: OUT challan = fab lot → fabrication lines on that fab lot; IN challan = GI lot → galvanizing-inspection lines (5.x, 1.8, 6.3: zinc coating thickness etc.) on that galv lot.
- **Rule-only QAP limits**: a number parameter whose limit is only a text rule ("per drawing", "IS 7215", "≤ L/1000"; no min / max / target / computed rule) now gets an "Against the rule: PASS / FAIL" select next to the reading (QA tab and point-of-work forms). FAIL = violation = NCR like a min / max breach; the reading is stored with the verdict (shown "17.5 (PASS)" on records and F-xx prints). A verdict alone (no reading) is also accepted.
- **Code**: pure `src/lib/qa/qapStage.ts` (stage → lines filter, line status on a lot, summary), `RULE_SUFFIX` / `isRuleOnly` + verdicts in `evaluateParams` (`src/lib/qa/qapParams.ts`), UI `src/modules/qa/ui/QapStageChecks.tsx` (reuses the exported `RecordModal` of `QapParamsPanel.tsx`, now with `initial` lot), `eventView` shows reading + verdict. No migration, no new route, no new action.
- **Test**: `node --import tsx --test tests/qapStage.test.ts` (stage filter against the seeded master's 40 lines, status pending / OK / out of limit incl. whole-order records by mark and voided records, rule-only PASS / FAIL). Live: an order with a QAP parameter set (QA tab → Load parameters) → RM inward → Receipts → QAP checks; galvanising IN challan → record 5.x DFT → status turns OK, an out-of-limit reading raises the NCR.
## 2026-12-03 r4 – Galvanising receive drill (step by step, for the yard)

- **What** (FAC-01 template partial "level-by-level receive drill"): new mobile page **`/factory/galvanising/receive`** (links from the lots page header, the challans list and the IN challan's Receive card). Step 1: pick the open lot (lot no. G-nn – existing auto series, OUT challans with pieces still at the galvaniser) and the galvaniser's IN challan. Step 2: drill section type → size → length with sent pcs / kg, received so far and balance; type pcs received per length ("All n" button), spread over that length's marks, oldest OUT item first. Step 3: weigh – galvanised kg vs black kg of those pieces → zinc picked up, pick-up % against norm ± **tmpl_settings.galv_pickup_band_pct** (norm = lot contract zinc %, else zinc norm by thickness) and zinc vs norm red above **tmpl_settings.zinc_norm_tol_pct** (0.5 %). Step 4: **Accept** (all balance back) / **Short** (reason; rest stays as lot balance = existing "piece short" flag and the lot shortage in bill match) / **Reject** (reason; nothing received, pieces stay at the galvaniser). A red weight needs a reason.
- **Posting** reuses the existing logic: `addChallanItems` (IN items, balance check, mixed flag, edit_log) with the weighed kg split pro rata, then `addLotLink` (black returned / galv kg / pcs – lot balance, pick-up flag, bill-match shortage) unless the IN challan is already linked to the lot. Each decision (incl. Reject) is written to edit_logs (`galv_receive_drill`, record = IN challan id) with pcs, kg, flags and reason.
- **No migration** – thresholds are the existing `tmpl_settings` rows (seeded by `20261204000000_template_partials`) and `stores_settings.galv_zinc_fallback_pct`.
- **Code**: pure `src/lib/stores/galvDrill.ts`; server `src/modules/stores/server/galvDrill.ts`; action `src/app/actions/galvDrill.ts` (galv.edit); UI `src/modules/stores/ui/GalvReceiveDrill.tsx`, page `src/app/(ops)/factory/galvanising/receive/page.tsx`.
- **Test**: `node --import tsx --test tests/galvDrill.test.ts`. Manual: on a phone open `/factory/galvanising/receive` → pick a lot + IN challan → ANGLE → size → enter pcs on a length → weigh → Short with a reason; the challan page shows the received items and the lots page the new link.
## 2026-12-03 r4 – Offer "subject to approval" / regret letter + Home "Delivery risk" card

- **Offer wording** (GAPS_design WP1 tail): an offer line whose enquiry item is flagged (state-specific mandatory utility, no pre-approved drawing option) and has no other choice, or where "Quote subject to approval" was picked on the draft offer page, prints in red under the item **"Subject to approval of drawing / QAP by <utility>"** and the terms get **"8. Subject to approval :"** – in the server offer PDF (`/api/offers/<docket>/pdf`, auto-send) and on the quotation page. A line where "Regret" was picked prints "Regret - not quoted", rate REGRET, no value (out of the offer total). Source: `enquiry_drawing_choices` + the r3 options flag (`src/modules/offer/server/approvalWording.ts`, used by `loadOfferData`).
- **Regret letter**: draft offer page (`/costing/enquiries/<id>/offer`) has a "Subject to approval / regret" box; Admin **Regret enquiry…** (reason pre-filled for flagged items) closes the enquiry as REGRET through the existing outcome action (reason in `outcome_note` + `edit_logs`), then **Regret letter (PDF)** – also on the enquiry tracker row – gives `GET /api/costing/enquiries/<id>/regret-letter`: one page, offer letterhead, signed "Ceebuild Company (P) Ltd.". Download only, never mailed.
- **Wording** in `admin_settings` (Admin > Settings, edit-logged): `OFFER_STA_LINE_TEXT`, `OFFER_STA_TERM_LABEL`, `OFFER_STA_TERM_TEXT`, `OFFER_REGRET_LINE_TEXT`, `REGRET_LETTER_SUBJECT`, `REGRET_LETTER_BODY1..3`; placeholders `{utility} {party} {enquiryRef} {reason} {date}`. Migration `20261204010000_offer_regret_wording` (INSERT … ON CONFLICT DO NOTHING only; no schema change).
- **Delivery risk card** on Home (`/home`, same role visibility as the cockpit): count tile (red when > 0) + panel of orders whose **projected readiness** (inspection readiness: RM date + factory lead max from `completion_date_settings`, else end of production / galvanising in the forecast; no inspection left = completion forecast) is after the **committed date** (latest revised date told to the client, else the PO / DI due date); worst lot per order, most days late first, link to the order. Pure filter `src/lib/cockpit/deliveryRisk.ts`; server `readinessRiskCard` in `src/modules/cockpit/server/completionHistory.ts`. The cockpit forecast now also loads lots without a due date (only for this card; the existing "Deliveries at risk" panel is unchanged).
- **Test**: `node --import tsx --test tests/deliveryRiskCard.test.ts tests/offerRegretWording.test.ts`. After the migration: mark a utility mandatory (Admin > Drawings), open an enquiry of it without an approved drawing → draft offer page shows the clause; offer PDF of its docket prints it; Regret → letter PDF.
## 2026-12-03 r4 – Pending inputs: consolidated reminders per owner

- **What**: new scheduler job **`pending-inputs-reminder`** (every 30 min; sends at the first run at / after the send time). Per responsible person – owner text mapped to the employee master (WhatsApp, else mobile; email), else the user master (email), else the line's own owner contact – ONE WhatsApp (`sendWhatsApp` through the scheduler's app senders) and / or mail listing all their open / returned lines with age in days, due date and a link (`/home/pending-inputs?mine=1`). Lines open N+ days go in one escalation message to the manager number / mail (blank by default = no escalation). The job's own delivery (it is in `DELIVERABLE_JOBS`) mails a summary to Puja when its auto-send is ON (default OFF).
- **Settings** (`admin_settings`, Admin › Settings, seeded): `PENDING_REMIND_ENABLED` = false, `PENDING_REMIND_SEND_TIME` = 10:00, `PENDING_REMIND_MIN_AGE_DAYS` = 3, `PENDING_REMIND_REPEAT_DAYS` = 2, `PENDING_REMIND_ESCALATE_DAYS` = 7, `PENDING_REMIND_MANAGER_WHATSAPP` = '', `PENDING_REMIND_MANAGER_EMAIL` = '', `PENDING_REMIND_CHANNELS` = WHATSAPP,MAIL.
- **Log / dedupe**: table `pending_input_reminder_sends` (unique send date + recipient = nobody reminded twice the same day, also across concurrent runs); each sent reminder also bumps the lines' reminder count / last reminder and adds a REMINDER thread line.
- **Page** `/home/pending-inputs`: owner cell shows "Last reminded: date – status"; Admin "Remind now" per owner (ignores minimum age / repeat, respects same-day dedupe and works even while the scheduled job is off); top button "Run reminders now (all due owners)".
- **Migration** `20261204100000_pending_inputs_reminder` (table, 8 settings, job row; the older per-line job `pending-input-reminders` is disabled – its `/api/n8n` route still works).
- **Code**: pure `src/lib/controls/pendingReminder.ts`; server `src/modules/controls/server/pendingReminder.ts`. Shared files: `src/lib/scheduler/delivery.ts`, `src/modules/scheduler/server/jobs.ts`, `src/modules/admin/server/settings.ts` (defaults + send-time check), `src/app/actions/controls.ts`.
- **Test**: `node --import tsx --test tests/pendingReminder.test.ts` (sends mocked). After the migration: set owners' WhatsApp / email in the employee master, then `PENDING_REMIND_ENABLED` = true.

## 2026-12-03 r3 – WP4: assembly drawings to Drive + link mail on the order's Drawings thread

- **What** (Puja 01-12-2026 AD mail A5; spec `Ceebuild_Drawing_Automation_and_Approval_Register_Spec` A.7): on the order's assembly-drawing panel, new box **Drive + link mail** → "Upload to Drive & draft mail" (pick AD-00 / prefixes, To / cc). The current ADs – full PDF and the compressed copy (< 3 MB) – go to a new sub-folder "AD Rev … – dd-mm-yyyy" of the order's Drive folder `04_PROD_DRG` (anyone with link = editor, download allowed) through the n8n webhook **`order-drive-upload`**. The Drive id / link is written to `approval_register` (new columns `drive_file_id`, `drive_link`, `drive_lite_link`; `file_link` = Drive link) and a mail with the links is drafted on the order's **Drawings** mail thread (`order_mail_threads` category Drawings; To = client addresses on that thread, else the order contact mail). **`AD_LINK_MAIL_AUTO_SEND` = false (default)** → draft only: a person edits it and presses **Send now** (n8n `ceebuild-send-mail` with `threadId`) or sends it from Gmail and presses **Mark as sent**. Sending / marking logs each AD in the approval register (date, to / cc, thread link, Drive link, disclaimers; older revisions superseded as before). Upload switch **`AD_DRIVE_UPLOAD_ENABLED` = false (default)** – while off the old "Mark as sent to client" with in-app links stays the way. Both in `exec_settings` (group Documents).
- **Migration** `20261203180000_ad_drive_link`: table `ad_drive_shares` (one upload request + its mail draft; soft delete), 3 columns on `approval_register`, 2 `exec_settings` rows. Model `ApprovalRegister` got the 3 fields (only edit outside the new block).
- **Code**: pure `src/lib/assembly/driveShare.ts` (payload, response parsing, mail text, auto-send decision); server `src/modules/assembly/server/drive.ts`; actions in `src/app/actions/assembly.ts`; UI `src/modules/assembly/ui/AdDrivePanel.tsx` (mounted in `AssemblyDrawingsPanel`). Routes: `POST /api/n8n/ad-drive-upload` (callback), `GET /api/n8n/drawing-file?id=` (file bytes for n8n). Every change in `edit_logs` (`ad_drive_shares`, `approval_register`). Shared file: `src/lib/orderExec/settings.ts` (2 defaults).
- **n8n contract (to be set up by the team)**:
  - Webhook `POST {N8N_WEBHOOK_URL}/order-drive-upload`, header `x-ceebuild-key: N8N_WEBHOOK_KEY` (same as `order-drive-folders`). Body:
    `{ requestId, orderId, poNumber, docketNo, folder: { key: "04_PROD_DRG", parentFolderId|null, parentName, name }, share: { type: "anyone", role: "writer", allowDownload: true }, files: [{ fileId, variant: "FULL"|"LITE", docNo, rev, title, name, sizeBytes, mimeType: "application/pdf", download }], callback: "/api/n8n/ad-drive-upload" }`.
    n8n: use `parentFolderId` (the order's "04 Production / assembly drawings" folder) or find / create it under `parentName`; create sub-folder `name`; download each file with `GET <download>` + header `x-api-key: N8N_API_KEY` (only files of an open request are served); upload; share the sub-folder (and files) anyone-with-link **writer**, download allowed.
  - Reply (synchronous, preferred; timeout 120 s) **or** later `POST /api/n8n/ad-drive-upload` with `x-api-key`: `{ requestId, folderId, folderUrl, files: [{ fileId, driveFileId, url }] }`; failure `{ requestId, ok: false, error }`. Any requested file missing = FAILED (retry with a new upload). An accepted-only reply (no files / folder) leaves the request REQUESTED until the callback.
  - Mail: the existing `ceebuild-send-mail` webhook gets one more field **`threadId`** (Gmail thread id; reply on that thread with `subject` "Re: …"); `ref.kind = "AD_DRIVE_LINKS"`. Reply `{ ok, messageId }` as for inspection calls. Blocked in tests (`mailGuard`).
- **Test**: `node --import tsx --test tests/adDriveShare.test.ts` (webhook mocked: sync / accepted-only / failure / thrown; mail text; auto-send OFF = draft). After the migration: set `AD_DRIVE_UPLOAD_ENABLED` true only once the n8n workflow exists; open an order with ADs (e.g. PO 42008150) → Drawings → Drive + link mail.
- **Not done**: QAP / GA drawing files to Drive (same route can take them later – only ADs now); the n8n workflow itself; picking up the client's reply stays with the n8n mail reader (`/api/n8n/approval-register`).
## 2026-12-02 r3 – Employee master (WP3) + pending inputs linked settings and Puja's starting lines (WP10)

- Migration `20261203200000_employee_master_pending` (additive; extends the existing `people` and `pending_inputs` tables, so the existing `Person` and `PendingInput` Prisma models got new nullable / defaulted fields).
- **Employee master** (`/admin/people`): new fields for photo (S3 `people/<id>/`), location, employment type, backup, WhatsApp, language, emergency contact, shift and weekly off, skills, machines trained, checks the person can sign, approval limit (Rs), confirmation date and exit reason. Production (Satya) can now open and maintain the master (new capability `people.maintain`; `people.view` now also covers Production). Contact, shift and skill changes are saved directly. A new person and any change to designation, department, login, reports to, backup, checks, approval limit or employment type wait under "Awaiting Puja's approval" until an Admin approves or rejects them (`pending_changes`, `approval_status`). Everything is written to edit_logs. Pure rules are in `src/lib/admin/people.ts`.
- **Exit removes access and reassigns tasks**: `recordExit` (`src/modules/admin/server/users.ts`) still disables the login and flags the vault assets. It now also hands the leaver's open `admin_tasks` and open / answered / returned pending inputs to the backup, else to the person reported to (skipping anyone who has also exited), else to the vault owner. It also stores the exit reason. Each reassignment is logged and gets a thread line on the pending input.
- **Pending inputs – Accept updates the linked setting**: new `pending_inputs.setting_key` (plus `applied_value`, `applied_at` and `applied_by_name`). Only the keys whitelisted in `src/lib/controls/linkedSetting.ts` can be written:
  - company profile fields
  - factory shift start / end, weekly off, hourly entry person and maintenance person
  - MD WhatsApp in stores settings
  - growth targets
  - employee master rows by name (`person:<Name>[.field]`)
  - `admin_settings:<KEY>` and `acc_settings:<KEY>`

  On Accept, Puja's "value" box (prefilled with the last answer) is checked against the field type and written in the same transaction as the status change. A bad value refuses the accept. Each field goes to edit_logs, and the thread shows "Setting updated: …". The page shows the linked setting, Admins can set the key under "Set owner / due", and a "Show only mine" filter was added.
- **Seeded lines** (INSERT … ON CONFLICT DO NOTHING):
  - Puja's 26 starting lines from the 01-12 mail are lines 101–126, with type, "needed for", owner, due date and linked settings: Kalyan → `person:Kalyan`, shift → `factory_settings`, maintenance person, Wasim, company statutory details → `company_profile`, HR owner → new admin setting `HR_RECORDS_OWNER`, Rakhi ma'am → `stores_settings.md_whatsapp`, Amit Goelji's e-mail.
  - Lines 127–128 are the UI-templates `pending_inputs_by_owner` items not already covered (Claude API key + cap; LCC QAP Rev 3 / AD approval).
  - The 7D lines 1–26 get the by-owner owners (Puja / Management) and the linked settings for lines 15 (asset threshold) and 21 (growth targets), only where those fields are still empty.
- Test: `node --import tsx --test tests/employeeMasterPending.test.ts`. Manual:
  1. On `/home/pending-inputs`, answer line 107 with a mobile number and Accept as Admin. `stores_settings.md_whatsapp` changes and an edit_log is written.
  2. On `/admin/people`, sign in as Production, add a person and check that it shows under "Awaiting Puja's approval".
  3. Record an exit for someone who has a backup and open tasks. The tasks move to the backup.
## 2026-12-02 r3 – QAP parameter engine (Puja's QAP inspection database spec, CB/QAP/MSDSS/001 Rev 3)

- **Migration `20261203150000_qap_parameters`** (additive, generated from `QAP_CB-QAP-MSDSS-001_Rev3_spec.json` by `scripts/qap_spec_to_sql.py`; no literal `;` inside strings – E-strings with `\x3B`): `qap_param_sets` (master templates `order_id` NULL + one copy per order), `qap_param_lines` (sl, stage, app stage, component, class, quantum, sampling basis / min, norms, record, F-format, M / C roles, stage gate, recorded against, lot type), `qap_params` (code, name, type, unit, min / max / target / expected / rule text / rule fn / tolerance, per, evidence), `qap_inspection_events` + `qap_inspection_values`, `qap_param_settings` (SAMPLE_PCT 10, FLAG_SHORTFALL 1, BLANK_ROWS 12). Seeds master **MSDSS-GI-STRUCTURES = CB/QAP/MSDSS/001 Rev 3: 7 stages, 40 lines, 165 parameters** (`INSERT … ON CONFLICT DO NOTHING`). DFT_AVG (5.4) seeded with min 86 µm and DFT_LOCAL_MIN with the ISO 1461 Table 2 local minimum by STEEL_T (both editable per order).
- **Per-order copy**: `generateQap` copies the nearest master (keyword match on client / project / PO items, approved first) with all lines and parameters to the order; existing QAP orders: "Load parameters" on the QA tab (pick a template or automatic). Order copies are edited without touching the master; master limits are Admin-only. All edits in `edit_logs`.
- **Entry per QAP line** (order › QA records › "QAP parameters", `src/modules/qa/ui/QapParamsPanel.tsx`): lines by stage with done / required per lot (IS 2500 level II table for IS 2500 / IS 1367 / IS 4759 lines, %, first piece per mark, each lot / batch / consignment), "Record" form at the line's scope (RM lot / fab lot / galv lot / consignment, or the whole order with the mark), typed inputs (number, readings list, PASS / FAIL, enum, date, text, evidence file), F-09 instrument picker (past due refused, Admin override remark). Limits are checked on save (`src/lib/qa/qapParams.ts`): out of limit = FAIL + automatic NCR in the existing F-10 register (`raiseEventNcr`); void takes the open NCR with it. Sampling shortfalls and records without their evidence file are TO BE ARRANGED items (same compliance list, so they block the lot's inspection call like the other flags; switch: setting FLAG_SHORTFALL).
- **F-01..F-10 in Puja's numbering**: legacy QA record formats renumbered (incoming + bought-out F-01, cutting / drilling F-02, fit-up F-03, weld / DPT F-04, galvanizing F-07, final + DCC F-08; DCC messages now say F-08). New prints `/qc-print?kind=fmt&code=F-0x&order=<id>[&lotType=…&lotId=…][&blank=1]`: header (logo, order, PO, QAP no / rev, lot, date, inspector, witness) + one table per QAP line of the format with its parameter columns and limits + signatures; F-09 from the calibration register, F-10 = NCR log; `blank=1` prints empty rows for the shop floor (order optional, master template).
- **Internal QAP PDF with Annexure B**: `/api/orders/<id>/qap/pdf?params=1` = the stored revision + "ANNEXURE B – PARAMETERS RECORDED AGAINST EACH QAP LINE" (every parameter: sl, code, name, type, unit, limit / rule, per, file). The client copy is unchanged.
- Shared files edited: `src/lib/qa/flags.ts` (closesWith `QAP_LINE`), `src/lib/qa/forms.ts` (F-numbers, `formNoFor`), `src/modules/qa/server/service.ts` (flags + entry), `phase2.ts` (`raiseEventNcr`), `src/modules/qap/server/service.ts` (copy on generate), `src/app/qc-print/page.tsx`, the QAP PDF route, `src/app/actions/qa.ts`; F-06 → F-08 wording in guard / lcbg / registers / QapTab.
- Test: `node --import tsx --test tests/qapParams.test.ts`. After the migration: open an order with a QAP › QA records › QAP parameters › Load parameters, record 1.1 with C = 0.25 (NCR raised), print F-01 and blank F-02, open the QAP PDF with `?params=1`.
## 2026-12-02 r3 – Accounts: order cost mapping, receivables / payables detail, galvaniser + job-work bill match, GST / TDS checks

Migration `20261203210000_accounts_mapping_statutory` (additive; acc_settings seeds, exec_settings REMINDER_DAYS -7, scheduler job `accounts-due-reminders` with auto-send OFF).

- **WP4 Order cost mapping – `/accounts/mapping`**: opening cost as on OPENING_COST_DATE (01-12-2026) per open order from the app's own cost items before that date (indent → PO → inward RM, galvanising lots, contractor work, freight, inspection / packing, rework; ETC never) – "Freeze" stores it per head in `acc_opening_costs` (manual adjustment lines Admin-only); Tally cost centre per order (`acc_order_cost_centres`, "request for all" = kick-off for every open order); vouchers from VOUCHER_TAG_FROM (T01 / T05 / T06 / T09) with the finance module's suggestion → Confirm / tag / split up to 3 POs (% to 100) written to `tl_order_links` (already honoured by order profit).
- **Receivables – `/accounts/receivables`**: short-payment split per bill (TDS, GST-TDS, retention, LD, debit notes, other; suggested from T09 receipts + T04 notes; `acc_receipt_splits`), unexplained remainder in red; bills due in the next 7 days. Collection reminders now start at −7 days (`parseDays` accepts negatives, stage `D-7`, draft says "falls due on …").
- **Payables (bottom of `/accounts/payments`)**: MSME bills (`acc_msme_vendors`, micro / small) – day count, pay-by = bill + MSME_PAY_DAYS (45), amber from MSME_AMBER_FROM_DAY (40) also on the Due dates strip; bills on hold with reason / release note (`acc_bill_holds`); payment intimation to vendors (`acc_payment_intimations`, drafted text; Send only when PAYMENT_INTIMATION_AUTO_SEND = 1, default 0 = "would send"; UTR only, account-number-looking refs refused); vendor advances with adjustments (`acc_vendor_advances`); material at job workers (galv lots black balance + outside job-work pcs).
- **Banking (bottom of `/accounts/banking`)**: stock statement per CC / OD / WCDL account (due STOCK_STATEMENT_DAY of the month for the previous month) and limit renewal (from the account's limit expiry, LIMIT_RENEWAL_ALERT_DAYS) – mark submitted with a copy (`acc_bank_submissions`).
- **Due dates strip** (Accounts dashboard): new kinds MSME (amber from day 40), STOCK_STATEMENT, LIMIT_RENEWAL, ITC04, RECEIVABLE (−7), HOLD. Scheduler job **accounts-due-reminders** (09:05) lists items 3 days before / on the date / overdue (ACC_REMINDER_DAYS_BEFORE "3,0") – delivered only when its auto-send is switched on in `/admin/scheduler` (default OFF).
- **WP5 Galvaniser / job-work bills – `/accounts/bill-match`**: every T06 bill (party + bill no.) vs its challans. Galvaniser: OUT lots / IN lot links (black returned, galv received) / bill kg + amount on GALV_BILL_BASIS (GALV default, pending Puja), contract rate from the vendor rate contract; deductions = pick-up above the lot's contract zinc % + GALV_ZINC_LOSS_PCT (interim 0) and shortages once the lot has had no return for recon jw_wait_days (valued at GALV_SHORTAGE_RATE_PER_KG, pending → kg only). Job work: outside challans OUT / IN (pieces back OK, rejected pieces flagged). Result Matched / Difference (debit-note amount) / No receipt; accountant action Debit note / Accept / Explained (`acc_bill_match_actions`).
- **WP6 GST / TDS checks – `/accounts/statutory-checks`**: upload screens for GSTR-2B (Excel / CSV / portal JSON), Form 26AS and GST-TDS credit (`acc_stat_imports` + lines; a new upload replaces the period's earlier one); GST sales (T01) vs app dispatches; purchases (T05 + T06) vs 2B by supplier GSTIN + invoice no.; GST-TDS credit vs the split; TDS 26AS vs T09 receipts TDS; expected TDS we deduct under 194C / 194J / 194Q per party section (`acc_tds_party_sections`, thresholds / rates in settings); contractor bills (`acc_contractor_bills`) – approval blocked until the wage month's PF (+ ESI when CONTRACTOR_ESI_APPLICABLE) challans are recorded and PF / ESI registration + labour licence are valid in the vendor compliance documents (Admin override with reason, logged); ITC-04 1-year alerts (ITC04_RETURN_DAYS 365, ITC04_ALERT_DAYS 30) for galvanising lots, outside job-work challans and zinc issued (FIFO by actual pick-up).
- Shared files edited: `src/lib/navigation.ts` (4 entries), `src/modules/accounts/ui/kit.tsx` (tabs), `src/app/actions/accounts.ts` (ops), `src/lib/accounts/registers.ts` (DueItem kinds + tone), `src/app/(ops)/accounts/page.tsx` (chip colours), payments / banking pages (one section each), `src/modules/accounts/server/dashboard.ts`, `src/lib/scheduler/delivery.ts` + `src/modules/scheduler/server/jobs.ts` (new job), `src/lib/orderExec/ldCredit.ts` + `src/modules/orderExec/server/credit.ts` (−7 reminder).
- Test: `node --import tsx --test tests/accountsR3.test.ts`; open `/accounts/mapping`, `/accounts/receivables`, `/accounts/payments#msme`, `/accounts/banking#submissions`, `/accounts/bill-match`, `/accounts/statutory-checks`.

## 2026-12-02 r3 – Template partials (WP13 Ask Ceebuild leftovers, WP14 factory / office partials)

- **Migration `20261204000000_template_partials`** (additive): `tmpl_settings` (one row: galvanising lot prefix / start date, zinc vs norm tolerance 0.5 %, pick-up band 1.0 % points, own vehicle 2 trips / day, hourly escalation 15 / 60 min + Satya / Puja numbers, QC Email PDF auto-send OFF + recipients), `galv_lot_nos`, `galv_sample_markers`, `qc_email_sends`, `stores_indents`, `wc_month_snapshots`, `rm_receipt_nabl`; scheduler jobs `hourly-escalation` (*/5) and `wc-snapshot` (23:30). Settings card on `/factory/settings` (Admin).
- **WP13 Ask Ceebuild**: `@record` mentions (`@PO`, `@docket` / `@CEE-…`, `@mark`, `@lot` / `@G-nn`, `@vendor`, `@card`, `@indent`) with suggestions while typing; guided mode answers with read-only record cards, AI mode gets them as context (money only for money roles, no dockets for Production). Right-click menu: with nothing selected also "Read this page / Ask about this page"; long-press on phone / tablet opens the same menu.
- **FAC-01 galvanising**: lot no. G-nn auto series (lots table, challan list / header); hold point 4.1 checked when OUT items are typed on the challan page; zinc vs norm red above the setting; pick-up band flag; own vehicle max trips / day enforced; marker dot on the sampled pieces.
- **FAC-02 RM inward**: heat nos read by AI from the TC are filled into the inward lots without one ("Fill from TC" on Receipts & notes too); open-market purchase / NABL TC option per receipt + tile.
- **SAT-04 QC**: "QC summary (PDF)" (server-side) + "Email PDF" through the app mail helper – auto-send OFF = draft only (`qc_email_sends`).
- **SAT-05 open stock**: line-wise approval box for Puja on `/factory/from-stock` (ticked lines applied, rest rejected with remark).
- **FAC-03 stores**: stores indent register (tab "Stores indents (pending)", raise from the Reorder list net of open indents); "Pending indents" tile = open indents.
- **SAT-03 hourly**: escalation +15 min → Satya, +60 min → Puja (job `hourly-escalation`, once per slot / level; WhatsApp only with hourly auto-send ON).
- **MGT-01**: working-capital 6-month trend chart from month-end snapshots (`wc-snapshot`); budget vs actual, 13-week cash flow and leakage flags embedded.
- Shared files edited (additive): `src/components/ui/template/TemplateContextMenu.tsx`, `src/modules/scheduler/server/jobs.ts` (2 jobs), `src/modules/management/server/dashboard.ts` (snapshot merge), `src/modules/stores/server/galv.ts` + `inward.ts` (hooks), `src/modules/assistant/server/chat.ts`, `AssistantPanel.tsx`, `GalvLotsPage.tsx`, `QcPage.tsx`, the factory / management pages. ALIGNMENT_factory / office docs updated.
- Test: `node --import tsx --test tests/tmplPartials.test.ts`. After the migration: `/factory/galvanising` (G-nn), open an OUT challan and add items of an unreleased mark (blocked), an IN challan (marker dot), `/factory/rm-inward?tab=receipts`, `/factory/qc?order=<id>` → Email PDF (draft), `/factory/from-stock` as Admin, `/factory/stores?tab=indents`, `/management`, Ask Ceebuild "@po 45…", right-click empty space / long-press on a phone.
## 2026-12-02 r3 – Purchase extras, vendor GSTIN / documents grace, inspection nominations (GAPS WP7 / WP8 / WP9)

Migration `20261203220000_purchase_vendor_inspector` (additive): `vendor_rating_reviews`, `purchase_acceptance_rules` (seeded category defaults, amber = confirm), `purchase_receipt_checks`, `purchase_vendor_acks`, `purchase_cash_buys`, `vendor_suggestions`, `vendor_exclusions`, `vendor_gst_checks`, `vendor_doc_grace`, `inspection_inspectors`, `inspection_nominations`; exec_settings group Purchase (VENDOR_GRADE_A/B/C_MIN, VENDOR_RATING_WEIGHTS, DELIVERY_RISK_DAYS, SMALL_CASH_MAX_RS, EMERGENCY_APPROVAL_HOURS, VENDOR_SUGGEST_MAX), admin_settings VENDOR_DOCS_GRACE_DAYS (30), AI purposes `vendor_suggest`, `nomination_read` appended to `ai_allowed_purposes`.

- **WP7 Purchase extras** (`/planning/purchase` › new card "Purchase extras"; pure `src/lib/purchase/extras.ts`, server `src/modules/purchaseExtras`): *Deliveries* – vendor acknowledgement with committed / revised dates (reason, mode, ref, copy upload); due = revised > committed > required; risk LATE / AT RISK (due within DELIVERY_RISK_DAYS without ack, or after the order's delivery date) / SLIPPED; *receipt check* against the acceptance rule (excess / short %, length allowance, IS weight tolerance, TC mandatory, rate per PO), stored. *Emergency & small cash* – small cash up to SMALL_CASH_MAX_RS with mandatory bill photo; emergency purchase (reason) approved post-facto by Puja, red after EMERGENCY_APPROVAL_HOURS. *Vendor rating A–D* – factor scores from data (on-time, quantity, dimensions, TC, quality in use, price) → weighted score → A/B/C/D from settings; a D review puts the vendor ON_HOLD (logged). *Acceptance rules* per category + vendor-specific limits. *Monthly purchase MIS* (POs proposed / approved / value, on-time, rejection, approval time, by category, top vendors, emergency / cash). *New vendors (AI, Admin only)*: "Suggest" makes ONE call via `geminiJson` (purpose `vendor_suggest`, inside `guardedAiCall` – budget, ledger, cache); never automatic; no client names (refused); vendors in the master / excluded / previously rejected never suggested; RM only mill-authorised; GSTIN format + check digit; Approve = vendor master entry on probation with vendor approval PENDING; Exclude list.
- **WP8 Vendor approval** (`/admin/vendor-approval` › new card): GSTIN format + check digit (`src/lib/admin/gstin.ts`); manual "Verified on portal" step (legal / trade name, status typed from the GST portal + screenshot upload, no portal API) compared with the vendor master (PAN, state, name, status) – a mismatch or a wrong check digit blocks the PO; approval needs a portal-verified GSTIN and complete documents. One-time documents-pending grace (VENDOR_DOCS_GRACE_DAYS) – missing documents do not block the PO meanwhile ("documents pending"); "Put vendors with expired documents on hold" (expired, or still missing after the grace → ON_HOLD, logged). `listVendorApprovals` / `assertVendorApprovedForPo` apply the grace + GST reasons (signature unchanged).
- **WP9 Inspection nominations** (order › Inspection tab › "Inspection nominations"; `/quality/inspectors`; print `/nomination-print?id=`): agency / inspector from the nomination letter (uploaded – optional AI read, one guarded call, fills empty fields only, QC checks – or picked from the order mail thread) or entered by QC; source marked; inspector added once per agency to the register (visits, last visit); linking a call fills its inspector when empty (logged).
- Files: `/api/record-files/[bill|ack|gst|nomination]` (upload + open, role-checked).
- Shared files edited: `src/lib/navigation.ts` (1 entry), `src/modules/orders/ui/OrderPage.tsx` (1 line), `src/modules/admin/server/masters.ts` (grace + GST reasons), `src/modules/admin/server/settings.ts` (1 default), `src/modules/orderExec/ui/Pages.tsx` (1 note), `/planning/purchase` and `/admin/vendor-approval` page wrappers.
- Test: `node --import tsx --test tests/purchaseVendorInspector.test.ts`. After the migration: propose + approve a PO, add an acknowledgement with a revised date (risk), run a receipt check; save a small cash purchase without a bill (refused); review a vendor with low scores (D → on hold); vendor approval › GSTIN check › Verified on portal with a wrong state (mismatch, PO blocked); give grace to a vendor without PAN (PO allowed, "documents pending"); order › Inspection › + nomination (QC entry) → `/quality/inspectors`, print.
## 2026-12-02 r3 – Bank / BG / LC charges in order profit, "Cut – not assigned" ageing + scrap with approval, vendor approval on PO

- **Order profit includes bank / BG / LC charges and actual interest** (banking mail 01-12 19:33, WP3): `src/modules/finance/server/profit.ts` reads the `acc_bank_charges` allocated to the order (own order, else the BG / LC instrument's order; `bankChargeRowsByOrder` in `src/modules/accounts/server/banking.ts`). Two new cost heads: "Bank / BG / LC charges" (BG commission, LC, processing, other) and "Actual interest / discounting" (INTEREST, DISCOUNT_INTEREST, BOE_DISCOUNT). Actual interest booked to the order replaces the same amount of the notional INTEREST_PCT interest (no double count; note on the Interest head). Every charge is a drill item linking to `/accounts/banking?charge=<id>#charge-<id>` (row highlighted, kept on the list even if older than the last 300). Shown on the order's Financial status (heads table), `/finance/orders/[id]`, the finance overview (new column "Bank / BG / LC") and in the roll-ups / month trend through the actual cost.
- **Satya stock – "Cut – not assigned" ageing** (stock mail 01-12 19:45, WP6): cut pieces (`cut_piece_stock`) and free store offcuts show their age in days on `/factory/summary`; over `CUT_UNASSIGNED_FLAG_DAYS` (new `satya_settings` row, default 30, Admin-editable) the row is flagged "decide reuse or scrap", with an amber banner that filters to those rows. Home cockpit action **"Decide: reuse or scrap"** (one line with rows / pcs / oldest date; rows already sent for scrap are left out). Row action **Scrap** → approval request `STOCK_SCRAP` (Puja); on approval the pieces leave the stock row and one `scrap_entries` row (source STOCK_SCRAP, kg from Section Master) is booked; edit_logs on both. Square bar rows are refused (`assertNotKeyway`, shown as "Keyway bin (G.M. Dalui)").
- **No PO without vendor approval**: `assertVendorApprovedForPo` now runs when a purchase proposal (PO) is created and again when Puja approves it; approving a PO on a vendor not in the Vendor Master is refused. Legacy ERP PO lines are imported as-is (not created in the app).
- Migration `20261203170000_profit_charges_satya_age` (seed of the setting only). Shared files edited: `src/lib/approvalRequests.ts`, `src/modules/approvalRequests/server.ts`, `src/modules/cockpit/server/panels.ts` (one source), `src/app/(ops)/accounts/banking/page.tsx`.
- Test: `node --import tsx --test tests/profitChargesSatyaAge.test.ts`; then add a BG commission with the PO on Accounts → Banking and open the order's Financial status.
## 2026-12-02 r3 – Expected completion date history, revised date told to the client, inspection "Call due" from projected readiness

- **Migration `20261203160000_completion_history_call_due`** (additive): `order_forecast_history` (one row per order / delivery lot per day: due, expected date, slip, risk status, causing stage, projected inspection readiness from / to + basis), `order_revised_dates` (revised date given to the client: lot, date, informed on, forecast / due at the time, ref mail, told to, remarks, who; soft delete), `completion_date_settings` (seeded: factory lead 20 / 25 days, call due from projection ON, snapshot valid 3 days, history 120 days, smallest shift 1 day) and the scheduler job `completion-forecast-snapshot` (23:30 IST, writes history only, auto_send OFF).
- **Daily snapshot** (`src/modules/cockpit/server/completionHistory.ts`, registered in `src/modules/scheduler/server/jobs.ts`): the Home-cockpit forecast (`deliveriesAtRisk`, now with an optional `includeNoDue`) for every open order / lot, upserted per day (re-runs overwrite the day).
- **Order Overview** (`CompletionDateHistory` under the ORD-01 tiles): per lot the expected date vs due, slip and stage, a step chart and list of the days the date moved, the revised dates told to the client, and "Revised date told to client" (orders.edit; edit_logs). A told date that is on / after the forecast closes the cockpit action "inform client of revised date" (`panels.ts`); it re-opens when the forecast slips past it. RM-stage risks still show "Expedite RM".
- **Inspection "Call due" from projected readiness** (`src/lib/cockpit/readiness.ts`): readiness = RM date (supplier / Aanchal promised date, else default RM lead) + factory lead min–max days; with RM in, the end of the stage before inspection in the forecast; no inspection stage left = no projection. `INSP_CALL_DUE` (`overview/server/flags.ts`) now also fires when the latest snapshot's readiness − the order's lead days has come and the order has no open call (switch + staleness in settings). The Inspection tab shows the projected readiness and the call-due date; a new call is pre-filled with it (server fallback = latest snapshot).
- **Settings**: Admin › Planning Settings › "Expected completion & inspection readiness".
- Shared files edited (additive): `orders/ui/OrderOverviewTiles.tsx` (renders the history), `cockpit/server/deliveries.ts` (opt), `cockpit/server/panels.ts` (filter), `overview/server/flags.ts` (INSP_CALL_DUE branch), `inspection/server/calls.ts`, `inspection/types.ts`, `inspection/ui/InspectionCallsPanel.tsx`, `admin/planning/page.tsx`, `scheduler/server/jobs.ts`.
- Test: `node --import tsx --test tests/completionReadiness.test.ts`; after the migration run the job once from `/admin/scheduler` and open an order's Overview / Inspection tab.
## 2026-12-02 r3 – Item / BOM master, pre-approved drawing options on every enquiry, enquiries page completion

- **Migration `20261203190000_item_master_enquiries`** (additive): `enquiry_item_settings` (one row, seeded: item code prefix ITM / 5 digits, likely-match 60 % name / 3 % weight, option weight difference 5 %, enquiry Drive folders OFF, Drive root "Ceebuild Enquiries", Laser group value "Laser", Laser mail domains blank – pending from Puja), `utility_drawing_rules` (seeded SBPDCL – Bihar, KESCo – Uttar Pradesh mandatory), `bom_items` + `bom_item_revisions` + `bom_item_uses` + `bom_item_order_revs` (structure-level item master; the legacy `item_master` mark master is untouched), `enquiry_drawing_choices`, `enquiry_meta`; `party_master.party_group`.
- **Item / BOM master** (`/costing/items`, `/costing/items/:id`; Masters › Item / BOM Master; ADM-00 "Items/BOM" now links here): a confirmed docket BOM enters the master once with an item code (Rev 0). Exact duplicates (same name key + type + utility, or the identical BOM) are refused; likely matches (similar name / same type within the set-weight %) are shown – use the existing item or give the reason. New revisions only from an APPROVED library drawing or an approved revision (confirmed BOM + approval ref), with the line-by-line change comparison and weight delta; before a revision every running order is pinned to the revision it is on; only an Admin (Puja) moves an order to another revision. Every change in `edit_logs`. Pure rules: `src/lib/itemMaster/rules.ts`.
- **State-specific mandatory utilities**: panel on `/admin/drawings` (Admin edits). Such a utility's enquiries list only its own approved drawings.
- **Draft offer page** (`/costing/enquiries/:id/offer`): "Pre-approved drawing options" per item – drawing / rev, item code, match level, approval ref, BOM wt per set, marks, orders supplied, complaints, rough cost per set at today's Costing Master rates (RM + fab + GI for HDG; money roles), differences from the enquiry. "Use this" copies the drawing BOM onto the item (same `createBomFromDrawing` as the costing page) and records the choice; "None fits – new BOM"; mandatory utility without a drawing → red flag, "Quote subject to approval" / "Regret" with a note.
- **Enquiries page** (`/costing/enquiries`): period filter, Include / Exclude Laser, stage tiles Received → BOM / drawing → Costing → Approval → Offer sent → Follow-up → Won → Lost, party-wise summary (enquiries, offers, won, MT and value enquired → converted, conversion % by no. / qty / value, average VA (red < 8 %), main lost reason), "Laser (group)" by party group, name pattern or Laser mail domain, expandable to its enquiries with end client; overall state-wise view; party click → state-wise summary + list with docket, date, state (district / site, editable – stored per enquiry, the docket's billing state is not touched), end client, finish, qty, value, stage, offer date, VA %, result.
- **Party group** on the Customer master (`/admin/customers`, Admin edits, logged): "Laser" (enquiry_item_settings.laser_group_name) clubs the party into "Laser (group)".
- **Drive folder per enquiry** (anyone with link – editor): "Make Drive folder" asks the n8n webhook `enquiry-drive-folder` (same pattern as `order-drive-folders`; only when `enquiry_drive_enabled`), callback `/api/n8n/enquiry-drive-folder`; when the order's Drive folders are created (existing order callback) the won enquiry's folder is moved under the order folder (also a manual button). The n8n workflow itself still has to be built.
- Shared files edited: `src/lib/navigation.ts` (1 entry), `src/lib/auth/permissions.ts` (1 nav cap), `src/lib/ui/officeTemplates.ts` (Items/BOM link), `src/modules/orderExec/server/drive.ts` (move hook), `src/modules/vendor/{server/customers.ts,ui/CustomersPage.tsx}` (party group column), `prisma/schema.prisma` PartyMaster (+ `partyGroup`).
- Test: `node --import tsx --test tests/itemMasterEnquiries.test.ts` (n8n call mocked); open `/costing/items`, `/admin/drawings`, `/costing/enquiries?from=2026-11-01&laser=exclude`, a draft offer.
## 2026-12-02 r3 – Logistics extras (WP11) + lead intake / social publishing settings (WP12)

- Migration `20261203230000_logistics_leads` (additive): `vehicle_trip_logs`, `dispatch_tracking_ext`, `transporter_bills`, `transporter_bill_lines`, `lead_sources`, `lead_intakes`, `social_channels`, `social_publish_attempts`; exec_settings (group Logistics) DETENTION_FREE_HOURS 24 / DETENTION_RATE_PER_DAY 0 (both pending input), LONG_HAUL_MIN_DAYS 2, DELAY_ALERT_DAYS 1, TRANSPORTER_BILL_TOL_PCT 1, TRANSPORTER_BILL_TOL_RS 100; scheduled job `lead-pull` registered DISABLED; `dispatch-tracking` job gets the cockpit-digest recipients for delay alerts (its auto_send stays OFF).
- **Logistics (WP11, `/logistics` and the order Dispatch tab)** – pure `src/lib/orderExec/logisticsExtras.ts`, server `src/modules/orderExec/server/logisticsExtras.ts`, UI `LogisticsExtras.tsx` (mounted in `LogisticsPanel`), actions `src/app/actions/logisticsExtras.ts`, upload `/api/logistics/upload` (S3 `logistics/`):
  - Gate arrival / loading start / loading done / gate out per vehicle indent; detention = hours beyond the free hours, per started day × rate; changed detention needs Puja's approval again; only approved detention counts on the transporter bill.
  - Truck photo at loading (camera on phones), several per trip.
  - Daily run (`trackingDaily`, scheduler `dispatch-tracking` / n8n): daily update mail only on long hauls (dispatch → first ETA ≥ LONG_HAUL_MIN_DAYS), delay alert once per slipped / passed ETA (internal – delivered by the scheduler when the job's auto-send is ON), POD request mail on the ETA day. Consignee mails still follow TRACKING_MAIL_AUTO_SEND (default drafts).
  - POD: date + packages received + copy; fewer packages than dispatched opens a complaint (Complaints register, source TRANSPORTER, ref dispatch_tracking) once; tracking marked DELIVERED.
  - Transporter bills: bill + trip lines (LR no., else vehicle no. + trip date ± 1 day) matched to the approved vehicle indent (approved quote + approved detention, tolerance the higher of % / Rs) → MATCHED / VARIANCE / NO_TRIP / DUPLICATE (trip already billed) / NOT_APPROVED; a difference is accepted only by Puja with a reason; the bill is passed only when every line matches or is accepted. Board badges: delayed dispatches, hired trips done without a bill.
- **Leads (WP12, `/growth/leads`)** – pure `src/lib/growth/leads.ts`, server `src/modules/growth/server/leads.ts`:
  - IndiaMART Lead Manager Pull API (CRM listing v2, `glusr_crm_key`, max 7-day window) and TradeIndia My Inquiry API, keys only from env (`INDIAMART_CRM_KEY`; `TRADEINDIA_USER_ID` / `TRADEINDIA_PROFILE_ID` / `TRADEINDIA_KEY`); a source runs only when its key is set AND it is switched on (default OFF). Scheduler job `lead-pull` (registered disabled) / "Pull now" (Admin) / n8n `{action:"pull"}`.
  - Website form: `POST /api/n8n/lead-intake` with header `x-lead-key` = env `WEBSITE_LEAD_KEY` (or n8n's key); utm source / campaign kept (tracked link `post-<id>` → social post).
  - Each lead (idempotent by source + id) becomes an Enquiry: `enquiry_intakes` BACKLOG row `lead:<SOURCE>:<id>`, subject `[IndiaMART] …`, `extracted.source` – the docket number only on Admin approval as for mails. Same mobile / e-mail within 7 days = DUPLICATE. Ignore needs a reason. Weekly channel stats tile from the real lead rows.
  - Social publishing stays stubbed: `social_channels` settings (account id + the NAME of the token env variable, daily limit, on / off) on the same page; the publish queue now logs per post why it was not sent (global switch off / channel off / not configured / daily limit / integration not built) in `social_publish_attempts`.
- Shared files touched (additive): `src/lib/orderExec/settings.ts` (6 defaults), `src/lib/scheduler/delivery.ts` (dispatch-tracking deliverable), `src/modules/scheduler/server/jobs.ts` (lead-pull), `src/modules/orderExec/server/logistics.ts` (`trackingDaily` delegates), `LogisticsPanel.tsx` (mount + one rule line), `src/modules/growth/server/social.ts` (`runPublishQueue`, channel settings), `src/modules/growth/ui/parts.tsx` (Leads tab).
- Test: `node --import tsx --test tests/logisticsLeads.test.ts`. After the migration: on `/logistics` enter gate times and a photo on an indent, save a POD with fewer packages (complaint appears), enter a transporter bill with an LR of a done trip; on `/growth/leads` the sources show "key not set" until the env keys exist.

## 2026-12-02 r2 – All 18 Tally reports in the app + Tally data coverage

- **Tally: the other 11 reports** (migration `20261203110000_tally_all_reports`): new read-only tables `tl_po_lines` (T02), `tl_po_outstanding` (T02O, snapshot of the sync tool's view), `tl_grn` (T03), `tl_dr_cr_notes` (T04), `tl_delivery_note` (T07), `tl_so_lines` (T08), `tl_so_outstanding` (T08O), `tl_jobwork_movement` (T12), `tl_stock` (T13 book stock snapshot, qty only), `tl_scrap_sales` (T15), `tl_ledger_master` (T16, GSTIN / PAN, never bank details), `tl_stock_item_master` (T17), `tl_eway` (T18), plus `tl_report_notes` (seeded reasons: no vouchers before 01-04-2026 – FY 2025-26 not in this Tally company; GRN 0 – Receipt Notes not used in Tally; job-work movement 0 – no Material Out / In vouchers). `TALLY_REPORTS` now has 20 definitions covering Puja's T01–T18 (`spec` = her number; app T01 / T05 / T06 = her T06 / T01 / T05), kinds VOUCHER (GUID + line, from 01-04-2025, update only on a higher ALTERID), SNAPSHOT (as-on date + keys) and MASTER (by name, rewritten only when a value changes). Same importer, same logged runs, nothing deleted, forbidden reports still refused.
  - `scripts/tally_from_sqlite.ts <ceebuild_tally.db> [--apply] [--only T13,T18]` loads all of them (mapping in `src/lib/finance/tallySyncMap.ts`); the PO / SO outstanding views take the date of the last successful sync run; an empty sync table is logged as a 0-row run. Read-only mapping check against the 02-12 sync DB: T02 421, T02O 269, T03 0, T04 89, T07 327, T08 156, T08O 62, T12 0, T13 786, T15 22, T16 472, T17 786, T18 172 rows, 0 rejected. **Not yet loaded into the app DB** – run the migration, then the script with `--apply`.
  - **`/finance/tally-coverage`** (Masters & Admin › Finance, money roles): per report code – Puja's no., label, app table, sync table, rows, from / to, last load run, state loaded / partial (amber, vouchers start after April 2025) / missing (red, with the reason).
  - Read-only Tally displays: Receivables – "Billed / collected per order (Tally)" (T01 by buyer order + T09 against those invoices + latest T10, linked to the app order by PO no.); Purchase – "Purchase orders outstanding (Tally)" (T02O, rates only with money.view); Stores – new tab "Tally book stock" (T13); Inspection, DI & Dispatch – "E-way bills / e-invoices (Tally)" (T18, counts of invoices without e-way bill no. / IRN; billing roles). Each shows "Tally Tnn not loaded" until loaded.
  - Shared files edited: `src/lib/navigation.ts` (1 entry), `src/app/(ops)/stores/page.tsx` (tab), purchase / execution / receivables page wrappers; `src/modules/finance/server/tallyImport.ts` + `voucher.ts` generalised for keys / masters.
  - Test: `node --import tsx --test tests/tallySyncMap.test.ts tests/finance.test.ts`.
## 2026-12-02 (r2) – Office screens aligned with Puja's UI templates rev 1

- **Template routes**: `/orders/:id/setup` (ORD-02, own page with breadcrumb / Back), `/logistics` (LOG-01), `/approvals` (APR-01). Old `/execution/logistics` and `/home/approvals` redirect (query kept); sidebar, queue links, form actions and AuditPage point to the new routes; `/approvals` needs approvals.view.
- **common_ui components** (`src/components/ui/template/*`, pure helpers `src/lib/ui/template.ts`): `TemplateTiles` (label, count, kg/MT, Rs in lakh for money roles; click filters, breadcrumb, Back), `TemplateTable` (search, column filters, sort, Export Excel, sticky header, row action at the end, row colours), `PageHelp` (Help + Report issue – mounted in `OpsShell` on every page; texts in `src/lib/ui/pageHelp.ts`), `TemplateContextMenu` (right-click: Read aloud / Ask about this / Explain this figure / Copy with source; Shift+right-click keeps the browser menu).
- **ORD-01**: order page has the template's 9 tabs (Overview | Financial status | Documents | Indents | Production | Inspection plan | Dispatch & billing | Pending | Mail threads); Overview tiles: progress % with MT, expected completion, LD exposure (money roles), approval register (docs pending client approval).
- **ORD-02**: "AI check" column (`aiCheck`), template column names, "LD clause captured", "Compile deviation letter"; `/orders/setup` list with review-state tiles + template table.
- **LOG-01**: movement tiles + template table with the template fields (new "Puja approval" column), dispatch rules card.
- **ACC-01**: Due dates strip chips GST / TDS / PF-ESI / e-way / LC-BOE / BG expiry / loan EMI (click filters), template tab row, Rs in lakh on tiles, To bill as template table.
- **PIN-01**: table with the 9 template columns (was cards), status + overdue tiles.
- **APR-01**: template columns incl. "What is held up" and "Escalates at" (tier escalation hours added to the queue item), Return wording, tiles by source / escalated.
- **GRO-01**: tile names as in the template, separate Utilisation tile. **MGT-01**: template strip (Sales MTD/YTD, Contribution, EBITDA, Net profit, Cash, Order book MT/Rs/months) + links to budget / cash flow / leakage. **ADM-00**: the template's 24 admin links in order. **ADM-01**: template columns incl. response time, device, AI questions and AI cost (assistant tables). **BOT-01**: camera, screenshot and paste inputs.
- Per-screen status: `docs/ui-templates/ALIGNMENT_office.md` (not done: PIN-01 accepted value → linked setting, BOT-01 @record, MGT-01 working-capital trend / embedded budget-cashflow-leakage). No migration.
- Test: `node --import tsx --test tests/officeTemplates.test.ts tests/uxSimplify.test.ts`; open `/orders/<id>`, `/orders/<id>/setup`, `/logistics`, `/approvals`, `/home/pending-inputs`, `/accounts`, `/admin`, `/admin/usage`; right-click a figure; Help / Report issue at the top right.
## 2026-12-03 – ACC-02 LC / BG documentation for banker (Puja 02-12-2026)

- **`/accounts/lc-bg`** (Accounts › Banking area; tabs LCs | LC bills | BG requests | BG register | Banker contacts | Submissions log; migration `20261203120000_lc_bg_banker_docs`: `acc_banker_contacts`, `acc_lcs`, `acc_lc_bills`, `acc_bg_requests`, `acc_instrument_amendments`, `acc_bank_submissions`, `acc_ai_cache`; acc_settings + approval_matrix rows seeded). Pure logic `src/lib/accounts/lcbg.ts`, server `src/modules/accounts/server/lcbg.ts` / `lcbgPdf.ts` / `lcbgGate.ts`, actions `src/app/actions/lcbg.ts`.
  - **LC**: upload the LC copy (S3) → AI reads LC no., banks, amount / tolerance, expiry, last shipment, presentation, usance, partial shipment, exact beneficiary / applicant, documents required, special clauses into the checklist – one call per file, cached by SHA-256 in `acc_ai_cache` (fills empty fields only; manual entry always possible; "confirm" records who checked). Each LC is kept in the banking register (`acc_bank_instruments` LC_RECEIVED). Amendment / extension requests (letter PDF, steps, received = new terms applied + logged).
  - **Dispatch gate**: an LC order cannot be dispatched (dispatch register `addDispatch`) or get a vehicle assigned (`updateVehicleIndent` ASSIGNED / DONE) while the LC is expired, past the last shipment date or short of balance (amount + tolerance − bills drawn) – message asks for the amendment / extension first.
  - **LC bills**: pack auto-compiled per dispatch (BOE + covering letter made by the app; invoice, packing list, LR, e-way bill from the registers; DCC / MDCC from QA F-06; POD from tracking; ITC only if the LC asks, weighbridge only for actual-weight billing, POD if required; missing red; uploads per document). PDFs via pdf-lib, Ceebuild name / logo only (`/api/accounts/lc-bg/<bill-pack|boe|covering|bg-pack|bg-application|bg-release|amendment>/<id>`). Discrepancy check: rules first (names exactly as LC, amount vs balance / tolerance and invoice, partial shipment, shipment / presentation / expiry dates, document list, LC no. + signature ticks); AI only for the free-text clauses, one lite call per pack, cached. Then Puja approves in the approval queue (`submitForApproval`, source `lcbg`, decision read with `queueItemDecision`) → send to banker (mail **draft only**, `LCBG_MAIL_AUTO_SEND` 0) or hand delivery → acknowledgement upload. Tracking submitted > scrutiny > discrepancy > accepted (BOE) > due > realised / discounted with alerts (presentation deadline, discrepancy, BOE acceptance, maturity). Acceptance creates the BOE row in `acc_bank_instruments` (13-week cash flow inflow on the due date, order's receivable not counted twice); realisation / discounting records a `collections` row against the invoice (mode LC, receivables), marks the BOE funded, discount charges into `acc_bank_charges`.
  - **BG**: request (PBG / ABG / EMD, order, amount, validity, claim period, beneficiary, purpose, client format from the order documents or upload) → banker pack PDF (application letter, format, PO / LOA, margin / limit, authority letter) → Puja's approval → banker → BG issued (creates `acc_bank_instruments` + `order_securities` rows) → copy to client → alerts 60 / 30 / 15 days before expiry (`BG_ALERT_DAYS`) → extension / amendment flow → release date: release letter + original to the bank → cancelled, limit freed (instrument / security RELEASED).
  - **Common**: banker contacts (no account numbers – checked), every submission logged with acknowledgement and pending documents; job `runLcBgJobs` (n8n `POST /api/n8n/lcbg-jobs`): queue decisions, accepted → due, no bank response after `BANK_RESPONSE_ESCALATE_WD` (2) working days → escalated to Puja once, BG alerts once per threshold, release dates. Home tile "LC bills / BG actions due" (money roles). AI wrapper `src/lib/accounts/ai.ts` (`accountsAiJson`, switch to `guardedAiCall` when `src/lib/ai/guard.ts` lands).
  - Test: `node --import tsx --test tests/lcbg.test.ts`. After the migration: add a banker contact, upload an LC copy for an order, confirm; try a dispatch after the LC expiry (blocked); start a bill from a dispatch, run the check, send to Puja, approve in `/home/approvals`, send to banker, upload the ack, accept / realise.
## 2026-12-03 – In-app scheduler (replaces n8n schedules) + AI spend guard

- **Follow-up – delivery from the app (n8n fully out of app-side jobs).** The scheduler now sends what n8n used to forward: cash alert, usage summary daily / weekly, enquiry reminders, cockpit digest, growth digest, approvals report, leakage summary, MIS headline (`src/lib/scheduler/delivery.ts` pure plan + `src/modules/scheduler/server/deliver.ts`): mail through the app's existing send-mail helper (`ceebuild-send-mail`, same as the offer summary / inspection mails, `mailGuard`), WhatsApp through the Evolution helper (env `EVOLUTION_API_KEY`). Each job has its own `scheduled_jobs.auto_send` (default OFF = "would send" in the run log) and recipients `mail_to` / `whatsapp_to` (seeded Puja's mail; MIS = "ADMINS" = all active Admin users; WhatsApp numbers pending Puja's mobile), editable on `/admin/scheduler`. Only something to say is sent (red cash weeks, enquiries needing action, items due, a month with approvals / flags; MIS only when locked with approved commentary). Cash alert also goes when the Accounts CASH_ALERT_AUTO_SEND = 1. Scrap note: the scheduler WhatsApps the Hindi text to the MD (no text-to-speech helper exists, so no voice note) under the existing stores_settings.scrap_voice_auto_send (default OFF) and confirms the notice. The external "scrap voice note" row is gone; all these jobs are internal. Routes unchanged (calling a route returns the data, as before; only scheduler runs and Run now deliver). Nothing is sent under NODE_ENV=test / node --test. Tests: delivery plans + senders with mocks in `tests/aiGuardScheduler.test.ts`.

- **In-app scheduler** (migration `20261203100000_scheduler_ai_guard`: `scheduled_jobs`, `scheduled_job_runs`). `src/instrumentation.ts` starts `src/modules/scheduler/server/runner.ts` on the nodejs runtime only when env **SCHEDULER_ENABLED=1** (never in dev / tests). Every 30 s it checks the minutes since the last pass; each enabled job whose cron (5 fields, **IST**, `src/lib/scheduler/cron.ts`, no new dependency) matches is run once – the run row (unique `job_key + slot`) is the lock, so two containers never run the same slot. Jobs = the same functions the `/api/n8n/*` routes call (`src/modules/scheduler/server/jobs.ts`; routes unchanged for manual / n8n triggers, growth-daily logic moved to `src/modules/growth/server/daily.ts`): hourly-check, production-triggers, approval-escalations, vendor-reminders, wa-outbox, calibration-due, leakage-checks, growth-daily, usage-summary daily / weekly, cash-alert, collection-reminders, enquiry-reminders, cockpit-digest, scrap-voice (read-only check), pending-input-reminders, inspection-reminders, dispatch-tracking (daily), offer-daily-summary, powerbi-extract, approvals-report, leakage-summary, mis-monthly (5th). Outbound sends keep their own auto-send flags (default OFF). Jobs that need Gmail / Drive / the MySQL mail archive / Gemini through n8n / sheets / TTS are listed as EXTERNAL rows (stay on n8n): PO / enquiry / order mails, approval register, inspection reply, Drive folders, RM rate, ERP / Tally import, tender awards, sync failure, leakage reading, WhatsApp relay.
  - `/admin/scheduler` (Admin; Masters & Admin › Admin): jobs with schedule (editable, validated), on / off, next run, last run / status / error / result, **Run now** (works with the env switch off), last 100 runs. Changes in edit_logs.
  - **Server**: add `SCHEDULER_ENABLED=1` to `.env.production`, switch OFF the n8n schedules of the app jobs listed above (keep the external ones), restart the container. Results that n8n used to forward are now sent by the app (see the follow-up above).
- **AI spend guard** (`src/lib/ai/guard.ts` pure + `src/modules/aiGuard`; tables `ai_calls`, `ai_call_cache`, `ai_guard_settings`, `ai_guard_state`, `ai_guard_alerts`). Every AI call goes through `guardedAiCall({ purpose, provider, model, cacheKey, estCostInr }, fn)`: `geminiJson` (PO extract, drawing / BOM-check capture, BOM-check explanation, TC reading), all Groq calls via the new `groqChat()` (categorize, explain, explain/ask, structural, costing BOM extract), Ask Ceebuild's Claude tool loop (each Messages call), OpenAI poster requests. Gemini answers n8n got itself (`parseGeminiAnswer`: PO / enquiry / order mails) are logged as EXTERNAL and count against the budget.
  - (a) same purpose + input hash within `ai_cache_hours` (24) returns the stored answer; (b) one ledger `ai_calls` (provider, model, purpose, tokens, cost USD / Rs via `usd_inr` 85 and the per-model `ai_price_table`, user, page); (c) `ai_budget_inr` 500 per IST calendar month – at the budget ALL AI calls pause ("AI paused – budget reached", a UserError; the n8n feeds `/api/n8n/po-mails`, `enquiry-mails`, `order-mails` return no mails and "read now" / "check mails now" are refused) until an Admin resumes (over budget = allowed for the rest of that month) or raises the budget; a budget pause ends by itself in the new month; (d) anomalies: > `ai_burst_max_per_hour` (30) calls in an hour, the same purpose + input refused > `ai_refusal_max` (5) times in an hour, a purpose not in `ai_allowed_purposes` – flagged on the call and alerted; (e) WhatsApp alerts through the Evolution helper (`EVOLUTION_API_KEY` from env) to `ai_alert_whatsapp` (919123835780) at 80 %, at the pause and on anomalies, one per event (`ai_guard_alerts.event_key` unique), logged with send status; this owner alert ignores the modules' auto-send switches but never sends under NODE_ENV=test / node --test.
  - `/admin/ai-guard` (Admin): month spend vs budget bar, paused state, Resume / Pause (with reason), spend by purpose / provider / user, settings (edit_logs), alert log, latest 100 calls. The older per-feature caps (Ask Ceebuild `assistant_spend_ledger`, poster `ai_spend_ledger`) stay as they were.
- Shared files edited: `src/lib/navigation.ts` (2 entries), `src/lib/auth/permissions.ts` (2 routes), `src/lib/admin/registry.ts` (2 entries), `src/lib/gemini.ts`, `src/lib/groqHelper.ts`, `.env.example`.
- Test: `node --import tsx --test tests/aiGuardScheduler.test.ts` (budget / pause / dedupe / anomaly with mocks, cron in IST). After the migration: open `/admin/scheduler` → Run now "leakage-checks"; open `/admin/ai-guard`, set the budget to 1, make one AI call (e.g. Ask about this) → pause + alert row; Resume.
## 2026-12-02 (r2) – Factory / quality screens aligned with Puja's UI templates (SAT-01..06, FAC-01..05, QA-01)

- **Template routes** (old routes redirect, query kept; sidebar points to the new ones; Production lands on /factory/summary): SAT-01 /factory/summary (was /production/summary), SAT-02 /factory/production (/production/stages), SAT-03 /factory/entry (/factory/hourly), SAT-04 /factory/qc (/production/qc), SAT-05 /factory/from-stock (/production/open-stock), SAT-06 /factory/rework (/production/rework), FAC-01 /factory/galvanising (+ /challans; was /execution/galvanising), FAC-02 /factory/rm-inward (/stores/inward), FAC-03 /factory/stores (/stores), FAC-04 /factory/maintenance, FAC-05 /factory/scrap (/stores/scrap), QA-01 /quality/lab (/production/instruments). Route list + help text: `src/lib/ui/factoryScreens.ts`.
- **Shared template components** for every builder (`src/components/ui/template/*`, pure rules in `src/lib/ui/template.ts`): `TemplateTable` (search, column filters, sort, Export Excel via xlsx, sticky header, row action at row end, optional tiles that filter with breadcrumb + Back; works from server pages), `TemplateTiles` (label + kg / MT + Rs lakh for money roles + count), `TemplateBreadcrumb`, `TemplateHeader` / `PageHelp` / `ReportIssueButton` (Help how-to; Report issue opens the Ask Ceebuild Report tab via `ceebuild:report-issue`), `StatusPill` (ok green / due amber / blocked red / info blue), `DrawingLink` (in-app part drawing of a mark).
- **SAT-03**: card no. dropdown of the machine's open stage cards, "No ongoing production" + reason (idle for every machine without an entry that hour), IS 2500 sample size shown after the qty (link to Random dimension checks), Running / Idle / Not entered tiles.
- **SAT-04**: QC overview (`src/modules/satya/server/qc.ts`): tiles checks due / done, NCRs open, TO BE ARRANGED flags, 4.1 awaiting, ready for offer; summary of checks (order, item, check, required, checked, pass, NCR, flag) and RM lots (heat, TC route, grade A/B/C, chemical, mechanical, status); prints `/qc-print?kind=itr|itc|f13&order=` (Ceebuild Company (P) Ltd.; client ITC only when every heat is clear, flags never printed; F-13 only checked lines); inspection call shown blocked while flags are open.
- **FAC-04**: job card columns as the template (planned time, start, end, time taken, efficiency), "Not done" + remark and a photo per line (migration `20261203140000_factory_ui_templates`: `maintenance_line_outcomes`).
- **QA-01**: template columns, tiles (calibrated / due / expired / awaiting Puja / certificate not matching), links to the lot test manual and lab checklist.
- SAT-01/02/05, SAT-06, FAC-01/02/03/05: see the checklist.
- Checklist per screen / template element: `docs/ui-templates/ALIGNMENT_factory.md`. Tests: `tests/uiTemplate.test.ts`.
- How to test: open each template route (and an old one – it redirects), click tiles (table filters, breadcrumb, Back), search / filter / sort / Export Excel, Help and Report issue; /factory/entry on a phone.
## 2026-12-03 – Drawing validation: generated GA / part drawings are internal production drawings (spec section 2)

- **Client approval setting on the GA** (`src/lib/fabdrawing/approvalDrawing.ts`, `approvalDrawings.ts`): the order set-up setting "Our drawings need client approval" (existing `order_setup.drawings_need_client_approval`) decides the print. No = the GA prints as "INTERNAL PRODUCTION DRAWING" without the "SUBMITTED FOR APPROVAL" stamp or the client approval box; Yes / not set = as before. Pure choice `gaPrintOptions` (`src/lib/drawingValidation/stamp.ts`).
- **Factory stamp on every generated part / GA PDF** (overlay when the PDF is opened: `/api/drawings/open`, `/api/generated-drawings/<id>`; stored files stay unstamped): "FOR FACTORY VALIDATION" until Satya validates, then "APPROVED FOR PRODUCTION – validated by <name>, <DD-MM-YYYY HH:mm>" + his remarks; superseded revisions "SUPERSEDED"; a GA still awaiting the client's approval shows "VALIDATED BY FACTORY – awaiting client approval". Batch part-drawing PDFs now store the page → mark map (`meta.pageMarks`) so each page carries its own mark's stamp.
- **`/factory/drawing-validation`** (Factory › Production cards, `src/modules/drawingValidation`): per order, each mark's current part drawing next to the client-approved sheet (and each GA next to its approved sheet), generated vs approved values (section, length, holes, bends), Validate (remarks) / take back, "Generate missing part drawings".
- **Gate**: no production card for a mark until its current drawing is validated and no client query is open on it (`markGates`, pure `src/lib/drawingValidation/gate.ts`). Daily Plan "Generate cards" skips such marks with a warning; "Release" is refused if a carded mark lost its validation. Admin override per mark (reason, logged in `drawing_gate_overrides` + edit_logs). Orders created before `GATE_FROM_DATE` (2026-12-03, settings table) are not held.
- **Route A** (internal): Satya's comment + optional values (section, length, holes "18@50", bends "90@300"); without values the comment is read by AI once (Gemini lite through `guardedAiCall`, cached by input hash in `drawing_ai_cache`). Rule checks against the approved drawing, the order BOM and the cutting plan (cut pieces, open cards); field-level before / after; Satya confirms → next revision letter (0 → A → B), drawn as a per-mark part drawing `CB/<docket>/PD/P-<mark>` Rev A, the mark's old drawing superseded, validation reset. Anything fixed by the approved drawing (section, length vs approved length ± `LENGTH_TOL_MM`, hole pattern / bends shown on it) is refused in Route A and moved to Route B (rules only, `classifyRoute`).
- **Route B** (client): open queries of an order consolidated into one letter (AI when > 1 point, cached; plain letter otherwise / AI off) → editable → "Send for Puja's approval" (controls `submitForApproval`, source `drawing_query`; applier registered, decisions taken elsewhere read back with `queueItemDecision`) → approved = draft on the order's mail thread (Drawings thread first), `QUERY_AUTO_SEND` off = never mailed, logged "would send"; marks "Clarification awaited" and blocked. Client reply pasted → AI suggests accepted / modified (values) / rejected per point → a person confirms each → next revision (or "rejected": drawing unchanged, validate again); letter resolved when every point is.
- Migration `20261203130000_drawing_validation`: `drawing_validation_settings` (seeded), `drawing_validations`, `drawing_change_requests`, `drawing_client_queries`, `drawing_ai_cache`, `drawing_gate_overrides`. Every step in edit_logs. Tests `tests/drawingValidation.test.ts` (gates, stamp choice, GA print, Route A vs B, rule checks, AI answer cleaning, reply mapping).
- How to test: set an order's "Our drawings need client approval" to No and generate its GA (Drawings tab) – no submitted stamp / approval box; open `/factory/drawing-validation?order=<id>`, generate part drawings, open a mark (stamp "FOR FACTORY VALIDATION"), Validate (stamp turns green); Daily Plan cards skip unvalidated marks of new orders.

## 2026-12-02 – Purchase split at 2 MT, Pending setup (M-list), legacy S5–S10 load, M16 retry

- **Freight on the whole docket despatch, automatic plain-section BOM, Claude key, Tally from the sync DB (Puja 02-12-2026).**
  - Full-truck tonnage per despatch (`src/lib/costing/calc.ts` `shipmentOtherKg`, `compute.ts` `docketOtherDespatchKg`): trucks are chosen for the despatch weight of ALL items of the docket (other items from their latest costing), and every item carries the same Rs/MT – a small item no longer pays a whole truck alone. The costing message shows "despatch of the whole docket (this item x MT + other items y MT)". CEE-000541: 65x12 Rs 83.12/kg (Rs 516.76/m), 50x6 Rs 86.39/kg (Rs 209.75/m), 25x6 Rs 87.32/kg (Rs 106.36/m), BOM check Approved – auto, prices applied.
  - Plain section supply BOM is automatic (`src/lib/costing/plainSection.ts`, `src/modules/costing/server/autoBom.ts`): opening the BOM page of an item that is just a rolled section sold per m / kg / MT ("GI Flat 65X12 mm") makes its BOM (1 m of the section, cutting only), adds the size to the RM purchase list if it has a standard kg/m (family rate, logged), runs the BOM check and saves the costing; the price is applied when the check passes. Fabricated items are untouched.
  - Ask Ceebuild AI mode reads `CLAUDE_API_KEY` (or `ANTHROPIC_API_KEY`) from the server's `.env.production`; `VAULT_KEY` added to `.env.example`.
  - `scripts/tally_from_sqlite.ts <ceebuild_tally.db> [--apply]`: loads the Tally sync tool's SQLite into the app's tl_* tables through the normal importer (tool tl_sales -> T01, tl_purchase -> T05, tl_jobwork_charges -> T06, tl_receipts -> T09, tl_stock_journal -> T14, receivables / payables -> T10 / T11; cancelled vouchers skipped, no bank fields). Loaded 02-12: 327 / 525 / 198 / 229 / 299 rows; T10 / T11 empty in the sync DB.
  - Merge of the 9 module branches (02-12): Ask Ceebuild's spend table renamed `assistant_spend_ledger` (growth keeps `ai_spend_ledger`); reserved column "similar" quoted; payable groups mapped to the finance names (GALV_JOBWORK / FAB_CONTRACTORS / TRANSPORTERS); admin index links point to the built routes; `scratch/`, `backups/` excluded from typecheck. All migrations 20261203010000-20261203090000 applied by hand 02-12 after a pg_dump backup.

- **CEE-000541 GI flats per running metre: BOM + rate (Puja 02-12-2026).** Plain section supply lines (description "plain supply") are now fabrication category CH_ANG (cutting only) in `classifyFab` – before, Flat 50x6 got the clamp rate and Flat 65x12 / 25x6 got no category, so they were not costed. Flat 65x12 (6.123 kg/m) and Flat 25x6 (1.18 kg/m) added to the RM purchase list (FLAT family rate 49.80). `scripts/docket541_plain_flats.ts` made BOMs #17-19 (1 m of section, HDG), BOM check run 5 Approved – auto, costings applied: 65x12 Rs 562.20/m, 50x6 Rs 271.06/m, 25x6 Rs 172.48/m (Assam, default VA). Open: freight is costed per item on its own truck (0.73-2.4 MT each), not on the docket's combined 4.45 MT, which raises the small items' Rs/kg.

- **Purchase split (rev 4 §5)**: per indent, a section totalling >= Planning Settings "Purchase split" (rm_split_min_kg, 2000 kg) keeps the normal routing (Aanchal if quoted, else Avirup); smaller sections are marked "Held – below 2 MT" (new Ordered-to kind HELD). When a later indent brings the section's cumulative requirement (held lines on open indents + this one) to 2 MT, all of it is routed to local purchase by "Below-split sections bought by" (rm_small_lot_purchaser, Pandeyji) and the earlier held lines are released (audit logged). Indent lines: amber notice + "Held – below 2 MT" filter. `src/lib/planning/supplierRouting.ts` `routeWithSplit`, tests/purchaseSplit.test.ts.
- **Pending setup (M-list)** (`/admin/setup`, Masters & Admin): M01–M22 from not_configured_M.json in `setup_items` (seed: `scripts/setup_items_seed.ts --apply`, insert-if-missing). Status = Admin's when set, else the app's auto check (rows loaded, rules active, counts – `src/lib/setupItems.ts`); owner, priority, target date, remarks editable (edit_logs). M21 / M22 data lines are Home cockpit follow-ups (flag after 2 working days).
- **Legacy S5, S6, S7, S8, S10 loaded as-is** (exported via the claude.ai Google Drive connector 02-12): lg_indent_domestic 917 / export 9 / trading 13 / lg_rm_ext 6; lg_ad_inout 2,978 / out 1,182 / pi 53 / consumption 324; lg_pbi_indent 240 / po 1,398 / freight 39,941; lg_master_rm 999 / fg 1,030 / section_wt 77 / consumables 59 (MASTER SFG tab is empty); lg_purchase_register 202. Manifest `scripts/legacy/sources.json` updated.
- **M03 weight difference rules D17 / D18 active**: S5 indent kg/m vs IS (section master) > 2 % – 323 of 427 comparable lines; order kg vs nos × length × IS kg/m > 2 % – 242 lines.
- **M16**: `scripts/legacy_download_files.ts --failed-reason "HTTP 500"` retries only those rows; the 7 job cards still return HTTP 500 from Drive (also not readable through the Drive connector).
## 2026-12-03

- **Management controls (spec 7D, 02-12-2026): approval queue + delegation of authority, pending inputs, audit trail & protection, leakage checks, follow-up categories** (migration `20261203060000_controls_approvals_audit_leakage`: `approval_matrix`, `approval_settings`, `approval_queue_items`, `approval_queue_state`, `approval_actions`, `approval_tokens`, `record_locks`, `unlock_requests`, `maker_checker_changes`, `sync_alerts`, `leakage_tolerances`, `leakage_flags`, `cycle_counts`, `pending_inputs` (26 lines seeded), `pending_input_comments`, `cockpit_followup_items`). Pure logic `src/lib/controls/*`, `src/lib/cockpit/followupCategory.ts`; server `src/modules/controls/server/*`; actions `src/app/actions/controls.ts`.
  - **Approval queue** (`/home/approvals`, Home): one list of every pending approval through an adapter registry (`registerApprovalSource`) – built-in: Production approval requests, BOM check "Pending – Puja", manual prices, held offers (open only), unlock requests, maker-checker changes, and generic items other modules post with `submitForApproval()` (read back with `queueItemDecision()`, or `registerQueueApplier()`); "Send something for approval" form for PO / payment plan / reassignment / credit / social post / capex. Approve / Reject in the queue runs the existing action (e.g. `decideApprovalRequest`, `decideBomCheck`, `reviewManualPrices`). Limits enforced against the matrix (`canDecide`: approver / backup of the covering tier or higher; tier without a linked login = Admin). "No PO splitting" card (same party, each PO under the lowest PO limit but together above it within `po_split_window_days`, app + ERP PO lines – starts once Puja sets the limits). Monthly approvals report (queue + decisions made on the source screens). Every decision in `approval_actions` + edit_logs.
  - **Approval matrix** (`/admin/approval-matrix`, Masters & Admin › Controls): type, value limit, approver, backup (with optional login link and WhatsApp), escalation hours; seeded rows for each type, Puja approver, backup "Deepakji" (social posts: Devesh Goel); purchase-executive and Satya PO limits seeded inactive "pending from Puja". Settings: "Puja away" (from / to, delegate), link validity, PO-split window, back-dated days, leakage reason days, reminder days, and the outbound switches (escalation WhatsApp, pending-input WhatsApp, sync-alert WhatsApp) – all default OFF.
  - **WhatsApp approval link** `/approve/<token>` (no login, single-use, expires): Approve / Reject one item; Admin "WhatsApp link" in the queue shows the link + message to share. `POST /api/n8n/approval-escalations` (hourly) escalates once to the backup / away delegate with a link; WhatsApp only when switched on, else `WOULD_SEND` + link in the response. `POST /api/n8n/approvals-report { month }`.
  - **Pending inputs** (`/home/pending-inputs`, Home): 26 lines from spec 7D (approval powers, management open lines, credit control, leakage, audit, inter-company, licences, assets, Ask Ceebuild, "pending inputs to add") + section 10 "Still needed"; owner / contact / due set by Puja, comment + attachment (S3) thread, Submit answer, Accept / Return (Admin), soft delete, add line. Reminders: button + `POST /api/n8n/pending-input-reminders` (WhatsApp only when switched on). There was no `src/modules/setupItems` in this branch – built new.
  - **Audit trail & protection** (`/admin/audit`): change-log viewer over edit_logs (table / record / user / text / date filters); record timeline for order (incl. lines, PO lines, documents, approval requests), invoice, vendor indent; record locks (`lockRecord`, helper `assertNotLocked(table, id)` for modules) + unlock request with reason → approval queue (type UNLOCK); maker-checker (`proposeChange` / `decideMakerChecker`, maker ≠ checker; generic apply only for whitelisted columns `party_master.gst_no / pan_no / payment_terms`, `cost_rates.value`, other tables recorded and modules may `registerMakerCheckerApplier`); back-dated entries > N days (production entries, galvanising challans, zinc issues); sync alerts from `POST /api/n8n/sync-failure { system, status, message }` with Acknowledge.
  - **Leakage & control checks** (`/admin/leakage`): tolerances table (12 checks, seeded with the 01-12 figures, "to confirm"); engine `runLeakageChecks` (button + `POST /api/n8n/leakage-checks`): zinc vs norm per galvanising lot, galvanising over-return, ERP PO rate vs previous rate; other checks via the reading form / `POST /api/n8n/leakage-reading`. Flag → responsible person + reason due (2 working days) → Reason → Puja Close / Escalate (to matrix LEAKAGE_ESCALATION). Monthly cycle count: 10 random store-stock items (stable pick per month), counted qty, difference flagged. Summary for MIS on the page and `POST /api/n8n/leakage-summary`.
  - **Follow-ups required** (Home cockpit): every line now has a category – Clients / Vendors / Receivable / Payable / Internal (filter chips with counts); "+ Add follow-up" for hand-added lines (vendor sub-type RM supplier / galvanizer / contractor / transporter / job worker) with "Mark received"; overdue Tally receivables also appear as Receivable follow-ups.
  - Permissions: `approvals.view` (not Production), `controls.view` (signed in); nav keys `approval-queue`, `pending-inputs`, `approval-matrix`, `audit`, `leakage`.
  - Test: `node --import tsx --test tests/controls.test.ts`. After the migration: open `/admin/approval-matrix`, `/home/approvals`, `/home/pending-inputs`, `/admin/audit`, `/admin/leakage`.
  - Open inputs: PO limits for the purchase executive and Satya, backups (Deepakji) and approver logins / WhatsApp numbers in the matrix; leakage tolerances, diesel / consumable norms; owners of the 26 pending inputs.
## 2026-12-03

- **Admin panel: index, users usage report + auto logout, digital assets & access vault, integrations, company / people / vendor approval, users & roles (admin-exempt, 2-step, same-day exit), asset register & capex** (spec 7C / 7D, Puja 01-12 / 02-12-2026; migration `20261203080000_admin_panel_usage_vault_assets`: `users.is_admin_exempt / exited_at / exit_reason`, `user_security`, `admin_settings`, `admin_exempt_people`, `user_activity`, `admin_tasks`, `company_profile`, `people`, `vendor_approvals`, `digital_assets`, `vault_reveal_log`, `integration_keys`, `fixed_assets`, `asset_verifications`, `asset_cost_entries`, `asset_disposals`, `capex_budgets`, `capex_proposals`; settings seeded, admin-exempt flag seeded by name / email – Puja, Minmoy, Deepak Goel, Devesh, Rakhi, never Amit).
  - `/admin` – single index of every master and register (static registry `src/lib/admin/registry.ts`; routes not built yet show a grey "coming" badge: group companies, brand template, credit limits, vendor registrations, approval matrix, budget, licences, insurance, maintenance – flip `live: true` when built, the test fails until then). Sidebar: Masters & Admin › Admin (index, Users, Usage, Asset Register, Capex).
  - `/admin/users` (Admin): role change (session ends), admin-exempt toggle (Amit Goel refused), "admin users" list with pending people to link, 2-step required per user / reset, **Staff exit** = login disabled now (session_version bumped), person EXITED, every digital asset the person owns / administers / logs into flagged "change password" + a task to the vault owner; new user with temporary password; tasks (assign / close) feeding the usage report. `/admin/settings`: IDLE_LOGOUT_MIN 30, IDLE_WARN_MIN 25, working days, VAULT_OWNER_EMAILS (only the vault owner can change it), TWO_STEP_ENFORCED, asset / capex / vendor settings ("pending" = management input).
  - Auto logout + usage beacon (`src/components/ActivityTracker.tsx` in the root layout, `/api/usage/me`, `POST /api/usage/beacon`, Viewer allowed in proxy): page views and a heartbeat with active / idle seconds; non-exempt users get a warning at 25 min and are signed out at 30 min (activity in any tab counts); before that the page's unsaved inputs are kept in localStorage (never passwords / codes) and offered as "Restore" after signing in again. Logins recorded at sign-in (credentials, Cloudflare, Google; never blocks login).
  - `/admin/usage` (Admin): per user logins, active vs idle, actions from the audit log (entries / approvals / uploads / prints / mails), top pages, tasks closed / assigned / overdue + avg close time, last seen, device; flags "no login on a working day", "overdue tasks", "never logged in". `POST /api/n8n/usage-summary?period=daily|weekly[&date=]` (x-api-key) returns subject + text + rows for n8n to send – the app sends nothing.
  - 2-step login (`/account/two-step`, `src/lib/admin/totp.ts`, RFC 6238, no new dependency): QR + key, confirm with a code; credentials sign-in then asks for the code (login page shows the field). Secret encrypted with VAULT_KEY. Google / Cloudflare sign-in rely on the Google account's own 2-step. Fails open only if `user_security` does not exist yet.
  - `/admin/digital-assets` (vault owner = Puja only, 404 for others): website / domain / hosting / DNS / email domain / apps / social / B2B / portals / API keys with link, login ID, owner, admins, 2FA phone / email, recovery, expiry / renewal date / cost, auto-renew; password only in `password_enc` (AES-256-GCM, env **VAULT_KEY**, 32 bytes hex / base64), masked, reveal logged in `vault_reveal_log` + edit_logs, auto-hidden after 30 s, export CSV without passwords. `/admin/integrations`: Claude / OpenAI / WhatsApp keys encrypted (last 4 shown, never revealed), monthly cap + alert %, spend this month; `getIntegrationKey(provider)` / `addIntegrationSpend()` in `src/modules/admin/server/vault.ts` for the Ask Ceebuild / poster modules.
  - `/admin/company` (company profile), `/admin/people` (employee master, login link, reports to, exit), `/admin/vendor-approval` (approve / reject / suspend with validity; required statutory documents from VENDOR_REQUIRED_DOCS, GST / PAN also from the vendor master; `assertVendorApprovedForPo(partyId)` in `src/modules/admin/server/masters.ts` for the purchase module – not yet wired into PO creation).
  - `/admin/assets`: asset register linked to the machine master and F-09 instruments (tag, invoice, cost, Tally FA ref, insurance ref), 12-month maintenance cost, breakdown hours (machine_breakdowns), kg processed (production entries × section kg/m), cost per MT, repair-or-replace flag (settings), yearly physical verification with photo (S3 upload), disposal request → approval by DISPOSAL_APPROVER_EMAILS (Puja). `/admin/capex`: proposals (need evidence, quotes, output gain, payback), approval 1 Puja + approval 2 Deepakji (email pending → an Admin records his decision "on behalf", logged), budget per FY with over-budget check, commissioning links the asset, 6-month actual vs promised review.
  - Test: `node --import tsx --test tests/adminPanel.test.ts`. Manual: set VAULT_KEY (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), apply the migration, sign in as a non-exempt user, idle 25 min → warning; as Puja open /admin/digital-assets, add an account with a password, reveal (log row).
  - Open inputs: names / login emails of Deepak Goel, Devesh Goel, Rakhi ma'am and other Goel family (pending rows in `admin_exempt_people`); Deepakji's login email (CAPEX_APPROVER2_EMAIL); asset value threshold; repair-or-replace limits; whether 2-step is enforced; vendor required documents list; capex budget per FY; VAULT_KEY on the server; Ceebuild website / domain / account details to enter. Not done: server-side idle enforcement (the 12 h JWT stays; logout is client-side), "missed hourly entries" flag (hourly entry not built), PM / insurance / licence registers (other modules).
## 2026-12-03

- **Satya's production-role app (spec 7A: Summary | Production | QC) + open stock for immediate start (spec 7D)** (migration `20261203010000_satya_production_app`: `satya_settings`, `order_exec_settings`, `exec_plan_log`, `stage_cards`, `stage_card_lines`, `stage_card_entries`, `cut_piece_stock`, `stock_allocations`; pure logic `src/lib/satya/*`, server `src/modules/satya/server/*`, UI `src/modules/satya/ui/*`, actions `src/app/actions/satya.ts`).
  - **Summary** (`/production/summary`, Factory › Satya's app; now `PRODUCTION_HOME` = the Production role's landing page): tile tree Total stock → six groups (Uncut free, Uncut assigned, Cut assigned, Ready, For modification, Cut not assigned) → party → order (one-order party opens directly; order tile opens Production filtered to the order). Kg always; Rs lakh + weighted Rs/kg only with money.view (Production sees no money). Value = lot-wise invoice rate of the order's accepted RM lots, else Costing Master RM_RATE of the section (setting STOCK_VALUATION adds processing cost to date when switched). Uncut assigned = accepted lots + store bars reserved to the order − cut kg (estimate, labelled). Ready = galvanised + post-galvanising checks passed (setting READY_DEFINITION) less dispatched kg; For modification = rejections of the latest stage inspection of the mark. Section list with Assigned / Ready / Divertible / Locked cards, Divertible / Locked filter, search, columns Order, Part code, Section · length, Pcs, Kg, Stage, Marking, Can go to, Status + Reassign.
  - **Reassignment**: only to an order using the same common part code (part_code_marks), cut pieces only when not marked or the mark no. exists in the receiving order (else "Locked · marked"); request = `approval_requests` type `STOCK_REASSIGN`, material stays until Puja approves; on approval the pieces' stage entries move (negative / positive `production_entries`, edit_logs) and both orders' execution plan log it. Pieces already sent to galvanising are not moved.
  - **Order-wise progress** (total / fabricated / galvanised / dispatched MT, %) and **inspection trigger**: one notice per vehicle load (setting INSPECTION_VEHICLE_MT 20, editable per order in the table) ready and not offered → `exec_plan_log` INSPECTION_NOTICE to Arpan; held while a TO BE ARRANGED flag is open (orderQaFlags), LCC orders (LCC_CLIENT_MATCH) to Puja only. INSPECTION_NOTICE_AUTO_SEND defaults OFF = logged "would send" (WhatsApp only when ON and the mobile setting is filled). Runs on Summary load (Production / Admin), "Check inspection triggers" button and `POST /api/n8n/production-triggers` (x-api-key), idempotent.
  - **Production** (`/production/stages`): stage pipeline tiles (kg) Cutting, Holing, Bending, Welding, Marking, Stage inspection, Galvanising, Post-galvanising, Ready; click a stage → "Plan a stage": only what is ready for it (cutting: sections with open BOM balance and bars in the plant, with the open-stock list first; later machine stages: released card lines with pieces done at the previous stage; stage inspection: last stage done less accepted; galvanising: only pieces cleared at hold point 4.1 – creates the OUT challan through `addRegisterEntry('galv')`; post-galv: pieces back from the galvaniser) → tick lines → machine (filtered to the stage, capacity bar amber > 85 %, red > 100 % from the machine master capacity) + operator (in-house or contractor from the vendor master) → card. No card without machine (machine stages) and operator. Cutting builds a Daily Plan + production cards (`savePlan`, `generateCards`, `setOperationMachine`) – validate / release on Daily Plan as before. Record qty: machine stages via `saveEntry` (Production Entry), stage inspection → stage inspection register, galvanising → IN challan, post-galv → checks passed. Contractor cards: running bill = recorded kg × rate contract Rs/kg (Rs hidden without money.view). Machines today plan vs made (red < 70 %, MACHINE_BEHIND_PCT), Needs attention (unvalidated cards / drawings / BOMs, open NCRs and production exceptions, reassign / from-stock requests awaiting Puja, machines behind plan).
  - **QC** (`/production/qc`): order selector + existing QA compliance view (`QaComplianceTab`) and NCR register, links to registers / calibration / check lines.
  - **Open stock for immediate start** (`/production/open-stock`; tile "Can start now from stock – X MT across N orders" on Home; first list in Plan cutting): free uncut bars, usable offcuts (≥ plan settings min offcut) and unassigned cut pieces (`cut_piece_stock`, stock-take entry on the page) matched to open orders' uncovered BOM pieces (open demand less reserved bars and allocations): same section, grade (STOCK_MATCH_SAME_GRADE), length ≥ cut + allowance (STOCK_CUT_ALLOWANCE_MM, 3), common part code first, best fit, order priority. Computed live on every view. "Ask Puja" per order = `approval_requests` `STOCK_ALLOCATION`; on approval bars are split off and reserved `IND-<order>-STOCK` (Uncut assigned), cut pieces booked to the mark; grade, heat no., NABL flag and "physical verification pending" travel with the allocation. RM indent generation nets approved allocations ("From stock" warning on the indent).
  - Interim settings rows (`satya_settings`, pending input flagged on the Summary): READY_DEFINITION, INSPECTION_HOLD_ON_TBA, LCC_NOTICE_PUJA_ONLY, STOCK_VALUATION, PROCESSING_RS_PER_KG, INSPECTION_NOTICE_MOBILE, PUJA_NOTICE_MOBILE (pending), thresholds. Admin action `saveSatyaSettingAction` (no settings screen yet).
  - Shared files edited: `src/lib/navigation.ts` (4 entries), `src/lib/auth/permissions.ts` (nav caps, PRODUCTION_HOME), `src/lib/approvalRequests.ts` + `src/modules/approvalRequests/server.ts` (2 request types, reject hook), `src/modules/rm/server/indents.ts` (netting), `src/app/(ops)/home/page.tsx` (tile), `tests/dailyEntry.test.ts` (landing page).
  - Test: `node --import tsx --test tests/satyaApp.test.ts`. Manually: sign in as Production → lands on Summary; click a group → party → order; Production tab → click Holing → tick a ready line, pick machine + operator → card → record qty.
  - Open inputs: Arpan's / Puja's mobile for notices, final "ready" definition, valuation basis, machine capacities (kg/shift) in the machine master, contractor rate contracts (Rs/kg).

## 2026-12-02

- **Stores, scrap, RM inward with TC, galvanising receipt, rework tab, backward traceability** (Puja 01-12-2026 spec 7B + section 2 vendor-master rule; migration `20261203030000_stores_scrap_inward`, additive: `stores_settings`, `wa_outbox`, `rm_lot_reviews`, `rm_tc_docs`, `rm_tc_heats`, `tc_limits` (IS 2062 E250 seeded), `rm_incoming_check_items` (11 IS items seeded), `rm_incoming_checks`, `galv_zinc_norms` (4 bands seeded – zinc % pending confirmation, min DFT = ISO 1461), `galv_challan_ext`, `galv_challan_items`, `galv_samples`, `scrap_entries`, `scrap_sales`, `scrap_notices`, `store_items`, `store_moves`, `complaints`, `rm_purchase_refs`, `stock_lot_grades`, `stock_takes`, `stock_take_lines`, `rework_items`, `rework_item_costs`). Logic `src/lib/stores/*`, server `src/modules/stores/server/*`, `src/modules/rework/server/items.ts`, actions `src/app/actions/stores.ts`.
  - **RM inward** `/stores/inward` (Factory › Material): vendor → open PO lines (issued indent lines ordered to the vendor with a balance) → nos / measured length / kg / heat per line → one GRN per indent through the existing `addReceipt` (auto-mapping, reservation, vendor checks). No rejection at the factory: lots the rules would reject are "Proposed reject – Puja decides" (tab "Puja decides", Admin Accept with remark / Reject whole lot, `rm_lot_reviews`, lot decision + edit_logs). Vendor messages reconciled: every receipt = **receipt note** (indented vs received, client / party names stripped and asserted) queued in `wa_outbox` – `stores_settings.receipt_note_auto_send` default **OFF** = HELD, never sent; out-of-tolerance lengths (or another check) = the existing **complaint notice** (mail + WhatsApp, `checkReceiptAndNotify`). Incoming checklist per IS per receipt (master `rm_incoming_check_items`, filtered by section type).
  - **Mill TCs** `/quality/tc` (Quality): upload TC per receipt (S3, sha256 kept), heats typed or read by AI (existing `geminiJson`, optional – `stores_settings.tc_ai_enabled` default OFF, cached per file hash, never read twice); chemistry / mechanical checked against `tc_limits` → internal flags only; client ITC status per order (allowed only when every heat is clear and every lot has a heat); corrected TC = new version, auto-approved (`AUTO_APPROVED_CLERICAL`) when only clerical fields changed, else pending review; earlier version superseded.
  - **Galvanising challans** `/execution/galvanising/challans` (Factory › Entry; link on Galvanising Lots & Zinc): zinc sent on the same OUT challan → zinc ledger (`zinc_issues` row ref the challan) vs zinc norm by thickness (`galv_zinc_norms`, effective-dated, Admin adds rows); outside weighbridge kg / slip with difference flag (`weighbridge_tol_pct`); own vehicle flag + trips at `own_vehicle_capacity_kg` (1500); OUT items by section type / size / length / mark; IN receipt only against OUT items still at the galvaniser (balance enforced, tree type → size → length, search by mark, mixed entry across orders); DFT / adhesion / visual on the automatic sample (IS 2500 Pt 1 level II), PASS / FAIL / INCOMPLETE.
  - **Rework tab** `/production/rework` (Factory › Entry): Reassign · modify (reassignment to another order needs Admin approval), Internal NCR (NCRs with disposition REWORK), Client return (lists rework orders; items link to them, cost to the parent). Cost lines (money roles only) are booked to the order: `poProgress` now also reads `rework_item_costs`.
  - **Scrap** `/stores/scrap`: "Book scrap from cuts" = per production card with cutting entries, end pieces below `min_offcut_mm` × share cut × kg/m (one CUT_AUTO row per card, refreshed); square bar cards skipped (keyway bin), manual scrap refuses square bar (`assertNotKeyway`), sale needs "no square bar pieces" confirmation; scrap-ready tile; `POST /api/n8n/scrap-voice` (x-api-key) returns the Hindi voice-note text + MD number when due (weekly on `scrap_voice_weekday`, or at `scrap_ready_threshold_kg` 1500), n8n confirms with `{ noticeId, ok }`; `GET` = status. `scrap_voice_auto_send` default OFF and MD number = **pending input** → due false ("would send").
  - **Stores** `/stores`: items (category auto, balance, use / month), Satya proposes min stock → Puja approves; issue against machine / card (never below zero); purchase / **fasteners inward** (size, grade, lot); reorder list; **complaints register** (CMP-nnnn, overdue flag); Admin tab: Stores settings + WhatsApp outbox ("Send queued now"; `POST /api/n8n/wa-outbox` for n8n – only QUEUED rows are sent). Importer `scripts/import_store_items.ts --items <csv> [--apply]` (248 purchase items incl. earth / GI pipes) and `--refs <csv>` (old indent × PO) – dry run by default, **not run**.
  - **Traceability** `/stores/traceability`: RM stock graded A / B / C (A = purchase ref + TC clear + verified; B = ref, TC / verification pending; C = no purchase ref; manual grade with reason), purchase reference list with auto-proposal from indent "Ordered to" refs + confirm, "physical verification pending" flag, full stock take (RM store stock or stores items; close clears the flag / posts ADJ moves).
  - Tests: `node --import tsx --test tests/stores.test.ts`. How to test: Admin → `/stores?tab=settings` (all flags OFF); `/stores/inward` pick a vendor with an issued indent, save a receipt → note HELD in the outbox, lots visible on "Receipts & notes".
  - Open inputs: MD WhatsApp number (Minmoy), zinc % per thickness band (Puja), 248-item purchase CSV and the 484-line old indent sheet (run the importer), which 6 lots are grade B (set manually), TC AI switch.
- **Factory floor – hourly entry, machine capacity, maintenance, lab & instruments, random dimension checks, lot test manual** (spec 7B; migration `20261203020000_factory_floor`: new `factory_settings`, `idle_reasons`, `machine_hourly_entries`, `hourly_alert_log`, `machine_capacity_bands`, `sampling_plan_rows` (IS 2500 Pt 1 level II seeded), `dimension_checks`, `dimension_check_samples`, `instrument_types`, `lab_checklist_items` (31 seeded), `pm_templates` (seeded), `maintenance_job_cards`, `maintenance_job_lines`, `machine_tools`, `lot_test_manual` (EN / BN / HI seeded); columns added to `qa_instruments` (Ceebuild Sl. No., make, maker serial, type, specs, cert values / check, lead days, approval status) and `machine_breakdowns` (ticket no, status, priority, assigned to, root cause, spares, source, deleted_at)). Pure logic `src/lib/factory/*`, server `src/modules/factory/server/*`, actions `src/app/actions/factory.ts`.
  - Hourly Machine Entry (`/factory/hourly`, Kalyan): machine × shift-hour grid, Running (section, pcs, kg) or Idle with a reason (editable master); red = hour over, not entered. "Idle – breakdown" opens a breakdown ticket. Future hours refused, every save in edit_logs, soft delete.
  - `POST /api/n8n/hourly-check` (x-api-key, n8n hourly cron; body `{ slot?, dryRun? }`): latest due slot → WhatsApp text ("No ongoing production" + reasons, idle / not-entered machines); machines not running for `escalate_after_slots` (2) hours in a row → ESCALATION message. Logged once per slot / level (`hourly_alert_log`, idempotent). Sent only when Factory Settings "send WhatsApp automatically" is ON (default OFF = "would send") and recipients are set. `POST /api/n8n/calibration-due` (daily): instruments past due − lead days, once per due date, same auto-send flag.
  - Missed hourly entries for the Users usage report: `missedHourlyEntries(from, to)` in `src/modules/factory/server/hourly.ts` (expected / missed machine-hours, per slot, responsible = Factory Settings "hourly entry by"); pure `missedSlots` in `src/lib/factory/hourly.ts`.
  - Tool life (on the hourly page): tools per machine with life in pieces (sum of hourly pcs since fitted) or running hours; alert at `tool_alert_pct` (90 %).
  - Machine Capacity by section band (`/factory/capacity`): band = machine + section family + size range + max thickness, capacity + unit. Production proposes (new or change) → `approval_requests` type MACHINE_CAPACITY; Puja's Approve activates it and supersedes the old band; reject / withdraw = REJECTED. An Admin's own proposal is approved at once (still recorded). Machines stay in `machines`.
  - Random Dimension Checks (`/factory/dimension-checks`): sample size from pcs processed per IS 2500 Pt 1 level II (table in `sampling_plan_rows`); QAP quantum (n per lot / 1 per N) overrides; lot below the sample = 100 %. Suggested piece positions spread over the lot; one marker dot per sampled piece (tick required), sample no. only in the record; readings vs nominal +/− tol (− 0 default) → OK / NOT OK / PENDING; instrument must be calibrated + approved (F-09).
  - Lab & Instruments (`/production/instruments`, the F-09 register extended – no second register): Ceebuild Sl. No., make, maker serial, type (`instrument_types` with type-specific spec fields and interval), required specs vs certificate values (MIN / MAX / EQ rule → "Certificate matches specs" / "does NOT meet specs" / incomplete), due date auto = calibration date + interval, alert from due − lead days. A new instrument added by Production is PENDING (not in use, not selectable on QA records) until Puja approves the INSTRUMENT_ADD request. Calibrated instrument list block (`CalibratedInstrumentsBlock`) on every QA record print (`/qa-form/<id>`) and on `/factory/lab`.
  - Lab Basics Checklist (`/factory/lab`): 31 items seeded (editable master: status, remarks, edit text, add, switch off). **Seeded wording to be confirmed against the list sent to Satya 01-12.**
  - Maintenance (`/factory/maintenance`): PM templates by machine type (operation / equipment type / ALL, every N days, standard minutes); daily job card to one maintenance person = PM tasks due + open breakdown tickets; Start / Finish per task records the actual minutes → efficiency (Σ std / Σ actual) per card and per person for the month. Breakdown tickets on `machine_breakdowns` (BD-yyyy-nnn, priority, assign, close with action / root cause / spares); the machine master's breakdown log and downtime keep working.
  - Lot Test Manual (`/factory/lot-test-manual`): 9 steps in English / Bengali / Hindi, Read aloud per step or all (existing `toggleSpeak`, now with a language: en-IN / bn-IN / hi-IN); Admin edits the text.
  - Factory Settings (`/factory/settings`, Admin): shift hours, skipped hours, off weekdays, grace minutes, hourly entry user, recipients (hourly / escalation / calibration), escalate after, calibration lead days, maintenance person, tool alert %, auto-send (OFF), idle reasons.
  - Sidebar: Factory › Floor / Lab; Quality's F-09 entry renamed "Lab & Instruments – Calibration (F-09)".
  - Pending inputs (blank / defaults until given): hourly entry user (Kalyan's login name), WhatsApp numbers for hourly / escalation / calibration alerts, maintenance person, shift hours / lunch hour, the confirmed 31-item lab list, PM tasks per machine, capacity bands (Satya), Bengali / Hindi wording review.
  - n8n (not activated): hourly cron → `/api/n8n/hourly-check`; daily → `/api/n8n/calibration-due`.
  - Test: `node --import tsx --test tests/factoryFloor.test.ts`. Manual: apply the migration, set Factory Settings, enter a few hours on `/factory/hourly`, "Preview hourly message"; propose a band as Production and approve it under Approval Requests; add an instrument as Production → pending → approve.
- **Accounts area: Accounts role, due dates strip, payables three-way match + weekly payment plan (maker-checker), banking registers, 13-week cash flow, budget, statutory & insurance, inter-company** (spec 02-12 §2 "Accounts dashboard", §7C, budget / 13-week cash flow, inter-company, statutory licences & insurance; migration `20261203050000_accounts_banking_cashflow`, additive; no bank account numbers anywhere).
  - Role **Accounts** (`ROLES`, `src/lib/auth/permissions.ts`): own login; views like an office user (money + billing), edits billing registers and the Accounts area (`accounts.edit`); approvals / settings = `accounts.approve` (Admin = Puja). Role view: Orders + Masters & Admin first. Sidebar: Orders › Accounts (8 entries); Finance entries now also show for Accounts. Pages `/accounts/*` need billing.view (never Production).
  - `/accounts` dashboard: opens with the **Due dates strip** (overdue first, next `DUE_STRIP_DAYS` = 14): returns from the compliance calendar, licence / insurance renewals, BG / LC / BOE expiry and follow-ups, loan EMIs, this week's payment plan, dispatches to bill – each with its trigger. KPIs: to bill (dispatches without invoice; the "no dispatch without invoice" block stays with the dispatch screens), receivables / payables (finance module, Tally T10 / T11), bank position, cash red weeks, register alerts, expired licences, plan status. Link to `/finance/reconciliation` for the Tally reconciliation.
  - `/accounts/payments`: three-way match PO ↔ GRN ↔ bill (ERP `erp_po_lines` PO qty / rate / GRN qty vs Tally T05 by our PO ref; tolerances `THREE_WAY_QTY_TOL_PCT` / `THREE_WAY_RATE_TOL_PCT` = 1 %); weekly payment plan `acc_payment_plans` / `acc_payment_plan_lines`: lines from T11 payables (with their 3-way status) or by hand → Submit → Puja approves (per-line approved amount) / rejects with remark; preparer can never approve (`planCan`); payments recorded only against an approved plan and never above the approved amount.
  - `/accounts/banking`: bank accounts / CC / OD / loans (short names only – a 9+ digit run is refused), dated balances, limit utilisation + headroom, EMIs; register `acc_bank_instruments` (BG, PBG, ABG, LC received / opened, BOE under an LC, bill discounting, MSME VBD) with expiry / claim / due / fund dates, status, BOE status, placeholder flag, follow-up owner + due, alerts `BG_EXPIRY_ALERT_DAYS` (30); PBG / LC entered on orders (`order_securities`, Billing tab) listed with "Track in register" (linked, not copied twice); bank charges allocated to orders (`acc_bank_charges`, via the instrument's order or a PO); bank reconciliation: paste statement rows, auto-match with Tally receipts (T09) and paid plan lines (amount + date ± `BANK_RECON_DATE_TOL_DAYS`, ref wins), explain the rest.
  - **Lanarsy LC / BOE pending issue** (line 41): the migration inserts, only if the order PO …/2025-26/073 exists, an LC_RECEIVED placeholder (Rs 71,85,036, status EXTENSION_PENDING, follow-up Arghya Sinha (GMD) due 02-12 14:00) and a BOE under it (NOT_SUBMITTED, fund date open). Chandan's confirmed LC ref / bank / amount replace the placeholders via "edit".
  - `/accounts/cashflow`: rolling 13 weeks (`src/lib/accounts/cashflow.ts`): opening = latest bank balances; inflows = receivables at each client's actual payment days (app invoices → collections; else due date; else `DEFAULT_COLLECTION_DAYS` 45), LC / BOE / discounting by fund / due date (their orders' receivables not counted twice), retention / SD releases; outflows = payment-plan lines, remaining T11 payables, RM ordered (indent "Ordered to" rate × kg at delivery + `RM_CREDIT_DAYS`), RM to buy (× `CASH_RM_RATE_PER_KG`), salaries, job work, statutory (calendar estimates), loan EMIs, manual items (capex, releases, other; one-off / weekly / monthly; per scenario). Minimum cash line → red weeks + funding gap; scenarios Base / Best / Worst (settings); every flow lists its source; "Freeze this week's forecast" (`acc_cash_snapshots`) → forecast vs actual bank position next weeks.
  - **n8n**: `GET /api/n8n/cash-alert` (x-api-key) → red weeks within `RED_WEEK_ALERT_WEEKS` (4) + WhatsApp text; `send` only when `CASH_ALERT_AUTO_SEND` = 1 (default 0 → `wouldSend`). No workflow created / activated.
  - `/accounts/budget`: annual budget by month × head (sales, RM, conversion, job work, overheads, capex) × segment, versions BUDGET + LE_Q1..Q4 (copy to start a latest estimate), Admin approve = lock; actual from Tally (T01 taxable, T05 RM lines, T06); variance > `BUDGET_VARIANCE_PCT` (10 %) flagged for the MIS.
  - `/accounts/statutory`: licences / registrations / certifications (copy to S3, owner, renewal steps; alerts `LICENCE_ALERT_DAYS` 90/60/30, management at `MGMT_ALERT_DAYS` 15, required list shown "not on file"), **red strip on Home when expired** (`StatutoryExpiredStrip`, money roles); compliance calendar (`acc_compliance_items` seeded: TDS, GSTR-1, PF/ESI, GSTR-3B, PT, TDS return, ITC-04, advance tax, GSTR-9, ITR – editable master with estimated amounts for the cash flow) with filed / ack / amount per period; insurance (fire, stock incl. at galvaniser, transit with per-consignment limit, WC own + contract, liability, vehicle) with monthly sum insured vs stock / plant value check and claims.
  - `/accounts/group`: group companies (seeded Laser, GMD, UIC, Dailmer; GSTIN + pricing basis = pending, Admin edits) with this-FY sales share (T01), receivable ageing (T10), payable (T11), VA % from the finance client roll-up; monthly group ledger reconciliation app ↔ Tally ↔ their ledger (both ways); group price check vs agreed basis and min VA (`GROUP_MIN_VA_PCT` 8 when the company has none). Group movements stay on the existing challan / dispatch screens (linked).
  - `/accounts/settings`: every threshold / pending input (`acc_settings`), Admin edits, all in edit_logs. **Pending inputs**: minimum cash level (no red week until set), budget period (FY Apr–Mar assumed) + approver, salaries / job work per month / week, to-buy RM rate, RM credit days, group GSTINs + pricing basis (Laser orders, GMD job work), keyways sold or free.
  - Every write → `edit_logs`; deletes are soft. Logic `src/lib/accounts/{dates,cashflow,registers,matching}.ts`, server `src/modules/accounts/server/*`, one form action `src/app/actions/accounts.ts` (op + back).
  - Test: `node --import tsx --test tests/accounts.test.ts tests/permissions.test.ts`. Manual: create a user with role Accounts → sidebar Orders › Accounts; add a bank account + balance, a BG with expiry in 20 days (strip shows it), a licence expired yesterday (Home shows red); make a plan line, submit as Accounts, approve as Puja (Admin) – approving your own plan is refused.
- **Growth tab, enquiry pipeline / conversion, social + posters, tenders & pricing intelligence, Management page + monthly MIS** (Puja 01-12-2026 7C Enquiries page + 7D Growth / management controls, final mail 02-12-2026; migration `20261203070000_growth_management`: `growth_settings`, `brand_template`, `lost_reason_codes`, `enquiry_outcome_details`, `growth_prospects`, `vendor_registrations`, `growth_credentials`, `growth_followups`, `growth_campaigns`, `social_posts`, `poster_requests`, `ai_spend_ledger`, `tender_awards`, `tender_bids`, `mis_snapshots`, `mis_review_actions`; defaults seeded, pending inputs NULL).
  - Enquiries page (`/costing/enquiries`): pipeline strip (open / quoted / converted / lost / regret, Laser vs outside), party-wise conversion by number / qty (MT from the docket items) / value (latest quotation snapshot, else draft) with Laser parties clubbed as "Laser (group)" (patterns in Growth settings); party click (`?party=`) lists its enquiries with state (delivery state, else docket state, else enquiry). Lost now needs a reason code (master `lost_reason_codes`) + reason; competitor / L1 Rs/kg / our Rs/kg / item optional (`enquiry_outcome_details`, edit_logs).
  - Growth (`/growth`, Enquiries & Offers › Growth): horizontal tiles, each opening its list – free capacity to sell 30/60/90 days + utilisation (capacity MT/day from Growth settings, else actual cutting output, else cockpit default; booked = pending-order balance due in the window), pipeline prospects → enquiries → quoted → converted (Laser vs outside), target vs actual FY MT / value / outside-Laser share (targets pending from Puja), active states, vendor registrations, AI / tender prospects, quote follow-ups, dormant clients, performance certificates, campaigns, LinkedIn posts awaiting approval, lost by reason.
  - Lists: `/growth/prospects` (stages identified → contacted → vendor registration → approved vendor → first enquiry → first order), `/growth/registrations` (validity + renewal alert days), `/growth/followups` (quote day 3/7/15 from the offer-sent date, dormant 90 days, logged follow-ups), `/growth/lost` (month × reason), `/growth/credentials` (reference auto on closure = fully dispatched or short-closed; performance certificate "to request" after collections ≥ contract value; "Scan closed orders"; capability profile PDF `/api/growth/capability-profile`, Ceebuild only, client names only when "reference allowed"), `/growth/social` (drafts per platform → automatic compliance check: brand present, no "laser", no client name unless reference allowed, no drawing / vehicle nos., length → Puja approves / rejects → publish queue with tracked utm link; publishing stubbed behind `social_publish_enabled` OFF – "would publish" logged; posters: OpenAI image request builder + cost estimate + monthly cap + `ai_spend_ledger`, call only when `poster_api_enabled` ON, `OPENAI_API_KEY` set and within cap; brand overlay SVG template; campaigns), `/growth/tenders` (awards from n8n, bid / EMD register built but OFF by setting), `/growth/pricing` (realised Rs/kg T01 vs RM Rs/kg T05 per month, competitor rates from lost enquiries, win / loss by price band / client / state / item), `/growth/settings` (Admin; every change in edit_logs).
  - Offer screen (`/costing/enquiries/[id]/offer`): "Price guidance" panel – last 3 similar quotes (item-name similarity over quotation snapshots, Rs/kg from the costing) + latest L1 per item; guidance only.
  - Management (`/management`, Home, Admin only, `management.open`): 9 sections live month-to-date – sales (T01), RM / job work / freight, contribution, EBITDA / net profit "–" (P&L not imported by rule), earned profit (finance module), order book MT / value / overdue, receivables / payables, debtor / creditor days + 6-month trend (T10 / T11 snapshots vs 90-day flows), inventory days and cash "–" with reason, profitability by order / client / state (product "–"), ops (dispatch MT, avg cutting output), risk (late orders with LD clause, receivables > 90 d, open NCRs, registrations expiring), growth, people ("–", review actions).
  - Monthly MIS (`/management/mis`, `/management/mis/[month]`): generate / regenerate, AI commentary placeholder → Puja writes / approves (no AI call made), lock month (snapshot, PDF to S3 when configured), PDF `/api/management/mis/[month]/pdf` (pdf-lib, 9 sections), review action log (`mis_review_actions`).
  - n8n endpoints (x-api-key, not activated): `POST /api/n8n/tender-awards` (`{ awards: [...] }`, idempotent, structure-heavy winners → prospects source TENDER), `POST /api/n8n/mis-monthly` (`?month&dryRun=1&lock=1`; previous month on/after `mis_day_of_month`; returns headline, PDF / review links, `sendAllowed` only when locked + commentary approved – the app sends nothing), `POST /api/n8n/growth-daily` (scan credentials, follow-ups, renewals → digest text).
  - Roles: `growth.view` (not Production), `growth.edit` (Admin / User), `growth.approve` + `management.open` (Admin). Pricing page needs money.view.
  - Pure logic: `src/lib/growth/{pipeline,social,pricing,capabilityPdf}.ts`, `src/lib/management/{kpis,mis}.ts`. Test: `node --import tsx --test tests/growth.test.ts`.
  - Open inputs: annual target MT / value and outside-Laser share, sellable capacity, outreach / registration owner, poster monthly cap + OPENAI_API_KEY (Minmoy), brand tagline / contact / logo, social / B2B accounts, MIS date confirmation and Laser MIS format, company documents in the admin panel for registrations.
- **"Ask Ceebuild" in-app assistant + developer feedback (spec 7D, agreed 02-12-2026; two modes per the 02-12 decision)** (migration `20261203090000_ask_ceebuild`: `assistant_settings` (seeded), `assistant_user_profiles`, `assistant_conversations`, `assistant_messages`, `assistant_attachments`, `assistant_admin_queue`, `assistant_faq`, `assistant_guides` (7 how-to guides seeded), `doc_chunks` (generated `tsvector` + GIN), `ai_spend_ledger`, `ai_spend_alerts`, `feedback_items`, `feedback_events`, `app_notifications`). New dependency `@anthropic-ai/sdk` ^1.16.0.
  - Chat button (bottom right) + side panel on every ops page (`src/modules/assistant/ui/AssistantPanel.tsx`, mounted in `OpsShell`; panel info from `(ops)/layout.tsx`). Tabs Chat / Report-suggest / Updates. Language EN / हिं / বাং for speech-to-text (browser, free) and read-aloud (each answer has a speaker; "Read this page").
  - **Guided mode (everyone, no AI, no API)**: role quick-question buttons answered by fixed parameterised Prisma queries (`src/modules/assistant/server/guided.ts`): Production – ready for cutting, my pending cards, machine plan vs actual, section stock, order status; Accounts – bills due (Tally T11), invoices pending, receivable due dates (T10); Purchase – open indents, POs pending (ERP), vendor follow-ups; Office – order status, pending approvals; Admin – all. Department = Production role always PRODUCTION; else Admin-set profile, else Admin = ADMIN / others OFFICE. Money questions only with money.view. Typed / spoken words are matched only to the user's questions, guides and FAQ (`src/lib/assistant/search.ts`, HI / BN keywords included); a better match in another department = "Not available for your role"; nothing = "Ask admin". Every answer shows its source link and data time.
  - **"Ask about this"** (existing hover toolbar, `src/components/SpeakAsk.tsx`): "?" now opens the side panel with the element's text (or the text selected inside it) as selection context instead of the Groq popover; guided mode offers the role questions for that item type (order / machine / section / card / indent / invoice / vendor / approval) with the PO / docket / section pre-filled, else "Not available for your role" + Ask admin. Money is scrubbed for roles without money.view (client + server). `toggleSpeak` takes a language.
  - **Ask admin**: unanswered questions go to `assistant_admin_queue`; Admin answers (asker notified in-app) and can turn it into an FAQ for the department; questions asked ≥ FAQ_SUGGEST_MIN times are suggested.
  - **AI mode** (Admin users, or a user Admin switches on in Users & AI access – no rebuild): "AI" toggle per session in the panel. Claude via the official SDK, manual tool-use loop (`src/lib/assistant/aiLoop.ts`, client injected – tests use a mock, the real API is never called), model from `assistant_settings.AI_MODEL` (default `claude-sonnet-5-5`), key from env `ANTHROPIC_API_KEY` (no Integrations store exists yet), server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) on models that support it. Tools = the same guided queries of the user's department (validated, never SQL from the model) + `search_documents` (Postgres FTS over `doc_chunks`, dept / money filtered) + `search_guides`. Images / PDFs attached to the conversation are sent to the model. Read-only system prompt (never approves / sends), "not found" when not found, sources + data time attached to the answer. Every call costed into `ai_spend_ledger`; monthly company cap (`AI_MONTHLY_CAP_USD`, **pending input: 50 USD placeholder**) checked before every call; at `AI_ALERT_PCT` (80) every Admin gets one in-app alert per month.
  - Uploads (PDF / image / Excel / CSV / Word, ≤ UPLOAD_MAX_MB) attach to the conversation (S3 `assistant/<conv>/…`); "Store on order…" + explicit confirm writes an `order_documents` row (edit_logs) – nothing is stored against a record without confirmation.
  - **Developer feedback** (panel › Report / suggest): bug / change / new feature with description (dictation), steps, expected vs actual, screenshot; page, user, role, department added automatically; duplicate check (word similarity, `FEEDBACK_DUP_THRESHOLD`), proposed priority (rule). Admin queue `/admin/assistant?tab=feedback`: Approve → backlog (priority, target date) / Reject (reason) / Merge into #id / Ask user for detail (user adds it from Updates › My reports). Backlog `/admin/assistant?tab=backlog`: accepted → in progress → in test → released (release note). Reporter (and merged reporters) notified in-app at each step (`app_notifications`, Updates tab + badge). Release notes `/assistant/whats-new`. Screenshot `GET /api/assistant/feedback/[id]/screenshot` (Admin / reporter).
  - Admin page `/admin/assistant` (Masters & Admin › Assistant): Ask-admin queue, FAQ, feedback approval, backlog, users & AI access (department per user), AI settings & month spend, usage report (questions by department / mode / unanswered, quick questions used, AI spend ledger, feedback per module and per user per month, weekly unanswered list).
  - Document indexer `scripts/index_assistant_docs.ts` (guides + a folder of extracted .txt / .md; dry-run by default, `--apply`) – not run.
  - Tests: `node --import tsx --test tests/assistant.test.ts` (departments, AI access, keyword search incl. Hindi, "Not available for your role", selection mapping, duplicates / priority / status flow, settings / cost / cap, tool validation, tool loop with a mocked client). On screen: open any page → Ask → "Ready for cutting"; type "order status lanarsy"; hover a row → ? ; Report / suggest → Admin approves on `/admin/assistant`.
  - Open inputs: monthly AI cap in USD and the alert recipient(s) (now all Admin users, in-app only); which users besides Admin get AI mode (Deepakji, Devesh Goel, Rakhi ma'am, Goel family – set in Users & AI access once they have accounts); department of each office user (Accounts / Purchase / Office); SOP / QAP / manual / licensed IS standard texts to index; set `ANTHROPIC_API_KEY` on the server.
- **Order page tabs + order set-up / contract review, master production plan, logistics, LD exposure & client credit, purchase extras** (spec 7C + 7D line 150; migration `20261203040000_order_setup_logistics_credit`: `exec_settings`, `contract_standards`, `order_setup`, `contract_review_rows`, `order_drive_folders`, `vehicle_types`, `vehicle_indents`, `transporter_quotes`, `dispatch_tracking`, `dispatch_tracking_updates`, `packing_bundle_ticks`, `ld_events`, `client_credit`, `credit_checks`, `collection_reminders`, `purchase_checklist_items`, `purchase_proposals`, `purchase_followups`; defaults seeded, nothing hard-coded). Pure logic in `src/lib/orderExec/*`, server in `src/modules/orderExec/server/*`, actions `src/app/actions/orderExec.ts`.
  - Order page (5 tabs kept, new sub-sections): Overview → **Pending** (every open point, click-through), **Order set-up / contract review**, **Financial status** (finance profit view + LD exposure; money roles only); Documents → **Drive folders**; Material → **Indents by section**; Production & Quality → **Execution plan** (rank / priority, cockpit forecast stage by stage, weights), **Inspection plan** (QAP required, inspection load MT, calls planned vs raised); Dispatch & Billing → **Logistics**, **LD & credit** (money roles). Cancellation UI unchanged (More → Cancel, Production → request).
  - Contract review: rows built from the PO already read by AI (`orders.po_extract` / confirmed PO fields – no new AI call) against `contract_standards` (Masters → Execution Settings; rules TEXT / MAX:n / LD:rate:max / DATE_FORECAST vs the cockpit forecast); proposed Accept / Deviation + deviation comment, editable decision and final comment; non-standard clauses as "Other term n"; deviation letter PDF (pdf-lib, Ceebuild logo, S3 when configured); submit (order settings "Our drawings need client approval", "QAP required" required; runs the ACCEPTANCE credit check) → Puja (Admin) approves (locks settings; Admin unlock) or returns with remark → kick-off note. `/orders/setup` lists every open order's status with the Admin button **Run once for all open orders**.
  - Drive folders: 11 fixed sub-folders (names = pending Puja's final list); created through the n8n workflow `order-drive-folders` only when `DRIVE_FOLDERS_ENABLED` = true (default false = listed only); n8n posts ids / links / modifiedTime to `POST /api/n8n/order-drive-folders`; a Drive change after the app's last write = "Edited outside the app" flag (clear after check).
  - Master production plan (`/planning/master-plan`, Factory › Plan): open orders in Puja's rank / priority (writes `order_setup.plan_rank` + existing `production_priority`), forecast vs due, balance kg and process mix (piece routings); load by process / week vs capacity (machine master kg capacity, else `CAP_KG_DAY_*` pending inputs); overloaded cells get costed options overtime / extra shift / outsource (`OVERTIME_*`, `EXTRA_SHIFT_COST`, `OUTSOURCE_COST_KG`), cheapest feasible marked; costs hidden for Production.
  - Logistics (`/execution/logistics` + order tab): vehicle indent for every movement (RM inward, galv out / in, job work, dispatch, scrap, GMD; Production may raise); vehicle type from weight + longest piece from `vehicle_types` (no trailers; lengths are pending input); own 1.5 MT vehicle max `OWN_VEHICLE_MAX_TRIPS` (2) a day, else the next truck; transporter quotes vs freight master (FREIGHT_LANE state|MT, flagged above `QUOTE_TOLERANCE_PCT`), Puja approves; assign / trip done (dispatch: blocked without invoice and while a dispatch credit hold is open); dispatch tracking (consignee, driver, ETA, packages on invoice / challan / LR / e-way – must match) with mail drafts (`TRACKING_MAIL_AUTO_SEND` default false = DRAFT; true = QUEUED for n8n `POST /api/n8n/dispatch-tracking` {action: daily | sent}); supervisor ticks bundles on the packing list (`packing_bundle_ticks`, no QR).
  - LD & credit (`/billing/credit` + order tab): LD terms from the clause (or order set-up; default rate / cap pending input), live exposure from forecast vs contract date, client-caused delay days excluded, DELAYED at ≥ `DELAYED_DAYS` (15) with "management notified" mark, LD deducted, extension letter draft from the logged reasons. Client credit: billed / outstanding / overdue / dues older than `DISPATCH_DUES_HOLD_DAYS` (60, pending confirm), actual payment days, A/B/C rating (override), credit limit (Puja; app-proposed limit); checks at offer (form), acceptance (contract review submit; over limit → Puja, backup Deepakji) and dispatch (dispatch vehicle indent); holds decided by Puja. Collection reminders day 0/7/15/30 + escalation Puja 30 / management 60 (drafts only; `POST /api/n8n/collection-reminders` daily).
  - Purchase (`/planning/purchase`, Orders): combined RM indent tiles by section (received / ordered-pending / to order), PO proposal with item-type checklist (`purchase_checklist_items`, editable) → Puja approves / rejects; vendor must be ACTIVE / APPROVED; delivery follow-up (promised date, overdue flag, notes), received date + rejection % → vendor rating A/B/C; supplier list by category (vendor master + purchase history, no client names). AI vendor suggestions from web listings: not built (paid call – pending decision).
  - Settings: `/admin/exec-settings` (Masters): all thresholds (pending inputs amber), contract standards, vehicle master, PO checklists. New capabilities: `vehicle.indent`, `bundle.tick` (shop floor), `setup.edit`, `logistics.edit`, `credit.edit`, `purchase.propose` (editors), `setup.approve`, `logistics.approve`, `credit.approve`, `purchase.approve` (Admin).
  - Test: `node --import tsx --test tests/orderExec.test.ts`. After the migration: open an order → Overview → Order set-up → Run contract review → set decisions → Submit → (Admin) Approve → Kick-off; `/orders/setup` → Run once for all open orders; `/planning/master-plan`; raise a dispatch vehicle indent on an order with an invoice.
  - Open inputs: Drive sub-folder names, vehicle lengths / capacities, capacity kg/day per process, overtime / shift / outsourcing costs, client credit limits, 60-day dispatch hold confirmation, LD default rate / cap, contract standards text.

- **M14 (Puja 28-11 / 01-12): n8n inspection reply, Production approval requests, packing / weight lists, RM families, client master names** (migration `20261202310000_approval_requests_packing_inspection_reply`: `approval_requests`, `packing_lists`, `packing_list_lines`, `inspection_reply_log`, `inspection_calls.micc_file_key / micc_file_name / mail_thread_id`).
  - `POST /api/n8n/inspection-reply` (x-api-key): `{ callNo | orderId + lot, scheduledDate?, inspector?, micc?: { no, date, file?: { name, base64 | url } }, threadId? }` -> same rules as Schedule / Record MICC (`moveCall`, `recordMicc` in `src/modules/inspection/server/calls.ts`, plan in `src/lib/inspection/reply.ts`). Every post in `inspection_reply_log`; a repeat = `DUPLICATE`, nothing changes; MICC before the result is HELD (not recorded). Lot = call id, call no, planning no or the 1-based call of the order.
  - Approval requests (`/production/approval-requests`, Factory › Plan; `src/modules/approvalRequests`): Production requests the Admin-only approvals – RM lot reject / accept-replanned (button per lot in "Auto-mapping of received lots"), "Not to be cut" bars (per row) and re-plan / section substitution (Machine Plan), order cancellation / qty reduction (order header, Production only), Planning Settings (fields open for Production, "Propose change"). Admin Approve runs the existing action as the Admin (`updateLot`, `generateProductionPlan`, `cancelOrder`, `setCancelledMt`, `updatePlanSettings`); section substitution has no action yet – the approval is recorded only. Pending requests are a Home cockpit action. Everything in the Audit Log (`approval_requests`).
  - Packing & weight lists (`/execution/packing`, Factory › Entry; link on each inspection call): made from an inspection lot (call lines, accepted else offered qty), a DI or a dispatch (accepted marks less what other DI / dispatch lists packed); Part No + mark, pieces, unit / black / galvanised kg, bundle no (one per mark by default, editable); galv kg = black x (1 + zinc %), zinc % measured on the order's galvanising IN challans, else typed. PDF (A4 landscape). Production can prepare (`packing.edit`). A list for a call turns the call checklist item "Packing list" green automatically.
  - Costing RM families: `familyOf()` adds PLATE, SQ; RD / ROUND go to the existing ROD family (its rates already exist). Power BI PO feed also writes PLATE / SQ family rates. `scripts/m14_rm_families.ts` (dry-run, `--apply`): Round 20 already in the section master (RB20 2.47 kg/m); RM_RATE family rows seeded from the latest PO rate: PLATE Rs 65/kg (06-08-2026), SQ Rs 55.5/kg (05-11-2026). Applied.
  - Client names: `scripts/m14_client_master.ts` (dry-run, `--apply`) links `orders.customer_party_id` to the customer master and sets `orders.client` to the master name (old spelling kept as an alias). Applied: 23 / 25 orders; AKS Ventures and LCC Engineering have no master yet; duplicate master #13 "M/S Lanarsy Infra Limited" listed for merge.
  - Tally 26-11 sales register: only `scratch/att/sales.xlsx` found (no voucher GUIDs) – dry-run of `scripts/tally_import.ts T01` rejects every row; not loaded. Needs a Tally XML export with GUIDs.
  - Test: `node --import tsx --test tests/m14Workflow.test.ts`.
- **M14b audit A – N&B small lot, quote unit SQM, enquiry due action + step tracker, ERP indent link, freight master review** (Puja 01-12-2026 mails 008/009/012; migration `20261202300000_m14b_audit_a`; seed `scripts/m14b_auditA_seed.ts`, already run).
  - Nuts & bolts lot rule (`nbLotRule` in `src/lib/costing/calc.ts`): total bolt kg of the costing (qty x unit wt x sets, per-kg lines) under Costing Master `NB_SMALL_LOT_KG` (100 kg) uses `NB_RATE` subject `SMALL_LOT` (seed Rs 147/kg, Fasteners India 146–148); else size / DEFAULT (93.50). Shown on the item costing ("Small-lot / Standard N&B rate applied"), per line note and in the messages. No SMALL_LOT row = standard rate with a note.
  - Quote unit SQM (`src/lib/costing/units.ts`): `SQM` recognised (Sqm, Sq.M, M2); item field `sqm_per_set` (editable on the docket costing page, "edit"; seeded 28.8 on KESCo CEE-000536 items). Sets = ROUNDUP(sqm / sqm per set) (7,520 / 28.8 = 262; 2,835.2 / 28.8 = 99); offer rate per sqm = (Rs/kg x kg/set) / sqm per set, working shown; set <-> sqm conversion in unitCheck; missing factor = "Unit mismatch – conversion missing (sqm per set not set)" (blocks). Apply writes price per SQM, unit SQM, weight "x KG/SQM"; offer PDF / quotation page show per sqm. BOM check C3 / C7 handle SQM.
  - Cockpit actions (`src/modules/cockpit/server/panels.ts`): "Offer due today / overdue" for enquiries with no approved / sent offer (reuses `enquiryReminders`, missed-mail check skipped), and "Raise PO / Expedite RM" for ERP indent lines past their required date with a balance.
  - Enquiry tracker (`/costing/enquiries`, `src/lib/enquiry/tracker.ts`): new "Steps" column – Received, Docket, BOM ready, Costed, Approved, Sent dates (a step = all items reached it; from docket created_at, item_boms, item_costings, quotation_snapshots, offer_sends) and days in each step. No new columns.
  - ERP indent link (`src/lib/rm/erpLink.ts`, `src/modules/rm/server/erpLink.ts`, `ErpIndentPanel` on the order's Indent tab for ISSUED indents): `rm_indents.erp_indent_no` (CIND…) editable (edit_logs); per ERP line: our sections (matched by family – ERP items are "MS FLAT" etc.), indent kg, ERP qty, PO qty, balance to PO, GRN qty, balance to GRN, required date, status (PO pending / Part PO / GRN pending / Part GRN / Received).
  - Freight Master Review (`/admin/freight-review`, Masters): abnormal freight list (trips `deriveLanes` drops as outliers, 0.5x–2x lane median; `abnormalTrips`), Admin Approve (trip used again – lanes re-derived) / Reject with remark (`freight_abnormal_reviews`); Admin lane override = FREIGHT_LANE cost rate with rate type OVERRIDE, reason, valid from / till (wins while valid, expires automatically – `laneOverrideOn`; "End today"); open dockets whose applied costing used a freight rate that changed – also shown on the docket costing row as "Freight rate changed – re-cost? old -> new".
  - Tests: `tests/costingUnits.test.ts` (N&B lot, SQM), `tests/m14bAuditA.test.ts` (ERP link, tracker, abnormal freight, override expiry, re-cost flag), `tests/bomCheck.test.ts` (C3 SQM).

- **Simplified app: 6-section sidebar, 5-tab order page, role views, no hidden "…and N more", read aloud / ask about this** (Puja 01-12-2026 msg 9 §2 + msg 10 "one screen"; design reference rev 4; no migration).
  - Sidebar (`src/lib/navigation.ts`): Home · Enquiries & Offers · Orders · Factory (Plan → Material → Production cards → Entry) · Quality · Masters & Admin (sub-headings Masters / Finance / Legacy & logs). Every route linked before is still linked (test). Billing & Collection and Inspection/DI/Dispatch under Orders; profit / receivables / payables / Tally under Masters & Admin › Finance; Machines under Factory (Satya edits status); Quality = stage / galv / inspection registers (`/execution?view=quality`) + F-09.
  - Role views (`navSectionsFor`, `splitNavSections`, `ordersScopeFor`, `pageInRoleView` in `src/lib/auth/permissions.ts`): Production sees only Factory + Quality (strict) and **My orders** = live orders with a production job / card or production entry (orders list filtered server-side); `/home` and `/overview` redirect Production to Production Entry (proxy). Office staff (User / Viewer) see Home + Orders first, the rest under "More sections" (nothing taken away). Admin sees all. No money rule changed.
  - Order page (`OrderPage.tsx`, pure layout `src/lib/orders/orderLayout.ts`): 5 tabs Overview / Documents / Material / Production & Quality / Dispatch & Billing; the old tabs are sub-sections (one `TABS` array, `group` per line – add a section with one line); sub-sections with no records are folded under "+ N empty" (counts from `orderSectionCountsAction`); stage strip = one line "Stage: <current> · Next: <one primary button>", history on click; red flags (cancelled, part-cancelled, hold, state / project ref. missing) at the top; Planning register / Legacy history / Cancel / Delete under "More"; quotation lines collapsed to 10 with search. `?tab=<old key>` deep links still work.
  - "…and N more" replaced by show all / show less (`MoreList`, new `MoreItems`): IndentLinesTable, BomCheckPanel, ItemCostingPage (marks, blank lines, drawing picker > 60), IndentDrawingPanel, DailyPlanPage, ToBeArrangedList, MailThreadsTab, PartCodesPage.
  - Read aloud + Ask about this (`src/components/SpeakAsk.tsx`, mounted in `OpsShell`): hovering / focusing any heading, panel, card, tab, list item or table row shows a speaker (browser speechSynthesis, en-IN, click again to stop) and "?" (sends the element's visible text + page title to `POST /api/ai/explain/ask`, answer in a popover with a follow-up box). Money is scrubbed client- and server-side for roles without money.view (`scrubMoney`). Any signed-in role may ask (Viewer allowed for this read-only route in proxy), 30 questions / user / hour, Groq models as the existing explain route, nothing stored. Toggle on / off bottom-right (per browser). `SpeakAskButtons` for fixed placements.
  - Tests: `node --import tsx --test tests/uxSimplify.test.ts tests/permissions.test.ts`. Test: sign in as Production → only Factory + Quality, /home redirects; open an order → 5 tabs, Next button jumps to the right sub-section.
- **Production Entry gaps: date / shift / operator / photo / material source on every entry, entry list + Excel, Satya's card validation before release, split confirmation, "Other / Manual – to be mapped" with a mapping screen (Puja build guide 01-12-2026, msgs 1-4).** Migration `20261202280000_production_entry_details` (columns on `production_entry`, `production_card`, `daily_plan`; existing entries backfilled with entry date = IST day of entry and order from the card line).
  - Production Entry (`/production/daily`): date (default today, back-entry up to 60 days, never future), shift A/B/C and operator name (remembered on the phone), material source (auto from the bar of the card's plan line: old stock / offcut = Old stock line, reserved new bar = New material bar; can be set). "+ photo" (phone camera, S3) after each saved entry. Cards with one cut length on several marks show a "cut L mm is on N marks" box: type the total, the app proposes the split (order priority, ready / balance), Satya corrects pieces per mark and confirms – all lines saved together (`split_group`) or none. "Other / Manual – to be mapped": choose the order + type mark no. + cut length (+ optional photo; remark mandatory only without an order); saved with `map_status = MANUAL`, flagged to Puja.
  - Mapping screen `/production/daily/map`: each manual entry with ranked released card lines (same order + operation; mark / mark-suffix / length / section) and BOM marks of the order (`matchManual` suggestion ★). Map to a card line = booked on the line like an entry (made / balance per stage, order stage status, overrun flag); map to a BOM mark = booked to the order / mark (production_entries). The UNPLANNED flag is cleared with the mapping; all logged. (Earlier order-first entries keep their own "Map now" on `/production/daily/old`.)
  - Entry list `/production/daily/list` (+ nav): date range / machine / order filters over `production_entry` plus the earlier `daily_production_entries` of the same range, pieces + MT per machine per day, done vs pending per mark (stage-wise from the cards; cutting vs BOM incl. earlier entries), photo links, Excel `/api/production/entries/export?from&to&machineId&orderId` (Entries, Per machine per day, Done vs pending).
  - Daily Plan: "Validate (Satya)" per card on a draft (Production role / production.edit; undo; a machine change or regeneration resets it), "Validated by … " on the card and the card PDF. Release needs every card validated; an Admin can release with an override reason (stored on `daily_plan.validation_override_*` and in edit_logs). Machine report tab takes a date range ("to") and an order filter (`dayReport({from,to,orderId})`; entries count on their production date), entries show date / shift / source / operator / photo.
  - Logic: `src/lib/planning/entryDetails.ts`, server `src/modules/production/server/dailyPlan.ts` (`bookOnLine`, `saveSplit`, `saveOther`, `mapManualEntry`, `validateCard`, `releasePlan`, `dayReport`), `src/modules/production/server/entryList.ts`. Tests: `node --import tsx --test tests/entryDetails.test.ts`.
  - To confirm with Puja: that Satya's card validation is the gate she meant ("validation by Satya before issue"), and whether Admin should be allowed to override it (built: yes, logged). Back-entry limit 60 days is a default.
- **Galvanising lots & zinc, legacy dispatch PO confirmation, short-closed / dormant orders, customer master, contractor quality, machine breakdowns** (Puja 01-12-2026: mail "Galvanising rates" (Satya), load-package mail msg 4, data checklist msg 6 items 8, 15, 18, 19, 24, 25, 32; migration `20261202270000_galv_lots_zinc_customers_machines`, additive).
  - `/execution/galvanising` (nav: Execution → Galvanising Lots & Zinc): each OUT challan is a lot; IN challans (trips) are linked to one or more lots with black kg returned + galvanised kg received (`galv_lot_links`, many-to-many; "Propose split" spreads a trip's galv kg over the galvaniser's open lots oldest first). Per lot: black sent, returned, balance, galv received, trips, actual zinc % vs contract zinc % (typed on the lot, else Costing Master `GALV_ZINC_PCT` of the galvaniser – a plain galvaniser row, or the item rows when they agree). Zinc issued by us (`zinc_issues`: date, galvaniser, kg (− = returned), rate (money roles), against lot / ref). Per galvaniser: black due, zinc required (black sent × contract %), zinc issued, zinc due (− = excess zinc with the galvaniser). Logic `src/lib/registers/galvLots.ts`.
  - `/admin/legacy/dispatch-po` (link from the Legacy Data KPI): the 1,793 S1 dispatch lines / 1,549 MT with status PO_TO_BE_UPDATED, grouped by customer + suggested planning PO; bulk "Confirm suggested PO", type the customer PO per group or per line, undo. Stored in `lg_dispatch_po_confirm` (lg_row / lg_dispatch untouched); view `lg_v_dispatch` (eff_status PO_CONFIRMED, eff_po, eff_lg_order_id, eff_order_id) now feeds dispatch history, order legacy counts, D8 and the Pending Orders legacy dispatch kg.
  - Orders: new close reason **Short-closed** (`orders.cancel_status = SHORT_CLOSED`, reason required, by + date; status "Short-closed", counted as closed everywhere). `/orders/dormant` (nav: Orders & Planning → Dormant Open Orders): open app + past (legacy) orders with no production / movement / galvanising / inspection / dispatch for N days (default 60); bulk Live (restarts the clock) / Short-closed / Cancelled (Admin, reason required). App orders close through the normal cancel flow; past orders get an `order_status_reviews` row and drop out of Pending Orders.
  - `/admin/customers` (nav: Administration → Customer Master): customers = `party_master` type Customer (same master + aliases as vendors), address, GSTIN (validated, PAN derived), PAN, state (canonical), contacts (`party_contacts`: name, designation, phone, e-mail, WhatsApp, primary). "Link dockets / orders by party" (Admin) fills `docket-party-name.customer_party_id` / `orders.customer_party_id` by party key or alias and creates missing customers from docket party names; missing address / GST / state / contact flagged.
  - `/admin/contractor-quality` (nav: Administration → Contractor Quality): rework orders → responsible contractor (`rework_orders.contractor_party_id`, vendor type FAB_CONTRACTOR); scrap / rejection booked per contractor and period (`contractor_scrap_entries`); allowed scrap / rejection % per contractor (`party_master.allowed_scrap_pct / allowed_rejection_pct`, blank scrap % = D29 threshold) vs actual, rework count / kg.
  - `/admin/machines`: new panel – operators / helpers per shift, processes, capacity (qty + unit), breakdown log (`machine_breakdowns`: from, to, reason, action; open = still down) and downtime hours per IST month for the last 6 months.
  - Test: `node --import tsx --test tests/registersM14b.test.ts`. On screen: link an IN challan to a lot and check balance / zinc %; confirm one suggested PO group on the legacy PO screen and see it in Legacy Data → Dispatch history as PO_CONFIRMED.
  - Needs data from Puja / Samrat / Satya: galvaniser contract zinc % (GALV_ZINC_PCT per galvaniser / item) and past zinc issue records; physical balance per galvaniser; customer PO for the 44 suggested-PO groups; customer address / GST / contacts; fabrication contractors in the vendor master with allowed scrap / rejection %; past scrap / rejection contractor-wise; machine manpower / process / breakdown values.
- **QAP v1.2 (Rev 2/3 format), logo, 7.1 = DCC on file for dispatch + invoice, F-09 instrument pickers, inspection-call notice, signed / client-approved QAP copies, RM supply conditions (Puja 01-12-2026 QAP mails 1-5, LCC Rev 2/3 mails, Satya QC + RM supply mails).** Migration `20261202290000_qap_v12_dcc_instruments_supply` (table `vendor_approved_sources`; columns `order_qap_checkpoints.files/call_id/call_status`, `order_qap_revisions.signed_copy_*/client_copy_*`, `qa_records.instrument_override`, `inspection_calls.qap_sl`, `rm_receipts.bundling_ok/spacers_ok/handling_remarks`).
  - Template QAP-GI-STRUCTURES **v1.2** (bundled, inserted on first read; new QAPs and new revisions use it, stored revisions keep their version and wording): only two hold points 4.1 and 7.1 – the WPS / PQR / welder clause is removed completely as in Puja's last mail to Satya (stage 3 = 3.1 fillet welds, 3.2 visual, 3.3 DPT on base-plate welds); new **1.10 bought-out cut plates** (thickness every size, 10 % dimensions per mark, 100 % count, edge, parent-plate TC, lot weighed, billing on actual weight; no TC -> 1.2); stage 5 = empanelled galvanizer, thickness at the galvanizer's works, **Preece / stripping at a NABL lab** on samples from each lot; 8.1 "at least 3 working days" (F-07) and holds released in writing (F-08); 8.3 F-09 with due dates; **Annexure A** F-01..F-10 printed after the general provisions; steel "standard makes as per IS 2062". F-07 = inspection call letter, F-08 = hold point release (the app's other codes unchanged: F-01 RM, F-02 bought-out, F-03 stage, F-04 galv, F-05 final, F-06 DCC, F-09 calibration, F-10 NCR). QA stage "Welding" now points to QAP 3.1.
  - **Ceebuild logo** (`public/ceebuild-logo.png`, `src/lib/ceebuildLogo.ts`) in the QAP header on every page and in the fabrication drawing title block (`renderFabPdf(model, logo)`).
  - **7.1**: dispatch entry and **invoice entry** (Registers `addInvoice`) are refused on orders with a QAP until 7.1 is released AND an F-06 Dispatch clearance record with the certificate file exists (invoice against a dispatch: order-level DCC or one for that consignment). Releasing 7.1 on the QAP tab is refused without that DCC record. Checkpoint "Records" = file uploads (S3 `qa-records/`, "+ file", Admin remove, audited); the note stays as a remark.
  - **Instruments (F-09)**: instrument / gauge fields of F-01, F-03, F-04, F-05 are pickers from the calibration register; past-due / inactive instruments are disabled. Server refuses a record naming an instrument not in calibration on the record date (msg 2 "cannot be selected"; msg 3's "flag, don't block" is about missing tests / records) – an Admin can save with an override remark (stored on the record, logged).
  - **Inspection call**: new "QAP checkpoint offered" (default = first unreleased hold point); approve / send / schedule / inspect write call date, planned date (if blank), call status and the confirmed-date response on that checkpoint (QAP tab shows "Call sent" etc.). Checklist item **QAP 8.1 notice**: fewer than the QAP's notice days (3, Sundays off) between call date and proposed date = red, Admin override remark (existing override, logged).
  - **QAP revision copies**: per revision upload the signed + stamped copy and the client-approved copy (QAP tab, Revisions table). Client-approved copy on the current SENT / COMMENTS revision sets it APPROVED and updates the approval-register entry (status Approved, date, ref, approved copy file).
  - **RM supply rules (Satya)**: Vendor master -> "Approved sources / makes per section" (material = ISA / ISMC / FLAT / PLATE / PIPE / ALL or a section). Indent supplier copy: new "Approved make" column (vendor's list for the section, else "Standard makes as per IS 2062 (mill TC)") and the 4 supply conditions under Terms. RM receipt form: "Sections segregated & bundled?" / "Flats on wooden spacers?" (+ remarks); a "No" becomes a vendor-notice item BUNDLING / SPACERS (accepted, no debit) through the existing receipt check -> vendor notice.
  - Tests: `node --import tsx --test tests/qap.test.ts tests/qaSupplyRules.test.ts tests/indentRules3011.test.ts`. Check: order #5 QAP tab -> new revision uses v1.2 (two holds, Annexure A, logo); try releasing 7.1 without an F-06 record -> refused; Registers -> add invoice -> refused until DCC; QA records -> F-01 instrument picker; Inspection -> new call with proposed date < 3 working days -> red "QAP 8.1 notice".
  - Still needed: the F-09 register data (instrument list from Satya's Excel), approved makes per supplier (Puja / purchase), Puja's F-01..F-10 layouts (titles in Annexure A are ours), and whether a DCC is per consignment (today one order-level DCC clears every later dispatch).

- **Home cockpit wired to the finance, mail-thread, QA, approval-register, outside job-work and contractor modules** (follow-up to Puja 01-12-2026 msgs 10-12; no migration).
  - KPI strip: total receivable / overdue from Tally T10 (`getReceivablesSummary`, app invoices only while T10 is empty), total payable / overdue from T11 (`getPayablesSummary`), net position = receivable − payable. Profit tile = **profit to date (earned)** from the finance module (sum of earned profit of orders whose cost heads are known); while Tally is not loaded it falls back to the PO-progress figure labelled **"Profit (estimate)"**.
  - Actions: **Reply to mail** per order thread awaiting our reply (button opens the Gmail thread), **answer client comments / revise and resubmit** for the latest live approval-register entry Approved with comments / Rejected (register QAP rows skipped when the QAP tab already asks for the reply), **Arrange N QA item(s) before the inspection offer** (TO BE ARRANGED flags on the order or on lots holding galvanised marks – same rule as the inspection-call block, calibration and consignment items left out), **Collect overdue receivable** per order / party from T10 (replaces the app-invoice overdue flag once T10 is loaded), **Calibrate instrument** for every overdue F-09 instrument.
  - Follow-ups: every approval-register document still Sent (> 3 working days flagged, Sunday off; Follow up opens the register's mail thread link when present, else a mail draft to the "sent to" address); the older in-app QAP / drawing follow-ups of an order are dropped when the register has that kind of entry. Outside job-work cards past required-by (party, pieces with the party; flagged until followed up). Contractor compliance documents expired / expiring in 30 days (latest document per vendor + type; expired flagged).
  - Order board: VA % actual = earned (else projected) VA from the finance module; PO-progress estimate shown with "est." while Tally is not loaded.
  - `/api/n8n/cockpit-digest`: new counts (mails awaiting reply, comments to answer, QA blocking, overdue receivables, calibration, approvals pending / > 3 wd, outside job overdue, contractor documents), `kpis`, `followUps`, and a "Follow-ups flagged" table / WhatsApp lines.
  - Speed: the new sources and the Tally summaries start at the beginning of the page load and run in parallel with the flags / forecast; Tally summaries are read only when the report is loaded (EXISTS check), per-order profit uses one `getFinanceOverview()` pass (Admin, T01 loaded) instead of `getOrderProfit` per order. Measured: cold 7.6 s, warm 0.7 s on the current data.
  - Code: `src/modules/cockpit/server/extras.ts`, pure rules `src/lib/cockpit/integrations.ts`, tests `node --import tsx --test tests/cockpitIntegrations.test.ts`. Test: open `/home` (7 mails awaiting reply, 7 register documents pending on the current data), GET `/api/n8n/cockpit-digest`.

- **Follow-ups: Part No. on shop / inspection / dispatch screens, supply hold, approved drawing in the part-drawing title block, threading block on the old daily entry.** No migration (uses `bom_pieces.part_no` / `supply_hold` from `20261202110000`).
  - Part No. (assembly prefix + approved item no., 4P-5 / BO-n / JB-n) shown as the key in front of the mark wherever the mark is shown, only when set (`src/lib/assembly/partNo.ts`, `src/modules/assembly/server/partNos.ts` – current BOM of the order, by BOM line id, else order + mark; `PartMark` UI): Production Entry (cutting / punching / … per machine), Daily Plan card lines + production card PDF (bold "Part No | Mark"), job card `/job-card/<id>` (lines + part-code split), Production plan view + its printed job card, inspection call (ready marks, call lines, result entry, Annexure-A mark cell "4P-5 / MARK"), galvanising challan "Pieces by mark" column and the mark pick-lists of the register forms. There is no mark-wise packing list or dispatch PDF in the app yet (dispatch is pieces / kg per vehicle) – the dispatch form shows the hold note instead.
  - Supply hold: BOM lines on DISCLAIMER hold are left out of RM planning (`loadPlanningInput`: indent generation, supplementary indent, RM jobs; warning "On hold – client confirmation: n line(s) …" stored with the indent) and out of dispatch quantities (Dispatch entry refused when cumulative pieces exceed BOM pieces less held pieces; warning after every dispatch). Red "On hold – client confirmation" note on the order's RM indent tab, DI / Dispatch tabs, dispatch form, production card line + PDF and the inspection mark list.
  - Approved drawing stamped in the title block of generated part drawings (`generateMissingPartDrawings` → `approvedDrawingLine` in `src/lib/fabdrawing/partAssembly.ts`): "Approved drg <no> Rev <r> · <letter no. dt date>", or red "Approved drawing not available (…)" when no approved sheet is on file; same line on the fabrication drawing sets (`src/modules/fabdrawings`, Basis row).
  - Old daily entry `/production/daily/old`: stages after cutting of a mark that goes to outside job work (threading) are refused unless the pieces were returned and checked (per order + mark, `assertOutsideClearedForEntry` → `checkOrderMarkStage` → `checkNextStage`); no outside card = blocked. Counted from the mark's first outside card. Manual (unmapped) entries are checked at entry with their mark; mapping manual entries later is not re-checked.
  - Tests: `node --import tsx --test tests/partNoSupplyHold.test.ts`. Check: order #5 → BOM part nos set → Daily Plan card / Production Entry / Inspection tab show "4P-5 MARK"; hold a line (AD disclaimer) → RM indent tab red note, generate indent → line not planned; Dispatch with more pieces than supply → refused.
- **Finance reconciliation: Tally purchase ↔ indent / PO and Tally job work ↔ app movements + rate contracts; compliance document files; contractor labour per piece / hole / cut / weld m (Puja 01-12-2026, Tally mail "Key checks"; legacy rules D15 / D16).** Migration `20261202230000_finance_reconciliation` (`recon_settings`, `recon_exception_notes`).
  - New screen **Finance → Reconciliation** (`/finance/reconciliation`, billing.view): exception counts per kind (click to filter), exception list (oldest first) with app vs Tally qty / rate, expected vs charged, diff %, age and the reason; click a row for the drill-down (app indent line / challan and Tally voucher lines, each linked: order RM Indent / Galvanising tab, Outside Job Work, `/finance/tally?table=…&id=…`) and "Mark explained" / "Re-open" with a remark (kept in `recon_exception_notes`, logged in edit_logs; explained exceptions are hidden unless "Show explained"). Empty state "Tally T05 / T06 not loaded" – nothing is compared until a report has rows.
  - Purchase (T05 RM lines vs indent lines "Ordered to" a supplier / local purchase): matched by our PO ref (indent "Ordered to" ref, exact or contained), else supplier + section for PO lines without a ref. Flags: purchase without indent / PO; PO line without purchase after N days; qty beyond tolerance (short only after N days – part deliveries inside the wait are not flagged); Rs/kg beyond tolerance. Section-wise inside a PO when every Tally line names one of its sections (dimensions match "MS Angle 50 x 50 x 6" ↔ ISA50X50X6), else PO totals. Ordered kg = ordered bars (else bars + buffer) × bar length × kg/m. Tally qty in MT / quintal converted to kg. Non-RM purchase lines (freight, testing …) without a PO are counted, not flagged.
  - Job work (T06 vs galvanising challans and outside job-work challans): matched by challan no. (ours OUT / IN or the party's return ref), else PO + party for returned work. Flags: charge without app movement; work returned (IN challan) without charge after N days; charged kg vs IN-challan kg (galvanised weight, else black; OUT kg when no IN matched) beyond tolerance; charged amount vs rate contract in force (vendor master, per kg or per piece; a contract line without process covers all, "galv" in the item = galvanising) × qty beyond tolerance; no rate contract for the party. Tally party → vendor by name / alias.
  - Tolerances and waiting days in `recon_settings` (default qty ±1 %, rate ±1 % as legacy D15, 15 days / 15 days; Admin "Change" on the screen, logged). Logic: `src/lib/finance/reconcile.ts` (pure), loader `src/modules/finance/server/reconcile.ts`.
  - Vendor compliance documents: file upload (PDF / photo ≤ 15 MB, S3 `vendor-compliance/`, `POST /api/vendor-docs/upload`, Admin) when adding a document and "Upload / Replace" on existing rows; "View" opens `/api/vendor-docs/file?id=` (vendors.view); rows without a file show "No file" in red.
  - Fabrication labour in the profit module now also uses contractor rate lines per piece / hole / cut / running m weld: counts from production entries by operation (cutting ← cropping / shearing, holing ← punching / drilling, welding, bending, marking ← numbering; a line without process: piece / cut → cutting, hole → holing, weld → welding), holes and weld metres per piece from the drawing features of the mark's latest approved drawing (`drawing_features`, BOM Drawing No.); one cut per piece cut; size band by the section's largest dimension. A mark without stored features → the head shows "–" with "Holes per piece of mark … not stored" / "Weld length of mark … not stored" (no estimate). With only unit lines (no per-kg line) the per-kg rate is no longer required.
  - Tests: `node --import tsx --test tests/reconcile.test.ts` (9 tests, synthetic rows). How to check: `/finance/reconciliation` shows the empty state now; load a T05 / T06 export with `scripts/tally_import.ts … ` (dry-run first) and reopen. Vendor Master → a fabrication contractor → Compliance documents → add with a file → View.
  - Still needed: Tally T05 / T06 data (nothing loaded yet); our PO refs on the indent lines ("Ordered to" ref is blank on all 58 supplier lines today – matching then falls back to supplier + section); rate contracts for galvanisers / job workers / contractors (only Bineet's plate rate is in); drawing features (holes / weld lengths) for the marks paid per hole / weld metre.

- **Daily Plan gaps: process route beyond cutting, order priority, card QR, 10 mm check, stock missing (Puja build guide 01-12-2026, mail 9 messages 1-6).** Migration `20261202240000_production_stages_priority` (tables `mark_route_override`, `production_priority`; columns `production_card_line.priority`, `cockpit_settings.priority_low_slack_days`).
  - Route per mark: edited route (new, `mark_route_override`, "edit route" on a draft card line – stage codes, AUTO = back) > approved-drawing steps > planning register PROCESS ROUTE > cutting only. Every route is put in the shop stage order cutting -> punching / drilling -> notching -> bending -> welding -> threading (outside, existing G.M. Dalui card) -> marking (numbering); card operations follow it. Editing on a draft plan regenerates its cards; logged in `edit_logs`.
  - Production Entry: each machine sees the card stages it works on with "ready here" (previous stage made, or pieces back + fit-checked from outside threading, less made here); ready lines first, High priority first; lines waiting for the previous stage are marked. Order → Production → Progress: new stage-wise table per mark (done / balance in nos and kg per stage, from the production cards).
  - Priority: per order High / Normal / Low. Default from the Home-cockpit forecast (`src/lib/cockpit/forecast.ts`, same inputs as "Deliveries at risk"): forecast red / amber = High; more than `priority_low_slack_days` (cockpit settings, default 30) before due = Low; else Normal. Admin sets it on the Daily Plan ("Order priority" panel, reason, logged). The plan nests bars in this order (`sortOpen`: reserved bars, then priority, due date, planning date); card lines carry the priority.
  - QR: card PDF has the card QR (Production Entry for the whole card) and a QR sheet with one QR per card line; the Daily Plan screen shows the line QR. Scanning opens `/production/daily?card=..&line=..`: every stage of that line with its machine, the stage with pieces ready pre-filled with the ready quantity (saved on leaving the box). Own encoder `src/lib/qr.ts` (no QR package), checked against a reference encoder. Link base = `APP_URL`, else `NEXTAUTH_URL`.
  - 10 mm rule checked: the daily plan cuts at the exact BOM length (or the verified blank length) – pieces are never rounded and no cutting margin is added (end allowance 0, kerf 3 mm from plan settings); bar lengths are the store / lot lengths, i.e. the indent's 10 mm-rounded custom lengths. A test proves every 10 mm-rounded custom bar takes its k pieces. No code change needed.
  - Stock missing: Daily Plan lists sections with open BOM balance and no bar to plan from (no store stock / accepted lot, or all bars already on open plans), with the orders and a "Raise indent" link.
  - Test: `node --import tsx --test tests/prodStages.test.ts tests/qr.test.ts tests/dailyPlan.test.ts`; Daily Plan → priority panel + stock missing; generate cards, "edit route" on a line, QR → open on the phone; Production Entry by machine shows "ready here"; Order → Production → Progress shows the stage table.
- **QA phase 2: limit checks + NCR (F-10), sampling counters, first-piece rule, 4.1 per fab lot, QA dossier (Puja 01-12-2026 QAP mails msg 2, Satya's QC formats).** Migration `20261202220000_qa_limits_ncr_sampling` (tables `qa_check_lines`, `qa_ncrs`, `qa_fab_lot_releases`). Pure rules `src/lib/qa/limits.ts` (tests `tests/qaLimits.test.ts`), server `src/modules/qa/server/phase2.ts`, `dossier.ts`.
  - **Check lines** (editable master, Admin, new screen **Execution → QA Check Lines (limits)** `/production/qa-checks`): per reading of a record format / stage – absolute min / max and / or a tolerance band on the required value (another column, `header.<key>`, or the "req / act" text of the column), mm or %. Seeded defaults (provisional until the Rev 3 spec with the 165 parameters is loaded): RM kg/m ±2.5 % (per heat), cut length ±2 mm vs drawing length (1 per 10 pcs), hole dia −0/+1 mm, pitch ±1 mm, fit-up dimension ±3 mm (1 per lot), weld length and fillet size no negative (fillet 1 per 10 welded pcs), coating each reading ≥ 70 µm (3 per GI lot), coating mean ≥ the required mean on the format (else 85 µm).
  - **NCR (F-10)**: saving a QA record checks every reading; out of limit = automatic NCR (one per record and mark, numbered `NCR/<order short code>/nnn`, readings and limits kept). Register on the order's "QA records & compliance" tab and company-wide **Execution → NCR Register (F-10)** (`/production/ncr`): no., order, lot, mark, defect, disposition (rework / use as is – needs who approved / client ref. / reject), root cause, corrective action, closed by / date; manual "Raise NCR"; Admin void. Voiding a record voids its open automatic NCRs. Open NCRs are TO BE ARRANGED items: they block the inspection call of the lot (or only the NCR's mark when it has one) and show on the compliance view. All changes in `edit_logs`.
  - **Sampling counters**: per check line rule 100 % / n per lot / n per m pieces / n per heat; required vs done per lot (RM lot, fab lot = galv OUT challan, GI lot = galv IN challan, consignment). Done = rows with the reading on records of the lot (or order-level records for marks of the lot); a "Pcs checked" column counts as that many. Stage lines only count pieces of marks whose routing needs that stage (welding / fit-up / DPT only welded marks). Heats of a fab lot = distinct heat nos. of the receipt lots of its marks. Shortfall = "SAMPLING …: x OF y – TO BE ARRANGED" (blocks the call like the other items). Table on the compliance tab. Orders with a QAP only.
  - **First-piece rule** (orders with a QAP): setup = mark on a machine (card line on the Production Entry screen). For cutting, drilling / punching / notching / bending and welding the first piece must pass the stage inspection (F-03 record with the mark, result PASS, machine blank or this machine, no open / reject NCR) before more than 1 piece is entered. Cutting of forming items: the first-off sample verified in the drawing map (`mark_first_off.verified_blank_mm`) is the pass – not duplicated. Applied in Production Entry (card lines, `/production/daily`), the auto-mapped entry and the order-wise Daily Production entry; Admin override with a reason (remark on the card entry screen), logged as `FIRST_PIECE_OVERRIDE` in `edit_logs`. Corrections (negative qty) are never blocked.
  - **4.1 per fab lot**: hold point 4.1 can be released per fab lot (marks + pieces, date, records note, Admin) on the compliance tab; a galvanising OUT challan is allowed when released pieces per mark cover everything sent OUT + the challan. The order-level 4.1 release on the QAP tab (existing data) still releases the whole order.
  - **QA dossier per consignment**: one PDF (`/api/qa/dossier?dispatch=<id>`) – cover + index (missing sections in red), QAP latest revision, mill TCs (receipt TC files + TC / NABL records with files), inspection records (incoming, bought-out, stage-wise), closed NCRs, galvanizing tests, final inspection, DCC, with attached PDF / JPG / PNG files bound in. Download from Inspection & Dispatch → Dispatch register (new "QA dossier" column) and the order's QA records tab. Dispatches have no mark list, so order-wide records go in; final inspection / DCC are the consignment's or order-level ones.
  - Test: `node --import tsx --test tests/qaLimits.test.ts tests/qaFlags.test.ts`; order #5 → QA records → add F-03 Cutting with drawing length 1000 / actual 995 → NCR raised, inspection call refused for that mark → close the NCR (rework, root cause, action) → flag gone; Production Entry on a card of an order with a QAP: 1 piece ok, the next refused until the F-03 record passes; release 4.1 for a fab lot and post a galv OUT challan within / above it; Dispatch register → Download PDF.
  - Still needed from Puja: the Rev 3 spec JSON (165 parameters with limits and sampling) to replace the default check lines, and the F-10 NCR layout.

- **Approved drawing on every part drawing / production card + first-off sample gate (Puja 01-12-2026, message 7).** Migration `20261202100000_approved_drawing_gate`.
  - Approved drawing master = the existing Approved Drawing Library (`approved_drawings`: drawing no. + revision unique, client (utility), letter no. / date, status Approved / Superseded) with its sheet in `drawing_files` kind APPROVED (S3). No parallel table. Uploading a sheet with a higher revision to a library drawing now adds that revision's master row (header + BOM lines carried over, letter no. / date from the upload dialog) and marks older revisions Superseded. Library rows with no sheet show "awaiting file" in red.
  - Link key = Drawing No. of the BOM line (`Drawing` column, else the drawing prefix of the mark) – `src/lib/drawingmap/approvedRef.ts` (pure, tested) + `src/modules/drawingmap/server/approvedRefs.ts`. Only the latest approved revision is shown.
  - Shown on: new screen **Execution → Part & Approved Drawings** (`/production/drawings`, per order: part drawing + approved drawing (no., rev, letter ref) per mark; angle / channel marks already cut first; list of Drawing Nos. without an approved sheet); Daily Plan production card lines (+ card PDF: approved ref per item, approved sheets appended after the part drawings); Order → BOM tab: new **Drawing** column with both links.
  - Missing flag: red "Approved drawing not available" on those screens and the card PDF. Release of a daily plan is refused while a card has such an item, unless an Admin records an override on that card (reason, who, when on `production_card`, logged in `edit_logs`).
  - First-off sample (forming items): per-mark "needs forming" flag (`mark_first_off`; default = flat / strip section or bend / bent / clamp / radius / forming in the description; editable). Until Satya enters the verified blank length on one sample, the daily plan puts only 1 piece of that mark on cards; afterwards the batch unlocks and the verified blank length is the mark's cut length in the cutting plan (card shows "cut at the verified blank length").
  - `scripts/lanarsy_approved_drawings.ts` (`--dry` supported): registers the Lanarsy SBPDCL drawing nos. in the master where missing (SBPDCL letter 2333 dt 28-07-2025), fills blank letter no. / date, prints the Drawing Nos. still without an approved sheet.
  - Test: `node --import tsx --test tests/approvedRef.test.ts`; open `/production/drawings` (Lanarsy order #2), Order #2 → BOM tab, Daily Plan → generate cards for an angle section → card shows the red flag → Release refused → Admin override → Release.
- **QAP updates, TO BE ARRANGED flags and QA records / F-formats (Puja 01-12-2026 mail "M14 – QAP template", msgs 3–5; LCC Rev 3 mail; Satya's request for QC formats).** Migration `20261202120000_qa_records_instruments` (tables `qa_records`, `qa_instruments`; column `order_qap_revisions.issued_ref`).
  - Steel make wording: QAP template QAP-GI-STRUCTURES v1.1 (bundled, inserted automatically the first time the app reads the template): 1.1 "make: {approved_make_clause}", default clause **"standard makes as per IS 2062"** (was "approved make list of the Purchaser / Client"); 1.2 no longer says "make is approved"; record column "Mill TC". Existing QAP revisions keep their wording; a new revision now takes the latest template version.
  - LCC (order #5, PO 42008150): `scripts/qap_lcc_rev3.ts` (idempotent, `--dry`) sets the order's make override to the IS 2062 wording, drops the "WRD Odisha approved make" clarification and records **Rev 3, 01-12-2026, SENT to LCC, issued as CB/QAP/MSDSS/001 Rev 3** (new `recordIssuedRevision`; the QAP tab shows "Issued as …"). Revs 1–2 were issued outside the app and are not stored.
  - No QUARANTINE status anywhere (there was none in the app). A steel lot without a traceable mill TC can be issued to production; it shows **NABL TEST TO BE ARRANGED** on the lot (RM receipt lots: receipt without mill TC; store stock: no TC / NABL record), on every job card / production plan job using it, and on the order's compliance view, until the NABL report (QAP 1.2) or the TC is uploaded against the lot. Other missing records work the same way (flags only, never a production block): incoming inspection per RM lot, bought-out inspection (BOM has fasteners), process inspection + DPT per fab lot (galv OUT challan), Preece / stripping per GI lot (galv IN challan, file required), final inspection per consignment, calibration F-09 (no instrument / overdue / no certificate). Rules in `src/lib/qa/flags.ts` (tests `tests/qaFlags.test.ts`). TC / NABL flags show on every order; the record flags only on orders with a QAP.
  - Only two hold points block: **4.1** (new: the galvanising OUT challan is refused until 4.1 is released on the QAP tab) and **7.1** (dispatch, unchanged). `src/modules/qap/server/guard.ts`.
  - Inspection call: cannot be approved / raised / sent / marked sent while a TO BE ARRANGED item is open on a lot holding one of the called marks, or on the order (bought-out, calibration). Not overridable. The inspection call panel lists the open items lot-wise.
  - New order tab **"QA records & compliance"**: lot-wise TO BE ARRANGED list with one-click "Close" (opens the matching record form for that lot), the two blocking holds, the record list (print, file, void with reason – never deleted) and blank formats for the order. Records: F-01 RM incoming, F-02 bought-out, TC / NABL report uploads, F-03 stage-wise process (cutting, drilling / notching / bending, fit-up, welding with weld length + fillet size per joint, DPT), F-04 galvanizing (5 coating readings + mean, Preece, stripping, NABL report no.), F-05 final inspection, F-06 dispatch clearance (DCC). Printable at `/qa-form/<id>`, blank at `/qa-form/blank?form=…&order=…`. Files under S3 `qa-records/` (`/api/qa/upload`, `/api/qa/file`). F-numbers are provisional (Puja's F-01…F-10 spec JSON was not available).
  - New screen **Execution → Calibration Register (F-09)** (`/production/instruments`): instrument, ID no., range, least count, calibration date, due date, agency, certificate upload, status (calibrated / due in 30 days / overdue / certificate to be arranged); print `/qa-form/f09`. Overdue instruments are flagged, not blocked (Puja msg 3 overrides msg 2's "cannot be selected").
  - Capability `qa.edit` = Admin, User, Production (Satya).
  - Test: open order #5 → QA records & compliance (stock lots used by its jobs show NABL TEST TO BE ARRANGED; add a NABL report with a PDF against one → flag gone); try a galvanising OUT entry on an order with a QAP and 4.1 not released → refused; try to raise an inspection call with open items → refused with the lot list.
  - Still needed from Puja / Satya: the Rev 3 spec JSON (165 parameters, limits, sampling) and the F-01…F-10 layouts to replace the minimal formats; NABL lab name for the forms; the factory's instrument list for F-09.
  - Not built yet (msg 2, superseded or later): per-parameter limit checks with automatic NCR (F-10), sampling counters, first-piece rule, QA dossier per consignment, per-fab-lot 4.1 release (4.1 is one release per order as in the existing checkpoint model).
- **Item-wise assembly drawings (AD) + approval register (Puja 01-12-2026, mail "Message 8").**
  - Tag regions: order → Drawings & mapping → **Item-wise assembly drawings (AD)** → *Tag approved sheets*: the client's approved drawing (drawing_files APPROVED, PDF or image) is rendered in the browser (pdf.js); drag boxes, tag each with an assembly prefix (free text: 4P, 8P, LA, LS, FB …) or EXCLUDE, a view title and the approved item nos shown in it ("1-5, 7, BO-3"). Saved per sheet page (`assembly_sheets`, `assembly_regions`) with a JPEG of the page (S3 `assembly-sheets/`).
  - Part no. on every BOM line (`bom_pieces.part_no`, `assembly_prefix`): prefix + approved item no. (4P-5); BO-n / JB-n kept; bought-outs get their assembly from the wording (foundation / anchor bolts → FB, four-pole → 4P …) or set by hand in the part-number list. Key for punching, cards, inspection, packing, dispatch (those screens do not show it yet).
  - *Generate / update ADs*: one PDF per assembly `CB/<docket>/AD-<prefix>` (`src/lib/assembly/render.ts`, pdf-lib): one sheet per tagged view (vector crop of the approved page; image / rotated pages from the JPEG), part list with Part No, fasteners / bought-outs, red DISCLAIMER rows, total kg; notes + red DISCLAIMER boxes, client approval box and title block with the logo on every sheet. Index **AD-00**: every AD with its weight, total vs the order BOM weight, red WEIGHT MISMATCH box and the lines not in any AD. Compressed copy (JPEG crops, smaller retry above 3 MB) stored next to it (kind ASSEMBLY_LITE). Files in S3 (`drawing_files` kind ASSEMBLY, item_key `AD:<prefix>`), opened by `/api/drawings/open?id=` (Drive upload not available). Only changed assemblies get a new revision; revisions continue after the ones already in the register and supersede the older file and its register entry.
  - Disclaimer engine (`src/lib/assembly/core.ts`): an item in the views but not in the BOM, or a structural BOM line of the assembly not in any view, prints as a red DISCLAIMER; BOM lines are put on `supply_hold` (excluded from supply) until "Client confirmed…" with the written ref. Views without an item list are reported as "check incomplete" (no holds).
  - Part drawings (`generateMissingPartDrawings`): when the order has ADs, only lines whose AD is approved in the register (and not on hold) get part drawings; orders without ADs unchanged.
  - Approval register (`approval_register`, `src/modules/approvals`): order tab **Documents for approval** + **Orders & Planning → Approvals Pending** (`/planning/approvals`, company-wide). Fields: type (QAP / drawing / AD / other), no., rev, date sent, to / cc, mail thread link, file / Drive link, status (Sent / Approved / Approved with comments / Rejected / Superseded), approval ref + date, approved copy upload (S3), client comments, disclaimer, days pending; > 3 working days (Sunday off) flagged red. Logged automatically: QAP "Mark as sent" / comments / approved (QAP tab), drawing for approval submitted / comments / approved / superseded, ADs "Mark as sent to client". Outside the app: "Add document" or n8n mail reader `POST /api/n8n/approval-register` (x-api-key). A newer revision supersedes older ones. All changes in edit_logs.
  - Inspection: new checklist item "QAP approved by the client" (order QAP APPROVED or the register's latest QAP entry approved) – red blocks raising the call (Admin override with remark), banner on the Inspection tab and the Documents for approval tab.
  - Order #5 (LCC PO 42008150) seeded by `scripts/approval_register_lcc_5.ts --apply`: QAP CB/QAP/MSDSS/001 Rev 2 (Superseded) and Rev 3 (Sent 01-12-2026); CB/CEE-000523/AD-00, AD-4P, AD-8P (3 sheets), AD-LA (item 21 disclaimer), AD-LS, AD-FB R0 sent 01-12-2026 (Sent); part nos / assemblies set on all 129 BOM lines (4P 62, 8P 36, LA 16, LS 12, FB 3). Drive file ids of Puja's JSON not available – add the links on the entries.
  - Migration `20261202110000_assembly_drawings_approval_register` (additive). Tests `tests/assemblyApprovals.test.ts`.
  - How to test: /orders/5 → Documents for approval (QAP Rev 3 Sent, red "Inspection offer flagged"); Drawings & mapping → AD panel → Tag approved sheets → draw boxes on page 1, tag LA, items "1-9, 21" → Save page → Generate / update ADs → open AD-LA (red disclaimer for LA-21, holds for LA lines not listed) and AD-00.
- **Financial module + Tally store + contractor billing master (Puja 01-12-2026: mail "Two more modules" §2, receivables / payables addition, Tally reports T01–T18 mail, contractor billing mail to Satya).** Migration `20261202150000_finance_tally_contractors`.
  - Tally store (`tl_*`, read-only, as exported, voucher GUID kept, from 01-04-2025, append by GUID – a re-sent voucher with a higher ALTERID updates its row, nothing is deleted): `tl_sales` (T01), `tl_purchase` (T05), `tl_jobwork` (T06), `tl_receipts` (T09), `tl_receivables` (T10, dated snapshots), `tl_payables` (T11, dated snapshots), `tl_stock_journal` (T14), `tl_load_run` (every load), `tl_order_links` (manual link of a Tally row to an order). Column rules in `src/lib/finance/tally.ts` (usual Tally headers + spellings; unknown columns kept in `raw`). Refused: any other report, file names that look like P&L / balance sheet / costing / quotation / payroll / bank, payroll / attendance / quotation / memorandum vouchers; bank / IFSC / account-number fields are dropped from `raw`. The JSON with the exact Tally paths (T01–T18) was not available – only the 7 reports the finance module needs are built; T02–T04, T07, T08, T12, T13, T15–T18 are still to be defined.
  - Loading: `node --env-file=.env --conditions=react-server --import tsx scripts/tally_import.ts T05 <file.xml|.xlsx|.csv> [--as-on YYYY-MM-DD] [--dry-run]` (always dry-run first – prints rows read / would load / rejected with reasons). Daily auto-sync: n8n POSTs `{report, asOnDate?, rows}` (or `{reports:[…]}`) to `/api/n8n/tally-import` with the usual `x-api-key`. The app never connects to Tally.
  - Finance menu (sidebar "Finance"): **Profit** `/finance` (every order: PO value, billed T01, collected T09, actual cost, interest, earned / projected profit, VA quoted vs actual with red < MIN_VA_PCT / amber < quoted, app estimate for reference; roll-ups company / client / project with share of total profit; month-wise trend), order detail `/finance/orders/<id>` (every cost head with drill-down to the Tally voucher `/finance/tally?table=…&id=…` or the app entry), **Receivables** `/finance/receivables` (T10: client-wise, order-wise, bills with due, overdue days, retention, expected collection, ageing 0-30 / 31-60 / 61-90 / >90), **Payables** `/finance/payables` (T11: grouped RM suppliers / galvanizers & job workers / fabrication contractors / transporters / others by vendor-master type, next 7 days due separately, linked order + our PO ref), **Tally Data** `/finance/tally` (what is loaded + read-only row / voucher view).
  - Cost heads (`src/modules/finance/server/profit.ts`, formulas in `src/lib/finance/profit.ts`): RM = T05 purchase lines whose order ref = an indent line's "Ordered to" ref (shared refs split by indent kg) + T14 issues at the weighted-average T05 rate; galvanizing / job work = T06 matched by galv challan no.; fabrication labour = per-kg contractor rate contract (vendor type Fabrication contractor) × kg produced; consumables + overhead = Costing Master `OVERHEAD_PER_KG` (new kind, monthly version) × kg produced; freight in / out, testing, other purchases = T05 by ledger wording; rework = app rework costs; interest = cost × days blocked (to the actual last receipt once collected, else expected collection) × INTEREST_PCT. A head whose Tally report is empty shows "–" and "Tally Tnn not loaded" – no number is put in its place; totals stay "–" until every head is known.
  - Order Overview (Summary tab, money roles): "Finance – profit now" strip – cost incurred to date, interest, net profit now (earned), projected profit, VA quoted / actual, receivable (T10) vs payables booked to the order (T11). Server helpers for the home cockpit: `getReceivablesSummary()`, `getPayablesSummary()`, `getOrderProfit(orderId)` (`src/modules/finance/server`).
  - Contractor billing master = vendor master extension: new vendor type FAB_CONTRACTOR; bill cycle + agreed deductions on the vendor; rate contract lines get process, unit basis (kg / piece / hole / cut / running m weld) and section-size band (mm); `contractor_workers` (name, processes, machines, active – never deleted); `vendor_compliance_docs` (labour licence, PF, ESI, insurance, work order; validity, expired / expiring ≤ 30 days flags, missing mandatory documents in red). Screen: Vendor Master → vendor (panels show for fabrication contractors / job workers). Data from Satya (due 05-12-2026) still to be entered.
  - Tests: `node --import tsx --test tests/finance.test.ts` (14 tests: VA, earned / projected profit, interest, weighted average, ref matching, contractor rate bands, roll-ups, ageing, payable groups, Tally parsing / mapping / XML / CSV, compliance flags). How to check: open `/finance` – every Tally figure shows "–" with "Tally T01 … not loaded"; dry-run an export with `scripts/tally_import.ts … --dry-run`.
- **Outside job-work card (threading at G.M. Dalui) + square bar keyway bin (Puja 01-12-2026, mails to Satya msg 12 / 14).** Migration `20261202160000_outside_job_work_keyway_bin`.
  - Threading is not done at Ceebuild. New tables `outside_processes` (THREADING / ANNEALING / OTHER + KEYWAY_BIN: default party, contact, check wording, lead days; Admin edits on the "Process master" tab), `mark_outside_process` (per mark "needs threading" override + thread size / pitch / length), `outside_job_cards`, `outside_challans` + `outside_challan_lines`, `keyway_bin_moves`; `production_card_line.outside_process`. Party "G.M. Dalui" (job worker, contact Wasim) added to the vendor master if missing. Galvanising stays on the existing per-order galvanising challans.
  - Detection (`src/lib/outsideJob/rules.ts`, tests `tests/outsideJob.test.ts`): BOM description / mark with "thread", "bolt" (not "bolt hole"), "stay rod", "eye bolt", "stud", J / U bolt, FB-/SR-/EB- marks; thread size from "M20", ISO coarse pitch. Editable per mark on Outside Job Work → "Marks needing threading".
  - Daily plan: generating cards routes threaded marks outside after cutting (THREADING leaves the in-house route, card line shows "→ outside job work"); release creates one outside card per such line (`OJ-YYMMDD-NNN`, qty = planned pcs, required-by = card date + lead days, part drawing of the line). Production entry: stages after cutting on that line accept only pieces returned AND checked ("Thread fit checked (nut runs freely)"); blocked otherwise.
  - Screen `/production/outside` (Execution → Outside Job Work): cards with sent / with party / back / cleared, overdue flag past required-by, balance per party; challan OUT (not more than cut on the production card) / IN (not more than with the party) for several cards of one party (`OJC-` / `OJR-` PDFs); check per return line (rejected pieces can be sent again); edit / close / cancel; manual card for marks not on a plan. Card PDF (thread data, check boxes, part drawing appended): `/api/production/outside/pdf?card=<id>`.
  - Square bar: new store-stock OFFCUT of a square bar section, job-card remnant returns of a square bar, and the new "Offcut / short end" field on cutting lines of the Production Entry go to the "Square bar – keyway (G.M. Dalui)" bin (any length, never scrap; other sections: store offcut ≥ min. usable offcut, else scrap). Bin balance + movements + "put pieces in (from scrap area)" + challan to G.M. Dalui (`KWC-`, the only way out) on Store Stock. `assertNotKeyway()` is the guard for any future scrap sale.
  - Test: plan a day with a foundation-bolt mark → Generate → card line shows outside → Release → card OJ-… on /production/outside; enter cutting, send out, receive, tick the check → the next operation accepts the cleared pieces only. Store Stock: add an offcut "SQ BAR 12" → it shows in the keyway bin, not in the stock list.

## 2026-12-01

- **Home cockpit (Puja 01-12-2026, mail msgs 10–12; msg 12 restructures the top into 3 panels).** New `/home` (sidebar Overview → Home), one screen top to bottom:
  - KPI strip: pending orders MT + Rs unbilled, dispatched this month, billed, collected, outstanding, profit (projected net from PO progress, Admin) and VA % achieved, total receivable (+ overdue). Total payable / net position show "–" with the tooltip "source not loaded (Tally T09/T10/T11)" until the finance module / Tally T11 is loaded.
  - **Actions to be taken (by me)**: held offers, BOM checks "Pending – Puja", manual prices to approve, rework to decide, drawings / QAP to send or answer, vendor notices to decide, production-card holds, inspection calls due, DI to dispatch, short RM lots, quote-vs-drawing scope / price differences, overdue invoices, securities, plus every red delivery ("Expedite RM" / "… inform client of revised date"). Sorted by due date; overdue red, due ≤ 2 days amber; one button each.
  - **Follow-ups required (others owe us)**: drawings and QAP awaiting client approval, inspection date / MC awaited, vendor acknowledgements, rework material returns, BOM from client, DI after MC, galvanizer returns, indent RM not received, Satya's part-list validation. "Mail" (mailto, or the Gmail thread when known) / "WhatsApp" (wa.me) opens a draft and logs the date in new `cockpit_followup_log`; flagged red after 2 working days without response.
  - **Deliveries at risk**: per open order (PO delivery due) and per open DI; forecast stage by stage (pure `src/lib/cockpit/forecast.ts`, tests `tests/cockpitForecast.test.ts`), slip days and delaying stage; supplier promised date entered inline (new `rm_indents.supplier_promised_date`). Click a row for the stage breakdown.
  - Order board (stage, next action, balance MT, due, days late, VA % quoted / actual) and Factory today (released daily plan vs production entries per machine, bottleneck, average daily output).
  - Forecast defaults (Admin "Forecast settings"): new `cockpit_settings` (RM default lead 15 d, default output 5,000 kg/day, galv turnaround 7 d, inspection 3 + 1 working days, dispatch 1, amber 3, follow-up flag 2 working days); changes logged in edit_logs.
  - **Pending orders as on date** (`/home/pending-orders`, Puja's M-list): app + legacy orders, planned / dispatched / balance MT, stage, delivery date, days overdue; legacy planning repeats removed before summing (BW25Y-00006: 320.6 → 168.1 MT, 49 repeat lines dropped).
  - Daily digest for n8n: `GET|POST /api/n8n/cockpit-digest` (x-api-key) → `{ subject, html, whatsapp, counts, actions, deliveriesRed }` (the 9 am n8n workflow is to be created in n8n).
  - Migration `20261202140000_home_cockpit`. Test: open `/home`; `node --import tsx --test tests/cockpitForecast.test.ts`.
- **Planning register clean-up and derived workbook removed from the legacy tables (Puja 01-12-2026, M-list high priority).** Migration `20261202170000_legacy_exclusions_dedupe`.
  - S4 (`lg_planning_bom`): new loader rule `"exclude": ["formula_residue"]` (`src/lib/legacy/planningClean.ts`). Rows that are only leftover formulas (blank / 0 / #N/A / #REF!) and rows with no PLANING NO stay as-is in `lg_row` (read-only) but are flagged in the new `lg_row_flags` table; every per-source view (`viewSql`), the difference rules and the register import skip them. Applied to the loaded 28-11 rows: **874 excluded** (872 formula residue + 2 cancelled lines with no planning no, rows 2005 / 2008), 2,566 kept. The 30-11 snapshot could not be read from this machine (Google connector not connected) – re-export it and run `scripts/legacy_load.ts --only=S4 --dir=…`.
  - Puja's derived workbook (`Data_Derived_from_Samrat_30-11.xlsx`, 13 tabs, 11,167 rows): `lg_source.status = EXCLUDED` (rows kept, FK-safe); the `lg_derived_*` views return nothing, the manifest marks it EXCLUDED (never loaded again), rules D6 (derived balance / mark-wise opening) and X2 / X3 no longer use it, the job-work opening balance from tab 17 is hidden. App logic instead: job worker balance (`lg_v_jw_balance`, S1), planning-wise status kg (new `lg_v_planning_status`), day-wise movement kg (new `lg_v_day_movement`), dispatch / customer-PO dispatched (`lg_dispatch`, `lg_v_order_summary`), stage per line (`lg_v_order_stage`); new tabs on Administration → Legacy data.
  - Repeated planning lines (same planning no + PO + mark + item + member + section + length + qty, BOM SL NO ignored): first line kept, the others flagged – `lg_row_flags.duplicate_of` (S4: 94 rows) and `register_lines.duplicate_of_id` (migrated register: 102 lines in 41 groups, 1,14,454 pcs / 209 MT over-stated; e.g. CPL0000001 / BW25Y-00006 mark 8ABCL-1: 45 lines of 2,200 pcs → 1). Planning register screens, order stage / pending, planned MT, RM ordered-vs-received, the daily-plan route lookup and the difference rules ignore them (movements booked on a repeat count on the kept line). The importer marks them on every run and leaves them out of draft BOMs.
  - S5, S6, S7, S8, S10 added to `scripts/legacy/sources.json` as PENDING_ACCESS (S9 EXCLUDED – quotations not loaded): the sheets could not be read from this machine.
  - Run / test: `node --env-file=.env --conditions=react-server --import tsx scripts/legacy_clean_planning.ts [--apply]` (re-runnable), `node --import tsx --test tests/legacyPlanningClean.test.ts`; /admin/legacy (count report shows EXCLUDED, new tabs), /planning/register ("repeated lines hidden").
- **Order → Mail threads (Puja 01-12-2026, M14 mail 9 point 1).** New order tab "Mail threads" (`src/modules/orderMails`): every Gmail thread of the order with a clickable link (`https://mail.google.com/mail/u/0/#all/<threadId>`), subject, participants, first / last date, last sender, flag "Awaiting our reply" (last sender external) / "Awaiting their reply" (last sender laserpowerinfra.com / ceebuildcompany.com / gmdalui, plus Arpan's and the Laser entry desk's gmail boxes), category (Enquiry/Offer, PO/Order, Drawings, QAP, Inspection, Dispatch, Billing, Supplier, Internal – from subject keywords, editable; a hand-set category is never overwritten). Add thread by pasting a Gmail link; Remove (stays removed – the matcher does not re-add it); "No reply needed" clears the flag until a newer mail comes. All edits in edit_logs.
  - Table `order_mail_threads` (migration `20261202130000_order_mail_threads`). First date = from the hex thread id (the first message's timestamp), since the archive keeps only the last date.
  - Matcher (`src/lib/orders/mailThreads.ts`, unit tests `tests/orderMailThreads.test.ts`): PO no. (whole words, also the last part of long PO nos.) and docket no. anywhere in the thread; distinctive project words in the subject only (RDSS / PROJECT / PKG / utility names … dropped; a project shared by several orders maps only with another reason) and only when Ceebuild or the client is on the thread (the mailbox is shared with the Laser group's cable / conductor jobs on the same projects); client domain only when it belongs to one open order (PO contact e-mail + external domains of threads mapped by PO / docket / hand), Ceebuild is on the thread and it is at most 180 days older than the PO.
  - n8n: `GET /api/n8n/order-mail-threads` (open orders' search terms and domains), `POST /api/n8n/order-mail-threads` `{threads:[{threadId, subject, sender, to, cc, date, msgCount, text}], orderId?}` (x-api-key) → upserts. Script `scripts/map_order_mail_threads.ts [--dry]` runs the matcher over the MySQL archive for all open orders; `scripts/seed_order5_mail_threads.ts` seeds the 7 threads Puja listed for order #5 (PO 42008150).
  - For the home cockpit: `awaitingReplyThreads()` / `awaitingReplyCounts()` from `src/modules/orderMails/server`.
  - Test: order #5 → Mail threads tab; paste https://mail.google.com/mail/u/0/#all/1a21121d78f1b023 on another order → added.

- **Vendor master + automatic discrepancy notice to the vendor at material receipt (Puja 01-12-2026; Bineet + LCC plates 30-11).**
  - Vendor master = the party master: `party_master` gets vendor code (V-0001…), vendor types (RM supplier / bought-out / job worker / galvaniser / transporter), status (active / on hold), state, factory address, contact, mobile, WhatsApp, e-mails for PO and for quality issues, items supplied, payment terms, agreed plus tolerance (null = settings default +20 / +30 mm, never negative), remarks; old spellings stay in `party_aliases`. New `vendor_rate_contracts` (rate with effective dates). Loader `scripts/vendor_master.ts` (dry-run / `--apply`, re-runnable; seed `scripts/vendor/vendors_seed.json`): legacy parties + app supplier fields (receipts, indent "Ordered to", Costing Master quotes, galvanising challans) → 37 vendors, old free-text entries linked by alias (`vendor_id`), text kept. Customers, Ceebuild / OWN and the local purchaser (Avirup) are not vendors. Bineet Enterprise (V-0022) added with GSTIN, addresses, phones, mail and rate contract Rs 70/kg plates cut pieces from 30-11-2026.
  - No free text: RM receipt supplier, indent "Ordered to" supplier / quote and galvanising challan galvaniser are picked from the vendor master (`VendorPicker`, old names pre-selected by alias, score shown); an ON HOLD vendor gets no new orders. Indent lines get a delivery date (schedule).
  - Receipt: vehicle no, invoice rate (money roles), mill TC upload + make, photos (S3 `rm-receipts/`, `/api/rm-receipts/upload`), and per lot the PO line it is against. On save the 7 checks run against the PO line (`src/lib/vendor/checks.ts`): length below ordered → size lot rejected in totality (re-planned short lot within 2 % scrap stays accepted with its debit); above ordered + vendor tolerance → accepted with D20 debit (excess length × kg/m × Costing Master scrap rate + rate difference × kg); length not ordered → on hold; qty / kg ± settings % vs the PO line (short only once the delivery date has come; kg band ordered … ordered + tolerance); section / thickness → rejected; kg/m below IS weight by more than the settings % → on hold; no mill TC → on hold.
  - Any failure → `vendor_notices` (one per receipt, items in `vendor_notice_items`) and immediately: e-mail to the vendor's quality address, cc purchase + GM (recipients in `vendor_notify_settings`, not code) through n8n "ceebuild-send-mail", and WhatsApp template from the company WhatsApp Business number (`src/lib/whatsappBusiness.ts`, env `WHATSAPP_BUSINESS_TOKEN / _PHONE_ID / _API_URL`; not configured → queued "pending – WhatsApp Business not configured", sent by the hourly run once configured). Messages carry PO, GRN, vehicle, ordered / received, discrepancy, decision, debit, photos and the public acknowledge link `/vendor-ack/<token>` (no login, only that notice; POST `/api/vendor-ack/<token>` exempt in proxy.ts). A client / project / order name check blocks any vendor message that would leak one. Every message is logged in `vendor_messages`.
  - Safety: nothing is sent unless env `VENDOR_NOTIFY=on` AND the settings switch is on AND not a test run; otherwise logged BLOCKED with the reason. Both are OFF.
  - Follow-up: `POST /api/n8n/vendor-reminders` (x-api-key, n8n hourly) → reminder e-mail + WhatsApp after 24 h (settings) without acknowledgement, first one flagged to the GM. Outcome on the receipt screen (Replaced / Debit note raised / Accepted); debit note PDF (`src/lib/vendor/debitNotePdf.ts`, DN-yyyy-nnnn, stored in S3, `/api/vendor-notices/<id>/debit-note`) mailed to the vendor with accounts (settings) in cc, DN no. put on the lots. All changes in edit_logs.
  - Performance (auto): per vendor receipts, % with discrepancy, lots rejected, avg delay vs delivery date, debit value, response time, score 0–100 (weights in settings) – on the vendor master and in the indent supplier comparative.
  - LCC Chelligada (PO 42008150) plates: `scripts/vendor_lcc_plates.ts` → supplementary indent IND-5-1 (issued): 38 plate sizes ordered to Bineet (44 lines, one per BOM orientation), 735 pcs, 2,004.99 kg, Rs 70/kg (≈ Rs 1.40 lakh before GST), "Ordered – PO ref. awaited"; 4 sizes from stock (150x608x10 ×4, 120x608x10 ×3, 90x180x10 ×16, 40x260x6 ×2). Each size mapped to its BOM marks / structure (4-pole, 8-pole, Transformer LA, Lightning Spike) and the order's GA / approved drawings (indent plan `plateMap`). PO cost progress takes the plates at the ordered Rs 70/kg (receipts on actual weight).
  - Screens: Administration → **Vendor Master** (`/admin/vendors`, list + `/admin/vendors/<id>` detail / edit, notification settings – Admin; Production read-only without rates); order → RM receipt: new fields + **Vendor discrepancy notices** panel; RM indent "Ordered to" with vendor picker + delivery date; galvanising register galvaniser picker; supplier comparative shows the vendor score.
  - Migration `20261201410000_vendor_master` (additive; backups `*_bak_0112v`). Tests `tests/vendorNotify.test.ts`. Dry run `scripts/vendor_notify_dryrun.ts scratch/vendor/notify_dryrun.md` (sample receipt, nothing saved or sent).
- **Production: Daily Plan → production card → Production Entry (Puja's build guide 01-12-2026) replaces the order-first daily entry.**
  - Tables (migration `20261201230000_daily_plan_cards`, additive, Puja's names): `daily_plan` (DRAFT / RELEASED / CLOSED, released by / at), `daily_plan_line` (section, bar length, qty_bars, qty_kg = bars × length × kg/m, source auto: old stock / reserved new bar / offcut), `production_card` (PC-YYMMDD-NNN, cutting pattern JSON, bars used, scrap mm / %), `production_card_line` (order / PO, client, mark, BOM line id, part code, cut length, planned pcs, part drawing file, approved drawing no., process route), `card_operation` (operation, machine, sequence, planned pcs / kg), `production_entry` (every entry a new row, server time, machine, user, device; corrections negative with remark), `daily_exceptions` (flags to Puja: over-production, Other (not planned)).
  - Rules (`src/lib/planning/dailyPlan.ts`, tests `tests/dailyPlan.test.ts`): open BOM balance = BOM qty (validated BOMs of open orders) − cut (production_entries) − still to cut on open cards; priority = reserved bar (old stock, then received lot) → priority level → delivery due → oldest planning date; pieces from the top of the list nested first-fit-decreasing, left-over filled with the next pieces that fit, identical bars = one pattern; kerf / end allowance from Planning Settings. Route = approved-drawing steps, else the planning register "INVOLVE PROCESS", else cutting only (flagged). Machine = first working machine of the operation (machine master), changeable before release.
  - Screens: Execution → **Daily Plan** (`/production/plan`, Admin edits; Production views): multi-line plan (section list = open BOM balance only, bar length list = stock / reserved with nos available; open balance pcs / kg and plan kg shown), Save draft, Generate cards (validation: never more bars than available; warning above open balance), cards with pattern / scrap / pieces per order / mark / part drawing, machine per operation editable, Release (machine plan logged in edit_logs), Close; Print cards = PDF `/api/production/cards/pdf?plan=|card=` (part drawings appended); tabs Machine day report (planned vs made pcs / kg, first / last entry, longest gap, card status, roll-up by mark, bars) and Flags to Puja (clear with note). Execution → **Production Entry** (`/production/daily`, phone): machine (remembered) or card no., released card lines with planned / made / balance / previous operation, qty saves on leaving the field ("saved hh:mm"), warnings for over-production (flagged) and more than the previous operation; Other (not planned) with mandatory remark (flagged). Within-plan pieces are booked to `production_entries` (order / mark stage status). Earlier entries stay at `/production/daily/old`.
  - How to test: Daily Plan → Flat 50x6, 6000 mm, 10 bars → Generate cards → Release → Production Entry → SH1 → type a quantity and leave the field. Live check: `scratch/daily_entry_check.md`.
- **Rework order (Puja 30-11-2026).**
  - Orders → **Add rework order**: against an existing parent order (normal PO); basis document = the client's return / rejection mail instead of a PO copy (upload .eml / .msg / .pdf, or link a thread from the mail archive – the newest message is stored as an .eml in S3 under PO documents, kind REWORK_BASIS); none = "Basis mail to be attached". Fields: parent PO, client / project / state (from the parent), reason, items and qty returned (mark, nos, kg each, weight), rework operation, where (in-house / job work / to confirm), job worker, target date, status, status note.
  - A rework order is an `orders` row (`order_type = REWORK`, `parent_order_id`, number `RW-<parent PO>-<n>`, contract value Rs 0, no billing) with the returned items as its BOM marks (bom_upload source REWORK) and a routing for the rework operation (no cutting; threading for re-threading), so the normal Production entry, Inspection call and Dispatch tabs take it. Returned-material receipt (per mark, challan, kg) on the rework panel moves the status to "Material received".
  - Orders list: "Rework" tag with the parent PO no. in brackets; status "Rework – awaiting return / material received / …" until production / inspection / dispatch data exists. Order page: rework panel (basis mail link, items, fields, receipts, costs) and rework step bar; the parent PO shows its rework orders.
  - Cost of rework (job work, transport to factory, transport back, other; Rs, date, ref) is booked against the PARENT PO: new cost category REWORK (ACTUAL) in the PO cost progress / interest / net profit (`src/lib/costing/poProgress.ts`, loader `src/modules/poIntake/server/poProgress.ts`); rework orders are left out of the Control Tower profit roll-up and have no profit of their own. Costs hidden from Production.
  - First rework order entered on the live DB (`scripts/rework_sasaram_3011.ts`, idempotent): **RW-UA25Y-00013-1** (order #27, rework #1) against PO UA25Y-00013 dt 07-03-2026 (order #17, RDSS Sasaram, Laser Power & Infra Limited, Bihar / SBPDCL): thread mismatch; Stay rods SR 4,000 × 2.848 kg = 11.392 MT (3 nuts each), Eye bolts EB 500 × 0.860 kg = 0.430 MT (2 nuts each), total 11.822 MT; re-threading to M16 × 2; where "To confirm" (job work at Bhabua – die trial pending – or in-house, Satya to confirm); status awaiting return of material, die trial result pending. Basis: archive thread 1a167fbfcab66db2, Durgapada Maity's mail of 28-11-2026 (document #166).
  - Migration `20261201400000_rework_orders_offer_autosend` (additive): `orders.order_type`, `orders.parent_order_id`, `rework_orders`, `rework_receipts`, `rework_costs`. Tests: `tests/rework.test.ts` (cost booked to the parent, items, routing). How to test: /orders → search UA25Y-00013 → open the Rework row; add a cost → PO UA25Y-00013 → PO details shows "Rework (job work, transport)" in the cost and a lower net.

- **BOM check amendment – offer sent automatically when all checks pass (Puja 01-12-2026, point 1).**
  - All C1–C12 pass ("Approved – auto") → the offer PDF is generated on the server and mailed to the party automatically (n8n `ceebuild-send-mail`, cc the approver mail) – no Puja approval. Any fail → offer held for Puja (existing mail with failed checks + AI explanation); her **Approve** now generates and sends the offer.
  - Safety: global **OFFER_AUTO_SEND** (`plan_settings.offer_auto_send`) defaults **OFF**: everything runs except the mail to the party, logged as "would send". Mail is also never sent from tests, with `OFFER_MAIL=off`, or without n8n. Identical offer content is never sent twice for a docket.
  - Held also when: "Hold for Puja" on the docket or the party (Admin, docket costing page), offer problems (manual price not approved, not in the enquiry unit, finish not specified, no value), no party mail (docket offer mail, else the enquiry mail sender; our own domain excluded), BOM changed after the check. Admin "Approve & send offer" releases a held offer.
  - Log: `offer_sends` per offer – check report (run, counts, results), offer PDF in S3, value, to / cc, sent time, reason; edit_logs row each. Docket costing page → card "Offer to the party (automatic)" (switch, holds, party mail, server PDF link, log).
  - Server offer PDF (`src/lib/offer/offerPdf.ts`, pdf-lib): same content as `/quotation/<id>` (cover letter, terms, Annexure-A) with the rate only in the rate column and no internal notes; preview `GET /api/offers/<docketId>/pdf` (blocked like the page until the BOM is approved). Offer lines now come from one loader shared with the quotation page (`src/modules/offer/server/data.ts`).
  - Daily summary to Puja: `POST /api/n8n/offer-daily-summary[?date=][&dryRun=1]` (x-api-key) – offers sent automatically today (switch OFF: "would have been sent"), sent after approval, held, failed – for an n8n daily schedule (to be added in n8n).
  - Activation / maintenance scripts do not trigger offers (`skipOffer`). Dry run (read-only): `scripts/offer_autosend_dryrun.ts` → `scratch/offer_autosend_dryrun.md` (01-12: only CEE-000540 would go out – to the enquiry sender – the rest are held on failed checks).
  - Tests: `tests/offerAutoSend.test.ts` (global OFF, hold flags, failed checks, blockers, daily summary content, PDF pagination).
- **Item 26 (Puja 30-11): galvanising cost in the Costing Master + Satya's galvaniser data (01-12).**
  - Zinc rate = the actual UIC zinc purchase rate. Dated versions ACTUAL: Rs 450 (13-10), 435 (22-10), 430 (03-11), 390 (26-11), from the UIC RM RATE sheet. The LME-based estimate (Rs 389, 28-11, #144) is **withdrawn** (new `cost_rates.withdrawn_*`): it stays for the costings that used it but is never used again. New rows come from n8n: `POST /api/n8n/rm-rate` {item, rate, date, source} (x-api-key), which is idempotent (CREATED / UNCHANGED / DUPLICATE) and logged. The workflow is described in `docs/ZINC_RATE_FEED.md`.
  - "Zinc rate older than N days": N = Planning Settings → Zinc rate age limit (new `plan_settings.zinc_rate_max_age_days`, 15). It shows on the costing (red flag), the Costing Master (badge) and the Control Tower (`ZINC_RATE_STALE`). Steel RM stays at 7 days.
  - Zinc pick-up by section (`src/lib/costing/zinc.ts`) = surface m²/kg (from the section key dimensions + standard kg/m: flats 2(w+t), angles 2(a+b), ISMC 2h+4b, pipes π(2OD−2t) with OD from IS 1239 and wall from kg/m, rounds, squares, plates) × coating mass (new kind COATING_GSM: DEFAULT 610 g/m², ISO1461|THK bands 325/395/505/610 when the BOM spec says ISO 1461) × galvaniser efficiency (new kind GALV_EFFICIENCY, DEFAULT 1.0). Flat ZINC_PCT only as the fallback for sections that cannot be measured (named in the messages). Used in the costing (galv weight, zinc cost, despatch weight) and in BOM check C9 (same function).
  - New BOM field "Galvanising spec" on the item costing page (`item_boms.galv_spec`; blank = 610 g/m², "ISO 1461", "610 g/m2", "86 micron"). The lines table shows the zinc % per line (tooltip: working) and the galv split labour + zinc + transport; the costing sheet PDF shows the average pick-up.
  - Galvanisers (Satya 01-12): GALV_RATE is now per subject (DEFAULT = Sinha Rs 4.03, unchanged), plus SOLITARE / UNIQUE / DC POWER / SINHA | STRUCTURAL / THIN / PIPE / RE_GI from the bills (Solitare 21-11, Unique 02-10, DC Power 25-11) and GI master.xlsx. New kind GALV_ZINC_PCT holds 95 contractual zinc % rows (galvaniser|item|IS/CS). New kind GALV_TRANSPORT_ROUTE holds the transporter chart from 01-04-2026 (Sanjay Rs/MT, Mangal >10 MT Rs/MT and <10 MT Rs/trip, 50 rows). There is a GALV_EFFICIENCY UNIQUE 1.53 row from challan 408/1/26-27. Loader: `scripts/item26_galv_masters.ts` (with `--dry`; idempotent; edit_logs).
  - Recost: `scripts/item26_recost.ts` (dry run by default; `--save` makes new draft costings at the reference costing's date and VA %; it never applies them). It made drafts #36–#40. Report: `scratch/item26_recost.md`.
  - Migration `20261201400000_galv_cost_master`. Backups: `cost_rates_bak_0112i26`, `item_boms_bak_0112i26`, `plan_settings_bak_0112i26`, `item_costings_bak_0112i26`.
  - Test: `tests/zincPickup.test.ts` covers Puja's reference values ±0.15 pt, the 3 mm flat at Rs 27.2/kg vs Rs 19.3, ISO bands, efficiency, the age flag and the feed parsing / idempotency. To check by hand: open item costing CEE-000540 and see the 3 mm flat at 5.8% Zn. The Costing Master shows the withdrawn 389 row and Rs 390 in force.

- **S11 Power BI "CEEBUILD ORDER TO EXECUTION" (Samrat's report, Puja mail 01-12-2026) – built, waiting for access.**
  - `src/lib/powerbi/`: Azure AD token (service principal client-credentials, or delegated refresh token; env `POWERBI_*` only, "Power BI access not configured" when missing), `executeQueries` (401 / 403 → "Build permission missing / tenant setting Dataset Execute Queries REST API disabled", 429 Retry-After, payload errors), `discover` (COLUMNSTATISTICS + row counts), `extractTable` (paged under 100,000 rows / 1,000,000 values: date / numeric ranges bisected or text TOPN keyset, chosen from COLUMNSTATISTICS; 'Table'[Column] prefixes stripped), `datasources` (+ guess Tally / Google Sheets / AppSheet), key proposal, append plan, page → table → rule matching. Ids / pages / limits / rule map in `scripts/legacy/sources.json` (S11, skipped by legacy_load.ts), keys in `scripts/legacy/powerbi_keys.json` (all TBD).
  - Run (`src/modules/powerbi/server/run.ts`): each table loaded AS-IS into the legacy store as source S11 (`lg_source` / `lg_row`, views `lg_s11_<table>` all versions + `lg_s11_<table>_latest`), appended by key – a changed row with the same key is a new version row, never an update; TBD = whole-row match. Latest snapshot per table replaced each run. Failure (FAILED / PARTIAL) mailed to Puja via the n8n "ceebuild-send-mail" workflow; NOT_CONFIGURED is logged only.
  - Endpoints (x-api-key = N8N_API_KEY): `POST /api/n8n/powerbi-extract[?mode=discover][&async=1]` (n8n daily 13:30 UTC = 19:00 IST), `GET /api/n8n/powerbi-extract/snapshot[?table=…&offset&limit]` (README + run log + one tab per table for the Google Sheet "CEEBUILD POWER BI EXTRACT", written by n8n).
  - Screen: Administration → Legacy data → new tab **S11 Power BI** (access status, tables, rows, last refresh, keys in use / proposed, page → table match, rules fed by S11, runs with errors and datasources, last discovery report; Admin: Run now / Discover). Difference rules: new X4 receivables / payables, X5 stock, X6 non-RM purchases; S11 pages mapped onto D6, D7, D15, D16, D25, D28, X1, X4–X6 (`legacy_rule_sources`, "pending source S11" until data exists; shown in the rules tab "Needs").
  - Script `scripts/powerbi_s11.ts status | discover | extract` (discover writes the report + proposed keys for Puja to `scratch/powerbi/`). Setup for IT / Samrat: `docs/S11_POWERBI.md`.
  - Migration `20261201300000_powerbi_s11` (additive: `powerbi_runs`, `powerbi_tables`, `powerbi_snapshot`, `powerbi_row_keys` insert-only, `legacy_rule_sources`, rules X4–X6). Tests: `tests/powerbi.test.ts` (mocked HTTP). How to test: /admin/legacy → S11 Power BI shows "not configured" and run #1 NOT_CONFIGURED.

- **Automatic BOM check per docket replaces the manual BOM confirmation (Puja 01-12-2026).**
  - Fixed rules C1–C12 (`src/lib/bomCheck/rules.ts`): scope, material / finish (docket 531 rule, never default to galvanised), unit (conversion shown and checked), drawing match (AI reading vs BOM, ±2 mm, file + page per value), assembly, section and weight (master kg/m, ±2 % vs drawing / GTP weight), quantity, bought-outs per GTP, galvanising (zinc % by thickness, GI weight), history (last approved BOM of the same item / utility / state, 5 %), supply lengths > 7 m (Fail-soft), costing sanity (rate band of the last 6 months ±5 %, VA ≥ minimum). Rules decide; AI only reads drawings (cached per file SHA-256 – the offer-stage drawing capture uses the same cache) and writes one explanation per failed run (lite model). AI down: C4 "Pending – AI unavailable", explanation = rule text.
  - Runs automatically (debounced, one run per BOM version) from every BOM create / change: item BOM from enquiry drawing / library drawing / typed, line / structure / finish edits, drawing capture upload / re-read / apply, Add Item / item edit / delete, costing saved / applied. All pass = "Approved – auto" (item BOMs confirmed by "BOM check (auto)"); else "Pending – Puja" with a mail (n8n `ceebuild-send-mail`, guarded: never from tests / dry runs / `BOM_CHECK_MAIL=off`) holding the failed checks, explanations and Approve / Send back links. Hard fails (C2, C3, C4, C6 section missing) cannot be approved. Every run, decision and confirmation is in edit_logs.
  - Offer gate: quotation PDF / print (`/quotation/<id>`) and the quotation freeze are blocked until the latest check of the current BOM version is "Approved – auto" / "Approved – Puja". Dockets never checked keep the earlier rules until activated (`scripts/bom_check_activate.ts --dockets 531,533 --apply`). Applying a costing now needs the BOM approved by the check.
  - Screens: docket costing page → "BOM check (automatic, C1–C12)" card (status, report with reason / explanation / source, history, Run check now, Admin Approve / Send back); approval page `/costing/docket/<id>/bom-check/<run>` (mail links, `?action=approve|sendback`); item costing page: "Confirm BOM" → "Run BOM check now" + link to the report. Costing Master: new kind "BOM check tolerance"; ZINC_PCT accepts thickness bands (THK<=N / THK>N).
  - Migration `20261201300000_bom_auto_check` (additive): `bom_check_runs`, `bom_check_results`, `drawing_ai_extracts`, `drawing_captures.file_sha256`, `plan_settings.bom_check_approver_email` (puja.agarwal@laserpowerinfra.com), `cost_rates` BOM_CHECK rows dated 01-12-2026 (LEN_TOL_MM 2, WT_TOL_PCT 2, HIST_WT_PCT 5, KGM_TOL_PCT 0.5, RATE_BAND_PCT 5, RATE_BAND_MONTHS 6). Live statuses not changed, no mail sent.
  - Dry run on the open dockets: `scripts/bom_check_dryrun.ts` → `scratch/bomcheck_dryrun.md` (nothing written, no mail, no new AI call).
  - To confirm with Puja: C11 > 7 m as Fail-soft; C4 "Pending – AI" may be approved by her (not hard); rate band ±5 % around min–max of the last 6 months' applied offers of the same item name; C10 matches item name + structure type with the same utility and / or state; any Admin may approve; enquiry tonnage accepted against black or galvanised weight (C7).
  - Tests: `tests/bomCheck.test.ts` (each rule, gate hard / soft, offer blocked / stale, no-AI fallback). How to test: open `/costing/docket/406` (CEE-000540) → Run check now; edit a BOM line → the check reruns in ~8 s.

- **Legacy data load steps 8–13 and 15 – past orders, indents, job cards, movements, production, inspection, dispatch, job-work opening balance, new-logic views (Puja 30-11).**
  - New history tables linked to the legacy row id (legacy rows unchanged, no existing table altered): `lg_order` (one per PO ref in S4 / S1 / derived 21 / 30, multi-PO cells split; a PO already in the app is LINKED via `order_id`, never a second order; client from the party master, Laser POs labelled "PO (State – project)", flags for state missing / not a PO no) + `lg_order_mc`, `lg_planning` (+ derived tab 30 status kg, "kg at galvaniser now" = provisional WIP) + `lg_planning_orders` (with the register lot), `lg_planning_line` (S4 row hub: item, req pcs, std kg); `lg_indent` / `lg_indent_line` (S4 CIND no, RM order / received kg, stock category OLD STOCK / OLD RM / HOLD; columns for S5 order pcs, supplier, PO, rate, debit – pending source); `lg_job_card` (S4 job columns, job card PDF link, status as of the snapshot) + `lg_job_order` (S5, pending); `lg_movement_link` (every S1 movement → planning line, item, party, order, challan, legacy kg and std kg); `lg_production_progress` (S4 process columns, done > 0); `lg_inspection_flag`; `lg_dispatch` (S1 SALE = tab 6, matched to the order by the PO on the line, else "PO to be updated" with the planning PO only as a suggestion); `lg_proforma_invoice` / `lg_freight` (S6 / S7 targets, empty; freight is for D27 only, the freight lane master is untouched); `lg_jw_opening_balance` (tab 17, 20-11-2026, Provisional until an Admin sets CONFIRMED / DIFFERS with remarks; negative balances not loaded → D6).
  - Step 15 views: `lg_v_std_weights`, `lg_v_order_stage`, `lg_v_jw_balance`, `lg_v_rm_vs_ordered`, `lg_v_job_turnaround`, `lg_v_order_summary`.
  - Loader `scripts/legacy_history.ts` (dry-run by default, `--apply`; idempotent, review fields kept; S5 `lg_indent_domestic` mapped automatically when loaded). Report `scripts/legacy_history_report.ts` → `scratch/legacy/report_steps_8-15.md / .xlsx`. Differences re-run: D6 now also lists negative mark-wise opening balances, D8 carries the dispatch status / order.
  - Screens: Administration → Legacy data has new tabs (Past orders, Dispatch history, Order status by stage, Job worker balances, Job-work opening balance, Job cards, Job turnaround, RM received vs ordered, Movements, Std weights). Order page: **Legacy history** button → `/orders/<id>/legacy` (dispatches, stages, job cards, opening balance, movements of that PO).
  - Migration `20261201200000_legacy_history` (additive). Tests: `tests/legacyHistory.test.ts`. How to test: open /admin/legacy tabs; open order BD26Y-00023 → Legacy history (18 dispatch lines).

- **Legacy data load – past Ceebuild sheets as-is, masters, difference reports (Puja 30-11 "past data – COMPLETE mapping", steps 2–7 + D1–D29 base).**
  - As-is legacy store (read-only): `lg_source` (file, tab, legacy table, snapshot date, header, rows in file / loaded, exceptions) + `lg_row` (one row per sheet row, every cell as text in header order, source file / tab / row, loaded_on; UPDATE / DELETE rules make it read-only) + `lg_load_run`. One view per source tab with Puja's names: `lg_movement` (S1), `lg_drawing` (S2), `lg_equipment` (S3), `lg_planning_bom` (S4, 28-11 snapshot), `lg_derived_*` (Puja's derived workbook, 13 tabs). Loaded 26,147 of 26,147 rows.
  - Generic re-runnable loader `scripts/legacy_load.ts` (manifest `scripts/legacy/sources.json`; dry-run by default, `--apply` to write; idempotent on file + tab + row, a changed row is never overwritten; ad hoc `--file --source --tab --table` for S5–S10 / Tally later).
  - Masters `scripts/legacy_masters.ts` (dry-run / `--apply`): section master extended (type, basis, locked std kg/m, raw material yes/no, weight per piece, old kg/m for D2) – 53 sections added, existing kg/m untouched (GTP Sections now refuses typing over a locked kg/m); new `item_master` (key mark + section + length, CB codes from tab 8b, unit weight always calculated in view `item_master_std`, linked to its legacy rows) – "To verify" items are blocked from new indents (primary and supplementary) until an Admin confirms them; new `party_master` + `party_aliases` (26 parties, 59 spellings); machines: S3 details on the 21 matched codes, 39 S3 codes added inactive with S3 status ("To confirm" when blank), new operation OTHER for non-production equipment; `register_lines.lg_row_id` links the cleaned 28-11 register import to its as-is row.
  - Differences: `legacy_diff_rules` (D1–D29 + X1 machine status, X2 section kg/m vs standard, X3 8b codes merged; thresholds in the table) and `legacy_differences` (old / new / diff, status open / accepted / corrected, reviewed by / at, remarks; re-runs keep the review). Computed now: D1, D2, D3, D5, D6, D7, D8, D9, D12, D14, D21, D22, D23, D24, X1–X3; D4, D10, D15–D20, D25–D29 are "pending source" (S5–S10 / Tally). Run: `scripts/legacy_diffs.ts` or the Re-run button.
  - Screen: Administration → **Legacy Data (past sheets)** (`/admin/legacy`): count report, difference rules, differences (filter by rule / status; Admin sets status with remarks, logged to edit_logs), item master (Admin confirms "To verify" items). Machines screen shows the S3 status.
  - Migration `20261201100000_legacy_load` (additive; `machines_chk` allows OTHER and rate 0 for inactive machines). Backups `section_master_bak_0112`, `machines_bak_0112`, `register_lines_bak_0112`. Tests: `tests/legacyMasters.test.ts`, `tests/legacyDiffs.test.ts`. Count report: `scratch/legacy/report_steps_1-7.md / .xlsx` (`scripts/legacy_report.ts`).

- **Legacy drawings and job cards downloaded into app storage (Puja 30-11, step 14).**
  - Script `scripts/legacy_download_files.ts` reads the download list (tab "7 Downloads" of `Legacy_Load_Complete_Mapping_30-11.xlsx`: 1,312 drawings – WorkOnGrid object-storage / AppSheet links – and 1,089 job cards – register "Print Button" Google Drive links) and stores each file in S3 as `legacy/drawings/<Save as>.<ext>` / `legacy/jobcards/<Save as>.<ext>` (extension from magic bytes, else file name / content type). Drive links go through `uc?export=download` with the virus-scan confirm page; no user credentials are used ("Drive login required" / "Drive file not found (deleted)" are logged as failures). 4 at a time, polite delay, 60 s timeout, 2 retries on network / 5xx / 429. Re-runnable: a file already stored from the same link is skipped; failures are tried again. One edit_logs row per run. `--report <dir>` writes `report_step14_downloads.md` + `report_step14_failures.xlsx` from the table.
  - New table `legacy_file_downloads` (type DRAWING / JOB_CARD, legacy id, project, mark, source URL, save-as, S3 key, content type, bytes, sha256, status OK / FAILED, fail reason, attempts, downloaded at). Migration `20261201100000_legacy_file_downloads`.
  - Screen: Orders & Planning → Legacy Drawings & Job Cards (`/planning/legacy-files`): counts and size per type, failures by reason, filters (type, status, project, mark, search), app order link where an order has the same project, open the stored file (`/api/legacy-files/<id>`, signed in, drawings.file), old link for reference, xlsx export of the filtered list and of the failure log (`/api/legacy-files/export?status=FAILED`).
  - TODO: copy to the Drive backup folder – needs server-side Drive credentials (none yet).
  - Test: `tests/legacyFiles.test.ts`; open `/planning/legacy-files`, filter project "AIIB - NAGAON A - LOT I", open SC-1.

## 2026-11-30

- **Drawings for approval (our GA drawing submitted to the client).**
  - The client's / department's approved drawing is still never generated. What is generated is the drawing Ceebuild submits for approval: one A3 landscape GA PDF per item / structure from our BOM (`src/lib/fabdrawing/approvalDrawing.ts`). Title block (Ceebuild, client with State and project ref., PO / docket, drawing no. `CB/<docket>/GA-<item>`, revision R0, R1 …, date, prepared / checked / approved by us), a red "SUBMITTED FOR APPROVAL – NOT APPROVED" stamp, a blank client approval box (approved / with comments / not approved, ref., name, signature, date, remarks), the arrangement (pole structures: schematic of poles, cross-arms, bracing and clamps; DTR fencing: the existing template schematic when a capture has the plan dims, else a developed elevation from the BOM; loose components: member sketches), the parts list (mark, member, section, length, qty / set, unit wt, wt / set, sets, total qty, total kg; more sheets when long), finish from the item (galvanised IS 4759 / painted / MS – "FINISH NOT SPECIFIED" when unknown, never defaulted), notes from the drawing standards master, steel weight per set and for the order qty.
  - Items: order BOM items from the item mapping (item BOM structure or client drawing no.); lines without a drawing reference (register POs) per mark family (CL-*, DP-*, …). Offer stage: each structure of the docket item's latest item BOM.
  - Stored in S3 and in `drawing_files` with kind `FOR_APPROVAL` (CURRENT / SUPERSEDED; regenerate = next revision, older one superseded, logged). Approval status DRAFT → SUBMITTED (date, to whom) → APPROVED (client ref. / date; the signed copy is uploaded as the order's APPROVED drawing file, by default under the client drawing no. so it links to the BOM lines) or COMMENTS (remarks → next revision generated). All changes in edit_logs.
  - Screens: order → Drawings & mapping and PO details → PO documents: "Drawings for approval" (generate / regenerate, open via /api/drawings/open, revision, status and actions; Admin / User act, Production views). Docket item BOM & costing page (`/costing/<itemId>`): "Generate drawing for approval" for items with an item BOM. Control Tower KPI "Drawings awaiting client approval > 7 d".
  - Generated as DRAFT on 30-11 for the open orders without an approved drawing: Lanarsy PO 112 (20), AH26Y-00002 (1), AJ26Y-00002 (2), BU26Y-00007 (6), BU26Y-00011 (1), BT26Y-00017 (9), BT26Y-00003 (10), BT26Y-00002 (1), UA25Y-00005 (28), UA25Y-00013 (13), N926Y-00023 (3), LCC 42008150 (6) – 100 drawings.
  - Migration `20261130230000_approval_drawings` (new nullable columns on drawing_files). Test: `tests/approvalDrawing.test.ts`; open order Lanarsy 112 → Drawings & mapping → Drawings for approval → open CB/CEE-000532/GA-HT014.

- **Costing PDF download from the BOM section.**
  - Item costing (`/costing/<item id>`): "Download costing PDF" in the BOM card (applied costing, else the latest saved; disabled until a costing is saved) and a "PDF" link per row of Saved costings. Docket costing (`/costing/docket/<id>`): "Download costing PDF (all items)" – summary page (item, costing, Rs/kg, offer rate, value) + one sheet per item with a BOM costing.
  - Routes: `GET /api/costing/<itemId>/pdf[?costing=<id>][&download=1]`, `GET /api/costing/docket/<docketId>/pdf[?download=1]`. Signed-in Admin / User / Viewer only (costing.view); Production and guests get 403 (`/api/costing` added to the role rules too).
  - A4 internal sheet built from the stored costing (`item_costings.detail`, the same data the screen shows – nothing re-costed): header (docket, party, item, qty, quote date, costing #, applied / draft, prepared by, BOM, freight destination), finish, BOM (mark, member, section, length, qty/set, sets, black / galv kg), cost build-up (RM incl. wastage, scrap credit, fabrication, galvanising labour + zinc + GI transport when HDG, freight with the truck working, inspection + packing, interest, LC/BG, structure cost, VA %, selling, N&B / bought-out, total cost, final price), offer in the enquiry unit (Rs/kg, Rs/MT, Rs/set, rate, value, working), flags / open points, rates used with effective dates and source. Footer "INTERNAL – not for the customer" on every page. Costings saved before the enquiry-unit rule get the offer worked out with the same `offerRate()`.
  - Files: `src/lib/costing/sheetPdf.ts`, `src/modules/costing/server/costingPdf.ts`, `src/app/api/costing/**`. Test: `tests/costingSheetPdf.test.ts`; open CEE-000533 item 5758 (costing #18, Rs 1,839.72/set) and CEE-000540 item 5777 (`?costing=34`, Rs 52.63/m) and download.

- **Add Item beside Add Docket (Dockets screen).**
  - New **Add Item** button next to each Add Docket button (toolbar and the empty-table state); the row menu's "Add item" opens the same modal. Shown only to roles that can edit dockets (Admin, User); Viewer / Production / Guest do not see it and the API refuses them (EDITOR_ROLES).
  - Modal: searchable docket dropdown (docket no. + party, `/api/dockets/options`; defaults to the docket open in the drawer, else the selected row), then item rows: party's item name, qty, unit, our item name (existing list), size, finish (pre-filled from the party's wording, editable, blank = not specified), HSN (optional). Excel copy-paste of several rows into any box fills down (a header row such as Item name / Qty / Unit / Finish / HSN is understood). No price is entered.
  - Save: `POST /api/items { docketNoQtnNo, items: [...] }` (`src/modules/dockets/server/createItems.ts`): docket must exist, finish source ENQUIRY / MANUAL / CONFIRMED as for a single item, one CREATE_ITEM edit log per row, all rows in one transaction, then `autoPriceDocket` once for grey drafts. The table refreshes.
  - Test: `tests/addItems.test.ts` (paste parsing, finish pre-fill, payloads); on Dockets click Add Item, pick a docket, paste 2-3 rows from Excel, Save -> the items appear under the docket with finish filled and no price.
- **Daily production entry on the phone (Puja 30-11, items 10 + 6 – P0).**
  - New screen `/production/daily` (sidebar Execution → Daily Production Entry; Satya's landing page): one column, large touch targets. Date (today), shift, machine (machine master), operation (follows the machine, editable), PO / order (open orders, BOM / plan first), section and cut length (from that order's BOM and cutting plan, marks per length shown), pieces, source (old stock line – reserved / same-section stock lines – or new material bar), operator, remarks, optional photo (S3). Auto-filled: client (project ref., state), mark, part code, BOM line, drawing, unit and total weight, balance after the entry. One length used by several marks → split shown, Satya confirms or changes it (logged).
  - Mapping: cutting-plan job lines first (existing auto-map, books the job card and bars); no open plan line (or plan lines on hold, e.g. drawing missing) → the order's BOM marks of that section + length; BOM not loaded → order + typed mark + length saved as "Manual – to be mapped". Manual entries are mapped when a BOM is loaded (BOM upload, PO-intake BOM, drawing-capture release) and with "Map now"; the unmapped count is on the screen and on the Control Tower ("Production entries to map").
  - Outputs on the same screen: entries by date range / machine / order, totals pieces + MT per machine per day, done vs pending per mark (cutting) for an order, Excel export (`/api/production/daily/export`).
  - Bought-out BOM lines (Category "Bought-out": bolts / nuts / washers, anchor bolts, junction boxes) are kept in the BOM, not flagged for section and left out of RM planning / cutting. Stock reserved to an order by hand (`reserved_indent_no IND-<order>-…`) is the only stock the production plan uses for that order.
  - Production role: inspection call create + inspection contacts opened to Production; supplier comparative (Rs/kg), master rate flags, receipt debit-note amounts and the PO copy link hidden from roles without money / PO view.
  - LCC Chelligada PO 42008150 (order 5): BOM loaded through importBom (109 fabricated lines, 11.765 MT + 20 bought-out lines), confirmed with an Admin note (plate widths / 25 NB pipe not in the GTP section master); store stock split and reserved IND-5-LOT1 per the lot plan; production plan run (14 stock jobs, 137 pcs from stock; rest new RM).
  - Migration `20261130220000_daily_entry` (new table daily_production_entries). Test: `tests/dailyEntry.test.ts`; on a phone open `/production/daily`, choose UP-1, PO 42008150, ISA 75x75x6, 200 mm → split over 4P-25 / 4P-44 / 8P-18 / 8P-18A / 8P-19.
- **Freight on full-truck tonnage + costing rules of item 25 (Puja 30-11).**
  - Freight Master: truck-class lanes per destination state and truck class (cost_rates kind `FREIGHT_LANE`, subject `STATE|MT`, value = trip rate, reference = basis, source trip date, last trip). Lane rate = the HIGHER of the latest trip and the highest trip of the last 6 months (same class); no trip in 6 months = latest rate, no +5 %, flagged "Freight rate stale – confirm with logistics". Trucks only, up to 25 MT, ≥ 2 trips, outliers (0.5x–2x median) dropped. Rebuilt 30-11 from freight_history: 218 lanes, 25 states (rows logged in edit_logs; 25-11 rows kept).
  - Telangana Rs 544/MT fixed at the cause: the FO table has one row per invoice, so multi-drop FOs were counted as several trips at a per-drop rate. One trip = one FO + truck; transporter bill preferred when one bill value, else the FO rate (`tripsFromRows`).
  - Costing: the despatch weight (galvanised weight for GI) to the state goes on the cheapest set of whole trucks; Rs/MT = trip cost / despatch MT; the working is shown ("9.2 MT to Bihar: 1 x 10 MT truck @ Rs 26,000 = Rs 26,000 -> Rs 2,826/MT"). No truck lane → state FREIGHT_MT, flagged "Freight from state average – no truck lane". SPACE basis uses the chosen class's trip rate.
  - Freight state = delivery destination (delivery state, else the state / PIN / freight-history place in the delivery location), never the party's state. None → "Destination state missing – freight not included" on the docket costing page unless the price basis is ex-works; ex-works basis with a destination is flagged too.
  - Freight rates older than their update frequency (30 days default) flagged on the Costing Master, Control Tower / docket costing page and in the costing.
  - Item freight: the applied costing is the single source (no code added `freightPerKg` on top of a price – checked offer, quotation PDF, snapshot, autoCost); applying a costing writes its freight per kg to the item (read-only, the API refuses edits); a typed value is "manual" (items without a costing only). Shown under the price on the docket costing page.
  - Galvanised items are priced and billed on the galvanised weight, never black (BOM billing basis forced to GALV; a BLACK basis on an HDG BOM is a finish clash, re-synced on Save).
  - Standard weights: section master (IS 808 / IS 1239), else flats = w x t x 0.00785 kg/m; a typed / drawing kg/m only when there is no standard and flagged when it differs. Flat 25x3 = 0.589 kg/m added to the RM purchase list. A section not on the RM list is never costed: "Section not in RM list – cannot cost" (blocks Apply).
  - Estimates ("same item last quoted", incl. kg ↔ m) are "Not costed – BOM required": shown only as a grey reference (dockets table, enquiry draft offer), not in the draft total, and an unpriced line blocks the offer freeze.
  - CEE-000540: BOM #15 (DRAFT, 1 m of Flat 25x3 per metre, GI) and DRAFT costing #34: Rs 52.63/m incl. Assam freight (1 x 16 MT @ Rs 65,000 for 12.34 MT). Before / after: `scratch/freight_check.md`.
  - Screens: Costing Master, item costing, docket costing, Dockets table, enquiry draft offer, Control Tower. No migration (cost_rates rows). Tests: `tests/costing.test.ts` (lanes, trips, truck choice, destination, item freight, standard weight, off-list section), `tests/finish.test.ts`.
- **Common part codes for identical part drawings (item 24).**
  - Geometry key per mark (section, grade from section master / drawing-standards material, cut length, holes with dia / positions / pitch / edge distance / face, notches / end cuts, bends, weld prep; marking left out, part turned end for end = same part). Marks without captured features are "Geometry incomplete – features not captured" and never suggested.
  - Production → Part Codes (`/planning/part-codes`): "Compare geometry & suggest" across all open orders (SUGGESTED codes P-0001…), Satya confirms / rejects / splits / takes a mark out (reason, logged in edit_logs). A revised drawing (other rev / REVISED flag / changed features) detaches that mark to a new code. Confirming generates the one part drawing `CB/PC/P-xxxx` (S3, linked as a production drawing to every order using it).
  - Done / pending by part code (cut, shop steps, through all shop steps) and by mark / PO (allocated in delivery-date priority, stamped, galvanised out / in). "Start cutting" by part code makes one combined job card for its jobs across orders; the job card print lists each part code with the mark / PO split; part code also shown on the order's production plan and Drawings & mapping tab.
  - Migration `20261130200000_part_codes` (new tables part_codes, part_code_marks). Test: `tests/partCodes.test.ts`; live run `scratch/part_codes_run.md` (0 suggested – no drawing features captured yet; 113 groups / 428 marks held back).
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

- 07-12-2026 (Minmoy): BOM check – an Admin can approve a hard-fail check by hand ("Approve anyway (manual override)"); remarks required, saved as "MANUAL OVERRIDE (hard fail): ..." in the decision and edit log.

- 08-12-2026 (Minmoy): BOM check – no mail to Puja for a hard-fail check (approve by hand / correct on the page). Order documents kept only on Drive (Mail Documents mapping) now show in the order repository with their Drive link.
