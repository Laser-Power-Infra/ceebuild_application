'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  addBomItemAction,
  checkBomItemAction,
  chooseEnquiryOptionAction,
  deleteUtilityRuleAction,
  moveEnquiryFolderAction,
  moveOrderRevisionAction,
  requestEnquiryFolderAction,
  reviseBomItemAction,
  saveUtilityRuleAction,
  setEnquiryPlaceAction,
  setPartyGroupAction,
  updateItemSettingAction,
} from '@/app/actions/itemMaster';

// Client forms of the item / BOM master, enquiry drawing options and the enquiries page (r3, Puja 01-12-2026).

const btn = 'rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
const input = 'h-7 rounded border border-slate-300 px-1.5 text-[12px]';

type Res = { success: boolean; error?: string; data?: unknown };

function useRun() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const run = async (fn: () => Promise<Res>, ok?: (d: unknown) => string | void) => {
    setBusy(true);
    setErr('');
    setMsg('');
    const r = await fn();
    setBusy(false);
    if (!r.success) setErr(r.error ?? 'Failed');
    else {
      const m = ok?.(r.data);
      if (m) setMsg(m);
      router.refresh();
    }
    return r;
  };
  return { busy, err, msg, run };
}

const Msg = ({ err, msg }: { err: string; msg: string }) => (
  <>
    {err && <div className="text-[11px] font-semibold text-rose-700">{err}</div>}
    {msg && <div className="text-[11px] text-emerald-800">{msg}</div>}
  </>
);

// ---------------------------------------------------------------- item master: add a confirmed BOM

interface Match {
  item: { id: number; itemCode: string; name: string };
  why: string;
  score: number;
  blocking: boolean;
}

