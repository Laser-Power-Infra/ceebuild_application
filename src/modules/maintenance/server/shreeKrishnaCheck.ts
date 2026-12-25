import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';

// Puja 25-12-2026 ("Shree Krishna ke 47 bills thik se check kro"): report only, nothing changed. Every Shree Krishna
// (loading / unloading contractor) bill in Tally and the AD Report, the app contractor bills, the rate contract, the
// payments, and per month the steel that moved (RM in at the gate, Tally sales out, gate OUT) so Rs / MT can be read.
const sql = Prisma.sql;
const SK = `(SHR?E+|SRI|SHRI)\\s*KRI?SHNA`;
const d = (x: Date | string | null) => (x ? String(x instanceof Date ? x.toISOString() : x).slice(0, 10) : '–');
const n = (x: unknown) => (x == null ? 0 : Number(x));

function chunks(head: string, rows: string[]): string[] {
  const out: string[] = [];
  let buf = head;
  for (const r of rows) {
    if ((buf + '; ' + r).length > 950) { out.push(buf); buf = `${head} (cont.)`; }
    buf += '; ' + r;
  }
  out.push(buf);
  return out;
}

export async function shreeKrishnaCheck(): Promise<string[]> {
  const out: string[] = [];
  const jw = await prisma.$queryRaw<{ dt: Date; vno: string | null; inv: string | null; party: string | null; item: string | null; kg: number | null; rate: number | null; amt: number | null; ch: string | null; narr: string | null; src: string }[]>(sql`
    SELECT voucher_date AS dt, voucher_no AS vno, supplier_invoice_no AS inv, party_name AS party, item_name AS item, qty_kg::float AS kg, rate::float AS rate, amount::float AS amt, challan_no AS ch, left(narration, 70) AS narr, 'JW' AS src
    FROM tl_jobwork WHERE party_name ~* ${SK}
    UNION ALL
    SELECT voucher_date, voucher_no, supplier_invoice_no, party_name, coalesce(item_name, ledger_name), qty::float, rate::float, amount::float, NULL, left(narration, 70), 'PUR'
    FROM tl_purchase WHERE party_name ~* ${SK}
    ORDER BY 1, 2`);
  const bills = new Map<string, { dt: Date; inv: string; amt: number; kg: number; items: Set<string>; src: string; narr: string }>();
  for (const r of jw) {
    const k = `${r.src}|${r.inv ?? r.vno}`;
    const b = bills.get(k) ?? { dt: r.dt, inv: r.inv ?? r.vno ?? '?', amt: 0, kg: 0, items: new Set<string>(), src: r.src, narr: r.narr ?? '' };
    b.amt += n(r.amt);
    b.kg += n(r.kg);
    if (r.item) b.items.add(`${r.item}${r.rate ? ` @${r.rate}` : ''}`);
    bills.set(k, b);
  }
  const bl = [...bills.values()];
  out.push(`TALLY: ${bl.length} bill(s), Rs ${Math.round(bl.reduce((t, b) => t + b.amt, 0))}, parties: ${[...new Set(jw.map((r) => r.party))].join(' / ')}, with kg: ${bl.filter((b) => b.kg > 0).length}`);
  out.push(...chunks('BILLS', bl.map((b) => `${d(b.dt)} ${b.src} ${b.inv} Rs ${Math.round(b.amt)}${b.kg ? ` ${Math.round(b.kg)}kg` : ''} [${[...b.items].join(', ').slice(0, 70)}]${b.narr ? ` "${b.narr.slice(0, 40)}"` : ''}`)));
  // Same bill no. twice / same amount twice
  const byNo = new Map<string, number>();
  for (const b of bl) { const k = b.inv.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/NEW$/, ''); byNo.set(k, (byNo.get(k) ?? 0) + 1); }
  out.push(`SAME BILL NO. MORE THAN ONCE: ${[...byNo].filter(([, c]) => c > 1).map(([k, c]) => `${k} x${c}`).join(', ') || 'none'}`);
  const byAmt = new Map<number, string[]>();
  for (const b of bl) { const a = Math.round(b.amt); byAmt.set(a, [...(byAmt.get(a) ?? []), `${b.inv} ${d(b.dt)}`]); }
  out.push(`SAME AMOUNT MORE THAN ONCE: ${[...byAmt].filter(([a, l]) => l.length > 1 && a > 1000).map(([a, l]) => `Rs ${a}: ${l.join(' / ')}`).join('; ') || 'none'}`);
  // AD Report rows
  const ad = await prisma.$queryRaw<{ dt: Date | null; inv: string | null; desc: string | null; unit: string | null; qty: number | null; kg: number | null; slip: string | null; dir: string }[]>(sql`
    SELECT received_date AS dt, invoice_no AS inv, left(description, 60) AS desc, unit, qty::float AS qty, kg::float AS kg, weight_slip AS slip, direction AS dir FROM gate_inward_lines WHERE party ~* ${SK} ORDER BY 1`).catch(() => []);
  out.push(...chunks(`AD REPORT rows: ${ad.length}`, ad.map((r) => `${d(r.dt)} ${r.dir} ${r.inv ?? '–'} ${r.desc ?? ''} ${r.qty ?? ''} ${r.unit ?? ''}${r.kg ? ` ${r.kg}kg` : ''}${r.slip ? ` slip ${r.slip}` : ''}`)));
  // App contractor bills + lines
  const app = await prisma.$queryRaw<{ id: number; no: string; dt: Date; month: Date; amt: number; status: string; lines: string | null }[]>(sql`
    SELECT b.id, b.bill_no AS no, b.bill_date AS dt, b.wage_month AS month, b.amount::float AS amt, b.status,
      string_agg(l.description || ' ' || coalesce(l.qty::text, '') || ' ' || coalesce(l.uom, '') || ' @' || coalesce(l.rate::text, ''), ' | ') AS lines
    FROM acc_contractor_bills b LEFT JOIN contractor_bill_lines l ON l.bill_id = b.id WHERE b.party_name ~* ${SK} AND b.deleted_at IS NULL GROUP BY 1, 2, 3, 4, 5, 6 ORDER BY 3`).catch(() => []);
  out.push(...chunks(`APP CONTRACTOR BILLS: ${app.length}`, app.map((b) => `${d(b.dt)} ${b.no} Rs ${Math.round(b.amt)} ${b.status} [${(b.lines ?? 'no lines').slice(0, 90)}]`)));
  // Rate contract
  const rc = await prisma.$queryRaw<{ item: string; rate: number; unit: string; f: Date; t: Date | null; basis: string | null }[]>(sql`
    SELECT c.item, c.rate::float AS rate, c.unit, c.effective_from AS f, c.valid_to AS t, c.basis FROM vendor_rate_contracts c JOIN party_master p ON p.id = c.party_id WHERE p.name ~* ${SK} ORDER BY 4`).catch(() => []);
  out.push(`RATE CONTRACT: ${rc.map((c) => `${c.item} Rs ${c.rate} ${c.unit} from ${d(c.f)}${c.t ? ` to ${d(c.t)}` : ''}${c.basis ? ` (${c.basis})` : ''}`).join('; ') || 'none'}`);
  // Payments
  const pay = await prisma.$queryRaw<{ dt: Date; ref: string | null; amt: number | null; tds: number | null }[]>(sql`
    SELECT voucher_date AS dt, bill_ref AS ref, amount::float AS amt, tds_amount::float AS tds FROM tl_payments WHERE party_name ~* ${SK} ORDER BY 1`).catch(() => []);
  out.push(...chunks(`PAYMENTS: ${pay.length}, Rs ${Math.round(pay.reduce((t, p) => t + n(p.amt), 0))}`, pay.map((p) => `${d(p.dt)} Rs ${Math.round(n(p.amt))}${p.tds ? ` TDS ${Math.round(p.tds)}` : ''}${p.ref ? ` ref ${p.ref}` : ''}`)));
  // Steel moved per month vs bill amount per month
  const mv = await prisma.$queryRaw<{ m: string; rmin: number; gout: number; sales: number }[]>(sql`
    WITH g AS (SELECT to_char(received_date, 'YYYY-MM') AS m, sum(CASE WHEN direction = 'IN' AND kind = 'RM' THEN kg ELSE 0 END)::float / 1000 AS rmin, sum(CASE WHEN direction = 'OUT' THEN kg ELSE 0 END)::float / 1000 AS gout FROM gate_inward_lines WHERE received_date IS NOT NULL GROUP BY 1),
         s AS (SELECT to_char(voucher_date, 'YYYY-MM') AS m, sum(CASE WHEN uom ~* '^K' THEN qty / 1000 WHEN uom ~* '^(MT|TON)' THEN qty ELSE 0 END)::float AS sales FROM tl_sales GROUP BY 1)
    SELECT coalesce(g.m, s.m) AS m, coalesce(g.rmin, 0) AS rmin, coalesce(g.gout, 0) AS gout, coalesce(s.sales, 0) AS sales FROM g FULL JOIN s ON s.m = g.m ORDER BY 1`).catch(() => []);
  const billM = new Map<string, number>();
  for (const b of bl) billM.set(d(b.dt).slice(0, 7), (billM.get(d(b.dt).slice(0, 7)) ?? 0) + b.amt);
  out.push(...chunks('MONTH: bills Rs | RM in MT | gate OUT MT | Tally sales MT | Rs per MT (in+sales)', mv.filter((r) => billM.has(r.m)).map((r) => { const a = billM.get(r.m)!; const mt = r.rmin + r.sales; return `${r.m}: Rs ${Math.round(a)} | ${r.rmin.toFixed(1)} | ${r.gout.toFixed(1)} | ${r.sales.toFixed(1)} | ${mt ? Math.round(a / mt) : '–'}`; })));
  return out;
}

