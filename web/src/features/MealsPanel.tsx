/**
 * Графік харчування на день: хто, коли і де п'є каву чи обідає. Дві групи в одній зоні одночасно не їдять.
 * folded — згорнутий до рядка «Харчування груп: сьогодні N подач» (у виконавця кейтерингу, щоб не відсувати запити).
 */
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, call } from '../api/client';
import { hm, nowKyiv, people, plural } from '../lib/format';
import { Icon, LoadError, Panel, Skeleton, TabPanel, Tabs } from '../ui/ui';

const KIND = { coffee: 'Кава-пауза', lunch: 'Обід' } as const;

export function MealsPanel({ linkToBookings = true, folded = false }: { linkToBookings?: boolean; folded?: boolean }) {
  const [day, setDay] = useState<'today' | 'tomorrow'>('today');
  const date = (day === 'today' ? nowKyiv() : nowKyiv().plus({ days: 1 })).toISODate()!;
  const q = useQuery({ queryKey: ['meals', date], queryFn: () => call(api.GET('/meals', { params: { query: { date } } })), refetchInterval: 60_000 });
  const zones = q.data?.zones ?? [];
  const total = zones.reduce((n, z) => n + (z.meals?.length ?? 0), 0);
  const when = day === 'today' ? 'сьогодні' : 'завтра';
  const tid = useId();
  const tabs = <Tabs id={tid} label="День" value={day} onChange={setDay} tabs={[{ value: 'today', label: 'Сьогодні' }, { value: 'tomorrow', label: 'Завтра' }]} />;
  const inner: ReactNode = q.isPending ? <Skeleton rows={3} /> : !q.data ? <LoadError error={q.error} title="Графік харчування не завантажився" busy={q.isFetching} onRetry={() => { void q.refetch(); }} /> : total === 0 ? <p className="muted">Кава-пауз і обідів {when} немає.</p> : (
    <div className="meals">
      {zones.filter((z) => z.meals?.length).map((z) => (
        <section key={z.id}>
          <h3 className="meals__zone">{z.name} <span className="muted small">до {z.capacity} осіб · між групами {q.data?.gap_min} хв</span></h3>
          <ul className="day-list">
            {z.meals!.map((m) => (
              <li key={`${m.booking_id}-${m.service_item_id}-${m.start_at}`}>
                <time className="ab-num">{hm(m.start_at)}–{hm(m.end_at)}</time>
                <div>
                  {linkToBookings ? <Link to={`/bookings/${m.booking_id}`}>{m.title}</Link> : <b>{m.title}</b>}
                  <small>{KIND[m.kind!]} · {m.company} · {people(m.people ?? 0)}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
  const body = <TabPanel tabsId={tid} value={day}>{inner}</TabPanel>;

  if (folded) return (
    <details className="ab-panel meals-panel meals-fold">
      <summary className="ab-panel__head">
        <h2><Icon name="chevron-right" size="sm" />Харчування груп</h2>
        <span className="muted small">{q.isPending ? '…' : !q.data ? 'не завантажилось' : total ? `${when} ${total} ${plural(total, 'подача', 'подачі', 'подач')}` : `${when} подач немає`}</span>
      </summary>
      <div className="ab-panel__body stack stack--tight">{tabs}{body}</div>
    </details>
  );
  return <Panel className="meals-panel" title="Харчування груп" actions={tabs}>{body}</Panel>;
}
