/** Аудиторії: каталог, картка залу, техніка й несправності (docs/20-screens.md, 4.6). */
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call, type S } from '../api/client';
import { can, useMe, useRooms } from '../api/queries';
import { ZONE, at, hm, nowKyiv } from '../lib/format';
import { EQ_STATUS } from '../lib/labels';
import { Badge, Btn, Empty, ErrorNotice, Field, Icon, Notice, PageHead, Panel, Skeleton, Tabs, cx } from '../ui/ui';

const REL: Record<string, string> = {
  part_of: 'Частина залу', contains: 'Складається з', requires: 'Бронюється лише разом з', required_by: 'Потрібен для', blocks: 'Блокує', near: 'Поруч',
};

export function Rooms() {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') === 'equipment' ? 'equipment' : 'rooms';
  const canEq = can(me.data, 'equipment.update_status');
  return (
    <div className="page">
      <PageHead title="Аудиторії" sub="Місткість, техніка, зв'язки залів і правила бронювання." />
      {canEq && <Tabs value={tab} onChange={(v) => setSp(v === 'rooms' ? {} : { tab: v })} tabs={[{ value: 'rooms', label: 'Зали' }, { value: 'equipment', label: 'Техніка і несправності' }]} />}
      {tab === 'rooms' ? <Catalog /> : <EquipmentBoard />}
    </div>
  );
}

