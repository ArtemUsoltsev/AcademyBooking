/** Крок 1 майстра: захід і люди. */
import { useState } from 'react';
import { type S } from '../../api/client';
import { Field, Icon, Panel, Stepper, cx } from '../../ui/ui';
import { MAX, MAX_PEOPLE } from '../../lib/limits';
import { type Form } from './form';

export function StepEvent({ form, upd, refd, me, admin, errs }: { form: Form; upd: (p: Partial<Form>) => void; refd: S['Reference']; me: S['Me']; admin: boolean; errs: Record<string, string | null> }) {
  const [clipped, setClipped] = useState(false);
  return (
    <div className="wizard-body">
      <Panel title="Захід">
        <div className="form-grid">
          <Field label="Назва заходу" req error={errs.title} className="span-2" hint={form.title.length >= MAX.title ? `Це найбільша довжина назви, ${MAX.title} знаків. Подробиці — у коментарі для адміністратора.` : undefined}>
            {(id) => <div className={cx('ab-input', errs.title && 'ab-input--invalid')}><input id={id} name="title" value={form.title} maxLength={MAX.title} onChange={(e) => upd({ title: e.target.value })} placeholder="Наприклад: Тренінг «Ефективні переговори»" /></div>}
          </Field>
          <Field label="Формат" req error={errs.format}>
            {(id) => (
              <div className={cx('ab-input', errs.format && 'ab-input--invalid')}><select id={id} name="event_format" value={form.event_format} onChange={(e) => upd({ event_format: e.target.value })}>
                <option value="">Оберіть</option>
                {[...refd.event_formats, ...(form.event_format && !refd.event_formats.includes(form.event_format) ? [form.event_format] : [])].map((f) => <option key={f}>{f}</option>)}
              </select><Icon name="chevron-down" size="sm" /></div>
            )}
          </Field>
          {admin ? (
            <Field label="Компанія" req error={errs.company} hint="Для зовнішніх клієнтів бронює лише адміністратор, і такі заявки завжди погоджують вручну.">
              {(id) => (
                <div className={cx('ab-input', errs.company && 'ab-input--invalid')}><select id={id} name="company" value={form.company_id} onChange={(e) => {
                  const own = form.resp_name === me.user.full_name && form.resp_email === (me.user.email ?? '');
                  const outside = refd.companies.find((c) => c.id === e.target.value)?.kind === 'external';
                  // за захід зовнішнього клієнта відповідає його людина, а не адміністратор, який заповнює заявку
                  upd({ company_id: e.target.value, ...(outside && own ? { resp_name: '', resp_email: '', resp_phone: '' } : {}) });
                }}>
                  <option value="">Оберіть компанію</option>
                  <optgroup label="Бізнеси ДТЕК">{refd.companies.filter((c) => c.kind !== 'external' && c.is_active !== false).map((c) => <option key={c.id} value={c.id}>{c.short_name ?? c.name}</option>)}</optgroup>
                  <optgroup label="Ключові клієнти">{refd.companies.filter((c) => c.kind === 'external' && c.segment === 'key' && c.is_active !== false).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                  <optgroup label="Інші клієнти">{refd.companies.filter((c) => c.kind === 'external' && c.segment !== 'key' && c.is_active !== false).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                </select><Icon name="chevron-down" size="sm" /></div>
              )}
            </Field>
          ) : (
            <Field label="Компанія" hint="З вашого профілю">
              {(id) => <div className="ab-input ab-input--disabled"><input id={id} value={me.user.company?.short_name ?? me.user.company?.name ?? ''} readOnly /></div>}
            </Field>
          )}
        </div>
      </Panel>
      <Panel title="Відповідальна особа на місці">
        <div className="form-grid form-grid--3">
          <Field label="Ім'я" req error={errs.resp}>
            {(id) => <div className={cx('ab-input', errs.resp && 'ab-input--invalid')}><input id={id} name="name" maxLength={MAX.person} value={form.resp_name} onChange={(e) => upd({ resp_name: e.target.value })} autoComplete="name" /></div>}
          </Field>
          <Field label="Телефон" error={errs.phone} hint="Його побачать служби в день заходу">
            {(id) => <div className={cx('ab-input', errs.phone && 'ab-input--invalid')}><Icon name="phone" size="sm" /><input id={id} name="tel" type="tel" maxLength={MAX.phone} value={form.resp_phone} onChange={(e) => upd({ resp_phone: e.target.value })} placeholder="+380" autoComplete="tel" /></div>}
          </Field>
          <Field label="Пошта" opt error={errs.email}>
            {(id) => <div className={cx('ab-input', errs.email && 'ab-input--invalid')}><input id={id} name="email" type="email" maxLength={MAX.person} value={form.resp_email} onChange={(e) => upd({ resp_email: e.target.value })} autoComplete="email" /></div>}
          </Field>
        </div>
      </Panel>
      <Panel title="Учасники, розстановка, техніка">
        <div className="form-grid">
          <Field label="Кількість учасників" req error={errs.participants} hint={clipped ? `Найбільше — ${MAX_PEOPLE}. Якщо учасників більше, напишіть про це адміністратору в коментарі.` : undefined}>
            {(id) => (
              <div className={cx('ab-input field-narrow', errs.participants && 'ab-input--invalid')}>
                <input id={id} name="participants" inputMode="numeric" value={form.participants || ''}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, '')) || 0; setClipped(n > MAX_PEOPLE); upd({ participants: Math.min(MAX_PEOPLE, n) }); }} />
              </div>
            )}
          </Field>
          <div className="ab-field span-2">
            <span className="ab-label" id="layout-l">Розстановка</span>
            <div className="ab-choices" role="group" aria-labelledby="layout-l">
              <button type="button" className="ab-choice" aria-pressed={!form.layout_type} onClick={() => upd({ layout_type: '' })}>Як є в залі</button>
              {refd.layouts.map((l) => (
                <button key={l.code} type="button" className="ab-choice" aria-pressed={form.layout_type === l.code} onClick={() => upd({ layout_type: l.code! })}>{l.name}</button>
              ))}
            </div>
            <span className="ab-hint">Місткість залу залежить від розстановки: перевіримо на наступному кроці.</span>
          </div>
          {form.layout_type && (
            <Field label="Побажання до розстановки" opt className="span-2">
              {(id) => <div className="ab-input"><input id={id} maxLength={MAX.text} value={form.layout_note} onChange={(e) => upd({ layout_note: e.target.value })} placeholder="Наприклад: стіл спікера ліворуч від екрана" /></div>}
            </Field>
          )}
          <div className="ab-field span-2">
            <span className="ab-label" id="eq-l">Техніка</span>
            <div className="ab-choices" role="group" aria-labelledby="eq-l">
              {refd.equipment_types.map((t) => {
                const q = form.equipment[t.id!] ?? 0;
                return (
                  <span key={t.id} className="eq-choice">
                    <button type="button" className="ab-choice" aria-pressed={q > 0} onClick={() => upd({ equipment: { ...form.equipment, [t.id!]: q > 0 ? 0 : 1 } })}>{t.name}</button>
                    {q > 0 && t.is_portable && <Stepper label={`${t.name}, кількість`} value={q} min={1} max={10} onChange={(n) => upd({ equipment: { ...form.equipment, [t.id!]: n } })} />}
                  </span>
                );
              })}
            </div>
            <span className="ab-hint">Якщо в залі техніка в ремонті, ви побачите попередження до надсилання.</span>
          </div>
          <Field label="Коментар для адміністратора" opt className="span-2">
            {(id) => <div className="ab-input ab-input--area"><textarea id={id} name="notes" maxLength={MAX.text} value={form.notes} onChange={(e) => upd({ notes: e.target.value })} /></div>}
          </Field>
        </div>
      </Panel>
    </div>
  );
}
