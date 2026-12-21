/**
 * Налаштування адміністратора (docs/20-screens.md, 4.10): правила «без погодження», заступник,
 * видимість і строки, журнал аудиту. Заступник сюди не має доступу [П-37].
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call, type S } from '../api/client';
import { can, useMe, useRooms } from '../api/queries';
import { useSettings } from '../features/actions';
import { Catalog } from '../features/Catalog';
import { Clients } from '../features/Clients';
import { Suppliers } from '../features/Suppliers';
import { ZONE, at, dmy, nowKyiv } from '../lib/format';
import { VIA } from '../lib/labels';
import { Badge, Btn, Empty, ErrorNotice, Field, Icon, Notice, PageHead, Panel, Skeleton, Tabs, cx } from '../ui/ui';

type Tab = 'rules' | 'deputy' | 'settings' | 'catalog' | 'clients' | 'suppliers' | 'audit';

export function Settings() {
  const me = useMe();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'rules';
  const tabs = [
    { value: 'rules' as Tab, label: 'Без погодження' },
    { value: 'deputy' as Tab, label: 'Заступник' },
    ...(can(me.data, 'settings.manage') ? [{ value: 'settings' as Tab, label: 'Видимість і строки' }, { value: 'catalog' as Tab, label: 'Каталог послуг' }, { value: 'clients' as Tab, label: 'Клієнти' }, { value: 'suppliers' as Tab, label: 'Постачальники' }] : []),
    ...(can(me.data, 'audit.view') ? [{ value: 'audit' as Tab, label: 'Журнал дій' }] : []),
  ];
  return (
    <div className="page">
      <PageHead title="Налаштування" />
      <Tabs value={tab} tabs={tabs} onChange={(v) => setSp({ tab: v })} />
      <div className="mt-4">
        {tab === 'rules' && <Rules />}
        {tab === 'deputy' && <Deputy />}
        {tab === 'settings' && <SystemSettings />}
        {tab === 'catalog' && <Catalog />}
        {tab === 'clients' && <Clients />}
        {tab === 'suppliers' && <Suppliers />}
        {tab === 'audit' && <Audit />}
      </div>
    </div>
  );
}

/* ---------- Правила «без погодження» ---------- */
function Rules() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => call(api.GET('/approval-rules')) });
  const inv = () => { qc.invalidateQueries({ queryKey: ['rules'] }); qc.invalidateQueries({ queryKey: ['rooms'] }); qc.invalidateQueries({ queryKey: ['calendar'] }); };
  const toggle = useMutation({ mutationFn: (r: S['ApprovalRule']) => call(api.PATCH('/approval-rules/{id}', { params: { path: { id: r.id } }, body: { is_active: !r.is_active } })), onSuccess: inv });
  const del = useMutation({ mutationFn: (id: string) => call(api.DELETE('/approval-rules/{id}', { params: { path: { id } } })), onSuccess: inv });
  const today = nowKyiv().toISODate()!;
  return (
    <div className="stack">
      <Notice tone="info" title="Як це працює">
        За замовчуванням кожну заявку погоджує адміністратор. Правило знімає цей крок для залу, людини або на період. Конфлікти, буфер і зв'язки залів перевіряються завжди. Заходи зовнішніх клієнтів погоджуються вручну.
      </Notice>
      <Panel title="Діючі правила" flush>
        {rules.isPending ? <div className="pad"><Skeleton rows={3} /></div> : !rules.data?.length ? <div className="pad"><Empty title="Правил немає">Усі заявки йдуть на погодження.</Empty></div> : (
          <table className="ab-table">
            <thead><tr><th>Правило</th><th>Коментар</th><th className="num">Спрацювало</th><th>Стан</th><th /></tr></thead>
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
                      <Btn size="sm" kind="ghost" onClick={() => toggle.mutate(r)}>{r.is_active ? 'Вимкнути' : 'Увімкнути'}</Btn>
                      <Btn size="sm" kind="ghost" aria-label={`Видалити: ${r.description}`} onClick={() => del.mutate(r.id)}><Icon name="x" size="sm" /></Btn>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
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
    onSuccess: () => { setTarget(''); setComment(''); onDone(); },
  });
  const people = (users.data ?? []).filter((u) => u.roles?.some((r) => r === 'customer' || r === 'academy_staff'));
  return (
    <Panel title="Додати правило">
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
              <option value="">Оберіть</option>
              {kind === 'room'
                ? rooms.data?.filter((r) => r.kind === 'bookable').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)
                : people.map((u) => <option key={u.id} value={u.id}>{u.full_name}{u.position ? `, ${u.position}` : ''}</option>)}
            </select><Icon name="chevron-down" size="sm" /></div>
          )}
        </Field>
        <Field label="Коментар" opt>{(id) => <div className="ab-input"><input id={id} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Чому без погодження" /></div>}</Field>
        <div className="ab-field span-2">
          <label className="ab-switch"><input type="checkbox" checked={period} onChange={(e) => setPeriod(e.target.checked)} />Лише на період</label>
        </div>
        {period && (
          <>
            <Field label="З">{(id) => <div className="ab-input"><input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>}</Field>
            <Field label="По">{(id) => <div className="ab-input"><input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>}</Field>
          </>
        )}
      </div>
      <ErrorNotice error={m.error} />
      <div className="mt-3"><Btn kind="primary" busy={m.isPending} disabled={!target} onClick={() => m.mutate()}>Додати правило</Btn></div>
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
    onSuccess: () => { setComment(''); inv(); },
  });
  const revoke = useMutation({ mutationFn: (id: string) => call(api.POST('/delegations/{id}/revoke', { params: { path: { id } } })), onSuccess: inv });
  const manage = can(me.data, 'delegation.manage');
  return (
    <div className="stack">
      <Notice tone="info" title="Заступник на час відпустки">Поки делегування діє, заступник погоджує заявки, ставить резерви й керує службами. Його дії в журналі позначено «за дорученням». Правила, налаштування й делегування заступник не змінює.</Notice>
      <Panel title="Делегування" flush>
        {list.isPending ? <div className="pad"><Skeleton rows={2} /></div> : !list.data?.length ? <p className="pad muted">Делегувань ще не було.</p> : (
          <table className="ab-table">
            <thead><tr><th>Хто заміщує</th><th>Кого</th><th>Період</th><th>Стан</th><th /></tr></thead>
            <tbody>
              {list.data.map((d) => {
                const future = d.valid_from && d.valid_from > new Date().toISOString();
                return (
                  <tr key={d.id}>
                    <td>{d.to_name}{d.comment && <span className="sub">{d.comment}</span>}</td>
                    <td>{d.from_name}</td>
                    <td className="ab-num">{dmy(d.valid_from)} – {dmy(d.valid_to)}</td>
                    <td>{d.revoked_at ? <Badge tone="plain">Завершено {dmy(d.revoked_at)}</Badge> : d.is_active ? <Badge tone="success">Діє</Badge> : future ? <Badge tone="plain">Заплановано</Badge> : <Badge tone="plain">Минуло</Badge>}</td>
                    <td className="actions">{manage && !d.revoked_at && (d.is_active || future) && <Btn size="sm" kind="ghost" busy={revoke.isPending} onClick={() => revoke.mutate(d.id!)}>Завершити зараз</Btn>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Panel>
      {manage && (
        <Panel title="Призначити заступника">
          <div className="form-grid form-grid--3">
            <Field label="Хто заміщує" req>
              {(id) => <div className="ab-input"><select id={id} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Оберіть</option>{users.data?.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select><Icon name="chevron-down" size="sm" /></div>}
            </Field>
            <Field label="З">{(id) => <div className="ab-input"><input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>}</Field>
            <Field label="По">{(id) => <div className="ab-input"><input id={id} type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></div>}</Field>
            <Field label="Коментар" opt className="span-3">{(id) => <div className="ab-input"><input id={id} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Наприклад: відпустка" /></div>}</Field>
          </div>
          <ErrorNotice error={create.error ?? revoke.error} />
          <div className="mt-3"><Btn kind="primary" busy={create.isPending} disabled={!to} onClick={() => create.mutate()}>Призначити</Btn></div>
        </Panel>
      )}
    </div>
  );
}

/* ---------- Видимість і строки ---------- */
const NUM_FIELDS: { k: keyof S['Settings']; label: string; unit: string; hint?: string }[] = [
  { k: 'buffer_before_default_min', label: 'Буфер до заходу', unit: 'хв', hint: 'Дзен-сад і Тераса мають власні значення в картці залу' },
  { k: 'buffer_after_default_min', label: 'Буфер після заходу', unit: 'хв' },
  { k: 'turnover_warn_min', label: 'Щільна зміна: підсвічувати, якщо між заходами в залі менше', unit: 'хв' },
  { k: 'meal_gap_min', label: 'Розрив між кава-паузами й обідами різних груп в одній зоні', unit: 'хв' },
  { k: 'utilization_norm_hours', label: 'Норма завантаження залу', unit: 'год у роб. день', hint: 'Знаменник відсотка завантаження: норма × робочі дні. Заброньовані години рахуються всі, і поза нормою' },
  { k: 'admin_response_working_hours', label: 'Строк відповіді адміністратора', unit: 'роб. год' },
  { k: 'hold_default_working_days', label: 'Резерв за замовчуванням', unit: 'роб. дн.' },
  { k: 'hold_extension_working_days', label: 'Продовження резерву', unit: 'роб. дн.' },
  { k: 'late_cancellation_working_days', label: 'Скасування вважається пізнім, якщо до заходу менше', unit: 'роб. дн.' },
  { k: 'interception_working_days', label: 'Перехоплення: слот зайняли протягом', unit: 'роб. дн.' },
  { k: 'reliability_attention_late_per_quarter', label: 'Позначка «увага»: пізніх скасувань за квартал', unit: 'шт.' },
  { k: 'reliability_attention_cancel_share', label: 'Позначка «увага»: частка скасувань понад', unit: '%' },
  { k: 'provider_link_days', label: 'Посилання з листа виконавцю діє', unit: 'дн.' },
];

function SystemSettings() {
  const qc = useQueryClient();
  const s = useSettings();
  const [draft, setDraft] = useState<S['Settings'] | null>(null);
  useEffect(() => { if (s.data && !draft) setDraft(s.data); }, [s.data, draft]);
  const m = useMutation({ mutationFn: (body: S['Settings']) => call(api.PATCH('/settings', { body })), onSuccess: (d) => { qc.setQueryData(['settings'], d); setDraft(d); qc.invalidateQueries({ queryKey: ['calendar'] }); } });
  if (!draft) return <Skeleton rows={6} />;
  const changed = JSON.stringify(draft) !== JSON.stringify(s.data);
  return (
    <div className="stack">
      <Panel title="Що HR бачать про чужі заходи">
        <div className="ab-choices" role="radiogroup" aria-label="Видимість">
          <button type="button" className="ab-choice" aria-pressed={draft.busy_visibility === 'busy_only'} onClick={() => setDraft({ ...draft, busy_visibility: 'busy_only' })}>Лише «зайнято»</button>
          <button type="button" className="ab-choice" aria-pressed={draft.busy_visibility === 'titles'} onClick={() => setDraft({ ...draft, busy_visibility: 'titles' })}>Назва заходу і бізнес</button>
        </div>
        <p className="muted small mt-2">Фахівці Академії й керівники бачать усе. Свої заходи HR бачать повністю в обох режимах.</p>
      </Panel>
      <Panel title="Строки і пороги">
        <div className="form-grid">
          {NUM_FIELDS.map((f) => (
            <Field key={f.k} label={f.label} hint={f.hint}>
              {(id) => (
                <div className="ab-input field-narrow">
                  <input id={id} inputMode="decimal" value={String(draft[f.k] ?? '')} onChange={(e) => setDraft({ ...draft, [f.k]: e.target.value === '' ? undefined : Number(e.target.value.replace(',', '.')) })} />
                  <span className="ab-input__suffix">{f.unit}</span>
                </div>
              )}
            </Field>
          ))}
          <div className="ab-field span-2">
            <label className="ab-switch"><input type="checkbox" checked={!!draft.pending_holds_slot} onChange={(e) => setDraft({ ...draft, pending_holds_slot: e.target.checked })} />Заявка на погодженні тримає слот (інші не можуть подати заявку на цей час)</label>
          </div>
        </div>
      </Panel>
      <ErrorNotice error={m.error} />
      <div className="row gap-2">
        <Btn kind="primary" busy={m.isPending} disabled={!changed} onClick={() => m.mutate(draft)}>Зберегти</Btn>
        {changed && <Btn kind="ghost" onClick={() => setDraft(s.data!)}>Скасувати зміни</Btn>}
        {m.isSuccess && !changed && <span className="muted small" role="status">Збережено</span>}
      </div>
    </div>
  );
}

/* ---------- Журнал дій ---------- */
const CAT: Record<string, string> = { booking: 'Заявки', services: 'Служби', approval_rules: 'Правила без погодження', delegation: 'Делегування', settings: 'Налаштування', rooms: 'Зали', equipment: 'Техніка', access: 'Входи й ролі', reports: 'Звіти', demo: 'Стенд' };

function Audit() {
  const [cat, setCat] = useState('');
  const [offset, setOffset] = useState(0);
  const q = useQuery({
    queryKey: ['audit', cat, offset],
    queryFn: () => call(api.GET('/audit', { params: { query: { category: cat || undefined, limit: 50, offset } } })),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="stack">
      <div className="filters">
        <label className="ab-input"><span className="sr-only">Розділ</span>
          <select value={cat} onChange={(e) => { setCat(e.target.value); setOffset(0); }}>
            <option value="">Усі дії</option>
            {Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select><Icon name="chevron-down" size="sm" />
        </label>
        <span className="muted small">Усього: {q.data?.total ?? '…'}</span>
      </div>
      <Panel flush>
        {!q.data ? <div className="pad"><Skeleton rows={8} /></div> : (
          <table className={cx('ab-table', q.isFetching && 'is-stale')}>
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
          </table>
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
