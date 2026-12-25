// Перевірка доступності: усі правила з docs/11-lifecycle.md, розділи 3–5.
// Один і той самий код працює для «перевірити» з форми і для збереження / погодження.
import { parse, type Db } from '../db/db.ts';
import { checkMeals } from './meals.ts';
import { getSettings, type Settings } from './settings.ts';
import { Hall, hall, eventsText, personsText, quote, seatsText, upToPersonsText, workDaysText } from './text.ts';
import { addMinutes, atKyiv, clock, kyiv, kyivDate, overlaps, WorkCalendar } from './time.ts';

export interface SlotDraft {
  room_id: string | null; // null — «зал призначить адміністратор»
  start_at: string;
  end_at: string;
  participants?: number | null;
}
export interface CheckInput {
  slots: SlotDraft[];
  participants: number;
  layout_type?: string | null;
  equipment?: { equipment_type_id: string; quantity: number }[];
  items?: { service_item_id: string; quantity?: number; serve_at?: string | null; zone_id?: string | null }[];
  exclude_booking_id?: string | null;
  buffer_extension_min?: number | null; // погоджене подовження буфера «до»
  allow_past?: boolean;
  /** Початки, що вже були в надісланій заявці: «час минув» стосується нового часу, а не заходу, який уже йде */
  started?: string[];
  /** Подача замовником: конфлікти з іншими заходами не блокують — їх розв'язує адміністратор (переносить ту чи іншу заявку) */
  soft_conflicts?: boolean;
}
export type Level = 'block' | 'warn';
export interface Violation {
  code: string;
  level: Level;
  message: string;
  slot_index?: number;
  room_id?: string;
  conflict_booking_id?: string;
  service_item_id?: string;
  /** Конфлікт, який розв'яже адміністратор: заявку можна надіслати */
  resolvable?: boolean;
  alternatives?: { rooms: { room_id: string; name: string; capacity: number }[]; times: { start_at: string; end_at: string }[] };
}
export interface ComputedSlot extends SlotDraft {
  buffer_before_min: number;
  buffer_after_min: number;
  blocked_from: string;
  blocked_to: string;
}
export interface CheckResult {
  ok: boolean;
  violations: Violation[];
  slots: ComputedSlot[];
  after_hours: boolean;
}

export interface RoomRow {
  id: string; code: string; name: string; capacity: number; kind: string; status: string;
  maintenance_from: string | null; maintenance_to: string | null; maintenance_note: string | null;
  max_parallel: number; buffer_before_min: number | null; buffer_after_min: number | null;
}
interface SlotRow {
  id: string; booking_id: string; room_id: string; start_at: string; end_at: string;
  blocked_from: string; blocked_to: string; participants: number | null; status: string;
  booking_participants: number; number: string; title: string; company_id: string;
}

export const ACTIVE_STATUSES = ['pending', 'tentative', 'confirmed'];
/** Конфлікти з іншими заходами: замовник може подати заявку, адміністратор потім розводить заходи */
export const RESOLVABLE = ['OVERLAP', 'RELATED_BUSY', 'SHARED_LIMIT', 'SHARED_CAPACITY', 'MEAL_CONFLICT'];

const fmtTime = (iso: string) => kyiv(iso).toFormat('HH:mm');
const fmtDate = (iso: string) => kyiv(iso).toFormat('dd.MM');

export class Rules {
  readonly db: Db;
  readonly s: Settings;
  readonly cal: WorkCalendar;
  readonly rooms: Map<string, RoomRow>;
  readonly relations: { room_id: string; related_room_id: string; kind: string }[];

  constructor(db: Db) {
    this.db = db;
    this.s = getSettings(db);
    this.cal = new WorkCalendar(db);
    this.rooms = new Map(db.all<RoomRow>('SELECT * FROM rooms').map((r) => [r.id, r]));
    this.relations = db.all('SELECT room_id, related_room_id, kind FROM room_relations');
  }

