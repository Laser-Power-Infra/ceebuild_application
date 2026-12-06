// Job-work Bill Check legacy records (Puja 06-12-2026: "Load the Server 242 job-work challans and the AD Report
// IN-OUT / OUT gate sheet, then re-run the legacy match"). Reads the uploaded xlsx / csv exports (either or both) into
// jw_legacy_moves (source GATE / SERVER): galvaniser / job-worker rows only (party master types, else a party that
// bills job work in Tally T06); gate-sheet rows already in lg_s6_movement are not loaded twice. Apply then re-runs the
// legacy match of the bill check ("Auto - legacy match"). Dry run = report only. Undo deletes the rows of the run and
// the auto links it made (maintenance.ts undoRun).
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { fileMoveKey, readJwFile, type FileMove } from '@/lib/accounts/jwLegacyFile';
import { challanKey, classifyIn, classifyOut } from '@/lib/legacy/s6Map';

export const JW_LEGACY_FILES = { gate: 'AD Report Ceebuild.xlsx', server: 'Server 242 job-work challans.xlsx' } as const;

const sql = Prisma.sql;

export async function runJwLegacyLoad(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const dry = !ctx.apply;
  const { prisma } = await import('@/lib/prisma');
  const { sameParty } = await import('@/lib/stores/tallyIncoming');
  const { resolveVendorByName } = await import('@/modules/vendor/server/master');
  const files = [
    { source: 'GATE' as const, name: JW_LEGACY_FILES.gate },
    { source: 'SERVER' as const, name: JW_LEGACY_FILES.server },
  ].filter((f) => ctx.files[f.name]);
  if (!files.length) throw new Error(`Upload ${JW_LEGACY_FILES.gate} and / or ${JW_LEGACY_FILES.server} first (xlsx or csv export).`);
  const ready = await prisma.$queryRaw<{ t: string | null }[]>(sql`SELECT to_regclass('jw_legacy_moves')::text AS t`).catch(() => [{ t: null }]);
  if (!ready[0]?.t) throw new Error('Apply migration 20261210110000_jw_legacy_moves first (section 1 of this page).');

  const parties = await prisma.partyMaster.findMany({ select: { id: true, name: true, partyTypes: true, vendorTypes: true } });
  const pById = new Map(parties.map((p) => [p.id, p]));
  const billParties = (await prisma.tlJobwork.findMany({ distinct: ['partyName'], select: { partyName: true } }).catch(() => [])).map((b) => b.partyName).filter((x): x is string => !!x);
  const s6 = await prisma.$queryRaw<{ challan_key: string | null; tab: string; move_date: Date | null }[]>(sql`SELECT challan_key, tab, move_date FROM lg_s6_movement`).catch(() => []);
  const s6Keys = new Set(s6.filter((r) => r.challan_key && r.move_date).map((r) => `${r.tab === 'OUT' ? 'OUT' : 'IN'}|${r.challan_key}|${r.move_date!.toISOString().slice(0, 10)}`));
  const pidCache = new Map<string, number | null>();
  const partyId = async (name: string) => {
    if (!pidCache.has(name)) pidCache.set(name, await resolveVendorByName(prisma, name).catch(() => null));
    return pidCache.get(name) ?? null;
  };

  const Rows: Record<string, unknown>[] = [];
  const Skipped: Record<string, unknown>[] = [];
  const Summary: Record<string, unknown>[] = [];
  let added = 0;
  for (const f of files) {
    const wb = XLSX.read(ctx.files[f.name], { type: 'buffer', cellDates: true });
    const sheets = wb.SheetNames.map((n) => ({ name: n, rows: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, defval: null, raw: true }) }));
    const { moves, skipped, sheetsRead } = readJwFile(sheets);
    for (const s of skipped) Skipped.push({ file: f.name, ...s });
    const c = { read: moves.length, add: 0, present: 0, inGate: 0, notJw: 0 };
    for (const m of moves) {
      const pid = await partyId(m.party);
      const p = pid ? pById.get(pid) : undefined;
      const kinds = p ? { types: p.partyTypes, vendorTypes: p.vendorTypes } : null;
      const cls = (m.dir === 'OUT' ? classifyOut : classifyIn)(m.party, m.description ?? '', kinds);
      const kind = cls.type === 'GI_OUT' || cls.type === 'GI_IN' ? 'GALV' : cls.type === 'JOB_OUT' || cls.type === 'JOB_IN' ? 'JOBWORK' : /galv|\bgi\b|hdg/i.test(m.process ?? '') ? 'GALV' : null;
      const billsJw = billParties.some((b) => sameParty(b, m.party));
      const row = { file: f.name, sheet: m.sheet, row: m.rowNo, dir: m.dir, date: m.date, challan: m.challanNo ?? '', party: m.party, partyId: pid ?? '', kg: m.kg, kind: kind ?? 'not known' };
      if (!kind && !billsJw) {
        c.notJw++;
        Skipped.push({ file: f.name, sheet: m.sheet, rowNo: m.rowNo, why: `Not a galvaniser / job-worker movement (${cls.why}) and the party has no Tally job-work bill`, text: `${m.party} ${m.description ?? ''}`.slice(0, 200) });
        continue;
      }
      if (f.source === 'GATE' && m.challanNo && s6Keys.has(`${m.dir}|${challanKey(m.challanNo)}|${m.date}`)) {
        c.inGate++;
        Rows.push({ action: 'already in the legacy store (lg_s6_movement)', ...row });
        continue;
      }
      const key = fileMoveKey(m);
      const done = await insertMove(prisma, f.source, key, m, pid, kind, f.name, dry ? null : user!.name);
      if (done === 'present') c.present++;
      else c.add++;
      Rows.push({ action: done === 'present' ? 'already loaded' : dry ? 'would add' : 'added', ...row });
    }
    added += c.add;
    Summary.push({ file: f.name, source: f.source === 'GATE' ? 'Gate sheet' : 'Server 242', sheets: sheetsRead.join(', ') || '–', 'rows read': c.read, [dry ? 'would add' : 'added']: c.add, 'already loaded': c.present, 'in legacy store': c.inGate, 'not job work': c.notJw, skipped: skipped.length });
  }

  // Re-run the legacy match so the new receipts link (one fit = "Auto - legacy match").
  if (!dry && user) {
    const { runJwLegacyMatch } = await import('@/modules/accounts/server/billMatch');
    const msg = await runJwLegacyMatch({ id: user.id, username: 'system', name: user.name, role: 'Admin' as never });
    Summary.push({ file: 'Legacy match re-run', source: msg });
    await prisma.editLog.create({ data: { tableName: 'jw_legacy_moves', recordId: 0, fieldName: 'load', oldValue: null, newValue: `${added} legacy job-work movements loaded; ${msg}`.slice(0, 4000), userId: user.id, userName: user.name } });
  } else Summary.push({ file: 'Legacy match re-run', source: 'runs after Apply' });
  return { Summary, Movements: Rows, Skipped };
}

async function insertMove(prisma: (typeof import('@/lib/prisma'))['prisma'], source: 'GATE' | 'SERVER', key: string, m: FileMove, partyId: number | null, kind: string | null, file: string, by: string | null): Promise<'present' | 'new'> {
  const exists = await prisma.$queryRaw<{ id: number }[]>(sql`SELECT id FROM jw_legacy_moves WHERE source = ${source} AND move_key = ${key}`);
  if (exists.length) return 'present';
  if (by === null) return 'new';
  await prisma.$executeRaw(sql`
    INSERT INTO jw_legacy_moves (source, move_key, direction, move_date, challan_no, party_raw, party_id, kind, kg, description, file_name, sheet, row_no, created_by_name)
    VALUES (${source}, ${key}, ${m.dir}, ${m.date}::date, ${m.challanNo}, ${m.party}, ${partyId}, ${kind}, ${m.kg}, ${m.description}, ${file}, ${m.sheet}, ${m.rowNo}, ${by})
    ON CONFLICT (source, move_key) DO NOTHING`);
  return 'new';
}
