// Розміщення дня [П-46]: адміністратор бачить усі заходи дня і отримує пропозицію, як розвести їх по залах —
// за кількістю людей і часом, з поділом Big Idea на 218.1–3 і Unity на дві половини. Заявки без залу теж розміщуються тут.
// Пропозиція нічого не змінює; «застосувати» переносить вибрані заходи звичайним шляхом зміни бронювання (з журналом і листами).
import type { Db } from '../db/db.ts';
import { can, type Actor } from './access.ts';
import { getSlots, updateBooking } from './bookings.ts';
import { ApiError } from './errors.ts';
import { Rules } from './rules.ts';
import { getSettings } from './settings.ts';
import { addMinutes, atKyiv, kyiv, overlaps, WorkCalendar } from './time.ts';

interface Item {
  slot_id: string; booking_id: string; number: string; title: string; status: string; company_short_name: string | null;
  participants: number; start_at: string; end_at: string; room_id: string | null; room_keep: boolean;
}
interface Placed { slot_id: string; room_id: string; from: string; to: string }

const hm = (iso: string) => kyiv(iso).toFormat('HH:mm');
const weight = (i: Item) => (i.status === 'confirmed' ? 3 : i.status === 'tentative' ? 2 : 1) + (i.room_keep ? 3 : 0);

