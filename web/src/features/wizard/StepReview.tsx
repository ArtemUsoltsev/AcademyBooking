/** Крок 4 майстра: перевірка перед надсиланням і згорнуті попередні кроки. */
import { type ReactNode } from 'react';
import { DateTime } from 'luxon';
import { type S } from '../../api/client';
import { useWorkdays } from '../../lib/workdays';
import { useSettings } from '../actions';
import { itemQty } from '../BookingLine';
import { hm, nowKyiv, people, quote, toIso, until, weekdayDm } from '../../lib/format';
import { Btn, Field, Icon, Notice, Panel, Skeleton } from '../../ui/ui';
import { MAX } from '../../lib/limits';
import { ANY_ROOM, roomLabel, itemId, daysOf, type Form, STEPS, lastDay, goodDate, stepOfCode } from './form';

export function StepReview({ form, upd, refd, rooms, admin, mode, check, isBlock, checking, reason, setReason, onFix }: {
  form: Form; upd: (p: Partial<Form>) => void; refd: S['Reference']; rooms: S['Room'][]; admin: boolean; mode: string; check?: S['CheckResult']; isBlock: (v: S['Violation']) => boolean; checking: boolean;
  reason: string; setReason: (s: string) => void; onFix: (step: number) => void;
}) {
  const settings = useSettings();
  const work = useWorkdays();
  // «Зал підбере адміністратор» — вибір людини, а не ризик: показуємо його у підсумку, без жовтого трикутника.
  const v = (check?.violations ?? []).filter((x) => x.code !== 'ALTERNATIVES' && !(x.code === 'ROOM_UNASSIGNED' && x.level !== 'block' && form.slots[x.slot_index ?? 0]?.room_id === ANY_ROOM));
  const blocks = v.filter(isBlock);
  const warns = v.filter((x) => !isBlock(x));
  const items = Object.entries(form.items).map(([key, s]) => ({ key, i: refd.service_items.find((x) => x.id === itemId(key)), s }));
  const many = daysOf(form.slots).length > 1;
  const dayText = (day: string) => weekdayDm(toIso(day, '12:00'));
  const external = refd.companies.find((c) => c.id === form.company_id)?.kind === 'external';
  const zoneName = (id: string) => refd.catering_zones?.find((z) => z.id === id)?.name;
  const setTime = (index: number, t: string) => { const key = Object.keys(form.items)[index]; const cur = form.items[key]; if (cur) upd({ items: { ...form.items, [key]: { ...cur, time: t } } }); };
  const fixSteps = [...new Set(blocks.map((b) => stepOfCode(b.code)))].sort();
  return (
    <div className="wizard-body">
      <Panel title="Усе разом">
        <dl className="facts facts--wide">
          <div><dt>Захід</dt><dd>{form.title}{form.event_format && <span className="muted"> · {form.event_format}</span>}</dd></div>
          <div><dt>Компанія</dt><dd>{refd.companies.find((c) => c.id === form.company_id)?.name}</dd></div>
          <div><dt>Відповідальна особа</dt><dd>{form.resp_name}{form.resp_phone && `, ${form.resp_phone}`}</dd></div>
          <div><dt>Учасники і розстановка</dt><dd>{people(form.participants)} · {refd.layouts.find((l) => l.code === form.layout_type)?.name ?? 'розстановка як є'}{form.layout_note && ` · ${form.layout_note}`}</dd></div>
          <div><dt>Час і зал</dt><dd><ul className="plain-list">{form.slots.map((s, i) => <li key={i} className="ab-num">{DateTime.fromISO(s.date).setLocale('uk').toFormat('ccc dd.MM')}, {s.start}–{s.end} · {roomLabel(rooms, s.room_id)}</li>)}</ul></dd></div>
          <div><dt>Техніка</dt><dd>{Object.entries(form.equipment).filter(([, q]) => q).map(([id, q]) => { const n = refd.equipment_types.find((t) => t.id === id)?.name ?? ''; return q > 1 ? `${n}, ${q} шт.` : n; }).join('; ') || 'не потрібна'}</dd></div>
          <div><dt>Послуги</dt><dd>{items.length ? <ul className="plain-list">{items.map(({ key, i, s }) => (
            <li key={key}>{itemQty(i?.name, s.quantity, i?.unit ?? null)}{many && s.time && `, ${dayText(s.day && daysOf(form.slots).includes(s.day) ? s.day : daysOf(form.slots)[0])}`}{s.time && `, о ${s.time}`}{i?.meal_kind && `, ${s.zone ? zoneName(s.zone) : 'зона за кількістю учасників'}`}</li>
          ))}</ul> : 'не потрібні'}</dd></div>
          {form.buffer !== 0 && <div><dt>Підготовка залу</dt><dd>{form.buffer > 0 ? 'ще' : 'менше на'} {Math.abs(form.buffer)} хв{form.buffer_reason && ` · ${form.buffer_reason}`}</dd></div>}
          {form.dietary_notes && <div><dt>Харчові обмеження</dt><dd>{form.dietary_notes}</dd></div>}
          {form.notes && <div><dt>Коментар</dt><dd>{form.notes}</dd></div>}
        </dl>
      </Panel>

      {checking && !check && <Skeleton rows={2} />}
      {blocks.length > 0 && (
        <div id="review-blocks">
          <Notice tone="danger" title="Так забронювати не вийде">
            <ul className="plain-list">{blocks.map((b, i) => (
              <li key={i}>
                {b.message}
                {b.item_index != null && !!b.alternatives?.times?.length && (
                  <span className="svc-meal__times">
                    {b.alternatives.times.map((t) => <Btn key={t.start_at} size="sm" onClick={() => setTime(b.item_index!, hm(t.start_at))}>Поставити {hm(t.start_at)}</Btn>)}
                  </span>
                )}
              </li>
            ))}</ul>
            <span className="row gap-2 wrap mt-2">
              {fixSteps.map((n) => <Btn key={n} size="sm" icon="chevron-left" onClick={() => onFix(n)}>Виправити на кроці «{STEPS[n]}»</Btn>)}
            </span>
          </Notice>
        </div>
      )}
      {warns.length > 0 && (
        <Notice tone="warning" title="Зверніть увагу">
          <ul className="plain-list">{warns.map((b, i) => <li key={i}>{b.message}</li>)}</ul>
        </Notice>
      )}

      {!!check?.similar?.length && (
        <Notice tone="info" title="На цей час у вашого бізнесу вже є захід">
          {check.similar.map((x) => `${quote(x.title)} (${x.number})`).join(', ')}. Перевірте, чи це не та сама подія.
        </Notice>
      )}

      {mode === 'change' ? (
        <Panel title="Що змінюється і чому">
          <Field label="Причина зміни" opt hint="Адміністратор побачить її разом зі змінами.">
            {(id) => <div className="ab-input ab-input--area"><textarea id={id} maxLength={MAX.text} value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
          </Field>
        </Panel>
      ) : mode === 'edit' && admin ? (
        <Panel title="Що сказати замовнику">
          <Field label="Причина зміни" opt hint="Замовник побачить її в листі про зміну заявки.">
            {(id) => <div className="ab-input ab-input--area"><textarea id={id} maxLength={MAX.text} value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
          </Field>
        </Panel>
      ) : mode !== 'edit' && check && blocks.length === 0 && (
        <NextBlock check={check} admin={admin} hold={form.hold} external={external} />
      )}

      {admin && mode !== 'edit' && mode !== 'change' && (
        <Panel title="Резерв">
          <label className="ab-switch">
            <input type="checkbox" checked={form.hold} onChange={(e) => upd({ hold: e.target.checked, hold_until: form.hold_until || work.add(nowKyiv(), settings.data?.hold_default_working_days ?? 5).toISODate()! })} />
            Поставити резерв замість погодження
          </label>
          {form.hold && (
            <Field label="Резерв до" hint="Діє до 18:00 цього дня, але не довше, ніж до початку заходу. Служби не отримають запитів, доки резерв не підтвердите.">
              {(id) => <div className="ab-input field-narrow"><input id={id} type="date" min={nowKyiv().toISODate()!} max={daysOf(form.slots)[0] ?? lastDay()} value={form.hold_until} onChange={(e) => upd({ hold_until: e.target.value })} /></div>}
            </Field>
          )}
        </Panel>
      )}
    </div>
  );
}

function NextBlock({ check, admin, hold, external }: { check: S['CheckResult']; admin: boolean; hold: boolean; external: boolean }) {
  const o = check.outcome;
  let h: string, p: ReactNode;
  if (admin && hold) { h = 'Зал буде в резерві'; p = 'Служби отримають запити, коли ви підтвердите резерв.'; }
  else if (o.outcome === 'confirmed') { h = 'Буде погоджено одразу'; p = 'Ви бронюєте як адміністратор. Служби отримають запити у свій строк.'; }
  else if (o.outcome === 'auto_confirmed') { h = 'Буде погоджено одразу, без адміністратора'; p = 'Для цього залу або для вас діє правило «без погодження». Адміністратор отримає сповіщення до відома.'; }
  else { h = 'Піде на погодження'; p = <>Адміністратор відповість <b>{until(o.respond_by)}</b>{external ? '. Заходи зовнішніх клієнтів завжди погоджують вручну.' : '. Ви отримаєте сповіщення і лист.'}</>; }
  return (
    <div className="ab-next">
      <span className="ab-next__mark"><Icon name={o.outcome === 'pending' && !(admin && hold) ? 'hourglass' : 'check'} /></span>
      <div><h3>{h}</h3><p>{p}</p></div>
    </div>
  );
}

/** Пройдені кроки згортаються в рядок з кнопкою «Змінити». */
export function Summaries({ form, refd, rooms, upto, onEdit }: { form: Form; refd: S['Reference']; rooms: S['Room'][]; upto: number; onEdit: (n: number) => void }) {
  if (upto === 3) return null;
  const rows: [string, string][] = [
    ['Захід і люди', `${form.title || 'без назви'} · ${people(form.participants)} · ${refd.companies.find((c) => c.id === form.company_id)?.short_name ?? ''}`],
    ['Коли і де', form.slots.filter((s) => goodDate(s.date)).map((s) => `${DateTime.fromISO(s.date).toFormat('dd.MM')} ${s.start}–${s.end} ${roomLabel(rooms, s.room_id)}`).join('; ')],
  ];
  return (
    <div className="summaries">
      {rows.slice(0, upto).map(([k, v], i) => (
        <div className="ab-summary" key={k}><b>{k}</b><span>{v}</span><Btn size="sm" kind="ghost" aria-label={`Змінити: ${k}`} onClick={() => onEdit(i)}>Змінити</Btn></div>
      ))}
    </div>
  );
}
