/**
 * Assets & maintenance tiles (/assets) and the lists behind them (Puja 06-12-2026 tile rule): the page tiles and the
 * drill-down lists read these same functions, so a list always adds up to its tile. Pure.
 */

export type MachineTone = 'green' | 'red' | 'amber' | 'grey';

export interface AssetMachine {
  code: string;
  active: boolean;
  machineStatus: string | null;
}
export interface AssetTicket {
  machine: string;
  status: string;
}
export interface AssetInstrument {
  active: boolean;
  trigger: { state: string };
}

/** Machine status from the master + the open breakdown tickets ("Breakdown" wins over the master status). */
export function machineState(code: string, machineStatus: string | null, active: boolean, downCodes: Set<string>): [MachineTone, string] {
  if (!active) return ['grey', 'Inactive'];
  if (downCodes.has(code)) return ['red', 'Breakdown'];
  if (machineStatus === 'Not working') return ['red', 'Not working'];
  if (machineStatus === 'To confirm' || !machineStatus) return ['amber', 'To confirm'];
  return ['green', 'Working'];
}

/** The records behind each /assets tile. */
export function assetTiles<M extends AssetMachine, T extends AssetTicket, I extends AssetInstrument>(machines: M[], tickets: T[], instruments: I[]) {
  const openTickets = tickets.filter((t) => t.status !== 'CLOSED');
  const downCodes = new Set(openTickets.map((t) => t.machine));
  const active = machines.filter((m) => m.active).map((m) => ({ ...m, state: machineState(m.code, m.machineStatus, true, downCodes) }));
  return {
    downCodes,
    /** "Machines" tile = active machines; the chip = working ones. */
    active,
    working: active.filter((m) => m.state[0] === 'green'),
    /** "Down" = active machines on breakdown or "Not working". */
    down: active.filter((m) => m.state[0] === 'red'),
    instOverdue: instruments.filter((i) => i.active && i.trigger.state === 'OVERDUE'),
    openTickets,
  };
}
