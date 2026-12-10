# Handover to Minmoy – pending tasks to build (08-12-2026)

From: Puja Agarwal (GM). **Minmoy: run through this file top to bottom and build every pending task (T1–T12).** Mark each one done in the table at the end, with the commit id.

---

## How to run this

1. `git pull` on `main`. Read `CLAUDE.md` and `AGENTS.md` first. Next.js 16 has breaking changes.
2. Use one branch per task (`git checkout -b t<no>-<short-name>`). Plan first: current code, files, tables. Then build.
3. Before every commit run `npm run typecheck` and `npm test`. Both must pass.
4. Add a short change note to `CHANGELOG.md` and a rule-book line in `src/lib/ui/rules.ts` with every task.
5. Database changes:
   - Hand-written additive migrations only (`prisma/migrations/<ts>_<name>/migration.sql`, `IF NOT EXISTS`).
   - Take a DB backup first.
   - Data fixes go through a Maintenance job (`/admin/maintenance`): dry run → report → Puja checks → apply.
6. Every change to business data is written to `edit_logs`.
7. Never hard-code rates or tolerances (they come from the masters).
8. **Never invent a drawing dimension.**
9. **OFFER_AUTO_SEND stays OFF.** Never mail a real party.
10. Check locally (`npm run dev`, port 3001). **Push to `main` only after Puja says OK.** A push deploys straight to the live server.
11. Test against real data: Lanarsy order 2, dockets 531 / 533 / 538, CEE-000545.

---

## Already done (pushed 07/08-12-2026, for reference)

- `7114dd6` First-off sample: HO approves the blank length before the batch.
  - The factory's sample length becomes an approval request `FIRST_OFF_BLANK`. The batch stays locked until it is approved.
  - On approval the length becomes the cut length on the production card.
- `e70d4c9` Part drawing Process-stages table:
  - Each stage gives its instruction (holes, notches, bends, welds, threading, marking, galvanising).
  - With no approved sheet on file it prints red **"Feature data missing – sheet needed"**.
- `a454720`:
  - Auto-assign free store stock (`/stock/assign?auto=1`).
  - The unmapped production entry dropdown always has options.
- 07-12:
  - Production entry per step on every card (`/factory/production`).
  - Next step per stage.
  - Nuts & bolts quote rate (NB_QUOTE_RATE).
  - ISMC 200x75 section fix.