function Catalog() {
  const rooms = useRooms();
  const [min, setMin] = useState(0);
  if (rooms.isPending) return <Skeleton rows={8} />;
  if (rooms.error) return <ErrorNotice error={rooms.error} />;
  const list = rooms.data.filter((r) => r.kind === 'bookable' && r.capacity >= min);
  return (
    <>
      <div className="filters">
        <span className="ab-label" id="cap-l">Місткість від</span>
        <div className="ab-choices" role="group" aria-labelledby="cap-l">
          {[0, 20, 40, 80, 150].map((n) => <button key={n} type="button" className="ab-choice" aria-pressed={min === n} onClick={() => setMin(n)}>{n ? `${n}+` : 'будь-яка'}</button>)}
        </div>
      </div>
      <div className="room-cards">
        {list.map((r) => {
          const broken = (r.equipment ?? []).filter((e) => !['working', 'written_off'].includes(e.status));
          return (
            <Link key={r.id} to={`/rooms/${r.id}`} className="room-card">
              {r.photos?.[0] ? <img src={r.photos[0]} alt="" loading="lazy" /> : <div className="room-card__ph"><Icon name="room" size="lg" /></div>}
              <div className="room-card__body">
                <h3>{r.name}</h3>
                <div className="ab-room__facts">
                  <span><Icon name="users" size="sm" />до {r.capacity}</span>
                  {r.area_m2 && <span>{r.area_m2} м²</span>}
                  {r.floor != null && <span>{r.floor} поверх</span>}
                </div>
                <div className="row gap-1 wrap">
                  {r.has_auto_confirm_rule && <Badge tone="success" icon="check-circle">Без погодження</Badge>}
                  {r.status === 'maintenance' && <Badge tone="warning" icon="settings">Обслуговування</Badge>}
                  {broken.length > 0 && <Badge tone="warning" icon="warning">{broken.length === 1 ? broken[0].name : `${broken.length} несправності`}</Badge>}
                  {(r.max_parallel ?? 1) > 1 && <Badge tone="plain">до {r.max_parallel} заходів разом</Badge>}
                  {r.relations?.some((x) => x.kind === 'requires') && <Badge tone="plain">лише з {r.relations.find((x) => x.kind === 'requires')?.room_name}</Badge>}
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </>
  );
}

export function RoomCard() {
  const { id = '' } = useParams();
  const me = useMe();
  const qc = useQueryClient();
  const room = useQuery({ queryKey: ['room', id], queryFn: () => call(api.GET('/rooms/{id}', { params: { path: { id } } })) });
  const from = nowKyiv().startOf('day');
  const week = useQuery({
    queryKey: ['calendar', 'room', id, from.toISO()],
    queryFn: () => call(api.GET('/calendar', { params: { query: { from: from.toUTC().toISO()!, to: from.plus({ days: 7 }).toUTC().toISO()!, room_ids: id } } })),
  });
  const canBook = can(me.data, 'booking.create.any') || can(me.data, 'booking.create.own_company');
  const manage = can(me.data, 'rooms.manage');
  if (room.isPending) return <div className="page"><Skeleton rows={8} /></div>;
  if (room.error) return <div className="page"><ErrorNotice error={room.error} /></div>;
  const r = room.data;
  const evs = (week.data?.events ?? []).filter((e) => e.room_id === id);
  const via = (week.data?.blocked_via ?? []).filter((v) => v.room_id === id);
  return (
    <div className="page">
      <nav className="crumbs" aria-label="Шлях"><Link to="/rooms">Аудиторії</Link><Icon name="chevron-right" size="sm" /><span>{r.name}</span></nav>
      <PageHead title={r.name} sub={[`до ${r.capacity} учасників`, r.area_m2 && `${r.area_m2} м²`, r.floor != null && `${r.floor} поверх`].filter(Boolean).join(' · ')}
        actions={canBook && r.kind === 'bookable' && <Link className="ab-btn ab-btn--primary" to={`/new?room=${r.id}`}>Забронювати</Link>} />
      {r.status === 'maintenance' && <Notice tone="warning" title="Зал на обслуговуванні">{r.maintenance?.note}{r.maintenance?.to && ` До ${at(r.maintenance.to)}.`}</Notice>}
      <div className="card-grid">
        <div className="stack">
          {r.photos?.length ? <div className="gallery">{r.photos.slice(0, 3).map((p) => <img key={p} src={p} alt={r.name} loading="lazy" />)}</div> : null}
          {r.description && <Panel title="Про зал"><p className="prose">{r.description}</p></Panel>}
          <Panel title="Найближчі 7 днів" flush>
            {week.isPending ? <div className="pad"><Skeleton rows={3} /></div> : evs.length + via.length === 0 ? <p className="pad muted">Зал вільний увесь тиждень.</p> : (
              <table className="ab-table">
                <thead><tr><th>День</th><th>Час</th><th>Захід</th></tr></thead>
                <tbody>
                  {evs.map((e) => (
                    <tr key={e.slot_id}>
                      <td className="ab-num">{DateTime.fromISO(e.start_at).setZone(ZONE).setLocale('uk').toFormat('ccc dd.MM')}</td>
                      <td className="ab-num">{hm(e.start_at)}–{hm(e.end_at)}</td>
                      <td>{e.visibility === 'busy' ? <span className="muted">Зайнято</span> : e.visibility === 'full' && e.booking_id ? <Link to={`/bookings/${e.booking_id}`}>{e.title}</Link> : e.title}{e.company_short_name && <span className="sub">{e.company_short_name}</span>}</td>
                    </tr>
                  ))}
                  {via.map((v, i) => (
                    <tr key={`v${i}`}><td className="ab-num">{DateTime.fromISO(v.blocked_from!).setZone(ZONE).setLocale('uk').toFormat('ccc dd.MM')}</td><td className="ab-num">{hm(v.blocked_from)}–{hm(v.blocked_to)}</td><td className="muted">зайнято через {v.through_room_name}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </div>
        <div className="stack">
          <Panel title="Правила залу">
            <dl className="facts">
              <div><dt>Буфер на підготовку</dt><dd>{r.buffer_before_min ?? 30} хв до і {r.buffer_after_min ?? 30} хв після</dd></div>
              {(r.max_parallel ?? 1) > 1 && <div><dt>Одночасно</dt><dd>до {r.max_parallel} заходів, разом до {r.capacity} людей</dd></div>}
              <div><dt>Погодження</dt><dd>{r.has_auto_confirm_rule ? 'не потрібне: діє правило «без погодження»' : 'потрібне'}</dd></div>
              {r.relations?.filter((x) => x.kind !== 'near').map((x, i) => <div key={i}><dt>{REL[x.kind!]}</dt><dd><Link to={`/rooms/${x.room_id}`}>{x.room_name}</Link>{x.note && <span className="muted"> · {x.note}</span>}</dd></div>)}
            </dl>
          </Panel>
          {!!r.layouts?.length && (
            <Panel title="Розстановки" flush>
              <table className="ab-table">
                <tbody>{r.layouts.map((l) => <tr key={l.layout_type}><td>{l.name}{l.is_default && <span className="sub">за замовчуванням</span>}</td><td className="num">до {l.capacity}</td></tr>)}</tbody>
              </table>
            </Panel>
          )}
          <Panel title="Техніка" flush>
            {!r.equipment?.length ? <p className="pad muted">Стаціонарної техніки немає, можна замовити переносну.</p> : (
              <table className="ab-table">
                <tbody>{r.equipment.map((e) => <EquipRow key={e.id} e={e} editable={can(me.data, 'equipment.update_status')} onDone={() => qc.invalidateQueries({ queryKey: ['room', id] })} />)}</tbody>
              </table>
            )}
          </Panel>
          {manage && <Maintenance r={r} onDone={() => { qc.invalidateQueries({ queryKey: ['room', id] }); qc.invalidateQueries({ queryKey: ['rooms'] }); }} />}
        </div>
      </div>
    </div>
  );
}

function eqTone(s: S['EquipmentStatus']) { return s === 'working' ? 'success' : s === 'written_off' ? 'plain' : 'warning'; }

function EquipRow({ e, editable, onDone }: { e: S['EquipmentItem']; editable: boolean; onDone: () => void }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (status: S['EquipmentStatus']) => call(api.PATCH('/equipment/{id}', { params: { path: { id: e.id } }, body: { status } })),
    onSuccess: () => { onDone(); qc.invalidateQueries({ queryKey: ['equipment'] }); qc.invalidateQueries({ queryKey: ['today'] }); },
  });
  return (
    <tr>
      <td>{e.name}{e.inventory_no && <span className="sub ab-num">інв. {e.inventory_no}</span>}{e.status_note && <span className="sub">{e.status_note}</span>}</td>
      <td className="actions">
        {editable ? (
          <label className={cx('ab-input', 'eq-select', `eq-select--${eqTone(e.status)}`)}>
            <span className="sr-only">Стан: {e.name}</span>
            <select value={e.status} disabled={m.isPending} onChange={(ev) => m.mutate(ev.target.value as S['EquipmentStatus'])}>
              {Object.entries(EQ_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        ) : <Badge tone={eqTone(e.status)}>{EQ_STATUS[e.status]}</Badge>}
      </td>
    </tr>
  );
}

function Maintenance({ r, onDone }: { r: S['Room']; onDone: () => void }) {
  const [from, setFrom] = useState(nowKyiv().toISODate()!);
  const [to, setTo] = useState(nowKyiv().plus({ days: 1 }).toISODate()!);
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: (on: boolean) => call(api.PATCH('/rooms/{id}', { params: { path: { id: r.id } }, body: on
      ? { status: 'maintenance', maintenance_from: DateTime.fromISO(from, { zone: ZONE }).toUTC().toISO(), maintenance_to: DateTime.fromISO(to, { zone: ZONE }).endOf('day').toUTC().toISO(), maintenance_note: note || null }
      : { status: 'available', maintenance_from: null, maintenance_to: null, maintenance_note: null } })),
    onSuccess: onDone,
  });
  return (
    <Panel title="Обслуговування залу">
      {r.status === 'maintenance' ? (
        <Btn busy={m.isPending} onClick={() => m.mutate(false)}>Повернути зал у роботу</Btn>
      ) : (
        <div className="stack stack--tight">
          <p className="muted small">На цей час зал не можна буде забронювати. Наявні заходи в цьому часі покажуть конфлікт.</p>
          <div className="form-grid">
            <Field label="З">{(id) => <div className="ab-input"><input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>}</Field>
            <Field label="По">{(id) => <div className="ab-input"><input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>}</Field>
            <Field label="Що відбувається" opt className="span-2">{(id) => <div className="ab-input"><input id={id} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Наприклад: заміна проєктора" /></div>}</Field>
          </div>
          <div><Btn busy={m.isPending} onClick={() => m.mutate(true)}>Закрити на обслуговування</Btn></div>
        </div>
      )}
      <ErrorNotice error={m.error} />
    </Panel>
  );
}

function EquipmentBoard() {
  const qc = useQueryClient();
  const eq = useQuery({ queryKey: ['equipment'], queryFn: () => call(api.GET('/equipment')) });
  const issues = useQuery({ queryKey: ['issues'], queryFn: () => call(api.GET('/issues', { params: { query: { status: 'new' } } })) });
  const rooms = useRooms();
  const resolve = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'confirmed' | 'rejected' | 'fixed' }) => call(api.POST('/issues/{id}/resolve', { params: { path: { id } }, body: { status } })),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['issues'] }); qc.invalidateQueries({ queryKey: ['equipment'] }); qc.invalidateQueries({ queryKey: ['today'] }); },
  });
  const broken = (eq.data ?? []).filter((e) => !['working', 'written_off'].includes(e.status));
  return (
    <div className="stack">
      <Panel title={`Повідомлення про несправність${issues.data?.length ? ` · ${issues.data.length}` : ''}`} flush>
        {issues.isPending ? <div className="pad"><Skeleton rows={2} /></div> : !issues.data?.length ? <p className="pad muted">Нових повідомлень немає. Їх надсилають з табло біля залу або служби.</p> : (
          <table className="ab-table">
            <thead><tr><th>Зал</th><th>Що</th><th>Коли</th><th /></tr></thead>
            <tbody>
              {issues.data.map((i) => (
                <tr key={i.id}>
                  <td>{i.room_name}</td>
                  <td>{i.equipment_name ?? 'Інше'}{i.comment && <span className="sub">«{i.comment}»</span>}</td>
                  <td className="ab-num">{at(i.created_at)}</td>
                  <td className="actions">
                    <Btn size="sm" onClick={() => resolve.mutate({ id: i.id, status: 'confirmed' })}>Підтвердити</Btn>{' '}
                    <Btn size="sm" kind="ghost" onClick={() => resolve.mutate({ id: i.id, status: 'rejected' })}>Відхилити</Btn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="pad-x"><ErrorNotice error={resolve.error} /></div>
      </Panel>
      <Panel title="Несправна техніка" flush>
        {eq.isPending ? <div className="pad"><Skeleton rows={3} /></div> : broken.length === 0 ? <div className="pad"><Empty title="Уся техніка працює" /></div> : (
          <table className="ab-table">
            <thead><tr><th>Зал</th><th>Техніка</th><th>Стан</th></tr></thead>
            <tbody>{broken.map((e) => (
              <tr key={e.id}><td>{rooms.data?.find((r) => r.id === e.room_id)?.name ?? 'переносна'}</td><td>{e.name}{e.status_note && <span className="sub">{e.status_note}</span>}</td><td><EquipStatusSelect e={e} /></td></tr>
            ))}</tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

function EquipStatusSelect({ e }: { e: S['EquipmentItem'] }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (status: S['EquipmentStatus']) => call(api.PATCH('/equipment/{id}', { params: { path: { id: e.id } }, body: { status } })),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['equipment'] }); qc.invalidateQueries({ queryKey: ['rooms'] }); qc.invalidateQueries({ queryKey: ['today'] }); },
  });
  return (
    <label className={cx('ab-input', 'eq-select', `eq-select--${eqTone(e.status)}`)}>
      <span className="sr-only">Стан: {e.name}</span>
      <select value={e.status} disabled={m.isPending} onChange={(ev) => m.mutate(ev.target.value as S['EquipmentStatus'])}>
        {Object.entries(EQ_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </label>
  );
}
