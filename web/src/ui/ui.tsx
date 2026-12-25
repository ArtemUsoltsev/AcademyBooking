/**
 * Базові компоненти. Кожен — тонка обгортка над класом з design/components.css,
 * тож ІТ на іншому стеку бере той самий CSS і переписує лише розмітку.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import type { S } from '../api/client';
import { ApiError } from '../api/client';
import { FIELD, STATUS } from '../lib/labels';
import { dm, isPast } from '../lib/format';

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
  ref?: Ref<HTMLButtonElement>;
};
/**
 * Зайнята кнопка лишається у фокусі: aria-disabled замість disabled, повторні натискання ігноруються.
 * З disabled браузер знімав фокус, і після дії клавіатура опинялась на початку сторінки (аудит 2026-12-21, a11y P1-5).
 */
export function Btn({ kind, size, icon, busy, className, children, type = 'button', onClick, autoFocus, ...rest }: BtnProps) {
  return (
    <button type={type} className={cx('ab-btn', kind && `ab-btn--${kind}`, size && `ab-btn--${size}`, className)} {...rest}
      autoFocus={autoFocus} data-autofocus={autoFocus || undefined} aria-busy={busy || undefined} aria-disabled={busy || undefined}
      onClick={(e) => { if (busy) { e.preventDefault(); return; } onClick?.(e); }}>
      {icon && <Icon name={icon} size="sm" />}
      {children}
    </button>
  );
}

export function StatusBadge({ b }: { b: Pick<S['BookingSummary'], 'status' | 'hold_until' | 'needs_review'> }) {
  if (b.needs_review && b.status === 'tentative')
    return <span className="ab-badge ab-badge--warning"><Icon name="hourglass" />Резерв сплив</span>;
  // резерв, що закінчився, а фонове завдання ще не позначило: «Резерв до вчора» збиває з пантелику
  if (b.status === 'tentative' && b.hold_until && isPast(b.hold_until)) return <span className="ab-badge ab-badge--warning"><Icon name="hourglass" />Резерв сплив</span>;
  const text = b.status === 'tentative' && b.hold_until ? `Резерв до ${dm(b.hold_until)}` : STATUS[b.status];
  return <span className={`ab-badge ab-badge--${b.status}`}>{text}</span>;
}

export function Badge({ tone, icon, children }: { tone?: 'success' | 'warning' | 'danger' | 'brand' | 'plain'; icon?: string; children: ReactNode }) {
  return <span className={cx('ab-badge', tone && `ab-badge--${tone}`)}>{icon && <Icon name={icon} />}{children}</span>;
}

/** `live` — оголосити читачеві екрана одразу: лише для того, що з'явилося у відповідь на дію, не для сталого тексту сторінки. */
export function Notice({ tone = 'info', icon, title, children, action, live }: { tone?: 'info' | 'warning' | 'danger' | 'success'; icon?: string; title?: ReactNode; children?: ReactNode; action?: ReactNode; live?: boolean }) {
  const ic = icon ?? { info: 'info', warning: 'warning', danger: 'x-circle', success: 'check-circle' }[tone];
  return (
    <div className={`ab-notice ab-notice--${tone}`} role={live ? 'alert' : tone === 'success' ? 'status' : undefined}>
      <Icon name={ic} />
      <div className="ab-notice__body">{title && <b>{title}</b>}{children}</div>
      {action}
    </div>
  );
}

export function ErrorNotice({ error, title }: { error: unknown; title?: string }) {
  if (!error) return null;
  const msg = error instanceof ApiError ? apiMessage(error) : 'Щось пішло не так. Оновіть сторінку.';
  return <Notice tone="danger" live title={title ?? 'Не вдалося виконати дію'}>{msg}</Notice>;
}

