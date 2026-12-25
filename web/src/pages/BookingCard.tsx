/**
 * Картка бронювання (docs/20-screens.md, 4.5): статус з очікуванням, трекер, слоти, послуги по службах,
 * запити на зміну, історія. Які кнопки показати — вирішує бекенд (`allowed_actions`).
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, ApiError, call, type S } from '../api/client';
import { can, roomName, useInvalidate, useMe, useReference, useRooms } from '../api/queries';
import { CancelDialog, HoldDialog, RejectDialog, TextDialog, WarningsConfirm, useApprove, useRefreshStale } from '../features/actions';
import { itemQty, risksFor, waitingFor, when } from '../features/BookingLine';
import { OrderSupplier, OrderedVia } from '../features/OrderSupplier';
import { OutcomeDialog, RepeatDialog } from '../features/AfterEvent';
import { at, dm, hm, isoDate, isPast, kyiv, people, plural, quote, until } from '../lib/format';
import { CHANGE_STATUS, FIELD, SR_STATUS, STATUS, VIA } from '../lib/labels';
import { useOnce } from '../lib/useOnce';
import { Badge, Btn, Dialog, ErrorNotice, Field, Icon, LoadError, Notice, PageHead, Panel, Skeleton, StatusBadge, Table, cx } from '../ui/ui';
import { announce, confirmAction } from '../ui/feedback';
import { MAX } from '../lib/limits';

export function BookingCard() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['booking', id], queryFn: () => call(api.GET('/bookings/{id}', { params: { path: { id } } })) });
  if (q.isPending) return <div className="page"><Skeleton rows={10} /></div>;
  // збій фонового оновлення не прибирає картку, яку людина читає
  if (!q.data) return <div className="page"><LoadError error={q.error} title="Не вдалося відкрити заявку" busy={q.isFetching} onRetry={() => { void q.refetch(); }} /><div><Link className="ab-btn" to="/bookings">До заявок</Link></div></div>;
  return <Card b={q.data} />;
}

function Card({ b }: { b: S['BookingDetail'] }) {
  const me = useMe();
  const loc = useLocation();
  const nav = useNavigate();
  const inv = useInvalidate();
  const statusRef = useRef<HTMLDivElement>(null);
  const [dlg, setDlg] = useState<null | 'reject' | 'cancel' | 'hold' | 'service' | 'outcome' | 'repeat' | 'ask' | 'reopen'>(null);
  const toStatus = () => setTimeout(() => statusRef.current?.focus(), 400);
  // Після погодження кнопка зникає: фокус переводимо на блок стану, де видно новий етап.
  const ap = useApprove(b, () => requestAnimationFrame(() => statusRef.current?.focus()));
  const A = new Set(b.allowed_actions);
  const approver = can(me.data, 'booking.approve');
  const extend = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/extend-hold', { params: { path: { id: b.id } } })),
    onSuccess: (n) => { inv(); announce(n?.hold_until ? `Резерв продовжено до ${dm(n.hold_until)}` : 'Резерв продовжено'); },
  });
  const once = useOnce();
  const copy = useMutation({ mutationFn: () => call(api.POST('/bookings/{id}/copy', { params: { path: { id: b.id } } })), onSuccess: (n) => { inv(); nav(`/bookings/${n.id}/edit`); } });
  // повідомлення про щойно зроблене — один раз: після перезавантаження чи «Назад» воно було б неправдою
  const [justDone] = useState(() => (loc.state as { justSubmitted?: 'submit' | 'change' | 'edit' } | null)?.justSubmitted);
  useEffect(() => { if (justDone) nav('.', { replace: true, state: null, preventScrollReset: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // посилання «Розглянути зміну» веде до запиту на зміну
  useEffect(() => { if (loc.hash === '#changes') document.getElementById('changes')?.scrollIntoView({ block: 'start' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const risks = risksFor(b.violations, approver);
  const warnRisk = b.violations.some((v) => v.level === 'warn');
  const blockRisk = b.violations.some((v) => v.level === 'block');
  const noRoomOnly = blockRisk && b.violations.filter((v) => v.level === 'block').every((v) => v.code === 'ROOM_UNASSIGNED');
  const placeLink = b.slots[0] && <Link to={`/placement?date=${isoDate(b.slots[0].start_at)}`}>розміщення дня</Link>;
  // Правило автопогодження пояснює рядок нижче трекера: дубль «Погоджено автоматично» не потрібен.
  const w = b.approval_rule ? null : waitingFor(b);
  const auto = b.approval_rule;

  return (
    <div className="page">
      <nav className="crumbs" aria-label="Шлях"><Link to="/bookings">Заявки</Link><Icon name="chevron-right" size="sm" /><span className="ab-num">{b.number}</span></nav>
      <PageHead
        docTitle={`${b.number} ${b.title}`}
        title={<>{b.title} <StatusBadge b={b} /></>}
        sub={<>{b.event_kind === 'external' ? b.company?.name : b.company?.short_name ?? b.company?.name}{b.event_format && ` · ${b.event_format}`}{b.event_kind === 'external' && ' · зовнішній клієнт'} · <span className="ab-num">{b.number}</span></>}
        actions={
          <>
            {A.has('approve') && <Btn kind="primary" busy={ap.busy} disabled={blockRisk} aria-describedby={blockRisk ? 'approve-why' : undefined} onClick={() => ap.approve(warnRisk)}>{b.status === 'tentative' ? 'Підтвердити резерв' : 'Погодити'}</Btn>}
            {A.has('submit') && <Link className="ab-btn ab-btn--primary" to={`/bookings/${b.id}/edit`}>Продовжити заявку</Link>}
            {A.has('ask') && <Btn onClick={() => setDlg('ask')}>Поставити питання</Btn>}
            {A.has('reject') && <Btn onClick={() => setDlg('reject')}>Відхилити</Btn>}
            {A.has('hold') && b.status !== 'tentative' && <Btn onClick={() => setDlg('hold')}>Поставити резерв</Btn>}
            {A.has('extend_hold') && <Btn busy={extend.isPending} onClick={() => extend.mutate()}>Продовжити резерв</Btn>}
            {A.has('edit') && b.status !== 'draft' && <Link className="ab-btn" to={`/bookings/${b.id}/edit`}>Змінити</Link>}
            {!A.has('edit') && (A.has('change_request') || A.has('edit_safe_fields')) && <Link className="ab-btn" to={`/bookings/${b.id}/edit`}>Змінити заявку</Link>}
            {A.has('record_outcome') && <Btn onClick={() => setDlg('outcome')}>{b.outcome ? 'Змінити факт' : 'Як пройшов захід'}</Btn>}
            {A.has('repeat') ? <Btn kind="ghost" icon="repeat" onClick={() => setDlg('repeat')}>Повторити</Btn>
              : A.has('copy') && <Btn kind="ghost" icon="repeat" busy={copy.isPending} onClick={() => once(() => copy.mutateAsync())}>Створити копію</Btn>}
            {A.has('reopen') && <Btn kind="ghost" onClick={() => setDlg('reopen')}>Відкликати погодження</Btn>}
            {A.has('cancel') && <Btn kind="danger" onClick={() => setDlg('cancel')}>{b.status === 'draft' ? 'Видалити чернетку' : 'Скасувати'}</Btn>}
          </>
        }
      />
      {A.has('approve') && blockRisk && <p id="approve-why" className={cx('small card-why', !noRoomOnly && 'danger-text')}>{noRoomOnly
        ? <>Щоб погодити, оберіть зал: відкрийте {placeLink} або натисніть «Змінити».</>
        : <>Погодити не можна, доки є конфлікт: змініть час чи зал або розведіть заходи: {placeLink}.</>}</p>}
      {b.question && ['pending', 'tentative', 'confirmed'].includes(b.status) && <Question b={b} />}
      {justDone && <DoneNotice b={b} kind={justDone} />}
      {ap.warnings && <WarningsConfirm warnings={ap.warnings} busy={ap.busy} onConfirm={() => ap.approve(true)} onCancel={ap.reset} />}
      <ErrorNotice error={ap.error ?? extend.error ?? copy.error} />

      <div className="card-grid">
        <div className="stack">
          <Panel>
            <div ref={statusRef} tabIndex={-1} className="card-status" aria-label="Стан заявки">
              {w && <p className={cx('status-line', `status-line--${w.tone}`)}><Icon name={w.tone === 'plain' ? 'clock' : 'warning'} />{w.text}</p>}
              <Tracker b={b} />
              {auto && <p className="muted small mt-2"><Icon name="check-circle" size="sm" /> Погоджено автоматично: {auto.description}</p>}
              {b.approved_by_name && !auto && <p className="muted small mt-2">{b.status === 'tentative' ? 'Резерв поставлено' : 'Погоджено'}: {b.approved_by_name}{b.approved_on_behalf_of_name && ` за дорученням ${b.approved_on_behalf_of_name}`}{b.approved_at && `, ${at(b.approved_at)}`}</p>}
            </div>
            {b.reject_reason && <Notice tone="danger" title="Причина відхилення">{b.reject_reason}</Notice>}
            {b.cancel && (
              <Notice tone={b.cancel.is_late ? 'danger' : 'info'} title={b.cancel.is_late ? 'Пізнє скасування' : 'Скасовано'}>
                {b.cancel.reason}{b.cancel.comment && `: ${b.cancel.comment}`}. {b.cancel.by_name}, {at(b.cancel.at)}.
              </Notice>
            )}
          </Panel>

          {risks.length > 0 && ['pending', 'tentative', 'confirmed', 'draft'].includes(b.status) && (
            risks.every((r) => r.info)
              ? <Notice tone="info">{risks.map((r) => r.message).join('. ')}</Notice>
              : <Notice tone={blockRisk && !noRoomOnly ? 'danger' : 'warning'} title={blockRisk && !noRoomOnly ? 'Конфлікт: так провести захід не вийде' : 'Зверніть увагу'}>
                  <ul className="plain-list">{risks.map((v, i) => <li key={i}>{v.message}</li>)}</ul>
                </Notice>
          )}

          <Panel title="Час і зал" flush>
              <Table label="Час і зал">
                <thead><tr><th>Дата</th><th>Час</th><th>Зал</th><th className="num">Учасників</th></tr></thead>
                <tbody>
                  {b.slots.map((s) => (
                    <tr key={s.id}>
                      <td className="ab-num">{kyiv(s.start_at!).setLocale('uk').toFormat('ccc dd.MM')}</td>
                      <td className="ab-num">{hm(s.start_at)}–{hm(s.end_at)}
                        {s.outcome === 'not_held' ? <span className="sub danger-text">не відбувся</span>
                          : s.outcome === 'held' && s.actual_start_at && <span className="sub">насправді {hm(s.actual_start_at)}–{hm(s.actual_end_at)}</span>}
                        {approver && s.room_id && s.blocked_from && <span className="sub">зал зайнято {hm(s.blocked_from)}–{hm(s.blocked_to)}</span>}</td>
                      <td>{s.room_id ? <Link to={`/rooms/${s.room_id}`}>{s.room_name}</Link> : <span className="muted">зал підбере адміністратор</span>}</td>
                      <td className="num">{s.participants ?? b.participants}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
          </Panel>

          <Services b={b} me={me.data} onAdd={() => setDlg('service')} />
          <ChangeRequests b={b} />
        </div>

        <div className="stack">
          <Panel title="Деталі">
            <dl className="facts">
              <div><dt>Відповідальна особа</dt><dd>{b.responsible?.name ?? b.responsible_name}{b.responsible?.phone && <><br /><a className="tap-link" href={`tel:${b.responsible.phone}`}><Icon name="phone" size="sm" />{b.responsible.phone}</a></>}{b.responsible?.email && <><br /><a className="tap-link" href={`mailto:${b.responsible.email}`}>{b.responsible.email}</a></>}</dd></div>
              <div><dt>Учасників</dt><dd>{people(b.participants)}</dd></div>
              <div><dt>Розстановка</dt><dd>{b.layout_name ?? 'як є в залі'}{b.layout_note && <><br /><span className="muted">{b.layout_note}</span></>}</dd></div>
              <div><dt>Техніка</dt><dd>{b.equipment?.length ? b.equipment.map((e) => (e.quantity > 1 ? `${e.name}, ${e.quantity} шт.` : e.name)).join('; ') : 'не потрібна'}</dd></div>
              {b.dietary_notes && <div><dt>Харчові обмеження</dt><dd>{b.dietary_notes}</dd></div>}
              {b.notes && <div><dt>Коментар</dt><dd>{b.notes}</dd></div>}
              {!!b.buffer_extension_min && <div><dt>Підготовка залу</dt><dd>{b.buffer_extension_min > 0 ? 'ще' : 'менше на'} {Math.abs(b.buffer_extension_min)} хв{b.buffer_extension_reason && `, ${b.buffer_extension_reason}`}{!b.buffer_extension_approved && <><br /><span className="muted">діятиме після погодження</span></>}</dd></div>}
              {b.outcome && <div><dt>Як пройшов</dt><dd>{b.slots.every((s) => s.outcome === 'not_held') ? 'не відбувся' : b.slots.some((s) => s.outcome === 'not_held') ? 'відбувся не в усі дні' : 'відбувся'}{b.outcome.note && <><br /><span className="muted">{b.outcome.note}</span></>}<br /><span className="muted small">{b.outcome.by_name}, {at(b.outcome.at)}</span></dd></div>}
              {b.after_hours && <div><dt>Позаробочий час</dt><dd>так, охорону й чергового замовляє адміністратор</dd></div>}
              <div><dt>Автор</dt><dd>{b.created_by_name}{b.created_at && `, ${at(b.created_at)}`}</dd></div>
            </dl>
          </Panel>
          {(b.series?.length ?? 0) > 1 && (
            <Panel title={`Повтори · ${b.series!.length}`}>
              <ul className="plain-list small">
                {b.series!.map((x) => <li key={x.id}>{x.id === b.id ? <b className="ab-num">{x.number}, ця заявка</b> : <Link className="ab-num" to={`/bookings/${x.id}`}>{x.number}</Link>}{x.first_start_at && `, ${dm(x.first_start_at)}`}, {(STATUS[x.status as keyof typeof STATUS] ?? x.status).toLowerCase()}</li>)}
              </ul>
            </Panel>
          )}
          <Panel title="Історія">
            <ol className="ab-history">
              {b.history.map((h, i) => (
                <li key={i}>
                  <div>
                    {h.summary}
                    <small>{h.actor_name}{h.on_behalf_of_name && ` за дорученням ${h.on_behalf_of_name}`}{h.via && VIA[h.via] && h.via !== 'invite' && h.via !== 'guest' ? `, ${VIA[h.via]}` : ''} · {at(h.at)}</small>
                  </div>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>

      <RejectDialog booking={b} open={dlg === 'reject'} onClose={() => setDlg(null)} onDone={toStatus} />
      {(dlg === 'ask' || dlg === 'reopen') && <TextDialog kind={dlg} booking={b} onClose={() => setDlg(null)} onDone={toStatus} />}
      <CancelDialog booking={b} open={dlg === 'cancel'} onClose={() => setDlg(null)} onDone={toStatus} />
      {dlg === 'outcome' && <OutcomeDialog b={b} onClose={() => setDlg(null)} />}
      {dlg === 'repeat' && <RepeatDialog b={b} onClose={() => setDlg(null)} />}
      <HoldDialog booking={b} open={dlg === 'hold'} onClose={() => setDlg(null)} />
      {dlg === 'service' && <AddServiceDialog b={b} onClose={() => setDlg(null)} />}
    </div>
  );
}

/** Питання адміністратора до заявки і відповідь: замовник відповідає тут же або змінює заявку. */
function Question({ b }: { b: S['BookingDetail'] }) {
  const q = b.question!;
  const inv = useInvalidate();
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  const m = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/answer', { params: { path: { id: b.id } }, body: { text: text.trim() } })),
    onError: useRefreshStale(),
    onSuccess: () => { inv(); announce('Відповідь надіслано адміністратору'); },
  });
  const mine = b.allowed_actions.includes('answer') && !b.allowed_actions.includes('ask');
  const invalid = touched && !text.trim();
  return (
    <Notice tone={b.question_open ? 'warning' : 'info'} title={b.question_open && mine ? 'Адміністратор чекає вашої відповіді' : 'Питання до заявки'}>
      <p><b>{q.by_name ?? 'Адміністратор'}, {at(q.at)}:</b> {q.text}</p>
      {q.answered_at && <p className="mt-2">{q.answer ? <><b>Відповідь, {at(q.answered_at)}:</b> {q.answer}</> : `Замовник змінив заявку ${at(q.answered_at)}.`}</p>}
      {b.question_open && !mine && <p className="muted small mt-2">Чекаємо відповіді замовника. Строк рішення поки не спливає.</p>}
      {mine && (
        <div className="stack mt-2">
          <Field label="Ваша відповідь" req hint="Або натисніть «Змінити» й виправте заявку: це теж відповідь." error={invalid ? 'Напишіть відповідь.' : null}>
            {(id) => (
              <div className={cx('ab-input ab-input--area', invalid && 'ab-input--invalid')}>
                <textarea id={id} maxLength={MAX.text} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={invalid || undefined} aria-required />
              </div>
            )}
          </Field>
          <ErrorNotice error={m.error} />
          <div><Btn kind="primary" busy={m.isPending} onClick={() => { setTouched(true); if (text.trim()) m.mutate(); }}>Надіслати відповідь</Btn></div>
        </div>
      )}
    </Notice>
  );
}

