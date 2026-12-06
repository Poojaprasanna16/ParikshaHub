import { request } from '../../lib/api';

export interface Me {
  applicationNo: string;
  name: string;
  dateOfBirth: string;
  phone: string;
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
  hasPhoto?: boolean;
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

export const getMe = () => request<Me>('/application/applications/me', { as: 'applicant' });
export const getCard = () => request<Card>('/examops/me/admit-card', { as: 'applicant' });
export const getMarks = () => request<Marks>('/evaluation/me/marks/live', { as: 'applicant' });
