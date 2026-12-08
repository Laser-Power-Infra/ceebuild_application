# Handover to Minmoy – pending work (08-12-2026)

From: Puja Agarwal (GM). Rules: read `CLAUDE.md` + `AGENTS.md` first. Checks before every commit: `npm run typecheck`, `npm test`. Push to `main` only after Puja says so. DB changes = hand-written additive migrations, backup first. Every business-data change goes to `edit_logs`. OFFER_AUTO_SEND stays OFF – never mail a real party.

---

## 0. First check – database

- `/api/health?db=1` on the live app answered **`db: "restarting"`** at 08-12-2026 12:47 IST (app up, DB query failing as a transient error). Check the PostgreSQL server (192.168.1.190) and the container logs before anything else. Nothing below can be applied while the DB is down.
- The laptop has no DB connection (no `.env`); live data work goes through the app (Admin login) or the Maintenance page (`/admin/maintenance`, dry run → report → apply).

---

## 1. Local changes NOT pushed yet (on Puja's laptop, branch `main`, uncommitted)

**HO approval of the first-off sample blank length (Lanarsy step 5)**
- Factory enters the sample's actual blank length on *Part & approved drawings* → approval request **`FIRST_OFF_BLANK`** ("First-off sample: blank length for the batch"); batch stays locked until HO (Admin) approves; on approval the length becomes `mark_first_off.verified_blank_mm` = cut length on the production card (`planCutLength`). Admin entering it applies at once.
- Files: `src/lib/approvalRequests.ts`, `src/modules/approvalRequests/server.ts`, `src/modules/drawingmap/server/approvedRefs.ts` (`recordFirstOff`, `applyFirstOffBlank`), `src/modules/drawingmap/ui/PartDrawingsPage.tsx`, test `tests/firstOffBlank.test.ts`.
- Status: typecheck clean, new test passes; **full `npm test` not run yet**; CHANGELOG + `src/lib/ui/rules.ts` note still to add. Then commit (push only on Puja's word).

---

## 2. Lanarsy order 2 – PO LIL/SBPDCL/RDSS/GI Fabrication Material/2026-27/112

### 2.1 Approved drawing sheets – 19 of 20 missing (blocker)
- Only **EPC-PD-2023-HT-015** has its sheet. Library rows exist for all 20 (revision 0).
- Missing: HT-007, 007A, 008, 009, 010, 011, 013, 014, 022, 022A, 022C, 023, 024, 025, 026, 027, 028, 029, PIL-RDSS-11KV-LINE 9/8 MTR PSC-001.
- Not in the mailbox (the "Approval of SBPDCL" mail / letter 2333 dt 28-07-2025 is the **33 kV** GTPs – stay set, pipe earthing – not these sheets). Get them from Lanarsy / Laser design team → upload to order 2 PO documents → *Find sheets in PO docs* (title-block match).

### 2.2 Part-drawing features – none captured (0 of 224 marks)
- Capture holes (dia, count, pitch, edge distance, gauge), slots, notches / copes, bends (angle, position, inside radius), welds, blank length of bent clamps – from the approved sheet only. **Never invent a dimension**; no sheet = "Feature data missing – sheet needed".
- HT-015 (11 marks) can be read now; the rest after 2.1. One AI read per sheet, cached by file hash.
- Store in `drawing_features` (per drawing + mark) so the part drawing dimensions them and the stage table prints them.

### 2.3 BOM points to settle (ask Puja / Satya)
- Welded flat 50 mm: FL 50x6 on most drawings, **FL 50x8 on HT-022A** (448 pcs).
- R14 "Dummy clamp A" on HT-010 vs "B" elsewhere; R18 back clamp (HT-007) vs belting-angle clamp (HT-015).
- No mark no.: eye bolt on HT-008, back clamp 500 on HT-022C.

### 2.4 Priority marks (RM in hand – plan first once features are in)
ISMC 75x40 1476 V-cross arm · L75x75x6 1832 bracing · FL 50x8 412 dummy clamp, 437 dummy clamp-B, 502 back clamp, 761 belting angle clamp-B · ISMC 100x50 2200 top channel and 1300 · L50x50x6 2296, 1940, 1737 · FL 50x6 50 welded flat · RD 16 236 · FL 65x6 338.

### 2.5 Common part codes
- Exists: `/planning/part-codes` (suggest → Satya confirms, split with log). Run after 2.2 so the geometry key includes holes / bends.

### 2.6 Bent / large-radius clamps – sample piece
- Exists: needs-forming flag, one first-off piece, verified blank = cut length. New: HO approval (section 1).
- To do (live): tick **needs forming** on the Lanarsy clamps (924, R14, 922 / 938, 915, 914, 916, 917, R15–R19, 923, 925, 926 and other bent flats – confirm list with Satya).

### 2.7 Satya validation
- Exists: `/factory/drawing-validation` – part drawing beside the approved sheet; Satya validates or comments; Route A = AI reads the comment → before / after → Satya confirms → next revision; nothing to production until validated.
- To do: confirm Kalyan and Avijit have Factory logins (Admin › Users).

### 2.8 Stage instructions on the part drawing
- Pushed (e70d4c9): Process stages table per stage (holes, notches, bends, welds, threading at G.M. Dalui, marking, galvanising). With no approved sheet on file every stage without captured data prints red **"Feature data missing – sheet needed (approved drawing … not on file) – no dimension assumed"**. Fills in automatically once 2.2 is done.

### 2.9 Receipt mapping (Lanarsy step 7) – not done
- Map to their indent lines: RCV-261205-192052, RCV-261205-153714, RCV-261205-191833 (**69 × 5510 mm and 1 × 4270 mm only**), RCV-261205-153513, invoice AIL/P/26-27/1340.
- Re-allocate **84 bars Angle 75x75x6 × 5000 mm** (RCV-261205-191833) away from Lanarsy to the **ISA 75x75x6 4700 mm** line of R-PO-138 amendment dt 02-12-2026 (Badarpur OZ26826-003) – not for Lanarsy.
- Existing Maintenance job **AIL_REMAP_0612** (`src/modules/maintenance/server/jobAilRemap.ts`) covers the 84-bar move – check on `/admin/maintenance` whether it was applied. **Difference:** that job sends the 1 × 4270 mm angle to LCC 42008150 mark 4P-6; Puja's 08-12 instruction says it is Lanarsy – follow 08-12, show it in the dry-run report.
- RCV-261205-192052 and -153714 are in no job yet. Dry run + reconciliation report first, apply after Puja checks.

---

## 3. Other open items

| # | Item | What to do |
|---|------|-----------|
| 1 | Nuts & bolts quote rate | Costing Master: add NB_QUOTE_RATE, unit Rs/kg, subject **GI = 120**, **MS = 100**; re-cost docket item #5817 (BOM #41). |
| 2 | CEE-000545 (docket 415) offer | BOM check #127 fails only C12 (price band) – **Puja approves**; then apply costings 5812–5816 (`saveCostingAction` apply) and the offer (OFFER_AUTO_SEND off). |
| 3 | ISMC 200x100 | Wrong section-master row still there (should be ISMC 200x75) – deactivate / delete after Puja's OK; re-add its cost_rates under ISMC200X75. |
| 4 | Auto-assign new store stock (Satya) | Live at `/stock/assign?auto=1` (Factory › Stock button): check list → tick → "Assign all as listed". Not run yet. |
| 5 | Assam fencing pending supply | Map the unmapped production entries on `/production/daily/map` (dropdown now lists draft cards + same-order / same-section BOM lines). |
| 6 | Deploy check | Confirm a454720 (auto-assign, mapping dropdown) and e70d4c9 (stage instructions) are live after the DB is back. |

---

## 4. Pushed today (for reference)

- `a454720` Auto-assign free store stock (preview, Admin applies); unmapped production entry dropdown always has options.
- `e70d4c9` Part drawing stage instructions – "Feature data missing – sheet needed".
- Earlier 07-12: production entry per step on every card (`/factory/production`), next step per stage, NB quote rate, ISMC 200x75 section fix.
