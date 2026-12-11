import { dmy, MC_SOURCE_LABEL } from '@/lib/orders/mfgClearance';
import { mcReleaseLines, type McReleaseState } from '@/lib/orders/mcRelease';
import { orderMcRegister } from '@/modules/orders/server/mfgClearance';
import { mcReleaseStates } from '@/modules/orders/server/mcRelease';
import { mcRegisterFormAction } from '@/app/actions/mfgClearance';

const field = { border: '1px solid #cbd5e1', borderRadius: 6, padding: '2px 6px' } as const;
const btn = (color: string) => ({ border: `1px solid ${color}`, color, background: '#fff', borderRadius: 6, padding: '2px 8px' }) as const;
const STATUS: Record<string, { label: string; color: string }> = {
  RECORDED: { label: 'Recorded', color: '#047857' },
  TO_CONFIRM: { label: 'MC to confirm', color: '#b45309' },
  DISMISSED: { label: 'Dismissed', color: '#64748b' },
};

/**
 * Manufacturing clearance register of the order (Puja 10-12-2026): every MC with its no., date, lot / qty covered,
 * source (document / mail thread / register, with its link) and who recorded it. MCs the app holds but the register
 * has not saved yet are listed too ("found"); an unclear one is "MC to confirm" – Puja confirms the no. / date read
 * from the source, or dismisses it. Nothing is guessed.
 */
