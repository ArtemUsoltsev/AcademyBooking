/**
 * Незбережена заявка в sessionStorage. Ключ містить людину: на спільному комп'ютері наступний користувач
 * не має побачити чуже введення, а виходом воно стирається.
 */
const PREFIX = 'ab-wizard:';
export const wizardKey = (userId: string, bookingId?: string) => `${PREFIX}${userId}:${bookingId ?? 'new'}`;

const keys = () => { try { return Object.keys(sessionStorage).filter((k) => k.startsWith(PREFIX)); } catch { return []; } };
export const hasUnsavedBooking = () => keys().some((k) => !k.endsWith(':draft') && !k.endsWith(':key'));
export const clearUnsavedBookings = () => keys().forEach((k) => sessionStorage.removeItem(k));
