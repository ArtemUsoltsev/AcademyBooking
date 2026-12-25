// Розміщення дня [П-46]: адміністратор бачить усі заходи дня і отримує пропозицію, як розвести їх по залах —
// за кількістю людей і часом, з поділом Big Idea на 218.1–3 і Unity на дві половини. Заявки без залу теж розміщуються тут.
// Пропозиція нічого не змінює; «застосувати» переносить вибрані заходи звичайним шляхом зміни бронювання (з журналом і листами).
// Адміністратор керує пропозицією: `keep` — лишити захід на місці, `pin` — свій зал для заходу; решта перераховується навколо.
import { json, parse, type Db } from '../db/db.ts';
import { can, type Actor } from './access.ts';
import { approveBooking, getSlots, updateBooking } from './bookings.ts';
import { ApiError } from './errors.ts';
import { shiftServeTimes } from './meals.ts';
import { Rules } from './rules.ts';
import { getSettings } from './settings.ts';
import { quote } from './text.ts';
import { addMinutes, atKyiv, daysBetween, kyiv, kyivDate, overlaps, shiftDays, WorkCalendar } from './time.ts';

interface Item {
  slot_id: string; booking_id: string; number: string; title: string; status: string; company_short_name: string | null;
  participants: number; start_at: string; end_at: string; room_id: string | null; room_keep: boolean; submitted_at: string | null; extension: number;
}
interface Placed { slot_id: string; room_id: string; from: string; to: string }
export interface PlacementOptions { keep?: string[]; pin?: Record<string, string> }

const hm = (iso: string) => kyiv(iso).toFormat('HH:mm');
const weight = (i: Item) => (i.status === 'confirmed' ? 3 : i.status === 'tentative' ? 2 : 1) + (i.room_keep ? 3 : 0);
const plural = (n: number, one: string, few: string, many: string) => {
  const a = Math.abs(n) % 100, b = a % 10;
  return `${n} ${a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many}`;
};
const people = (n: number) => plural(n, 'учасник', 'учасники', 'учасників');
const seats = (n: number) => plural(n, 'особу', 'особи', 'осіб'); // «місця на 32 особи»

/** Розбір параметрів запиту: keep=slot1,slot2; pin=slot1:room-a,slot2:room-b. */
export function placementOptions(q: { keep?: string | null; pin?: string | null }): PlacementOptions {
  const list = (s?: string | null) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return {
    keep: list(q.keep),
    pin: Object.fromEntries(list(q.pin).map((p) => p.split(':')).filter((p) => p.length === 2 && p[0] && p[1])),
  };
}

