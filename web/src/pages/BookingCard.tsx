/**
 * Картка бронювання (docs/20-screens.md, 4.5): статус з очікуванням, трекер, слоти, послуги по службах,
 * запити на зміну, історія. Які кнопки показати — вирішує бекенд (`allowed_actions`).
 */
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, call, type S } from '../api/client';
import { can, useInvalidate, useMe, useReference } from '../api/queries';
import { CancelDialog, HoldDialog, RejectDialog, WarningsConfirm, useApprove } from '../features/actions';
import { waitingFor } from '../features/BookingLine';
import { OrderSupplier, OrderedVia } from '../features/OrderSupplier';
import { at, dm, hm, isPast, kyiv, people, relative } from '../lib/format';
import { CHANGE_STATUS, FIELD, SR_STATUS, VIA } from '../lib/labels';
import { Badge, Btn, Dialog, ErrorNotice, Field, Icon, Notice, PageHead, Panel, Skeleton, StatusBadge, cx } from '../ui/ui';

export function BookingCard() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['booking', id], queryFn: () => call(api.GET('/bookings/{id}', { params: { path: { id } } })) });
  if (q.isPending) return <div className="page"><Skeleton rows={10} /></div>;
  if (q.error) return <div className="page"><ErrorNotice error={q.error} title="Заявку не відкрито" /><Link className="ab-btn mt-3" to="/bookings">До заявок</Link></div>;
  return <Card b={q.data} />;
}

