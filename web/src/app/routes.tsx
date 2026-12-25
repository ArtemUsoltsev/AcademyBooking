import { Suspense, lazy, type ComponentType } from 'react';
import { Link, Navigate, createBrowserRouter, useParams } from 'react-router';
import type { S } from '../api/client';
import { can, homeOf, useMe } from '../api/queries';
import { useDocTitle } from '../ui/ui';
import { Shell } from './Shell';
import { RouteError } from './RouteError';
import { ROLE } from '../lib/labels';
import { Login, InviteLogin, LinkLogin } from '../pages/Login';
import { Bookings } from '../pages/Bookings';
import { BookingCard } from '../pages/BookingCard';
import { Tasks } from '../pages/Tasks';

// Важкі екрани вантажаться окремо: табло й виконавець на телефоні не тягнуть майстра, звітів і налаштувань.
const Today = lazy(() => import('../pages/Today').then((m) => ({ default: m.Today })));
const CalendarPage = lazy(() => import('../pages/Calendar').then((m) => ({ default: m.CalendarPage })));
const Placement = lazy(() => import('../pages/Placement').then((m) => ({ default: m.Placement })));
const NewBooking = lazy(() => import('../pages/NewBooking').then((m) => ({ default: m.NewBooking })));
const EditBooking = lazy(() => import('../pages/NewBooking').then((m) => ({ default: m.EditBooking })));
const Rooms = lazy(() => import('../pages/Rooms').then((m) => ({ default: m.Rooms })));
const RoomCard = lazy(() => import('../pages/Rooms').then((m) => ({ default: m.RoomCard })));
const Reports = lazy(() => import('../pages/Reports').then((m) => ({ default: m.Reports })));
const Settings = lazy(() => import('../pages/Settings').then((m) => ({ default: m.Settings })));
const DisplayPage = lazy(() => import('../pages/Display').then((m) => ({ default: m.DisplayPage })));
const Mailbox = lazy(() => import('../pages/Mailbox').then((m) => ({ default: m.Mailbox })));
const Stand = lazy(() => import('../pages/Stand').then((m) => ({ default: m.Stand })));

/** Окремий екземпляр картки на кожен запис: стан діалогів і приміток не переходить від однієї заявки до іншої. */
const ById = ({ Page }: { Page: ComponentType }) => { const { id } = useParams(); return <Page key={id} />; };
const notProvider = (m: S['Me']) => m.active_role !== 'provider';
const canCreate = (m: S['Me']) => can(m, 'booking.create.any') || can(m, 'booking.create.own_company');
const NewPage = () => <NewBooking key="new" />;

export const router = createBrowserRouter(
  [
    { path: '/vhid', Component: Login, ErrorBoundary: RouteError },
    { path: '/i/:token', Component: InviteLogin },
    { path: '/t/:token', Component: LinkLogin },
    { path: '/display/:code', element: <Suspense fallback={null}><DisplayPage /></Suspense>, ErrorBoundary: RouteError },
    {
      path: '/',
      Component: Shell,
      ErrorBoundary: RouteError,
      children: [
        // «Сьогодні» без права погоджувати — одразу на свій стартовий екран; інші закриті екрани — зрозумілий порожній стан
        { path: 'today', Component: guard(approver, Today, true) },
        { path: 'calendar', Component: guard(notProvider, CalendarPage, true) },
        { path: 'placement', Component: guard(approver, Placement) },
        { path: 'new', Component: guard(canCreate, NewPage) },
        { path: 'bookings', Component: guard(notProvider, Bookings, true) },
        { path: 'bookings/:id', element: <ById Page={BookingCard} /> },
        { path: 'bookings/:id/edit', element: <EditBooking /> },
        { path: 'rooms', Component: Rooms },
        { path: 'rooms/:id', element: <ById Page={RoomCard} /> },
        { path: 'tasks', Component: guard((m) => can(m, 'service.update.own_type') || can(m, 'service.manage'), Tasks) },
        { path: 'reports', Component: guard((m) => can(m, 'reports.view'), Reports) },
        { path: 'settings', Component: guard((m) => can(m, 'settings.manage') || can(m, 'audit.view'), Settings) },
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
    return <NoAccess me={me.data} />;
  };
}

function NoAccess({ me }: { me: S['Me'] }) {
  useDocTitle('Немає доступу');
  return (
    <div className="page">
      <div className="ab-empty">
        <h1>Цей екран для іншої ролі</h1>
        <p>Ваша роль зараз — {ROLE[me.active_role].toLowerCase()}, вона цього екрана не має.{me.roles.length > 1 ? ' У вас кілька ролей: перемкніть роль біля свого імені або в меню.' : ''}</p>
        <Link className="ab-btn" to={homeOf(me)}>На мій стартовий екран</Link>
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
