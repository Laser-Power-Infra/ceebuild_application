# WhatsApp Follow-up (Puja, 21-12-2026)

Admin › WhatsApp Follow-up (`/admin/whatsapp-followup`, views: Log · Dry run · Types and instructions · Puja's number log).
Code: `src/lib/waFollowup/core.ts` (pure rules) · `src/modules/waFollowup/server/service.ts` · `src/app/actions/waFollowup.ts` ·
`src/app/api/n8n/wa-followup/route.ts` · scheduler job `wa-followup` · migration `20261231200000_wa_followup_tab` · `tests/waFollowup.test.ts`.

## Rules built in
1. One query / message / suggestion = one record = one number `C-0001` (C = Ceebuild; Laser app L-, GMD app G-) = one WhatsApp message to Puja
   (918820044755, exec_settings `WA_FOLLOWUP_TO`). The text starts `No. C-0001`. Never several items in one message.
2. Numbers come from the database sequence `wa_followup_no_seq`: never reused, not even after a failed send.
3. Every record has a TYPE. `wa_followup_types` holds Puja's instruction per type (what to do with her reply, re-send rule, who to forward to).
   The starting instructions are DRAFTS (shown as such until Puja confirms or edits them in the Types view).
4. Reply: the number she writes first (`C-0003 approved`, `c3 ok`) or the message she quotes. Saved on the record (reply, replied at). Status Waiting / Replied / Superseded.
   A reply to an old number of a re-sent item answers the whole chain.
5. Still waiting = re-sent as a NEW record with a NEW number by its type (Every day / Every working day Mon-Sat without company holidays / Every N days / Never).
   The old record becomes Superseded (linked both ways). A failed send is retried under the same number (not a reminder).
6. Sends use the app's own WhatsApp path (`sendWhatsApp`, Evolution instance of the AI Team number) – this app does not use RabbitMQ; the armouring pattern
   (notification queue) does not exist here. Never to the sending number (`CUTTING_REVIEW_WA_FROM`), never a self-chat.
7. No automatic send happens while the job `wa-followup` has auto-send OFF (the default after the migration): the run only previews. An Admin's "Send now" in the tab is a manual send and works regardless. Dry run view shows the exact messages, one per number.
8. Replies and messages are logged: replies come through the existing Evolution webhook (`/api/n8n/wa-webhook` → `wa_messages`); the
   "Puja's number log" view lists them. Messages others send to Puja's own number need her number's Evolution instance to post to the same webhook and
   `WA_FOLLOWUP_PUJA_INSTANCE` (exec_settings) to name it.
9. A task that stays outside the app can still use the numbering: `POST /api/n8n/wa-followup` (header `x-api-key`) `{typeKey, subject, body?, refKey?, originTask?}` creates ONE record
   (returns `no`); the job or "Send now" sends it. Nothing here edits any Claude scheduled task.

## Per scheduled task – verdict
| Task | Verdict | Why |
|---|---|---|
| LCC QAP & extension follow-up | Partly in the app: the daily check and the numbered messages to Puja. The reminder mail to LCC stays with Claude. | The app has the approval register (QAP Rev 3 and every item-wise assembly drawing sent to LCC, status Sent / Approved) and raises one numbered message per document still "Sent" (generator `lccFromRegister`). The delivery-extension confirmation has no register in the app: raise it by hand in the tab (one record). What the app cannot do: the task replies all inside Puja's Gmail thread from her Laser mailbox with her signature; the app's mail path (n8n `ceebuild-send-mail`) sends a new mail from info@ceebuildcompany.com, has no thread / reply-all support, and detecting an external reply needs Gmail reading (the mail archive only feeds order threads by schedule). Sending to an external client from another sender is Puja's decision. |
| CEEBUILD EXECUTION TRACKING – Power BI append | Stays with Claude | It exports three Power BI tables (Indent Details, PO Details, FREIGHT HISTORY FO) through Puja's signed-in Chrome and appends rows to the Google Sheet. The app's Power BI client (`src/lib/powerbi`) is built but, per docs/S11_POWERBI.md and the not-configured list, has no service principal / Build permission and covers only the dataset "CEEBUILD ORDER TO EXECUTION", not these three reports; the app has no Google Sheets write path to that sheet (the sheet must be shared with the app's service account as Editor). Its only Puja-facing message ("export failed two runs in a row") can use `POST /api/n8n/wa-followup`, type `EXPORT_FAILED`. |

## Follow-ups the app could raise to Puja (proposed, NOT generated – no data invented)
Each would be one record per item, type `APPROVAL_FOR_PUJA` (or its own type), and each already exists in the database:
- BOM check "Pending – Puja" (`bom_check_runs.status`, hard_fail = false, not decided) – one per docket.
- Approval requests waiting for Puja (`approval_requests.status = 'PENDING'`, types LOT_DECISION, QTY_CUT, ORDER_CANCEL, PLAN_SETTINGS …) – one per request.
- Approval register rows sent to a client and pending more than 3 working days (`approval_register.status = 'Sent'`) for orders other than LCC – one per row.
- Pending-input reminders (`src/modules/controls/server/pendingInputs.ts`) and the offer "Approved – not sent" list.
Several of these already send their own WhatsApp (outbox `#id` messages, consolidated pending-input reminder, approval escalations). Turning them into numbered C- records
would replace those messages, so they are listed here for Puja's decision, not switched on.

## Trial checklist for Puja's team (office network, DB backup first)
1. Take the DB backup. Admin › Maintenance: apply migration `20261231200000_wa_followup_tab` (additive). Open Admin › WhatsApp Follow-up – the Types view shows 4 draft types.
2. Dry run view: with the LCC approval-register rows still "Sent" it lists one message per document, numbers C-000n, each starting `No. C-000n`. Check the text.
3. Types view: Puja edits the instruction and re-send rule of `CLIENT_DOC_PENDING` (the tab then shows her name as the one who set it).
4. Admin › Scheduler: job `wa-followup` is OFF for sending. Admin › WhatsApp: "Connect message record" once if not done (replies need the webhook).
5. Create one test record (Log › New follow-up, type GENERAL_QUERY) and press Send now with the job still auto-send OFF: expect it still sends (manual Admin send) to 918820044755 only – confirm the sending number is not 8820044755 first.
6. Reply on WhatsApp `C-000n test ok`: within a minute the Log shows Replied, the reply text and time. Then quote the message instead of typing the number.
7. Leave a record waiting overnight, run the job from Admin › Scheduler (Run now) the next working day with auto-send ON: the old number becomes Superseded, a new number is sent, Sunday and company holidays send nothing for `DAILY_WORKING` types.
8. A second press of Create with the same item reference must return the same number (no second record).
9. Switch auto-send ON only after steps 1-8 pass.

## Open questions for Puja
- Her instruction for each type (reply handling, forward to, re-send) – the seeded texts are drafts.
- LCC reminder mail: may the app mail LCC from info@ceebuildcompany.com (new mail, same subject) or must it stay a reply from her Laser mailbox (Claude)?
- Delivery extension to 15-12-2026: confirm it is raised by hand (no register in the app).
- Second WhatsApp instance name for her own number (for messages others send to her).
