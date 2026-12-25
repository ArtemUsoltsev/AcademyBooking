/** Постачальники послуг [П-44]: кому можна надіслати замовлення листом напряму. Перелік змінюється — веде адміністратор. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, call, type S } from '../api/client';
import { announce } from '../ui/feedback';
import { badEmail, badPhone } from '../lib/format';
import { MAX } from '../lib/limits';
import { Badge, Btn, ErrorNotice, Field, Icon, LoadError, Panel, Skeleton, Table, cx } from '../ui/ui';

type Sup = S['Supplier'];
const FIELDS = [
  { k: 'name', label: 'Назва', ph: 'ТОВ «Назва»' },
  { k: 'contact_name', label: 'Контактна особа', ph: '', auto: 'name' },
  { k: 'email', label: 'Пошта для замовлень', ph: 'orders@…', type: 'email', auto: 'email' },
  { k: 'phone', label: 'Телефон', ph: '+380…', type: 'tel', auto: 'tel' },
  { k: 'note', label: 'Що вміють, за скільки замовляти', ph: 'Обіди до 100 осіб; за 3 робочі дні' },
] as const;

export function Suppliers() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['suppliers', 'all'], queryFn: () => call(api.GET('/suppliers', { params: { query: { service_code: 'catering' } } })) });
  const done = () => qc.invalidateQueries({ queryKey: ['suppliers'] });
  const upd = useMutation({
    mutationFn: ({ id, body }: { id: string; body: S['SupplierInput']; done: string }) => call(api.PATCH('/suppliers/{supplier_id}', { params: { path: { supplier_id: id } }, body })),
    onSuccess: (_r, v) => { announce(v.done); done(); },
  });
  const [edit, setEdit] = useState<string | null>(null);
  if (!q.data) return q.error ? <LoadError error={q.error} title="Постачальники не завантажились" busy={q.isFetching} onRetry={() => { void q.refetch(); }} /> : <Skeleton rows={5} />;
  return (
    <div className="stack">
      <p className="prose">Кейтеринг замовляють двома шляхами: через Д.Сервіс, службу Академії, яка отримує запит у сервісі й виконує його, або листом напряму постачальнику з цього переліку. Лист сервіс складає з даних заявки. Вимкнений постачальник зникає зі списку вибору.</p>
      <ErrorNotice error={upd.error} title="Зміну не збережено" />
      <Panel title="Постачальники кейтерингу" flush>
        <Table>
          <thead><tr><th>Постачальник</th><th>Контакти</th><th>Примітка</th><th>У виборі</th></tr></thead>
          <tbody>
            {q.data.map((s) => edit === s.id ? (
              <tr key={s.id}><td colSpan={4}><SupplierForm init={s} onCancel={() => setEdit(null)} onSave={(body) => upd.mutate({ id: s.id!, body, done: `Збережено: ${body.name ?? s.name}` }, { onSuccess: () => setEdit(null) })} busy={upd.isPending} /></td></tr>
            ) : (
              <tr key={s.id} className={s.is_active ? undefined : 'muted'}>
                <td><button type="button" className="linklike" aria-label={`Змінити: ${s.name}`} onClick={() => setEdit(s.id!)}>{s.name}</button>{s.contact_name && <span className="sub">{s.contact_name}</span>}</td>
                <td className="small">{s.email ?? <span className="danger-text">пошту не вказано</span>}{s.phone && <span className="sub">{s.phone}</span>}</td>
                <td className="small">{s.note}</td>
                <td><label className="row gap-2"><input type="checkbox" checked={!!s.is_active} disabled={upd.isPending} onChange={(e) => upd.mutate({ id: s.id!, body: { is_active: e.target.checked }, done: e.target.checked ? `${s.name}: знову у виборі` : `${s.name}: вимкнено, у виборі не з'являтиметься` })} />
                  {s.is_active ? <span className="small">так</span> : <Badge>вимкнено</Badge>}</label></td>
              </tr>
            ))}
          </tbody>
        </Table>
        {q.data.length === 0 && <p className="pad muted">Постачальників ще немає. Додайте першого нижче, щоб замовляти кейтеринг листом.</p>}
      </Panel>
      <AddSupplier onDone={done} />
    </div>
  );
}

function SupplierForm({ init, onSave, onCancel, busy }: { init?: Partial<Sup>; onSave: (b: S['SupplierInput']) => void; onCancel?: () => void; busy: boolean }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(FIELDS.map((f) => [f.k, (init?.[f.k] as string | null) ?? ''])));
  const errOf = (k: string) => (k === 'email' && badEmail(v.email) ? 'Перевірте адресу: на неї підуть замовлення.' : k === 'phone' && badPhone(v.phone) ? 'Перевірте номер.' : null);
  const ok = v.name.trim().length >= 2 && !errOf('email') && !errOf('phone');
  const submit = () => onSave(Object.fromEntries(FIELDS.map((f) => [f.k, v[f.k].trim() || null])) as S['SupplierInput']);
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ok) submit(); }}>
      <div className="sup-form">
        {FIELDS.map((f) => (
          <Field key={f.k} label={f.label} req={f.k === 'name'} opt={f.k !== 'name'} error={errOf(f.k)}>{(id) => <div className={cx('ab-input', errOf(f.k) && 'ab-input--invalid')}><input id={id} name={f.k} maxLength={f.k === 'note' ? MAX.orderNote : f.k === 'phone' ? 40 : f.k === 'contact_name' ? 120 : 160} type={'type' in f ? f.type : 'text'} autoComplete={'auto' in f ? f.auto : 'off'} value={v[f.k]} placeholder={f.ph} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} /></div>}</Field>
        ))}
      </div>
      <div className="row gap-2">
        <Btn type="submit" size="sm" busy={busy} disabled={!ok}>{init ? 'Зберегти' : 'Додати постачальника'}</Btn>
        {onCancel && <Btn size="sm" kind="ghost" onClick={onCancel}>{init ? 'Не зберігати' : 'Закрити'}</Btn>}
      </div>
    </form>
  );
}

function AddSupplier({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const add = useMutation({ mutationFn: (b: S['SupplierInput']) => call(api.POST('/suppliers', { body: { ...b, service_code: 'catering', name: b.name! } })), onSuccess: (_r, b) => { announce(`Постачальника додано: ${b.name}`); setOpen(false); onDone(); } });
  return (
    <Panel title="Новий постачальник">
      {open ? <SupplierForm onSave={(b) => add.mutate(b)} onCancel={() => setOpen(false)} busy={add.isPending} />
        : <Btn size="sm" kind="ghost" onClick={() => setOpen(true)}><Icon name="plus" size="sm" />Додати постачальника</Btn>}
      <ErrorNotice error={add.error} title="Постачальника не додано" />
    </Panel>
  );
}
