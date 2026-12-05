// The allocation rule, as a pure function: same input, same output.
//
//  1. Candidates needing a ground-floor seat are placed first, so others cannot
//     use those seats up.
//  2. Within each group: order of application time, then application number.
//  3. Each takes the best of their three districts that still has a seat; if all
//     three are full, the district with the nearest number to their first choice.
//  4. Inside a district, the centre and shift with the most free seats (ties:
//     lower centre, then lower shift), which also keeps the shifts balanced.

export const SHIFTS = [1, 2, 3] as const;

export interface Candidate {
  applicantId: string;
  applicationNo: string;
  appliedAt: number;
  preferences: [number, number, number];
  needsGroundFloor: boolean;
}

export interface Centre {
  id: number;
  district: number;
  seats: number;
  groundSeats: number;
}

export interface Assignment {
  applicantId: string;
  applicationNo: string;
  centreId: number;
  shift: number;
  seatNo: number;
  capacity: number;
  /** 1 to 3, or 0 for a district outside the candidate's preferences. */
  preferenceRank: number;
}

export class NotEnoughSeats extends Error {
  constructor(public unseated: number) {
    super(`${unseated} candidates cannot be seated`);
  }
}

interface Slot {
  centre: Centre;
  shift: number;
  nextGround: number;
  nextUpper: number;
}

const freeGround = (s: Slot) => s.centre.groundSeats - s.nextGround + 1;
const freeTotal = (s: Slot) => freeGround(s) + (s.centre.seats - s.nextUpper + 1);
// Plain comparison: locale-aware sorting could differ between machines.
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function allocate(candidates: Candidate[], centres: Centre[]): Assignment[] {
  const byDistrict = new Map<number, Slot[]>();
  for (const centre of [...centres].sort((a, b) => a.id - b.id)) {
    const slots = byDistrict.get(centre.district) ?? [];
    for (const shift of SHIFTS) slots.push({ centre, shift, nextGround: 1, nextUpper: centre.groundSeats + 1 });
    byDistrict.set(centre.district, slots);
  }
  const districts = [...byDistrict.keys()];

  const fallbackCache = new Map<number, number[]>();
  const nearest = (from: number) => {
    let order = fallbackCache.get(from);
    if (!order) {
      order = [...districts].sort((a, b) => Math.abs(a - from) - Math.abs(b - from) || a - b);
      fallbackCache.set(from, order);
    }
    return order;
  };

  const roomiest = (district: number, free: (s: Slot) => number) => {
    let best: Slot | undefined;
    let most = 0;
    for (const slot of byDistrict.get(district) ?? []) {
      const n = free(slot);
      if (n > most) {
        best = slot;
        most = n;
      }
    }
    return best;
  };

  const ordered = [...candidates].sort(
    (a, b) =>
      Number(b.needsGroundFloor) - Number(a.needsGroundFloor) ||
      a.appliedAt - b.appliedAt ||
      compare(a.applicationNo, b.applicationNo),
  );

  const result: Assignment[] = [];
  let unseated = 0;
  for (const c of ordered) {
    const free = c.needsGroundFloor ? freeGround : freeTotal;
    let slot: Slot | undefined;
    let rank = 0;
    for (let i = 0; i < c.preferences.length && !slot; i++) {
      slot = roomiest(c.preferences[i]!, free);
      if (slot) rank = i + 1;
    }
    for (const district of slot ? [] : nearest(c.preferences[0])) {
      slot = roomiest(district, free);
      if (slot) break;
    }
    if (!slot) {
      unseated++;
      continue;
    }
    // Everyone else fills upper floors first.
    const useUpper = !c.needsGroundFloor && slot.nextUpper <= slot.centre.seats;
    result.push({
      applicantId: c.applicantId,
      applicationNo: c.applicationNo,
      centreId: slot.centre.id,
      shift: slot.shift,
      seatNo: useUpper ? slot.nextUpper++ : slot.nextGround++,
      capacity: slot.centre.seats,
      preferenceRank: rank,
    });
  }
  // Never publish a partial seating: nobody is silently left out.
  if (unseated > 0) throw new NotEnoughSeats(unseated);
  return result;
}
