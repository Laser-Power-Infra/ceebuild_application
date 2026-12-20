'use client';

import { isAdminRole } from '@/lib/auth/session';
import { hasAnyRole } from '@/lib/auth/session';
import { useState } from 'react';
import { Save } from 'lucide-react';
import { FormError, fieldCls, labelCls } from '@/components/Modal';
import { Button } from '@/components/ui/button';
import { updatePlanSettingsAction } from '@/app/actions/settings';
import type { PlanSettingsValues } from '@/modules/settings/types';
import { Card, Notice } from './parts';
import { RequestApprovalButton } from '@/modules/approvalRequests/ui/RequestApprovalButton';

type TextKey = 'rmRouteSupplier' | 'rmLocalPurchaser' | 'rmBlockedSuppliers' | 'rmSmallLotPurchaser';
type Key = Exclude<keyof PlanSettingsValues, 'confirmed' | 'updatedByName' | 'updatedAt' | TextKey>;
type Field = { key: Key; label: string; unit: string; help: string; placeholder?: boolean; step?: string };

const CUTTING: Field[] = [
  { key: 'stdBarMm', label: 'Standard bar length', unit: 'mm', help: 'Mill standard length used for nesting.' },
  { key: 'maxCustomMm', label: 'Max custom length', unit: 'mm', help: 'Longest custom bar by default; a GTP section can allow more (e.g. ISMC 100x50 up to 6600).' },
  { key: 'endAllowanceMm', label: 'Own cutting margin per bar', unit: 'mm', help: 'Trim per bar added to k × piece length. Puja 30-11: none (0) – the supplier gives +20 to +30 mm.' },
  { key: 'kerfMm', label: 'Kerf per cut', unit: 'mm', help: 'Saw kerf per cut (Puja 30-11: 3 mm).' },
  { key: 'tolPlusMm', label: 'Supply tolerance', unit: '+mm', help: 'Supply tolerance is +0 / +this. No negative tolerance: shorter bars are short.' },
  { key: 'nestPlusMm', label: 'Bar plus allowance used for nesting', unit: '+mm', help: 'Puja 09-12-2026: pieces per bar (standard and custom) are decided on the ordered length + this (the supplier gives +20 to +30 mm): 2 × 3000 + 3 kerf fits a 6000 bar. A custom bar is never ordered above the max length. 0 = ordered length exactly.' },
  { key: 'stockMinYieldPct', label: 'Store stock used from yield', unit: '%', help: 'Puja 09-12-2026: a store / offcut bar is used on an indent only when the pieces placed on it use at least this much of its length; below it the bar stays free and the pieces go to new bars. 0 = any yield.' },
  { key: 'bufferPct', label: 'Buffer', unit: '%', help: 'Extra bars per indent line, rounded up. Plant to confirm.', placeholder: true, step: '0.01' },
  { key: 'customMinBars', label: 'Custom length from', unit: 'bars', help: 'A mark gets its own exact-multiple length only if it fills at least this many bars.', placeholder: true },
  { key: 'customMinMetres', label: 'Custom length (Rev 2 rule) from', unit: 'm', help: 'Rev 2 rule: all marks of one piece length together get a custom bar when they need at least this many metres and 2+ pieces fit (Puja: 300). 0 = per-mark rule above.' },
  { key: 'replanScrapLimitPct', label: 'Re-plan scrap limit', unit: '%', help: 'RM receipt: a short lot is "Accept – re-planned" when re-nesting adds at most this much scrap over the planned pattern; above it the whole lot is rejected (Admin can override).', step: '0.01' },
  { key: 'minOffcutMm', label: 'Usable offcut from', unit: 'mm', help: 'Offcuts at least this long are listed for reuse.' },
  { key: 'supplierStepMm', label: 'Indent length step', unit: 'mm', help: 'Custom / over-length bars are rounded UP to this (Puja 30-11: 10 mm). New indents round; existing indents show the effect. 0 = off.' },
  { key: 'rmSplitMinKg', label: 'Purchase split', unit: 'kg', help: 'Rev 4 §5: per indent, a section totalling at least this goes to the main supplier route; smaller sections are held until the section’s cumulative requirement crosses it, then bought locally (2000 = 2 MT). 0 = off.' },
  { key: 'supplierMaxBarMm', label: 'Max bar length', unit: 'mm', help: 'No bar longer than this (7000 mm), except a full-length member above it: one piece, no joints, flagged "Full length – single piece". 0 = off.' },
];
const ROUTING: { key: TextKey; label: string; help: string }[] = [
  { key: 'rmRouteSupplier', label: 'Route quoted sections to', help: 'New indent lines of a section this supplier has quoted (Costing Master, RM rate, type Quote) are marked ordered to it at its dated rate. Empty = no routing.' },
  { key: 'rmLocalPurchaser', label: 'Local purchase by', help: 'Sections it has not quoted: "Local purchase – <name> (rate awaited)".' },
  { key: 'rmBlockedSuppliers', label: 'Never order to', help: 'Comma-separated suppliers no line is routed to.' },
  { key: 'rmSmallLotPurchaser', label: 'Below-split sections bought by', help: 'Rev 4 §5: a section below the purchase split is "Held – below 2 MT" until its cumulative requirement crosses the split, then bought from the local market by this person (Pandeyji).' },
];
const ALERTS: Field[] = [
  { key: 'bomDueDays', label: 'BOM due after PO', unit: 'days', help: 'Flag an order with no ✓ Correct BOM this long after the PO date.' },
  { key: 'galvAlertDays', label: 'Galvanising alert', unit: 'days', help: 'Flag pieces still at the galvaniser this long after the challan out.' },
  { key: 'diAlertDays', label: 'DI alert after MC', unit: 'days', help: 'Flag an inspected order with no DI this long after the MC.' },
  { key: 'paymentTermsDays', label: 'Payment terms', unit: 'days', help: 'Default invoice due date = invoice date + this.' },
  { key: 'workDaysPerWeek', label: 'Working days per week', unit: 'days', help: 'Used to turn machine load into calendar days.' },
  { key: 'leadTimeDays', label: 'Standard lead time', unit: 'days', help: 'New PO check: a delivery date earlier than today + this is flagged.' },
  { key: 'zincRateMaxAgeDays', label: 'Zinc rate age limit', unit: 'days', help: 'Costing and Control Tower flag "Zinc rate older than N days" when the latest zinc rate (UIC RM RATE sheet) is older (Puja 30-11: 15).' },
];

