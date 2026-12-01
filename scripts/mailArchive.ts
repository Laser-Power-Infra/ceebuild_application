export {};
// Direct read of the MySQL mail archive (`threads`) for local scripts, with the Match Emails Portal
// backend's .env and mysql2 (the app itself reads it through the portal API, src/lib/mailDb.ts).
//   MAIL_PORTAL_DIR overrides the portal folder.
import fs from 'fs';
import { createRequire } from 'node:module';
import type { ArchiveThreadInput } from '../src/modules/orderMails/server';

const req = createRequire(import.meta.url);
const PORTAL = process.env.MAIL_PORTAL_DIR || 'C:/Users/Niloy Paul/Desktop/ALL PROJECT/Match Emails Portal/Backend';

type Conn = { query: (sql: string, params?: unknown[]) => Promise<[unknown[]]>; end: () => Promise<void> };

export async function archiveConnection(): Promise<Conn> {
  const mysql = req(PORTAL + '/node_modules/mysql2/promise');
  const env: Record<string, string> = {};
  for (const l of fs.readFileSync(PORTAL + '/.env', 'utf8').split(/\r?\n/)) {
    const m = l.match(/^([A-Z_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return mysql.createConnection({ host: env.DB_HOST, port: +env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME || 'defaultdb' });
}

export const THREAD_COLS = `thread_id, date, sender, to_details, cc_details, subject, msg_count, LEFT(body, 60000) body, attach_names`;

interface Row {
  thread_id: string;
  date: Date | string | null;
  sender: string | null;
  to_details: string | null;
  cc_details: string | null;
  subject: string | null;
  msg_count: number | null;
  body: string | null;
  attach_names: string | null;
}

export const toInput = (r: Row): ArchiveThreadInput => ({
  threadId: r.thread_id,
  subject: r.subject,
  sender: r.sender,
  to: r.to_details,
  cc: r.cc_details,
  date: r.date,
  msgCount: r.msg_count,
  text: `${r.body ?? ''}\n${r.attach_names ?? ''}`,
});

export async function queryThreads(c: Conn, where: string, params: unknown[]): Promise<ArchiveThreadInput[]> {
  const [rows] = await c.query(`SELECT ${THREAD_COLS} FROM threads WHERE ${where}`, params);
  return (rows as Row[]).map(toInput);
}