export function dayPlacement(db: Db, a: Actor, day: string, opts: PlacementOptions = {}) {
  if (!can(a, 'booking.approve')) throw new ApiError(403, 'forbidden', 'Розміщення дня — для адміністратора');
  const rules = new Rules(db);
  const s = getSettings(db);
  const from = atKyiv(day, '00:00');
  const to = atKyiv(kyiv(from).plus({ days: 1 }).toISODate()!, '00:00');
  const keep = new Set(opts.keep ?? []);
  const pin = new Map(Object.entries(opts.pin ?? {}));

  const items = db.all<any>(
    `SELECT s.id AS slot_id, s.booking_id, s.room_id, s.start_at, s.end_at, COALESCE(s.participants, b.participants) AS participants,
            b.number, b.title, b.status, b.room_keep, b.submitted_at, CASE WHEN b.buffer_extension_approved = 1 OR b.status = 'pending' THEN COALESCE(b.buffer_extension_min, 0) ELSE 0 END AS extension, c.short_name AS company_short_name
     FROM booking_slots s JOIN bookings b ON b.id = s.booking_id LEFT JOIN companies c ON c.id = b.company_id
     WHERE b.status IN ('pending','tentative','confirmed') AND s.start_at < $to AND s.end_at > $from ORDER BY s.start_at`, { from, to })
    .map((r): Item => ({ ...r, room_keep: !!r.room_keep }));

  // зали, між якими можна переставляти: звичайні; спільні простори (Дзен-сад), «лише разом з» (Тераса) і зали на обслуговуванні — ні
  const requiresOther = new Set(rules.relations.filter((r) => r.kind === 'requires').map((r) => r.room_id));
  const movable = [...rules.rooms.values()]
    .filter((r) => r.kind === 'bookable' && r.max_parallel <= 1 && !requiresOther.has(r.id) && !rules.inMaintenance(r, from, to))
    .sort((x, y) => x.capacity - y.capacity);
  const movableIds = new Set(movable.map((r) => r.id));
  const roomName = (id: string | null) => (id ? rules.rooms.get(id)?.name ?? '' : 'без залу');

  const span = (roomId: string, i: Item) => {
    const b = rules.buffers(roomId, i.extension);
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
  const why = new Map<string, string>(); // чому саме цей зал — для стовпця «Чому»
  const kept = new Set<string>(); // лишаються як є за рішенням адміністратора (і без залу теж)

  // 0. Рішення адміністратора: «лишити на місці» і «свій зал» ставимо першими, решта підлаштовується.
  for (const i of items) {
    const p = pin.get(i.slot_id);
    if (p && movableIds.has(p) && rules.rooms.get(p)!.capacity >= i.participants) {
      put(i, p); why.set(i.slot_id, 'зал обрали ви'); continue;
    }
    if (keep.has(i.slot_id)) { kept.add(i.slot_id); if (i.room_id) put(i, i.room_id); }
  }
  const decided = new Set([...placed.map((p) => p.slot_id), ...kept]);

  // 1. Хто вже стоїть і нікому не заважає — лишається. Першими «закріплюються» підтверджені й ті, що просили зберегти зал.
  const toPlace: Item[] = [];
  for (const i of [...items].sort((x, y) => weight(y) - weight(x) || x.start_at.localeCompare(y.start_at))) {
    if (decided.has(i.slot_id)) continue;
    if (!i.room_id) { toPlace.push(i); reasons.set(i.slot_id, 'зал не призначено'); continue; }
    const room = rules.rooms.get(i.room_id);
    if (!movableIds.has(i.room_id)) { put(i, i.room_id); continue; } // спільні простори не чіпаємо
    const tooSmall = room && i.participants > room.capacity;
    if (fits(i.room_id, i) && (!tooSmall || i.room_keep)) { put(i, i.room_id); continue; }
    toPlace.push(i);
    reasons.set(i.slot_id, tooSmall ? `у залі ${room!.name} місця на ${seats(room!.capacity)}, а учасників ${i.participants}` : `перетин у залі ${room?.name ?? ''}`.trim());
  }

  // 2. Решту — за часом подачі: раніше подана заявка отримує зал першою, і пізніша її не витіснить.
  //    Кожна йде в найменший вільний зал, що вміщує групу, тож великі зали лишаються великим групам.
  const unplaced: Item[] = [];
  const order = (x: Item, y: Item) => weight(y) - weight(x) || (x.submitted_at ?? '9').localeCompare(y.submitted_at ?? '9') || y.participants - x.participants || x.start_at.localeCompare(y.start_at);
  for (const i of toPlace.sort(order)) {
    const cands = movable.filter((r) => r.capacity >= i.participants);
    const pref = i.room_id && cands.find((r) => r.id === i.room_id); // свій зал — якщо звільнився
    const free = (pref && fits(pref.id, i) ? pref : null) ?? cands.find((r) => fits(r.id, i));
    if (free) { put(i, free.id); continue; }
    // 3. Звільнити зал: пересунути тих, хто там стоїть, у інші вільні зали (не чіпаючи рішень адміністратора й тих, хто просив зберегти зал)
    let done = false;
    for (const r of cands) {
      const sp = span(r.id, i);
      const blockers = clashes(r.id, sp.from, sp.to).map((p) => byId.get(p.slot_id)).filter((x): x is Item => !!x);
      if (!blockers.length || blockers.some((b) => b.room_keep || decided.has(b.slot_id) || !movableIds.has(b.room_id ?? ''))) continue;
      const out = new Set(blockers.map((b) => b.slot_id));
      const saved = placed.splice(0, placed.length);
      placed.push(...saved.filter((p) => !out.has(p.slot_id)));
      put(i, r.id);
      const relocated = blockers.every((b) => {
        const alt = movable.find((x) => x.capacity >= b.participants && x.id !== r.id && fits(x.id, b));
        if (alt) { put(b, alt.id); if (!reasons.has(b.slot_id)) reasons.set(b.slot_id, `звільнили ${r.name} для групи з ${people(i.participants)}`); }
        return !!alt;
      });
      if (relocated) { done = true; break; }
      placed.splice(0, placed.length, ...saved); // не вийшло — повертаємо як було
    }
    if (!done) unplaced.push(i);
  }

  const finalRoom = new Map(placed.map((p) => [p.slot_id, p.room_id]));
  // вільні зали для заходу в підсумковому розкладі: адміністратор може обрати інший
  const options = (i: Item) => movable
    .filter((r) => r.capacity >= i.participants && (finalRoom.get(i.slot_id) === r.id || fits(r.id, i, new Set([i.slot_id]))))
    .map((r) => ({ room_id: r.id, room_name: r.name, capacity: r.capacity }));
  const moves = items.filter((i) => finalRoom.has(i.slot_id) && finalRoom.get(i.slot_id) !== i.room_id).map((i) => {
    const target = rules.rooms.get(finalRoom.get(i.slot_id)!)!;
    const fit = why.get(i.slot_id) ?? `у залі ${target.name} місця на ${seats(target.capacity)}, з ${hm(i.start_at)} до ${hm(i.end_at)} вільно`;
    const before = reasons.get(i.slot_id);
    return {
      slot_id: i.slot_id, booking_id: i.booking_id, from_room_id: i.room_id, from_room_name: roomName(i.room_id),
      to_room_id: target.id, to_room_name: target.name,
      reason: before ? `${cap(before)}; ${fit}` : cap(fit),
      needs_consent: s.placement_consent_required && i.status === 'confirmed',
      options: options(i),
    };
  });

  // що робити з тими, хто не вмістився: той самий час в інші робочі дні
  const cal = new WorkCalendar(db);
  const otherDays = (i: Item) => {
    const out: { date: string; room_id: string; room_name: string }[] = [];
    let d = day;
    for (let k = 0; k < 10 && out.length < 3; k++) {
      d = cal.shiftWorkingDays(d, 1);
      const by = daysBetween(kyivDate(i.start_at), d);
      const r = movable.find((x) => x.capacity >= i.participants && rules.isFree(x.id, shiftDays(i.start_at, by), shiftDays(i.end_at, by), i.participants, i.booking_id, i.extension));
      if (r) out.push({ date: d, room_id: r.id, room_name: r.name });
    }
    return out;
  };
  // хто займає зали, що вміщують групу: адміністратор бачить, кому віддано зал
  const takenBy = (i: Item) => movable.filter((r) => r.capacity >= i.participants).flatMap((r) => {
    const sp = span(r.id, i);
    const who = clashes(r.id, sp.from, sp.to, new Set([i.slot_id])).map((p) => byId.get(p.slot_id)).filter((x): x is Item => !!x);
    return who.length ? [{ room_id: r.id, room_name: r.name, titles: [...new Set(who.map((w) => w.title))] }] : [];
  });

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
    tight.push({ room_id: y.room, room_name: roomName(y.room), before_booking_id: x.booking_id, after_booking_id: y.booking_id, end_at: x.end_at, start_at: y.start_at, gap_min: gap });
  }

  return {
    date: day,
    turnover_warn_min: s.turnover_warn_min,
    rooms: [...rules.rooms.values()].filter((r) => r.kind === 'bookable').sort((x, y) => (x as any).sort_order - (y as any).sort_order)
      .map((r) => ({ id: r.id, name: r.name, capacity: r.capacity, parent_room_id: rules.relations.find((x) => x.kind === 'part_of' && x.room_id === r.id)?.related_room_id ?? null, movable: movableIds.has(r.id) })),
    items: items.map((i) => ({ ...i, room_name: roomName(i.room_id), proposed_room_id: finalRoom.get(i.slot_id) ?? null, kept: kept.has(i.slot_id), pinned: pin.has(i.slot_id) && finalRoom.get(i.slot_id) === pin.get(i.slot_id) })),
    moves,
    unplaced: unplaced.map((i) => ({
      slot_id: i.slot_id, booking_id: i.booking_id,
      reason: `Немає вільного залу на ${people(i.participants)} з ${hm(i.start_at)} до ${hm(i.end_at)}`,
      taken_by: takenBy(i),
      other_days: otherDays(i),
    })),
    tight,
  };
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

type Move = { slot_id: string; room_id: string; date?: string | null; consent?: boolean };

/**
 * Застосувати вибрані переміщення. Спершу знімаємо зал з усіх, кого рухаємо (щоб обмін залами не впирався сам у себе), потім ставимо нові.
 * `date` — перенести захід на той самий час іншого дня (варіант для тих, хто не вміщається).
 * `consent` — адміністратор підтверджує, що замовник погодженого заходу знає про перенесення і не проти [П-49].
 * `approve` — одразу погодити заявки на погодженні, що після перенесення стали без конфлікту; решта лишається в черзі з причиною.
 */
export function applyPlacement(db: Db, a: Actor, moves: Move[], opts: { approve?: boolean } = {}) {
  if (!can(a, 'booking.approve')) throw new ApiError(403, 'forbidden', 'Розміщення дня — для адміністратора');
  return db.tx(() => {
    const target = new Map(moves.map((m) => [m.slot_id, m]));
    const bookings = new Map<string, { id: string; slots: ReturnType<typeof getSlots> }>();
    for (const m of moves) {
      const row = db.get<{ booking_id: string }>('SELECT booking_id FROM booking_slots WHERE id = $id', { id: m.slot_id });
      if (!row) throw new ApiError(404, 'not_found', 'Цей захід уже змінили. Оновіть сторінку');
      if (!bookings.has(row.booking_id)) bookings.set(row.booking_id, { id: row.booking_id, slots: getSlots(db, row.booking_id) });
    }
    const status = new Map([...bookings.keys()].map((id) => [id, db.get<{ status: string }>('SELECT status FROM bookings WHERE id = $id', { id })!.status]));
    if (getSettings(db).placement_consent_required) {
      const silent = moves.filter((m) => !m.consent).map((m) => db.get<{ booking_id: string; title: string; status: string }>(
        'SELECT b.id AS booking_id, b.title, b.status FROM booking_slots s JOIN bookings b ON b.id = s.booking_id WHERE s.id = $id', { id: m.slot_id })!).filter((x) => x.status === 'confirmed');
      if (silent.length) throw new ApiError(409, 'consent_required', `Спершу домовтеся із замовником: ${[...new Set(silent.map((x) => quote(x.title)))].join(', ')} уже погоджено`, { booking_ids: [...new Set(silent.map((x) => x.booking_id))] });
    }
    for (const id of target.keys()) db.run('UPDATE booking_slots SET room_id = NULL WHERE id = $id', { id });
    // на інший день захід їде цілим: той самий час за Києвом, кінець — через стільки ж днів (захід через північ теж); кава й обід — слідом
    for (const b of bookings.values()) {
      const slots = b.slots.map((x) => {
        const m = target.get(x.id);
        const by = m?.date ? daysBetween(kyivDate(x.start_at), m.date) : 0;
        return { room_id: m?.room_id ?? x.room_id, start_at: shiftDays(x.start_at, by), end_at: shiftDays(x.end_at, by), participants: x.participants };
      });
      // тут відомо, який саме день куди переїхав: перший міг стати останнім, і за порядком кава потрапила б не на свій день
      const items = parse<{ serve_at?: string | null }[]>(db.get<{ items_json: string }>('SELECT items_json FROM bookings WHERE id = $id', { id: b.id })!.items_json, []);
      const moved = shiftServeTimes(items, b.slots, slots, true);
      updateBooking(db, a, b.id, { slots, ...(json(moved) === json(items) ? {} : { items: moved }), acknowledge_warnings: true } as any, { oldSlots: b.slots });
    }

    const approved: string[] = [];
    const stillPending: { booking_id: string; title: string; reason: string }[] = [];
    if (opts.approve) {
      for (const id of bookings.keys()) {
        if (status.get(id) !== 'pending') continue;
        // approveBooking перевіряє правила до будь-якого запису, тож відмова нічого не лишає напівзміненим
        try { approveBooking(db, a, id, { acknowledge_warnings: true }); approved.push(id); }
        catch (e) {
          if (!(e instanceof ApiError)) throw e;
          const title = db.get<{ title: string }>('SELECT title FROM bookings WHERE id = $id', { id })!.title;
          const v = (e.details as any)?.violations?.find((x: any) => x.level === 'block');
          stillPending.push({ booking_id: id, title, reason: v?.message ?? e.message });
        }
      }
    }
    return { applied: moves.length, booking_ids: [...bookings.keys()], approved, still_pending: stillPending };
  });
}
