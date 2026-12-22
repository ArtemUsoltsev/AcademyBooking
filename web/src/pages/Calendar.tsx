/**
 * Календар: зали × час (docs/20-screens.md, 4.2). Колір — статус, форма читається і без кольору (DESIGN.md, розділ 3).
 * Буфер, зайнятість через зв'язок залів і «лише зайнято» для HR приходять з бекенду; тут лише малюємо.
 */
import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call, type S } from '../api/client';
import { can, useMe, useReference } from '../api/queries';
import { ZONE, kyiv, nowKyiv, plural } from '../lib/format';
import { STATUS } from '../lib/labels';
import { Btn, ErrorNotice, Icon, PageHead, Seg, Skeleton, cx } from '../ui/ui';

const START = 8, END = 20, HOURS = END - START;
type Cal = S['Calendar'];
type Ev = Cal['events'][number];
// що писати на події і які події лишити яскравими (решта приглушується, а не ховається: зайнятість видно завжди)
type Label = 'title' | 'company' | 'organizer' | 'contact';
export type CalView = { label: Label; match: (e: Ev) => boolean; filtered: boolean };
const GROUPS = { business: 'Бізнеси ДТЕК', key: 'Ключові клієнти', other: 'Інші клієнти' } as const;

const participants = (n: number) => `${n} ${plural(n, 'учасник', 'учасники', 'учасників')}`;
function evText(e: Ev, label: Label) {
  if (e.visibility === 'busy') return { main: 'Зайнято', sub: '' };
  const parts = { title: e.title ?? '', company: e.company_short_name ?? '', organizer: e.organizer?.name ?? '', contact: e.contact?.name ?? '' };
  const main = parts[label] || parts.title;
  const rest = (['title', 'company', 'organizer'] as Label[]).filter((k) => k !== label).map((k) => parts[k]).filter(Boolean);
  return { main, sub: [...rest, e.participants ? participants(e.participants) : ''].filter(Boolean).join(' · ') };
}
function evTip(e: Ev) {
  if (e.visibility === 'busy') return 'Зайнято';
  return [e.title, e.company_short_name, e.client_group && GROUPS[e.client_group as keyof typeof GROUPS],
    e.organizer && `автор: ${e.organizer.name}`, e.contact && e.contact.name !== e.organizer?.name && `контакт: ${e.contact.name}`].filter(Boolean).join(' · ');
}
const statusText = (e: Ev) => (e.needs_review ? 'Резерв сплив' : STATUS[e.status as keyof typeof STATUS] ?? '');

/** Вузький екран (телефон): фільтри ховаються за кнопкою, щоб сітку було видно з першого екрана. */
function useNarrow(q = '(max-width: 600px)') {
  return useSyncExternalStore(
    (f) => { const m = matchMedia(q); m.addEventListener('change', f); return () => m.removeEventListener('change', f); },
    () => matchMedia(q).matches,
  );
}

