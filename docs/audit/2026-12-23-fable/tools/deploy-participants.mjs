// Додає на локальний сервер аудиту шість вигаданих учасників (адреси example.com, листи вимкнено),
// щоб виміряти ціну маскування даних людей у відповідях гостю (domain/privacy.ts).
const base = process.argv[2] ?? 'http://localhost:8835/booking';
if (!/^http:\/\/(localhost|127\.0\.0\.1):883[56]\//.test(base)) throw new Error('лише локальний сервер аудиту');
let cookie = '';
const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', cookie }, body: b ? JSON.stringify(b) : undefined }); const sc = r.headers.getSetCookie?.() ?? []; if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; '); return { status: r.status, text: await r.text() }; };
await call('POST', '/auth/guest', { persona_id: 'u-admin' });
const names = ['Олена Тестова', 'Ігор Перевірний', 'Марія Аудитна', 'Степан Вимірний', 'Ганна Навантажна', 'Петро Стендовий'];
for (const [i, n] of names.entries()) {
  const r = await call('POST', '/demo/participants', { full_name: n, email: `audit${i + 1}@example.com`, roles: i === 0 ? ['admin'] : ['customer'], company_id: 'co-energo' });
  console.log(r.status, r.text.slice(0, 90));
}
console.log((await call('GET', '/demo/status')).text);
