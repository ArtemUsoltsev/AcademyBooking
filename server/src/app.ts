// HTTP-застосунок: усі маршрути API беруться з контракту api/openapi.yaml і ведуть до обробника з тим самим operationId.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Db } from './db/db.ts';
import { actorFromSession, SESSION_COOKIE } from './domain/auth.ts';
import { ApiError } from './domain/errors.ts';
import { checkShape, MAX_BODY_BYTES } from './domain/limits.ts';
import { check, contract, contractText, operations } from './http/contract.ts';
import { peopleMask } from './domain/privacy.ts';
import { FileResult, handlers, hidesPeople, type AppConfig, type Ctx } from './http/handlers.ts';

const LOGIN = ['loginGuest', 'loginInvite', 'loginLink'];

export function missingHandlers() {
  return operations().map((o) => o.id).filter((id) => !handlers[id]);
}

// Лише власні скрипти й запити; фото залів — з сайту Академії; вбудовані стилі потрібні листам у «Скриньці демо» (рамка srcdoc успадковує ці правила)
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: https://academydtek.com", "font-src 'self'",
  "connect-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
].join('; ');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon',
};

/** Запит, що змінює дані, прийшов зі сторінки іншого сайту. Новіші браузери кажуть про це самі (Sec-Fetch-Site), старіші — адресою сторінки. */
function fromOtherSite(c: Context, publicUrl: string) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return false;
  const site = c.req.header('sec-fetch-site');
  if (site) return site !== 'same-origin' && site !== 'none';
  const origin = c.req.header('origin');
  if (!origin) return false; // не браузер
  try {
    const host = new URL(origin).host;
    return host !== c.req.header('host') && host !== new URL(publicUrl).host;
  } catch {
    return true;
  }
}

