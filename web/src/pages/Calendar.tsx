/**
 * Календар: зали × час (docs/20-screens.md, 4.2). Колір — статус, форма читається і без кольору (DESIGN.md, розділ 3).
 * Буфер, зайнятість через зв'язок залів і «лише зайнято» для HR приходять з бекенду; тут лише малюємо.
 */
import { useMemo, type CSSProperties, type MouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call, type S } from '../api/client';
import { can, useMe, useReference } from '../api/queries';
import { ZONE, kyiv, nowKyiv } from '../lib/format';
import { STATUS } from '../lib/labels';
import { Btn, ErrorNotice, Icon, PageHead, Seg, Skeleton, cx } from '../ui/ui';

const START = 8, END = 20, HOURS = END - START;
type Cal = S['Calendar'];
type Ev = Cal['events'][number];
// що писати на події і які події лишити яскравими (решта приглушується, а не ховається: зайнятість видно завжди)
type Label = 'title' | 'company' | 'organizer' | 'contact';
export type CalView = { label: Label; match: (e: Ev) => boolean; filtered: boolean };
const GROUPS = { business: 'Бізнеси ДТЕК', key: 'Ключові клієнти', other: 'Інші клієнти' } as const;

function evText(e: Ev, label: Label) {
  if (e.visibility === 'busy') return { main: 'Зайнято', sub: '' };
  const parts = { title: e.title ?? '', company: e.company_short_name ?? '', organizer: e.organizer?.name ?? '', contact: e.contact?.name ?? '' };
  const main = parts[label] || parts.title;
  const rest = (['title', 'company', 'organizer'] as Label[]).filter((k) => k !== label).map((k) => parts[k]).filter(Boolean);
  return { main, sub: [...rest, e.participants ? `${e.participants} ос.` : ''].filter(Boolean).join(' · ') };
}
function evTip(e: Ev) {
  if (e.visibility === 'busy') return 'Зайнято';
  return [e.title, e.company_short_name, e.client_group && GROUPS[e.client_group as keyof typeof GROUPS],
    e.organizer && `завів: ${e.organizer.name}`, e.contact && e.contact.name !== e.organizer?.name && `контакт: ${e.contact.name}`].filter(Boolean).join(' · ');
}

