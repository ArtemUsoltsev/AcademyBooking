/** Крок 2 майстра: дні, час і підбір залу. */
import { Fragment, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call, type S } from '../../api/client';
import { moveServings } from '../../lib/servings';
import { useWorkdays } from '../../lib/workdays';
import { useSettings } from '../actions';
import { ZONE, closedDuring, dm, hm, isoDate, nowKyiv, people, plural, quote, smooth, toIso } from '../../lib/format';
import { Btn, Field, Icon, LoadError, Notice, Panel, cx } from '../../ui/ui';
import { MAX } from '../../lib/limits';
import { type Slot, ANY_ROOM, itemId, type Form, toMin, fromMin, TIMES, BUFFERS, lastDay, goodDate } from './form';

export function StepWhen({ form, upd, rooms, refd, active, setActive, pickRef, timeErrs, roomErrs, check, checking, excludeId, mode, admin }: {
  form: Form; upd: (p: Partial<Form>) => void; rooms: S['Room'][]; refd: S['Reference']; active: number; setActive: (n: number) => void; pickRef: RefObject<HTMLHeadingElement | null>;
  timeErrs: (string | null)[]; roomErrs: (string | null)[]; check?: S['CheckResult']; checking: boolean; excludeId?: string; mode: string; admin: boolean;
}) {
  const work = useWorkdays();
  const settings = useSettings();
  const idx = Math.min(active, form.slots.length - 1);
  const slot = form.slots[idx];
  // Зміна полів дня перемикає підбір залу на цей день — так само для миші й клавіатури.
  const setSlot = (i: number, p: Partial<Slot>) => {
    setDays(form.slots.map((s, k) => (k === i ? { ...s, ...p } : s)));
    setActive(i);
  };
  // день перенесли чи прибрали — послуги, призначені на нього, йдуть за ним
  const rowDates = (slots: Slot[]) => slots.map((s) => (goodDate(s.date) ? s.date : ''));
  const setDays = (slots: Slot[], dropped = -1) => upd({ slots, items: moveServings(form.items, rowDates(form.slots), rowDates(slots), itemId, dropped) });
  // Новий початок зсуває кінець на ту саму тривалість заходу («14:00–13:00» не буває).
  const setStart = (i: number, start: string) => {
    const s = form.slots[i];
    const len = toMin(s.end) - toMin(s.start);
    const last = toMin(TIMES[TIMES.length - 1]);
    setSlot(i, { start, end: fromMin(Math.min(last, toMin(start) + (len > 0 ? len : 180))) });
  };
  const pickDay = (i: number) => { setActive(i); requestAnimationFrame(() => { pickRef.current?.focus(); pickRef.current?.scrollIntoView({ block: 'start', behavior: smooth() }); }); };
  const dropDay = (i: number) => {
    setDays(form.slots.filter((_, k) => k !== i), i);
    setActive(0);
    // кнопка зникла разом з днем: фокус — на дату сусіднього дня, а не на початок сторінки
    requestAnimationFrame(() => document.querySelectorAll<HTMLInputElement>('.slot input[type="date"]')[Math.max(0, i - 1)]?.focus());
  };
  const addDay = () => {
    const last = form.slots[form.slots.length - 1];
    const from = goodDate(last.date) ? DateTime.fromISO(last.date) : nowKyiv();
    const d = work.nearest(from.plus({ days: 1 })).toISODate()!;
    setDays([...form.slots, { ...last, date: d }]);
    setActive(form.slots.length);
  };
  const today = nowKyiv().toISODate()!;
  const many = form.slots.length > 1;
  // «Бажано зберегти саме цей зал» не пропонуємо, якщо зал у цей час уже зайнятий.
  const busy = (check?.violations ?? []).some((v) => v.resolvable);
  const zoneRooms = new Set((refd.catering_zones ?? []).map((z) => z.room_id).filter(Boolean) as string[]);
  return (
    <div className="wizard-body">
      <Panel title="Дати і час" actions={<Btn size="sm" icon="plus" onClick={addDay}>Додати день</Btn>}>
        <div className="slots">
          {form.slots.map((s, i) => {
            const v = (check?.violations ?? []).filter((x) => x.slot_index === i && !(x.code === 'ROOM_UNASSIGNED' && s.room_id === ANY_ROOM));
            const room = rooms.find((r) => r.id === s.room_id);
            const err = timeErrs[i] ?? roomErrs[i];
            return (
              <div key={i} className={cx('slot', i === idx && many && 'is-active')} onClick={() => setActive(i)}>
                <div className="slot__fields">
                  <span className="slot__n ab-num" aria-hidden>{i + 1}</span>
                  <label className={cx('ab-input', !goodDate(s.date) && 'ab-input--invalid')}><span className="sr-only">День {i + 1}, дата</span><input type="date" aria-invalid={!goodDate(s.date) || undefined} aria-describedby={!goodDate(s.date) ? `slot-err-${i}` : undefined} min={today} max={lastDay()} value={s.date} onChange={(e) => setSlot(i, { date: e.target.value })} /></label>
                  <label className="ab-input"><span className="sr-only">День {i + 1}, початок</span><select value={s.start} onChange={(e) => setStart(i, e.target.value)}>{TIMES.map((t) => <option key={t}>{t}</option>)}</select></label>
                  <span aria-hidden>–</span>
                  <label className={cx('ab-input', timeErrs[i] && goodDate(s.date) && 'ab-input--invalid')}><span className="sr-only">День {i + 1}, кінець</span>
                    <select value={s.end} onChange={(e) => setSlot(i, { end: e.target.value })} aria-invalid={(!!timeErrs[i] && goodDate(s.date)) || undefined} aria-describedby={err ? `slot-err-${i}` : undefined}>{TIMES.map((t) => <option key={t}>{t}</option>)}</select>
                  </label>
                  <span className={cx('slot__room', !room && 'muted')}>{s.room_id === ANY_ROOM ? 'зал підбере адміністратор' : room ? room.name : 'зал не обрано'}</span>
                  {many && (
                    <Btn size="sm" kind={i === idx ? 'dark' : undefined} className="slot__pick" aria-pressed={i === idx} onClick={(e) => { e.stopPropagation(); pickDay(i); }}>
                      Обрати зал для дня {i + 1}
                    </Btn>
                  )}
                  {many && <button type="button" className="ab-iconbtn" aria-label={`Прибрати день ${i + 1}`} onClick={(e) => { e.stopPropagation(); dropDay(i); }}><Icon name="x" size="sm" /></button>}
                </div>
                {err && <span className="ab-error" id={`slot-err-${i}`}><Icon name="x-circle" size="sm" />{err}</span>}
                {s.room_id === ANY_ROOM && <span className="slot__info"><Icon name="info" size="sm" />Зал підбере адміністратор під {people(form.participants)}.</span>}
                <SlotViolations v={v} onTime={(t) => setSlot(i, { date: isoDate(t.start_at!), start: hm(t.start_at), end: hm(t.end_at) })} onRoom={(r) => setSlot(i, { room_id: r })} />
              </div>
            );
          })}
        </div>
        {form.slots.some((s) => s.room_id && s.room_id !== ANY_ROOM) && !busy && (
          <label className="keep">
            <input type="checkbox" checked={form.room_keep} onChange={(e) => upd({ room_keep: e.target.checked })} />
            <span><b>Бажано зберегти саме цей зал</b><small>Без позначки адміністратор може перенести захід в інший зал, де вистачить місця, щоб розмістити всі групи дня. Про перенесення ви отримаєте лист.</small></span>
          </label>
        )}
        {busy && mode === 'change' && (
          <Notice tone="warning" title="Зал у цей час уже зайнятий">Погоджену заявку на зайнятий час перенести не можна. Оберіть вільний зал чи час або зателефонуйте адміністратору.</Notice>
        )}
        {busy && mode !== 'change' && (
          <Notice tone="info" icon="info" title="Зал у цей час уже зайнятий">Краще обрати вільний варіант поруч. Заявку можна надіслати й так: адміністратор розведе заходи — запропонує вам інший зал чи час або перенесе інший захід.</Notice>
        )}
        {check?.after_hours && <Notice tone="info" icon="clock" title="Захід виходить за робочий час">Охорону і чергового на цей час замовить адміністратор: ви побачите це в заявці.</Notice>}
        <Extension form={form} upd={upd} admin={admin} usual={settings.data?.buffer_before_default_min} />
        <p className="muted small" aria-live="polite">{checking ? 'Перевіряємо зали і час…' : ''}</p>
      </Panel>
      {slot && goodDate(slot.date) && <RoomPicker slot={slot} idx={idx} many={many} form={form} rooms={rooms} zoneRooms={zoneRooms} excludeId={excludeId} headingRef={pickRef} onPick={(room_id) => setSlot(idx, { room_id })}
        onAddRequired={(room_id) => { upd({ slots: [...form.slots, { ...slot, room_id }] }); }} />}
    </div>
  );
}

