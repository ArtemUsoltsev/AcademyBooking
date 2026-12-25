/**
 * «Скринька демо»: кожен лист, який сервіс надіслав би людині, видно тут, навіть якщо справжні листи вимкнено.
 * На показі зручно глянути, що отримав кейтеринг чи HR, не відкриваючи пошту.
 */
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, call, type S } from '../api/client';
import { can, useInvalidate, useMe } from '../api/queries';
import { relative } from '../lib/format';
import { ROLE } from '../lib/labels';
import { announce } from '../ui/feedback';
import { Btn, Empty, ErrorNotice, Icon, LoadError, PageHead, Skeleton, cx } from '../ui/ui';

const MAIL: Record<string, string> = { queued: 'у черзі на відправку', sent: 'надіслано на пошту', failed: 'не надіслано' };

export function Mailbox() {
  const me = useMe();
  const personas = useQuery({ queryKey: ['personas'], queryFn: () => call(api.GET('/demo/personas')) });
  const [who, setWho] = useState<string>('');
  const userId = who || me.data?.user.id;
  const q = useQuery({ queryKey: ['outbox', userId], queryFn: () => call(api.GET('/demo/outbox', { params: { query: { user_id: userId, limit: 60 } } })), enabled: !!userId });
  const [open, setOpen] = useState<string | null>(null);
  const mail = q.data?.find((m) => m.id === open) ?? q.data?.[0];
  return (
    <div className="page page--wide">
      <PageHead title="Скринька демо" sub="Листи, які сервіс надсилає учасникам процесу. Посилання в листах тут не працюють: це копія для показу." />
      {/* чужі скриньки на показі відкриває адміністратор; решта бачить лише свої листи */}
      {(me.data?.stand_admin || can(me.data, 'booking.approve')) && <div className="filters">
        <label className="ab-input">
          <span className="sr-only">Чия скринька</span>
          <select value={who} onChange={(e) => { setWho(e.target.value); setOpen(null); }}>
            <option value="">Мої листи ({me.data?.user.full_name})</option>
            {personas.data?.map((p) => <option key={p.id} value={p.id}>{p.full_name} · {ROLE[p.role]}{p.company ? `, ${p.company}` : ''}</option>)}
          </select>
          <Icon name="chevron-down" size="sm" />
        </label>
      </div>}
      <LoadError error={q.error} title="Листи не завантажились" busy={q.isFetching} onRetry={() => { void q.refetch(); }} />
      {q.isPending ? <Skeleton rows={6} /> : !q.data ? null : !q.data.length ? (
        <Empty title="Листів ще немає">Листи з'являться, коли заявку надішлють, погодять або служба отримає запит.</Empty>
      ) : (
        <div className="mailbox">
          <h2 className="sr-only">Листи</h2>
          <ul className="mailbox__list" aria-label="Листи">
            {q.data.map((m) => (
              <li key={m.id}>
                <button className={cx('mailbox__item', mail?.id === m.id && 'is-open')} aria-current={mail?.id === m.id || undefined} onClick={() => setOpen(m.id!)}>
                  <b>{m.subject}</b>
                  <span className="muted small">{m.to_name} · {relative(m.created_at)}</span>
                  {m.mail_status && m.mail_status !== 'none' && <span className={cx('small', m.mail_status === 'failed' && 'danger-text')}>{MAIL[m.mail_status]}</span>}
                </button>
              </li>
            ))}
          </ul>
          {mail && <Preview key={mail.id} m={mail} canRetry={!!me.data?.stand_admin} />}
        </div>
      )}
    </div>
  );
}

function Preview({ m, canRetry }: { m: S['OutboxMail']; canRetry: boolean }) {
  const inv = useInvalidate();
  const retry = useMutation({
    mutationFn: () => call(api.POST('/demo/outbox/{id}/retry', { params: { path: { id: m.id! } } })),
    onSuccess: () => { inv(); announce('Лист повернуто в чергу на відправку'); },
  });
  return (
    <section className="mailbox__view" aria-label="Лист">
      <header>
        <h2>{m.subject}</h2>
        <p className="muted small">Кому: {m.to_name}{m.to_email && ` <${m.to_email}>`} · {relative(m.created_at)}</p>
        {canRetry && m.mail_status === 'failed' && <Btn size="sm" busy={retry.isPending} onClick={() => retry.mutate()}>Надіслати ще раз</Btn>}
        <ErrorNotice error={retry.error} />
      </header>
      <iframe title={m.subject} srcDoc={m.html} sandbox="" className="mailbox__frame" />
    </section>
  );
}
