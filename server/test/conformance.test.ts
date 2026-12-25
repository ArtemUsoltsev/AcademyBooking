// Набір для ІТ (api/conformance) має проходити на нашому сервері й справді ловити розбіжності.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { Db } from '../src/db/db.ts';
import { initStand } from '../src/demo/stand.ts';
import { clock } from '../src/domain/time.ts';
import { operations } from '../src/http/contract.ts';
import { mailConfigFromEnv } from '../src/mail/queue.ts';
import { NOW } from './helpers.ts';
// @ts-expect-error — скрипт для ІТ, без типів
import { check } from '../../api/conformance/check.mjs';
// @ts-expect-error — скрипт для ІТ, без типів
import { diff } from '../../api/conformance/diff.mjs';

const YAML = createRequire(import.meta.url)('yaml');
const read = () => YAML.parse(readFileSync(new URL('../../api/openapi.yaml', import.meta.url), 'utf8'));
afterEach(() => clock.set(null));

describe('набір перевірок для ІТ', () => {
  it('наш сервер проходить його повністю; зіпсована відповідь — ні', { timeout: 60_000 }, async () => {
    clock.set(NOW);
    const db = new Db(':memory:');
    initStand(db, { seed: 7, now: NOW });
    clock.set(NOW);
    const app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir: '.', secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null });
    const send = async (url: string, init: RequestInit) => app.request(url, init);
    const r = await check({ api: '/booking/api', guest: true, write: true, fetch: send, now: clock.now().getTime() });
    expect(r.problems).toEqual([]);
    expect(r.rules.length).toBeGreaterThan(17);
    expect(r.requests).toBeGreaterThan(100);
    const broken = async (url: string, init: RequestInit) => {
      const res = await send(url, init);
      return url.includes('/reference') && res.status === 200 ? new Response(JSON.stringify({ ...(await res.json()), companies: 'x' }), { headers: { 'content-type': 'application/json' } }) : res;
    };
    expect((await check({ api: '/booking/api', guest: true, fetch: broken, now: clock.now().getTime() })).problems.join()).toMatch(/getReference.*companies/);
  });
  it('порівняння версій бачить несумісні зміни', () => {
    expect(diff(read(), read())).toMatchObject({ breaking: [], added: [], raised: false });
    const next = read();
    delete next.components.schemas.Room.properties.capacity;
    next.components.schemas.BookingFields.properties.title.maxLength = 50;
    delete next.paths['/today'];
    const { breaking } = diff(read(), next);
    expect(breaking.join('\n')).toMatch(/Room\.capacity: поле зникло/);
    expect(breaking.join('\n')).toMatch(/title: maxLength 200 → 50/);
    expect(breaking.join('\n')).toMatch(/getToday: операцію прибрано/);
  });
  it('приклади запитів проходять власну схему', () => {
    const withExample = operations().filter((o) => read().paths[o.path]?.[o.method]?.requestBody?.content?.['application/json']?.example);
    expect(withExample.length).toBeGreaterThan(5);
    const paths = read().paths;
    for (const o of withExample) { o.validateBody!(paths[o.path][o.method].requestBody.content['application/json'].example); expect(o.validateBody!.errors, o.id).toBeNull(); }
  });
});