function Card({ b }: { b: S['BookingDetail'] }) {
  const me = useMe();
  const loc = useLocation();
  const nav = useNavigate();
  const inv = useInvalidate();
  const [dlg, setDlg] = useState<null | 'reject' | 'cancel' | 'hold' | 'service'>(null);
  const ap = useApprove(b.id);
  const A = new Set(b.allowed_actions);
  const extend = useMutation({ mutationFn: () => call(api.POST('/bookings/{id}/extend-hold', { params: { path: { id: b.id } } })), onSuccess: inv });
  const copy = useMutation({ mutationFn: () => call(api.POST('/bookings/{id}/copy', { params: { path: { id: b.id } } })), onSuccess: (n) => { inv(); nav(`/bookings/${n.id}/edit`); } });
  const justSubmitted = (loc.state as { justSubmitted?: boolean } | null)?.justSubmitted;
  const warnRisk = b.violations.some((v) => v.level === 'warn');
  const blockRisk = b.violations.some((v) => v.level === 'block');
  const w = waitingFor(b);

  return (
    <div className="page">
      <nav className="crumbs" aria-label="Шлях"><Link to="/bookings">Заявки</Link><Icon name="chevron-right" size="sm" /><span className="ab-num">{b.number}</span></nav>
      <PageHead
        title={<>{b.title} <StatusBadge b={b} /></>}
        sub={<>{b.event_kind === 'external' ? b.company?.name : b.company?.short_name ?? b.company?.name}{b.event_format && ` · ${b.event_format}`}{b.event_kind === 'external' && ' · зовнішній клієнт'} · <span className="ab-num">{b.number}</span></>}
        actions={
          <>
            {A.has('approve') && <Btn kind="primary" busy={ap.busy} disabled={blockRisk} onClick={() => ap.approve(warnRisk)}>{b.status === 'tentative' ? 'Підтвердити' : 'Погодити'}</Btn>}
            {A.has('submit') && <Link className="ab-btn ab-btn--primary" to={`/bookings/${b.id}/edit`}>Продовжити заявку</Link>}
            {A.has('reject') && <Btn onClick={() => setDlg('reject')}>Відхилити</Btn>}
            {A.has('hold') && b.status !== 'tentative' && <Btn onClick={() => setDlg('hold')}>Поставити резерв</Btn>}
            {A.has('extend_hold') && <Btn busy={extend.isPending} onClick={() => extend.mutate()}>Продовжити резерв</Btn>}
            {A.has('edit') && b.status !== 'draft' && <Link className="ab-btn" to={`/bookings/${b.id}/edit`}>Змінити</Link>}
            {!A.has('edit') && (A.has('change_request') || A.has('edit_safe_fields')) && <Link className="ab-btn" to={`/bookings/${b.id}/edit`}>Змінити заявку</Link>}
            {A.has('copy') && <Btn kind="ghost" icon="repeat" busy={copy.isPending} onClick={() => copy.mutate()}>Повторити</Btn>}
            {A.has('cancel') && <Btn kind="danger" onClick={() => setDlg('cancel')}>{b.status === 'draft' ? 'Видалити чернетку' : 'Скасувати'}</Btn>}
          </>
        }
      />
      {justSubmitted && <SubmittedNotice b={b} />}
      {ap.warnings && <WarningsConfirm warnings={ap.warnings} busy={ap.busy} onConfirm={() => ap.approve(true)} onCancel={ap.reset} />}
      <ErrorNotice error={ap.error ?? extend.error ?? copy.error} />

      <div className="card-grid">
        <div className="stack">
          <Panel>
            {w && <p className={cx('status-line', `status-line--${w.tone}`)}><Icon name={w.tone === 'plain' ? 'clock' : 'warning'} />{w.text}</p>}
            <Tracker b={b} />
            {b.approval_rule && <p className="muted small mt-2"><Icon name="check-circle" size="sm" /> Підтверджено автоматично за правилом: {b.approval_rule.description}</p>}
            {b.approved_by_name && !b.approval_rule && <p className="muted small mt-2">Погодив(ла) {b.approved_by_name}{b.approved_on_behalf_of_name && ` за дорученням ${b.approved_on_behalf_of_name}`}{b.approved_at && `, ${at(b.approved_at)}`}</p>}
            {b.reject_reason && <Notice tone="danger" title="Причина відхилення">{b.reject_reason}</Notice>}
            {b.cancel && (
              <Notice tone={b.cancel.is_late ? 'danger' : 'info'} title={b.cancel.is_late ? 'Пізнє скасування' : 'Скасовано'}>
                {b.cancel.reason}{b.cancel.comment && ` — ${b.cancel.comment}`}. {b.cancel.by_name}, {at(b.cancel.at)}.
              </Notice>
            )}
          </Panel>

          {b.violations.length > 0 && ['pending', 'tentative', 'confirmed', 'draft'].includes(b.status) && (
            <Notice tone={blockRisk ? 'danger' : 'warning'} title={blockRisk ? 'Конфлікт: так провести захід не вийде' : 'Зверніть увагу'}>
              <ul className="plain-list">{b.violations.map((v, i) => <li key={i}>{v.message}</li>)}</ul>
            </Notice>
          )}

          <Panel title="Час і зал" flush>
            <table className="ab-table">
              <thead><tr><th>Дата</th><th>Час</th><th>Зал</th><th className="num">Учасників</th></tr></thead>
              <tbody>
                {b.slots.map((s) => (
                  <tr key={s.id}>
                    <td className="ab-num">{kyiv(s.start_at!).setLocale('uk').toFormat('ccc dd.MM')}</td>
                    <td className="ab-num">{hm(s.start_at)}–{hm(s.end_at)}</td>
                    <td><Link to={`/rooms/${s.room_id}`}>{s.room_name}</Link></td>
                    <td className="num">{b.participants}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          <Services b={b} me={me.data} onAdd={() => setDlg('service')} />
          <ChangeRequests b={b} />
        </div>

        <div className="stack">
          <Panel title="Деталі">
            <dl className="facts">
              <div><dt>Відповідальна особа</dt><dd>{b.responsible?.name ?? b.responsible_name}{b.responsible?.phone && <><br /><a href={`tel:${b.responsible.phone}`}>{b.responsible.phone}</a></>}{b.responsible?.email && <><br /><a href={`mailto:${b.responsible.email}`}>{b.responsible.email}</a></>}</dd></div>
              <div><dt>Учасників</dt><dd>{people(b.participants)}</dd></div>
              <div><dt>Розстановка</dt><dd>{b.layout_name ?? 'як є в залі'}{b.layout_note && <><br /><span className="muted">{b.layout_note}</span></>}</dd></div>
              <div><dt>Техніка</dt><dd>{b.equipment?.length ? b.equipment.map((e) => `${e.name}${e.quantity > 1 ? ` × ${e.quantity}` : ''}`).join(', ') : 'не потрібна'}</dd></div>
              {b.dietary_notes && <div><dt>Харчування</dt><dd>{b.dietary_notes}</dd></div>}
              {b.notes && <div><dt>Коментар</dt><dd>{b.notes}</dd></div>}
              {b.after_hours && <div><dt>Позаробочий час</dt><dd>так, охорону й чергового замовляє адміністратор</dd></div>}
              <div><dt>Створив(ла)</dt><dd>{b.created_by_name}{b.created_at && `, ${at(b.created_at)}`}</dd></div>
            </dl>
          </Panel>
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

      <RejectDialog booking={b} open={dlg === 'reject'} onClose={() => setDlg(null)} />
      <CancelDialog booking={b} open={dlg === 'cancel'} onClose={() => setDlg(null)} />
      <HoldDialog booking={b} open={dlg === 'hold'} onClose={() => setDlg(null)} />
      {dlg === 'service' && <AddServiceDialog b={b} onClose={() => setDlg(null)} />}
    </div>
  );
}

function SubmittedNotice({ b }: { b: S['BookingDetail'] }) {
  if (b.status === 'pending') return <Notice tone="success" title="Заявку надіслано на погодження">Адміністратор відповість до {relative(b.respond_by)}. Ми повідомимо вас у сервісі й листом.</Notice>;
  if (b.status === 'confirmed') return <Notice tone="success" title="Заброньовано">{b.approval_rule ? 'Без погодження, за правилом. ' : ''}Служби отримають запити у свій строк: стан кожної видно нижче.</Notice>;
  if (b.status === 'tentative') return <Notice tone="success" title="Резерв поставлено">Резерв діє до {at(b.hold_until)}. Служби отримають запити після підтвердження.</Notice>;
  return <Notice tone="success" title="Збережено" />;
}

function Tracker({ b }: { b: S['BookingDetail'] }) {
  const srs = b.service_requests.filter((r) => r.status !== 'cancelled');
  const accepted = srs.filter((r) => ['accepted', 'done'].includes(r.status)).length;
  const started = b.slots[0]?.start_at && isPast(b.slots[0].start_at);
  const steps = [
    { label: 'Надіслано', note: b.status === 'draft' ? 'чернетка' : '', done: b.status !== 'draft' },
    { label: 'Погоджено', note: b.status === 'pending' ? `до ${dm(b.respond_by)}` : b.auto_approved ? 'автоматично' : '', done: ['confirmed', 'completed'].includes(b.status) },
    { label: 'Служби прийняли', note: srs.length ? `${accepted} з ${srs.length}` : 'запитів немає', done: srs.length > 0 ? accepted === srs.length : ['confirmed', 'completed'].includes(b.status) },
    { label: 'Захід', note: b.slots[0] ? dm(b.slots[0].start_at) : '', done: !!started && ['confirmed', 'completed'].includes(b.status) },
    { label: 'Проведено', note: '', done: b.status === 'completed' },
  ];
  if (['cancelled', 'rejected'].includes(b.status)) return null;
  const current = steps.findIndex((s) => !s.done);
  return (
    <ol className="ab-tracker" aria-label="Етапи заявки">
      {steps.map((s, i) => (
        <li key={s.label} data-state={s.done ? 'done' : i === current ? 'current' : undefined}>
          <b>{s.label}</b>{s.note}
        </li>
      ))}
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
  const manage = can(me, 'service.manage');
  const send = useMutation({ mutationFn: (id: string) => call(api.POST('/service-requests/{id}/send', { params: { path: { id } } })), onSuccess: inv });
  const cancel = useMutation({ mutationFn: (id: string) => call(api.POST('/service-requests/{id}/cancel', { params: { path: { id } }, body: { reason: null } })), onSuccess: inv });
  const confirm = useMutation({ mutationFn: (id: string) => call(api.POST('/tasks/{id}/accept', { params: { path: { id } } })), onSuccess: inv });
  const [ordering, setOrdering] = useState<string | null>(null);
  return (
    <Panel title="Послуги по службах" actions={b.allowed_actions.includes('add_service_request') && <Btn size="sm" icon="plus" onClick={onAdd}>Додати запит</Btn>}>
      {b.service_requests.length === 0 ? (
        <p className="muted">{b.status === 'draft' || b.status === 'pending' ? 'Запити службам з\'являться після підтвердження.' : 'Послуг не замовлено.'}</p>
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
                  {r.items?.map((i) => `${i.name}${i.quantity ? ` × ${i.quantity}` : ''}${i.serve_at ? ` о ${hm(i.serve_at)}` : ''}${i.place ? `, ${i.place}` : ''}`).join('; ')}
                </div>
                <div className="small">
                  {r.status === 'planned' && <>Надішлемо {relative(r.scheduled_send_at)}</>}
                  {r.status === 'sent' && <>Надіслано {relative(r.sent_at)}, мають прийняти до {relative(r.accept_due_at)}</>}
                  {r.status === 'accepted' && <>Прийнято {relative(r.accepted_at)}</>}
                  {r.status === 'done' && <>Виконано {relative(r.done_at)}</>}
                  {r.provider_comment && <> · «{r.provider_comment}»</>}
                  {r.change_deadline && !['done', 'cancelled'].includes(r.status) && (
                    <span className={cx('ab-deadline', isPast(r.change_deadline) ? 'ab-deadline--past' : '')}> · {isPast(r.change_deadline) ? 'змінити вже не можна' : `змінити до ${at(r.change_deadline)}`}</span>
                  )}
                </div>
                {manage && <OrderedVia r={r as any} />}
                {ordering === r.id && <OrderSupplier r={r as any} onDone={inv} onClose={() => setOrdering(null)} />}
              </div>
              {manage && !['done', 'cancelled'].includes(r.status) && (
                <div className="svc-row__actions">
                  {r.service_code === 'catering' && ordering !== r.id && <Btn size="sm" onClick={() => setOrdering(r.id)}>{r.channel ? 'Замовити інакше' : 'Як замовити'}</Btn>}
                  {r.channel === 'supplier' && r.status === 'sent' && <Btn size="sm" busy={confirm.isPending && confirm.variables === r.id} onClick={() => confirm.mutate(r.id)}>Постачальник підтвердив</Btn>}
                  {r.status === 'planned' && <Btn size="sm" busy={send.isPending && send.variables === r.id} onClick={() => send.mutate(r.id)}>Надіслати зараз</Btn>}
                  <Btn size="sm" kind="ghost" busy={cancel.isPending && cancel.variables === r.id} onClick={() => cancel.mutate(r.id)}>Скасувати запит</Btn>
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
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) => call(api.POST('/change-requests/{id}/decision', { params: { path: { id } }, body: { approve, note: note.trim() || null } })),
    onSuccess: () => { setNote(''); inv(); },
  });
  const list = b.change_requests ?? [];
  if (!list.length) return null;
  const canDecide = b.allowed_actions.includes('decide_change');
  return (
    <Panel title="Запити на зміну" className="anchor" >
      <div id="changes" />
      {list.map((c) => (
        <div key={c.id} className="cr">
          <div className="row gap-2 wrap"><Badge tone={c.status === 'pending' ? 'warning' : c.status === 'approved' ? 'success' : 'plain'}>{CHANGE_STATUS[c.status] ?? c.status}</Badge><span className="muted small">{c.requested_by_name}, {at(c.requested_at)}</span></div>
          <ul className="plain-list mt-1">
            {Object.entries(c.changes ?? {}).map(([k, v]) => <li key={k}><b>{FIELD[k] ?? k}:</b> {describe(k, v)}</li>)}
          </ul>
          {c.reason && <p className="small">Причина: {c.reason}</p>}
          {c.decision_note && <p className="small muted">Відповідь: {c.decision_note}</p>}
          {c.status === 'pending' && canDecide && (
            <div className="cr__decide">
              <div className="ab-input"><input aria-label="Коментар до рішення" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Коментар для автора (необов'язково)" /></div>
              <Btn size="sm" busy={decide.isPending && decide.variables?.approve} onClick={() => decide.mutate({ id: c.id, approve: true })}>Погодити зміну</Btn>
              <Btn size="sm" busy={decide.isPending && !decide.variables?.approve} onClick={() => decide.mutate({ id: c.id, approve: false })}>Відхилити</Btn>
            </div>
          )}
        </div>
      ))}
      <ErrorNotice error={decide.error} />
    </Panel>
  );
}

function describe(k: string, v: unknown): string {
  if (k === 'slots' && Array.isArray(v)) return v.map((s: { start_at: string; end_at: string }) => `${dm(s.start_at)} ${hm(s.start_at)}–${hm(s.end_at)}`).join('; ');
  if (k === 'responsible' && v && typeof v === 'object') return (v as { name?: string }).name ?? '';
  if (Array.isArray(v)) return `${v.length} поз.`;
  if (v == null || v === '') return 'прибрати';
  return String(v);
}

function AddServiceDialog({ b, onClose }: { b: S['BookingDetail']; onClose: () => void }) {
  const ref = useReference();
  const inv = useInvalidate();
  const [code, setCode] = useState('after_hours');
  const [text, setText] = useState('');
  const [qty, setQty] = useState(1);
  const m = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/service-requests', { params: { path: { id: b.id } }, body: { service_code: code, items: [{ name: text.trim(), quantity: qty }], send_now: true } })),
    onSuccess: () => { inv(); onClose(); },
  });
  return (
    <Dialog open title="Запит службі вручну" onClose={onClose}
      footer={<><Btn onClick={onClose}>Скасувати</Btn><Btn kind="primary" busy={m.isPending} disabled={!text.trim()} onClick={() => m.mutate()}>Надіслати запит</Btn></>}>
      <p>Наприклад, охорона й черговий на вечір або субота. Служба отримає лист одразу.</p>
      <Field label="Служба">
        {(id) => <div className="ab-input"><select id={id} value={code} onChange={(e) => setCode(e.target.value)}>{ref.data?.service_types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></div>}
      </Field>
      <Field label="Що потрібно" req>
        {(id) => <div className="ab-input"><input id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="Черговий адміністратор з 18:00 до 21:00" /></div>}
      </Field>
      <Field label="Кількість">
        {(id) => <div className="ab-input field-narrow"><input id={id} inputMode="numeric" value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} /></div>}
      </Field>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
}
