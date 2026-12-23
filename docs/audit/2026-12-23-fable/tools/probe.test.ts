// Проби аудиту (лише в копії): як поводиться код там, де тестів немає. Кожна проба друкує факт, а не стверджує.
import { afterEach, describe, it } from 'vitest';
import { approveBooking, cancelBooking, createBooking, getBooking, submitBooking } from '../src/domain/bookings.ts';
import { tick } from '../src/domain/jobs.ts';
import { Rules, matchApprovalRules } from '../src/domain/rules.ts';
import { clock, kyiv, WorkCalendar, atKyiv, kyivDate } from '../src/domain/time.ts';
import { calendar } from '../src/domain/views.ts';
import { dashboard } from '../src/domain/stats.ts';
import { mailConfigFromEnv, processMailQueue } from '../src/mail/queue.ts';
import { actor, admin, at, customer, freshDb, slot } from './helpers.ts';

afterEach(() => clock.set(null));
const out: string[] = [];
const say = (k: string, v: unknown) => { const line = `PROBE ${k} = ${typeof v === 'string' ? v : JSON.stringify(v)}`; out.push(line); console.log(line); };
const k = (iso: string | null | undefined) => (iso ? kyiv(iso).toFormat('ccc dd.MM.yyyy HH:mm ZZ') : String(iso));

