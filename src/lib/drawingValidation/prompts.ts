// AI is used only to READ text (spec section 2, 02-12-2026 r2): interpret Satya's free-text modification
// comment into a change set, consolidate open Route B queries into one letter, and suggest which client
// reply answers which query. The route, the checks and every decision stay with the rules and a person.
// Pure: prompts, schemas, the cache key and the no-AI letter.

import { createHash } from 'node:crypto';
import { cleanChangeSet, fieldDiff, type ChangeSet, type DiffRow, type DrawingData } from './data';

export const aiCacheKey = (purpose: string, input: unknown) => createHash('sha256').update(`${purpose}|${JSON.stringify(input)}`).digest('hex');

const holeSchema = { type: 'object', properties: { diaMm: { type: 'number' }, positionMm: { type: 'number' }, gaugeMm: { type: 'number', nullable: true } }, required: ['diaMm', 'positionMm'] };
const bendSchema = { type: 'object', properties: { positionMm: { type: 'number' }, angleDeg: { type: 'number' } }, required: ['positionMm', 'angleDeg'] };

export const INTERPRET_SCHEMA = {
  type: 'object',
  properties: {
    section: { type: 'string', nullable: true },
    lengthMm: { type: 'number', nullable: true },
    holes: { type: 'array', nullable: true, items: holeSchema },
    bends: { type: 'array', nullable: true, items: bendSchema },
    understood: { type: 'string' },
  },
  required: ['understood'],
};

export function interpretPrompt(mark: string, current: DrawingData, comment: string): string {
  return [
    'You read a production engineer\'s modification comment on a steel part drawing and return ONLY the changed fields as JSON.',
    'Rules: return a field only if the comment changes it; holes / bends are the COMPLETE new list (keep unchanged existing ones);',
    'positions are mm from end A; lengths in mm; never invent values that are not in the comment or the current data;',
    '"understood" = one short sentence of what you understood.',
    `Mark: ${mark}`,
    `Current drawing data: ${JSON.stringify(current)}`,
    `Comment: ${comment.slice(0, 1500)}`,
  ].join('\n');
}

/** The AI answer -> a clean change set (only fields that really differ from the current data). */
export function changeSetFromAi(current: DrawingData, answer: unknown): { changes: ChangeSet; understood: string } {
  const a = (answer ?? {}) as Record<string, unknown>;
  const raw = cleanChangeSet(a);
  const changes: ChangeSet = {};
  if (raw.section !== undefined && raw.section !== current.section) changes.section = raw.section;
  if (raw.lengthMm !== undefined && raw.lengthMm !== current.lengthMm) changes.lengthMm = raw.lengthMm;
  if (raw.holes !== undefined) changes.holes = raw.holes;
  if (raw.bends !== undefined) changes.bends = raw.bends;
  return { changes, understood: typeof a.understood === 'string' ? a.understood.slice(0, 300) : '' };
}

// ------------------------------------------------------------------ Route B letter

export interface QueryItem {
  requestId: number;
  mark: string;
  approvedDrawingNo: string | null;
  comment: string;
  diff: DiffRow[];
  reasons: string[];
}

export interface QueryHeader {
  poNumber: string;
  client: string | null;
  project: string | null;
  docketNo: string | null;
}

export function querySubject(h: QueryHeader): string {
  return `Drawing clarification – PO ${h.poNumber}${h.project ? ` – ${h.project}` : ''}`;
}

/** The letter without AI (also the fallback when AI is off / down): one numbered point per query. */
export function plainQueryLetter(h: QueryHeader, items: QueryItem[]): string {
  const pts = items.map((it, i) => {
    const ch = it.diff.map((d) => `${d.label}: ${d.before} -> proposed ${d.after}`).join('; ');
    return `${i + 1}. Mark ${it.mark}${it.approvedDrawingNo ? ` (approved drawing ${it.approvedDrawingNo})` : ''}: ${it.comment.trim()}${ch ? `\n   Proposed: ${ch}.` : ''}\n   Please confirm whether this change is acceptable.`;
  });
  return [
    'Dear Sir / Madam,',
    '',
    `Sub: Clarification on approved drawings – PO ${h.poNumber}${h.project ? ` (${h.project})` : ''}`,
    '',
    'During the factory check of the fabrication drawings against your approved drawings, we need your confirmation on the following points before production of these marks:',
    '',
    ...pts,
    '',
    'Production of the above marks is on hold until your reply. Kindly confirm at the earliest.',
    '',
    'Regards,',
    'Ceebuild Company Pvt. Ltd.',
  ].join('\n');
}

