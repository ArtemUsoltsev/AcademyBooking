// Харчування груп: кава-паузи й обіди займають зону харчування (кафетерій 2 поверху, Дзен-сад) на свій час.
// Дві групи в одній зоні одночасно не їдять — інакше переплутають, кому що. Між групами — розрив meal_gap_min.
// Правила — docs/11-lifecycle.md, розділ «Харчування».
import { parse, type Db } from '../db/db.ts';
import { getSettings } from './settings.ts';
import { personsText, upToPersonsText } from './text.ts';
import { addMinutes, atKyiv, daysBetween, kyiv, kyivDate, overlaps } from './time.ts';

export interface Zone { id: string; name: string; floor: number | null; capacity: number; room_id: string | null; note: string | null }
export interface MealMeta { id: string; name: string; meal_kind: 'coffee' | 'lunch'; duration_min: number }
export interface MealItemInput { service_item_id: string; quantity?: number | null; serve_at?: string | null; zone_id?: string | null }
export interface PlannedMeal {
  index: number; // котра це позиція в переліку послуг заявки
  service_item_id: string; name: string; kind: 'coffee' | 'lunch';
  zone: Zone; zone_auto: boolean; people: number;
  start_at: string | null; end_at: string | null;
}
export interface BusyMeal {
  booking_id: string; number: string; title: string; company: string; status: string;
  service_item_id: string; name: string; kind: 'coffee' | 'lunch'; zone_id: string; people: number; start_at: string; end_at: string;
}

const ACTIVE = ['pending', 'tentative', 'confirmed', 'completed']; // завершені лишаються в графіку дня (зранку захід уже міг стати «завершеним» за розкладом)
export const MEAL_LABEL = { coffee: 'кава-пауза', lunch: 'обід' } as const;
const hm = (iso: string) => kyiv(iso).toFormat('HH:mm');

export function zones(db: Db): Zone[] {
  return db.all<Zone>('SELECT id, name, floor, capacity, room_id, note FROM catering_zones WHERE is_active = 1 ORDER BY capacity, sort_order');
}

export function mealMeta(db: Db): Map<string, MealMeta> {
  return new Map(db.all<MealMeta>('SELECT id, name, meal_kind, duration_min FROM service_items WHERE meal_kind IS NOT NULL').map((m) => [m.id, m]));
}

/** Найменша зона, куди група вміщується; якщо не вміщується нікуди — найбільша. */
export function autoZone(zs: Zone[], people: number): Zone {
  return zs.find((z) => z.capacity >= people) ?? zs[zs.length - 1];
}

/** Кава-паузи й обіди заявки: зона (обрана або автоматична), час подачі й кінець. */
export function planMeals(db: Db, items: MealItemInput[] | undefined, participants: number, zs = zones(db), meta = mealMeta(db)): PlannedMeal[] {
  const out: PlannedMeal[] = [];
  if (!zs.length) return out;
  for (const [index, it] of (items ?? []).entries()) {
    const m = meta.get(it.service_item_id);
    if (!m) continue;
    const people = it.quantity ?? participants;
    const chosen = it.zone_id ? zs.find((z) => z.id === it.zone_id) : undefined;
    const zone = chosen ?? autoZone(zs, people);
    const start = it.serve_at ? new Date(it.serve_at).toISOString() : null; // час може прийти зі зсувом (+02:00), а далі порівнюємо рядки
    out.push({ index, service_item_id: m.id, name: m.name, kind: m.meal_kind, zone, zone_auto: !chosen, people, start_at: start, end_at: start ? addMinutes(start, m.duration_min) : null });
  }
  return out;
}

type Span = { start_at: string; end_at: string };
/**
 * Захід перенесли, а послуги окремо не чіпали: час подачі їде за своїм днем. Днів стільки ж — відповідність за порядком,
 * і час зсувається на стільки, на скільки змінився початок; кількість інша — за датою; дня вже немає — час лишається,
 * і людина побачить «поза часом заходу». `paired` — дні вже стоять парами (розміщення дня знає, який куди переїхав).
 */