/** Part 2 (the first result was cut at 4,000 characters): payments vs the AD Report bills, compact. */
export async function shreeKrishnaPayments(): Promise<string[]> {
  const pay = await prisma.$queryRaw<{ dt: Date; ref: string | null; amt: number | null; tds: number | null }[]>(sql`
    SELECT voucher_date AS dt, bill_ref AS ref, amount::float AS amt, tds_amount::float AS tds FROM tl_payments WHERE party_name ~* ${SK} ORDER BY 1`).catch(() => []);
  const ad = await prisma.$queryRaw<{ dt: Date | null; inv: string | null; desc: string | null }[]>(sql`SELECT received_date AS dt, invoice_no AS inv, left(description, 30) AS desc FROM gate_inward_lines WHERE party ~* ${SK} ORDER BY 1`).catch(() => []);
  const key = (s: string | null) => String(s ?? '').toUpperCase().replace(/^CH-?/, '').split(/[^0-9A-Z]/)[0].replace(/^0+/, '');
  const paidBy = new Map<string, number>();
  for (const p of pay) for (const k of String(p.ref ?? '').split(/[,;&]/).map((x) => key(x)).filter(Boolean)) paidBy.set(k, (paidBy.get(k) ?? 0) + n(p.amt) + n(p.tds));
  const out = [`PAYMENTS ${pay.length}: ${pay.map((p) => `${d(p.dt).slice(2)} ${Math.round(n(p.amt))}${p.tds ? `+tds${Math.round(p.tds)}` : ''} r${p.ref ?? '-'}`).join('; ')}`.slice(0, 2400)];
  const adKeys = new Set(ad.map((a) => key(a.inv)));
  out.push(`AD BILLS NOT PAID (by ref): ${ad.filter((a) => !paidBy.has(key(a.inv))).map((a) => `${a.inv} ${d(a.dt).slice(2)}`).join(', ') || 'none'}`.slice(0, 700));
  out.push(`PAID REFS NOT IN AD: ${[...paidBy].filter(([k]) => !adKeys.has(k)).map(([k, v]) => `${k} ${Math.round(v)}`).join(', ') || 'none'}`.slice(0, 600));
  return out;
}

