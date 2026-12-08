import Link from 'next/link';
import type { StageCardRow } from '@/modules/production/server/dailyPlan';
import { saveCardEntryForm, setCardMachineForm } from '@/app/actions/stores';
import { PriorityBadge } from '@/modules/production/ui/MarkPriorityBadge';
import type { LineEntry } from '@/modules/production/server/lineEntries';
import { LineEntryList } from './LineEntryList';

/**
 * "Cards for this stage" with an inline "+ Entry" per card row (Puja 09-12-2026): the panel opens directly under the row
 * (no page change, no pop-up), pre-filled from the card – stage, card no., section × bar, machine and every order · mark
 * line with planned / made / balance and a Pcs box – plus bars used, date / shift, done by, sample length per mark +
 * OK / Not OK, rejected pcs + reason, remarks. Saved through the same entry path as the stage form (order · mark).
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
}) {
  const back = `/receive?home=production&stage=${stageKey}`;
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const cell = { padding: '6px 8px', borderTop: '1px solid #e5e7eb', verticalAlign: 'top' } as const;
  const box = { border: '1px solid #cbd5e1', borderRadius: 6, padding: '3px 6px', fontSize: 13 } as const;
  if (!cards.length) return <p className="small muted">No card for this stage. Cards come from the Daily plan (Generate cards), are validated by Satya and released.</p>;
  return (
    <div className="tw">
      <table>
        <thead>
          <tr>
            {['Card', 'Status', 'Section × bar', 'Orders · marks', 'Planned', 'Made', 'Machine', 'Print', 'Entry'].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cards.map((c) => {
            const open = c.lineItems.filter((l) => l.balance > 0);
            const opMachines = machines.filter((m) => m.operation === c.operation);
            return [
              <tr key={`r${c.opId}`}>
                <td style={cell}>
                  <PriorityBadge p={c.markPriority} /> <b>{c.cardNo}</b>
                  <div className="small muted">
                    {c.planNo} · {c.cardDate.split('-').reverse().join('-')}
                  </div>
                </td>
                <td style={cell}>{c.planStatus === 'RELEASED' ? 'Released' : c.validated ? 'Validated – not released' : 'Draft'}</td>
                <td style={cell}>{`${c.section} × ${c.barLengthMm} × ${c.bars}`}</td>
                <td style={cell} className="small">
                  {c.lines}
                  {c.lineItems.map((l) => (
                    <LineEntryList key={l.id} entries={entries[`${l.id}|${c.operation}`]} label={`${l.markNo}${l.balance <= 0 ? ' ✓ done' : ''}`} />
                  ))}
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
                  <Link className="lnk small" href={`/api/production/cards/pdf?card=${c.cardId}`} target="_blank">
                    Print / QR
                  </Link>
                </td>
                <td style={cell}>{canEntry && open.length ? <span className="small muted">▼ below</span> : <span className="small muted">{open.length ? '–' : 'done'}</span>}</td>
              </tr>,
              canEntry && open.length ? (
                <tr key={`e${c.opId}`}>
                  <td colSpan={9} style={{ padding: 0, borderTop: 'none' }}>
                    <details id={`entry-${c.opId}`} style={{ background: '#f8fafc', borderLeft: '3px solid #c2410c', padding: '0 10px' }}>
                      <summary style={{ cursor: 'pointer', padding: '6px 0', fontWeight: 700, color: '#c2410c' }}>
                        + Entry <span style={{ fontWeight: 400, color: '#334155' }}>– {stageLabel} · {c.cardNo} · {c.section} × {c.barLengthMm} · {open.length} mark(s) open</span>
                      </summary>
                      <form action={saveCardEntryForm} style={{ display: 'grid', gap: 8, padding: '6px 0 12px' }}>
                        <input type="hidden" name="_back" value={back} />
                        <input type="hidden" name="operation" value={c.operation} />
                        <input type="hidden" name="lineIds" value={open.map((l) => l.id).join(',')} />
                        <table style={{ width: '100%', fontSize: 13 }}>
                          <thead>
                            <tr>
                              {['Order · mark', 'Cut length', 'Planned', 'Made', 'Balance', 'Pcs done', 'Rejected pcs', 'Sample length (mm)'].map((h) => (
                                <th key={h} style={{ textAlign: 'left' }}>
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {open.map((l) => (
                              <tr key={l.id}>
                                <td>
                                  <PriorityBadge p={l.markPriority} /> {l.poNumber} · <b>{l.markNo}</b>
                                </td>
                                <td>{l.cutLengthMm}</td>
                                <td>{l.planned}</td>
                                <td>{l.made}</td>
                                <td>
                                  <b>{l.balance}</b>
                                  <input type="hidden" name={`bal_${l.id}`} value={l.balance} />
                                </td>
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
                            Bars used
                            <br />
                            <input name="barsUsed" type="number" min={0} max={c.bars} style={{ ...box, width: 80 }} />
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
                            <input name="sampleOther" placeholder="hole 18.1, pitch 60 …" style={{ ...box, width: 180 }} />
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
                          Each mark is booked to its order · mark (pcs ≤ balance on the card and ≤ pieces ready from the previous stage). Measure one sampled piece per mark; Not OK raises an NCR to Puja. Scrap is booked from the entry by itself: cutting = bars in − pieces out (offcuts of the minimum usable length go back to stock), holing / notching from the drawing sizes, rejected pcs × piece weight with the reason; the bars used are split over the order · marks by pcs × length.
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
  );
}
