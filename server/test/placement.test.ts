// Розміщення дня: заявки без залу, конфлікти, поділ великих зал, щільна зміна.
import { afterEach, describe, expect, it } from 'vitest';
import { approveBooking, createBooking, getSlots, submitBooking } from '../src/domain/bookings.ts';
import { applyPlacement, dayPlacement, placementOptions } from '../src/domain/placement.ts';
import { Rules } from '../src/domain/rules.ts';
import { addMinutes, clock } from '../src/domain/time.ts';
import { NOW, actor, admin, freshDb, slot } from './helpers.ts';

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
    expect(new Rules(db).rooms.get(where(b)!)!.capacity).toBeGreaterThanOrEqual(18);
    const big = where(c)!;
    expect(new Rules(db).rooms.get(big)!.capacity).toBeGreaterThanOrEqual(100);
    expect(new Rules(db).rooms.get(where(d)!)!.capacity).toBeGreaterThanOrEqual(30);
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

  it('раніше подана заявка не втрачає зал через пізнішу; у тих, хто не вмістився, видно, кому віддано зал', () => {
    const db = freshDb();
    const huge = Math.max(...dayPlacement(db, admin(db), D).rooms.filter((r) => r.movable).map((r) => r.capacity));
    clock.set(addMinutes(NOW, 1));
    const early = book(db, null, huge, '10:00', '12:00');
    clock.set(addMinutes(NOW, 5));
    const late = book(db, null, huge, '10:00', '12:00');
    const p = dayPlacement(db, admin(db), D);
    expect(p.items.find((i) => i.booking_id === early)!.proposed_room_id).toBe(dayPlacement(db, admin(db), D).rooms.find((r) => r.movable && r.capacity === huge)!.id);
    expect(p.unplaced.map((u) => u.booking_id)).toEqual([late]);
    expect(p.unplaced[0].taken_by.flatMap((t) => t.titles)).toContain(`Захід ${huge}`);
    expect(p.unplaced[0].reason).toContain('учасників');
  });

  it('зняти позначку: захід лишається на місці, пропозиція перераховується навколо нього', () => {
    const db = freshDb();
    const huge = Math.max(...dayPlacement(db, admin(db), D).rooms.filter((r) => r.movable).map((r) => r.capacity));
    clock.set(addMinutes(NOW, 1));
    const early = book(db, null, huge, '10:00', '12:00');
    clock.set(addMinutes(NOW, 5));
    const late = book(db, null, huge, '10:00', '12:00');
    const p0 = dayPlacement(db, admin(db), D);
    const earlySlot = p0.items.find((i) => i.booking_id === early)!.slot_id;
    const p = dayPlacement(db, admin(db), D, placementOptions({ keep: earlySlot }));
    expect(p.items.find((i) => i.booking_id === early)).toMatchObject({ kept: true, proposed_room_id: null });
    expect(p.moves.map((m) => m.booking_id)).toEqual([late]);
    expect(p.unplaced).toEqual([]);
  });

  it('свій зал: адміністратор обирає інший вільний зал, решта підлаштовується; варіанти — лише вільні зали, що вміщують групу', () => {
    const db = freshDb();
    const id = book(db, null, 10, '10:00', '12:00');
    const p0 = dayPlacement(db, admin(db), D);
    const m0 = p0.moves.find((m) => m.booking_id === id)!;
    expect(m0.options.length).toBeGreaterThan(1);
    expect(m0.options.map((o) => o.room_id)).toContain(m0.to_room_id);
    for (const o of m0.options) expect(o.capacity).toBeGreaterThanOrEqual(10);
    const other = m0.options.find((o) => o.room_id !== m0.to_room_id)!;
    const p = dayPlacement(db, admin(db), D, placementOptions({ pin: `${m0.slot_id}:${other.room_id}` }));
    const m = p.moves.find((x) => x.booking_id === id)!;
    expect(m.to_room_id).toBe(other.room_id);
    expect(m.reason).toContain('обрали ви');
    expect(p.items.find((i) => i.booking_id === id)!.pinned).toBe(true);
  });

  it('застосувати з погодженням: заявки без конфлікту погоджено, решта лишається в черзі з причиною', () => {
    const db = freshDb();
    const a = book(db, null, 20, '10:00', '12:00');
    const b = book(db, null, 20, '14:00', '16:00');
    const p = dayPlacement(db, admin(db), D);
    const ma = p.moves.find((m) => m.booking_id === a)!;
    const mb = p.moves.find((m) => m.booking_id === b)!;
    // a ставимо в зал, b лишаємо без залу: перша погоджується, друга — ні
    const res = applyPlacement(db, admin(db), [{ slot_id: ma.slot_id, room_id: ma.to_room_id }], { approve: true });
    expect(res.approved).toEqual([a]);
    expect(db.get<{ status: string }>('SELECT status FROM bookings WHERE id = $id', { id: a })!.status).toBe('confirmed');
    expect(db.get<{ status: string }>('SELECT status FROM bookings WHERE id = $id', { id: b })!.status).toBe('pending');
    const res2 = applyPlacement(db, admin(db), [{ slot_id: mb.slot_id, room_id: ma.to_room_id }], { approve: false });
    expect(res2.approved).toEqual([]);
    expect(db.get<{ status: string }>('SELECT status FROM bookings WHERE id = $id', { id: b })!.status).toBe('pending');
  });

  it('застосувати з погодженням: заявка, що лишилась у конфлікті, не погоджується й має причину', () => {
    const db = freshDb();
    book(db, 'room-cinema', 20, '10:00', '13:00'); // у HR Енерго правило «без погодження»: одразу погоджено
    const b = book(db, null, 18, '10:00', '13:00');
    const slotB = getSlots(db, b)[0].id;
    const res = applyPlacement(db, admin(db), [{ slot_id: slotB, room_id: 'room-cinema' }], { approve: true });
    expect(res.approved).toEqual([]);
    expect(res.still_pending).toHaveLength(1);
    expect(res.still_pending[0].booking_id).toBe(b);
    expect(res.still_pending[0].reason.length).toBeGreaterThan(5);
  });

  it('перенести на інший день: той самий час, обраний зал', () => {
    const db = freshDb();
    const id = book(db, null, 10, '10:00', '12:00');
    const p = dayPlacement(db, admin(db), D);
    const m = p.moves.find((x) => x.booking_id === id)!;
    applyPlacement(db, admin(db), [{ slot_id: m.slot_id, room_id: m.to_room_id, date: '2027-01-14' }]);
    const s = getSlots(db, id)[0];
    expect(s.room_id).toBe(m.to_room_id);
    expect(s.start_at).toBe(slot('x', '2027-01-14', '10:00', '12:00').start_at);
    expect(s.end_at).toBe(slot('x', '2027-01-14', '10:00', '12:00').end_at);
  });

  it('розбір параметрів: порожні й криві значення ігноруються', () => {
    expect(placementOptions({ keep: 'a, b,,', pin: 'x:r1,bad,:r2,y:' })).toEqual({ keep: ['a', 'b'], pin: { x: 'r1' } });
    expect(placementOptions({})).toEqual({ keep: [], pin: {} });
  });
});