/** Після надсилання — що сталося саме зараз, а не в якому стані заявка: запит на зміну погодженої ще ніхто не погодив. */
function DoneNotice({ b, kind }: { b: S['BookingDetail']; kind: 'submit' | 'change' | 'edit' }) {
  if (kind === 'change') return b.change_requests?.some((c) => c.status === 'pending')
    ? <Notice tone="success" title="Запит на зміну надіслано">Поки адміністратор не відповість, діють попередні зал, час і послуги. Ми повідомимо вас у сервісі й листом.</Notice>
    : <Notice tone="success" title="Зміни збережено" />;
  if (kind === 'edit') return <Notice tone="success" title="Зміни збережено">{b.status === 'pending' ? 'Заявка чекає на погодження.' : undefined}</Notice>;
  if (b.status === 'pending') return <Notice tone="success" title="Заявку надіслано на погодження">Ми повідомимо вас у сервісі й листом.</Notice>;
  if (b.status === 'confirmed') return <Notice tone="success" title="Погоджено">{b.approval_rule ? 'Автоматично, за правилом. ' : ''}Служби отримають запити у свій строк: стан кожної видно нижче.</Notice>;
  if (b.status === 'tentative') return <Notice tone="success" title="Резерв поставлено">Резерв діє до {at(b.hold_until)}{b.hold_extensions ? `, продовжено разів: ${b.hold_extensions}` : ''}. Служби отримають запити після підтвердження.</Notice>;
  return <Notice tone="success" title="Збережено" />;
}

