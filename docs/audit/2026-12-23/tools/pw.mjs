// Спільний вхід для скриптів аудиту: Playwright з node_modules secretsanta (у цьому репо його немає).
export * from 'file:///C:/Claude/secretsanta/node_modules/playwright/index.mjs';
/** Увійти персоною: контекст отримує cookie сесії. port — 8801…8806 */
export async function loginAs(ctx, port, persona) {
  const r = await ctx.request.post(`http://localhost:${port}/booking/api/auth/guest`, { data: { persona_id: persona } });
  if (!r.ok()) throw new Error(`login ${persona}: ${r.status()}`);
}
