// Статистика: норма завантаження й розбивка за бізнесами (docs/11-lifecycle.md, розділ «Звіти»).
import { afterEach, describe, expect, it } from 'vitest';
import { approveBooking, createBooking, decideChange, recordOutcome, requestChange, submitBooking, updateBooking } from '../src/domain/bookings.ts';
import { dashboard } from '../src/domain/stats.ts';
import { clock } from '../src/domain/time.ts';
import { admin, at, customer, freshDb, slot } from './helpers.ts';

afterEach(() => clock.set(null));

function book(db: ReturnType<typeof freshDb>, company: string, s: ReturnType<typeof slot>) {
  const a = admin(db);
  const id = createBooking(db, a, { title: 'Захід', event_format: 'Тренінг', company_id: company, participants: 20, slots: [s] });
  submitBooking(db, a, id, { acknowledge_warnings: true });
  return id;
}

describe('завантаження залів', () => {
  it('норма — 9 год у кожен робочий день; ранні й вечірні години теж рахуються в заброньованих', () => {
    const db = freshDb();
    book(db, 'co-energo', slot('room-unity', '2027-01-13', '07:00', '21:00')); // 14 год, з них 5 поза 09–18
    book(db, 'co-alfa', slot('room-unity', '2027-01-14', '10:00', '13:00'));
    book(db, 'co-club', slot('room-unity', '2027-01-15', '10:00', '11:00'));
    const d = dashboard(db, { from: '2027-01-11', to: '2027-01-17' }); // пн–нд: 5 робочих днів, вихідні не в нормі
    expect(d.working_days).toBe(5);
    expect(d.utilization_norm_hours).toBe(9);
    const u = d.utilization.find((x) => x.room_id === 'room-unity')!;
    expect(u.available_hours).toBe(45);
    expect(u.booked_hours).toBe(18);
    expect(u.utilization_pct).toBeCloseTo(40, 0);
  });

  it('10 бізнесів і ключові клієнти окремо, інші зовнішні клієнти — одним рядком', () => {
    const db = freshDb();
    book(db, 'co-alfa', slot('room-unity', '2027-01-14', '10:00', '13:00'));
    book(db, 'co-club', slot('room-cinema', '2027-01-14', '10:00', '11:00'));
    const d = dashboard(db, { from: '2027-01-11', to: '2027-01-17' });
    const internal = d.companies.filter((c: any) => c.kind !== 'external');
    expect(internal.map((c: any) => c.company).sort()).toEqual(
      ['Енерго', 'Мережі', 'Нафтогаз', 'ВДЕ', 'КЦ', 'Трейдинг', 'Сервіс', 'Модус X', 'Академія', 'Solutions'].sort(),
    );
    const ext = d.companies.find((c: any) => c.company_id === 'external')!;
    expect(ext).toMatchObject({ company: 'Інші зовнішні клієнти', kind: 'external', segment: 'other', events: 1, hours: 1, organizations: 1 });
    expect(d.companies.find((c: any) => c.company_id === 'co-alfa')).toMatchObject({ company: 'Альфа', segment: 'key', events: 1, hours: 3 });
  });
});

const JAN = { from: '2027-01-01', to: '2027-01-31' }, FEB = { from: '2027-02-01', to: '2027-02-28' };
const multi = (db: ReturnType<typeof freshDb>, slots: ReturnType<typeof slot>[], items: any[] = []) => {
  const a = admin(db);
  const id = createBooking(db, a, { title: 'Захід', event_format: 'Тренінг', company_id: 'co-energo', participants: 20, slots, items });
  submitBooking(db, a, id, { acknowledge_warnings: true });
  return id;
};

