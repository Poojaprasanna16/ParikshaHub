import { request } from '../../lib/api';

export interface Me {
  applicationNo: string;
  name: string;
  dateOfBirth: string;
  phone: string;
  category: string;
  feeStatus: 'unpaid' | 'paid' | 'waived';
  districtPreferences: number[];
  needsGroundFloor: boolean;
  needsScribe: boolean;
  appliedAt: string;
}

export interface Card {
  state: 'not-confirmed' | 'awaiting-allocation' | 'generating' | 'ready';
  version?: number;
  centre?: number;
  district?: number;
  shift?: string;
  seat?: number;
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
