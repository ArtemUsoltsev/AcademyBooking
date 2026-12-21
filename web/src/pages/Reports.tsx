/**
 * Дешборд і звіти (docs/20-screens.md, 4.9). Відповідає на питання власника: як завантажені зали, хто бронює і скасовує,
 * хто перехоплює звільнені слоти, як працює процес. Кожну таблицю можна вивантажити в Excel тим самим фільтром.
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call, fileUrl, type S } from '../api/client';
import { can, useMe, useReference, useRooms } from '../api/queries';
import { ZONE, at, dm, num, plural } from '../lib/format';
import { Badge, ErrorNotice, Icon, PageHead, Panel, Skeleton, Tabs, cx } from '../ui/ui';

type D = S['Dashboard'];
type Period = 'month' | 'prev' | 'quarter' | 'custom';
const CUTS: { cut: string; label: string }[] = [
  { cut: 'bookings', label: 'Реєстр заявок' },
  { cut: 'events', label: 'Журнал подій' },
  { cut: 'utilization', label: 'Завантаження залів' },
  { cut: 'cancellations', label: 'Скасування' },
  { cut: 'reliability', label: 'Надійність' },
  { cut: 'service_requests', label: 'Запити службам' },
];

function periodRange(p: Period, from?: string, to?: string) {
  const now = DateTime.now().setZone(ZONE);
  if (p === 'prev') { const m = now.minus({ months: 1 }); return [m.startOf('month'), m.endOf('month')]; }
  if (p === 'quarter') return [now.startOf('quarter'), now.endOf('quarter')];
  if (p === 'custom' && from && to) return [DateTime.fromISO(from), DateTime.fromISO(to)];
  return [now.startOf('month'), now.endOf('month')];
}

export function Reports() {
  const me = useMe();
  const ref = useReference();
  const rooms = useRooms();
  const [sp, setSp] = useSearchParams();
  const period = (sp.get('p') as Period) || 'prev';
  const [a, b] = periodRange(period, sp.get('from') ?? undefined, sp.get('to') ?? undefined);
  const filter = { from: a.toISODate()!, to: b.toISODate()!, room_id: sp.get('room') || undefined, company_id: sp.get('company') || undefined };
  const q = useQuery({
    queryKey: ['dashboard', filter],
    queryFn: () => call(api.GET('/reports/dashboard', { params: { query: filter } })),
    placeholderData: keepPreviousData,
  });
  const set = (p: Record<string, string>) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(p)) { if (v) n.set(k, v); else n.delete(k); } setSp(n, { replace: true }); };
  const [tab, setTab] = useState<'load' | 'people' | 'process'>('load');
  const exportOk = can(me.data, 'reports.export');

  return (
    <div className="page page--wide">
      <PageHead title="Дешборд і звіти" sub={`${a.toFormat('dd.MM.yyyy')}–${b.toFormat('dd.MM.yyyy')}${q.data ? `, робочих днів: ${q.data.working_days}` : ''}`}
        actions={exportOk && <ExportMenu filter={filter} />} />
      <div className="filters">
        <div className="ab-seg" role="group" aria-label="Період">
          {([['prev', 'Минулий місяць'], ['month', 'Цей місяць'], ['quarter', 'Квартал'], ['custom', 'Свій період']] as [Period, string][]).map(([v, l]) => (
            <button key={v} type="button" aria-pressed={period === v} onClick={() => set({ p: v, ...(v === 'custom' ? { from: a.toISODate()!, to: b.toISODate()! } : { from: '', to: '' }) })}>{l}</button>
          ))}
        </div>
        {period === 'custom' && (
          <>
            <label className="ab-input"><span className="sr-only">З</span><input type="date" value={sp.get('from') ?? ''} onChange={(e) => set({ from: e.target.value })} /></label>
            <label className="ab-input"><span className="sr-only">По</span><input type="date" value={sp.get('to') ?? ''} onChange={(e) => set({ to: e.target.value })} /></label>
          </>
        )}
        <label className="ab-input"><span className="sr-only">Зал</span>
          <select value={sp.get('room') ?? ''} onChange={(e) => set({ room: e.target.value })}>
            <option value="">Усі зали</option>
            {rooms.data?.filter((r) => r.kind === 'bookable').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select><Icon name="chevron-down" size="sm" />
        </label>
        <label className="ab-input"><span className="sr-only">Компанія</span>
          <select value={sp.get('company') ?? ''} onChange={(e) => set({ company: e.target.value })}>
            <option value="">Усі компанії</option>
            {ref.data?.companies.map((c) => <option key={c.id} value={c.id}>{c.kind === 'external' ? c.name : c.short_name ?? c.name}</option>)}
          </select><Icon name="chevron-down" size="sm" />
        </label>
      </div>
      <ErrorNotice error={q.error} title="Дешборд не завантажився" />
      {!q.data ? <Skeleton rows={10} /> : (
        <div className={cx('stack', q.isFetching && 'is-stale')}>
          <Totals d={q.data} />
          <Tabs value={tab} onChange={setTab} tabs={[{ value: 'load', label: 'Завантаження' }, { value: 'people', label: 'Бізнеси й надійність' }, { value: 'process', label: 'Процес і служби' }]} />
          {tab === 'load' && <LoadTab d={q.data} />}
          {tab === 'people' && <PeopleTab d={q.data} />}
          {tab === 'process' && <ProcessTab d={q.data} />}
        </div>
      )}
    </div>
  );
}

function ExportMenu({ filter }: { filter: Record<string, string | undefined> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="menu-wrap">
      <button className="ab-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}><Icon name="download" size="sm" />Вивантажити в Excel<Icon name="chevron-down" size="sm" /></button>
      {open && (
        <div className="ab-menu menu-pop" onMouseLeave={() => setOpen(false)}>
          {CUTS.map((c) => (
            <a key={c.cut} className="menu-link" href={fileUrl(`/reports/export/${c.cut}`, filter)} download onClick={() => setOpen(false)}>
              <Icon name="sheet" size="sm" />{c.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function Totals({ d }: { d: D }) {
  const t = d.totals, c = d.cancellations, p = d.process;
  const tiles: { label: string; value: string; note?: string; attention?: boolean }[] = [
    { label: 'Заходів проведено', value: num(t.held), note: `${num(t.participants)} учасників` },
    { label: 'Завантаження залів', value: `${num(t.utilization_pct)}%`, note: `${num(t.booked_hours)} год з норми ${num((d.utilization_norm_hours ?? 9) * (d.working_days ?? 0) * d.utilization.length)}` },
    { label: 'Скасовано', value: `${num(t.cancelled_pct, 1)}%`, note: `пізніх: ${c.late ?? 0}, у день заходу: ${c.last_day ?? 0}`, attention: (c.late ?? 0) > 0 && t.cancelled_pct > 15 },
    { label: 'Без погодження', value: `${num(t.auto_approved_pct)}%`, note: `${p.auto_approved ?? 0} заявок за правилами` },
    { label: 'Відповідь адміністратора', value: p.avg_admin_response_hours == null ? '—' : `${num(p.avg_admin_response_hours, 1)} год`, note: 'у середньому, у робочих годинах' },
  ];
  return (
    <div className="tiles">
      {tiles.map((x) => (
        <div key={x.label} className={cx('ab-stat', x.attention && 'ab-stat--attention')}>
          <span className="ab-stat__label">{x.label}</span>
          <span className="ab-stat__value">{x.value}</span>
          {x.note && <span className="ab-stat__delta">{x.note}</span>}
        </div>
      ))}
    </div>
  );
}

function LoadTab({ d }: { d: D }) {
  const rows = [...d.utilization].sort((a, b) => b.utilization_pct - a.utilization_pct);
  return (
    <div className="card-grid card-grid--even">
      <Panel title="Завантаження залів" actions={<span className="muted small">від норми {num(d.utilization_norm_hours ?? 9)} год у робочий день</span>}>
        <div className="meters">
          {rows.map((u) => {
            const cat = u.utilization_pct >= 75 ? 'high' : u.utilization_pct < 15 ? 'low' : '';
            return (
              <div className="ab-meter" key={u.room_id}>
                <span>{u.room_name}</span>
                <span className="ab-meter__track" role="img" aria-label={`${u.room_name}: ${u.utilization_pct}%`}>
                  <span className={cx('ab-meter__fill', cat && `ab-meter__fill--${cat}`)} style={{ width: `${Math.min(100, u.utilization_pct)}%` }} />
                </span>
                <span className="num">{num(u.utilization_pct)}%</span>
              </div>
            );
          })}
        </div>
        <p className="muted small mt-2">Жовтим — понад 75 %: зал на межі, варто шукати заміну. Сірим — менше 15 %.</p>
      </Panel>
      <Panel title="Коли зайнято найбільше" actions={<span className="muted small">середня частка залів, %</span>}>
        <Heatmap rows={d.heatmap ?? []} />
      </Panel>
      <Panel title="Бізнеси за годинами" flush className="span-all">
        <table className="ab-table">
          <thead><tr><th>Бізнес</th><th className="num">Заходів</th><th className="num">Годин</th><th className="num">Учасників</th><th className="num">Скасовано</th><th className="num">Пізніх</th></tr></thead>
          <tbody>
            {[...d.companies].sort((a, b) => (b.hours ?? 0) - (a.hours ?? 0)).map((c) => (
              <tr key={c.company_id}>
                <td>{c.company}{c.company_id === 'external' ? <span className="sub">{c.organizations ?? 0} {plural(c.organizations ?? 0, 'організація', 'організації', 'організацій')}</span> : c.segment === 'key' && <span className="sub">ключовий клієнт</span>}</td>
                <td className="num">{c.events}</td><td className="num">{num(c.hours)}</td><td className="num">{num(c.participants)}</td>
                <td className="num">{c.cancelled} <span className="muted">({num(c.cancel_pct)}%)</span></td>
                <td className="num">{c.late_cancelled ? <b className="danger-text">{c.late_cancelled}</b> : 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}

function Heatmap({ rows }: { rows: NonNullable<D['heatmap']> }) {
  const hours = rows[0]?.hours?.map((h) => h.hour!) ?? [];
  const days = ['пн', 'вт', 'ср', 'чт', 'пт'];
  return (
    <div className="heat-wrap">
      <table className="heat">
        <thead><tr><th />{hours.map((h) => <th key={h} scope="col" className="ab-num">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.weekday}>
              <th scope="row">{days[(r.weekday ?? 1) - 1]}</th>
              {r.hours?.map((h) => {
                const v = h.pct ?? 0;
                return <td key={h.hour} title={`${days[(r.weekday ?? 1) - 1]} ${h.hour}:00 — ${num(v)}%`} style={{ ['--v' as string]: v / 100 }} data-dark={v > 55 || undefined}><span className="ab-num">{Math.round(v)}</span></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PeopleTab({ d }: { d: D }) {
  const r = d.reliability;
  const th = r.thresholds;
  return (
    <div className="stack">
      <Panel title="Надійність: люди" actions={<span className="muted small">«Увага» — від {th?.late_per_quarter} пізніх скасувань за квартал або понад {th?.cancel_share_pct}% скасувань</span>} flush>
        <table className="ab-table">
          <thead><tr><th>Хто</th><th className="num">Заявок</th><th className="num">Скасовано</th><th className="num">Пізніх</th><th className="num">Частка</th><th /></tr></thead>
          <tbody>
            {[...(r.people ?? [])].sort((a, b) => Number(b.attention) - Number(a.attention) || (b.cancel_pct ?? 0) - (a.cancel_pct ?? 0)).map((p) => (
              <tr key={p.user_id}>
                <td>{p.name}<span className="sub">{p.company}</span></td>
                <td className="num">{p.submitted}</td><td className="num">{p.cancelled}</td><td className="num">{p.late_cancelled}</td><td className="num">{num(p.cancel_pct)}%</td>
                <td className="actions">{p.attention && <Badge tone="danger" icon="warning">Увага</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <div className="card-grid card-grid--even">
        <Panel title="Надійність: бізнеси" flush>
          <table className="ab-table">
            <thead><tr><th>Бізнес</th><th className="num">Заявок</th><th className="num">Пізніх</th><th className="num">Частка</th><th /></tr></thead>
            <tbody>
              {[...(r.companies ?? [])].sort((a, b) => (b.cancel_pct ?? 0) - (a.cancel_pct ?? 0)).map((c) => (
                <tr key={c.company_id}><td>{c.company}</td><td className="num">{c.submitted}</td><td className="num">{c.late_cancelled}</td><td className="num">{num(c.cancel_pct)}%</td><td className="actions">{c.attention && <Badge tone="danger">Увага</Badge>}</td></tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel title="Причини скасувань">
          <div className="meters">
            {Object.entries(d.cancellations.by_reason ?? {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => {
              const max = Math.max(...Object.values(d.cancellations.by_reason ?? { a: 1 }));
              return (
                <div className="ab-meter" key={k}><span>{k}</span><span className="ab-meter__track"><span className="ab-meter__fill" style={{ width: `${(v / max) * 100}%` }} /></span><span className="num">{v}</span></div>
              );
            })}
          </div>
        </Panel>
      </div>
      <Panel title={`Перехоплення · ${d.interceptions.length}`} actions={<span className="muted small">звільнений чужим скасуванням слот зайняв інший бізнес, або адміністратор переніс чуже бронювання</span>} flush>
        {d.interceptions.length === 0 ? <p className="pad muted">За період перехоплень немає.</p> : (
          <table className="ab-table">
            <thead><tr><th>Що</th><th>Зал і час</th><th>Звільнив</th><th>Зайняв</th><th className="num">Через, год</th></tr></thead>
            <tbody>
              {d.interceptions.map((x, i) => (
                <tr key={i}>
                  <td>{x.kind === 'freed_slot' ? 'Зайняли звільнений слот' : 'Перенесено адміністратором'}</td>
                  <td>{x.room_name ?? '—'}{x.start_at && <span className="sub ab-num">{dm(x.start_at)} {at(x.start_at).split(',')[0]}</span>}{x.at && <span className="sub ab-num">{at(x.at)}</span>}</td>
                  <td>{x.released_by}<span className="sub ab-num">{x.released_number}</span></td>
                  <td>{x.taken_by ?? '—'}{x.taken_number && <span className="sub ab-num">{x.taken_number}</span>}</td>
                  <td className="num">{x.hours_after == null ? '—' : num(x.hours_after, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

function ProcessTab({ d }: { d: D }) {
  const p = d.process, s = d.services;
  const onTime = p.requests_sent ? Math.round(((p.requests_accepted_on_time ?? 0) / p.requests_sent) * 100) : null;
  return (
    <div className="card-grid card-grid--even">
      <Panel title="Погодження">
        <dl className="facts">
          <div><dt>Надіслано заявок</dt><dd className="ab-num">{p.submitted}</dd></div>
          <div><dt>Без погодження, за правилами</dt><dd className="ab-num">{p.auto_approved} ({num(p.auto_approved_pct)}%)</dd></div>
          <div><dt>Середній час відповіді</dt><dd className="ab-num">{p.avg_admin_response_hours == null ? '—' : `${num(p.avg_admin_response_hours, 1)} робочих год`}</dd></div>
          <div><dt>Дій заступника за дорученням</dt><dd className="ab-num">{p.on_behalf_actions}</dd></div>
        </dl>
      </Panel>
      <Panel title="Запити службам">
        <dl className="facts">
          <div><dt>Надіслано</dt><dd className="ab-num">{p.requests_sent}</dd></div>
          <div><dt>Прийнято вчасно</dt><dd className="ab-num">{p.requests_accepted_on_time}{onTime != null && ` (${onTime}%)`}</dd></div>
          <div><dt>Не прийнято вчасно, ескалація</dt><dd className="ab-num">{p.requests_escalated}</dd></div>
          <div><dt>Проблеми від служб</dt><dd className="ab-num">{p.requests_problem}</dd></div>
          <div><dt>Виконано</dt><dd className="ab-num">{p.requests_done}</dd></div>
        </dl>
      </Panel>
      <Panel title="Послуги" flush className="span-all">
        <table className="ab-table">
          <thead><tr><th>Служба</th><th className="num">Запитів</th><th className="num">Кількість</th></tr></thead>
          <tbody>{(s.by_type ?? []).map((t) => <tr key={t.code}><td>{t.name}</td><td className="num">{t.requests}</td><td className="num">{t.quantity ? num(t.quantity) : '—'}</td></tr>)}</tbody>
        </table>
        <p className="pad muted small">Порцій кейтерингу: {num(s.catering_portions)}. Заходів у позаробочий час: {s.after_hours_events ?? 0}.</p>
      </Panel>
    </div>
  );
}
