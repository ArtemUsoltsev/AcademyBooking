/**
 * «Мої завдання» виконавця (docs/20-screens.md, 4.7). Відкривається з листа без пароля, тому зроблено під телефон:
 * спершу те, що чекає відповіді (термінові першими), далі групи за часом, кнопки 44 px на всю ширину, «змінено» з переліком змін.
 * Адміністратор бачить тут запити всіх служб — для нього групи скорочено з «Показати ще».
 */
import { OrderSupplier, OrderedVia } from '../features/OrderSupplier';
import { MealsPanel } from '../features/MealsPanel';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, ApiError, call, type S } from '../api/client';
import { can, useInvalidate, useMe, useReference } from '../api/queries';
import { weekdayDm, at, dm, hm, isPast, kyiv, nowKyiv, people, plural, relative, quote } from '../lib/format';
import { SR_STATUS } from '../lib/labels';
import { announce, confirmAction } from '../ui/feedback';
import { Badge, Btn, Empty, ErrorNotice, Icon, LoadError, PageHead, Skeleton, TabPanel, Tabs, cx } from '../ui/ui';
import { MAX } from '../lib/limits';

type Group = 'await' | 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'done';
const GROUP: Record<Group, string> = { await: 'Чекають вашої відповіді', overdue: 'Прострочено', today: 'Сьогодні', tomorrow: 'Завтра', week: 'Цей тиждень', later: 'Пізніше', done: 'Виконано' };
const ORDER: Group[] = ['await', 'overdue', 'today', 'tomorrow', 'week', 'later', 'done'];
type Details = Partial<S['TaskDetails']>;
/** Скільки запитів просити за раз; решта — за кнопкою. */
const PAGE = 200;
type Item = NonNullable<S['Task']['items']>[number];
type RefItem = S['Reference']['service_items'][number];

/** Скільки карток групи показати одразу: адміністратор бачить сотні запитів усіх служб. */
const SHOWN = { admin: 8, provider: 20 };

/**
 * День, за яким сортуємо й групуємо: найближчий, що ще не минув, або останній. Захід на три дні
 * на другий день — «Сьогодні», а не «Прострочено».
 */
function dayOf(t: S['Task']) {
  const slots = ((t.details ?? {}) as Details).slots ?? [];
  return (slots.find((s) => !isPast(s.end_at)) ?? slots.at(-1))?.start_at ?? t.first_start_at;
}
const dayDiff = (iso: string) => kyiv(iso).startOf('day').diff(nowKyiv().startOf('day'), 'days').days;

function groupOf(t: S['Task']): Group {
  if (t.status === 'done' || t.status === 'cancelled') return 'done';
  // нове або змінене, що треба прийняти, — над усім іншим
  if (t.allowed_actions?.includes('accept')) return 'await';
  if (t.status === 'sent' && t.accept_due_at && isPast(t.accept_due_at)) return 'overdue';
  const day = dayOf(t);
  if (!day) return 'later';
  const diff = dayDiff(day);
  if (diff < 0) return t.status === 'accepted' || t.status === 'problem' ? 'overdue' : 'done';
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff < 7) return 'week';
  return 'later';
}

/** Термінові першими, далі ті, чий строк прийняття ближчий. */
const awaitOrder = (a: S['Task'], b: S['Task']) =>
  Number(!!b.is_urgent) - Number(!!a.is_urgent)
  || (a.accept_due_at ?? a.first_start_at ?? '9').localeCompare(b.accept_due_at ?? b.first_start_at ?? '9');

/** Кількість словами за одиницею з каталогу, без символу множення (правило власника). */
function itemText(i: Item, ref: RefItem[] | undefined) {
  if (!i.quantity) return i.name;
  const n = i.quantity;
  const unit = ref?.find((r) => r.id === i.service_item_id)?.unit;
  if (unit === 'per_person') return `${i.name}: ${n} ${plural(n, 'порція', 'порції', 'порцій')}`;
  if (unit === 'per_hour') return `${i.name}: ${n} ${plural(n, 'година', 'години', 'годин')}`;
  if (unit === 'per_item') return `${i.name}: ${n} шт.`;
  return `${i.name}: ${n}`;
}

const slotText = (s: { start_at: string; end_at: string }) => `${weekdayDm(s.start_at)}, ${hm(s.start_at)}–${hm(s.end_at)}`;
const serveText = (i: Item, days: boolean) => `${i.name} ${i.until ? `з ${hm(i.serve_at)} до ${hm(i.until)}` : `о ${hm(i.serve_at)}`}${days ? `, ${dm(i.serve_at)}` : ''}${i.place ? `, ${i.place}` : ''}`;

