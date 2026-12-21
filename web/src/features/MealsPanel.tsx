/** Графік харчування на день: хто, коли і де п'є каву чи обідає. Дві групи в одній зоні одночасно не їдять. */
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api, call } from '../api/client';
import { hm, nowKyiv, plural } from '../lib/format';
import { Panel, Skeleton, Tabs } from '../ui/ui';

const KIND = { coffee: 'Кава-пауза', lunch: 'Обід' } as const;

export function MealsPanel({ linkToBookings = true }: { linkToBookings?: boolean }) {
  const [day, setDay] = useState<'today' | 'tomorrow'>('today');
  const date = (day === 'today' ? nowKyiv() : nowKyiv().plus({ days: 1 })).toISODate()!;
  const q = useQuery({ queryKey: ['meals', date], queryFn: () => call(api.GET('/meals', { params: { query: { date } } })), refetchInterval: 60_000 });
  const zones = q.data?.zones ?? [];
  const total = zones.reduce((n, z) => n + (z.meals?.length ?? 0), 0);
  return (
    <Panel title="Харчування груп" actions={<Tabs value={day} onChange={setDay} tabs={[{ value: 'today', label: 'Сьогодні' }, { value: 'tomorrow', label: 'Завтра' }]} />}>
      {q.isPending ? <Skeleton rows={3} /> : total === 0 ? <p className="muted">Кава-пауз і обідів {day === 'today' ? 'сьогодні' : 'завтра'} немає.</p> : (
        <div className="meals">
          {zones.filter((z) => z.meals?.length).map((z) => (
            <section key={z.id}>
              <h4 className="meals__zone">{z.name} <span className="muted small">до {z.capacity} осіб · між групами {q.data?.gap_min} хв</span></h4>
              <ul className="day-list">
                {z.meals!.map((m) => (
                  <li key={`${m.booking_id}-${m.service_item_id}`}>
                    <time className="ab-num">{hm(m.start_at)}–{hm(m.end_at)}</time>
                    <div>
                      {linkToBookings ? <Link to={`/bookings/${m.booking_id}`}>{m.title}</Link> : <b>{m.title}</b>}
                      <small>{KIND[m.kind!]} · {m.company} · {m.people} {plural(m.people ?? 0, 'особа', 'особи', 'осіб')}</small>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Panel>
  );
}
