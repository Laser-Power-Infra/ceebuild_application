/**
 * Where a QAP is not required (Puja 06-12-2026, "for the time being": Bihar, KESCo, Assam orders). Pure module.
 * The list lives in exec_settings QAP_NOT_REQUIRED_FOR as "STATE:<state>; PARTY:<word>; …" (empty = QAP everywhere as
 * before). STATE matches the order's state (whole name, case ignored); PARTY matches a word in the client, end client
 * or project. A matching order needs no QAP: no "QAP required" open point, no QAP gate on the inspection call; the
 * standard MQP (short, reference only) is annexed instead.
 */

export interface QapScopeRule {
  kind: 'STATE' | 'PARTY';
  value: string;
}

export interface QapScopeOrder {
  state: string | null;
  client: string | null;
  endClient: string | null;
  project: string | null;
}

export const QAP_SCOPE_KEY = 'QAP_NOT_REQUIRED_FOR';

const norm = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

export function parseQapScope(text: string | null | undefined): QapScopeRule[] {
  return String(text ?? '')
    .split(/[;\n]+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = /^(STATE|PARTY)\s*:\s*(.+)$/i.exec(p);
      return m ? { kind: m[1].toUpperCase() as 'STATE' | 'PARTY', value: m[2].trim() } : { kind: 'PARTY' as const, value: p };
    })
    .filter((r) => norm(r.value) !== '');
}

/** The rule that takes the order out of the QAP, or null (QAP as per the order setting). */
export function qapNotRequiredBy(o: QapScopeOrder, rules: QapScopeRule[]): QapScopeRule | null {
  const state = norm(o.state);
  const party = ` ${norm([o.client, o.endClient, o.project].filter(Boolean).join(' '))} `;
  for (const r of rules) {
    const v = norm(r.value);
    if (r.kind === 'STATE' ? state === v : party.includes(` ${v} `)) return r;
  }
  return null;
}

export const qapScopeText = (r: QapScopeRule) => `QAP not required – ${r.kind === 'STATE' ? `${r.value} order` : `${r.value} order`} (standard MQP annexed for reference)`;

/** Standard MQP: short manufacturing quality plan annexed for reference where no QAP is required. */
export const STANDARD_MQP: { stage: string; check: string; ref: string; record: string }[] = [
  { stage: 'Raw material', check: 'Section, size, grade; mill TC', ref: 'IS 2062 / IS 808 – standard makes', record: 'Mill TC, receipt' },
  { stage: 'Cutting', check: 'Length, squareness', ref: 'Approved drawing', record: 'Production entry' },
  { stage: 'Punching / drilling', check: 'Hole dia, pitch, edge distance', ref: 'Approved drawing', record: 'Stage inspection' },
  { stage: 'Bending / welding', check: 'Angle, dimensions, weld visual', ref: 'Approved drawing', record: 'Stage inspection' },
  { stage: 'Marking', check: 'Mark no. stamped', ref: 'BOM / part list', record: 'Production entry' },
  { stage: 'Galvanising', check: 'Coating thickness, uniformity, adhesion', ref: 'IS 2629 / IS 4759 / IS 6745', record: 'Galvaniser report' },
  { stage: 'Final', check: 'Visual, dimensions (sample), quantity', ref: 'Approved drawing / PO', record: 'Inspection report' },
  { stage: 'Packing / dispatch', check: 'Bundling, mark-wise packing list', ref: 'PO', record: 'Packing list, challan' },
];
