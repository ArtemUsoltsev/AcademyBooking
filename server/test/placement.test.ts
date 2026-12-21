// Розміщення дня: заявки без залу, конфлікти, поділ великих зал, щільна зміна.
import { afterEach, describe, expect, it } from 'vitest';
import { approveBooking, createBooking, getSlots, submitBooking } from '../src/domain/bookings.ts';
import { applyPlacement, dayPlacement } from '../src/domain/placement.ts';
import { Rules } from '../src/domain/rules.ts';
import { clock } from '../src/domain/time.ts';
import { actor, admin, freshDb, slot } from './helpers.ts';

const D = '2027-01-13';
afterEach(() => clock.set(null));
const hr = (db: ReturnType<typeof freshDb>) => actor(db, 'u-hr-energo', 'customer');
const book = (db: ReturnType<typeof freshDb>, room: string | null, people: number, from: string, to: string, keep = false) => {
  const id = createBooking(db, hr(db), { title: `Захід ${people}`, event_format: 'Тренінг', participants: people, room_keep: keep, slots: [{ ...slot(room ?? 'room-unity', D, from, to), room_id: room }] });
  submitBooking(db, hr(db), id, { acknowledge_warnings: true });
  return id;
};

describe('заявка без залу і з конфліктом', () => {
  it('замовник подає без залу; погодити не можна, доки зал не призначено', () => {
    const db = freshDb();
    const id = book(db, null, 25, '10:00', '13:00');
    expect(getSlots(db, id)[0].room_id).toBeNull();
    expect(() => approveBooking(db, admin(db), id, {})).toThrow(expect.objectContaining({ code: 'conflict' }));
  });

  it('щільна зміна: розрив менше 2 год — попередження обом', () => {
    const db = freshDb();
    book(db, 'room-cinema', 20, '09:00', '12:00');
    const res = new Rules(db).check({ slots: [slot('room-cinema', D, '13:00', '16:00')], participants: 20 });
    const t = res.violations.find((v) => v.code === 'TIGHT_TURNOVER');
    expect(t?.level).toBe('warn');
    expect(t?.message).toContain('між заходами 60 хв');
    const far = new Rules(db).check({ slots: [slot('room-cinema', D, '14:30', '17:00')], participants: 20 });
    expect(far.violations.some((v) => v.code === 'TIGHT_TURNOVER')).toBe(false);
  });
});

describe('розміщення дня', () => {
  it('розводить конфлікт і заявки без залу, великі групи — у великі зали, малі — у секції; застосування переносить', () => {
    const db = freshDb();
    const a = book(db, 'room-cinema', 20, '10:00', '13:00', true); // просили зберегти зал
    const b = book(db, 'room-cinema', 18, '10:00', '13:00'); // конфлікт з a
    const c = book(db, null, 100, '10:00', '16:00'); // без залу, велика група
    const d = book(db, null, 30, '10:00', '12:00'); // без залу
    const p = dayPlacement(db, admin(db), D);
    const where = (id: string) => p.items.find((i) => i.booking_id === id)!.proposed_room_id;
    expect(where(a)).toBe('room-cinema');
    expect(where(b)).not.toBe('room-cinema');
    expect(where(b)).toBeTruthy();
    const big = where(c)!;
    expect(new Rules(db).rooms.get(big)!.capacity).toBeGreaterThanOrEqual(100);
    expect(where(d)).toBeTruthy();
    expect(p.unplaced).toEqual([]);

    applyPlacement(db, admin(db), p.moves.map((m) => ({ slot_id: m.slot_id, room_id: m.to_room_id })));
    for (const id of [a, b, c, d]) {
      const st = db.get<{ status: string }>('SELECT status FROM bookings WHERE id = $id', { id })!.status;
      if (st === 'pending') expect(() => approveBooking(db, admin(db), id, {})).not.toThrow();
    }
    expect(db.get<{ n: number }>("SELECT COUNT(*) n FROM bookings WHERE status = 'confirmed'")!.n).toBe(4);
  });

  it('не вміщається — пропонує інші дні', () => {
    const db = freshDb();
    const p0 = dayPlacement(db, admin(db), D);
    const huge = Math.max(...p0.rooms.filter((r) => r.movable).map((r) => r.capacity));
    book(db, null, huge, '10:00', '12:00');
    book(db, null, huge, '10:00', '12:00');
    const p = dayPlacement(db, admin(db), D);
    expect(p.unplaced).toHaveLength(1);
    expect(p.unplaced[0].other_days.length).toBeGreaterThan(0);
  });
});
