/** Заявки: вкладки за станом, фільтри для адміністратора (docs/20-screens.md, 4.4). */
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, call } from '../api/client';
import { can, isAdminLike, useMe, useReference, useRooms } from '../api/queries';
import { BookingLine } from '../features/BookingLine';
import { nowKyiv } from '../lib/format';
import { Btn, Empty, Icon, LoadError, PageHead, Skeleton, TabPanel, Tabs } from '../ui/ui';
import { MAX } from '../lib/limits';

type Tab = 'action' | 'upcoming' | 'past' | 'cancelled' | 'drafts';
const PAGE = 40, MAX_LIMIT = 500;

export function Bookings() {
  const me = useMe();
  const ref = useReference();
  const rooms = useRooms();
  const [sp, setSp] = useSearchParams();
  const admin = isAdminLike(me.data);
  const known: Tab[] = ['action', 'upcoming', 'past', 'cancelled', 'drafts'];
  const tab = known.find((t) => t === sp.get('tab')) ?? (can(me.data, 'booking.approve') ? 'action' : 'upcoming');
  // «Показати ще» живе в адресі: повернення з картки не скидає список до перших 40.
  const limit = Math.min(MAX_LIMIT, Math.max(PAGE, Math.floor(Number(sp.get('limit'))) || PAGE));
  const [q, setQ] = useState(sp.get('q') ?? '');
  useEffect(() => { setQ(sp.get('q') ?? ''); }, [sp.get('q')]); // «Назад» повертає й текст пошуку
  const company = sp.get('company') ?? '';
  const room = sp.get('room') ?? '';
  const today = nowKyiv().toISODate()!;
  const query = {
    action: { needs_action: true },
    upcoming: { status: 'pending,tentative,confirmed', from: today },
    past: { status: 'completed,confirmed', to: nowKyiv().minus({ days: 1 }).toISODate()! },
    cancelled: { status: 'cancelled,rejected' },
    drafts: { status: 'draft' },
  }[tab];
  const list = useQuery({
    queryKey: ['bookings', tab, company, room, sp.get('q'), limit],
    queryFn: () => call(api.GET('/bookings', { params: { query: { ...query, company_id: company || undefined, room_id: room || undefined, q: sp.get('q') || undefined, limit } } })),
    placeholderData: keepPreviousData,
  });
  // Вкладка — окремий крок історії («Назад» повертає попередню вкладку), фільтри й пошук замінюють поточний.
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); n.delete('limit'); setSp(n, { replace: k !== 'tab' }); };
  const more = () => { const n = new URLSearchParams(sp); n.set('limit', String(limit + PAGE)); setSp(n, { replace: true, preventScrollReset: true }); };
  const filtered = !!(sp.get('q') || company || room);
  const reset = () => { setQ(''); setSp(new URLSearchParams(sp.get('tab') ? { tab: sp.get('tab')! } : {}), { replace: true }); };
  const canCreate = can(me.data, 'booking.create.any') || can(me.data, 'booking.create.own_company');
  const tabs: { value: Tab; label: string }[] = [
    ...(can(me.data, 'booking.approve') ? [{ value: 'action' as Tab, label: 'Чекають дії' }] : [{ value: 'action' as Tab, label: 'Потребують уваги' }]),
    { value: 'upcoming', label: 'Майбутні' },
    { value: 'past', label: 'Минулі' },
    { value: 'cancelled', label: 'Скасовані й відхилені' },
    ...(canCreate ? [{ value: 'drafts' as Tab, label: 'Чернетки' }] : []),
  ];
  const scope = admin || me.data?.active_role === 'viewer' || me.data?.active_role === 'academy_staff' ? 'усі заявки' : `заявки ${me.data?.user.company?.short_name ?? 'вашого бізнесу'}`;

  return (
    <div className="page">
      <PageHead title="Заявки" sub={`Тут ${scope}.`} actions={canCreate && <Link className="ab-btn ab-btn--primary" to="/new"><Icon name="plus" size="sm" />Нова заявка</Link>} />
      <Tabs id="bookings-tabs" label="Заявки за станом" value={tab} tabs={tabs} onChange={(v) => set('tab', v)} />
      <TabPanel tabsId="bookings-tabs" value={tab} className="stack">
      <form className="filters" role="search" onSubmit={(e) => { e.preventDefault(); set('q', q.trim()); }}>
        <label className="ab-input filters__q">
          <Icon name="search" size="sm" />
          <span className="sr-only">Пошук</span>
          <input type="search" name="q" maxLength={MAX.search} enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Назва, номер або відповідальна особа" />
        </label>
        {(admin || me.data?.active_role === 'viewer' || me.data?.active_role === 'academy_staff') && (
          <label className="ab-input">
            <span className="sr-only">Компанія</span>
            <select value={company} onChange={(e) => set('company', e.target.value)}>
              <option value="">Усі компанії</option>
              {ref.data?.companies.map((c) => <option key={c.id} value={c.id}>{c.kind === 'external' ? c.name : c.short_name ?? c.name}</option>)}
            </select>
            <Icon name="chevron-down" size="sm" />
          </label>
        )}
        <label className="ab-input">
          <span className="sr-only">Зал</span>
          <select value={room} onChange={(e) => set('room', e.target.value)}>
            <option value="">Усі зали</option>
            {rooms.data?.filter((r) => r.kind === 'bookable').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <Icon name="chevron-down" size="sm" />
        </label>
        <Btn type="submit" size="sm">Знайти</Btn>
        {filtered && <Btn size="sm" kind="ghost" onClick={reset}>Скинути фільтри</Btn>}
      </form>
      <LoadError error={list.error} title={list.data ? 'Перелік не оновився' : 'Заявки не завантажились'} busy={list.isFetching} onRetry={() => { void list.refetch(); }} />
      {list.isPending ? <Skeleton rows={8} /> : !list.data ? null : list.data.items.length === 0 ? (
        filtered ? (
          <Empty title="За запитом нічого не знайдено" action={<Btn onClick={reset}>Скинути фільтри</Btn>}>
            Перевірте назву чи номер заявки або пошукайте в іншій вкладці.
          </Empty>
        ) : (
          <Empty title={tab === 'action' ? 'Нічого не чекає дії' : 'Заявок тут немає'}
            action={canCreate && tab !== 'action' ? <Link className="ab-btn" to="/new">Створити заявку</Link> : undefined}>
            {tab === 'action' ? 'Тут з\'являться нові заявки, резерви, що спливли, і запити на зміну.' : 'Інші заявки — у сусідніх вкладках.'}
          </Empty>
        )
      ) : (
        <>
          <p className="muted small" aria-live="polite">Знайдено: {list.data.total}{list.data.items.length < list.data.total && `, показано ${list.data.items.length}`}</p>
          <div className="lines lines--boxed">{list.data.items.map((b) => <BookingLine key={b.id} b={b} />)}</div>
          {list.data.items.length < list.data.total && (
            <div className="center mt-3">{limit < MAX_LIMIT ? <Btn busy={list.isFetching} onClick={more}>Показати ще</Btn> : <p className="muted small">Щоб побачити решту, уточніть пошук або відбір.</p>}</div>
          )}
        </>
      )}
      </TabPanel>
    </div>
  );
}
