# UI templates rev 1 – office screens alignment (02-12-2026, round 2)

Reference: `docs/ui-templates/Ceebuild_App_UI_Templates_and_Pending_02-12-2026_rev1.json`.
Screens: ORD-01, ORD-02, LOG-01, ACC-01, PIN-01, APR-01, GRO-01, MGT-01, ADM-00, ADM-01, BOT-01 (ACC-02 is done by another builder; factory screens SAT/FAC/QA by another builder).

Status: **done** = matches the template; **partial** = shown but not fully as worded; **not done** = missing, with the reason.

## common_ui (shared components)

| Template element | Status | Where |
|---|---|---|
| Units: kg and MT (1 decimal), Rs in lakh on tiles, full on tables | done | `src/lib/ui/template.ts` `fmtMt`, `fmtKgMt`, `fmtLakh`, `fmtRsFull`; tiles use them (`TemplateTiles`) |
| Tile: label, kg/MT, Rs value (money roles only), count | done | `src/components/ui/template/TemplateTiles.tsx` (`tileLines`; Rs only with `money`) |
| Tile click filters the list below; breadcrumb shows path; Back resets | done | `TemplateTiles` `onSelect` / `active` / `page` (client), or `href` + `?view=` / `?status=` / `?strip=` on server pages, with Back + breadcrumb |
| Table: search box, column filters, sort, export Excel, sticky header | done | `src/components/ui/template/TemplateTable.tsx` (`viewRows`, `exportMatrix`, xlsx loaded on demand) |
| Table: row action = button at row end | done | `TemplateTable` row `action` (last column) |
| Every page: chat button (Ask Ceebuild) | done (existing) | `AssistantPanel` in `OpsShell` |
| Every page: right-click menu Read aloud / Ask about this / Explain this figure / Copy with source | done (new – it did not exist; only the hover toolbar did) | `src/components/ui/template/TemplateContextMenu.tsx`, mounted in `OpsShell`; Shift+right-click / inputs keep the browser menu; money scrubbed for roles without money.view |
| Every page: with nothing selected "Read this page / Ask about this page"; long-press on phone / tablet | done (r3 template partials, 02-12-2026) | `TemplateContextMenu` (+ `src/lib/ui/contextMenu.ts`): page items added when no text is selected; touch hold 550 ms without moving opens the same menu (the following tap is swallowed) |
| Every page: drawing links where a part/mark is shown | n/a on these office screens | factory screens (other builder) |
| Every page: Help (how-to for this page) | done | `src/components/ui/template/PageHelp.tsx` in `OpsShell` (top right of every page); texts in `src/lib/ui/pageHelp.ts` (one entry per screen, generic how-to otherwise) |
| Every page: Report issue | done | `PageHelp` → opens Ask Ceebuild on "Report / suggest" (`ceebuild:report` event in `AssistantPanel`) |
| Colours ok green / due-warn amber / overdue-blocked red / info blue | done | `toneFor`, `dueTone`; tiles and table rows (`tone`) on every screen below |
| Mobile: tiles wrap, tables scroll horizontally | done | `TemplateTiles` flex-wrap; `TemplateTable` `overflow-auto` |

## ORD-01 – Order page `/orders/:id`

| Template element | Status | Where |
|---|---|---|
| Route `/orders/:id` | done (existing) | `src/app/(ops)/orders/[id]/page.tsx` |
| Tabs: Overview, Financial status, Documents, Indents, Production, Inspection plan, Dispatch & billing, Pending, Mail threads | done | `ORDER_GROUPS` in `src/lib/orders/orderLayout.ts` (was 5 tabs); section → tab mapping in `OrderPage.tsx` `TABS` |
| Overview: stage line + next action | done (existing) | `OrderPage` stage strip |
| Overview: progress % with MT | done | `OrderOverviewTiles` (`orderProgress`: dispatched, else produced MT vs quoted / BOM MT) |
| Overview: expected completion date | done | `OrderOverviewTiles` (cockpit forecast, red if after due) |
| Overview: LD exposure | done (money roles) | `OrderOverviewTiles` (`orderLdAction`, Rs in lakh) |
| Overview: approval register (docs pending client approval) | done | `OrderOverviewTiles` (count of register entries "Sent", red when > 3 working days); click opens Documents for approval |
| Documents: Drive folder per order, 11 fixed sub-folders, anyone-with-link EDITOR; locked final PDFs | done (existing) | Documents → Drive folders (`DriveTab`) |
| Tiles click → section | done | tile click opens the sub-section |

