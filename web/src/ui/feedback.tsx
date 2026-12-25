/**
 * Відгук на дії (аудит 2026-12-21): короткі повідомлення про результат і підтвердження незворотних дій.
 *   announce('Заявку погоджено')                     — видиме повідомлення на 5 с + оголошення для скринрідера;
 *   if (await confirmAction({ title, body, confirm })) — діалог «Скасувати / <confirm>», true після підтвердження.
 * Стан живе в модулі, тому викликати можна будь-де (обробники, onSuccess); показує <FeedbackHost/> у корені.
 */
import { useSyncExternalStore, type ReactNode } from 'react';
import { Btn, Dialog, Icon } from './ui';

type Tone = 'success' | 'info' | 'danger';
type Toast = { id: number; text: string; tone: Tone };
type Ask = { title: string; body?: ReactNode; confirm: string; cancel?: string; danger?: boolean; resolve: (ok: boolean) => void };

let toasts: Toast[] = [];
let ask: Ask | null = null;
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function announce(text: string, tone: Tone = 'success') {
  const id = ++seq;
  toasts = [...toasts.slice(-2), { id, text, tone }];
  emit();
  if (tone !== 'danger') setTimeout(() => dismiss(id), 6000); // помилку людина закриває сама, коли прочитає
}
const dismiss = (id: number) => { toasts = toasts.filter((t) => t.id !== id); emit(); };

export function confirmAction(o: Omit<Ask, 'resolve'>): Promise<boolean> {
  ask?.resolve(false);
  return new Promise((resolve) => { ask = { ...o, resolve }; emit(); });
}

function close(ok: boolean) {
  const a = ask;
  ask = null;
  emit();
  a?.resolve(ok);
}

export function FeedbackHost() {
  const list = useSyncExternalStore(subscribe, () => toasts);
  const a = useSyncExternalStore(subscribe, () => ask);
  return (
    <>
      <div className="ab-toasts" role="status" aria-live="polite">
        {list.map((t) => (
          <div key={t.id} className={`ab-toast ab-toast--${t.tone}`}>
            <Icon name={t.tone === 'danger' ? 'x-circle' : t.tone === 'info' ? 'info' : 'check-circle'} size="sm" />{t.text}
            {t.tone === 'danger' && <button type="button" className="ab-iconbtn ab-toast__x" aria-label="Закрити повідомлення" onClick={() => dismiss(t.id)}><Icon name="x" size="sm" /></button>}
          </div>
        ))}
      </div>
      <Dialog open={!!a} title={a?.title ?? ''} onClose={() => close(false)}
        footer={<>
          <Btn kind="ghost" onClick={() => close(false)}>{a?.cancel ?? 'Не зараз'}</Btn>
          <Btn kind={a?.danger ? 'danger' : undefined} autoFocus onClick={() => close(true)}>{a?.confirm}</Btn>
        </>}>
        {a?.body}
      </Dialog>
    </>
  );
}
