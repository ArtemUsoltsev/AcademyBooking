// Сценарій 10, доповнення: заступник без чинного доручення (до початку і після строку) — порожній екран.
import { scenario, expect } from './e-lib.mjs';
await scenario('s10b', async (T) => {
  const adm = await T.as('u-admin');
  for (const x of (await adm.api('GET', '/delegations')).body) if (!x.revoked_at && new Date(x.valid_to) > new Date()) await adm.api('POST', `/delegations/${x.id}/revoke`);
  T.step('Вхід заступника без доручення: через форму входу');
  const dep = await T.as(null); await dep.go('/vhid');
  await dep.press(dep.getByRole('button', { name: /Марія Петренко/ })); await expect(dep.getByRole('button', { name: /Марія Петренко/ })).toHaveCount(0);
  await dep.waitForLoadState('networkidle'); await dep.reload(); await dep.waitForLoadState('networkidle');
  const t = await dep.locator('main').first().innerText();
  T.ok('екран після входу не порожній', t.trim().length > 0, `${dep.url()} «${t.slice(0, 200)}»`); await dep.shot('1-login');
  T.note('роль і права', JSON.stringify((await dep.api('GET', '/me')).body).slice(0, 700)); const r = await dep.api('GET', '/today'); T.note('/today', `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  T.note('меню', (await dep.locator('nav').first().innerText()).replace(/\n/g, ', '));
  T.step('Перемикач ролі'); const sel = dep.locator('header select'); T.note('ролі', (await sel.locator('option').allInnerTexts()).join('; '));
  T.step('Доручення почалося'); await adm.api('POST', '/delegations', { to_user_id: 'u-deputy', valid_from: new Date(Date.now() - 6e4).toISOString(), valid_to: new Date(Date.now() + 2 * 864e5).toISOString(), comment: 'Відрядження' });
  await dep.reload(); await T.sees('з дорученням екран є', dep.getByRole('heading', { name: 'Сьогодні' })); await dep.shot('2-active');
});
