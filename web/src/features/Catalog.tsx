/** Каталог послуг у налаштуваннях: канцтовари, кейтеринг тощо. Замовник обирає лише з цього переліку. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, call, type S } from '../api/client';
import { useReference } from '../api/queries';
import { announce } from '../ui/feedback';
import { Badge, Btn, ErrorNotice, Field, Icon, LoadError, Panel, Skeleton, Table } from '../ui/ui';

const UNIT: Record<string, string> = { per_person: 'на учасника', per_item: 'штук / упаковок', per_hour: 'за годину', fixed: 'разово' };
const EDITABLE = ['stationery', 'catering', 'tech'];

export function Catalog() {
  const ref = useReference();
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['reference'] });
  const upd = useMutation({
    mutationFn: ({ id, body }: { id: string; body: S['ServiceItemInput']; done: string }) => call(api.PATCH('/service-items/{item_id}', { params: { path: { item_id: id } }, body })),
    onSuccess: (_r, v) => { announce(v.done); done(); },
  });
  if (!ref.data) return ref.error ? <LoadError error={ref.error} title="Каталог не завантажився" busy={ref.isFetching} onRetry={() => { void ref.refetch(); }} /> : <Skeleton rows={6} />;
  const types = ref.data.service_types.filter((t) => EDITABLE.includes(t.code!));
  const flip = ref.data.equipment_types.find((e) => e.id === 'eq-flipchart');
  return (
    <div className="stack">
      <p className="muted">Замовник обирає послуги лише з цього переліку. Вимкнена позиція зникає з форми заявки; заявки, де її вже замовили, не змінюються.</p>
      {upd.error && <ErrorNotice error={upd.error} title="Зміну не збережено" />}
      {types.map((t) => (
        <Panel key={t.code} title={t.name} flush>
          <Table>
            <thead><tr><th>Позиція</th><th>Як рахується</th><th>Разом з обладнанням</th><th>У формі</th></tr></thead>
            <tbody>
              {ref.data!.service_items.filter((i) => i.service_code === t.code).map((i) => (
                <Row key={i.id} i={i} flipName={flip?.name} busy={upd.isPending} onSave={(body, msg) => upd.mutate({ id: i.id!, body, done: msg })} />
              ))}
            </tbody>
          </Table>
          <AddItem code={t.code!} onDone={done} />
        </Panel>
      ))}
    </div>
  );
}

function Row({ i, flipName, busy, onSave }: { i: S['ServiceItem']; flipName?: string; busy: boolean; onSave: (b: S['ServiceItemInput'], msg: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(i.name ?? '');
  const [pack, setPack] = useState(i.pack_label ?? '');
  const withFlip = i.suggest_with?.includes('eq-flipchart') ?? false;
  return (
    <tr className={i.is_active === false ? 'muted' : undefined}>
      <td>
        {edit ? (
          <div className="set-edit">
            <span className="ab-input"><input aria-label="Назва" maxLength={160} value={name} onChange={(e) => setName(e.target.value)} /></span>
            <span className="ab-input"><input aria-label="Упаковка" maxLength={60} placeholder="пачка 20 арк." value={pack} onChange={(e) => setPack(e.target.value)} /></span>
            <Btn size="sm" busy={busy} disabled={name.trim().length < 2} onClick={() => { onSave({ name: name.trim(), pack_label: pack.trim() || null }, `Збережено: ${name.trim()}`); setEdit(false); }}>Зберегти</Btn>
            <Btn size="sm" kind="ghost" onClick={() => { setName(i.name ?? ''); setPack(i.pack_label ?? ''); setEdit(false); }}>Не зберігати</Btn>
          </div>
        ) : (
          <button type="button" className="linklike" aria-label={`Змінити: ${i.name}`} onClick={() => setEdit(true)}>
            {i.name}{i.meal_kind && <span className="sub">{i.meal_kind === 'lunch' ? 'обід' : 'кава-пауза'}, {i.duration_min} хв у зоні харчування</span>}
          </button>
        )}
      </td>
      <td>{UNIT[i.unit!]}{i.pack_label && <span className="sub">{i.pack_label}</span>}</td>
      <td>
        {i.service_code === 'stationery' && flipName ? (
          <label className="row gap-2"><input type="checkbox" checked={withFlip} disabled={busy}
            onChange={(e) => onSave({ suggest_with: e.target.checked ? [...(i.suggest_with ?? []), 'eq-flipchart'] : (i.suggest_with ?? []).filter((x) => x !== 'eq-flipchart') },
              e.target.checked ? `${i.name}: пропонуватимемо разом з обладнанням «${flipName}»` : `${i.name}: більше не пропонуємо з «${flipName}»`)} />
            <span className="small">{flipName}</span></label>
        ) : <span className="muted" aria-label="не застосовується">—</span>}
      </td>
      <td>
        <label className="row gap-2"><input type="checkbox" checked={i.is_active !== false} disabled={busy} onChange={(e) => onSave({ is_active: e.target.checked }, e.target.checked ? `${i.name}: знову у формі заявки` : `${i.name}: прибрано з форми заявки`)} />
          {i.is_active === false ? <Badge>вимкнено</Badge> : <span className="small">так</span>}</label>
      </td>
    </tr>
  );
}

function AddItem({ code, onDone }: { code: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState<'per_item' | 'per_person'>('per_item');
  const [pack, setPack] = useState('');
  const add = useMutation({
    mutationFn: () => call(api.POST('/service-items', { body: { service_code: code, name: name.trim(), unit, pack_label: pack.trim() || null } })),
    onSuccess: () => { announce(`Позицію додано: ${name.trim()}`); setName(''); setPack(''); setOpen(false); onDone(); },
  });
  if (!open) return <div className="pad"><Btn size="sm" kind="ghost" onClick={() => setOpen(true)}><Icon name="plus" size="sm" />Додати позицію</Btn></div>;
  return (
    <form className="pad stack" onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2) add.mutate(); }}>
      <div className="set-form">
        <Field label="Назва" req>{(id) => <div className="ab-input"><input id={id} maxLength={160} value={name} onChange={(e) => setName(e.target.value)} placeholder="Наприклад: Скотч малярний" /></div>}</Field>
        <Field label="Як рахується">{(id) => (
          <div className="ab-input"><select id={id} value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)}>
            <option value="per_item">штук / упаковок</option><option value="per_person">на учасника</option>
          </select><Icon name="chevron-down" size="sm" /></div>
        )}</Field>
        <Field label="Упаковка" opt>{(id) => <div className="ab-input"><input id={id} maxLength={60} value={pack} onChange={(e) => setPack(e.target.value)} placeholder="рулон, пачка 20 арк." /></div>}</Field>
      </div>
      {add.error && <ErrorNotice error={add.error} title="Позицію не додано" />}
      <div className="row gap-2"><Btn type="submit" busy={add.isPending} disabled={name.trim().length < 2}>Додати позицію</Btn><Btn kind="ghost" onClick={() => setOpen(false)}>Закрити</Btn></div>
    </form>
  );
}
