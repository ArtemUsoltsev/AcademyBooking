/**
 * Майстер заявки (docs/20-screens.md, 4.3): 1 Захід і люди → 2 Коли і де → 3 Послуги → 4 Перевірка.
 * Підказки «підходить / не підходить» рахуються з календаря для швидкості; рішення завжди за бекендом
 * (POST /availability/check перед кожним кроком і POST /bookings/{id}/submit).
 * Той самий майстер редагує чернетку, а для підтвердженої заявки формує запит на зміну.
 *
 * Крок живе в адресі (`?step=2`): «Назад» у браузері веде на попередній крок, а не з майстра.
 * Введене зберігається в sessionStorage, доки заявку не надіслано: перезавантаження сторінки його не губить.
 * Вихід зі зміненої форми (меню, посилання, закриття вкладки) питає, що робити з введеним.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, call, type S } from '../api/client';
import { useOnce } from '../lib/useOnce';
import { rebase } from '../lib/rebase';
import { wizardKey } from '../lib/wizardStore';
import { useWorkdays } from '../lib/workdays';
import { isAdminLike, useInvalidate, useMe, useReference, useRooms } from '../api/queries';
import { STATUS } from '../lib/labels';
import { at, badEmail, badPhone, nowKyiv, plural, toIso } from '../lib/format';
import { Btn, Dialog, Empty, ErrorNotice, Icon, LoadError, Notice, PageHead, Skeleton, focusFirstInvalid } from '../ui/ui';
import { announce } from '../ui/feedback';
import { itemId, type Form, STEPS, SAFE, goodDate, emptyForm, fromDetail, toInput, FORM_LABEL, fieldText, diffPatch } from '../features/wizard/form';
import { StepEvent } from '../features/wizard/StepEvent';
import { StepWhen } from '../features/wizard/StepWhen';
import { StepServices } from '../features/wizard/StepServices';
import { StepReview, Summaries } from '../features/wizard/StepReview';

/** Чернетка, яку вже створила невдала спроба надіслати: наступна спроба оновлює її, а не заводить ще одну. */
const draftKey = (storage: string) => `${storage}:draft`;
/** Ключ повтору: якщо зв'язок обірвався після створення, сервер на повторну спробу поверне ту саму чернетку. */
const requestKey = (storage: string) => `${storage}:key`;
const forget = (storage: string) => [storage, draftKey(storage), requestKey(storage)].forEach((k) => sessionStorage.removeItem(k));
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
/** Скільки часу після появи кроку жовта кнопка не приймає натискань: друге натискання подвійного дотику призначене ще попередньому кроку. */
const SETTLE_MS = 500;
/** Незбережене введення. Для наявної заявки — разом з тим, від чого людина почала: після перезавантаження видно, чи заявку відтоді змінили. */
type Stored = { form: Form; base: Form; version?: number; reason?: string };
function readStored(key: string): Stored | null {
  try { const v = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Stored | null; return v?.form ? v : null; } catch { return null; }
}

/** Що змінилось у заявці, поки людина заповнювала форму. */
type Merge = { fresh: S['BookingDetail']; theirs: Form; taken: (keyof Form)[]; clash: (keyof Form)[]; status: boolean };
const isStale = (e: unknown) => e instanceof ApiError && e.code === 'stale_version';

/** Окремий екземпляр на кожну заявку: інакше «Нова заявка» після зміни відкрилась би з чужими даними. */
export function EditBooking() {
  const { id } = useParams();
  return <NewBooking key={id} />;
}