## ORD-02 – Order set-up / contract review `/orders/:id/setup`

| Template element | Status | Where |
|---|---|---|
| Route `/orders/:id/setup` | done (new) | `src/app/(ops)/orders/[id]/setup/page.tsx` → `OrderSetupPage` (breadcrumb, Back); the Overview sub-section stays and links here; `/orders/setup` list links here |
| AI reads PO → rows per parameter | done (existing) | `SetupTab` "Run contract review" |
| Columns Parameter / PO says / Our standard / AI check / Accept-Reject-Deviation / AI deviation comment / Final | done | `SetupTab` table; "AI check" new (`aiCheck` in `src/lib/orderExec/contractReview.ts`) |
| Other term 1, 2 … | done (existing) | "Add other term" |
| LD clause captured | done | "LD clause captured" line in Order settings |
| QAP required Yes/No; Our drawings need client approval Yes/No | done (existing) | Order settings |
| Compile deviation letter | done | button renamed to the template wording |
| Puja approves → settings lock → kick-off | done (existing) | card titled with the template wording |
| Run once for all open orders | done (existing) | `/orders/setup` (now template tiles by review state + template table) |

## LOG-01 – Logistics `/logistics`

| Template element | Status | Where |
|---|---|---|
| Route `/logistics` | done (new) | `src/app/(ops)/logistics/page.tsx`; `/execution/logistics` redirects; sidebar updated |
| Every movement: RM inward, galv out/in, job work, dispatch, scrap, GMD | done | movement tiles (count, kg/MT, approved Rs in lakh) filter the table |
| Fields: Movement type, From/To, Weight, Longest length, Vehicle type (auto, no trailers), Transporter quotes vs freight master, Puja approval | done | `LogisticsPanel` vehicle indent table (template column names; new "Puja approval" column) |
| Dispatch: no dispatch without invoice | done (existing rule) | invoice problem badge per dispatch; "Dispatch rules" card |
| Packing list by mark; supervisor ticks bundles | done (existing, per order) | order → Dispatch & billing → Logistics |
| Tracking email: vehicle, driver, LR, packages, invoice/e-way, ETA, daily updates | done (existing) | dispatch rows (mail drafted; auto-send off in dev) |
| Packages count must match invoice/challan/LR/e-way | done (existing) | packages badge |

## ACC-01 – Accounts dashboard `/accounts`

| Template element | Status | Where |
|---|---|---|
| Separate login (accounts role) | done (existing) | Accounts role lands here |
| Opens with Due dates strip: GST, TDS, PF/ESI, e-way, LC/BOE, BG expiry, loan EMI | done | strip chips (`ACC_STRIP`, `accStripKey`), count + colour; click filters the strip, Back resets (`?strip=`) |
| Tabs: To bill, Receivables (ageing), Payables (3-way match), Weekly payment plan → Puja approval, Tally reconciliation, Statutory, Banking (no account numbers) | done | tab row with the template labels (`ACC_TABS`) under the header |
| Rs in lakh on tiles | done | KPI tiles use `fmtLakh` |
| To bill table with row action | done | template table, "Raise invoice" at row end |

## PIN-01 – Pending inputs `/home/pending-inputs`

| Template element | Status | Where |
|---|---|---|
| One line per missing detail/decision/action/awaited reply | done | `PendingInputsPage` now a template table (was cards) |
| Columns # / Type / Question / Needed for / Owner (set by Puja) / Due / Status / Comment + attachment thread / Accept / Return | done | Type = category, Needed for = spec ref, Question = title + detail |
| Status tiles (+ Overdue) with Back | done | template tiles, `?status=` |
| Reminders: WhatsApp + app task every 2 working days | done (existing, n8n; WhatsApp only when switched on) | `sendPendingInputReminders` |
| Accepted value updates the linked setting | **not done** | pending_inputs has no link to a setting key; needs a column (migration) and a per-setting writer – left for the lead |

## APR-01 – Approval queue `/approvals`