/** Етапи заявки. Стан передано не лише кольором смуги: позначка (галочка, поточний, попереду) і текст для читача екрана. */
function Tracker({ b }: { b: S['BookingDetail'] }) {
  const srs = b.service_requests.filter((r) => r.status !== 'cancelled');
  const accepted = srs.filter((r) => ['accepted', 'done'].includes(r.status)).length;
  const started = b.slots.some((s) => isPast(s.start_at));
  const next = b.slots.find((s) => !isPast(s.end_at)) ?? b.slots.at(-1); // найближчий день, що ще попереду
  const steps = [
    { label: 'Надіслано', note: b.status === 'draft' ? 'чернетка' : '', done: b.status !== 'draft' },
    { label: 'Погоджено', note: b.status === 'pending' ? (b.respond_by ? `до ${dm(b.respond_by)}` : '') : b.status === 'tentative' ? 'поки резерв' : b.auto_approved ? 'автоматично' : '', done: ['confirmed', 'completed'].includes(b.status) },
    { label: 'Служби прийняли', note: srs.length ? `${accepted} з ${srs.length}` : 'запитів немає', done: srs.length > 0 ? accepted === srs.length : ['confirmed', 'completed'].includes(b.status) },
    { label: 'Захід', note: next ? dm(next.start_at) : '', done: !!started && ['confirmed', 'completed'].includes(b.status) },
    { label: 'Проведено', note: '', done: b.status === 'completed' },
  ];
  if (['cancelled', 'rejected'].includes(b.status)) return null;
  const current = steps.findIndex((s) => !s.done);
  return (
    <ol className="ab-tracker" aria-label="Етапи заявки">
      {steps.map((s, i) => {
        const state = s.done ? 'done' : i === current ? 'current' : 'next';
        return (
          <li key={s.label} data-state={state === 'next' ? undefined : state} aria-current={state === 'current' ? 'step' : undefined}>
            <b>{s.label}</b>
            <span className="sr-only">{state === 'done' ? ', виконано' : state === 'current' ? ', поточний етап' : ', попереду'}</span>
            {s.note}
          </li>
        );
      })}
    </ol>
  );
}

