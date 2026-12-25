/** «Сьогодні» адміністратора: за хвилину побачити все, що чекає дії (docs/20-screens.md, 4.1). */
import { useState, useSyncExternalStore } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { SR_STATUS } from '../lib/labels';
import { api, call, type S } from '../api/client';
import { can, useInvalidate, useMe } from '../api/queries';
import { BookingLine } from '../features/BookingLine';
import { MealsPanel } from '../features/MealsPanel';
import { CancelDialog, RejectDialog, WarningsConfirm, useApprove } from '../features/actions';
import { dm, hm, isoDate, kyiv, nowKyiv, people, plural, relative, quote } from '../lib/format';
import { announce } from '../ui/feedback';
import { Btn, Empty, ErrorNotice, Icon, LoadError, Notice, PageHead, Panel, Skeleton, StatusBadge, cx } from '../ui/ui';

type Filter = 'all' | 'pending' | 'holds' | 'changes';
const FILTERS: Filter[] = ['all', 'pending', 'holds', 'changes'];
/** Скільки проблем служб показати одразу: решту — за кнопкою, щоб «Заходи сьогодні» не з'їжджали вниз. */
const SERVICES_SHOWN = 5;
/** На телефоні черга згорнута до кількох заявок: адміністратор з телефона зазвичай погоджує одну-дві. */
const QUEUE_SHOWN_PHONE = 5;
const PHONE = '(max-width:640px)';
const usePhone = () => useSyncExternalStore((f) => { const m = matchMedia(PHONE); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, () => matchMedia(PHONE).matches);

const EMPTY: Record<Filter, [string, string]> = {
  all: ['Черга порожня', 'Нові заявки, резерви, що спливли, і запити на зміну з\'являтимуться тут.'],
  pending: ['Заявок на погодженні немає', 'Щойно замовник надішле заявку, вона з\'явиться тут.'],
  holds: ['Резервів, що спливли, немає', 'Тут з\'являться резерви, за якими треба вирішити: підтвердити, продовжити чи скасувати.'],
  changes: ['Запитів на зміну немає', 'Тут з\'являться зміни, які замовники просять у погоджених заявках.'],
};

export function Today() {
  const me = useMe();
  const today = useQuery({ queryKey: ['today'], queryFn: () => call(api.GET('/today')), refetchInterval: 60_000 });
  const queue = useQuery({
    queryKey: ['bookings', 'queue'],
    queryFn: () => call(api.GET('/bookings', { params: { query: { needs_action: true, limit: 100 } } })),
    refetchInterval: 60_000,
  });
  // фільтр черги в адресі: «Назад» повертає попередній, посилання можна переслати
  const [sp, setSp] = useSearchParams();
  const filter = (FILTERS.includes(sp.get('filter') as Filter) ? sp.get('filter') : 'all') as Filter;
  const setFilter = (f: Filter) => setSp(f === 'all' ? {} : { filter: f }, { replace: true });
  // один діалог на сторінку, а не два в кожному рядку черги
  const [dlg, setDlg] = useState<{ kind: 'reject' | 'cancel'; b: S['BookingSummary'] } | null>(null);
  const phone = usePhone();
  const [allQueue, setAllQueue] = useState(false);

  // «Сьогодні» — екран адміністратора; інших за прямою адресою ведемо до їхніх заявок
  if (me.data && !can(me.data, 'booking.approve')) return <Navigate to="/bookings" replace />;

  const t = today.data;
  const q = t?.queue;
  const items = (queue.data?.items ?? []).filter((b) =>
    filter === 'all' ? true
      : filter === 'pending' ? b.status === 'pending'
        : filter === 'holds' ? b.status === 'tentative' && b.needs_review
          : b.status !== 'pending' && !(b.status === 'tentative' && b.needs_review));

  const counters: { key: Filter; label: string; n: number; sub?: string; tone?: 'danger' }[] = [
    { key: 'pending', label: 'На погодженні', n: q?.pending ?? 0, sub: q?.overdue ? `з них прострочено ${q.overdue}` : undefined, tone: q?.overdue ? 'danger' : undefined },
    { key: 'holds', label: 'Резерви сплили', n: q?.holds_to_review ?? 0 },
    { key: 'changes', label: 'Запити на зміну', n: q?.change_requests ?? 0 },
  ];
  const [emptyTitle, emptyText] = EMPTY[filter];
  const shown = phone && !allQueue ? items.slice(0, QUEUE_SHOWN_PHONE) : items;

  return (
    <div className="page">
      <PageHead title="Сьогодні" sub={nowKyiv().setLocale('uk').toFormat('cccc, d MMMM')}
        actions={<Link className="ab-btn" to="/new"><Icon name="plus" size="sm" />Нова заявка</Link>} />
      <LoadError error={today.error ?? queue.error} title={t ? 'Дані не оновились' : 'Не вдалося завантажити дані'} busy={today.isFetching || queue.isFetching} onRetry={() => { void today.refetch(); void queue.refetch(); }} />
      <RoomConflicts list={t?.room_conflicts ?? []} />

      <div className="counters" role="group" aria-label="Фільтр черги">
        {counters.map((c) => (
          <button key={c.key} className={cx('counter', c.tone && `counter--${c.tone}`)} aria-pressed={filter === c.key} onClick={() => setFilter(filter === c.key ? 'all' : c.key)}>
            <span className="counter__n ab-num">{t ? c.n : '–'}</span>
            <span className="counter__label">{c.label}{c.sub && <small>{c.sub}</small>}</span>
          </button>
        ))}
        <Link className="counter" to="/rooms?tab=equipment">
          <span className="counter__n ab-num">{t?.equipment_issues ?? '–'}</span>
          <span className="counter__label">Несправна техніка<small>у залах</small></span>
        </Link>
      </div>

      <div className="today-grid">
        <Panel title={<h2 id="queue-head" tabIndex={-1}>{filter === 'all' ? 'Чекають вашої дії' : counters.find((c) => c.key === filter)?.label}</h2>}
          actions={filter !== 'all' && <Btn size="sm" kind="ghost" onClick={() => setFilter('all')}>Показати всі</Btn>} flush>
          {queue.isPending ? <div className="pad"><Skeleton rows={6} /></div>
            : !queue.data ? <p className="pad muted">Черга не завантажилась.</p>
            : items.length === 0 ? (
              <div className="pad"><Empty title={emptyTitle}>{emptyText}</Empty></div>
            ) : (
              <>
                <div className="lines">{shown.map((b) => <QueueItem key={b.id} b={b} onDialog={(kind) => setDlg({ kind, b })} />)}</div>
                {shown.length < items.length && <div className="pad"><Btn kind="ghost" className="today-more" onClick={() => setAllQueue(true)}>Показати всі {items.length}</Btn></div>}
                {queue.data.total > queue.data.items.length && <p className="pad muted small">Показано перші {queue.data.items.length} з {queue.data.total}. <Link to="/bookings?tab=action">Уся черга — у «Заявках»</Link></p>}
              </>
            )}
        </Panel>

        {/* праворуч спершу те, що відбувається сьогодні; проблеми служб — нижче й лише актуальні */}
        <div className="stack">
          {(t || today.isPending) && <EventsToday events={t?.events ?? []} loading={today.isPending} />}
          <HoldsPanel holds={t?.holds_expiring ?? []} />
          {(t || today.isPending) && <ServicesPanel problems={t?.service_problems ?? []} escalations={t?.escalations ?? []} loading={today.isPending} />}
          <NotDonePanel tasks={t?.service_not_done ?? []} />
          <MealsPanel />
        </div>
      </div>
      {dlg && <RejectDialog booking={dlg.b} open={dlg.kind === 'reject'} onClose={() => setDlg(null)} onDone={toQueue} />}
      {dlg && <CancelDialog booking={dlg.b} open={dlg.kind === 'cancel'} onClose={() => setDlg(null)} onDone={toQueue} />}
    </div>
  );
}

/** Рішення з діалогу: рядок зникне, тож фокус — на заголовок черги (діалог сам повертає його на кнопку, якої вже не буде). */
const toQueue = () => setTimeout(() => document.getElementById('queue-head')?.focus(), 400);

/** Заходи в залах, які закрито: хтось має перенести їх, поки не пізно. */
function RoomConflicts({ list }: { list: S['RoomConflict'][] }) {
  if (!list.length) return null;
  return (
    <Notice tone="danger" title={`${list.length} ${plural(list.length, 'захід стоїть', 'заходи стоять', 'заходів стоять')} у залі, який закрито на обслуговування`}>
      <ul className="plain-list">
        {list.slice(0, 8).map((x) => <li key={`${x.booking_id}-${x.start_at}`}><Link to={`/bookings/${x.booking_id}`}>{x.title}</Link>, {x.room_name}, {relative(x.start_at)} · <Link to={`/placement?date=${isoDate(x.start_at)}`}>розміщення дня</Link></li>)}
      </ul>
      {list.length > 8 && <p className="small">І ще {list.length - 8}.</p>}
    </Notice>
  );
}

/** Захід минув, а служба не закрила запит: спитати її або закрити самому. */
function NotDonePanel({ tasks }: { tasks: S['Task'][] }) {
  if (!tasks.length) return null;
  return (
    <Panel title={`Не позначено виконаним · ${tasks.length}`} actions={<Link className="ab-btn ab-btn--ghost ab-btn--sm" to="/tasks">Усі запити</Link>}>
      <p className="muted small">Захід минув, а служба не закрила свій запит.</p>
      <ul className="mini-list">
        {tasks.slice(0, SERVICES_SHOWN).map((x) => (
          <li key={x.id}><span className="ab-badge ab-badge--warning">{x.status === 'sent' ? 'Без відповіді' : SR_STATUS[x.status]}</span><div><Link to={`/tasks?request=${x.id}`}><b>{x.service_name}</b> · {x.booking_title}</Link><small>{x.rooms} · {relative(x.first_start_at)}</small></div></li>
        ))}
      </ul>
      {tasks.length > SERVICES_SHOWN && <p className="muted small">І ще {tasks.length - SERVICES_SHOWN} — в усіх запитах.</p>}
    </Panel>
  );
}

/** Після дії рядок зникає з черги: фокус переводимо на наступний рядок, а не губимо на <body>. */
function focusNext(from: HTMLElement | null) {
  const next = (from?.nextElementSibling ?? from?.previousElementSibling) as HTMLElement | null;
  requestAnimationFrame(() => {
    const target = (next && document.contains(next) ? next.querySelector<HTMLElement>('.bline__actions button, .bline__actions a') : null)
      ?? document.getElementById('queue-head');
    target?.focus();
  });
}

function QueueItem({ b, onDialog }: { b: S['BookingSummary']; onDialog: (kind: 'reject' | 'cancel') => void }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const hold = b.status === 'tentative' && b.needs_review;
  // підтвердження й оголошення результату робить useApprove; тут — лише фокус на наступний рядок
  const ap = useApprove(b, () => focusNext(el));
  const inv = useInvalidate();
  const extend = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/extend-hold', { params: { path: { id: b.id } } })),
    onSuccess: () => { announce(`Резерв продовжено: ${quote(b.title)}`); inv(); focusNext(el); },
  });
  const hasWarn = !!b.risks?.some((r) => r.level === 'warn');
  const hasBlock = !!b.risks?.some((r) => r.level === 'block');
  // зал ще не обрано — це не конфлікт, а крок, який робить адміністратор
  const noRoomOnly = hasBlock && b.risks!.filter((r) => r.level === 'block').every((r) => r.code === 'ROOM_UNASSIGNED');
  const name = quote(b.title);
  let actions;
  if (b.status === 'pending') {
    actions = (
      <>
        {noRoomOnly && b.slots[0]
          ? <Link className="ab-btn ab-btn--sm" to={`/placement?date=${isoDate(b.slots[0].start_at!)}`} aria-label={`Підібрати зал: ${name}`}>Підібрати зал</Link>
          : hasBlock
          // з конфліктом погодити не можна: замість вимкненої кнопки — дія, яка веде до рішення
          ? <Link className="ab-btn ab-btn--sm" to={`/bookings/${b.id}`} aria-label={`Розв'язати конфлікт: ${name}`}>Розв'язати конфлікт</Link>
          : <Btn size="sm" busy={ap.busy} aria-label={`Погодити ${name}`} onClick={() => ap.approve(hasWarn)}>Погодити</Btn>}
        <Btn size="sm" kind="ghost" aria-label={`Відхилити ${name}`} onClick={() => onDialog('reject')}>Відхилити</Btn>
      </>
    );
  } else if (hold) {
    actions = (
      <>
        <Btn size="sm" busy={ap.busy} aria-label={`Підтвердити резерв ${name}`} onClick={() => ap.approve(hasWarn)}>Підтвердити резерв</Btn>
        <Btn size="sm" kind="ghost" busy={extend.isPending} aria-label={`Продовжити резерв ${name}`} onClick={() => extend.mutate()}>Продовжити резерв</Btn>
        <Btn size="sm" kind="ghost" aria-label={`Скасувати резерв ${name}`} onClick={() => onDialog('cancel')}>Скасувати резерв</Btn>
      </>
    );
  } else {
    actions = <Link className="ab-btn ab-btn--sm" to={`/bookings/${b.id}#changes`} aria-label={`Розглянути зміну ${name}`}>Розглянути зміну</Link>;
  }
  return (
    <div className="qitem" ref={setEl}>
      <BookingLine b={b} actions={actions} />
      {ap.warnings && <div className="qitem__extra"><WarningsConfirm warnings={ap.warnings} busy={ap.busy} onConfirm={() => ap.approve(true)} onCancel={ap.reset} /></div>}
      {(ap.error || extend.error) && <div className="qitem__extra"><ErrorNotice error={ap.error ?? extend.error} /></div>}
    </div>
  );
}

