// Pending inputs → linked setting (Puja 01-12-2026: "Accept (value updates the linked setting, logged)").
// A line's setting_key names WHERE an accepted answer is written. Only the targets below can be written
// (whitelist); the value is checked against the field type before anything is saved.
//
//   '<target>.<field>'          one field, the whole value is the answer   e.g. stores_settings.md_whatsapp
//   '<target>'                  several fields, answer as "field: value" lines e.g. company_profile
//   'person:<Name>[.<field>]'   employee master row by name (created if missing)
//   'admin_settings:<KEY>'      key / value admin setting
//   'acc_settings:<KEY>'        accounts setting (number if numeric, else text)
// Pure: parsing and validation only (writes in src/modules/controls/server/linkedSetting.ts).

export type FieldType = 'text' | 'phone' | 'email' | 'hour' | 'weekdays' | 'number' | 'pct' | 'gstin' | 'pan';
export type FieldDef = { prop: string; type: FieldType; label: string };

export const SINGLETON_TARGETS: Record<string, { label: string; fields: Record<string, FieldDef> }> = {
  company_profile: {
    label: 'Company profile',
    fields: {
      legal_name: { prop: 'legalName', type: 'text', label: 'Legal name' },
      gstin: { prop: 'gstin', type: 'gstin', label: 'GSTIN' },
      pan: { prop: 'pan', type: 'pan', label: 'PAN' },
      cin: { prop: 'cin', type: 'text', label: 'CIN' },
      udyam: { prop: 'udyam', type: 'text', label: 'Udyam no.' },
      reg_address: { prop: 'regAddress', type: 'text', label: 'Registered address' },
      factory_address: { prop: 'factoryAddress', type: 'text', label: 'Factory address' },
      phone: { prop: 'phone', type: 'text', label: 'Phone' },
      email: { prop: 'email', type: 'email', label: 'Email' },
    },
  },
  factory_settings: {
    label: 'Factory settings',
    fields: {
      shift_start_hour: { prop: 'shiftStartHour', type: 'hour', label: 'Shift start hour' },
      shift_end_hour: { prop: 'shiftEndHour', type: 'hour', label: 'Shift end hour' },
      off_weekdays: { prop: 'offWeekdays', type: 'weekdays', label: 'Weekly off (0 = Sunday)' },
      hourly_entry_user: { prop: 'hourlyEntryUser', type: 'text', label: 'Hourly entry person' },
      maintenance_person: { prop: 'maintenancePerson', type: 'text', label: 'Maintenance person' },
    },
  },
  stores_settings: {
    label: 'Stores settings',
    fields: { md_whatsapp: { prop: 'mdWhatsapp', type: 'phone', label: "MD (Rakhi ma'am) WhatsApp" } },
  },
  growth_settings: {
    label: 'Growth settings',
    fields: {
      annual_target_mt: { prop: 'annualTargetMt', type: 'number', label: 'Annual target (MT)' },
      annual_target_value_rs: { prop: 'annualTargetValueRs', type: 'number', label: 'Annual target (Rs)' },
      outside_laser_share_pct: { prop: 'outsideLaserSharePct', type: 'pct', label: 'Outside-Laser share %' },
    },
  },
};

export const PERSON_FIELDS: Record<string, FieldDef> = {
  whatsapp: { prop: 'whatsapp', type: 'phone', label: 'WhatsApp' },
  mobile: { prop: 'mobile', type: 'phone', label: 'Mobile' },
  email: { prop: 'email', type: 'email', label: 'Email' },
  designation: { prop: 'designation', type: 'text', label: 'Designation / role' },
  department: { prop: 'department', type: 'text', label: 'Department' },
  language: { prop: 'language', type: 'text', label: 'Language' },
  shift: { prop: 'shift', type: 'text', label: 'Shift' },
  weekly_off: { prop: 'weeklyOff', type: 'text', label: 'Weekly off' },
  location: { prop: 'location', type: 'text', label: 'Location' },
};

export type ParsedKey =
  | { kind: 'singleton'; target: string; field: string | null }
  | { kind: 'person'; name: string; field: string | null }
  | { kind: 'admin'; key: string }
  | { kind: 'acc'; key: string };

export function parseSettingKey(raw: string | null | undefined): ParsedKey | { error: string } | null {
  const k = (raw ?? '').trim();
  if (!k) return null;
  let m = /^admin_settings:([A-Z0-9_]{2,80})$/.exec(k);
  if (m) return { kind: 'admin', key: m[1] };
  m = /^acc_settings:([A-Za-z0-9_]{2,80})$/.exec(k);
  if (m) return { kind: 'acc', key: m[1] };
  m = /^person:([^.:]{2,80})(?:\.([a-z_]+))?$/.exec(k);
  if (m) {
    const field = m[2] ?? null;
    if (field && !PERSON_FIELDS[field]) return { error: `Unknown employee field "${field}".` };
    return { kind: 'person', name: m[1].trim(), field };
  }
  m = /^([a-z_]+)(?:\.([a-z_]+))?$/.exec(k);
  if (m && SINGLETON_TARGETS[m[1]]) {
    const field = m[2] ?? null;
    if (field && !SINGLETON_TARGETS[m[1]].fields[field]) return { error: `Unknown field "${field}" for ${m[1]}.` };
    return { kind: 'singleton', target: m[1], field };
  }
  return { error: `"${k}" is not a setting the app can update.` };
}

