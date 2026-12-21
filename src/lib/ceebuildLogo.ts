import 'server-only';
import fs from 'fs';
import path from 'path';

let cache: Uint8Array | null | undefined;

// Prints and PDFs carry only the Ceebuild logo, never a client's or a group company's (Puja) – tests/printLogo.test.ts.
/** public/ceebuild-logo.png (the logo used on the login page, QA forms and assembly drawings); null when missing. */
export function ceebuildLogoPng(): Uint8Array | null {
  if (cache === undefined) {
    try {
      cache = new Uint8Array(fs.readFileSync(path.join(process.cwd(), 'public', 'ceebuild-logo.png')));
    } catch {
      cache = null;
    }
  }
  return cache;
}
