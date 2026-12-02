import { calibratedInstrumentList } from '../server/lab';

/**
 * "Calibrated instruments" block for every test report / QA print (spec 7B): the approved, in-use instruments
 * of the Lab & Instruments master (F-09) in calibration on the report date. Server component – drop it into
 * any print page: <CalibratedInstrumentsBlock onDate="2026-12-02" />.
 */
export async function CalibratedInstrumentsBlock({ onDate, only }: { onDate?: string | null; only?: string[] }) {
  const all = await calibratedInstrumentList(onDate ?? undefined).catch(() => []);
  const want = only?.map((x) => x.trim().toUpperCase()).filter(Boolean);
  const rows = want?.length ? all.filter((r) => want.includes(r.instrumentNo.toUpperCase())) : all;
  const cell = 'border border-black px-1.5 py-0.5 align-top';
  return (
    <table className="mt-2 w-full border-collapse text-[10px]">
      <thead>
        <tr className="bg-gray-100">
          <th className={`${cell} text-left`} colSpan={7}>Calibrated instruments{onDate ? ` (in calibration on ${onDate})` : ''}</th>
        </tr>
        <tr className="bg-gray-100">
          {['Sl. No.', 'Instrument', 'ID no.', 'Make / serial', 'Range · LC', 'Calibrated', 'Due'].map((h) => (
            <th key={h} className={`${cell} text-left`}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && (
          <tr><td className={cell} colSpan={7}>No calibrated instrument on record for this date – TO BE ARRANGED.</td></tr>
        )}
        {rows.map((r) => (
          <tr key={r.instrumentNo}>
            <td className={cell}>{r.slNo ?? ''}</td>
            <td className={cell}>{r.name}</td>
            <td className={cell}>{r.instrumentNo}</td>
            <td className={cell}>{[r.make, r.makerSerial].filter(Boolean).join(' / ')}</td>
            <td className={cell}>{[r.rangeText, r.leastCount].filter(Boolean).join(' · ')}</td>
            <td className={cell}>{r.calibrationDate ?? ''}</td>
            <td className={cell}>{r.dueDate ?? ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
