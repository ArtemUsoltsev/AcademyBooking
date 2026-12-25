// Генератор демо-даних (docs/30-demo-stand.md, 8.6): повний попередній місяць, поточний у всіх статусах, наступні 3 тижні.
// Дані проходять через ті самі функції, що й справжні дії: годинник переводиться в минуле, тож журнал, події
// для статистики, запити службам і сповіщення виглядають так, ніби все відбувалося насправді.
import { newId, type Db } from '../db/db.ts';
import { buildActor, type Actor, type Role } from '../domain/access.ts';
import { approveBooking, cancelBooking, createBooking, updateBooking, holdBooking, rejectBooking, requestChange, submitBooking, decideChange, type BookingInput } from '../domain/bookings.ts';
import { tick } from '../domain/jobs.ts';
import { autoZone, busyMeals, freeTimes, zones } from '../domain/meals.ts';
import { Rules } from '../domain/rules.ts';
import { getSettings } from '../domain/settings.ts';
import { orderRequest, providerAction } from '../domain/services.ts';
import { addMinutes, atKyiv, clock, kyiv, kyivDate, nowIso, WorkCalendar } from '../domain/time.ts';
import { ROOM_IDS, SECTION_IDS, UNITY_PARTS } from './reference.ts';

/** Детермінований генератор випадкових чисел (mulberry32): однаковий seed — однакові дані. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)],
    chance: (p: number) => next() < p,
  };
}

const CUSTOMERS: Record<string, string[]> = {
  'co-energo': ['u-hr-energo', 'u-hr-energo-2'], 'co-trading': ['u-hr-trading'], 'co-service': ['u-hr-service'], 'co-grids': ['u-hr-grids'],
  'co-res': ['u-hr-res'], 'co-oilgas': ['u-hr-oilgas'], 'co-holding': ['u-hr-holding'], 'co-solutions': ['u-hr-solutions'], 'co-modus': ['u-hr-modus'],
  'co-academy': ['u-staff-1', 'u-staff-2', 'u-staff-3'],
};
// вага бізнесу: як часто бронює
const COMPANY_WEIGHTS: [string, number][] = [
  ['co-academy', 8], ['co-energo', 6], ['co-grids', 4], ['co-holding', 4], ['co-trading', 3], ['co-res', 3], ['co-service', 2], ['co-oilgas', 2], ['co-solutions', 2], ['co-modus', 2],
];
const EXTERNAL = ['co-alfa', 'co-club', 'co-edu'];
// вигадані замовники з помітно гіршою надійністю — щоб рейтинг надійності щось показував
const FLAKY = ['u-hr-holding', 'u-hr-oilgas', 'u-hr-energo-2'];

const TOPICS = ['Лідерство в змінах', 'Фінанси для нефінансистів', 'Ефективні переговори', 'Безпека праці', 'Управління проєктами', 'Клієнтський сервіс',
  'Цифрові навички', 'Стратегія 2027', 'Наставництво', 'Публічні виступи', 'Lean-виробництво', 'Енергоринок для керівників', 'Зворотний звʼязок',
  'Тайм-менеджмент', 'Командна взаємодія', 'Інновації в енергетиці', 'Кібергігієна', 'Адаптація новачків', 'Бюджетування', 'Корпоративна культура'];
const FORMATS: { format: string; people: [number, number]; hours: [number, number]; layout: string; title: (t: string) => string }[] = [
  { format: 'Тренінг', people: [12, 28], hours: [6, 8], layout: 'islands', title: (t) => `Тренінг «${t}»` },
  { format: 'Нарада', people: [6, 16], hours: [2, 4], layout: 'boardroom', title: (t) => `Нарада: ${t.toLowerCase()}` },
  { format: 'Стратегічна сесія', people: [15, 40], hours: [4, 8], layout: 'islands', title: (t) => `Стратегічна сесія «${t}»` },
  { format: 'Конференція', people: [60, 200], hours: [3, 7], layout: 'theater', title: (t) => `Конференція «${t}»` },
  { format: 'Воркшоп', people: [10, 30], hours: [2, 4], layout: 'islands', title: (t) => `Воркшоп «${t}»` },
  { format: 'Лекція', people: [25, 70], hours: [2, 3], layout: 'theater', title: (t) => `Лекція «${t}»` },
  { format: 'Співбесіди', people: [3, 6], hours: [3, 6], layout: 'boardroom', title: () => 'Співбесіди з кандидатами' },
];
const STARTS = ['08:30', '09:00', '09:30', '10:00', '10:00', '11:00', '12:00', '13:00', '14:00', '14:30', '15:00', '16:00'];

export interface GenerateOptions { seed?: number; now?: string }

export function generateDemoData(db: Db, opts: GenerateOptions = {}) {
  const r = rng(opts.seed ?? 20261221);
  const realNow = opts.now ?? nowIso();
  const cal = new WorkCalendar(db);
  const gap = getSettings(db).meal_gap_min;
  const today = kyivDate(realNow);
  const from = kyiv(realNow).minus({ months: 1 }).startOf('month').toISODate()!;
  const to = kyiv(realNow).plus({ days: 21 }).toISODate()!;
  const actors = new Map<string, Actor>();
  const as = (userId: string, role: Role) => {
    // заступник діє за дорученням лише в момент, на який виставлено годинник
    if (role === 'admin_deputy') return buildActor(db, userId, role);
    const k = `${userId}:${role}`;
    if (!actors.has(k)) actors.set(k, buildActor(db, userId, role));
    return actors.get(k)!;
  };
  const companyPick = () => {
    const total = COMPANY_WEIGHTS.reduce((n, [, w]) => n + w, 0);
    let x = r.next() * total;
    for (const [c, w] of COMPANY_WEIGHTS) if ((x -= w) < 0) return c;
    return 'co-academy';
  };

  // доручення заступнику: тиждень у минулому місяці (для статистики «за дорученням») і поточний тиждень
  const pastMonday = kyiv(atKyiv(from, '12:00')).plus({ days: 14 }).startOf('week');
  const delegations = [
    { from: pastMonday.toUTC().toISO()!, to: pastMonday.plus({ days: 5 }).toUTC().toISO()!, comment: 'Відпустка адміністратора' },
    { from: kyiv(realNow).startOf('week').toUTC().toISO()!, to: kyiv(realNow).startOf('week').plus({ days: 5 }).toUTC().toISO()!, comment: 'Відрядження адміністратора' },
  ];
  for (const d of delegations)
    db.insert('delegations', { id: newId(), from_user_id: 'u-admin', to_user_id: 'u-deputy', valid_from: d.from, valid_to: d.to, comment: d.comment, created_at: addMinutes(d.from, -60 * 24 * 3) });
  const approverAt = (at: string): Actor => (delegations.some((d) => d.from <= at && at < d.to) ? as('u-deputy', 'admin_deputy') : as('u-admin', 'admin'));

  type Plan = { at: string; run: () => void };
  const plans: Plan[] = [];
  const stats = { bookings: 0, skipped: 0 };
  const rulesNow = new Rules(db);
  const rooms = rulesNow.rooms;
  const bookable = [...rooms.values()].filter((x) => x.kind === 'bookable' && !SECTION_IDS.includes(x.id) && !UNITY_PARTS.includes(x.id) && x.id !== ROOM_IDS.terrace && x.id !== ROOM_IDS.zen);
  // зайнятість, яку генератор уже «пообіцяв»: щоб не планувати заходи, що не пройдуть перевірку
  const taken: { room: string; from: string; to: string }[] = [];
  const free = (room: string, s: string, e: string) => {
    const rel = rulesNow.conflictingRooms(room);
    const till = addMinutes(e, 30);
    const since = addMinutes(s, -30);
    return !taken.some((t) => rel.has(t.room) && t.from < till && since < t.to);
  };

  for (const day of cal.workingDaysIn(from, to)) {
    const perDay = r.int(24, 30);
    for (let k = 0; k < perDay; k++) {
      const external = r.chance(0.07);
      const company = external ? r.pick(EXTERNAL) : companyPick();
      const f = r.pick(FORMATS);
      const people = r.int(f.people[0], f.people[1]);
      const hours = r.int(f.hours[0] * 2, f.hours[1] * 2) / 2;
      // кілька спроб: інший час того ж дня, якщо підхожі зали зайняті
      let startT = '', start = '', end = '', room: string | null = null;
      for (let attempt = 0; attempt < 4 && !room; attempt++) {
        startT = hours >= 6 ? r.pick(['08:30', '09:00', '09:30']) : r.pick(STARTS);
        start = atKyiv(day, startT);
        end = addMinutes(start, hours * 60);
        if (kyiv(end).hour > 19) continue;
        const fits = bookable.filter((x) => x.capacity >= people && x.capacity <= Math.max(people * 5, 40) && free(x.id, start, end));
        room = fits.length ? r.pick(fits).id : null;
        // секції Big Idea для середніх груп
        if (!room && people <= 70) room = SECTION_IDS.find((s) => free(s, start, end)) ?? null;
        if (!room && people <= 55) room = UNITY_PARTS.find((s) => free(s, start, end)) ?? null;
      }
      if (!room) { stats.skipped++; continue; }
      const twoDays = f.format === 'Тренінг' && r.chance(0.2);
      const slots = [{ room_id: room, start_at: start, end_at: end }];
      if (twoDays) {
        const d2 = cal.shiftWorkingDays(day, 1);
        const s2 = atKyiv(d2, startT);
        if (free(room, s2, addMinutes(s2, hours * 60))) slots.push({ room_id: room, start_at: s2, end_at: addMinutes(s2, hours * 60) });
      }
      for (const s of slots) taken.push({ room: s.room_id, from: s.start_at, to: s.end_at });

      const items: BookingInput['items'] = [];
      // кава-пауза й обід — у вільний час зони харчування (групи не перетинаються)
      const mealAt = (want: string, min: number) => {
        const t = freeTimes(busyMeals(db, day), autoZone(zones(db), people).id, day, min, gap, atKyiv(day, want), 1)[0];
        return t && t >= start && t < end ? t : null;
      };
      if (hours >= 3 && r.chance(0.6)) {
        const t = mealAt(hours >= 6 ? r.pick(['10:30', '11:00', '11:30']) : kyiv(addMinutes(start, 90)).toFormat('HH:mm'), 30);
        if (t) items.push({ service_item_id: r.chance(0.7) ? 'si-coffee' : 'si-coffee-plus', quantity: people, serve_at: t });
      }
      if (hours >= 6 && r.chance(0.6)) {
        const t = mealAt(r.pick(['12:00', '12:30', '13:00', '13:30']), 60);
        if (t) items.push({ service_item_id: 'si-lunch', quantity: people, serve_at: t });
      }
      if (r.chance(0.4)) items.push({ service_item_id: 'si-water', quantity: Math.ceil(people / 4) });
      if (f.format === 'Тренінг' || f.format === 'Воркшоп') if (r.chance(0.5)) items.push({ service_item_id: 'si-notepads', quantity: people }, { service_item_id: 'si-pens', quantity: people });
      if (f.format === 'Воркшоп' || f.format === 'Стратегічна сесія') if (r.chance(0.5)) items.push({ service_item_id: 'si-a4', quantity: 1 }, { service_item_id: 'si-markers', quantity: Math.ceil(people / 6) });
      if (f.format === 'Конференція') items.push({ service_item_id: 'si-badges', quantity: people }, { service_item_id: 'si-tech-support', quantity: Math.ceil(hours) });
      const equipment = r.chance(0.35) ? [{ equipment_type_id: r.pick(['eq-mic', 'eq-laptop', 'eq-clicker', 'eq-flipchart']), quantity: r.int(1, 2) }] : [];
      // до фліпчарту — аркуші й маркери
      if (equipment.some((e) => e.equipment_type_id === 'eq-flipchart')) items.push({ service_item_id: 'si-flip-sheets', quantity: equipment[0].quantity }, { service_item_id: 'si-flip-markers', quantity: 1 });
      const dietary = items.some((i) => i.service_item_id === 'si-lunch' || i.service_item_id === 'si-coffee-plus') && r.chance(0.4) ? `${r.int(1, 3)} вегетаріанці, 1 без глютену` : null;
      const topic = r.pick(TOPICS);
      const input: BookingInput = {
        title: external ? `${f.title(topic)} (${company === 'co-alfa' ? 'Альфа Консалт' : company === 'co-club' ? 'Енергоклуб' : 'Нова освіта'})` : f.title(topic),
        event_kind: external ? 'external' : 'internal', event_format: f.format, company_id: company, participants: people,
        layout_type: r.chance(0.5) ? f.layout : null, equipment, items, dietary_notes: dietary, slots,
        notes: r.chance(0.15) ? 'Потрібен доступ за 30 хв до початку' : null,
        room_keep: r.chance(0.2),
      };

      // хто й коли створює
      const lead = r.int(2, 18);
      let createdAt = atKyiv(cal.shiftWorkingDays(day, -lead), r.pick(['09:20', '10:40', '11:15', '14:05', '15:30', '16:45']));
      if (createdAt >= realNow) createdAt = addMinutes(realNow, -r.int(60, 60 * 24 * 4));
      if (createdAt >= start) continue;
      const author = external ? 'u-admin' : r.pick(CUSTOMERS[company]);
      const role: Role = external ? 'admin' : company === 'co-academy' ? 'academy_staff' : 'customer';
      const future = start > realNow;
      const fate = r.next();

      plans.push({
        at: createdAt,
        run: () => {
          const actor = as(author, role);
          let id: string;
          try {
            id = createBooking(db, actor, input);
          } catch { stats.skipped++; return; }
          // невелика частка чернеток лишається чернетками (лише майбутні)
          if (future && fate < 0.03) { stats.bookings++; return; }
          // зал за цей час зайняли: у демо таку заявку не подаємо (заявки з конфліктом — лише в placementScenario)
          if (!new Rules(db).check({ slots: input.slots ?? [], participants: input.participants, items: input.items, exclude_booking_id: id }).ok) {
            stats.skipped++; db.run('DELETE FROM bookings WHERE id = $id', { id }); return;
          }
          let status: string;
          try {
            status = submitBooking(db, actor, id, { acknowledge_warnings: true });
          } catch { stats.skipped++; db.run('DELETE FROM bookings WHERE id = $id', { id }); return; }
          stats.bookings++;
          const decideAt = new WorkCalendar(db).addWorkingHours(createdAt, r.int(1, 9));
          if (status === 'pending') {
            if (future && (decideAt >= realNow || (fate >= 0.25 && fate < 0.33 && start > addMinutes(realNow, 60 * 24)))) return; // чекає рішення зараз
            plans.push({
              at: decideAt,
              run: () => {
                const adm = approverAt(nowIso());
                try {
                  if (fate < 0.08) rejectBooking(db, adm, id, r.pick(['Зал зайнятий іншим заходом Академії', 'Формат не відповідає залу — оберіть більшу аудиторію', 'Дата збігається з ремонтом']));
                  else if (future && fate > 0.9) holdBooking(db, adm, id);
                  else approveBooking(db, adm, id, { acknowledge_warnings: true });
                } catch {
                  // погодити не вдалося (ремонт, несправна техніка): майбутня чекає рішення, минулу адміністратор відхилив
                  if (!future) try { rejectBooking(db, adm, id, 'Зал недоступний у цей час — оберіть інший'); } catch { /* */ }
                }
              },
            });
          }
          // скасування: частина пізніх
          const flaky = FLAKY.includes(author);
          if (fate >= 0.08 && fate < (flaky ? 0.4 : 0.18)) {
            const late = r.chance(flaky ? 0.75 : 0.3);
            const cancelAt = late
              ? atKyiv(new WorkCalendar(db).shiftWorkingDays(day, -r.int(0, 1)), r.pick(['08:30', '10:00', '16:00']))
              : atKyiv(new WorkCalendar(db).shiftWorkingDays(day, -r.int(3, 8)), r.pick(['10:30', '12:00', '15:15']));
            if (cancelAt > createdAt && cancelAt < realNow && cancelAt < start)
              plans.push({
                at: cancelAt,
                run: () => {
                  const who = r.chance(0.8) ? actor : approverAt(nowIso());
                  try { cancelBooking(db, who, id, r.pick(['cr-moved', 'cr-format', 'cr-group', 'cr-venue', 'cr-mistake']), late ? 'Термінові зміни в графіку' : null); } catch { return; }
                  // перехоплення [П-39]: звільнений слот за кілька годин бере інший бізнес
                  if (r.chance(0.5)) {
                    const other = r.pick(COMPANY_WEIGHTS.map(([c]) => c).filter((c) => c !== company));
                    const takeAt = addMinutes(cancelAt, r.int(40, 60 * 20));
                    if (takeAt < start && takeAt < realNow)
                      plans.push({
                        at: takeAt,
                        run: () => {
                          const who2 = as(r.pick(CUSTOMERS[other]), other === 'co-academy' ? 'academy_staff' : 'customer');
                          try {
                            const id2 = createBooking(db, who2, { ...input, title: `${r.pick(FORMATS).title(r.pick(TOPICS))}`, event_kind: 'internal', company_id: other, items: [], equipment: [], slots: slots.slice(0, 1) });
                            const st2 = submitBooking(db, who2, id2, { acknowledge_warnings: true });
                            stats.bookings++;
                            if (st2 === 'pending') plans.push({ at: new WorkCalendar(db).addWorkingHours(nowIso(), 2), run: () => {
                              const adm = approverAt(nowIso());
                              try { approveBooking(db, adm, id2, { acknowledge_warnings: true }); }
                              catch { try { rejectBooking(db, adm, id2, 'Зал недоступний у цей час — оберіть інший'); } catch { /* */ } }
                            } });
                          } catch { /* слот уже зайняли */ }
                        },
                      });
                  }
                },
              });
          }
          // адміністратор переносить захід в іншу залу (для статистики перенесень)
          if (fate >= 0.33 && fate < 0.36 && slots.length === 1) {
            const moveAt = addMinutes(decideAt, 60 * 5);
            if (moveAt < realNow && moveAt < start)
              plans.push({
                at: moveAt,
                run: () => {
                  const rr = new Rules(db);
                  const alt = bookable.find((x) => x.id !== room && x.capacity >= people && free(x.id, start, end) && rr.isFree(x.id, start, end, people, id));
                  if (!alt) return;
                  taken.push({ room: alt.id, from: start, to: end });
                  try { updateBooking(db, approverAt(nowIso()), id, { slots: [{ room_id: alt.id, start_at: start, end_at: end }], acknowledge_warnings: true } as any); } catch { /* */ }
                },
              });
          }
          // запит на зміну кількості учасників
          if (fate >= 0.2 && fate < 0.25 && role !== 'admin') {
            const crAt = addMinutes(decideAt, 60 * 26);
            if (crAt < realNow && crAt < start)
              plans.push({
                at: crAt,
                run: () => {
                  try {
                    const crId = requestChange(db, actor, id, { participants: people + r.int(2, 8) } as BookingInput, 'Додались учасники');
                    if (r.chance(0.7)) {
                      const decAt = new WorkCalendar(db).addWorkingHours(nowIso(), 3);
                      if (decAt < realNow) plans.push({ at: decAt, run: () => { try { decideChange(db, approverAt(nowIso()), crId, true); } catch { /* */ } } });
                    }
                  } catch { /* недоступно в цьому стані */ }
                },
              });
          }
        },
      });
    }
  }

  // Події вечора: Тераса разом з Дзен-садом
  for (const day of cal.workingDaysIn(from, to).filter((_, i) => i % 9 === 4)) {
    const s = atKyiv(day, '17:00');
    const e = atKyiv(day, '20:00');
    if (!free(ROOM_IDS.zen, s, e)) continue;
    taken.push({ room: ROOM_IDS.zen, from: s, to: e }, { room: ROOM_IDS.terrace, from: s, to: e });
    const createdAt = atKyiv(cal.shiftWorkingDays(day, -10), '11:00');
    if (createdAt >= realNow) continue;
    plans.push({
      at: createdAt,
      run: () => {
        try {
          const id = createBooking(db, as('u-admin', 'admin'), {
            title: 'Вечірній нетворкінг випускників', event_kind: 'internal', event_format: 'Нетворкінг', company_id: 'co-academy', participants: 70,
            layout_type: 'cocktail', items: [{ service_item_id: 'si-buffet', quantity: 70 }],
            slots: [{ room_id: ROOM_IDS.zen, start_at: s, end_at: e }, { room_id: ROOM_IDS.terrace, start_at: s, end_at: e }],
          });
          submitBooking(db, as('u-admin', 'admin'), id, { acknowledge_warnings: true });
          stats.bookings++;
        } catch { stats.skipped++; }
      },
    });
  }

  // Хронологічне виконання з щоденними «тіками» (відправка запитів, ескалації, проведені заходи) і реакцією служб
  const days = cal.workingDaysIn(kyiv(atKyiv(from, '12:00')).minus({ days: 30 }).toISODate()!, today);
  for (const d of days) {
    plans.push({ at: atKyiv(d, '09:00'), run: () => tick(db) });
    plans.push({ at: atKyiv(d, '12:30'), run: () => providersReact(db, r, as, nowIso()) });
    plans.push({ at: atKyiv(d, '18:30'), run: () => { tick(db); providersFinish(db, r, as); } });
  }
  let guard = 0;
  while (plans.length && guard++ < 100000) {
    plans.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const p = plans.shift()!;
    if (p.at > realNow) continue;
    clock.set(p.at);
    p.run();
  }
  clock.set(realNow);
  tick(db);
  placementScenario(db, r, as, cal.shiftWorkingDays(today, 3));
  supplierOrders(db, as);
  clock.set(opts.now ? realNow : null);

  // стара стрічка вже прочитана
  db.run('UPDATE notifications SET read_at = created_at WHERE created_at < $t', { t: addMinutes(realNow, -60 * 24 * 3) });
  // обладнання: два несправні пристрої для попереджень
  const until = atKyiv(new WorkCalendar(db).shiftWorkingDays(today, 5), '18:00');
  db.run(`UPDATE equipment_items SET status = 'repair', status_note = 'Не вмикається лампа', status_until = $u, status_changed_at = $n, status_changed_by = 'u-tech'
          WHERE id = (SELECT id FROM equipment_items WHERE room_id = 'room-unity' AND type_id = 'eq-projector' LIMIT 1)`, { u: until, n: realNow });
  db.run(`UPDATE equipment_items SET status = 'reported', status_note = 'Шипить при увімкненні', status_changed_at = $n
          WHERE id = (SELECT id FROM equipment_items WHERE room_id = 'room-excellence' AND type_id = 'eq-mic' LIMIT 1)`, { n: realNow });
  db.insert('issue_reports', { id: newId(), room_id: 'room-excellence', source: 'display', comment: 'Мікрофон шипить', status: 'new', created_at: realNow });
  return { ...stats, from, to };
}