  buffers(roomId: string | null, extensionMin = 0) {
    const r = roomId ? this.rooms.get(roomId) : undefined;
    return {
      before: Math.max(0, (r?.buffer_before_min ?? this.s.buffer_before_default_min) + (extensionMin || 0)),
      after: r?.buffer_after_min ?? this.s.buffer_after_default_min,
    };
  }

  /** Зали, зайнятість яких конфліктує з цим залом: сам зал + батько/діти (part_of) + blocks в обидва боки. */
  conflictingRooms(roomId: string): Map<string, string> {
    const out = new Map<string, string>([[roomId, 'same']]);
    for (const rel of this.relations) {
      if (rel.kind === 'part_of') {
        if (rel.room_id === roomId) out.set(rel.related_room_id, 'parent');
        if (rel.related_room_id === roomId) out.set(rel.room_id, 'child');
      }
      if (rel.kind === 'blocks') {
        if (rel.room_id === roomId) out.set(rel.related_room_id, 'blocks');
        if (rel.related_room_id === roomId) out.set(rel.room_id, 'blocked_by');
      }
    }
    return out;
  }

  existingSlots(roomIds: string[], from: string, to: string, excludeBookingId?: string | null): SlotRow[] {
    if (!roomIds.length) return [];
    const statuses = this.s.pending_holds_slot ? ACTIVE_STATUSES : ['tentative', 'confirmed'];
    const rows = this.db.all<SlotRow>(
      `SELECT s.*, b.status, b.participants AS booking_participants, b.number, b.title, b.company_id
       FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
       WHERE s.blocked_from < $to AND s.blocked_to > $from
         AND b.status IN (${statuses.map((x) => `'${x}'`).join(',')})
         AND s.room_id IN (${roomIds.map((_, i) => `$r${i}`).join(',')})
         AND ($ex IS NULL OR b.id <> $ex)`,
      { from, to, ex: excludeBookingId ?? null, ...Object.fromEntries(roomIds.map((r, i) => [`r${i}`, r])) },
    );
    return rows;
  }

  computeSlot(d: SlotDraft, extensionMin = 0): ComputedSlot {
    const b = this.buffers(d.room_id, extensionMin);
    const start_at = new Date(d.start_at).toISOString();
    const end_at = new Date(d.end_at).toISOString();
    return {
      ...d, start_at, end_at,
      buffer_before_min: b.before, buffer_after_min: b.after,
      blocked_from: addMinutes(start_at, -b.before), blocked_to: addMinutes(end_at, b.after),
    };
  }