/** Продовжений час на підготовку [ТЗ 2.4]: замовник просить, адміністратор погоджує разом із заявкою. */
function Extension({ form, upd, admin, usual }: { form: Form; upd: (p: Partial<Form>) => void; admin: boolean; usual?: number }) {
  const options = [...new Set([...(admin ? [-30, -15] : []), ...BUFFERS, form.buffer])].sort((a, b) => a - b);
  return (
    <div className="form-grid ext-row">
      <Field label="Додатковий час на підготовку залу" hint={`Звичайний буфер${usual ? ` — ${usual} хв до і після заходу` : ' до і після заходу'} діє завжди.${admin ? '' : ' Довший погоджує адміністратор разом із заявкою.'}`}>
        {(id) => (
          <div className="ab-input field-narrow"><select id={id} value={form.buffer} onChange={(e) => upd({ buffer: Number(e.target.value) })}>
            {options.map((n) => <option key={n} value={n}>{n === 0 ? 'не потрібен' : `${n > 0 ? 'ще ' : 'менше на '}${Math.abs(n)} хв`}</option>)}
          </select><Icon name="chevron-down" size="sm" /></div>
        )}
      </Field>
      {form.buffer !== 0 && (
        <Field label="Навіщо" opt>
          {(id) => <div className="ab-input"><input id={id} maxLength={MAX.text} value={form.buffer_reason} onChange={(e) => upd({ buffer_reason: e.target.value })} placeholder="Наприклад: монтаж сцени" /></div>}
        </Field>
      )}
    </div>
  );
}