export function shiftServeTimes<T extends { serve_at?: string | null }>(items: T[], was: Span[], now: Span[], paired = false): T[] {
  const byStart = (xs: Span[]) => {
    const list = xs.map((s) => ({ start_at: new Date(s.start_at).toISOString(), end_at: new Date(s.end_at).toISOString() }));
    return paired ? list : list.sort((a, b) => a.start_at.localeCompare(b.start_at));
  };
  const old = byStart(was);
  const cur = byStart(now);
  return items.map((it) => {
    if (!it.serve_at) return it;
    const at = new Date(it.serve_at).toISOString();
    let i = old.findIndex((s) => s.start_at <= at && at <= s.end_at);
    if (i < 0) i = old.findIndex((s) => kyivDate(s.start_at) === kyivDate(at));
    if (i < 0) return it;
    // днів стільки ж — за порядком: дату шукати не можна, бо 26–27 → 27–28 злило б обидва дні в один
    const near = (s: Span) => Math.abs(Date.parse(s.start_at) - Date.parse(old[i].start_at));
    const to = cur.length === old.length ? cur[i] : cur.filter((s) => kyivDate(s.start_at) === kyivDate(old[i].start_at)).sort((x, y) => near(x) - near(y))[0];
    if (!to || to.start_at === old[i].start_at) return it;
    const a = kyiv(old[i].start_at);
    const b = kyiv(to.start_at);
    return { ...it, serve_at: kyiv(at).plus({ days: daysBetween(a.toISODate()!, b.toISODate()!), minutes: b.hour * 60 + b.minute - a.hour * 60 - a.minute }).toUTC().toISO()! };
  });
}

/** Уже заплановані кава-паузи й обіди інших заявок на цей день (активні статуси). */
export function busyMeals(db: Db, day: string, excludeBookingId?: string | null): BusyMeal[] {
  const from = atKyiv(day, '00:00');
  const to = atKyiv(kyiv(from).plus({ days: 1 }).toISODate()!, '00:00');
  const rows = db.all<{ id: string; number: string; title: string; status: string; participants: number; items_json: string; company: string }>(
    `SELECT b.id, b.number, b.title, b.status, b.participants, b.items_json, c.short_name AS company
     FROM bookings b JOIN companies c ON c.id = b.company_id
     WHERE b.items_json <> '[]' AND b.status IN (${ACTIVE.map((s) => `'${s}'`).join(',')}) AND ($ex IS NULL OR b.id <> $ex)
       AND EXISTS (SELECT 1 FROM booking_slots s WHERE s.booking_id = b.id AND s.start_at < $to AND s.end_at > $from)`,
    { from, to, ex: excludeBookingId ?? null });
  const zs = zones(db);
  const meta = mealMeta(db);
  const out: BusyMeal[] = [];
  for (const b of rows) {
    for (const p of planMeals(db, parse<MealItemInput[]>(b.items_json, []), b.participants, zs, meta)) {
      if (!p.start_at || kyivDate(p.start_at) !== day) continue;
      out.push({ booking_id: b.id, number: b.number, title: b.title, company: b.company, status: b.status, service_item_id: p.service_item_id, name: p.name, kind: p.kind, zone_id: p.zone.id, people: p.people, start_at: p.start_at, end_at: p.end_at! });
    }
  }
  return out.sort((a, b) => a.start_at.localeCompare(b.start_at));
}

/** Чи перетинаються два прийоми їжі з урахуванням розриву між групами. */
export function clash(aStart: string, aEnd: string, bStart: string, bEnd: string, gapMin: number) {
  return overlaps(aStart, addMinutes(aEnd, gapMin), bStart, addMinutes(bEnd, gapMin));
}

/** Найближчий вільний час у зоні (крок 15 хв, 08:00–19:00): до трьох варіантів, ближчі до бажаного — першими. */
export function freeTimes(busy: BusyMeal[], zoneId: string, day: string, durationMin: number, gapMin: number, wanted: string, limit = 3): string[] {
  const ms = (iso: string) => new Date(iso).getTime();
  const gap = gapMin * 60000;
  const inZone = busy.filter((b) => b.zone_id === zoneId).map((b) => ({ from: ms(b.start_at) - gap, to: ms(b.end_at) + gap }));
  const last = ms(atKyiv(day, '19:00'));
  const out: number[] = [];
  for (let t = ms(atKyiv(day, '08:00')); t <= last; t += 15 * 60000)
    if (!inZone.some((b) => t < b.to && t + durationMin * 60000 > b.from)) out.push(t);
  const w = ms(wanted);
  return out.sort((a, b) => Math.abs(a - w) - Math.abs(b - w)).slice(0, limit).sort((a, b) => a - b).map((t) => new Date(t).toISOString());
}

export interface MealViolation { code: string; level: 'block' | 'warn'; message: string; service_item_id: string; item_index: number; alternatives?: { rooms: never[]; times: { start_at: string; end_at: string }[] } }

/**
 * Перевірка харчування заявки: час подачі вказано, група вміщується в зону, зона в цей час вільна від інших груп.
 * eventSlots — слоти цієї заявки (для попередження «поза часом заходу»).
 */