export function NewBooking() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const me = useMe();
  const ref = useReference();
  const rooms = useRooms();
  const work = useWorkdays();
  const existing = useQuery({ queryKey: ['booking', id], queryFn: () => call(api.GET('/bookings/{id}', { params: { path: { id: id! } } })), enabled: !!id });
  const [form, setForm] = useState<Form | null>(null);
  const [base, setBase] = useState<string>('');
  const [booking, setBooking] = useState<S['BookingDetail']>(); // заявка, з якої почато форму; свіжішу приймає лише takeFresh
  const [merge, setMerge] = useState<Merge | null>(null);
  const [restored, setRestored] = useState(false);
  const leaving = useRef(false);
  useEffect(() => {
    if (form || !me.data || !rooms.data) return;
    if (id && !existing.data) return;
    const initial = id ? fromDetail(existing.data!) : emptyForm(me.data, sp, rooms.data, work.nearest(nowKyiv().plus({ days: 1 })).toISODate()!);
    const stored = readStored(wizardKey(me.data.user.id, id));
    setBase(JSON.stringify(initial));
    setBooking(existing.data);
    setRestored(!!stored && JSON.stringify(stored.form) !== JSON.stringify(initial));
    if (stored && existing.data && stored.version !== existing.data.version) {
      const r = rebase(stored.base, stored.form, initial);
      setForm(r.form);
      if (r.taken.length || r.clash.length) setMerge({ fresh: existing.data, theirs: initial, taken: r.taken, clash: r.clash, status: false });
    } else setForm(stored ? { ...initial, ...stored.form } : initial);
  }, [form, me.data, rooms.data, id, existing.data, sp]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Прийняти свіжу заявку: чужі зміни — у форму, свої лишаються. Повертає true, якщо людині є що переглянути. */
  const now = useRef({ form, base, booking }); // відповідь сервера приходить, коли людина вже могла дописати: зводимо з тим, що у формі зараз
  now.current = { form, base, booking };
  const takeFresh = (fresh: S['BookingDetail']) => {
    const { form, base, booking } = now.current;
    if (!form || !booking) return false;
    const theirs = fromDetail(fresh);
    const r = rebase(JSON.parse(base) as Form, form, theirs);
    const status = fresh.status !== booking.status;
    setBase(JSON.stringify(theirs)); setBooking(fresh); setForm(r.form);
    const differs = status || r.taken.length > 0 || r.clash.length > 0;
    if (differs) setMerge({ fresh, theirs, taken: r.taken, clash: r.clash, status });
    return differs;
  };
  // Екран сам довантажив нову версію (повернення на вкладку): показати зміни одразу, не чекаючи збереження.
  const latest = existing.data;
  useEffect(() => {
    if (latest && booking && latest.version > booking.version && !leaving.current) takeFresh(latest);
  }, [latest]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!me.data || !ref.data || !rooms.data || !form) {
    const error = existing.error ?? ref.error ?? rooms.error;
    return (
      <div className="page"><PageHead title={id ? 'Зміна заявки' : 'Нова заявка'} />
        {error ? <LoadError error={error} title="Форму не завантажено" onRetry={() => { void existing.refetch(); void ref.refetch(); void rooms.refetch(); }} /> : <Skeleton rows={8} />}
      </div>
    );
  }
  // закриту чи чужу заявку змінити не можна: пояснюємо одразу, а не після чотирьох кроків
  const canEdit = !booking || ['submit', 'edit', 'edit_safe_fields', 'change_request'].some((a) => booking.allowed_actions.includes(a as never));
  if (!canEdit) return (
    <div className="page"><PageHead title={`Заявка ${booking!.number}`} />
      <Empty title="Цю заявку вже не можна змінити" action={<Link className="ab-btn" to={`/bookings/${booking!.id}`}>Відкрити заявку</Link>}>Стан: {STATUS[booking!.status].toLowerCase()}. Якщо захід ще потрібен, на картці можна повторити заявку.</Empty>
    </div>
  );
  const storage = wizardKey(me.data.user.id, id);
  return (
    <Wizard me={me.data} refd={ref.data} rooms={rooms.data} form={form} setForm={setForm} booking={booking} base={base} storage={storage} leaving={leaving}
      merge={merge} takeFresh={takeFresh} onSaved={(b) => { setBooking(b); setBase(JSON.stringify(fromDetail(b))); setMerge(null); }}
      restored={restored} onRestart={() => { forget(storage); setRestored(false); setMerge(null); setForm(JSON.parse(base) as Form); }} />
  );
}

