# Module visibility – spec-only view (03-12-2026)

User request (03-12-2026): keep only what Puja ma'am's guidelines ask for, hide / switch OFF everything else, delete nothing, with an on / off switch in env.

Guideline sources checked: UI templates rev 1 (`docs/ui-templates/*.json`, routes per screen), the final design reference (10 sections / 161 items), the M14 mails / specs and gap notes (GAPS_m14, GAPS_design), `ceebuild-process-and-decisions.md`, and the CHANGELOG entries (each names its Puja mail / date). Rule: a screen traceable to any of them, or needed infrastructure (login, profile, users / permissions, settings of kept features, prints of kept pages) is KEEP; when in doubt, KEEP.

## Switch

| Variable | Default | Effect |
|---|---|---|
| `CEEBUILD_SPEC_ONLY` | on (unset) | `false` / `0` / `off` / `no` = show everything as before. |
| `CEEBUILD_SHOW_MODULES` | empty | Comma list of route prefixes to show anyway while spec-only is on, e.g. `/production/daily/old`. |

Read at request time on the server (proxy, ops layout, `/api/ui/hidden-modules`): edit `.env.production` and restart the container – no rebuild.

When on, a hidden route disappears from the sidebar / mobile drawer, the admin index and in-page links, and a direct visit answers 404. Never blocked: `/api/*` (incl. `/api/n8n/*`), scheduler jobs, server actions (POST with `next-action`), print / PDF routes of kept pages. Nothing deleted, no DB change. Registry: `src/lib/moduleVisibility.ts` (`HIDDEN_MODULES`); tests: `tests/moduleVisibility.test.ts`.

## HIDE list

| Route | Nav label | Reason |
|---|---|---|
| `/production` | Daily Production | HIDE (exact path only) – pre-mail "Daily production" list (19-11-2026) duplicated by Production Entry List & Excel (`/production/daily/list`); not in any UI template / mail. |
| `/production/daily/old` | – | HIDE – old order-first daily entry, superseded: Puja build guide 01-12-2026 "Production Entry replaces the order-first daily entry screen". Its in-page links (Production Entry, Manual entries – to be mapped) are hidden too. |

| `/planning/register` | Planning Register (migrated) | HIDE (strict, 03-12-2026) – old sheet register; not in UI templates rev 1 |
| `/planning/legacy-files` | Legacy Drawings & Job Cards | HIDE (strict) – old files view; not in UI templates rev 1 |
| `/admin/legacy` | Legacy Data (past sheets) | HIDE (strict) – old sheet data; not in UI templates rev 1 ADM-00 |
| `/assistant/whats-new` | What's new (release notes) | HIDE (strict) – not in UI templates rev 1 |
| `/logs` | Old audit log page | HIDE (strict) – audit log is on the dashboard tab and `/admin/audit` |
| `/orders/dormant` | Dormant Open Orders | HIDE (strict 2) – not in UI templates rev 1 |
| `/orders/*/legacy` | Order legacy history | HIDE (strict 2) – not one of the 9 ORD-01 tabs |
| `/orders/*/register` | Order planning register | HIDE (strict 2) – not one of the 9 ORD-01 tabs |
| `/stores/traceability` | Stock Traceability & Stock Take | SHOWN again 09-12-2026 (left panel Factory › Traceability answered 404) – was HIDE (strict 2) |
| `/factory/dimension-checks` | Random Dimension Checks | HIDE (strict 2) – sampling readings are in SAT-03 |
| `/admin/capex` | Capex Proposals | HIDE (strict 2) – not in ADM-00 list |
| `/admin/contractor-quality` | Contractor Quality | HIDE (strict 2) – not in ADM-00 list |
| `/admin/setup` | Pending setup (M-list) | HIDE (strict 2) – replaced by PIN-01 Pending inputs |
| `/admin/leakage` | Leakage & Control Checks | HIDE (strict 2) – leakage flags are on MGT-01 Management |
| `/admin/audit` | Audit Trail & Protection | SHOWN again 09-12-2026 (left panel Admin › Audit trail answered 404) – was HIDE (strict 2) |
| `/admin/drawing-standards` | Drawing Standards | HIDE (strict 2) – not in ADM-00 list |
| `/finance/tally-coverage` | Tally data coverage | HIDE (strict 2) – not in UI templates (Tally reconciliation kept) |
| `/growth/pricing` | Growth – pricing | HIDE (strict 2) – not a GRO-01 tile |
| `/growth/tenders` | Growth – tenders | HIDE (strict 2) – not a GRO-01 tile |
| `/?tab=logs` | Audit Log (dashboard tab) | HIDE (strict 2) – not in UI templates |
| `/?tab=master` | Master Dropdowns (dashboard tab) | HIDE (strict 2) – not in UI templates |

