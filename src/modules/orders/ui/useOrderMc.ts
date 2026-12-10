'use client';

import { useEffect, useState } from 'react';
import { orderMcAction } from '@/app/actions/mfgClearance';
import type { OrderMcView } from '@/lib/orders/mfgClearance';

/**
 * MCs of the orders a client planning screen shows: one server call per screen (re-read only when its set of orders
 * changes), never one per row. Returns an empty map while loading – McTag then shows nothing.
 */
export function useOrderMc(orderIds: (number | null | undefined)[]): Map<number, OrderMcView> {
  const key = [...new Set(orderIds.filter((x): x is number => typeof x === 'number' && x > 0))].sort((a, b) => a - b).join(',');
  const [map, setMap] = useState<Map<number, OrderMcView>>(new Map());
  useEffect(() => {
    if (!key) return;
    let live = true;
    void orderMcAction(key.split(',').map(Number)).then((r) => {
      if (live && r.success) setMap(new Map(Object.entries(r.data).map(([k, v]) => [Number(k), v])));
    });
    return () => {
      live = false;
    };
  }, [key]);
  return map;
}
