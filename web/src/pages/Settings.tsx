/**
 * Налаштування адміністратора (docs/20-screens.md, 4.10): правила «без погодження», заступник,
 * видимість і строки, журнал аудиту. Заступник сюди не має доступу [П-37].
 */
import { useEffect, useRef, useState } from 'react';
import { useBlocker, useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call, type S } from '../api/client';
import { can, useMe, useRooms } from '../api/queries';
import { useSettings } from '../features/actions';
import { Catalog } from '../features/Catalog';
import { Clients } from '../features/Clients';
import { Suppliers } from '../features/Suppliers';
import { NameList, People, ServiceDeadlines, WorkCalendarSettings, Zones } from '../features/Admin';
import { ZONE, at, dmy, nowKyiv, plural, quote } from '../lib/format';
import { ROLE, VIA } from '../lib/labels';
import { announce, confirmAction } from '../ui/feedback';
import { Badge, Btn, Empty, ErrorNotice, Field, Icon, LoadError, Notice, PageHead, Panel, Skeleton, TabPanel, Table, Tabs, cx } from '../ui/ui';
import { MAX } from '../lib/limits';

type Tab = 'rules' | 'deputy' | 'people' | 'settings' | 'workdays' | 'formats' | 'catalog' | 'clients' | 'suppliers' | 'audit' | 'reasons' | 'zones';

export function Settings() {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const tabs = [
    ...(can(me.data, 'approval_rules.manage') ? [{ value: 'rules' as Tab, label: 'Без погодження' }] : []),
    ...(can(me.data, 'delegation.manage') ? [{ value: 'deputy' as Tab, label: 'Заступник' }] : []),
    ...(can(me.data, 'users.manage') ? [{ value: 'people' as Tab, label: 'Люди й ролі' }] : []),
    ...(can(me.data, 'settings.manage') ? [{ value: 'settings' as Tab, label: 'Видимість і строки' }, { value: 'workdays' as Tab, label: 'Свята' }, { value: 'formats' as Tab, label: 'Формати заходів' }, { value: 'reasons' as Tab, label: 'Причини скасування' }, { value: 'zones' as Tab, label: 'Зони харчування' }, { value: 'catalog' as Tab, label: 'Каталог послуг' }, { value: 'suppliers' as Tab, label: 'Постачальники' }] : []),
    ...(can(me.data, 'booking.create.any') ? [{ value: 'clients' as Tab, label: 'Клієнти' }] : []),
    ...(can(me.data, 'audit.view') ? [{ value: 'audit' as Tab, label: 'Журнал дій' }] : []),
  ];
  // незбережені зміни «Видимість і строки» не губимо мовчки при зміні вкладки
  const tab = tabs.find((t) => t.value === sp.get('tab'))?.value ?? tabs[0]?.value ?? 'audit';
  const dirty = useRef(false);
  // …і при переході на інший екран
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    void confirmAction({ title: 'Вийти без збереження?', body: <p>Зміни у «Видимість і строки» не збережено і буде втрачено.</p>, confirm: 'Вийти без збереження', danger: true })
      .then((ok) => { if (ok) { dirty.current = false; blocker.proceed(); } else blocker.reset(); });
  }, [blocker.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const switchTab = async (v: Tab) => {
    if (dirty.current && !(await confirmAction({ title: 'Вийти без збереження?', body: <p>Зміни у «Видимість і строки» не збережено і буде втрачено.</p>, confirm: 'Вийти без збереження', danger: true }))) return;
    dirty.current = false;
    setSp({ tab: v });
  };
  return (
    <div className="page">
      <PageHead title="Налаштування" />
      <Tabs id="settings-tabs" label="Розділи налаштувань" value={tab} tabs={tabs} onChange={switchTab} />
      <TabPanel tabsId="settings-tabs" value={tab} className="mt-4">
        {tab === 'rules' && <Rules />}
        {tab === 'deputy' && <Deputy />}
        {tab === 'people' && <People />}
        {tab === 'settings' && <div className="stack"><SystemSettings onDirty={(d) => { dirty.current = d; }} /><ServiceDeadlines /></div>}
        {tab === 'workdays' && <WorkCalendarSettings />}
        {tab === 'formats' && <NameList key="formats" kind="formats" />}
        {tab === 'reasons' && <NameList key="reasons" kind="reasons" />}
        {tab === 'zones' && <Zones />}
        {tab === 'catalog' && <Catalog />}
        {tab === 'clients' && <Clients />}
        {tab === 'suppliers' && <Suppliers />}
        {tab === 'audit' && <Audit />}
      </TabPanel>
    </div>
  );
}

