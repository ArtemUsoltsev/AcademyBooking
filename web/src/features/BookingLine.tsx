/** Рядок заявки в черзі й списках: хто, що, коли, де, скільки людей, на що чекаємо, ризики. */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { S } from '../api/client';
import { datesOf, hm, isoDate, isPast, people, relative } from '../lib/format';

/** Ризики, які розв'язує «Розміщення дня» */
const PLACE = ['OVERLAP', 'RELATED_BUSY', 'ROOM_UNASSIGNED', 'SHARED_LIMIT', 'CAPACITY_EXCEEDED'];
import { Icon, StatusBadge } from '../ui/ui';

export function slotLine(b: Pick<S['BookingSummary'], 'slots'>) {
  const s = b.slots;
  if (!s.length) return 'час не обрано';
  const rooms = [...new Set(s.map((x) => x.room_name))].join(', ');
  return `${datesOf(s)} · ${hm(s[0].start_at)}–${hm(s[s.length - 1].end_at)} · ${rooms}`;
}

/** Чого чекає заявка — людською мовою (DESIGN.md: статус з очікуванням). */
export function waitingFor(b: S['BookingSummary']) {
  if (b.status === 'pending' && b.respond_by)
    return isPast(b.respond_by)
      ? { tone: 'danger' as const, text: `Відповідь прострочено: мали відповісти ${relative(b.respond_by)}` }
      : { tone: 'plain' as const, text: `Адміністратор відповість до ${relative(b.respond_by)}` };
  if (b.status === 'tentative' && b.needs_review) return { tone: 'warning' as const, text: 'Резерв сплив: підтвердіть, продовжте або зніміть' };
  if (b.status === 'tentative' && b.hold_until) return { tone: 'plain' as const, text: `Резерв спливає ${relative(b.hold_until)}` };
  if (b.status === 'confirmed' && b.auto_approved) return { tone: 'plain' as const, text: 'Підтверджено автоматично за правилом' };
  if (b.status === 'cancelled' && b.is_late_cancellation) return { tone: 'danger' as const, text: 'Пізнє скасування' };
  return null;
}

export function BookingLine({ b, actions, showStatus = true }: { b: S['BookingSummary']; actions?: ReactNode; showStatus?: boolean }) {
  const w = waitingFor(b);
  return (
    <article className="bline">
      <div className="bline__main">
        <div className="bline__title">
          <Link to={`/bookings/${b.id}`}>{b.title}</Link>
          {showStatus && <StatusBadge b={b} />}
          {b.event_kind === 'external' && <span className="ab-badge ab-badge--plain">Зовнішній</span>}
        </div>
        <div className="bline__meta">
          <span>{b.company?.short_name ?? b.company?.name ?? '—'}</span>
          <span className="ab-num">{slotLine(b)}</span>
          <span>{people(b.participants)}</span>
          <span className="muted ab-num">{b.number}</span>
        </div>
        {w && <div className={`bline__wait bline__wait--${w.tone}`}><Icon name={w.tone === 'plain' ? 'clock' : 'warning'} size="sm" />{w.text}</div>}
        {!!b.risks?.length && (
          <ul className="bline__risks">
            {b.risks.map((r, i) => (
              <li key={i} data-level={r.level}><Icon name={r.level === 'block' ? 'x-circle' : 'warning'} size="sm" />{r.message}</li>
            ))}
            {b.risks.some((r) => PLACE.includes(r.code ?? '')) && b.slots?.[0]?.start_at && (
              <li className="bline__place"><Link to={`/placement?date=${isoDate(b.slots[0].start_at)}`}>Розвести заходи в розміщенні дня</Link></li>
            )}
          </ul>
        )}
      </div>
      {actions && <div className="bline__actions">{actions}</div>}
    </article>
  );
}
