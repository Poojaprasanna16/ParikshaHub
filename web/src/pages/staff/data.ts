import { request } from '../../lib/api';

export const staff = <T = any>(path: string, body?: unknown, method?: string) => request<T>(path, { as: 'staff', body, method });

export const OPTIONS = ['A', 'B', 'C', 'D'];
export interface Question {
  accept: string[];
  dropped?: boolean;
}
export type Key = Record<'1' | '2' | '3', Question[]>;

const pick = (n: number) => Math.floor(Math.random() * n);

/** Demo only: real keys come from the subject experts. */
export function randomKey(): Key {
  const paper = () => Array.from({ length: 150 }, () => ({ accept: [OPTIONS[pick(4)]!] }));
  return { '1': paper(), '2': paper(), '3': paper() };
}

/** Demo revision: three answers change and one question is dropped. */
export function reviseKey(key: Key): Key {
  const next = structuredClone(key);
  const other = (q: Question) => OPTIONS.find((o) => !q.accept.includes(o)) ?? 'A';
  const at = pick(140);
  next['1'][at] = { accept: [other(next['1'][at]!)] };
  next['1'][at + 1] = { accept: [...next['1'][at + 1]!.accept, other(next['1'][at + 1]!)] };
  next['2'][at] = { accept: [other(next['2'][at]!)] };
  next['3'][at] = { ...next['3'][at]!, dropped: true };
  return next;
}
