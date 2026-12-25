/** Зали: каталог, картка залу, техніка й несправності (docs/20-screens.md, 4.6). */
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call, type S } from '../api/client';
import { can, invalidateBookings, useMe, useReference, useRooms } from '../api/queries';
import { wholeIn } from '../features/Admin';
import { useSettings } from '../features/actions';
import { ZONE, at, dm, hm, isoDate, maintenanceState, nowKyiv, plural, quote } from '../lib/format';
import { EQ_STATUS } from '../lib/labels';
import { Badge, Btn, Empty, ErrorNotice, Field, Icon, LoadError, Notice, PageHead, Panel, Skeleton, TabPanel, Table, Tabs, cx } from '../ui/ui';
import { announce, confirmAction } from '../ui/feedback';
import { MAX } from '../lib/limits';

const NB = '\u00A0'; // нерозривний пробіл між числом і одиницею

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
      <PageHead title="Зали" sub="Місткість, техніка, зв'язки залів і правила бронювання." />
      {canEq ? (
        <>
          <Tabs id="rooms" label="Розділи" value={tab} onChange={(v) => setSp(v === 'rooms' ? {} : { tab: v }, { preventScrollReset: true })} tabs={[{ value: 'rooms', label: 'Зали' }, { value: 'equipment', label: 'Техніка і несправності' }]} />
          <TabPanel tabsId="rooms" value={tab}>{tab === 'rooms' ? <Catalog /> : <EquipmentBoard />}</TabPanel>
        </>
      ) : <Catalog />}
    </div>
  );
}

const CAPS = [0, 20, 40, 80, 150];

function Catalog() {
  const rooms = useRooms();
  const me = useMe();
  const manage = can(me.data, 'rooms.manage');
  const [adding, setAdding] = useState(false);
  const hidden = useQuery({ queryKey: ['rooms', 'hidden'], enabled: manage, queryFn: () => call(api.GET('/rooms', { params: { query: { include_offices: true } } })), select: (x) => x.filter((r) => r.kind === 'office') });
  // місткість в адресі: після картки залу «Назад» повертає той самий відбір
  const [sp, setSp] = useSearchParams();
  const min = CAPS.includes(Number(sp.get('cap'))) ? Number(sp.get('cap')) : 0;
  const setMin = (n: number) => { const x = new URLSearchParams(sp); if (n) x.set('cap', String(n)); else x.delete('cap'); setSp(x, { replace: true, preventScrollReset: true }); };
  if (rooms.isPending) return <Skeleton rows={8} />;
  if (!rooms.data) return <LoadError error={rooms.error} title="Зали не завантажились" busy={rooms.isFetching} onRetry={() => { void rooms.refetch(); }} />;
  const list = rooms.data.filter((r) => r.kind === 'bookable' && r.capacity >= min);
  return (
    <>
      <div className="filters">
        <span className="ab-label" id="cap-l">Місткість від</span>
        <div className="ab-choices" role="group" aria-labelledby="cap-l">
          {CAPS.map((n) => <button key={n} type="button" className="ab-choice" aria-pressed={min === n} onClick={() => setMin(n)}>{n ? `${n}+` : 'будь-яка'}</button>)}
        </div>
        {manage && <Btn size="sm" icon="plus" onClick={() => setAdding(true)}>Додати зал</Btn>}
      </div>
      {adding && <NewRoom onCancel={() => setAdding(false)} />}
      {!list.length && <Empty title="Таких залів немає">Зменште місткість у відборі вище.</Empty>}
      <div className="room-cards">
        {list.map((r) => {
          const closed = maintenanceState(r);
          const broken = (r.equipment ?? []).filter((e) => !['working', 'written_off'].includes(e.status));
          return (
            <Link key={r.id} to={`/rooms/${r.id}`} className="room-card">
              {r.photos?.[0] ? <img src={r.photos[0]} alt="" loading="lazy" /> : <div className="room-card__ph"><Icon name="room" size="lg" /></div>}
              <div className="room-card__body">
                <h2>{r.name}</h2>
                <div className="ab-room__facts">
                  <span><Icon name="users" size="sm" />до{NB}{r.capacity}{NB}{plural(r.capacity, 'особи', 'осіб', 'осіб')}</span>
                  {r.area_m2 && <span>{r.area_m2}{NB}м²</span>}
                  {r.floor != null && <span>{r.floor}{NB}поверх</span>}
                </div>
                <div className="row gap-1 wrap">
                  {r.has_auto_confirm_rule && <Badge tone="success" icon="check-circle">Без погодження</Badge>}
                  {closed && <Badge tone="warning" icon="settings">{closed === 'now' ? 'Обслуговування' : `Обслуговування з ${dm(r.maintenance?.from)}`}</Badge>}
                  {broken.length > 0 && <Badge tone="warning" icon="warning">{broken.length === 1 ? `${broken[0].name}: несправність` : `${broken.length}${NB}${plural(broken.length, 'несправність', 'несправності', 'несправностей')}`}</Badge>}
                  {(r.max_parallel ?? 1) > 1 && <Badge tone="plain">до {r.max_parallel} заходів разом</Badge>}
                  {r.relations?.some((x) => x.kind === 'requires') && <Badge tone="plain">лише з {r.relations.find((x) => x.kind === 'requires')?.room_name}</Badge>}
                </div>
              </div>
            </Link>
          );
        })}
      </div>
      {!!hidden.data?.length && (
        <Panel title="Не бронюються">
          <p className="muted small">Ці приміщення бачить лише адміністратор. Повернути зал у бронювання можна в його картці.</p>
          <ul className="plain-list">{hidden.data.map((r) => <li key={r.id}><Link to={`/rooms/${r.id}`}>{r.name}</Link></li>)}</ul>
        </Panel>
      )}
    </>
  );
}

