# S11 – Power BI "CEEBUILD ORDER TO EXECUTION"

Source S11 was added by Puja Agarwal (GM) in her mail of 01-12-2026. It is Samrat's Power BI report.

| | |
|---|---|
| Workspace (group) id | `3ef8693d-fe7a-4bb7-b92b-0e993f16fd87` |
| Report id | `baa84200-60a0-429d-85c3-ba8b70c91c0b` |
| Dataset (semantic model) id | `d0866ff7-289f-4759-8347-a6f5bc9db7a2` |
| Report pages (21) | Progress Report, Lot No Wise Status, Debtors & Creditors, New Indent Process, Order vs Sale Tally, One Pager Execution, Trading Indent, Indent vs Purchase Detail, Ledger Balance, Ceebuild Stock, Zinc Due & Black Due, RM Delivery Schedule, Material Out Entry, Bal to Gal In, Bal to Anil In, Store and Consumable Purchase History, Store wise Bal to Sale, Contractor Bill, Machine Running Status, CB Sales Programme, PO Pending |

The ids, pages, limits, alert recipient and rule map are kept in `scripts/legacy/sources.json` (entry `S11`). The keys for each table are in `scripts/legacy/powerbi_keys.json`. Credentials go only in the server environment. They are never put in the repo, a log or a prompt.

**Current state (01-12-2026):** the code is built and tested with mocked HTTP. Access is not available yet. We have view access only, `executeQueries` returns 401, Build permission is pending, and there is no service principal. Until access is given, each run is logged as `NOT_CONFIGURED` and no mail is sent.

## 1. What IT / Samrat must do

### A. Service principal (preferred)

1. **Azure portal → Microsoft Entra ID → App registrations → New registration**
   - Name: e.g. `ceebuild-dashboard-powerbi`.
   - Account type: single tenant.
   - No redirect URI.
   - Note the **Application (client) id** and the **Directory (tenant) id**.
2. **Certificates & secrets → New client secret.** Copy the value once and give it to the server admin over a secure channel (not by mail or chat). Note its expiry date: the secret has to be renewed before then.
3. **API permissions:** none are needed for a service principal. Power BI access comes from the workspace membership and the tenant settings below. Do not add delegated Power BI permissions that need admin consent.
4. **Create a security group** (e.g. `SG-PowerBI-API-Ceebuild`) and add the app (service principal) to it.
5. **Power BI Admin portal → Tenant settings** (a Fabric / Power BI admin must do this):
   - *Developer settings → "Service principals can use Fabric APIs"* (older name: "Allow service principals to use Power BI APIs"): **Enabled** for the security group.
   - *Integration settings → "Dataset Execute Queries REST API"* (newer name: "Semantic Model Execute Queries REST API"): **Enabled**.
   - If the dataset is in a workspace with Premium / Fabric capacity and uses XMLA, nothing more is needed. The extract uses only the REST API.
6. **Workspace access:** in the workspace that holds "CEEBUILD ORDER TO EXECUTION", go to Manage access and add the app (or the security group) as **Member** or **Contributor**. Viewer is not enough for executeQueries.
7. **Build permission on the dataset:** Dataset → Manage permissions → give the app **Build** (Read + Build). Workspace Member / Contributor normally includes Build. Check that it shows.
8. If the dataset has **row-level security (RLS)**, executeQueries does not work with a service principal. Samrat must tell us if RLS is on. If it is, use the delegated mode (B) with a user who sees all rows.

### B. Delegated (only if a service principal is not possible)

1. Use an app registration (public client, or confidential with a secret) with the delegated permission **Power BI Service → Dataset.Read.All**, and admin consent.
2. A user who has **Build** permission on the dataset signs in once (device-code or auth-code flow) with the scope `https://analysis.windows.net/powerbi/api/.default offline_access`. The resulting **refresh token** goes into `POWERBI_REFRESH_TOKEN`.
3. The tenant setting "Dataset Execute Queries REST API" must still be enabled.
4. Refresh tokens expire after about 90 days of inactivity, or when the user's password changes or MFA policy changes. The daily run keeps it active. If sign-in fails, the run is logged as FAILED and the alert mail says "Power BI sign-in failed … AADSTS…". At that point a new token is needed.

## 2. Server environment (names only, values from IT)

Set these in the server `.env` (Docker container environment), then restart the container:

```
POWERBI_TENANT_ID=<directory (tenant) id>
POWERBI_CLIENT_ID=<application (client) id>
POWERBI_CLIENT_SECRET=<client secret value>
# delegated fallback instead of the secret:
# POWERBI_REFRESH_TOKEN=<refresh token>
# optional:
# POWERBI_AUTH_MODE=service_principal | delegated
# POWERBI_ALERT_TO=puja.agarwal@laserpowerinfra.com
```

Token endpoint: `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`. Scope: `https://analysis.windows.net/powerbi/api/.default`.

Check the setup without calling Microsoft:

```
node --env-file=.env --conditions=react-server --import tsx scripts/powerbi_s11.ts status
```

## 3. First run: discovery (once access is given)

```
node --env-file=.env --conditions=react-server --import tsx scripts/powerbi_s11.ts discover
```

You can also use **Administration → Legacy data → S11 Power BI → Discover** (Admin only).

Discovery reads:

- the **datasources** of the dataset (`GET …/datasets/{id}/datasources`), with our guess of what each one is: Tally (ODBC), Google Sheets, AppSheet, SQL, Excel / SharePoint;
- `EVALUATE COLUMNSTATISTICS()`, which gives every table and column with min, max and distinct count (auto date tables `LocalDateTable_*` and `DateTableTemplate_*` are skipped);
- `COUNTROWS` for each table;
- a **proposed key** for each table: a column whose distinct count equals the row count, or else a combination of 2 or 3 columns checked with `COUNTROWS(SUMMARIZE(...))`;
- a match from report page to table by normalised name. The table names are guesses until discovery, so pages and tables that do not match are listed.

Discovery loads nothing into the app. It writes two files:

- `scratch/powerbi/S11_discovery_<date>.md`, **the report to send to Puja**. It contains the data sources (does the report read Tally, Google Sheets or AppSheet?), every table with its rows, columns and proposed key, pages that did not match a table, and tables that did not match a page. It also lists each column's distinct count and min / max.
- `scratch/powerbi/powerbi_keys.proposed.json`, the proposed keys.

When Puja confirms the keys, copy them into `scripts/legacy/powerbi_keys.json` and deploy. For example:

```
"PO Pending": ["PO No", "Item Code"]
```

A table left as `"TBD"` is matched on the whole row: an identical row is never loaded twice, and a row that changed is loaded as a new row. When a key is set later, the rows already loaded are re-keyed. No rows are copied.

## 4. The daily extract

- **What it does.** Every Power BI table is read with `EVALUATE '<table>'`. Each query must stay under 100,000 rows and 1,000,000 values. Above that, the table is paged on a column chosen from COLUMNSTATISTICS:
  - a date column, else a numeric key, else a text key, whichever has the highest distinct count;
  - date and numeric columns are read in value ranges, and a range that comes back full is split again;
  - text columns are read with a `TOPN … ORDER BY` keyset;
  - rows where the paging column is blank are read in one extra query.
- **How it is stored.** Each table goes into the legacy store as source S11 (`lg_source` / `lg_row`, every cell as text, with source, tab, row and loaded_on). The views are:
  - `lg_s11_<table>`: every row ever loaded, all versions;
  - `lg_s11_<table>_latest`: the latest version for each key.
- **Append-only.**
  - A new key is inserted.
  - The same key with the same content is skipped.
  - The same key with changed content is inserted as a **new version row**. The old legacy row is never updated or deleted (`lg_row` is read-only).
  - A key that is no longer in Power BI is kept and counted ("not in the latest extract").
  - If Power BI changes a table's columns, a new legacy source starts for that table and the old rows stay where they are.
- **Snapshot.** `powerbi_snapshot` holds the latest extract of each table. It is replaced on every run.
- **Run log.** `powerbi_runs` records started / finished, status (OK / PARTIAL / FAILED / NOT_CONFIGURED), rows per table, errors and datasources. Each run is also in `edit_logs`, and each table load in `lg_load_run`.
- **Schedule.** n8n runs it daily at **19:00 IST (13:30 UTC)**:
  - `POST https://ceebuild.gmdalui.co.in/api/n8n/powerbi-extract`
  - header `x-api-key: <N8N_API_KEY>`, plus the Cloudflare Access service-token headers used by the other `/api/n8n/*` calls.
  - It waits for the run and returns `{ ok, runId, status, tables, errors, alert }`. Set the n8n HTTP node timeout to 30 minutes. Alternatively use `?async=1`, which returns `202 { runId }` at once.
  - `?mode=discover` runs discovery only.