  /** Жорсткі конфлікти одного слоту з уже існуючими бронюваннями. */
  slotConflicts(slot: ComputedSlot, participants: number, excludeBookingId?: string | null): Violation[] {
    const out: Violation[] = [];
    if (!slot.room_id) return out;
    const room = this.rooms.get(slot.room_id)!;
    const related = this.conflictingRooms(slot.room_id);
    const existing = this.existingSlots([...related.keys()], slot.blocked_from, slot.blocked_to, excludeBookingId);

    if (room.max_parallel > 1) {
      // Спільний простір (Дзен-сад): до max_parallel заходів і не більше місткості разом [П-17]
      const same = existing.filter((e) => e.room_id === room.id && overlaps(e.start_at, e.end_at, slot.start_at, slot.end_at));
      // рахуємо найбільше за один момент: заходи, що йдуть один за одним, разом не збираються
      const moments = [slot.start_at, ...same.map((e) => e.start_at).filter((t) => t > slot.start_at)]
        .map((t) => same.filter((e) => e.start_at <= t && e.end_at > t));
      const together = Math.max(...moments.map((m) => m.length));
      const people = Math.max(...moments.map((m) => m.reduce((n, e) => n + (e.participants ?? e.booking_participants), 0)));
      if (together >= room.max_parallel)
        out.push({ code: 'SHARED_LIMIT', level: 'block', message: `${Hall(room.name)}: у цей час там уже ${eventsText(together)}, а одночасно можна не більше ${room.max_parallel}` });
      else if (people + participants > room.capacity)
        out.push({ code: 'SHARED_CAPACITY', level: 'block', message: people
          ? `${Hall(room.name)}: разом вийде понад ${personsText(room.capacity)}. У цей час там уже ${personsText(people)}`
          : `${Hall(room.name)} вміщує до ${upToPersonsText(room.capacity)}, а учасників ${participants}` });
      else if (together > 0)
        out.push({ code: 'SHARED_PARALLEL', level: 'warn', message: `${Hall(room.name)} — спільний простір: у цей час там уже ${eventsText(together)}, разом буде ${people + participants} з ${personsText(room.capacity)}` });
    }

    for (const e of existing) {
      const kind = related.get(e.room_id)!;
      if (kind === 'same' && room.max_parallel > 1) continue;
      const other = this.rooms.get(e.room_id)!;
      const span = `з ${fmtTime(e.blocked_from)} до ${fmtTime(e.blocked_to)}`;
      if (kind === 'same')
        out.push({ code: 'OVERLAP', level: 'block', conflict_booking_id: e.booking_id,
          message: `${Hall(room.name)} зайнятий ${fmtDate(e.start_at)} з ${fmtTime(e.blocked_from)} до ${fmtTime(e.blocked_to)}, разом з часом на підготовку й прибирання` });
      else if (kind === 'parent' || kind === 'child')
        out.push({ code: 'RELATED_BUSY', level: 'block', conflict_booking_id: e.booking_id,
          message: kind === 'parent' ? `${Hall(room.name)} недоступний: заброньовано весь ${hall(other.name)} (${span})` : `${Hall(room.name)} недоступний: заброньовано його частину ${quote(other.name)} (${span})` });
      else
        out.push({ code: 'RELATED_BUSY', level: 'block', conflict_booking_id: e.booking_id,
          message: `${Hall(room.name)} недоступний: заброньовано суміжний ${hall(other.name)} (${span})` });
    }
    return out;
  }

  isFree(roomId: string, start: string, end: string, participants: number, excludeBookingId?: string | null, extensionMin = 0): boolean {
    const room = this.rooms.get(roomId);
    if (!room || room.kind !== 'bookable') return false;
    if (this.inMaintenance(room, start, end)) return false;
    const slot = this.computeSlot({ room_id: roomId, start_at: start, end_at: end }, extensionMin);
    return !this.slotConflicts(slot, participants, excludeBookingId).some((v) => v.level === 'block');
  }

  /** Зал, через який заходу немає де бути: він сам, його частина чи ціле, до якого він входить, на обслуговуванні. */
  inMaintenance(room: RoomRow, start: string, end: string): RoomRow | null {
    for (const [id, kind] of this.conflictingRooms(room.id)) {
      if (!['same', 'parent', 'child'].includes(kind)) continue;
      const r = this.rooms.get(id);
      if (r?.status === 'maintenance' && overlaps(start, end, r.maintenance_from ?? '0000', r.maintenance_to ?? '9999')) return r;
    }
    return null;
  }

  /** Заходи, які зачепило обслуговування цього залу або пов'язаної з ним частини. */
  maintenanceHits(roomId: string) {
    const room = this.rooms.get(roomId);
    if (!room || room.status !== 'maintenance') return [];
    const ids = [...this.conflictingRooms(roomId)].filter(([, k]) => ['same', 'parent', 'child'].includes(k)).map(([id]) => id);
    const from = [room.maintenance_from ?? '0000', clock.now().toISOString()].sort()[1];
    return this.db.all<{ booking_id: string; number: string; title: string; status: string; room_name: string; start_at: string; end_at: string }>(
      `SELECT s.booking_id, b.number, b.title, b.status, r.name AS room_name, s.start_at, s.end_at
       FROM booking_slots s JOIN bookings b ON b.id = s.booking_id JOIN rooms r ON r.id = s.room_id
       WHERE b.status IN (${ACTIVE_STATUSES.map((x) => `'${x}'`).join(',')}) AND s.start_at < $to AND s.end_at > $from
         AND s.room_id IN (${ids.map((_, i) => `$r${i}`).join(',')}) ORDER BY s.start_at LIMIT 200`,
      { from, to: room.maintenance_to ?? '9999', ...Object.fromEntries(ids.map((r, i) => [`r${i}`, r])) });
  }

