/** Клієнти: 10 бізнесів ДТЕК, ключові зовнішні клієнти (у звітах окремо) та інші зовнішні клієнти. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, call, type S } from '../api/client';
import { can, useMe, useReference } from '../api/queries';
import { announce } from '../ui/feedback';
import { Badge, Btn, ErrorNotice, Field, Icon, LoadError, Panel, Skeleton, Table } from '../ui/ui';

type Company = S['Reference']['companies'][number];

export function Clients() {
  const ref = useReference();
  const edit = can(useMe().data, 'settings.manage');
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['reference'] });
  const upd = useMutation({
    mutationFn: ({ id, body }: { id: string; body: S['CompanyInput']; done: string }) => call(api.PATCH('/companies/{company_id}', { params: { path: { company_id: id } }, body })),
    onSuccess: (_r, v) => { announce(v.done); done(); },
  });
  if (!ref.data) return ref.error ? <LoadError error={ref.error} title="Клієнти не завантажились" busy={ref.isFetching} onRetry={() => { void ref.refetch(); }} /> : <Skeleton rows={8} />;
  const all = ref.data.companies;
  const groups: { title: string; note: string; list: Company[] }[] = [
    { title: 'Бізнеси ДТЕК', note: 'У звітах і календарі — короткі назви.', list: all.filter((c) => c.kind !== 'external') },
    { title: 'Ключові клієнти', note: 'Часті зовнішні клієнти: у звітах кожен окремим рядком, як бізнес.', list: all.filter((c) => c.kind === 'external' && c.segment === 'key') },
    { title: 'Інші клієнти', note: 'У звітах — одним рядком «Інші зовнішні клієнти».', list: all.filter((c) => c.kind === 'external' && c.segment !== 'key') },
  ];
  return (
    <div className="stack">
      {upd.error && <ErrorNotice error={upd.error} />}
      {groups.map((g) => (
        <Panel key={g.title} title={g.title} flush>
          <p className="muted small pad clients-note">{g.note}</p>
          {g.list.length === 0 ? <p className="muted pad">У цій групі ще нікого немає.</p> : (
            <Table>
              <thead><tr><th>Назва</th><th>Коротка назва</th><th>Група</th><th>У формах</th><th><span className="sr-only">Дії</span></th></tr></thead>
              <tbody>{g.list.map((c) => <Row key={c.id} c={c} may={edit} busy={upd.isPending} onSave={(body, msg) => upd.mutate({ id: c.id!, body, done: msg })} />)}</tbody>
            </Table>
          )}
        </Panel>
      ))}
      <AddClient onDone={done} />
    </div>
  );
}

const GROUP_NAME = (c: Company) => c.kind === 'academy' ? 'Академія' : c.kind !== 'external' ? 'Бізнес ДТЕК' : c.segment === 'key' ? 'Ключовий клієнт' : 'Інший клієнт';

function Row({ c, may, busy, onSave }: { c: Company; may: boolean; busy: boolean; onSave: (b: S['CompanyInput'], msg: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(c.name ?? '');
  const [short, setShort] = useState(c.short_name ?? '');
  const ext = c.kind === 'external';
  return (
    <tr className={c.is_active === false ? 'muted' : undefined}>
      <td colSpan={edit ? 2 : 1}>
        {edit ? (
          <div className="set-edit">
            <span className="ab-input"><input aria-label="Повна назва" maxLength={160} value={name} onChange={(e) => setName(e.target.value)} /></span>
            <span className="ab-input"><input aria-label="Коротка назва" maxLength={60} value={short} onChange={(e) => setShort(e.target.value)} /></span>
            <Btn size="sm" busy={busy} disabled={name.trim().length < 2 || !short.trim()} onClick={() => { onSave({ name: name.trim(), short_name: short.trim() }, `Збережено: ${name.trim()}`); setEdit(false); }}>Зберегти</Btn>
            <Btn size="sm" kind="ghost" onClick={() => { setName(c.name ?? ''); setShort(c.short_name ?? ''); setEdit(false); }}>Не зберігати</Btn>
          </div>
        ) : !may ? c.name : <button type="button" className="linklike" aria-label={`Змінити назву: ${c.name}`} onClick={() => setEdit(true)}>{c.name}</button>}
      </td>
      {!edit && <td>{c.short_name}</td>}
      <td>{GROUP_NAME(c)}</td>
      <td>
        {ext && !may ? <span className="small">{c.is_active === false ? 'ні' : 'так'}</span> : ext ? (
          <label className="row gap-2"><input type="checkbox" checked={c.is_active !== false} disabled={busy}
            onChange={(e) => onSave({ is_active: e.target.checked }, e.target.checked ? `${c.short_name || c.name}: знову у формах` : `${c.short_name || c.name}: прибрано з форм`)} />
            {c.is_active === false ? <Badge>прибрано</Badge> : <span className="small">так</span>}</label>
        ) : <span className="small">так, завжди</span>}
      </td>
      <td className="actions">
        {ext && may && (
          <Btn size="sm" kind="ghost" disabled={busy} onClick={() => onSave({ segment: c.segment === 'key' ? 'other' : 'key' }, c.segment === 'key' ? `${c.short_name || c.name}: перенесено в інші клієнти` : `${c.short_name || c.name}: тепер ключовий клієнт`)}>
            {c.segment === 'key' ? 'Перенести в інші' : 'Зробити ключовим'}
          </Btn>
        )}
      </td>
    </tr>
  );
}

function AddClient({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [short, setShort] = useState('');
  const [segment, setSegment] = useState<'key' | 'other'>('other');
  const add = useMutation({
    mutationFn: () => call(api.POST('/companies', { body: { name: name.trim(), short_name: short.trim() || name.trim().slice(0, 40), segment } })),
    onSuccess: () => { announce(`Клієнта додано: ${name.trim()}`); setName(''); setShort(''); onDone(); },
  });
  return (
    <Panel title="Новий зовнішній клієнт">
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2) add.mutate(); }}>
      <div className="set-form">
        <Field label="Назва організації" req>{(id) => <div className="ab-input"><input id={id} maxLength={160} value={name} onChange={(e) => setName(e.target.value)} placeholder="ТОВ «Назва»" /></div>}</Field>
        <Field label="Коротка назва" opt hint="Для календаря і звітів. Порожньо — візьмемо повну назву">{(id) => <div className="ab-input"><input id={id} maxLength={60} value={short} onChange={(e) => setShort(e.target.value)} /></div>}</Field>
        <Field label="Група">{(id) => (
          <div className="ab-input"><select id={id} value={segment} onChange={(e) => setSegment(e.target.value as 'key' | 'other')}>
            <option value="other">Інші клієнти</option><option value="key">Ключові клієнти</option>
          </select><Icon name="chevron-down" size="sm" /></div>
        )}</Field>
      </div>
      {add.error && <ErrorNotice error={add.error} title="Клієнта не додано" />}
      <div className="row gap-2 mt-3"><Btn type="submit" busy={add.isPending} disabled={name.trim().length < 2}><Icon name="plus" size="sm" />Додати клієнта</Btn></div>
      </form>
    </Panel>
  );
}
