// Статистика: норма завантаження й розбивка за бізнесами (docs/11-lifecycle.md, розділ «Звіти»).
import { afterEach, describe, expect, it } from 'vitest';
import { createBooking, submitBooking } from '../src/domain/bookings.ts';
import { dashboard } from '../src/domain/stats.ts';
import { clock } from '../src/domain/time.ts';
import { admin, freshDb, slot } from './helpers.ts';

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
