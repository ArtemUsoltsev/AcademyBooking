// Правило власника: в інтерфейсі, листах і контракті немає емоджі й символів-замінників іконок (→ × ★ ✓ …).
// Значки — лише SVG зі спрайта design/icons.svg, решта — словами («3 шт.», «було 3, стало 10»).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = (rel: string) => new URL(rel, import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const BINARY = /\.(woff2?|png|jpe?g|gif|webp|ico|pdf|sqlite)$/i;

function walk(dir: string, out: string[] = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (!BINARY.test(f)) out.push(p);
  }
  return out;
}

/** Символи, якими підміняють іконки або слова. Типографські тире, лапки й «…» дозволені. */
const SUBSTITUTES = /[×→←↑↓↔⇒⇐✓✔✗✘✕✖★☆•►▶◀▲▼◆◇●○■□♦♥]/u;

/** Коментарі в коді для розробників, тож символи там не заважають: перевіряємо лише рядки й розмітку. */
function stripComments(src: string, file: string) {
  const keepLines = (m: string) => m.replace(/[^\n]/g, ''); // номери рядків у звіті лишаються правильними
  if (/\.(html?)$/i.test(file)) return src.replace(/<!--[\s\S]*?-->/g, keepLines);
  return src
    .replace(/\/\*[\s\S]*?\*\//g, keepLines)
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
}

const uiFiles = () => [...walk(here('../src')), ...walk(here('../../web/src')), ...walk(here('../../design'))];

describe('тексти без емоджі й символів-замінників', () => {
  it('у коді сервера, інтерфейсу, дизайну й контракті немає емоджі', () => {
    const files = [...uiFiles(), here('../../api/openapi.yaml'), here('../../web/index.html')];
    const bad = files.filter((f) => /\p{Extended_Pictographic}/u.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });

  it('у рядках інтерфейсу й листів немає символів-замінників іконок', () => {
    // web/src/api/schema.d.ts генерується з контракту, там лише коментарі
    const files = uiFiles().filter((f) => /\.(tsx?|css|html?|svg)$/i.test(f) && !/schema\.d\.ts$/.test(f));
    const bad = files.flatMap((f) =>
      stripComments(readFileSync(f, 'utf8'), f)
        .split('\n')
        .map((line, i) => ({ line, i }))
        .filter(({ line }) => SUBSTITUTES.test(line))
        .map(({ line, i }) => `${f.replace(/.*AcademyBooking[\\/]/, '')}:${i + 1}: ${line.trim().slice(0, 120)}`),
    );
    expect(bad).toEqual([]);
  });
});