Strict pass 2 (03-12-2026, user: keep only what the UI instruction guidelines give; remove extra tabs and links, view only – data kept): the rows marked "strict 2" above. `*` in a route = any one segment; `?tab=` rows hide one tab of a page. Bring any back with `CEEBUILD_SHOW_MODULES` (e.g. `/admin/audit,/?tab=logs`).

Strict pass (03-12-2026, user chose "UI templates only"): screens kept = the 24 UI-template screens with their sub-pages, the built / in-use screens listed in the same file (`app_status_checked_02_12`), screens the templates mention, and pages a kept flow needs. Any hidden page can be shown again with `CEEBUILD_SHOW_MODULES=/route` or all with `CEEBUILD_SPEC_ONLY=false`.

## All page routes

| Route | Nav label / admin index | Decision | Guideline source / reason |
|---|---|---|---|
| `/` | Dockets & Offers; Terms & Conditions; Audit Log; Master Dropdowns | KEEP | Quotation dashboard: dockets / terms / audit log / master dropdowns tabs (enquiry-to-offer, decisions §3; nav 01-12 msg 9 §2) |
| `/account/two-step` | Admin index: My 2-step login | KEEP | Infrastructure: 2-step login (admin panel spec 7D, 02-12-2026) |
| `/accounts` | Accounts – due dates & dashboard | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) |
| `/accounts/banking` | Banking (BG / LC / BOE, limits) | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/bill-match` | Galvaniser / job-work bills | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/budget` | Budget vs actual | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/cashflow` | 13-week cash flow; Admin index: Budget & 13-week cash flow | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/group` | Inter-company (group); Admin index: Group companies (Laser, GMD, UIC, Dailmer) | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/lc-bg` | LC / BG documents for banker | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/mapping` | Order cost mapping (opening cost) | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/payments` | Payables & payment plan | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/receivables` | Receivables – short payments | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/settings` | Accounts settings | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/statutory` | Statutory, licences & insurance; Admin index: Statutory licences & compliance calendar; Admin index: Insurance register | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/accounts/statutory-checks` | GST / TDS checks, PF-ESI, ITC-04 | KEEP | UI templates rev 1 (02-12-2026) ACC screens; Accounts dashboard (decisions §2, accounts mail 02-12-2026) (sub-page) |
| `/admin` | Admin panel – all masters & registers | KEEP | UI templates rev 1 (02-12-2026) ADM-00 admin index (spec 7C / 7D) |
| `/admin/ai-guard` | AI Spend Guard; Admin index: AI spend guard (budget, ledger, alerts) | KEEP | AI spend guard (scheduler / AI guard mail 02-12-2026; CHANGELOG) |
| `/admin/approval-matrix` | Approval Matrix (authority); Admin index: Approval powers (delegation of authority) | KEEP | Approval powers (controls mail 01-12-2026; ADM-00 link) |
| `/admin/assets` | Asset Register; Admin index: Asset register | KEEP | Asset register (Final design reference (02-12-2026), admin panel; ADM-00 link) |
| `/admin/assistant` | Ask Ceebuild – queue, FAQ, AI; Development Backlog (feedback) | KEEP | Ask Ceebuild assistant admin (spec 7D, 02-12-2026) |
| `/admin/audit` | Audit Trail & Protection | KEEP | Audit trail & protection (controls mail 01-12-2026) |
| `/admin/capex` | Capex Proposals; Admin index: Capex proposals & budget | KEEP | Capex proposals (Final design reference (02-12-2026), admin panel) |
| `/admin/company` | Admin index: Company profile | KEEP | Company profile (ADM-00 link, spec 7C) |
| `/admin/contractor-quality` | Contractor Quality (scrap / rework); Admin index: Contractor quality | KEEP | Contractor quality (Final design reference (02-12-2026) vendors; admin index) |
| `/admin/costing` | Costing Master; Admin index: Costing Master | KEEP | Costing Master (decisions §4 costing rules; ADM-00 link) |
| `/admin/customers` | Customer Master; Admin index: Clients (customer master) | KEEP | Customer master / credit limits (ADM-00 link) |
| `/admin/digital-assets` | Admin index: Digital assets & access (vault) | KEEP | Digital assets & access vault (ADM-00 link, Puja only) |
| `/admin/drawing-standards` | Drawing Standards; Admin index: Drawing Standards | KEEP | Drawing standards (M14 Drawing Automation spec 01-12-2026) |
| `/admin/drawings` | Approved Drawings; Admin index: Approved Drawings Library (with state) | KEEP | Approved drawings library (CLAUDE.md drawings rules, Puja 01-12-2026; ADM-00 link) |
| `/admin/exec-settings` | Execution Settings (LD, credit, logistics, plan) | KEEP | Execution settings: LD, credit, logistics (decisions §2 LD / credit control 01-12) |
| `/admin/freight-review` | Freight Master Review; Admin index: Freight Master Review | KEEP | Freight master review (Puja 01-12-2026; ADM-00 link) |
| `/admin/integrations` | Admin index: Integrations (API keys, monthly caps) | KEEP | Integrations / API keys (ADM-00 link) |
| `/admin/leakage` | Leakage & Control Checks | KEEP | Leakage & control checks (controls mail 01-12-2026) |
| `/admin/legacy` | Legacy Data (past sheets); Admin index: Legacy Data (past sheets) | HIDE (strict) | Legacy data load + difference report (decisions: sheets loaded once, differences reported; Puja 01-12 legacy rules) |
| `/admin/legacy/dispatch-po` | Legacy Dispatch – Confirm PO | HIDE (strict) | Legacy data load + difference report (decisions: sheets loaded once, differences reported; Puja 01-12 legacy rules) (sub-page) |
| `/admin/machines` | Machines; Admin index: Machine master (capacity) | KEEP | Machine master & capacity (ADM-00 link; decisions §6 capacity by section band) |
| `/admin/people` | Admin index: Employee / people master | KEEP | Employee master (enquiries/admin mail §3, ADM-00 link) |
| `/admin/planning` | Planning Settings; Admin index: Planning Settings | KEEP | Planning settings (thresholds in settings tables; admin index) |
| `/admin/scheduler` | Scheduler (app jobs); Admin index: Scheduler (app jobs, replaces n8n schedules) | KEEP | In-app scheduler (replaces n8n schedules, 02-12-2026) |
| `/admin/sections` | GTP Sections; Admin index: GTP Sections | KEEP | GTP sections master (ADM-00 link) |
| `/admin/settings` | Admin index: Admin settings (auto logout, vault owner, thresholds) | KEEP | Infrastructure: admin settings (auto logout, vault owner, thresholds) |
| `/admin/setup` | Pending setup (M-list) | KEEP | Pending setup M-list (M14 "App Not Configured" 01-12-2026) |
| `/admin/usage` | Users Usage Report; Admin index: Users usage report | KEEP | UI templates rev 1 (02-12-2026) ADM usage report (/admin/usage) |
| `/admin/users` | Users, Roles & Access; Admin index: Users, roles & admin-exempt list | KEEP | Infrastructure: users, roles & access |
| `/admin/vendor-approval` | Admin index: Vendor approval (statutory documents, no PO without approval) | KEEP | Vendor approval (Final design reference (02-12-2026); ADM-00 link) |
| `/admin/vendors` | Vendor Master; Admin index: Vendor Master | KEEP | Vendor master (Final design reference (02-12-2026)) |
| `/admin/vendors/[id]` | – | KEEP | Vendor master (Final design reference (02-12-2026)) (sub-page) |
| `/approvals` | Approval Queue | KEEP | UI templates rev 1 (02-12-2026) approval queue (/approvals) |
| `/approve/[token]` | – | KEEP | Infrastructure: tokenised approve link from mails (BOM check / offer approval, Puja 01-12-2026) |
| `/assistant/whats-new` | What's new (release notes) | HIDE (strict) | Ask Ceebuild release notes (spec 7D, 02-12-2026) |
| `/billing` | Billing & Collection | KEEP | Billing & collection (order page Dispatch & Billing, decisions §2) |
| `/billing/credit` | Credit Control & LD; Admin index: Client credit limits & rating | KEEP | Credit control & LD (agreed 01-12, decisions §2) |
| `/change-password` | – | KEEP | Infrastructure: forced password change (roles rule) |
| `/costing/[itemId]` | – | KEEP | Item / docket costing and BOM check (decisions §3 / §4; BOM confirmation Puja 01-12-2026) (sub-page) |
| `/costing/docket/[docketId]` | – | KEEP | Item / docket costing and BOM check (decisions §3 / §4; BOM confirmation Puja 01-12-2026) (sub-page) |
| `/costing/docket/[docketId]/bom-check/[runId]` | – | KEEP | Item / docket costing and BOM check (decisions §3 / §4; BOM confirmation Puja 01-12-2026) (sub-page) |
| `/costing/enquiries` | Enquiries | KEEP | Item / docket costing and BOM check (decisions §3 / §4; BOM confirmation Puja 01-12-2026) (sub-page) |
| `/costing/enquiries/[id]/offer` | – | KEEP | Item / docket costing and BOM check (decisions §3 / §4; BOM confirmation Puja 01-12-2026) (sub-page) |
| `/costing/items` | Item / BOM Master | KEEP | Item / docket costing and BOM check (decisions §3 / §4; BOM confirmation Puja 01-12-2026) (sub-page) |
| `/costing/items/[id]` | – | KEEP | Item / docket costing and BOM check (decisions §3 / §4; BOM confirmation Puja 01-12-2026) (sub-page) |
| `/dockets` | – | KEEP | Old-URL alias: redirects to `/?tab=dockets` (kept screen); keeps old links / bookmarks working |
| `/execution` | Inspection, DI & Dispatch; Stage / Galv / Inspection registers | KEEP | Inspection, DI & dispatch (decisions; QAP / inspection call rules) |
| `/execution/galvanising` | – | KEEP | Old-URL alias: redirects to `/factory/galvanising` (kept screen); keeps old links / bookmarks working |
| `/execution/galvanising/challans` | – | KEEP | Old-URL alias: redirects to `/factory/galvanising/challans` (kept screen); keeps old links / bookmarks working |
| `/execution/logistics` | – | KEEP | Old-URL alias: redirects to `/logistics` (kept screen); keeps old links / bookmarks working |
| `/execution/packing` | Packing & Weight Lists | KEEP | Inspection, DI & dispatch (decisions; QAP / inspection call rules) (sub-page) |
| `/factory/capacity` | Machine Capacity (section bands) | KEEP | Machine capacity by section band (spec 7B, 02-12-2026) |
| `/factory/dimension-checks` | Random Dimension Checks | KEEP | Random dimension checks (spec 7B) |
| `/factory/drawing-validation` | Drawing Validation (Satya) | KEEP | Drawing validation by Satya (decisions: FOR FACTORY VALIDATION) |
| `/factory/entry` | Hourly Machine Entry | KEEP | UI templates rev 1 (02-12-2026) SAT-03 hourly production entry |
| `/factory/from-stock` | Open stock – start now | KEEP | UI templates rev 1 (02-12-2026) SAT-05 |
| `/factory/galvanising` | Galvanising Lots & Zinc | KEEP | UI templates rev 1 (02-12-2026) FAC-01 |
| `/factory/galvanising/challans` | Galvanising Challans (zinc, weighbridge, receipt) | KEEP | UI templates rev 1 (02-12-2026) FAC-01 (sub-page) |
| `/factory/galvanising/receive` | – | KEEP | UI templates rev 1 (02-12-2026) FAC-01 (sub-page) |
| `/factory/hourly` | – | KEEP | Old-URL alias: redirects to `/factory/entry` (kept screen); keeps old links / bookmarks working |
| `/factory/lab` | Lab Basics Checklist | KEEP (04-12-2026) | Linked from Assets (App Preview); lab basics checklist (spec 7B / QAP) |
| `/factory/lot-test-manual` | Lot Test Manual (EN / বাং / हिं) | KEEP | Lot test manual EN/BN/HI (spec 7B) |
| `/factory/maintenance` | Maintenance (job card, breakdowns); Admin index: Maintenance (PM / breakdowns) | KEEP | UI templates rev 1 (02-12-2026) FAC-04 |
| `/factory/production` | Production (stages) | KEEP | UI templates rev 1 (02-12-2026) SAT-02 |
| `/factory/qc` | QC (order-wise) | KEEP | UI templates rev 1 (02-12-2026) SAT-04 |
| `/factory/rework` | Rework (reassign, NCR, client return) | KEEP | UI templates rev 1 (02-12-2026) SAT-06 |
| `/factory/rm-inward` | RM Inward (vendor → PO) | KEEP | UI templates rev 1 (02-12-2026) FAC-02 |
| `/factory/scrap` | Scrap | KEEP | UI templates rev 1 (02-12-2026) FAC-05 |
| `/factory/settings` | Factory Settings | KEEP | Factory settings (thresholds for kept factory screens) |
| `/factory/stores` | Stores (items, issue, fasteners, complaints) | KEEP | UI templates rev 1 (02-12-2026) FAC-03 |
| `/factory/summary` | Summary (stock & orders) | KEEP | UI templates rev 1 (02-12-2026) SAT-01 (Production landing page) |
| `/finance` | Profit (orders / projects / clients) | KEEP | Financial module (decisions §2; Puja 01-12-2026 finance rules) |
| `/finance/orders/[id]` | – | KEEP | Financial module (decisions §2; Puja 01-12-2026 finance rules) (sub-page) |
| `/finance/payables` | Payables | KEEP | Financial module (decisions §2; Puja 01-12-2026 finance rules) (sub-page) |
| `/finance/receivables` | Receivables | KEEP | Financial module (decisions §2; Puja 01-12-2026 finance rules) (sub-page) |
| `/finance/reconciliation` | Reconciliation (Tally ↔ app) | KEEP | Financial module (decisions §2; Puja 01-12-2026 finance rules) (sub-page) |
| `/finance/tally` | Tally Data | KEEP | Financial module (decisions §2; Puja 01-12-2026 finance rules) (sub-page) |
| `/finance/tally-coverage` | Tally data coverage | KEEP | Financial module (decisions §2; Puja 01-12-2026 finance rules) (sub-page) |
| `/growth` | Growth | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section |
| `/growth/credentials` | – | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section (sub-page) |
| `/growth/followups` | – | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section (sub-page) |
| `/growth/leads` | – | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section (sub-page) |
| `/growth/lost` | – | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section (sub-page) |
| `/growth/pricing` | – | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section (sub-page) |
| `/growth/prospects` | – | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section (sub-page) |
| `/growth/registrations` | Admin index: Vendor registrations (utilities / EPCs) | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section (sub-page) |
| `/growth/settings` | Admin index: Brand template | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section (sub-page) |
| `/growth/social` | – | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section (sub-page) |
| `/growth/tenders` | – | KEEP | UI templates rev 1 (02-12-2026) /growth; Final design reference (02-12-2026) growth section (sub-page) |
| `/home` | Today's to-dos & flags | KEEP | Home cockpit (Puja 01-12-2026, decisions §2) |
| `/home/approvals` | – | KEEP | Old-URL alias: redirects to `/approvals` (kept screen); keeps old links / bookmarks working |
| `/home/pending-inputs` | Pending Inputs | KEEP | UI templates rev 1 (02-12-2026) /home/pending-inputs |
| `/home/pending-orders` | Pending Orders (as on date) | KEEP | Pending orders as on date (Puja M-list) |
| `/iteam-table` | – | KEEP | Old-URL alias: redirects to `/?tab=dockets` (kept screen); keeps old links / bookmarks working |
| `/items` | – | KEEP | Old-URL alias: redirects to `/?tab=dockets` (kept screen); keeps old links / bookmarks working |
| `/job-card/[id]` | – | KEEP | Print of production / job card (kept planning screens) |
| `/login` | – | KEEP | Infrastructure: login |
| `/logistics` | Logistics – vehicle indents | KEEP | UI templates rev 1 (02-12-2026) /logistics |
| `/logs` | – | HIDE (strict) | Old-URL alias: redirects to `/?tab=logs` (kept screen); keeps old links / bookmarks working |
| `/management` | Management & MIS | KEEP | UI templates rev 1 (02-12-2026) /management; Monthly MIS (Final design reference (02-12-2026)) |
| `/management/mis` | – | KEEP | UI templates rev 1 (02-12-2026) /management; Monthly MIS (Final design reference (02-12-2026)) (sub-page) |
| `/management/mis/[month]` | – | KEEP | UI templates rev 1 (02-12-2026) /management; Monthly MIS (Final design reference (02-12-2026)) (sub-page) |
| `/nomination-print` | – | KEEP | Print: inspection nomination (GAPS WP9) |
| `/orders` | Orders; My orders (in production) | KEEP | Orders (6-section layout, order page tabs, UI templates ORD-01) |
| `/orders/[id]` | – | KEEP | Orders (6-section layout, order page tabs, UI templates ORD-01) (sub-page) |
| `/orders/[id]/legacy` | – | KEEP | Order legacy history (legacy data rules Puja 01-12-2026) |
| `/orders/[id]/register` | – | KEEP | Order planning register (migrated legacy planning) |
| `/orders/[id]/setup` | – | KEEP | UI templates rev 1 (02-12-2026) /orders/:id/setup (contract review) |
| `/orders/dormant` | Dormant Open Orders | KEEP | Dormant open orders review (CLAUDE.md galvanising / dormant rule, Puja 01-12-2026) |
| `/orders/new` | – | KEEP | Add order / PO intake review (n8n PO intake; required to create orders) |
| `/orders/setup` | Order Set-up / Contract Review | KEEP | Order set-up / contract review list (UI templates rev 1 (02-12-2026)) |
| `/overview` | Control Tower | KEEP | Control tower (UI templates rev 1 (02-12-2026) "Control tower (/overview)") |
| `/planning/approvals` | Documents for Approval | KEEP | Planning: indent, purchase, master / machine plan, receipt, store stock, validation (decisions §5–§6; M14 item mapping 28-11 / 30-11) (sub-page) |
| `/planning/indent` | RM Indent | KEEP | Planning: indent, purchase, master / machine plan, receipt, store stock, validation (decisions §5–§6; M14 item mapping 28-11 / 30-11) (sub-page) |
| `/planning/legacy-files` | Legacy Drawings & Job Cards | HIDE (strict) | Legacy drawings & job cards (old data kept, decisions §1) |
| `/planning/master-plan` | Master Production Plan | KEEP | Planning: indent, purchase, master / machine plan, receipt, store stock, validation (decisions §5–§6; M14 item mapping 28-11 / 30-11) (sub-page) |
| `/planning/part-codes` | Part Codes; Admin index: Part Codes | KEEP | Planning: indent, purchase, master / machine plan, receipt, store stock, validation (decisions §5–§6; M14 item mapping 28-11 / 30-11) (sub-page) |
| `/planning/production` | Machine Plan; Admin index: Capacity / machine plan | KEEP | Planning: indent, purchase, master / machine plan, receipt, store stock, validation (decisions §5–§6; M14 item mapping 28-11 / 30-11) (sub-page) |
| `/planning/purchase` | Purchase | KEEP | Planning: indent, purchase, master / machine plan, receipt, store stock, validation (decisions §5–§6; M14 item mapping 28-11 / 30-11) (sub-page) |
| `/planning/receipt` | RM Receipt (lengths) & Cutting Plan | KEEP | Planning: indent, purchase, master / machine plan, receipt, store stock, validation (decisions §5–§6; M14 item mapping 28-11 / 30-11) (sub-page) |
| `/planning/register` | Planning Register (migrated) | HIDE (strict) | Migrated planning register (legacy data rules Puja 01-12-2026) |
| `/planning/store-stock` | Store Stock (offcuts); Admin index: Stores (stock, keyway bin) | KEEP | Planning: indent, purchase, master / machine plan, receipt, store stock, validation (decisions §5–§6; M14 item mapping 28-11 / 30-11) (sub-page) |
| `/planning/validation` | Part Validation | KEEP | Planning: indent, purchase, master / machine plan, receipt, store stock, validation (decisions §5–§6; M14 item mapping 28-11 / 30-11) (sub-page) |
| `/production` | Daily Production | **HIDE** | HIDE (exact path only) – pre-mail "Daily production" list (19-11-2026) duplicated by Production Entry List & Excel (`/production/daily/list`); not in any UI template / mail. |
| `/production/approval-requests` | Approval Requests (Admin); Admin index: Approval requests | KEEP | Approval requests (Puja 28-11) |
| `/production/daily` | Production Entry | KEEP | Production Entry (Puja build guide 01-12-2026 msg 3) |
| `/production/daily/list` | Production Entry List & Excel | KEEP | Production entry list & Excel (Puja build guide 01-12-2026) |
| `/production/daily/map` | Manual Entries – to be mapped | KEEP | Manual entries to be mapped (Puja build guide 01-12-2026) |
| `/production/daily/old` | – | **HIDE** | HIDE – old order-first daily entry, superseded: Puja build guide 01-12-2026 "Production Entry replaces the order-first daily entry screen". Its in-page links (Production Entry, Manual entries – to be mapped) are hidden too. |
| `/production/drawings` | Part & Approved Drawings | KEEP | Part & approved drawings (drawing rules Puja 01-12-2026) |
| `/production/instruments` | – | KEEP | Old-URL alias: redirects to `/quality/lab` (kept screen); keeps old links / bookmarks working |
| `/production/ncr` | NCR Register (F-10) | KEEP | NCR register F-10 (QA phase 2, Puja 01-12-2026) |
| `/production/open-stock` | – | KEEP | Old-URL alias: redirects to `/factory/from-stock` (kept screen); keeps old links / bookmarks working |
| `/production/outside` | Outside Job Work (threading) | KEEP | Outside job work / threading (Puja 01-12-2026) |
| `/production/plan` | Daily Plan | KEEP | Daily plan (Puja build guide 01-12-2026) |
| `/production/qa-checks` | QA Check Lines (limits); Admin index: QA Check Lines (limits) | KEEP | QA check lines (QA phase 2, Puja 01-12-2026) |
| `/production/qc` | – | KEEP | Old-URL alias: redirects to `/factory/qc` (kept screen); keeps old links / bookmarks working |
| `/production/rework` | – | KEEP | Old-URL alias: redirects to `/factory/rework` (kept screen); keeps old links / bookmarks working |
| `/production/stages` | – | KEEP | Old-URL alias: redirects to `/factory/production` (kept screen); keeps old links / bookmarks working |
| `/production/summary` | – | KEEP | Old-URL alias: redirects to `/factory/summary` (kept screen); keeps old links / bookmarks working |
| `/qa-form/[id]` | – | KEEP | Print: QA form (QAP formats F-01..F-10) |
| `/qc-print` | – | KEEP | Print: ITR / ITC / F-13 / QAP formats (UI templates rev 1 (02-12-2026) SAT-04 prints) |
| `/quality/inspectors` | Inspector register | KEEP | Inspector register (QAP / inspection call) |
| `/quality/lab` | Lab & Instruments – Calibration (F-09); Admin index: Lab instruments / calibration (F-09) | KEEP | UI templates rev 1 (02-12-2026) QA-01 |
| `/quality/tc` | Mill TCs (RM inward) | KEEP | Mill TCs at RM inward (QAP v1.2, Satya RM supply mail) |
| `/quotation/[id]` | – | KEEP | Print: quotation / offer PDF (decisions §3) |
| `/signup` | – | KEEP | Infrastructure: sign-up linked from /login (new accounts get User role) |
| `/stores` | – | KEEP | Old-URL alias: redirects to `/factory/stores` (kept screen); keeps old links / bookmarks working |
| `/stores/inward` | – | KEEP | Old-URL alias: redirects to `/factory/rm-inward` (kept screen); keeps old links / bookmarks working |
| `/stores/scrap` | – | KEEP | Old-URL alias: redirects to `/factory/scrap` (kept screen); keeps old links / bookmarks working |
| `/stores/traceability` | Stock Traceability & Stock Take | KEEP | Stock traceability & stock take (decisions §6 backward traceability) |
| `/terms` | – | KEEP | Old-URL alias: redirects to `/?tab=terms` (kept screen); keeps old links / bookmarks working |
| `/vendor-ack/[token]` | – | KEEP | Infrastructure: vendor acknowledgement link (vendor notices) |

## Other menus checked

- Sidebar / mobile drawer / collapsed rail: `NAV_GROUPS` (`src/lib/navigation.ts`) – filtered by `filterNavGroups` in `AppSidebar` (OpsShell passes the server list; the client dashboard `/` reads `/api/ui/hidden-modules`). Only "Daily Production" (`/production`) leaves the menu.
- Admin index (`/admin`): `ADMIN_REGISTRY` + `ADMIN_TEMPLATE_LINKS` filtered with `filterLinks` (no hidden route in them today).
- Home cockpit tiles / accounts tabs (`ACC_TABS`): no link to a hidden route.
- In-page links to `/production/daily/old` (Production Entry, Manual entries – to be mapped): shown only when the route is visible.
