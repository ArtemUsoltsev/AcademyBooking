/** Спільні запити й ключі кешу. Після дії, що змінює заявку, скидаємо все, що від неї залежить. */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, call, type S } from './client';

export const keys = {
  me: ['me'] as const,
  reference: ['reference'] as const,
  rooms: ['rooms'] as const,
};

export const useMe = () =>
  useQuery({ queryKey: keys.me, queryFn: () => call(api.GET('/auth/me')), staleTime: 60_000, retry: false });

export const useReference = () =>
  useQuery({ queryKey: keys.reference, queryFn: () => call(api.GET('/reference')), staleTime: 5 * 60_000 });

export const useRooms = () =>
  useQuery({ queryKey: keys.rooms, queryFn: () => call(api.GET('/rooms')), staleTime: 5 * 60_000 });

/** Після будь-якої дії з заявкою: картка, списки, календар, «Сьогодні», розміщення, харчування, зали, сповіщення, завдання. */
export function invalidateBookings(qc: QueryClient) {
  for (const k of ['booking', 'bookings', 'calendar', 'today', 'placement', 'meals', 'room', 'rooms', 'notifications', 'tasks', 'outbox', 'nav-counts', 'check', 'dashboard', 'audit'])
    qc.invalidateQueries({ queryKey: [k] });
}
export const useInvalidate = () => {
  const qc = useQueryClient();
  return () => invalidateBookings(qc);
};

export const can = (me: S['Me'] | undefined, p: S['Permission']) => !!me?.permissions.includes(p);
export const isAdminLike = (me?: S['Me']) => me?.active_role === 'admin' || me?.active_role === 'admin_deputy';

/** Стартовий екран ролі (docs/20-screens.md, п. 1). */
export function homeOf(me: S['Me']) {
  switch (me.active_role) {
    case 'admin':
    case 'admin_deputy':
      // заступник без чинного доручення погоджувати не може: «Сьогодні» йому закрите
      return can(me, 'booking.approve') ? '/today' : '/bookings';
    case 'provider':
      return '/tasks';
    case 'viewer':
      return '/reports';
    default:
      return '/bookings';
  }
}

export const roomName = (rooms: S['Room'][] | undefined, id?: string | null) => rooms?.find((r) => r.id === id)?.name ?? '';
