/**
 * «Мої завдання» виконавця (docs/20-screens.md, 4.7). Відкривається з листа без пароля, тому зроблено під телефон:
 * групи за часом, кнопки 44 px на всю ширину, «змінено» з переліком змін.
 */
import { OrderSupplier, OrderedVia } from '../features/OrderSupplier';
import { MealsPanel } from '../features/MealsPanel';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, call, type S } from '../api/client';
import { can, useInvalidate, useMe, useReference } from '../api/queries';
import { at, hm, isPast, kyiv, nowKyiv, plural, relative } from '../lib/format';
import { SR_STATUS } from '../lib/labels';
import { Badge, Btn, Empty, ErrorNotice, Icon, PageHead, Skeleton, Tabs, cx } from '../ui/ui';

type Group = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'done';
const GROUP: Record<Group, string> = { overdue: 'Прострочено', today: 'Сьогодні', tomorrow: 'Завтра', week: 'Цей тиждень', later: 'Пізніше', done: 'Виконано' };
type Details = { participants?: number; layout?: string | null; dietary_notes?: string | null; notes?: string | null; responsible?: { name?: string; phone?: string | null }; slots?: { room?: string; start_at: string; end_at: string }[] };

function groupOf(t: S['Task']): Group {
  if (t.status === 'done' || t.status === 'cancelled') return 'done';
  if (t.status === 'sent' && t.accept_due_at && isPast(t.accept_due_at)) return 'overdue';
  if (!t.first_start_at) return 'later';
  const d = kyiv(t.first_start_at).startOf('day'), now = nowKyiv().startOf('day');
  const diff = d.diff(now, 'days').days;
  if (diff < 0) return t.status === 'accepted' || t.status === 'problem' ? 'overdue' : 'done';
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff < 7) return 'week';
  return 'later';
}

