// Shared by the maintenance jobs (Admin page /admin/maintenance) and their command-line wrappers in scripts/.
import * as XLSX from 'xlsx';

/** One run of a job: dry run (writes nothing) or apply; files = uploaded / local inputs by file name. */
export interface JobCtx {
  apply: boolean;
  /** Required for apply: the name written as created_by_name on every row the run makes (used by Undo). */
  user: { id: number; name: string } | null;
  files: Record<string, Buffer>;
  /** Supplied backfill window start (YYYY-MM-DD). */
  from?: string;
  /** Jobs with `input` in JOBS: the text typed in the job's box, as typed (JSON or key=value; …). */
  inputText?: string;
  /** The same box parsed (src/lib/maintenance/jobInput.ts): JSON object, or key=value pairs as an object. */
  input?: Record<string, unknown> | null;
  /** Run no. (app_maintenance_runs.id). */
  runId?: number;
  /**
   * Stores a file in the run's report store (app_maintenance_run_files, downloaded from the Runs list) – e.g. the PDFs
   * of a drawing-pack dry run for review; nothing goes on an order.
   */
  saveFile?: (name: string, bytes: Buffer) => Promise<void>;
}

/** Report sheets; the first sheet "Summary" is shown on the page. */
export type JobReport = Record<string, Record<string, unknown>[]>;

export function reportBuffer(report: JobReport): Buffer {
  const wb = XLSX.utils.book_new();
  for (const [name, data] of Object.entries(report)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.length ? data : [{ note: 'none' }]), name.replace(/[:\\/?*[\]]/g, '-').slice(0, 31));
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function needUser(ctx: JobCtx): { id: number; name: string } | null {
  if (ctx.apply && !ctx.user) throw new Error('Apply needs the Admin user.');
  return ctx.user;
}
