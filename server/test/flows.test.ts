// Життєвий цикл бронювання, служби, сповіщення, видимість (docs/11-lifecycle.md, розділи 1–2, 6–8).
import { afterEach, describe, expect, it } from 'vitest';
import { newId } from '../src/db/db.ts';
import { buildActor } from '../src/domain/access.ts';
import { approveBooking, cancelBooking, createBooking, getBooking, requestChange, submitBooking, updateBooking, decideChange } from '../src/domain/bookings.ts';
import { tick } from '../src/domain/jobs.ts';
import { providerAction } from '../src/domain/services.ts';
import { clock, kyiv } from '../src/domain/time.ts';
import { calendar } from '../src/domain/views.ts';
import { actor, admin, at, customer, freshDb, NOW, slot } from './helpers.ts';

afterEach(() => clock.set(null));
const D = '2027-01-20'; // середа наступного тижня

function draft(db: ReturnType<typeof freshDb>, a = customer(db), extra: Record<string, any> = {}) {
  return createBooking(db, a, { title: 'Тренінг з переговорів', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', D, '10:00', '17:00')], ...extra });
}
const requests = (db: ReturnType<typeof freshDb>, id: string) =>
  db.all<any>(`SELECT r.*, t.code FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE booking_id = $b ORDER BY t.sort_order`, { b: id });
const notes = (db: ReturnType<typeof freshDb>, template: string) => db.all<any>('SELECT * FROM notifications WHERE template = $t', { t: template });

describe('надсилання заявки', () => {
  it('замовник — на погодження зі строком відповіді в робочих годинах; адміни отримують сповіщення', () => {
    const db = freshDb();
    const id = draft(db);
    expect(submitBooking(db, customer(db), id, {})).toBe('pending');
    const b = getBooking(db, id)!;
    expect(b.respond_by).toBe(at('2027-01-11', '17:00')); // 8 робочих годин від 09:00 понеділка
    expect(notes(db, 'booking_submitted').map((n) => n.user_id)).toContain('u-admin');
  });
  it('за правилом на зал — підтверджено автоматично, адмін отримує «до відома», запити службам заплановано', () => {
    const db = freshDb();
    const id = createBooking(db, customer(db), { title: 'Нарада', event_format: 'Нарада', participants: 8, slots: [slot('room-professionalism', D, '10:00', '12:00')] });
    expect(submitBooking(db, customer(db), id, {})).toBe('confirmed');
    expect(getBooking(db, id)!.approval_rule_id).toBe('rule-professionalism');
    expect(notes(db, 'booking_auto_confirmed')).toHaveLength(1);
    expect(requests(db, id).map((r) => r.code)).toContain('cleaning');
  });
  it('зовнішній захід ніколи не підтверджується автоматично', () => {
    const db = freshDb();
    const hr = actor(db, 'u-hr-energo', 'customer'); // має правило на людину
    const id = createBooking(db, hr, { title: 'Внутрішній', event_format: 'Нарада', participants: 8, slots: [slot('room-unity', D, '10:00', '12:00')] });
    expect(submitBooking(db, hr, id, {})).toBe('confirmed');
    expect(() => createBooking(db, hr, { title: 'Зовнішній', event_kind: 'external', company_id: 'co-alfa', event_format: 'Нарада', participants: 8, slots: [] })).toThrow(/адміністратор/);
  });
  it('попередження треба підтвердити; конфлікт замовник подає, а погодити його не можна, доки адміністратор не розвів заходи', () => {
    const db = freshDb();
    const id = draft(db, customer(db), { participants: 150 });
    expect(() => submitBooking(db, customer(db), id, {})).toThrow(expect.objectContaining({ code: 'warnings_not_acknowledged' }));
    expect(submitBooking(db, customer(db), id, { acknowledge_warnings: true })).toBe('pending');
    const id2 = draft(db);
    expect(() => submitBooking(db, customer(db), id2, {})).toThrow(expect.objectContaining({ code: 'warnings_not_acknowledged' }));
    expect(submitBooking(db, customer(db), id2, { acknowledge_warnings: true })).toBe('pending');
    expect(() => approveBooking(db, admin(db), id2, {})).toThrow(expect.objectContaining({ code: 'conflict' }));
    // адміністратор, що підтверджує одразу, конфлікт не обходить
    const id3 = draft(db, admin(db), { company_id: 'co-trading' });
    expect(() => submitBooking(db, admin(db), id3, { acknowledge_warnings: true })).toThrow(expect.objectContaining({ code: 'conflict' }));
  });
  it('адміністратор створює одразу підтверджене', () => {
    const db = freshDb();
    const id = draft(db, admin(db), { company_id: 'co-trading' });
    expect(submitBooking(db, admin(db), id, {})).toBe('confirmed');
  });
});

describe('погодження, зміни, скасування', () => {
  it('замовник у підтвердженому не міняє зал сам — лише через запит на зміну', () => {
    const db = freshDb();
    const id = draft(db);
    submitBooking(db, customer(db), id, {});
    approveBooking(db, admin(db), id, {});
    expect(() => updateBooking(db, customer(db), id, { slots: [slot('room-excellence', D, '10:00', '17:00')] } as any)).toThrow(expect.objectContaining({ code: 'change_request_required' }));
    updateBooking(db, customer(db), id, { notes: 'Потрібен доступ о 9:30' } as any);
    const crId = requestChange(db, customer(db), id, { participants: 25 } as any, 'Додались люди');
    decideChange(db, admin(db), crId, true);
    expect(getBooking(db, id)!.participants).toBe(25);
  });
  it('скасування менше ніж за 2 робочі дні — пізнє', () => {
    const db = freshDb();
    const id = createBooking(db, customer(db), { title: 'Скоро', event_format: 'Нарада', participants: 8, slots: [slot('room-unity', '2027-01-12', '14:00', '15:00')] });
    submitBooking(db, customer(db), id, {});
    approveBooking(db, admin(db), id, {});
    expect(cancelBooking(db, customer(db), id, 'cr-moved').is_late).toBe(true);
    const id2 = draft(db);
    submitBooking(db, customer(db), id2, {});
    approveBooking(db, admin(db), id2, {});
    expect(cancelBooking(db, customer(db), id2, 'cr-moved').is_late).toBe(false);
    expect(requests(db, id2).every((r) => r.status === 'cancelled')).toBe(true);
  });
  it('заступник погоджує лише під час доручення, і дія позначена «за дорученням»', () => {
    const db = freshDb();
    const id = draft(db);
    submitBooking(db, customer(db), id, {});
    expect(() => approveBooking(db, buildActor(db, 'u-deputy', 'admin_deputy'), id, {})).toThrow(/прав/);
    db.insert('delegations', { id: newId(), from_user_id: 'u-admin', to_user_id: 'u-deputy', valid_from: at('2027-01-11', '00:00'), valid_to: at('2027-01-16', '00:00'), created_at: NOW });
    approveBooking(db, buildActor(db, 'u-deputy', 'admin_deputy'), id, {});
    expect(getBooking(db, id)!.approved_on_behalf_of).toBe('u-admin');
  });
});

describe('запити службам', () => {
  it('строки відправки: кейтеринг за 3 робочі дні о 09:00, клінінг у день заходу о 08:00', () => {
    const db = freshDb();
    const id = draft(db, customer(db), { items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at(D, '11:00') }], layout_type: 'u_shape' });
    submitBooking(db, customer(db), id, {});
    approveBooking(db, admin(db), id, {});
    const r = Object.fromEntries(requests(db, id).map((x) => [x.code, x]));
    expect(Object.keys(r).sort()).toEqual(['catering', 'cleaning', 'furniture']);
    expect(r.catering.scheduled_send_at).toBe(at('2027-01-15', '09:00'));
    expect(r.cleaning.scheduled_send_at).toBe(at(D, '08:00'));
    expect(r.catering.change_deadline).toBe(at('2027-01-18', '17:00'));
  });
  it('пізнє підтвердження — запит іде одразу з позначкою «терміново»', () => {
    const db = freshDb();
    const id = createBooking(db, customer(db), { title: 'Завтра', event_format: 'Нарада', participants: 10, slots: [slot('room-unity', '2027-01-12', '10:00', '12:00')], items: [{ service_item_id: 'si-water', quantity: 3 }] });
    submitBooking(db, customer(db), id, { acknowledge_warnings: true });
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    const cat = requests(db, id).find((r) => r.code === 'catering')!;
    expect(cat.status).toBe('sent');
    expect(cat.is_urgent).toBe(1);
    expect(notes(db, 'service_request_new').some((n) => n.user_id === 'u-catering' && n.link_kind === 'provider')).toBe(true);
  });
  it('тік відправляє запит у строк, без підтвердження — ескалація; зміна після відправки повертає на прийняття', () => {
    const db = freshDb();
    const id = draft(db, customer(db), { items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at(D, '11:00') }] });
    submitBooking(db, customer(db), id, {});
    approveBooking(db, admin(db), id, {});
    clock.set(at('2027-01-15', '09:00'));
    expect(tick(db).sent).toBeGreaterThan(0);
    let cat = requests(db, id).find((r) => r.code === 'catering')!;
    expect(cat.status).toBe('sent');
    expect(cat.is_urgent).toBe(0);
    clock.set(at('2027-01-18', '09:30')); // минуло 8 робочих годин
    expect(tick(db).escalated).toBe(1);
    providerAction(db, actor(db, 'u-catering', 'provider'), cat.id, 'accept');
    updateBooking(db, admin(db), id, { participants: 24, items: [{ service_item_id: 'si-coffee', quantity: 24, serve_at: at(D, '11:00') }], acknowledge_warnings: true } as any);
    cat = requests(db, id).find((r) => r.code === 'catering')!;
    expect(cat.status).toBe('sent');
    expect(cat.changed_since_sent).toBe(1);
    expect(JSON.parse(cat.changes_json)[0].summary).toMatch(/учасників було 20, стало 24/);
  });
  it('виконавець не бачить і не змінює запити чужої служби', () => {
    const db = freshDb();
    const id = draft(db, customer(db), { items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at(D, '11:00') }] });
    submitBooking(db, customer(db), id, {});
    approveBooking(db, admin(db), id, {});
    const cat = requests(db, id).find((r) => r.code === 'catering')!;
    expect(() => providerAction(db, actor(db, 'u-tech', 'provider'), cat.id, 'accept')).toThrow(/іншої служби/);
  });
});

