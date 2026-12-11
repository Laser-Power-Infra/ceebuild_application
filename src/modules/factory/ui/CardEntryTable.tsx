import { entryMinDate } from '@/lib/planning/entryDetails';
import Link from 'next/link';
import type { StageCardRow } from '@/modules/production/server/dailyPlan';
import { saveCardEntryForm, setCardMachineForm } from '@/app/actions/stores';
import { PriorityBadge } from '@/modules/production/ui/MarkPriorityBadge';
import type { LineEntry } from '@/modules/production/server/lineEntries';
import { barCutText } from '@/lib/planning/cutNextStep';
import { cardSplitText, stageBuckets, type CardSplitResult } from '@/lib/factory/stageFlow';
import { sortRows } from '@/lib/factory/stageSort';
import { LineEntryList, type UndoCtx } from './LineEntryList';
import { maskOrderRefs, worksOrderNo } from '@/lib/orders/worksOrder';

/**
 * Cutting on Stage entry (backlog 3.4, Puja's briefs 08-12-2026): the unit of work is the BAR card – section × bar length ×
 * bars, its pattern bar by bar with PO + mark and the next step against every cut, and the "Bar card → orders split"
 * check (pieces booked per order vs the card plan). Inline "+ Entry" under every card row (no page change, no pop-up):
 * pcs per mark, or "Split by the card" = the bars cut booked over the order · marks by the card plan (never more than
 * planned per mark); machine, bars used, date / shift, done by, sample length per mark + OK / Not OK, rejected pcs +
 * reason, remarks. Entries stay listed under their own line (Puja 09-12-2026); a card finished today stays in place
 * marked Done, cards finished on the days before move to "Completed – last 7 days". Undo on the newest entry (same day).
 */
