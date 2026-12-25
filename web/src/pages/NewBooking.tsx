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
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { api, ApiError, call, type S } from '../api/client';
import { useOnce } from '../lib/useOnce';
import { rebase } from '../lib/rebase';
import { moveServings } from '../lib/servings';
import { wizardKey } from '../lib/wizardStore';
import { useWorkdays } from '../lib/workdays';
import { isAdminLike, useInvalidate, useMe, useReference, useRooms } from '../api/queries';
import { useSettings } from '../features/actions';
import { itemQty } from '../features/BookingLine';
import { STATUS } from '../lib/labels';
import { ZONE, at, badEmail, badPhone, closedDuring, dm, hm, isoDate, nowKyiv, people, plural, quote, smooth, toIso, until, weekdayDm } from '../lib/format';
import { Btn, Dialog, Empty, ErrorNotice, Field, Icon, LoadError, Notice, PageHead, Panel, Skeleton, Stepper, cx, focusFirstInvalid } from '../ui/ui';
import { announce } from '../ui/feedback';
import { MAX } from '../lib/limits';

type Slot = { room_id: string; date: string; start: string; end: string }; // room_id '*' — зал підбере адміністратор
const ANY_ROOM = '*';
const roomLabel = (rooms: S['Room'][], id: string) => (id === ANY_ROOM ? 'зал підбере адміністратор' : rooms.find((r) => r.id === id)?.name ?? '');
/** day '' — перший день заходу; zone '' — автоматично за кількістю людей */
type ItemSel = { quantity: number; time: string; note: string; zone: string; day?: string };
/** Та сама послуга в різні дні чи двічі на день — окремі рядки: ключі «si-coffee», «si-coffee#2», … */
const itemId = (key: string) => key.split('#')[0];
const rowsOf = (items: Record<string, ItemSel>, id: string) => Object.entries(items).filter(([k]) => itemId(k) === id);
const freeKey = (items: Record<string, ItemSel>, id: string) => { if (!items[id]) return id; let n = 2; while (items[`${id}#${n}`]) n++; return `${id}#${n}`; };
const daysOf = (slots: Slot[]) => [...new Set(slots.map((s) => s.date).filter(goodDate))].sort();
type Form = {
  title: string; event_format: string; company_id: string;
  resp_name: string; resp_email: string; resp_phone: string;
  participants: number; layout_type: string; layout_note: string;
  equipment: Record<string, number>;
  items: Record<string, ItemSel>;
  dietary_notes: string; notes: string;
  slots: Slot[];
  room_keep: boolean;
  buffer: number; buffer_reason: string; // додатковий час на підготовку залу, хв
  hold: boolean; hold_until: string;
};

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// час подачі кава-паузи й обіду — крок 15 хв, щоб розводити групи (12:00, 13:15…)
const MEAL_TIMES = Array.from({ length: 53 }, (_, i) => fromMin(7 * 60 + i * 15));
const TIMES = Array.from({ length: 29 }, (_, i) => fromMin(7 * 60 + i * 30));
const STEPS = ['Захід і люди', 'Коли і де', 'Послуги', 'Перевірка'];
const SAFE = ['title', 'notes', 'responsible', 'dietary_notes', 'layout_note', 'event_format', 'room_keep'];
/** Служби, яким час подачі не потрібен: канцелярію й прибирання роблять до заходу. */
const NO_TIME = ['cleaning', 'stationery'];
const MAX_PEOPLE = 500;
const BUFFERS = [0, 15, 30, 60, 90, 120, 180, 240];
/** Сервер приймає дати в межах двох років: рік з п'яти цифр, набраний у полі, — помилка, а не дата. */
const lastDay = () => nowKyiv().plus({ years: 2 }).toISODate()!;
const goodDate = (d: string) => /^\d{4}-\d\d-\d\d$/.test(d) && DateTime.fromISO(d).isValid && d <= lastDay();
/** Блокування, які виправляють на кроці «Послуги»; решта — на «Коли і де». */
const stepOfCode = (code: string) => (code.startsWith('MEAL') || code.startsWith('SERVICE') ? 2 : 1);