/** Part 3: steel moved per month (Sep 2026 on, the rate contract months) vs the bill, Rs / MT. */
export async function shreeKrishnaMonths(): Promise<string[]> {
  const mv = await prisma.$queryRaw<{ m: string; rmin: number; gin: number; gout: number; sales: number }[]>(sql`
    WITH g AS (SELECT to_char(received_date, 'YYYY-MM') AS m,
                 sum(CASE WHEN direction = 'IN' AND kind = 'RM' THEN kg ELSE 0 END)::float / 1000 AS rmin,
                 sum(CASE WHEN direction = 'IN' AND kind = 'GALV_IN' THEN kg ELSE 0 END)::float / 1000 AS gin,
                 sum(CASE WHEN direction = 'OUT' THEN kg ELSE 0 END)::float / 1000 AS gout
               FROM gate_inward_lines WHERE received_date >= '2025-04-01' GROUP BY 1),
         s AS (SELECT to_char(voucher_date, 'YYYY-MM') AS m, sum(CASE WHEN uom ~* '^K' THEN qty / 1000 WHEN uom ~* '^(MT|TON)' THEN qty ELSE 0 END)::float AS sales FROM tl_sales WHERE voucher_date >= '2025-04-01' GROUP BY 1)
    SELECT coalesce(g.m, s.m) AS m, coalesce(g.rmin, 0) AS rmin, coalesce(g.gin, 0) AS gin, coalesce(g.gout, 0) AS gout, coalesce(s.sales, 0) AS sales FROM g FULL JOIN s ON s.m = g.m ORDER BY 1`).catch(() => []);
  return [`MONTH: RM in / GI back in / gate OUT / Tally sales (MT): ${mv.map((r) => `${r.m} ${r.rmin.toFixed(0)}/${r.gin.toFixed(0)}/${r.gout.toFixed(0)}/${r.sales.toFixed(0)}`).join('; ')}`.slice(0, 3000)];
}

