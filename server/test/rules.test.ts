// Правила доступності (docs/11-lifecycle.md, розділи 3–5).
import { afterEach, describe, expect, it } from 'vitest';
import { createBooking, submitBooking } from '../src/domain/bookings.ts';
import { matchApprovalRules, Rules } from '../src/domain/rules.ts';
import { clock } from '../src/domain/time.ts';
import { admin, at, freshDb, slot } from './helpers.ts';

const D = '2027-01-13'; // середа
afterEach(() => clock.set(null));

function book(db: ReturnType<typeof freshDb>, slots: ReturnType<typeof slot>[], participants = 20, company = 'co-energo') {
  const a = admin(db);
  const id = createBooking(db, a, { title: 'Захід', event_format: 'Тренінг', company_id: company, participants, slots });
  submitBooking(db, a, id, { acknowledge_warnings: true });
  return id;
}
const codes = (r: { violations: { code: string }[] }) => r.violations.map((v) => v.code);

describe('буфер 30/30 хв', () => {
  it('блокує захід, що починається раніше ніж за 30 хв після чужого', () => {
    const db = freshDb();
    book(db, [slot('room-unity', D, '10:00', '12:00')]);
    const r = new Rules(db).check({ slots: [slot('room-unity', D, '12:20', '13:00')], participants: 10 });
    expect(r.ok).toBe(false);
    expect(codes(r)).toContain('OVERLAP');
    expect(codes(r)).toContain('ALTERNATIVES');
  });
  it('дозволяє рівно через годину (30 + 30)', () => {
    const db = freshDb();
    book(db, [slot('room-unity', D, '10:00', '12:00')]);
    expect(new Rules(db).check({ slots: [slot('room-unity', D, '13:00', '14:00')], participants: 10 }).ok).toBe(true);
  });
  it('пропонує інші зали й інший час', () => {
    const db = freshDb();
    book(db, [slot('room-unity', D, '10:00', '12:00')]);
    const alt = new Rules(db).check({ slots: [slot('room-unity', D, '10:00', '11:00')], participants: 20 }).violations.find((v) => v.code === 'ALTERNATIVES')!;
    expect(alt.alternatives!.rooms.every((x) => x.capacity >= 20)).toBe(true);
    // кожен запропонований варіант справді вільний, а не лише є в переліку
    const free = (s: any) => new Rules(db).check({ slots: [s], participants: 20 }).violations.filter((v) => v.level === 'block');
    const rooms = alt.alternatives!.rooms.map((x) => free(slot(x.room_id, D, '10:00', '11:00')));
    const times = alt.alternatives!.times.map((t) => free({ room_id: 'room-unity', start_at: t.start_at, end_at: t.end_at }));
    expect([rooms.length > 0, times.length > 0]).toEqual([true, true]);
    expect([...rooms, ...times].flat()).toEqual([]);
  });
});

describe('218 ↔ 218.1–3', () => {
  it('секція блокує всю залу', () => {
    const db = freshDb();
    book(db, [slot('room-218-2', D, '10:00', '12:00')]);
    const r = new Rules(db).check({ slots: [slot('room-218', D, '11:00', '12:00')], participants: 100 });
    expect(codes(r)).toContain('RELATED_BUSY');
  });
  it('вся зала блокує кожну секцію', () => {
    const db = freshDb();
    book(db, [slot('room-218', D, '10:00', '12:00')], 150);
    for (const s of ['room-218-1', 'room-218-3']) expect(new Rules(db).check({ slots: [slot(s, D, '10:00', '11:00')], participants: 20 }).ok).toBe(false);
  });
  it('сусідні секції незалежні', () => {
    const db = freshDb();
    book(db, [slot('room-218-1', D, '10:00', '12:00')]);
    expect(new Rules(db).check({ slots: [slot('room-218-2', D, '10:00', '12:00')], participants: 20 }).ok).toBe(true);
  });
});

describe('Тераса лише з Дзен-садом', () => {
  it('без Дзен-саду — блокування', () => {
    const db = freshDb();
    expect(codes(new Rules(db).check({ slots: [slot('room-terrace', D, '17:00', '19:00')], participants: 30 }))).toContain('REQUIRES_MISSING');
  });
  it('разом з Дзен-садом на той самий час — можна', () => {
    const db = freshDb();
    const r = new Rules(db).check({ slots: [slot('room-terrace', D, '17:00', '19:00'), slot('room-zen', D, '17:00', '19:00')], participants: 30 });
    expect(codes(r)).not.toContain('REQUIRES_MISSING');
  });
  it('Дзен-сад коротший за Терасу — не покриває', () => {
    const db = freshDb();
    const r = new Rules(db).check({ slots: [slot('room-terrace', D, '17:00', '19:00'), slot('room-zen', D, '17:00', '18:00')], participants: 30 });
    expect(codes(r)).toContain('REQUIRES_MISSING');
  });
});

