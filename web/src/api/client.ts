/**
 * Клієнт API. Інтерфейс знає лише контракт `api/openapi.yaml`: типи в `schema.d.ts` згенеровано з нього
 * (`npm run gen:api -w web`). Щоб підключити IT Enterprise, досить, щоб їхній шар реалізував той самий контракт.
 */
import createClient from 'openapi-fetch';
import type { components, paths } from './schema';

export type S = components['schemas'];
export type Role = S['Role'];

export const BASE = import.meta.env.BASE_URL.replace(/\/$/, ''); // '/booking'
/** Сервер, що не відповів за цей час, уже не відповість: без межі кнопка лишилась би «зайнятою» назавжди. */
const TIMEOUT_MS = 30_000;
export const api = createClient<paths>({ baseUrl: `${BASE}/api`, credentials: 'include', fetch: (r) => fetch(r, { signal: AbortSignal.timeout(TIMEOUT_MS) }) });

/** Помилка API у форматі контракту (`Error`): код, людське повідомлення, деталі. */
export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
  /** Заявку змінили, поки людина на неї дивилась: показане на екрані застаріло. */
  get stale() { return this.code === 'stale_version' || this.code === 'invalid_state'; }
  /** Порушення правил з 409 (`conflict`, `warnings_not_acknowledged`). */
  get violations(): S['Violation'][] {
    const d = this.details as { violations?: S['Violation'][] } | undefined;
    return d?.violations ?? [];
  }
}

/** Сеанс закінчився посеред роботи: оболонка (Shell) пропонує увійти й повертає на ту саму сторінку. */
export const SESSION_EXPIRED = 'ab-session-expired';

/** Відповідь без тіла або з чужим тілом (збій проксі): пояснити людською мовою, а не «Помилка 502». */
function plainMessage(status: number) {
  if (status === 429) return 'Забагато запитів поспіль. Зачекайте пів хвилини і спробуйте ще раз.';
  if (status === 401) return 'Сеанс закінчився. Увійдіть ще раз.';
  if (status === 403) return 'У вас немає доступу до цієї дії.';
  if (status === 404) return 'Такого запису вже немає.';
  if (status === 413) return 'Забагато даних в одному запиті.';
  if (status >= 500) return 'Сервер зараз не відповідає. Спробуйте за хвилину.';
  return `Дію не виконано (код ${status}).`;
}

/** Файл через запит: ім'я — з відповіді сервера, помилка — така сама, як у решти дій. */
export async function download(url: string, fallback: string) {
  let r: Response;
  try { r = await fetch(url, { credentials: 'same-origin' }); } catch { throw new ApiError(0, 'network', 'Немає зв\'язку із сервером. Перевірте інтернет і спробуйте ще раз.'); }
  if (!r.ok) {
    if (r.status === 401) window.dispatchEvent(new Event(SESSION_EXPIRED));
    const e = await r.json().catch(() => null) as Partial<S['Error']> | null;
    throw new ApiError(r.status, e?.code ?? 'error', e?.message ?? plainMessage(r.status));
  }
  const cd = r.headers.get('content-disposition') ?? '';
  const named = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1] ?? /filename="?([^";]+)/i.exec(cd)?.[1];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await r.blob());
  a.download = named ? decodeURIComponent(named) : fallback;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

type Result<T> = { data?: T; error?: unknown; response: Response };

/** Розгортає відповідь openapi-fetch: дані або ApiError. */
export async function call<T>(p: Promise<Result<T>>): Promise<T> {
  let r: Result<T>;
  try {
    r = await p;
  } catch (e) {
    if ((e as Error)?.name === 'TimeoutError') throw new ApiError(0, 'network', 'Сервер довго не відповідає. Перш ніж повторити дію, оновіть сторінку: можливо, її вже виконано.');
    throw new ApiError(0, 'network', 'Немає зв\'язку із сервером. Перевірте інтернет і спробуйте ще раз.');
  }
  if (!r.response.ok) {
    const e = (r.error && typeof r.error === 'object' ? r.error : {}) as Partial<S['Error']>;
    if (r.response.status === 401) window.dispatchEvent(new Event(SESSION_EXPIRED));
    throw new ApiError(r.response.status, e.code ?? 'error', e.message ?? plainMessage(r.response.status), e.details);
  }
  return r.data as T;
}

/** Адреса для завантаження файлу (Excel): GET з тими самими параметрами. */
export function fileUrl(path: string, query: Record<string, string | undefined>) {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v) as [string, string][]);
  return `${BASE}/api${path}?${qs}`;
}
