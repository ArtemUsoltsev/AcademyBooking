/** Каталог послуг у налаштуваннях: канцтовари, кейтеринг тощо. Замовник обирає лише з цього переліку. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, call, type S } from '../api/client';
import { useReference } from '../api/queries';
import { Badge, Btn, ErrorNotice, Field, Icon, Panel, Skeleton } from '../ui/ui';

const UNIT: Record<string, string> = { per_person: 'на учасника', per_item: 'штук / упаковок', per_hour: 'за годину', fixed: 'разово' };
const EDITABLE = ['stationery', 'catering', 'tech'];

export function Catalog() {
  const ref = useReference();
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['reference'] });
  const upd = useMutation({ mutationFn: ({ id, body }: { id: string; body: S['ServiceItemInput'] }) => call(api.PATCH('/service-items/{item_id}', { params: { path: { item_id: id } }, body })), onSuccess: done });
  if (!ref.data) return <Skeleton rows={6} />;
  const types = ref.data.service_types.filter((t) => EDITABLE.includes(t.code!));
  const flip = ref.data.equipment_types.find((e) => e.id === 'eq-flipchart');
  return (
    <div className="stack">
      <p className="muted">Замовник обирає послуги лише з цього переліку. Вимкнена позиція зникає з форми заявки; заявки, де її вже замовили, не змінюються.</p>
      {upd.error && <ErrorNotice error={upd.error} />}
      {types.map((t) => (
        <Panel key={t.code} title={t.name} flush>
          <table className="ab-table">
            <thead><tr><th>Позиція</th><th>Як рахується</th><th>Разом з обладнанням</th><th>У формі</th></tr></thead>
            <tbody>
              {ref.data!.service_items.filter((i) => i.service_code === t.code).map((i) => (
                <Row key={i.id} i={i} flipName={flip?.name} busy={upd.isPending} onSave={(body) => upd.mutate({ id: i.id!, body })} />
              ))}
            </tbody>
          </table>
          <AddItem code={t.code!} onDone={done} />
        </Panel>
      ))}
    </div>
  );
}

function Row({ i, flipName, busy, onSave }: { i: S['ServiceItem']; flipName?: string; busy: boolean; onSave: (b: S['ServiceItemInput']) => void }) {
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(i.name ?? '');
  const [pack, setPack] = useState(i.pack_label ?? '');
  const withFlip = i.suggest_with?.includes('eq-flipchart') ?? false;
  return (
    <tr className={i.is_active === false ? 'muted' : undefined}>
      <td>
        {edit ? (
          <div className="row gap-2 wrap">
            <span className="ab-input"><input aria-label="Назва" value={name} onChange={(e) => setName(e.target.value)} /></span>
            <span className="ab-input"><input aria-label="Упаковка" placeholder="пачка 20 арк." value={pack} onChange={(e) => setPack(e.target.value)} /></span>
            <Btn size="sm" busy={busy} disabled={name.trim().length < 2} onClick={() => { onSave({ name: name.trim(), pack_label: pack.trim() || null }); setEdit(false); }}>Зберегти</Btn>
            <Btn size="sm" kind="ghost" onClick={() => setEdit(false)}>Скасувати</Btn>
          </div>
        ) : (
          <button type="button" className="linklike" onClick={() => setEdit(true)}>
            {i.name}{i.meal_kind && <span className="sub">{i.meal_kind === 'lunch' ? 'обід' : 'кава-пауза'}, {i.duration_min} хв у зоні харчування</span>}
          </button>
        )}
      </td>
      <td>{UNIT[i.unit!]}{i.pack_label && <span className="sub">{i.pack_label}</span>}</td>
      <td>
        {i.service_code === 'stationery' && flipName ? (
          <label className="row gap-2"><input type="checkbox" checked={withFlip} disabled={busy}
            onChange={(e) => onSave({ suggest_with: e.target.checked ? [...(i.suggest_with ?? []), 'eq-flipchart'] : (i.suggest_with ?? []).filter((x) => x !== 'eq-flipchart') })} />
            <span className="small">{flipName}</span></label>
        ) : <span className="muted">—</span>}
      </td>
      <td>
        <label className="row gap-2"><input type="checkbox" checked={i.is_active !== false} disabled={busy} onChange={(e) => onSave({ is_active: e.target.checked })} />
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
    onSuccess: () => { setName(''); setPack(''); setOpen(false); onDone(); },
  });
  if (!open) return <div className="pad"><Btn size="sm" kind="ghost" onClick={() => setOpen(true)}><Icon name="plus" size="sm" />Додати позицію</Btn></div>;
  return (
    <div className="pad stack">
      <div className="row gap-3 wrap">
        <Field label="Назва">{(id) => <div className="ab-input"><input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="Наприклад: Скотч малярний" /></div>}</Field>
        <Field label="Як рахується">{(id) => (
          <div className="ab-input"><select id={id} value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)}>
            <option value="per_item">штук / упаковок</option><option value="per_person">на учасника</option>
          </select><Icon name="chevron-down" size="sm" /></div>
        )}</Field>
        <Field label="Упаковка" opt>{(id) => <div className="ab-input"><input id={id} value={pack} onChange={(e) => setPack(e.target.value)} placeholder="рулон, пачка 20 арк." /></div>}</Field>
      </div>
      {add.error && <ErrorNotice error={add.error} />}
      <div className="row gap-2"><Btn size="sm" busy={add.isPending} disabled={name.trim().length < 2} onClick={() => add.mutate()}>Додати</Btn><Btn size="sm" kind="ghost" onClick={() => setOpen(false)}>Скасувати</Btn></div>
    </div>
  );
}
