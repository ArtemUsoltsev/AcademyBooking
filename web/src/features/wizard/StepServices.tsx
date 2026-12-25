/** Крок 3 майстра: послуги, харчування, техніка служб. */
import { Fragment } from 'react';
import { DateTime } from 'luxon';
import { type S } from '../../api/client';
import { useWorkdays } from '../../lib/workdays';
import { ZONE, hm, nowKyiv, plural, toIso, weekdayDm } from '../../lib/format';
import { Btn, Field, Icon, Notice, Panel, Stepper, cx } from '../../ui/ui';
import { MAX } from '../../lib/limits';
import { type ItemSel, itemId, rowsOf, freeKey, daysOf, type Form, toMin, MEAL_TIMES, TIMES, NO_TIME } from './form';

export function StepServices({ form, upd, refd, rooms, check, errs }: { form: Form; upd: (p: Partial<Form>) => void; refd: S['Reference']; rooms: S['Room'][]; check?: S['CheckResult']; errs: Record<string, string> }) {
  const work = useWorkdays();
  const days = daysOf(form.slots);
  const first = days[0];
  const firstDay = DateTime.fromISO(first, { zone: ZONE });
  const firstSlot = form.slots.find((s) => s.date === first) ?? form.slots[0];
  const codes = new Set(form.slots.map((s) => rooms.find((r) => r.id === s.room_id)?.code));
  const active = refd.service_items.filter((i) => i.is_active !== false);
  const types = refd.service_types.filter((t) => t.is_auto !== false && active.some((i) => i.service_code === t.code));
  const setItem = (key: string, v: ItemSel | null) => { const items = { ...form.items }; if (v) items[key] = v; else delete items[key]; upd({ items }); };
  /** Увімкнути послугу: харчування — одразу на кожен день заходу, решту — раз. Вимкнути — прибрати всі її рядки. */
  const toggleItem = (id: string, on: boolean, base: ItemSel, perDay: boolean) => {
    const items = Object.fromEntries(Object.entries(form.items).filter(([k]) => itemId(k) !== id));
    if (on) for (const d of perDay ? days : days.slice(0, 1)) items[freeKey(items, id)] = { ...base, day: d === first ? '' : d };
    upd({ items });
  };
  /** Час першої подачі підставляємо в інші дні, де його ще не вказали. */
  const setTime = (key: string, time: string) => upd({ items: Object.fromEntries(Object.entries(form.items).map(([k, v]) => [k, k === key || (itemId(k) === itemId(key) && !v.time && slotOf(v).date !== slotOf(form.items[key]).date && mealFits(v, time)) ? { ...v, time } : v])) });
  const slotOf = (v: ItemSel) => form.slots.find((s) => s.date === (v.day && days.includes(v.day) ? v.day : first)) ?? form.slots[0];
  const mealFits = (v: ItemSel, time: string) => { const s = slotOf(v); return toMin(time) >= toMin(s.start) && toMin(time) < toMin(s.end); };
  const keys = Object.keys(form.items);
  const hasCatering = keys.some((k) => refd.service_items.find((i) => i.id === itemId(k))?.service_code === 'catering');
  const late = (check?.violations ?? []).filter((v) => v.code === 'SERVICE_LATE');
  const suggested = active.filter((i) => i.suggest_with?.some((eq) => (form.equipment[eq] ?? 0) > 0) && !form.items[i.id!]);
  // Час подачі кави чи обіду — у межах заходу: від початку до «кінець мінус тривалість». Обране раніше значення лишаємо в списку.
  const mealTimes = (dur: number, cur: string, slot = firstSlot) => {
    const a = slot ? toMin(slot.start) : 7 * 60, b = slot ? toMin(slot.end) - dur : 20 * 60;
    const inside = MEAL_TIMES.filter((t) => toMin(t) >= a && toMin(t) <= Math.max(a, b));
    return cur && !inside.includes(cur) ? [...inside, cur].sort() : inside;
  };
  return (
    <div className="wizard-body">
      <Notice tone="info" title="Служби отримають запит самі">
        Кожна служба отримає запит у свій строк: {refd.service_types.filter((t) => t.is_auto !== false && t.code !== 'after_hours').map((t) => `${t.name.toLowerCase()} — ${t.lead_working_days ? `за ${t.lead_working_days} ${plural(t.lead_working_days, 'робочий день', 'робочі дні', 'робочих днів')}` : 'перед заходом'}`).join(', ')}. Замовити чи змінити послугу без узгодження можна до строку, вказаного біля неї.
      </Notice>
      {suggested.length > 0 && (
        <Notice tone="info" title="До фліпчарту зазвичай беруть"
          action={<Btn size="sm" onClick={() => upd({ items: { ...form.items, ...Object.fromEntries(suggested.map((i) => [i.id!, { quantity: i.unit === 'per_person' ? form.participants : (form.equipment['eq-flipchart'] ?? 1), time: '', note: '', zone: '' }])) } })}>Додати</Btn>}>
          {suggested.map((i) => `${i.name}${i.pack_label ? ` (${i.pack_label})` : ''}`).join(', ')}
        </Notice>
      )}
      {types.map((t) => (
        <Panel key={t.code} title={t.name}>
          {t.code === 'catering' && <p className="muted small pad-b">Кава-паузу й обід подають у кафетерії 2 поверху (до 20 осіб) або в Дзен-саду. Дві групи в одній зоні одночасно не їдять — якщо час зайнятий, сервіс запропонує вільний.</p>}
          {active.filter((i) => i.service_code === t.code).map((i) => {
            const rows = rowsOf(form.items, i.id!);
            const sel = rows[0]?.[1];
            const lead = i.min_lead_working_days ?? t.lead_working_days ?? 0;
            const deadline = work.add(firstDay, -lead).set({ hour: 17 });
            const tooLate = lead > 0 && deadline < nowKyiv();
            const roomBlocked = i.room_codes?.length && ![...codes].some((c) => c && i.room_codes!.includes(c));
            const disabled = !sel && !!roomBlocked; // пізно — ще не заборона: сервер попередить, а служба відповість, чи встигає
            const qty = i.unit === 'per_person' ? form.participants : 1;
            const cid = `svc-${i.id}`;
            const timed = !NO_TIME.includes(t.code!);
            const dayed = timed && days.length > 1;
            return (
              <Fragment key={i.id}>
              <div className={cx('ab-service svc-line', disabled && 'ab-service--locked', sel && 'is-on')}>
                <input type="checkbox" id={cid} className="svc-check" checked={!!sel} disabled={disabled} aria-describedby={`${cid}-meta`}
                  onChange={(e) => toggleItem(i.id!, e.target.checked, { quantity: qty, time: i.meal_kind || !timed ? '' : firstSlot?.start ?? '', note: '', zone: '' }, !!i.meal_kind)} />
                <label className="ab-service__name" htmlFor={cid}>
                  <b>{i.name}</b>
                  <span id={`${cid}-meta`}>{i.unit === 'per_person' ? 'на учасника' : i.unit === 'per_hour' ? 'за годину' : i.pack_label ?? 'штук'}{i.meal_kind ? ` · ${i.duration_min} хв` : ''}{roomBlocked ? ` · лише: ${rooms.filter((r) => i.room_codes!.includes(r.code)).map((r) => r.name).join(', ')}` : ''}</span>
                </label>
                <span className={cx('ab-deadline', tooLate ? 'ab-deadline--past' : deadline.diff(nowKyiv(), 'days').days < 2 && 'ab-deadline--soon')}>
                  <Icon name="clock" size="sm" />
                  {tooLate ? `пізно: замовляють за ${lead} ${plural(lead, 'робочий день', 'робочі дні', 'робочих днів')}, служба може відмовити` : `${sel ? 'змінити' : 'замовити'} до ${deadline.toFormat('HH:mm, dd.MM')}`}
                </span>
              </div>
              {rows.map(([key, v]) => {
                const err = errs[key];
                const slot = slotOf(v);
                const where = dayed ? `, ${weekdayDm(toIso(slot.date, slot.start))}` : '';
                return (
                  <div className="svc-serve" key={key}>
                    <div className="svc-serve__row">
                      {dayed && (
                        <label className="ab-input svc-day"><span className="sr-only">{i.name}, день</span>
                          <select value={v.day && days.includes(v.day) ? v.day : first} onChange={(e) => setItem(key, { ...v, day: e.target.value === first ? '' : e.target.value })}>
                            {days.map((d) => <option key={d} value={d}>{weekdayDm(toIso(d, '12:00'))}</option>)}
                          </select><Icon name="chevron-down" size="sm" />
                        </label>
                      )}
                      {timed && (
                        <label className={cx('ab-input svc-time', err && 'ab-input--invalid')}><span className="sr-only">{i.name}{where}, час подачі</span><Icon name="clock" size="sm" />
                          <select value={v.time} onChange={(e) => setTime(key, e.target.value)} aria-invalid={!!err || undefined} aria-describedby={err ? `${cid}-${key}-err` : undefined} aria-required={!!i.meal_kind || undefined}>
                            {(i.meal_kind || !v.time) && <option value="">Час подачі</option>}
                            {(i.meal_kind ? mealTimes(i.duration_min ?? 30, v.time, slot) : TIMES).map((x) => <option key={x}>{x}</option>)}
                          </select>
                        </label>
                      )}
                      <Stepper label={`${i.name}${where}, кількість`} value={v.quantity} min={1} max={999} onChange={(n) => setItem(key, { ...v, quantity: n })} />
                      {rows.length > 1 && <button type="button" className="ab-iconbtn" aria-label={`Прибрати подачу: ${i.name}${where}${v.time ? ` о ${v.time}` : ''}`} onClick={() => { setItem(key, null); requestAnimationFrame(() => document.getElementById(cid)?.focus()); }}><Icon name="x" size="sm" /></button>}
                    </div>
                    {err && <span className="ab-error" id={`${cid}-${key}-err`}><Icon name="x-circle" size="sm" />{err}</span>}
                    {i.meal_kind && (
                      <MealPlace zones={refd.catering_zones ?? []} sel={v} people={v.quantity} onChange={(p) => setItem(key, { ...v, ...p })}
                        issues={(check?.violations ?? []).filter((x) => x.item_index === keys.indexOf(key) && x.code.startsWith('MEAL') && x.code !== 'MEAL_TIME_REQUIRED')} />
                    )}
                  </div>
                );
              })}
              {sel && timed && <div className="svc-more"><Btn size="sm" kind="ghost" icon="plus" onClick={() => { const used = rows.map(([, v]) => slotOf(v).date); const d = days.find((x) => !used.includes(x)) ?? first; setItem(freeKey(form.items, i.id!), { ...sel, time: i.meal_kind ? '' : form.slots.find((s) => s.date === d)?.start ?? '', day: d === first ? '' : d }); }}>{i.meal_kind ? 'Ще одна подача' : 'Ще раз у інший час'}</Btn></div>}
              </Fragment>
            );
          })}
        </Panel>
      ))}
      {hasCatering && (
        <Panel title="Харчування">
          <Field label="Харчові обмеження і побажання" opt hint="Наприклад: 3 вегетаріанські порції, без лактози. Без імен: пишіть кількість порцій.">
            {(id) => <div className="ab-input ab-input--area"><textarea id={id} maxLength={MAX.text} value={form.dietary_notes} onChange={(e) => upd({ dietary_notes: e.target.value })} /></div>}
          </Field>
        </Panel>
      )}
      {late.map((v, i) => <Notice key={i} tone="warning">{v.message}</Notice>)}
      <p className="muted small">Охорону й чергового на позаробочий час замовляє адміністратор.</p>
    </div>
  );
}

