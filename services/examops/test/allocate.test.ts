import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allocate, NotEnoughSeats, SHIFTS, type Candidate, type Centre } from '../src/allocate';
import { demoCentres } from '../src/demo-data';

const centre: fc.Arbitrary<Omit<Centre, 'id'>> = fc
  .record({ district: fc.integer({ min: 1, max: 4 }), seats: fc.integer({ min: 1, max: 8 }), ground: fc.nat(8) })
  .map(({ district, seats, ground }) => ({ district, seats, groundSeats: Math.min(ground, seats) }));

const candidate = fc.record({
  appliedAt: fc.integer({ min: 0, max: 5 }), // many ties on purpose
  preferences: fc.tuple(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 5 })),
  needsGroundFloor: fc.boolean(),
});

const world = fc.record({
  centres: fc.array(centre, { minLength: 1, maxLength: 6 }).map((cs) => cs.map((c, i) => ({ ...c, id: i + 1 }))),
  candidates: fc
    .array(candidate, { maxLength: 80 })
    .map((cs): Candidate[] => cs.map((c, i) => ({ ...c, applicantId: `id${i}`, applicationNo: `A${i}` }))),
});

describe('allocation, on random centres and candidates', () => {
  it('never overfills, seats each candidate once, meets ground-floor needs, and fails only when it must', () => {
    fc.assert(
      fc.property(world, ({ centres, candidates }) => {
        const total = centres.reduce((n, c) => n + c.seats, 0) * SHIFTS.length;
        const ground = centres.reduce((n, c) => n + c.groundSeats, 0) * SHIFTS.length;
        const needGround = candidates.filter((c) => c.needsGroundFloor).length;
        const possible = candidates.length <= total && needGround <= ground;

        let seated;
        try {
          seated = allocate(candidates, centres);
        } catch (err) {
          expect(err).toBeInstanceOf(NotEnoughSeats);
          expect(possible).toBe(false);
          return;
        }
        expect(possible).toBe(true);
        expect(seated.map((a) => a.applicantId).sort()).toEqual(candidates.map((c) => c.applicantId).sort());
        expect(new Set(seated.map((a) => `${a.centreId}/${a.shift}/${a.seatNo}`)).size).toBe(seated.length);

        const need = new Map(candidates.map((c) => [c.applicantId, c.needsGroundFloor]));
        for (const a of seated) {
          const c = centres.find((x) => x.id === a.centreId)!;
          expect(a.seatNo).toBeGreaterThanOrEqual(1);
          expect(a.seatNo).toBeLessThanOrEqual(need.get(a.applicantId) ? c.groundSeats : c.seats);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('gives the same result whatever order the input arrives in', () => {
    const shuffled = world.chain((w) =>
      fc.record({
        w: fc.constant(w),
        candidates: fc.shuffledSubarray(w.candidates, { minLength: w.candidates.length }),
        centres: fc.shuffledSubarray(w.centres, { minLength: w.centres.length }),
      }),
    );
    const attempt = (c: Candidate[], s: Centre[]) => {
      try {
        return allocate(c, s);
      } catch (err) {
        return (err as Error).message;
      }
    };
    fc.assert(
      fc.property(shuffled, ({ w, candidates, centres }) => {
        expect(attempt(candidates, centres)).toEqual(attempt(w.candidates, w.centres));
      }),
      { numRuns: 300 },
    );
  });
});

describe('preferences', () => {
  const centres: Centre[] = [
    { id: 1, district: 1, seats: 1, groundSeats: 0 },
    { id: 2, district: 9, seats: 9, groundSeats: 0 },
    { id: 3, district: 3, seats: 9, groundSeats: 0 },
  ];
  const person = (n: number): Candidate => ({
    applicantId: `p${n}`,
    applicationNo: `A${n}`,
    appliedAt: n,
    preferences: [1, 1, 1],
    needsGroundFloor: false,
  });

  it('favours the earlier application, then falls back to the nearest district', () => {
    const seated = allocate([person(5), person(1), person(2), person(3), person(4)], centres);
    const of = (id: string) => seated.find((a) => a.applicantId === id)!;
    // District 1 has 3 seats over the shifts.
    expect(['p1', 'p2', 'p3'].map((p) => of(p).preferenceRank)).toEqual([1, 1, 1]);
    expect(['p4', 'p5'].map((p) => [of(p).centreId, of(p).preferenceRank])).toEqual([[3, 0], [3, 0]]);
  });

  it('has enough demo seats for 9 lakh applicants, ground floor included', () => {
    const demo = demoCentres();
    expect(demo.reduce((n, c) => n + c.seats, 0) * 3).toBeGreaterThan(920_000);
    expect(demo.reduce((n, c) => n + c.groundSeats, 0) * 3).toBeGreaterThan(35_000);
    expect(demo.every((c) => c.seats >= 200 && c.seats <= 1200)).toBe(true);
  });
});
