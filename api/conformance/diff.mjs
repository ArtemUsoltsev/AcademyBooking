// Порівняння двох версій контракту: що зламає наявний фронт або бекенд.
//   git show <коміт>:api/openapi.yaml > old.yaml && node api/conformance/diff.mjs old.yaml [api/openapi.yaml]
// Вихід 1 — є несумісні зміни, а старшу частину версії (до 1.0 — середню) не підняли.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const YAML = createRequire(new URL('../../server/package.json', import.meta.url))('yaml');

export function diff(a, b) {
  const breaking = [], added = [];
  const get = (doc, s) => { for (let n = 0; s?.$ref && n < 20; n++) s = s.$ref.slice(2).split('/').reduce((x, k) => x?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], doc); return s; };
  const types = (s) => [s.type ?? []].flat();
  /** `out` — відповідь (читає фронт), інакше запит (читає бекенд): несумісність у них дзеркальна. */
  const seen = new Set();
  function schema(x, y, at, out) {
    const key = `${out}${x?.$ref ?? ''}|${y?.$ref ?? ''}`;
    if (x?.$ref && y?.$ref) { if (seen.has(key)) return; seen.add(key); at = `${y.$ref.split('/').pop()}${out ? '' : ' (запит)'}`; }
    x = get(a, x); y = get(b, y);
    if (!x || !y) return;
    const [narrow, wide] = out ? [y, x] : [x, y]; // нове значення має вміщатися: у відповіді — у старе, у запиті — навпаки
    const lost = types(narrow).filter((t) => types(wide).length && !types(wide).includes(t) && !(t === 'integer' && types(wide).includes('number')));
    if (lost.length) breaking.push(`${at}: тип ${types(x).join('|')} став ${types(y).join('|')}`);
    if (x.enum && y.enum) { const d = (out ? y.enum : x.enum).filter((v) => !(out ? x.enum : y.enum).includes(v)); if (d.length) (out ? added : breaking).push(`${at}: ${out ? 'нові значення' : 'більше не приймає'} ${d.join(', ')}`); }
    if (!out) for (const k of ['maxLength', 'maxItems', 'maximum']) if (y[k] != null && (x[k] == null || y[k] < x[k])) breaking.push(`${at}: ${k} ${x[k] ?? 'без межі'} → ${y[k]}`);
    const px = x.properties ?? {}, py = y.properties ?? {};
    for (const k of Object.keys(px)) {
      if (!(k in py)) breaking.push(`${at}.${k}: поле зникло`);
      else {
        if (out && x.required?.includes(k) && !y.required?.includes(k)) breaking.push(`${at}.${k}: поле вже не обов'язкове у відповіді`);
        schema(px[k], py[k], `${at}.${k}`, out);
      }
    }
    for (const k of Object.keys(py)) if (!(k in px)) (!out && y.required?.includes(k) ? breaking : added).push(`${at}.${k}: нове${!out && y.required?.includes(k) ? " обов'язкове" : ''} поле`);
    if (!out) for (const k of y.required ?? []) if (k in px && !x.required?.includes(k)) breaking.push(`${at}.${k}: стало обов'язковим у запиті`);
    if (x.items && y.items) schema(x.items, y.items, `${at}[]`, out);
    for (const k of ['allOf', 'anyOf', 'oneOf']) x[k]?.forEach((s, i) => y[k]?.[i] && schema(s, y[k][i], at, out));
  }
  const list = (doc) => Object.fromEntries(Object.entries(doc.paths).flatMap(([p, i]) => Object.entries(i).filter(([, o]) => o?.operationId).map(([m, o]) => [o.operationId, { m, p, o }])));
  const oa = list(a), ob = list(b);
  for (const [id, x] of Object.entries(oa)) {
    const y = ob[id];
    if (!y) { breaking.push(`${id}: операцію прибрано`); continue; }
    if (x.m !== y.m || x.p !== y.p) breaking.push(`${id}: ${x.m} ${x.p} → ${y.m} ${y.p}`);
    const body = (o) => o.requestBody?.content?.['application/json']?.schema;
    if (body(x.o) && body(y.o)) schema(body(x.o), body(y.o), `${id} (запит)`, false);
    else if (!body(x.o) && body(y.o) && y.o.requestBody.required) breaking.push(`${id}: тіло запиту стало обов'язковим`);
    for (const s of Object.keys(x.o.responses).filter((c) => c < '300')) {
      if (!y.o.responses[s]) { breaking.push(`${id}: немає відповіді ${s}`); continue; }
      const c = (doc, r) => get(doc, r)?.content?.['application/json']?.schema;
      schema(c(a, x.o.responses[s]), c(b, y.o.responses[s]), `${id} ${s}`, true);
    }
    const name = (doc, o) => (o.parameters ?? []).map((p) => get(doc, p));
    for (const p of name(b, y.o)) if (p.required && !name(a, x.o).some((q) => q.name === p.name && q.required)) breaking.push(`${id}: параметр ${p.name} став обов'язковим`);
    for (const p of name(a, x.o)) if (!name(b, y.o).some((q) => q.name === p.name)) breaking.push(`${id}: параметр ${p.name} прибрано`);
  }
  for (const id of Object.keys(ob)) if (!oa[id]) added.push(`${id}: нова операція`);
  const [ma, na] = a.info.version.split('.').map(Number), [mb, nb] = b.info.version.split('.').map(Number);
  return { breaking: [...new Set(breaking)], added: [...new Set(added)], raised: mb > ma || (mb === 0 && nb > na) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = (f) => YAML.parse(readFileSync(f, 'utf8'));
  const [, , old, cur = new URL('../openapi.yaml', import.meta.url)] = process.argv;
  if (!old) { console.error('Вкажіть файл попередньої версії контракту'); process.exit(2); }
  const x = read(old), y = read(cur), r = diff(x, y);
  console.log(`${x.info.version} → ${y.info.version}`);
  console.log(`\nНесумісні зміни (${r.breaking.length}):\n${r.breaking.map((s) => `- ${s}`).join('\n')}\n\nДодано (${r.added.length}):\n${r.added.map((s) => `- ${s}`).join('\n')}`);
  process.exit(r.breaking.length && !r.raised ? 1 : 0);
}
