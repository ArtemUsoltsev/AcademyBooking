/**
 * Базові компоненти. Кожен — тонка обгортка над класом з design/components.css,
 * тож ІТ на іншому стеку бере той самий CSS і переписує лише розмітку.
 */
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { S } from '../api/client';
import { ApiError } from '../api/client';
import { FIELD, STATUS } from '../lib/labels';
import { dm } from '../lib/format';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

export function Icon({ name, size, label }: { name: string; size?: 'sm' | 'lg'; label?: string }) {
  return (
    <svg className={cx('ab-icon', size && `ab-icon--${size}`)} aria-hidden={label ? undefined : true} role={label ? 'img' : undefined} aria-label={label}>
      <use href={`#i-${name}`} />
    </svg>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: 'primary' | 'dark' | 'ghost' | 'danger';
  size?: 'sm' | 'lg';
  icon?: string;
  busy?: boolean;
};
export function Btn({ kind, size, icon, busy, className, children, type = 'button', ...rest }: BtnProps) {
  return (
    <button type={type} className={cx('ab-btn', kind && `ab-btn--${kind}`, size && `ab-btn--${size}`, className)} aria-busy={busy || undefined} disabled={busy || rest.disabled} {...rest}>
      {icon && <Icon name={icon} size="sm" />}
      {children}
    </button>
  );
}

export function StatusBadge({ b }: { b: Pick<S['BookingSummary'], 'status' | 'hold_until' | 'needs_review'> }) {
  if (b.needs_review && b.status === 'tentative')
    return <span className="ab-badge ab-badge--warning"><Icon name="hourglass" />Резерв сплив</span>;
  const text = b.status === 'tentative' && b.hold_until ? `Резерв до ${dm(b.hold_until)}` : STATUS[b.status];
  return <span className={`ab-badge ab-badge--${b.status}`}>{text}</span>;
}

export function Badge({ tone, icon, children }: { tone?: 'success' | 'warning' | 'danger' | 'brand' | 'plain'; icon?: string; children: ReactNode }) {
  return <span className={cx('ab-badge', tone && `ab-badge--${tone}`)}>{icon && <Icon name={icon} />}{children}</span>;
}

export function Notice({ tone = 'info', icon, title, children, action }: { tone?: 'info' | 'warning' | 'danger' | 'success'; icon?: string; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const ic = icon ?? { info: 'info', warning: 'warning', danger: 'x-circle', success: 'check-circle' }[tone];
  return (
    <div className={`ab-notice ab-notice--${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <Icon name={ic} />
      <div className="ab-notice__body">{title && <b>{title}</b>}{children}</div>
      {action}
    </div>
  );
}

export function ErrorNotice({ error, title }: { error: unknown; title?: string }) {
  if (!error) return null;
  const msg = error instanceof ApiError ? apiMessage(error) : 'Щось пішло не так. Оновіть сторінку.';
  return <Notice tone="danger" title={title ?? 'Не вдалося виконати дію'}>{msg}</Notice>;
}

/** Помилка перевірки контракту — назвати поле людською мовою, а не шляхом у JSON. */
function apiMessage(e: ApiError) {
  if (e.code !== 'validation_error') return e.message;
  const errs = ((e.details as { errors?: { path?: string; params?: { missingProperty?: string } }[] } | undefined)?.errors) ?? [];
  const names = [...new Set(errs.map((x) => x.params?.missingProperty ?? x.path?.split('/').filter(Boolean)[0]).filter(Boolean).map((k) => FIELD[k!] ?? k))];
  return names.length ? `Перевірте поля: ${names.join(', ')}.` : e.message;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="ab-empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="skel-block" aria-busy="true" aria-label="Завантаження">
      {Array.from({ length: rows }, (_, i) => <span key={i} className="ab-skel" style={{ width: `${90 - (i % 3) * 18}%` }} />)}
    </div>
  );
}

export function Panel({ title, actions, children, className, flush }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cx('ab-panel', className)}>
      {(title || actions) && <div className="ab-panel__head">{typeof title === 'string' ? <h3>{title}</h3> : title}{actions}</div>}
      {flush ? children : <div className="ab-panel__body">{children}</div>}
    </section>
  );
}

export function PageHead({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p className="page-head__sub">{sub}</p>}
      </div>
      {actions && <div className="page-head__actions">{actions}</div>}
    </header>
  );
}

export function Field({ label, hint, error, req, opt, children, className }: { label: ReactNode; hint?: ReactNode; error?: string | null; req?: boolean; opt?: boolean; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={cx('ab-field', className)}>
      <label className="ab-label" htmlFor={id}>
        {label}
        {req && <span className="ab-req" aria-hidden>*</span>}
        {opt && <span className="ab-opt"> · необов'язково</span>}
      </label>
      {children(id)}
      {error ? <span className="ab-error"><Icon name="x-circle" size="sm" />{error}</span> : hint ? <span className="ab-hint">{hint}</span> : null}
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="ab-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { value: T; label: string; count?: number }[]; onChange: (v: T) => void }) {
  return (
    <div className="ab-tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.value} role="tab" className="ab-tab" aria-selected={t.value === value} onClick={() => onChange(t.value)}>
          {t.label}{t.count != null && <span className="ab-num">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ value, onChange, min = 0, max = 9999, label }: { value: number; onChange: (n: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="ab-stepper" role="group" aria-label={label}>
      <button type="button" aria-label="Менше" onClick={() => onChange(Math.max(min, value - 1))}><Icon name="minus" size="sm" /></button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label="Більше" onClick={() => onChange(Math.min(max, value + 1))}><Icon name="plus" size="sm" /></button>
    </div>
  );
}

/** Діалог лише для рішень, які треба захистити (скасувати, відхилити, очистити дані). Нативний <dialog>: фокус і Esc працюють самі. */
export function Dialog({ open, title, children, footer, onClose }: { open: boolean; title: string; children: ReactNode; footer: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="ab-dialog" onClose={onClose} aria-labelledby={`${title}-h`}>
      {open && (
        <>
          <div className="ab-dialog__head"><h3 id={`${title}-h`}>{title}</h3></div>
          <div className="ab-dialog__body">{children}</div>
          <div className="ab-dialog__foot">{footer}</div>
        </>
      )}
    </dialog>
  );
}

/** Рядок «ключ — значення» у картках. */
export function Facts({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="facts">
      {items.filter(([, v]) => v != null && v !== '' && v !== false).map(([k, v], i) => (
        <div key={i}><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}
