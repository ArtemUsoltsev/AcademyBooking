/** «Сьогодні» адміністратора: за хвилину побачити все, що чекає дії (docs/20-screens.md, 4.1). */
import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, call, type S } from '../api/client';
import { useInvalidate } from '../api/queries';
import { BookingLine } from '../features/BookingLine';
import { MealsPanel } from '../features/MealsPanel';
import { CancelDialog, HoldDialog, RejectDialog, WarningsConfirm, useApprove } from '../features/actions';
import { hm, kyiv, nowKyiv, plural, relative } from '../lib/format';
import { Btn, Empty, ErrorNotice, Icon, PageHead, Panel, Skeleton, StatusBadge, cx } from '../ui/ui';

type Filter = 'all' | 'pending' | 'holds' | 'changes';

export function Today() {
  const today = useQuery({ queryKey: ['today'], queryFn: () => call(api.GET('/today')), refetchInterval: 60_000 });
  const queue = useQuery({
    queryKey: ['bookings', 'queue'],
    queryFn: () => call(api.GET('/bookings', { params: { query: { needs_action: true, limit: 100 } } })),
    refetchInterval: 60_000,
  });
  const [filter, setFilter] = useState<Filter>('all');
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

  return (
    <div className="page">
      <PageHead title="Сьогодні" sub={nowKyiv().setLocale('uk').toFormat('cccc, d MMMM')}
        actions={<Link className="ab-btn" to="/new"><Icon name="plus" size="sm" />Нова заявка</Link>} />
      <ErrorNotice error={today.error ?? queue.error} title="Не вдалося завантажити дані" />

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
        <Panel title={filter === 'all' ? 'Чекають вашої дії' : counters.find((c) => c.key === filter)?.label}
          actions={filter !== 'all' && <Btn size="sm" kind="ghost" onClick={() => setFilter('all')}>Показати всі</Btn>} flush>
          {queue.isPending ? <div className="pad"><Skeleton rows={6} /></div>
            : items.length === 0 ? (
              <div className="pad"><Empty title="Черга порожня">Нові заявки, резерви, що спливли, і запити на зміну з'являтимуться тут.</Empty></div>
            ) : (
              <div className="lines">{items.map((b) => <QueueItem key={b.id} b={b} />)}</div>
            )}
        </Panel>

        <div className="stack">
          <ServicesPanel problems={t?.service_problems ?? []} escalations={t?.escalations ?? []} loading={today.isPending} />
          <HoldsPanel holds={t?.holds_expiring ?? []} />
          <EventsToday events={t?.events ?? []} loading={today.isPending} />
          <MealsPanel />
        </div>
      </div>
    </div>
  );
}

function QueueItem({ b }: { b: S['BookingSummary'] }) {
  const [dlg, setDlg] = useState<'reject' | 'cancel' | null>(null);
  const ap = useApprove(b.id);
  const inv = useInvalidate();
  const extend = useMutation({ mutationFn: () => call(api.POST('/bookings/{id}/extend-hold', { params: { path: { id: b.id } } })), onSuccess: inv });
  const hasWarn = !!b.risks?.some((r) => r.level === 'warn');
  const hasBlock = !!b.risks?.some((r) => r.level === 'block');
  let actions;
  if (b.status === 'pending') {
    actions = (
      <>
        <Btn size="sm" busy={ap.busy} disabled={hasBlock} title={hasBlock ? 'Є конфлікт: відкрийте заявку, щоб змінити час або зал' : undefined}
          onClick={() => ap.approve(hasWarn)}>Погодити</Btn>
        <Btn size="sm" kind="ghost" onClick={() => setDlg('reject')}>Відхилити</Btn>
      </>
    );
  } else if (b.status === 'tentative' && b.needs_review) {
    actions = (
      <>
        <Btn size="sm" busy={ap.busy} onClick={() => ap.approve(hasWarn)}>Підтвердити</Btn>
        <Btn size="sm" kind="ghost" busy={extend.isPending} onClick={() => extend.mutate()}>Продовжити</Btn>
        <Btn size="sm" kind="ghost" onClick={() => setDlg('cancel')}>Зняти</Btn>
      </>
    );
  } else {
    actions = <Link className="ab-btn ab-btn--sm" to={`/bookings/${b.id}#changes`}>Розглянути зміну</Link>;
  }
  return (
    <div className="qitem">
      <BookingLine b={b} actions={actions} />
      {ap.warnings && <div className="qitem__extra"><WarningsConfirm warnings={ap.warnings} busy={ap.busy} onConfirm={() => ap.approve(true)} onCancel={ap.reset} /></div>}
      {(ap.error || extend.error) && <div className="qitem__extra"><ErrorNotice error={ap.error ?? extend.error} /></div>}
      <RejectDialog booking={b} open={dlg === 'reject'} onClose={() => setDlg(null)} />
      <CancelDialog booking={b} open={dlg === 'cancel'} onClose={() => setDlg(null)} />
    </div>
  );
}