function SlotViolations({ v, onTime, onRoom }: { v: S['Violation'][]; onTime: (t: { start_at?: string; end_at?: string }) => void; onRoom: (id: string) => void }) {
  const alt = v.find((x) => x.code === 'ALTERNATIVES')?.alternatives;
  const list = v.filter((x) => x.code !== 'ALTERNATIVES');
  if (!list.length) return null;
  return (
    <div className="slot__v">
      {list.map((x, i) => (
        <div key={i} className={cx('vline', x.level === 'block' ? 'vline--block' : 'vline--warn')}>
          <Icon name={x.level === 'block' ? 'x-circle' : 'warning'} size="sm" />{x.message}
        </div>
      ))}
      {alt && (alt.times?.length || alt.rooms?.length) ? (
        <div className="alts">
          <span className="muted small">Вільно поруч:</span>
          {alt.times?.map((t, i) => <button key={`t${i}`} type="button" className="ab-filter alt" onClick={() => onTime(t)}>{dm(t.start_at)} {hm(t.start_at)}–{hm(t.end_at)}</button>)}
          {alt.rooms?.map((r) => <button key={r.room_id} type="button" className="ab-filter alt" onClick={() => onRoom(r.room_id!)}>{r.name}, до {r.capacity}</button>)}
        </div>
      ) : null}
    </div>
  );
}

