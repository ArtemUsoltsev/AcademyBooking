/** Рядок заявки в черзі й списках: хто, що, коли, де, скільки людей, на що чекаємо, ризики. */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { S } from '../api/client';
import { can, useMe } from '../api/queries';
import { datesOf, dm, hm, isoDate, isPast, people, plural, relative, until } from '../lib/format';
import { Icon, StatusBadge } from '../ui/ui';

/** Ризики, які розв'язує «Розміщення дня» */
const PLACE = ['OVERLAP', 'RELATED_BUSY', 'ROOM_UNASSIGNED', 'SHARED_LIMIT', 'SHARED_CAPACITY', 'CAPACITY_EXCEEDED'];
/** Скільки ризиків показувати одразу; решта — під «Ще N». */
const SHOWN = 2;

export function slotLine(b: Pick<S['BookingSummary'], 'slots'>) {
  const s = b.slots;
  if (!s.length) return 'час не обрано';
  const rooms = [...new Set(s.map((x) => x.room_name ?? 'зал підбере адміністратор'))].join(', ');
  // у днів різний час: «10:00–18:00» з початку першого й кінця останнього було б вигадкою
  const times = [...new Set(s.map((x) => `${hm(x.start_at)}–${hm(x.end_at)}`))];
  return `${datesOf(s)} · ${times.length > 2 ? `${times[0]} та інший час` : times.join(' і ')} · ${rooms}`;
}

/** Чого чекає заявка — людською мовою (DESIGN.md: статус з очікуванням). Позначка «Резерв сплив» уже є в бейджі, тут — що зробити. */
export function waitingFor(b: S['BookingSummary']) {
  if (b.question_open) return { tone: 'warning' as const, text: 'Адміністратор поставив питання: чекаємо відповіді замовника' };
  if (b.status === 'pending' && b.respond_by)
    return isPast(b.respond_by)
      ? { tone: 'danger' as const, text: `Відповідь прострочено: мали відповісти ${relative(b.respond_by)}` }
      : { tone: 'plain' as const, text: `Адміністратор відповість ${until(b.respond_by)}` };
  if (b.status === 'tentative' && b.needs_review) return { tone: 'warning' as const, text: 'Чекає рішення: підтвердіть, продовжте або скасуйте резерв' };
  if (b.status === 'tentative' && b.hold_until) return { tone: 'plain' as const, text: `Резерв спливає ${relative(b.hold_until)}` };
  if (b.status === 'confirmed' && b.auto_approved) return { tone: 'plain' as const, text: 'Погоджено автоматично за правилом' };
  if (b.status === 'cancelled' && b.is_late_cancellation) return { tone: 'danger' as const, text: 'Пізнє скасування' };
  return null;
}

type Risk = NonNullable<S['BookingSummary']['risks']>[number];

/**
 * Ризики для того, хто дивиться (тексти для замовника сервер формулює сам). Замовнику «зал не призначено» — не помилка,
 * а звичайний стан заявки «зал підбере адміністратор»: показуємо нейтрально. Блокувальні — першими.
 */
export function risksFor(risks: Risk[] | undefined, approver: boolean): (Risk & { info?: boolean })[] {
  const list = (risks ?? []).map((r) => (!approver && r.code === 'ROOM_UNASSIGNED' ? { ...r, level: 'warn' as const, info: true } : r));
  return [...list.filter((r) => r.level === 'block'), ...list.filter((r) => r.level !== 'block')];
}

export function BookingLine({ b, actions, showStatus = true }: { b: S['BookingSummary']; actions?: ReactNode; showStatus?: boolean }) {
  const me = useMe();
  const approver = can(me.data, 'booking.approve');
  const w = waitingFor(b);
  const risks = risksFor(b.risks, approver);
  const placeLink = approver && risks.some((r) => PLACE.includes(r.code ?? '')) && b.slots?.[0]?.start_at;
  const item = (r: (typeof risks)[number], i: number) => (
    <li key={i} data-level={r.info ? 'info' : r.level}><Icon name={r.info ? 'info' : r.level === 'block' ? 'x-circle' : 'warning'} size="sm" />{r.message}</li>
  );
  const rest = risks.length - SHOWN;
  return (
    <article className="bline">
      <div className="bline__main">
        <div className="bline__title">
          <Link to={`/bookings/${b.id}`}>{b.title}</Link>
          {showStatus && <StatusBadge b={b} />}
          {b.event_kind === 'external' && <span className="ab-badge ab-badge--plain">Зовнішній</span>}
        </div>
        <div className="bline__meta">
          <span>{b.company?.short_name ?? b.company?.name ?? 'компанію не вказано'}</span>
          <span className="ab-num">{slotLine(b)}</span>
          <span>{people(b.participants)}</span>
          <span className="muted ab-num">{b.number}</span>
        </div>
        {w && <div className={`bline__wait bline__wait--${w.tone}`}><Icon name={w.tone === 'plain' ? 'clock' : 'warning'} size="sm" />{w.text}</div>}
        {risks.length > 0 && (
          <>
            <ul className="bline__risks">{risks.slice(0, SHOWN).map(item)}</ul>
            {rest > 0 && (
              <details className="bline__more">
                <summary>Ще {rest} {plural(rest, 'попередження', 'попередження', 'попереджень')}</summary>
                <ul className="bline__risks">{risks.slice(SHOWN).map((r, i) => item(r, i + SHOWN))}</ul>
              </details>
            )}
          </>
        )}
        {placeLink && (
          <Link className="bline__place" to={`/placement?date=${isoDate(b.slots[0].start_at!)}`}>Розвести заходи в розміщенні дня</Link>
        )}
      </div>
      {actions && <div className="bline__actions">{actions}</div>}
    </article>
  );
}

/** Позиція з кількістю без «×» (правило власника): «Ручки, 25 шт.», «Кава-пауза на 34 учасники», «Позиція: 3». */
export function itemQty(name: string | undefined, q: number | null | undefined, unit?: string | null) {
  const n = name ?? 'позиція';
  if (!q) return n;
  if (unit === 'per_person') return `${n} на ${people(q)}`;
  if (unit === 'per_hour') return `${n}, ${q} год`;
  if (unit === undefined) return `${n}: ${q}`;
  return `${n}, ${q} шт.`;
}

/** «06.01 о 09:00», а для найближчих днів — «сьогодні о 09:00». */
export function when(iso?: string | null) {
  if (!iso) return '';
  const r = relative(iso);
  return /^(сьогодні|завтра|учора)/.test(r) ? r : `${dm(iso)} о ${hm(iso)}`;
}
