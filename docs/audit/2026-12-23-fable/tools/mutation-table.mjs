// Таблиця мутацій для parts/tests.md з data/mutations.jsonl: node mutation-table.mjs <mutations.jsonl> [--pending]
import { readFileSync } from 'node:fs';
import mutations from './mutations.mjs';
const rows = new Map(readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.id, r]));
const short = (f) => f.replace('server/src/', '');
const cell = (s) => String(s).replace(/\|/g, '/');
if (process.argv.includes('--pending')) {
  for (const m of mutations) if (!rows.has(m.id)) console.log(`| ${m.id} | ${short(m.file)}${m.line ? ':' + m.line : ''} | ${cell(m.rule)} |`);
} else {
  let k = 0, s = 0;
  for (const m of mutations) {
    const r = rows.get(m.id);
    if (!r) continue;
    r.killed ? k++ : s++;
    const first = r.failed[0] ? cell(r.failed[0]).slice(0, 150) + (r.failed.length > 1 ? ` (і ще ${r.failed.length - 1})` : '') : '—';
    console.log(`| ${r.id} | ${short(r.file)}:${r.line} | ${cell(r.rule)} | ${r.killed ? 'вбито' : '**ВИЖИЛА**'} | ${first} |`);
  }
  console.error(`усього ${k + s}, вбито ${k}, вижило ${s}`);
}