function srTone(r: S['ServiceRequest']) {
  if (r.status === 'problem' || r.escalated) return 'danger';
  if (r.status === 'done' || r.status === 'accepted') return 'success';
  if (r.status === 'sent') return 'warning';
  return 'plain';
}

function Services({ b, me, onAdd }: { b: S['BookingDetail']; me?: S['Me']; onAdd: () => void }) {
  const inv = useInvalidate();
  const ref = useReference();
  const manage = can(me, 'service.manage');
  const name = (r: S['ServiceRequest']) => r.service_name ?? 'служба';
  const send = useMutation({
    mutationFn: (r: S['ServiceRequest']) => call(api.POST('/service-requests/{id}/send', { params: { path: { id: r.id } } })),
    onSuccess: (_d, r) => { inv(); announce(r.status === 'sent' ? `Нагадали: ${name(r)}` : `Запит надіслано: ${name(r)}`); },
  });
  const cancel = useMutation({
    mutationFn: (r: S['ServiceRequest']) => call(api.POST('/service-requests/{id}/cancel', { params: { path: { id: r.id } }, body: { reason: null } })),
    onSuccess: (_d, r) => { inv(); announce(`Запит скасовано: ${name(r)}`); },
  });
  const confirm = useMutation({
    mutationFn: (r: S['ServiceRequest']) => call(api.POST('/tasks/{id}/accept', { params: { path: { id: r.id } } })),
    onSuccess: (_d, r) => { inv(); announce(`Позначено: постачальник підтвердив (${name(r)})`); },
  });
  const askConfirmed = async (r: S['ServiceRequest']) => {
    if (await confirmAction({ title: 'Постачальник підтвердив замовлення?', body: <p>Запит {quote(name(r))} стане прийнятим, нагадувань про нього більше не буде.</p>, confirm: 'Так, підтвердив' })) confirm.mutate(r);
  };
  const askSend = async (r: S['ServiceRequest']) => {
    if (r.status === 'sent') {
      if (await confirmAction({ title: 'Нагадати службі?', body: <p>{quote(name(r))} отримає ще один лист із цим запитом, а строк відповіді почнеться заново.</p>, confirm: 'Нагадати' })) send.mutate(r);
      return;
    }
    if (await confirmAction({ title: 'Надіслати запит зараз?', body: <p>{quote(name(r))} отримає лист із запитом одразу, а не у свій строк. Після надсилання зміни піде окремим листом.</p>, confirm: 'Надіслати зараз' })) send.mutate(r);
  };
  const askCancel = async (r: S['ServiceRequest']) => {
    const sent = !['planned'].includes(r.status);
    if (await confirmAction({
      title: 'Скасувати запит службі?', danger: true, confirm: 'Скасувати запит',
      body: <p>Запит {quote(name(r))} до заявки {quote(b.title)} буде скасовано.{sent ? ' Служба отримає лист про скасування.' : ''} Повернути запит можна лише новим запитом.</p>,
    })) cancel.mutate(r);
  };
  const [ordering, setOrdering] = useState<string | null>(null);
  // Поки запитів службам немає (чернетка, на погодженні, резерв), показуємо замовлені позиції — замовник і адміністратор бачать, що саме піде службам.
  const items = b.items ?? [];
  const many = b.slots.length > 1;
  const zone = (id?: string | null) => (id ? ref.data?.catering_zones?.find((z) => z.id === id)?.name : null);
  const unit = (id: string) => ref.data?.service_items.find((x) => x.id === id)?.unit ?? null;
  return (
    <Panel title="Послуги" actions={b.allowed_actions.includes('add_service_request') && <Btn size="sm" icon="plus" onClick={onAdd}>Додати запит</Btn>}>
      {b.service_requests.length === 0 ? (
        items.length ? (
          <>
            <ul className="svc-items">
              {items.map((i, n) => (
                <li key={n}>
                  <b>{itemQty(i.name, i.quantity, unit(i.service_item_id))}</b>
                  {(i.serve_at || zone(i.zone_id)) && <span className="muted"> · {[i.serve_at && `${many ? `${dm(i.serve_at)} ` : ''}о ${hm(i.serve_at)}`, zone(i.zone_id)].filter(Boolean).join(', ')}</span>}
                  {i.note && <span className="muted"> · {i.note}</span>}
                </li>
              ))}
            </ul>
            <p className="muted small mt-2">{['draft', 'pending', 'tentative'].includes(b.status)
              ? 'Службам ці послуги підуть після погодження, кожній у свій строк.'
              : 'Запити службам формуються.'}</p>
          </>
        ) : <p className="muted">{b.status === 'draft' || b.status === 'pending' ? 'Послуг не замовлено. Запити службам з\'являться після погодження.' : 'Послуг не замовлено.'}</p>
      ) : (
        <div>
          {b.service_requests.map((r) => (
            <div className="svc-row" key={r.id}>
              <div className="svc-row__main">
                <div className="row gap-2 wrap">
                  <b>{r.service_name}</b>
                  <Badge tone={srTone(r)}>{r.escalated && r.status === 'sent' ? 'Не прийнято вчасно' : SR_STATUS[r.status]}</Badge>
                  {r.is_urgent && <Badge tone="danger">Терміново</Badge>}
                  {r.changed_since_sent && <Badge tone="warning">Змінено після надсилання</Badge>}
                </div>
                <div className="muted small">
                  {r.items?.map((i) => `${itemQty(i.name, i.quantity)}${i.serve_at ? `, ${many ? `${dm(i.serve_at)} ` : ''}о ${hm(i.serve_at)}` : ''}${i.place ? `, ${i.place}` : ''}`).join('; ')}
                </div>
                <div className="small svc-row__when">
                  {r.status === 'planned' && <span>Надішлемо {when(r.scheduled_send_at)}</span>}
                  {r.status === 'sent' && <span>Надіслано {when(r.sent_at)}{r.accept_due_at && `, мають прийняти ${until(r.accept_due_at)}`}</span>}
                  {r.status === 'accepted' && <span>Прийнято {when(r.accepted_at)}</span>}
                  {r.status === 'done' && <span>Виконано {when(r.done_at)}</span>}
                  {r.provider_comment && <span>{quote(r.provider_comment)}</span>}
                  {r.change_deadline && !['done', 'cancelled'].includes(r.status) && (
                    <span className={cx('ab-deadline', isPast(r.change_deadline) ? 'ab-deadline--past' : '')}>{isPast(r.change_deadline) ? 'змінити вже не можна' : `змінити можна ${until(r.change_deadline)}`}</span>
                  )}
                </div>
                {manage && <OrderedVia r={r} />}
                {ordering === r.id && <OrderSupplier r={r} onDone={inv} onClose={() => setOrdering(null)} />}
              </div>
              {manage && !['done', 'cancelled'].includes(r.status) && (
                <div className="svc-row__actions">
                  {r.service_code === 'catering' && ordering !== r.id && <Btn size="sm" onClick={() => setOrdering(r.id)}>{r.channel ? 'Замовити інакше' : 'Як замовити'}</Btn>}
                  {r.channel === 'supplier' && r.status === 'sent' && <Btn size="sm" busy={confirm.isPending && confirm.variables?.id === r.id} onClick={() => askConfirmed(r)}>Позначити: постачальник підтвердив</Btn>}
                  {r.status === 'sent' && r.channel !== 'supplier' && <Btn size="sm" busy={send.isPending && send.variables?.id === r.id} onClick={() => askSend(r)}>Нагадати</Btn>}
                  {r.status === 'planned' && <Btn size="sm" busy={send.isPending && send.variables?.id === r.id} onClick={() => askSend(r)}>Надіслати зараз</Btn>}
                  <Btn size="sm" kind="ghost" className="svc-row__cancel" busy={cancel.isPending && cancel.variables?.id === r.id} onClick={() => askCancel(r)}>Скасувати запит</Btn>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <ErrorNotice error={send.error ?? cancel.error ?? confirm.error} />
    </Panel>
  );
}

function ChangeRequests({ b }: { b: S['BookingDetail'] }) {
  const inv = useInvalidate();
  const names = { ref: useReference().data, rooms: useRooms().data };
  const [notes, setNotes] = useState<Record<string, string>>({}); // коментар — окремий для кожного запиту
  const noteOf = (id: string) => notes[id]?.trim() ?? '';
  const boxRef = useRef<HTMLDivElement>(null);
  // зміна порушує правило, яке дозволено обійти: сервер погодить її лише після підтвердження
  const [warn, setWarn] = useState<{ id: string; version: number; list: S['Violation'][] } | null>(null);
  const refreshStale = useRefreshStale();
  const decide = useMutation({
    mutationFn: ({ id, approve, version, ack }: { id: string; approve: boolean; version: number; ack?: boolean }) => call(api.POST('/change-requests/{id}/decision', { params: { path: { id } }, body: { approve, note: noteOf(id) || null, version, acknowledge_warnings: ack } })),
    onSuccess: (_d, v) => { setWarn(null); inv(); setTimeout(() => boxRef.current?.focus(), 400); announce(v.approve ? 'Зміну погоджено' : 'Зміну відхилено'); },
    onError: (e, v) => { if (e instanceof ApiError && e.code === 'warnings_not_acknowledged') setWarn({ id: v.id, version: v.version, list: e.violations }); else { setWarn(null); refreshStale(e); } },
  });
  const ask = async (id: string, approve: boolean) => {
    const version = b.version; // рішення — про заявку, яку видно зараз
    const ok = await confirmAction(approve
      ? { title: 'Погодити зміну?', body: <p>Заявку {quote(b.title)} буде змінено, автор отримає лист. Служби отримають оновлені запити.</p>, confirm: 'Погодити зміну' }
      : { title: 'Відхилити зміну?', danger: true, body: <p>Автор отримає лист{noteOf(id) ? ' з вашим коментарем' : ''}. Заявка лишиться без змін.</p>, confirm: 'Відхилити зміну' });
    if (ok) decide.mutate({ id, approve, version });
  };
  const list = b.change_requests ?? [];
  if (!list.length) return null;
  const canDecide = b.allowed_actions.includes('decide_change');
  const slotLine = (xs: { room_name?: string | null; start_at?: string; end_at?: string }[]) => xs.map((s) => `${dm(s.start_at)} ${hm(s.start_at)}–${hm(s.end_at)}, ${s.room_name || 'без залу'}`).join('; ');
  return (
    <Panel title="Запити на зміну" className="anchor" >
      <div id="changes" ref={boxRef} tabIndex={-1} className="cr-anchor" aria-label="Запити на зміну" />
      {list.map((c) => (
        <div key={c.id} className="cr">
          <div className="row gap-2 wrap"><Badge tone={c.status === 'pending' ? 'warning' : c.status === 'approved' ? 'success' : 'plain'}>{CHANGE_STATUS[c.status] ?? c.status}</Badge><span className="muted small">{c.requested_by_name}, {at(c.requested_at)}</span></div>
          <ul className="plain-list mt-1">
            {Object.entries(c.changes ?? {}).map(([k, v]) => <li key={k}><b>{FIELD[k] ?? 'Інше'}:</b> {describe(k, v, names)}{c.status === 'pending' && k === 'slots' && <span className="muted"> (зараз: {slotLine(b.slots)})</span>}{c.status === 'pending' && k === 'participants' && <span className="muted"> (зараз: {b.participants})</span>}</li>)}
          </ul>
          {c.outdated && <Notice tone="warning" title="Заявку відтоді перенесли">Запит подали, коли захід мав інший час або зал. Погодження поставить зал і час із запиту, а не ті, що в заявці зараз.</Notice>}
          {c.reason && <p className="small">Причина: {c.reason}</p>}
          {c.decision_note && <p className="small muted">Відповідь: {c.decision_note}</p>}
          {c.status === 'pending' && canDecide && warn?.id === c.id && (
            <WarningsConfirm warnings={warn.list} busy={decide.isPending} action="Погодити зміну попри попередження"
              onConfirm={() => decide.mutate({ id: c.id, approve: true, version: warn.version, ack: true })} onCancel={() => { setWarn(null); decide.reset(); }} />
          )}
          {c.status === 'pending' && canDecide && warn?.id !== c.id && (
            <div className="cr__decide">
              <div className="ab-input"><input aria-label="Коментар до рішення" maxLength={MAX.text} value={notes[c.id] ?? ''} onChange={(e) => setNotes({ ...notes, [c.id]: e.target.value })} placeholder="Коментар для автора (необов'язково)" /></div>
              <Btn size="sm" busy={decide.isPending && decide.variables?.approve} onClick={() => ask(c.id, true)}>Погодити зміну</Btn>
              <Btn size="sm" busy={decide.isPending && !decide.variables?.approve} onClick={() => ask(c.id, false)}>Відхилити зміну</Btn>
            </div>
          )}
        </div>
      ))}
      {!warn && <ErrorNotice error={decide.error} />}
    </Panel>
  );
}

type Names = { ref?: S['Reference']; rooms?: S['Room'][] };
/** Що саме просять змінити — назвами, а не кількістю позицій: адміністратор вирішує за цим рядком. */
function describe(k: string, v: unknown, { ref, rooms }: Names): string {
  if (k === 'slots' && Array.isArray(v)) return v.map((s: S['SlotInput']) => `${dm(s.start_at)} ${hm(s.start_at)}–${hm(s.end_at)}, ${s.room_id ? roomName(rooms, s.room_id) || (rooms ? 'зал, якого вже немає' : '…') : 'зал обере адміністратор'}`).join('; ');
  if (k === 'items' && Array.isArray(v) && v.length) return v.map((i: S['ItemRequest']) => `${ref?.service_items.find((x) => x.id === i.service_item_id)?.name ?? 'послуга'}${i.quantity ? `: ${i.quantity}` : ''}${i.serve_at ? `, ${dm(i.serve_at)} о ${hm(i.serve_at)}` : ''}`).join('; ');
  if (k === 'equipment' && Array.isArray(v) && v.length) return v.map((e: S['EquipmentRequest']) => `${ref?.equipment_types.find((x) => x.id === e.equipment_type_id)?.name ?? 'техніка'}: ${e.quantity}`).join('; ');
  if (k === 'layout_type' && v) return ref?.layouts.find((l) => l.code === v)?.name ?? String(v);
  if (k === 'company_id' && v) { const c = ref?.companies.find((x) => x.id === v); return c?.short_name ?? c?.name ?? 'інша компанія'; }
  if (k === 'event_kind') return v === 'external' ? 'зовнішній клієнт' : 'внутрішній захід';
  if (typeof v === 'boolean') return v ? 'так' : 'ні';
  if (k === 'buffer_extension_min') return v ? `${v} хв` : 'звичайний';
  if (k === 'responsible' && v && typeof v === 'object') return (v as { name?: string }).name ?? '';
  if (Array.isArray(v)) return v.length ? `${v.length} ${plural(v.length, 'позиція', 'позиції', 'позицій')}` : 'прибрати все';
  if (v == null || v === '') return 'прибрати';
  return String(v);
}

function AddServiceDialog({ b, onClose }: { b: S['BookingDetail']; onClose: () => void }) {
  const ref = useReference();
  const inv = useInvalidate();
  const [code, setCode] = useState('after_hours');
  const [text, setText] = useState('');
  const [qty, setQty] = useState('1');
  const n = Number(qty);
  const qtyBad = !Number.isInteger(n) || n < 1;
  const m = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/service-requests', { params: { path: { id: b.id } }, body: { service_code: code, items: [{ name: text.trim(), quantity: n }], send_now: true } })),
    onSuccess: () => { inv(); onClose(); announce(`Запит надіслано: ${ref.data?.service_types.find((t) => t.code === code)?.name ?? 'службі'}`); },
  });
  return (
    <Dialog open title="Запит службі вручну" onClose={onClose}
      footer={<><Btn onClick={onClose}>Закрити</Btn><Btn kind="primary" busy={m.isPending} disabled={!text.trim() || qtyBad} onClick={() => m.mutate()}>Надіслати запит</Btn></>}>
      <p>Наприклад, охорона й черговий на вечір або на суботу. Служба отримає лист одразу.</p>
      <Field label="Служба">
        {(id) => <div className="ab-input"><select id={id} value={code} onChange={(e) => setCode(e.target.value)}>{ref.data?.service_types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select><Icon name="chevron-down" size="sm" /></div>}
      </Field>
      <Field label="Що потрібно" req>
        {(id) => <div className="ab-input"><input id={id} maxLength={MAX.requestItem} value={text} onChange={(e) => setText(e.target.value)} placeholder="Черговий адміністратор з 18:00 до 21:00" aria-required /></div>}
      </Field>
      <Field label="Кількість" error={qtyBad && qty !== '' ? 'Вкажіть ціле число від 1.' : null}>
        {(id) => <div className={cx('ab-input field-narrow', qtyBad && qty !== '' && 'ab-input--invalid')}><input id={id} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} onFocus={(e) => e.target.select()} aria-invalid={(qtyBad && qty !== '') || undefined} /></div>}
      </Field>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
}