type RoomDraft = { name: string; capacity: string; floor: string; area: string; description: string };
/** Поля залу: ті самі для нового й для наявного (поверх і площу в наявного веде довідник ІТ). */
function RoomFields({ v, put, full }: { v: RoomDraft; put: (p: Partial<RoomDraft>) => void; full: boolean }) {
  return (
    <div className="form-grid">
      <Field label="Назва" req>{(id) => <div className="ab-input"><input id={id} maxLength={100} value={v.name} onChange={(e) => put({ name: e.target.value })} /></div>}</Field>
      <Field label="Місткість, осіб" req error={v.capacity && wholeIn(v.capacity, 1, 1000) == null ? 'Число від 1 до 1000.' : null}>{(id) => <div className="ab-input"><input id={id} inputMode="numeric" value={v.capacity} onChange={(e) => put({ capacity: e.target.value })} /></div>}</Field>
      {full && <>
        <Field label="Поверх" opt error={v.floor.trim() && wholeIn(v.floor, -5, 100) == null ? 'Число від −5 до 100.' : null}>{(id) => <div className="ab-input"><input id={id} value={v.floor} onChange={(e) => put({ floor: e.target.value })} /></div>}</Field>
        <Field label="Площа, м²" opt error={v.area.trim() && !areaOf(v.area) ? 'Число від 1 до 10 000.' : null}>{(id) => <div className="ab-input"><input id={id} inputMode="decimal" value={v.area} onChange={(e) => put({ area: e.target.value })} /></div>}</Field>
      </>}
      <Field label="Опис" opt className="span-2">{(id) => <div className="ab-input ab-input--area"><textarea id={id} maxLength={4000} value={v.description} onChange={(e) => put({ description: e.target.value })} /></div>}</Field>
    </div>
  );
}
const areaOf = (s: string) => { const n = Number(s.replace(',', '.')); return n >= 1 && n <= 10000 ? n : null; };
const goodRoom = (v: RoomDraft) => v.name.trim().length >= 2 && wholeIn(v.capacity, 1, 1000) != null;

