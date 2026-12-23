/**
 * First store that has the file, asked in the order given (a store that is not set up = false / null, skipped).
 * `failed` = a store could not be read, so "no file" may be an outage, not a missing file (Puja 23-12-2026: saved
 * drawings showed "File missing – upload again" while the file store could not be reached).
 */
export async function firstStored<T>(
  reads: (false | null | (() => Promise<T | null>))[],
  onFail: (index: number, e: unknown) => void = () => undefined,
): Promise<{ file: T | null; failed: boolean }> {
  let failed = false;
  for (let i = 0; i < reads.length; i++) {
    const read = reads[i];
    if (!read) continue;
    try {
      const file = await read();
      if (file) return { file, failed };
    } catch (e) {
      failed = true;
      onFail(i, e);
    }
  }
  return { file: null, failed };
}
