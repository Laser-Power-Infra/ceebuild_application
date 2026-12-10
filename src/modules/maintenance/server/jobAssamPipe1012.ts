// ASSAM_PIPE_REPORT_1012 – Assam 300 NB pipe order (backlog 4.1, Puja 08/09-12-2026: "what happened to my 300 NB order?",
// "book a new order against my offer for the 300 NB pipe", "the docket already exists", then "No, wait").
//  DRY RUN = search report only: orders (PO no. / ref saved / Tally link / PO AWAITED / Laser · Assam 300 NB pipe line),
//  Tally (sales invoices with the refs – Nos and kg billed, delivery notes, receipts, sales orders / pending), documents
//  and mail (PO copies, PO intakes, order mail threads, enquiries, dockets with a GI pipe line, offers sent), the balance
//  of 38 nos worked out with its source, the 300 NB × 5,500 mm pipes in store (free / reserved / held) and the preview of
//  what "book" would create.
//  APPLY only with book=true and one clear target (src/lib/orders/assamPipe.ts decideTarget): the existing live order, or a
//  new order "PO AWAITED – ADV-300NB-38" on the offer docket (party / state / item / rate from the docket and the PO refs,
//  never invented; rate blank when the offer line has none – Puja 09-12-2026) + ONE STOCK_ALLOCATION request for the 38
//  pipes marked "Puja decides" (never auto-approved; Puja's Approve reserves them to IND-<order>-STOCK). Anything
//  unclear goes to "To confirm" with nothing written for it. Puja 10-12-2026 ("assam 38"): balance=<nos> in the box is her
//  confirmed balance – it replaces a worked-out figure that differs (Tally 40 vs 38: both shown, hers booked), never above
//  the free pipes (then To confirm); state= is taken only when the docket's delivery state / site / lines name none. Undo: the run's pending request / allocations / plan log and
//  the order it booked (unless Puja approved the allocation since).
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import {
  BRIEF_SOURCE,
  DUPLICATE_DOCKET,
  PIPE_BALANCE_NOS,
  PIPE_LENGTH_MM,
  PIPE_MARK,
  PIPE_REFS,
  PIPE_SECTION_KEY,
  balanceCheck,
  capToFreeStock,
  classifyOrder,
  decideTarget,
  deliveryStateOf,
  isAwaitedPo,
  isEarthPipe,
  isGiPipe,
  isPipe300,
  newPoNo,
  openNos,
  parseBalanceInput,
  parseRate,
  parseStateInput,
  pickDocket,
  pickPipeStock,
  pipeKg,
  pipeNos,
  refsIn,
  type DocketCand,
  type OrderCand,
  type OrderFacts,
  type PipeStockRow,
  type QtyFact,
} from '@/lib/orders/assamPipe';

export const ASSAM_PIPE_JOB = 'ASSAM_PIPE_REPORT_1012';
export const ASSAM_PIPE_LABEL =
  'Assam 300 NB pipe order (backlog 4.1, Puja 08/09-12-2026: AIIB BA26Y-00001 / BD26Y-00001, balance 38 nos, 38 pipes 300 NB × 5,500 mm in store) – DRY RUN = search report only: app orders (PO no. / ref saved / Tally link / PO AWAITED / Laser · Assam 300 NB pipe line), Tally sales invoices (Nos / kg billed), delivery notes, receipts, sales orders, PO copies, mail threads, enquiries, dockets / offers with a GI pipe line, supplied so far + the 38 nos balance with its working, the pipes in store (free / reserved) and what "book" would create. APPLY only with book=true and one clear target: the existing order, or a new order "PO AWAITED – ADV-300NB-38" on the offer docket, + ONE stock-allocation request for the 38 pipes marked "Puja decides" (never auto-approved). Unclear = "To confirm", nothing written.';
export const ASSAM_PIPE_INPUT_HELP =
  'book=true – apply books the order (or uses the existing one) and raises the stock-allocation request; docket=CEE-xxxxxx – the docket of the GI pipe offer when the search does not find exactly one; balance=38 – the balance Puja confirmed (books that many nos even when the Tally worked-out figure differs – both shown; never more than the free pipes in store); state=Assam – delivery state, used only when the docket\'s delivery state / site / lines name none (a different state on the docket = To confirm). Example: book=true; docket=CEE-000368; balance=38; state=Assam. Empty = the report only (Apply refused without book=true).';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown) => (v == null ? '' : String(v));
const ymd = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : '–');
const r3 = (v: number) => Math.round(v * 1000) / 1000;
/** Letters / digits only, upper case (refs compared this way in SQL: regexp_replace + ~). */
const K = (col: string) => `regexp_replace(upper(coalesce(${col}::text, '')), '[^A-Z0-9]', '', 'g')`;
const PIPE_PRE = (col: string) => `(upper(coalesce(${col}, '')) LIKE '%PIPE%' AND coalesce(${col}, '') LIKE '%300%')`;
const REF_RE = PIPE_REFS.map((r) => r.toUpperCase().replace(/[^A-Z0-9]/g, '')).join('|');
const LASER = /LASER\s*POWER/i;
const ASSAMISH = /ASSAM|AIIB|APDCL|BONGAIGAON|BARPETA|RANGIA/i;

