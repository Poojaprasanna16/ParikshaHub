import { request } from '../../lib/api';

export interface Me {
  applicationNo: string;
  name: string;
  dateOfBirth: string;
  phone: string;
  email?: string | null;
  feeStatus: 'not_applied' | 'unpaid' | 'paid' | 'waived';
  /** Null until the person applies for the exam. */
  category: string | null;
  districtPreferences: number[] | null;
  needsGroundFloor: boolean | null;
  needsScribe: boolean | null;
  appliedAt: string | null;
}

export interface Card {
  state: 'not-confirmed' | 'awaiting-allocation' | 'generating' | 'ready';
  version?: number;
  centre?: number;
  district?: number;
  shift?: string;
  seat?: number;
  centreName?: string;
  districtName?: string;
  hasPhoto?: boolean;
  /** A test card made by staff. Not valid for the exam. */
  trial?: boolean;
}

export interface Marks {
  published: boolean;
  applicationNo?: string;
  shift?: number;
  marks?: { keyVersion: number; raw: number; correct: number; wrong: number; normalised: number; normalisationVersion: number }[];
  changes?: {
    fromKeyVersion: number;
    toKeyVersion: number;
    questions: { question: number; yourAnswer: string; reason: string; marksBefore: number; marksAfter: number }[];
  }[];
}

export interface ResultEntry {
  revision: number;
  publishedAt: string;
  reason: string;
  rank: number;
  normalised: number;
  raw: number;
  correct: number;
  wrong: number;
  shift: number;
  keyVersion: number;
  normalisationVersion: number;
}

/** From the results service: still answers when scoring is stopped. */
export interface ResultLookup {
  published: boolean;
  found?: boolean;
  applicationNo?: string;
  current?: ResultEntry;
  history?: ResultEntry[];
}

export const getResult = () => request<ResultLookup>('/results/me/results/live', { as: 'applicant' });

export const getMe = () => request<Me>('/application/applications/me', { as: 'applicant' });
export const getCard = () => request<Card>('/examops/me/admit-card', { as: 'applicant' });
export const getMarks = () => request<Marks>('/evaluation/me/marks/live', { as: 'applicant' });