  isAfterHours(start: string, end: string) {
    const d = kyivDate(start);
    if (!this.cal.isWorkingDay(d) || kyivDate(end) !== d) return true;
    return start < atKyiv(d, this.s.working_hours_from) || end > atKyiv(d, this.s.working_hours_to);
  }

  /** `own` — усі слоти заявки: зал «лише разом з» (Тераса) пропонуємо, тільки якщо потрібний зал у ній уже є. */
  alternatives(slot: ComputedSlot, participants: number, excludeBookingId?: string | null, own: ComputedSlot[] = [], extensionMin = 0, broken: string[] = []) {
    if (!slot.room_id) return { rooms: [], times: [] };
    // зламана техніка: пропонуємо лише зали, де така сама справна, а час не допоможе
    const working = (roomId: string) => broken.every((t) => this.db.get(`SELECT 1 FROM equipment_items WHERE room_id = $r AND type_id = $t AND status = 'working'`, { r: roomId, t }));
    const rooms = [...this.rooms.values()]
      .filter((r) => r.kind === 'bookable' && r.id !== slot.room_id && r.capacity >= participants)
      .filter((r) => this.relations.every((x) => x.kind !== 'requires' || x.room_id !== r.id ||
        own.some((o) => o !== slot && o.room_id === x.related_room_id && o.start_at <= slot.start_at && o.end_at >= slot.end_at)))
      .filter((r) => this.isFree(r.id, slot.start_at, slot.end_at, participants, excludeBookingId, extensionMin) && working(r.id))
      .sort((a, b) => a.capacity - b.capacity)
      .slice(0, 5)
      .map((r) => ({ room_id: r.id, name: r.name, capacity: r.capacity }));
    const times: { start_at: string; end_at: string }[] = [];
    if (broken.length) return { rooms, times };
    const durMin = (new Date(slot.end_at).getTime() - new Date(slot.start_at).getTime()) / 60000;
    const day = kyivDate(slot.start_at);
    const dayFrom = atKyiv(day, this.s.working_hours_from);
    const dayTo = atKyiv(day, this.s.working_hours_to);
    for (let t = dayFrom; addMinutes(t, durMin) <= dayTo && times.length < 3; t = addMinutes(t, 30)) {
      if (t === slot.start_at || t < clock.now().toISOString()) continue;
      if (this.isFree(slot.room_id, t, addMinutes(t, durMin), participants, excludeBookingId, extensionMin)) times.push({ start_at: t, end_at: addMinutes(t, durMin) });
    }
    return { rooms, times };
  }