/* ---------- Правила «без погодження» ---------- */
function Rules() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => call(api.GET('/approval-rules')) });
  const inv = () => { qc.invalidateQueries({ queryKey: ['rules'] }); qc.invalidateQueries({ queryKey: ['rooms'] }); qc.invalidateQueries({ queryKey: ['calendar'] }); };
  const toggle = useMutation({
    mutationFn: (r: S['ApprovalRule']) => call(api.PATCH('/approval-rules/{id}', { params: { path: { id: r.id } }, body: { is_active: !r.is_active } })),
    onSuccess: (_d, r) => { announce(r.is_active ? `Правило вимкнено: ${r.description}` : `Правило увімкнено: ${r.description}`); inv(); },
  });
  const del = useMutation({
    mutationFn: (r: S['ApprovalRule']) => call(api.DELETE('/approval-rules/{id}', { params: { path: { id: r.id } } })),
    onSuccess: (_d, r) => { announce(`Правило видалено: ${r.description}`); inv(); },
  });
  const remove = async (r: S['ApprovalRule']) => {
    if (await confirmAction({
      title: 'Видалити правило?',
      body: <p>{quote(r.description)}. Нові заявки за цим правилом знову йтимуть на погодження. Якщо правило потрібне пізніше, його можна просто вимкнути.</p>,
      confirm: 'Видалити правило', danger: true,
    })) del.mutate(r);
  };
  const today = nowKyiv().toISODate()!;
  return (
    <div className="stack">
      <Notice tone="info" title="Як це працює">
        За замовчуванням кожну заявку погоджує адміністратор. Правило знімає цей крок для залу, людини або на період. Конфлікти, буфер і зв'язки залів перевіряються завжди. Заходи зовнішніх клієнтів і заявки із застереженнями (вечір, вихідний, забагато людей) погоджуються вручну.
      </Notice>
      <Panel title="Діючі правила" flush>
        {rules.isPending ? <div className="pad"><Skeleton rows={3} /></div> : !rules.data ? <div className="pad"><LoadError error={rules.error} title="Правила не завантажились" busy={rules.isFetching} onRetry={() => { void rules.refetch(); }} /></div> : !rules.data.length ? <div className="pad"><Empty title="Правил ще немає">Усі заявки йдуть на погодження. Додайте правило нижче, щоб зал чи людина обходилися без нього.</Empty></div> : (
          <Table>
            <thead><tr><th>Правило</th><th>Коментар</th><th className="num">Спрацювало</th><th>Стан</th><th><span className="sr-only">Дії</span></th></tr></thead>
            <tbody>
              {rules.data.map((r) => {
                const ending = r.valid_to && r.valid_to >= today && DateTime.fromISO(r.valid_to).diff(DateTime.fromISO(today), 'days').days <= 3;
                const expired = r.valid_to && r.valid_to < today;
                return (
                  <tr key={r.id}>
                    <td><b>{r.description}</b></td>
                    <td className="muted">{r.comment}</td>
                    <td className="num">{r.used_count ?? 0}</td>
                    <td>{!r.is_active ? <Badge tone="plain">Вимкнено</Badge> : expired ? <Badge tone="plain">Закінчилось</Badge> : ending ? <Badge tone="warning">Закінчується {dmy(r.valid_to)}</Badge> : <Badge tone="success">Діє</Badge>}</td>
                    <td className="actions">
                      <Btn size="sm" kind="ghost" busy={toggle.isPending && toggle.variables?.id === r.id} aria-label={`${r.is_active ? 'Вимкнути' : 'Увімкнути'}: ${r.description}`} onClick={() => toggle.mutate(r)}>{r.is_active ? 'Вимкнути' : 'Увімкнути'}</Btn>
                      <Btn size="sm" kind="danger" busy={del.isPending && del.variables?.id === r.id} aria-label={`Видалити: ${r.description}`} onClick={() => remove(r)}>Видалити</Btn>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
        <div className="pad-x"><ErrorNotice error={toggle.error ?? del.error} /></div>
      </Panel>
      <NewRule onDone={inv} />
    </div>
  );
}

function NewRule({ onDone }: { onDone: () => void }) {
  const rooms = useRooms();
  const users = useQuery({ queryKey: ['users', 'customers'], queryFn: () => call(api.GET('/users', { params: { query: {} } })) });
  const [kind, setKind] = useState<'room' | 'user'>('room');
  const [target, setTarget] = useState('');
  const [period, setPeriod] = useState(false);
  const [from, setFrom] = useState(nowKyiv().toISODate()!);
  const [to, setTo] = useState(nowKyiv().plus({ months: 1 }).toISODate()!);
  const [comment, setComment] = useState('');
  const m = useMutation({
    mutationFn: () => call(api.POST('/approval-rules', { body: { room_id: kind === 'room' ? target : null, user_id: kind === 'user' ? target : null, valid_from: period ? from : null, valid_to: period ? to : null, comment: comment.trim() || null } })),
    onSuccess: () => { announce('Правило додано'); setTarget(''); setComment(''); onDone(); },
  });
  const people = (users.data ?? []).filter((u) => u.roles?.some((r) => r === 'customer' || r === 'academy_staff'));
  const badPeriod = period && (!from || !to || to < from);
  return (
    <Panel title="Додати правило">
      <form onSubmit={(e) => { e.preventDefault(); if (target && !badPeriod) m.mutate(); }}>
      <div className="form-grid">
        <div className="ab-field span-2">
          <span className="ab-label" id="rk">Для кого</span>
          <div className="ab-choices" role="group" aria-labelledby="rk">
            <button type="button" className="ab-choice" aria-pressed={kind === 'room'} onClick={() => { setKind('room'); setTarget(''); }}>Зал</button>
            <button type="button" className="ab-choice" aria-pressed={kind === 'user'} onClick={() => { setKind('user'); setTarget(''); }}>Людина</button>
          </div>
        </div>
        <Field label={kind === 'room' ? 'Зал' : 'Людина'} req>
          {(id) => (
            <div className="ab-input"><select id={id} value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">{(kind === 'room' ? rooms : users).isPending ? 'Завантаження…' : (kind === 'room' ? rooms : users).data ? 'Оберіть' : 'Перелік не завантажився'}</option>
              {kind === 'room'
                ? rooms.data?.filter((r) => r.kind === 'bookable').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)
                : people.map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.position ? `, ${u.position}` : ''}</option>)}
            </select><Icon name="chevron-down" size="sm" /></div>
          )}
        </Field>
        <Field label="Коментар" opt>{(id) => <div className="ab-input"><input id={id} maxLength={MAX.text} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Чому без погодження" /></div>}</Field>
        <div className="ab-field span-2">
          <label className="ab-switch"><input type="checkbox" checked={period} onChange={(e) => setPeriod(e.target.checked)} />Лише на період</label>
        </div>
        {period && (
          <>
            <Field label="З">{(id) => <div className="ab-input"><input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>}</Field>
            <Field label="По" error={badPeriod ? 'Вкажіть обидві дати: кінець не раніше за початок.' : null}>{(id) => <div className="ab-input"><input id={id} type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></div>}</Field>
          </>
        )}
      </div>
      <ErrorNotice error={m.error} title="Правило не додано" />
      <div className="mt-3"><Btn type="submit" kind="primary" busy={m.isPending} disabled={!target || badPeriod}>Додати правило</Btn></div>
      </form>
    </Panel>
  );
}

/* ---------- Заступник ---------- */
function Deputy() {
  const qc = useQueryClient();
  const me = useMe();
  const list = useQuery({ queryKey: ['delegations'], queryFn: () => call(api.GET('/delegations')) });
  const users = useQuery({ queryKey: ['users', 'deputies'], queryFn: () => call(api.GET('/users', { params: { query: { role: 'admin_deputy' } } })) });
  const [to, setTo] = useState('');
  const [from, setFrom] = useState(nowKyiv().toISODate()!);
  const [until, setUntil] = useState(nowKyiv().plus({ days: 7 }).toISODate()!);
  const [comment, setComment] = useState('');
  const inv = () => qc.invalidateQueries({ queryKey: ['delegations'] });
  const create = useMutation({
    mutationFn: () => call(api.POST('/delegations', { body: { to_user_id: to, valid_from: DateTime.fromISO(from, { zone: ZONE }).startOf('day').toUTC().toISO()!, valid_to: DateTime.fromISO(until, { zone: ZONE }).endOf('day').toUTC().toISO()!, comment: comment.trim() || null } })),
    onSuccess: () => { announce('Заступника призначено. Він отримає лист'); setComment(''); inv(); },
  });
  type Del = NonNullable<typeof list.data>[number];
  const revoke = useMutation({
    mutationFn: (d: Del) => call(api.POST('/delegations/{id}/revoke', { params: { path: { id: d.id! } } })),
    onSuccess: (_r, d) => { announce(`Делегування завершено: ${d.to_name} більше не заміщує`); inv(); },
  });
  const finish = async (d: Del) => {
    if (await confirmAction({
      title: 'Завершити делегування зараз?',
      body: <p>{d.to_name} одразу втратить права адміністратора: не зможе погоджувати заявки, ставити резерви й керувати службами.</p>,
      confirm: 'Завершити зараз', danger: true,
    })) revoke.mutate(d);
  };
  const manage = can(me.data, 'delegation.manage');
  const appoint = async () => {
    const name = users.data?.find((u) => u.id === to)?.full_name;
    if (await confirmAction({
      title: 'Призначити заступника?',
      body: <p>{name} з {dmy(from)} до {dmy(until)} погоджуватиме заявки, ставитиме резерви й керуватиме службами від вашого імені. Завершити можна будь-коли.</p>,
      confirm: 'Призначити',
    })) create.mutate();
  };
  const badPeriod = !from || !until || until < from;
  return (
    <div className="stack">
      <Notice tone="info" title="Заступник на час відпустки">Поки делегування діє, заступник погоджує заявки, ставить резерви й керує службами. Його дії в журналі позначено «за дорученням». Правила, налаштування й делегування заступник не змінює.</Notice>
      <Panel title="Делегування" flush>
        {list.isPending ? <div className="pad"><Skeleton rows={2} /></div> : !list.data ? <div className="pad"><LoadError error={list.error} title="Делегування не завантажились" busy={list.isFetching} onRetry={() => { void list.refetch(); }} /></div> : !list.data.length ? <div className="pad"><Empty title="Делегувань ще не було">Призначте заступника на час відпустки чи відрядження{manage ? ' нижче' : ''}.</Empty></div> : (
          <Table>
            <thead><tr><th>Хто заміщує</th><th>Кого</th><th>Період</th><th>Стан</th><th><span className="sr-only">Дії</span></th></tr></thead>
            <tbody>
              {list.data.map((d) => {
                const future = d.valid_from && d.valid_from > new Date().toISOString();
                return (
                  <tr key={d.id}>
                    <td>{d.to_name}{d.comment && <span className="sub">{d.comment}</span>}</td>
                    <td>{d.from_name}</td>
                    <td className="ab-num">{dmy(d.valid_from)} – {dmy(d.valid_to)}</td>
                    <td>{d.revoked_at ? <Badge tone="plain">Завершено {dmy(d.revoked_at)}</Badge> : d.is_active ? <Badge tone="success">Діє</Badge> : future ? <Badge tone="plain">Заплановано</Badge> : <Badge tone="plain">Минуло</Badge>}</td>
                    <td className="actions">{manage && !d.revoked_at && (d.is_active || future) && <Btn size="sm" kind="danger" busy={revoke.isPending && revoke.variables?.id === d.id} aria-label={`Завершити зараз: ${d.to_name}`} onClick={() => finish(d)}>Завершити зараз</Btn>}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Panel>
      {manage && (
        <Panel title="Призначити заступника">
          <form onSubmit={(e) => { e.preventDefault(); if (to && !badPeriod && !create.isPending) void appoint(); }}>
          <div className="form-grid form-grid--3">
            <Field label="Хто заміщує" req>
              {(id) => <div className="ab-input"><select id={id} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Оберіть</option>{users.data?.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select><Icon name="chevron-down" size="sm" /></div>}
            </Field>
            <Field label="З">{(id) => <div className="ab-input"><input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>}</Field>
            <Field label="По" error={badPeriod ? 'Вкажіть обидві дати: кінець не раніше за початок.' : null}>{(id) => <div className="ab-input"><input id={id} type="date" min={from} value={until} onChange={(e) => setUntil(e.target.value)} /></div>}</Field>
            <Field label="Коментар" opt className="span-3">{(id) => <div className="ab-input"><input id={id} maxLength={MAX.text} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Наприклад: відпустка" /></div>}</Field>
          </div>
          {users.data?.length === 0 && <p className="muted small mt-2">Ролі «{ROLE.admin_deputy}» ще ніхто не має. Її дають у вкладці «Люди й ролі».</p>}
          <LoadError error={users.error} title="Перелік заступників не завантажився" busy={users.isFetching} onRetry={() => { void users.refetch(); }} />
          <ErrorNotice error={create.error ?? revoke.error} />
          <div className="mt-3"><Btn type="submit" kind="primary" busy={create.isPending} disabled={!to || badPeriod}>Призначити заступника</Btn></div>
          </form>
        </Panel>
      )}
    </div>
  );
}

/* ---------- Видимість і строки ---------- */
type Flag = 'pending_holds_slot' | 'auto_approve_with_warnings' | 'placement_consent_required';
type Draft = Pick<S['Settings'], 'busy_visibility' | Flag>;
type NumKey = Exclude<keyof S['Settings'], 'working_hours_from' | 'working_hours_to' | 'busy_visibility' | Flag>;
const FLAGS: { k: Flag; label: string }[] = [
  { k: 'pending_holds_slot', label: 'Заявка на погодженні тримає час у залі: інші не можуть подати заявку на цей час' },
  { k: 'auto_approve_with_warnings', label: 'Правило «без погодження» діє і для заявок із застереженнями: вечір, вихідний, забагато людей' },
  { k: 'placement_consent_required', label: 'Перед перенесенням погодженого заходу в «Розміщенні дня» треба домовитися із замовником' },
];
/** min/max — як у контракті; pct — у контракті частка 0–1, на екрані відсотки; dec — дозволено дробове. */
const NUM_FIELDS: { k: NumKey; label: string; unit: string; hint?: string; min: number; max?: number; dec?: boolean; pct?: boolean }[] = [
  { k: 'buffer_before_default_min', label: 'Буфер до заходу', unit: 'хв', hint: 'Дзен-сад і Тераса мають власні значення в картці залу', min: 0, max: 240 },
  { k: 'buffer_after_default_min', label: 'Буфер після заходу', unit: 'хв', min: 0, max: 240 },
  { k: 'turnover_warn_min', label: 'Щільна зміна: підсвічувати, якщо між заходами в залі менше', unit: 'хв', min: 0, max: 480 },
  { k: 'meal_gap_min', label: 'Розрив між кава-паузами й обідами різних груп в одній зоні', unit: 'хв', min: 0, max: 120 },
  { k: 'utilization_norm_hours', label: 'Норма завантаження залу', unit: 'год на робочий день', hint: 'Відсоток завантаження рахується від норми, помноженої на кількість робочих днів. Заброньовані години рахуються всі, і понад норму', min: 1, max: 24, dec: true },
  { k: 'admin_response_working_hours', label: 'Строк відповіді адміністратора', unit: 'робочих годин', min: 1, max: 80 },
  { k: 'hold_default_working_days', label: 'Резерв за замовчуванням', unit: 'робочих днів', min: 1, max: 60 },
  { k: 'hold_extension_working_days', label: 'Продовження резерву', unit: 'робочих днів', min: 1, max: 60 },
  { k: 'late_cancellation_working_days', label: 'Скасування вважається пізнім, якщо до заходу менше', unit: 'робочих днів', min: 0, max: 60 },
  { k: 'interception_working_days', label: 'Чужий звільнений час зайняли протягом', unit: 'робочих днів', hint: 'Для звіту: скільки часу, що звільнився після скасування, забрав інший бізнес', min: 0, max: 60 },
  { k: 'reliability_attention_late_per_quarter', label: 'Позначка «увага»: пізніх скасувань за квартал', unit: 'скасувань', min: 1, max: 100 },
  { k: 'reliability_attention_cancel_share', label: 'Позначка «увага»: частка скасувань понад', unit: '%', min: 0, max: 100, dec: true, pct: true },
  { k: 'provider_link_days', label: 'Посилання з листа виконавцю діє', unit: 'днів', min: 1, max: 30 },
  { k: 'office_hours_from', label: 'Робочий день: початок', unit: 'година', hint: 'За цими годинами рахуються строки в робочих годинах', min: 0, max: 23 },
  { k: 'office_hours_to', label: 'Робочий день: кінець', unit: 'година', min: 1, max: 24 },
  { k: 'hold_reminder_days_before', label: 'Нагадати про резерв, що спливає, за', unit: 'днів', min: 0, max: 30 },
  { k: 'accept_before_event_hours', label: 'Відповідь служби потрібна не пізніше, ніж до заходу за', unit: 'год', hint: 'Для термінових запитів: строк відповіді не заходить на сам захід', min: 0, max: 240 },
  { k: 'ready_check_hours', label: 'Перевірити готовність служб до заходу за', unit: 'год', hint: 'Якщо хтось не прийняв запит, адміністратор отримає один перелік', min: 1, max: 240 },
  { k: 'done_reminder_hours', label: 'Нагадати службі про незакритий запит після заходу через', unit: 'год', min: 0, max: 240 },
  { k: 'keep_notifications_days', label: 'Зберігати сповіщення', unit: 'днів', hint: 'Не менше 90; 0 — без обмеження', min: 0, max: 3660 },
  { k: 'keep_audit_days', label: 'Зберігати журнал дій', unit: 'днів', hint: 'Не менше 90; 0 — без обмеження', min: 0, max: 3660 },
  { k: 'keep_personal_days', label: 'Зберігати контакти й коментарі в заявці після заходу', unit: 'днів', hint: 'Не менше 90; 0 — без обмеження. Сама заявка лишається для звітів', min: 0, max: 3660 },
];

/** Число з налаштувань у рядок для поля: «7.5» → «7,5», частка → відсотки. */
const toText = (f: (typeof NUM_FIELDS)[number], v: unknown) => v == null ? '' : String(f.pct ? Math.round(Number(v) * 1000) / 10 : v).replace('.', ',');
/** Рядок з поля в число; null — невалідне значення. */
function toNum(f: (typeof NUM_FIELDS)[number], s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!(f.dec ? /^\d+(\.\d+)?$/ : /^\d+$/).test(t)) return null;
  const n = Number(t);
  if (n < f.min || (f.max != null && n > f.max)) return null;
  return f.pct ? n / 100 : n;
}
const numError = (f: (typeof NUM_FIELDS)[number]) =>
  `${f.dec ? 'Введіть число, наприклад 7,5' : 'Введіть ціле число'}${f.max != null ? ` від ${f.min} до ${f.max}` : f.min > 0 ? `, не менше ${f.min}` : ''}`;

function SystemSettings({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const qc = useQueryClient();
  const s = useSettings();
  // числа в чернетці — рядками як ввели: «7,» не перетворюється на 7, а «abc» не стає NaN
  const [text, setText] = useState<Record<string, string> | null>(null);
  const [flags, setFlags] = useState<Draft | null>(null);
  const reset = (d: S['Settings']) => {
    setText(Object.fromEntries(NUM_FIELDS.map((f) => [f.k, toText(f, d[f.k])])));
    setFlags({ busy_visibility: d.busy_visibility, ...Object.fromEntries(FLAGS.map((f) => [f.k, !!d[f.k]])) });
  };
  useEffect(() => { if (s.data && !text) reset(s.data); }, [s.data, text]);
  const m = useMutation({
    mutationFn: (body: S['Settings']) => call(api.PATCH('/settings', { body })),
    onSuccess: (d) => { qc.setQueryData(['settings'], d); reset(d); qc.invalidateQueries({ queryKey: ['calendar'] }); announce('Налаштування збережено'); },
  });
  const changed = !!(s.data && text && flags) && (
    flags.busy_visibility !== s.data.busy_visibility || FLAGS.some((f) => !!flags[f.k] !== !!s.data![f.k])
    || NUM_FIELDS.some((f) => text[f.k] !== toText(f, s.data![f.k])));
  useEffect(() => { onDirty(changed); }, [changed]);
  useEffect(() => {
    if (!changed) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [changed]);
  useEffect(() => () => onDirty(false), []);
  if (!text || !flags) return s.error ? <LoadError error={s.error} title="Налаштування не завантажились" busy={s.isFetching} onRetry={() => { void s.refetch(); }} /> : <Skeleton rows={6} />;
  const bad = NUM_FIELDS.filter((f) => toNum(f, text[f.k]) == null);
  const save = () => {
    if (bad.length) { document.querySelector<HTMLInputElement>(`[data-setting="${bad[0].k}"]`)?.focus(); return; }
    m.mutate({ ...flags, ...Object.fromEntries(NUM_FIELDS.map((f) => [f.k, toNum(f, text[f.k])])) } as S['Settings']);
  };
  return (
    <div className="stack">
      <Panel title="Що HR бачать про чужі заходи">
        <div className="ab-choices" role="group" aria-label="Видимість чужих заходів">
          <button type="button" className="ab-choice" aria-pressed={flags.busy_visibility === 'busy_only'} onClick={() => setFlags({ ...flags, busy_visibility: 'busy_only' })}>Лише «зайнято»</button>
          <button type="button" className="ab-choice" aria-pressed={flags.busy_visibility === 'titles'} onClick={() => setFlags({ ...flags, busy_visibility: 'titles' })}>Назва заходу і бізнес</button>
        </div>
        <p className="muted small mt-2">Фахівці Академії й керівники бачать усе. Свої заходи HR бачать повністю в обох режимах.</p>
      </Panel>
      <Panel title="Строки і пороги">
        <div className="form-grid">
          {NUM_FIELDS.map((f) => {
            const invalid = toNum(f, text[f.k]) == null;
            return (
              <Field key={f.k} label={<>{f.label}<span className="sr-only">, {f.unit}</span></>} hint={f.hint} error={invalid ? numError(f) : null}>
                {(id) => (
                  <div className={cx('ab-input settings-num', invalid && 'ab-input--invalid')}>
                    <input id={id} data-setting={f.k} inputMode={f.dec ? 'decimal' : 'numeric'} value={text[f.k]} aria-invalid={invalid || undefined}
                      onChange={(e) => setText({ ...text, [f.k]: e.target.value })} />
                    <span className="ab-input__suffix" aria-hidden>{f.unit}</span>
                  </div>
                )}
              </Field>
            );
          })}
          {FLAGS.map((f) => (
            <div className="ab-field span-2" key={f.k}>
              <label className="ab-switch"><input type="checkbox" checked={!!flags[f.k]} onChange={(e) => setFlags({ ...flags, [f.k]: e.target.checked })} />{f.label}</label>
            </div>
          ))}
        </div>
      </Panel>
      <ErrorNotice error={m.error} title="Налаштування не збережено" />
      <div className="row gap-2 wrap">
        <Btn kind="primary" busy={m.isPending} disabled={!changed} onClick={save}>Зберегти</Btn>
        {changed && <Btn kind="ghost" onClick={() => reset(s.data!)}>Відкинути зміни</Btn>}
        {changed && bad.length > 0 && <span className="danger-text small">Виправте {bad.length} {plural(bad.length, 'поле', 'поля', 'полів')}, щоб зберегти</span>}
      </div>
    </div>
  );
}

/* ---------- Журнал дій ---------- */
const CAT: Record<string, string> = { booking: 'Заявки', services: 'Служби', approval_rules: 'Правила без погодження', delegation: 'Делегування', settings: 'Налаштування', rooms: 'Зали', equipment: 'Техніка', access: 'Входи й ролі', reports: 'Звіти', demo: 'Стенд' };

function Audit() {
  // розділ і сторінка журналу — в адресі: після переходу до заявки «Назад» повертає на те саме місце
  const [sp, setSp] = useSearchParams();
  const cat = sp.get('cat') ?? '';
  const offset = Math.max(0, Number(sp.get('offset')) || 0);
  const go = (c: string, o: number) => setSp((p) => { const n = new URLSearchParams(p); if (c) n.set('cat', c); else n.delete('cat'); if (o) n.set('offset', String(o)); else n.delete('offset'); return n; });
  const setCat = (c: string) => go(c, 0);
  const setOffset = (o: number) => go(cat, o);
  const q = useQuery({
    queryKey: ['audit', cat, offset],
    queryFn: () => call(api.GET('/audit', { params: { query: { category: cat || undefined, limit: 50, offset } } })),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="stack">
      <div className="filters">
        <label className="ab-input"><span className="sr-only">Розділ</span>
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">Усі дії</option>
            {Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select><Icon name="chevron-down" size="sm" />
        </label>
        <span className="muted small">Усього: {q.data?.total ?? '…'}</span>
      </div>
      <Panel flush>
        {!q.data ? <div className="pad">{q.error ? <LoadError error={q.error} title="Журнал не завантажився" busy={q.isFetching} onRetry={() => { void q.refetch(); }} /> : <Skeleton rows={8} />}</div> : q.data.items.length === 0 ? <div className="pad"><Empty title="Записів немає">{cat ? 'У цьому розділі журналу дій ще не було.' : 'Тут з\'являтимуться дії адміністраторів, замовників і служб.'}</Empty></div> : (
          <Table label="Журнал дій" className={q.isFetching ? 'is-stale' : undefined}>
            <thead><tr><th>Коли</th><th>Хто</th><th>Що</th></tr></thead>
            <tbody>
              {q.data.items.map((e) => (
                <tr key={e.id}>
                  <td className="ab-num nowrap">{at(e.at)}</td>
                  <td>{e.actor_name}{e.on_behalf_of_name && <span className="sub">за дорученням {e.on_behalf_of_name}</span>}{e.via && VIA[e.via] && <span className="sub">{VIA[e.via]}</span>}</td>
                  <td>{e.summary}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
      {q.data && q.data.total > 50 && (
        <div className="row gap-2 center">
          <Btn size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))} icon="chevron-left">Новіші</Btn>
          <span className="muted small ab-num">{offset + 1}–{Math.min(offset + 50, q.data.total)}</span>
          <Btn size="sm" disabled={offset + 50 >= q.data.total} onClick={() => setOffset(offset + 50)}>Старіші<Icon name="chevron-right" size="sm" /></Btn>
        </div>
      )}
    </div>
  );
}
