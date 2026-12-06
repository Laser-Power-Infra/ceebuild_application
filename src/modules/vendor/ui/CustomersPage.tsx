'use client';

import { isAdminRole } from '@/lib/auth/session';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { FormError, fieldCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { can } from '@/lib/auth/permissions';
import { Badge, Card } from '@/modules/rm/ui/parts';
import { addContactAction, customerLinksAction, linkCustomersAction, listCustomersAction, saveCustomerAction, setContactActiveAction } from '@/app/actions/customers';
import type { CustomerView } from '../server/customers';
import { PartyGroupEdit } from '@/modules/itemMaster/ui/forms';

type Data = { customers: CustomerView[]; unlinkedDockets: number; unlinkedOrders: number };
type Links = { dockets: { id: number; docketNo: string | null; partyName: string | null; state: string | null }[]; orders: { id: number; poNumber: string; poDate: string; state: string | null }[] };
const blankC = { name: '', address: '', gstNo: '', panNo: '', state: '' };
const blankK = { name: '', designation: '', phone: '', email: '', whatsapp: '', isPrimary: false };

/** Customer master: name, address, GST, PAN, state and contacts; dockets / orders linked by party name. */
export function CustomersPage({ role }: { role: string }) {
  const canEdit = can(role, 'dockets.edit');
  const isAdmin = isAdminRole(role);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ id: number | null; f: typeof blankC } | null>(null);
  const [k, setK] = useState(blankK);
  const [links, setLinks] = useState<Links | null>(null);

  const load = useCallback(async () => {
    const r = await listCustomersAction();
    if (r.success) setData(r.data);
    else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const done = async (r: { success: boolean; error?: string }) => {
    if (!r.success) {
      setError(r.error ?? 'Failed');
      return false;
    }
    setError('');
    await load();
    return true;
  };
  const toggle = async (id: number) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    setLinks(null);
    setK(blankK);
    const r = await customerLinksAction(id);
    if (r.success) setLinks(r.data);
  };

  if (!data) return error ? <FormError error={error} /> : <Skeleton className="h-64" />;
  const list = data.customers.filter((c) => !q || `${c.name} ${c.gstNo ?? ''} ${c.state ?? ''} ${c.aliases.join(' ')}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Customer master</h1>
        <p className="text-xs text-slate-500">
          Customers are parties of the party master (type Customer), the same master as vendors and job workers – old spellings are aliases. Dockets and orders are linked to their customer by
          party name / alias. Pending from Samrat: address, GST and contacts (checklist item 21).
        </p>
      </div>
      <FormError error={error} />
      {msg && <p className="text-sm text-emerald-700">{msg}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Search" className={`${fieldCls} max-w-xs`} placeholder="Search name / GST / state" value={q} onChange={(e) => setQ(e.target.value)} />
        {canEdit && <Button type="button" variant="outline" onClick={() => setEdit({ id: null, f: blankC })}>New customer</Button>}
        {isAdmin && (
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              const r = await linkCustomersAction(true);
              if (r.success) setMsg(`Linked ${r.data.docketsLinked} docket(s) and ${r.data.ordersLinked} order(s); ${r.data.created} new customer(s) from docket party names.${r.data.unmatched.length ? ` Not matched: ${r.data.unmatched.join(', ')}` : ''}`);
              await done(r);
            }}
          >
            Link dockets / orders by party ({data.unlinkedDockets} dockets, {data.unlinkedOrders} orders not linked)
          </Button>
        )}
      </div>

      {edit && (
        <Card title={edit.id === null ? 'New customer' : 'Edit customer'}>
          <form
            className="grid grid-cols-1 gap-2 md:grid-cols-6"
            onSubmit={async (e) => {
              e.preventDefault();
              const { name, ...rest } = edit.f;
              if (await done(await saveCustomerAction(edit.id, edit.id === null ? edit.f : rest))) setEdit(null);
            }}
          >
            <input aria-label="Name" className={fieldCls} placeholder="Customer name (legal)" disabled={edit.id !== null} value={edit.f.name} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, name: e.target.value } })} />
            <input aria-label="Address" className={`${fieldCls} md:col-span-2`} placeholder="Billing address" value={edit.f.address} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, address: e.target.value } })} />
            <input aria-label="GSTIN" className={fieldCls} placeholder="GSTIN" value={edit.f.gstNo} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, gstNo: e.target.value } })} />
            <input aria-label="PAN" className={fieldCls} placeholder="PAN (from GSTIN if blank)" value={edit.f.panNo} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, panNo: e.target.value } })} />
            <input aria-label="State" className={fieldCls} placeholder="State" value={edit.f.state} onChange={(e) => setEdit({ ...edit, f: { ...edit.f, state: e.target.value } })} />
            <div className="flex gap-2 md:col-span-6">
              <Button type="submit">Save</Button>
              <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}

      <Card title={`${list.length} customer(s)`}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-500">
                {['Customer', 'GSTIN', 'PAN', 'State', 'Party group', 'Address', 'Primary contact', 'Dockets', 'Orders', 'Past orders', 'Missing', ''].map((h) => <th key={h} className="px-2 py-1.5 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {list.map((c) => {
                const p = c.contacts.find((x) => x.active && x.isPrimary) ?? c.contacts.find((x) => x.active);
                return (
                  <Fragment key={c.id}>
                    <tr className="border-b border-slate-100 align-top">
                      <td className="px-2 py-1 font-semibold">{c.name}{c.aliases.length > 0 && <span className="block text-[10px] font-normal text-slate-500">aka {c.aliases.slice(0, 3).join(' / ')}</span>}</td>
                      <td className="px-2 py-1">{c.gstNo}</td>
                      <td className="px-2 py-1">{c.panNo}</td>
                      <td className="px-2 py-1">{c.state}</td>
                      <td className="px-2 py-1">{isAdmin ? <PartyGroupEdit partyId={c.id} group={c.partyGroup} /> : c.partyGroup ?? ''}</td>
                      <td className="max-w-xs px-2 py-1">{c.address}</td>
                      <td className="px-2 py-1">{p ? `${p.name}${p.phone ? ` · ${p.phone}` : ''}` : ''}</td>
                      <td className="px-2 py-1 text-right">{c.dockets}</td>
                      <td className="px-2 py-1 text-right">{c.orders}</td>
                      <td className="px-2 py-1 text-right">{c.pastOrders}</td>
                      <td className="px-2 py-1">{c.missing.map((m) => <Badge key={m} tone="amber">{m}</Badge>)}</td>
                      <td className="px-2 py-1 whitespace-nowrap">
                        {canEdit && <button type="button" className="mr-2 text-blue-700 underline" onClick={() => setEdit({ id: c.id, f: { name: c.name, address: c.address ?? '', gstNo: c.gstNo ?? '', panNo: c.panNo ?? '', state: c.state ?? '' } })}>Edit</button>}
                        <button type="button" className="text-blue-700 underline" onClick={() => void toggle(c.id)}>{open === c.id ? 'Hide' : 'Contacts & links'}</button>
                      </td>
                    </tr>
                    {open === c.id && (
                      <tr className="bg-slate-50/60">
                        <td colSpan={12} className="px-4 py-2">
                          <div className="grid gap-3 md:grid-cols-2">
                            <div>
                              <h4 className="mb-1 text-xs font-bold text-slate-700">Contacts</h4>
                              {c.contacts.length === 0 && <p className="text-slate-500">No contacts.</p>}
                              {c.contacts.map((x) => (
                                <p key={x.id} className={x.active ? '' : 'text-slate-400 line-through'}>
                                  {x.isPrimary && <Badge tone="blue">primary</Badge>} {x.name}{x.designation ? ` (${x.designation})` : ''} · {x.phone ?? '–'} · {x.email ?? '–'} · WA {x.whatsapp ?? '–'}{' '}
                                  {canEdit && <button type="button" className="text-blue-700 underline" onClick={async () => done(await setContactActiveAction(x.id, !x.active))}>{x.active ? 'Remove' : 'Restore'}</button>}
                                </p>
                              ))}
                              {canEdit && (
                                <form
                                  className="mt-2 grid grid-cols-2 gap-1"
                                  onSubmit={async (e) => {
                                    e.preventDefault();
                                    if (await done(await addContactAction(c.id, k))) setK(blankK);
                                  }}
                                >
                                  <input aria-label="Contact name" className={fieldCls} placeholder="Name" value={k.name} onChange={(e) => setK({ ...k, name: e.target.value })} />
                                  <input aria-label="Designation" className={fieldCls} placeholder="Designation" value={k.designation} onChange={(e) => setK({ ...k, designation: e.target.value })} />
                                  <input aria-label="Phone" className={fieldCls} placeholder="Phone" value={k.phone} onChange={(e) => setK({ ...k, phone: e.target.value })} />
                                  <input aria-label="E-mail" className={fieldCls} placeholder="E-mail" value={k.email} onChange={(e) => setK({ ...k, email: e.target.value })} />
                                  <input aria-label="WhatsApp" className={fieldCls} placeholder="WhatsApp (blank = phone)" value={k.whatsapp} onChange={(e) => setK({ ...k, whatsapp: e.target.value })} />
                                  <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={k.isPrimary} onChange={(e) => setK({ ...k, isPrimary: e.target.checked })} /> Primary</label>
                                  <Button type="submit" variant="outline">Add contact</Button>
                                </form>
                              )}
                            </div>
                            <div>
                              <h4 className="mb-1 text-xs font-bold text-slate-700">Linked dockets / orders</h4>
                              {!links ? <p className="text-slate-500">Loading…</p> : (
                                <>
                                  <p>Orders: {links.orders.length ? links.orders.map((o) => <a key={o.id} className="mr-2 text-blue-700 underline" href={`/orders/${o.id}`}>{o.poNumber}</a>) : '–'}</p>
                                  <p className="mt-1">Dockets: {links.dockets.length ? links.dockets.map((d) => d.docketNo ?? `#${d.id}`).join(', ') : '–'}</p>
                                </>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