export function Tasks() {
  const me = useMe();
  const ref = useReference();
  const [sp, setSp] = useSearchParams();
  const all = can(me.data, 'service.view.all');
  const code = sp.get('service') ?? '';
  const [view, setView] = useState<'open' | 'done'>('open');
  // запит до заходу, що минув понад 3 дні тому, — уже історія: не тримаємо його серед активних
  const staleBefore = nowKyiv().minus({ days: 3 }).toISODate()!;
  const q = useQuery({
    queryKey: ['tasks', view, code],
    queryFn: () => call(api.GET('/tasks', { params: { query: view === 'open'
      ? { status: all ? 'planned,sent,accepted,problem' : 'sent,accepted,problem', service_code: code || undefined }
      : { status: 'done', from: nowKyiv().minus({ days: 14 }).toISODate()!, service_code: code || undefined } } })),
    refetchInterval: 60_000,
  });
  const focus = sp.get('request');
  const stale = (t: S['Task']) => view === 'open' && !!t.first_start_at && !isoAfter(t.first_start_at, staleBefore);
  const items = (q.data ?? []).filter((t) => !stale(t));
  const staleCount = (q.data ?? []).length - items.length;
  const groups = (['overdue', 'today', 'tomorrow', 'week', 'later', 'done'] as Group[])
    .map((g) => ({ g, list: items.filter((t) => groupOf(t) === g).sort((a, b) => (a.first_start_at ?? '').localeCompare(b.first_start_at ?? '')) }))
    .filter((x) => x.list.length);
  // одна жовта кнопка на екран: у картки з листа, інакше в першої, що чекає дії
  const flat = groups.flatMap((x) => x.list);
  const lead = (focus && flat.some((t) => t.id === focus) ? focus : flat.find((t) => t.allowed_actions?.some((a) => a === 'accept' || a === 'done'))?.id) ?? null;
  const service = me.data?.user.service_type_codes?.map((c) => ref.data?.service_types.find((t) => t.code === c)?.name).filter(Boolean).join(', ');

  return (
    <div className="page page--narrow">
      <PageHead title="Мої завдання" sub={all ? 'Запити всіх служб. Виконавці бачать лише свою службу і лише надіслані запити.' : service ? `Служба: ${service}` : undefined} />
      {!all && me.data?.user.service_type_codes?.includes('catering') && <MealsPanel linkToBookings={false} />}
      <div className="row gap-2 wrap">
        <Tabs value={view} onChange={setView} tabs={[{ value: 'open', label: 'Активні' }, { value: 'done', label: 'Виконані за 2 тижні' }]} />
        {all && (
          <label className="ab-input">
            <span className="sr-only">Служба</span>
            <select value={code} onChange={(e) => setSp(e.target.value ? { service: e.target.value } : {})}>
              <option value="">Усі служби</option>
              {ref.data?.service_types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
            </select>
            <Icon name="chevron-down" size="sm" />
          </label>
        )}
      </div>
      <ErrorNotice error={q.error} title="Завдання не завантажились" />
      {q.isPending ? <Skeleton rows={6} /> : groups.length === 0 ? (
        <Empty title={view === 'open' ? 'Нових запитів немає' : 'За два тижні нічого не виконано'}>
          {view === 'open' ? 'Коли Академія надішле запит вашій службі, він з\'явиться тут і прийде листом.' : undefined}
        </Empty>
      ) : groups.map(({ g, list }) => (
        <section key={g} className="task-group">
          <h2 className={cx(g === 'overdue' && 'danger-text')}>{GROUP[g]} <span className="muted ab-num">{list.length}</span></h2>
          <div className="stack stack--tight">{list.map((t) => <TaskCard key={t.id} t={t} focus={t.id === focus} lead={t.id === lead} showService={all} />)}</div>
        </section>
      ))}
      {staleCount > 0 && <p className="muted small">Ще {staleCount} {plural(staleCount, 'запит', 'запити', 'запитів')} до заходів, що минули понад 3 дні тому, без відмітки «Виконано». Вони в звітах, тут не показуються.</p>}
    </div>
  );
}
const isoAfter = (iso: string, date: string) => kyiv(iso).toISODate()! >= date;

function TaskCard({ t, focus, lead, showService }: { t: S['Task']; focus: boolean; lead: boolean; showService: boolean }) {
  const inv = useInvalidate();
  const [problem, setProblem] = useState<string | null>(null);
  const [ordering, setOrdering] = useState(false);
  const d = (t.details ?? {}) as Details;
  const A = new Set(t.allowed_actions ?? []);
  const act = useMutation({
    mutationFn: (kind: 'accept' | 'done' | 'problem') => {
      const p = { params: { path: { id: t.id } } };
      if (kind === 'accept') return call(api.POST('/tasks/{id}/accept', p));
      if (kind === 'done') return call(api.POST('/tasks/{id}/done', { ...p, body: { comment: null } }));
      return call(api.POST('/tasks/{id}/problem', { ...p, body: { comment: problem!.trim() } }));
    },
    onSuccess: () => { setProblem(null); inv(); },
  });
  const overdue = t.status === 'sent' && t.accept_due_at && isPast(t.accept_due_at);
  const slot = d.slots?.[0];
  return (
    <article className={cx('ab-task', t.changed_since_sent && 'ab-task--changed', overdue && 'ab-task--overdue', focus && 'is-focus')} id={`task-${t.id}`}>
      <div className="row gap-2 wrap">
        <Badge tone={t.status === 'problem' ? 'danger' : t.status === 'done' ? 'success' : t.status === 'accepted' ? 'success' : t.status === 'planned' ? 'plain' : 'warning'}>{SR_STATUS[t.status]}</Badge>
        {t.is_urgent && <Badge tone="danger">Терміново</Badge>}
        {t.changed_since_sent && <Badge tone="warning" icon="refresh">Змінено</Badge>}
        {showService && <span className="muted small">{t.service_name}</span>}
      </div>
      <div className="ab-task__title">{t.items?.map((i) => `${i.name}${i.quantity ? ` × ${i.quantity}` : ''}`).join(', ')}</div>
      <div className="ab-task__meta">
        <span><Icon name="clock" size="sm" />{slot ? `${kyiv(slot.start_at).setLocale('uk').toFormat('ccc dd.MM')}, ${hm(slot.start_at)}–${hm(slot.end_at)}` : relative(t.first_start_at)}</span>
        <span><Icon name="room" size="sm" />{t.rooms}</span>
        {d.participants && <span><Icon name="users" size="sm" />{d.participants} осіб</span>}
        {d.layout && <span><Icon name="layout" size="sm" />{d.layout}</span>}
      </div>
      {t.items?.some((i) => i.serve_at) && <div className="small">Подача: {t.items.filter((i) => i.serve_at).map((i) => `${i.name} о ${hm(i.serve_at)}${i.until ? `–${hm(i.until)}` : ''}${i.place ? `, ${i.place}` : ''}`).join('; ')}</div>}
      <div className="small muted">Захід: {t.booking_title} · <span className="ab-num">{t.booking_number}</span></div>
      {d.dietary_notes && <div className="small"><b>Харчування:</b> {d.dietary_notes}</div>}
      {d.responsible?.name && (
        <div className="small"><b>На місці:</b> {d.responsible.name}{d.responsible.phone && <>, <a href={`tel:${d.responsible.phone}`}>{d.responsible.phone}</a></>}</div>
      )}
      {t.changed_since_sent && !!t.changes?.length && (
        <div className="ab-task__diff"><b>Що змінилось:</b><ul className="plain-list">{t.changes.map((c, i) => <li key={i}>{c.summary} <span className="muted">· {at(c.at)}</span></li>)}</ul></div>
      )}
      {t.status === 'sent' && t.accept_due_at && <div className={cx('small', overdue && 'danger-text')}>{overdue ? 'Прийняти треба було' : 'Прийміть до'} {relative(t.accept_due_at)}</div>}
      {t.provider_comment && <div className="small">Ваш коментар: «{t.provider_comment}»</div>}
      <OrderedVia r={t as any} />
      {A.has('order') && (ordering
        ? <OrderSupplier r={t as any} onDone={inv} onClose={() => setOrdering(false)} />
        : <div><Btn size="sm" kind="ghost" icon="mail" onClick={() => setOrdering(true)}>{t.channel === 'supplier' ? 'Замовити інакше' : 'Замовити в постачальника'}</Btn></div>)}

      {problem != null ? (
        <div className="stack stack--tight">
          <label className="ab-input ab-input--area"><span className="sr-only">Що не так</span><textarea autoFocus value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="Що не так і що можете запропонувати" /></label>
          <div className="ab-task__actions">
            <Btn kind="danger" busy={act.isPending} disabled={!problem.trim()} onClick={() => act.mutate('problem')}>Надіслати проблему</Btn>
            <Btn kind="ghost" onClick={() => setProblem(null)}>Скасувати</Btn>
          </div>
        </div>
      ) : A.size > 0 && (
        <div className="ab-task__actions">
          {A.has('accept') && <Btn kind={lead ? 'primary' : undefined} busy={act.isPending && act.variables === 'accept'} onClick={() => act.mutate('accept')}>{t.changed_since_sent ? 'Прийняти зміни' : 'Прийняти'}</Btn>}
          {A.has('done') && !A.has('accept') && <Btn kind={lead ? 'primary' : undefined} busy={act.isPending && act.variables === 'done'} onClick={() => act.mutate('done')}>Виконано</Btn>}
          {A.has('problem') && <Btn onClick={() => setProblem('')}>Проблема</Btn>}
        </div>
      )}
      <ErrorNotice error={act.error} />
      <Link className="small" to={`/bookings/${t.booking_id}`} hidden={!showService}>Відкрити заявку</Link>
    </article>
  );
}
