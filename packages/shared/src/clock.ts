// "Time is something the system can be told." All business time comes from here.
// Test and demo setups keep an offset in Redis, shared by every service.
import type { Redis } from 'ioredis';
import { log } from './logger';

export interface Clock {
  now(): Promise<Date>;
  setNow(at: Date): Promise<void>;
  advance(ms: number): Promise<void>;
  reset(): Promise<void>;
}

export function createClock(redis: Redis, options: { allowTimeTravel: boolean; key?: string }): Clock {
  const key = options.key ?? 'clock:offsetMs';
  let lastOffset = 0;

  const requireTimeTravel = () => {
    if (!options.allowTimeTravel) throw new Error('time travel is disabled');
  };

  return {
    async now() {
      if (!options.allowTimeTravel) return new Date();
      try {
        lastOffset = Number((await redis.get(key)) ?? 0);
      } catch (err) {
        log.warn({ err }, 'clock offset unavailable, using last known value');
      }
      return new Date(Date.now() + lastOffset);
    },
    async setNow(at) {
      requireTimeTravel();
      await redis.set(key, at.getTime() - Date.now());
    },
    async advance(ms) {
      requireTimeTravel();
      await redis.incrby(key, Math.round(ms));
    },
    async reset() {
      requireTimeTravel();
      await redis.del(key);
      lastOffset = 0;
    },
  };
}