export function CalendarPage() {
  const [sp, setSp] = useSearchParams();
  const me = useMe();
  const view = sp.get('view') === 'week' ? 'week' : 'day';
  const raw = sp.get('date');
  const parsed = raw ? DateTime.fromISO(raw, { zone: ZONE }) : null;
  const date = parsed?.isValid ? raw! : nowKyiv().toISODate()!;
  const d = DateTime.fromISO(date, { zone: ZONE });
  const from = view === 'day' ? d.startOf('day') : d.startOf('week');
  const to = view === 'day' ? from.plus({ days: 1 }) : from.plus({ days: 5 });
  const cal = useQuery({
    queryKey: ['calendar', from.toISO(), to.toISO()],
    queryFn: () => call(api.GET('/calendar', { params: { query: { from: from.toUTC().toISO()!, to: to.toUTC().toISO()! } } })),
  });
  // дата й вигляд пишуться в історію: «Назад» повертає попередній день; фільтри — без нового запису
  const update = (f: (n: URLSearchParams) => void, replace = false) => { const n = new URLSearchParams(sp); f(n); setSp(n, { replace }); };
  const set = (k: string, v: string) => update((n) => n.set(k, v));
  useEffect(() => { if (raw && !parsed?.isValid) update((n) => n.set('date', date), true); }, [raw]); // eslint-disable-line react-hooks/exhaustive-deps
  const shift = (n: number) => set('date', (view === 'day' ? nextWorkday(d, n) : d.plus({ weeks: n })).toISODate()!);
  const canCreate = can(me.data, 'booking.create.any') || can(me.data, 'booking.create.own_company');
  const title = view === 'day' ? d.setLocale('uk').toFormat('cccc, d MMMM') : `${from.toFormat('dd.MM')}–${to.minus({ days: 1 }).toFormat('dd.MM')}`;
  const all = can(me.data, 'booking.view.all');
  const ref = useReference();
  const narrow = useNarrow();
  const [showFilters, setShowFilters] = useState(false);
  const label = (sp.get('label') as Label) || 'title';
  const group = sp.get('group') ?? '';
  const company = sp.get('company') ?? '';
  const person = sp.get('person') ?? '';
  const setFilter = (k: string, v: string) => update((n) => (v ? n.set(k, v) : n.delete(k)), true);
  // «Хто замовив»: одна група або один бізнес чи клієнт
  const who = group ? `g:${group}` : company ? `c:${company}` : '';
  const setWho = (v: string) => update((n) => {
    n.delete('group'); n.delete('company');
    if (v.startsWith('g:')) n.set('group', v.slice(2));
    if (v.startsWith('c:')) n.set('company', v.slice(2));
  }, true);
  // люди з подій цього періоду: хто завів і контактні особи; однакові імена розрізняємо бізнесом
  const people = useMemo(() => {
    const m = new Map<string, { name: string; org: string }>();
    for (const e of cal.data?.events ?? []) {
      const org = e.company_short_name ?? '';
      if (e.organizer && !m.has(`u:${e.organizer.id}`)) m.set(`u:${e.organizer.id}`, { name: e.organizer.name!, org });
      const ck = e.contact ? (e.contact.id ? `u:${e.contact.id}` : `n:${e.contact.name}`) : '';
      if (e.contact && !m.has(ck)) m.set(ck, { name: e.contact.name!, org });
    }
    const count = new Map<string, number>();
    for (const p of m.values()) count.set(p.name, (count.get(p.name) ?? 0) + 1);
    const seen = new Map<string, number>();
    return [...m].map(([k, p]) => {
      if ((count.get(p.name) ?? 0) < 2) return [k, p.name] as const;
      const base = p.org ? `${p.name} (${p.org})` : p.name;
      const i = (seen.get(base) ?? 0) + 1; seen.set(base, i);
      return [k, i > 1 ? `${base}, ${i}` : base] as const;
    }).sort((a, b) => a[1].localeCompare(b[1], 'uk'));
  }, [cal.data]);
  const filtered = !!(group || company || person);
  const viewOpts: CalView = {
    label, filtered,
    match: (e) => {
      if (!filtered) return true;
      if (e.visibility === 'busy') return false;
      if (group && e.client_group !== group) return false;
      if (company && e.company_id !== company) return false;
      if (person) {
        const key = (x?: { id?: string | null; name?: string } | null) => (x ? (x.id ? `u:${x.id}` : `n:${x.name}`) : '');
        if (key(e.organizer) !== person && key(e.contact) !== person) return false;
      }
      return true;
    },
  };
  const shown = filtered ? (cal.data?.events ?? []).filter(viewOpts.match).length : null;
  const nFilters = [who, person, label !== 'title' ? label : ''].filter(Boolean).length;

  return (
    <div className="page page--wide">
      <PageHead title="Календар" sub={canCreate ? 'Натисніть на вільне місце, щоб почати заявку на цей зал і час.' : undefined}
        actions={<>
          {can(me.data, 'booking.approve') && <Link className="ab-btn ab-btn--ghost" to={`/placement?date=${date}`}><Icon name="layout" size="sm" />Розмістити день</Link>}
          {canCreate && <Link className="ab-btn" to="/new"><Icon name="plus" size="sm" />Нова заявка</Link>}
        </>} />
      <div className="toolbar">
        <div className="row gap-1">
          <button className="ab-iconbtn" aria-label={view === 'day' ? 'Попередній робочий день' : 'Попередній тиждень'} onClick={() => shift(-1)}><Icon name="chevron-left" /></button>
          <Btn size="sm" onClick={() => set('date', nowKyiv().toISODate()!)}>Сьогодні</Btn>
          <button className="ab-iconbtn" aria-label={view === 'day' ? 'Наступний робочий день' : 'Наступний тиждень'} onClick={() => shift(1)}><Icon name="chevron-right" /></button>
        </div>
        <h2 className="toolbar__title">{title}</h2>
        <label className="ab-input toolbar__date">
          <span className="sr-only">Дата</span>
          <input type="date" value={date} onChange={(e) => e.target.value && set('date', e.target.value)} />
        </label>
        <div className="toolbar__spacer" />
        <Seg label="Вигляд" value={view} onChange={(v) => set('view', v)} options={[{ value: 'day', label: 'День' }, { value: 'week', label: 'Тиждень' }]} />
        {all && narrow && (
          <Btn size="sm" kind="ghost" icon="filter" aria-expanded={showFilters} aria-controls="cal-filters" onClick={() => setShowFilters((x) => !x)}>
            Фільтри{nFilters ? ` (${nFilters})` : ''}
          </Btn>
        )}
      </div>
      {all && (!narrow || showFilters) && (
        <div className="toolbar cal-filters" id="cal-filters">
          <div className="cal-filters__label">
            <span className="small muted">Показувати на подіях:</span>
            <Seg label="Показувати на подіях" value={label} onChange={(v) => setFilter('label', v === 'title' ? '' : v)}
              options={[{ value: 'title', label: 'Назва' }, { value: 'company', label: 'Бізнес' }, { value: 'organizer', label: 'Автор' }, { value: 'contact', label: 'Контакт' }]} />
          </div>
          <label className="ab-input cal-filter"><span className="sr-only">Хто замовив</span>
            <select value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Усі замовники</option>
              <optgroup label="Групи">{Object.entries(GROUPS).map(([k, v]) => <option key={k} value={`g:${k}`}>{v}: усі</option>)}</optgroup>
              <optgroup label="Бізнеси ДТЕК">{ref.data?.companies.filter((c) => c.kind !== 'external').map((c) => <option key={c.id} value={`c:${c.id}`}>{c.short_name}</option>)}</optgroup>
              <optgroup label="Ключові клієнти">{ref.data?.companies.filter((c) => c.kind === 'external' && c.segment === 'key').map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}</optgroup>
              <optgroup label="Інші клієнти">{ref.data?.companies.filter((c) => c.kind === 'external' && c.segment !== 'key').map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}</optgroup>
            </select><Icon name="chevron-down" size="sm" />
          </label>
          <label className="ab-input cal-filter"><span className="sr-only">Людина</span>
            <select value={person} onChange={(e) => setFilter('person', e.target.value)}>
              <option value="">Усі люди</option>
              {people.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select><Icon name="chevron-down" size="sm" />
          </label>
          <span className="small cal-found" role="status">{filtered ? `Знайдено: ${shown}. Решту заходів показано блідо` : ''}</span>
          {filtered && <Btn size="sm" kind="ghost" onClick={() => update((n) => ['group', 'company', 'person'].forEach((k) => n.delete(k)), true)}>Скинути фільтри</Btn>}
        </div>
      )}
      <ErrorNotice error={cal.error} title="Календар не завантажився" />
      {cal.isPending ? <div className="ab-cal"><div className="pad"><Skeleton rows={10} /></div></div>
        : cal.data && (view === 'day'
          ? <DayGrid cal={cal.data} day={from} canCreate={canCreate} v={viewOpts} />
          : <WeekGrid cal={cal.data} from={from} v={viewOpts} sp={sp} />)}
      <Legend />
    </div>
  );
}

export function nextWorkday(d: DateTime, dir: number) {
  let x = d.plus({ days: dir });
  while (x.weekday > 5) x = x.plus({ days: dir });
  return x;
}

/** Зали в порядку API, секції — одразу під своїм залом. */
function orderRooms(rooms: Cal['rooms']) {
  const top = rooms.filter((r) => !r.parent_room_id);
  return top.flatMap((r) => [r, ...rooms.filter((s) => s.parent_room_id === r.id)]);
}
const hoursOf = (iso: string, day: DateTime) => { const t = kyiv(iso); return Math.min(END, Math.max(START, t.diff(day, 'hours').hours)); };

/**
 * Сітка дня. `conflicts` — заходи, які сервер позначив як ті, що не вміщаються (розміщення дня, «Як буде»);
 * накладення в залі на одну групу видно й без цього. `tightMin` — поріг щільної зміни з налаштувань.
 */
export function DayGrid({ cal, day, canCreate, v, conflicts, tightMin = TIGHT_MIN }: { cal: Cal; day: DateTime; canCreate: boolean; v: CalView; conflicts?: Set<string>; tightMin?: number }) {
  const nav = useNavigate();
  const now = nowKyiv();
  const nowH = now.hasSame(day, 'day') ? now.diff(day, 'hours').hours : null;
  const rooms = useMemo(() => orderRooms(cal.rooms), [cal.rooms]);
  const pick = (room: Cal['rooms'][number], e: MouseEvent<HTMLDivElement>) => {
    if (!canCreate || (e.target as HTMLElement).closest('.ab-ev')) return;
    const r = e.currentTarget.getBoundingClientRect();
    const h = START + Math.floor(((e.clientX - r.left) / r.width) * HOURS * 2) / 2;
    const start = day.plus({ hours: Math.min(h, END - 1) });
    if (start < nowKyiv()) return;
    nav(`/new?room=${room.id}&date=${start.toISODate()}&start=${start.toFormat('HH:mm')}`);
  };
  const future = day.endOf('day') >= nowKyiv();
  const noRoom = cal.events.filter((e) => !e.room_id);
  return (
    <div className="ab-cal" style={{ ['--hours' as string]: HOURS, ['--start' as string]: START }}>
      <div className="ab-cal__grid">
        <div className="ab-cal__corner">Зал</div>
        <div className="ab-cal__hours" aria-hidden>{Array.from({ length: HOURS }, (_, i) => <span key={i}>{String(START + i).padStart(2, '0')}:00</span>)}</div>
        {noRoom.length > 0 && (
          <section className="cal-row" aria-label="Зал підбере адміністратор">
            <div className="ab-cal__room ab-cal__room--none"><b>Без залу</b><span>зал підбере адміністратор</span></div>
            <div className="ab-cal__lane" style={{ minHeight: 30 * Math.max(1, noRoom.length) + 10 }}>
              {noRoom.map((e, i, all) => <EventBlock key={e.slot_id} e={e} day={day} lane={i} lanes={all.length} v={v} conflict={!!conflicts?.has(e.slot_id)} />)}
            </div>
          </section>
        )}
        {rooms.map((room) => {
          const evs = cal.events.filter((e) => e.room_id === room.id);
          const tight = tightPairs(evs, tightMin);
          const lanes = laneIndex(evs);
          const nLanes = Math.max(1, ...Object.values(lanes).map((x) => x + 1));
          const clash = (room.max_parallel ?? 1) <= 1 ? overlapping(evs) : new Set<string>();
          const via = cal.blocked_via.filter((v) => v.room_id === room.id);
          return (
            <section className="cal-row" key={room.id} aria-label={room.name}>
              <div className={cx('ab-cal__room', room.parent_room_id && 'ab-cal__room--part')}>
                <b>
                  <Link to={`/rooms/${room.id}`}>{room.name}</Link>
                  {room.has_auto_confirm_rule && <span title="Бронювання без погодження" className="cal-auto"><Icon name="check-circle" size="sm" label="Без погодження" /></span>}
                  {canCreate && future && (
                    <Link className="cal-new" to={`/new?room=${room.id}&date=${day.toISODate()}`}><Icon name="plus" size="sm" /><span className="sr-only">Нова заявка: {room.name}, {day.toFormat('dd.MM')}</span></Link>
                  )}
                </b>
                <span>до {room.capacity} осіб{room.max_parallel && room.max_parallel > 1 ? ` · до ${room.max_parallel} заходів разом` : ''}{room.requires_room_id ? ' · лише разом із залом «Дзен-сад»' : ''}</span>
              </div>
              <div className={cx('ab-cal__lane', canCreate && 'is-pickable', room.maintenance && 'is-maint')} onClick={(e) => pick(room, e)}
                style={{ minHeight: nLanes > 1 ? 30 * nLanes + 10 : undefined }}>
                {room.maintenance && <span className="cal-maint">Обслуговування</span>}
                {via.map((x, i) => (
                  <div key={`v${i}`} className="ab-ev ab-ev--via" style={pos(x.blocked_from!, x.blocked_to!, day)} title={`Зайнято: заброньовано суміжний зал ${x.through_room_name}`}>
                    <span><span className="sr-only">{hmOf(x.blocked_from!)}–{hmOf(x.blocked_to!)}, зайнято: заброньовано суміжний зал </span><span aria-hidden>суміжний: </span>{x.through_room_name}</span>
                  </div>
                ))}
                {evs.map((e) => <EventBlock key={e.slot_id} e={e} day={day} lane={lanes[e.slot_id]} lanes={nLanes} v={v} conflict={clash.has(e.slot_id) || !!conflicts?.has(e.slot_id)} />)}
                {tight.map((t) => (
                  <div key={`t${t.from}`} className="cal-tight" style={pos(t.from, t.to, day)}
                    title={`Щільна зміна: між заходами ${t.gap} хв. Прибрати й переставити зал, попередити організаторів вийти вчасно`}>
                    <span><span className="sr-only">Щільна зміна з {hmOf(t.from)} до {hmOf(t.to)}: між заходами </span>{t.gap} хв</span>
                  </div>
                ))}
                {nowH != null && nowH > START && nowH < END && <div className="ab-cal__now" style={{ left: `${((nowH - START) / HOURS) * 100}%` }} aria-hidden />}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
const hmOf = (iso: string) => kyiv(iso).toFormat('HH:mm');

/** Щільна зміна [П-43]: між сусідніми заходами в залі менше 2 год — прибирання, переставлення, вчасний вихід групи */
const TIGHT_MIN = 120;
function tightPairs(evs: Ev[], min: number) {
  const s = [...evs].sort((a, b) => a.start_at.localeCompare(b.start_at));
  const out: { from: string; to: string; gap: number }[] = [];
  for (let i = 1; i < s.length; i++) {
    const gap = Math.round((new Date(s[i].start_at).getTime() - new Date(s[i - 1].end_at).getTime()) / 60000);
    if (gap >= 0 && gap < min) out.push({ from: s[i - 1].end_at, to: s[i].start_at, gap });
  }
  return out;
}

/** Заходи, що накладаються в залі на одну групу: це конфлікт, його показуємо червоним з підписом. */
function overlapping(evs: Ev[]) {
  const out = new Set<string>();
  for (const a of evs) for (const b of evs)
    if (a !== b && a.start_at < b.end_at && b.start_at < a.end_at) { out.add(a.slot_id); out.add(b.slot_id); }
  return out;
}

function pos(from: string, to: string, day: DateTime, lane = 0, lanes = 1): CSSProperties {
  const style: Record<string, string | number> = { '--from': hoursOf(from, day), '--to': hoursOf(to, day) };
  if (lanes > 1) {
    style.top = `calc(5px + ${lane} * (100% - 10px) / ${lanes})`;
    style.bottom = 'auto';
    style.height = `calc((100% - 10px) / ${lanes} - 2px)`;
  }
  return style as CSSProperties;
}

/** Розкладає паралельні заходи (Дзен-сад) по доріжках, щоб вони не накладались. */
function laneIndex(evs: Ev[]) {
  const sorted = [...evs].sort((a, b) => a.start_at.localeCompare(b.start_at));
  const ends: string[] = [];
  const out: Record<string, number> = {};
  for (const e of sorted) {
    let i = ends.findIndex((end) => end <= e.start_at);
    if (i === -1) { i = ends.length; ends.push(e.end_at); } else ends[i] = e.end_at;
    out[e.slot_id] = i;
  }
  return out;
}

function evClass(e: Ev) {
  if (e.visibility === 'busy') return 'ab-ev--busy';
  if (e.status === 'tentative') return 'ab-ev--tentative';
  if (e.status === 'pending') return 'ab-ev--pending';
  return 'ab-ev--confirmed';
}

function EventBlock({ e, day, lane, lanes, v, conflict }: { e: Ev; day: DateTime; lane: number; lanes: number; v: CalView; conflict?: boolean }) {
  const { main: label, sub } = evText(e, v.label);
  const when = `${kyiv(e.start_at).toFormat('HH:mm')}–${kyiv(e.end_at).toFormat('HH:mm')}`;
  const state = [statusText(e), conflict && 'конфлікт', e.is_mine && 'ваша заявка'].filter(Boolean).join(', ');
  const tip = `${evTip(e)} · ${when} · ${state}`;
  const cls = cx('ab-ev', evClass(e), conflict && 'ab-ev--conflict', e.is_mine && 'ab-ev--mine', e.needs_review && 'is-review', v.filtered && !v.match(e) && 'is-dim');
  const flag = conflict ? 'Конфлікт' : e.needs_review ? 'Резерв сплив' : '';
  const body = (
    <>
      <span className="sr-only">{when}, {state}: </span>
      <b>
        {e.is_mine && <Icon name="user" size="sm" />}
        {flag && <em className="ab-ev__flag">{flag}</em>}
        {label}
      </b>
      {sub && lanes === 1 && <span>{sub}</span>}
    </>
  );
  return (
    <>
      {e.blocked_from < e.start_at && <div className="ab-ev ab-ev--buffer" style={pos(e.blocked_from, e.start_at, day, lane, lanes)} aria-hidden />}
      {e.end_at < e.blocked_to && <div className="ab-ev ab-ev--buffer" style={pos(e.end_at, e.blocked_to, day, lane, lanes)} aria-hidden />}
      {e.visibility === 'full' && e.booking_id
        ? <Link to={`/bookings/${e.booking_id}`} className={cls} style={pos(e.start_at, e.end_at, day, lane, lanes)} title={tip}>{body}</Link>
        : <div className={cls} style={pos(e.start_at, e.end_at, day, lane, lanes)} title={tip}>{body}</div>}
    </>
  );
}

function WeekGrid({ cal, from, v, sp }: { cal: Cal; from: DateTime; v: CalView; sp: URLSearchParams }) {
  const days = Array.from({ length: 5 }, (_, i) => from.plus({ days: i }));
  const rooms = orderRooms(cal.rooms);
  const today = nowKyiv().toISODate();
  const dayHref = (iso: string) => { const n = new URLSearchParams(sp); n.set('view', 'day'); n.set('date', iso); return `?${n}`; };
  return (
    <div className="ab-cal">
      <table className="week">
        <caption className="sr-only">Заходи тижня по залах</caption>
        <thead>
          <tr>
            <th scope="col">Зал</th>
            {days.map((d) => (
              <th key={d.toISODate()} scope="col" data-today={d.toISODate() === today || undefined}>
                <Link className="week__day" to={dayHref(d.toISODate()!)}>{d.setLocale('uk').toFormat('ccc dd.MM')}<span className="sr-only">: відкрити день</span></Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rooms.map((r) => (
            <tr key={r.id}>
              <th scope="row" className={cx(r.parent_room_id && 'is-part')}><Link to={`/rooms/${r.id}`}>{r.name}</Link></th>
              {days.map((d) => {
                const evs = cal.events.filter((e) => e.room_id === r.id && kyiv(e.start_at).hasSame(d, 'day')).sort((a, b) => a.start_at.localeCompare(b.start_at));
                const clash = (r.max_parallel ?? 1) <= 1 ? overlapping(evs) : new Set<string>();
                const via = cal.blocked_via.filter((x) => x.room_id === r.id && x.blocked_from && kyiv(x.blocked_from).hasSame(d, 'day'));
                return (
                  <td key={d.toISODate()} data-today={d.toISODate() === today || undefined}>
                    {evs.map((e) => {
                      const conflict = clash.has(e.slot_id);
                      const cls = cx('chip', `chip--${e.visibility === 'busy' ? 'busy' : e.status}`, conflict && 'chip--conflict', e.is_mine && 'chip--mine', e.needs_review && 'is-review', v.filtered && !v.match(e) && 'is-dim');
                      const flag = conflict ? 'Конфлікт' : e.needs_review ? 'Резерв сплив' : '';
                      const text = (
                        <>
                          <time className="ab-num">{kyiv(e.start_at).toFormat('HH:mm')}</time>{' '}
                          {e.is_mine && <Icon name="user" size="sm" />}
                          {flag && <em className="ab-ev__flag">{flag}</em>}
                          {evText(e, v.label).main}
                          <span className="sr-only">, {[statusText(e), e.is_mine && 'ваша заявка'].filter(Boolean).join(', ')}</span>
                        </>
                      );
                      return e.visibility === 'full' && e.booking_id
                        ? <Link key={e.slot_id} className={cls} to={`/bookings/${e.booking_id}`} title={evTip(e)}>{text}</Link>
                        : <span key={e.slot_id} className={cls} title={evTip(e)}>{text}</span>;
                    })}
                    {via.length > 0 && evs.length === 0 && <span className="chip chip--via">суміжний: {via[0].through_room_name}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Legend() {
  return (
    <div className="ab-legend cal-legend">
      <h2 className="sr-only">Позначення</h2>
      <ul role="list">
        <li><i className="lg lg--confirmed" />{STATUS.confirmed}</li>
        <li><i className="lg lg--pending" />{STATUS.pending}</li>
        <li><i className="lg lg--tentative" />{STATUS.tentative}</li>
        <li><i className="lg lg--review" />Резерв сплив: чекає рішення</li>
        <li><i className="lg lg--conflict" />Конфлікт: два заходи в одному залі</li>
        <li><i className="lg lg--busy" />Зайнято (без деталей)</li>
        <li><i className="lg lg--via" />Зайнято суміжним залом</li>
        <li><i className="lg lg--buffer" />Буфер на підготовку</li>
        <li><i className="lg lg--tight" />Щільна зміна: між заходами менше 2 год</li>
        <li><Icon name="user" size="sm" />Ваші заявки</li>
        <li><Icon name="check-circle" size="sm" />Зал без погодження</li>
      </ul>
    </div>
  );
}