export function AddBomItemForm({ bomId, defaultName, defaultType }: { bomId: number; defaultName: string; defaultType: string | null }) {
  const { busy, err, msg, run } = useRun();
  const [name, setName] = useState(defaultName);
  const [itemType, setType] = useState(defaultType ?? '');
  const [reason, setReason] = useState('');
  const [matches, setMatches] = useState<Match[] | null>(null);
  const check = () =>
    run(
      () => checkBomItemAction(bomId, { name, itemType }),
      (d) => {
        const m = (d as { matches: Match[] }).matches;
        setMatches(m);
        return m.length ? '' : 'No likely match – can be added.';
      },
    );
  const add = (useExistingId?: number) => run(() => addBomItemAction(bomId, { name, itemType, notDupReason: reason, useExistingId }), (d) => `Saved as ${(d as { itemCode: string }).itemCode}.`);
  const blocked = matches?.some((m) => m.blocking);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1">
        <input className={`${input} w-56`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Item name" />
        <input className={`${input} w-40`} value={itemType} onChange={(e) => setType(e.target.value)} placeholder="Item / structure type" />
        <button className={btn} disabled={busy} onClick={() => void check()}>
          Check duplicates
        </button>
        {matches && !blocked && (
          <>
            {matches.length > 0 && <input className={`${input} w-56`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why this is a different item" />}
            <button className={btn} disabled={busy || (matches.length > 0 && !reason.trim())} onClick={() => void add()}>
              Add to item master
            </button>
          </>
        )}
      </div>
      {matches && matches.length > 0 && (
        <ul className="text-[11px]">
          {matches.map((m) => (
            <li key={m.item.id} className={m.blocking ? 'text-rose-800' : 'text-amber-800'}>
              {m.blocking ? 'Duplicate' : 'Likely match'}: <Link className="font-semibold underline" href={`/costing/items/${m.item.id}`}>{m.item.itemCode}</Link> {m.item.name} ({m.why.replace('_', ' ').toLowerCase()}, {m.score}){' '}
              <button className={btn} disabled={busy} onClick={() => void add(m.item.id)}>
                Use this item
              </button>
            </li>
          ))}
        </ul>
      )}
      <Msg err={err} msg={msg} />
    </div>
  );
}

// ---------------------------------------------------------------- item master: revise / move orders

export function ReviseForm({ id, drawings }: { id: number; drawings: { id: number; label: string }[] }) {
  const { busy, err, msg, run } = useRun();
  const [source, setSource] = useState('APPROVED_DRAWING');
  const [drawingId, setDrawingId] = useState('');
  const [itemBomId, setBomId] = useState('');
  const [approvalRef, setRef] = useState('');
  const [approvalDate, setDate] = useState('');
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1 text-[12px]">
        <select className={input} value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="APPROVED_DRAWING">From an approved library drawing</option>
          <option value="APPROVED_REVISION">Approved revision (confirmed BOM + approval ref)</option>
        </select>
        {source === 'APPROVED_DRAWING' ? (
          <select className={`${input} max-w-md`} value={drawingId} onChange={(e) => setDrawingId(e.target.value)}>
            <option value="">– approved drawing –</option>
            {drawings.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        ) : (
          <input className={`${input} w-28`} value={itemBomId} onChange={(e) => setBomId(e.target.value)} placeholder="Item BOM id" />
        )}
        <input className={`${input} w-56`} value={approvalRef} onChange={(e) => setRef(e.target.value)} placeholder="Approval ref (letter / mail)" />
        <input className={input} type="date" value={approvalDate} onChange={(e) => setDate(e.target.value)} />
        <button
          className={btn}
          disabled={busy}
          onClick={() => confirm('Make a new master revision? Running orders stay on their current revision.') && void run(() => reviseBomItemAction(id, { source, drawingId, itemBomId, approvalRef, approvalDate }), (d) => `Rev ${(d as { revNo: number }).revNo} saved.`)}
        >
          New revision
        </button>
      </div>
      <Msg err={err} msg={msg} />
    </div>
  );
}

export function MoveOrderRev({ id, orderId, revs, current }: { id: number; orderId: number; revs: { id: number; revNo: number }[]; current: number | null }) {
  const { busy, err, run } = useRun();
  return (
    <span>
      <select
        className={input}
        disabled={busy}
        value={current ?? ''}
        onChange={(e) => e.target.value && confirm('Move this running order to the selected revision?') && void run(() => moveOrderRevisionAction(id, orderId, Number(e.target.value)))}
      >
        {revs.map((r) => (
          <option key={r.id} value={r.id}>
            Rev {r.revNo}
          </option>
        ))}
      </select>
      {err && <span className="ml-1 text-[11px] text-rose-700">{err}</span>}
    </span>
  );
}

// ---------------------------------------------------------------- utility rules + settings (Admin)

export function UtilityRuleForm({ rule }: { rule?: { id: number; utility: string; state: string | null; mandatory: boolean; active: boolean; note: string | null } }) {
  const { busy, err, run } = useRun();
  const [utility, setU] = useState(rule?.utility ?? '');
  const [state, setS] = useState(rule?.state ?? '');
  const [note, setN] = useState(rule?.note ?? '');
  const [mandatory, setM] = useState(rule?.mandatory ?? true);
  const [active, setA] = useState(rule?.active ?? true);
  return (
    <div className="flex flex-wrap items-center gap-1 text-[12px]">
      <input className={`${input} w-32`} value={utility} onChange={(e) => setU(e.target.value)} placeholder="Utility (SBPDCL)" />
      <input className={`${input} w-32`} value={state} onChange={(e) => setS(e.target.value)} placeholder="State" />
      <label className="flex items-center gap-1">
        <input type="checkbox" checked={mandatory} onChange={(e) => setM(e.target.checked)} /> mandatory
      </label>
      <label className="flex items-center gap-1">
        <input type="checkbox" checked={active} onChange={(e) => setA(e.target.checked)} /> active
      </label>
      <input className={`${input} w-56`} value={note} onChange={(e) => setN(e.target.value)} placeholder="Note" />
      <button className={btn} disabled={busy} onClick={() => void run(() => saveUtilityRuleAction(rule?.id ?? null, { utility, state, mandatory, active, note }))}>
        {rule ? 'Save' : 'Add'}
      </button>
      {rule && (
        <button className={btn} disabled={busy} onClick={() => confirm('Remove this rule?') && void run(() => deleteUtilityRuleAction(rule.id))}>
          Remove
        </button>
      )}
      {err && <span className="text-[11px] text-rose-700">{err}</span>}
    </div>
  );
}

export function SettingField({ field, label, value }: { field: string; label: string; value: string }) {
  const { busy, err, run } = useRun();
  const [v, setV] = useState(value);
  return (
    <label className="flex items-center gap-1 text-[12px]">
      <span className="w-64 text-slate-700">{label}</span>
      <input className={`${input} w-48`} value={v} onChange={(e) => setV(e.target.value)} />
      <button className={btn} disabled={busy || v === value} onClick={() => void run(() => updateItemSettingAction(field, v))}>
        Save
      </button>
      {err && <span className="text-[11px] text-rose-700">{err}</span>}
    </label>
  );
}

// ---------------------------------------------------------------- enquiry drawing options

export function ChooseOption({ intakeId, itemId, drawingId, chosen }: { intakeId: number; itemId: number; drawingId: number; chosen: boolean }) {
  const { busy, err, run } = useRun();
  return (
    <span>
      <button
        className={btn}
        disabled={busy || chosen}
        onClick={() => confirm('Use this approved drawing? Its BOM is copied to the item (draft, to be checked) and goes into costing.') && void run(() => chooseEnquiryOptionAction(intakeId, itemId, 'DRAWING', drawingId, ''))}
      >
        {chosen ? 'Chosen' : 'Use this'}
      </button>
      {err && <div className="text-[11px] text-rose-700">{err}</div>}
    </span>
  );
}

export function OtherChoice({ intakeId, itemId, flagged }: { intakeId: number; itemId: number; flagged: boolean }) {
  const { busy, err, run } = useRun();
  const pick = (choice: string) => {
    const note = choice === 'NEW_BOM' ? '' : prompt(choice === 'REGRET' ? 'Reason for the regret:' : 'What the quote is subject to (client approval of our drawing …):');
    if (choice !== 'NEW_BOM' && !note) return;
    void run(() => chooseEnquiryOptionAction(intakeId, itemId, choice, null, note ?? ''));
  };
  return (
    <span className="flex flex-wrap gap-1">
      {!flagged && (
        <button className={btn} disabled={busy} onClick={() => pick('NEW_BOM')}>
          None fits – new BOM
        </button>
      )}
      {flagged && (
        <>
          <button className={btn} disabled={busy} onClick={() => pick('SUBJECT_TO_APPROVAL')}>
            Quote subject to approval
          </button>
          <button className={btn} disabled={busy} onClick={() => pick('REGRET')}>
            Regret
          </button>
        </>
      )}
      {err && <span className="text-[11px] text-rose-700">{err}</span>}
    </span>
  );
}

// ---------------------------------------------------------------- enquiries page

export function EnquiryPlaceEdit({ intakeId, state, district, endClient }: { intakeId: number; state: string | null; district: string | null; endClient: string | null }) {
  const { busy, err, run } = useRun();
  const [open, setOpen] = useState(false);
  const [s, setS] = useState(state ?? '');
  const [d, setD] = useState(district ?? '');
  const [c, setC] = useState(endClient ?? '');
  if (!open)
    return (
      <button className="text-[11px] text-blue-800 hover:underline" onClick={() => setOpen(true)}>
        edit
      </button>
    );
  return (
    <div className="flex flex-col gap-1">
      <input className={`${input} w-32`} value={s} onChange={(e) => setS(e.target.value)} placeholder="State" />
      <input className={`${input} w-32`} value={d} onChange={(e) => setD(e.target.value)} placeholder="District / site" />
      <input className={`${input} w-32`} value={c} onChange={(e) => setC(e.target.value)} placeholder="Utility / end client" />
      <span className="flex gap-1">
        <button className={btn} disabled={busy} onClick={() => void run(() => setEnquiryPlaceAction(intakeId, { state: s, district: d, endClient: c })).then((r) => r.success && setOpen(false))}>
          Save
        </button>
        <button className={btn} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </span>
      {err && <span className="text-[11px] text-rose-700">{err}</span>}
    </div>
  );
}

export function EnquiryDriveButton({ intakeId, status, url, won }: { intakeId: number; status: string; url: string | null; won: boolean }) {
  const { busy, err, msg, run } = useRun();
  const note = (d: unknown) => (d as { note?: string; moved?: number })?.note ?? ((d as { moved?: number })?.moved ? 'Move requested.' : 'Nothing to move yet.');
  return (
    <span className="flex flex-col gap-0.5">
      {url ? (
        <a className="text-[11px] text-blue-800 hover:underline" href={url} target="_blank" rel="noreferrer">
          Drive folder{status === 'MOVED' ? ' (in order folder)' : ''}
        </a>
      ) : status === 'NONE' ? (
        <button className={btn} disabled={busy} onClick={() => void run(() => requestEnquiryFolderAction(intakeId), note)}>
          Make Drive folder
        </button>
      ) : (
        <span className="text-[11px] text-slate-600">Drive: {status.toLowerCase().replace('_', ' ')}</span>
      )}
      {url && won && status !== 'MOVED' && status !== 'MOVE_REQUESTED' && (
        <button className={btn} disabled={busy} onClick={() => void run(() => moveEnquiryFolderAction(intakeId), note)}>
          Move under order folder
        </button>
      )}
      <Msg err={err} msg={msg} />
    </span>
  );
}

export function PartyGroupEdit({ partyId, group }: { partyId: number; group: string | null }) {
  const { busy, err, run } = useRun();
  const [v, setV] = useState(group ?? '');
  return (
    <span className="flex items-center gap-1">
      <input className={`${input} w-28`} value={v} onChange={(e) => setV(e.target.value)} placeholder="Party group" />
      <button className={btn} disabled={busy || v === (group ?? '')} onClick={() => void run(() => setPartyGroupAction(partyId, v))}>
        Save
      </button>
      {err && <span className="text-[11px] text-rose-700">{err}</span>}
    </span>
  );
}
