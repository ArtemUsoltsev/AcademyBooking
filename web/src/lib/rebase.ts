/**
 * Зведення трьох станів форми, коли заявку тим часом змінили: з чим людина почала (`base`), що ввела (`mine`),
 * що в заявці тепер (`theirs`). Власні зміни лишаються, чужі підставляються. Те, що змінили обоє, лишається своїм
 * і потрапляє в `clash`: людина бачить обидва значення й вирішує сама.
 */
export function rebase<T extends object>(base: T, mine: T, theirs: T) {
  const form = { ...theirs };
  const taken: (keyof T)[] = [];
  const clash: (keyof T)[] = [];
  for (const k of Object.keys(mine) as (keyof T)[]) {
    const iChanged = !same(mine[k], base[k]);
    if (iChanged) form[k] = mine[k];
    if (!same(theirs[k], base[k]) && !same(theirs[k], mine[k])) (iChanged ? clash : taken).push(k);
  }
  return { form, taken, clash };
}

/** Однаковий вміст; порядок ключів (послуги, техніка) значення не має. */
const same = (a: unknown, b: unknown) => stable(a) === stable(b);
const stable = (v: unknown) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.entries(x as object).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
