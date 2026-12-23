import { useCallback, useRef } from 'react';

/**
 * Дія, яку не можна виконати двічі: створити, надіслати. `busy` кнопки вмикається лише після перемальовування,
 * тож друге натискання подвійного кліку встигало створити дубль. Замок тут спрацьовує одразу; відпускає його лише невдача:
 * після успіху екран змінюється.
 */
export function useOnce() {
  const running = useRef(false);
  return useCallback(async (run: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    try { await run(); } catch { running.current = false; } // помилку показує мутація
  }, []);
}
