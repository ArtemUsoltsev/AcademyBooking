/**
 * Показники і звіти (docs/20-screens.md, 4.9). Відповідає на питання власника: як завантажені зали, хто бронює і скасовує,
 * хто займає звільнений час, як працює процес. Кожну таблицю можна вивантажити в Excel тим самим фільтром.
 * Період, зал, компанія й вкладка живуть в адресі: «Назад» повертає попередній вибір.
 */
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { announce } from '../ui/feedback';
import { DateTime } from 'luxon';
import { api, ApiError, call, download, fileUrl, type S } from '../api/client';
import { can, useMe, useReference, useRooms } from '../api/queries';
import { ZONE, at, dm, num, people, plural } from '../lib/format';
import { Badge, Icon, LoadError, PageHead, Panel, Skeleton, TabPanel, Table, Tabs, cx } from '../ui/ui';

type Tab = 'load' | 'people' | 'process';
const TABS: { value: Tab; label: string }[] = [{ value: 'load', label: 'Завантаження' }, { value: 'people', label: 'Бізнеси й надійність' }, { value: 'process', label: 'Процес і служби' }];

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

const KINDS = ['internal', 'external'] as const;
function periodRange(p: Period, from?: string, to?: string) {
  const now = DateTime.now().setZone(ZONE);
  if (p === 'prev') { const m = now.minus({ months: 1 }); return [m.startOf('month'), m.endOf('month')]; }
  if (p === 'quarter') return [now.startOf('quarter'), now.endOf('quarter')];
  if (p === 'custom') { const a = DateTime.fromISO(from ?? ''), b = DateTime.fromISO(to ?? ''); if (a.isValid && b.isValid && a <= b) return [a, b]; }
  return [now.startOf('month'), now.endOf('month')];
}

