// Мутаційна перевірка тестів сервера. Працює ЛИШЕ на копії репозиторію поза робочою текою:
//   node mutate.mjs --repo <шлях до копії> --out <файл.jsonl> [--only M01,B03] [--part 0/3] [--dry]
// Для кожної мутації: зіпсувати один рядок, запустити тести, записати, що впало, відновити файл (git checkout).
// Швидкий прохід — усі тести, крім test/api.test.ts (він іде ~30 с через генератор демо-даних);
// якщо швидкий прохід зелений — окремо запускається test/api.test.ts без тесту «генератор детермінований»
// (20 с; він порівнює два запуски того самого коду, тож зіпсоване правило його не зачіпає). Мутацію вбито, якщо впав хоч один тест.
// Повторний запуск з тим самим --out продовжує з місця зупинки.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import mutations from './mutations.mjs';

const arg = (name, def = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? def : process.argv[i + 1] ?? true;
};
const repo = resolve(arg('repo'));
const out = arg('out') ? resolve(arg('out')) : null;
const only = arg('only') ? String(arg('only')).split(',') : null;
const part = arg('part') ? String(arg('part')).split('/').map(Number) : null;
const dry = process.argv.includes('--dry');

if (!existsSync(join(repo, '.git')) || /worktrees|AcademyBooking[\\/](server|web|docs)/.test(repo)) {
  console.error('Відмова: --repo має вказувати на окрему копію поза робочою текою');
  process.exit(2);
}

/** Знайти місце мутації: рядок `line` (з 1) має містити `find`; без `line` — рівно одне входження у файлі. */
function locate(text, m) {
  const lines = text.split('\n');
  const hits = lines.map((l, i) => (l.includes(m.find) ? i : -1)).filter((i) => i >= 0);
  if (m.line) {
    if (!lines[m.line - 1]?.includes(m.find)) throw new Error(`${m.id}: у рядку ${m.line} немає шуканого тексту (є в рядках: ${hits.map((i) => i + 1).join(', ') || '—'})`);
    return { lines, at: m.line - 1 };
  }
  if (hits.length !== 1) throw new Error(`${m.id}: шуканий текст трапляється ${hits.length} разів (рядки ${hits.map((i) => i + 1).join(', ')}) — потрібен line`);
  return { lines, at: hits[0] };
}

function vitest(args) {
  const dir = mkdtempSync(join(tmpdir(), 'ab-mut-'));
  const file = join(dir, 'r.json');
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [join(repo, 'node_modules', 'vitest', 'vitest.mjs'), 'run', ...args, '--reporter=json', `--outputFile=${file}`],
    { cwd: join(repo, 'server'), encoding: 'utf8', timeout: 360_000, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  const ms = Date.now() - t0;
  if (r.error?.code === 'ETIMEDOUT') return { failed: ['(час вийшов: тести не завершились за 6 хв)'], total: 0, ms, timeout: true };
  if (!existsSync(file)) return { failed: [`(тести не запустились: ${(r.stderr || r.stdout || '').slice(-300)})`], total: 0, ms, crashed: true };
  const j = JSON.parse(readFileSync(file, 'utf8'));
  const failed = [];
  for (const f of j.testResults) {
    const name = f.name.split(/[\\/]/).pop();
    const bad = f.assertionResults.filter((a) => a.status === 'failed');
    for (const a of bad) failed.push(`${name} › ${a.fullName}`);
    if (f.status === 'failed' && !bad.length) failed.push(`${name} › (файл не завантажився: ${(f.message || '').slice(0, 160)})`);
  }
  return { failed, total: j.numTotalTests, ms };
}

let list = only ? only.map((id) => mutations.find((m) => m.id === id)).filter(Boolean) : mutations; // --only задає й порядок
if (part) list = list.filter((_, i) => i % part[1] === part[0]);
if (out && existsSync(out) && !dry) {
  const done = new Set(readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).id));
  list = list.filter((m) => !done.has(m.id));
}

// спершу перевіряємо, що кожна мутація знаходить своє місце і справді щось змінює
for (const m of list) {
  const { lines, at } = locate(readFileSync(join(repo, m.file), 'utf8'), m);
  if (lines[at].replace(m.find, m.replace) === lines[at]) throw new Error(`${m.id}: заміна нічого не змінює`);
  if (dry) console.log(`${m.id}\t${m.file}:${at + 1}\t${m.rule}`);
}
if (dry) process.exit(0);

for (const m of list) {
  const path = join(repo, m.file);
  const original = readFileSync(path, 'utf8');
  const { lines, at } = locate(original, m);
  lines[at] = lines[at].replace(m.find, m.replace);
  writeFileSync(path, lines.join('\n'));
  let res;
  try {
    const fast = vitest(['--exclude', 'test/api.test.ts']);
    res = { phase: 'fast', ...fast };
    if (!fast.failed.length) {
      const api = vitest(['test/api.test.ts', '-t', '^(?!.*генератор детермінований).*$']);
      res = { phase: 'fast+api', failed: api.failed, total: fast.total + api.total, ms: fast.ms + api.ms, timeout: api.timeout, crashed: api.crashed };
    }
  } finally {
    spawnSync('git', ['checkout', '--', m.file], { cwd: repo });
    if (readFileSync(path, 'utf8') !== original) writeFileSync(path, original);
  }
  const row = { id: m.id, file: m.file, line: at + 1, rule: m.rule, find: m.find, replace: m.replace, killed: res.failed.length > 0, phase: res.phase, tests_run: res.total, ms: res.ms, failed: res.failed, ...(res.timeout ? { timeout: true } : {}), ...(res.crashed ? { crashed: true } : {}) };
  if (out) appendFileSync(out, JSON.stringify(row) + '\n');
  console.log(`${m.id} ${row.killed ? 'ВБИТО' : 'ВИЖИЛА'} (${res.failed.length} тестів, ${Math.round(res.ms / 1000)} с) ${m.rule}`);
}
