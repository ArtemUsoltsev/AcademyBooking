import { vi } from 'vitest';
// лише в копії для аудиту: підміна системного часу, щоб побачити, чи залежать тести від дати запуску
if (process.env.FAKE_NOW) vi.useFakeTimers({ toFake: ['Date'], now: new Date(process.env.FAKE_NOW) });