export function CalendarPage() {
  const [sp, setSp] = useSearchParams();
  const me = useMe();
  const view = (sp.get('view') as 'day' | 'week') || 'day';
  const date = sp.get('date') || nowKyiv().toISODate()!;
  const d = DateTime.fromISO(date, { zone: ZONE });
  const from = view === 'day' ? d.startOf('day') : d.startOf('week');
  const to = view === 'day' ? from.plus({ days: 1 }) : from.plus({ days: 5 });
  const cal = useQuery({
    queryKey: ['calendar', from.toISO(), to.toISO()],
    queryFn: () => call(api.GET('/calendar', { params: { query: { from: from.toUTC().toISO()!, to: to.toUTC().toISO()! } } })),
  });
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); n.set(k, v); setSp(n, { replace: true }); };
  const shift = (n: number) => set('date', (view === 'day' ? nextWorkday(d, n) : d.plus({ weeks: n })).toISODate()!);
  const canCreate = can(me.data, 'booking.create.any') || can(me.data, 'booking.create.own_company');
  const title = view === 'day' ? d.setLocale('uk').toFormat('cccc, d MMMM') : `${from.toFormat('dd.MM')}–${to.minus({ days: 1 }).toFormat('dd.MM')}`;
  const all = can(me.data, 'booking.view.all');
  const ref = useReference();
  const label = (sp.get('label') as Label) || 'title';
  const group = sp.get('group') ?? '';
  const company = sp.get('company') ?? '';
  const person = sp.get('person') ?? '';
  const unset = (k: string) => { const n = new URLSearchParams(sp); n.delete(k); setSp(n, { replace: true }); };
  const setOr = (k: string, v: string) => (v ? set(k, v) : unset(k));
  // люди з подій цього періоду: хто заводив і контактні особи
  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of cal.data?.events ?? []) {
      if (e.organizer) m.set(`u:${e.organizer.id}`, e.organizer.name!);
      if (e.contact) m.set(e.contact.id ? `u:${e.contact.id}` : `n:${e.contact.name}`, e.contact.name!);
    }
    return [...m].sort((a, b) => a[1].localeCompare(b[1], 'uk'));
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

  return (
    <div className="page page--wide">
      <PageHead title="Календар" sub={canCreate ? 'Натисніть на вільне місце, щоб почати заявку на цей зал і час.' : undefined}
        actions={<>
          {can(me.data, 'booking.approve') && <Link className="ab-btn ab-btn--ghost" to={`/placement?date=${date}`}><Icon name="layout" size="sm" />Розмістити день</Link>}
          {canCreate && <Link className="ab-btn" to="/new"><Icon name="plus" size="sm" />Нова заявка</Link>}
        </>} />
      <div className="toolbar">
        <div className="row gap-1">
          <button className="ab-iconbtn" aria-label="Назад" onClick={() => shift(-1)}><Icon name="chevron-left" /></button>
          <Btn size="sm" onClick={() => set('date', nowKyiv().toISODate()!)}>Сьогодні</Btn>
          <button className="ab-iconbtn" aria-label="Вперед" onClick={() => shift(1)}><Icon name="chevron-right" /></button>
        </div>
        <h2 className="toolbar__title">{title}</h2>
        <label className="ab-input toolbar__date">
          <span className="sr-only">Дата</span>
          <input type="date" value={date} onChange={(e) => e.target.value && set('date', e.target.value)} />
        </label>
        <div className="toolbar__spacer" />
        <Seg label="Вигляд" value={view} onChange={(v) => set('view', v)} options={[{ value: 'day', label: 'День' }, { value: 'week', label: 'Тиждень' }]} />
      </div>
      {all && (
        <div className="toolbar cal-filters">
          <Seg label="Підпис на події" value={label} onChange={(v) => setOr('label', v === 'title' ? '' : v)}
            options={[{ value: 'title', label: 'Назва' }, { value: 'company', label: 'Бізнес' }, { value: 'organizer', label: 'Хто завів' }, { value: 'contact', label: 'Контакт' }]} />
          <label className="ab-input cal-filter"><span className="sr-only">Клієнти</span>
            <select value={group} onChange={(e) => setOr('group', e.target.value)}>
              <option value="">Усі клієнти</option>
              {Object.entries(GROUPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select><Icon name="chevron-down" size="sm" />
          </label>
          <label className="ab-input cal-filter"><span className="sr-only">Бізнес або клієнт</span>
            <select value={company} onChange={(e) => setOr('company', e.target.value)}>
              <option value="">Усі бізнеси й клієнти</option>
              <optgroup label="Бізнеси ДТЕК">{ref.data?.companies.filter((c) => c.kind !== 'external').map((c) => <option key={c.id} value={c.id}>{c.short_name}</option>)}</optgroup>
              <optgroup label="Ключові клієнти">{ref.data?.companies.filter((c) => c.kind === 'external' && c.segment === 'key').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
              <optgroup label="Інші клієнти">{ref.data?.companies.filter((c) => c.kind === 'external' && c.segment !== 'key').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
            </select><Icon name="chevron-down" size="sm" />
          </label>
          <label className="ab-input cal-filter"><span className="sr-only">Людина</span>
            <select value={person} onChange={(e) => setOr('person', e.target.value)}>
              <option value="">Усі люди</option>
              {people.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select><Icon name="chevron-down" size="sm" />
          </label>
          {filtered && <span className="muted small">Знайдено: {shown}. Решта заходів приглушена</span>}
          {filtered && <Btn size="sm" kind="ghost" onClick={() => { const n = new URLSearchParams(sp); ['group', 'company', 'person'].forEach((k) => n.delete(k)); setSp(n, { replace: true }); }}>Скинути</Btn>}
        </div>
      )}
      <ErrorNotice error={cal.error} title="Календар не завантажився" />
      {cal.isPending ? <div className="ab-cal"><div className="pad"><Skeleton rows={10} /></div></div>
        : cal.data && (view === 'day'
          ? <DayGrid cal={cal.data} day={from} canCreate={canCreate} v={viewOpts} />
          : <WeekGrid cal={cal.data} from={from} v={viewOpts} onDay={(iso) => { const n = new URLSearchParams(sp); n.set('view', 'day'); n.set('date', iso); setSp(n); }} />)}
      <Legend />
    </div>
  );
}

function nextWorkday(d: DateTime, dir: number) {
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

export function DayGrid({ cal, day, canCreate, v }: { cal: Cal; day: DateTime; canCreate: boolean; v: CalView }) {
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
  return (
    <div className="ab-cal" style={{ ['--hours' as string]: HOURS, ['--start' as string]: START }}>
      <div className="ab-cal__grid" role="grid" aria-label="Зайнятість залів">
        <div className="ab-cal__corner">Зал</div>
        <div className="ab-cal__hours">{Array.from({ length: HOURS }, (_, i) => <span key={i}>{String(START + i).padStart(2, '0')}:00</span>)}</div>
        {cal.events.some((e) => !e.room_id) && (
          <div className="cal-row" role="row">
            <div className="ab-cal__room ab-cal__room--none" role="rowheader"><b>Без залу</b><span>призначить адміністратор</span></div>
            <div className="ab-cal__lane" role="gridcell" style={{ minHeight: 30 * Math.max(1, cal.events.filter((e) => !e.room_id).length) + 10 }}>
              {cal.events.filter((e) => !e.room_id).map((e, i, all) => <EventBlock key={e.slot_id} e={e} day={day} lane={i} lanes={all.length} v={v} />)}
            </div>
          </div>
        )}
        {rooms.map((room) => {
          const evs = cal.events.filter((e) => e.room_id === room.id);
          const tight = tightPairs(evs);
          const lanes = laneIndex(evs);
          const nLanes = Math.max(1, ...Object.values(lanes).map((x) => x + 1));
          const via = cal.blocked_via.filter((v) => v.room_id === room.id);
          return (
            <div className="cal-row" key={room.id} role="row">
              <div className={cx('ab-cal__room', room.parent_room_id && 'ab-cal__room--part')} role="rowheader">
                <b>
                  <Link to={`/rooms/${room.id}`}>{room.name}</Link>
                  {room.has_auto_confirm_rule && <span title="Бронювання без погодження" className="cal-auto"><Icon name="check-circle" size="sm" label="Без погодження" /></span>}
                </b>
                <span>до {room.capacity}{room.max_parallel && room.max_parallel > 1 ? ` · до ${room.max_parallel} заходів разом` : ''}{room.requires_room_id ? ' · лише з Дзен-садом' : ''}</span>
              </div>
              <div className={cx('ab-cal__lane', canCreate && 'is-pickable', room.maintenance && 'is-maint')} onClick={(e) => pick(room, e)}
                style={{ minHeight: nLanes > 1 ? 30 * nLanes + 10 : undefined }} role="gridcell">
                {room.maintenance && <span className="cal-maint">Обслуговування</span>}
                {via.map((v, i) => (
                  <div key={`v${i}`} className="ab-ev ab-ev--via" style={pos(v.blocked_from!, v.blocked_to!, day)} title={`Зайнято через ${v.through_room_name}`}>
                    <span>через {v.through_room_name}</span>
                  </div>
                ))}
                {evs.map((e) => <EventBlock key={e.slot_id} e={e} day={day} lane={lanes[e.slot_id]} lanes={nLanes} v={v} />)}
                {tight.map((t) => (
                  <div key={`t${t.from}`} className="cal-tight" style={pos(t.from, t.to, day)} title={`Між заходами ${t.gap} хв: прибрати й переставити, попередити організаторів вийти вчасно`}><span>{t.gap} хв</span></div>
                ))}
                {nowH != null && nowH > START && nowH < END && <div className="ab-cal__now" style={{ left: `${((nowH - START) / HOURS) * 100}%` }} aria-hidden />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Щільна зміна [П-43]: між сусідніми заходами в залі менше 2 год — прибирання, переставлення, вчасний вихід групи */
const TIGHT_MIN = 120;
function tightPairs(evs: Ev[]) {
  const s = [...evs].sort((a, b) => a.start_at.localeCompare(b.start_at));
  const out: { from: string; to: string; gap: number }[] = [];
  for (let i = 1; i < s.length; i++) {
    const gap = Math.round((new Date(s[i].start_at).getTime() - new Date(s[i - 1].end_at).getTime()) / 60000);
    if (gap >= 0 && gap < TIGHT_MIN) out.push({ from: s[i - 1].end_at, to: s[i].start_at, gap });
  }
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

function EventBlock({ e, day, lane, lanes, v }: { e: Ev; day: DateTime; lane: number; lanes: number; v: CalView }) {
  const { main: label, sub } = evText(e, v.label);
  const tip = `${evTip(e)} · ${kyiv(e.start_at).toFormat('HH:mm')}–${kyiv(e.end_at).toFormat('HH:mm')} · ${STATUS[e.status as keyof typeof STATUS] ?? ''}`;
  const cls = cx('ab-ev', evClass(e), e.is_mine && 'ab-ev--mine', e.needs_review && 'is-review', v.filtered && !v.match(e) && 'is-dim');
  const body = <><b>{label}</b>{sub && lanes === 1 && <span>{sub}</span>}</>;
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

function WeekGrid({ cal, from, onDay, v }: { cal: Cal; from: DateTime; onDay: (iso: string) => void; v: CalView }) {
  const days = Array.from({ length: 5 }, (_, i) => from.plus({ days: i }));
  const rooms = orderRooms(cal.rooms);
  const today = nowKyiv().toISODate();
  return (
    <div className="ab-cal">
      <table className="week">
        <thead>
          <tr>
            <th scope="col">Зал</th>
            {days.map((d) => (
              <th key={d.toISODate()} scope="col" data-today={d.toISODate() === today || undefined}>
                <button className="week__day" onClick={() => onDay(d.toISODate()!)}>{d.setLocale('uk').toFormat('ccc dd.MM')}</button>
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
                const via = cal.blocked_via.filter((v) => v.room_id === r.id && v.blocked_from && kyiv(v.blocked_from).hasSame(d, 'day'));
                return (
                  <td key={d.toISODate()} data-today={d.toISODate() === today || undefined}>
                    {evs.map((e) => {
                      const cls = cx('chip', `chip--${e.visibility === 'busy' ? 'busy' : e.status}`, e.is_mine && 'chip--mine', v.filtered && !v.match(e) && 'is-dim');
                      const text = <><time className="ab-num">{kyiv(e.start_at).toFormat('HH:mm')}</time> {evText(e, v.label).main}</>;
                      return e.visibility === 'full' && e.booking_id
                        ? <Link key={e.slot_id} className={cls} to={`/bookings/${e.booking_id}`} title={evTip(e)}>{text}</Link>
                        : <span key={e.slot_id} className={cls} title={evTip(e)}>{text}</span>;
                    })}
                    {via.length > 0 && evs.length === 0 && <span className="chip chip--via">через {via[0].through_room_name}</span>}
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
    <div className="ab-legend cal-legend" aria-label="Позначення">
      <span><i className="lg lg--confirmed" />Підтверджено</span>
      <span><i className="lg lg--pending" />На погодженні</span>
      <span><i className="lg lg--tentative" />Резерв</span>
      <span><i className="lg lg--busy" />Зайнято (без деталей)</span>
      <span><i className="lg lg--via" />Зайнято через пов'язаний зал</span>
      <span><i className="lg lg--buffer" />Буфер на підготовку</span>
      <span><i className="lg lg--tight" />Щільна зміна: між заходами менше 2 год</span>
      <span><i className="lg lg--mine" />Ваше бронювання</span>
      <span><Icon name="check-circle" size="sm" />Зал без погодження</span>
    </div>
  );
}
