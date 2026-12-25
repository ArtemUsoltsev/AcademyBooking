/**
 * Дні подач послуг. `day: ''` — перший день заходу. `at` — рядок дня, до якого належить подача, коли за датою це не визначити:
 * посеред перенесення два дні на мить мають одну дату або дату стерли, щоб набрати іншу.
 */
export type Serving = { day?: string; at?: number };

const first = (dates: string[]) => dates.filter(Boolean).sort()[0] ?? '';

/**
 * Дні змінили — подачі їдуть кожна за своїм рядком дня, а не за датою.
 * @param was дати рядків до зміни, @param now — після; порожній рядок замість дати, якої ще немає
 * @param idOf послуга за ключем рядка: подачі однієї послуги — кілька рядків
 * @param dropped номер прибраного рядка
 */
export function moveServings<T extends Serving>(items: Record<string, T>, was: string[], now: string[], idOf: (key: string) => string, dropped = -1): Record<string, T> {
  const placed = Object.entries(items).map(([key, v]) => {
    const day = v.day || first(was);
    // людина могла сама вибрати інший день: тоді збережений рядок застарів, шукаємо за датою
    const own = v.at != null && v.at < was.length && (!was[v.at] || was[v.at] === day) ? v.at : was.indexOf(day);
    // прибрали один із двох рядків того самого дня — подача лишається на іншому
    const at = own < 0 ? -1 : own === dropped ? now.indexOf(day) : dropped >= 0 && own > dropped ? own - 1 : own;
    return { key, v, at, day: at >= 0 && now[at] ? now[at] : day, lost: own >= 0 && own === dropped && at < 0 };
  });
  const out: Record<string, T> = {};
  for (const p of placed) {
    if (p.lost) {
      // подачу прибраного дня видаляємо; єдину подачу послуги лишаємо на першому дні, щоб послуга не зникла мовчки
      if (placed.some((x) => x !== p && !x.lost && idOf(x.key) === idOf(p.key)) || out[p.key]) continue;
      p.day = first(now);
      p.at = now.indexOf(p.day);
      p.lost = false;
    }
    const { at: _old, ...rest } = p.v;
    out[p.key] = { ...rest, day: p.day === first(now) ? '' : p.day, ...(p.at >= 0 && now.indexOf(p.day) !== p.at ? { at: p.at } : {}) } as T;
  }
  return out;
}
