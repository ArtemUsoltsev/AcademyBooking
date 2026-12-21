import { createBrowserRouter } from 'react-router';
import { Shell } from './Shell';
import { RouteError } from './RouteError';
import { Login, InviteLogin, LinkLogin } from '../pages/Login';
import { Today } from '../pages/Today';
import { CalendarPage } from '../pages/Calendar';
import { Placement } from '../pages/Placement';
import { NewBooking } from '../pages/NewBooking';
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
        { path: 'today', Component: Today },
        { path: 'calendar', Component: CalendarPage },
        { path: 'placement', Component: Placement },
        { path: 'new', Component: NewBooking },
        { path: 'bookings', Component: Bookings },
        { path: 'bookings/:id', Component: BookingCard },
        { path: 'bookings/:id/edit', Component: NewBooking },
        { path: 'rooms', Component: Rooms },
        { path: 'rooms/:id', Component: RoomCard },
        { path: 'tasks', Component: Tasks },
        { path: 'reports', Component: Reports },
        { path: 'settings', Component: Settings },
        { path: 'mailbox', Component: Mailbox },
        { path: 'stand', Component: Stand },
        { path: '*', Component: NotFound },
      ],
    },
  ],
  { basename: import.meta.env.BASE_URL.replace(/\/$/, '') },
);

function NotFound() {
  return (
    <div className="page">
      <div className="ab-empty">
        <h3>Такої сторінки немає</h3>
        <p>Можливо, посилання застаріло. Почніть з головної.</p>
        <a className="ab-btn" href={import.meta.env.BASE_URL}>На головну</a>
      </div>
    </div>
  );
}