| Template element | Status | Where |
|---|---|---|
| Route `/approvals` | done (new) | `src/app/(ops)/approvals/page.tsx`; `/home/approvals` redirects with its query; actions / links / sidebar point to `/approvals` |
| Single queue + WhatsApp approve/return link | done (existing) | |
| Columns Type / Ref / Value / Requested by / Reason / What is held up / Age / Escalates at / Approve / Return | done | template table; "What is held up" = `heldUpFor`, "Escalates at" = requested + tier escalation hours (`escalationHours` added to `QueueItem`), Return = reject with remark |
| Matrix: Admin > Approval powers (type, value limit, approver, backup, escalation time; Puja away) | done (existing) | `/admin/approval-matrix`, linked under the queue |
| Tiles (pending / escalated / per source, count + Rs in lakh) | done | `?view=` filter, Back |

## GRO-01 – Growth home `/growth`

| Template element | Status | Where |
|---|---|---|
| Horizontal tiles, each opens its list | done (existing) | |
| Tile names as in the template (13) | done | renamed; "Utilisation" added as its own tile; "Posts awaiting approval" counts all platforms |

## MGT-01 – Management page `/management`

| Template element | Status | Where |
|---|---|---|
| Admin users only | done (existing) | `management.open` |
| Strip: Sales MTD/YTD, Contribution, EBITDA, Net profit, Cash, Order book MT/Rs/months | done | template tiles; EBITDA / Net profit / Cash show "–" with the reason (P&L and bank balances are not in the app by rule); months = balance MT ÷ month's dispatch MT |
| Sections: profitability, operations KPIs, risk, growth, people/usage | done (existing MIS sections) | `MisView` |
| Working capital days (6-month trend) | done (r3 template partials, 02-12-2026) | line chart (debtor / creditor / net days) + table; month-end T10 / T11 totals kept in `wc_month_snapshots` by the daily job `wc-snapshot` (Tally as-on snapshots win); "Store this month's snapshot now". Past months fill only as snapshots exist – nothing estimated |
| Budget vs actual, 13-week cash flow, Leakage flags | done (r3 template partials, 02-12-2026) | embedded summaries on /management (budget vs actual per head FY to date, 13 weeks closing with red weeks + alert, leakage flags of the month by check) with links to the full pages |
| MIS: auto PDF on 5th after Tally sync; month locked | done (existing) | `/api/n8n/mis-monthly`, `/management/mis` |

## ADM-00 – Admin index `/admin`

| Template element | Status | Where |
|---|---|---|
| One page linking to every master and register | done | "Admin index" block with the template's 24 links in its order (`ADMIN_TEMPLATE_LINKS`, each tested to have a page), above the grouped registry |
| Items/BOM | partial | links to Part Codes (no separate item/BOM master exists) |
| Quick-question master | partial | links to Ask Ceebuild admin → FAQ tab |

## ADM-01 – Usage report `/admin/usage`

| Template element | Status | Where |
|---|---|---|
| Per user: logins, active vs idle, actions, pages, tasks, response time, last seen, device | done | template table (Response time = average task close hours; Device its own column) |
| AI questions and cost | done | `usageReport` adds per-user questions (assistant_messages) and USD cost (assistant_spend_ledger) |
| Auto logout after 30 min idle for non-admin, warning at 25 min, drafts kept | done (existing) | `ActivityTracker`; rule stated on the page |

## BOT-01 – Ask Ceebuild (widget on every page)

| Template element | Status | Where |
|---|---|---|
| Side panel chat on every page | done (existing) | `AssistantPanel` |
| Guided mode default: role quick questions + keyword search; out of scope → "Not available for your role" + Ask admin | done (existing) | `src/lib/assistant/*` |
| AI mode admin only, toggle per session (resets off); Claude API company key, monthly cap | done (existing) | |
| Inputs: text, voice, files | done (existing) | |
| Inputs: camera, screenshot, paste | done (new) | camera button (`capture`), screenshot (screen capture → PNG attachment), paste of an image / file attaches it |
| Inputs: links | done | typed / pasted in the text |
| Inputs: @record | done (r3 template partials, 02-12-2026) | `@PO`, `@docket` / `@CEE-…`, `@mark`, `@lot` / `@G-nn`, `@vendor`, `@card`, `@indent` (`src/lib/assistant/mentions.ts`, `src/modules/assistant/server/records.ts`): suggestions while typing; guided mode shows read-only record cards, AI mode passes them as context; money only for money roles, no dockets for Production |
| Feedback: Report issue → admin approval → Minmoy backlog with status | done (existing) + Report issue button on every page | |
