import type { ComponentType } from 'react';
import { Link, Navigate, createBrowserRouter } from 'react-router';
import type { S } from '../api/client';
import { can, homeOf, useMe } from '../api/queries';
import { useDocTitle } from '../ui/ui';
import { Shell } from './Shell';
import { RouteError } from './RouteError';
import { Login, InviteLogin, LinkLogin } from '../pages/Login';
import { Today } from '../pages/Today';
import { CalendarPage } from '../pages/Calendar';
import { Placement } from '../pages/Placement';
import { EditBooking, NewBooking } from '../pages/NewBooking';
import { Bookings } from '../pages/Bookings';
import { BookingCard } from '../pages/BookingCard';
import { Rooms, RoomCard } from '../pages/Rooms';
import { Tasks } from '../pages/Tasks';
import { Reports } from '../pages/Reports';
import { Settings } from '../pages/Settings';
import { DisplayPage } from '../pages/Display';
import { Mailbox } from '../pages/Mailbox';
import { Stand } from '../pages/Stand';

export const router = createBrowserRouter(
  [
    { path: '/vhid', Component: Login, ErrorBoundary: RouteError },
    { path: '/i/:token', Component: InviteLogin },
    { path: '/t/:token', Component: LinkLogin },
    { path: '/display/:code', Component: DisplayPage, ErrorBoundary: RouteError },
    {
      path: '/',
      Component: Shell,
      ErrorBoundary: RouteError,
      children: [
        // «Сьогодні» без права погоджувати — одразу на свій стартовий екран; інші закриті екрани — зрозумілий порожній стан
        { path: 'today', Component: guard(approver, Today, true) },
        { path: 'calendar', Component: CalendarPage },
        { path: 'placement', Component: guard(approver, Placement) },
        { path: 'new', element: <NewBooking key="new" /> },
        { path: 'bookings', Component: Bookings },
        { path: 'bookings/:id', Component: BookingCard },
        { path: 'bookings/:id/edit', element: <EditBooking /> },
        { path: 'rooms', Component: Rooms },
        { path: 'rooms/:id', Component: RoomCard },
        { path: 'tasks', Component: guard((m) => can(m, 'service.update.own_type') || can(m, 'service.manage'), Tasks) },
        { path: 'reports', Component: guard((m) => can(m, 'reports.view'), Reports) },
        { path: 'settings', Component: guard((m) => can(m, 'settings.manage') || can(m, 'delegation.manage'), Settings) },
        { path: 'mailbox', Component: Mailbox },
        { path: 'stand', Component: Stand },
        { path: '*', Component: NotFound },
      ],
    },
  ],
  { basename: import.meta.env.BASE_URL.replace(/\/$/, '') },
);

function approver(m: S['Me']) { return can(m, 'booking.approve'); }

/** Екран лише для ролей з правом: без права — стартовий екран ролі або порожній стан з виходом, а не помилка й вічне завантаження. */
function guard(allowed: (m: S['Me']) => boolean, Page: ComponentType, toHome = false) {
  return function Guarded() {
    const me = useMe();
    if (!me.data) return null; // Shell показує завантаження, поки немає даних про людину
    if (allowed(me.data)) return <Page />;
    if (toHome) return <Navigate to={homeOf(me.data)} replace />;
    return <NoAccess home={homeOf(me.data)} />;
  };
}

function NoAccess({ home }: { home: string }) {
  useDocTitle('Немає доступу');
  return (
    <div className="page">
      <div className="ab-empty">
        <h1>Цей екран для іншої ролі</h1>
        <p>Його бачать адміністратор і заступник. Якщо у вас кілька ролей, перемкніть роль у списку біля свого імені вгорі праворуч.</p>
        <Link className="ab-btn" to={home}>На мій стартовий екран</Link>
      </div>
    </div>
  );
}

function NotFound() {
  useDocTitle('Сторінки немає');
  return (
    <div className="page">
      <div className="ab-empty">
        <h1>Такої сторінки немає</h1>
        <p>Можливо, посилання застаріло. Почніть з головної.</p>
        <Link className="ab-btn" to="/">На головну</Link>
      </div>
    </div>
  );
}
