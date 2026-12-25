/**
 * Дії з заявкою, які треба захистити діалогом: відхилити, скасувати, поставити резерв.
 * Правила (пізнє скасування, строк резерву) рахує бекенд; тут лише пояснюємо наслідок до натискання.
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';

import { api, ApiError, call, type S } from '../api/client';
import { useInvalidate, useReference } from '../api/queries';
import { Btn, Dialog, ErrorNotice, Field, Notice } from '../ui/ui';
import { announce, confirmAction } from '../ui/feedback';
import { dm, kyiv, nowKyiv, quote, toIso } from '../lib/format';
import { useWorkdays } from '../lib/workdays';
import { MAX } from '../lib/limits';

export const useSettings = () =>
  useQuery({ queryKey: ['settings'], queryFn: () => call(api.GET('/settings')), staleTime: 5 * 60_000 });

/** Екран показує застарілий стан: перечитати його, щоб людина побачила, що змінилось (повідомлення про помилку лишається). */
export const useRefreshStale = () => {
  const inv = useInvalidate();
  return (e: unknown) => { if (e instanceof ApiError && e.stale) inv(); };
};

/** Версія заявки на мить, коли відкрили діалог: рішення стосується того, що людина бачила, а не того, що довантажилось за діалогом. */
function useSeen(open: boolean, version: number, reset: () => void) {
  const seen = useRef(version);
  useEffect(() => { if (open) { seen.current = version; reset(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return seen;
}

/**
 * Погодити (або підтвердити резерв). Перед першою спробою питаємо підтвердження: після погодження замовник отримує лист,
 * а служби — запити: відкликання (ReopenDialog) шле їм ще й скасування. Якщо бекенд повернув попередження — показуємо їх (WarningsConfirm),
 * і повторне approve(true) вже не питає вдруге. Після успіху — announce; фокус переводить той, хто викликав (onDone).
 */
export function useApprove(o: Pick<S['BookingSummary'], 'id' | 'version' | 'title' | 'status'>, onDone?: (b: S['BookingDetail']) => void) {
  const inv = useInvalidate();
  const refreshStale = useRefreshStale();
  const [warnings, setWarnings] = useState<S['Violation'][] | null>(null);
  const confirmed = useRef<number | null>(null); // версія, яку людина погодилась затвердити
  const m = useMutation({
    mutationFn: (ack: boolean) => call(api.POST('/bookings/{id}/approve', { params: { path: { id: o.id } }, body: { acknowledge_warnings: ack, version: confirmed.current ?? o.version } })),
    onSuccess: (b) => {
      setWarnings(null); confirmed.current = null; inv();
      announce(o.status === 'tentative' ? `Резерв підтверджено: ${b.title}` : `Заявку погоджено: ${b.title}`);
      onDone?.(b);
    },
    onError: (e) => { if (e instanceof ApiError && e.code === 'warnings_not_acknowledged') setWarnings(e.violations); else { setWarnings(null); confirmed.current = null; refreshStale(e); } },
  });
  const approve = async (ack = false) => {
    if (confirmed.current === null) {
      const seen = o.version;
      const hold = o.status === 'tentative';
      const ok = await confirmAction({
        title: hold ? 'Підтвердити резерв?' : 'Погодити заявку?',
        body: <p>{quote(o.title)}. Замовник отримає лист, служби — запити у свій строк. Помилкове погодження можна відкликати до початку заходу.</p>,
        confirm: hold ? 'Підтвердити резерв' : 'Погодити',
      });
      if (!ok) return;
      confirmed.current = seen;
    }
    m.mutate(ack);
  };
  const blocking = m.error instanceof ApiError && m.error.code !== 'warnings_not_acknowledged' ? m.error : null;
  return { approve: (ack = false) => { void approve(ack); }, busy: m.isPending, warnings, error: blocking, reset: () => { setWarnings(null); confirmed.current = null; m.reset(); } };
}

export function RejectDialog({ booking, open, onClose, onDone }: { booking: Pick<S['BookingSummary'], 'id' | 'title' | 'version'>; open: boolean; onClose: () => void; onDone?: () => void }) {
  const inv = useInvalidate();
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const m = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/reject', { params: { path: { id: booking.id } }, body: { reason: reason.trim(), version: seen.current } })),
    onError: useRefreshStale(),
    onSuccess: () => { inv(); onClose(); announce(`Заявку відхилено: ${booking.title}`); onDone?.(); },
  });
  const seen = useSeen(open, booking.version, () => { m.reset(); setTouched(false); setReason(''); });
  const invalid = touched && !reason.trim();
  return (
    <Dialog open={open} title="Відхилити заявку" onClose={onClose}
      footer={<><Btn onClick={onClose}>Не відхиляти</Btn><Btn kind="danger" busy={m.isPending} onClick={() => { setTouched(true); if (reason.trim()) m.mutate(); }}>Відхилити заявку</Btn></>}>
      <p>{quote(booking.title)}. Автор отримає сповіщення з вашою причиною, тому напишіть, що можна зробити інакше.</p>
      <Field label="Причина" req error={invalid ? 'Напишіть причину: автор побачить її в сповіщенні.' : null}>
        {(id) => (
          <div className={`ab-input ab-input--area${invalid ? ' ab-input--invalid' : ''}`}>
            <textarea id={id} maxLength={MAX.text} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Наприклад: зал зайнятий для програми Академії, вільний Unity" aria-invalid={invalid || undefined} aria-required />
          </div>
        )}
      </Field>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
}

const TEXT_DIALOG = {
  ask: {
    title: 'Поставити питання замовнику', label: 'Питання', send: 'Надіслати питання', keep: 'Не надсилати', need: 'Напишіть питання.', danger: false,
    lead: 'Заявка лишиться на погодженні, а строк вашої відповіді чекатиме на замовника. Він отримає сповіщення з вашим питанням.', done: 'Питання надіслано',
  },
  reopen: {
    title: 'Відкликати погодження?', label: 'Причина', send: 'Відкликати погодження', keep: 'Не відкликати', need: 'Напишіть причину: замовник побачить її в сповіщенні.', danger: true,
    lead: 'Заявка знову чекатиме рішення, зал лишиться за нею. Запити службам буде скасовано: ті, хто їх уже отримав, дістануть лист про скасування.', done: 'Погодження відкликано',
  },
} as const;

/** Питання замовнику або відкликання погодження: обидва — один обов'язковий текст, який побачить замовник. */
export function TextDialog({ kind, booking, onClose, onDone }: { kind: keyof typeof TEXT_DIALOG; booking: Pick<S['BookingSummary'], 'id' | 'title' | 'version'>; onClose: () => void; onDone?: () => void }) {
  const t = TEXT_DIALOG[kind];
  const inv = useInvalidate();
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  const seen = useRef(booking.version);
  const m = useMutation({
    mutationFn: () => {
      const params = { path: { id: booking.id } };
      const version = seen.current;
      return kind === 'ask' ? call(api.POST('/bookings/{id}/question', { params, body: { text: text.trim(), version } })) : call(api.POST('/bookings/{id}/reopen', { params, body: { reason: text.trim(), version } }));
    },
    onError: useRefreshStale(),
    onSuccess: () => { inv(); onClose(); announce(`${t.done}: ${booking.title}`); onDone?.(); },
  });
  const invalid = touched && !text.trim();
  return (
    <Dialog open title={t.title} onClose={onClose}
      footer={<><Btn onClick={onClose}>{t.keep}</Btn><Btn kind={t.danger ? 'danger' : 'primary'} busy={m.isPending} onClick={() => { setTouched(true); if (text.trim()) m.mutate(); }}>{t.send}</Btn></>}>
      <p>{quote(booking.title)}. {t.lead}</p>
      <Field label={t.label} req error={invalid ? t.need : null}>
        {(id) => (
          <div className={`ab-input ab-input--area${invalid ? ' ab-input--invalid' : ''}`}>
            <textarea id={id} maxLength={MAX.text} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={invalid || undefined} aria-required />
          </div>
        )}
      </Field>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
}

export function CancelDialog({ booking, open, onClose, onDone }: { booking: Pick<S['BookingSummary'], 'id' | 'title' | 'first_start_at' | 'status' | 'version'>; open: boolean; onClose: () => void; onDone?: () => void }) {
  const work = useWorkdays();
  const refreshStale = useRefreshStale();
  const inv = useInvalidate();
  const ref = useReference();
  const settings = useSettings();
  const [reasonId, setReasonId] = useState('');
  const [comment, setComment] = useState('');
  const [touched, setTouched] = useState(false);
  const draft = booking.status === 'draft';
  const reasons = ref.data?.cancellation_reasons ?? [];
  const m = useMutation({
    // Чернетку бачив лише автор: причину не питаємо, сервер приймає порожнє тіло.
    mutationFn: () => call(api.POST('/bookings/{id}/cancel', { params: { path: { id: booking.id } }, body: draft ? {} : { reason_id: reasonId, comment: comment.trim() || null } })),
    onError: refreshStale,
    onSuccess: () => { inv(); onClose(); onDone?.(); announce(draft ? `Чернетку видалено: ${booking.title}` : `Заявку скасовано: ${booking.title}`); },
  });
  useSeen(open, booking.version, () => { m.reset(); setTouched(false); setReasonId(''); setComment(''); });
  const lateDays = settings.data?.late_cancellation_working_days ?? 2;
  // так само рахує сервер: повні робочі дні між сьогодні й днем заходу
  const fullDays = (iso: string) => { const end = kyiv(iso).startOf('day'); let n = 0; for (let d = nowKyiv().startOf('day').plus({ days: 1 }); d < end && n < lateDays; d = d.plus({ days: 1 })) if (work.isWorking(d)) n++; return n; };
  const late = !draft && booking.status !== 'pending' && booking.first_start_at && fullDays(booking.first_start_at) < lateDays;
  const invalid = touched && !reasonId;
  if (draft) return (
    <Dialog open={open} title="Видалити чернетку?" onClose={onClose}
      footer={<><Btn onClick={onClose}>Не видаляти</Btn><Btn kind="danger" busy={m.isPending} onClick={() => m.mutate()}>Видалити чернетку</Btn></>}>
      <p>Чернетку {quote(booking.title)} буде видалено. Її бачили лише ви, зал вона не тримала.</p>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
  return (
    <Dialog open={open} title="Скасувати заявку" onClose={onClose}
      footer={<><Btn onClick={onClose}>Не скасовувати</Btn><Btn kind="danger" busy={m.isPending} onClick={() => { setTouched(true); if (reasonId) m.mutate(); }}>Скасувати заявку</Btn></>}>
      <p>{quote(booking.title)}. {booking.status === 'pending' ? 'Заявку знімемо з погодження.' : 'Зал звільниться для інших, запити службам буде скасовано.'}</p>
      {late && (
        <Notice tone="warning" title="Це буде пізнє скасування">
          До заходу менше {lateDays} робочих днів. Скасування потрапить у статистику надійності вашого бізнесу.
        </Notice>
      )}
      <Field label="Причина" req error={invalid ? 'Оберіть причину.' : null}>
        {(id) => (
          <div className={`ab-input${invalid ? ' ab-input--invalid' : ''}`}>
            <select id={id} value={reasonId} onChange={(e) => setReasonId(e.target.value)} aria-invalid={invalid || undefined} aria-required>
              <option value="">Оберіть причину</option>
              {reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        )}
      </Field>
      <Field label="Коментар" opt>
        {(id) => <div className="ab-input ab-input--area"><textarea id={id} maxLength={MAX.text} value={comment} onChange={(e) => setComment(e.target.value)} /></div>}
      </Field>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
}

export function HoldDialog({ booking, open, onClose }: { booking: Pick<S['BookingSummary'], 'id' | 'title' | 'version' | 'first_start_at'>; open: boolean; onClose: () => void }) {
  const work = useWorkdays();
  const inv = useInvalidate();
  const settings = useSettings();
  const days = settings.data?.hold_default_working_days ?? 5;
  const [picked, setDate] = useState<string | null>(null);
  const today = nowKyiv().toISODate()!;
  const eventDay = booking.first_start_at ? kyiv(booking.first_start_at).toISODate()! : undefined;
  const usual = work.add(nowKyiv(), days).toISODate()!;
  const date = picked ?? (eventDay && eventDay < usual ? eventDay : usual);
  const bad = !date || date < today || (!!eventDay && date > eventDay);
  const m = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/hold', { params: { path: { id: booking.id } }, body: { hold_until: toIso(date, '18:00'), version: seen.current } })),
    onError: useRefreshStale(),
    onSuccess: (b) => { inv(); onClose(); announce(`Резерв поставлено до ${dm(b.hold_until)}: ${booking.title}`); },
  });
  const seen = useSeen(open, booking.version, () => { m.reset(); setDate(null); });
  return (
    <Dialog open={open} title="Поставити резерв" onClose={onClose}
      footer={<><Btn onClick={onClose}>Не ставити</Btn><Btn kind="primary" busy={m.isPending} disabled={bad} onClick={() => m.mutate()}>{bad ? 'Поставити резерв' : `Поставити резерв до ${dm(toIso(date, '18:00'))}`}</Btn></>}>
      <p>Зал закріплено за {quote(booking.title)}, але служби ще не отримують запитів. Коли резерв спливе, заявка потрапить у «Сьогодні» на перевірку.</p>
      <Field label="Резерв до" hint={`За замовчуванням — ${days} робочих днів, до 18:00, але не довше, ніж до початку заходу.`} error={bad ? 'Оберіть день від сьогодні до дня заходу.' : null}>
        {(id) => <div className="ab-input"><input id={id} type="date" min={today} max={eventDay} value={date} onChange={(e) => setDate(e.target.value)} /></div>}
      </Field>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
}


/** Список попереджень з кнопкою «Погодити попри це». */
export function WarningsConfirm({ warnings, busy, onConfirm, onCancel, action = 'Погодити попри попередження' }: { warnings: S['Violation'][]; busy?: boolean; onConfirm: () => void; onCancel: () => void; action?: string }) {
  return (
    <Notice tone="warning" live title="Перевірте попередження">
      <ul className="plain-list">{warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
      <div className="row gap-2 mt-2 wrap">
        <Btn size="sm" busy={busy} onClick={onConfirm}>{action}</Btn>
        <Btn size="sm" kind="ghost" onClick={onCancel}>Повернутися</Btn>
      </div>
    </Notice>
  );
}
