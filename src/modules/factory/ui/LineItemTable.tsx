import type { EntryLine } from '@/modules/production/dailyPlanTypes';
import { BomChip } from '@/components/BomChip';
import { saveCardEntryForm } from '@/app/actions/stores';
import type { LineEntry } from '@/modules/production/server/lineEntries';
import { LineEntryList } from './LineEntryList';

/**
 * Later stages (holing / punching, notching, bending, welding, marking …) after cutting (Puja 09-12-2026): the unit of
 * work is the order · mark LINE ITEM, not the bar card. Each line shows the pieces available here (done at the previous
 * stage of that mark's route, less made here), done here, balance, machine and the source bar card (traceability), with
 * its own inline "+ Entry". A mark whose route skips this stage never appears here; pieces flow on as soon as they are
 * done. Every saved entry is listed right under its own line; a finished line stays in its place marked "Done"
 * (Puja 09-12-2026: not moved to a separate Completed list). Saved through the same entry path (order · mark).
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
}: {
  lines: EntryLine[];
  entries: Record<string, LineEntry[]>;
  machines: { id: number; code: string; operation: string }[];
  stageKey: string;
  stageLabel: string;
  canEntry: boolean;
  contractors: { id: number; name: string }[];
  employees: string[];
}) {
  const back = `/receive?home=production&stage=${stageKey}`;
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const cell = { padding: '6px 8px', borderTop: '1px solid #e5e7eb', verticalAlign: 'top' } as const;
  const box = { border: '1px solid #cbd5e1', borderRadius: 6, padding: '3px 6px', fontSize: 13 } as const;
  const active = lines.filter((l) => l.balance > 0);
  const done = lines.filter((l) => l.balance <= 0);
  const shown = [...active.sort((a, b) => b.ready - a.ready), ...done];
  const waiting = active.reduce((t, l) => t + l.ready, 0);
  const head = ['Order · mark', 'Section × length', 'Available here', 'Done here', 'Balance', 'Machine', 'Source bar card', 'Entry'];
  return (
    <div>
      <p className="small" style={{ margin: '0 0 6px' }}>
        <b>{active.length}</b> line item(s) open · <b>{waiting}</b> pcs waiting at {stageLabel}{done.length ? ` · ${done.length} done` : ''}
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
              return [
                <tr key={`r${l.cardLineId}-${l.operation}`} style={finished ? { background: '#f0fdf4' } : undefined}>
                  <td style={cell}>
                    {l.poNumber} · <b>{l.partCode ? `${l.partCode} ` : ''}{l.markNo}</b>
                    {l.orderId ? <div><BomChip orderId={l.orderId} /></div> : null}
                    <LineEntryList entries={ents} />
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
                  <td style={cell}>{finished ? <b style={{ color: '#15803d' }}>Done ✓</b> : can ? <span className="small muted">▼ below</span> : <span className="small muted">waiting</span>}</td>
                </tr>,
                can ? (
                  <tr key={`e${l.cardLineId}-${l.operation}`}>
                    <td colSpan={head.length} style={{ padding: 0, borderTop: 'none' }}>
                      <details style={{ background: '#f8fafc', borderLeft: '3px solid #c2410c', padding: '0 10px' }}>
                        <summary style={{ cursor: 'pointer', padding: '6px 0', fontWeight: 700, color: '#c2410c' }}>
                          + Entry{' '}
                          <span style={{ fontWeight: 400, color: '#334155' }}>
                            – {stageLabel} · {l.poNumber} · {l.markNo} · {l.ready} pcs available
                          </span>
                        </summary>
                        <form action={saveCardEntryForm} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end', padding: '6px 0 12px' }}>
                          <input type="hidden" name="_back" value={back} />
                          <input type="hidden" name="operation" value={l.operation} />
                          <input type="hidden" name="lineIds" value={l.cardLineId} />
                          <input type="hidden" name={`bal_${l.cardLineId}`} value={Math.min(l.ready, l.balance)} />
                          <label className="small">
                            Pcs done
                            <br />
                            <input name={`qty_${l.cardLineId}`} type="number" min={1} max={Math.min(l.ready, l.balance)} required style={{ ...box, width: 80 }} />
                          </label>
                          <label className="small">
                            Sample length (mm)
                            <br />
                            <input name={`sample_${l.cardLineId}`} type="number" min={1} required placeholder={String(l.cutLengthMm)} style={{ ...box, width: 100 }} />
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
                            <input name="date" type="date" defaultValue={today} max={today} style={box} />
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
                          <label className="small">
                            Sample result
                            <br />
                            <select name="sampleResult" required defaultValue="" style={box}>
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
                            <input name="sampleOther" placeholder="hole 18.1, pitch 60 …" style={{ ...box, width: 150 }} />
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
    </div>
  );
}
