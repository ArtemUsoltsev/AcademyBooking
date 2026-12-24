/**
 * Адмінка демо-стенду (docs/30-demo-stand.md): учасники з ролями, особисті посилання, справжні листи,
 * очищення даних у трьох варіантах з копією бази. Доступна учаснику з роллю адміністратора, що увійшов за своїм посиланням.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, call, type Role, type S } from '../api/client';
import { useMe, useReference } from '../api/queries';
import { at, num } from '../lib/format';
import { ROLE } from '../lib/labels';
import { Btn, Dialog, Empty, ErrorNotice, Field, Icon, Notice, PageHead, Panel, Skeleton } from '../ui/ui';
import { announce } from '../ui/feedback';
import { MAX } from '../lib/limits';

const ROLES: Role[] = ['admin', 'admin_deputy', 'academy_staff', 'customer', 'provider', 'viewer'];
const MODES: { mode: 'regenerate' | 'keep_participants' | 'full'; title: string; text: string }[] = [
  { mode: 'regenerate', title: 'Повернути демо-дані на початок', text: 'Нові демо-заявки за минулий і поточний місяць. Учасники, їхні ролі й посилання лишаються.' },
  { mode: 'keep_participants', title: 'Очистити все, крім учасників', text: 'Порожній календар без заявок, довідники на місці. Учасники й посилання лишаються.' },
  { mode: 'full', title: 'Очистити повністю', text: 'Разом з учасниками. Посилання перестануть діяти, вас теж буде виведено.' },
];

export function Stand() {
  const me = useMe();
  const status = useQuery({ queryKey: ['demo-status'], queryFn: () => call(api.GET('/demo/status')) });
  if (me.data && !me.data.stand_admin) return <div className="page"><Empty title="Немає доступу">Керувати стендом може учасник з роллю адміністратора, що увійшов за особистим посиланням.</Empty></div>;
  return (
    <div className="page">
      <PageHead title="Учасники й дані стенду" sub="Тут можна додати колег для показу, надіслати їм особисті посилання й очистити дані." />
      <ErrorNotice error={status.error} />
      {status.data && <MailPanel st={status.data} />}
      <Participants realMail={!!status.data?.real_mail} />
      <ResetPanel />
    </div>
  );
}

function MailPanel({ st }: { st: S['DemoStatus'] }) {
  const qc = useQueryClient();
  const m = useMutation({ mutationFn: (real_mail: boolean) => call(api.PATCH('/demo/settings', { body: { real_mail } })), onSuccess: (d) => qc.setQueryData(['demo-status'], d) });
  return (
    <Panel title="Листи">
      <div className="stack stack--tight">
        <label className="ab-switch">
          <input type="checkbox" checked={!!st.real_mail} disabled={m.isPending || !st.smtp_configured} onChange={(e) => m.mutate(e.target.checked)} />
          Надсилати справжні листи учасникам
        </label>
        <p className="muted small">
          {st.smtp_configured ? 'Листи йдуть лише учасникам стенду, вигадані персони отримують їх тільки в «Скриньку демо».' : 'Пошту на сервері ще не налаштовано: листи видно лише в «Скриньці демо».'}
          {' '}У черзі: {st.queued_mail ?? 0}. Дані згенеровано: {st.generated_at ? at(st.generated_at) : '—'}.
        </p>
        <ErrorNotice error={m.error} />
      </div>
    </Panel>
  );
}

function Participants({ realMail }: { realMail: boolean }) {
  const qc = useQueryClient();
  const ref = useReference();
  const list = useQuery({ queryKey: ['participants'], queryFn: () => call(api.GET('/demo/participants')) });
  const [links, setLinks] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<string | null>(null);
  const inv = () => { qc.invalidateQueries({ queryKey: ['participants'] }); qc.invalidateQueries({ queryKey: ['demo-status'] }); };
  const upd = useMutation({ mutationFn: ({ id, body }: { id: string; body: S['ParticipantPatch'] }) => call(api.PATCH('/demo/participants/{id}', { params: { path: { id } }, body })), onSuccess: inv });
  const invite = useMutation({
    mutationFn: ({ id, send }: { id: string; send: boolean }) => call(api.POST('/demo/participants/{id}/invite', { params: { path: { id } }, body: { send_mail: send } })),
    onSuccess: (r, v) => { if (r.url) setLinks({ ...links, [v.id]: r.url }); inv(); },
  });
  const test = useMutation({ mutationFn: (user_id: string) => call(api.POST('/demo/test-mail', { body: { user_id } })) });
  const copy = async (id: string) => {
    try { await navigator.clipboard.writeText(links[id]); setCopied(id); announce('Посилання скопійовано'); setTimeout(() => setCopied(null), 2000); }
    catch { announce('Не вдалося скопіювати. Виділіть посилання вручну.', 'danger'); }
  };
  const toggleRole = (p: S['Participant'], r: Role) => {
    const roles = p.roles.includes(r) ? p.roles.filter((x) => x !== r) : [...p.roles, r];
    if (roles.length) upd.mutate({ id: p.id, body: { roles } });
  };
  return (
    <Panel title={`Учасники${list.data ? ` · ${list.data.length}` : ''}`} flush>
      {list.isPending ? <div className="pad"><Skeleton rows={4} /></div> : !list.data?.length ? <div className="pad"><Empty title="Учасників ще немає">Додайте колег нижче. Їхні імена й адреси зберігаються лише в базі стенду.</Empty></div> : (
        <div className="table-scroll">
          <table className="ab-table participants">
            <thead><tr><th>Учасник</th><th>Ролі</th><th>Компанія</th><th>Посилання</th></tr></thead>
            <tbody>
              {list.data.map((p) => (
                <tr key={p.id}>
                  <td><b>{p.full_name}</b><span className="sub">{p.email}</span><span className="sub">{p.last_login_at ? `Останній вхід: ${at(p.last_login_at)}` : 'Ще не входили'}</span></td>
                  <td>
                    <div className="role-checks">
                      {ROLES.map((r) => (
                        <label key={r} className="ab-check"><input type="checkbox" checked={p.roles.includes(r)} disabled={upd.isPending || (p.roles.length === 1 && p.roles.includes(r))} title={p.roles.length === 1 && p.roles.includes(r) ? 'Учасник має мати хоча б одну роль' : undefined} onChange={() => toggleRole(p, r)} />{ROLE[r]}</label>
                      ))}
                    </div>
                    {p.roles.includes('provider') && (
                      <div className="role-checks mt-1">
                        <span className="muted small">Служби:</span>
                        {ref.data?.service_types.map((t) => (
                          <label key={t.code} className="ab-check"><input type="checkbox" checked={!!p.service_type_codes?.includes(t.code!)}
                            onChange={(e) => upd.mutate({ id: p.id, body: { service_type_codes: e.target.checked ? [...(p.service_type_codes ?? []), t.code!] : (p.service_type_codes ?? []).filter((c) => c !== t.code) } })} />{t.name}</label>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>
                    <label className="ab-input"><span className="sr-only">Компанія: {p.full_name}</span>
                      <select value={p.company_id ?? ''} onChange={(e) => upd.mutate({ id: p.id, body: { company_id: e.target.value || null } })}>
                        {ref.data?.companies.filter((c) => c.kind !== 'external').map((c) => <option key={c.id} value={c.id}>{c.short_name ?? c.name}</option>)}
                      </select>
                    </label>
                  </td>
                  <td>
                    <div className="stack stack--tight">
                      {links[p.id] ? (
                        <Btn size="sm" icon={copied === p.id ? 'check' : 'link'} onClick={() => copy(p.id)}>{copied === p.id ? 'Скопійовано' : 'Копіювати посилання'}</Btn>
                      ) : (
                        <Btn size="sm" icon="link" busy={invite.isPending && invite.variables?.id === p.id && !invite.variables.send} onClick={() => invite.mutate({ id: p.id, send: false })}>
                          {p.invite_created_at ? 'Нове посилання' : 'Створити посилання'}
                        </Btn>
                      )}
                      <Btn size="sm" kind="ghost" icon="mail" disabled={!realMail} title={realMail ? undefined : 'Увімкніть справжні листи'} busy={invite.isPending && invite.variables?.id === p.id && invite.variables.send} onClick={() => invite.mutate({ id: p.id, send: true })}>Надіслати листом</Btn>
                      {realMail && <Btn size="sm" kind="ghost" busy={test.isPending && test.variables === p.id} onClick={() => test.mutate(p.id)}>Тестовий лист</Btn>}
                      {p.invite_created_at && <span className="muted small">посилання від {at(p.invite_created_at)}</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="pad-x">
        <ErrorNotice error={upd.error ?? invite.error ?? test.error} />
        {test.isSuccess && <Notice tone="success">Тестовий лист поставлено в чергу.</Notice>}
        <p className="muted small">Нове посилання скасовує попереднє, посилання з листів і всі входи за ними. Воно показується один раз: скопіюйте його одразу.{!realMail && ' Щоб надсилати посилання листом, увімкніть справжні листи в панелі «Листи» вгорі.'}</p>
      </div>
      <AddParticipant onDone={inv} />
    </Panel>
  );
}

function AddParticipant({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('customer');
  const m = useMutation({
    mutationFn: () => call(api.POST('/demo/participants', { body: { full_name: name.trim(), email: email.trim(), roles: [role] } })),
    onSuccess: () => { announce(`Додано учасника: ${name.trim()}`); setName(''); setEmail(''); onDone(); },
  });
  const okEmail = /.+@.+\..+/.test(email.trim());
  return (
    <form className="add-row" onSubmit={(e) => { e.preventDefault(); if (name.trim() && okEmail) m.mutate(); }}>
      <Field label="Ім'я та прізвище" req>{(id) => <div className="ab-input"><input id={id} name="full_name" maxLength={MAX.person} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></div>}</Field>
      <Field label="Робоча пошта" req error={email.trim() && !okEmail ? 'Перевірте адресу: має бути на кшталт name@dtek.com' : null}>{(id) => <div className="ab-input"><input id={id} name="email" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" /></div>}</Field>
      <Field label="Роль">{(id) => <div className="ab-input"><select id={id} value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select><Icon name="chevron-down" size="sm" /></div>}</Field>
      <Btn type="submit" busy={m.isPending} disabled={!name.trim() || !okEmail} icon="plus">Додати</Btn>
      <div className="span-all"><ErrorNotice error={m.error} /></div>
    </form>
  );
}

function ResetPanel() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [mode, setMode] = useState<(typeof MODES)[number] | null>(null);
  const [word, setWord] = useState('');
  const backups = useQuery({ queryKey: ['backups'], queryFn: () => call(api.GET('/demo/backups')) });
  const m = useMutation({
    mutationFn: () => call(api.POST('/demo/reset', { body: { mode: mode!.mode, confirm: word as 'ОЧИСТИТИ' } })),
    onSuccess: () => {
      const full = mode?.mode === 'full';
      setMode(null); setWord('');
      qc.clear();
      nav(full ? '/vhid' : '/');
    },
  });
  return (
    <Panel title="Очистити дані і почати спочатку">
      <p className="muted">Перед кожним очищенням сервер автоматично робить копію бази.</p>
      <div className="reset-modes">
        {MODES.map((x) => (
          <div key={x.mode} className="reset-mode">
            <b>{x.title}</b>
            <p className="small">{x.text}</p>
            <Btn size="sm" kind={x.mode === 'full' ? 'danger' : undefined} onClick={() => { setMode(x); setWord(''); m.reset(); }}>{x.title}</Btn>
          </div>
        ))}
      </div>
      {!!backups.data?.length && (
        <details className="mt-3">
          <summary className="small">Копії бази · {backups.data.length}</summary>
          <ul className="plain-list small ab-num">{backups.data.slice(0, 10).map((b) => <li key={b.file}>{b.file} · {num((b.size_bytes ?? 0) / 1024 / 1024, 1)} МБ</li>)}</ul>
        </details>
      )}
      <Dialog open={!!mode} title={mode?.title ?? ''} onClose={() => setMode(null)}
        footer={<><Btn onClick={() => setMode(null)}>Не очищати</Btn><Btn kind="danger" busy={m.isPending} disabled={word !== 'ОЧИСТИТИ'} onClick={() => m.mutate()}>{mode?.title}</Btn></>}>
        <p>{mode?.text}</p>
        {mode?.mode === 'full' && <Notice tone="warning" title="Учасників буде видалено">Щоб повернути їх, знадобиться копія бази або файл people.json на сервері.</Notice>}
        <Field label="Щоб підтвердити, введіть слово ОЧИСТИТИ">
          {(id) => <div className="ab-input"><input id={id} value={word} onChange={(e) => setWord(e.target.value.toUpperCase())} autoComplete="off" /></div>}
        </Field>
        {m.error && <ErrorNotice error={m.error} title={m.error instanceof ApiError && m.error.code === 'confirm_required' ? 'Слово не збігається' : undefined} />}
      </Dialog>
    </Panel>
  );
}