  check(input: CheckInput): CheckResult {
    const v: Violation[] = [];
    const now = clock.now().toISOString();
    const slots = input.slots.map((d) => this.computeSlot(d, input.buffer_extension_min ?? 0));
    const isPast = (s: ComputedSlot) => !input.allow_past && s.start_at < now && !input.started?.includes(s.start_at);
    let afterHours = false;

    if (!slots.length) v.push({ code: 'NO_SLOTS', level: 'block', message: 'Оберіть хоча б один зал і час' });

    slots.forEach((s, i) => {
      const people = s.participants ?? input.participants;
      if (!s.room_id) {
        const at = { slot_index: i };
        if (s.end_at <= s.start_at) v.push({ code: 'END_BEFORE_START', level: 'block', message: 'Кінець має бути пізніше за початок', ...at });
        else if (isPast(s)) v.push({ code: 'IN_PAST', level: 'block', message: 'Початок уже минув', ...at });
        v.push(input.soft_conflicts
          ? { code: 'ROOM_UNASSIGNED', level: 'warn', message: `Зал підбере адміністратор: потрібно місце на ${seatsText(people)}`, ...at }
          : { code: 'ROOM_UNASSIGNED', level: 'block', message: 'Зал не призначено: оберіть зал перед погодженням', ...at });
        if (this.isAfterHours(s.start_at, s.end_at)) afterHours = true;
        return;
      }
      const room = this.rooms.get(s.room_id);
      const at = { slot_index: i, room_id: s.room_id };
      if (!room) {
        v.push({ code: 'ROOM_NOT_FOUND', level: 'block', message: 'Зал не знайдено', ...at });
        return;
      }
      if (s.end_at <= s.start_at) {
        v.push({ code: 'END_BEFORE_START', level: 'block', message: 'Кінець має бути пізніше за початок', ...at });
        return;
      }
      if (isPast(s)) v.push({ code: 'IN_PAST', level: 'block', message: 'Початок уже минув', ...at });
      if (room.kind !== 'bookable') v.push({ code: 'ROOM_NOT_BOOKABLE', level: 'block', message: `${room.name} — робочий кабінет, його не бронюють`, ...at });
      const closed = this.inMaintenance(room, s.start_at, s.end_at);
      if (closed)
        v.push({ code: 'ROOM_MAINTENANCE', level: 'block', message: closed.id === room.id
          ? `${Hall(room.name)} на обслуговуванні${room.maintenance_note ? ': ' + room.maintenance_note : ''}`
          : `${Hall(room.name)} недоступний: на обслуговуванні ${hall(closed.name)}${closed.maintenance_note ? ': ' + closed.maintenance_note : ''}`, ...at });

      // інші слоти цієї ж заявки в тих самих або пов'язаних залах
      const rel = this.conflictingRooms(s.room_id);
      slots.forEach((o, j) => {
        if (j <= i || !o.room_id || !rel.has(o.room_id)) return;
        // спільний простір приймає кілька заходів, але та сама група двічі водночас там не буває
        const shared = room.max_parallel > 1 && o.room_id === s.room_id;
        if (shared ? overlaps(s.start_at, s.end_at, o.start_at, o.end_at) : overlaps(s.blocked_from, s.blocked_to, o.blocked_from, o.blocked_to))
          v.push({ code: 'SELF_OVERLAP', level: 'block', message: `День ${i + 1} і день ${j + 1} цієї заявки перетинаються в часі`, ...at });
      });

      const conflicts = this.slotConflicts(s, people, input.exclude_booking_id);
      const blocking = conflicts.some((c) => c.level === 'block');
      for (const c of conflicts) v.push({ ...c, ...at });
      if (blocking) v.push({ code: 'ALTERNATIVES', level: 'warn', message: 'Вільні варіанти поруч', ...at, alternatives: this.alternatives(s, people, input.exclude_booking_id, slots, input.buffer_extension_min ?? 0) });
      else v.push(...this.turnover(s, input.exclude_booking_id).map((t) => ({ ...t, ...at })));

      // «лише разом з» (Тераса → Дзен-сад): у цій же заявці має бути слот, що покриває час
      for (const r of this.relations.filter((x) => x.kind === 'requires' && x.room_id === s.room_id)) {
        const need = this.rooms.get(r.related_room_id);
        const covered = slots.some((o) => o.room_id === r.related_room_id && o.start_at <= s.start_at && o.end_at >= s.end_at);
        if (!covered) v.push({ code: 'REQUIRES_MISSING', level: 'block', message: `${Hall(room.name)} бронюють лише разом із ${need ? 'залом ' + quote(need.name) : 'пов\'язаним залом'} на той самий час`, ...at });
      }

      // місткість і розстановка
      if (people > room.capacity) v.push({ code: 'CAPACITY_EXCEEDED', level: 'warn', message: `У залі ${quote(room.name)} місця на ${seatsText(room.capacity)}, а учасників ${people}`, ...at });
      if (input.layout_type) {
        const lay = this.db.get<{ capacity: number }>('SELECT capacity FROM room_layouts WHERE room_id = $r AND layout_type = $l', { r: room.id, l: input.layout_type });
        if (!lay) v.push({ code: 'LAYOUT_UNAVAILABLE', level: 'warn', message: `${Hall(room.name)}: така розстановка не передбачена, адміністратор уточнить`, ...at });
        else if (people > lay.capacity) v.push({ code: 'LAYOUT_CAPACITY', level: 'warn', message: `${Hall(room.name)}: у цій розстановці місця до ${upToPersonsText(lay.capacity)}, а учасників ${people}`, ...at });
      }

      // обладнання
      const broken = this.db.all<{ name: string; status: string; status_until: string | null; type_id: string; is_critical: number }>(
        `SELECT t.name, i.status, i.status_until, i.type_id, t.is_critical FROM equipment_items i JOIN equipment_types t ON t.id = i.type_id
         WHERE i.room_id = $r AND i.status IN ('reported','repair','awaiting_parts')`, { r: room.id });
      const down: string[] = [];
      const wanted = new Set((input.equipment ?? []).map((e) => e.equipment_type_id));
      for (const b of broken) {
        if (!b.is_critical && !wanted.has(b.type_id)) continue;
        if (b.status !== 'reported' && b.status_until && b.status_until < s.start_at) continue; // до заходу вже полагодять
        if (v.some((x) => x.code === 'EQUIPMENT_ISSUE' && x.room_id === room.id && x.message.startsWith(b.name + ' '))) continue; // про ту саму річ у тому самому залі — раз, а не щодня заходу
        const state = b.status === 'reported' ? 'повідомили про несправність' : b.status === 'awaiting_parts' ? 'чекає запчастин' : 'у ремонті';
        v.push({ code: 'EQUIPMENT_ISSUE', level: 'warn', message: `${b.name} у залі ${quote(room.name)}: ${state}${b.status_until ? ' до ' + fmtDate(b.status_until) : ''}`, ...at });
        down.push(b.type_id);
      }
      if (down.length && !v.some((x) => x.code === 'ALTERNATIVES' && x.slot_index === i)) {
        const alternatives = this.alternatives(s, people, input.exclude_booking_id, slots, input.buffer_extension_min ?? 0, down);
        if (alternatives.rooms.length) v.push({ code: 'ALTERNATIVES', level: 'warn', message: 'Зали, де ця техніка працює', ...at, alternatives });
      }

      if (this.isAfterHours(s.start_at, s.end_at)) {
        afterHours = true;
        v.push({ code: 'AFTER_HOURS', level: 'warn', message: `Захід у позаробочий час (звичайний — з ${this.s.working_hours_from} до ${this.s.working_hours_to} у будні). Адміністратор додасть чергових`, ...at });
      }
    });

    // строки замовлення послуг
    if (slots.length && input.items?.length) {
      const first = slots.map((s) => s.start_at).sort()[0];
      for (const it of input.items) {
        const si = this.db.get<{ name: string; min_lead_working_days: number; is_active: number }>('SELECT name, min_lead_working_days, is_active FROM service_items WHERE id = $id', { id: it.service_item_id });
        if (!si) {
          v.push({ code: 'SERVICE_ITEM_NOT_FOUND', level: 'block', message: 'Позицію послуги не знайдено' });
          continue;
        }
        if (!si.is_active) v.push({ code: 'SERVICE_ITEM_OFF', level: 'warn', message: `${si.name}: цю послугу прибрали з каталогу, узгодьте її з адміністратором`, service_item_id: it.service_item_id });
        const deadline = atKyiv(this.cal.shiftWorkingDays(kyivDate(first), -si.min_lead_working_days), '17:00');
        if (si.min_lead_working_days > 0 && now > deadline)
          v.push({ code: 'SERVICE_LATE', level: 'warn', message: `${si.name}: замовляти треба за ${workDaysText(si.min_lead_working_days)}, служба може не встигнути` });
      }
    }

    // харчування: зони й розведення груп у часі
    if (input.items?.length) v.push(...checkMeals(this.db, input.items, input.participants, slots, input.exclude_booking_id));

    if (input.soft_conflicts)
      for (const x of v)
        if (x.level === 'block' && RESOLVABLE.includes(x.code)) {
          x.level = 'warn';
          x.resolvable = true;
          x.message += '. Заявку можна надіслати: адміністратор перенесе цей або інший захід';
        }

    return { ok: !v.some((x) => x.level === 'block'), violations: v, slots, after_hours: afterHours };
  }