function Wizard({ me, refd, rooms, form, setForm, booking, base, storage, leaving, merge, takeFresh, onSaved, restored, onRestart }: {
  me: S['Me']; refd: S['Reference']; rooms: S['Room'][]; form: Form; setForm: (f: Form) => void; booking?: S['BookingDetail'];
  base: string; storage: string; leaving: RefObject<boolean>; restored: boolean; onRestart: () => void;
  merge: Merge | null; takeFresh: (b: S['BookingDetail']) => boolean; onSaved: (b: S['BookingDetail']) => void;
}) {
  const nav = useNavigate();
  const inv = useInvalidate();
  const [sp, setSp] = useSearchParams();
  const step = Math.min(3, Math.max(0, Number(sp.get('step')) || 0));
  const [touched, setTouched] = useState(false);
  const [warn, setWarn] = useState<S['Violation'][] | null>(null);
  const [reason, setReason] = useState(() => readStored(storage)?.reason ?? '');
  const [active, setActive] = useState(0);
  const [errNote, setErrNote] = useState('');
  const [focusTick, setFocusTick] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const pickRef = useRef<HTMLHeadingElement>(null);
  const qc = useQueryClient();
  const once = useOnce();
  const shown = useRef({ step, at: -Infinity }); // коли з'явився поточний крок
  const upd = (p: Partial<Form>) => setForm({ ...form, ...p });
  const admin = isAdminLike(me);
  const mode: 'new' | 'draft' | 'edit' | 'change' = !booking ? 'new' : booking.status === 'draft' ? 'draft' : booking.allowed_actions.includes('edit') ? 'edit' : 'change';
  const input = useMemo(() => toInput(form, refd), [form, refd]);
  const canDraft = mode === 'new' || mode === 'draft';

  // Незбережене введення: тримаємо в sessionStorage і питаємо перед виходом.
  const dirty = JSON.stringify(form) !== base;
  useEffect(() => {
    if (leaving.current) return;
    if (dirty) sessionStorage.setItem(storage, JSON.stringify({ form, base: JSON.parse(base), version: booking?.version, reason } satisfies Stored)); else sessionStorage.removeItem(storage);
  }, [form, dirty, storage, base, booking?.version, reason]);
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => // вихід уже підтверджено в шапці, а введене стерто: питати вдруге нема про що
    dirty && !leaving.current && nextLocation.pathname !== '/vhid' && currentLocation.pathname !== nextLocation.pathname);
  const done = () => { leaving.current = true; forget(storage); };

  // Перевірка на бекенді: правила, конфлікти, «що далі». Запит залежить лише від полів, що впливають на відповідь,
  // і чекає паузи в натисканнях: лічильник кількості не шле запит на кожен дотик.
  const ready = !!input.slots?.length && input.slots.length === form.slots.length;
  const checkKey = JSON.stringify({
    slots: input.slots ?? [], participants: form.participants, layout_type: input.layout_type, equipment: input.equipment,
    items: input.items?.map((i) => ({ service_item_id: i.service_item_id, quantity: i.quantity, serve_at: i.serve_at, zone_id: i.zone_id })),
    event_kind: input.event_kind, exclude_booking_id: booking?.id ?? null, buffer_extension_min: input.buffer_extension_min,
  } satisfies S['CheckInput']);
  const [settledKey, setSettledKey] = useState(checkKey);
  useEffect(() => { const t = setTimeout(() => setSettledKey(checkKey), 350); return () => clearTimeout(t); }, [checkKey]);
  const checkQuery = (key: string) => ({ queryKey: ['check', key], queryFn: () => call(api.POST('/availability/check', { body: JSON.parse(key) as S['CheckInput'] })) });
  const check = useQuery({ ...checkQuery(settledKey), enabled: ready && step >= 1, placeholderData: (prev) => prev, staleTime: 10_000 });
  /** Відповідь саме для того, що зараз у формі. Інакше показали б порушення попередньої дати. */
  const fresh = !check.isPlaceholderData && settledKey === checkKey ? check.data : undefined;
  const violations = fresh?.violations ?? [];
  // Запит на зміну на зайнятий час сервер не приймає (розводити заходи вміє лише подача): кажемо про це до натискання.
  const isBlock = (v: S['Violation']) => v.level === 'block' || (mode === 'change' && !!v.resolvable && JSON.stringify(input.slots) !== JSON.stringify(toInput(JSON.parse(base) as Form).slots));
  const blocks = violations.filter(isBlock);

  const errs0 = {
    title: !form.title.trim() ? 'Вкажіть назву заходу: її побачать адміністратор і служби.' : null,
    format: !form.event_format ? 'Оберіть формат: від нього залежать розстановка і звіти.' : null,
    company: !form.company_id ? 'Оберіть компанію.' : null,
    resp: !form.resp_name.trim() ? 'Вкажіть, хто відповідає за захід на місці.' : null,
    participants: form.participants < 1 ? 'Вкажіть, скільки учасників прийде.' : null,
    email: badEmail(form.resp_email) ? 'Перевірте адресу: має бути на кшталт name@dtek.com.' : null,
    phone: badPhone(form.resp_phone) ? 'Перевірте номер: на нього дзвонитимуть у день заходу.' : null,
  };
  const timeErrs = form.slots.map((s) => (!goodDate(s.date) ? 'Вкажіть дату в межах двох років від сьогодні.' : s.start >= s.end ? 'Кінець має бути пізніше за початок.'
    : canDraft && new Date(toIso(s.date, s.start)) < new Date() ? 'Цей час уже минув. Оберіть пізніший.' : null));
  const roomErrs = form.slots.map((s) => (!s.room_id ? 'Оберіть зал або доручіть вибір адміністратору.' : null));
  const mealErrs: Record<string, string> = Object.fromEntries(Object.entries(form.items)
    .filter(([key, s]) => refd.service_items.find((i) => i.id === itemId(key))?.meal_kind && !s.time)
    .map(([id]) => [id, 'Оберіть час подачі.']));
  const errCount = (n: number) => n === 0 ? Object.values(errs0).filter(Boolean).length
    : n === 1 ? timeErrs.filter(Boolean).length + roomErrs.filter(Boolean).length + (ready || roomErrs.some(Boolean) ? 0 : 1)
    : n === 2 ? Object.keys(mealErrs).length : 0;
  const stepOk = (n: number) => errCount(n) === 0;
  // поля виправлено — підказка «виправте 2 поля» внизу більше не потрібна
  const left = errCount(step);
  useEffect(() => { if (!left) setErrNote(''); }, [left]);

  const setStep = (n: number) => {
    const p = new URLSearchParams(sp);
    if (n) p.set('step', String(n)); else p.delete('step');
    setSp(p);
  };
  // Перезавантаження на ?step=3 з порожньою формою: повертаємо на перший незаповнений крок.
  useEffect(() => {
    for (let k = 0; k < step; k++) if (!stepOk(k)) { const p = new URLSearchParams(sp); if (k) p.set('step', String(k)); else p.delete('step'); setSp(p, { replace: true }); return; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [step]);
  // Новий крок: запам'ятати, коли він з'явився, і перевести фокус на його початок. Читач екрана називає крок,
  // а Enter, натиснутий кілька разів поспіль, не доходить до кнопки надсилання.
  useLayoutEffect(() => {
    if (shown.current.step === step) return;
    shown.current = { step, at: performance.now() };
    formRef.current?.focus({ preventScroll: true });
  }, [step]);
  /** Натискання зроблено, коли крок уже було видно. Час беремо з події: на повільному телефоні вона чекає в черзі. */
  const settled = (e: { timeStamp: number }) => e.timeStamp - shown.current.at > SETTLE_MS;
  // Після невдалого «Далі» — фокус на перше поле з помилкою (або на підбір залу), щоб і очима, і читачем екрана було видно, що виправити.
  useEffect(() => {
    if (!focusTick) return;
    const root = formRef.current;
    if (root?.querySelector('[aria-invalid="true"]')) focusFirstInvalid(root);
    else if (step === 1) requestAnimationFrame(() => { pickRef.current?.focus({ preventScroll: true }); pickRef.current?.scrollIntoView({ block: 'start' }); });
  }, [focusTick, step]);

  const go = (n: number) => {
    if (n > step) {
      for (let k = step; k < n; k++) if (!stepOk(k)) {
        const c = errCount(k);
        setTouched(true);
        if (k === 1) { const bad = form.slots.findIndex((_, i) => timeErrs[i] || roomErrs[i]); if (bad >= 0) setActive(bad); }
        if (k !== step) setStep(k);
        setErrNote(`Щоб перейти далі, виправте ${c} ${plural(c, 'поле', 'поля', 'полів')}.`);
        setFocusTick((t) => t + 1);
        return;
      }
    }
    setTouched(false); setErrNote(''); setWarn(null); setFocusTick(0); setStep(n);
  };
  const onSubmit = (e: FormEvent) => { e.preventDefault(); if (step < 3 && settled(e)) go(step + 1); };

  /**
   * Зберегти поверх тієї версії, яку людина бачила. Заявку відтоді змінили — дочитуємо її й зводимо правки у формі;
   * надсилає людина ще раз, уже побачивши зміни. Якщо показувати нічого (наш же запит дійшов, а відповідь загубилась) — повторюємо самі.
   */
  const onFresh = async <T,>(run: (b: S['BookingDetail']) => Promise<T>): Promise<T> => {
    try { return await run(booking!); } catch (e) {
      if (!isStale(e)) throw e;
      const fresh = await call(api.GET('/bookings/{id}', { params: { path: { id: booking!.id } } }));
      if (takeFresh(fresh)) { setWarn(null); qc.setQueryData(['booking', fresh.id], fresh); throw e; }
      return run(fresh);
    }
  };
  const save = useMutation({
    mutationFn: async (ack: boolean): Promise<S['BookingDetail']> => {
      if (booking) {
        const saved = await onFresh((b) => call(api.PATCH('/bookings/{id}', { params: { path: { id: b.id } }, body: { ...input, acknowledge_warnings: ack, version: b.version, ...(mode === 'edit' && admin && reason.trim() ? { change_note: reason.trim() } : {}) } })));
        onSaved(saved); // далі ще надсилання: якщо воно не вдасться, наступна спроба піде вже від збереженого
        return saved;
      }
      const id = sessionStorage.getItem(draftKey(storage));
      if (id) return call(api.PATCH('/bookings/{id}', { params: { path: { id } }, body: { ...input, acknowledge_warnings: ack } }));
      const earlier = sessionStorage.getItem(requestKey(storage));
      const key = earlier ?? newKey();
      sessionStorage.setItem(requestKey(storage), key);
      const created = await call(api.POST('/bookings', { body: { ...input, request_key: key } as S['BookingInput'] }));
      sessionStorage.setItem(draftKey(storage), created.id);
      // повторна спроба: сервер міг повернути чернетку з першої, а форму відтоді змінили
      return earlier ? call(api.PATCH('/bookings/{id}', { params: { path: { id: created.id } }, body: { ...input, acknowledge_warnings: ack } })) : created;
    },
  });
  // «запит надіслано» чи «збережено» — за тим, що справді зробили: у заявки може ще висіти давніший запит
  const asChange = useRef(false);
  const submit = useMutation({
    mutationFn: async (ack: boolean) => {
      if (mode === 'change') {
        return onFresh<S['BookingDetail']>((b) => {
          const changes = diffPatch(b, input);
          const onlySafe = Object.keys(changes).every((k) => SAFE.includes(k));
          asChange.current = !(onlySafe && b.allowed_actions.includes('edit_safe_fields'));
          if (!asChange.current)
            return call(api.PATCH('/bookings/{id}', { params: { path: { id: b.id } }, body: { ...changes, acknowledge_warnings: ack, version: b.version } }));
          return call(api.POST('/bookings/{id}/change-requests', { params: { path: { id: b.id } }, body: { changes, reason: reason.trim() || null, version: b.version } }));
        });
      }
      const saved = await save.mutateAsync(ack);
      if (mode === 'edit') return saved;
      return call(api.POST('/bookings/{id}/submit', { params: { path: { id: saved.id } }, body: { acknowledge_warnings: ack, version: saved.version, hold_until: admin && form.hold && form.hold_until ? toIso(form.hold_until, '18:00') : null } }));
    },
    onSuccess: (b) => { done(); inv(); nav(`/bookings/${b.id}`, { state: { justSubmitted: mode === 'change' && asChange.current ? 'change' : mode === 'edit' || mode === 'change' ? 'edit' : 'submit' } }); },
    onError: (e) => { if (e instanceof ApiError && e.code === 'warnings_not_acknowledged') setWarn(e.violations); },
  });
  const draftOk = !!form.title.trim() && !!form.event_format;
  const draft = useMutation({ mutationFn: () => save.mutateAsync(true), onSuccess: (b) => { done(); inv(); announce('Чернетку збережено'); nav(`/bookings/${b.id}`); } });
  const saveDraft = () => {
    if (draftOk) { once(() => draft.mutateAsync()); return; }
    setTouched(true);
    if (step !== 0) setStep(0);
    setErrNote('Щоб зберегти чернетку, вкажіть назву і формат заходу.');
    setFocusTick((t) => t + 1);
  };
  const leaveWithDraft = () => once(async () => { await save.mutateAsync(true); done(); inv(); announce('Чернетку збережено'); blocker.proceed?.(); }); // помилку покаже ErrorNotice у діалозі
  // Згода з попередженнями — лише коли їх показано для цієї самої форми; інакше сервер поверне їх, і людина підтвердить окремо.
  // Перед надсиланням перевіряємо ще раз: поки людина читала, могло з'явитися нове застереження — згода на попередні його не покриває.
  const send = () => once(async () => {
    const seen = new Set([...violations, ...(warn ?? [])].map((v) => v.message));
    let now: S['CheckResult'];
    try { now = await qc.fetchQuery({ ...checkQuery(checkKey), staleTime: 0 }); } catch (e) { setSendError(e); throw e; }
    setSendError(null);
    const list = now.violations.filter((v) => v.code !== 'ALTERNATIVES');
    if (list.some(isBlock)) throw new Error('blocked'); // причину вже видно в переліку на екрані
    if (list.some((v) => !seen.has(v.message))) { setWarn(list); throw new Error('new warnings'); }
    await submit.mutateAsync(list.length > 0);
  });
  const [sendError, setSendError] = useState<unknown>(null);

  const title = mode === 'new' ? 'Нова заявка' : mode === 'draft' ? 'Чернетка заявки' : mode === 'edit' ? `Зміна заявки ${booking!.number}` : `Запит на зміну ${booking!.number}`;
  const next = step < 3 ? `Далі: ${STEPS[step + 1].toLowerCase()}` : '';
  return (
    <div className="page page--form">
      <PageHead title={title} sub={mode === 'change' ? 'Погоджену заявку змінює адміністратор. Назву, коментарі й відповідальну особу можна змінити одразу, решту — запитом.' : undefined}
        actions={booking && <Link className="ab-btn ab-btn--ghost" to={`/bookings/${booking.id}`}>Скасувати зміни</Link>} />
      {restored && (
        <Notice tone="info" title="Ми відновили введене раніше" action={<Btn size="sm" kind="ghost" onClick={onRestart}>Почати спочатку</Btn>}>
          Сторінку перезавантажили до надсилання заявки, тож дані з форми збережено.
        </Notice>
      )}
      {merge && <MergeNotice merge={merge} own={dirty} form={form} refd={refd} rooms={rooms} upd={upd} />}
      <ol className="ab-steps" aria-label="Кроки">
        {STEPS.map((s, i) => (
          <li key={s} data-n={i + 1} aria-current={i === step ? 'step' : undefined} data-state={i < step ? 'done' : undefined}>
            <button type="button" className="step-btn" onClick={() => go(i)}>{s}{i < step && <span className="sr-only">, пройдено</span>}</button>
          </li>
        ))}
      </ol>

      <form ref={formRef} className="wizard" tabIndex={-1} noValidate onSubmit={onSubmit} aria-label={STEPS[step]}>
        {step > 0 && <Summaries form={form} refd={refd} rooms={rooms} upto={step} onEdit={go} />}

        {step === 0 && <StepEvent form={form} upd={upd} refd={refd} me={me} admin={admin} errs={touched ? errs0 : {}} />}
        {step === 1 && <StepWhen form={form} upd={upd} rooms={rooms} refd={refd} active={active} setActive={setActive} pickRef={pickRef}
          timeErrs={timeErrs} roomErrs={touched ? roomErrs : []} check={fresh} checking={ready && !fresh && !check.error} excludeId={booking?.id} mode={mode} admin={admin} />}
        {step === 2 && <StepServices form={form} upd={upd} refd={refd} rooms={rooms} check={fresh} errs={touched ? mealErrs : {}} />}
        {step === 3 && (
          <StepReview form={form} upd={upd} refd={refd} rooms={rooms} admin={admin} mode={mode} check={fresh} isBlock={isBlock} checking={ready && !fresh && !check.error} reason={reason} setReason={setReason} onFix={go} />
        )}
        {step >= 1 && ready && check.error && <LoadError error={check.error} title="Зали й час не перевірено" busy={check.isFetching} onRetry={() => { void check.refetch(); }} />}
        {warn && <WarnBox warnings={warn} busy={submit.isPending} onConfirm={send} onCancel={() => setWarn(null)} />}
        {sendError != null && !check.error && <ErrorNotice error={sendError} title="Заявку не надіслано" />}
        {submit.error && !(submit.error instanceof ApiError && submit.error.code === 'warnings_not_acknowledged') && !isStale(submit.error) && (
          <ConflictBox error={submit.error} />
        )}
        <ErrorNotice error={isStale(draft.error) ? null : draft.error} title="Чернетку не збережено" />

        <div className="wizard-foot">
          <p className="wizard-foot__err" role="status">{errNote && <><Icon name="x-circle" size="sm" />{errNote}</>}</p>
          <div className="wizard-foot__bar">
            {step > 0 && <Btn className="wizard-foot__back" aria-label="Назад" onClick={() => go(step - 1)} icon="chevron-left"><span className="wizard-foot__label">Назад</span></Btn>}
            <div className="wizard-foot__spacer" />
            {canDraft && <Btn kind="ghost" className="wizard-foot__draft" busy={draft.isPending} onClick={saveDraft}>Зберегти чернетку</Btn>}
            {step < 3 ? (
              <Btn key="next" kind="primary" size="lg" type="submit">{next}</Btn>
            ) : (
              <Btn key="send" kind="primary" size="lg" busy={submit.isPending} disabled={blocks.length > 0 || !ready || !fresh} aria-describedby={blocks.length ? 'review-blocks' : undefined}
                onClick={(e) => { if (settled(e)) send(); }}>
                {submitLabel(mode, fresh ?? check.data, admin, form.hold)}
              </Btn>
            )}
          </div>
        </div>
        {canDraft && <div className="wizard-draft-m"><Btn kind="ghost" busy={draft.isPending} onClick={saveDraft}>Зберегти чернетку</Btn></div>}
      </form>

      {createPortal(<Dialog open={blocker.state === 'blocked'} title="Вийти із заявки?" onClose={() => blocker.reset?.()}
        footer={<div className="leave-actions">
          <Btn kind="ghost" onClick={() => blocker.reset?.()}>Лишитися</Btn>
          <Btn kind="ghost" className="danger-text" onClick={() => { done(); blocker.proceed?.(); }}>Вийти без збереження</Btn>
          {canDraft && draftOk && <Btn busy={save.isPending} autoFocus onClick={leaveWithDraft}>Зберегти чернетку й вийти</Btn>}
        </div>}>
        <p>Введене в заявці ще не надіслано{canDraft ? ' і не збережено як чернетку' : ''}. Якщо вийти без збереження, його буде втрачено.</p>
        {canDraft && !draftOk && <p className="muted small">Щоб зберегти чернетку, лишіться й вкажіть назву і формат заходу.</p>}
        <ErrorNotice error={save.error} title="Чернетку не збережено" />
      </Dialog>, document.body)}
    </div>
  );
}

const EDITS = ['updated', 'moved', 'submitted', 'confirmed', 'auto_confirmed', 'approved', 'rejected', 'held', 'hold_extended', 'cancelled', 'change_approved'];

/** Заявку змінили, поки людина заповнювала форму: хто, що підставлено, що лишилося своїм. Фокус — сюди, бо кнопка внизу нічого не надіслала. */
function MergeNotice({ merge, own, form, refd, rooms, upd }: { merge: Merge; own: boolean; form: Form; refd: S['Reference']; rooms: S['Room'][]; upd: (p: Partial<Form>) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView({ block: 'center' }); }, [merge]);
  const last = merge.fresh.history.find((h) => EDITS.includes(h.action ?? ''));
  const text = (f: Form, k: keyof Form) => fieldText(f, k, refd, rooms);
  const clash = merge.clash.filter((k) => text(form, k) !== text(merge.theirs, k)); // «Взяти із заявки» або те саме значення — питання зняте
  return (
    <div ref={box} tabIndex={-1} className="merge-note">
      <Notice tone="warning" title={own ? 'Заявку тим часом змінили, ваші правки ще не збережено' : 'Заявку тим часом змінили'}>
        {last && <p>Остання зміна: {last.actor_name}, {at(last.at)}.</p>}
        {merge.status && <p>Стан заявки тепер: {STATUS[merge.fresh.status].toLowerCase()}.</p>}
        {merge.taken.length > 0 && <><p>Ми оновили у формі:</p><ul className="plain-list">{merge.taken.map((k) => <li key={k}><b>{FORM_LABEL[k]}:</b> {text(merge.theirs, k)}</li>)}</ul></>}
        {clash.length > 0 && (
          <><p>Це змінили й ви, і хтось інший. У формі лишилося ваше:</p>
            <ul className="plain-list">{clash.map((k) => (
              <li key={k}><b>{FORM_LABEL[k]}:</b> у вас — {text(form, k)}; у заявці — {text(merge.theirs, k)}{' '}
                <Btn size="sm" kind="ghost" aria-label={`Взяти із заявки: ${FORM_LABEL[k]}`} onClick={() => upd({ [k]: merge.theirs[k] })}>Взяти із заявки</Btn></li>
            ))}</ul></>
        )}
        {own && <p>Перевірте й збережіть ще раз.</p>}
      </Notice>
    </div>
  );
}

