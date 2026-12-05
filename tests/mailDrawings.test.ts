import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawingLinkContext } from '../src/lib/drawingmap/mailLinks';
import { driveLinksIn } from '../src/lib/registers/mailCopies';

// PO .../112: the SBPDCL-approved GTP & drawings came as a Drive link in the mail text (user 05-12-2026).
test('drive link next to "approved GTP & Drawings" is a drawing link; a plain invoice link is not', () => {
  const mail = 'please find below the link to the SBPDCL-approved GTP & Drawings of GI Fabrication Items ...:\n\nhttps://drive.google.com/file/d/1vODUsbWEbCrtiVNh1EcV_60w6JcREeF8/view?usp=drivesdk\n\nThe same pre-approved GTP may kindly be referred';
  const links = driveLinksIn(mail);
  assert.equal(links.length, 1);
  assert.equal(links[0].id, '1vODUsbWEbCrtiVNh1EcV_60w6JcREeF8');
  assert.equal(drawingLinkContext(mail, links[0].url), true);
  const inv = 'Invoice copy for the dispatch today: https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view thanks';
  assert.equal(drawingLinkContext(inv, driveLinksIn(inv)[0].url), false);
});
