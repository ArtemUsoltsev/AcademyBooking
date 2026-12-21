// Календар: хто зайняв зал — бізнес, група клієнта, хто завів заявку, контактна особа.
import { afterEach, describe, expect, it } from 'vitest';
import { createBooking, submitBooking } from '../src/domain/bookings.ts';
import { clock } from '../src/domain/time.ts';
import { calendar } from '../src/domain/views.ts';
import { actor, admin, at, freshDb, slot } from './helpers.ts';

const D = '2027-01-13';
afterEach(() => clock.set(null));

describe('календар для адміністрації', () => {
  it('подія несе бізнес, групу клієнта, організатора й контакт', () => {
    const db = freshDb();
    const a = admin(db);
    const ids = [
      createBooking(db, a, { title: 'Стратсесія Енерго', event_format: 'Стратегічна сесія', company_id: 'co-energo', participants: 20, slots: [slot('room-unity', D, '10:00', '12:00')], responsible: { name: 'Олена Контактна', phone: '+380 50 000 00 00' } } as any),
      createBooking(db, a, { title: 'Семінар Альфи', event_format: 'Лекція', company_id: 'co-alfa', participants: 30, slots: [slot('room-cinema', D, '10:00', '12:00')] }),
      createBooking(db, a, { title: 'Зустріч Енергоклубу', event_format: 'Нетворкінг', company_id: 'co-club', participants: 15, slots: [slot('room-openness', D, '10:00', '12:00')] }),
    ];
    for (const id of ids) submitBooking(db, a, id, { acknowledge_warnings: true });
    const ev = calendar(db, a, at(D, '00:00'), at(D, '23:59')).events as any[];
    const byTitle = (t: string) => ev.find((e) => e.title === t);
    expect(byTitle('Стратсесія Енерго')).toMatchObject({ company_short_name: 'Енерго', client_group: 'business', organizer: { id: 'u-admin', name: 'Ірина Коваль' }, contact: { name: 'Олена Контактна' } });
    expect(byTitle('Семінар Альфи').client_group).toBe('key');
    expect(byTitle('Зустріч Енергоклубу').client_group).toBe('other');
    // HR іншого бізнесу бачить лише «зайнято» — без організатора й контакту
    const hr = calendar(db, actor(db, 'u-hr-grids', 'customer'), at(D, '00:00'), at(D, '23:59')).events as any[];
    expect(hr.every((e) => e.visibility !== 'full' ? !e.organizer && !e.contact : true)).toBe(true);
  });
});