describe('Дзен-сад — спільний простір', () => {
  it('2-й і 3-й паралельний захід — попередження, 4-й — блокування', () => {
    const db = freshDb();
    book(db, [slot('room-zen', D, '13:00', '14:00')], 15);
    const second = new Rules(db).check({ slots: [slot('room-zen', D, '13:00', '14:00')], participants: 15 });
    expect(second.ok).toBe(true);
    expect(codes(second)).toContain('SHARED_PARALLEL');
    book(db, [slot('room-zen', D, '13:00', '14:00')], 15);
    book(db, [slot('room-zen', D, '13:30', '14:00')], 15);
    expect(codes(new Rules(db).check({ slots: [slot('room-zen', D, '13:00', '14:00')], participants: 5 }))).toContain('SHARED_LIMIT');
  });
  it('разом понад місткість — блокування', () => {
    const db = freshDb();
    book(db, [slot('room-zen', D, '13:00', '14:00')], 60);
    expect(codes(new Rules(db).check({ slots: [slot('room-zen', D, '13:00', '14:00')], participants: 30 }))).toContain('SHARED_CAPACITY');
  });
  it('буфер у Дзен-саду нульовий', () => {
    const db = freshDb();
    expect(new Rules(db).buffers('room-zen')).toEqual({ before: 0, after: 0 });
  });
});

describe('інші правила', () => {
  it('минулий час, кабінет, обслуговування — блокування', () => {
    const db = freshDb();
    const rules = new Rules(db);
    expect(codes(rules.check({ slots: [slot('room-unity', '2027-01-08', '10:00', '11:00')], participants: 5 }))).toContain('IN_PAST');
    expect(codes(rules.check({ slots: [slot('room-office-105', D, '10:00', '11:00')], participants: 3 }))).toContain('ROOM_NOT_BOOKABLE');
    db.update('rooms', 'room-cinema', { status: 'maintenance', maintenance_from: '2027-01-12T00:00:00.000Z', maintenance_to: '2027-01-15T00:00:00.000Z', maintenance_note: 'Заміна крісел' });
    expect(codes(new Rules(db).check({ slots: [slot('room-cinema', D, '10:00', '11:00')], participants: 5 }))).toContain('ROOM_MAINTENANCE');
  });
  it('попередження: місткість, розстановка, позаробочий час, зламане обладнання, пізнє замовлення послуг', () => {
    const db = freshDb();
    db.run(`UPDATE equipment_items SET status = 'repair' WHERE room_id = 'room-unity' AND type_id = 'eq-projector'`);
    const r = new Rules(db).check({
      slots: [slot('room-unity', '2027-01-12', '18:00', '21:00')], participants: 120, layout_type: 'u_shape',
      items: [{ service_item_id: 'si-buffet', serve_at: at('2027-01-12', '19:00') }],
    });
    expect(r.ok).toBe(true);
    expect(codes(r)).toEqual(expect.arrayContaining(['CAPACITY_EXCEEDED', 'LAYOUT_CAPACITY', 'AFTER_HOURS', 'EQUIPMENT_ISSUE', 'SERVICE_LATE']));
  });
  it('два слоти однієї заявки в тому самому залі не перетинаються', () => {
    const db = freshDb();
    expect(codes(new Rules(db).check({ slots: [slot('room-unity', D, '10:00', '12:00'), slot('room-unity', D, '12:10', '13:00')], participants: 5 }))).toContain('SELF_OVERLAP');
  });
});

describe('правила «без погодження»', () => {
  it('кожен слот має покриватися правилом — на зал або на людину', () => {
    const db = freshDb();
    expect(matchApprovalRules(db, 'u-hr-trading', [slot('room-professionalism', D, '10:00', '11:00')])).toEqual(['rule-professionalism']);
    expect(matchApprovalRules(db, 'u-hr-trading', [slot('room-professionalism', D, '10:00', '11:00'), slot('room-unity', D, '12:00', '13:00')])).toBeNull();
    expect(matchApprovalRules(db, 'u-hr-energo', [slot('room-unity', D, '12:00', '13:00')])).toEqual(['rule-person']);
  });
  it('правило з періодом діє лише в його межах', () => {
    const db = freshDb();
    expect(matchApprovalRules(db, 'u-hr-trading', [slot('room-coworking', D, '10:00', '11:00')])).toBeNull();
    expect(matchApprovalRules(db, 'u-hr-trading', [slot('room-coworking', '2027-07-14', '10:00', '11:00')])).toEqual(['rule-coworking-summer']);
  });
});
