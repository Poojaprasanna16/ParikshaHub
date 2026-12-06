import { describe, expect, it } from 'vitest';
import { indianName } from '../src/names';

describe('indianName', () => {
  it('is repeatable, varied, and accepted by the registration name rule', () => {
    const rule = /^\p{L}[\p{L} .'-]{1,99}$/u;
    const names = Array.from({ length: 2400 }, (_, i) => indianName(i));
    expect(names.every((n) => rule.test(n))).toBe(true);
    expect(indianName(7)).toBe(indianName(7));
    // 60 first names and 40 surnames give 2,400 different full names.
    expect(new Set(names).size).toBe(2400);
  });
});
