import { entryMinDate } from '@/lib/planning/entryDetails';
import type { EntryLine } from '@/modules/production/dailyPlanTypes';
import { BomChip } from '@/components/BomChip';
import { saveCardEntryForm } from '@/app/actions/stores';
import type { LineEntry } from '@/modules/production/server/lineEntries';
import { istDay, stageBuckets, testSpec } from '@/lib/factory/stageFlow';
import { sortRows } from '@/lib/factory/stageSort';
import type { CheckLine } from '@/lib/qa/limits';
import { PriorityBadge } from '@/modules/production/ui/MarkPriorityBadge';
import { LineEntryList, type UndoCtx } from './LineEntryList';
import { stageHrefOfOp } from '@/lib/factory/stageEntry';
import { worksOrderNo } from '@/lib/orders/worksOrder';
import Link from 'next/link';

/**
 * Later stages (holing / punching, notching, bending, welding, marking …) after cutting (backlog 3.4, Puja 08/09-12-2026):
 * the unit of work is the order · mark LINE ITEM, not the bar card. Each line shows its own route (the stage it is at
 * highlighted), the pieces available here (done at the previous stage of that mark's route, less made here), done here,
 * balance, machine and the source bar card (traceability), with its own inline "+ Entry": pcs, machine, date / shift,
 * done by, sample length + OK / Not OK, the stage's tests (QA check lines: reading vs spec), rejected pcs + reason. A mark
 * whose route skips this stage never appears here. Every saved entry is listed right under its line; a line finished
 * today stays in its place marked Done, lines finished on the days before go to "Completed – last 7 days". Rows come in
 * the order of the one sort hook (src/lib/factory/stageSort.ts).
 */