  /**
   * Щільна зміна [П-43]: між цим і сусіднім заходом у тому самому залі (або його частині) менше turnover_warn_min.
   * Не конфлікт, але треба прибрати, переставити й попередити організаторів вийти вчасно.
   */
  turnover(s: ComputedSlot, excludeBookingId?: string | null): Violation[] {
    const gapMin = this.s.turnover_warn_min;
    if (!gapMin || !s.room_id) return [];
    const room = this.rooms.get(s.room_id)!;
    if (room.max_parallel > 1) return [];
    const rel = [...this.conflictingRooms(s.room_id)].filter(([, k]) => k === 'same' || k === 'parent' || k === 'child').map(([id]) => id);
    const near = this.existingSlots(rel, addMinutes(s.start_at, -gapMin), addMinutes(s.end_at, gapMin), excludeBookingId);
    const out: Violation[] = [];
    const prev = near.filter((e) => e.end_at <= s.start_at).sort((a, b) => b.end_at.localeCompare(a.end_at))[0];
    const next = near.filter((e) => e.start_at >= s.end_at).sort((a, b) => a.start_at.localeCompare(b.start_at))[0];
    const mins = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
    // сусідів знайдено разом з їхнім буфером, а поріг — про сам проміжок між заходами
    if (prev && mins(prev.end_at, s.start_at) < gapMin) out.push({ code: 'TIGHT_TURNOVER', level: 'warn', conflict_booking_id: prev.booking_id,
      message: `${Hall(room.name)}: до ${fmtTime(prev.end_at)} там інша група, між заходами ${mins(prev.end_at, s.start_at)} хв. Попросимо попередню групу звільнити зал вчасно, щоб встигли прибрати й переставити` });
    if (next && mins(s.end_at, next.start_at) < gapMin) out.push({ code: 'TIGHT_TURNOVER', level: 'warn', conflict_booking_id: next.booking_id,
      message: `${Hall(room.name)}: о ${fmtTime(next.start_at)} там наступна група, між заходами ${mins(s.end_at, next.start_at)} хв. Завершіть і звільніть зал вчасно` });
    return out;
  }
}