export async function runAssamPipe1012(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const book = ctx.input?.book === true || String(ctx.input?.book ?? '').toLowerCase() === 'true';
  const namedDocket = typeof ctx.input?.docket === 'string' && ctx.input.docket.trim() ? ctx.input.docket.trim().toUpperCase() : null;
  // Puja 10-12-2026 ("assam 38"): her confirmed balance and, when the docket names none, the delivery state.
  const bal = parseBalanceInput(ctx.input?.balance);
  if (bal.error) throw new Error(bal.error);
  const typedState = parseStateInput(ctx.input?.state);
  if (typedState.error) throw new Error(typedState.error);
  if (ctx.apply && !book) throw new Error('Apply books only with book=true in the box – run the dry run first and read "To confirm".');
  const { prisma } = await import('@/lib/prisma');
  const { normaliseClientName } = await import('@/lib/orders/clientRef');
  const notRead: Row[] = [];
  /** A query whose table is missing / fails = "not read" (never 0). */
  const tq = async <T = Row>(label: string, sql: string, ...a: unknown[]): Promise<T[] | null> => {
    try {
      return await prisma.$queryRawUnsafe<T[]>(sql, ...a);
    } catch (e) {
      notRead.push({ source: label, note: `not read – ${String((e as Error).message ?? e).replace(/\s+/g, ' ').slice(0, 200)}` });
      return null;
    }
  };
  const count = async (label: string, table: string) => (await tq<{ n: number }>(label, `SELECT count(*)::int AS n FROM ${table}`))?.[0]?.n ?? null;

  // ---------------------------------------------------------------- Tally
  const loaded = {
    sales: await count('Tally sales (T01)', 'tl_sales'),
    dn: await count('Tally delivery notes', 'tl_delivery_note'),
    receipts: await count('Tally receipts (T09)', 'tl_receipts'),
    so: await count('Tally sales orders', 'tl_so_lines'),
    soOut: await count('Tally sales order outstanding', 'tl_so_outstanding'),
  };
  const sales =
    (await tq(
      'Tally sales (T01)',
      `SELECT s.id, s.guid, s.line_no, s.voucher_no, s.voucher_date, s.voucher_type, s.party_name, s.order_ref, s.item_name, s.qty, s.uom, s.rate, s.taxable_value, s.narration
         FROM tl_sales s
        WHERE ${K('s.order_ref')} ~ $1 OR ${K('s.narration')} ~ $1 OR s.guid IN (SELECT guid FROM tl_sales WHERE ${K('order_ref')} ~ $1)
           OR (${PIPE_PRE('s.item_name')} AND upper(coalesce(s.party_name, '')) LIKE '%LASER%')
        ORDER BY s.voucher_date, s.voucher_no, s.line_no`,
      REF_RE,
    )) ?? [];
  const salesIds = sales.map((s) => String(s.id));
  const links = salesIds.length
    ? ((await tq(
        'Tally links (tl_order_links)',
        `SELECT l.tl_row_id::text AS row_id, l.order_id, l.linked_by_name, o.po_number FROM tl_order_links l LEFT JOIN orders o ON o.id = l.order_id WHERE l.tl_table = 'tl_sales' AND l.tl_row_id = ANY($1::bigint[])`,
        salesIds,
      )) ?? [])
    : [];
  const linkBy = new Map<string, Row[]>();
  for (const l of links) linkBy.set(str(l.row_id), [...(linkBy.get(str(l.row_id)) ?? []), l]);
  const dns =
    (await tq(
      'Tally delivery notes',
      `SELECT id, voucher_no, voucher_date, party_name, order_ref, item_name, qty, uom, weight_kg, vehicle_no FROM tl_delivery_note
        WHERE ${K('order_ref')} ~ $1 OR ${K('narration')} ~ $1 OR (${PIPE_PRE('item_name')} AND upper(coalesce(party_name, '')) LIKE '%LASER%') ORDER BY voucher_date, voucher_no, line_no`,
      REF_RE,
    )) ?? [];
  const salesVoucherNos = [...new Set(sales.filter((s) => refsIn(str(s.order_ref)).length).map((s) => str(s.voucher_no)).filter(Boolean))];
  const receipts =
    (await tq(
      'Tally receipts (T09)',
      `SELECT id, voucher_no, voucher_date, party_name, bill_ref, order_ref, amount, tds_amount, mode FROM tl_receipts
        WHERE ${K('order_ref')} ~ $1 OR ${K('bill_ref')} ~ $1 OR ${K('narration')} ~ $1 OR ($2::text[] <> '{}' AND upper(btrim(coalesce(bill_ref, ''))) = ANY($2::text[])) ORDER BY voucher_date, voucher_no`,
      REF_RE,
      salesVoucherNos.map((v) => v.trim().toUpperCase()),
    )) ?? [];
  const soLines =
    (await tq(
      'Tally sales orders',
      `SELECT id, voucher_no, voucher_date, party_name, order_ref, item_name, qty, uom, weight_kg, rate, amount, due_date FROM tl_so_lines
        WHERE ${K('order_ref')} ~ $1 OR ${K('narration')} ~ $1 OR (${PIPE_PRE('item_name')} AND upper(coalesce(party_name, '')) LIKE '%LASER%') ORDER BY voucher_date, voucher_no, line_no`,
      REF_RE,
    )) ?? [];
  const soOut =
    (await tq(
      'Tally sales order outstanding',
      `SELECT id, as_on_date, order_no, order_date, party_name, item_name, uom, ordered_qty, dispatched_qty, pending_qty, raw::text AS raw FROM tl_so_outstanding
        WHERE as_on_date = (SELECT max(as_on_date) FROM tl_so_outstanding)
          AND (${K('order_no')} ~ $1 OR ${K('raw')} ~ $1 OR (${PIPE_PRE('item_name')} AND upper(coalesce(party_name, '')) LIKE '%LASER%')) ORDER BY order_no, item_name`,
      REF_RE,
    )) ?? [];

  // ---------------------------------------------------------------- orders
  const pipeLineRows =
    (await tq(
      'Order lines',
      `SELECT order_id, coalesce(item_name, '') || ' ' || coalesce(our_item_name, '') AS text, uom, qty::text AS qty, price::text AS price, 'order line' AS kind FROM order_lines WHERE ${PIPE_PRE("coalesce(item_name, '') || ' ' || coalesce(our_item_name, '')")}
       UNION ALL
       SELECT order_id, description AS text, unit AS uom, qty::text, unit_rate::text AS price, 'PO line' AS kind FROM order_po_lines WHERE ${PIPE_PRE('description')}`,
    )) ?? [];
  const aliasRows = (await tq('Refs saved on orders (order_ref_aliases)', `SELECT order_id, alias, alias_key FROM order_ref_aliases WHERE ${K('alias')} ~ $1 OR alias_key ~ $1`, REF_RE)) ?? [];
  const linkedOrderIds = links.map((l) => Number(l.order_id));
  const orders =
    (await tq(
      'Orders',
      `SELECT o.id, o.po_number, o.po_date, o.client, o.state, o.project, o.docket_no, o.cancel_status, o.remarks, o.po_source, o.created_at
         FROM orders o
        WHERE ${K('o.po_number')} ~ $1 OR ${K('o.remarks')} ~ $1 OR o.id = ANY($2::int[]) OR (upper(o.po_number) LIKE 'PO AWAITED%' AND ${PIPE_PRE("coalesce(o.po_number, '') || ' ' || coalesce(o.remarks, '')")})
        ORDER BY o.id`,
      REF_RE,
      [...new Set([...pipeLineRows.map((r) => Number(r.order_id)), ...aliasRows.map((r) => Number(r.order_id)), ...linkedOrderIds])],
    )) ?? [];
  const orderIds = orders.map((o) => Number(o.id));
  const allLines = orderIds.length
    ? ((await tq(
        'Order lines',
        `SELECT order_id, coalesce(item_name, '') || ' ' || coalesce(our_item_name, '') AS text, uom, qty::text AS qty, price::text AS price, 'order line' AS kind FROM order_lines WHERE order_id = ANY($1::int[])
         UNION ALL SELECT order_id, description, unit, qty::text, unit_rate::text, 'PO line' FROM order_po_lines WHERE order_id = ANY($1::int[])`,
        orderIds,
      )) ?? [])
    : [];
  const history = orderIds.length ? ((await tq('Supply history (order_supply_history)', `SELECT order_id, tally_ref, sheet_status, po_copy_pending FROM order_supply_history WHERE order_id = ANY($1::int[])`, orderIds)) ?? []) : [];
  const historyBy = new Map(history.map((h) => [Number(h.order_id), h]));
  const appDispatch = orderIds.length ? ((await tq('App dispatches', `SELECT order_id, count(*)::int AS n, coalesce(sum(pieces), 0)::float AS pcs, coalesce(sum(wt_kg), 0)::float AS kg FROM dispatches WHERE order_id = ANY($1::int[]) GROUP BY order_id`, orderIds)) ?? []) : [];
  const dispBy = new Map(appDispatch.map((d) => [Number(d.order_id), d]));
  const bomPipe = orderIds.length
    ? ((await tq('BOM lines', `SELECT p.id, p.order_id, p.mark_no FROM bom_pieces p JOIN bom_uploads u ON u.id = p.upload_id WHERE p.order_id = ANY($1::int[]) AND (p.section_key = $2 OR ${PIPE_PRE('p.section')} OR ${PIPE_PRE('p.description')}) ORDER BY u.id DESC, p.id`, orderIds, PIPE_SECTION_KEY)) ?? [])
    : [];

  // Billed pipes per order (Tally invoices linked to it) and per ref (invoice order ref).
  const billedByOrder = new Map<number, number>();
  const salesRows: Row[] = [];
  const supplied: QtyFact[] = [];
  const master = (await tq<{ kg: number; grade: string | null }>('Section master', `SELECT kg_per_m::float AS kg, grade FROM section_master WHERE section_key = $1`, PIPE_SECTION_KEY))?.[0];
  const kgPerM = num(master?.kg);
  const perPipeKg = pipeKg(kgPerM, 1);
  for (const s of sales) {
    const refs = refsIn(str(s.order_ref));
    const pipe = isPipe300(str(s.item_name));
    const n = pipe ? pipeNos(num(s.qty), str(s.uom)) : { nos: null, how: 'not a 300 NB pipe line' };
    const uomKg = /^(KG|KGS|MT)$/i.test(str(s.uom).trim());
    const kg = uomKg ? r3((num(s.qty) ?? 0) * (/^MT$/i.test(str(s.uom).trim()) ? 1000 : 1)) : n.nos != null && perPipeKg ? r3(n.nos * perPipeKg) : null;
    const linked = linkBy.get(String(s.id)) ?? [];
    if (pipe && n.nos != null) for (const l of linked) billedByOrder.set(Number(l.order_id), r3((billedByOrder.get(Number(l.order_id)) ?? 0) + n.nos));
    if (pipe && refs.length === 1 && n.nos != null) supplied.push({ ref: refs[0], source: 'Tally sales invoices', nos: n.nos, detail: `${str(s.voucher_no)} ${ymd(s.voucher_date)}` });
    salesRows.push({
      voucher_no: str(s.voucher_no), date: ymd(s.voucher_date), type: str(s.voucher_type), party: str(s.party_name), order_ref: str(s.order_ref) || '–', refs: refs.join(' / ') || '–',
      item: str(s.item_name), qty: num(s.qty), unit: str(s.uom), pipes_nos: n.nos ?? '–', nos_how: n.how, kg: kg ?? '–', kg_basis: uomKg ? 'billed in kg' : kg != null ? 'standard kg (section master)' : '–',
      rate: num(s.rate), value: num(s.taxable_value), linked_to: linked.map((l) => `${str(l.po_number) || `#${l.order_id}`} (${str(l.linked_by_name) || '–'})`).join(', ') || 'not linked',
      note: pipe && refs.length > 1 ? 'one invoice names both refs – Nos not split by ref (To confirm)' : !refs.length && pipe ? 'Laser 300 NB pipe invoice without these refs – listed only' : '',
    });
  }
  // Ordered pipes per ref: PO copy lines of the ref order > Tally sales order > Tally SO outstanding > planning register.
  const ordered: QtyFact[] = [];
  const pending: QtyFact[] = [];
  const orderPo = new Map(orders.map((o) => [Number(o.id), str(o.po_number)]));
  for (const l of allLines.filter((x) => x.kind === 'PO line' && isPipe300(str(x.text)))) {
    const refs = refsIn(orderPo.get(Number(l.order_id)));
    const n = pipeNos(num(l.qty), str(l.uom));
    if (refs.length === 1 && n.nos != null && !isAwaitedPo(orderPo.get(Number(l.order_id)))) ordered.push({ ref: refs[0], source: 'PO copy lines', nos: n.nos, detail: str(l.text).slice(0, 80) });
  }
  for (const l of soLines.filter((x) => isPipe300(str(x.item_name)))) {
    const refs = refsIn(str(l.order_ref));
    const n = pipeNos(num(l.qty), str(l.uom));
    if (refs.length === 1 && n.nos != null) ordered.push({ ref: refs[0], source: 'Tally sales order', nos: n.nos, detail: `${str(l.voucher_no)} ${ymd(l.voucher_date)}` });
  }
  for (const l of soOut.filter((x) => isPipe300(str(x.item_name)))) {
    const refs = refsIn(`${str(l.order_no)} ${str(l.raw)}`);
    if (refs.length !== 1) continue;
    const o = pipeNos(num(l.ordered_qty), str(l.uom));
    const d = pipeNos(num(l.dispatched_qty), str(l.uom));
    const p = pipeNos(num(l.pending_qty), str(l.uom));
    const detail = `${str(l.order_no)} as on ${ymd(l.as_on_date)}`;
    if (o.nos != null) ordered.push({ ref: refs[0], source: 'Tally SO outstanding – ordered', nos: o.nos, detail });
    if (d.nos != null) supplied.push({ ref: refs[0], source: 'Tally SO outstanding – dispatched', nos: d.nos, detail });
    if (p.nos != null) pending.push({ ref: refs[0], source: 'Tally SO outstanding – pending', nos: p.nos, detail });
  }
  const register =
    (await tq(
      'Planning register (register_lines)',
      `SELECT id, po_number, party_item, tally_item, item_description, mark_no, section, section_key, length_mm, req_nos, inspection_offer, di_received, duplicate_of_id, split_count
         FROM register_lines WHERE (${K('po_number')} ~ $1 OR ${K('po_number_raw')} ~ $1) AND (section_key = $2 OR ${PIPE_PRE("coalesce(party_item, '') || ' ' || coalesce(item_description, '') || ' ' || coalesce(section, '')")}) ORDER BY po_number, id`,
      REF_RE,
      PIPE_SECTION_KEY,
    )) ?? [];
  for (const l of register.filter((x) => x.duplicate_of_id == null)) {
    const refs = refsIn(str(l.po_number));
    if (refs.length === 1 && num(l.req_nos) != null && Number(l.split_count ?? 1) <= 1) ordered.push({ ref: refs[0], source: 'Planning register', nos: num(l.req_nos), detail: `${str(l.mark_no)} ${str(l.section)} ${str(l.length_mm)} mm` });
  }
  // A ref with a PO qty and Tally sales loaded but no pipe invoice = 0 supplied (a fact); Tally not loaded = no figure.
  if ((loaded.sales ?? 0) > 0)
    for (const r of PIPE_REFS)
      if (ordered.some((f) => f.ref === r) && !supplied.some((f) => f.ref === r)) supplied.unshift({ ref: r, source: 'Tally sales invoices', nos: 0, detail: 'no 300 NB pipe invoice with this ref' });
  const balance = balanceCheck({ ordered, supplied, pending, confirmed: bal.nos });
  /** Nos to book: Puja's confirmed balance (balance=) / her 38 on a match; the preview of a differing balance shows 38. */
  const need = balance.nos ?? PIPE_BALANCE_NOS;
  const poNo = newPoNo(need);

  // ---------------------------------------------------------------- legacy, documents, mail, dockets
  const lgOrders = (await tq('Past register orders (lg_order)', `SELECT id, po_no, client, state, project, tally_so_no, order_id, link_status FROM lg_order WHERE ${K('po_key')} ~ $1 OR ${K('po_no')} ~ $1 ORDER BY id`, REF_RE)) ?? [];
  const lgDisp = (await tq('Past dispatches (lg_v_dispatch)', `SELECT lg_row_id, dispatch_date, challan_no, consignee, store, pcs::float AS pcs, kg_legacy::float AS kg, eff_po FROM lg_v_dispatch WHERE ${K('eff_po')} ~ $1 ORDER BY dispatch_date`, REF_RE)) ?? [];
  const docs = (await tq('PO copies (order_documents)', `SELECT id, order_id, kind, file_name, source, created_at FROM order_documents WHERE order_id = ANY($1::int[]) OR ${K('file_name')} ~ $2 ORDER BY id`, orderIds, REF_RE)) ?? [];
  const intakes = (await tq('PO intakes (po_intakes)', `SELECT id, status, mail_subject, order_id, created_at FROM po_intakes WHERE ${K('mail_subject')} ~ $1 OR ${K('extracted')} ~ $1 OR ${PIPE_PRE('mail_subject')} ORDER BY id`, REF_RE)) ?? [];
  const threads =
    (await tq('Order mail threads', `SELECT id, order_id, subject, last_date, last_sender, category, removed FROM order_mail_threads WHERE order_id = ANY($1::int[]) OR ${K('subject')} ~ $2 OR ${PIPE_PRE('subject')} ORDER BY last_date DESC NULLS LAST`, orderIds, REF_RE)) ?? [];
  const enquiries =
    (await tq('Enquiries (enquiry_intakes)', `SELECT id, subject, party_name, mail_date, docket_no, status, outcome FROM enquiry_intakes WHERE ${K('subject')} ~ $1 OR (upper(coalesce(subject, '')) LIKE '%PIPE%' AND upper(coalesce(subject, '') || ' ' || coalesce(party_name, '')) ~ '300|ASSAM|AIIB') ORDER BY mail_date DESC NULLS LAST`, REF_RE)) ?? [];
  const docketLines =
    (await tq(
      'Dockets / offer lines',
      `SELECT d.id, d.docket_no_qtn_no AS docket_no, d.party_name, d.state, d.delivery_state, d.utility, d.delivery_location, d.created_at,
              i.id AS item_id, i.item_name_party, i.our_item_name, i.type_of_item, i.size, i.section_mm, i.length_in_mtr, i.uom, i.qty, i.price
         FROM "docket-party-name" d JOIN "iteam-table" i ON upper(btrim(i.docket_no_qtn_no)) = upper(btrim(d.docket_no_qtn_no))
        WHERE upper(coalesce(i.item_name_party, '') || ' ' || coalesce(i.our_item_name, '') || ' ' || coalesce(i.type_of_item, '')) LIKE '%PIPE%'
           OR upper(btrim(d.docket_no_qtn_no)) = ANY($1::text[])
        ORDER BY d.id, i.id`,
      [DUPLICATE_DOCKET, ...(namedDocket ? [namedDocket] : [])],
    )) ?? [];
  // Item names + size only: the item type ("GI Pipe" on every pipe line, even aluminium) never decides.
  const lineText = (l: Row) => [l.item_name_party, l.our_item_name, l.size, l.section_mm, l.length_in_mtr ? `${str(l.length_in_mtr)} m` : ''].map(str).join(' ');
  const docketMap = new Map<number, { d: Row; lines: Row[] }>();
  for (const l of docketLines) {
    const e = docketMap.get(Number(l.id)) ?? { d: l, lines: [] };
    e.lines.push(l);
    docketMap.set(Number(l.id), e);
  }
  const dockets: (DocketCand & { row: Row; pipeLine: Row | null; lines: Row[] })[] = [];
  for (const { d, lines } of docketMap.values()) {
    const pipeLines = lines.filter((l) => !isEarthPipe(lineText(l)) && /PIPE/i.test(lineText(l)));
    const size = pipeLines.find((l) => isPipe300(lineText(l)));
    const plain = pipeLines.find((l) => isGiPipe(lineText(l)));
    const named = namedDocket && str(d.docket_no).trim().toUpperCase() === namedDocket;
    const dup = str(d.docket_no).trim().toUpperCase() === DUPLICATE_DOCKET;
    if (!named && !dup && (!(size || plain) || !LASER.test(str(d.party_name)))) continue;
    const place = [d.state, d.delivery_state, d.utility, d.delivery_location].map(str).join(' ');
    dockets.push({
      id: Number(d.id),
      docketNo: str(d.docket_no).trim().toUpperCase(),
      party: str(d.party_name) || null,
      strength: size ? 'SIZE' : plain ? 'PLAIN' : 'NONE',
      laserAssam: LASER.test(str(d.party_name)) && ASSAMISH.test(place),
      row: d,
      pipeLine: size ?? plain ?? pipeLines[0] ?? null,
      lines,
    });
  }
  const docketIds = dockets.map((d) => d.id);
  const offers = docketIds.length ? ((await tq('Offers sent (offer_sends)', `SELECT id, docket_id, docket_no, status, mode, offer_value::float AS value, sent_at, created_at FROM offer_sends WHERE docket_id = ANY($1::int[]) ORDER BY id`, docketIds)) ?? []) : [];

  // ---------------------------------------------------------------- store stock
  const store =
    (await tq<Row>(
      'Store stock (rm_store_stock)',
      `SELECT id, section, section_key, length_mm, qty, kind, location, note, active, reserved_indent_no, not_to_cut FROM rm_store_stock WHERE section_key = $1 OR ${PIPE_PRE('section')} ORDER BY id`,
      PIPE_SECTION_KEY,
    )) ?? [];
  const storeIds = store.map((s) => Number(s.id));
  const holds = storeIds.length
    ? ((await tq('Requests on the stock rows', `SELECT id, type, status, ref_id, order_id, summary FROM approval_requests WHERE ref_table = 'rm_store_stock' AND ref_id = ANY($1::int[]) AND status IN ('PENDING', 'APPLYING') ORDER BY id`, storeIds)) ?? [])
    : [];
  const allocs = storeIds.length
    ? ((await tq('Stock allocations on the rows', `SELECT a.id, a.order_id, a.source_id, a.bars, a.status, a.approval_request_id, o.po_number FROM stock_allocations a LEFT JOIN orders o ON o.id = a.order_id WHERE a.source_kind IN ('FREE_BAR', 'OFFCUT') AND a.source_id = ANY($1::int[]) AND a.status IN ('PENDING', 'APPROVED') ORDER BY a.id`, storeIds)) ?? [])
    : [];
  const heldText = (id: number) =>
    [
      ...holds.filter((h) => Number(h.ref_id) === id).map((h) => `${str(h.type)} request #${h.id} ${str(h.status)}`),
      ...allocs.filter((a) => Number(a.source_id) === id && a.status === 'PENDING').map((a) => `stock allocation #${a.id} to ${str(a.po_number) || `#${a.order_id}`} pending`),
    ].join('; ') || null;
  const cutPieces = (await tq('Cut / finished pieces (cut_piece_stock)', `SELECT id, section_key, section_label, length_mm, pcs, mark_no, location, note, active FROM cut_piece_stock WHERE section_key = $1 OR ${PIPE_PRE('section_label')} ORDER BY id`, PIPE_SECTION_KEY)) ?? [];
  const storeItems = (await tq('Store items', `SELECT id, item_key, name, category, uom, location FROM store_items WHERE ${PIPE_PRE('name')} ORDER BY id`)) ?? [];

  // ---------------------------------------------------------------- orders classified + target
  const linesBy = new Map<number, Row[]>();
  for (const l of allLines) linesBy.set(Number(l.order_id), [...(linesBy.get(Number(l.order_id)) ?? []), l]);
  const linkedRefsBy = new Map<number, string[]>();
  for (const s of sales) for (const l of linkBy.get(String(s.id)) ?? []) linkedRefsBy.set(Number(l.order_id), [...(linkedRefsBy.get(Number(l.order_id)) ?? []), ...refsIn(str(s.order_ref))]);
  const orderRows: Row[] = [];
  const cands: OrderCand[] = [];
  const toConfirm: Row[] = [];
  for (const o of orders) {
    const id = Number(o.id);
    const lines = linesBy.get(id) ?? [];
    const facts: OrderFacts = {
      orderId: id, po: str(o.po_number), client: str(o.client) || null, state: str(o.state) || null, project: str(o.project) || null, remarks: str(o.remarks) || null, cancelStatus: str(o.cancel_status) || null,
      lines: lines.map((l) => str(l.text)), aliasRefs: aliasRows.filter((a) => Number(a.order_id) === id).flatMap((a) => refsIn(str(a.alias))), linkedRefs: linkedRefsBy.get(id) ?? [],
    };
    const c = classifyOrder(facts);
    // "pipe" + "300" in a line but not a 300 NB pipe (e.g. 3000 mm earth pipe), refs named nowhere = not listed.
    if (c.role === 'INFO' && !facts.aliasRefs.length && !facts.linkedRefs.length && !refsIn(facts.po).length && !refsIn(facts.remarks).length) continue;
    const pipeLines = lines.filter((l) => isPipe300(str(l.text)));
    const poPipe = pipeLines.filter((l) => l.kind === 'PO line');
    const orderedNos = (() => {
      const use = poPipe.length ? poPipe : pipeLines;
      const ns = use.map((l) => pipeNos(num(l.qty), str(l.uom)).nos);
      return use.length && ns.every((n) => n != null) ? r3(ns.reduce((a: number, n) => a + (n as number), 0)) : null;
    })();
    const billed = billedByOrder.get(id) ?? 0;
    const open = openNos(orderedNos, billed);
    if (c.role !== 'INFO') cands.push({ orderId: id, po: facts.po, role: c.role, live: c.live, awaited: c.awaited, openNos: open });
    if (!c.exact && !c.awaited && (facts.aliasRefs.length || facts.linkedRefs.length))
      toConfirm.push({ item: `Order ${facts.po}`, question: `${c.how.join('; ')} – the ref belongs to its own PO (Tally ref decides); unlink on Accounts › Sales map if wrong`, written: 'nothing' });
    const h = historyBy.get(id);
    const d = dispBy.get(id);
    orderRows.push({
      po_no: facts.po, party: facts.client ?? '–', state: facts.state ?? '–', project: facts.project ?? '–', docket: str(o.docket_no) || '–', po_date: ymd(o.po_date),
      status: facts.cancelStatus ? (facts.cancelStatus === 'SUPPLY_HISTORY' ? 'Supply history (from Tally) – closed' : facts.cancelStatus) : 'live',
      found_by: c.how.join('; ') || '–', role: c.role === 'CANDIDATE' ? `could take the ${need} nos` : c.role === 'NEAR' ? 'near match (Laser · Assam, 300 NB pipe)' : 'named only',
      pipe_lines: pipeLines.map((l) => `${str(l.kind)}: ${str(l.text).trim().slice(0, 70)} – ${str(l.qty)} ${str(l.uom)}`).join(' | ') || '–',
      ordered_nos: orderedNos ?? '–', billed_nos_tally: billed, open_nos: open ?? '–',
      app_dispatch: d ? `${d.n} dispatch(es), ${d.pcs} pcs, ${d.kg} kg` : '–', supply_history: h ? `ref ${str(h.tally_ref)}, sheet ${str(h.sheet_status) || '–'}${h.po_copy_pending ? ', PO copy pending' : ''}` : '–',
    });
  }
  const refOrders = orders.filter((o) => refsIn(str(o.po_number)).length && !isAwaitedPo(str(o.po_number)));
  const pickedDocket = pickDocket(dockets, namedDocket);
  const dk = pickedDocket.docket ? dockets.find((d) => d.id === pickedDocket.docket!.id)! : null;
  const party = dk ? normaliseClientName(dk.party) : null;
  // Delivery state (Puja 10-12-2026): the docket's delivery state / site / lines > state= in the box > the ref orders;
  // never the docket's billing (party) state, never guessed.
  const stateFind = deliveryStateOf({
    docketNo: dk?.docketNo ?? null,
    deliveryState: dk ? str(dk.row.delivery_state) : null,
    deliveryLocation: dk ? str(dk.row.delivery_location) : null,
    billingState: dk ? str(dk.row.state) : null,
    lines: dk ? dk.lines.map(lineText) : [],
    typed: typedState.state,
    refStates: refOrders.map((o) => ({ po: str(o.po_number), state: str(o.state) || null })),
  });
  const state = stateFind.state;
  const stateSource = stateFind.source;
  const refProject = [...new Set(refOrders.map((o) => str(o.project)).filter(Boolean))];
  const project = refProject.length === 1 ? refProject[0] : dk ? [str(dk.row.utility), str(dk.row.delivery_location)].filter(Boolean).join(' · ') || null : null;
  const firstTarget = decideTarget({ orders: cands, dockets, namedDocket, balance, party, state, stateWhy: stateFind.why, need });
  const targetIndent = firstTarget.kind === 'EXISTING' ? `IND-${firstTarget.orderId}-STOCK` : null;
  const stockRows: PipeStockRow[] = store
    .filter((s) => str(s.section_key) === PIPE_SECTION_KEY || isPipe300(str(s.section)))
    .map((s) => ({ id: Number(s.id), section: str(s.section), sectionKey: str(s.section_key), lengthMm: Number(s.length_mm), qty: Number(s.qty), location: str(s.location) || null, kind: str(s.kind) || 'FULL', active: s.active !== false, reservedIndentNo: str(s.reserved_indent_no) || null, notToCut: str(s.not_to_cut) || null, heldBy: heldText(Number(s.id)) }));
  const pick = pickPipeStock(stockRows, { need, targetIndent });
  // Never book more than the free pipes: Puja's confirmed balance above them = To confirm, nothing written.
  const target = capToFreeStock(firstTarget, balance, pick);
  const offerLine = dk?.pipeLine ?? null;
  const rate = parseRate(offerLine ? str(offerLine.price) : null);
  const itemName = offerLine ? str(offerLine.item_name_party).trim() || str(offerLine.our_item_name).trim() || 'GI Pipe' : 'GI Pipe';
  const lastOffer = dk ? offers.filter((x) => Number(x.docket_id) === dk.id).pop() : undefined;
  const poDate = lastOffer?.sent_at ? ymd(lastOffer.sent_at) : '2026-12-09';
  const pendingAlready = target.kind === 'EXISTING' ? ((await tq('Pending allocation of the order', `SELECT id, approval_request_id FROM stock_allocations WHERE order_id = $1 AND status = 'PENDING' LIMIT 1`, target.orderId)) ?? []) : [];
  const pipeBom = target.kind === 'EXISTING' ? bomPipe.find((b) => Number(b.order_id) === target.orderId) : undefined;
  const markNo = pipeBom ? str(pipeBom.mark_no).trim() || PIPE_MARK : PIPE_MARK;
  const allocKg = pipeKg(kgPerM, need);

  // ---------------------------------------------------------------- report sheets
  if (target.kind === 'CONFIRM') for (const r of target.reasons) toConfirm.push({ item: 'Booking target', question: r, written: 'nothing – no order booked, no request' });
  if (balance.verdict === 'NOT_COMPUTABLE') toConfirm.push({ item: `Balance ${need} nos`, question: `${balance.basis}; check against the PO copy / Tally (sheet "Supplied & balance")`, written: target.kind === 'NEW' ? `booked with ${need} nos (Puja's figure)` : 'nothing' });
  if (state && stateFind.notes.length) toConfirm.push({ item: 'State', question: `${state} from ${stateSource}; ${stateFind.notes.join('; ')}`, written: target.kind === 'NEW' ? `booked with ${state}` : 'nothing' });
  for (const r of balance.noPipeRefs) toConfirm.push({ item: `PO ${r}`, question: 'no 300 NB pipe figure in any source (PO copy, Tally sales / SO, register) – left out of the sums', written: 'nothing' });
  if (pick.verdict === 'SHORT' || pick.verdict === 'NONE')
    toConfirm.push({ item: 'Store stock', question: `${pick.free} free 300 NB pipe(s) of ${PIPE_LENGTH_MM} mm against ${need} needed (${pick.reserved} reserved elsewhere) – see sheet "Store stock"`, written: 'no stock-allocation request' });
  if (pendingAlready.length) toConfirm.push({ item: 'Stock allocation', question: `a stock allocation of the order is already waiting for Puja (request #${str(pendingAlready[0].approval_request_id) || '–'}) – decide it first`, written: 'no new request' });
  if (target.kind === 'NEW' && rate == null) toConfirm.push({ item: 'Rate', question: `no rate on the offer line of ${dk?.docketNo} – the order line is booked with the rate blank ("as per offer", Puja 09-12-2026); fill it on the order's PO tab`, written: 'rate blank' });
  const dup = dockets.find((d) => d.docketNo === DUPLICATE_DOCKET);
  toConfirm.push({ item: `Docket ${DUPLICATE_DOCKET}`, question: dup ? `duplicate draft made on 08-12-2026 by mistake (Puja: "the docket already exists") – merge it into the offer docket with "Same enquiry" / close it` : 'not found (already merged / closed)', written: 'nothing' });
  if (salesRows.some((s) => s.note && String(s.note).startsWith('one invoice'))) toConfirm.push({ item: 'Tally invoices', question: 'an invoice names both refs – its pipes are not split between BA26Y-00001 and BD26Y-00001', written: 'nothing' });
  for (const s of salesRows.filter((x) => x.refs !== '–' && x.pipes_nos === '–' && isPipe300(str(x.item))))
    toConfirm.push({ item: `Tally ${str(s.voucher_no)}`, question: `300 NB pipe billed in ${str(s.unit)} (${str(s.nos_how)}) – not counted in Nos`, written: 'nothing' });
  toConfirm.push({ item: 'Inspection call CCPL/0002/2026-27', question: 'inspection offered / ready 09-12-2026 is not marked by this job – record it on the order (Client inspection) once booked', written: 'nothing' });

  const balanceSheet: Row[] = [
    ...ordered.map((f) => ({ step: 'PO qty (pipes ordered)', ref: f.ref, source: f.source, nos: f.nos, detail: f.detail ?? '' })),
    ...supplied.map((f) => ({ step: 'Supplied (pipes billed / dispatched)', ref: f.ref, source: f.source, nos: f.nos, detail: f.detail ?? '' })),
    ...pending.map((f) => ({ step: 'Pending (Tally)', ref: f.ref, source: f.source, nos: f.nos, detail: f.detail ?? '' })),
    ...balance.methods.map((m) => ({ step: `Balance – ${m.method}`, ref: PIPE_REFS.join(' + '), source: m.working, nos: m.balance ?? 'not workable', detail: '' })),
    { step: 'Puja\'s balance', ref: PIPE_REFS.join(' + '), source: BRIEF_SOURCE, nos: PIPE_BALANCE_NOS, detail: '' },
    ...(balance.verdict === 'CONFIRMED'
      ? [
          { step: 'Puja confirmed (balance= in the job box)', ref: PIPE_REFS.join(' + '), source: 'Puja 10-12-2026 – booked as she confirmed', nos: need, detail: '' },
          ...balance.methods
            .filter((m) => m.balance != null)
            .map((m) => ({ step: `Difference – ${m.method} − Puja`, ref: PIPE_REFS.join(' + '), source: `${m.balance} − ${need}`, nos: r3(Number(m.balance) - need), detail: m.balance === need ? 'same' : 'Tally figure differs – kept for the record, Puja\'s figure booked' })),
        ]
      : []),
    { step: 'Verdict', ref: '–', source: balance.basis, nos: balance.nos ?? 'to confirm', detail: balance.verdict },
  ];
  const stockSheet: Row[] = [
    ...store.map((s) => {
      const st = pick.rows.find((r) => r.id === Number(s.id));
      const take = pick.take.find((t) => t.id === Number(s.id));
      return {
        where: `Store row #${s.id}`, item: str(s.section), section_key: str(s.section_key), length_mm: num(s.length_mm), nos: num(s.qty), kg_std: pipeKg(kgPerM, Number(s.qty), Number(s.length_mm)) ?? '–', location: str(s.location) || '–', kind: str(s.kind),
        status: st ? st.status : 'not a 300 NB pipe row', why: st?.why ?? '–', reserved_to: str(s.reserved_indent_no) || '–', allocate_now: take ? `${take.nos} nos` : '–', note: str(s.note).slice(0, 120),
      };
    }),
    ...cutPieces.map((c) => ({ where: `Cut / finished piece #${c.id}`, item: str(c.section_label) || str(c.section_key), section_key: str(c.section_key), length_mm: num(c.length_mm), nos: num(c.pcs), kg_std: '–', location: str(c.location) || '–', kind: 'CUT_PIECE', status: c.active ? 'listed' : 'inactive', why: 'not used by this job (store rows only)', reserved_to: str(c.mark_no) || '–', allocate_now: '–', note: str(c.note).slice(0, 120) })),
    ...storeItems.map((i) => ({ where: `Store item #${i.id}`, item: str(i.name), section_key: '–', length_mm: '–', nos: '–', kg_std: '–', location: str(i.location) || '–', kind: str(i.category), status: 'listed', why: 'consumables register – not used', reserved_to: '–', allocate_now: '–', note: '' })),
    ...allocs.map((a) => ({ where: `Allocation #${a.id}`, item: `store row #${a.source_id}`, section_key: PIPE_SECTION_KEY, length_mm: '–', nos: num(a.bars), kg_std: '–', location: '–', kind: 'stock allocation', status: str(a.status), why: `to ${str(a.po_number) || `#${a.order_id}`}`, reserved_to: '–', allocate_now: '–', note: `request #${str(a.approval_request_id) || '–'}` })),
  ];
  const docsSheet: Row[] = [
    ...docs.map((d) => ({ kind: `Order document (${str(d.kind)})`, ref: orderPo.get(Number(d.order_id)) ?? '–', text: str(d.file_name), date: ymd(d.created_at), note: str(d.source) })),
    ...intakes.map((d) => ({ kind: 'PO intake (Add order)', ref: orderPo.get(Number(d.order_id)) ?? '–', text: str(d.mail_subject), date: ymd(d.created_at), note: str(d.status) })),
    ...threads.map((t) => ({ kind: 'Order mail thread', ref: orderPo.get(Number(t.order_id)) ?? '–', text: str(t.subject), date: ymd(t.last_date), note: `${str(t.category) || '–'}; last ${str(t.last_sender) || '–'}${t.removed ? '; removed' : ''}` })),
    ...enquiries.map((e) => ({ kind: 'Enquiry', ref: str(e.docket_no) || '–', text: `${str(e.party_name)} – ${str(e.subject)}`, date: ymd(e.mail_date), note: `${str(e.status)} ${str(e.outcome)}`.trim() })),
    ...dockets.map((d) => ({
      kind: `Docket (${d.strength === 'SIZE' ? '300 NB GI pipe line' : d.strength === 'PLAIN' ? '"GI Pipe" line' : 'no GI pipe line'})`, ref: d.docketNo,
      text: `${str(d.party)} · ${[d.row.utility, d.row.delivery_location, d.row.delivery_state || d.row.state].map(str).filter(Boolean).join(' · ')} – ${d.pipeLine ? `${lineText(d.pipeLine).replace(/\s+/g, ' ').trim()} ${str(d.pipeLine.qty)} ${str(d.pipeLine.uom)} @ ${str(d.pipeLine.price) || '–'}` : '–'}`,
      date: ymd(d.row.created_at), note: d.docketNo === DUPLICATE_DOCKET ? 'duplicate draft of 08-12-2026 – not used' : d.laserAssam ? (pickedDocket.docket?.id === d.id ? `offer docket – ${pickedDocket.why}` : 'Laser · Assam') : 'not Laser · Assam',
    })),
    ...offers.map((x) => ({ kind: 'Offer sent', ref: str(x.docket_no), text: `${str(x.status)} (${str(x.mode)}) value ${num(x.value) ?? '–'}`, date: ymd(x.sent_at ?? x.created_at), note: '' })),
    ...lgOrders.map((l) => ({ kind: 'Past register order (lg_order)', ref: str(l.po_no), text: `${str(l.client)} · ${str(l.state)} · ${str(l.project)}`, date: '–', note: `Tally SO ${str(l.tally_so_no) || '–'}; ${str(l.link_status)}` })),
    ...register.map((l) => ({ kind: 'Planning register line', ref: str(l.po_number), text: `${str(l.mark_no)} ${str(l.party_item) || str(l.item_description)} ${str(l.section)} ${str(l.length_mm)} mm × ${str(l.req_nos)} nos`, date: '–', note: `${l.duplicate_of_id ? 'repeated line – ignored' : ''} ${str(l.inspection_offer) ? `inspection ${str(l.inspection_offer)}` : ''}`.trim() })),
    ...lgDisp.map((l) => ({ kind: 'Past dispatch (lg_v_dispatch)', ref: str(l.eff_po), text: `challan ${str(l.challan_no)} ${str(l.consignee)} ${str(l.store)}`, date: ymd(l.dispatch_date), note: `${num(l.pcs) ?? '–'} pcs, ${num(l.kg) ?? '–'} kg` })),
  ];
  const tallyOther: Row[] = [
    ...dns.map((d) => ({ kind: 'Delivery note', voucher_no: str(d.voucher_no), date: ymd(d.voucher_date), party: str(d.party_name), order_ref: str(d.order_ref) || '–', item: str(d.item_name), qty: num(d.qty), unit: str(d.uom), kg: num(d.weight_kg) ?? '–', amount: '–', note: str(d.vehicle_no) })),
    ...soLines.map((d) => ({ kind: 'Sales order', voucher_no: str(d.voucher_no), date: ymd(d.voucher_date), party: str(d.party_name), order_ref: str(d.order_ref) || '–', item: str(d.item_name), qty: num(d.qty), unit: str(d.uom), kg: num(d.weight_kg) ?? '–', amount: num(d.amount), note: `rate ${num(d.rate) ?? '–'}, due ${ymd(d.due_date)}` })),
    ...soOut.map((d) => ({ kind: `SO outstanding (as on ${ymd(d.as_on_date)})`, voucher_no: str(d.order_no), date: ymd(d.order_date), party: str(d.party_name), order_ref: refsIn(`${str(d.order_no)} ${str(d.raw)}`).join(' / ') || '–', item: str(d.item_name), qty: num(d.ordered_qty), unit: str(d.uom), kg: '–', amount: '–', note: `dispatched ${num(d.dispatched_qty) ?? '–'}, pending ${num(d.pending_qty) ?? '–'}` })),
    ...receipts.map((d) => ({ kind: 'Receipt', voucher_no: str(d.voucher_no), date: ymd(d.voucher_date), party: str(d.party_name), order_ref: str(d.order_ref) || '–', item: `bill ${str(d.bill_ref) || '–'}`, qty: '–', unit: '–', kg: '–', amount: num(d.amount), note: `TDS ${num(d.tds_amount) ?? 0}, ${str(d.mode)}` })),
  ];
  const loadedTxt = (n: number | null) => (n == null ? 'not read' : n === 0 ? 'not loaded' : `${n} rows`);
  const preview: Row[] =
    target.kind === 'NEW'
      ? [
          { step: 'Order', what: `${poNo} – PO awaited (fresh PO asked in inspection call CCPL/0002/2026-27)`, source: 'job (same convention as PO AWAITED – ADV-33SETS)' },
          { step: 'Docket / offer', what: `${dk?.docketNo}${lastOffer ? ` – offer ${str(lastOffer.status)} ${ymd(lastOffer.sent_at ?? lastOffer.created_at)}` : ' – no offer row in the app (sent outside the app)'}`, source: pickedDocket.why },
          { step: 'Party', what: party ?? '–', source: `docket ${dk?.docketNo}` },
          { step: 'State · project', what: `${state ?? '–'} · ${project ?? '–'}`, source: stateSource },
          { step: 'PO date', what: poDate, source: lastOffer?.sent_at ? 'offer sent date' : 'date Puja asked to book (09-12-2026)' },
          { step: 'Line', what: `${itemName} – ${need} NOS @ ${rate ?? 'blank (as per offer)'}`, source: `offer line of ${dk?.docketNo}; qty: ${balance.basis}` },
          { step: 'Remarks', what: `Balance ${need} nos GI pipe 300 NB × ${PIPE_LENGTH_MM} mm of ${PIPE_REFS.join(' / ')} (AIIB Assam)`, source: BRIEF_SOURCE },
        ]
      : target.kind === 'EXISTING'
        ? [{ step: 'Order', what: `use ${target.po} (#${target.orderId}) – nothing booked`, source: target.why }]
        : [{ step: 'Order', what: 'nothing – see "To confirm"', source: target.reasons.join(' | ') }];
  if (pick.verdict === 'CLEAR')
    preview.push({
      step: 'Stock allocation (request, Puja decides)',
      what: `${pick.take.map((t) => `store row #${t.id}: ${t.nos} nos`).join(', ')} – ${need} × ${PIPE_LENGTH_MM} mm pipe 300 NB = ${allocKg ?? '–'} kg std, mark ${markNo}${pipeBom ? ` (BOM line #${pipeBom.id})` : ''}`,
      source: 'one STOCK_ALLOCATION request – never auto-approved; Approve reserves the pipes to IND-<order>-STOCK',
    });
  else if (pick.verdict === 'ALREADY') preview.push({ step: 'Stock allocation', what: `${pick.alreadyTarget} nos already reserved to ${targetIndent}`, source: 'nothing to request' });
  else preview.push({ step: 'Stock allocation', what: 'none – see "To confirm"', source: `${pick.free} free of ${need}` });

  const summary: Row[] = [
    { item: ctx.apply ? 'APPLY (book=true)' : 'DRY RUN – search report only, nothing written', value: `${PIPE_REFS.join(' / ')} – GI pipe 300 NB × ${PIPE_LENGTH_MM} mm, balance ${need} nos` },
    { item: 'Brief', value: BRIEF_SOURCE },
    { item: 'Box', value: `book=${book}; docket=${namedDocket ?? '–'}; balance=${bal.nos ?? '–'}; state=${typedState.state ?? '–'}` },
    { item: 'Orders found', value: `${orderRows.length} (${cands.filter((c) => c.role === 'CANDIDATE').length} could take the balance, ${cands.filter((c) => c.role === 'NEAR').length} near match)` },
    { item: 'Tally', value: `sales ${loadedTxt(loaded.sales)} – ${salesRows.filter((s) => s.refs !== '–').length} invoice line(s) with the refs; delivery notes ${loadedTxt(loaded.dn)} (${dns.length}); receipts ${loadedTxt(loaded.receipts)} (${receipts.length}); sales orders ${loadedTxt(loaded.so)} (${soLines.length}); SO outstanding ${loadedTxt(loaded.soOut)} (${soOut.length})` },
    { item: 'Documents and mail', value: `${docs.length} order document(s), ${intakes.length} PO intake(s), ${threads.length} mail thread(s), ${enquiries.length} enquiry(ies), ${dockets.length} docket(s) with a GI pipe line, ${offers.length} offer(s) sent` },
    { item: 'Supplied & balance', value: balance.verdict === 'CONFIRMED' ? balance.basis : `${balance.verdict}: ${balance.basis}` },
    { item: 'State', value: state ? `${state} (${stateSource})${stateFind.notes.length ? ` – ${stateFind.notes.join('; ')}` : ''}` : stateFind.why ?? 'not found' },
    { item: 'Store stock', value: `${stockRows.length} row(s) 300 NB pipe; free ${pick.free} nos of ${PIPE_LENGTH_MM} mm, reserved elsewhere ${pick.reserved}, already to the target ${pick.alreadyTarget} – ${pick.verdict}` },
    { item: 'Target', value: target.kind === 'CONFIRM' ? `TO CONFIRM – ${target.reasons.join(' | ')}` : target.why },
    { item: 'Not read', value: notRead.length ? notRead.map((n) => n.source).join(', ') : 'none' },
  ];
  const report: JobReport = {
    Summary: summary,
    Orders: orderRows,
    'Tally sales': salesRows,
    'Tally DN SO receipts': tallyOther,
    'Documents and mail': docsSheet,
    'Supplied & balance': balanceSheet,
    'Store stock': stockSheet,
    'Book preview': preview,
    'To confirm': toConfirm,
    ...(notRead.length ? { 'Not read': notRead } : {}),
  };
  if (!ctx.apply || !user) return report;

  // ---------------------------------------------------------------- apply (book=true)
  const applied: Row[] = [];
  if (target.kind === 'CONFIRM') {
    applied.push({ step: 'Order', result: 'nothing written – one clear target not found (sheet "To confirm")' });
    return { ...report, Applied: applied };
  }
  const by = user.name;
  const au = { id: user.id, name: by, username: 'maintenance', role: 'Admin' } as AuthUser;
  let orderId: number;
  let po: string;
  if (target.kind === 'NEW') {
    const { createOrderInTx } = await import('@/modules/orders/server/mutations');
    const made = await prisma.$transaction(
      async (tx) => {
        const o = await createOrderInTx(
          tx,
          {
            docketId: target.docketId,
            poNumber: poNo,
            poDate,
            client: party ?? undefined,
            remarks: `PO awaited – advance booking (Puja 08/09-12-2026${balance.verdict === 'CONFIRMED' ? `; balance confirmed by Puja 10-12-2026` : ''}). Balance ${need} nos GI pipe 300 NB × ${PIPE_LENGTH_MM} mm of ${PIPE_REFS.join(' / ')} (AIIB Assam), against offer ${target.docketNo}; inspection call CCPL/0002/2026-27 asks the fresh PO. ${balance.basis}. Rate ${rate ?? 'blank – as per offer'}.`,
            poSource: `ADVANCE (offer ${target.docketNo})`,
            tallyLines: [{ item: itemName, uom: 'NOS', qty: need, rate }],
          },
          au,
        );
        await tx.order.update({ where: { id: o.id }, data: { state, project } });
        await tx.editLog.create({ data: { tableName: 'orders', recordId: o.id, fieldName: 'state / project', oldValue: null, newValue: `${state} (${stateSource}) / ${project ?? '–'} – ${ASSAM_PIPE_JOB}`, userId: user.id, userName: by } });
        return o.id;
      },
      { timeout: 60_000 },
    );
    orderId = made;
    po = poNo;
    applied.push({ step: 'Order', result: `${poNo} booked (#${orderId}) on ${target.docketNo}: ${itemName} ${need} NOS @ ${rate ?? 'blank'}, ${state} · ${project ?? '–'}` });
  } else {
    orderId = target.orderId;
    po = target.po;
    applied.push({ step: 'Order', result: `existing order ${po} (#${orderId}) used – nothing booked` });
  }

  if (pick.verdict !== 'CLEAR') {
    applied.push({ step: 'Stock allocation', result: pick.verdict === 'ALREADY' ? `${pick.alreadyTarget} nos already reserved to IND-${orderId}-STOCK – no request` : `no request – ${pick.free} free of ${need} (To confirm)` });
    return { ...report, Applied: applied };
  }
  const waiting = await prisma.stockAllocation.findFirst({ where: { orderId, status: 'PENDING' } });
  if (waiting) {
    applied.push({ step: 'Stock allocation', result: `no request – allocation #${waiting.id} of ${po} already waiting for Puja (request #${waiting.approvalRequestId ?? '–'})` });
    return { ...report, Applied: applied };
  }
  const grade = master?.grade ?? null;
  const allocIds = await prisma.$transaction(async (tx) => {
    const ids: number[] = [];
    for (const t of pick.take) {
      const a = await tx.stockAllocation.create({
        data: {
          orderId, sourceKind: t.kind === 'OFFCUT' ? 'OFFCUT' : 'FREE_BAR', sourceId: t.id, sectionKey: PIPE_SECTION_KEY, sourceLengthMm: PIPE_LENGTH_MM, bars: t.nos, bomPieceId: pipeBom ? Number(pipeBom.id) : null,
          markNo, cutLengthMm: PIPE_LENGTH_MM, pcs: t.nos, kg: pipeKg(kgPerM, t.nos), grade, physicalVerificationPending: true, createdByName: by,
        },
      });
      await tx.editLog.create({ data: { tableName: 'stock_allocations', recordId: a.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ orderId, po, source: `store row #${t.id}`, nos: t.nos, mark: markNo, job: ASSAM_PIPE_JOB }), userId: user.id, userName: by } });
      ids.push(a.id);
    }
    return ids;
  });
  const { createApprovalRequest } = await import('@/modules/approvalRequests/server');
  try {
    const req = await createApprovalRequest(
      {
        type: 'STOCK_ALLOCATION',
        orderId,
        reason: `Puja decides – ${need} GI pipes 300 NB × ${PIPE_LENGTH_MM} mm in store (${pick.take.map((t) => `row #${t.id} ${t.nos} nos`).join(', ')}, ${allocKg ?? '–'} kg std) to ${po}: balance of ${PIPE_REFS.join(' / ')} (AIIB Assam). On approval the pipes are reserved to IND-${orderId}-STOCK. Never auto-approved.`.slice(0, 1000),
        payload: { allocationIds: allocIds, pcs: need, kg: allocKg, job: ASSAM_PIPE_JOB, decide: 'Puja', source: BRIEF_SOURCE },
      },
      au,
    );
    await prisma.stockAllocation.updateMany({ where: { id: { in: allocIds } }, data: { approvalRequestId: req.id } });
    await prisma.approvalRequest.updateMany({ where: { id: req.id, status: 'PENDING' }, data: { result: `Puja decides – raised by ${ASSAM_PIPE_JOB}, never auto-approved` } });
    await prisma.execPlanLog.create({ data: { orderId, kind: 'ALLOCATION', status: 'REQUESTED', recipient: 'Puja', refId: req.id, message: `GI pipe 300 NB × ${PIPE_LENGTH_MM} mm: ${need} nos / ${allocKg ?? '–'} kg from store – Puja decides; physical verification pending`, createdByName: by } });
    applied.push({ step: 'Stock allocation', result: `STOCK_ALLOCATION request #${req.id} pending – Puja decides (${allocIds.length} line(s), ${need} nos)` });
  } catch (e) {
    await prisma.stockAllocation.updateMany({ where: { id: { in: allocIds } }, data: { status: 'WITHDRAWN' } });
    applied.push({ step: 'Stock allocation', result: `NOT raised: ${(e as Error).message} – allocation lines withdrawn, pipes stay free` });
  }
  return { ...report, Applied: applied };
}