describe('проби', () => {
  it('календар: has_auto_confirm_rule для літнього правила в січні', () => {
    const db = freshDb();
    const cal = calendar(db, customer(db), at('2027-01-13', '00:00'), at('2027-01-14', '00:00'));
    say('calendar.coworking.has_auto_confirm_rule@2027-01-11', cal.rooms.find((r) => r.id === 'room-coworking')!.has_auto_confirm_rule);
    say('matchApprovalRules.coworking@2027-01-13', matchApprovalRules(db, 'u-hr-trading', [slot('room-coworking', '2027-01-13', '10:00', '11:00')]));
    // правило, що скінчилось учора, о 00:30 за Києвом
    db.insert('approval_rules', { id: 'rule-x', room_id: 'room-cinema', valid_to: '2027-01-11', comment: 'x', created_by: 'u-admin', created_at: at('2027-01-01', '09:00') });
    clock.set(at('2027-01-12', '00:30'));
    const cal2 = calendar(db, customer(db), at('2027-01-13', '00:00'), at('2027-01-14', '00:00'));
    say('calendar.cinema.has_auto_confirm_rule@12.01 00:30 (правило до 11.01)', cal2.rooms.find((r) => r.id === 'room-cinema')!.has_auto_confirm_rule);
  });

  it('перехід на літній час 28.03.2027', () => {
    const db = freshDb();
    const cal = new WorkCalendar(db);
    say('addWorkingHours(пт 26.03 16:00, 8)', k(cal.addWorkingHours(at('2027-03-26', '16:00'), 8)));
    say('atKyiv(28.03, 03:30) — неіснуючий час', k(atKyiv('2027-03-28', '03:30')));
    say('atKyiv(31.10, 03:30) — двозначний час', k(atKyiv('2027-10-31', '03:30')) + ' / ' + atKyiv('2027-10-31', '03:30'));
    clock.set(at('2027-03-22', '09:00'));
    const id = createBooking(db, customer(db), { title: 'Після переходу', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', '2027-03-30', '10:00', '17:00')], items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at('2027-03-30', '11:00') }] });
    clock.set(at('2027-03-26', '16:00'));
    submitBooking(db, customer(db), id, { acknowledge_warnings: true });
    say('respond_by (подано пт 26.03 16:00)', k(getBooking(db, id)!.respond_by));
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    const reqs = db.all<any>(`SELECT t.code, r.status, r.scheduled_send_at, r.change_deadline, r.accept_due_at FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE booking_id = $b`, { b: id });
    for (const r of reqs) say(`запит ${r.code}`, `${r.status}, відправка ${k(r.scheduled_send_at)}, змінити до ${k(r.change_deadline)}, прийняти до ${k(r.accept_due_at)}`);
    const slots = db.all<any>('SELECT * FROM booking_slots WHERE booking_id = $b', { b: id });
    say('слот 30.03: blocked', `${k(slots[0].blocked_from)} — ${k(slots[0].blocked_to)}`);
    say('пізнє скасування пт 26.03 16:00 (захід вт 30.03)', cancelBooking(db, admin(db), id, db.get<{ id: string }>('SELECT id FROM cancellation_reasons LIMIT 1')!.id).is_late);
    // захід у ніч переходу
    const r = new Rules(db).check({ slots: [{ room_id: 'room-unity', start_at: at('2027-03-27', '22:00'), end_at: at('2027-03-28', '05:00') }], participants: 5 });
    say('слот через ніч переходу: коди', r.violations.map((v) => v.code));
    say('слот через ніч переходу: тривалість, год', (new Date(r.slots[0].end_at).getTime() - new Date(r.slots[0].start_at).getTime()) / 3600000);
    const d = dashboard(db, { from: '2027-03-22', to: '2027-03-28' });
    say('dashboard 22–28.03 working_days', d.working_days);
  });

  it('перехід на зимовий час 31.10.2027', () => {
    const db = freshDb();
    clock.set(at('2027-10-25', '09:00'));
    const cal = new WorkCalendar(db);
    say('addWorkingHours(пт 29.10 16:00, 8)', k(cal.addWorkingHours(at('2027-10-29', '16:00'), 8)));
    const id = createBooking(db, admin(db), { title: 'Неділя', event_format: 'Тренінг', participants: 20, company_id: 'co-energo', slots: [slot('room-unity', '2027-10-31', '10:00', '12:00')] });
    say('submit у неділю 31.10 (без підтвердження попереджень)', (() => { try { return submitBooking(db, admin(db), id, {}); } catch (e) { return (e as any).code + ':' + (e as any).details?.violations?.map((v: any) => v.code); } })());
    clock.set(at('2027-10-30', '23:30'));
    say('нагадування про резерв: now+1 доба', k(new Date(clock.now().getTime() + 86400000).toISOString()));
  });

  it('свята: робочий календар', () => {
    const db = freshDb();
    db.insert('work_calendar', { date: '2027-01-18', is_working: 0, name: 'Вигадане свято' } as any);
    db.insert('work_calendar', { date: '2027-01-16', is_working: 1, name: 'Робоча субота' } as any);
    const id = createBooking(db, customer(db), { title: 'Зі святом', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', '2027-01-20', '10:00', '17:00')], items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at('2027-01-20', '11:00') }] });
    submitBooking(db, customer(db), id, { acknowledge_warnings: true });
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    const cat = db.get<any>(`SELECT r.* FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE booking_id = $b AND t.code = 'catering'`, { b: id });
    say('кейтеринг зі святом пн 18.01 і робочою сб 16.01: відправка', k(cat.scheduled_send_at));
    say('isAfterHours у свято пн 18.01 10–12', new Rules(db).isAfterHours(at('2027-01-18', '10:00'), at('2027-01-18', '12:00')));
    say('isAfterHours у робочу сб 16.01 10–12', new Rules(db).isAfterHours(at('2027-01-16', '10:00'), at('2027-01-16', '12:00')));
    clock.set(at('2027-01-15', '10:00'));
    say('пізнє скасування пт 15.01 (свято пн, робоча сб)', cancelBooking(db, admin(db), id, db.get<{ id: string }>('SELECT id FROM cancellation_reasons LIMIT 1')!.id).is_late);
  });

  it('межа року: номер заявки', () => {
    const db = freshDb();
    clock.set('2026-12-31T21:30:00.000Z'); // 23:30 за Києвом 31.12
    const a = createBooking(db, admin(db), { title: 'Старий рік', event_format: 'Нарада', participants: 5, company_id: 'co-energo', slots: [] });
    clock.set('2026-12-31T22:30:00.000Z'); // 00:30 за Києвом 01.01
    const b = createBooking(db, admin(db), { title: 'Новий рік', event_format: 'Нарада', participants: 5, company_id: 'co-energo', slots: [] });
    say('номери на межі року', [getBooking(db, a)!.number, getBooking(db, b)!.number]);
  });

  it('черга листів уночі й денний ліміт', async () => {
    const db = freshDb();
    db.run(`INSERT INTO meta(key, value) VALUES ('real_mail', '1')`);
    db.insert('users', { id: 'p-1', full_name: 'Учасник Тестовий', email: 'p1@corp.ua', company_id: 'co-academy', kind: 'participant', created_at: at('2027-01-11', '09:00') });
    const letter = (id: string) => db.insert('notifications', { id, user_id: 'p-1', to_email: 'p1@corp.ua', template: 't', subject: id, body_text: '', link_path: null, link_kind: 'app', button_label: null, created_at: clock.now().toISOString(), mail_status: 'queued', mail_next_at: clock.now().toISOString() });
    clock.set(at('2027-01-11', '23:00'));
    letter('n1');
    const sent: string[] = [];
    say('черга о 23:00', await processMailQueue(db, async (m) => { sent.push(m.subject); }, mailConfigFromEnv({})));
    say('лист перенесено на', k(db.get<any>(`SELECT mail_next_at FROM notifications WHERE id = 'n1'`).mail_next_at));
    clock.set(at('2027-01-12', '09:00'));
    for (let i = 0; i < 5; i++) letter('m' + i);
    say('черга о 09:00 з лімітом 3 на день', await processMailQueue(db, async (m) => { sent.push(m.subject); }, { ...mailConfigFromEnv({}), dailyLimit: 3 }));
    say('надіслано', sent);
  });

  it('тік: багатоденний захід, резерв, прострочена відповідь', () => {
    const db = freshDb();
    const id = createBooking(db, customer(db), { title: 'Два дні', event_format: 'Тренінг', participants: 10, slots: [slot('room-unity', '2027-01-19', '10:00', '12:00'), slot('room-unity', '2027-01-20', '10:00', '12:00')] });
    submitBooking(db, customer(db), id, { acknowledge_warnings: true });
    clock.set(at('2027-01-12', '09:00'));
    say('tick через добу після подання', tick(db));
    say('tick ще раз', tick(db));
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    clock.set(at('2027-01-19', '13:00'));
    tick(db);
    say('статус після першого дня', getBooking(db, id)!.status);
    clock.set(at('2027-01-20', '13:00'));
    tick(db);
    say('статус після другого дня', getBooking(db, id)!.status);
  });
});
