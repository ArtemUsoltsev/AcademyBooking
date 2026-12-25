/**
 * Як замовити послугу [П-44]: через Д.Сервіс (запит службі в системі, вона виконує) або листом напряму постачальнику
 * з довідника. Спершу показуємо лист, потім надсилаємо. Перелік постачальників веде адміністратор у налаштуваннях.
 */
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, call, type S } from '../api/client';
import { can, useMe } from '../api/queries';
import { at, quote } from '../lib/format';
import { Btn, ErrorNotice, Field, Icon, LoadError, Seg } from '../ui/ui';
import { announce } from '../ui/feedback';
import { MAX } from '../lib/limits';

type Req = S['ServiceRequest'];

/**
 * Рядок «як замовлено» під запитом. Адміністратор позначає відповідь постачальника на картці заявки;
 * виконавець служби («Мої завдання», `executor`) замовляє сам і лише контролює подачу.
 */
export function OrderedVia({ r, executor = false }: { r: Req; executor?: boolean }) {
  const me = useMe();
  const admin = !executor && can(me.data, 'booking.approve');
  if (r.channel === 'supplier' && r.supplier) return (
    <div className="small">
      <Icon name="mail" size="sm" /> Замовлено листом у {quote(r.supplier.name)}{r.ordered_at ? `, ${at(r.ordered_at)}` : ''}.{' '}
      {admin ? 'Коли постачальник відповість, натисніть «Позначити: постачальник підтвердив».' : 'Ви лише контролюєте подачу на місці.'}
    </div>
  );
  if (r.channel === 'service') return <div className="small muted">Виконує Д.Сервіс</div>;
  return null;
}

export function OrderSupplier({ r, onDone, onClose }: { r: Req; onDone: () => void; onClose: () => void }) {
  const [channel, setChannel] = useState<'service' | 'supplier'>(r.channel === 'service' ? 'service' : 'supplier');
  const [supplier, setSupplier] = useState(r.supplier?.id ?? '');
  const [note, setNote] = useState('');
  const sups = useQuery({ queryKey: ['suppliers', r.service_code], queryFn: () => call(api.GET('/suppliers', { params: { query: { service_code: r.service_code } } })) });
  const body = () => ({ channel, supplier_id: channel === 'supplier' ? supplier || null : null, note: note.trim() || null });
  const preview = useMutation({ mutationFn: () => call(api.POST('/service-requests/{id}/order', { params: { path: { id: r.id } }, body: { ...body(), preview: true } })) });
  const send = useMutation({
    mutationFn: () => call(api.POST('/service-requests/{id}/order', { params: { path: { id: r.id } }, body: body() })),
    onSuccess: () => { announce(channel === 'service' ? 'Доручено Д.Сервісу' : `Замовлення надіслано: ${chosen?.name ?? 'постачальнику'}`); onDone(); onClose(); },
  });
  const list = sups.data ?? [];
  const chosen = list.find((s) => s.id === supplier);
  const letter = preview.data?.preview;
  return (
    <div className="order">
      <Seg label="Як замовити" value={channel} onChange={(v) => { setChannel(v); preview.reset(); }}
        options={[{ value: 'supplier', label: 'Листом постачальнику' }, { value: 'service', label: 'Через Д.Сервіс' }]} />
      {channel === 'service' ? (
        <p className="small muted">Запит отримає служба в сервісі{r.status === 'planned' ? ' одразу' : ''} і виконає замовлення сама.</p>
      ) : (
        <div className="stack">
          <div className="row gap-3 wrap">
            <Field label="Постачальник">{(id) => (
              <div className="ab-input"><select id={id} value={supplier} onChange={(e) => { setSupplier(e.target.value); preview.reset(); }}>
                <option value="">{sups.isPending ? 'Завантаження…' : 'Оберіть зі списку'}</option>
                {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select><Icon name="chevron-down" size="sm" /></div>
            )}</Field>
            {chosen && <div className="small order__sup">{chosen.email ?? 'пошту не вказано'}{chosen.phone ? ` · ${chosen.phone}` : ''}{chosen.note && <span className="muted"> · {chosen.note}</span>}</div>}
          </div>
          <Field label="Додати в лист" opt hint="Наприклад, де накрити або побажання щодо меню">{(id) => (
            <div className="ab-input ab-input--area"><textarea id={id} maxLength={MAX.orderNote} value={note} onChange={(e) => { setNote(e.target.value); preview.reset(); }} /></div>
          )}</Field>
          {letter && (
            <div className="order__letter" aria-label="Лист постачальнику">
              <div className="small muted">Кому: {letter.to_name} &lt;{letter.to}&gt;</div>
              <div className="small"><b>{letter.subject}</b></div>
              <pre>{letter.text}</pre>
            </div>
          )}
        </div>
      )}
      <ErrorNotice error={preview.error ?? send.error} />
      {channel === 'supplier' && <LoadError error={sups.error} title="Постачальників не завантажено" onRetry={() => { void sups.refetch(); }} />}
      {channel === 'supplier' && sups.data?.length === 0 && <p className="small muted">У переліку ще немає постачальників цієї послуги. Їх додає адміністратор у налаштуваннях.</p>}
      {channel === 'supplier' && !letter && !supplier && <p className="small muted order__why">Щоб переглянути лист, спершу оберіть постачальника.</p>}
      <div className="row gap-2 wrap order__actions">
        {channel === 'supplier' && !letter && <Btn size="sm" disabled={!supplier} busy={preview.isPending} onClick={() => preview.mutate()}>Переглянути лист</Btn>}
        {(channel === 'service' || letter) && <Btn size="sm" busy={send.isPending} onClick={() => send.mutate()}>{channel === 'service' ? 'Доручити Д.Сервісу' : 'Надіслати замовлення'}</Btn>}
        <Btn size="sm" kind="ghost" onClick={onClose}>Закрити</Btn>
      </div>
    </div>
  );
}