/** Дата, час і зал з адреси — лише якщо вони справжні: посилання могли зіпсувати. */
function emptyForm(me: S['Me'], sp: URLSearchParams, rooms: S['Room'][], firstDay: string): Form {
  const today = nowKyiv().toISODate()!;
  const asked = sp.get('date') ?? '';
  const date = goodDate(asked) && asked >= today ? asked : firstDay;
  const start = TIMES.includes(sp.get('start') ?? '') ? sp.get('start')! : '10:00';
  const room = rooms.some((r) => r.id === sp.get('room') && r.kind === 'bookable') ? sp.get('room')! : '';
  const end = fromMin(Math.min(21 * 60, toMin(start) + 180));
  return {
    title: '', event_format: '', company_id: isAdminLike(me) ? '' : me.user.company?.id ?? '',
    resp_name: me.user.full_name, resp_email: me.user.email ?? '', resp_phone: '',
    participants: 20, layout_type: '', layout_note: '', equipment: {}, items: {}, dietary_notes: '', notes: '',
    slots: [{ room_id: room, date, start, end }], room_keep: false, buffer: 0, buffer_reason: '', hold: false, hold_until: '',
  };
}

function fromDetail(b: S['BookingDetail']): Form {
  const first = b.slots.map((s) => isoDate(s.start_at)).sort()[0];
  const items: Record<string, ItemSel> = {};
  for (const i of b.items ?? []) {
    if (!i.service_item_id) continue;
    const day = i.serve_at ? isoDate(i.serve_at) : '';
    items[freeKey(items, i.service_item_id)] = { quantity: i.quantity ?? 1, time: i.serve_at ? hm(i.serve_at) : '', note: i.note ?? '', zone: i.zone_id ?? '', day: day === first ? '' : day };
  }
  return {
    title: b.title, event_format: b.event_format ?? '', company_id: b.company?.id ?? '',
    resp_name: b.responsible?.name ?? b.responsible_name ?? '', resp_email: b.responsible?.email ?? '', resp_phone: b.responsible?.phone ?? '',
    participants: b.participants, layout_type: b.layout_type ?? '', layout_note: b.layout_note ?? '',
    equipment: Object.fromEntries((b.equipment ?? []).map((e) => [e.equipment_type_id, e.quantity])),
    items,
    dietary_notes: b.dietary_notes ?? '', notes: b.notes ?? '',
    slots: b.slots.map((s) => ({ room_id: s.room_id ?? ANY_ROOM, date: isoDate(s.start_at!), start: hm(s.start_at), end: hm(s.end_at) })),
    room_keep: !!b.room_keep, buffer: b.buffer_extension_min ?? 0, buffer_reason: b.buffer_extension_reason ?? '', hold: false, hold_until: '',
  };
}