export function dayPlacement(db: Db, a: Actor, day: string) {
  if (!can(a, 'booking.approve')) throw new ApiError(403, 'forbidden', 'Розміщення дня — для адміністратора');
  const rules = new Rules(db);
  const s = getSettings(db);
  const from = atKyiv(day, '00:00');
  const to = atKyiv(kyiv(from).plus({ days: 1 }).toISODate()!, '00:00');

  const items = db.all<any>(
    `SELECT s.id AS slot_id, s.booking_id, s.room_id, s.start_at, s.end_at, COALESCE(s.participants, b.participants) AS participants,
            b.number, b.title, b.status, b.room_keep, c.short_name AS company_short_name
     FROM booking_slots s JOIN bookings b ON b.id = s.booking_id LEFT JOIN companies c ON c.id = b.company_id
     WHERE b.status IN ('pending','tentative','confirmed') AND s.start_at < $to AND s.end_at > $from ORDER BY s.start_at`, { from, to })
    .map((r): Item => ({ ...r, room_keep: !!r.room_keep }));

  // зали, між якими можна переставляти: звичайні; спільні простори (Дзен-сад), «лише разом з» (Тераса) і зали на обслуговуванні — ні
  const requiresOther = new Set(rules.relations.filter((r) => r.kind === 'requires').map((r) => r.room_id));
  const movable = [...rules.rooms.values()]
    .filter((r) => r.kind === 'bookable' && r.max_parallel <= 1 && !requiresOther.has(r.id) && !rules.inMaintenance(r, from, to))
    .sort((x, y) => x.capacity - y.capacity);
  const movableIds = new Set(movable.map((r) => r.id));

  const span = (roomId: string, i: Item) => {
    const b = rules.buffers(roomId);
    return { from: addMinutes(i.start_at, -b.before), to: addMinutes(i.end_at, b.after) };
  };
  const placed: Placed[] = [];
  const clashes = (roomId: string, f: string, t: string, ignore?: Set<string>) => {
    const rel = rules.conflictingRooms(roomId);
    return placed.filter((p) => !ignore?.has(p.slot_id) && rel.has(p.room_id) && overlaps(f, t, p.from, p.to));
  };
  const put = (i: Item, roomId: string) => { const sp = span(roomId, i); placed.push({ slot_id: i.slot_id, room_id: roomId, ...sp }); };
  const fits = (roomId: string, i: Item, ignore?: Set<string>) => { const sp = span(roomId, i); return clashes(roomId, sp.from, sp.to, ignore).length === 0; };
  const byId = new Map(items.map((i) => [i.slot_id, i]));
  const reasons = new Map<string, string>();

  // 1. Хто вже стоїть і нікому не заважає — лишається. Першими «закріплюються» підтверджені й ті, що просили зберегти зал.
  const toPlace: Item[] = [];
  for (const i of [...items].sort((x, y) => weight(y) - weight(x) || x.start_at.localeCompare(y.start_at))) {
    if (!i.room_id) { toPlace.push(i); reasons.set(i.slot_id, 'зал не призначено'); continue; }
    const room = rules.rooms.get(i.room_id);
    if (!movableIds.has(i.room_id)) { put(i, i.room_id); continue; } // спільні простори не чіпаємо
    const tooSmall = room && i.participants > room.capacity;
    if (fits(i.room_id, i) && (!tooSmall || i.room_keep)) { put(i, i.room_id); continue; }
    toPlace.push(i);
    reasons.set(i.slot_id, tooSmall ? `у ${room!.name} до ${room!.capacity} осіб, а їх ${i.participants}` : `перетин у ${room?.name ?? 'залі'}`);
  }

  // 2. Решту — від найбільших груп до найменших, у найменший вільний зал, що вміщує (великі зали лишаються великим групам).
  const unplaced: Item[] = [];
  for (const i of toPlace.sort((x, y) => y.participants - x.participants || x.start_at.localeCompare(y.start_at))) {
    const cands = movable.filter((r) => r.capacity >= i.participants);
    const pref = i.room_id && cands.find((r) => r.id === i.room_id); // свій зал — якщо звільнився
    const free = (pref && fits(pref.id, i) ? pref : null) ?? cands.find((r) => fits(r.id, i));
    if (free) { put(i, free.id); continue; }
    // 3. Звільнити зал: пересунути тих, хто там стоїть, у інші вільні зали (не чіпаючи тих, хто просив зберегти зал)
    let done = false;
    for (const r of cands) {
      const sp = span(r.id, i);
      const blockers = clashes(r.id, sp.from, sp.to).map((p) => byId.get(p.slot_id)).filter((x): x is Item => !!x);
      if (!blockers.length || blockers.some((b) => b.room_keep || !movableIds.has(b.room_id ?? ''))) continue;
      const out = new Set(blockers.map((b) => b.slot_id));
      const saved = placed.splice(0, placed.length);
      placed.push(...saved.filter((p) => !out.has(p.slot_id)));
      put(i, r.id);
      const relocated = blockers.every((b) => {
        const alt = movable.find((x) => x.capacity >= b.participants && x.id !== r.id && fits(x.id, b));
        if (alt) { put(b, alt.id); reasons.set(b.slot_id, `звільнили ${r.name} для групи з ${i.participants} осіб`); }
        return !!alt;
      });
      if (relocated) { done = true; break; }
      placed.splice(0, placed.length, ...saved); // не вийшло — повертаємо як було
    }
    if (!done) unplaced.push(i);
  }

  const finalRoom = new Map(placed.map((p) => [p.slot_id, p.room_id]));
  const name = (id: string | null) => (id ? rules.rooms.get(id)?.name ?? '' : 'без залу');
  const moves = items.filter((i) => finalRoom.has(i.slot_id) && finalRoom.get(i.slot_id) !== i.room_id).map((i) => ({
    slot_id: i.slot_id, booking_id: i.booking_id, from_room_id: i.room_id, from_room_name: name(i.room_id),
    to_room_id: finalRoom.get(i.slot_id)!, to_room_name: name(finalRoom.get(i.slot_id)!), reason: reasons.get(i.slot_id) ?? '',
  }));

  // що робити з тими, хто не вмістився: той самий час в інші робочі дні
  const cal = new WorkCalendar(db);
  const otherDays = (i: Item) => {
    const out: { date: string; room_id: string; room_name: string }[] = [];
    let d = day;
    for (let k = 0; k < 10 && out.length < 3; k++) {
      d = cal.shiftWorkingDays(d, 1);
      const shift = (iso: string) => atKyiv(d, hm(iso));
      const r = movable.find((x) => x.capacity >= i.participants && rules.isFree(x.id, shift(i.start_at), shift(i.end_at), i.participants, i.booking_id));
      if (r) out.push({ date: d, room_id: r.id, room_name: r.name });
    }
    return out;
  };

  // щільні зміни в підсумковому розкладі
  const tight: { room_id: string; room_name: string; before_booking_id: string; after_booking_id: string; end_at: string; start_at: string; gap_min: number }[] = [];
  const timeline = items.filter((i) => finalRoom.has(i.slot_id)).map((i) => ({ ...i, room: finalRoom.get(i.slot_id)! }));
  for (const x of timeline) for (const y of timeline) {
    if (x === y || y.start_at < x.end_at || rules.rooms.get(x.room)!.max_parallel > 1) continue;
    const rel = rules.conflictingRooms(x.room);
    if (!['same', 'parent', 'child'].includes(rel.get(y.room) ?? '')) continue;
    const gap = Math.round((new Date(y.start_at).getTime() - new Date(x.end_at).getTime()) / 60000);
    if (gap >= s.turnover_warn_min) continue;
    if (timeline.some((z) => z !== x && z !== y && rel.has(z.room) && z.start_at >= x.end_at && z.end_at <= y.start_at)) continue;
    tight.push({ room_id: y.room, room_name: name(y.room), before_booking_id: x.booking_id, after_booking_id: y.booking_id, end_at: x.end_at, start_at: y.start_at, gap_min: gap });
  }

  return {
    date: day,
    turnover_warn_min: s.turnover_warn_min,
    rooms: [...rules.rooms.values()].filter((r) => r.kind === 'bookable').sort((x, y) => (x as any).sort_order - (y as any).sort_order)
      .map((r) => ({ id: r.id, name: r.name, capacity: r.capacity, parent_room_id: rules.relations.find((x) => x.kind === 'part_of' && x.room_id === r.id)?.related_room_id ?? null, movable: movableIds.has(r.id) })),
    items: items.map((i) => ({ ...i, room_name: name(i.room_id), proposed_room_id: finalRoom.get(i.slot_id) ?? null })),
    moves,
    unplaced: unplaced.map((i) => ({ slot_id: i.slot_id, booking_id: i.booking_id, reason: `немає вільного залу на ${i.participants} осіб о ${hm(i.start_at)}–${hm(i.end_at)}`, other_days: otherDays(i) })),
    tight,
  };
}

