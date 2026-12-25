/**
 * Розміщення дня [П-46]: усі заходи дня і пропозиція, як розвести їх по залах — за кількістю людей і часом,
 * з поділом Big Idea на 218.1–3 і Unity на дві половини. Нічого не змінюється, доки адміністратор не застосує.
 * Адміністратор керує пропозицією: знята позначка лишає захід на місці, вибір іншого залу фіксує його,
 * і сервер перераховує решту (параметри `keep` і `pin`). Правила розміщення — лише на сервері.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call, type S } from '../api/client';
import { can, invalidateBookings, useMe } from '../api/queries';
import { useSettings } from '../features/actions';
import { useWorkdays } from '../lib/workdays';
import { ZONE, hm, nowKyiv, people, plural, weekdayDm, quote } from '../lib/format';
import { STATUS } from '../lib/labels';
import { announce, confirmAction } from '../ui/feedback';
import { Badge, Btn, Empty, ErrorNotice, Icon, LoadError, Notice, PageHead, Panel, Seg, Skeleton } from '../ui/ui';
import { DayGrid, type CalView } from './Calendar';

const ALL: CalView = { label: 'title', match: () => true, filtered: false };

type Move = S['Placement']['moves'][number];
type ApplyMove = { slot_id: string; room_id: string; date?: string; consent?: boolean };

const dayLabel = (iso: string) => weekdayDm(DateTime.fromISO(iso, { zone: ZONE }).toUTC().toISO()!);

export function Placement() {
  const [sp, setSp] = useSearchParams();
  const me = useMe();
  const allowed = can(me.data, 'booking.approve');
  const raw = sp.get('date');
  const parsed = raw ? DateTime.fromISO(raw, { zone: ZONE }) : null;
  const date = parsed?.isValid ? raw! : nowKyiv().toISODate()!;
  // невалідна дата в адресі: показуємо сьогодні й виправляємо адресу
  useEffect(() => { if (raw && !parsed?.isValid) setSp({ date }, { replace: true }); }, [raw]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = DateTime.fromISO(date, { zone: ZONE });
  const set = (iso: string) => setSp({ date: iso });
  const work = useWorkdays();
  const qc = useQueryClient();

  const [off, setOff] = useState<Set<string>>(new Set()); // заходи, які адміністратор лишає на місці
  const [pins, setPins] = useState<Map<string, string>>(new Map()); // свій зал замість запропонованого
  const [approve, setApprove] = useState(true);
  const [left, setLeft] = useState<{ booking_id?: string; title?: string; reason?: string }[]>([]);
  useEffect(() => { setOff(new Set()); setPins(new Map()); setLeft([]); }, [date]);
  const keep = [...off].sort().join(',');
  const pin = [...pins].map(([s, r]) => `${s}:${r}`).sort().join(',');

  const pl = useQuery({
    queryKey: ['placement', date, keep, pin],
    queryFn: () => {
      const query = { date, ...(keep ? { keep } : {}), ...(pin ? { pin } : {}) };
      return call(api.GET('/placement', { params: { query } }));
    },
    enabled: allowed,
    placeholderData: keepPreviousData,
  });
  const cal = useQuery({
    queryKey: ['calendar', d.startOf('day').toISO(), d.plus({ days: 1 }).startOf('day').toISO()],
    queryFn: () => call(api.GET('/calendar', { params: { query: { from: d.startOf('day').toUTC().toISO()!, to: d.plus({ days: 1 }).startOf('day').toUTC().toISO()! } } })),
    enabled: allowed,
  });
  const [view, setView] = useState<'after' | 'now'>('after');
  const apply = useMutation({
    mutationFn: (body: { moves: ApplyMove[]; approve: boolean }) => call(api.POST('/placement/apply', { body })),
    onSuccess: (res, body) => {
      invalidateBookings(qc);
      setOff(new Set()); setPins(new Map());
      const n = res.applied ?? body.moves.length;
      const ok = res.approved?.length ?? 0;
      announce(`Перенесено: ${n} ${plural(n, 'захід', 'заходи', 'заходів')}${ok ? `, погоджено: ${ok}` : ''}`);
      setLeft(res.still_pending ?? []);
    },
    onError: () => invalidateBookings(qc), // день тим часом змінили: показати, як є
  });

  const p = pl.data;
  const items = (p?.items ?? []);
  const moves = (p?.moves ?? []);
  const unplaced = (p?.unplaced ?? []);
  const byBooking = useMemo(() => new Map(items.map((i) => [i.booking_id!, i])), [items]); // лише для назв: у заявки може бути кілька слотів на день
  const bySlot = useMemo(() => new Map(items.map((i) => [i.slot_id!, i])), [items]);
  const roomOf = (m: Move) => pins.get(m.slot_id!) ?? m.to_room_id!;
  const chosen = moves.filter((m) => !off.has(m.slot_id!));
  // зняті позначки: сервер лишає захід на місці й прибирає його з переміщень; рядок лишаємо, щоб позначку можна було повернути
  const keptRows = items.filter((i) => off.has(i.slot_id!) && !moves.some((m) => m.slot_id === i.slot_id));
  const conflictSlots = useMemo(() => new Set(unplaced.map((u) => u.slot_id!)), [unplaced]);

  // «Як буде»: ті самі події календаря, але в запропонованих залах (вибрані переміщення)
  const after = useMemo(() => {
    if (!cal.data) return null;
    const to = new Map(chosen.map((m) => [m.slot_id!, roomOf(m)]));
    return { ...cal.data, blocked_via: [], events: cal.data.events.map((e) => (to.has(e.slot_id) ? { ...e, room_id: to.get(e.slot_id)! } : e)) };
  }, [cal.data, chosen, pins]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (slot: string, on: boolean) => setOff((s) => { const n = new Set(s); if (on) n.delete(slot); else n.add(slot); return n; });
  const choose = (slot: string, room: string, proposed: string) => setPins((s) => {
    const n = new Map(s);
    if (room === proposed && !s.has(slot)) return s;
    n.set(slot, room);
    return n;
  });

  // погоджений захід замовник уже вважає своїм: перенесення — лише після розмови з ним [П-49]
  const needsTalk = (slot: string) => (settings.data?.placement_consent_required ?? true) && bySlot.get(slot)?.status === 'confirmed';
  const settings = useSettings();
  const pendingChosen = chosen.filter((m) => bySlot.get(m.slot_id!)?.status === 'pending');
  const lettersChosen = chosen.filter((m) => ['confirmed', 'tentative'].includes(bySlot.get(m.slot_id!)?.status ?? ''));

  async function run(list: ApplyMove[], what: string) {
    const pend = list.filter((m) => bySlot.get(m.slot_id)?.status === 'pending').length;
    const letters = list.length - pend;
    const talk = list.filter((m) => needsTalk(m.slot_id));
    const ok = await confirmAction({
      title: what,
      body: (
        <ul className="place-confirm">
          {letters > 0 && <li>{letters} {plural(letters, 'замовник отримає', 'замовники отримають', 'замовників отримають')} лист про новий зал чи день, служби — оновлені запити.</li>}
          {pend > 0 && (approve
            ? <li>{pend} {plural(pend, 'заявку', 'заявки', 'заявок')} на погодженні буде погоджено, якщо після перенесення не лишиться конфлікту. Замовники отримають лист про погодження.</li>
            : <li>{pend} {plural(pend, 'заявка лишиться', 'заявки лишаться', 'заявок лишиться')} на погодженні: погодите їх у черзі «Сьогодні».</li>)}
          <li>Кожна зміна потрапить у журнал заявки.</li>
          {talk.length > 0 && <li><b>Уже погоджено:</b> {talk.map((m) => quote(bySlot.get(m.slot_id)?.title)).join(', ')}. Переносьте, лише якщо домовилися із замовником.</li>}
        </ul>
      ),
      confirm: talk.length ? 'Замовник згоден, перенести' : 'Перенести',
    });
    if (ok) apply.mutate({ moves: list.map((m) => (needsTalk(m.slot_id) ? { ...m, consent: true } : m)), approve });
  }

  if (me.data && !allowed) {
    return (
      <div className="page">
        <PageHead title="Розміщення дня" />
        <Empty title="Розміщення дня веде адміністратор" action={<Link className="ab-btn" to="/bookings">До моїх заявок</Link>}>
          Адміністратор розведе заходи по залах і повідомить вас листом, якщо зал зміниться.
        </Empty>
      </div>
    );
  }

  const nextDay = work.nearest(d.plus({ days: 1 })).toISODate()!;
  const unassigned = items.filter((i) => !i.room_id).length;
  const recalculating = pl.isFetching && pl.isPlaceholderData;
  return (
    <div className="page page--wide">
      <PageHead title="Розміщення дня"
        sub="Сервіс пропонує, як розвести заходи по залах за кількістю учасників і часом, з поділом Big Idea на 218.1–3 і Unity на дві половини. Нічого не зміниться, доки ви не застосуєте вибрані." />
      <div className="toolbar">
        <div className="row gap-1">
          <button className="ab-iconbtn" aria-label="Попередній день" onClick={() => set(d.minus({ days: 1 }).toISODate()!)}><Icon name="chevron-left" /></button>
          <button className="ab-iconbtn" aria-label="Наступний день" onClick={() => set(d.plus({ days: 1 }).toISODate()!)}><Icon name="chevron-right" /></button>
        </div>
        <h2 className="toolbar__title">{d.setLocale('uk').toFormat('cccc, d MMMM')}</h2>
        <label className="ab-input toolbar__date"><span className="sr-only">Дата</span><input type="date" value={date} onChange={(e) => e.target.value && set(e.target.value)} /></label>
        <div className="toolbar__spacer" />
        <Link className="ab-btn ab-btn--ghost" to={`/calendar?date=${date}`}><Icon name="calendar" size="sm" />Календар дня</Link>
      </div>
      <LoadError error={pl.error} title={p ? 'Пропозиція не оновилась' : 'Розміщення не завантажилось'} busy={pl.isFetching} onRetry={() => { void pl.refetch(); void cal.refetch(); }} />
      <ErrorNotice error={apply.error} title="Заходи не перенесено" />
      {left && left.length > 0 && (
        <Notice tone="warning" title={`Лишились на погодженні: ${left.length}`}
          action={<Btn size="sm" kind="ghost" onClick={() => setLeft([])}>Закрити</Btn>}>
          <ul className="place-left">
            {left.map((x) => <li key={x.booking_id}><Link to={`/bookings/${x.booking_id}`}>{x.title}</Link>: {x.reason}</li>)}
          </ul>
        </Notice>
      )}
      {!p ? !pl.error && <Skeleton rows={8} /> : items.length === 0 ? (
        <Empty title="Цього дня заходів немає"
          action={<Btn onClick={() => set(nextDay)}>Наступний робочий день: {dayLabel(nextDay)}</Btn>}>
          Розміщувати нічого. Оберіть інший день у полі дати вгорі.
        </Empty>
      ) : (
        <div className="stack">
          <div className="place-sum">
            <div><b className="ab-num">{items.length}</b><span>{plural(items.length, 'захід', 'заходи', 'заходів')} дня</span></div>
            <div><b className="ab-num">{unassigned}</b><span>без залу</span></div>
            <div><b className="ab-num">{moves.length}</b><span>{plural(moves.length, 'пропозиція', 'пропозиції', 'пропозицій')} перенести</span></div>
            <div><b className="ab-num">{unplaced.length}</b><span>не вміщаються</span></div>
            <div><b className="ab-num">{p.tight.length}</b><span>{plural(p.tight.length, 'щільна зміна', 'щільні зміни', 'щільних змін')}</span></div>
          </div>

          <Panel title="Пропозиція" flush
            actions={(moves.length > 0 || keptRows.length > 0) && (
              <span className="muted small" aria-live="polite">
                {recalculating ? 'Перераховуємо…' : 'Зніміть позначку, щоб лишити захід на місці, або оберіть інший зал: решта перерахується.'}
              </span>
            )}>
            {moves.length === 0 && keptRows.length === 0 ? (
              <p className="pad muted">{unplaced.length ? 'Решта заходів дня стоїть у залах без перетинів. Що зробити з тими, що не вміщаються, — нижче.' : 'Усі заходи дня вже стоять у залах без перетинів, і кожна група вміщується.'}</p>
            ) : (
              <>
                <table className="ab-table place-table" aria-busy={recalculating || undefined}>
                  <thead><tr><th><span className="sr-only">Перенести</span></th><th>Захід</th><th>Учасників</th><th>Час</th><th>Зараз</th><th>Пропонуємо</th><th>Чому</th></tr></thead>
                  <tbody>
                    {moves.map((m) => {
                      const it = bySlot.get(m.slot_id!);
                      const on = !off.has(m.slot_id!);
                      const opts = m.options ?? [];
                      return (
                        <tr key={m.slot_id} className={on ? undefined : 'is-off'}>
                          <td className="place-table__check">
                            <label className="place-check"><input type="checkbox" checked={on} onChange={(e) => toggle(m.slot_id!, e.target.checked)} />
                              <span className="sr-only">Перенести {quote(it?.title)}</span></label>
                          </td>
                          <td data-label="Захід"><Link to={`/bookings/${m.booking_id}`}>{it?.title}</Link><span className="sub">{it?.company_short_name} · {it?.number} · {STATUS[it?.status as keyof typeof STATUS] ?? it?.status}</span></td>
                          <td data-label="Учасників" className="ab-num">{it?.participants}</td>
                          <td data-label="Час" className="ab-num">{hm(it?.start_at)}–{hm(it?.end_at)}</td>
                          <td data-label="Зараз">{m.from_room_id ? m.from_room_name : <span className="muted">без залу</span>}{it?.room_keep && <span className="sub">просили зберегти зал</span>}</td>
                          <td data-label="Пропонуємо">
                            {opts.length > 1 ? (
                              <label className="ab-input place-room">
                                <span className="sr-only">Зал для {quote(it?.title)}</span>
                                <select value={roomOf(m)} disabled={!on} onChange={(e) => choose(m.slot_id!, e.target.value, m.to_room_id!)}>
                                  {opts.map((o) => <option key={o.room_id} value={o.room_id}>{o.room_name}, до {o.capacity} осіб</option>)}
                                </select><Icon name="chevron-down" size="sm" />
                              </label>
                            ) : <b>{m.to_room_name}</b>}
                          </td>
                          <td data-label="Чому" className="small">{m.reason}</td>
                        </tr>
                      );
                    })}
                    {keptRows.map((i) => (
                      <tr key={i.slot_id} className="is-off">
                        <td className="place-table__check">
                          <label className="place-check"><input type="checkbox" checked={false} onChange={(e) => toggle(i.slot_id!, e.target.checked)} />
                            <span className="sr-only">Перенести {quote(i.title)}</span></label>
                        </td>
                        <td data-label="Захід"><Link to={`/bookings/${i.booking_id}`}>{i.title}</Link><span className="sub">{i.company_short_name} · {i.number} · {STATUS[i.status as keyof typeof STATUS] ?? i.status}</span></td>
                        <td data-label="Учасників" className="ab-num">{i.participants}</td>
                        <td data-label="Час" className="ab-num">{hm(i.start_at)}–{hm(i.end_at)}</td>
                        <td data-label="Зараз">{i.room_id ? i.room_name : <span className="muted">без залу</span>}</td>
                        <td data-label="Пропонуємо" className="muted">лишається як є</td>
                        <td data-label="Чому" className="small">Ви зняли позначку</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="pad place-apply">
                  {pendingChosen.length > 0 && (
                    <label className="keep place-approve">
                      <input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} />
                      <span>Одразу погодити заявки на погодженні, що стануть без конфлікту ({pendingChosen.length})
                        <small>Ті, що лишаться в конфлікті, чекатимуть у черзі «Сьогодні».</small></span>
                    </label>
                  )}
                  <div className="row gap-3 wrap">
                    <Btn kind="primary" busy={apply.isPending} disabled={!chosen.length || recalculating}
                      onClick={() => run(chosen.map((m) => ({ slot_id: m.slot_id!, room_id: roomOf(m) })), `Перенести ${chosen.length} ${plural(chosen.length, 'захід', 'заходи', 'заходів')}?`)}>
                      Застосувати вибрані ({chosen.length})
                    </Btn>
                    {(off.size > 0 || pins.size > 0) && <Btn kind="ghost" onClick={() => { setOff(new Set()); setPins(new Map()); }}>Повернути пропозицію сервісу</Btn>}
                    <span className="muted small place-apply__hint">
                      {lettersChosen.length > 0 ? `Лист ${plural(lettersChosen.length, 'отримає', 'отримають', 'отримають')} ${lettersChosen.length} ${plural(lettersChosen.length, 'замовник', 'замовники', 'замовників')}. ` : ''}
                      Кожна заявка зміниться звичайним шляхом: запис у журналі, оновлені запити службам.
                    </span>
                  </div>
                </div>
              </>
            )}
          </Panel>

          {unplaced.length > 0 && (
            <Panel title="Не вміщаються цього дня">
              <ul className="place-list">
                {unplaced.map((u) => {
                  const it = bySlot.get(u.slot_id!);
                  const taken = u.taken_by ?? [];
                  return (
                    <li key={u.slot_id}>
                      <div className="row gap-2 wrap"><Badge tone="danger" icon="warning">Конфлікт</Badge><Link to={`/bookings/${u.booking_id}`}>{it?.title}</Link> <span className="muted small">{it?.company_short_name} · {people(it?.participants ?? 0)} · {hm(it?.start_at)}–{hm(it?.end_at)}</span></div>
                      <div className="small">{u.reason}.</div>
                      {taken.length > 0 && (
                        <div className="small muted">Зали на цю групу зайняті: {taken.slice(0, 4).map((t) => `${t.room_name} (${(t.titles ?? []).map(quote).join(', ')})`).join('; ')}.</div>
                      )}
                      <div className="place-days">
                        {u.other_days?.length ? (
                          <>
                            <span className="small">Той самий час вільний:</span>
                            {u.other_days.map((o) => (
                              <Btn key={o.date} size="sm" disabled={apply.isPending}
                                onClick={() => run([{ slot_id: u.slot_id!, room_id: o.room_id!, date: o.date! }], `Перенести ${quote(it?.title)} на ${dayLabel(o.date!)}, ${o.room_name}?`)}>
                                Перенести на {dayLabel(o.date!)}, {o.room_name}
                              </Btn>
                            ))}
                          </>
                        ) : <span className="small">Найближчими днями той самий час теж зайнятий.</span>}
                        <Link className="ab-btn ab-btn--sm ab-btn--ghost" to={`/bookings/${u.booking_id}/edit`}>Змінити дату чи час</Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}

          {p.tight.length > 0 && (
            <Panel title={`Щільні зміни: між заходами менше ${Math.round((p.turnover_warn_min ?? 120) / 60)} год`}>
              <p className="muted small">Після одного заходу треба прибрати й переставити зал під інший. Попередьте організаторів, що за ними інша група і зал треба звільнити вчасно.</p>
              <ul className="place-list">
                {p.tight.map((t, i) => {
                  const a = byBooking.get(t.before_booking_id!), b = byBooking.get(t.after_booking_id!);
                  return (
                    <li key={i}>
                      <div><b>{t.room_name}</b> <Badge tone="warning">{t.gap_min} хв</Badge></div>
                      <div className="small">до {hm(t.end_at)}: <Link to={`/bookings/${t.before_booking_id}`}>{a?.title}</Link>; з {hm(t.start_at)}: <Link to={`/bookings/${t.after_booking_id}`}>{b?.title}</Link></div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}

          <div className="place-sched-head">
            <h2 className="h-sec">Розклад залів</h2>
            {moves.length > 0 && <Seg label="Розклад" value={view} onChange={setView} options={[{ value: 'after', label: 'Як буде' }, { value: 'now', label: 'Як зараз' }]} />}
          </div>
          {!after ? (cal.error ? <LoadError error={cal.error} title="Розклад залів не завантажився" busy={cal.isFetching} onRetry={() => { void cal.refetch(); }} /> : <Skeleton rows={6} />) : (
            <DayGrid cal={view === 'after' ? after : cal.data!} day={d.startOf('day')} canCreate={false} v={ALL}
              conflicts={view === 'after' ? conflictSlots : undefined} tightMin={p.turnover_warn_min ?? undefined} />
          )}
        </div>
      )}
    </div>
  );
}