export function checkMeals(db: Db, items: MealItemInput[] | undefined, participants: number, eventSlots: { room_id: string | null; start_at: string; end_at: string }[], excludeBookingId?: string | null): MealViolation[] {
  const v: MealViolation[] = [];
  const zs = zones(db);
  const planned = planMeals(db, items, participants, zs);
  if (!planned.length) return v;
  const gap = getSettings(db).meal_gap_min;
  const largest = zs[zs.length - 1];
  const busyByDay = new Map<string, BusyMeal[]>();
  const busyOn = (day: string) => busyByDay.get(day) ?? busyByDay.set(day, busyMeals(db, day, excludeBookingId)).get(day)!;

  for (const p of planned) {
    const at = { service_item_id: p.service_item_id, item_index: p.index };
    const label = `${p.name}`;
    if (!p.start_at || !p.end_at) {
      v.push({ code: 'MEAL_TIME_REQUIRED', level: 'block', message: `${label}: вкажіть час подачі — від нього залежить, коли група займе ${p.zone.name}`, ...at });
      continue;
    }
    if (!p.zone_auto && p.people > p.zone.capacity && p.zone.id !== largest.id)
      v.push({ code: 'MEAL_ZONE_CAPACITY', level: 'block', message: `${p.zone.name} вміщує до ${upToPersonsText(p.zone.capacity)}, а у групі ${personsText(p.people)}. Для великої групи — ${autoZone(zs, p.people).name}`, ...at });
    if (p.people > largest.capacity)
      v.push({ code: 'MEAL_OVER_CAPACITY', level: 'warn', message: `${label}: ${personsText(p.people)} — більше, ніж вміщує ${largest.name} (до ${upToPersonsText(largest.capacity)}). Адміністратор розведе групу на дві хвилі`, ...at });

    const day = kyivDate(p.start_at);
    const busy = busyOn(day);
    const hit = busy.find((b) => b.zone_id === p.zone.id && clash(p.start_at!, p.end_at!, b.start_at, b.end_at, gap));
    if (hit) {
      const dur = (new Date(p.end_at).getTime() - new Date(p.start_at).getTime()) / 60000;
      const times = freeTimes(busy, p.zone.id, day, dur, gap, p.start_at);
      // мала група може поїсти у великій зоні в той самий час, якщо там вільно
      const other = zs.find((z) => z.id !== p.zone.id && z.capacity >= p.people && !busy.some((b) => b.zone_id === z.id && clash(p.start_at!, p.end_at!, b.start_at, b.end_at, gap)));
      v.push({
        code: 'MEAL_CONFLICT', level: 'block',
        message: `${label} о ${hm(p.start_at)}: ${p.zone.name} зайнятий з ${hm(hit.start_at)} до ${hm(hit.end_at)} (${MEAL_LABEL[hit.kind]} іншої групи). Між групами потрібно ${gap} хв.`
          + (times.length ? ` Вільно о ${times.map(hm).join(', ')}` : ' Вільного часу в цей день немає')
          + (other ? `; або ${other.name} о ${hm(p.start_at)}` : ''),
        ...at,
        alternatives: { rooms: [], times: times.map((t) => ({ start_at: t, end_at: addMinutes(t, dur) })) },
      });
    }
    // зона — це зал (Дзен-сад): у ньому може йти чужий захід
    if (p.zone.room_id) {
      const ev = db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
         WHERE s.room_id = $r AND b.status IN ('pending','tentative','confirmed') AND ($ex IS NULL OR b.id <> $ex) AND s.start_at < $e AND s.end_at > $s`,
        { r: p.zone.room_id, s: p.start_at, e: p.end_at, ex: excludeBookingId ?? null });
      if (ev && ev.n > 0) v.push({ code: 'MEAL_ZONE_EVENT', level: 'warn', message: `${p.zone.name} о ${hm(p.start_at)}: там іде інший захід — адміністратор узгодить місце для групи`, ...at });
    }
    const within = eventSlots.some((s) => s.start_at <= p.start_at! && s.end_at >= p.start_at!);
    if (eventSlots.length && !within) v.push({ code: 'MEAL_OUTSIDE_EVENT', level: 'warn', message: `${label} о ${hm(p.start_at)} — поза часом заходу`, ...at });
  }
  return v;
}

/** Графік харчування на день: зони й хто коли їсть. */
export function mealSchedule(db: Db, day: string) {
  const busy = busyMeals(db, day);
  return {
    date: day,
    gap_min: getSettings(db).meal_gap_min,
    zones: zones(db).map((z) => ({ ...z, meals: busy.filter((b) => b.zone_id === z.id).map(({ zone_id: _z, ...m }) => m) })),
  };
}