describe('звіт рахує те, що підписано', () => {
  it('багатоденний захід дає години кожному місяцю за датою дня, а сама заявка рахується раз', () => {
    const db = freshDb();
    multi(db, [slot('room-unity', '2027-01-29', '09:00', '17:00'), slot('room-unity', '2027-02-01', '09:00', '17:00'), slot('room-unity', '2027-02-02', '09:00', '17:00')]);
    const jan = dashboard(db, JAN), feb = dashboard(db, FEB);
    expect([jan.totals.booked_hours, feb.totals.booked_hours]).toEqual([8, 16]);
    expect([jan.totals.held, feb.totals.held]).toEqual([1, 0]);
    expect(feb.companies.find((c: any) => c.company_id === 'co-energo')).toMatchObject({ hours: 16, submitted: 0 });
  });

  it('фільтр за залом не додає години того самого заходу в інших залах', () => {
    const db = freshDb();
    multi(db, [slot('room-unity', '2027-01-13', '09:00', '12:00'), slot('room-cinema', '2027-01-14', '09:00', '14:00')]);
    const d = dashboard(db, { ...JAN, room_id: 'room-unity' });
    expect(d.totals.booked_hours).toBe(3);
    expect(d.companies.find((c: any) => c.company_id === 'co-energo')!.hours).toBe(3);
  });

  it('відповідь адміністратора — у робочих годинах: п\'ятниця 16:50 → понеділок 09:10 це 20 хвилин', () => {
    const db = freshDb();
    clock.set(at('2027-01-15', '16:50'));
    const c = customer(db);
    const id = createBooking(db, c, { title: 'Захід', event_format: 'Тренінг', company_id: c.companyId!, participants: 20, slots: [slot('room-unity', '2027-01-27', '10:00', '12:00')] });
    submitBooking(db, c, id, { acknowledge_warnings: true });
    clock.set(at('2027-01-18', '09:10'));
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    expect(dashboard(db, JAN).process.avg_admin_response_hours).toBeCloseTo(0.3, 1);
  });

  it('теплова карта ділить неповні години за годинником', () => {
    const db = freshDb();
    multi(db, [slot('room-unity', '2027-01-13', '09:30', '10:30')]);
    const wed = dashboard(db, { from: '2027-01-13', to: '2027-01-13' }).heatmap[2].hours;
    const h = (n: number) => wed.find((x: any) => x.hour === n)!.pct;
    expect(h(9)).toBeGreaterThan(0);
    expect(h(9)).toBe(h(10));
    expect(h(11)).toBe(0);
  });

  it('фактичний час і «не відбувся» важливіші за план', () => {
    const db = freshDb();
    const one = multi(db, [slot('room-unity', '2027-01-13', '09:00', '17:00')]), two = multi(db, [slot('room-cinema', '2027-01-13', '09:00', '12:00')]);
    clock.set(at('2027-01-14', '09:00'));
    const slotId = (id: string) => db.get<{ id: string }>('SELECT id FROM booking_slots WHERE booking_id = $id', { id })!.id;
    recordOutcome(db, admin(db), one, { slots: [{ slot_id: slotId(one), outcome: 'held', actual_start_at: at('2027-01-13', '10:00'), actual_end_at: at('2027-01-13', '15:00') }] });
    recordOutcome(db, admin(db), two, { slots: [{ slot_id: slotId(two), outcome: 'not_held' }] });
    const d = dashboard(db, JAN);
    expect(d.totals).toMatchObject({ booked_hours: 5, held: 1 });
  });

  it('перенесення на прохання замовника — на його рахунку, а не «перехоплення» адміністратором', () => {
    const db = freshDb();
    const a = admin(db), c = customer(db);
    const mk = (d: string) => { const id = createBooking(db, c, { title: 'Захід', event_format: 'Тренінг', company_id: c.companyId!, participants: 20, slots: [slot('room-unity', d, '10:00', '12:00')] }); submitBooking(db, c, id, { acknowledge_warnings: true }); approveBooking(db, a, id, { acknowledge_warnings: true }); return id; };
    const asked = mk('2027-01-25'), forced = mk('2027-01-26');
    const cr = requestChange(db, c, asked, { slots: [slot('room-unity', '2027-01-27', '10:00', '12:00')] } as any, 'Зсув');
    decideChange(db, a, cr, true, null, true);
    clock.set(at('2027-01-11', '11:00'));
    updateBooking(db, a, forced, { slots: [slot('room-unity', '2027-01-28', '10:00', '12:00')], acknowledge_warnings: true } as any);
    const d = dashboard(db, JAN);
    expect(d.reliability.people.find((p: any) => p.user_id === c.userId)!.moved).toBe(1);
    expect(d.interceptions.filter((x: any) => x.kind === 'moved_by_admin')).toHaveLength(1);
  });

  it('порції кейтерингу — лише замовлене на людину, вода в зал не порція', () => {
    const db = freshDb();
    const water = db.get<{ id: string }>(`SELECT id FROM service_items WHERE name LIKE 'Вода%'`)!.id;
    const coffee = db.get<{ id: string }>(`SELECT id FROM service_items WHERE name LIKE 'Кава-пауза стандарт%'`)!.id;
    multi(db, [slot('room-unity', '2027-01-27', '10:00', '15:00')], [{ service_item_id: coffee, quantity: 20, serve_at: at('2027-01-27', '11:00') }, { service_item_id: water, quantity: 7, serve_at: at('2027-01-27', '10:00') }]);
    expect(dashboard(db, JAN).services.catering_portions).toBe(20);
  });
});
