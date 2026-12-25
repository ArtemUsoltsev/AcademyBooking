/**
 * Клієнт API. Інтерфейс знає лише контракт `api/openapi.yaml`: типи в `schema.d.ts` згенеровано з нього
 * (`npm run gen:api -w web`). Щоб підключити IT Enterprise, досить, щоб їхній шар реалізував той самий контракт.
 */
import createClient from 'openapi-fetch';
import type { components, paths } from './schema';

export type S = components['schemas'];
export type Role = S['Role'];

export const BASE = import.meta.env.BASE_URL.replace(/\/$/, ''); // '/booking'
export const api = createClient<paths>({ baseUrl: `${BASE}/api`, credentials: 'include' });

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

type Result<T> = { data?: T; error?: unknown; response: Response };

/** Розгортає відповідь openapi-fetch: дані або ApiError. */
export async function call<T>(p: Promise<Result<T>>): Promise<T> {
  let r: Result<T>;
  try {
    r = await p;
  } catch {
    throw new ApiError(0, 'network', 'Немає зв\'язку із сервером. Перевірте інтернет і спробуйте ще раз.');
  }
  if (!r.response.ok) {
    const e = (r.error ?? {}) as Partial<S['Error']>;
    throw new ApiError(r.response.status, e.code ?? 'error', e.message ?? (r.response.status === 429 ? 'Забагато запитів поспіль. Зачекайте пів хвилини і спробуйте ще раз.' : `Помилка ${r.response.status}`), e.details);
  }
  return r.data as T;
}

/** Адреса для завантаження файлу (Excel): GET з тими самими параметрами. */
export function fileUrl(path: string, query: Record<string, string | undefined>) {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v) as [string, string][]);
  return `${BASE}/api${path}?${qs}`;
}