/** Дані не завантажились: пояснення й повтор. Порожній стан чи вічний скелет тут обманюють — людина думає, що даних немає. */
export function LoadError({ error, title = 'Дані не завантажились', onRetry, busy }: { error: unknown; title?: string; onRetry: () => void; busy?: boolean }) {
  if (!error) return null;
  return (
    <div className="stack stack--tight">
      <ErrorNotice error={error} title={title} />
      <div><Btn size="sm" icon="refresh" busy={busy} onClick={onRetry}>Спробувати ще раз</Btn></div>
    </div>
  );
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
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="skel-block" role="status" aria-busy="true" aria-label="Завантаження">
      {Array.from({ length: rows }, (_, i) => <span key={i} className="ab-skel" style={{ width: `${90 - (i % 3) * 18}%` }} />)}
    </div>
  );
}

export function Panel({ title, actions, children, className, flush }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cx('ab-panel', className)}>
      {(title || actions) && <div className="ab-panel__head">{typeof title === 'string' ? <h2>{title}</h2> : title}{actions}</div>}
      {flush ? children : <div className="ab-panel__body">{children}</div>}
    </section>
  );
}

/** Таблиця, що на вузькому екрані прокручується сама, а не зсуває сторінку. Коли є що прокручувати, досяжна з клавіатури. */
export function Table({ label, className, children, ...rest }: { label?: string; className?: string; children: ReactNode; 'aria-busy'?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setOver(el.scrollWidth > el.clientWidth + 1));
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="table-scroll" {...(over ? { tabIndex: 0, role: 'region', 'aria-label': label ?? 'Таблиця' } : {})}>
      <table className={cx('ab-table', className)} {...rest}>{children}</table>
    </div>
  );
}

const APP_TITLE = 'Бронювання залів · Академія ДТЕК';
/** Заголовок вкладки браузера за сторінкою: у вкладках, історії й закладках сторінки розрізняються. */
export function useDocTitle(t?: string | null) {
  useEffect(() => {
    if (!t) return;
    document.title = `${t} · ${APP_TITLE}`;
    return () => { document.title = APP_TITLE; };
  }, [t]);
}

