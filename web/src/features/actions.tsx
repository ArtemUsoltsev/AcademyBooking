/**
 * Дії з заявкою, які треба захистити діалогом: відхилити, скасувати, поставити резерв.
 * Правила (пізнє скасування, строк резерву) рахує бекенд; тут лише пояснюємо наслідок до натискання.
 */
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, ApiError, call, type S } from '../api/client';
import { useInvalidate, useReference } from '../api/queries';
import { Btn, Dialog, ErrorNotice, Field, Notice } from '../ui/ui';
import { ZONE, dm, toIso } from '../lib/format';

export const useSettings = () =>
  useQuery({ queryKey: ['settings'], queryFn: () => call(api.GET('/settings')), staleTime: 5 * 60_000 });

/** Погодити: якщо бекенд повернув попередження — показуємо їх і просимо підтвердити ще раз. */
export function useApprove(id: string, onDone?: (b: S['BookingDetail']) => void) {
  const inv = useInvalidate();
  const [warnings, setWarnings] = useState<S['Violation'][] | null>(null);
  const m = useMutation({
    mutationFn: (ack: boolean) => call(api.POST('/bookings/{id}/approve', { params: { path: { id } }, body: { acknowledge_warnings: ack } })),
    onSuccess: (b) => { setWarnings(null); inv(); onDone?.(b); },
    onError: (e) => { if (e instanceof ApiError && e.code === 'warnings_not_acknowledged') setWarnings(e.violations); },
  });
  const blocking = m.error instanceof ApiError && m.error.code !== 'warnings_not_acknowledged' ? m.error : null;
  return { approve: (ack = false) => m.mutate(ack), busy: m.isPending, warnings, error: blocking, reset: () => { setWarnings(null); m.reset(); } };
}

export function RejectDialog({ booking, open, onClose }: { booking: Pick<S['BookingSummary'], 'id' | 'title'>; open: boolean; onClose: () => void }) {
  const inv = useInvalidate();
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const m = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/reject', { params: { path: { id: booking.id } }, body: { reason: reason.trim() } })),
    onSuccess: () => { inv(); setReason(''); onClose(); },
  });
  const invalid = touched && !reason.trim();
  return (
    <Dialog open={open} title="Відхилити заявку" onClose={onClose}
      footer={<><Btn onClick={onClose}>Не відхиляти</Btn><Btn kind="danger" busy={m.isPending} onClick={() => { setTouched(true); if (reason.trim()) m.mutate(); }}>Відхилити заявку</Btn></>}>
      <p>«{booking.title}». Автор отримає сповіщення з вашою причиною, тому напишіть, що можна зробити інакше.</p>
      <Field label="Причина" req error={invalid ? 'Напишіть причину: автор побачить її в сповіщенні.' : null}>
        {(id) => (
          <div className={`ab-input ab-input--area${invalid ? ' ab-input--invalid' : ''}`}>
            <textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Наприклад: зал зайнятий для програми Академії, вільний Unity" aria-invalid={invalid || undefined} />
          </div>
        )}
      </Field>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
}

export function CancelDialog({ booking, open, onClose }: { booking: Pick<S['BookingSummary'], 'id' | 'title' | 'first_start_at' | 'status'>; open: boolean; onClose: () => void }) {
  const inv = useInvalidate();
  const ref = useReference();
  const settings = useSettings();
  const [reasonId, setReasonId] = useState('');
  const [comment, setComment] = useState('');
  const [touched, setTouched] = useState(false);
  const m = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/cancel', { params: { path: { id: booking.id } }, body: { reason_id: reasonId, comment: comment.trim() || null } })),
    onSuccess: () => { inv(); onClose(); },
  });
  const lateDays = settings.data?.late_cancellation_working_days ?? 2;
  const late = booking.status !== 'draft' && booking.status !== 'pending' && booking.first_start_at && workingDaysUntil(booking.first_start_at) < lateDays;
  const invalid = touched && !reasonId;
  return (
    <Dialog open={open} title="Скасувати бронювання" onClose={onClose}
      footer={<><Btn onClick={onClose}>Залишити бронювання</Btn><Btn kind="danger" busy={m.isPending} onClick={() => { setTouched(true); if (reasonId) m.mutate(); }}>Скасувати бронювання</Btn></>}>
      <p>«{booking.title}». Зал звільниться для інших, запити службам буде скасовано.</p>
      {late && (
        <Notice tone="warning" title="Це буде пізнє скасування">
          До заходу менше {lateDays} робочих днів. Скасування потрапить у статистику надійності вашого бізнесу.
        </Notice>
      )}
      <Field label="Причина" req error={invalid ? 'Оберіть причину.' : null}>
        {(id) => (
          <div className={`ab-input${invalid ? ' ab-input--invalid' : ''}`}>
            <select id={id} value={reasonId} onChange={(e) => setReasonId(e.target.value)} aria-invalid={invalid || undefined}>
              <option value="">Оберіть причину</option>
              {ref.data?.cancellation_reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        )}
      </Field>
      <Field label="Коментар" opt>
        {(id) => <div className="ab-input ab-input--area"><textarea id={id} value={comment} onChange={(e) => setComment(e.target.value)} /></div>}
      </Field>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
}

export function HoldDialog({ booking, open, onClose }: { booking: Pick<S['BookingSummary'], 'id' | 'title'>; open: boolean; onClose: () => void }) {
  const inv = useInvalidate();
  const settings = useSettings();
  const days = settings.data?.hold_default_working_days ?? 5;
  const [date, setDate] = useState(() => addWorkingDays(DateTime.now().setZone(ZONE), days).toISODate()!);
  const m = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/hold', { params: { path: { id: booking.id } }, body: { hold_until: toIso(date, '18:00') } })),
    onSuccess: () => { inv(); onClose(); },
  });
  return (
    <Dialog open={open} title="Поставити резерв" onClose={onClose}
      footer={<><Btn onClick={onClose}>Скасувати</Btn><Btn kind="primary" busy={m.isPending} onClick={() => m.mutate()}>Поставити резерв до {dm(toIso(date, '18:00'))}</Btn></>}>
      <p>Зал тримається за «{booking.title}», але служби ще не отримують запитів. Коли резерв спливе, заявка потрапить у «Сьогодні» на перевірку.</p>
      <Field label="Резерв до" hint={`За замовчуванням — ${days} робочих днів, до 18:00.`}>
        {(id) => <div className="ab-input"><input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>}
      </Field>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
}

function addWorkingDays(d: DateTime, n: number) {
  let x = d;
  while (n > 0) { x = x.plus({ days: 1 }); if (x.weekday <= 5) n--; }
  return x;
}
function workingDaysUntil(iso: string) {
  const end = DateTime.fromISO(iso).setZone(ZONE).startOf('day');
  let x = DateTime.now().setZone(ZONE).startOf('day'), n = 0;
  while (x < end) { x = x.plus({ days: 1 }); if (x.weekday <= 5 && x < end) n++; }
  return n;
}

/** Список попереджень з кнопкою «Погодити попри це». */
export function WarningsConfirm({ warnings, busy, onConfirm, onCancel, action = 'Погодити попри попередження' }: { warnings: S['Violation'][]; busy?: boolean; onConfirm: () => void; onCancel: () => void; action?: string }) {
  return (
    <Notice tone="warning" title="Перевірте попередження">
      <ul className="plain-list">{warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
      <div className="row gap-2 mt-2">
        <Btn size="sm" busy={busy} onClick={onConfirm}>{action}</Btn>
        <Btn size="sm" kind="ghost" onClick={onCancel}>Повернутися</Btn>
      </div>
    </Notice>
  );
}