/** Admin form for plan_settings; read-only for everyone else. */
export function PlanningSettingsForm({ initial, role }: { initial: PlanSettingsValues; role: string }) {
  const isAdmin = isAdminRole(role);
  // Production proposes changes (Puja 28-11): fields open, Admin saves through Approval Requests.
  const canPropose = isAdmin || hasAnyRole(role, ['Production']);
  const [values, setValues] = useState(initial);
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries([...CUTTING, ...ALERTS].map((f) => [f.key, String(initial[f.key])])));
  const [text, setText] = useState<Record<TextKey, string>>(() => ({ rmRouteSupplier: initial.rmRouteSupplier, rmLocalPurchaser: initial.rmLocalPurchaser, rmBlockedSuppliers: initial.rmBlockedSuppliers, rmSmallLotPurchaser: initial.rmSmallLotPurchaser }));
  const [confirmed, setConfirmed] = useState(initial.confirmed);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSaved(false);
    const r = await updatePlanSettingsAction({ ...Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)])), ...text, confirmed });
    setSaving(false);
    if (!r.success) return setError(r.error);
    setValues(r.data);
    setSaved(true);
  };

  const renderFields = (fields: Field[]) => (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {fields.map((f) => (
        <div key={f.key}>
          <label className={labelCls} htmlFor={`ps-${f.key}`}>
            {f.label} <span className="font-normal text-slate-400">({f.unit})</span>
            {f.placeholder && !values.confirmed && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">to confirm</span>}
          </label>
          <input
            id={`ps-${f.key}`}
            type="number"
            step={f.step ?? '1'}
            min={0}
            required
            disabled={!canPropose}
            className={fieldCls}
            value={draft[f.key]}
            onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
          />
          <p className="mt-1 text-[11px] text-slate-500">{f.help}</p>
        </div>
      ))}
    </div>
  );

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Planning Settings</h1>
        <p className="text-xs text-slate-500">
          Plant defaults used by the RM indent, re-plan and alerts. Every change is written to the audit log. Indents keep the settings they were made with.
        </p>
      </div>
      {!values.confirmed && (
        <Notice tone="amber">
          These values are placeholders until the plant confirms them (end allowance, kerf, buffer %, custom-length threshold). Indents made meanwhile are marked &quot;settings not
          confirmed&quot;.
        </Notice>
      )}
      <Card title="Cutting and RM indent">{renderFields(CUTTING)}</Card>
      <Card title="Supplier routing of new indent lines">
        <div className="grid gap-4 sm:grid-cols-3">
          {ROUTING.map((f) => (
            <div key={f.key}>
              <label className={labelCls} htmlFor={`ps-${f.key}`}>
                {f.label}
              </label>
              <input id={`ps-${f.key}`} type="text" maxLength={200} disabled={!canPropose} className={fieldCls} value={text[f.key]} onChange={(e) => setText((t) => ({ ...t, [f.key]: e.target.value }))} />
              <p className="mt-1 text-[11px] text-slate-500">{f.help}</p>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Alerts and calendar">{renderFields(ALERTS)}</Card>
      <Card>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!isAdmin} checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>
            <strong>Confirmed by the plant</strong> – the values above are signed off
          </span>
        </label>
        <p className="mt-2 text-xs text-slate-500">
          Last changed {values.updatedAt ? new Date(values.updatedAt).toLocaleString('en-IN') : '–'} by {values.updatedByName ?? '–'}.
        </p>
      </Card>
      <FormError error={error} />
      {saved && <Notice tone="green">Saved.</Notice>}
      {isAdmin ? (
        <div>
          <Button type="submit" disabled={saving}>
            <Save /> {saving ? 'Saving…' : 'Save settings'}
          </Button>
        </div>
      ) : canPropose ? (
        <div className="flex items-center gap-2">
          <RequestApprovalButton
            type="PLAN_SETTINGS"
            label="Propose change (Admin saves)"
            variant="default"
            getPayload={() => {
              const changes: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(draft)) if (String(initial[k as Key]) !== v) changes[k] = Number(v);
              for (const [k, v] of Object.entries(text)) if (initial[k as TextKey] !== v) changes[k] = v;
              return { changes };
            }}
          />
          <span className="text-xs text-slate-500">Change the values above, then propose; an Admin approves and saves them.</span>
        </div>
      ) : (
        <p className="text-xs text-slate-500">Only an Admin can change these settings.</p>
      )}
    </form>
  );
}