/** Де і як подаватимуть кава-паузу чи обід: зона (автоматично за кількістю людей) і конфлікти з іншими групами. */
function MealPlace({ zones, sel, people: n, onChange, issues }: { zones: S['CateringZone'][]; sel: ItemSel; people: number; onChange: (p: Partial<ItemSel>) => void; issues: S['Violation'][] }) {
  const sorted = [...zones].sort((a, b) => (a.capacity ?? 0) - (b.capacity ?? 0));
  const auto = sorted.find((z) => (z.capacity ?? 0) >= n) ?? sorted[sorted.length - 1];
  return (
    <div className="svc-meal">
      <label className="svc-meal__zone">
        <span className="muted small">Де подавати</span>
        <span className="ab-input"><select value={sel.zone} onChange={(e) => onChange({ zone: e.target.value })}>
          <option value="">{auto ? `${auto.name} — за кількістю учасників` : 'Автоматично'}</option>
          {sorted.map((z) => <option key={z.id} value={z.id} disabled={(z.capacity ?? 0) < n && z.id !== sorted[sorted.length - 1]?.id}>{z.name}, до {z.capacity} осіб</option>)}
        </select><Icon name="chevron-down" size="sm" /></span>
      </label>
      {issues.map((v, k) => (
        <Notice key={k} tone={v.level === 'block' ? 'danger' : 'warning'}>
          {v.message}
          {!!v.alternatives?.times?.length && (
            <span className="svc-meal__times">
              {v.alternatives.times.map((t) => <Btn key={t.start_at} size="sm" onClick={() => onChange({ time: hm(t.start_at) })}>Поставити {hm(t.start_at)}</Btn>)}
            </span>
          )}
        </Notice>
      ))}
    </div>
  );
}
