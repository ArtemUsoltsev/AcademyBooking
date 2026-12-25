// Питання замовнику, відкликання погодження, перевірка готовності напередодні (П-55, П-56).
import { afterEach, describe, expect, it } from 'vitest';
import { allowedActions, answerQuestion, approveBooking, askCustomer, createBooking, getBooking, reopenBooking, requestChange, submitBooking, updateBooking } from '../src/domain/bookings.ts';
import { tick } from '../src/domain/jobs.ts';
import { providerAction } from '../src/domain/services.ts';
import { clock } from '../src/domain/time.ts';
import { actor, admin, at, customer, freshDb, slot } from './helpers.ts';

type TestDb = ReturnType<typeof freshDb>;
const D = '2027-01-20';
afterEach(() => clock.set(null));
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return 'гаразд'; };
const notes = (db: TestDb, t: string) => db.all<any>('SELECT * FROM notifications WHERE template = $t', { t });
const requests = (db: TestDb, id: string) => db.all<any>('SELECT * FROM service_requests WHERE booking_id = $b ORDER BY created_at, rowid', { b: id });
function pending(db: TestDb, extra: Record<string, any> = {}) {
  const id = createBooking(db, customer(db), { title: 'Тренінг', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', D, '10:00', '16:00')], ...extra });
  submitBooking(db, customer(db), id, { acknowledge_warnings: true });
  return id;
}
const coffee = { items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at(D, '11:00') }] };
const actions = (db: TestDb, a: any, id: string) => allowedActions(db, a, getBooking(db, id)!);

describe('питання замовнику', () => {
  it('зупиняє строк відповіді, відповідь запускає його заново', () => {
    const db = freshDb();
    const id = pending(db);
    const due = getBooking(db, id)!.respond_by;
    askCustomer(db, admin(db), id, ' Скільки столів? ');
    expect(getBooking(db, id)).toMatchObject({ status: 'pending', question: 'Скільки столів?', answered_at: null });
    expect(actions(db, customer(db), id)).toContain('answer');
    expect(notes(db, 'booking_question')).toHaveLength(1);
    clock.set(at('2027-01-14', '09:00'));
    expect(tick(db).respond_overdue).toBe(0);
    answerQuestion(db, customer(db), id, 'Шість');
    expect(getBooking(db, id)!.respond_by > due).toBe(true);
    expect(notes(db, 'booking_answered')[0].body_text).toContain('Відповідь: Шість');
    expect(code(() => answerQuestion(db, customer(db), id, 'Ще раз'))).toBe('invalid_state');
    clock.set(at('2027-01-18', '09:00'));
    expect(tick(db).respond_overdue).toBe(1);
  });
  it('зміна заявки замовником — теж відповідь, а зміна адміністратором — ні', () => {
    const db = freshDb();
    const id = pending(db);
    askCustomer(db, admin(db), id, 'Яка кількість?');
    updateBooking(db, admin(db), id, { notes: 'дзвонили' } as any);
    expect(getBooking(db, id)!.answered_at).toBeNull();
    updateBooking(db, customer(db), id, { participants: 22 } as any);
    expect(getBooking(db, id)).toMatchObject({ answer: null, respond_overdue_notified: 0 });
    expect(getBooking(db, id)!.answered_at).not.toBeNull();
  });
  it('чужий бізнес не бачить і не відповідає; погоджену не питають; застаріле — 409', () => {
    const db = freshDb();
    const id = pending(db);
    const seen = getBooking(db, id)!.version;
    askCustomer(db, admin(db), id, 'Питання', seen);
    expect(code(() => askCustomer(db, admin(db), id, 'Ще', seen))).toBe('stale_version');
    expect(code(() => answerQuestion(db, actor(db, 'u-hr-energo', 'customer'), id, 'так'))).toBe('not_found');
    expect(code(() => askCustomer(db, customer(db), id, 'я?'))).toBe('forbidden');
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    expect(code(() => askCustomer(db, admin(db), id, 'пізно'))).toBe('invalid_state');
    expect(actions(db, customer(db), id)).not.toContain('answer');
  });
});

describe('відкликання погодження', () => {
  it('заявка знову чекає, служби отримують скасування, нове погодження створює запити знову', () => {
    const db = freshDb();
    const id = pending(db, coffee);
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    const before = requests(db, id);
    expect(before.length).toBeGreaterThan(0);
    reopenBooking(db, admin(db), id, 'Погодили не ту заявку');
    expect(getBooking(db, id)).toMatchObject({ status: 'pending', approved_at: null, approval_rule_id: null });
    expect(requests(db, id).every((r) => r.status === 'cancelled')).toBe(true);
    expect(notes(db, 'booking_reopened')).toHaveLength(1);
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    const open = requests(db, id).filter((r) => r.status !== 'cancelled');
    expect(open.map((r) => r.service_type_id).sort()).toEqual(before.map((r) => r.service_type_id).sort());
  });
  it('лише до початку, лише без запиту на зміну і лише адміністратор', () => {
    const db = freshDb();
    const id = pending(db);
    expect(code(() => reopenBooking(db, admin(db), id, 'x'))).toBe('invalid_state');
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    expect(code(() => reopenBooking(db, customer(db), id, 'x'))).toBe('forbidden');
    expect(code(() => reopenBooking(db, admin(db), id, '  '))).toBe('reason_required');
    requestChange(db, customer(db), id, { participants: 22 } as any);
    expect(code(() => reopenBooking(db, admin(db), id, 'x'))).toBe('invalid_state');
    db.run(`UPDATE change_requests SET status = 'rejected'`);
    clock.set(at(D, '10:00'));
    expect(actions(db, admin(db), id)).not.toContain('reopen');
    expect(code(() => reopenBooking(db, admin(db), id, 'x'))).toBe('invalid_state');
  });
});

describe('готовність напередодні', () => {
  it('один сигнал про неприйняте й проблеми, про готове — тиша', () => {
    const db = freshDb();
    const id = pending(db, coffee);
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    clock.set(at('2027-01-19', '13:59')); tick(db);
    expect(notes(db, 'service_not_ready')).toHaveLength(0);
    clock.set(at('2027-01-19', '14:00'));
    expect(tick(db).not_ready_reminded).toBe(1);
    expect(tick(db).not_ready_reminded).toBe(0);
    expect(notes(db, 'service_not_ready')[0].body_text).toContain('запит не прийнято');
  });
  it('усе прийнято — мовчить', () => {
    const db = freshDb();
    const id = pending(db, coffee);
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    clock.set(at('2027-01-19', '10:00')); tick(db);
    for (const r of requests(db, id)) if (r.status === 'sent') providerAction(db, admin(db), r.id, 'accept');
    clock.set(at('2027-01-19', '15:00'));
    expect(tick(db).not_ready_reminded).toBe(0);
  });
});