/** Застереження, з якими заявка може пройти без погодження: вони нічого не просять від адміністратора. */
const HARMLESS = ['ALTERNATIVES', 'SHARED_PARALLEL', 'TIGHT_TURNOVER', 'MEAL_OUTSIDE_EVENT'];

/** Чи має заявку побачити адміністратор, навіть якщо діє правило «без погодження» [П-48]. */
export const needsAdminLook = (v: Violation[], s: Pick<Settings, 'auto_approve_with_warnings'>) =>
  v.some((x) => x.resolvable || x.code === 'ROOM_UNASSIGNED' || (!s.auto_approve_with_warnings && x.level === 'warn' && !HARMLESS.includes(x.code)));

/**
 * Правило «без погодження» [П-35, П-36]: кожен слот має покриватися хоча б одним чинним правилом
 * (на зал або на людину). Повертає правила, що спрацювали, або null.
 */
export function matchApprovalRules(db: Db, userId: string, slots: { room_id: string | null; start_at: string }[]): string[] | null {
  if (slots.some((s) => !s.room_id)) return null; // зал ще не призначено — без погодження не підтверджуємо
  const rules = db.all<{ id: string; room_id: string | null; user_id: string | null; valid_from: string | null; valid_to: string | null }>(
    'SELECT id, room_id, user_id, valid_from, valid_to FROM approval_rules WHERE is_active = 1');
  if (!slots.length) return null;
  const used = new Set<string>();
  for (const s of slots) {
    const d = kyivDate(s.start_at);
    const r = rules.find((x) =>
      (x.room_id ? x.room_id === s.room_id : x.user_id === userId) &&
      (!x.valid_from || x.valid_from <= d) && (!x.valid_to || x.valid_to >= d));
    if (!r) return null;
    used.add(r.id);
  }
  return [...used];
}

export const parseSlotsJson = (s: string) => parse<SlotDraft[]>(s, []);