function ServiceRow({ t }: { t: S['Task'] }) {
  return (
    <li>
      <span className={`ab-badge ${t.status === 'problem' ? 'ab-badge--danger' : 'ab-badge--warning'}`}>
        {t.status === 'problem' ? 'Проблема' : 'Не прийнято вчасно'}
      </span>
      <div>
        <Link to={`/bookings/${t.booking_id}`}><b>{t.service_name}</b> · {t.booking_title}</Link>
        <small>{t.rooms} · {relative(t.first_start_at)}{t.provider_comment && <> · {quote(t.provider_comment)}</>}</small>
      </div>
    </li>
  );
}

/**
 * Проблеми служб. Тут лише ті, що ще можна виправити: до сьогоднішніх і майбутніх заходів, найближчі першими.
 * Проблеми минулих заходів — згорнуті одним рядком, щоб не ховати головне про сьогодні.
 */
function ServicesPanel({ problems, escalations, loading }: { problems: S['Task'][]; escalations: S['Task'][]; loading: boolean }) {
  const [more, setMore] = useState(false);
  const dayStart = nowKyiv().startOf('day');
  const all = [...escalations, ...problems.filter((p) => !escalations.some((e) => e.id === p.id))];
  const actual = all.filter((x) => !x.first_start_at || kyiv(x.first_start_at) >= dayStart)
    .sort((a, b) => (a.first_start_at ?? '9').localeCompare(b.first_start_at ?? '9'));
  const old = all.filter((x) => x.first_start_at && kyiv(x.first_start_at) < dayStart)
    .sort((a, b) => (b.first_start_at ?? '').localeCompare(a.first_start_at ?? ''));
  const shown = more ? actual : actual.slice(0, SERVICES_SHOWN);
  const hidden = actual.length - shown.length;
  return (
    <Panel title={`Служби${actual.length ? ` · ${actual.length}` : ''}`} actions={<Link className="ab-btn ab-btn--ghost ab-btn--sm" to="/tasks">Усі запити</Link>}>
      {loading ? <Skeleton rows={2} /> : (
        <div className="stack stack--tight">
          {actual.length === 0
            ? <p className="muted">Служби прийняли всі запити до найближчих заходів, проблем немає.</p>
            : <ul className="mini-list">{shown.map((x) => <ServiceRow key={x.id} t={x} />)}</ul>}
          {hidden > 0 && <div><Btn size="sm" kind="ghost" onClick={() => setMore(true)}>Показати ще {hidden}</Btn></div>}
          {old.length > 0 && (
            <details className="fold">
              <summary>
                <Icon name="chevron-right" size="sm" />
                {old.length} {plural(old.length, 'проблема', 'проблеми', 'проблем')} до заходів, що вже минули
              </summary>
              <ul className="mini-list mt-2">{old.map((x) => <ServiceRow key={x.id} t={x} />)}</ul>
            </details>
          )}
        </div>
      )}
    </Panel>
  );
}