Already in the app (reuse, don't rebuild):
- Common part codes: `/planning/part-codes`.
- Satya drawing validation with AI change from his comment: `/factory/drawing-validation`, Route A.
- First-off / needs-forming flag: Part & approved drawings.
- Lot re-allocation: `reallocateLot`.
- Maintenance job AIL_REMAP_0612.

---

## T0 – Database check (do first)

- On 08-12-2026 at 12:47 IST, `/api/health?db=1` answered `db: "restarting"`. The app was up but the DB query was failing.
- Check the PostgreSQL server (192.168.1.190) and the container logs.
- **Done when:** `/api/health?db=1` answers `db: "ok"`, and `/home` loads for an Admin login.

---

## Lanarsy order 2 – PO LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112

### T1 – Approved drawing sheets (19 missing)

- Only **EPC-PD-2023-HT-015** has its sheet. Library rows exist for all 20 drawings (rev 0).
- Missing:
  - HT-007, 007A, 008, 009, 010, 011, 013, 014
  - HT-022, 022A, 022C, 023, 024, 025, 026, 027, 028, 029
  - PIL-RDSS-11KV-LINE 9/8 MTR PSC-001
- They are not in the mailbox. The "Approval of SBPDCL" mail (letter 2333) is the 33 kV GTPs, not these sheets.
- Puja / Laser design team to get the sheets from Lanarsy.
- Then upload them to order 2's PO documents and run *Find sheets in PO docs*.
- **Done when:** every BOM drawing no. of order 2 shows its sheet; the "Approved drawing sheet missing" list is empty.

### T2 – Capture part-drawing features from the approved sheets

- Today 0 of 224 marks have features.
- Build or confirm an approved-sheet reader that captures per mark:
  - holes: dia, count, pitch, edge distance, gauge line
  - slots
  - notches / copes
  - bends: angle, position, inside radius
  - welds
  - blank length of bent clamps
- Store them in `drawing_features` (drawing + mark, source DRAWING, `to_confirm` when unsure).
- One AI read per sheet, cached by file hash, never read twice.
- **No value the sheet does not show.** If the sheet does not show it, the mark is "Feature data missing – sheet needed".
- Start with HT-015 (11 marks, sheet on file), then the rest after T1.
- Add a screen listing, for every mark: mark, member, section, cut length, approved drawing linked Y/N, features captured Y/N, what is missing.
- **Done when:** the part drawings of order 2 show the holes / bends dimensioned, and the Process-stages table prints the real instructions instead of "Feature data missing".

### T3 – BOM points to settle (ask Puja / Satya, then fix with *Fix line*)

- Welded flat 50 mm: FL 50x6 on most drawings, **FL 50x8 on HT-022A** (448 pcs).
- R14 is "Dummy clamp A" on HT-010 but "B" elsewhere.
- R18 is a back clamp on HT-007 but a belting-angle clamp on HT-015.
- No mark no.: eye bolt on HT-008, back clamp 500 on HT-022C.
- **Done when:** each point has a decision recorded (bom_line_fixes / edit_logs).

### T4 – Priority marks (RM already in hand – first in the plan)

- ISMC 75x40: 1476 V-cross arm.
- L75x75x6: 1832 bracing.
- FL 50x8:
  - 412 dummy clamp
  - 437 dummy clamp-B
  - 502 back clamp
  - 761 belting angle clamp-B
- ISMC 100x50: 2200 top channel, and 1300.
- L50x50x6: 2296, 1940, 1737.
- FL 50x6: 50 welded flat.
- RD 16: 236.
- FL 65x6: 338.
- Set them **High** in production priority and put them on the next cutting plan, as soon as their features are in (T2).
- **Done when:** these marks are on released production cards in this order.

### T5 – Common part codes

- After T2, run the part-code suggestion on `/planning/part-codes`, so the geometry key includes holes and bends.
- Identical parts across drawings get one code. Satya confirms each merge.
- Planning is by part code; from marking onwards it is split by mark.
- **Done when:** the cutting plan / job cards of order 2 show part codes with the mark / PO split under them.

### T6 – Bent / large-radius clamps: sample piece

- Tick **needs forming** on the Lanarsy bent clamps. The likely list below is from the BOM names; **confirm it with Satya**:
  - 924, R14
  - 922 / 938
  - 914, 915, 916, 917
  - R15 – R19
  - 923, 925, 926
- Satya makes one sample and enters the actual blank → HO approves (already built, `FIRST_OFF_BLANK`) → the cut length updates.
- **Done when:** each of these marks shows "first-off sample pending" or "first-off OK: blank … mm", and the card cut length equals the approved blank.

### T7 – Satya validation access

- `/factory/drawing-validation` must be visible to the Factory role (Satya, Kalyan, Avijit). Check Admin › Users.
- Satya approves or comments. The AI revises the part drawing from his comment (Route A, built). Nothing goes to production until he approves.
- **Done when:** Kalyan and Avijit can open it with their own logins.

### T8 – Receipt mapping and re-allocation (Maintenance job, dry run first)

- Map these to their Lanarsy indent lines:
  - RCV-261205-192052
  - RCV-261205-153714
  - RCV-261205-191833: **69 × 5510 mm and 1 × 4270 mm only**
  - RCV-261205-153513
  - invoice AIL/P/26-27/1340
- Re-allocate **84 bars Angle 75x75x6 × 5000 mm** (RCV-261205-191833) away from Lanarsy.
  - They go to the **ISA 75x75x6 4700 mm** line of R-PO-138 (amendment dt 02-12-2026), Badarpur OZ26826-003.
  - They are not for Lanarsy.
- Existing job AIL_REMAP_0612 (`src/modules/maintenance/server/jobAilRemap.ts`) covers the 84-bar move. First check on `/admin/maintenance` whether it was applied.
- **Change:** that job sends the 1 × 4270 mm to LCC 42008150 4P-6. Puja's 08-12 instruction says it is **Lanarsy**. Follow 08-12.
- RCV-261205-192052 and -153714 are in no job yet. Add them, looked up by receipt no. / section / length only, never guessed.
- **Done when:** the dry-run report shows every lot → line. Puja approves. After apply, Lanarsy's indent lines show the receipts and the 84 bars sit on the Badarpur 4700 mm line.

---

## Other pending tasks

### T9 – Nuts & bolts quote rate rows

- Costing Master: add NB_QUOTE_RATE, unit Rs/kg, subject **GI = 120**, **MS = 100**.
- Re-cost docket item #5817 (BOM #41).
- **Done when:** #5817 quotes N&B at Rs 120/kg (GI).

### T10 – CEE-000545 (docket 415) offer

- BOM check #127 fails only C12 (price band). **Puja approves.**
- Then apply the costings of items 5812–5816 and generate the offer. OFFER_AUTO_SEND stays off ("would send").
- **Done when:** the offer PDF is generated with VA 25 % on non-kg items and the earthing at Rs 950.

### T11 – Section master clean-up

- The ISMC 200x100 row is wrong; the correct section is ISMC 200x75. Deactivate the row after Puja's OK. Never hard-delete.
- Re-add its cost_rates under ISMC200X75.
- **Done when:** no BOM or costing uses ISMC200X100.

### T12 – Live clean-ups (Admin login)

- Auto-assign Satya's new store stock: Factory › Stock › **Auto-assign free stock** → check the list → tick → *Assign all as listed*.
- Assam fencing pending supply: map the unmapped production entries on `/production/daily/map`.
- Confirm commits a454720, e70d4c9 and 7114dd6 are live.
- **Done when:** no free store row has an order that needs it; no unmapped entry is left for Assam fencing.

---

## Progress (Minmoy to fill)

| Task | Status | Commit / note |
|------|--------|---------------|
| T0 DB check | | |
| T1 Approved sheets | waiting for the sheets | |
| T2 Feature capture | | |
| T3 BOM points | | |
| T4 Priority marks | | |
| T5 Part codes | | |
| T6 Sample piece flags | | |
| T7 Validation access | | |
| T8 Receipt mapping | | |
| T9 N&B rates | | |
| T10 CEE-000545 offer | waiting for Puja's C12 approval | |
| T11 ISMC 200x100 | | |
| T12 Live clean-ups | | |
