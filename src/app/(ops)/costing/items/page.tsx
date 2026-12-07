import { isAdminRole } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import Link from 'next/link';
import { currentRole } from '@/lib/useCanEdit';
import { Badge, card, td, th } from '@/modules/costing/ui/shared';
import { candidateBoms, itemSettings, listBomItems } from '@/modules/itemMaster/server/items';
import { AddBomItemForm, SettingField } from '@/modules/itemMaster/ui/forms';

export const metadata = { title: 'Item / BOM master · Ceebuild' };
export const dynamic = 'force-dynamic';

/**
 * Item / BOM master (Puja's enquiries/admin mail 01-12-2026 §6): a BOM is made once per item and enters
 * the master with an item code; duplicates are blocked and likely matches shown; the master BOM is revised
 * only from an approved drawing / approved revision.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const [items, cands, role, s] = await Promise.all([listBomItems(q ?? null), candidateBoms(), currentRole(), itemSettings()]);
  const editor = can(role, 'costing.edit');
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Item / BOM master</h1>
        <p className="text-xs text-slate-700">
          One BOM per item, with an item code. A confirmed docket BOM enters here once; a likely duplicate is shown instead. The master BOM changes only from an approved drawing or an approved revision (Rev n with the
          approval ref and the change comparison); factory modifications never change it, and running orders stay on their revision unless Puja moves them.
        </p>
      </div>
      <form className="flex gap-2" action="/costing/items">
        <input name="q" defaultValue={q ?? ''} placeholder="Search code, name, utility" className="h-8 w-72 rounded border border-slate-300 px-2 text-[13px]" />
        <button className="rounded border border-slate-300 bg-white px-3 text-[12px] font-semibold">Search</button>
      </form>
      <section className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[1000px] border-collapse">
          <thead>
            <tr>
              {['Item code', 'Name', 'Type', 'Utility', 'State', 'Finish', 'Rev', 'Drawing', 'Approval ref', 'Wt/set kg', 'Lines', 'Used on'].map((h) => (
                <th key={h} className={th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td colSpan={12} className={`${td} py-6 text-center text-slate-700`}>No item in the master yet – add confirmed BOMs below.</td>
              </tr>
            )}
            {items.map((i) => (
              <tr key={i.id}>
                <td className={`${td} font-semibold`}>
                  <Link className="text-blue-800 hover:underline" href={`/costing/items/${i.id}`}>{i.itemCode}</Link>
                </td>
                <td className={td}>{i.name}</td>
                <td className={td}>{i.itemType ?? '–'}</td>
                <td className={td}>{i.utility ?? '–'}</td>
                <td className={td}>{i.state ?? '–'}</td>
                <td className={td}>{i.finish ?? '–'}</td>
                <td className={td}>{i.revNo !== null ? `Rev ${i.revNo}` : '–'}</td>
                <td className={td}>{i.drawingRef ?? '–'}</td>
                <td className={td}>{i.approvalRef ?? '–'}</td>
                <td className={td}>{i.setWtKg ?? '–'}</td>
                <td className={td}>{i.lineCount}</td>
                <td className={td}>{i.uses} item(s)</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {editor && (
        <section className={`${card} overflow-x-auto p-0`}>
          <h2 className="px-3 pt-3 text-sm font-semibold text-slate-900">Confirmed BOMs not in the master ({cands.length})</h2>
          <table className="mt-2 w-full min-w-[1000px] border-collapse">
            <thead>
              <tr>
                {['BOM', 'Docket', 'Item', 'Drawing', 'Finish', 'Lines', 'Add to master'].map((h) => (
                  <th key={h} className={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cands.map((c) => (
                <tr key={c.bomId}>
                  <td className={td}>
                    <Link className="text-blue-800 hover:underline" href={`/costing/${c.itemId}`}>#{c.bomId}</Link>
                  </td>
                  <td className={td}>{c.docketNo ?? '–'}</td>
                  <td className={td}>{c.partyName ?? c.name}</td>
                  <td className={td}>{c.drawingRef ?? <Badge tone="slate">enquiry / typed</Badge>}</td>
                  <td className={td}>{c.finish ?? '–'}</td>
                  <td className={td}>{c.lines}</td>
                  <td className={td}>
                    <AddBomItemForm bomId={c.bomId} defaultName={c.name} defaultType={c.structureType} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {isAdminRole(role) && (
        <section className={card}>
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Settings (Admin)</h2>
          <div className="flex flex-col gap-1">
            <SettingField field="itemCodePrefix" label="Item code prefix" value={s.itemCodePrefix} />
            <SettingField field="itemCodeDigits" label="Item code digits" value={String(s.itemCodeDigits)} />
            <SettingField field="likelyMatchPct" label="Likely match – name similarity %" value={String(s.likelyMatchPct)} />
            <SettingField field="likelyWtPct" label="Likely match – set weight within %" value={String(s.likelyWtPct)} />
            <SettingField field="optionWtDiffPct" label="Enquiry option – weight difference shown above %" value={String(s.optionWtDiffPct)} />
            <SettingField field="enquiryDriveEnabled" label="Drive folder per enquiry (true / false)" value={String(s.enquiryDriveEnabled)} />
            <SettingField field="enquiryDriveRoot" label="Drive root folder for enquiries" value={s.enquiryDriveRoot} />
            <SettingField field="laserGroupName" label="Party group value meaning Laser" value={s.laserGroupName} />
            <SettingField field="laserEmailDomains" label="Laser mail domains (comma list)" value={s.laserEmailDomains} />
          </div>
        </section>
      )}
    </div>
  );
}
