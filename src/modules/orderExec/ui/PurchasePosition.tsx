import Link from 'next/link';
import { Card, Chip, Tbl, Lnk } from '@/components/hub/ui';
import { SectionIcon } from '@/components/hub/Icon';
import type { PosIndentRow, PosIndentSection, PosTotals } from '@/lib/purchase/position';
import { indentRegisterHref } from '@/lib/rm/indentRegisterFilter';

const mt = (kg: number) => (kg ? (kg / 1000).toFixed(2) : '–');
const MT = (kg: number) => `${(kg / 1000).toFixed(2)} MT`;

/** Label of the BOM rows of orders with no issued indent (no client named – Puja 11-12-2026, rule 240). */
export const NOT_INDENTED_LABEL = 'Not indented (BOM, no issued indent)';

/** The indent no. – an issued one opens the RM indent register filtered to it; legacy = record only, not on the register. */
function IndentCell({ r }: { r: PosIndentRow }) {
  if (!r.indentNo) return <span className="muted">{NOT_INDENTED_LABEL}</span>;
  if (r.indentStatus === 'LEGACY') return <span>{r.indentNo} <Chip s="grey">Legacy</Chip></span>;
  return <Lnk href={indentRegisterHref(r.indentNo)}>{r.indentNo}</Lnk>;
}

/**
 * Purchase position (Puja 06-12-2026): section roll-up + indent × section rows – required (Issued indents only since Puja
 * 11-12-2026: a Draft is not counted, its order's BOM shows under Not indented "Draft indent – not issued"), ordered
 * (with supplier PO refs, mail POs included), received, to order, not indented (BOM of orders without an issued indent)
 * and legacy (record only). Tracked by the indent no. only (Puja 11-12-2026, rule 240: no client PO no. / party / order
 * on a Purchase screen). Totals row = the Purchase home tiles.
 */
export function PurchasePositionCard({ p, focus }: { p: { rows: PosIndentRow[]; sections: PosIndentSection[]; totals: PosTotals } | null; focus?: string }) {
  if (!p) return <Card id="pend-ind" title="Raw material on indents · –"><p className="small muted">Purchase position not loaded.</p></Card>;
  const t = p.totals;
  const rows = focus === 'toorder' ? p.rows.filter((r) => r.toOrderKg > 0) : focus === 'notindented' ? p.rows.filter((r) => r.notIndentedKg > 0) : p.rows;
  const toOrder = (kg: number) => (kg > 0 ? <Chip s="amber">{mt(kg)}</Chip> : <Chip s="green">0</Chip>);
  return (
    <Card
      id="pend-ind"
      title={`Raw material on indents · required ${MT(t.requiredKg)} · to order ${MT(t.toOrderKg)}`}
      right={<span className="flex gap-3"><Link className="lnk small" href="/purchase/mail-po">PO placed by mail →</Link><Link className="lnk small" href="/purchase/section">Purchase orders →</Link></span>}
    >
      <p className="small muted" style={{ margin: '0 0 8px' }}>
        Required = Issued indents (a Draft – not issued – is not counted) · Ordered = lines with a PO (mail POs included) / supplier / local purchase / stock · Received = lots not rejected, standard kg ·
        To order = required − ordered (never negative) · Not indented = BOM with no issued indent yet · Legacy = old indents of closed contracts, record only. Tracked by the indent no.
      </p>
      <Tbl
        head={['Section', 'Required (MT)', 'Ordered', 'Received', 'To order', 'Not indented', 'Legacy (record)', 'Indents', 'Supplier PO refs']}
        rows={[
          ...p.sections.map((s) => [
            <span key="s"><SectionIcon section={s.label} />{s.label}</span>, mt(s.requiredKg), mt(s.orderedKg), mt(s.receivedKg), toOrder(s.toOrderKg),
            s.notIndentedKg ? <Chip key="n" s="red">{mt(s.notIndentedKg)}</Chip> : '–', s.legacyKg ? <span key="l" className="muted">{mt(s.legacyKg)}</span> : '–', s.indents, <span key="p" className="small">{s.poRefs.slice(0, 4).join(', ') || '–'}</span>,
          ]),
          [<b key="t">Total</b>, <b key="r">{mt(t.requiredKg)}</b>, <b key="o">{mt(t.orderedKg)}</b>, <b key="rc">{mt(t.receivedKg)}</b>, <b key="to">{mt(t.toOrderKg)}</b>, <b key="ni">{mt(t.notIndentedKg)}</b>, <span key="lg" className="muted">{mt(t.legacyKg)}</span>, '', ''],
        ]}
        empty="No indent lines and no BOM without an indent."
      />
      <h3 id="pend-ind-orders" style={{ margin: '16px 0 8px' }}>
        By indent and section{focus === 'toorder' ? ` · only rows with To order · ${MT(rows.reduce((a, r) => a + r.toOrderKg, 0))} (tile ${MT(t.toOrderKg)})` : focus === 'notindented' ? ` · only rows not indented · ${MT(rows.reduce((a, r) => a + r.notIndentedKg, 0))}` : ''} · {rows.length} row(s)
        {focus ? <> · <Link className="lnk small" href="/purchase#pend-ind-orders">show all</Link></> : null}
      </h3>
      <Tbl
        head={['Indent', 'Section', 'Required', 'Ordered', 'Supplier PO refs', 'Received', 'To order', 'Not indented', 'Legacy']}
        rows={rows.map((r) => [
          <IndentCell key="i" r={r} />, r.label,
          mt(r.requiredKg), mt(r.orderedKg), <span key="p" className="small">{r.poRefs.join(', ') || '–'}</span>, mt(r.receivedKg), r.indentNo && r.indentStatus !== 'LEGACY' ? toOrder(r.toOrderKg) : '–',
          r.notIndentedKg ? <span key="n">{mt(r.notIndentedKg)}{r.notIndentedNote ? <> <Chip s={r.notIndentedNote === 'BOM on hold' ? 'grey' : 'amber'}>{r.notIndentedNote}</Chip></> : null}</span> : '–',
          r.legacyKg ? <span key="l" className="muted">{mt(r.legacyKg)}</span> : '–',
        ])}
        empty="Nothing for this filter."
      />
      <p className="small muted" style={{ margin: '8px 0 0' }}>
        List totals: required {MT(t.requiredKg)} · ordered {MT(t.orderedKg)} · received {MT(t.receivedKg)} · to order {MT(t.toOrderKg)} ·
        not indented {MT(t.notIndentedKg)} (BOM on hold {MT(t.notIndentedOnHoldKg)}) · legacy {MT(t.legacyKg)} – the same figures as the Purchase home tiles.
        An order with two indents of a section shows one row per indent; what it received or still has to order is split over them (its own lines first).
      </p>
    </Card>
  );
}