function NewRoom({ onCancel }: { onCancel: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [v, setV] = useState<RoomDraft>({ name: '', capacity: '', floor: '', area: '', description: '' });
  const ok = goodRoom(v) && (!v.floor.trim() || wholeIn(v.floor, -5, 100) != null) && (!v.area.trim() || !!areaOf(v.area));
  const m = useMutation({
    mutationFn: () => call(api.POST('/rooms', { body: { name: v.name.trim(), capacity: wholeIn(v.capacity, 1, 1000)!, floor: v.floor.trim() ? wholeIn(v.floor, -5, 100) : null, area_m2: v.area.trim() ? areaOf(v.area) : null, description: v.description.trim() || null } })),
    onSuccess: (r) => { invalidateBookings(qc); announce(`Зал додано: ${r.name}`); nav(`/rooms/${r.id}`); },
  });
  return (
    <Panel title="Новий зал">
      <form className="stack stack--tight" onSubmit={(e) => { e.preventDefault(); if (ok && !m.isPending) m.mutate(); }}>
        <p className="muted small">Зал одразу можна бронювати. Техніку додають у картці залу; розстановки, фото й зв'язки з іншими залами вносить ІТ.</p>
        <RoomFields v={v} put={(p) => setV({ ...v, ...p })} full />
        <ErrorNotice error={m.error} title="Зал не додано" />
        <div className="row gap-2"><Btn type="submit" busy={m.isPending} disabled={!ok}>Додати зал</Btn><Btn kind="ghost" onClick={onCancel}>Не додавати</Btn></div>
      </form>
    </Panel>
  );
}

/** Адміністратор править назву, місткість і опис або прибирає зал із бронювання. */
function EditRoom({ r, onDone }: { r: S['Room']; onDone: () => void }) {
  const [v, setV] = useState<RoomDraft | null>(null);
  const m = useMutation({
    mutationFn: (body: S['RoomPatch']) => call(api.PATCH('/rooms/{id}', { params: { path: { id: r.id } }, body })),
    onSuccess: (_d, b) => { onDone(); setV(null); announce(b.kind === 'office' ? `${r.name}: більше не бронюється` : b.kind ? `${r.name}: знову бронюється` : `Збережено: ${b.name}`); },
  });
  const off = async () => {
    if (await confirmAction({ title: `Прибрати ${quote(r.name)} з бронювання?`, confirm: 'Прибрати з бронювання', danger: true,
      body: <p>У нових заявках зал не пропонуватимуть. Заходи, які вже в ньому стоять, лишаться: за потреби перенесіть їх у «Розміщенні дня». Зал можна повернути.</p> })) m.mutate({ kind: 'office' });
  };
  return (
    <Panel title="Дані залу">
      {v ? (
        <form className="stack stack--tight" onSubmit={(e) => { e.preventDefault(); if (goodRoom(v)) m.mutate({ name: v.name.trim(), capacity: wholeIn(v.capacity, 1, 1000)!, description: v.description.trim() || null }); }}>
          <RoomFields v={v} put={(p) => setV({ ...v, ...p })} full={false} />
          <div className="row gap-2"><Btn type="submit" busy={m.isPending} disabled={!goodRoom(v)}>Зберегти</Btn><Btn kind="ghost" onClick={() => setV(null)}>Не зберігати</Btn></div>
        </form>
      ) : (
        <div className="row gap-2 wrap">
          <Btn size="sm" onClick={() => setV({ name: r.name, capacity: String(r.capacity), floor: '', area: '', description: r.description ?? '' })}>Змінити назву, місткість, опис</Btn>
          {r.kind === 'bookable' ? <Btn size="sm" kind="ghost" busy={m.isPending} onClick={() => { void off(); }}>Прибрати з бронювання</Btn> : <Btn size="sm" busy={m.isPending} onClick={() => m.mutate({ kind: 'bookable' })}>Повернути в бронювання</Btn>}
        </div>
      )}
      <ErrorNotice error={m.error} title="Зал не змінено" />
    </Panel>
  );
}

const NEW_TYPE = '+';
/** Нова одиниця техніки: у залі або переносна (`room` немає). */
function AddEquipment({ room, onDone }: { room?: S['Room']; onDone: () => void }) {
  const ref = useReference();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState('');
  const [name, setName] = useState('');
  const [no, setNo] = useState('');
  const m = useMutation({
    mutationFn: () => call(api.POST('/equipment', { body: { ...(type === NEW_TYPE ? { type_name: name.trim() } : { type_id: type }), room_id: room?.id ?? null, inventory_no: no.trim() || null } })),
    onSuccess: (e) => { announce(`Додано: ${e.name}`); setOpen(false); setType(''); setName(''); setNo(''); onDone(); },
  });
  const ok = type && (type !== NEW_TYPE || name.trim().length > 1);
  if (!open) return <div className="pad"><Btn size="sm" icon="plus" onClick={() => setOpen(true)}>{room ? 'Додати техніку' : 'Додати переносну техніку'}</Btn></div>;
  return (
    <form className="pad stack stack--tight" onSubmit={(e) => { e.preventDefault(); if (ok && !m.isPending) m.mutate(); }}>
      <div className="form-grid">
        <Field label="Вид техніки" req>{(id) => <div className="ab-input"><select id={id} value={type} onChange={(e) => setType(e.target.value)}><option value="">Оберіть</option>{ref.data?.equipment_types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}<option value={NEW_TYPE}>Інший, вписати назву</option></select><Icon name="chevron-down" size="sm" /></div>}</Field>
        {type === NEW_TYPE && <Field label="Назва" req>{(id) => <div className="ab-input"><input id={id} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></div>}</Field>}
        <Field label="Інвентарний номер" opt>{(id) => <div className="ab-input"><input id={id} maxLength={60} value={no} onChange={(e) => setNo(e.target.value)} /></div>}</Field>
      </div>
      <ErrorNotice error={m.error} title="Техніку не додано" />
      <div className="row gap-2"><Btn type="submit" size="sm" busy={m.isPending} disabled={!ok}>Додати</Btn><Btn size="sm" kind="ghost" onClick={() => setOpen(false)}>Не додавати</Btn></div>
    </form>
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
  const settings = useSettings();
  if (room.isPending) return <div className="page"><Skeleton rows={8} /></div>;
  if (!room.data) return <div className="page"><LoadError error={room.error} title="Не вдалося відкрити картку залу" busy={room.isFetching} onRetry={() => { void room.refetch(); }} /><div><Link className="ab-btn" to="/rooms">До залів</Link></div></div>;
  const r = room.data;
  const closed = maintenanceState(r);
  const evs = (week.data?.events ?? []).filter((e) => e.room_id === id);
  const via = (week.data?.blocked_via ?? []).filter((v) => v.room_id === id);
  return (
    <div className="page">
      <nav className="crumbs" aria-label="Шлях"><Link to="/rooms">Зали</Link><Icon name="chevron-right" size="sm" /><span>{r.name}</span></nav>
      <PageHead title={r.name} sub={[`до${NB}${r.capacity}${NB}${plural(r.capacity, 'особи', 'осіб', 'осіб')}`, r.area_m2 && `${r.area_m2}${NB}м²`, r.floor != null && `${r.floor}${NB}поверх`].filter(Boolean).join(' · ')}
        actions={canBook && r.kind === 'bookable' && <Link className="ab-btn ab-btn--primary" to={`/new?room=${r.id}`}>Забронювати</Link>} />
      {closed && (
        <Notice tone="warning" title={closed === 'now' ? 'Зал на обслуговуванні' : `Зал закриють на обслуговування з ${dm(r.maintenance?.from)}`}>
          {r.maintenance?.note}{r.maintenance?.to && ` До ${at(r.maintenance.to)}.`}
        </Notice>
      )}
      <div className="card-grid">
        <div className="stack">
          {r.photos?.length ? <div className="gallery">{r.photos.slice(0, 3).map((p) => <img key={p} src={p} alt={r.name} loading="lazy" />)}</div> : null}
          {r.description && <Panel title="Про зал"><p className="prose">{r.description}</p></Panel>}
          <Panel title="Найближчі 7 днів" flush>
            {week.isPending ? <div className="pad"><Skeleton rows={3} /></div> : !week.data ? <div className="pad"><LoadError error={week.error} title="Зайнятість не завантажилась" busy={week.isFetching} onRetry={() => { void week.refetch(); }} /></div> : evs.length + via.length === 0 ? <p className="pad muted">Зал вільний увесь тиждень.</p> : (
              <Table>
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
                    <tr key={`v${i}`}><td className="ab-num">{DateTime.fromISO(v.blocked_from!).setZone(ZONE).setLocale('uk').toFormat('ccc dd.MM')}</td><td className="ab-num">{hm(v.blocked_from)}–{hm(v.blocked_to)}</td><td className="muted">зайнято: заброньовано пов'язаний зал {v.through_room_name}</td></tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Panel>
        </div>
        <div className="stack">
          <Panel title="Правила залу">
            <dl className="facts">
              <div><dt>Буфер на підготовку</dt><dd>{r.buffer_before_min ?? settings.data?.buffer_before_default_min ?? 30} хв до і {r.buffer_after_min ?? settings.data?.buffer_after_default_min ?? 30} хв після</dd></div>
              {(r.max_parallel ?? 1) > 1 && <div><dt>Одночасно</dt><dd>до {r.max_parallel} заходів, разом до{NB}{r.capacity}{NB}осіб</dd></div>}
              <div><dt>Погодження</dt><dd>{r.has_auto_confirm_rule ? 'не потрібне: діє правило «без погодження»' : 'потрібне'}</dd></div>
              {r.relations?.filter((x) => x.kind !== 'near').map((x, i) => <div key={i}><dt>{REL[x.kind!]}</dt><dd><Link to={`/rooms/${x.room_id}`}>{x.room_name}</Link>{x.note && <span className="muted"> · {x.note}</span>}</dd></div>)}
            </dl>
          </Panel>
          {!!r.layouts?.length && (
            <Panel title="Розстановки" flush>
              <Table>
                <tbody>{r.layouts.map((l) => <tr key={l.layout_type}><td>{l.name}{l.is_default && <span className="sub">за замовчуванням</span>}</td><td className="num">до{NB}{l.capacity}{NB}осіб</td></tr>)}</tbody>
              </Table>
            </Panel>
          )}
          <Panel title="Техніка" flush>
            {!r.equipment?.length ? <p className="pad muted">Стаціонарної техніки немає, можна замовити переносну.</p> : (
              <Table>
                <tbody>{r.equipment.map((e) => <EquipRow key={e.id} e={e} editable={can(me.data, 'equipment.update_status')} onDone={() => qc.invalidateQueries({ queryKey: ['room', id] })} />)}</tbody>
              </Table>
            )}
            {manage && <AddEquipment room={r} onDone={() => { invalidateBookings(qc); qc.invalidateQueries({ queryKey: ['reference'] }); qc.invalidateQueries({ queryKey: ['equipment'] }); }} />}
          </Panel>
          {manage && <EditRoom r={r} onDone={() => invalidateBookings(qc)} />}
          {manage && <Maintenance r={r} onDone={() => invalidateBookings(qc)} />}
        </div>
      </div>
    </div>
  );
}

function eqTone(s: S['EquipmentStatus']) { return s === 'working' ? 'success' : s === 'written_off' ? 'plain' : 'warning'; }

function EquipRow({ e, editable, onDone }: { e: S['EquipmentItem']; editable: boolean; onDone: () => void }) {
  return (
    <tr>
      <td>{e.name}{e.inventory_no && <span className="sub ab-num">Інвентарний номер {e.inventory_no}</span>}{e.status_note && <span className="sub">{e.status_note}</span>}</td>
      <td className="eq-cell">
        {editable ? <EquipStatusSelect e={e} onDone={onDone} /> : <Badge tone={eqTone(e.status)}>{EQ_STATUS[e.status]}</Badge>}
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
    onSuccess: (d, on) => { onDone(); setHit(on ? d.affected_events ?? [] : []); announce(on ? `${r.name}: зал закрито на обслуговування` : `${r.name}: зал знову в роботі`); },
  });
  const [hit, setHit] = useState<S['RoomConflict'][]>([]); // заходи, що опинились у закритому залі
  const badRange = !from || !to || to < from;
  const close = async () => {
    if (await confirmAction({ title: `Закрити ${quote(r.name)} на обслуговування?`, confirm: 'Закрити зал', danger: true,
      body: <p>З {dm(DateTime.fromISO(from, { zone: ZONE }).toUTC().toISO())} до {dm(DateTime.fromISO(to, { zone: ZONE }).toUTC().toISO())} зал і пов'язані з ним не можна буде бронювати. Заходи, що вже там стоять, самі не перенесуться: ми покажемо їх перелік, а замовників треба попередити.</p> })) m.mutate(true);
  };
  return (
    <Panel title="Обслуговування залу">
      {hit.length > 0 && (
        <Notice tone="danger" live title={`${hit.length} ${plural(hit.length, 'захід треба перенести', 'заходи треба перенести', 'заходів треба перенести')}`}>
          <ul className="plain-list">{hit.map((x) => <li key={`${x.booking_id}-${x.start_at}`}><Link to={`/bookings/${x.booking_id}`}>{x.title}</Link>, {x.room_name}, {at(x.start_at)} · <Link to={`/placement?date=${isoDate(x.start_at)}`}>розміщення дня</Link></li>)}</ul>
        </Notice>
      )}
      {r.status === 'maintenance' ? (
        <Btn busy={m.isPending} onClick={() => m.mutate(false)}>Повернути зал у роботу</Btn>
      ) : (
        <form className="stack stack--tight" onSubmit={(e) => { e.preventDefault(); if (!badRange) void close(); }}>
          <p className="muted small">На цей час зал не можна буде забронювати. Заходи, що вже стоять на цей час, ми покажемо тут і на екрані «Сьогодні».</p>
          <div className="form-grid">
            <Field label="З">{(id) => <div className="ab-input"><input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>}</Field>
            <Field label="По" error={badRange ? 'Вкажіть обидві дати: кінець не раніше за початок' : null}>{(id) => <div className={cx('ab-input', badRange && 'ab-input--invalid')}><input id={id} type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></div>}</Field>
            <Field label="Що відбувається" opt className="span-2">{(id) => <div className="ab-input"><input id={id} maxLength={MAX.text} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Наприклад: заміна проєктора" /></div>}</Field>
          </div>
          <div><Btn type="submit" busy={m.isPending} disabled={badRange}>Закрити на обслуговування</Btn></div>
        </form>
      )}
      <ErrorNotice error={m.error} />
    </Panel>
  );
}

function EquipmentBoard() {
  const me = useMe();
  const qc = useQueryClient();
  const eq = useQuery({ queryKey: ['equipment'], queryFn: () => call(api.GET('/equipment')) });
  const issues = useQuery({ queryKey: ['issues'], queryFn: () => call(api.GET('/issues', { params: { query: { status: 'new' } } })) });
  const rooms = useRooms();
  const resolve = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'confirmed' | 'rejected' | 'fixed'; what: string }) => call(api.POST('/issues/{id}/resolve', { params: { path: { id } }, body: { status } })),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ['issues'] }); qc.invalidateQueries({ queryKey: ['equipment'] }); qc.invalidateQueries({ queryKey: ['today'] });
      announce(v.status === 'confirmed' ? `Несправність підтверджено: ${v.what}` : `Повідомлення відхилено: ${v.what}`);
    },
  });
  const reject = async (i: { id: string; room_name?: string; equipment_name?: string | null }) => {
    const what = `${i.equipment_name ?? 'Інше'}, ${i.room_name ?? ''}`;
    if (await confirmAction({ title: 'Відхилити повідомлення?', body: `${quote(what)}: повідомлення зникне зі списку, стан техніки не зміниться.`, confirm: 'Відхилити повідомлення', danger: true }))
      resolve.mutate({ id: i.id, status: 'rejected', what });
  };
  const broken = (eq.data ?? []).filter((e) => !['working', 'written_off'].includes(e.status));
  return (
    <div className="stack">
      <Panel title={`Повідомлення про несправність${issues.data?.length ? ` · ${issues.data.length}` : ''}`} flush>
        {issues.isPending ? <div className="pad"><Skeleton rows={2} /></div> : !issues.data ? <div className="pad"><LoadError error={issues.error} busy={issues.isFetching} onRetry={() => { void issues.refetch(); }} /></div> : !issues.data.length ? <p className="pad muted">Нових повідомлень немає. Їх надсилають з табло біля залу або служби.</p> : (
          <Table className="stack-table">
            <thead><tr><th>Зал</th><th>Що</th><th>Коли</th><th><span className="sr-only">Дії</span></th></tr></thead>
            <tbody>
              {issues.data.map((i) => (
                <tr key={i.id}>
                  <td>{i.room_name}</td>
                  <td>{i.equipment_name ?? 'Інше'}{i.comment && <span className="sub">{quote(i.comment)}</span>}</td>
                  <td className="ab-num">{at(i.created_at)}</td>
                  <td className="actions">
                    <Btn size="sm" aria-label={`Підтвердити несправність: ${i.equipment_name ?? 'Інше'}, ${i.room_name}`} onClick={() => resolve.mutate({ id: i.id, status: 'confirmed', what: `${i.equipment_name ?? 'Інше'}, ${i.room_name}` })}>Підтвердити</Btn>{' '}
                    <Btn size="sm" kind="ghost" aria-label={`Відхилити повідомлення: ${i.equipment_name ?? 'Інше'}, ${i.room_name}`} onClick={() => reject(i)}>Відхилити</Btn>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <div className="pad-x"><ErrorNotice error={resolve.error} /></div>
      </Panel>
      <Panel title="Несправна техніка" flush>
        {eq.isPending ? <div className="pad"><Skeleton rows={3} /></div> : !eq.data ? <div className="pad"><LoadError error={eq.error} title="Перелік техніки не завантажився" busy={eq.isFetching} onRetry={() => { void eq.refetch(); }} /></div> : broken.length === 0 ? <div className="pad"><Empty title="Уся техніка працює" /></div> : (
          <Table className="stack-table">
            <thead><tr><th>Зал</th><th>Техніка</th><th>Стан</th></tr></thead>
            <tbody>{broken.map((e) => (
              <tr key={e.id}><td>{rooms.data?.find((r) => r.id === e.room_id)?.name ?? 'переносна'}</td><td>{e.name}{e.status_note && <span className="sub">{e.status_note}</span>}</td><td><EquipStatusSelect e={e} /></td></tr>
            ))}</tbody>
          </Table>
        )}
        {can(me.data, 'rooms.manage') && <AddEquipment onDone={() => { qc.invalidateQueries({ queryKey: ['equipment'] }); qc.invalidateQueries({ queryKey: ['reference'] }); }} />}
      </Panel>
    </div>
  );
}

/**
 * Стан техніки: вибір у списку лише чернетка, записується кнопкою «Зберегти».
 * Раніше стан змінювався одразу, а на Windows стрілки на закритому списку перебирали стани по одному.
 */
function EquipStatusSelect({ e, onDone }: { e: S['EquipmentItem']; onDone?: () => void }) {
  const qc = useQueryClient();
  // null — вибору ще немає: показуємо те, що в базі, навіть якщо стан щойно змінили в іншому місці
  const [picked, setPicked] = useState<S['EquipmentStatus'] | null>(null);
  const draft = picked ?? e.status;
  const m = useMutation({
    mutationFn: (status: S['EquipmentStatus']) => call(api.PATCH('/equipment/{id}', { params: { path: { id: e.id } }, body: { status } })),
    onSuccess: async (_d, status) => {
      announce(`${e.name}: ${EQ_STATUS[status].toLowerCase()}`);
      onDone?.();
      qc.invalidateQueries({ queryKey: ['rooms'] }); qc.invalidateQueries({ queryKey: ['today'] });
      // вибір прибираємо, коли свіжі дані вже тут, щоб список не блимнув старим станом
      await Promise.all([qc.invalidateQueries({ queryKey: ['equipment'] }), qc.invalidateQueries({ queryKey: ['room', e.room_id] })]);
      setPicked(null);
    },
  });
  const changed = draft !== e.status;
  return (
    <div className="eq-edit">
      <label className={cx('ab-input', 'eq-select', `eq-select--${eqTone(draft)}`)}>
        <span className="sr-only">Стан: {e.name}</span>
        <select value={draft} onChange={(ev) => setPicked(ev.target.value as S['EquipmentStatus'])}>
          {Object.entries(EQ_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <Icon name="chevron-down" size="sm" />
      </label>
      {changed && (
        <span className="row gap-1">
          <Btn size="sm" busy={m.isPending} onClick={() => m.mutate(draft)}>Зберегти</Btn>
          <Btn size="sm" kind="ghost" onClick={() => setPicked(null)}>Скасувати зміну</Btn>
        </span>
      )}
      <ErrorNotice error={m.error} />
    </div>
  );
}
