'use server';

import { read, write, toId } from '@/lib/actionResult';
import { addThreadByLink, listOrderMailThreads, updateOrderMailThread } from '@/modules/orderMails/server';

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** Order -> Mail threads list. */
export async function getOrderMailThreadsAction(orderId: unknown, includeRemoved?: unknown) {
  return read(() => listOrderMailThreads(toId(orderId, 'order'), !!includeRemoved));
}

/** Paste a Gmail link -> thread added to the order. */
export async function addOrderMailThreadAction(orderId: unknown, input: unknown) {
  const i = obj(input);
  return write((user) => addThreadByLink(toId(orderId, 'order'), { link: i.link, category: i.category, note: i.note }, user));
}

/** Category / note / no reply needed / remove / restore. */
export async function updateOrderMailThreadAction(id: unknown, input: unknown) {
  const i = obj(input);
  return write((user) => updateOrderMailThread(toId(id, 'thread'), { category: i.category, note: i.note, noReply: i.noReply, removed: i.removed }, user));
}