export const CONSOLIDATE_SCHEMA = { type: 'object', properties: { body: { type: 'string' } }, required: ['body'] };

export function consolidatePrompt(h: QueryHeader, items: QueryItem[]): string {
  return [
    'Write ONE short, polite technical letter (plain text, no markdown) from Ceebuild Company Pvt. Ltd. to the client asking for clarification on the points below.',
    'Keep every point, number them, keep marks, drawing numbers and all values exactly as given, combine points on the same mark, and do not add anything not given.',
    'Never mention prices, costs or internal names. End with "Regards, Ceebuild Company Pvt. Ltd.".',
    `PO: ${h.poNumber}; project: ${h.project ?? '-'}; client: ${h.client ?? '-'}`,
    `Points: ${JSON.stringify(items.map((i) => ({ mark: i.mark, approvedDrawing: i.approvedDrawingNo, comment: i.comment, proposed: i.diff.map((d) => `${d.label}: ${d.before} -> ${d.after}`) })))}`,
  ].join('\n');
}

// ------------------------------------------------------------------ client reply -> changes

export const MAP_REPLY_SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          requestId: { type: 'number' },
          // ACCEPTED (proposal accepted as is) | MODIFIED (client gives other values) | REJECTED | UNCLEAR
          decision: { type: 'string' },
          section: { type: 'string', nullable: true },
          lengthMm: { type: 'number', nullable: true },
          holes: { type: 'array', nullable: true, items: holeSchema },
          bends: { type: 'array', nullable: true, items: bendSchema },
          quote: { type: 'string' },
        },
        required: ['requestId', 'decision', 'quote'],
      },
    },
  },
  required: ['answers'],
};

export function mapReplyPrompt(items: { requestId: number; mark: string; before: DrawingData; proposed: DrawingData; comment: string }[], reply: string): string {
  return [
    'A client replied to our drawing clarification letter. For each query below, say what the reply decides.',
    'decision: ACCEPTED (our proposal accepted as is), MODIFIED (client gives other values – return those fields), REJECTED (keep the drawing as approved), UNCLEAR (not answered).',
    'quote = the sentence of the reply you used. Never invent values.',
    `Queries: ${JSON.stringify(items)}`,
    `Reply: ${reply.slice(0, 6000)}`,
  ].join('\n');
}

export type ReplyDecision = 'ACCEPTED' | 'MODIFIED' | 'REJECTED' | 'UNCLEAR';
export interface ReplySuggestion {
  requestId: number;
  decision: ReplyDecision;
  /** The drawing data after the client's answer (REJECTED / UNCLEAR = unchanged). */
  after: DrawingData;
  diff: DiffRow[];
  quote: string;
}

/** Clean the AI mapping into one suggestion per known request (missing = UNCLEAR). */
export function replySuggestions(items: { requestId: number; before: DrawingData; proposed: DrawingData }[], answer: unknown): ReplySuggestion[] {
  const list = Array.isArray((answer as { answers?: unknown })?.answers) ? ((answer as { answers: unknown[] }).answers as Record<string, unknown>[]) : [];
  return items.map((it) => {
    const a = list.find((x) => Number(x?.requestId) === it.requestId);
    const d = String(a?.decision ?? '').toUpperCase();
    const decision: ReplyDecision = d === 'ACCEPTED' || d === 'MODIFIED' || d === 'REJECTED' ? d : 'UNCLEAR';
    let after = it.before;
    if (decision === 'ACCEPTED') after = it.proposed;
    else if (decision === 'MODIFIED') {
      const c = cleanChangeSet(a);
      after = { section: c.section ?? it.before.section, lengthMm: c.lengthMm ?? it.before.lengthMm, holes: c.holes ?? it.before.holes, bends: c.bends ?? it.before.bends };
    }
    return { requestId: it.requestId, decision, after, diff: fieldDiff(it.before, after), quote: typeof a?.quote === 'string' ? a.quote.slice(0, 400) : '' };
  });
}
