/** Довідники адміністратора: люди й ролі, робочий календар, формати заходів, строки служб. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, call, type Role, type S } from '../api/client';
import { useMe, useReference } from '../api/queries';
import { announce, confirmAction } from '../ui/feedback';
import { Badge, Btn, Empty, ErrorNotice, Field, Icon, LoadError, Panel, Skeleton, Table } from '../ui/ui';
import { badEmail, badPhone, dmy, nowKyiv, quote, toIso, weekdayDm } from '../lib/format';
import { ROLE } from '../lib/labels';
import { MAX } from '../lib/limits';

const ROLES: Role[] = ['admin', 'admin_deputy', 'academy_staff', 'customer', 'provider', 'viewer'];
type User = S['UserBrief'];

export function People() {
  const qc = useQueryClient();
  const me = useMe();
  const ref = useReference();
  const q = useQuery({ queryKey: ['users', 'all'], queryFn: () => call(api.GET('/users', { params: { query: { include_inactive: true } } })) });
  const [find, setFind] = useState('');
  const [edit, setEdit] = useState<string | null>(null); // id або 'new'
  const inv = () => { qc.invalidateQueries({ queryKey: ['users'] }); qc.invalidateQueries({ queryKey: ['me'] }); };
  const save = useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: S['UserInput'] }) => id
      ? call(api.PATCH('/users/{id}', { params: { path: { id } }, body }))
      : call(api.POST('/users', { body: { ...body, full_name: body.full_name ?? '', email: body.email ?? '', roles: body.roles ?? [] } })),
    onSuccess: (u, v) => { announce(v.id ? `Збережено: ${u.full_name}` : `Додано: ${u.full_name}`); setEdit(null); inv(); },
  });
  const toggle = async (u: User) => {
    const off = u.is_active !== false;
    if (off && !(await confirmAction({ title: 'Закрити доступ?', danger: true, confirm: 'Закрити доступ',
      body: <p>{u.full_name} одразу вийде із сервісу й не зможе увійти. Заявки цієї людини лишаться, доступ можна повернути.</p> }))) return;
    save.mutate({ id: u.id, body: { is_active: !off } });
  };
  if (!q.data) return q.error ? <LoadError error={q.error} busy={q.isFetching} onRetry={() => { void q.refetch(); }} /> : <Skeleton rows={8} />;
  const s = find.trim().toLowerCase();
  const list = q.data.filter((u) => !s || `${u.full_name} ${u.email ?? ''} ${u.position ?? ''}`.toLowerCase().includes(s));
  const company = (id?: string | null) => ref.data?.companies.find((c) => c.id === id)?.short_name;
  return (
    <div className="stack">
      <p className="prose">Хто має доступ і з якою роллю. Після підключення корпоративного входу людей і їхні бізнеси даватиме він, а ролі лишаться тут.</p>
      <div className="filters">
        <label className="ab-input filters__q"><Icon name="search" size="sm" /><span className="sr-only">Пошук людини</span><input type="search" maxLength={MAX.search} value={find} onChange={(e) => setFind(e.target.value)} placeholder="Ім'я, пошта або посада" /></label>
        <Btn size="sm" icon="plus" onClick={() => { save.reset(); setEdit('new'); }}>Додати людину</Btn>
      </div>
      {edit === 'new' && <Panel title="Нова людина"><UserForm busy={save.isPending} onCancel={() => setEdit(null)} onSave={(body) => save.mutate({ id: null, body })} /></Panel>}
      <ErrorNotice error={save.error} title="Зміну не збережено" />
      <Panel title={`Люди · ${list.length}`} flush>
        {!list.length ? <div className="pad"><Empty title="Нікого не знайдено">Перевірте ім'я або пошту.</Empty></div> : (
          <Table label="Люди">
            <thead><tr><th>Людина</th><th>Ролі</th><th>Бізнес</th><th><span className="sr-only">Дії</span></th></tr></thead>
            <tbody>
              {list.map((u) => edit === u.id ? (
                <tr key={u.id}><td colSpan={4}><UserForm init={u} busy={save.isPending} onCancel={() => setEdit(null)} onSave={(body) => save.mutate({ id: u.id, body })} /></td></tr>
              ) : (
                <tr key={u.id} className={u.is_active === false ? 'muted' : undefined}>
                  <td><b>{u.full_name}</b>{u.position && <span className="sub">{u.position}</span>}{u.email && <span className="sub">{u.email}</span>}</td>
                  <td className="small">{u.roles?.map((r) => ROLE[r]).join(', ')}{!!u.service_type_codes?.length && <span className="sub">{u.service_type_codes.map((c) => ref.data?.service_types.find((t) => t.code === c)?.name ?? c).join(', ')}</span>}</td>
                  <td>{company(u.company_id)}</td>
                  <td className="actions">
                    {u.is_active === false && <Badge>Доступ закрито</Badge>}{' '}
                    {u.kind === 'participant' ? <span className="muted small">змінюється в розділі «Учасники й дані»</span> : <>
                      <Btn size="sm" kind="ghost" aria-label={`Змінити: ${u.full_name}`} onClick={() => { save.reset(); setEdit(u.id); }}>Змінити</Btn>
                      {u.id !== me.data?.user.id && <Btn size="sm" kind="ghost" busy={save.isPending && save.variables?.id === u.id} aria-label={`${u.is_active === false ? 'Повернути' : 'Закрити'} доступ: ${u.full_name}`} onClick={() => toggle(u)}>{u.is_active === false ? 'Повернути доступ' : 'Закрити доступ'}</Btn>}
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

function UserForm({ init, busy, onSave, onCancel }: { init?: User; busy: boolean; onSave: (b: S['UserInput']) => void; onCancel: () => void }) {
  const ref = useReference();
  const [v, setV] = useState({ full_name: init?.full_name ?? '', email: init?.email ?? '', phone: init?.phone ?? '', position: init?.position ?? '', company_id: init?.company_id ?? '' });
  const [roles, setRoles] = useState<Role[]>(init?.roles ?? ['customer']);
  const [codes, setCodes] = useState<string[]>(init?.service_type_codes ?? []);
  const put = (p: Partial<typeof v>) => setV({ ...v, ...p });
  const emailErr = badEmail(v.email) ? 'Перевірте адресу.' : null, phoneErr = badPhone(v.phone) ? 'Перевірте номер.' : null;
  const provider = roles.includes('provider');
  const ok = v.full_name.trim().length >= 2 && !!v.email.trim() && !emailErr && !phoneErr && roles.length > 0 && (!provider || codes.length > 0);
  const flip = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ok) onSave({ full_name: v.full_name.trim(), email: v.email.trim(), phone: v.phone.trim() || null, position: v.position.trim() || null, company_id: v.company_id || null, roles, service_type_codes: provider ? codes : [] }); }}>
      <div className="set-form">
        <Field label="Ім'я та прізвище" req>{(id) => <div className="ab-input"><input id={id} autoFocus autoComplete="off" maxLength={MAX.person} value={v.full_name} onChange={(e) => put({ full_name: e.target.value })} /></div>}</Field>
        <Field label="Робоча пошта" req error={emailErr}>{(id) => <div className="ab-input"><input id={id} type="email" autoComplete="off" maxLength={160} value={v.email} onChange={(e) => put({ email: e.target.value })} /></div>}</Field>
        <Field label="Телефон" opt error={phoneErr}>{(id) => <div className="ab-input"><input id={id} type="tel" autoComplete="off" maxLength={40} value={v.phone} onChange={(e) => put({ phone: e.target.value })} /></div>}</Field>
        <Field label="Посада" opt>{(id) => <div className="ab-input"><input id={id} autoComplete="off" maxLength={160} value={v.position} onChange={(e) => put({ position: e.target.value })} /></div>}</Field>
        <Field label="Бізнес">{(id) => <div className="ab-input"><select id={id} value={v.company_id} onChange={(e) => put({ company_id: e.target.value })}><option value="">Не вказано</option>{ref.data?.companies.filter((c) => c.kind !== 'external').map((c) => <option key={c.id} value={c.id}>{c.short_name ?? c.name}</option>)}</select><Icon name="chevron-down" size="sm" /></div>}</Field>
      </div>
      <fieldset className="fact"><legend>Ролі</legend><div className="role-checks">{ROLES.map((r) => <label key={r} className="ab-check"><input type="checkbox" checked={roles.includes(r)} onChange={() => setRoles(flip(roles, r))} />{ROLE[r]}</label>)}</div></fieldset>
      {provider && <fieldset className="fact"><legend>Служби, запити яких отримує</legend><div className="role-checks">{ref.data?.service_types.map((t) => <label key={t.code} className="ab-check"><input type="checkbox" checked={codes.includes(t.code)} onChange={() => setCodes(flip(codes, t.code))} />{t.name}</label>)}</div></fieldset>}
      <div className="row gap-2"><Btn type="submit" size="sm" busy={busy} disabled={!ok}>{init ? 'Зберегти' : 'Додати'}</Btn><Btn size="sm" kind="ghost" onClick={onCancel}>Не зберігати</Btn></div>
    </form>
  );
}

export function WorkCalendarSettings() {
  const qc = useQueryClient();
  const [year, setYear] = useState(nowKyiv().year);
  const q = useQuery({ queryKey: ['calendar-days', year], queryFn: () => call(api.GET('/calendar-days', { params: { query: { year } } })) });
  const inv = () => qc.invalidateQueries({ queryKey: ['calendar-days'] });
  const [date, setDate] = useState('');
  const [working, setWorking] = useState(false);
  const [name, setName] = useState('');
  const add = useMutation({
    mutationFn: () => call(api.PUT('/calendar-days/{date}', { params: { path: { date } }, body: { is_working: working, name: name.trim() || null } })),
    onSuccess: (d) => { announce(`${dmy(toIso(d.date, '12:00'))}: ${d.is_working ? 'робочий день' : 'вихідний'}`); setYear(Number(d.date.slice(0, 4))); setDate(''); setName(''); inv(); },
  });
  const del = useMutation({
    mutationFn: (d: string) => call(api.DELETE('/calendar-days/{date}', { params: { path: { date: d } } })),
    onSuccess: (_r, d) => { announce(`${dmy(toIso(d, '12:00'))}: прибрано з переліку`); inv(); },
  });
  return (
    <div className="stack">
      <p className="prose">Субота й неділя — вихідні. Тут — винятки: свята і робочі дні, перенесені на вихідний. За цим календарем рахуються всі строки в робочих днях і завантаження залів.</p>
      <Panel title={`Винятки ${year} року`} flush actions={<span className="row gap-1">
        <button type="button" className="ab-iconbtn" aria-label={`Рік ${year - 1}`} onClick={() => setYear(year - 1)}><Icon name="chevron-left" /></button>
        <button type="button" className="ab-iconbtn" aria-label={`Рік ${year + 1}`} onClick={() => setYear(year + 1)}><Icon name="chevron-right" /></button></span>}>
        {!q.data ? <div className="pad">{q.error ? <LoadError error={q.error} busy={q.isFetching} onRetry={() => { void q.refetch(); }} /> : <Skeleton rows={4} />}</div> : !q.data.length ? <p className="pad muted">На {year} рік винятків немає: робочими вважаються всі дні з понеділка до п'ятниці.</p> : (
          <Table label={`Винятки ${year} року`}>
            <thead><tr><th>День</th><th>Стан</th><th>Назва</th><th><span className="sr-only">Дії</span></th></tr></thead>
            <tbody>{q.data.map((d) => (
              <tr key={d.date}><td className="ab-num">{weekdayDm(toIso(d.date, '12:00'))}</td><td>{d.is_working ? <Badge tone="success">Робочий</Badge> : <Badge>Вихідний</Badge>}</td><td>{d.name}</td>
                <td className="actions"><Btn size="sm" kind="ghost" busy={del.isPending && del.variables === d.date} aria-label={`Прибрати виняток: ${dmy(toIso(d.date, '12:00'))}`} onClick={() => del.mutate(d.date)}>Прибрати</Btn></td></tr>
            ))}</tbody>
          </Table>
        )}
      </Panel>
      <Panel title="Додати день">
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (date) add.mutate(); }}>
          <div className="set-form">
            <Field label="Дата" req>{(id) => <div className="ab-input"><input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>}</Field>
            <Field label="Який це день">{(id) => <div className="ab-input"><select id={id} value={working ? '1' : '0'} onChange={(e) => setWorking(e.target.value === '1')}><option value="0">Вихідний або свято</option><option value="1">Робочий, хоч це субота чи неділя</option></select><Icon name="chevron-down" size="sm" /></div>}</Field>
            <Field label="Назва" opt>{(id) => <div className="ab-input"><input id={id} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Наприклад: День Незалежності" /></div>}</Field>
          </div>
          <ErrorNotice error={add.error ?? del.error} title="Календар не змінено" />
          <div><Btn type="submit" busy={add.isPending} disabled={!date}>Додати день</Btn></div>
        </form>
      </Panel>
    </div>
  );
}

type Fmt = { id?: string; name: string; is_active: boolean };
export function Formats() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['event-formats'], queryFn: () => call(api.GET('/event-formats')) });
  const [name, setName] = useState('');
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  const save = useMutation({
    mutationFn: ({ items }: { items: Fmt[]; done: string }) => call(api.PUT('/event-formats', { body: { items } })),
    onSuccess: (d, v) => { qc.setQueryData(['event-formats'], d); qc.invalidateQueries({ queryKey: ['reference'] }); announce(v.done); setEdit(null); },
  });
  if (!q.data) return q.error ? <LoadError error={q.error} busy={q.isFetching} onRetry={() => { void q.refetch(); }} /> : <Skeleton rows={5} />;
  const list = q.data;
  const put = (items: Fmt[], done: string, ok?: () => void) => save.mutate({ items, done }, { onSuccess: ok });
  const move = (i: number, d: number) => { const x = [...list]; [x[i], x[i + d]] = [x[i + d], x[i]]; put(x, `${list[i].name}: ${d < 0 ? 'вище' : 'нижче'}`); };
  return (
    <div className="stack">
      <p className="prose">Формати, з яких обирають у заявці. Вимкнений формат зникає з форми, а в заявках, де його вже вказали, лишається.</p>
      <ErrorNotice error={save.error} title="Перелік не збережено" />
      <Panel title="Формати заходів" flush>
        <Table label="Формати заходів">
          <thead><tr><th>Назва</th><th>У формі</th><th><span className="sr-only">Порядок</span></th></tr></thead>
          <tbody>{list.map((f, i) => (
            <tr key={f.id} className={f.is_active ? undefined : 'muted'}>
              <td>{edit?.id === f.id ? (
                <form className="set-edit" onSubmit={(e) => { e.preventDefault(); if (edit.name.trim()) put(list.map((x) => (x.id === f.id ? { ...x, name: edit.name.trim() } : x)), `Збережено: ${edit.name.trim()}`); }}>
                  <span className="ab-input"><input autoFocus aria-label="Назва формату" maxLength={100} value={edit.name} onChange={(e) => setEdit({ id: f.id, name: e.target.value })} /></span>
                  <Btn type="submit" size="sm" busy={save.isPending} disabled={!edit.name.trim()}>Зберегти</Btn><Btn size="sm" kind="ghost" onClick={() => setEdit(null)}>Не зберігати</Btn>
                </form>
              ) : <button type="button" className="linklike" aria-label={`Змінити назву: ${f.name}`} onClick={() => setEdit({ id: f.id, name: f.name })}>{f.name}</button>}</td>
              <td><label className="row gap-2"><input type="checkbox" checked={f.is_active} disabled={save.isPending} onChange={(e) => put(list.map((x) => (x.id === f.id ? { ...x, is_active: e.target.checked } : x)), `${f.name}: ${e.target.checked ? 'знову у формі' : 'прибрано з форми'}`)} /><span className="small">{f.is_active ? 'так' : 'ні'}</span></label></td>
              <td className="actions nowrap">
                <button type="button" className="ab-iconbtn is-up" disabled={i === 0 || save.isPending} aria-label={`Вище: ${f.name}`} onClick={() => move(i, -1)}><Icon name="chevron-down" size="sm" /></button>
                <button type="button" className="ab-iconbtn" disabled={i === list.length - 1 || save.isPending} aria-label={`Нижче: ${f.name}`} onClick={() => move(i, 1)}><Icon name="chevron-down" size="sm" /></button>
              </td>
            </tr>
          ))}</tbody>
        </Table>
        <form className="pad row gap-2 wrap" onSubmit={(e) => { e.preventDefault(); if (name.trim()) put([...list, { name: name.trim(), is_active: true }], `Формат додано: ${name.trim()}`, () => setName('')); }}>
          <label className="ab-input"><span className="sr-only">Новий формат</span><input maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Новий формат" /></label>
          <Btn type="submit" size="sm" icon="plus" busy={save.isPending} disabled={!name.trim()}>Додати формат</Btn>
        </form>
      </Panel>
    </div>
  );
}

/** Строки служб: коли іде запит і скільки чекаємо відповіді. */
export function ServiceDeadlines() {
  const ref = useReference();
  const qc = useQueryClient();
  const [text, setText] = useState<Record<string, { lead: string; sla: string }>>({});
  const save = useMutation({
    mutationFn: ({ code, lead, sla }: { code: string; lead: number; sla: number }) => call(api.PATCH('/service-types/{code}', { params: { path: { code } }, body: { lead_working_days: lead, accept_sla_working_hours: sla } })),
    onSuccess: (t) => { qc.invalidateQueries({ queryKey: ['reference'] }); setText((x) => { const n = { ...x }; delete n[t.code]; return n; }); announce(`Збережено строки: ${t.name}`); },
  });
  if (!ref.data) return null;
  const int = (s: string, min: number, max: number) => (/^\d+$/.test(s) && Number(s) >= min && Number(s) <= max ? Number(s) : null);
  return (
    <Panel title="Строки служб" flush>
      <p className="muted small pad clients-note">Діє для запитів, які підуть після збереження. Уже заплановані й надіслані лишаються зі своїм строком.</p>
      <Table label="Строки служб">
        <thead><tr><th>Служба</th><th>Запит іде, робочих днів до заходу</th><th>Чекаємо відповіді, робочих годин</th><th><span className="sr-only">Дії</span></th></tr></thead>
        <tbody>{ref.data.service_types.map((t) => {
          const v = text[t.code] ?? { lead: String(t.lead_working_days), sla: String(t.accept_sla_working_hours) };
          const lead = int(v.lead, 0, 30), sla = int(v.sla, 1, 80);
          const put = (p: Partial<typeof v>) => setText({ ...text, [t.code]: { ...v, ...p } });
          return (
            <tr key={t.code}><td>{t.name}{t.has_executor === false && <span className="sub danger-text">Немає виконавця: запити нікому отримати</span>}</td>
              <td><span className={`ab-input num-input${lead == null ? ' ab-input--invalid' : ''}`}><input inputMode="numeric" aria-label={`${t.name}: робочих днів до заходу, від 0 до 30`} aria-invalid={lead == null || undefined} value={v.lead} onChange={(e) => put({ lead: e.target.value })} /></span></td>
              <td><span className={`ab-input num-input${sla == null ? ' ab-input--invalid' : ''}`}><input inputMode="numeric" aria-label={`${t.name}: робочих годин на відповідь, від 1 до 80`} aria-invalid={sla == null || undefined} value={v.sla} onChange={(e) => put({ sla: e.target.value })} /></span></td>
              <td className="actions">{(lead !== t.lead_working_days || sla !== t.accept_sla_working_hours) && <Btn size="sm" busy={save.isPending && save.variables?.code === t.code} disabled={lead == null || sla == null} aria-label={`Зберегти строки: ${quote(t.name)}`} onClick={() => save.mutate({ code: t.code, lead: lead!, sla: sla! })}>Зберегти</Btn>}</td></tr>
          );
        })}</tbody>
      </Table>
      <div className="pad-x"><ErrorNotice error={save.error} title="Строк не збережено" /></div>
    </Panel>
  );
}
