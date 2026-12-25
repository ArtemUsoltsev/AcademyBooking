// Статистика замість оплат: дешборд і дані для вивантажень (docs/11-lifecycle.md, розділ 10).
import { parse, type Db } from '../db/db.ts';
import { getSettings } from './settings.ts';
import { ruleDescription } from './views.ts';
import { atKyiv, hoursBetween, kyiv, kyivDate, WorkCalendar } from './time.ts';

export interface StatsFilter {
  from: string; // YYYY-MM-DD
  to: string;
  room_id?: string | null;
  company_id?: string | null;
  user_id?: string | null;
  event_kind?: string | null;
}

interface BRow {
  id: string; number: string; title: string; status: string; company_id: string; company: string; company_kind: string;
  created_by: string | null; author: string | null; participants: number; event_kind: string; event_format: string;
  approval_rule_id: string | null; is_late_cancellation: number; cancelled_at: string | null; submitted_at: string | null;
  approved_at: string | null; approved_on_behalf_of: string | null; approved_by: string | null; cancelled_by: string | null; first_start: string; not_held: number; after_hours: number; created_at: string;
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const r1 = (x: number) => Math.round(x * 10) / 10;

const bounds = (f: StatsFilter) => ({ from: atKyiv(f.from, '00:00'), to: atKyiv(kyiv(atKyiv(f.to, '00:00')).plus({ days: 1 }).toISODate()!, '00:00') });
/** Ідентифікатори для `IN (SELECT value FROM json_each($ids))`: рядки заявок періоду читає база, а не перебір усієї історії. */
export const idList = (xs: Iterable<string>) => JSON.stringify([...xs]);
export const IN_IDS = 'IN (SELECT value FROM json_each($ids))';

interface SRow { booking_id: string; room_id: string | null; start_at: string; end_at: string; status: string; company_id: string; company: string; company_kind: string; outcome: string | null; actual_start_at: string | null; actual_end_at: string | null }
/**
 * Дні заходів, що припадають на період, — за датою самого дня, а не першого дня заявки:
 * захід 29 січня і 1–2 лютого дає свої години кожному місяцю. Зал у фільтрі відбирає теж дні, а не всю заявку.
 */
function periodSlots(db: Db, f: StatsFilter): SRow[] {
  return db.all<SRow>(
    `SELECT s.booking_id, s.room_id, s.start_at, s.end_at, s.outcome, s.actual_start_at, s.actual_end_at, b.status, b.company_id, c.short_name AS company, c.kind AS company_kind
     FROM booking_slots s JOIN bookings b ON b.id = s.booking_id JOIN companies c ON c.id = b.company_id
     WHERE s.start_at >= $from AND s.start_at < $to
       AND b.status <> 'draft' AND NOT (b.status = 'cancelled' AND b.submitted_at IS NULL)
       AND ($company IS NULL OR b.company_id = $company) AND ($user IS NULL OR b.created_by = $user)
       AND ($kind IS NULL OR b.event_kind = $kind) AND ($room IS NULL OR s.room_id = $room)`,
    { ...bounds(f), company: f.company_id ?? null, user: f.user_id ?? null, kind: f.event_kind ?? null, room: f.room_id ?? null },
  );
}

export function periodBookings(db: Db, f: StatsFilter): BRow[] {
  const { from: fromIso, to: toIso } = bounds(f);
  return db.all<BRow>(
    `SELECT b.id, b.number, b.title, b.status, b.company_id, b.created_by, b.participants, b.event_kind, b.event_format, b.approval_rule_id, b.is_late_cancellation, b.cancelled_at, b.cancelled_by,
            b.submitted_at, b.approved_at, b.approved_by, b.approved_on_behalf_of, b.after_hours, b.created_at, c.short_name AS company, c.kind AS company_kind, u.full_name AS author,
            (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = b.id) AS first_start,
            NOT EXISTS (SELECT 1 FROM booking_slots s WHERE s.booking_id = b.id AND s.outcome IS NOT 'not_held') AS not_held
     FROM bookings b JOIN companies c ON c.id = b.company_id LEFT JOIN users u ON u.id = b.created_by
     WHERE b.status <> 'draft' AND NOT (b.status = 'cancelled' AND b.submitted_at IS NULL) -- видалена чернетка — не скасування
       AND b.id IN (SELECT booking_id FROM booking_slots WHERE start_at >= $from AND start_at < $to) -- індекс за часом звужує пошук
       AND (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = b.id) >= $from
       AND (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = b.id) < $to
       AND ($company IS NULL OR b.company_id = $company)
       AND ($user IS NULL OR b.created_by = $user)
       AND ($kind IS NULL OR b.event_kind = $kind)
       AND ($room IS NULL OR EXISTS (SELECT 1 FROM booking_slots s WHERE s.booking_id = b.id AND s.room_id = $room))
     ORDER BY first_start`,
    { from: fromIso, to: toIso, company: f.company_id ?? null, user: f.user_id ?? null, kind: f.event_kind ?? null, room: f.room_id ?? null },
  );
}

export function dashboard(db: Db, f: StatsFilter) {
  const s = getSettings(db);
  const cal = new WorkCalendar(db);
  const days = cal.workingDaysIn(f.from, f.to);
  // Норма — utilization_norm_hours (9) у кожен робочий день; у чисельнику всі заброньовані години, тож понад 100% можливо.
  const dayHours = s.utilization_norm_hours;
  const bookings = periodBookings(db, f);
  const byId = new Map(bookings.map((b) => [b.id, b]));
  const ids = idList(byId.keys());
  const slots = periodSlots(db, f);
  const rooms = db.all<any>(`SELECT id, name, capacity FROM rooms WHERE kind = 'bookable' ORDER BY sort_order`).filter((r) => !f.room_id || r.id === f.room_id);
  const held = (st: string) => st === 'confirmed' || st === 'completed';
  // «Не відбувся» години не займає; записаний фактичний час важливіший за план
  const took = (x: SRow) => held(x.status) && x.outcome !== 'not_held';
  const span = (x: SRow): [number, number] => [new Date(x.actual_start_at ?? x.start_at).getTime(), new Date(x.actual_end_at ?? x.end_at).getTime()];
  const spent = (x: SRow) => { const [a, b] = span(x); return Math.max(0, b - a) / 3600000; };

  // 1. Завантаження залів
  const available = days.length * dayHours;
  const utilization = rooms.map((r) => {
    const mine = slots.filter((x) => x.room_id === r.id);
    const booked = mine.filter(took).reduce((h, x) => h + spent(x), 0);
    const lost = mine.filter((x) => x.status === 'cancelled').reduce((h, x) => h + hoursBetween(x.start_at, x.end_at), 0);
    return { room_id: r.id, room_name: r.name, booked_hours: r1(booked), available_hours: available, utilization_pct: pct(booked, available), cancelled_hours: r1(lost), events: new Set(mine.filter(took).map((x) => x.booking_id)).size };
  });

  // теплова карта: день тижня × година, % зайнятих зало-годин
  const heat: number[][] = Array.from({ length: 5 }, () => Array(24).fill(0));
  const dayCount = [0, 0, 0, 0, 0];
  for (const d of days) { const wd = kyiv(atKyiv(d, '12:00')).weekday; if (wd <= 5) dayCount[wd - 1]++; }
  const fromH = Number(s.working_hours_from.slice(0, 2));
  const toH = Number(s.working_hours_to.slice(0, 2));
  const roomIds = new Set(rooms.map((r) => r.id));
  for (const x of slots.filter((x) => took(x) && roomIds.has(x.room_id))) {
    const [a, b] = span(x);
    // ділимо за межами годин: захід 09:30–10:30 — це пів години о 9-й і пів о 10-й
    for (let t = a; t < b;) {
      const end = Math.min(b, (Math.floor(t / 3600000) + 1) * 3600000);
      const k = kyiv(new Date(t).toISOString());
      if (k.weekday <= 5) heat[k.weekday - 1][k.hour] += (end - t) / 3600000;
      t = end;
    }
  }
  const heatmap = heat.map((row, i) => ({
    weekday: i + 1,
    hours: row.slice(fromH, toH).map((v, j) => ({ hour: fromH + j, pct: pct(v, rooms.length * (dayCount[i] || 1)) })),
  }));

  // 2. Бізнеси: 10 бізнесів групи (з Академією) і ключові клієнти — кожен окремо, інші зовнішні клієнти — одним рядком
  const EXT = { id: 'external', name: 'Інші зовнішні клієнти' };
  const segmentOf = new Map(db.all<{ id: string; segment: string | null }>('SELECT id, segment FROM companies').map((c) => [c.id, c.segment]));
  const groupOf = (id: string, name: string, kind: string) => (kind === 'external' && segmentOf.get(id) !== 'key' ? EXT : { id, name });
  const extOrgs = new Set<string>();
  const byCompany = new Map<string, any>();
  const months = new Map<string, Map<string, number>>();
  const rowOf = (x: { company_id: string; company: string; company_kind: string }) => {
    const g = groupOf(x.company_id, x.company, x.company_kind);
    if (g.id === EXT.id) extOrgs.add(x.company_id);
    let c = byCompany.get(g.id);
    if (!c) byCompany.set(g.id, c = { company_id: g.id, company: g.name, kind: x.company_kind, segment: x.company_kind === 'external' ? (g.id === EXT.id ? 'other' : 'key') : null, events: 0, hours: 0, participants: 0, cancelled: 0, late_cancelled: 0, submitted: 0 });
    return c;
  };
  // заявку рахуємо раз — за першим днем; години — за днями
  for (const b of bookings) {
    const c = rowOf(b);
    c.submitted++;
    if (held(b.status) && !b.not_held) { c.events++; c.participants += b.participants; }
    if (b.status === 'cancelled') { c.cancelled++; if (b.is_late_cancellation) c.late_cancelled++; }
  }
  for (const x of slots.filter(took)) rowOf(x).hours += spent(x);
  const allCompanies = db.all<any>(`SELECT id, short_name, kind FROM companies WHERE is_active = 1`);
  for (const c of allCompanies) {
    const g = groupOf(c.id, c.short_name, c.kind);
    if (!byCompany.has(g.id) && !f.company_id) byCompany.set(g.id, { company_id: g.id, company: g.name, kind: c.kind, segment: c.kind === 'external' ? (g.id === EXT.id ? 'other' : 'key') : null, events: 0, hours: 0, participants: 0, cancelled: 0, late_cancelled: 0, submitted: 0 });
  }
  const companies = [...byCompany.values()]
    .map((c) => ({ ...c, hours: r1(c.hours), cancel_pct: pct(c.cancelled, c.submitted), ...(c.company_id === EXT.id ? { organizations: extOrgs.size } : {}) }))
    .sort((a, b) => b.hours - a.hours);
  for (const b of bookings.filter((b) => held(b.status) && !b.not_held)) {
    const m = kyivDate(b.first_start).slice(0, 7);
    const mm = months.get(m) ?? new Map();
    const g = groupOf(b.company_id, b.company, b.company_kind);
    mm.set(g.name, (mm.get(g.name) ?? 0) + 1);
    months.set(m, mm);
  }

  // 3. Скасування
  const cancelledRows = bookings.filter((b) => b.status === 'cancelled');
  const events = db.all<any>(`SELECT booking_id, hours_before_start, payload_json FROM booking_events WHERE booking_id ${IN_IDS} AND kind = 'cancelled'`, { ids });
  const lastDay = events.filter((e) => e.hours_before_start != null && e.hours_before_start < 24).length;
  const cancellations = {
    total: cancelledRows.length,
    share_pct: pct(cancelledRows.length, bookings.length),
    late: cancelledRows.filter((b) => b.is_late_cancellation).length,
    last_day: lastDay,
    by_reason: count(events.map((e) => parse<any>(e.payload_json, {}).reason ?? 'Без причини')),
  };

  // 4. Надійність людей і бізнесів [П-40]
  const quarters = Math.max(1, days.length / 63);
  const people = new Map<string, any>();
  for (const b of bookings) {
    if (!b.created_by) continue;
    const p = people.get(b.created_by) ?? { user_id: b.created_by, name: b.author, company: b.company, submitted: 0, cancelled: 0, late_cancelled: 0, moved: 0 };
    p.submitted++;
    if (b.status === 'cancelled') { p.cancelled++; if (b.is_late_cancellation) p.late_cancelled++; }
    people.set(b.created_by, p);
  }
  // Перенесення на прохання замовника виконує адміністратор, погоджуючи запит на зміну: воно на рахунку замовника, а не адміністратора
  const moves = db.all<{ booking_id: string; actor_id: string | null; at: string; asked: number }>(
    `SELECT e.booking_id, e.actor_id, e.at, EXISTS (SELECT 1 FROM change_requests cr WHERE cr.booking_id = e.booking_id AND cr.status = 'approved' AND ABS(julianday(cr.decided_at) - julianday(e.at)) * 86400 < 5) AS asked
     FROM booking_events e WHERE e.booking_id ${IN_IDS} AND e.kind = 'moved' ORDER BY e.at`, { ids });
  for (const e of moves) {
    const owner = byId.get(e.booking_id)?.created_by;
    if (owner && (e.asked || owner === e.actor_id) && people.has(owner)) people.get(owner).moved++;
  }
  const attention = (x: any) => x.submitted >= 3 && (x.late_cancelled / quarters >= s.reliability_attention_late_per_quarter || x.cancelled / x.submitted > s.reliability_attention_cancel_share);
  const reliability = {
    people: [...people.values()].map((p) => ({ ...p, cancel_pct: pct(p.cancelled, p.submitted), attention: attention(p) })).sort((a, b) => b.late_cancelled - a.late_cancelled || b.cancel_pct - a.cancel_pct),
    companies: companies.filter((c) => c.submitted > 0).map((c) => ({ company_id: c.company_id, company: c.company, submitted: c.submitted, cancelled: c.cancelled, late_cancelled: c.late_cancelled, cancel_pct: c.cancel_pct, attention: attention(c) })),
    thresholds: { late_per_quarter: s.reliability_attention_late_per_quarter, cancel_share_pct: s.reliability_attention_cancel_share * 100 },
  };

  // 5. Перехоплення [П-39]: звільнений скасуванням слот за N робочих днів зайняв інший бізнес
  const interceptions: any[] = [];
  const freed = new Map<string, { room_id: string; start_at: string; end_at: string }[]>();
  for (const x of db.all<any>(`SELECT booking_id, room_id, start_at, end_at FROM booking_slots WHERE booking_id ${IN_IDS} AND room_id IS NOT NULL ORDER BY start_at`, { ids: idList(cancelledRows.map((b) => b.id)) }))
    freed.set(x.booking_id, [...(freed.get(x.booking_id) ?? []), x]);
  for (const b of cancelledRows) {
    if (!b.cancelled_at) continue;
    const limit = atKyiv(cal.shiftWorkingDays(kyivDate(b.cancelled_at), s.interception_working_days), '23:59');
    for (const sl of freed.get(b.id) ?? []) {
      const taker = db.get<any>(
        `SELECT b2.id, b2.number, b2.title, c.short_name AS company, b2.created_at FROM booking_slots s2 JOIN bookings b2 ON b2.id = s2.booking_id JOIN companies c ON c.id = b2.company_id
         WHERE s2.room_id = $room AND s2.start_at < $end AND s2.end_at > $start AND b2.company_id <> $company
           AND b2.created_at >= $cancelled AND b2.created_at <= $limit AND b2.status IN ('pending','tentative','confirmed','completed') LIMIT 1`,
        { room: sl.room_id, start: sl.start_at, end: sl.end_at, company: b.company_id, cancelled: b.cancelled_at, limit });
      if (taker) interceptions.push({ kind: 'freed_slot', room_name: roomName(db, sl.room_id), start_at: sl.start_at, released_by: b.company, released_number: b.number, taken_by: taker.company, taken_number: taker.number, hours_after: r1(hoursBetween(b.cancelled_at, taker.created_at)) });
    }
  }
  for (const e of moves) {
    const b = byId.get(e.booking_id)!;
    if (e.actor_id && e.actor_id !== b.created_by && !e.asked) interceptions.push({ kind: 'moved_by_admin', room_name: null, start_at: null, released_by: b.company, released_number: b.number, taken_by: null, taken_number: null, hours_after: null, at: e.at });
  }

  // передали іншій відповідальній особі: захід той самий, а людина на місці інша
  for (const e of db.all<{ booking_id: string; at: string }>(`SELECT booking_id, MAX(at) AS at FROM booking_events WHERE booking_id ${IN_IDS} AND kind = 'responsible_changed' GROUP BY booking_id`, { ids })) {
    const b = byId.get(e.booking_id)!;
    interceptions.push({ kind: 'responsible_changed', room_name: null, start_at: null, released_by: b.company, released_number: b.number, taken_by: null, taken_number: null, hours_after: null, at: e.at });
  }

  // 6. Процес
  const submittedEv = db.all<any>(`SELECT booking_id, at FROM booking_events WHERE booking_id ${IN_IDS} AND kind = 'submitted'`, { ids });
  const decided = new Map(db.all<any>(`SELECT booking_id, MIN(at) AS at FROM booking_events WHERE booking_id ${IN_IDS} AND kind IN ('approved','rejected','held') GROUP BY booking_id`, { ids }).map((x) => [x.booking_id, x.at as string]));
  const responseHours: number[] = [];
  for (const sub of submittedEv) {
    const d = decided.get(sub.booking_id);
    if (d && d > sub.at) responseHours.push(cal.workingHoursBetween(sub.at, d)); // той самий робочий календар, що й строк відповіді
  }
  const autoCount = bookings.filter((b) => b.approval_rule_id).length;
  const ruleHits = count(bookings.filter((b) => b.approval_rule_id).map((b) => b.approval_rule_id!));
  const reqs = db.all<any>(`SELECT r.status, r.sent_at, r.accepted_at, r.accept_due_at, r.escalated_at, r.provider_comment, r.items_json, t.name AS type_name, t.code FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id ${IN_IDS}`, { ids });
  // «Порції» — лише те, що замовляють на людину: вода в зал пляшками порцією не є
  const portion = new Set(db.all<{ id: string }>(`SELECT id FROM service_items WHERE unit = 'per_person'`).map((x) => x.id));
  const ruleText = new Map(db.all<any>('SELECT * FROM approval_rules').map((r) => [r.id, ruleDescription(db, r)]));
  const sentReqs = reqs.filter((r) => r.sent_at);
  const process = {
    submitted: submittedEv.length,
    avg_admin_response_hours: responseHours.length ? r1(responseHours.reduce((a, b) => a + b, 0) / responseHours.length) : null,
    auto_approved: autoCount,
    auto_approved_pct: pct(autoCount, bookings.filter((b) => b.submitted_at).length),
    rules: Object.entries(ruleHits).map(([id, n]) => ({ rule_id: id, count: n, description: ruleText.get(id) ?? 'правило видалено' })),
    on_behalf_actions: db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM booking_events WHERE booking_id ${IN_IDS} AND on_behalf_of IS NOT NULL`, { ids })!.n,
    requests_sent: sentReqs.length,
    requests_accepted_on_time: sentReqs.filter((r) => r.accepted_at && r.accept_due_at && r.accepted_at <= r.accept_due_at).length,
    requests_escalated: sentReqs.filter((r) => r.escalated_at && r.status !== 'problem').length,
    requests_problem: reqs.filter((r) => r.status === 'problem' || (r.provider_comment && r.status === 'done')).length,
    requests_done: reqs.filter((r) => r.status === 'done').length,
  };

  // 7. Послуги
  const byType = new Map<string, { code: string; name: string; requests: number; quantity: number }>();
  let portions = 0;
  for (const r of reqs.filter((r) => r.status !== 'cancelled')) {
    const t = byType.get(r.code) ?? { code: r.code, name: r.type_name, requests: 0, quantity: 0 };
    t.requests++;
    for (const i of parse<any[]>(r.items_json, [])) {
      t.quantity += i.quantity ?? 0;
      if (r.code === 'catering' && portion.has(i.service_item_id)) portions += i.quantity ?? 0;
    }
    byType.set(r.code, t);
  }
  const services = {
    by_type: [...byType.values()].sort((a, b) => b.requests - a.requests),
    catering_portions: portions,
    after_hours_events: bookings.filter((b) => b.after_hours && held(b.status) && !b.not_held).length,
  };

  const heldBookings = bookings.filter((b) => held(b.status) && !b.not_held);
  return {
    filter: f,
    working_days: days.length,
    utilization_norm_hours: dayHours,
    admin_response_working_hours: s.admin_response_working_hours,
    totals: {
      bookings: bookings.length,
      held: heldBookings.length,
      participants: heldBookings.reduce((n, b) => n + b.participants, 0),
      booked_hours: r1(utilization.reduce((h, u) => h + u.booked_hours, 0)),
      utilization_pct: pct(utilization.reduce((h, u) => h + u.booked_hours, 0), available * rooms.length),
      cancelled_pct: cancellations.share_pct,
      auto_approved_pct: process.auto_approved_pct,
    },
    utilization,
    heatmap,
    companies,
    companies_by_month: [...months.entries()].sort().map(([month, m]) => ({ month, companies: Object.fromEntries(m) })),
    cancellations,
    reliability,
    interceptions,
    process,
    services,
  };
}

const roomName = (db: Db, id: string) => db.get<{ name: string }>('SELECT name FROM rooms WHERE id = $id', { id })?.name ?? '';
function count(xs: string[]) {
  const o: Record<string, number> = {};
  for (const x of xs) o[x] = (o[x] ?? 0) + 1;
  return o;
}