- **Alert.** On FAILED or PARTIAL, the app mails Puja (`POWERBI_ALERT_TO`, or `alertTo` in sources.json) through the existing n8n mail workflow `ceebuild-send-mail`, the same one used for inspection calls. The response also carries `ok: false` and `alert.sent`. If `alert.sent` is false (for example, the n8n webhook is not set), the n8n workflow should send the alert itself: add an IF node on `{{$json.ok}}` and a Gmail node. NOT_CONFIGURED is not mailed.

## 5. Google Sheet "CEEBUILD POWER BI EXTRACT" (written by n8n)

The server has no Google credentials, so n8n writes the sheet from the app's snapshot JSON.

1. Create the Google Sheet **CEEBUILD POWER BI EXTRACT** in Puja's Drive (owner Puja) with a tab `README`.
2. Add an n8n workflow "Ceebuild – Power BI sheet", triggered by the extract workflow after it succeeds (or by its own schedule at 19:45 IST):
   1. **HTTP Request** `GET https://ceebuild.gmdalui.co.in/api/n8n/powerbi-extract/snapshot` (header `x-api-key`). It returns `{ sheet, readme: {header, rows}, runLog: {header, rows}, tables: [{ table, tab, rows, lastRefresh }] }`.
   2. **Google Sheets → Clear** tab `README`, then **Append / Update** the `readme.header` and `readme.rows` (table, sheet tab, report page, rows in Power BI, rows in snapshot, rows in app, last refresh, key, last error). After one blank row, append `runLog.header` and `runLog.rows`.
   3. **Split Out** `tables`, then **Loop Over Items**. For each table:
      - **Google Sheets → Create sheet** named `{{$json.tab}}` if it does not exist (option "continue on fail"), then **Clear** it.
      - **HTTP Request** `GET …/snapshot?table={{encodeURIComponent($json.table)}}&offset=0&limit=50000`. It returns `{ header, rows, total, next }`. The columns are `source, tab, row, loaded_on`, then the Power BI columns as text.
      - **Google Sheets → Append** `header` (first page only) and `rows`.
      - While `next` is not null, repeat the request with `offset={{$json.next}}` (a Loop / IF node).
   4. Google Sheets allows up to 10 million cells per spreadsheet. If a table is larger, the README row still shows its counts, and n8n should write only the first pages (set a `limit`).
3. The sheet is for Puja to check. The app DB stays the source of truth.

## 6. Difference rules fed by S11

These are kept in `legacy_rule_sources` and shown on the **Difference rules** tab ("Needs") and on the S11 tab. They stay "pending source S11" until data exists. The rule logic itself is built once the real columns are known.

| S11 page(s) | Rule |
|---|---|
| Debtors & Creditors, Ledger Balance | X4 receivables / payables (new) |
| Ceebuild Stock | X5 stock (new) |
| Contractor Bill | D16 job work charges |
| Zinc Due & Black Due, Bal to Gal In, Bal to Anil In | D6 job worker / galvaniser balance |
| Indent vs Purchase Detail, PO Pending, RM Delivery Schedule | D15, D25 |
| Order vs Sale Tally, CB Sales Programme | D7, D28 |
| Machine Running Status | X1 machine master |
| Store and Consumable Purchase History | X6 non-RM purchases (new) |

Pages without a rule (Progress Report, Lot No Wise Status, New Indent Process, One Pager Execution, Trading Indent, Material Out Entry, Store wise Bal to Sale) are still loaded as-is. Tables that match no page are listed on the S11 tab.

## 7. Troubleshooting

| Message | Meaning / fix |
|---|---|
| `Power BI access not configured` | The `POWERBI_*` env vars are missing on the server (section 2). |
| `Power BI sign-in failed … AADSTS7000215` | Wrong or expired client secret: create a new secret. |
| `Power BI sign-in failed … AADSTS700016` | Wrong client id or tenant. |
| `Power BI refused … (HTTP 401/403) … Build permission missing …` | One of: no Build permission on the dataset, the "Dataset Execute Queries REST API" tenant setting is off, the service principal is not a workspace Member / Contributor, or "service principals can use APIs" is off for its group (section 1 A, steps 5–7). |
| `throttled … (HTTP 429)` | Power BI limits are 120 queries a minute per user. The run already waits for Retry-After. Run again later. |
| `no date / key column to page on` | A table is too big for one query and has no column to page on. Samrat can add an index or date column. |
| `Columns changed in Power BI` (warning) | Samrat changed the table. A new legacy source was started and the old rows were kept. |