export function Reports() {
  const me = useMe();
  const ref = useReference();
  const rooms = useRooms();
  const [sp, setSp] = useSearchParams();
  const period = (sp.get('p') as Period) || 'prev';
  const [a, b] = periodRange(period, sp.get('from') ?? undefined, sp.get('to') ?? undefined);
  // поки дату набирають, показуємо цей місяць, а поле каже, що не так
  const badPeriod = period === 'custom' && (a.toISODate() !== sp.get('from') || b.toISODate() !== sp.get('to'));
  const filter = { from: a.toISODate()!, to: b.toISODate()!, room_id: sp.get('room') || undefined, company_id: sp.get('company') || undefined, user_id: sp.get('user') || undefined, event_kind: KINDS.find((k) => k === sp.get('kind')) };
  const users = useQuery({ queryKey: ['users', 'authors'], queryFn: () => call(api.GET('/users', { params: { query: {} } })) });
  const q = useQuery({
    queryKey: ['dashboard', filter],
    queryFn: () => call(api.GET('/reports/dashboard', { params: { query: filter } })),
    placeholderData: keepPreviousData,
    enabled: !badPeriod,
  });
  // вибір періоду, залу, компанії й вкладки — новий запис історії; набір дати в полі — заміна, щоб «Назад» не йшов по цифрах
  const set = (p: Record<string, string>, replace = false) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(p)) { if (v) n.set(k, v); else n.delete(k); } setSp(n, { replace, preventScrollReset: true }); };
  const tab: Tab = TABS.some((t) => t.value === sp.get('tab')) ? (sp.get('tab') as Tab) : 'load';
  const exportOk = can(me.data, 'reports.export');

  return (
    <div className="page page--wide">
      <PageHead title="Показники і звіти" sub={`${a.toFormat('dd.MM.yyyy')}–${b.toFormat('dd.MM.yyyy')}${q.data ? `, робочих днів: ${q.data.working_days}` : ''}`}
        actions={exportOk && !badPeriod && <ExportMenu filter={filter} />} />
      <div className="filters">
        <div className="ab-seg" role="group" aria-label="Період">
          {([['prev', 'Минулий місяць'], ['month', 'Цей місяць'], ['quarter', 'Квартал'], ['custom', 'Свій період']] as [Period, string][]).map(([v, l]) => (
            <button key={v} type="button" aria-pressed={period === v} onClick={() => set({ p: v, ...(v === 'custom' ? { from: a.toISODate()!, to: b.toISODate()! } : { from: '', to: '' }) })}>{l}</button>
          ))}
        </div>
        {period === 'custom' && (
          <>
            <label className="ab-input"><span className="sr-only">З</span><input type="date" value={sp.get('from') ?? ''} onChange={(e) => set({ from: e.target.value }, true)} /></label>
            <label className="ab-input"><span className="sr-only">По</span><input type="date" value={sp.get('to') ?? ''} onChange={(e) => set({ to: e.target.value }, true)} /></label>
          </>
        )}
        {badPeriod && <span className="danger-text small" role="status">Вкажіть обидві дати: кінець не раніше за початок.</span>}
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
        <label className="ab-input"><span className="sr-only">Хто подав заявку</span>
          <select value={sp.get('user') ?? ''} onChange={(e) => set({ user: e.target.value })}>
            <option value="">Усі люди</option>
            {users.data?.filter((u) => !u.roles?.every((r) => r === 'provider' || r === 'viewer')).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select><Icon name="chevron-down" size="sm" />
        </label>
        <label className="ab-input"><span className="sr-only">Тип заходу</span>
          <select value={sp.get('kind') ?? ''} onChange={(e) => set({ kind: e.target.value })}>
            <option value="">Внутрішні й зовнішні</option><option value="internal">Внутрішні</option><option value="external">Зовнішні клієнти</option>
          </select><Icon name="chevron-down" size="sm" />
        </label>
      </div>
      <LoadError error={q.error} title="Показники не завантажились" busy={q.isFetching} onRetry={() => { void q.refetch(); }} />
      {!q.data ? q.isPending && <Skeleton rows={10} /> : (
        <div className={cx('stack', q.isFetching && 'is-stale')}>
          <Totals d={q.data} />
          <Tabs id="reports" label="Розділи звіту" value={tab} onChange={(v) => set({ tab: v === 'load' ? '' : v })} tabs={TABS} />
          <TabPanel tabsId="reports" value={tab}>
            {tab === 'load' && <LoadTab d={q.data} />}
            {tab === 'people' && <PeopleTab d={q.data} />}
            {tab === 'process' && <ProcessTab d={q.data} />}
          </TabPanel>
        </div>
      )}
    </div>
  );
}