export function Tasks() {
  const me = useMe();
  const ref = useReference();
  const [sp, setSp] = useSearchParams();
  const all = can(me.data, 'service.view.all');
  const code = sp.get('service') ?? '';
  const view: 'open' | 'done' = sp.get('view') === 'done' ? 'done' : 'open';
  const setParam = (k: string, v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); n.delete('request'); return n; });
  const [more, setMore] = useState<Set<Group>>(new Set());
  // запит до заходу, що минув понад 3 дні тому, — згорнуто, але його ще можна закрити: інакше у звітах він назавжди «не виконано»
  const staleBefore = nowKyiv().minus({ days: 3 }).toISODate()!;
  const [showStale, setShowStale] = useState(false);
  const [limitAll, setLimitAll] = useState(PAGE);
  const q = useQuery({
    queryKey: ['tasks', view, code, limitAll],
    queryFn: () => call(api.GET('/tasks', { params: { query: view === 'open'
      ? { status: all ? 'planned,sent,accepted,problem' : 'sent,accepted,problem', service_code: code || undefined, limit: limitAll }
      : { status: 'done', from: nowKyiv().minus({ days: 14 }).toISODate()!, service_code: code || undefined, limit: limitAll } } })),
    refetchInterval: 60_000,
    placeholderData: (prev, was) => (was?.queryKey[1] === view ? prev : undefined), // чужа вкладка не має показати свої кнопки
  });
  const focus = sp.get('request');
  const stale = (t: S['Task']) => { const day = dayOf(t); return view === 'open' && !!day && !isoAfter(day, staleBefore); };
  const loaded = q.data?.items ?? [];
  const items = loaded.filter((t) => showStale || t.id === focus || !stale(t)) /* запит з посилання показуємо, хоч би який давній */;
  const staleCount = loaded.filter(stale).length;
  const groups = ORDER
    .map((g) => ({
      g,
      list: items.filter((t) => groupOf(t) === g).sort(
        g === 'await' ? awaitOrder
          // виконані — новіші першими: щойно позначене видно зверху
          : g === 'done' ? (a, b) => (b.done_at ?? b.first_start_at ?? '').localeCompare(a.done_at ?? a.first_start_at ?? '')
            : (a, b) => (dayOf(a) ?? '').localeCompare(dayOf(b) ?? '')),
    }))
    .filter((x) => x.list.length);
  // одна жовта кнопка на екран: у картки з листа, інакше в першої, що чекає дії
  const flat = groups.flatMap((x) => x.list);
  const lead = (focus && flat.some((t) => t.id === focus) ? focus : flat.find((t) => t.allowed_actions?.some((a) => a === 'accept' || a === 'done'))?.id) ?? null;
  const service = me.data?.user.service_type_codes?.map((c) => ref.data?.service_types.find((t) => t.code === c)?.name).filter(Boolean).join(', ');
  const waiting = groups.find((x) => x.g === 'await')?.list.length ?? 0;
  const catering = !all && !!me.data?.user.service_type_codes?.includes('catering');
  const limit = all ? SHOWN.admin : SHOWN.provider;

  // посилання з листа (?request=…): прокрутити до картки й поставити на неї фокус — один раз, коли дані прийшли
  const scrolled = useRef<string | null>(null);
  useEffect(() => {
    if (!focus || !q.data || scrolled.current === focus) return;
    const el = document.getElementById(`task-${focus}`);
    if (!el) return;
    scrolled.current = focus;
    el.scrollIntoView({ block: 'start' });
    el.focus({ preventScroll: true });
  }, [focus, q.data]);

  const sub = all
    ? 'Запити всіх служб. Виконавці бачать лише свою службу і лише надіслані запити.'
    : [service && `Служба: ${service}`, view === 'open' && waiting > 0 && `${waiting} ${plural(waiting, 'запит чекає', 'запити чекають', 'запитів чекають')} вашої відповіді`].filter(Boolean).join(' · ') || undefined;

  const groupEls = groups.map(({ g, list }) => {
    const open = more.has(g) || (focus && list.findIndex((t) => t.id === focus) >= limit);
    const shown = open ? list : list.slice(0, limit);
    return (
      <section key={g} className={cx('task-group', g === 'await' && 'task-group--await')} aria-labelledby={`tg-${g}`}>
        <h2 id={`tg-${g}`} className={cx(g === 'overdue' && 'danger-text')}>{GROUP[g]} <span className="muted ab-num">{list.length}</span></h2>
        <div className="stack stack--tight">{shown.map((t) => <TaskCard key={t.id} t={t} focus={t.id === focus} lead={t.id === lead} showService={all} refItems={ref.data?.service_items} />)}</div>
        {shown.length < list.length && (
          <Btn kind="ghost" className="task-group__more" onClick={() => setMore(new Set(more).add(g))}>Показати ще {list.length - shown.length}</Btn>
        )}
      </section>
    );
  });
  // розклад харчування кейтерингу — згорнутий і після запитів, які треба прийняти
  const awaitFirst = groups[0]?.g === 'await' ? 1 : 0;

  return (
    <div className="page page--narrow tasks-page">
      <PageHead title={all ? 'Запити службам' : 'Мої завдання'} sub={sub} />
      <div className="row gap-2 wrap">
        <Tabs id="task-tabs" label="Які запити показати" value={view} onChange={(v) => setParam('view', v === 'done' ? 'done' : '')} tabs={[{ value: 'open', label: 'Активні' }, { value: 'done', label: 'Виконані за 2 тижні' }]} />
        {all && (
          <label className="ab-input">
            <span className="sr-only">Служба</span>
            <select value={code} onChange={(e) => { setMore(new Set()); setParam('service', e.target.value); }}>
              <option value="">Усі служби</option>
              {ref.data?.service_types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
            </select>
            <Icon name="chevron-down" size="sm" />
          </label>
        )}
      </div>
      <TabPanel tabsId="task-tabs" value={view}>
      {q.data ? <ErrorNotice error={q.error} title="Перелік не оновився" /> : <LoadError error={q.error} title="Завдання не завантажились" busy={q.isFetching} onRetry={() => { void q.refetch(); }} />}
      {q.isPending ? <Skeleton rows={6} /> : !q.data ? null : groups.length === 0 ? (
        <>
          <Empty title={view === 'open' ? 'Нових запитів немає' : 'За два тижні нічого не виконано'}>
            {view === 'open' ? 'Коли Академія надішле запит вашій службі, він з\'явиться тут і прийде листом.' : 'Позначені виконаними запити з\'являться тут.'}
          </Empty>
          {catering && view === 'open' && <MealsPanel linkToBookings={false} folded />}
        </>
      ) : (
        <>
          {groupEls.slice(0, awaitFirst)}
          {catering && view === 'open' && <MealsPanel linkToBookings={false} folded />}
          {groupEls.slice(awaitFirst)}
        </>
      )}
      </TabPanel>
      {staleCount > 0 && !showStale && (
        <div className="row gap-2 wrap"><span className="muted small">Ще {staleCount} {plural(staleCount, 'запит', 'запити', 'запитів')} до заходів, що минули понад 3 дні тому, без позначки «Виконано».</span>
          <Btn size="sm" kind="ghost" onClick={() => setShowStale(true)}>Показати й закрити</Btn></div>
      )}
      {q.data && loaded.length < q.data.total && (
        <div className="row gap-2 wrap"><span className="muted small" aria-live="polite">Завантажено {loaded.length} з {q.data.total}.</span>
          {limitAll < 500 && <Btn size="sm" kind="ghost" busy={q.isFetching} onClick={() => setLimitAll((n) => Math.min(500, n + PAGE))}>Завантажити ще</Btn>}
          {limitAll >= 500 && all && <span className="muted small">Оберіть службу, щоб побачити решту.</span>}</div>
      )}
    </div>
  );
}
const isoAfter = (iso: string, date: string) => kyiv(iso).toISODate()! >= date;

