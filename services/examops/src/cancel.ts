// A centre cancels after the seating is official. Only the people at that centre move.
//
// Everyone else keeps their seat and their admit card. Each person who moves:
//   - is placed by the same rule as the allocation (a district they chose first, then the nearest),
//     at a centre that is not cancelled, in a seat nobody holds, ground floor if they need it;
//   - has their old admit card revoked (it shows as invalid, QR included) and a new one made, ahead of bulk work;
//   - is told once, by an event the notification service turns into a message.
// All of it commits together, or none of it does. Doing it again changes nothing.
import { and, eq, sql } from 'drizzle-orm';
import { AdmitCardUrgent, createEvent, enqueue, HttpError, SeatChanged, type Clock, type Db, type Envelope } from '@ph/shared';
import { SHIFTS } from './allocate';
import { SHIFT_TIMES } from './card-pdf';
import { centreName } from './places';
import { admitCards, allocationRuns, assignmentChanges, assignments, centres } from './schema';

interface Slot {
  centre: { id: number; district: number; seats: number; groundSeats: number };
  shift: number;
  used?: Set<number>;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function cancelCentre(db: Db, clock: Clock, runId: string, centreId: number, reason: string) {
  const now = await clock.now();
  return db.transaction(async (tx) => {
    const [run] = await tx.select().from(allocationRuns).where(eq(allocationRuns.id, runId)).for('update');
    if (!run) throw new HttpError(404, 'no such run');
    if (!run.committed) throw new HttpError(409, 'only the official seating can change after it is announced');
    const [centre] = await tx.select().from(centres).where(eq(centres.id, centreId)).for('update');
    if (!centre) throw new HttpError(404, 'no such centre');
    if (centre.cancelled) return { moved: 0, reissued: 0, alreadyCancelled: true };
    await tx.update(centres).set({ cancelled: true }).where(eq(centres.id, centreId));

    const moved = (
      await tx.execute(sql`
        select a.applicant_id as "applicantId", a.application_no as "applicationNo", a.centre_id as centre, a.shift, a.seat_no as seat,
               c.district1, c.district2, c.district3, c.needs_ground_floor as "needsGround", c.applied_at as "appliedAt"
          from assignments a
          join candidates c on c.cohort = ${run.cohort} and c.applicant_id = a.applicant_id
         where a.run_id = ${runId} and a.centre_id = ${centreId}`)
    ).rows as unknown as {
      applicantId: string; applicationNo: string; centre: number; shift: number; seat: number;
      district1: number; district2: number; district3: number; needsGround: boolean; appliedAt: Date;
    }[];
    if (moved.length === 0) return { moved: 0, reissued: 0, alreadyCancelled: false };

    // Slots of every centre still open, grouped by district. Taken seats are read when a slot is first considered.
    const open = await tx.select().from(centres).where(eq(centres.cancelled, false));
    const byDistrict = new Map<number, Slot[]>();
    for (const c of [...open].sort((a, b) => a.id - b.id)) {
      const list = byDistrict.get(c.district) ?? [];
      for (const shift of SHIFTS) list.push({ centre: c, shift });
      byDistrict.set(c.district, list);
    }
    const districts = [...byDistrict.keys()];
    const taken = async (slot: Slot) => {
      if (!slot.used) {
        const rows = await tx.select({ seat: assignments.seatNo }).from(assignments).where(and(eq(assignments.runId, runId), eq(assignments.centreId, slot.centre.id), eq(assignments.shift, slot.shift)));
        slot.used = new Set(rows.map((r) => r.seat));
      }
      return slot.used;
    };
    const lowestFree = (used: Set<number>, from: number, to: number) => {
      for (let s = from; s <= to; s++) if (!used.has(s)) return s;
      return undefined;
    };
    const freeFor = async (slot: Slot, ground: boolean) => {
      const used = await taken(slot);
      const g = slot.centre.groundSeats;
      let free = 0;
      for (let s = 1; s <= (ground ? g : slot.centre.seats); s++) if (!used.has(s)) free++;
      return free;
    };

    // Same order as the allocation: accessibility needs first, then earlier applicants.
    moved.sort((a, b) => Number(b.needsGround) - Number(a.needsGround) || new Date(a.appliedAt).getTime() - new Date(b.appliedAt).getTime() || compare(a.applicationNo, b.applicationNo));

    const events: Envelope[] = [];
    const urgent: Envelope[] = [];
    let reissued = 0;
    for (const p of moved) {
      const prefs = [p.district1, p.district2, p.district3];
      const order = [...prefs, ...[...districts].sort((a, b) => Math.abs(a - p.district1) - Math.abs(b - p.district1) || a - b)];
      let slot: Slot | undefined;
      let seat: number | undefined;
      let rank = 0;
      for (const d of order) {
        let best: Slot | undefined;
        let most = 0;
        for (const s of byDistrict.get(d) ?? []) {
          const n = await freeFor(s, p.needsGround);
          if (n > most) { best = s; most = n; }
        }
        if (best) {
          slot = best;
          rank = prefs.indexOf(d) + 1;
          break;
        }
      }
      if (!slot) throw new HttpError(409, 'not enough free seats at the other centres to move everyone');
      const used = await taken(slot);
      const g = slot.centre.groundSeats;
      seat = p.needsGround
        ? lowestFree(used, 1, g)
        : (lowestFree(used, g + 1, slot.centre.seats) ?? lowestFree(used, 1, g));
      if (seat === undefined) throw new HttpError(409, 'no seat found');
      used.add(seat);

      await tx
        .update(assignments)
        .set({ centreId: slot.centre.id, shift: slot.shift, seatNo: seat, capacity: slot.centre.seats, preferenceRank: rank })
        .where(and(eq(assignments.runId, runId), eq(assignments.applicantId, p.applicantId)));
      await tx.insert(assignmentChanges).values({
        runId, applicantId: p.applicantId, fromCentre: p.centre, fromShift: p.shift, fromSeat: p.seat,
        toCentre: slot.centre.id, toShift: slot.shift, toSeat: seat, reason, changedAt: now,
      });

      const [old] = await tx
        .select()
        .from(admitCards)
        .where(and(eq(admitCards.cohort, run.cohort), eq(admitCards.applicantId, p.applicantId), sql`${admitCards.status} <> 'revoked'`))
        .for('update');
      if (old) {
        await tx.update(admitCards).set({ status: 'revoked' }).where(eq(admitCards.id, old.id));
        const [next] = await tx.insert(admitCards).values({ cohort: old.cohort, applicantId: p.applicantId, runId: old.runId, version: old.version + 1 }).returning();
        urgent.push(createEvent(AdmitCardUrgent, { cardId: next!.id }, now));
        reissued++;
      }
      const changes = (await tx.select({ n: sql<number>`count(*)::int` }).from(assignmentChanges).where(eq(assignmentChanges.applicantId, p.applicantId)))[0]!.n;
      events.push(
        createEvent(
          SeatChanged,
          {
            applicantId: p.applicantId, applicationNo: p.applicationNo, change: changes, centreId: slot.centre.id,
            centreName: centreName(slot.centre.id, slot.centre.district), shift: slot.shift, shiftTime: SHIFT_TIMES[slot.shift]!,
            seatNo: seat, reason,
          },
          now,
        ),
      );
    }
    for (let i = 0; i < urgent.length; i += 50) await enqueue(tx, ...urgent.slice(i, i + 50));
    for (let i = 0; i < events.length; i += 50) await enqueue(tx, ...events.slice(i, i + 50));
    return { moved: moved.length, reissued, alreadyCancelled: false };
  });
}