export async function McRegisterBox({ orderId, canEdit, canDecide, ok, err }: { orderId: number; canEdit: boolean; canDecide: boolean; ok?: string | null; err?: string | null }) {
  const reg = await orderMcRegister(orderId).catch(() => null);
  if (!reg) return null;
  // Rule 244: what the new MC released (indent + production order) or why it waits.
  const release = reg.ready ? await mcReleaseStates(orderId).catch(() => new Map<number, McReleaseState>()) : new Map<number, McReleaseState>();
  const tone = reg.view.state === 'MC' ? '#a7f3d0' : reg.view.state === 'TO_CONFIRM' ? '#fcd34d' : '#fecaca';
  const bg = reg.view.state === 'MC' ? '#f0fdf4' : reg.view.state === 'TO_CONFIRM' ? '#fffbeb' : '#fff1f2';
  return (
    <div id="mfg-clearance" style={{ border: `1px solid ${tone}`, background: bg, borderRadius: 10, padding: 12, margin: '12px 0' }}>
      <strong>Manufacturing clearance (MC)</strong> <span className="small">· {reg.view.text}</span>
      {ok && <p className="small" style={{ color: '#047857' }}>{ok}</p>}
      {err && <p className="small" style={{ color: '#b91c1c' }}>{err}</p>}
      {!reg.ready && <p className="small muted">The MC register is not set up on the server yet (migration 20261215121000): the MCs below are read from the order&apos;s records; adding / confirming works after the migration.</p>}
      {reg.entries.length > 0 && (
        <table className="small" style={{ width: '100%', marginTop: 6, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', color: '#475569' }}>
              {['MC no.', 'MC date', 'Lot / qty covered', 'Status', 'Source', 'Recorded by', 'Indent / production order', ''].map((h) => (
                <th key={h} style={{ padding: '2px 4px' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {reg.entries.map((e) => {
              const st = STATUS[e.status] ?? STATUS.RECORDED;
              const open = e.status === 'TO_CONFIRM' || (e.id === null && e.status === 'RECORDED');
              return (
                <tr key={`${e.id ?? 'f'}-${e.sourceKey}`} style={{ borderTop: '1px solid #e2e8f0', verticalAlign: 'top', color: e.status === 'DISMISSED' ? '#94a3b8' : undefined }}>
                  <td style={{ padding: '2px 4px' }}><b>{e.mcNo ?? '–'}</b></td>
                  <td style={{ padding: '2px 4px' }}>
                    {dmy(e.mcDate) ?? '–'}
                    {e.mcDate && e.dateBasis === 'MAIL' && <div className="muted">date of the mail</div>}
                  </td>
                  <td style={{ padding: '2px 4px' }}>{[e.lot, e.qty ? `${e.qty} ${e.qtyUnit ?? ''}`.trim() : null].filter(Boolean).join(' · ') || '–'}</td>
                  <td style={{ padding: '2px 4px', color: st.color, fontWeight: 600 }}>
                    {st.label}
                    {e.id === null && <div className="muted" style={{ fontWeight: 400 }}>found – not saved yet</div>}
                  </td>
                  <td style={{ padding: '2px 4px' }}>
                    {MC_SOURCE_LABEL[e.source] ?? e.source}
                    {e.sourceRef && <div className="muted">{e.link ? <a href={e.link} target={/^https?:/.test(e.link) ? '_blank' : undefined} rel="noreferrer" style={{ color: '#1d4ed8', textDecoration: 'underline' }}>{e.sourceRef}</a> : e.sourceRef}</div>}
                    {e.note && <div className="muted">{e.note}</div>}
                  </td>
                  <td style={{ padding: '2px 4px' }}>{e.recordedBy ?? '–'}</td>
                  <td style={{ padding: '2px 4px', maxWidth: 360 }}>
                    {(() => {
                      const s = e.id !== null ? release.get(e.id) : undefined;
                      if (!s) return <span className="muted">–</span>;
                      const l = mcReleaseLines(s);
                      const color = l.tone === 'ok' ? '#047857' : '#b45309';
                      return (
                        <>
                          <div style={{ color: s.indent.status === 'WAITING' ? '#b45309' : color }}>{l.indent}</div>
                          <div style={{ color: s.prod.status === 'WAITING' ? '#b45309' : color }}>{l.prod}</div>
                          {!s.scope.whole && <div className="muted">{s.scope.text}</div>}
                          {!s.done && <div className="muted">re-tried by itself when the blocker clears (rule 244)</div>}
                        </>
                      );
                    })()}
                  </td>
                  <td style={{ padding: '2px 4px' }}>
                    {canDecide && reg.ready && open && (
                      <>
                        <form action={mcRegisterFormAction} style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                          <input type="hidden" name="orderId" value={orderId} />
                          <input type="hidden" name="op" value="confirm" />
                          <input type="hidden" name="id" value={e.id ?? ''} />
                          <input type="hidden" name="sourceKey" value={e.sourceKey} />
                          <input name="mcNo" placeholder="MC no. (from the source)" defaultValue={e.mcNo ?? ''} style={{ ...field, width: 130 }} />
                          <input name="mcDate" type="date" defaultValue={e.dateBasis === 'MC' ? (e.mcDate ?? '') : ''} style={field} />
                          <input name="lot" placeholder="lot" defaultValue={e.lot ?? ''} style={{ ...field, width: 80 }} />
                          <button type="submit" className="small" style={btn('#047857')}>Confirm</button>
                        </form>
                        <form action={mcRegisterFormAction} style={{ display: 'flex', gap: 4, marginTop: 3 }}>
                          <input type="hidden" name="orderId" value={orderId} />
                          <input type="hidden" name="op" value="dismiss" />
                          <input type="hidden" name="id" value={e.id ?? ''} />
                          <input type="hidden" name="sourceKey" value={e.sourceKey} />
                          <input name="reason" placeholder="not an MC because…" style={{ ...field, width: 170 }} />
                          <button type="submit" className="small" style={btn('#64748b')}>Dismiss</button>
                        </form>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {!reg.entries.length && <p className="small muted">No MC on record – production may be planned, it is listed as &quot;MC pending&quot; on the planning screens.</p>}
      {canEdit && reg.ready && (
        <form action={mcRegisterFormAction} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8, alignItems: 'center' }}>
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="op" value="add" />
          <span className="small">Add MC:</span>
          <input name="mcNo" placeholder="MC no. as on the MC" style={{ ...field, width: 150 }} />
          <input name="mcDate" type="date" style={field} />
          <input name="lot" placeholder="lot (e.g. Lot 2)" style={{ ...field, width: 110 }} />
          <input name="qty" placeholder="qty" style={{ ...field, width: 70 }} />
          <input name="qtyUnit" placeholder="MT / sets" style={{ ...field, width: 70 }} />
          <input name="link" placeholder="link to the MC (mail / document)" style={{ ...field, minWidth: 200 }} />
          <input name="note" placeholder="note" style={{ ...field, minWidth: 140 }} />
          <button type="submit" className="small" style={btn('#1d4ed8')}>Add MC</button>
        </form>
      )}
    </div>
  );
}