function submitLabel(mode: string, c: S['CheckResult'] | undefined, admin: boolean, hold: boolean) {
  if (mode === 'edit') return 'Зберегти зміни';
  if (mode === 'change') return 'Надіслати зміну';
  if (admin && hold) return 'Поставити резерв';
  if (c?.outcome.outcome === 'pending') return 'Надіслати на погодження';
  return 'Забронювати';
}

function WarnBox({ warnings, busy, onConfirm, onCancel }: { warnings: S['Violation'][]; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Notice tone="warning" live title="Підтвердіть, що бачили попередження">
      <ul className="plain-list">{warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
      <div className="row gap-2 mt-2"><Btn size="sm" busy={busy} onClick={onConfirm}>Так, надіслати</Btn><Btn size="sm" kind="ghost" onClick={onCancel}>Повернутися</Btn></div>
    </Notice>
  );
}

function ConflictBox({ error }: { error: Error }) {
  const e = error as ApiError;
  if (e instanceof ApiError && e.violations.length)
    return <Notice tone="danger" live title={e.message}><ul className="plain-list">{e.violations.filter((v) => v.code !== 'ALTERNATIVES').map((v, i) => <li key={i}>{v.message}</li>)}</ul></Notice>;
  return <ErrorNotice error={error} />;
}
