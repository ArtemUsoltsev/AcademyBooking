/** Оболонка: біла шапка з жовтою смугою, меню за роллю, сповіщення, перемикач ролі для демо. */
import { LogoMark } from '../ui/Logo';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, call, type Role, type S } from '../api/client';
import { can, homeOf, useMe } from '../api/queries';
import { ROLE } from '../lib/labels';
import { dm, relative } from '../lib/format';
import { Icon, Skeleton, cx } from '../ui/ui';

type Item = { to: string; label: string; icon: string; count?: number; show: boolean };

export function Shell() {
  const me = useMe();
  const loc = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  if (me.isPending) return <div className="boot"><Skeleton rows={3} /></div>;
  if (me.error) {
    if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to="/vhid" replace state={{ from: loc.pathname + loc.search }} />;
    return <div className="boot"><p>Сервер недоступний. Оновіть сторінку за хвилину.</p></div>;
  }
  const m = me.data;
  if (loc.pathname === '/') return <Navigate to={homeOf(m)} replace />;

  return (
    <div className="app" data-menu={menuOpen ? 'open' : undefined}>
      <Header me={m} onMenu={() => setMenuOpen((v) => !v)} menuOpen={menuOpen} />
      <aside className="app__side" aria-label="Розділи">
        <Nav me={m} />
      </aside>
      {menuOpen && <div className="app__scrim" aria-hidden="true" onClick={() => setMenuOpen(false)} />}
      <main className="app__main" id="main">
        {m.on_behalf_of && (
          <div className="deputy-bar">
            <Icon name="delegate" />
            Ви заміщуєте <b>{m.on_behalf_of.name}</b>{m.on_behalf_of.until && <> до {dm(m.on_behalf_of.until)}</>}. Дії записуються «за дорученням».
          </div>
        )}
        <Outlet />
      </main>
    </div>
  );
}

function Nav({ me }: { me: S['Me'] }) {
  const counts = useQuery({
    queryKey: ['nav-counts', me.active_role],
    queryFn: async () => {
      const out: { queue?: number; tasks?: number } = {};
      if (can(me, 'booking.approve')) out.queue = (await call(api.GET('/bookings', { params: { query: { needs_action: true, limit: 1 } } }))).total;
      if (can(me, 'service.update.own_type') || can(me, 'service.manage'))
        out.tasks = (await call(api.GET('/tasks', { params: { query: { status: 'sent' } } }))).length;
      return out;
    },
    refetchInterval: 60_000,
  });
  const role = me.active_role;
  const items: Item[] = [
    { to: '/today', label: 'Сьогодні', icon: 'today', count: counts.data?.queue, show: can(me, 'booking.approve') },
    { to: '/calendar', label: 'Календар', icon: 'calendar', show: role !== 'provider' },
    { to: '/placement', label: 'Розміщення дня', icon: 'layout', show: can(me, 'booking.approve') },
    { to: '/new', label: 'Нова заявка', icon: 'plus', show: can(me, 'booking.create.any') || can(me, 'booking.create.own_company') },
    { to: '/bookings', label: 'Заявки', icon: 'list', show: role !== 'provider' },
    { to: '/rooms', label: 'Аудиторії', icon: 'room', show: role !== 'provider' },
    { to: '/tasks', label: 'Мої завдання', icon: 'tasks', count: counts.data?.tasks, show: can(me, 'service.update.own_type') || can(me, 'service.manage') },
    { to: '/reports', label: 'Дешборд і звіти', icon: 'chart', show: can(me, 'reports.view') },
    { to: '/settings', label: 'Налаштування', icon: 'settings', show: can(me, 'settings.manage') || can(me, 'delegation.manage') },
  ];
  return (
    <nav className="ab-nav">
      {items.filter((i) => i.show).map((i) => (
        <NavLink key={i.to} to={i.to} className="ab-nav__item">
          <Icon name={i.icon} />
          {i.label}
          {!!i.count && <span className="ab-nav__count" aria-label={`${i.count} чекають`}>{i.count}</span>}
        </NavLink>
      ))}
      <div className="ab-nav__group">Демо-стенд</div>
      <NavLink to="/mailbox" className="ab-nav__item"><Icon name="mail" />Скринька демо</NavLink>
      {me.stand_admin && <NavLink to="/stand" className="ab-nav__item"><Icon name="users" />Учасники й дані</NavLink>}
    </nav>
  );
}

function Header({ me, onMenu, menuOpen }: { me: S['Me']; onMenu: () => void; menuOpen: boolean }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const switchRole = useMutation({
    mutationFn: (role: Role) => call(api.POST('/auth/role', { body: { role } })),
    onSuccess: (m) => {
      qc.clear();
      qc.setQueryData(['me'], m);
      nav(homeOf(m));
    },
  });
  const logout = useMutation({
    mutationFn: () => call(api.POST('/auth/logout')),
    onSuccess: () => { qc.clear(); nav('/vhid'); },
  });
  return (
    <header className="ab-header app__head">
      <button className="ab-iconbtn app__burger" aria-label="Меню" aria-expanded={menuOpen} onClick={onMenu}><Icon name="list" /></button>
      <Link to="/" className="ab-logo">
        <LogoMark />
      </Link>
      <span className="ab-badge ab-badge--plain demo-mark">Демо</span>
      <div className="ab-header__spacer" />
      <Bell />
      <div className="ab-header__user">
        <span className="who">
          <b>{me.user.full_name}</b>
          {me.roles.length > 1 ? (
            <label className="role-pick">
              <span className="sr-only">Роль</span>
              <select value={me.active_role} onChange={(e) => switchRole.mutate(e.target.value as Role)} disabled={switchRole.isPending}>
                {me.roles.map((r) => <option key={r.role} value={r.role}>{ROLE[r.role]}</option>)}
              </select>
              <Icon name="chevron-down" size="sm" />
            </label>
          ) : (
            <span>{ROLE[me.active_role]}</span>
          )}
        </span>
        <button className="ab-iconbtn" aria-label="Вийти" title="Вийти" onClick={() => logout.mutate()}><Icon name="logout" /></button>
      </div>
    </header>
  );
}

function Bell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: () => call(api.GET('/notifications', { params: { query: { limit: 30 } } })),
    refetchInterval: 60_000,
  });
  const read = useMutation({
    mutationFn: (body: { ids?: string[]; all?: boolean }) => call(api.POST('/notifications/read', { body })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const unread = q.data?.unread ?? 0;
  const go = (n: S['Notification']) => {
    if (!n.read) read.mutate({ ids: [n.id] });
    setOpen(false);
    if (n.link_path) nav(n.link_path);
  };
  return (
    <div className="bell" ref={ref}>
      <button className="ab-iconbtn" aria-label={`Сповіщення${unread ? `, нових ${unread}` : ''}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Icon name="bell" />
        {unread > 0 && <span className="bell__dot ab-num">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="ab-menu bell__pop" role="dialog" aria-label="Сповіщення">
          <div className="bell__head">
            <b>Сповіщення</b>
            {unread > 0 && <button className="ab-btn ab-btn--ghost ab-btn--sm" onClick={() => read.mutate({ all: true })}>Позначити всі прочитаними</button>}
          </div>
          {!q.data?.items.length && <p className="muted pad">Нових подій немає.</p>}
          <ul className="bell__list">
            {q.data?.items.map((n) => (
              <li key={n.id}>
                <button className={cx('bell__item', !n.read && 'is-unread')} onClick={() => go(n)}>
                  <span className="bell__subj">{n.subject}</span>
                  <span className="bell__time">{relative(n.created_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