type AsFn = (userId: string, role: Role) => Actor;
const PROVIDER_FOR: Record<string, string> = {
  tech: 'u-tech', furniture: 'u-furniture', catering: 'u-catering', stationery: 'u-stationery', cleaning: 'u-cleaning', security: 'u-security', after_hours: 'u-security',
};

/** Служби приймають надіслані запити; частина — із запізненням (ескалація). */
function providersReact(db: Db, r: ReturnType<typeof rng>, as: AsFn, now: string) {
  for (const q of db.all<{ id: string; code: string; sent_at: string }>(
    `SELECT s.id, t.code, s.sent_at FROM service_requests s JOIN service_types t ON t.id = s.service_type_id WHERE s.status = 'sent' AND s.sent_at < $now`, { now })) {
    if (r.chance(0.12)) continue; // не встигли — завтра ескалація
    try { providerAction(db, as(PROVIDER_FOR[q.code], 'provider'), q.id, 'accept'); } catch { /* */ }
  }
}

/** Після заходу служби відмічають виконання; зрідка — проблема. */
function providersFinish(db: Db, r: ReturnType<typeof rng>, as: AsFn) {
  const now = nowIso();
  for (const q of db.all<{ id: string; code: string }>(
    `SELECT s.id, t.code FROM service_requests s JOIN service_types t ON t.id = s.service_type_id JOIN bookings b ON b.id = s.booking_id
     WHERE s.status IN ('accepted','sent') AND (SELECT MAX(end_at) FROM booking_slots WHERE booking_id = b.id) <= $now`, { now })) {
    const p = as(PROVIDER_FOR[q.code], 'provider');
    try {
      if (r.chance(0.04)) providerAction(db, p, q.id, 'problem', r.pick(['Не вистачило стільців — довозили з іншого залу', 'Кава-паузу привезли на 15 хвилин пізніше']));
      else providerAction(db, p, q.id, 'done');
    } catch { /* */ }
  }
}