function HoldsPanel({ holds }: { holds: S['BookingSummary'][] }) {
  if (!holds.length) return null;
  return (
    <Panel title="Резерви спливають до завтра">
      <ul className="mini-list">
        {holds.map((b) => <HoldRow key={b.id} b={b} />)}
      </ul>
    </Panel>
  );
}

function HoldRow({ b }: { b: S['BookingSummary'] }) {
  const inv = useInvalidate();
  const extend = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/extend-hold', { params: { path: { id: b.id } } })),
    // рядок зникне зі списку: фокус — на заголовок черги, а не на <body>
    onSuccess: (n) => { announce(`Резерв продовжено до ${dm(n.hold_until)}: ${quote(b.title)}`); inv(); document.getElementById('queue-head')?.focus(); },
  });
  return (
    <li>
      <StatusBadge b={b} />
      <div>
        <Link to={`/bookings/${b.id}`}><b>{b.title}</b></Link>
        <small>{b.company?.short_name} · спливає {relative(b.hold_until)}</small>
        <ErrorNotice error={extend.error} />
      </div>
      <Btn size="sm" kind="ghost" busy={extend.isPending} aria-label={`Продовжити резерв ${quote(b.title)}`} onClick={() => extend.mutate()}>Продовжити резерв</Btn>
    </li>
  );
}

