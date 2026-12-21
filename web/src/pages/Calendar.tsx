/**
 * Календар: зали × час (docs/20-screens.md, 4.2). Колір — статус, форма читається і без кольору (DESIGN.md, розділ 3).
 * Буфер, зайнятість через зв'язок залів і «лише зайнято» для HR приходять з бекенду; тут лише малюємо.
 */
import { useMemo, type CSSProperties, type MouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call, type S } from '../api/client';
import { can, useMe } from '../api/queries';
import { ZONE, kyiv, nowKyiv } from '../lib/format';
import { STATUS } from '../lib/labels';
import { Btn, ErrorNotice, Icon, PageHead, Seg, Skeleton, cx } from '../ui/ui';

const START = 8, END = 20, HOURS = END - START;
type Cal = S['Calendar'];
type Ev = Cal['events'][number];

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

  return (
    <div className="page page--wide">
      <PageHead title="Календар" sub={canCreate ? 'Натисніть на вільне місце, щоб почати заявку на цей зал і час.' : undefined}
        actions={canCreate && <Link className="ab-btn" to="/new"><Icon name="plus" size="sm" />Нова заявка</Link>} />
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
      <ErrorNotice error={cal.error} title="Календар не завантажився" />
      {cal.isPending ? <div className="ab-cal"><div className="pad"><Skeleton rows={10} /></div></div>
        : cal.data && (view === 'day'
          ? <DayGrid cal={cal.data} day={from} canCreate={canCreate} />
          : <WeekGrid cal={cal.data} from={from} onDay={(iso) => { const n = new URLSearchParams(sp); n.set('view', 'day'); n.set('date', iso); setSp(n); }} />)}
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

function DayGrid({ cal, day, canCreate }: { cal: Cal; day: DateTime; canCreate: boolean }) {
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
        {rooms.map((room) => {
          const evs = cal.events.filter((e) => e.room_id === room.id);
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
                {evs.map((e) => <EventBlock key={e.slot_id} e={e} day={day} lane={lanes[e.slot_id]} lanes={nLanes} />)}
                {nowH != null && nowH > START && nowH < END && <div className="ab-cal__now" style={{ left: `${((nowH - START) / HOURS) * 100}%` }} aria-hidden />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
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

function EventBlock({ e, day, lane, lanes }: { e: Ev; day: DateTime; lane: number; lanes: number }) {
  const label = e.visibility === 'busy' ? 'Зайнято' : e.title ?? '';
  const sub = e.visibility === 'busy' ? '' : [e.company_short_name, e.participants ? `${e.participants} ос.` : ''].filter(Boolean).join(' · ');
  const tip = `${label}${sub ? ` · ${sub}` : ''} · ${kyiv(e.start_at).toFormat('HH:mm')}–${kyiv(e.end_at).toFormat('HH:mm')} · ${STATUS[e.status as keyof typeof STATUS] ?? ''}`;
  const cls = cx('ab-ev', evClass(e), e.is_mine && 'ab-ev--mine', e.needs_review && 'is-review');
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

function WeekGrid({ cal, from, onDay }: { cal: Cal; from: DateTime; onDay: (iso: string) => void }) {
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
                      const cls = cx('chip', `chip--${e.visibility === 'busy' ? 'busy' : e.status}`, e.is_mine && 'chip--mine');
                      const text = <><time className="ab-num">{kyiv(e.start_at).toFormat('HH:mm')}</time> {e.visibility === 'busy' ? 'Зайнято' : e.title}</>;
                      return e.visibility === 'full' && e.booking_id
                        ? <Link key={e.slot_id} className={cls} to={`/bookings/${e.booking_id}`}>{text}</Link>
                        : <span key={e.slot_id} className={cls}>{text}</span>;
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
      <span><i className="lg lg--mine" />Ваше бронювання</span>
      <span><Icon name="check-circle" size="sm" />Зал без погодження</span>
    </div>
  );
}
