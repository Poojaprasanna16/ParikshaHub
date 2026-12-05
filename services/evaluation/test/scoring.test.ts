import { describe, expect, it } from 'vitest';
import { CorruptImage, encodeSheet, generateSheet, readSheet } from '@ph/shared';
import { explainChange, score } from '../src/scoring';

describe('marking rules', () => {
  const key = [{ accept: ['A'] }, { accept: ['A'] }, { accept: ['A'] }, { accept: ['A', 'C'] }, { accept: ['A'], dropped: true }];

  it('gives +1, -0.25, 0, any accepted answer, and a mark to everyone for a dropped question', () => {
    expect(score('AB-C-', key)).toEqual({ correct: 2, wrong: 1, raw: '2.75' });
    expect(score('----B', key)).toEqual({ correct: 0, wrong: 0, raw: '1.00' });
    expect(score('*----', key).wrong).toBe(1);
  });

  it('explains only the questions whose rule changed', () => {
    const after = [{ accept: ['B'] }, key[1]!, key[2]!, key[3]!, key[4]!];
    expect(explainChange('AB-C-', key, after)).toEqual([
      { question: 1, yourAnswer: 'A', reason: 'accepted answers changed from A to B', marksBefore: 1, marksAfter: -0.25 },
    ]);
  });
});

describe('sheet reader', () => {
  const sheet = generateSheet(1, 5);

  it('reads back what was marked', () => {
    expect(readSheet(encodeSheet(sheet))).toEqual(sheet);
  });

  it('hands a smudged sheet to a person', () => {
    expect(readSheet(encodeSheet(sheet, { smudged: true })).answers).toBeUndefined();
  });

  it('rejects a damaged file', () => {
    const image = encodeSheet(sheet);
    expect(() => readSheet(image.subarray(0, image.length - 1))).toThrow(CorruptImage);
    expect(() => readSheet(Buffer.from('not an image'))).toThrow(CorruptImage);
  });
});
