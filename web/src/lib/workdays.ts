/**
 * Робочі дні з календаря сервера (свята й перенесені дні веде адміністратор у налаштуваннях). Потрібні лише для підказок:
 * строки рахує сервер. Поки календар не завантажився, вихідні — субота й неділя.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, call } from '../api/client';
import { nowKyiv } from './format';

export type Workdays = {
  isWorking: (d: DateTime) => boolean;
  /** Зсув на n робочих днів; n від'ємне — назад. */
  add: (d: DateTime, n: number) => DateTime;
  /** Цей день або найближчий робочий у напрямку dir. */
  nearest: (d: DateTime, dir?: 1 | -1) => DateTime;
};

export function makeWorkdays(exceptions: { date: string; is_working: boolean }[]): Workdays {
  const map = new Map(exceptions.map((x) => [x.date, x.is_working]));
  const isWorking = (d: DateTime) => map.get(d.toISODate() ?? '') ?? d.weekday <= 5;
  const nearest = (d: DateTime, dir: 1 | -1 = 1) => { let x = d; for (let i = 0; i < 60 && x.isValid && !isWorking(x); i++) x = x.plus({ days: dir }); return x; };
  const add = (d: DateTime, n: number) => {
    let x = d;
    const dir = n < 0 ? -1 : 1;
    for (let left = Math.abs(n); left > 0 && x.isValid;) { x = x.plus({ days: dir }); if (isWorking(x)) left--; }
    return x;
  };
  return { isWorking, add, nearest };
}

const yearQuery = (year: number) => ({
  queryKey: ['calendar-days', year],
  queryFn: () => call(api.GET('/calendar-days', { params: { query: { year } } })),
  staleTime: 5 * 60_000,
});

export function useWorkdays(): Workdays {
  const y = nowKyiv().year;
  const a = useQuery(yearQuery(y));
  const b = useQuery(yearQuery(y + 1));
  return useMemo(() => makeWorkdays([...(a.data ?? []), ...(b.data ?? [])]), [a.data, b.data]);
}
