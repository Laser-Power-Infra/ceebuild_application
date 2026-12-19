# Zinc rate feed: UIC RM RATE sheet → n8n → Costing Master (item 26)

Puja 30-11-2026: the zinc rate used in costing is the **actual UIC zinc purchase rate**. It is not the LME estimate, and it is not the HZL "ZINC-Price Circular" tab.
The rate comes from the latest ZINC row of the Google Sheet **"UIC RM RATE"** (owner Samrat, tab **"UIC RM RATE"**).
The server has no Google credentials, so n8n reads the sheet and posts the row to the dashboard.

## Endpoint

`POST https://ceebuild.gmdalui.co.in/api/n8n/rm-rate` (through the Cloudflare tunnel, with the `n8n-ceebuild-api` service token, like the other `/api/n8n/*` routes)

Header: `x-api-key: <N8N_API_KEY>`

Body: one row, or an array of up to 50 rows:

```json
{ "item": "ZINC", "rate": 390, "date": "26-11-2026", "source": "UIC RM RATE sheet, 26-11-2026" }
```

- `item`: must be `ZINC`. `SHG ZINC` and `ZINC INGOT` are also accepted. Any other item is refused.
- `rate`: Rs/kg excl. GST, from 100 to 1500. `"Rs 390.00"` and `"390"` are accepted. A per-MT figure is refused.
- `date`: `26-11-2026`, `26/11/26`, `2026-11-26`, `26-Nov-2026`, or a Sheets serial number. A future date is refused.
- `source`: free text that goes into the reference. It is stored as `ACTUAL – UIC zinc purchase rate, <source>`.

Reply: `{ "status": "CREATED" | "DUPLICATE", "id": 123, "value": 390, "date": "2026-11-26" }`, or `{ "error": "..." }` with HTTP 400.
For an array, the reply is `{ "results": [...] }`.

The feed is idempotent:
- **DUPLICATE**: the same date and value are already stored.
- **CREATED**: a new dated version (`cost_rates` kind `ZINC_RATE`, rate type ACTUAL, owner "Samrat (UIC RM RATE sheet)"), written to `edit_logs` as "n8n – UIC RM RATE sheet". A later sheet row with the same rate is a new version too (19-12-2026): the age flag counts from the version date, so a re-confirmed rate does not keep ageing.
- If the value for an existing date is corrected, a second row is made on that date and the newest one wins.

## n8n workflow "Ceebuild – UIC zinc rate (UIC RM RATE → dashboard)"

1. **Schedule Trigger**: daily at 10:30 and 16:30 IST, plus POST webhook `ceebuild-zinc-rate` for a manual run.
2. **Google Sheets read**: credential sales@uicwires (read only). Document "UIC RM RATE", tab "UIC RM RATE". Columns: TYPE OF STEEL WIRE / RM RATE / RATE UPDATION DATE.
3. **Code** ("Pick latest ZINC row"): the ZINC row with a numeric rate and the latest date on or before today (IST) → `{ item, rate, date DD-MM-YYYY, source }`.
4. **HTTP Request**: POST `https://ceebuild.gmdalui.co.in/api/n8n/rm-rate`. It needs `x-api-key` and the Cloudflare Access service-token headers (`CF-Access-Client-Id`, `CF-Access-Client-Secret`), the same values as the other Ceebuild workflows. A 403 "Cloudflare Access" page means these headers are missing or wrong on the node's credential.
5. A reply other than CREATED / DUPLICATE, or any error, marks the run failed (no mail).

## Age flag

When the zinc rate in force is older than **Planning Settings → Zinc rate age limit** (default 15 days), the app shows "Zinc rate older than 15 days":
- on the costing screen (red flag message),
- on the Costing Master (badge),
- on the Control Tower (master flag `ZINC_RATE_STALE`).

If this flag shows up, the feed has stopped or the sheet was not updated. Check the n8n execution log.

Test (local): `curl -X POST http://localhost:3001/api/n8n/rm-rate -H "x-api-key: $N8N_API_KEY" -H "Content-Type: application/json" -d '{"item":"ZINC","rate":390,"date":"26-11-2026","source":"test"}'`. The reply is `DUPLICATE` because the 26-11 row is already loaded.
