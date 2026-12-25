// Постачальники кейтерингу: замовлення листом напряму або через Д.Сервіс.
import { afterEach, describe, expect, it } from 'vitest';
import { approveBooking, createBooking, submitBooking } from '../src/domain/bookings.ts';
import { orderRequest } from '../src/domain/services.ts';
import { clock } from '../src/domain/time.ts';
import { actor, admin, at, freshDb, slot } from './helpers.ts';

const D = '2027-01-20';
afterEach(() => clock.set(null));

function cateringRequest(db: ReturnType<typeof freshDb>) {
  const hr = actor(db, 'u-hr-energo', 'customer');
  const id = createBooking(db, hr, { title: 'Тренінг з переговорів', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', D, '10:00', '17:00')],
    items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at(D, '11:30') }, { service_item_id: 'si-lunch', quantity: 20, serve_at: at(D, '13:00') }] });
  if (submitBooking(db, hr, id, { acknowledge_warnings: true }) === 'pending') approveBooking(db, admin(db), id, {});
  return db.get<{ id: string; status: string }>(`SELECT r.id, r.status FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $b AND t.code = 'catering'`, { b: id })!;
}

describe('замовлення кейтерингу', () => {
  it('лист постачальнику: спершу перегляд, потім надсилання; запит позначено каналом і постачальником', () => {
    const db = freshDb();
    const r = cateringRequest(db);
    const pv = orderRequest(db, admin(db), r.id, { channel: 'supplier', supplier_id: 'sup-smak', note: 'Подати в кафетерії', preview: true }).preview!;
    expect(pv.to).toBe('events@smak.example.com');
    expect(pv.text).toContain('подати з 11:30 до 12:00');
    expect(pv.text).toContain('Номер замовлення в Академії: AB-');
    expect(pv.text).not.toMatch(/[×→]/);
    expect(pv.text).toContain('Обід бізнес: 20 порцій, подати з 13:00 до 14:00');
    expect(pv.text).toContain('Подати в кафетерії');
    expect(db.get<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE template = 'supplier_order'")!.n).toBe(0);

    orderRequest(db, admin(db), r.id, { channel: 'supplier', supplier_id: 'sup-smak' });
    const after = db.get<any>('SELECT * FROM service_requests WHERE id = $id', { id: r.id });
    expect(after).toMatchObject({ channel: 'supplier', supplier_id: 'sup-smak', status: 'sent' });
    expect(after.ordered_at).toBe(clock.now().toISOString());
    const mail = db.get<any>("SELECT * FROM notifications WHERE template = 'supplier_order'");
    expect(mail).toMatchObject({ to_email: 'events@smak.example.com', user_id: null, mail_status: 'none' });
  });

  it('через Д.Сервіс — звичайний запит службі; чужий постачальник і замовник — відмова', () => {
    const db = freshDb();
    const r = cateringRequest(db);
    expect(() => orderRequest(db, actor(db, 'u-hr-energo', 'customer'), r.id, { channel: 'service' })).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => orderRequest(db, admin(db), r.id, { channel: 'supplier', supplier_id: 'nope' })).toThrow(expect.objectContaining({ code: 'bad_supplier' }));
    orderRequest(db, admin(db), r.id, { channel: 'service' });
    expect(db.get<any>('SELECT channel, status FROM service_requests WHERE id = $id', { id: r.id })).toMatchObject({ channel: 'service', status: r.status === 'planned' ? 'sent' : r.status });
  });
});