/**
 * Puja 25-12-2026 ("ruko, pehle dekho … Tally mein to hoga, double entry hai to hategi … BRS complete karo, clarity
 * aayegi"): bank reconciliation run (the existing rule-based auto-match, logged) and the Shree Krishna payments checked
 * from Tally itself – voucher by voucher, the bill-wise payables, debit / credit notes, ledgers of that name – and
 * against the bank statement lines. Nothing else is changed.
 */
export async function shreeKrishnaBrs(by: import('@/lib/auth/server').AuthUser): Promise<string[]> {
  const out: string[] = [];
  const { autoMatch, bankGaps } = await import('@/modules/accounts/server/banking');
  const matched = await autoMatch(by).catch((e) => `error ${String(e).slice(0, 80)}`);
  const g = await bankGaps().catch(() => null);
  const st = await prisma.$queryRaw<{ acct: number; n: number; lo: Date; hi: Date; um: number }[]>(sql`
    SELECT bank_account_id AS acct, count(*)::int AS n, min(txn_date) AS lo, max(txn_date) AS hi, count(*) FILTER (WHERE status = 'UNMATCHED')::int AS um FROM acc_bank_statement_lines WHERE deleted_at IS NULL GROUP BY 1`).catch(() => []);
  out.push(`BRS: auto-matched now ${matched}; statements ${st.map((s) => `acct#${s.acct} ${s.n} lines ${d(s.lo)}..${d(s.hi)} unmatched ${s.um}`).join('; ') || 'NONE LOADED'}; gaps: stmt-only ${g?.stmtOnly.length ?? '–'}, book-only ${g?.bookOnly.length ?? '–'}, matched ${g?.matched ?? '–'}`);
  const pv = await prisma.$queryRaw<{ guid: string; vno: string | null; vt: string | null; dt: Date; ref: string | null; amt: number | null; mode: string | null; narr: string | null }[]>(sql`
    SELECT guid, voucher_no AS vno, voucher_type AS vt, voucher_date AS dt, bill_ref AS ref, amount::float AS amt, mode, left(narration, 50) AS narr FROM tl_payments WHERE party_name ~* ${SK} ORDER BY voucher_date, voucher_no`).catch(() => []);
  const want = new Set(['51963', '44423', '40000', '85776']);
  out.push(`TALLY PAYMENT VOUCHERS (only the amounts in question): ${pv.filter((p) => want.has(String(Math.round(n(p.amt))))).map((p) => `${d(p.dt)} vch ${p.vno ?? '?'} ${p.vt ?? ''} ${p.mode ?? ''} Rs ${Math.round(n(p.amt))} ref ${p.ref ?? '-'} guid ${p.guid.slice(-8)}${p.narr ? ` "${p.narr}"` : ''}`).join(' | ') || 'none'}`.slice(0, 1400));
  const bank = await prisma.$queryRaw<{ dt: Date; nar: string | null; ref: string | null; dr: number | null; st: string; mk: string | null; mr: string | null }[]>(sql`
    SELECT txn_date AS dt, left(narration, 50) AS nar, ref, debit::float AS dr, status AS st, matched_kind AS mk, matched_ref AS mr FROM acc_bank_statement_lines
    WHERE deleted_at IS NULL AND (narration ~* ${SK} OR round(debit) IN (51963, 44423, 40000, 85776)) ORDER BY 1`).catch(() => []);
  out.push(`BANK LINES (Shree Krishna or those amounts): ${bank.map((b) => `${d(b.dt)} Rs ${Math.round(n(b.dr))} ${b.st}${b.mk ? ` ${b.mk}#${b.mr}` : ''} "${b.nar ?? ''}"`).join(' | ') || 'none'}`.slice(0, 900));
  const pay = await prisma.$queryRaw<{ asof: Date; ref: string | null; bd: Date | null; amt: number | null; pend: number | null; grp: string | null }[]>(sql`
    SELECT as_on_date AS asof, bill_ref AS ref, bill_date AS bd, bill_amount::float AS amt, pending_amount::float AS pend, ledger_group AS grp FROM tl_payables
    WHERE party_name ~* ${SK} AND as_on_date = (SELECT max(as_on_date) FROM tl_payables) ORDER BY bill_date`).catch(() => []);
  out.push(`TALLY PAYABLES (latest, bill-wise): ${pay.map((p) => `${p.ref ?? '-'} ${d(p.bd)} bill ${Math.round(n(p.amt))} pending ${Math.round(n(p.pend))}`).join('; ') || 'none'}${pay[0] ? ` (as on ${d(pay[0].asof)})` : ''}`.slice(0, 800));
  const notes = await prisma.$queryRaw<{ dt: Date; vno: string | null; t: string | null; ag: string | null; amt: number | null }[]>(sql`
    SELECT voucher_date AS dt, voucher_no AS vno, note_type AS t, against_ref AS ag, amount::float AS amt FROM tl_dr_cr_notes WHERE party_name ~* ${SK} ORDER BY 1`).catch(() => []);
  out.push(`DR / CR NOTES: ${notes.map((x) => `${d(x.dt)} ${x.t ?? ''} ${x.vno ?? ''} Rs ${Math.round(n(x.amt))} vs ${x.ag ?? '-'}`).join('; ') || 'none'}`.slice(0, 500));
  const led = await prisma.$queryRaw<{ name: string; grp: string | null; gstin: string | null }[]>(sql`SELECT ledger_name AS name, group_name AS grp, gstin FROM tl_ledger_master WHERE ledger_name ~* ${SK}`).catch(() => []);
  out.push(`LEDGERS: ${led.map((l) => `${l.name} [${l.grp ?? ''}] ${l.gstin ?? ''}`).join('; ') || 'none'}`);
  return out;
}