describe('видимість і фонові правила', () => {
  it('чужий бізнес бачить лише «зайнято», свій — деталі', () => {
    const db = freshDb();
    const id = draft(db);
    submitBooking(db, customer(db), id, {});
    const from = at(D, '00:00');
    const to = at('2027-01-21', '00:00');
    const other = calendar(db, actor(db, 'u-hr-grids', 'customer'), from, to).events.find((e) => e.slot_id)!;
    expect(other.visibility).toBe('busy');
    expect((other as any).title).toBeUndefined();
    const own = calendar(db, customer(db), from, to).events[0];
    expect(own.visibility).toBe('full');
    db.run(`INSERT INTO settings(key, value_json) VALUES ('busy_visibility', '"titles"')`);
    expect(calendar(db, actor(db, 'u-hr-grids', 'customer'), from, to).events[0].visibility).toBe('title');
  });
  it('секція 218.1 зайнята — у календарі видно, що через неї зайнята вся зала', () => {
    const db = freshDb();
    const id = createBooking(db, admin(db), { title: 'Секція', event_format: 'Тренінг', company_id: 'co-energo', participants: 30, slots: [slot('room-218-1', D, '10:00', '12:00')] });
    submitBooking(db, admin(db), id, {});
    const cal = calendar(db, admin(db), at(D, '00:00'), at('2027-01-21', '00:00'));
    expect(cal.blocked_via.some((v) => v.room_id === 'room-218' && v.through_room_id === 'room-218-1')).toBe(true);
  });
  it('резерв минув — «потребує перевірки», минулий захід — «проведено»', () => {
    const db = freshDb();
    const id = draft(db);
    submitBooking(db, customer(db), id, { acknowledge_warnings: true });
    db.update('bookings', id, { status: 'tentative', hold_until: at('2027-01-12', '18:00') });
    clock.set(at('2027-01-13', '09:00'));
    expect(tick(db).holds_expired).toBe(1);
    expect(getBooking(db, id)!.needs_review).toBe(1);
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    clock.set(at('2027-01-21', '09:00'));
    tick(db);
    expect(getBooking(db, id)!.status).toBe('completed');
  });
  it('справжній лист ставиться в чергу лише учаснику стенду, з увімкненим перемикачем і за дією учасника, а не гостя', () => {
    const db = freshDb();
    db.insert('users', { id: 'p-1', full_name: 'Учасник Тестовий', email: 'p1@example.com', company_id: 'co-academy', kind: 'participant', created_at: NOW });
    db.insert('user_roles', { user_id: 'p-1', role: 'admin' });
    const id = draft(db);
    submitBooking(db, customer(db), id, {});
    expect(db.all(`SELECT * FROM notifications WHERE mail_status = 'queued'`)).toHaveLength(0);
    db.run(`INSERT INTO meta(key, value) VALUES ('real_mail', '1')`);
    const id2 = createBooking(db, customer(db), { title: 'Ще', event_format: 'Нарада', participants: 5, slots: [slot('room-excellence', D, '10:00', '11:00')] });
    submitBooking(db, { ...customer(db), sessionVia: 'guest' }, id2, {});
    expect(db.all(`SELECT * FROM notifications WHERE mail_status = 'queued'`)).toHaveLength(0);
    const id3 = createBooking(db, customer(db), { title: 'І ще', event_format: 'Нарада', participants: 5, slots: [slot('room-excellence', D, '14:00', '15:00')] });
    submitBooking(db, { ...customer(db), sessionVia: 'invite' }, id3, { acknowledge_warnings: true });
    const q = db.all<any>(`SELECT * FROM notifications WHERE mail_status = 'queued'`);
    expect(q.map((n) => n.user_id)).toEqual(['p-1']);
    expect(kyiv(q[0].mail_next_at).isValid).toBe(true);
  });
});