/**
 * Для показу «Розміщення дня»: на один із найближчих днів — заявки без залу і з конфліктом, як їх подають HR.
 * Адміністратор відкриває розміщення цього дня і бачить, кого куди пересунути.
 */
function placementScenario(db: Db, r: unknown, as: (id: string, role: Role) => Actor, day: string) {
  const mk = (author: string, company: string, title: string, people: number, from: string, to: string, room: string | null, keep = false) => {
    try {
      const a = as(author, 'customer');
      const id = createBooking(db, a, { title, event_kind: 'internal', event_format: 'Тренінг', company_id: company, participants: people, room_keep: keep,
        slots: [{ room_id: room, start_at: atKyiv(day, from), end_at: atKyiv(day, to) }] });
      submitBooking(db, a, id, { acknowledge_warnings: true });
    } catch { /* день виявився надто щільним — сценарій без цієї заявки */ }
  };
  // хто вже стоїть того дня — у його зал подамо заявку на той самий час (конфлікт)
  const busy = db.get<{ room_id: string; start_at: string; end_at: string }>(
    `SELECT s.room_id, s.start_at, s.end_at FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
     WHERE b.status = 'confirmed' AND s.room_id IN ('room-excellence','room-openness','room-cinema','room-professionalism') AND s.start_at >= $f AND s.start_at < $t ORDER BY s.start_at LIMIT 1`,
    { f: atKyiv(day, '00:00'), t: atKyiv(day, '23:59') });
  const hm = (iso: string) => kyiv(iso).toFormat('HH:mm');
  if (busy) mk('u-hr-grids', 'co-grids', 'Тренінг «Безпека на підстанціях»', 18, hm(busy.start_at), hm(busy.end_at), busy.room_id);
  mk('u-hr-energo', 'co-energo', 'Тренінг «Командна робота»', 24, '10:00', '13:00', null);
  mk('u-hr-holding', 'co-holding', 'Воркшоп «Цифрові навички»', 14, '14:00', '17:00', null);
  mk('u-hr-modus', 'co-modus', 'Тренінг «Agile для команд»', 40, '09:30', '16:00', null);
  void r;
}

/** Частину кейтерингу на найближчі дні замовлено листом напряму постачальнику, решту виконує Д.Сервіс. */
function supplierOrders(db: Db, as: (id: string, role: Role) => Actor) {
  const adm = as('u-admin', 'admin');
  const rows = db.all<{ id: string; status: string }>(
    `SELECT r.id, r.status FROM service_requests r JOIN service_types t ON t.id = r.service_type_id
     WHERE t.code = 'catering' AND r.status IN ('sent','accepted') AND r.channel IS NULL
       AND (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = r.booking_id) > $now ORDER BY r.id`, { now: nowIso() });
  const sups = ['sup-kava', 'sup-smak', 'sup-kava', 'sup-bufet'];
  rows.forEach((x, i) => {
    try {
      if (i % 3 === 0) orderRequest(db, adm, x.id, { channel: 'supplier', supplier_id: sups[i % sups.length] });
      else db.update('service_requests', x.id, { channel: 'service' });
    } catch { /* постачальник не підходить — лишається Д.Сервіс */ }
  });
}