function toInput(f: Form, ref?: S['Reference']): S['BookingFields'] {
  const kind = ref?.companies.find((c) => c.id === f.company_id)?.kind === 'external' ? 'external' : 'internal';
  const days = daysOf(f.slots); // дні могли додати не по порядку
  const dayOf = (s: ItemSel) => (s.day && days.includes(s.day) ? s.day : days[0]);
  return {
    title: f.title.trim(), event_kind: kind, event_format: f.event_format || undefined, company_id: f.company_id || null,
    responsible: { name: f.resp_name.trim(), email: f.resp_email.trim() || null, phone: f.resp_phone.trim() || null },
    participants: f.participants, layout_type: f.layout_type || null, layout_note: f.layout_note.trim() || null,
    equipment: Object.entries(f.equipment).filter(([, q]) => q > 0).map(([equipment_type_id, quantity]) => ({ equipment_type_id, quantity })),
    items: Object.entries(f.items).map(([key, s]) => ({
      service_item_id: itemId(key), quantity: s.quantity, note: s.note.trim() || null,
      serve_at: s.time && dayOf(s) ? toIso(dayOf(s), s.time) : null, zone_id: s.zone || null,
    })),
    buffer_extension_min: f.buffer || null, buffer_extension_reason: f.buffer ? f.buffer_reason?.trim() || null : null,
    dietary_notes: f.dietary_notes.trim() || null, notes: f.notes.trim() || null,
    room_keep: f.room_keep && f.slots.some((s) => s.room_id && s.room_id !== ANY_ROOM),
    slots: f.slots.filter((s) => s.room_id && goodDate(s.date) && s.start && s.end).map((s) => ({ room_id: s.room_id === ANY_ROOM ? null : s.room_id, start_at: toIso(s.date, s.start), end_at: toIso(s.date, s.end) })),
  };
}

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
  const submit = useMutation({
    mutationFn: async (ack: boolean) => {
      if (mode === 'change') {
        return onFresh<S['BookingDetail']>((b) => {
          const changes = diffPatch(b, input);
          const onlySafe = Object.keys(changes).every((k) => SAFE.includes(k));
          if (onlySafe && b.allowed_actions.includes('edit_safe_fields'))
            return call(api.PATCH('/bookings/{id}', { params: { path: { id: b.id } }, body: { ...changes, acknowledge_warnings: ack, version: b.version } }));
          return call(api.POST('/bookings/{id}/change-requests', { params: { path: { id: b.id } }, body: { changes, reason: reason.trim() || null, version: b.version } }));
        });
      }
      const saved = await save.mutateAsync(ack);
      if (mode === 'edit') return saved;
      return call(api.POST('/bookings/{id}/submit', { params: { path: { id: saved.id } }, body: { acknowledge_warnings: ack, version: saved.version, hold_until: admin && form.hold && form.hold_until ? toIso(form.hold_until, '18:00') : null } }));
    },
    onSuccess: (b) => { done(); inv(); nav(`/bookings/${b.id}`, { state: { justSubmitted: mode === 'change' ? 'change' : mode === 'edit' ? 'edit' : 'submit' } }); },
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

const FORM_LABEL: Partial<Record<keyof Form, string>> = {
  title: 'Назва', event_format: 'Формат', company_id: 'Компанія', resp_name: 'Відповідальна особа', resp_email: 'Пошта', resp_phone: 'Телефон',
  participants: 'Учасники', layout_type: 'Розстановка', layout_note: 'Примітка до розстановки', equipment: 'Техніка', items: 'Послуги',
  dietary_notes: 'Харчові обмеження', notes: 'Коментар', slots: 'Зал і час', room_keep: 'Зберегти саме цей зал', buffer: 'Додатковий час на підготовку', buffer_reason: 'Навіщо додатковий час',
};
/** Значення поля форми словами — щоб порівняти своє з чужим. */
function fieldText(f: Form, k: keyof Form, refd: S['Reference'], rooms: S['Room'][]): string {
  const v = f[k];
  if (k === 'slots') return f.slots.map((s) => `${dm(toIso(s.date, s.start))} ${s.start}–${s.end}, ${roomLabel(rooms, s.room_id)}`).join('; ') || 'не вказано';
  if (k === 'items') return Object.entries(f.items).map(([key, s]) => `${refd.service_items.find((i) => i.id === itemId(key))?.name ?? 'послуга'}: ${s.quantity}${s.day ? `, ${dm(toIso(s.day, '12:00'))}` : ''}${s.time ? ` о ${s.time}` : ''}`).join('; ') || 'немає';
  if (k === 'equipment') return Object.entries(f.equipment).filter(([, q]) => q > 0).map(([id, q]) => `${refd.equipment_types.find((e) => e.id === id)?.name ?? 'техніка'}: ${q}`).join('; ') || 'немає';
  if (k === 'layout_type') return refd.layouts.find((l) => l.code === v)?.name ?? 'не вказано';
  if (k === 'company_id') { const c = refd.companies.find((x) => x.id === v); return c?.short_name ?? c?.name ?? 'не вказано'; }
  if (typeof v === 'boolean') return v ? 'так' : 'ні';
  if (k === 'buffer') return v ? `${v} хв` : 'немає';
  return String(v) || 'не вказано';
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

/** Поля, що відрізняються від збереженої заявки: саме їх надсилаємо як запит на зміну. */
function diffPatch(b: S['BookingDetail'], input: S['BookingFields']) {
  const before = toInput(fromDetail(b));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (k === 'event_kind' || k === 'company_id') continue;
    if (JSON.stringify(v) !== JSON.stringify((before as Record<string, unknown>)[k])) out[k] = v;
  }
  return out as S['BookingPatch'];
}

/* ---------------- Крок 1. Захід і люди ---------------- */
function StepEvent({ form, upd, refd, me, admin, errs }: { form: Form; upd: (p: Partial<Form>) => void; refd: S['Reference']; me: S['Me']; admin: boolean; errs: Record<string, string | null> }) {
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
                {refd.event_formats.map((f) => <option key={f}>{f}</option>)}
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

/* ---------------- Крок 2. Коли і де ---------------- */
function StepWhen({ form, upd, rooms, refd, active, setActive, pickRef, timeErrs, roomErrs, check, checking, excludeId, mode, admin }: {
  form: Form; upd: (p: Partial<Form>) => void; rooms: S['Room'][]; refd: S['Reference']; active: number; setActive: (n: number) => void; pickRef: RefObject<HTMLHeadingElement | null>;
  timeErrs: (string | null)[]; roomErrs: (string | null)[]; check?: S['CheckResult']; checking: boolean; excludeId?: string; mode: string; admin: boolean;
}) {
  const work = useWorkdays();
  const settings = useSettings();
  const idx = Math.min(active, form.slots.length - 1);
  const slot = form.slots[idx];
  // Зміна полів дня перемикає підбір залу на цей день — так само для миші й клавіатури.
  const setSlot = (i: number, p: Partial<Slot>) => {
    setDays(form.slots.map((s, k) => (k === i ? { ...s, ...p } : s)));
    setActive(i);
  };
  // день перенесли чи прибрали — послуги, призначені на нього, йдуть за ним
  const setDays = (slots: Slot[], dropped = false) => upd({ slots, items: moveServings(form.items, daysOf(form.slots), daysOf(slots), itemId, dropped) });
  // Новий початок зсуває кінець на ту саму тривалість заходу («14:00–13:00» не буває).
  const setStart = (i: number, start: string) => {
    const s = form.slots[i];
    const len = toMin(s.end) - toMin(s.start);
    const last = toMin(TIMES[TIMES.length - 1]);
    setSlot(i, { start, end: fromMin(Math.min(last, toMin(start) + (len > 0 ? len : 180))) });
  };
  const pickDay = (i: number) => { setActive(i); requestAnimationFrame(() => { pickRef.current?.focus(); pickRef.current?.scrollIntoView({ block: 'start', behavior: smooth() }); }); };
  const dropDay = (i: number) => {
    setDays(form.slots.filter((_, k) => k !== i), true);
    setActive(0);
    // кнопка зникла разом з днем: фокус — на дату сусіднього дня, а не на початок сторінки
    requestAnimationFrame(() => document.querySelectorAll<HTMLInputElement>('.slot input[type="date"]')[Math.max(0, i - 1)]?.focus());
  };
  const addDay = () => {
    const last = form.slots[form.slots.length - 1];
    const from = goodDate(last.date) ? DateTime.fromISO(last.date) : nowKyiv();
    const d = work.nearest(from.plus({ days: 1 })).toISODate()!;
    setDays([...form.slots, { ...last, date: d }]);
    setActive(form.slots.length);
  };
  const today = nowKyiv().toISODate()!;
  const many = form.slots.length > 1;
  // «Бажано зберегти саме цей зал» не пропонуємо, якщо зал у цей час уже зайнятий.
  const busy = (check?.violations ?? []).some((v) => v.resolvable);
  const zoneRooms = new Set((refd.catering_zones ?? []).map((z) => z.room_id).filter(Boolean) as string[]);
  return (
    <div className="wizard-body">
      <Panel title="Дати і час" actions={<Btn size="sm" icon="plus" onClick={addDay}>Додати день</Btn>}>
        <div className="slots">
          {form.slots.map((s, i) => {
            const v = (check?.violations ?? []).filter((x) => x.slot_index === i && !(x.code === 'ROOM_UNASSIGNED' && s.room_id === ANY_ROOM));
            const room = rooms.find((r) => r.id === s.room_id);
            const err = timeErrs[i] ?? roomErrs[i];
            return (
              <div key={i} className={cx('slot', i === idx && many && 'is-active')} onClick={() => setActive(i)}>
                <div className="slot__fields">
                  <span className="slot__n ab-num" aria-hidden>{i + 1}</span>
                  <label className={cx('ab-input', !goodDate(s.date) && 'ab-input--invalid')}><span className="sr-only">День {i + 1}, дата</span><input type="date" aria-invalid={!goodDate(s.date) || undefined} aria-describedby={!goodDate(s.date) ? `slot-err-${i}` : undefined} min={today} max={lastDay()} value={s.date} onChange={(e) => setSlot(i, { date: e.target.value })} /></label>
                  <label className="ab-input"><span className="sr-only">День {i + 1}, початок</span><select value={s.start} onChange={(e) => setStart(i, e.target.value)}>{TIMES.map((t) => <option key={t}>{t}</option>)}</select></label>
                  <span aria-hidden>–</span>
                  <label className={cx('ab-input', timeErrs[i] && goodDate(s.date) && 'ab-input--invalid')}><span className="sr-only">День {i + 1}, кінець</span>
                    <select value={s.end} onChange={(e) => setSlot(i, { end: e.target.value })} aria-invalid={(!!timeErrs[i] && goodDate(s.date)) || undefined} aria-describedby={err ? `slot-err-${i}` : undefined}>{TIMES.map((t) => <option key={t}>{t}</option>)}</select>
                  </label>
                  <span className={cx('slot__room', !room && 'muted')}>{s.room_id === ANY_ROOM ? 'зал підбере адміністратор' : room ? room.name : 'зал не обрано'}</span>
                  {many && (
                    <Btn size="sm" kind={i === idx ? 'dark' : undefined} className="slot__pick" aria-pressed={i === idx} onClick={(e) => { e.stopPropagation(); pickDay(i); }}>
                      Обрати зал для дня {i + 1}
                    </Btn>
                  )}
                  {many && <button type="button" className="ab-iconbtn" aria-label={`Прибрати день ${i + 1}`} onClick={(e) => { e.stopPropagation(); dropDay(i); }}><Icon name="x" size="sm" /></button>}
                </div>
                {err && <span className="ab-error" id={`slot-err-${i}`}><Icon name="x-circle" size="sm" />{err}</span>}
                {s.room_id === ANY_ROOM && <span className="slot__info"><Icon name="info" size="sm" />Зал підбере адміністратор під {people(form.participants)}.</span>}
                <SlotViolations v={v} onTime={(t) => setSlot(i, { date: isoDate(t.start_at!), start: hm(t.start_at), end: hm(t.end_at) })} onRoom={(r) => setSlot(i, { room_id: r })} />
              </div>
            );
          })}
        </div>
        {form.slots.some((s) => s.room_id && s.room_id !== ANY_ROOM) && !busy && (
          <label className="keep">
            <input type="checkbox" checked={form.room_keep} onChange={(e) => upd({ room_keep: e.target.checked })} />
            <span><b>Бажано зберегти саме цей зал</b><small>Без позначки адміністратор може перенести захід в інший зал, де вистачить місця, щоб розмістити всі групи дня. Про перенесення ви отримаєте лист.</small></span>
          </label>
        )}
        {busy && mode === 'change' && (
          <Notice tone="warning" title="Зал у цей час уже зайнятий">Погоджену заявку на зайнятий час перенести не можна. Оберіть вільний зал чи час або зателефонуйте адміністратору.</Notice>
        )}
        {busy && mode !== 'change' && (
          <Notice tone="info" icon="info" title="Зал у цей час уже зайнятий">Краще обрати вільний варіант поруч. Заявку можна надіслати й так: адміністратор розведе заходи — запропонує вам інший зал чи час або перенесе інший захід.</Notice>
        )}
        {check?.after_hours && <Notice tone="info" icon="clock" title="Захід виходить за робочий час">Охорону і чергового на цей час замовить адміністратор: ви побачите це в заявці.</Notice>}
        <Extension form={form} upd={upd} admin={admin} usual={settings.data?.buffer_before_default_min} />
        <p className="muted small" aria-live="polite">{checking ? 'Перевіряємо зали і час…' : ''}</p>
      </Panel>
      {slot && goodDate(slot.date) && <RoomPicker slot={slot} idx={idx} many={many} form={form} rooms={rooms} zoneRooms={zoneRooms} excludeId={excludeId} headingRef={pickRef} onPick={(room_id) => setSlot(idx, { room_id })}
        onAddRequired={(room_id) => { upd({ slots: [...form.slots, { ...slot, room_id }] }); }} />}
    </div>
  );
}

/** Продовжений час на підготовку [ТЗ 2.4]: замовник просить, адміністратор погоджує разом із заявкою. */
function Extension({ form, upd, admin, usual }: { form: Form; upd: (p: Partial<Form>) => void; admin: boolean; usual?: number }) {
  const options = [...new Set([...(admin ? [-30, -15] : []), ...BUFFERS, form.buffer])].sort((a, b) => a - b);
  return (
    <div className="form-grid ext-row">
      <Field label="Додатковий час на підготовку залу" hint={`Звичайний буфер${usual ? ` — ${usual} хв до і після заходу` : ' до і після заходу'} діє завжди.${admin ? '' : ' Довший погоджує адміністратор разом із заявкою.'}`}>
        {(id) => (
          <div className="ab-input field-narrow"><select id={id} value={form.buffer} onChange={(e) => upd({ buffer: Number(e.target.value) })}>
            {options.map((n) => <option key={n} value={n}>{n === 0 ? 'не потрібен' : `${n > 0 ? 'ще ' : 'менше на '}${Math.abs(n)} хв`}</option>)}
          </select><Icon name="chevron-down" size="sm" /></div>
        )}
      </Field>
      {form.buffer !== 0 && (
        <Field label="Навіщо" opt>
          {(id) => <div className="ab-input"><input id={id} maxLength={MAX.text} value={form.buffer_reason} onChange={(e) => upd({ buffer_reason: e.target.value })} placeholder="Наприклад: монтаж сцени" /></div>}
        </Field>
      )}
    </div>
  );
}

function SlotViolations({ v, onTime, onRoom }: { v: S['Violation'][]; onTime: (t: { start_at?: string; end_at?: string }) => void; onRoom: (id: string) => void }) {
  const alt = v.find((x) => x.code === 'ALTERNATIVES')?.alternatives;
  const list = v.filter((x) => x.code !== 'ALTERNATIVES');
  if (!list.length) return null;
  return (
    <div className="slot__v">
      {list.map((x, i) => (
        <div key={i} className={cx('vline', x.level === 'block' ? 'vline--block' : 'vline--warn')}>
          <Icon name={x.level === 'block' ? 'x-circle' : 'warning'} size="sm" />{x.message}
        </div>
      ))}
      {alt && (alt.times?.length || alt.rooms?.length) ? (
        <div className="alts">
          <span className="muted small">Вільно поруч:</span>
          {alt.times?.map((t, i) => <button key={`t${i}`} type="button" className="ab-filter alt" onClick={() => onTime(t)}>{dm(t.start_at)} {hm(t.start_at)}–{hm(t.end_at)}</button>)}
          {alt.rooms?.map((r) => <button key={r.room_id} type="button" className="ab-filter alt" onClick={() => onRoom(r.room_id!)}>{r.name}, до {r.capacity}</button>)}
        </div>
      ) : null}
    </div>
  );
}

/** Підбір залу: усі зали з причиною, чому підходить чи ні (бенчмарк Tagvenue/EMS). */
function RoomPicker({ slot, idx, many, form, rooms, zoneRooms, excludeId, headingRef, onPick, onAddRequired }: {
  slot: Slot; idx: number; many: boolean; form: Form; rooms: S['Room'][]; zoneRooms: Set<string>; excludeId?: string; headingRef: RefObject<HTMLHeadingElement | null>;
  onPick: (id: string) => void; onAddRequired: (id: string) => void;
}) {
  const day = DateTime.fromISO(slot.date, { zone: ZONE });
  const cal = useQuery({
    queryKey: ['calendar', day.toISO(), day.plus({ days: 1 }).toISO()],
    queryFn: () => call(api.GET('/calendar', { params: { query: { from: day.toUTC().toISO()!, to: day.plus({ days: 1 }).toUTC().toISO()! } } })),
    enabled: goodDate(slot.date),
  });
  const settings = useSettings();
  const start = toIso(slot.date, slot.start), end = toIso(slot.date, slot.end);
  const known = !!cal.data; // без календаря не знаємо, чи зал вільний, — і не кажемо «підходить»
  const fit = (r: S['Room']) => {
    const reasons: string[] = [];
    const cap = form.layout_type ? r.layouts?.find((l) => l.layout_type === form.layout_type)?.capacity : r.capacity;
    if (form.layout_type && cap == null) reasons.push('немає такої розстановки');
    else if ((cap ?? 0) < form.participants) reasons.push(`місткість ${cap}${form.layout_type ? ' у цій розстановці' : ''}, а учасників ${form.participants}`);
    if (closedDuring(r, start, end)) reasons.push('на обслуговуванні');
    const before = r.buffer_before_min ?? settings.data?.buffer_before_default_min ?? 30, after = r.buffer_after_min ?? settings.data?.buffer_after_default_min ?? 30;
    const bs = DateTime.fromISO(start).minus({ minutes: before }).toISO()!, be = DateTime.fromISO(end).plus({ minutes: after }).toISO()!;
    const overl = (cal.data?.events ?? []).filter((e) => e.room_id === r.id && (!excludeId || e.booking_id !== excludeId) && new Date(e.blocked_from) < new Date(be) && new Date(bs) < new Date(e.blocked_to));
    const parallel = (r.max_parallel ?? 1) > 1;
    if (overl.length && (!parallel || overl.length >= (r.max_parallel ?? 1))) {
      const e = overl[0];
      reasons.push(e.visibility === 'busy' ? `зайнято ${hm(e.start_at)}–${hm(e.end_at)}` : `зайнято: ${e.title}${e.company_short_name ? `, ${e.company_short_name}` : ''}, ${hm(e.start_at)}–${hm(e.end_at)}`);
    }
    const via = (cal.data?.blocked_via ?? []).find((v) => v.room_id === r.id && new Date(v.blocked_from!) < new Date(be) && new Date(bs) < new Date(v.blocked_to!));
    if (via) reasons.push(`заброньовано пов'язаний зал ${via.through_room_name}`);
    const notes: string[] = [];
    // спільний простір: кількість людей разом з тими, хто вже там
    const others = overl.reduce((n, e) => n + (e.participants ?? 0), 0);
    if (parallel && others && others + form.participants > r.capacity) reasons.push(`разом з іншими заходами буде ${others + form.participants} осіб, а вміщується ${r.capacity}`);
    if (parallel && overl.length) notes.push(`у цей час уже ${overl.length} ${plural(overl.length, 'захід', 'заходи', 'заходів')}, разом можна до ${r.max_parallel}`);
    const req = r.relations?.find((x) => x.kind === 'requires');
    if (req) notes.push(`лише разом із залом ${quote(req.room_name)}`);
    // правило «без погодження» могло діяти лише на період: на іншу дату не обіцяємо, відповідь дасть перевірка
    if (cal.data?.rooms.find((x) => x.id === r.id)?.has_auto_confirm_rule) notes.push('без погодження');
    const broken = (r.equipment ?? []).filter((e) => e.status !== 'working' && e.status !== 'written_off');
    // Несправна техніка, яку замовник обрав, — «підходить із застереженням», а не просто «підходить».
    const caveat = broken.filter((b) => (form.equipment[b.type_id] ?? 0) > 0);
    const other = broken.filter((b) => !caveat.includes(b));
    if (other.length) notes.push(`${other.map((b) => b.name).join(', ')}: не працює`);
    return { ok: reasons.length === 0, reasons, notes, caveat: caveat.map((b) => b.name), cap: cap ?? r.capacity, req };
  };
  // Звичайні зали першими; зони харчування й відкриті простори — після них; ті, що не підходять, — у кінці.
  const list = rooms.filter((r) => r.kind === 'bookable').map((r) => ({ r, f: fit(r), zone: zoneRooms.has(r.id) }))
    .sort((a, b) => Number(b.f.ok) - Number(a.f.ok) || (a.f.ok ? Number(a.zone) - Number(b.zone) || a.r.capacity - b.r.capacity : 0));
  const okCount = list.filter((x) => x.f.ok).length;
  return (
    <Panel title={<h2 ref={headingRef} tabIndex={-1} id="room-pick-h" className="room-pick-h">Зал{many ? ` для дня ${idx + 1}` : ''}: {DateTime.fromISO(slot.date).setLocale('uk').toFormat('ccc dd.MM')}, {slot.start}–{slot.end}</h2>}
      actions={<span className="muted small" aria-live="polite">{known ? `підходить ${okCount} з ${list.length}` : cal.error ? 'зайнятість невідома' : 'Завантаження…'}</span>}>
      {cal.error && !known && <LoadError error={cal.error} title="Не вдалося дізнатися, які зали вільні" busy={cal.isFetching} onRetry={() => { void cal.refetch(); }} />}
      <div className="rooms-pick">
        <div className={cx('ab-room ab-room--any', slot.room_id === ANY_ROOM && 'is-picked')}>
          <div className="ab-room__img ab-room__img--any"><Icon name="users" /></div>
          <div>
            <h3 className="ab-room__name">Зал підбере адміністратор</h3>
            <div className="ab-room__reason"><Icon name="info" size="sm" /><span>Вкажіть кількість учасників і час — адміністратор призначить зал, коли розміщуватиме всі заходи дня. Підходить, коли зал не принциповий.</span></div>
          </div>
          <div className="ab-room__pick">
            {slot.room_id === ANY_ROOM ? <span className="ab-badge ab-badge--brand"><Icon name="check" />Обрано</span>
              : <Btn size="sm" onClick={() => onPick(ANY_ROOM)}>Доручити адміністратору</Btn>}
          </div>
        </div>
        {list.map(({ r, f, zone }) => {
          const selected = slot.room_id === r.id;
          const hasReq = f.req && form.slots.some((s) => s.room_id === f.req!.room_id && s.date === slot.date);
          return (
            <div key={r.id} className={cx('ab-room', !f.ok && 'ab-room--unfit', selected && 'is-picked')}>
              {r.photos?.[0] ? <img className="ab-room__img" src={r.photos[0]} alt="" loading="lazy" /> : <div className="ab-room__img" />}
              <div>
                <h3 className="ab-room__name">{r.name}</h3>
                <div className="ab-room__facts">
                  <span><Icon name="users" size="sm" />до {f.cap}</span>
                  {r.area_m2 && <span>{r.area_m2} м²</span>}
                  {r.floor != null && <span><Icon name="floor" size="sm" />{r.floor} поверх</span>}
                  {zone && <span>зона харчування</span>}
                </div>
                <div className={cx('ab-room__reason', f.ok && f.caveat.length > 0 && 'ab-room__reason--caveat')}>
                  {f.ok && !known ? <><Icon name="clock" size="sm" /><span>За місткістю підходить, зайнятість ще не відома</span></> : !f.ok ? <><Icon name="x" size="sm" /><span>Не підходить: {f.reasons.join('; ')}</span></>
                    : f.caveat.length ? <><Icon name="warning" size="sm" /><span>Підходить із застереженням: {f.caveat.join(', ')} не працює{f.notes.length ? `; ${f.notes.join('; ')}` : ''}</span></>
                    : <><Icon name="check" size="sm" /><span>Підходить{f.notes.length ? `. ${f.notes.map((n) => n.charAt(0).toUpperCase() + n.slice(1)).join('. ')}` : ''}</span></>}
                </div>
                {selected && f.req && !hasReq && (
                  <div className="mt-2"><Btn size="sm" icon="plus" onClick={() => onAddRequired(f.req!.room_id!)}>Додати {quote(f.req.room_name)} на той самий час</Btn></div>
                )}
              </div>
              <div className="ab-room__pick">
                {selected ? <span className="ab-badge ab-badge--brand"><Icon name="check" />Обрано</span>
                  : <Btn size="sm" kind={f.ok ? undefined : 'ghost'} aria-label={`${f.ok ? 'Обрати' : 'Все одно обрати'} ${r.name}`} onClick={() => onPick(r.id)}>{f.ok ? 'Обрати' : 'Все одно обрати'}</Btn>}
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

/* ---------------- Крок 3. Послуги ---------------- */
function StepServices({ form, upd, refd, rooms, check, errs }: { form: Form; upd: (p: Partial<Form>) => void; refd: S['Reference']; rooms: S['Room'][]; check?: S['CheckResult']; errs: Record<string, string> }) {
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

/* ---------------- Крок 4. Перевірка ---------------- */
function StepReview({ form, upd, refd, rooms, admin, mode, check, isBlock, checking, reason, setReason, onFix }: {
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
function Summaries({ form, refd, rooms, upto, onEdit }: { form: Form; refd: S['Reference']; rooms: S['Room'][]; upto: number; onEdit: (n: number) => void }) {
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
