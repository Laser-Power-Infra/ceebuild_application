import type { AuthUser } from '@/lib/auth/server';
import type { Capability } from '@/lib/auth/permissions';
import type { FixModel } from '@/lib/fix/core';

/** What the user chose on the Fix screen. */
export type FixInput =
  | { kind: 'suggestion'; choice: string }
  | { kind: 'na'; reason: string | null }
  | { kind: 'map'; value: string }
  | { kind: 'note'; reason: string | null };

/** One list that uses the shared Fix screen (Puja 06-12-2026). */
export interface FixProvider {
  listKey: string;
  title: string;
  /** Any of these capabilities may fix rows of this list. */
  caps: Capability[];
  load(rowKey: string): Promise<FixModel | null>;
  apply(rowKey: string, input: FixInput, user: AuthUser): Promise<string>;
  /** Reverse the effect of a fix that was undone / rejected (AI review not OK, Admin reject, undo). targetRef = the undone fix's target. */
  onUndo?(rowKey: string, user: AuthUser, targetRef: string | null, action: string): Promise<void>;
}