export function settingKeyLabel(raw: string | null | undefined): string | null {
  const p = parseSettingKey(raw);
  if (!p || 'error' in p) return null;
  switch (p.kind) {
    case 'admin':
      return `Admin setting ${p.key}`;
    case 'acc':
      return `Accounts setting ${p.key}`;
    case 'person':
      return `Employee master – ${p.name}${p.field ? ` (${PERSON_FIELDS[p.field].label})` : ''}`;
    case 'singleton': {
      const t = SINGLETON_TARGETS[p.target];
      return `${t.label}${p.field ? ` – ${t.fields[p.field].label}` : ''}`;
    }
  }
}

export type Coerced = string | number | number[] | null;

/** Value for a field type, or an error text. Empty = error (an accept must carry a value). */
export function coerceValue(type: FieldType, raw: string): { value: Coerced } | { error: string } {
  const s = raw.trim();
  if (!s) return { error: 'Value is empty.' };
  switch (type) {
    case 'text':
      return { value: s.slice(0, 1000) };
    case 'phone': {
      const d = s.replace(/[\s\-()]/g, '');
      if (!/^\+?\d{10,13}$/.test(d)) return { error: `"${s}" is not a mobile number (10–13 digits).` };
      return { value: d };
    }
    case 'email':
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return { error: `"${s}" is not an e-mail address.` };
      return { value: s.toLowerCase() };
    case 'hour': {
      const n = Number(s.replace(/:00$/, ''));
      if (!Number.isInteger(n) || n < 0 || n > 23) return { error: `"${s}" is not an hour 0–23.` };
      return { value: n };
    }
    case 'weekdays': {
      const parts = s.split(/[\s,]+/).filter(Boolean).map(Number);
      if (!parts.length || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 6)) return { error: `"${s}" – give weekdays 0–6 (0 = Sunday), comma separated.` };
      return { value: [...new Set(parts)].sort((a, b) => a - b) };
    }
    case 'number':
    case 'pct': {
      const n = Number(s.replace(/,/g, ''));
      if (!Number.isFinite(n) || n < 0) return { error: `"${s}" is not a number.` };
      if (type === 'pct' && n > 100) return { error: `"${s}" is over 100 %.` };
      return { value: n };
    }
    case 'gstin': {
      const u = s.toUpperCase();
      if (!/^[0-9A-Z]{15}$/.test(u)) return { error: 'GSTIN must be 15 characters.' };
      return { value: u };
    }
    case 'pan': {
      const u = s.toUpperCase();
      if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(u)) return { error: 'PAN must be like ABCDE1234F.' };
      return { value: u };
    }
  }
}

export type SettingWrite = { field: string; prop: string; label: string; value: Coerced };

/** "field: value" (or "field = value") lines → map; unknown keys reported. */
function parseLines(raw: string): [string, string][] {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = /^([A-Za-z_ ]+?)\s*[:=]\s*(.*)$/.exec(l);
      return m ? ([m[1].trim().toLowerCase().replace(/\s+/g, '_'), m[2]] as [string, string]) : (['', l] as [string, string]);
    });
}

/**
 * Turn an accepted answer into the writes for its setting key. A field key takes the whole value; a
 * record key takes "field: value" lines (every line must name a known field).
 */
export function planSettingWrites(settingKey: string, raw: string): { parsed: ParsedKey; writes: SettingWrite[] } | { error: string } {
  const parsed = parseSettingKey(settingKey);
  if (!parsed) return { error: 'This line has no linked setting.' };
  if ('error' in parsed) return parsed;
  if (parsed.kind === 'admin' || parsed.kind === 'acc') {
    const v = raw.trim();
    if (!v) return { error: 'Value is empty.' };
    if (parsed.kind === 'acc') {
      const n = Number(v.replace(/,/g, ''));
      return { parsed, writes: [{ field: parsed.key, prop: Number.isFinite(n) ? 'numValue' : 'textValue', label: parsed.key, value: Number.isFinite(n) ? n : v.slice(0, 1000) }] };
    }
    return { parsed, writes: [{ field: parsed.key, prop: 'value', label: parsed.key, value: v.slice(0, 1000) }] };
  }
  const fields = parsed.kind === 'person' ? PERSON_FIELDS : SINGLETON_TARGETS[parsed.target].fields;
  const pairs: [string, string][] = parsed.field ? [[parsed.field, raw]] : parseLines(raw);
  if (!pairs.length) return { error: 'Value is empty.' };
  const writes: SettingWrite[] = [];
  for (const [f, v] of pairs) {
    const def = fields[f];
    if (!def) return { error: f ? `Unknown field "${f}" – use: ${Object.keys(fields).join(', ')}.` : `Write one "field: value" per line (fields: ${Object.keys(fields).join(', ')}).` };
    const c = coerceValue(def.type, v);
    if ('error' in c) return { error: `${def.label}: ${c.error}` };
    writes.push({ field: f, prop: def.prop, label: def.label, value: c.value });
  }
  return { parsed, writes };
}