/** `problems` — що зараз працює погано (фонові правила, пошта): сервер відповідає, але хтось має подивитися. */
export function createApp(db: Db, cfg: AppConfig, webDir?: string, problems: () => string[] = () => []) {
  const app = new Hono<{ Variables: { requestId: string; op?: string; user?: string } }>();
  const base = cfg.basePath.replace(/\/$/, '');
  const api = `${base}/api`;
  const cookiePath = base || '/';

  app.onError((err, c) => {
    if (err instanceof ApiError) return c.json({ code: err.code, message: err.message, details: err.details }, err.status as any);
    if (err instanceof SyntaxError) return c.json({ code: 'bad_json', message: 'Тіло запиту — некоректний JSON' }, 400);
    // запасна сітка: посилання на неіснуючий запис чи порушене обмеження бази — це помилка запиту, а не сервера
    const msg = String((err as Error)?.message ?? '');
    if ((err as { code?: string })?.code === 'ERR_SQLITE_ERROR' && /FOREIGN KEY|CHECK constraint|UNIQUE constraint|NOT NULL constraint/.test(msg))
      return c.json({ code: 'bad_reference', message: /UNIQUE/.test(msg) ? 'Такий запис уже є' : 'Дані запиту посилаються на запис, якого немає, або мають неприпустиме значення' }, 400);
    // за номером із повідомлення людини знаходять саме цей рядок журналу; самих даних запиту тут немає
    const id = c.get('requestId');
    console.error(JSON.stringify({ at: new Date().toISOString(), request: id, op: c.get('op') ?? c.req.path, user: c.get('user') ?? null, error: msg }), '\n', err);
    return c.json({ code: 'internal', message: `Внутрішня помилка сервера. Номер для підтримки: ${id}` }, 500);
  });

  // Особисті посилання (/i/<токен>, /t/<токен>) не мають витікати в Referer; стенд не індексується пошуковиками.
  app.use('*', async (c, next) => {
    const id = randomUUID().slice(0, 8);
    c.set('requestId', id);
    await next();
    c.header('X-Request-Id', id);
    // у відповідях API — люди й заявки: ні браузер, ні проксі не мають їх зберігати
    if (c.req.path.startsWith(`${api}/`)) {
      c.header('Cache-Control', 'no-store');
      c.header('X-Contract-Version', contract.info.version);
    }
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    c.header('X-Frame-Options', 'SAMEORIGIN');
    c.header('Content-Security-Policy', CSP);
  });
  app.use(`${api}/*`, bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ code: 'body_too_large', message: 'Запит завеликий. Скоротіть текст або кількість днів і позицій' }, 413) }));

  app.use(`${api}/*`, async (c, next) => {
    if (fromOtherSite(c, cfg.publicUrl)) return c.json({ code: 'cross_site', message: 'Запит прийшов з іншого сайту. Відкрийте сервіс і повторіть дію там' }, 403);
    return next();
  });

  app.get(`${api}/openapi.yaml`, (c) => c.body(contractText, 200, { 'content-type': 'text/yaml; charset=utf-8' }));
  // справний — це коли відповідає й база: без неї застосунок лише віддає сторінки
  app.get(`${base}/healthz`, (c) => {
    try {
      db.all('SELECT * FROM rooms'); // саме рядки, а не кількість: без залів не працює жоден екран
      const bad = problems();
      return c.json(bad.length ? { ok: true, problems: bad } : { ok: true });
    } catch (e) {
      console.error('Перевірка стану: база не відповідає —', (e as Error).message);
      return c.json({ ok: false }, 503);
    }
  });

  for (const op of operations()) {
    const handler = handlers[op.id];
    if (!handler) continue;
    app.on(op.method.toUpperCase(), `${api}${op.honoPath}`, async (c) => {
      const token = getCookie(c, SESSION_COOKIE);
      const actor = actorFromSession(db, token);
      c.set('op', op.id);
      c.set('user', actor?.userId);
      if (!op.public && !actor) throw new ApiError(401, 'unauthorized', 'Потрібен вхід');

      const params = { ...c.req.param() } as Record<string, string>;
      check(op.validateParams, params, 'шлях');
      const query: Record<string, any> = { ...c.req.query() };
      check(op.validateQuery, query, 'параметри');
      checkShape(query);
      let body: any = undefined;
      if (op.validateBody) {
        const text = await c.req.text();
        if (!text) {
          if (op.bodyRequired) throw new ApiError(400, 'validation_error', 'Потрібне тіло запиту');
          body = {};
        } else {
          // чужа сторінка може надіслати форму без попиту браузера, але не JSON
          if (!/^application\/json\b/i.test(c.req.header('content-type') ?? '')) throw new ApiError(415, 'unsupported_media_type', 'Тіло запиту має бути application/json');
          body = JSON.parse(text);
        }
        checkShape(body);
        check(op.validateBody, body, 'тіло');
      }

      const ctx: Ctx = {
        db, cfg, actor, params, query, body, token,
        setSession: (t) => setCookie(c, SESSION_COOKIE, t, { path: cookiePath, httpOnly: true, secure: cfg.secureCookie, sameSite: 'Lax', maxAge: 30 * 24 * 3600 }),
        clearSession: () => deleteCookie(c, SESSION_COOKIE, { path: cookiePath }),
      };
      const result = await handler(ctx);
      if (result instanceof Response) return result;
      if (result instanceof FileResult)
        return c.body(new Uint8Array(result.buffer), 200, {
          'content-type': result.type,
          'content-disposition': `attachment; filename="${result.filename}"`,
        });
      if (op.successStatus === 204 || op.successStatus === 202) return c.body(null, op.successStatus as 204);
      // вхід за посиланням відповідає вже новій особі, решта — тій, що питала: гостю прибираємо дані справжніх людей
      const safe = hidesPeople(ctx) && !LOGIN.includes(op.id) ? peopleMask(db)(result) : result;
      return c.json(safe as object, op.successStatus as 200);
    });
  }
  app.all(`${api}/*`, (c) => c.json({ code: 'not_found', message: 'Такої операції немає в контракті' }, 404));

  // Інтерфейс (етап 5): статичні файли зі збірки, усі інші адреси — index.html (маршрутизація у браузері)
  app.get(`${base}/*`, (c) => {
    if (!webDir || !existsSync(join(webDir, 'index.html')))
      return c.text('AcademyBooking: API працює, інтерфейс не зібрано (npm run build -w web). Контракт: ' + `${api}/openapi.yaml`);
    let rel: string;
    try {
      rel = decodeURIComponent(c.req.path.slice(base.length)).replace(/^\/+/, '');
    } catch {
      return c.text('Некоректна адреса', 400);
    }
    const file = normalize(join(webDir, rel));
    if (rel && file.startsWith(normalize(webDir + '/')) && existsSync(file) && extname(file))
      return c.body(readFileSync(file), 200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
    // файл зі збірки, якого вже немає (сторінку відкрито до оновлення), — це 404, а не головна сторінка замість скрипта
    if (rel.startsWith('assets/')) return c.text('Такого файлу немає', 404);
    c.header('Cache-Control', 'no-cache');
    return c.html(readFileSync(join(webDir, 'index.html'), 'utf8'));
  });
  if (base) app.get('/', (c) => c.redirect(`${base}/`));
  return app;
}