function EventsToday({ events, loading }: { events: S['BookingSummary'][]; loading: boolean }) {
  const now = nowKyiv();
  const list = events.filter((e) => e.status !== 'pending');
  return (
    <Panel title={`Заходи сьогодні${list.length ? ` · ${list.length}` : ''}`} actions={<Link className="ab-btn ab-btn--ghost ab-btn--sm" to="/calendar">Календар</Link>}>
      {loading ? <Skeleton rows={4} /> : list.length === 0 ? <p className="muted">Сьогодні заходів немає.</p> : (
        <ul className="day-list">
          {list.map((e) => {
            // багатоденний захід: показуємо сьогоднішній час і зал, а не першого дня
            const mine = e.slots.filter((x) => x.start_at && kyiv(x.start_at).hasSame(now, 'day'));
            const slots = mine.length ? mine : e.slots;
            const s = slots.find((x) => x.end_at && kyiv(x.end_at) > now) ?? slots[slots.length - 1];
            const live = s?.start_at && s.end_at && kyiv(s.start_at) <= now && now < kyiv(s.end_at);
            const done = s?.end_at && kyiv(s.end_at) <= now;
            return (
              <li key={e.id} data-state={live ? 'live' : done ? 'done' : 'soon'}>
                <time className="ab-num">{hm(s?.start_at)}–{hm(s?.end_at)}</time>
                <div>
                  <Link to={`/bookings/${e.id}`}>{e.title}</Link>
                  <small>{[...new Set(slots.map((x) => x.room_name ?? 'зал не призначено'))].join(', ')} · {e.company?.short_name} · {people(e.participants)}</small>
                </div>
                {live && <span className="ab-badge ab-badge--brand">Іде зараз</span>}
                {done && <span className="sr-only">завершився</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
