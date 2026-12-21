// Збирає design/showcase.html з showcase.src.html: вбудовує спрайт іконок
// (зовнішній <use href="icons.svg#..."> не працює з file://) і фото залів з data/halls.json.
// Запуск: node design/build-showcase.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, 'showcase.src.html'), 'utf8');
const icons = readFileSync(join(here, 'icons.svg'), 'utf8').replace(/<!--[\s\S]*?-->\n?/g, '');
const halls = JSON.parse(readFileSync(join(here, '..', 'data', 'halls.json'), 'utf8'));

const ids = [...icons.matchAll(/<symbol id="(i-[a-z-]+)"/g)].map(m => m[1]);
let out = src
  .replace('<!--ICONS-->', icons.trim())
  .replace('<!--ICON-GRID-->', ids.map(id =>
    `<figure><svg class="ab-icon ab-icon--lg" aria-hidden="true"><use href="#${id}"/></svg><figcaption>${id.slice(2)}</figcaption></figure>`).join('\n'))
  .replace(/\{\{img:([^}]+)\}\}/g, (_, name) => {
    const h = halls.find(x => x.name === name);
    if (!h || !h.images?.length) throw new Error(`Немає фото для залу ${name}`);
    return h.images[0];
  });

if (/\{\{|<!--ICON/.test(out)) throw new Error('Лишились незамінені мітки');
writeFileSync(join(here, 'showcase.html'), out);
console.log(`showcase.html: ${ids.length} іконок`);
