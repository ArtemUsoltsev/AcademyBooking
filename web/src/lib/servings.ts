/** Дні подач послуг. `day: ''` — перший день заходу; коли дні змінюються, подачі мають лишитися при своїх днях. */
export type Serving = { day?: string };

/**
 * @param was дні заходу до зміни, @param now — після (обидва за зростанням, лише справжні дати)
 * @param dropped день прибрали зовсім, а не стерли дату, щоб набрати іншу
 * @param idOf послуга за ключем рядка: подачі однієї послуги — кілька рядків
 */
export function moveServings<T extends Serving>(items: Record<string, T>, was: string[], now: string[], idOf: (key: string) => string, dropped = false): Record<string, T> {
  const added = now.filter((d) => !was.includes(d));
  const dayOf = (v: T) => v.day || was[0] || '';
  const stays = (v: T) => now.includes(dayOf(v));
  const out: Record<string, T> = {};
  for (const [key, v] of Object.entries(items)) {
    let day = dayOf(v);
    if (!stays(v)) {
      if (added.length === 1) day = added[0]; // день перенесли — подача їде з ним
      else if (dropped) {
        // подачу прибраного дня видаляємо; єдину подачу послуги лишаємо на першому дні, щоб послуга не зникла мовчки
        if (Object.entries(items).some(([k, x]) => k !== key && idOf(k) === idOf(key) && stays(x))) continue;
        day = now[0] ?? '';
      }
    }
    out[key] = { ...v, day: day === now[0] ? '' : day };
  }
  return out;
}
