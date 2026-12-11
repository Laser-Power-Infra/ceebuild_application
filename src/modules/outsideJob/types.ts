// Client-safe types of the outside job-work card and the square bar keyway bin (Puja 01-12-2026). No money.

export interface ProcessRow {
  code: string;
  label: string;
  checkLabel: string;
  defaultPartyId: number | null;
  defaultPartyName: string | null;
  defaultContact: string | null;
  leadDays: number;
  active: boolean;
}

export interface ChallanMoveView {
  lineId: number;
  challanId: number;
  challanNo: string;
  direction: string;
  date: string;
  partyRef: string | null;
  qty: number;
  qtyRejected: number;
  checkOk: boolean | null;
  checkedBy: string | null;
  checkedAt: string | null;
  checkNote: string | null;
}

export interface OutsideCardView {
  id: number;
  cardNo: string;
  process: string;
  processLabel: string;
  checkLabel: string;
  partyId: number | null;
  partyName: string;
  contactPerson: string | null;
  orderId: number;
  poNumber: string;
  markNo: string;
  prodCardNo: string | null;
  partDrawingFileId: number | null;
  sectionLabel: string | null;
  cutLengthMm: number | null;
  threadSize: string | null;
  threadPitchMm: number | null;
  threadLengthMm: number | null;
  qty: number;
  /** Pieces cut so far on the production card line (null = card not linked to a production card). */
  cut: number | null;
  requiredBy: string | null;
  status: string;
  stage: string;
  overdue: boolean;
  sent: number;
  received: number;
  withParty: number;
  toSend: number;
  toCheck: number;
  cleared: number;
  rejected: number;
  remarks: string | null;
  createdBy: string | null;
  createdAt: string;
  moves: ChallanMoveView[];
}

export interface PartyBalance {
  partyName: string;
  process: string;
  cards: number;
  withParty: number;
  toCheck: number;
  overdue: number;
}

export interface MarkOutsideRow {
  markNo: string;
  description: string | null;
  sectionKey: string | null;
  lengthMm: number | null;
  qty: number;
  detected: boolean;
  /** Override: null = automatic. */
  override: boolean | null;
  needed: boolean;
  threadSize: string | null;
  threadPitchMm: number | null;
  threadLengthMm: number | null;
  note: string | null;
}

export interface BinRow {
  sectionKey: string;
  sectionLabel: string;
  pieces: number;
  kg: number;
}

export interface BinMoveView {
  id: number;
  at: string;
  direction: string;
  sectionKey: string;
  sectionLabel: string | null;
  lengthMm: number | null;
  pieces: number;
  kg: number | null;
  source: string;
  ref: string | null;
  challanNo: string | null;
  by: string | null;
}

export interface KeywayBin {
  label: string;
  partyName: string | null;
  rows: BinRow[];
  totalPieces: number;
  totalKg: number;
  moves: BinMoveView[];
}

export interface ChallanView {
  id: number;
  challanNo: string;
  kind: string;
  direction: string;
  date: string;
  partyName: string;
  partyRef: string | null;
  vehicleNo: string | null;
  remarks: string | null;
  createdBy: string | null;
  lines: { cardNo: string | null; /** Rule 241: printed as WO-<orderId>. */ orderId: number | null; poNumber: string | null; markNo: string | null; description: string; qty: number; kg: number | null }[];
}