function ServicesPanel({ problems, escalations, loading }: { problems: S['Task'][]; escalations: S['Task'][]; loading: boolean }) {
  const list = [...problems, ...escalations];
  return (
    <Panel title="Служби" actions={<Link className="ab-btn ab-btn--ghost ab-btn--sm" to="/tasks">Усі запити</Link>}>
      {loading ? <Skeleton rows={2} /> : list.length === 0 ? (
        <p className="muted">Служби прийняли всі запити вчасно, проблем немає.</p>
      ) : (
        <ul className="mini-list">
          {list.map((t) => (
            <li key={t.id}>
              <span className={`ab-badge ${t.status === 'problem' ? 'ab-badge--danger' : 'ab-badge--warning'}`}>
                {t.status === 'problem' ? 'Проблема' : 'Не прийнято вчасно'}
              </span>
              <div>
                <Link to={`/bookings/${t.booking_id}`}><b>{t.service_name}</b> · {t.booking_title}</Link>
                <small>{t.rooms} · {relative(t.first_start_at)}{t.provider_comment && <> · «{t.provider_comment}»</>}</small>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function HoldsPanel({ holds }: { holds: S['BookingSummary'][] }) {
  const [dlg, setDlg] = useState<S['BookingSummary'] | null>(null);
  if (!holds.length) return null;
  return (
    <Panel title="Резерви спливають до завтра">
      <ul className="mini-list">
        {holds.map((b) => (
          <li key={b.id}>
            <StatusBadge b={b} />
            <div>
              <Link to={`/bookings/${b.id}`}><b>{b.title}</b></Link>
              <small>{b.company?.short_name} · спливає {relative(b.hold_until)}</small>
            </div>
            <Btn size="sm" kind="ghost" onClick={() => setDlg(b)}>Продовжити</Btn>
          </li>
        ))}
      </ul>
      {dlg && <HoldDialog booking={dlg} open onClose={() => setDlg(null)} />}
    </Panel>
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
            const s = e.slots[0];
            const live = s?.start_at && s.end_at && kyiv(s.start_at) <= now && now < kyiv(s.end_at);
            const done = s?.end_at && kyiv(s.end_at) <= now;
            return (
              <li key={e.id} data-state={live ? 'live' : done ? 'done' : 'soon'}>
                <time className="ab-num">{hm(s?.start_at)}–{hm(s?.end_at)}</time>
                <div>
                  <Link to={`/bookings/${e.id}`}>{e.title}</Link>
                  <small>{[...new Set(e.slots.map((x) => x.room_name))].join(', ')} · {e.company?.short_name} · {e.participants} {plural(e.participants, 'особа', 'особи', 'осіб')}</small>
                </div>
                {live && <span className="ab-badge ab-badge--brand">Іде зараз</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