/** Меню вивантаження: закривається Esc (фокус повертається на кнопку), кліком поза меню і коли фокус іде з меню. */
function ExportMenu({ filter }: { filter: Record<string, string | undefined> }) {
  const [open, setOpen] = useState(false);
  // файл беремо через запит, а не посиланням: за помилки людина бачить пояснення, а не файл з текстом помилки
  const dl = useMutation({
    mutationFn: (cut: string) => download(fileUrl(`/reports/export/${cut}`, filter), `${cut}.xlsx`),
    onSuccess: () => announce('Файл завантажено'),
    onError: (e) => announce(`Файл не завантажено. ${e instanceof ApiError ? e.message : ''}`, 'danger'),
  });
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('mousedown', out);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="menu-wrap" ref={wrap} onBlur={(e) => { if (!wrap.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <button ref={btn} type="button" className="ab-btn" aria-expanded={open} aria-controls="export-menu" aria-busy={dl.isPending || undefined} aria-disabled={dl.isPending || undefined} onClick={() => { if (!dl.isPending) setOpen((v) => !v); }}><Icon name="download" size="sm" />{dl.isPending ? 'Готуємо файл…' : 'Вивантажити в Excel'}<Icon name="chevron-down" size="sm" /></button>
      {open && (
        <div className="ab-menu menu-pop" id="export-menu">
          {CUTS.map((c) => (
            <button key={c.cut} type="button" className="menu-link" onClick={() => { setOpen(false); btn.current?.focus(); dl.mutate(c.cut); }}>
              <Icon name="sheet" size="sm" />{c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Totals({ d }: { d: D }) {
  const t = d.totals, c = d.cancellations, p = d.process;
  const tiles: { label: string; value: string; note?: string; attention?: boolean }[] = [
    { label: 'Заходів погоджено', value: num(t.held), note: people(t.participants ?? 0) },
    { label: 'Завантаження залів', value: `${num(t.utilization_pct)}\u00A0%`, note: `${num(t.booked_hours)} год з норми ${num((d.utilization_norm_hours ?? 9) * (d.working_days ?? 0) * d.utilization.length)}` },
    { label: 'Скасовано', value: `${num(t.cancelled_pct, 1)}\u00A0%`, note: `пізніх: ${c.late ?? 0}, у день заходу: ${c.last_day ?? 0}${d.reliability.thresholds?.cancel_share_pct != null ? `; «увага» для бізнесу — понад ${d.reliability.thresholds.cancel_share_pct}\u00A0%` : ''}`, attention: (c.late ?? 0) > 0 && t.cancelled_pct > 15 },
    { label: 'Без погодження', value: `${num(t.auto_approved_pct)}\u00A0%`, note: `${p.auto_approved ?? 0} заявок за правилами` },
    { label: 'Відповідь адміністратора', value: p.avg_admin_response_hours == null ? '—' : `${num(p.avg_admin_response_hours, 1)} год`, note: `у середньому, у робочих годинах${d.admin_response_working_hours ? `; норма ${num(d.admin_response_working_hours)}\u00A0год` : ''}`, attention: d.admin_response_working_hours != null && (p.avg_admin_response_hours ?? 0) > d.admin_response_working_hours },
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
        <p className="muted small mt-2">Жовтим — понад 75{'\u00A0'}%: зал на межі, варто шукати заміну. Сірим — менше 15{'\u00A0'}%.</p>
      </Panel>
      <Panel title="Коли зайнято найбільше" actions={<span className="muted small">середня частка залів, %</span>}>
        <Heatmap rows={d.heatmap ?? []} />
      </Panel>
      <Panel title="Бізнеси за годинами" flush className="span-all">
        <Table>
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
        </Table>
      </Panel>
    </div>
  );
}

function Heatmap({ rows }: { rows: NonNullable<D['heatmap']> }) {
  const hours = rows[0]?.hours?.map((h) => h.hour!) ?? [];
  const days = ['пн', 'вт', 'ср', 'чт', 'пт'];
  return (
    <div className="heat-wrap" tabIndex={0} role="region" aria-label="Завантаженість за днями й годинами">
      <table className="heat">
        <thead><tr><th scope="col"><span className="sr-only">День</span></th>{hours.map((h) => <th key={h} scope="col" className="ab-num">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.weekday}>
              <th scope="row">{days[(r.weekday ?? 1) - 1]}</th>
              {r.hours?.map((h) => {
                const v = h.pct ?? 0;
                return <td key={h.hour} title={`${days[(r.weekday ?? 1) - 1]} ${h.hour}:00 — ${num(v)}%`} style={{ ['--v' as string]: v / 100 }} data-dark={v > 60 || undefined}><span className="ab-num">{Math.round(v)}</span></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="heat-legend muted small" aria-hidden="true">
        <span>0{'\u00A0'}%</span><i className="heat-legend__bar" /><span>100{'\u00A0'}%</span>
        <span>частка залів, зайнятих у цю годину</span>
      </p>
    </div>
  );
}

function PeopleTab({ d }: { d: D }) {
  const r = d.reliability;
  const th = r.thresholds;
  return (
    <div className="stack">
      <Panel title="Надійність: люди" actions={<span className="muted small">«Увага» — від {th?.late_per_quarter} пізніх скасувань за квартал або понад {th?.cancel_share_pct}% скасувань</span>} flush>
        <Table>
          <thead><tr><th>Хто</th><th className="num">Заявок</th><th className="num">Скасовано</th><th className="num">Пізніх</th><th className="num">Частка</th><th><span className="sr-only">Позначка</span></th></tr></thead>
          <tbody>
            {[...(r.people ?? [])].sort((a, b) => Number(b.attention) - Number(a.attention) || (b.cancel_pct ?? 0) - (a.cancel_pct ?? 0)).map((p) => (
              <tr key={p.user_id}>
                <td>{p.name}<span className="sub">{p.company}</span></td>
                <td className="num">{p.submitted}</td><td className="num">{p.cancelled}</td><td className="num">{p.late_cancelled}</td><td className="num">{num(p.cancel_pct)}%</td>
                <td className="actions">{p.attention && <Badge tone="danger" icon="warning">Увага</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Panel>
      <div className="card-grid card-grid--even">
        <Panel title="Надійність: бізнеси" flush>
          <Table>
            <thead><tr><th>Бізнес</th><th className="num">Заявок</th><th className="num">Пізніх</th><th className="num">Частка</th><th><span className="sr-only">Позначка</span></th></tr></thead>
            <tbody>
              {[...(r.companies ?? [])].sort((a, b) => (b.cancel_pct ?? 0) - (a.cancel_pct ?? 0)).map((c) => (
                <tr key={c.company_id}><td>{c.company}</td><td className="num">{c.submitted}</td><td className="num">{c.late_cancelled}</td><td className="num">{num(c.cancel_pct)}%</td><td className="actions">{c.attention && <Badge tone="danger">Увага</Badge>}</td></tr>
              ))}
            </tbody>
          </Table>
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
      <Panel title={`Перехоплення · ${d.interceptions.length}`} actions={<span className="muted small">час, що звільнився після скасування, зайняв інший бізнес, адміністратор переніс чужу заявку або її передали іншій людині</span>} flush>
        {d.interceptions.length === 0 ? <p className="pad muted">За період перехоплень немає.</p> : (
          <Table>
            <thead><tr><th>Що</th><th>Зал і час</th><th>Звільнив</th><th>Зайняв</th><th className="num">Через, год</th></tr></thead>
            <tbody>
              {d.interceptions.map((x, i) => (
                <tr key={i}>
                  <td>{{ freed_slot: 'Зайняли звільнений час', moved_by_admin: 'Перенесено адміністратором', responsible_changed: 'Передано іншій відповідальній особі' }[x.kind]}</td>
                  <td>{x.room_name ?? '—'}{x.start_at && <span className="sub ab-num">{dm(x.start_at)} {at(x.start_at).split(',')[0]}</span>}{x.at && <span className="sub ab-num">{at(x.at)}</span>}</td>
                  <td>{x.released_by}<span className="sub ab-num">{x.released_number}</span></td>
                  <td>{x.taken_by ?? '—'}{x.taken_number && <span className="sub ab-num">{x.taken_number}</span>}</td>
                  <td className="num">{x.hours_after == null ? '—' : num(x.hours_after, 1)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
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
          <div><dt>Не прийнято вчасно (повідомили адміністратора)</dt><dd className="ab-num">{p.requests_escalated}</dd></div>
          <div><dt>Проблеми від служб</dt><dd className="ab-num">{p.requests_problem}</dd></div>
          <div><dt>Виконано</dt><dd className="ab-num">{p.requests_done}</dd></div>
        </dl>
      </Panel>
      <Panel title="Послуги" flush className="span-all">
        <Table>
          <thead><tr><th>Служба</th><th className="num">Запитів</th><th className="num">Кількість</th></tr></thead>
          <tbody>{(s.by_type ?? []).map((t) => <tr key={t.code}><td>{t.name}</td><td className="num">{t.requests}</td><td className="num">{t.quantity ? num(t.quantity) : '—'}</td></tr>)}</tbody>
        </Table>
        <p className="pad muted small">Порцій кейтерингу: {num(s.catering_portions)}. Заходів у позаробочий час: {s.after_hours_events ?? 0}.</p>
      </Panel>
    </div>
  );
}