export function CardEntryTable({
  cards,
  machines,
  stageKey,
  stageLabel,
  canEntry,
  canEdit,
  contractors,
  employees,
  entries,
  undo,
  msg = null,
  openOp = null,
  filterQs = '',
  filtered = false,
}: {
  cards: StageCardRow[];
  entries: Record<string, LineEntry[]>;
  machines: { id: number; code: string; operation: string }[];
  stageKey: string;
  stageLabel: string;
  canEntry: boolean;
  canEdit: boolean;
  contractors: { id: number; name: string }[];
  employees: string[];
  undo: Omit<UndoCtx, 'back'>;
  /** Result of the last Save (?msg=, "ERR:" = refused) and the card op it belongs to (?op=) – shown inside that form. */
  msg?: string | null;
  openOp?: number | null;
  /** Section / cut-length filter of the page ("&fsec=…&flen=…", Puja 10-12-2026): kept in every _back so it stays on after Save. */
  filterQs?: string;
  /** The cards were narrowed by that filter (an empty list then says so instead of "No card for this stage"). */
  filtered?: boolean;
}) {
  const back = `/receive?home=production&stage=${stageKey}${filterQs}`;
  const today = undo.today;
  const cell = { padding: '6px 8px', borderTop: '1px solid #e5e7eb', verticalAlign: 'top' } as const;
  const box = { border: '1px solid #cbd5e1', borderRadius: 6, padding: '3px 6px', fontSize: 13 } as const;
  if (!cards.length && filtered) return <p className="small muted">No bar card for this section / cut length – clear the filter to see all cards.</p>;
  if (!cards.length) return <p className="small muted">No card for this stage. Cards come from the Daily plan (Generate cards), are validated by Satya and released.</p>;
  const { active, completed } = stageBuckets(cards, (c) => ({ balance: c.completed ? 0 : 1, doneDay: c.doneDay }), today);
  const shown = sortRows(active);
  const open = active.filter((c) => !c.completed);
  const pcsOpen = open.reduce((t, c) => t + c.lineItems.reduce((a, l) => a + l.balance, 0), 0);
  const undoCtx: UndoCtx = { ...undo, back };
  return (
    <div>
      <p className="small" style={{ margin: '0 0 6px' }}>
        <b>{open.length}</b> bar card(s) to cut · <b>{pcsOpen}</b> pcs open{active.length > open.length ? ` · ${active.length - open.length} finished today` : ''}
        {completed.length ? ` · ${completed.length} completed in the last 7 days (below)` : ''}
      </p>
      <div className="tw">
        <table>
          <thead>
            <tr>
              {['Card', 'Status', 'Bar card (section × bar × bars)', 'Orders · marks', 'Planned', 'Made', 'Machine', 'Print', 'Entry'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => {
              const openLines = c.lineItems.filter((l) => l.balance > 0);
              const opMachines = machines.filter((m) => m.operation === c.operation);
              return [
                <tr key={`r${c.opId}`} style={c.completed ? { background: '#f0fdf4' } : undefined}>
                  <td style={cell}>
                    <PriorityBadge p={c.markPriority} /> <b>{c.cardNo}</b>
                    <div className="small muted">
                      {c.planNo} · {c.cardDate.split('-').reverse().join('-')}
                    </div>
                  </td>
                  <td style={cell}>{c.completed ? <b style={{ color: '#15803d' }}>Done ✓</b> : c.planStatus === 'RELEASED' ? 'Released' : c.validated ? 'Validated – not released' : 'Draft'}</td>
                  <td style={cell}>
                    {`${c.section} × ${c.barLengthMm} × ${c.bars}`}
                    <BarCard c={c} />
                  </td>
                  <td style={cell} className="small">
                    {cardLinesText(c)}
                    {c.lineItems.map((l) => (
                      <LineEntryList key={l.id} entries={entries[`${l.id}|${c.operation}`]} label={`${l.markNo}${l.balance <= 0 ? ' ✓ done' : ''}`} undo={undoCtx} />
                    ))}
                    <SplitCheck s={c.split} />
                  </td>
                  <td style={cell}>{c.plannedPcs}</td>
                  <td style={cell}>{c.madePcs}</td>
                  <td style={cell}>
                    {c.machineId ? (
                      <span>
                        <b>{c.machineCode}</b>{' '}
                        <Link className="lnk small" href={`/machine-card?m=${c.machineId}`} target="_blank">
                          job card
                        </Link>
                      </span>
                    ) : canEdit ? (
                      <form action={setCardMachineForm} className="flex gap-1">
                        <input type="hidden" name="_back" value={back} />
                        <input type="hidden" name="opId" value={c.opId} />
                        <select name="machineId" required defaultValue="" style={box}>
                          <option value="" disabled>
                            No machine – pick
                          </option>
                          {opMachines.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.code}
                            </option>
                          ))}
                        </select>
                        <button className="btn">Set</button>
                      </form>
                    ) : (
                      <span style={{ color: 'var(--bad)', fontWeight: 700 }}>No machine</span>
                    )}
                  </td>
                  <td style={cell}>
                    {/* Plain link: a <Link> to an API route is prefetched as a page and answers 400 in the console. */}
                    <a className="lnk small" href={`/api/production/cards/pdf?card=${c.cardId}`} target="_blank" rel="noreferrer">
                      Print
                    </a>
                  </td>
                  <td style={cell}>{canEntry && openLines.length ? <span className="small muted">▼ below</span> : <span className="small muted">{openLines.length ? '–' : 'done'}</span>}</td>
                </tr>,
                canEntry && openLines.length ? (
                  <tr key={`e${c.opId}`}>
                    <td colSpan={9} style={{ padding: 0, borderTop: 'none' }}>
                      <details id={`entry-${c.opId}`} open={openOp === c.opId} style={{ background: '#f8fafc', borderLeft: '3px solid #c2410c', padding: '0 10px' }}>
                        <summary style={{ cursor: 'pointer', padding: '6px 0', fontWeight: 700, color: '#c2410c' }}>
                          + Entry <span style={{ fontWeight: 400, color: '#334155' }}>– {stageLabel} · {c.cardNo} · {c.section} × {c.barLengthMm} · {openLines.length} mark(s) open</span>
                        </summary>
                        {openOp === c.opId && msg ? (
                          <p role="status" style={{ margin: '6px 0 0', padding: '6px 8px', borderRadius: 6, fontWeight: 700, background: msg.startsWith('ERR:') ? '#fee2e2' : '#dcfce7', color: msg.startsWith('ERR:') ? '#991b1b' : '#166534' }}>
                            {msg.startsWith('ERR:') ? `Not saved – ${msg.slice(4)}` : msg}
                          </p>
                        ) : null}
                        <form action={saveCardEntryForm} style={{ display: 'grid', gap: 8, padding: '6px 0 12px' }}>
                          <input type="hidden" name="_back" value={`${back}&op=${c.opId}#entry-${c.opId}`} />
                          <input type="hidden" name="operation" value={c.operation} />
                          <input type="hidden" name="lineIds" value={openLines.map((l) => l.id).join(',')} />
                          <table style={{ width: '100%', fontSize: 13 }}>
                            <thead>
                              <tr>
                                {['Order · mark', 'Cut length', 'Planned', 'Made', 'Balance', 'Per bar (card plan)', 'Pcs done', 'Rejected pcs', 'Sample length (mm)'].map((h) => (
                                  <th key={h} style={{ textAlign: 'left' }}>
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {openLines.map((l) => (
                                <tr key={l.id}>
                                  <td>
                                    <PriorityBadge p={l.markPriority} /> {worksOrderNo(l.orderId)} · <b>{l.markNo}</b>
                                  </td>
                                  <td>{l.cutLengthMm}</td>
                                  <td>{l.planned}</td>
                                  <td>{l.made}</td>
                                  <td>
                                    <b>{l.balance}</b>
                                    <input type="hidden" name={`bal_${l.id}`} value={l.balance} />
                                  </td>
                                  <td className="muted">{c.bars > 0 ? Math.round((l.planned / c.bars) * 100) / 100 : '–'}</td>
                                  <td>
                                    <input name={`qty_${l.id}`} type="number" min={0} max={l.balance} inputMode="numeric" style={{ ...box, width: 90 }} />
                                  </td>
                                  <td>
                                    <input name={`rej_${l.id}`} type="number" min={0} inputMode="numeric" style={{ ...box, width: 70 }} />
                                  </td>
                                  <td>
                                    <input name={`sample_${l.id}`} type="number" min={1} step="1" placeholder={String(l.cutLengthMm)} style={{ ...box, width: 110 }} />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {c.perBar ? (
                            <label className="small" style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 6, padding: '4px 8px' }}>
                              <input type="checkbox" name="splitBy" value="bars" /> <b>Split by the card</b> – leave Pcs empty and enter the <b>bars cut</b>: the app books {c.perBar} pcs per bar over the order · marks by the card plan (never more than a mark&apos;s balance). Enter the sample length of every mark.
                            </label>
                          ) : null}
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
                            <label className="small">
                              Machine
                              <br />
                              <select name="machineId" required defaultValue={c.machineId ?? ''} style={box}>
                                <option value="" disabled>
                                  Pick
                                </option>
                                {(opMachines.length ? opMachines : machines).map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.code}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="small">
                              Bars used / cut
                              <br />
                              <input name="barsUsed" type="number" min={0} max={c.bars} style={{ ...box, width: 80 }} />
                            </label>
                            <label className="small">
                              Date
                              <br />
                              <input name="date" type="date" defaultValue={today} max={today} min={entryMinDate(today)} title="Back-entry up to 60 days – older: Stage entry › Late entry (with proof, Puja approves)" style={box} />
                            </label>
                            <label className="small">
                              Shift
                              <br />
                              <select name="shift" defaultValue="A" style={box}>
                                <option>A</option>
                                <option>B</option>
                                <option>C</option>
                              </select>
                            </label>
                            <label className="small">
                              Done by
                              <br />
                              <select name="doneBy" defaultValue="INHOUSE" style={box}>
                                <option value="INHOUSE">In-house labour</option>
                                <option value="EMPLOYEE">Employee</option>
                                <option value="CONTRACTOR">Contractor</option>
                              </select>
                            </label>
                            <label className="small">
                              Name (in-house / employee)
                              <br />
                              <input name="operatorName" list={`emp-${c.opId}`} style={{ ...box, width: 170 }} />
                              <datalist id={`emp-${c.opId}`}>
                                {employees.map((n) => (
                                  <option key={n} value={n} />
                                ))}
                              </datalist>
                            </label>
                            <label className="small">
                              Contractor
                              <br />
                              <select name="contractorPartyId" defaultValue="" style={box}>
                                <option value="">–</option>
                                {contractors.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
                            <label className="small">
                              Sample result
                              <br />
                              <select name="sampleResult" defaultValue="" style={box}>
                                <option value="" disabled>
                                  Choose
                                </option>
                                <option value="OK">OK</option>
                                <option value="FAIL">Not OK (NCR to Puja)</option>
                              </select>
                            </label>
                            <label className="small">
                              Other checks
                              <br />
                              <input name="sampleOther" placeholder="squareness, burr …" style={{ ...box, width: 180 }} />
                            </label>
                            <label className="small">
                              Reason for rejected pcs
                              <br />
                              <input name="rejectReason" style={{ ...box, width: 160 }} />
                            </label>
                            <label className="small">
                              Remarks
                              <br />
                              <input name="remarks" style={{ ...box, width: 200 }} />
                            </label>
                            <button className="btn">Save entry</button>
                          </div>
                          <p className="small muted" style={{ margin: 0 }}>
                            Each mark is booked to its own order · mark (pcs ≤ its balance on the card – never more than planned). Measure one sampled piece per mark; Not OK raises an NCR to Puja. Scrap is booked from the entry by itself: bars in − pieces out (offcuts of the minimum usable length back to stock), rejected pcs × piece weight with the reason; bars used, input kg and scrap are split over the order · marks by pcs × length.
                          </p>
                        </form>
                      </details>
                    </td>
                  </tr>
                ) : null,
              ];
            })}
          </tbody>
        </table>
      </div>
      {completed.length > 0 && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Completed – last 7 days ({completed.length} bar card{completed.length === 1 ? '' : 's'})</summary>
          <div className="tw" style={{ marginTop: 6 }}>
            <table>
              <thead>
                <tr>
                  {['Card', 'Bar card', 'Done on', 'Orders · marks (entries)', 'Bar card → orders split'].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {completed.map((c) => (
                  <tr key={`c${c.opId}`}>
                    <td style={cell}>
                      <b>{c.cardNo}</b>
                      <div className="small muted">{c.planNo}</div>
                    </td>
                    <td style={cell}>{`${c.section} × ${c.barLengthMm} × ${c.bars}`}</td>
                    <td style={cell}>{c.doneDay ? c.doneDay.split('-').reverse().join('-') : '–'}</td>
                    <td style={cell} className="small">
                      {c.lineItems.map((l) => (
                        <LineEntryList key={l.id} entries={entries[`${l.id}|${c.operation}`]} label={`${worksOrderNo(l.orderId)} ${l.markNo} ${l.made}/${l.planned}`} />
                      ))}
                    </td>
                    <td style={cell} className="small">
                      <SplitCheck s={c.split} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

/** The bar card bar by bar: "Bars 2–5 (5940): 1476 × 4 [WO-29 HT-007] → Punch 2 × Ø18, then Marking". */
function BarCard({ c }: { c: StageCardRow }) {
  if (!c.barRows.length) return <div className="small muted">pattern not on record – see the printed card</div>;
  return (
    <details className="small" style={{ marginTop: 2 }}>
      <summary style={{ cursor: 'pointer', color: '#1d4ed8' }}>Bar by bar ({c.barRows.length} pattern{c.barRows.length === 1 ? '' : 's'})</summary>
      {c.barRows.map((g) => (
        <div key={g.firstBar} style={{ marginTop: 2 }}>
          <b>{g.head}</b>
          {g.scrapMm ? <span className="muted"> · end {g.scrapMm} mm</span> : null}
          {g.cuts.map((x, k) => (
            <div key={k} style={{ paddingLeft: 10 }}>
              {woText(barCutText(x), c)}
            </div>
          ))}
        </div>
      ))}
    </details>
  );
}

/** "Bar card → orders split": pieces booked per order vs the card plan; amber / red when off the split or over plan. */
function SplitCheck({ s }: { s: CardSplitResult | null }) {
  if (!s || s.orders.length < 1) return null;
  const color = s.status === 'OK' ? '#15803d' : s.status === 'OFF SPLIT' ? '#b45309' : '#b91c1c';
  // Rule 241 (Puja 11-12-2026): the check is built with the client PO no. – shown with the works order no. only.
  const mask = (t: string) => s.lines.reduce((x, l) => maskOrderRefs(x, { poNumber: l.poNumber }, l.orderId), t); // party-ok: replaced, never shown
  const w: CardSplitResult = { ...s, orders: s.orders.map((o) => ({ ...o, poNumber: worksOrderNo(o.orderId) })), flags: s.flags.map(mask) };
  return (
    <div style={{ marginTop: 4, color }} title={w.flags.join('\n') || 'Pieces booked per order add up to the card plan.'}>
      <b>Bar card → orders split:</b> {cardSplitText(w)}
      {w.flags.length ? <div style={{ fontWeight: 400 }}>{w.flags.slice(0, 3).join(' · ')}</div> : null}
    </div>
  );
}

/** Text of a card with every client PO no. of its lines replaced by the works order no. (rule 241, e.g. cut tags). */
function woText(text: string, c: StageCardRow): string {
  return c.lineItems.reduce((t, l) => maskOrderRefs(t, { poNumber: l.poNumber }, l.orderId), text); // party-ok: replaced, never shown
}

/** The card's order · mark lines ("[P1] WO-29 A1 ×12 · WO-26 B2 ×4"), built here with the works order no. (rule 241). */
function cardLinesText(c: StageCardRow): string {
  return c.lineItems.map((l) => `${l.markPriority ? `[P${l.markPriority}] ` : ''}${worksOrderNo(l.orderId)} ${l.markNo} ×${l.planned}`).join(' · ');
}