/** `docTitle` — для вкладки браузера, коли `title` не рядок (наприклад, з позначкою статусу). */
export function PageHead({ title, sub, actions, docTitle }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; docTitle?: string }) {
  useDocTitle(docTitle ?? (typeof title === 'string' ? title : null));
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

/**
 * Поле з підписом. Поле з `id` із children(id) отримує aria-describedby на підказку чи помилку, aria-invalid і aria-required:
 * Field ставить їх сам після рендеру, тож розмітку полів на сторінках міняти не треба.
 */
export function Field({ label, hint, error, req, opt, children, className }: { label: ReactNode; hint?: ReactNode; error?: string | null; req?: boolean; opt?: boolean; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const noteId = `${id}-note`;
  const hasNote = !!error || !!hint;
  useLayoutEffect(() => {
    const el = box.current?.ownerDocument.getElementById(id);
    if (!el || !box.current?.contains(el)) return;
    const own = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((x) => x && x !== noteId);
    const desc = hasNote ? [...own, noteId] : own;
    if (desc.length) el.setAttribute('aria-describedby', desc.join(' ')); else el.removeAttribute('aria-describedby');
    if (error) { el.setAttribute('aria-invalid', 'true'); el.dataset.fieldInvalid = ''; }
    else if ('fieldInvalid' in el.dataset) { el.removeAttribute('aria-invalid'); delete el.dataset.fieldInvalid; }
    if (req) el.setAttribute('aria-required', 'true');
  });
  return (
    <div className={cx('ab-field', className)} ref={box}>
      <label className="ab-label" htmlFor={id}>
        {label}
        {req && <><span className="ab-req" aria-hidden>*</span><span className="sr-only"> (обов'язково)</span></>}
        {opt && <span className="ab-opt"> · необов'язково</span>}
      </label>
      {children(id)}
      {error ? <span className="ab-error" id={noteId}><Icon name="x-circle" size="sm" />{error}</span> : hint ? <span className="ab-hint" id={noteId}>{hint}</span> : null}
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

/** Після невдалого «Далі» / «Зберегти»: фокус і прокрутка до першого поля з помилкою. Викликати після рендеру помилок. */
export function focusFirstInvalid(root: ParentNode = document) {
  requestAnimationFrame(() => {
    const el = root.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center' });
  });
}

/**
 * Вкладки за шаблоном ARIA: Tab заходить лише на вибрану, стрілки, Home і End перемикають.
 * Якщо передати `id`, вкладки посилаються на <TabPanel tabsId={id}> через aria-controls.
 */
export function Tabs<T extends string>({ value, tabs, onChange, id, label }: { value: T; tabs: { value: T; label: string; count?: number }[]; onChange: (v: T) => unknown; id?: string; label?: string }) {
  // фокус іде за вибраною вкладкою: якщо перемикання відхилили (незбережені зміни), він лишається, де був
  const follow = useRef(false);
  useEffect(() => { if (follow.current) { follow.current = false; refs.current[cur]?.focus(); } }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // вибрана вкладка завжди на видноті: на телефоні ряд прокручується. Рухаємо лише сам ряд, не сторінку
  useEffect(() => {
    const el = refs.current[cur], row = el?.parentElement;
    if (el && row) row.scrollLeft = el.offsetLeft - row.offsetLeft - (row.clientWidth - el.offsetWidth) / 2;
  }, [value, tabs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = Math.max(0, tabs.findIndex((t) => t.value === value));
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = tabs.length;
    const j = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    follow.current = true;
    onChange(tabs[j].value);
  };
  return (
    <div className="ab-tabs" role="tablist" aria-label={label}>
      {tabs.map((t, i) => (
        <button key={t.value} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" className="ab-tab"
          id={id ? `${id}-tab-${t.value}` : undefined} aria-controls={id ? `${id}-panel` : undefined}
          aria-selected={t.value === value} tabIndex={i === cur ? 0 : -1}
          onKeyDown={(e) => onKey(e, i)} onClick={() => onChange(t.value)}>
          {t.label}{t.count != null && <span className="ab-num">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Вміст вибраної вкладки; `tabsId` — той самий `id`, що в <Tabs>. */
export function TabPanel({ tabsId, value, children, className }: { tabsId: string; value: string; children: ReactNode; className?: string }) {
  return <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-tab-${value}`} className={cx('stack', className)}>{children}</div>;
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
  const back = useRef<HTMLElement | null>(null); // звідки відкрили: сюди повернути фокус
  const hid = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      const from = document.activeElement as HTMLElement | null;
      d.showModal();
      // showModal ставить фокус на перше поле чи кнопку: віддаємо його тому, що позначено autoFocus
      d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
      back.current = from;
    }
    if (!open && d.open) d.close();
  }, [open]);
  // діалог можуть прибрати зі сторінки, не закривши: події close тоді немає, а фокус лишився б ніде
  useEffect(() => () => {
    if (back.current && document.contains(back.current) && (!document.activeElement || document.activeElement === document.body)) back.current.focus();
  }, []);
  // Enter в однорядковому полі — головна кнопка діалогу, як у звичайній формі
  const onEnter = (e: KeyboardEvent<HTMLDialogElement>) => {
    const t = e.target as HTMLElement;
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(t instanceof HTMLInputElement) || ['checkbox', 'radio', 'button'].includes(t.type)) return;
    e.preventDefault();
    ref.current?.querySelector<HTMLButtonElement>('.ab-dialog__foot .ab-btn--primary:not(:disabled), .ab-dialog__foot .ab-btn--danger:not(:disabled)')?.click();
  };
  return (
    <dialog ref={ref} className="ab-dialog" aria-labelledby={hid} onKeyDown={onEnter}
      onClose={() => { if (back.current && document.contains(back.current)) back.current.focus(); back.current = null; onClose(); }}>
      {open && (
        <>
          <div className="ab-dialog__head"><h2 id={hid}>{title}</h2></div>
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