describe('правки за аудитом 2026-12-21', () => {
  it('«Виконано» — лише з дня заходу; лист і тексти без сирих кодів і «×»', () => {
    const db = freshDb();
    const id = draft(db, customer(db), { items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at(D, '11:00') }] });
    submitBooking(db, customer(db), id, {});
    approveBooking(db, admin(db), id, {});
    clock.set(at('2027-01-15', '09:00'));
    tick(db);
    const cat = requests(db, id).find((r) => r.code === 'catering')!;
    providerAction(db, actor(db, 'u-catering', 'provider'), cat.id, 'accept');
    expect(() => providerAction(db, actor(db, 'u-catering', 'provider'), cat.id, 'done')).toThrow(/в день заходу/);
    const mail = notes(db, 'service_request_new').find((n) => n.user_id === 'u-catering')!;
    expect(mail.body_text).toMatch(/20 учасників/);
    expect(mail.body_text).not.toMatch(/[×→]/);
    expect(() => providerAction(db, actor(db, 'u-catering', 'provider'), cat.id, 'accept')).toThrow(/Запит уже прийнято/);
    clock.set(at(D, '08:00'));
    providerAction(db, actor(db, 'u-catering', 'provider'), cat.id, 'done');
  });
});

describe('запит на зміну: один лист замовнику', () => {
  it('після погодження зміни — лише «Зміну погоджено» з тим, що змінилось', () => {
    const db = freshDb();
    const id = draft(db);
    submitBooking(db, customer(db), id, { acknowledge_warnings: true });
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    const before = getBooking(db, id)!.participants;
    const cr = requestChange(db, customer(db), id, { participants: before + 2 } as any, 'Більше людей');
    decideChange(db, admin(db), cr, true);
    expect(notes(db, 'booking_changed')).toHaveLength(0);
    const letter = notes(db, 'change_decided')[0];
    expect(letter.body_text).toContain(`Учасників було ${before}, стало ${before + 2}`);
    const summary = db.get<any>(`SELECT summary FROM audit WHERE action = 'change_requested'`)!.summary;
    expect(summary).toBe('Запит на зміну: кількість учасників. Причина: Більше людей');
  });
});
