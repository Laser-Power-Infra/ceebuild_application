'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { assertCan } from '@/lib/useCanEdit';
import { offerPanel, releaseHeldOffer, setDocketHold, setOfferAutoSend, setOfferEmail, setPartyHold } from '@/modules/offer/server/send';

// Offer auto-send (Puja 01-12-2026): docket panel, Hold for Puja (docket / party), party mail, global switch.

export async function offerPanelAction(docketId: unknown) {
  return read(async () => (await assertCan('costing.view'), offerPanel(toId(docketId, 'docket'))));
}

export async function setDocketOfferHoldAction(docketId: unknown, hold: unknown, reason: unknown) {
  return write((user) => setDocketHold(toId(docketId, 'docket'), hold === true, String(reason ?? ''), user), { roles: ADMIN_ROLES });
}

export async function setPartyOfferHoldAction(partyName: unknown, hold: unknown, reason: unknown) {
  return write((user) => setPartyHold(String(partyName ?? ''), hold === true, String(reason ?? ''), user), { roles: ADMIN_ROLES });
}

export async function setOfferEmailAction(docketId: unknown, email: unknown) {
  return write((user) => setOfferEmail(toId(docketId, 'docket'), String(email ?? '').slice(0, 500), user));
}

export async function setOfferAutoSendAction(on: unknown) {
  return write((user) => setOfferAutoSend(on === true, user), { roles: ADMIN_ROLES });
}

export async function releaseHeldOfferAction(docketId: unknown) {
  return write((user) => releaseHeldOffer(toId(docketId, 'docket'), user), { roles: ADMIN_ROLES });
}
