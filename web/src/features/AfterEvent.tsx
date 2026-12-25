/** Після заходу: записати, як було насправді (ТЗ 2.5.4), і повторити захід в інші дні. */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { DateTime } from 'luxon';
import { api, ApiError, call, type S } from '../api/client';
import { can, useInvalidate, useMe } from '../api/queries';
import { announce } from '../ui/feedback';
import { Badge, Btn, Dialog, ErrorNotice, Field, Icon, Notice } from '../ui/ui';
import { ZONE, hm, isPast, isoDate, nowKyiv, plural, quote, toIso, weekdayDm } from '../lib/format';
import { STATUS } from '../lib/labels';
import { MAX } from '../lib/limits';
import { useOnce } from '../lib/useOnce';

type Day = { outcome: 'held' | 'not_held'; from: string; to: string };

export function OutcomeDialog({ b, onClose }: { b: S['BookingDetail']; onClose: () => void }) {
  const inv = useInvalidate();
  // записують лише дні, що вже минули: кінець дня, який ще триває, невідомий; перелік сталий, поки діалог відкрито: заявка під ним може оновитися
  const [slots] = useState(() => b.slots.filter((s) => isPast(s.end_at)));
  const [days, setDays] = useState<Record<string, Day>>(() => Object.fromEntries(slots.map((s) => [s.id, {
    outcome: s.outcome ?? 'held', from: hm(s.actual_start_at ?? s.start_at), to: hm(s.actual_end_at ?? s.end_at),
  }])));
  const [note, setNote] = useState(b.outcome?.note ?? '');
  const [version] = useState(b.version);
  const set = (id: string, p: Partial<Day>) => setDays({ ...days, [id]: { ...days[id], ...p } });
  const bad = (d: Day) => d.outcome === 'held' && !(d.from && d.to && d.from < d.to);
  const m = useMutation({
    mutationFn: () => call(api.PUT('/bookings/{id}/outcome', { params: { path: { id: b.id } }, body: {
      version, note: note.trim() || null,
      slots: slots.map((s) => { const d = days[s.id]; const held = d.outcome === 'held'; return {
        slot_id: s.id, outcome: d.outcome, actual_start_at: held ? toIso(isoDate(s.start_at), d.from) : null, actual_end_at: held ? toIso(isoDate(s.start_at), d.to) : null,
      }; }),
    } })),
    onSuccess: () => { inv(); onClose(); announce('Записано, як пройшов захід'); },
    onError: (e) => { if (e instanceof ApiError && e.stale) inv(); },
  });
  return (
    <Dialog open title="Як пройшов захід" onClose={onClose}
      footer={<><Btn onClick={onClose}>Закрити</Btn><Btn kind="primary" busy={m.isPending} disabled={Object.values(days).some(bad)} onClick={() => m.mutate()}>Записати</Btn></>}>
      <p>{quote(b.title)}. План у заявці не зміниться: фактичний час і «не відбулося» враховують звіти.</p>
      {slots.map((s) => {
        const d = days[s.id];
        const label = weekdayDm(s.start_at);
        return (
          <fieldset key={s.id} className="fact">
            <legend>{label}, {s.room_name}, за планом {hm(s.start_at)}–{hm(s.end_at)}</legend>
            <label className="ab-check"><input type="radio" name={`o-${s.id}`} checked={d.outcome === 'held'} onChange={() => set(s.id, { outcome: 'held' })} />Відбувся</label>
            <label className="ab-check"><input type="radio" name={`o-${s.id}`} checked={d.outcome === 'not_held'} onChange={() => set(s.id, { outcome: 'not_held' })} />Не відбувся</label>
            {d.outcome === 'held' && (
              <div className="row gap-2 wrap">
                <label className="ab-input svc-time"><span className="sr-only">{label}: почався о</span><input type="time" value={d.from} onChange={(e) => set(s.id, { from: e.target.value })} /></label>
                <span aria-hidden="true">–</span>
                <label className="ab-input svc-time"><span className="sr-only">{label}: закінчився о</span><input type="time" value={d.to} onChange={(e) => set(s.id, { to: e.target.value })} /></label>
              </div>
            )}
            {bad(d) && <span className="ab-error"><Icon name="x-circle" size="sm" />Кінець має бути пізніше за початок.</span>}
          </fieldset>
        );
      })}
      <Field label="Примітка" opt>
        {(id) => <div className="ab-input ab-input--area"><textarea id={id} maxLength={MAX.text} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Наприклад: група прийшла на годину пізніше" /></div>}
      </Field>
      <ErrorNotice error={m.error} />
    </Dialog>
  );
}

const MAX_DATES = 26;

export function RepeatDialog({ b, onClose }: { b: S['BookingDetail']; onClose: () => void }) {
  const inv = useInvalidate();
  const nav = useNavigate();
  const me = useMe();
  const day0 = isoDate(b.slots[0].start_at);
  const today = nowKyiv().toISODate()!;
  const last = nowKyiv().plus({ years: 2 }).toISODate()!;
  /** Наступний раз — за тиждень від останньої дати, а для минулого заходу — у той самий день тижня, що ще попереду. */
  const next = (from: string) => { let d = DateTime.fromISO(from, { zone: ZONE }).plus({ weeks: 1 }); while (d.toISODate()! < today) d = d.plus({ weeks: 1 }); return d.toISODate()!; };
  const [dates, setDates] = useState<string[]>([next(day0)]);
  const [results, setResults] = useState<S['RepeatResult'][] | null>(null);
  const list = [...new Set(dates.filter(Boolean))].sort();
  // відповідь перевірки дійсна лише для тих дат, про які питали: поки вона йшла, перелік могли змінити
  const [answer, setAnswer] = useState<{ dates: string; results: S['RepeatResult'][] } | null>(null);
  const checked = answer?.dates === list.join() ? answer.results : null;
  const wrong = list.some((d) => d < today || d > last || d === day0);
  const body = (preview: boolean) => ({ params: { path: { id: b.id } }, body: { dates: list, preview, submit: true } });
  const check = useMutation({ mutationFn: async () => { const asked = list.join(); return { dates: asked, results: (await call(api.POST('/bookings/{id}/repeat', body(true)))).results }; }, onSuccess: setAnswer });
  const once = useOnce();
  const make = useMutation({
    mutationFn: () => call(api.POST('/bookings/{id}/repeat', body(false))),
    onSuccess: (r) => { inv(); setResults(r.results); announce(`Створено заявок: ${r.results.length}`); },
  });
  const copy = useMutation({ mutationFn: () => call(api.POST('/bookings/{id}/copy', { params: { path: { id: b.id } } })), onSuccess: (n) => { inv(); nav(`/bookings/${n.id}/edit`); } });
  const blocked = checked?.filter((r) => r.problems.some((p) => p.level === 'block')).length ?? 0;
  if (results) return (
    <Dialog open title="Повтори створено" onClose={onClose} footer={<Btn onClick={onClose}>Закрити</Btn>}>
      <ul className="plain-list">
        {results.map((r) => <li key={r.date}>{weekdayDm(toIso(r.date, '12:00'))}: <Link to={`/bookings/${r.booking_id}`}>{r.number}</Link>, {(STATUS[r.status as keyof typeof STATUS] ?? '').toLowerCase()}{r.status === 'draft' && ' — змініть зал чи час і надішліть'}</li>)}
      </ul>
    </Dialog>
  );
  return (
    <Dialog open title="Повторити захід" onClose={onClose}
      footer={<>
        <Btn onClick={onClose}>Закрити</Btn>
        {checked ? <Btn kind="primary" busy={make.isPending} onClick={() => once(() => make.mutateAsync())}>Створити {list.length} {plural(list.length, 'заявку', 'заявки', 'заявок')}</Btn>
          : <Btn kind="primary" busy={check.isPending} disabled={!list.length || wrong} onClick={() => check.mutate()}>Перевірити дати</Btn>}
      </>}>
      <p>{quote(b.title)}: на кожну дату буде окрема заявка з тим самим залом, часом і послугами.{can(me.data, 'booking.approve') ? '' : ' Кожна піде звичайним шляхом погодження.'}</p>
      <div className="stack stack--tight">
        {dates.map((d, i) => (
          <div className="row gap-2" key={i}>
            <label className="ab-input field-narrow"><span className="sr-only">Дата повтору {i + 1}</span><input type="date" min={today} max={last} value={d} onChange={(e) => setDates(dates.map((x, k) => (k === i ? e.target.value : x)))} /></label>
            {dates.length > 1 && <button type="button" className="ab-iconbtn" aria-label={`Прибрати дату ${i + 1}`} onClick={() => setDates(dates.filter((_, k) => k !== i))}><Icon name="x" size="sm" /></button>}
          </div>
        ))}
        {dates.length < MAX_DATES && <div><Btn size="sm" kind="ghost" icon="plus" onClick={() => setDates([...dates, next(dates.filter(Boolean).sort().at(-1) ?? day0)])}>Ще через тиждень</Btn></div>}
      </div>
      {wrong && <span className="ab-error"><Icon name="x-circle" size="sm" />Дати мають бути від сьогодні, у межах двох років і не в день самого заходу.</span>}
      {checked && (
        <ul className="repeat-check" aria-live="polite">
          {checked.map((r) => {
            const block = r.problems.some((p) => p.level === 'block');
            return (
              <li key={r.date}>
                <b>{weekdayDm(toIso(r.date, '12:00'))}</b> <Badge tone={block ? 'danger' : r.problems.length ? 'warning' : 'success'}>{block ? 'Не вийде' : r.problems.length ? 'Є зауваження' : 'Вільно'}</Badge>
                {r.problems.length > 0 && <ul className="plain-list small">{r.problems.map((p, i) => <li key={i}>{p.message}</li>)}</ul>}
              </li>
            );
          })}
        </ul>
      )}
      {blocked > 0 && <Notice tone="warning">{blocked === list.length ? 'Жодну дату' : `Дат: ${blocked}`} не можна надіслати одразу: {blocked === 1 ? 'така заявка лишиться чернеткою' : 'такі заявки лишаться чернетками'}, де можна змінити зал чи час.</Notice>}
      <p className="small muted">Потрібно щось змінити перед надсиланням? <button type="button" className="linklike" disabled={copy.isPending} onClick={() => once(() => copy.mutateAsync())}>Створити копію-чернетку</button></p>
      <ErrorNotice error={check.error ?? make.error ?? copy.error} />
    </Dialog>
  );
}
