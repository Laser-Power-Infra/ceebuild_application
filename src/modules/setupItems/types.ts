import type { SetupStatus } from '@/lib/setupItems';

/** One M-list row as shown on "Pending setup (M-list)". Client-safe. */
export interface SetupItemView {
  id: number;
  code: string;
  parentCode: string | null;
  kind: string;
  area: string | null;
  title: string;
  currentState: string | null;
  required: string | null;
  owner: string | null;
  priority: string | null;
  storedStatus: string;
  statusManual: boolean;
  /** Effective status: manual if set by a user, else the app's auto check, else stored. */
  status: SetupStatus;
  autoStatus: SetupStatus | null;
  autoNote: string | null;
  targetDate: string | null;
  requestedOn: string | null;
  details: Record<string, unknown> | null;
  remarks: string | null;
  updatedByName: string | null;
  updatedAt: string;
}
