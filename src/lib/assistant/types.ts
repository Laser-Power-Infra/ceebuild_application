/** Shapes shared by the Ask Ceebuild server and panel. */

export interface AnswerSource {
  label: string;
  link: string | null;
  /** ISO time the data is as of (live query time, Tally as-on date, document date). */
  dataTime: string | null;
}

/** Answer of one fixed guided query (also the AI tool result). */
export interface GuidedAnswer {
  key: string;
  title: string;
  summary: string;
  columns: string[];
  rows: (string | number | null)[][];
  /** More rows exist than shown. */
  more: number;
  source: AnswerSource;
}

export interface ChatMessageView {
  id: number;
  sender: 'USER' | 'ASSISTANT';
  mode: string;
  text: string;
  answers: GuidedAnswer[];
  sources: AnswerSource[];
  dataTime: string | null;
  answered: boolean;
  /** Guided search: buttons to pick from (question key + search, or guide / FAQ id). */
  choices?: { kind: 'QUESTION' | 'GUIDE' | 'FAQ'; key?: string; id?: number; search?: string; label: string }[];
  createdAt: string;
}

export const fmtTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '–';
