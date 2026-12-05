// The simulated answer sheet: a real greyscale image (PGM) with one row of four
// bubbles per question, and the candidate number and shift printed in the header
// (standing in for a barcode). The hub simulator writes it; the reader reads it.
import { createHash } from 'node:crypto';

export const QUESTIONS = 150;
export const OPTIONS = ['A', 'B', 'C', 'D'] as const;
const CELL = 4;
const WIDTH = OPTIONS.length * CELL;
const HEIGHT = QUESTIONS * CELL;

/** One character per question: A to D, "-" blank, "*" more than one bubble. */
export type Answers = string;

export interface Sheet {
  applicationNo: string;
  shift: number;
  answers: Answers;
}

export function encodeSheet(sheet: Sheet, options: { smudged?: boolean } = {}): Buffer {
  const pixels = Buffer.alloc(WIDTH * HEIGHT, 240);
  const fill = (q: number, option: number, shade: number) => {
    for (let y = 0; y < CELL; y++) pixels.fill(shade, (q * CELL + y) * WIDTH + option * CELL, (q * CELL + y) * WIDTH + (option + 1) * CELL);
  };
  [...sheet.answers].forEach((answer, q) => {
    if (answer === '*') [0, 1].forEach((o) => fill(q, o, 20));
    else if (answer !== '-') fill(q, OPTIONS.indexOf(answer as 'A'), 20);
  });
  // A half-erased mark the machine cannot judge.
  if (options.smudged) fill(0, 3, 130);
  const header = `P5\n# sheet ${sheet.applicationNo} ${sheet.shift}\n${WIDTH} ${HEIGHT}\n255\n`;
  return Buffer.concat([Buffer.from(header), pixels]);
}

export class CorruptImage extends Error {}

/** `answers` is undefined when a person has to look at the sheet. Throws on a damaged file. */
export function readSheet(image: Buffer): { applicationNo: string; shift: number; answers?: Answers } {
  const match = /^P5\n# sheet (\S+) ([123])\n(\d+) (\d+)\n255\n/.exec(image.subarray(0, 100).toString('latin1'));
  if (!match || Number(match[3]) !== WIDTH || Number(match[4]) !== HEIGHT) throw new CorruptImage('not a readable sheet image');
  const [header, applicationNo, shift] = match;
  const pixels = image.subarray(header.length);
  if (pixels.length !== WIDTH * HEIGHT) throw new CorruptImage('image is truncated');

  let answers = '';
  let unsure = false;
  for (let q = 0; q < QUESTIONS; q++) {
    const marked: string[] = [];
    OPTIONS.forEach((letter, o) => {
      let total = 0;
      for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) total += pixels[(q * CELL + y) * WIDTH + o * CELL + x]!;
      const darkness = total / (CELL * CELL);
      if (darkness < 80) marked.push(letter);
      else if (darkness < 180) unsure = true;
    });
    answers += marked.length === 0 ? '-' : marked.length === 1 ? marked[0] : '*';
  }
  return { applicationNo: applicationNo!, shift: Number(shift), answers: unsure ? undefined : answers };
}

/** Deterministic sheet for a seed and position, so a test can recompute every expected mark. */
export function generateSheet(seed: number, index: number): Sheet {
  const bytes: number[] = [];
  for (let block = 0; bytes.length < QUESTIONS; block++) bytes.push(...createHash('sha256').update(`${seed}:${index}:${block}`).digest());
  const answers = bytes
    .slice(0, QUESTIONS)
    .map((b) => (b < 20 ? '-' : OPTIONS[b % 4]))
    .join('');
  return { applicationNo: `SH${seed}-${String(index).padStart(6, '0')}`, shift: (index % 3) + 1, answers };
}