/** Застосувати вибрані переміщення. Спершу знімаємо зал з усіх, кого рухаємо (щоб обмін залами не впирався сам у себе), потім ставимо нові. */
export function applyPlacement(db: Db, a: Actor, moves: { slot_id: string; room_id: string }[]) {
  if (!can(a, 'booking.approve')) throw new ApiError(403, 'forbidden', 'Розміщення дня — для адміністратора');
  return db.tx(() => {
    const target = new Map(moves.map((m) => [m.slot_id, m.room_id]));
    const bookings = new Map<string, { id: string; slots: ReturnType<typeof getSlots> }>();
    for (const m of moves) {
      const row = db.get<{ booking_id: string }>('SELECT booking_id FROM booking_slots WHERE id = $id', { id: m.slot_id });
      if (!row) throw new ApiError(404, 'not_found', 'Слот не знайдено — оновіть сторінку');
      if (!bookings.has(row.booking_id)) bookings.set(row.booking_id, { id: row.booking_id, slots: getSlots(db, row.booking_id) });
    }
    for (const id of target.keys()) db.run('UPDATE booking_slots SET room_id = NULL WHERE id = $id', { id });
    for (const b of bookings.values())
      updateBooking(db, a, b.id, {
        slots: b.slots.map((x) => ({ room_id: target.get(x.id) ?? x.room_id, start_at: x.start_at, end_at: x.end_at, participants: x.participants })),
        acknowledge_warnings: true,
      } as any);
    return { applied: moves.length, booking_ids: [...bookings.keys()] };
  });
}