function TaskCard({ t, focus, lead, showService, refItems }: { t: S['Task']; focus: boolean; lead: boolean; showService: boolean; refItems?: RefItem[] }) {
  const inv = useInvalidate();
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ordering, setOrdering] = useState(false);
  const d = (t.details ?? {}) as Details;
  const slots = d.slots ?? [];
  const A = new Set(t.allowed_actions ?? []);
  const title = t.items?.map((i) => itemText(i, refItems)).join('; ') || t.service_name || 'Запит';
  const act = useMutation({
    mutationFn: (kind: 'accept' | 'done' | 'problem' | 'reopen') => {
      const p = { params: { path: { id: t.id } } };
      if (kind === 'accept') return call(api.POST('/tasks/{id}/accept', p));
      if (kind === 'reopen') return call(api.POST('/tasks/{id}/reopen', p));
      if (kind === 'done') return call(api.POST('/tasks/{id}/done', { ...p, body: { comment: null } }));
      return call(api.POST('/tasks/{id}/problem', { ...p, body: { comment: problem!.trim() } }));
    },
    onSuccess: (_r, kind) => {
      setProblem(null);
      announce(kind === 'accept' ? (t.status === 'problem' ? `Проблему розв'язано, запит знову в роботі: ${title}` : `Прийнято: ${title}`) : kind === 'reopen' ? `Повернуто в роботу: ${title.replace(/\.$/, '')}. Запит — у вкладці «Активні»` : kind === 'done' ? `Позначено виконаним: ${title.replace(/\.$/, '')}. Запит — у вкладці «Виконані»` : 'Проблему надіслано: адміністратор отримає сповіщення');
      inv();
      // кнопка, що мала фокус, зникла: фокус на саму картку, щоб не опинитися на початку сторінки
      const card = cardRef.current;
      const next = card?.nextElementSibling as HTMLElement | null;
      setTimeout(() => { // список оновиться після відповіді сервера: картка може зникнути, тоді фокус — на сусідню або на заголовок
        if (document.activeElement && document.activeElement !== document.body) return;
        const el = [card, next].find((x) => x && document.contains(x)) ?? document.querySelector<HTMLElement>('.app__main');
        el?.focus({ preventScroll: true });
      }, 400);
      if (card && document.contains(card)) card.focus({ preventScroll: true });
    },
    onError: (e) => { if (e instanceof ApiError && (e.stale || e.status === 409)) inv(); },
  });

  // до дня заходу «Виконано» — найчастіше помилка: окреме попередження. Помилкову позначку можна повернути в роботу.
  const markDone = async () => {
    const last = slots.at(-1)?.start_at ?? t.first_start_at;
    const ahead = last && dayDiff(last) > 0;
    const ok = await confirmAction(ahead ? {
      title: slots.length > 1 ? 'Попереду ще є дні заходу' : 'Захід ще не відбувся',
      body: <p>Захід {quote(t.booking_title)}{slots.length > 1 ? ': останній день — ' : ' відбудеться '}{relative(last)}. Позначайте запит виконаним, коли все подано.</p>,
      confirm: 'Все одно позначити',
    } : {
      title: 'Позначити виконаним?',
      body: <p>{title}. Захід {quote(t.booking_title)}. Помилкову позначку можна повернути у вкладці «Виконані».</p>,
      confirm: 'Позначити виконаним',
    });
    if (ok) act.mutate('done');
  };

  // на телефоні клавіатура закриває кнопки під полем: коли видима область змінюється, показуємо їх
  useEffect(() => {
    if (problem == null) return;
    const vv = window.visualViewport;
    const show = () => actionsRef.current?.scrollIntoView({ block: 'nearest' });
    vv?.addEventListener('resize', show);
    return () => vv?.removeEventListener('resize', show);
  }, [problem == null]);

  const overdue = t.status === 'sent' && t.accept_due_at && isPast(t.accept_due_at);
  const serve = t.items?.filter((i) => i.serve_at) ?? [];
  return (
    <article ref={cardRef} tabIndex={-1} aria-labelledby={titleId}
      className={cx('ab-task', t.changed_since_sent && 'ab-task--changed', overdue && 'ab-task--overdue', focus && 'is-focus')} id={`task-${t.id}`}>
      <div className="row gap-2 wrap">
        <Badge tone={t.status === 'problem' ? 'danger' : t.status === 'done' ? 'success' : t.status === 'accepted' ? 'success' : t.status === 'planned' ? 'plain' : 'warning'}>{SR_STATUS[t.status]}</Badge>
        {t.is_urgent && <Badge tone="danger">Терміново</Badge>}
        {t.changed_since_sent && <Badge tone="warning" icon="refresh">Змінено</Badge>}
        {showService && <span className="muted small">{t.service_name}</span>}
      </div>
      <div className="ab-task__title" id={titleId}>{title}</div>
      <div className="ab-task__meta">
        {slots.length < 2 && <span><Icon name="clock" size="sm" />{slots[0] ? slotText(slots[0]) : relative(t.first_start_at)}</span>}
        {slots.length < 2 && <span><Icon name="room" size="sm" />{t.rooms}</span>}
        {!!d.participants && <span><Icon name="users" size="sm" />{people(d.participants)}</span>}
        {d.layout && <span><Icon name="layout" size="sm" />{d.layout}</span>}
      </div>
      {slots.length > 1 && (
        <ul className="plain-list small ab-num" aria-label="Дні заходу">
          {slots.map((s, i) => <li key={i} className={cx(isPast(s.end_at) && 'muted')}>{slotText(s)}{s.room && ` · ${s.room}`}{isPast(s.end_at) && ' · минув'}</li>)}
        </ul>
      )}
      {serve.length > 0 && <div className="small">Подача: {serve.map((i) => serveText(i, slots.length > 1)).join('; ')}</div>}
      <div className="small muted">Захід: {t.booking_title} · <span className="ab-num">{t.booking_number}</span></div>
      {d.dietary_notes && <div className="small"><b>Харчування:</b> {d.dietary_notes}</div>}
      {d.responsible?.name && (
        <div className="ab-task__onsite">
          <div className="small"><b>На місці:</b> {d.responsible.name}</div>
          {d.responsible.phone && (
            <a className="ab-btn ab-task__call" href={`tel:${d.responsible.phone.replace(/[^\d+]/g, '')}`} aria-label={`Подзвонити ${d.responsible.phone}, ${d.responsible.name}`}>
              <Icon name="phone" size="sm" />Подзвонити <span className="ab-num">{d.responsible.phone}</span>
            </a>
          )}
        </div>
      )}
      {t.changed_since_sent && !!t.changes?.length && (
        <div className="ab-task__diff"><ul className="plain-list">{t.changes.map((c, i) => <li key={i}>{c.summary} <span className="muted">· {at(c.at)}</span></li>)}</ul></div>
      )}
      {t.status === 'sent' && t.accept_due_at && <div className={cx('small', overdue && 'danger-text')}>{overdue ? 'Прийняти треба було' : 'Прийміть до'} {relative(t.accept_due_at)}</div>}
      {t.provider_comment && <div className="small">{showService ? 'Коментар служби' : 'Ваш коментар'}: {quote(t.provider_comment)}</div>}
      <OrderedVia r={t} executor />
      {A.has('order') && (ordering
        ? <OrderSupplier r={t} onDone={inv} onClose={() => setOrdering(false)} />
        : <div><Btn size="sm" kind="ghost" icon="mail" onClick={() => setOrdering(true)}>{t.channel === 'supplier' ? 'Замовити інакше' : 'Замовити в постачальника'}</Btn></div>)}

      {problem != null ? (
        <div className="stack stack--tight">
          <label className="ab-input ab-input--area"><span className="sr-only">Що не так</span><textarea autoFocus rows={3} maxLength={MAX.text} value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="Що не так і що можете запропонувати" /></label>
          <div className="ab-task__actions" ref={actionsRef}>
            <Btn kind="danger" busy={act.isPending} disabled={!problem.trim()} aria-describedby={titleId} onClick={() => act.mutate('problem')}>Повідомити про проблему</Btn>
            <Btn kind="ghost" onClick={() => setProblem(null)}>Назад</Btn>
          </div>
        </div>
      ) : A.size > 0 && (A.has('accept') || A.has('done') || A.has('problem') || A.has('reopen')) && (
        <div className="ab-task__actions">
          {A.has('accept') && <Btn kind={lead ? 'primary' : undefined} busy={act.isPending && act.variables === 'accept'} aria-describedby={titleId} onClick={() => act.mutate('accept')}>{t.status === 'problem' ? 'Проблему розв\'язано' : t.changed_since_sent ? 'Прийняти зміни' : 'Прийняти'}</Btn>}
          {A.has('done') && !A.has('accept') && <Btn kind={lead ? 'primary' : undefined} busy={act.isPending && act.variables === 'done'} aria-describedby={titleId} onClick={markDone}>Позначити виконаним</Btn>}
          {A.has('reopen') && <Btn kind="ghost" busy={act.isPending && act.variables === 'reopen'} aria-describedby={titleId} onClick={() => act.mutate('reopen')}>Повернути в роботу</Btn>}
          {A.has('problem') && <Btn aria-describedby={titleId} onClick={() => setProblem('')}>Є проблема</Btn>}
        </div>
      )}
      <ErrorNotice error={act.error} />
      <Link className="small" to={`/bookings/${t.booking_id}`} hidden={!showService}>Відкрити заявку</Link>
    </article>
  );
}
