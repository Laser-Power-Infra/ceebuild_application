/**
 * Machine stages (Puja 05-12-2026): the "pick your machine" screen shows the machines grouped by function, the groups
 * in plant workflow order (left to right, arrows between; stacked on a phone). The order and names come from the
 * machine_stages master (Satya / Admin reorder it) – never from code. Pure.
 */

export interface StageRow {
  id: number;
  name: string;
  hiName: string | null;
  sortOrder: number;
}

export interface MachineLike {
  id: number;
  code: string;
  operation: string;
  sortOrder: number;
  /** machine_stages.id; null = not assigned. */
  stageId: number | null;
}

export type TileState = 'run' | 'idle' | 'down';

export interface StageGroup<M> {
  key: string;
  name: string;
  hiName: string | null;
  machines: M[];
  running: number;
  idle: number;
  down: number;
}

/**
 * Groups machines by their stage in the master's order. Machines with no stage go to a last "Not assigned" group.
 * No stage master yet (stages = null, before the migration): one group per machine operation, in the order the
 * operations first appear in the machine master.
 */
export function groupByStage<M extends MachineLike>(machines: M[], stages: StageRow[] | null, stateOf: (m: M) => TileState): StageGroup<M>[] {
  const ordered = [...machines].sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code, undefined, { numeric: true }));
  const groups: StageGroup<M>[] = [];
  const make = (key: string, name: string, hiName: string | null): StageGroup<M> => ({ key, name, hiName, machines: [], running: 0, idle: 0, down: 0 });
  const add = (g: StageGroup<M>, m: M) => {
    g.machines.push(m);
    const s = stateOf(m);
    if (s === 'run') g.running++;
    else if (s === 'down') g.down++;
    else g.idle++;
  };
  if (stages) {
    const byId = new Map<number, StageGroup<M>>();
    for (const s of [...stages].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))) {
      const g = make(`s${s.id}`, s.name, s.hiName);
      byId.set(s.id, g);
      groups.push(g);
    }
    const none = make('none', 'Not assigned', 'तय नहीं');
    for (const m of ordered) {
      const g = m.stageId != null ? byId.get(m.stageId) : undefined;
      add(g ?? none, m);
    }
    if (none.machines.length) groups.push(none);
    return groups.filter((g) => g.machines.length);
  }
  const byOp = new Map<string, StageGroup<M>>();
  for (const m of ordered) {
    const op = (m.operation || 'Other').trim().toUpperCase();
    let g = byOp.get(op);
    if (!g) {
      g = make(`op${op}`, op.charAt(0) + op.slice(1).toLowerCase(), null);
      byOp.set(op, g);
      groups.push(g);
    }
    add(g, m);
  }
  return groups;
}

/** Header text of a stage, e.g. "Punching (9) – 1 running, 3 down". */
export function stageHeader(g: Pick<StageGroup<unknown>, 'name' | 'machines' | 'running' | 'down' | 'idle'>, label: (en: string, hi: string) => string = (en) => en, hiName?: string | null): string {
  const parts = [g.running ? `${g.running} ${label('running', 'चालू')}` : '', g.down ? `${g.down} ${label('down', 'ख़राब')}` : ''].filter(Boolean);
  const name = label(g.name, hiName || g.name);
  return `${name} (${g.machines.length})${parts.length ? ` – ${parts.join(', ')}` : ` – ${label('all idle', 'सब बंद')}`}`;
}

/** New order after moving one stage up (-1) or down (+1); returns [id, sortOrder] pairs 1..n. */
export function moveStage(stages: StageRow[], id: number, dir: -1 | 1): [number, number][] {
  const list = [...stages].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const i = list.findIndex((s) => s.id === id);
  const j = i + dir;
  if (i >= 0 && j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
  return list.map((s, k) => [s.id, k + 1]);
}
