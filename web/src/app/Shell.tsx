/** Оболонка: біла шапка з жовтою смугою, меню за роллю, сповіщення, перемикач ролі для демо. */
import { LogoMark } from '../ui/Logo';
import { Suspense, useEffect, useRef, useState, type Ref } from 'react';
import { Link, NavLink, Navigate, Outlet, ScrollRestoration, useLocation, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, call, SESSION_EXPIRED, type Role, type S } from '../api/client';
import { can, homeOf, useMe } from '../api/queries';
import { ROLE } from '../lib/labels';
import { dm, relative } from '../lib/format';
import { clearUnsavedBookings, hasUnsavedBooking } from '../lib/wizardStore';
import { announce, confirmAction } from '../ui/feedback';
import { Icon, Skeleton, cx } from '../ui/ui';

type Item = { to: string; label: string; icon: string; count?: number; show: boolean };

export function Shell() {
  const me = useMe();
  const loc = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const burger = useRef<HTMLButtonElement>(null);
  const side = useRef<HTMLElement>(null);
  useEffect(() => setMenuOpen(false), [loc.pathname]);
  // Сеанс закінчився посеред роботи: питаємо один раз, введене в заявці лишається в браузері й відновиться після входу.
  const nav = useNavigate();
  const here = useRef('');
  here.current = loc.pathname + loc.search;
  const asking = useRef(false);
  const signedIn = useRef(false);
  signedIn.current = !!me.data;
  // «Лишитися тут» діє до наступного успішного входу: фонові перевірки щохвилини не питають знову
  const declined = useRef(false);
  useEffect(() => { declined.current = false; }, [me.dataUpdatedAt]);
  useEffect(() => {
    const onExpired = async () => {
      if (asking.current || declined.current || !signedIn.current) return;
      asking.current = true;
      const from = here.current;
      const ok = await confirmAction({ title: 'Сеанс закінчився', body: <p>Увійдіть ще раз, і ми повернемо вас на цю сторінку. Заявку, яку ви заповнювали, збережено в цьому браузері.</p>, confirm: 'Увійти', cancel: 'Лишитися тут' });
      asking.current = false;
      declined.current = !ok;
      if (ok) nav('/vhid', { state: { from } });
    };
    window.addEventListener(SESSION_EXPIRED, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED, onExpired);
  }, [nav]);
  useEffect(() => {
    if (!menuOpen) return;
    // висувне меню: фокус на перший пункт, Esc закриває й повертає фокус на кнопку «Меню»
    side.current?.querySelector<HTMLElement>('a')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuOpen(false); burger.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  if (me.isPending) return <div className="boot"><Skeleton rows={3} /></div>;
  if (!me.data) { // тимчасовий збій фонової перевірки не прибирає екран, з яким людина працює
    if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to="/vhid" replace state={{ from: loc.pathname + loc.search }} />;
    return <div className="boot"><p>Сервер зараз не відповідає.</p><button className="ab-btn" onClick={() => { void me.refetch(); }}>Спробувати ще раз</button></div>;
  }
  const m = me.data;
  if (loc.pathname === '/') return <Navigate to={homeOf(m)} replace />;

  return (
    <div className="app" data-menu={menuOpen ? 'open' : undefined}>
      <ScrollRestoration getKey={(l) => l.pathname} />
      <a className="skip-link" href="#main">Перейти до вмісту</a>
      <Header me={m} onMenu={() => setMenuOpen((v) => !v)} menuOpen={menuOpen} burgerRef={burger} />
      <aside className="app__side" id="app-menu" aria-label="Розділи" ref={side}>
        <Nav me={m} />
      </aside>
      {menuOpen && <div className="app__scrim" aria-hidden="true" onClick={() => setMenuOpen(false)} />}
      <main className="app__main" id="main" tabIndex={-1} inert={menuOpen || undefined}>
        {m.on_behalf_of && (
          <div className="deputy-bar">
            <Icon name="delegate" />
            Ви заміщуєте <b>{m.on_behalf_of.name}</b>{m.on_behalf_of.until && <> до {dm(m.on_behalf_of.until)}</>}. Дії записуються «за дорученням».
          </div>
        )}
        <Suspense fallback={<div className="page"><Skeleton rows={8} /></div>}><Outlet /></Suspense>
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
        out.tasks = (await call(api.GET('/tasks', { params: { query: { status: 'sent', limit: 0 } } }))).total;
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
    { to: '/rooms', label: 'Зали', icon: 'room', show: role !== 'provider' },
    { to: '/tasks', label: can(me, 'service.manage') ? 'Запити службам' : 'Мої завдання', icon: 'tasks', count: counts.data?.tasks, show: can(me, 'service.update.own_type') || can(me, 'service.manage') },
    { to: '/reports', label: 'Показники і звіти', icon: 'chart', show: can(me, 'reports.view') },
    { to: '/settings', label: 'Налаштування', icon: 'settings', show: can(me, 'settings.manage') || can(me, 'audit.view') },
  ];
  return (
    <nav className="ab-nav">
      {items.filter((i) => i.show).map((i) => (
        <NavLink key={i.to} to={i.to} className="ab-nav__item">
          <Icon name={i.icon} />
          {i.label}
          {!!i.count && <span className="ab-nav__count">{i.count}<span className="sr-only"> чекають</span></span>}
        </NavLink>
      ))}
      {/* на телефоні імені й ролі в шапці немає: перемикач ролі тут */}
      <div className="nav-role">
        <span className="muted small">{me.user.full_name}</span>
        <RolePick me={me} />
      </div>
      <div className="ab-nav__group">Демо-стенд</div>
      <NavLink to="/mailbox" className="ab-nav__item"><Icon name="mail" />Скринька демо</NavLink>
      {me.stand_admin && <NavLink to="/stand" className="ab-nav__item"><Icon name="users" />Учасники й дані</NavLink>}
    </nav>
  );
}

/** Роль: перемикач, якщо їх кілька, інакше просто назва. */
function RolePick({ me }: { me: S['Me'] }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const switchRole = useMutation({
    mutationFn: (role: Role) => call(api.POST('/auth/role', { body: { role } })),
    onSuccess: (m) => {
      qc.clear();
      qc.setQueryData(['me'], m);
      nav(homeOf(m));
    },
    onError: (e) => announce(`Роль не змінено. ${e instanceof ApiError ? e.message : ''}`, 'danger'),
  });
  if (me.roles.length < 2) return <span>{ROLE[me.active_role]}</span>;
  return (
    <label className="role-pick">
      <span className="sr-only">Роль</span>
      <select value={me.active_role} onChange={(e) => switchRole.mutate(e.target.value as Role)} disabled={switchRole.isPending}>
        {me.roles.map((r) => <option key={r.role} value={r.role}>{ROLE[r.role]}</option>)}
      </select>
      <Icon name="chevron-down" size="sm" />
    </label>
  );
}

function Header({ me, onMenu, menuOpen, burgerRef }: { me: S['Me']; onMenu: () => void; menuOpen: boolean; burgerRef: Ref<HTMLButtonElement> }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const logout = useMutation({
    mutationFn: () => call(api.POST('/auth/logout')),
    onSuccess: () => { clearUnsavedBookings(); qc.clear(); nav('/vhid'); },
    onError: (e) => announce(`Вийти не вдалося. ${e instanceof ApiError ? e.message : ''}`, 'danger'),
  });
  const askLogout = async () => {
    if (!hasUnsavedBooking() || await confirmAction({
      title: 'Вийти?', danger: true, confirm: 'Вийти і стерти',
      body: <p>Є заявка, яку ви почали й не зберегли. Після виходу введене зітреться. Щоб лишити його, поверніться і збережіть чернетку.</p>,
    })) logout.mutate();
  };
  return (
    <header className="ab-header app__head">
      <button ref={burgerRef} className="ab-iconbtn app__burger" aria-label="Меню" aria-expanded={menuOpen} aria-controls="app-menu" onClick={onMenu}><Icon name="list" /></button>
      <Link to="/" className="ab-logo">
        <LogoMark />
      </Link>
      <span className="ab-badge ab-badge--plain demo-mark">Демо</span>
      <div className="ab-header__spacer" />
      <Bell />
      <div className="ab-header__user">
        <span className="who">
          <b>{me.user.full_name}</b>
          <RolePick me={me} />
        </span>
        <button className="ab-iconbtn" aria-label="Вийти" title="Вийти" onClick={() => { void askLogout(); }}><Icon name="logout" /></button>
      </div>
    </header>
  );
}

function Bell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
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
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const unread = q.data?.unread ?? 0;
  const btn = useRef<HTMLButtonElement>(null);
  const pick = (n: S['Notification']) => {
    if (!n.read) read.mutate({ ids: [n.id] });
    setOpen(false);
  };
  return (
    <div className="bell" ref={ref}>
      <button ref={btn} className="ab-iconbtn" aria-label={`Сповіщення${unread ? `, нових ${unread}` : ''}`} aria-expanded={open} aria-controls="bell-pop" onClick={() => setOpen((v) => !v)}>
        <Icon name="bell" />
        {unread > 0 && <span className="bell__dot ab-num">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="ab-menu bell__pop" id="bell-pop">
          <div className="bell__head">
            <b>Сповіщення</b>
            {unread > 0 && <button className="ab-btn ab-btn--ghost ab-btn--sm" onClick={() => read.mutate({ all: true })}>Позначити всі прочитаними</button>}
          </div>
          {q.error && !q.data ? <p className="danger-text pad">Сповіщення не завантажились. Спробуйте за хвилину.</p> : !q.data?.items.length && <p className="muted pad">{q.isPending ? 'Завантаження…' : 'Сповіщень поки немає.'}</p>}
          <ul className="bell__list" aria-label="Сповіщення">
            {q.data?.items.map((n) => {
              const body = (
                <>
                  <span className="bell__subj">{n.subject}{!n.read && <span className="sr-only"> (нове)</span>}</span>
                  <span className="bell__time">{relative(n.created_at)}</span>
                </>
              );
              return (
                <li key={n.id}>
                  {n.link_path
                    ? <Link to={n.link_path} className={cx('bell__item', !n.read && 'is-unread')} onClick={() => pick(n)}>{body}</Link>
                    : <button type="button" className={cx('bell__item', !n.read && 'is-unread')} onClick={() => pick(n)}>{body}</button>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