/** Підбір залу: усі зали з причиною, чому підходить чи ні (бенчмарк Tagvenue/EMS). */
function RoomPicker({ slot, idx, many, form, rooms, zoneRooms, excludeId, headingRef, onPick, onAddRequired }: {
  slot: Slot; idx: number; many: boolean; form: Form; rooms: S['Room'][]; zoneRooms: Set<string>; excludeId?: string; headingRef: RefObject<HTMLHeadingElement | null>;
  onPick: (id: string) => void; onAddRequired: (id: string) => void;
}) {
  const day = DateTime.fromISO(slot.date, { zone: ZONE });
  const cal = useQuery({
    queryKey: ['calendar', day.toISO(), day.plus({ days: 1 }).toISO()],
    queryFn: () => call(api.GET('/calendar', { params: { query: { from: day.toUTC().toISO()!, to: day.plus({ days: 1 }).toUTC().toISO()! } } })),
    enabled: goodDate(slot.date),
  });
  const settings = useSettings();
  const start = toIso(slot.date, slot.start), end = toIso(slot.date, slot.end);
  const known = !!cal.data; // без календаря не знаємо, чи зал вільний, — і не кажемо «підходить»
  const fit = (r: S['Room']) => {
    const reasons: string[] = [];
    const cap = form.layout_type ? r.layouts?.find((l) => l.layout_type === form.layout_type)?.capacity : r.capacity;
    if (form.layout_type && cap == null) reasons.push('немає такої розстановки');
    else if ((cap ?? 0) < form.participants) reasons.push(`місткість ${cap}${form.layout_type ? ' у цій розстановці' : ''}, а учасників ${form.participants}`);
    if (closedDuring(r, start, end)) reasons.push('на обслуговуванні');
    const before = r.buffer_before_min ?? settings.data?.buffer_before_default_min ?? 30, after = r.buffer_after_min ?? settings.data?.buffer_after_default_min ?? 30;
    const bs = DateTime.fromISO(start).minus({ minutes: before }).toISO()!, be = DateTime.fromISO(end).plus({ minutes: after }).toISO()!;
    const overl = (cal.data?.events ?? []).filter((e) => e.room_id === r.id && (!excludeId || e.booking_id !== excludeId) && new Date(e.blocked_from) < new Date(be) && new Date(bs) < new Date(e.blocked_to));
    const parallel = (r.max_parallel ?? 1) > 1;
    if (overl.length && (!parallel || overl.length >= (r.max_parallel ?? 1))) {
      const e = overl[0];
      reasons.push(e.visibility === 'busy' ? `зайнято ${hm(e.start_at)}–${hm(e.end_at)}` : `зайнято: ${e.title}${e.company_short_name ? `, ${e.company_short_name}` : ''}, ${hm(e.start_at)}–${hm(e.end_at)}`);
    }
    const via = (cal.data?.blocked_via ?? []).find((v) => v.room_id === r.id && new Date(v.blocked_from!) < new Date(be) && new Date(bs) < new Date(v.blocked_to!));
    if (via) reasons.push(`заброньовано пов'язаний зал ${via.through_room_name}`);
    const notes: string[] = [];
    // спільний простір: кількість людей разом з тими, хто вже там
    const others = overl.reduce((n, e) => n + (e.participants ?? 0), 0);
    if (parallel && others && others + form.participants > r.capacity) reasons.push(`разом з іншими заходами буде ${others + form.participants} осіб, а вміщується ${r.capacity}`);
    if (parallel && overl.length) notes.push(`у цей час уже ${overl.length} ${plural(overl.length, 'захід', 'заходи', 'заходів')}, разом можна до ${r.max_parallel}`);
    const req = r.relations?.find((x) => x.kind === 'requires');
    if (req) notes.push(`лише разом із залом ${quote(req.room_name)}`);
    // правило «без погодження» могло діяти лише на період: на іншу дату не обіцяємо, відповідь дасть перевірка
    if (cal.data?.rooms.find((x) => x.id === r.id)?.has_auto_confirm_rule) notes.push('без погодження');
    const broken = (r.equipment ?? []).filter((e) => e.status !== 'working' && e.status !== 'written_off');
    // Несправна техніка, яку замовник обрав, — «підходить із застереженням», а не просто «підходить».
    const caveat = broken.filter((b) => (form.equipment[b.type_id] ?? 0) > 0);
    const other = broken.filter((b) => !caveat.includes(b));
    if (other.length) notes.push(`${other.map((b) => b.name).join(', ')}: не працює`);
    return { ok: reasons.length === 0, reasons, notes, caveat: caveat.map((b) => b.name), cap: cap ?? r.capacity, req };
  };
  // Звичайні зали першими; зони харчування й відкриті простори — після них; ті, що не підходять, — у кінці.
  const list = rooms.filter((r) => r.kind === 'bookable').map((r) => ({ r, f: fit(r), zone: zoneRooms.has(r.id) }))
    .sort((a, b) => Number(b.f.ok) - Number(a.f.ok) || (a.f.ok ? Number(a.zone) - Number(b.zone) || a.r.capacity - b.r.capacity : 0));
  const okCount = list.filter((x) => x.f.ok).length;
  return (
    <Panel title={<h2 ref={headingRef} tabIndex={-1} id="room-pick-h" className="room-pick-h">Зал{many ? ` для дня ${idx + 1}` : ''}: {DateTime.fromISO(slot.date).setLocale('uk').toFormat('ccc dd.MM')}, {slot.start}–{slot.end}</h2>}
      actions={<span className="muted small" aria-live="polite">{known ? `підходить ${okCount} з ${list.length}` : cal.error ? 'зайнятість невідома' : 'Завантаження…'}</span>}>
      {cal.error && !known && <LoadError error={cal.error} title="Не вдалося дізнатися, які зали вільні" busy={cal.isFetching} onRetry={() => { void cal.refetch(); }} />}
      <div className="rooms-pick">
        <div className={cx('ab-room ab-room--any', slot.room_id === ANY_ROOM && 'is-picked')}>
          <div className="ab-room__img ab-room__img--any"><Icon name="users" /></div>
          <div>
            <h3 className="ab-room__name">Зал підбере адміністратор</h3>
            <div className="ab-room__reason"><Icon name="info" size="sm" /><span>Вкажіть кількість учасників і час — адміністратор призначить зал, коли розміщуватиме всі заходи дня. Підходить, коли зал не принциповий.</span></div>
          </div>
          <div className="ab-room__pick">
            {slot.room_id === ANY_ROOM ? <span className="ab-badge ab-badge--brand"><Icon name="check" />Обрано</span>
              : <Btn size="sm" onClick={() => onPick(ANY_ROOM)}>Доручити адміністратору</Btn>}
          </div>
        </div>
        {list.map(({ r, f, zone }, i) => {
          const selected = slot.room_id === r.id;
          const hasReq = f.req && form.slots.some((s) => s.room_id === f.req!.room_id && s.date === slot.date);
          return (
            <Fragment key={r.id}>
            {f.ok && zone && !(list[i - 1]?.f.ok && list[i - 1]?.zone) && <h3 className="rooms-pick__group">Зони харчування і відкриті простори</h3>}
            {!f.ok && list[i - 1]?.f.ok && <h3 className="rooms-pick__group">Не підходять</h3>}
            <div className={cx('ab-room', !f.ok && 'ab-room--unfit', selected && 'is-picked')}>
              {r.photos?.[0] ? <img className="ab-room__img" src={r.photos[0]} alt="" loading="lazy" /> : <div className="ab-room__img" />}
              <div>
                <h3 className="ab-room__name">{r.name}</h3>
                <div className="ab-room__facts">
                  <span><Icon name="users" size="sm" />до {f.cap}</span>
                  {r.area_m2 && <span>{r.area_m2} м²</span>}
                  {r.floor != null && <span><Icon name="floor" size="sm" />{r.floor} поверх</span>}
                  {zone && <span>зона харчування</span>}
                </div>
                <div className={cx('ab-room__reason', f.ok && f.caveat.length > 0 && 'ab-room__reason--caveat')}>
                  {f.ok && !known ? <><Icon name="clock" size="sm" /><span>За місткістю підходить, зайнятість ще не відома</span></> : !f.ok ? <><Icon name="x" size="sm" /><span>Не підходить: {f.reasons.join('; ')}</span></>
                    : f.caveat.length ? <><Icon name="warning" size="sm" /><span>Підходить із застереженням: {f.caveat.join(', ')} не працює{f.notes.length ? `; ${f.notes.join('; ')}` : ''}</span></>
                    : <><Icon name="check" size="sm" /><span>Підходить{f.notes.length ? `. ${f.notes.map((n) => n.charAt(0).toUpperCase() + n.slice(1)).join('. ')}` : ''}</span></>}
                </div>
                {selected && f.req && !hasReq && (
                  <div className="mt-2"><Btn size="sm" icon="plus" onClick={() => onAddRequired(f.req!.room_id!)}>Додати {quote(f.req.room_name)} на той самий час</Btn></div>
                )}
              </div>
              <div className="ab-room__pick">
                {selected ? <span className="ab-badge ab-badge--brand"><Icon name="check" />Обрано</span>
                  : <Btn size="sm" kind={f.ok ? undefined : 'ghost'} aria-label={`${f.ok ? 'Обрати' : 'Все одно обрати'} ${r.name}`} onClick={() => onPick(r.id)}>{f.ok ? 'Обрати' : 'Все одно обрати'}</Btn>}
              </div>
            </div>
            </Fragment>
          );
        })}
      </div>
    </Panel>
  );
}
