// WhatsApp texts of the daily stage plans and the hourly question (Puja 20-12-2026). Pure – no DB, no sending.
//  - 08:00 Mon–Sat to group CEEBUILD ORDERS: today's active plan of every stage; the cutting plan section / bar wise;
//    every message says the plan is only valid for today.
//  - 09:00–19:00 hourly Mon–Sat to group CEEBUILD FACTORY: the question – how many bars of which length were cut (and
//    pieces at the other stages) in the last hour.
import type { SheetSection } from '@/lib/planning/cuttingSheet';

export const VALID_TODAY = '*NOTE: This plan is only valid for today.*';
export const WA_CHUNK = 3700;

export interface StageLine { order: string; markNo: string; cutLengthMm: number; section: string; ready: number; balance: number; cardNo: string }
export interface StagePlan { stage: string; lines: StageLine[] }

const ddmmyyyy = (ymd: string) => ymd.split('-').reverse().join('-');

/** Split long text on line breaks into WhatsApp-sized messages; every part carries the header and the note. */
export function chunkMessages(header: string, body: string[], footer = VALID_TODAY, max = WA_CHUNK): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  const size = (xs: string[]) => header.length + footer.length + xs.join('\n').length + 8;
  for (const line of body) {
    if (cur.length && size([...cur, line]) > max) {
      out.push([header, ...cur, '', footer].join('\n'));
      cur = [];
    }
    cur.push(line.length > max - header.length - footer.length - 20 ? `${line.slice(0, max - header.length - footer.length - 40)} …` : line);
  }
  if (cur.length || !out.length) out.push([header, ...(cur.length ? cur : ['Nothing planned.']), '', footer].join('\n'));
  return out.length > 1 ? out.map((m, i) => m.replace(header, `${header} (${i + 1}/${out.length})`)) : out;
}

export function cuttingPlanMessages(sections: SheetSection[], today: string, link?: string | null): string[] {
  const body: string[] = [];
  for (const s of sections) {
    body.push(`▪️ *${s.section}* – ${s.barsLeft} bar(s), ${s.balancePcs} pcs`);
    for (const b of s.bars) {
      body.push(`  • Bar ${b.barLengthMm} mm (${b.barType}): ${b.barsLeft} bar(s)`);
      for (const c of b.cards) {
        body.push(`    ${c.cardNo}${c.approved ? '' : ' (approval pending)'}: ${c.pattern} · ${c.barsLeft} bar(s) left`);
        body.push(`      ${c.lines.map((l) => `${l.order} ${l.markNo} ${l.cutLengthMm}×${l.balance}`).join(', ')}`);
      }
    }
  }
  if (link) body.push('', `Print (one sheet): ${link}`);
  return chunkMessages(`*Ceebuild – Cutting plan ${ddmmyyyy(today)}*`, body);
}

export function stagePlanMessages(plans: StagePlan[], today: string): string[] {
  const body: string[] = [];
  for (const p of plans) {
    const ready = p.lines.filter((l) => l.ready > 0);
    body.push(`▪️ *${p.stage}* – ${ready.length} line(s), ${ready.reduce((s, l) => s + l.ready, 0)} pcs ready`);
    for (const l of ready.sort((a, b) => a.order.localeCompare(b.order) || a.markNo.localeCompare(b.markNo))) body.push(`  ${l.order} ${l.markNo} · ${l.section} ${l.cutLengthMm} mm · ready ${l.ready} (balance ${l.balance}) · ${l.cardNo}`);
    if (!ready.length) body.push('  Nothing ready at this stage.');
  }
  return chunkMessages(`*Ceebuild – Stage plans ${ddmmyyyy(today)}*`, body);
}

/** The hourly question to the factory group: bars by length cut in the last hour, pieces at the other stages. */
export function hourlyQuestion(hourIst: number, sections: SheetSection[], otherStages: string[]): string {
  const from = `${String(hourIst - 1).padStart(2, '0')}:00`;
  const to = `${String(hourIst).padStart(2, '0')}:00`;
  const bars = sections.flatMap((s) => s.bars.map((b) => `${s.section} ${b.barLengthMm} mm`)).slice(0, 12);
  return [
    `*Ceebuild – hourly update ${from}–${to}*`,
    `${from} se ${to} ke beech kitne bar, kis length ke kate? Har line par likhein: section · bar length · bars kate · pieces (mark).`,
    bars.length ? `Aaj ke cutting bar: ${bars.join(', ')}` : '',
    otherStages.length ? `Baaki stages (${otherStages.join(', ')}): kitne pieces hue?` : '',
    'Entry app mein bhi zaroor karein.',
  ].filter(Boolean).join('\n');
}
