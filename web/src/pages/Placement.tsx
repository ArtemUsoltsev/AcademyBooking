/**
 * Розміщення дня [П-46]: усі заходи дня і пропозиція, як розвести їх по залах — за кількістю людей і часом,
 * з поділом Big Idea на 218.1–3 і Unity на дві половини. Нічого не змінюється, доки адміністратор не застосує.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call } from '../api/client';
import { ZONE, hm, nowKyiv, plural, weekdayDm } from '../lib/format';
import { STATUS } from '../lib/labels';
import { Badge, Btn, ErrorNotice, Icon, Notice, PageHead, Panel, Seg, Skeleton } from '../ui/ui';
import { DayGrid, type CalView } from './Calendar';

const ALL: CalView = { label: 'title', match: () => true, filtered: false };

export function Placement() {
  const [sp, setSp] = useSearchParams();
  const date = sp.get('date') || nowKyiv().toISODate()!;
  const d = DateTime.fromISO(date, { zone: ZONE });
  const set = (iso: string) => setSp({ date: iso }, { replace: true });
  const qc = useQueryClient();
  const pl = useQuery({ queryKey: ['placement', date], queryFn: () => call(api.GET('/placement', { params: { query: { date } } })) });
  const cal = useQuery({
    queryKey: ['calendar', d.startOf('day').toISO(), d.plus({ days: 1 }).startOf('day').toISO()],
    queryFn: () => call(api.GET('/calendar', { params: { query: { from: d.startOf('day').toUTC().toISO()!, to: d.plus({ days: 1 }).startOf('day').toUTC().toISO()! } } })),
  });
  const [off, setOff] = useState<Set<string>>(new Set()); // переміщення, які адміністратор зняв
  useEffect(() => setOff(new Set()), [date, pl.data]);
  const [view, setView] = useState<'after' | 'now'>('after');
  const apply = useMutation({
    mutationFn: (moves: { slot_id: string; room_id: string }[]) => call(api.POST('/placement/apply', { body: { moves } })),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['placement'] }); qc.invalidateQueries({ queryKey: ['calendar'] }); qc.invalidateQueries({ queryKey: ['bookings'] }); },
  });

  const p = pl.data;
  const byBooking = useMemo(() => new Map((p?.items ?? []).map((i) => [i.booking_id!, i])), [p]);
  const chosen = (p?.moves ?? []).filter((m) => !off.has(m.slot_id!));
  // «Як буде»: ті самі події календаря, але в запропонованих залах (вибрані переміщення)
  const after = useMemo(() => {
    if (!cal.data) return null;
    const to = new Map(chosen.map((m) => [m.slot_id!, m.to_room_id!]));
    return { ...cal.data, blocked_via: [], events: cal.data.events.map((e) => (to.has(e.slot_id) ? { ...e, room_id: to.get(e.slot_id)! } : e)) };
  }, [cal.data, chosen]);

  const unassigned = (p?.items ?? []).filter((i) => !i.room_id).length;
  return (
    <div className="page page--wide">
      <PageHead title="Розміщення дня"
        sub="Система пропонує, як розвести заходи по залах: за кількістю людей і часом, з поділом Big Idea на 218.1–3 і Unity на дві половини. Нічого не зміниться, доки ви не перенесете вибрані." />
      <div className="toolbar">
        <div className="row gap-1">
          <button className="ab-iconbtn" aria-label="Попередній день" onClick={() => set(d.minus({ days: d.weekday === 1 ? 3 : 1 }).toISODate()!)}><Icon name="chevron-left" /></button>
          <button className="ab-iconbtn" aria-label="Наступний день" onClick={() => set(d.plus({ days: d.weekday === 5 ? 3 : 1 }).toISODate()!)}><Icon name="chevron-right" /></button>
        </div>
        <h2 className="toolbar__title">{d.setLocale('uk').toFormat('cccc, d MMMM')}</h2>
        <label className="ab-input toolbar__date"><span className="sr-only">Дата</span><input type="date" value={date} onChange={(e) => e.target.value && set(e.target.value)} /></label>
        <div className="toolbar__spacer" />
        <Link className="ab-btn ab-btn--ghost" to={`/calendar?date=${date}`}><Icon name="calendar" size="sm" />Календар дня</Link>
      </div>
      <ErrorNotice error={pl.error ?? apply.error} />
      {pl.isPending || !p ? <Skeleton rows={8} /> : (
        <div className="stack">
          <div className="place-sum">
            <div><b className="ab-num">{p.items.length}</b><span>{plural(p.items.length, 'захід', 'заходи', 'заходів')} дня</span></div>
            <div><b className="ab-num">{unassigned}</b><span>без залу</span></div>
            <div><b className="ab-num">{p.moves.length}</b><span>{plural(p.moves.length, 'перенесення', 'перенесення', 'перенесень')} пропонуємо</span></div>
            <div><b className="ab-num">{p.unplaced.length}</b><span>не вміщаються</span></div>
            <div><b className="ab-num">{p.tight.length}</b><span>{plural(p.tight.length, 'щільна зміна', 'щільні зміни', 'щільних змін')}</span></div>
          </div>

          {apply.isSuccess && <Notice tone="success" title={`Перенесено: ${apply.data.applied}`}>Замовники отримали лист про новий зал. Служби отримають оновлені запити.</Notice>}

          <Panel title="Пропозиція" flush actions={p.moves.length > 0 && <span className="muted small">зніміть позначку, щоб лишити захід на місці</span>}>
            {p.moves.length === 0 ? (
              <p className="pad muted">{p.items.length ? 'Усі заходи дня вже стоять у залах без перетинів, і кожна група вміщується.' : 'Цього дня заходів немає.'}</p>
            ) : (
              <>
                <table className="ab-table">
                  <thead><tr><th aria-label="Перенести" /><th>Захід</th><th>Людей</th><th>Час</th><th>Зараз</th><th>Пропонуємо</th><th>Чому</th></tr></thead>
                  <tbody>
                    {p.moves.map((m) => {
                      const it = byBooking.get(m.booking_id!);
                      return (
                        <tr key={m.slot_id}>
                          <td><input type="checkbox" aria-label={`Перенести ${it?.title}`} checked={!off.has(m.slot_id!)}
                            onChange={(e) => setOff((s) => { const n = new Set(s); if (e.target.checked) n.delete(m.slot_id!); else n.add(m.slot_id!); return n; })} /></td>
                          <td><Link to={`/bookings/${m.booking_id}`}>{it?.title}</Link><span className="sub">{it?.company_short_name} · {it?.number} · {STATUS[it?.status as keyof typeof STATUS] ?? it?.status}</span></td>
                          <td className="ab-num">{it?.participants}</td>
                          <td className="ab-num">{hm(it?.start_at)}–{hm(it?.end_at)}</td>
                          <td>{m.from_room_id ? m.from_room_name : <span className="muted">без залу</span>}{it?.room_keep && <span className="sub">просили зберегти зал</span>}</td>
                          <td><b>{m.to_room_name}</b></td>
                          <td className="small">{m.reason}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="pad row gap-3 wrap">
                  <Btn kind="primary" busy={apply.isPending} disabled={!chosen.length}
                    onClick={() => apply.mutate(chosen.map((m) => ({ slot_id: m.slot_id!, room_id: m.to_room_id! })))}>
                    Перенести вибрані ({chosen.length})
                  </Btn>
                  <span className="muted small">Кожна заявка зміниться звичайним шляхом: запис у журналі, лист замовнику, оновлені запити службам.</span>
                </div>
              </>
            )}
          </Panel>

          {p.unplaced.length > 0 && (
            <Panel title="Не вміщаються цього дня">
              <ul className="place-list">
                {p.unplaced.map((u) => {
                  const it = byBooking.get(u.booking_id!);
                  return (
                    <li key={u.slot_id}>
                      <div><Link to={`/bookings/${u.booking_id}`}>{it?.title}</Link> <span className="muted small">{it?.company_short_name} · {it?.participants} осіб</span></div>
                      <div className="small">{u.reason}.{u.other_days?.length ? ' Вільно той самий час: ' : ' Найближчими днями теж немає вільного залу.'}
                        {u.other_days?.map((o, i) => <span key={o.date}>{i ? '; ' : ''}{weekdayDm(DateTime.fromISO(o.date!, { zone: ZONE }).toUTC().toISO()!)} — {o.room_name}</span>)}</div>
                      <Link className="ab-btn ab-btn--sm ab-btn--ghost" to={`/bookings/${u.booking_id}/edit`}>Змінити дату чи час</Link>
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
                      <div className="small">до {hm(t.end_at)} — <Link to={`/bookings/${t.before_booking_id}`}>{a?.title}</Link>; з {hm(t.start_at)} — <Link to={`/bookings/${t.after_booking_id}`}>{b?.title}</Link></div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}

          <div className="row gap-3 wrap">
            <h3 className="h-sec">Розклад залів</h3>
            <Seg label="Розклад" value={view} onChange={setView} options={[{ value: 'after', label: p.moves.length ? 'Як буде' : 'Розклад' }, ...(p.moves.length ? [{ value: 'now' as const, label: 'Як зараз' }] : [])]} />
          </div>
          {cal.isPending || !after ? <Skeleton rows={6} /> : <DayGrid cal={view === 'after' ? after : cal.data!} day={d.startOf('day')} canCreate={false} v={ALL} />}
        </div>
      )}
    </div>
  );
}
