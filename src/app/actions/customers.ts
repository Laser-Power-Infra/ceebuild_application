'use server';

import { read, write, toId } from '@/lib/actionResult';
import { ADMIN_ROLES } from '@/lib/auth/server';
import { rolesWith } from '@/lib/auth/permissions';
import { assertCan } from '@/lib/useCanEdit';
import { addContact, customerLinks, linkCustomers, listCustomers, saveCustomer, setContactActive } from '@/modules/vendor/server/customers';

// Customer master (Puja 01-12-2026, item 21): view dockets.view; edit dockets.edit (office); linking Admin.
export async function listCustomersAction() {
  return read(async () => {
    await assertCan('dockets.view');
    return listCustomers();
  });
}
export async function customerLinksAction(id: unknown) {
  return read(async () => {
    await assertCan('dockets.view');
    return customerLinks(toId(id, 'customer'));
  });
}
export async function saveCustomerAction(id: unknown, input: unknown) {
  return write((user) => saveCustomer(id === null || id === undefined || id === '' ? null : toId(id, 'customer'), input, user), { roles: rolesWith('dockets.edit') });
}
export async function addContactAction(id: unknown, input: unknown) {
  return write((user) => addContact(toId(id, 'customer'), input, user), { roles: rolesWith('dockets.edit') });
}
export async function setContactActiveAction(id: unknown, active: unknown) {
  return write((user) => setContactActive(toId(id, 'contact'), active === true, user), { roles: rolesWith('dockets.edit') });
}
export async function linkCustomersAction(create: unknown) {
  return write((user) => linkCustomers(create === true, user), { roles: ADMIN_ROLES });
}
