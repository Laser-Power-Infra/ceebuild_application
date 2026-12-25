import { pageRequires } from '@/lib/useCanEdit';
import { listInstructions } from '@/modules/instructions/server/tracker';

export const metadata = { title: "Puja's instructions · Ceebuild" };
export const dynamic = 'force-dynamic';

const LABEL: Record<string, string> = { BLOCKED: 'Blocked', IN_PROGRESS: 'In progress', PENDING: 'Pending', DONE: 'Done' };
const TONE: Record<string, string> = { BLOCKED: 'text-red-700', IN_PROGRESS: 'text-amber-700', PENDING: 'text-amber-700', DONE: 'text-green-700' };

export default async function Page() {
  await pageRequires('users.manage');
  const rows = await listInstructions();
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-semibold">Puja&apos;s instructions</h1>
      <p className="text-sm text-gray-600">
        Pending {count('PENDING') + count('IN_PROGRESS')} · Blocked {count('BLOCKED')} · Done {count('DONE')} – re-checked every 30 min (job puja-instructions); daily WhatsApp summary after 19:00.
      </p>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-gray-500"><th className="py-1">Given</th><th>Instruction</th><th>Area</th><th>Owner</th><th>Status</th><th>Needs / evidence</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t align-top">
              <td className="py-1 whitespace-nowrap">{new Date(r.given_on).toISOString().slice(0, 10)}</td>
              <td>{r.text}</td>
              <td>{r.area ?? ''}</td>
              <td>{r.owner ?? ''}</td>
              <td className={TONE[r.status] ?? ''}>{LABEL[r.status] ?? r.status}</td>
              <td className="text-gray-600">{r.blocked_on ?? (r.evidence_ref ? `${r.evidence_kind}: ${r.evidence_ref}` : '')}{r.note ? ` · ${r.note}` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
