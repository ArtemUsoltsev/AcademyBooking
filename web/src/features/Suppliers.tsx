/** Постачальники послуг [П-44]: кому можна надіслати замовлення листом напряму. Перелік змінюється — веде адміністратор. */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, call, type S } from '../api/client';
import { Badge, Btn, ErrorNotice, Field, Icon, Panel, Skeleton } from '../ui/ui';

type Sup = S['Supplier'];
const FIELDS = [
  { k: 'name', label: 'Назва', ph: 'ТОВ «Назва»' },
  { k: 'contact_name', label: 'Контактна особа', ph: '' },
  { k: 'email', label: 'Пошта для замовлень', ph: 'orders@…' },
  { k: 'phone', label: 'Телефон', ph: '+380…' },
  { k: 'note', label: 'Що вміють, за скільки замовляти', ph: 'Обіди до 100 осіб; за 3 робочі дні' },
] as const;

export function Suppliers() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['suppliers', 'all'], queryFn: () => call(api.GET('/suppliers', { params: { query: { service_code: 'catering' } } })) });
  const done = () => qc.invalidateQueries({ queryKey: ['suppliers'] });
  const upd = useMutation({ mutationFn: ({ id, body }: { id: string; body: S['SupplierInput'] }) => call(api.PATCH('/suppliers/{supplier_id}', { params: { path: { supplier_id: id } }, body })), onSuccess: done });
  const [edit, setEdit] = useState<string | null>(null);
  if (!q.data) return <Skeleton rows={5} />;
  return (
    <div className="stack">
      <p className="muted">Кейтеринг можна замовити двома шляхами: через Д.Сервіс (служба отримує запит у системі й виконує) або листом напряму постачальнику з цього переліку. Лист система складає з даних заявки; вимкнений постачальник зникає зі списку вибору.</p>
      <ErrorNotice error={upd.error} />
      <Panel title="Постачальники кейтерингу" flush>
        <table className="ab-table">
          <thead><tr><th>Постачальник</th><th>Контакти</th><th>Примітка</th><th>У виборі</th></tr></thead>
          <tbody>
            {q.data.map((s) => edit === s.id ? (
              <tr key={s.id}><td colSpan={4}><SupplierForm init={s} onCancel={() => setEdit(null)} onSave={(body) => upd.mutate({ id: s.id!, body }, { onSuccess: () => setEdit(null) })} busy={upd.isPending} /></td></tr>
            ) : (
              <tr key={s.id} className={s.is_active ? undefined : 'muted'}>
                <td><button type="button" className="linklike" onClick={() => setEdit(s.id!)}>{s.name}</button>{s.contact_name && <span className="sub">{s.contact_name}</span>}</td>
                <td className="small">{s.email ?? <span className="danger-text">пошту не вказано</span>}{s.phone && <span className="sub">{s.phone}</span>}</td>
                <td className="small">{s.note}</td>
                <td><label className="row gap-2"><input type="checkbox" checked={!!s.is_active} disabled={upd.isPending} onChange={(e) => upd.mutate({ id: s.id!, body: { is_active: e.target.checked } })} />
                  {s.is_active ? <span className="small">так</span> : <Badge>вимкнено</Badge>}</label></td>
              </tr>
            ))}
          </tbody>
        </table>
        {q.data.length === 0 && <p className="pad muted">Постачальників ще немає.</p>}
      </Panel>
      <AddSupplier onDone={done} />
    </div>
  );
}

function SupplierForm({ init, onSave, onCancel, busy }: { init?: Partial<Sup>; onSave: (b: S['SupplierInput']) => void; onCancel?: () => void; busy: boolean }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(FIELDS.map((f) => [f.k, (init?.[f.k] as string | null) ?? ''])));
  return (
    <div className="stack">
      <div className="sup-form">
        {FIELDS.map((f) => (
          <Field key={f.k} label={f.label} opt={f.k !== 'name'}>{(id) => <div className="ab-input"><input id={id} value={v[f.k]} placeholder={f.ph} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} /></div>}</Field>
        ))}
      </div>
      <div className="row gap-2">
        <Btn size="sm" busy={busy} disabled={v.name.trim().length < 2} onClick={() => onSave(Object.fromEntries(FIELDS.map((f) => [f.k, v[f.k].trim() || null])) as S['SupplierInput'])}>Зберегти</Btn>
        {onCancel && <Btn size="sm" kind="ghost" onClick={onCancel}>Скасувати</Btn>}
      </div>
    </div>
  );
}

function AddSupplier({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const add = useMutation({ mutationFn: (b: S['SupplierInput']) => call(api.POST('/suppliers', { body: { ...b, service_code: 'catering', name: b.name! } })), onSuccess: () => { setOpen(false); onDone(); } });
  return (
    <Panel title="Новий постачальник">
      {open ? <SupplierForm onSave={(b) => add.mutate(b)} onCancel={() => setOpen(false)} busy={add.isPending} />
        : <Btn size="sm" kind="ghost" onClick={() => setOpen(true)}><Icon name="plus" size="sm" />Додати постачальника</Btn>}
      <ErrorNotice error={add.error} />
    </Panel>
  );
}