export function LineItemTable({
  lines,
  machines,
  stageKey,
  stageLabel,
  canEntry,
  contractors,
  employees,
  entries,
  tests,
  undo,
  msg = null,
  openLine = null,
}: {
  lines: EntryLine[];
  entries: Record<string, LineEntry[]>;
  machines: { id: number; code: string; operation: string }[];
  stageKey: string;
  stageLabel: string;
  canEntry: boolean;
  contractors: { id: number; name: string }[];
  employees: string[];
  /** QA check lines per operation of this stage (test grid). */
  tests: Record<string, CheckLine[]>;
  undo: Omit<UndoCtx, 'back'>;
  /** Result of the last Save (?msg=, "ERR:" = refused) and the line it belongs to (?ln=<card line>-<operation>). */
  msg?: string | null;
  openLine?: string | null;
}) {
  const back = `/receive?home=production&stage=${stageKey}`;
  const today = undo.today;
  const undoCtx: UndoCtx = { ...undo, back };
  const cell = { padding: '6px 8px', borderTop: '1px solid #e5e7eb', verticalAlign: 'top' } as const;
  const box = { border: '1px solid #cbd5e1', borderRadius: 6, padding: '3px 6px', fontSize: 13 } as const;
  const { active, completed } = stageBuckets(lines, (l) => ({ balance: l.balance, doneDay: l.lastAt ? istDay(l.lastAt) : null }), today);
  // Same order as the server (entryLines): the stage-wise priority (mark at this stage, all stages, order priority of the
  // card line), then lines with pieces ready first.
  const shown = sortRows(active, { key: (l) => ({ markPriority: l.markPriority, orderPriority: l.priority }) }).sort((a, b) => Number(b.ready > 0) - Number(a.ready > 0));
  const open = active.filter((l) => l.balance > 0);
  const waiting = open.reduce((t, l) => t + l.ready, 0);
  const head = ['Order · mark · route', 'Section × length', 'Available here', 'Done here', 'Balance', 'Machine', 'Source bar card', 'Entry'];
  return (
    <div>
      <p className="small" style={{ margin: '0 0 6px' }}>
        <b>{open.length}</b> line item(s) open · <b>{waiting}</b> pcs waiting at {stageLabel}
        {active.length > open.length ? ` · ${active.length - open.length} done today` : ''}
        {completed.length ? ` · ${completed.length} completed in the last 7 days (below)` : ''}
      </p>
      <div className="tw">
        <table>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!shown.length && (
              <tr>
                <td colSpan={head.length} className="muted" style={{ textAlign: 'center', padding: 18 }}>
                  No line item at this stage – pieces arrive here when the previous stage of their route is entered.
                </td>
              </tr>
            )}
            {shown.map((l) => {
              const opMachines = machines.filter((m) => m.operation === l.operation);
              const can = canEntry && l.ready > 0 && l.balance > 0;
              const finished = l.balance <= 0;
              const ents = entries[`${l.cardLineId}|${l.operation}`];
              const grid = tests[l.operation] ?? [];
              return [
                <tr key={`r${l.cardLineId}-${l.operation}`} style={finished ? { background: '#f0fdf4' } : undefined}>
                  <td style={cell}>
                    <PriorityBadge p={l.markPriority} /> {worksOrderNo(l.orderId)} · <b>{l.partCode ? `${l.partCode} ` : ''}{l.markNo}</b>
                    {l.orderId ? <div><BomChip orderId={l.orderId} /></div> : null}
                    <Route line={l} />
                    <LineEntryList entries={ents} undo={undoCtx} />
                  </td>
                  <td style={cell}>
                    {l.sectionLabel} × {l.cutLengthMm}
                  </td>
                  <td style={cell}>
                    <b>{l.ready}</b>
                    {l.prevOp ? <div className="small muted">after {l.prevOp.toLowerCase()}</div> : null}
                  </td>
                  <td style={cell}>{l.made}</td>
                  <td style={cell}>{l.balance}</td>
                  <td style={cell}>{l.machineCode ?? '–'}</td>
                  <td style={cell} className="small muted">
                    {l.cardNo}
                  </td>
                  <td style={cell}>{finished ? <b style={{ color: '#15803d' }}>Done ✓</b> : can ? <span className="small muted">▼ below</span> : <Waiting line={l} canEntry={canEntry} />}</td>
                </tr>,
                can ? (
                  <tr key={`e${l.cardLineId}-${l.operation}`}>
                    <td colSpan={head.length} style={{ padding: 0, borderTop: 'none' }}>
                      <details id={`entry-${l.cardLineId}-${l.operation}`} open={openLine === `${l.cardLineId}-${l.operation}`} style={{ background: '#f8fafc', borderLeft: '3px solid #c2410c', padding: '0 10px' }}>
                        <summary style={{ cursor: 'pointer', padding: '6px 0', fontWeight: 700, color: '#c2410c' }}>
                          + Entry{' '}
                          <span style={{ fontWeight: 400, color: '#334155' }}>
                            – {stageLabel} · {worksOrderNo(l.orderId)} · {l.markNo} · {l.ready} pcs available
                          </span>
                        </summary>
                        {openLine === `${l.cardLineId}-${l.operation}` && msg ? (
                          <p role="status" style={{ margin: '6px 0 0', padding: '6px 8px', borderRadius: 6, fontWeight: 700, background: msg.startsWith('ERR:') ? '#fee2e2' : '#dcfce7', color: msg.startsWith('ERR:') ? '#991b1b' : '#166534' }}>
                            {msg.startsWith('ERR:') ? `Not saved – ${msg.slice(4)}` : msg}
                          </p>
                        ) : null}
                        <form action={saveCardEntryForm} style={{ display: 'grid', gap: 8, padding: '6px 0 12px' }}>
                          <input type="hidden" name="_back" value={`${back}&ln=${l.cardLineId}-${l.operation}#entry-${l.cardLineId}-${l.operation}`} />
                          <input type="hidden" name="operation" value={l.operation} />
                          <input type="hidden" name="lineIds" value={l.cardLineId} />
                          <input type="hidden" name={`bal_${l.cardLineId}`} value={Math.min(l.ready, l.balance)} />
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
                            <label className="small">
                              Pcs done
                              <br />
                              <input name={`qty_${l.cardLineId}`} type="number" min={1} max={Math.min(l.ready, l.balance)} required style={{ ...box, width: 80 }} />
                            </label>
                            <label className="small">
                              Sample length (mm)
                              <br />
                              <input name={`sample_${l.cardLineId}`} type="number" min={1} placeholder={String(l.cutLengthMm)} style={{ ...box, width: 100 }} />
                            </label>
                            <label className="small">
                              Machine
                              <br />
                              <select name="machineId" required defaultValue={l.machineId ?? ''} style={box}>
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
                              Name
                              <br />
                              <input name="operatorName" list={`emp-l${l.cardLineId}`} style={{ ...box, width: 150 }} />
                              <datalist id={`emp-l${l.cardLineId}`}>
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
                          {grid.length > 0 && (
                            <table style={{ fontSize: 13, maxWidth: 720 }}>
                              <thead>
                                <tr>
                                  {['Test (QA check line)', 'QAP', 'Spec / tolerance', 'Reading (req / act)'].map((h) => (
                                    <th key={h} style={{ textAlign: 'left' }}>
                                      {h}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {grid.map((t) => (
                                  <tr key={t.code}>
                                    <td>{t.label}</td>
                                    <td className="muted">{t.qapSl ?? '–'}</td>
                                    <td className="muted">{testSpec(t)}</td>
                                    <td>
                                      <input name={`test_${t.code}`} placeholder={t.refKey ? 'req / act, e.g. 50 / 52' : 'req / act, e.g. 18 / 18.4'} style={{ ...box, width: 170 }} />
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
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
                              <input name="sampleOther" placeholder="bend angle, burr …" style={{ ...box, width: 150 }} />
                            </label>
                            <label className="small">
                              Rejected pcs
                              <br />
                              <input name="rejectedPcs" type="number" min={0} style={{ ...box, width: 70 }} />
                            </label>
                            <label className="small">
                              Reason
                              <br />
                              <input name="rejectReason" style={{ ...box, width: 140 }} />
                            </label>
                            <label className="small">
                              Remarks
                              <br />
                              <input name="remarks" style={{ ...box, width: 160 }} />
                            </label>
                            <button className="btn">Save entry</button>
                          </div>
                          <p className="small muted" style={{ margin: 0 }}>
                            Booked to {worksOrderNo(l.orderId)} · {l.markNo} (never &quot;to be mapped&quot;); not more than the {Math.min(l.ready, l.balance)} pcs available here. A test reading outside its spec, or sample Not OK, raises an NCR to Puja. Rejected pcs go to scrap with the reason.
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
          <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Completed – last 7 days ({completed.length} line item{completed.length === 1 ? '' : 's'})</summary>
          <div className="tw" style={{ marginTop: 6 }}>
            <table>
              <thead>
                <tr>
                  {['Order · mark', 'Section × length', 'Done here', 'Done on', 'Source bar card', 'Entries'].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {completed.map((l) => (
                  <tr key={`c${l.cardLineId}-${l.operation}`}>
                    <td style={cell}>
                      {worksOrderNo(l.orderId)} · <b>{l.markNo}</b>
                    </td>
                    <td style={cell}>
                      {l.sectionLabel} × {l.cutLengthMm}
                    </td>
                    <td style={cell}>{l.made}</td>
                    <td style={cell}>{l.lastAt ? istDay(l.lastAt).split('-').reverse().join('-') : '–'}</td>
                    <td style={cell} className="small muted">
                      {l.cardNo}
                    </td>
                    <td style={cell} className="small">
                      <LineEntryList entries={entries[`${l.cardLineId}|${l.operation}`]} />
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

/** The mark's own route, the stage of this list highlighted: "Cutting → [Punching] → Bending → Marking". */
function Route({ line }: { line: EntryLine }) {
  const route = line.route ?? [];
  if (!route.length) return null;
  return (
    <div className="small" style={{ color: '#475569' }}>
      Route:{' '}
      {route.map((r, i) => (
        <span key={`${r.op}${i}`}>
          {i ? ' → ' : ''}
          {r.op === line.operation ? <b style={{ color: '#c2410c' }}>[{r.label}]</b> : r.label}
        </span>
      ))}
      {line.routeSource && line.routeSource !== 'DRAWING' ? <span className="muted"> ({line.routeSource === 'EDITED' ? 'edited' : line.routeSource === 'REGISTER' ? 'register' : 'cutting only – no route on record'})</span> : null}
    </div>
  );
}

/** Why a line cannot be entered yet and where that is cleared (factory block reasons, 11-12-2026). */
function Waiting({ line: l, canEntry }: { line: EntryLine; canEntry: boolean }) {
  const lnk = { color: '#1d4ed8', textDecoration: 'underline', fontWeight: 600 } as const;
  if (l.ready > 0 && !canEntry) return <span className="small muted">view only – Factory enters</span>;
  // Threading etc. at G.M. Dalui: later stages take only pieces back from the party and checked.
  if (l.outside && !l.isCut) {
    return (
      <span className="small" style={{ color: '#6d28d9' }}>
        At outside job work ({l.outside.label}){l.outside.cards.length ? ` · card ${l.outside.cards.join(', ')}` : ' · no card yet'} · {l.outside.cleared} back &amp; {l.outside.checkLabel.toLowerCase()}
        <br />
        <Link href="/production/outside" style={lnk}>Outside job work →</Link>
      </span>
    );
  }
  return (
    <span className="small muted">
      waiting{l.prevOp ? ' for ' : ''}
      {l.prevOp ? <Link href={stageHrefOfOp(l.prevOp)} style={lnk}>{l.prevOp.toLowerCase()} →</Link> : null}
    </span>
  );
}
