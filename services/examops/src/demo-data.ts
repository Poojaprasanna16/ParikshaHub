// Deterministic demo data: the same inputs always produce the same rows.
import { createHash } from 'node:crypto';
import { indianName } from '@ph/shared';
import type { Centre } from './allocate';

const hash = (key: string) => createHash('sha256').update(key).digest();

/** 450 centres, 15 per district, 200 to 1200 seats, a tenth on the ground floor. */
export function demoCentres(): Centre[] {
  return Array.from({ length: 450 }, (_, i) => {
    const seats = 200 + (hash(`centre-${i}`).readUInt32BE(0) % 1001);
    return { id: i + 1, district: (i % 30) + 1, seats, groundSeats: Math.ceil(seats / 10) };
  });
}

/** Districts 1 to 5 are three times as popular, so fallback is exercised. */
const district = (n: number) => {
  const k = n % 40;
  return k < 15 ? (k % 5) + 1 : k - 9;
};

export function syntheticCandidate(seed: number, index: number) {
  const h = hash(`${seed}:${index}`);
  const preferences: number[] = [];
  for (let offset = 0; preferences.length < 3; offset++) {
    const d = district(h.readUInt16BE((offset * 2) % 30) + offset);
    if (!preferences.includes(d)) preferences.push(d);
  }
  const hex = h.toString('hex');
  return {
    applicantId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`,
    applicationNo: `LOAD${String(index).padStart(7, '0')}`,
    name: indianName(h.readUInt32BE(4)),
    dateOfBirth: `${1985 + (h[20]! % 20)}-0${1 + (h[21]! % 9)}-1${h[22]! % 10}`,
    // Many share a second, so the tie-break is exercised.
    appliedAt: new Date(Date.UTC(2026, 0, 1) + (h.readUInt32BE(24) % 2_592_000) * 1000).toISOString(),
    preferences: preferences as [number, number, number],
    needsGroundFloor: h[28]! < 8, // about 3%
    needsScribe: h[29]! < 3, // about 1%
  };
}
